// Cost analysis over AWS's own billing numbers (plan §14 priority 4). Pure. OpsX never invents a price: every figure
// is AWS's, and every comparison or explanation is labelled as OpsX analysis with the numbers it used.

// Cost Explorer service names that bill each resource type. Used only to match what AWS returned.
export const CE_SERVICE: Record<string, string[]> = {
  ec2_instance: ["Amazon Elastic Compute Cloud - Compute"],
  ebs_volume: ["EC2 - Other"],
  ebs_snapshot: ["EC2 - Other"],
  elastic_ip: ["EC2 - Other", "Amazon Virtual Private Cloud"],
  nat_gateway: ["EC2 - Other"],
  load_balancer: ["Amazon Elastic Load Balancing"],
  rds_instance: ["Amazon Relational Database Service"],
  rds_cluster: ["Amazon Relational Database Service"],
  s3_bucket: ["Amazon Simple Storage Service"],
  lambda_function: ["AWS Lambda"],
  cloudwatch_alarm: ["AmazonCloudWatch"],
  vpc_endpoint: ["Amazon Virtual Private Cloud"],
  vpn_connection: ["Amazon Virtual Private Cloud"],
  kms_key: ["AWS Key Management Service"],
};
export const typesBilledBy = (service: string) =>
  Object.entries(CE_SERVICE)
    .filter(([, s]) => s.includes(service))
    .map(([t]) => t);

export interface Figure {
  id: string;
  label: string;
  value: number | null;
  unit: string;
  definition: string;
  scope: string;
  period: string;
  source: string;
  readAt: string | null;
  kind: "aws" | "opsx";
}
export interface Difference {
  between: [string, string];
  amount: number;
  explained: Array<{ part: string; amount: number; why: string }>;
  remainder: number;
  note: string;
}

interface MonthRow {
  period: string;
  dimension: string;
  key: string;
  amount: number;
  unit: string;
  estimated: boolean;
  costs?: Record<string, number> | null;
}
interface Budget {
  name: string;
  type: string | null;
  timeUnit: string | null;
  limit: number | null;
  unit: string | null;
  actual: number | null;
  forecast: number | null;
  costTypes: Record<string, boolean> | null;
  filters: Record<string, string[]> | null;
  updated: string | null;
}

const r2 = (v: number) => Math.round(v * 100) / 100;

// What a budget counts, in words, from its AWS cost types.
export function budgetDefinition(b: Budget): string {
  const t = b.costTypes ?? {};
  const out: string[] = [];
  out.push(
    t.UseAmortized
      ? "amortized cost"
      : t.UseBlended
        ? "blended cost"
        : "unblended cost",
  );
  const ex = (
    [
      ["IncludeCredit", "credits"],
      ["IncludeRefund", "refunds"],
      ["IncludeTax", "tax"],
      ["IncludeDiscount", "discounts"],
      ["IncludeSupport", "support charges"],
      ["IncludeUpfront", "upfront fees"],
      ["IncludeRecurring", "recurring fees"],
      ["IncludeSubscription", "subscriptions"],
    ] as const
  )
    .filter(([k]) => t[k] === false)
    .map(([, w]) => w);
  if (ex.length) out.push(`excluding ${ex.join(", ")}`);
  const f = Object.entries(b.filters ?? {});
  if (f.length)
    out.push(`only ${f.map(([k, v]) => `${k} = ${v.join(" / ")}`).join("; ")}`);
  return `${b.timeUnit?.toLowerCase() ?? ""} ${b.type?.toLowerCase() ?? "cost"} budget counting ${out.join(", ")}`.trim();
}

export function reconcile(input: {
  unit: string;
  mtd: number;
  mtdBeforeToday: number;
  services: Array<{ service: string; mtd: number }>;
  window: { thisMonth: string; today: string };
  recordTypes: MonthRow[]; // this month, dimension record_type
  budgets: Budget[];
  forecast: {
    from: string;
    to: string;
    amount: number;
    unit: string;
    low?: number | null;
    high?: number | null;
  } | null;
  readAt: {
    daily: string | null;
    months: string | null;
    budgets: string | null;
    forecast: string | null;
  };
}) {
  const u = input.unit;
  const scopeAll = "Billing account (all linked accounts and Regions)";
  const figures: Figure[] = [];
  const diffs: Difference[] = [];
  figures.push({
    id: "mtd",
    label: "Month to date, before credits",
    value: input.mtd,
    unit: u,
    definition:
      "Sum of AWS's daily unblended cost of every service, before credits and refunds (what was used). Today and yesterday are AWS estimates and still change.",
    scope: scopeAll,
    period: `${input.window.thisMonth} to ${input.window.today} (today included)`,
    source:
      "ce:GetCostAndUsage · DAILY · grouped by SERVICE · UnblendedCost · RECORD_TYPE not Credit or Refund",
    readAt: input.readAt.daily,
    kind: "aws",
  });
  const listed = input.services
    .filter((s) => Math.abs(s.mtd) > 0.0049)
    .reduce((m, s) => m + s.mtd, 0);
  figures.push({
    id: "services",
    label: "Sum of the service table",
    value: listed,
    unit: u,
    definition:
      "The services shown in the table. Services under half a cent this month are hidden from the table.",
    scope: scopeAll,
    period: `${input.window.thisMonth} to ${input.window.today}`,
    source: "Same read as Month to date",
    readAt: input.readAt.daily,
    kind: "aws",
  });
  if (Math.abs(input.mtd - listed) >= 0.005)
    diffs.push({
      between: ["mtd", "services"],
      amount: r2(input.mtd - listed),
      explained: [
        {
          part: "Services under half a cent (hidden)",
          amount: r2(input.mtd - listed),
          why: "Rounding in the table only.",
        },
      ],
      remainder: 0,
      note: "Same AWS numbers; only the display filter differs.",
    });

  // This month by record type: charges, credits, tax, refunds… in each cost type AWS returned.
  const rt = input.recordTypes;
  const byType = (k: RegExp) =>
    rt.filter((x) => k.test(x.key)).reduce((m, x) => m + x.amount, 0);
  const credits = byType(/credit/i);
  const refunds = byType(/refund/i);
  const tax = byType(/tax/i);
  const discounts = byType(/discount|savings plan negation|bundled discount/i);
  if (rt.length) {
    const total = rt.reduce((m, x) => m + x.amount, 0);
    figures.push({
      id: "record_types",
      label: "This month by charge type",
      value: total,
      unit: u,
      definition: `Unblended cost of the month split by AWS record type: ${rt.map((x) => `${x.key} ${r2(x.amount)}`).join(" · ")}. Credits and refunds are negative.`,
      scope: scopeAll,
      period: `Calendar month from ${input.window.thisMonth} (read so far)`,
      source: "ce:GetCostAndUsage · MONTHLY · grouped by RECORD_TYPE",
      readAt: input.readAt.months,
      kind: "aws",
    });
    const net = rt.every((x) => x.costs?.NetUnblendedCost !== undefined)
      ? rt.reduce((m, x) => m + (x.costs!.NetUnblendedCost ?? 0), 0)
      : null;
    const amort = rt.every((x) => x.costs?.AmortizedCost !== undefined)
      ? rt.reduce((m, x) => m + (x.costs!.AmortizedCost ?? 0), 0)
      : null;
    if (net !== null)
      figures.push({
        id: "net",
        label: "Net unblended (after discounts)",
        value: net,
        unit: u,
        definition:
          "AWS's net unblended cost: unblended cost after discounts such as Savings Plans or private pricing.",
        scope: scopeAll,
        period: `Calendar month from ${input.window.thisMonth}`,
        source: "ce:GetCostAndUsage · NetUnblendedCost",
        readAt: input.readAt.months,
        kind: "aws",
      });
    if (amort !== null)
      figures.push({
        id: "amortized",
        label: "Amortized",
        value: amort,
        unit: u,
        definition:
          "Upfront and recurring reservation fees spread over the period they cover.",
        scope: scopeAll,
        period: `Calendar month from ${input.window.thisMonth}`,
        source: "ce:GetCostAndUsage · AmortizedCost",
        readAt: input.readAt.months,
        kind: "aws",
      });
    figures.push({
      id: "after_credits",
      label: "Month to date, after credits and refunds",
      value: input.mtd + credits + refunds,
      unit: u,
      definition:
        "OpsX sum: Month to date before credits, plus this month's credits and refunds (negative). What the month costs so far after credits.",
      scope: scopeAll,
      period: `${input.window.thisMonth} to ${input.window.today}`,
      source: "OpsX: Month to date + Credit + Refund record types",
      readAt: input.readAt.months,
      kind: "opsx",
    });
    if (Math.abs(total - input.mtd) >= 0.01) {
      const explained: Difference["explained"] = [];
      if (credits)
        explained.push({
          part: "Credits",
          amount: r2(-credits),
          why: "Charge types include credits (negative); Month to date is before credits.",
        });
      if (refunds)
        explained.push({
          part: "Refunds",
          amount: r2(-refunds),
          why: "Charge types include refunds (negative); Month to date is before refunds.",
        });
      diffs.push({
        between: ["mtd", "record_types"],
        amount: r2(input.mtd - total),
        explained,
        remainder: r2(input.mtd - total + credits + refunds),
        note: "Both are unblended and cover the same month. Anything left over comes from the two reads being made at different times while AWS was still updating the estimate, or from a read that failed (see freshness).",
      });
    }
  }

  // Forecast: AWS forecasts the period asked for, here from today to the end of the month.
  if (input.forecast && Number.isFinite(input.forecast.amount)) {
    figures.push({
      id: "forecast",
      label: "AWS forecast, rest of the month",
      value: input.forecast.amount,
      unit: input.forecast.unit,
      definition: `AWS's forecast of spend from ${input.forecast.from} to ${input.forecast.to}, not the whole month${input.forecast.low != null && input.forecast.high != null ? ` (80% range ${r2(input.forecast.low)} to ${r2(input.forecast.high)})` : ""}.`,
      scope: scopeAll,
      period: `${input.forecast.from} to ${input.forecast.to} (end exclusive)`,
      source: "ce:GetCostForecast · UNBLENDED_COST",
      readAt: input.readAt.forecast,
      kind: "aws",
    });
    figures.push({
      id: "month_total",
      label: "Expected month total",
      value: input.mtdBeforeToday + input.forecast.amount,
      unit: u,
      definition:
        "OpsX sum: AWS's cost of the days before today plus AWS's forecast from today. Not an AWS figure.",
      scope: scopeAll,
      period: "Whole calendar month",
      source: "OpsX: Month to date (days before today) + AWS forecast",
      readAt: input.readAt.forecast,
      kind: "opsx",
    });
  }

  // Each budget, with what it counts, and how much of its difference from Month to date the cost types explain.
  for (const b of input.budgets) {
    figures.push({
      id: `budget:${b.name}`,
      label: `Budget "${b.name}" spend`,
      value: b.actual,
      unit: b.unit ?? u,
      definition: `AWS Budgets' own calculation: ${budgetDefinition(b)}. Limit ${b.limit ?? "?"} ${b.unit ?? ""}.`,
      scope: Object.keys(b.filters ?? {}).length
        ? "Only what the budget's filters select"
        : scopeAll,
      period:
        b.timeUnit === "MONTHLY"
          ? "Current calendar month"
          : (b.timeUnit ?? "Budget period"),
      source: `budgets:DescribeBudgets · CalculatedSpend.ActualSpend${b.updated ? ` · AWS updated it ${b.updated}` : ""}`,
      readAt: input.readAt.budgets,
      kind: "aws",
    });
    if (b.actual === null || b.timeUnit !== "MONTHLY") continue;
    const t = b.costTypes ?? {};
    const explained: Difference["explained"] = [];
    // Month to date is before credits and refunds; AWS Budgets counts them unless switched off (AWS default: on).
    if (b.costTypes && t.IncludeCredit !== false && credits)
      explained.push({
        part: "Credits",
        amount: r2(-credits),
        why: "The budget subtracts credits; Month to date is before credits.",
      });
    if (b.costTypes && t.IncludeRefund !== false && refunds)
      explained.push({
        part: "Refunds",
        amount: r2(-refunds),
        why: "The budget subtracts refunds; Month to date is before refunds.",
      });
    if (t.IncludeTax === false && tax)
      explained.push({
        part: "Tax",
        amount: r2(tax),
        why: "The budget excludes tax.",
      });
    if (t.IncludeDiscount === false && discounts)
      explained.push({
        part: "Discounts",
        amount: r2(discounts),
        why: "The budget excludes discounts.",
      });
    const amount = r2(input.mtd - b.actual);
    const sum = explained.reduce((m, e) => m + e.amount, 0);
    if (Math.abs(amount) >= 0.01)
      diffs.push({
        between: ["mtd", `budget:${b.name}`],
        amount,
        explained,
        remainder: r2(amount - sum),
        note: [
          Object.keys(b.filters ?? {}).length
            ? "The budget is filtered, so it covers less than the whole account."
            : "",
          t.UseAmortized
            ? "The budget uses amortized cost; Month to date is unblended."
            : "",
          "AWS Budgets recalculates on its own schedule, so it can lag Cost Explorer by hours (its update time is shown).",
          "Today's estimate in Month to date is still changing.",
        ]
          .filter(Boolean)
          .join(" "),
      });
  }
  return {
    figures,
    differences: diffs,
    components: {
      credits: r2(credits),
      refunds: r2(refunds),
      tax: r2(tax),
      discounts: r2(discounts),
    },
  };
}

// Evidence near a cost increase: AWS's anomaly root causes for the service, its biggest usage types this month, and
// resources of the types it bills that OpsX saw created or changed in the same window. Possible explanations only.
export function explainIncreases(input: {
  increases: Array<{ service: string; last7: number; prev7: number }>;
  window: { d14: string; today: string };
  anomalies: Array<{
    start: string | null;
    dimension: string | null;
    impact: number | null;
    causes: Array<{
      service: string | null;
      usageType: string | null;
      region: string | null;
    }>;
  }>;
  usage: Array<{
    key: string;
    amount: number;
    quantity: number | null;
    quantityUnit: string | null;
    period: string;
  }>;
  changes: Array<{
    type: string;
    resource_id: string;
    name: string | null;
    kind: string;
    at: string;
    region: string;
    row_id: string | null;
    fields: string[] | null;
  }>;
}) {
  return input.increases.map((s) => {
    const types = typesBilledBy(s.service);
    const near = input.changes.filter(
      (c) =>
        types.includes(c.type) &&
        c.at.slice(0, 10) >= input.window.d14 &&
        (c.kind !== "changed" ||
          (c.fields ?? []).some((f) =>
            /type|size|iops|throughput|state|count|desired|class/i.test(f),
          )),
    );
    const anomalies = input.anomalies.filter(
      (a) =>
        a.causes.some((c) => c.service === s.service) ||
        a.dimension === s.service,
    );
    const usage = input.usage
      .filter(
        (u) =>
          u.key.startsWith(`${s.service} / `) &&
          u.period >= input.window.d14.slice(0, 8) + "01",
      )
      .sort((a, b) => b.amount - a.amount)
      .slice(0, 5)
      .map((u) => ({
        usageType: u.key.slice(s.service.length + 3),
        amount: u.amount,
        quantity: u.quantity,
        unit: u.quantityUnit,
      }));
    return {
      ...s,
      awsAnomalies: anomalies.map((a) => ({
        start: a.start,
        impact: a.impact,
        causes: a.causes.filter((c) => c.service === s.service),
      })),
      topUsage: usage,
      changesNear: near.slice(0, 10),
      verdict:
        anomalies.length || near.length
          ? "Possible explanations found (AWS anomaly detection and/or resource changes in the same window). OpsX doesn't prove the cause."
          : "No AWS anomaly and no resource change OpsX saw for this service in the window: the increase may come from usage (traffic, requests, data) rather than configuration.",
    };
  });
}
