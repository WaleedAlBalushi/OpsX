import { DescribeBudgetsCommand, BudgetsClient } from "@aws-sdk/client-budgets";
import {
  CostExplorerClient,
  GetAnomaliesCommand,
  GetCostAndUsageCommand,
  GetCostForecastCommand,
  type Expression,
  type GetCostAndUsageCommandOutput,
  type GroupDefinition,
  type ResultByTime,
} from "@aws-sdk/client-cost-explorer";
import { BillingSdkMissing, loadBillingSdk, readCredits } from "./credits";
import {
  CostOptimizationHubClient,
  ListRecommendationsCommand,
} from "@aws-sdk/client-cost-optimization-hub";
import {
  FreeTierClient,
  GetFreeTierUsageCommand,
} from "@aws-sdk/client-freetier";
import { query, tx } from "../db";
import { classify, sdkConfig, type AwsAuth } from "./client";
import { authOf } from "./inventory";
import { allocationKey } from "./tag-rules";

// B1 cost and budgets (plan §8.1). Read-only billing APIs through a separate billing connection. Every amount shown is
// AWS's own number; OpsX only adds comparisons of those numbers and labels them. Cost Explorer charges per request
// (each page counts), so every Cost Explorer call first takes one unit of the connection's daily request budget.

export const BILLING_REGION = "us-east-1"; // Cost Explorer, Budgets, Free Tier and Cost Optimization Hub endpoints
export const BILLING_ACTIONS = [
  ["ce:GetCostAndUsage", "Daily and monthly cost (charged per request)"],
  ["ce:GetCostForecast", "Month-end forecast (charged per request)"],
  ["ce:GetAnomalies", "Cost anomalies found by AWS (charged per request)"],
  ["budgets:ViewBudget", "Budgets and their thresholds"],
  ["freetier:GetFreeTierUsage", "Free Tier usage"],
  ["cost-optimization-hub:ListRecommendations", "AWS savings recommendations"],
] as const;
// Phase 5, optional and not in the generated policy: only after the owner approves the AWS Billing SDK package (D1)
// and adds the permission to the billing role (L4). The action name follows AWS's naming; confirm it in the Service
// Authorization Reference before adding it. Read only.
export const CREDITS_ACTIONS = [
  ["billing:GetCredits", "Credits: remaining balance and expiry (AWS Billing API), optional"],
] as const;

// Phase 5: closed months don't change, so the 13-month history (and the slow-moving parts) are read at most once in
// this many hours. Cost Explorer keeps 13 months of history (14 with multi-year data turned on).
export const DAILY_PART_HOURS = 20;
export const HISTORY_MONTHS = 13;

export interface BillingRow {
  id: string;
  connection_id: string;
  name: string;
  auth_mode: "default_chain" | "assume_role";
  ciphertext: string | null;
  expected_account_id: string | null;
  account_id: string | null;
  daily_request_cap: number;
  refresh_hours: number;
  last_refresh: string | null;
  refresh_requested_at: string | null;
  status: string | null;
  parts: Record<string, PartState>;
}
export interface PartState {
  at: string;
  // unavailable: OpsX can't read it yet for a reason it names (no tag rule, SDK package not approved).
  state: "ok" | "denied" | "not_enabled" | "failed" | "cap" | "unavailable";
  error: string | null;
  requests: number;
}

export async function billings(id?: string): Promise<BillingRow[]> {
  return query<BillingRow>(
    `SELECT b.id, b.connection_id, k.name, b.auth_mode, s.ciphertext, b.expected_account_id, b.account_id, b.daily_request_cap,
       b.refresh_hours, b.last_refresh, b.refresh_requested_at, k.status, b.parts
     FROM aws_billing b JOIN connections k ON k.id = b.connection_id LEFT JOIN secrets s ON s.id = k.secret_id
     WHERE ($1::uuid IS NULL OR b.id = $1) ORDER BY lower(k.name)`,
    [id ?? null],
  );
}
export const billingAuth = (b: BillingRow): Promise<AwsAuth> => authOf(b);

// --- Dates (UTC, as Cost Explorer uses) ---------------------------------------------------------------------------------
export const ymd = (d: Date) => d.toISOString().slice(0, 10);
export const monthStart = (d: Date, back = 0) =>
  new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - back, 1));
export const addDays = (d: Date, n: number) =>
  new Date(d.getTime() + n * 86_400_000);
const today = () =>
  new Date(
    Date.UTC(
      new Date().getUTCFullYear(),
      new Date().getUTCMonth(),
      new Date().getUTCDate(),
    ),
  );

// --- Request budget -----------------------------------------------------------------------------------------------------
export class CapReached extends Error {
  constructor() {
    super("Today's Cost Explorer request budget is used up.");
    this.name = "CapReached";
  }
}
// Takes one Cost Explorer request from today's budget, atomically; throws CapReached when none is left.
export async function takeRequest(
  billingId: string,
  cap: number,
): Promise<void> {
  if (cap <= 0) throw new CapReached();
  const r = await query(
    `INSERT INTO aws_billing_usage (billing_id, day, ce_requests) VALUES ($1, (NOW() AT TIME ZONE 'UTC')::date, 1)
     ON CONFLICT (billing_id, day) DO UPDATE SET ce_requests = aws_billing_usage.ce_requests + 1
       WHERE aws_billing_usage.ce_requests < $2
     RETURNING ce_requests`,
    [billingId, cap],
  );
  if (!r.length) throw new CapReached();
}
export async function usedToday(billingId: string): Promise<number> {
  const r = await query<{ n: number }>(
    "SELECT ce_requests AS n FROM aws_billing_usage WHERE billing_id = $1 AND day = (NOW() AT TIME ZONE 'UTC')::date",
    [billingId],
  );
  return r[0]?.n ?? 0;
}

// --- Parsing (pure) -----------------------------------------------------------------------------------------------------
export interface Point {
  period: string;
  key: string;
  amount: number;
  unit: string;
  estimated: boolean;
  // Every cost type AWS returned for the same period and group (unblended, net unblended, amortized).
  costs?: Record<string, number>;
  quantity?: number | null;
  quantityUnit?: string | null;
}
// Cost types read in one request (the price is per request, not per metric).
export const COST_METRICS = [
  "UnblendedCost",
  "NetUnblendedCost",
  "AmortizedCost",
] as const;
export function pointsOf(
  results: ResultByTime[] | undefined,
  metric = "UnblendedCost",
): Point[] {
  const out: Point[] = [];
  for (const r of results ?? []) {
    const period = r.TimePeriod?.Start;
    if (!period) continue;
    for (const g of r.Groups ?? []) {
      const m = g.Metrics?.[metric];
      const amount = Number(m?.Amount);
      if (!Number.isFinite(amount)) continue;
      const costs: Record<string, number> = {};
      for (const k of COST_METRICS) {
        const v = Number(g.Metrics?.[k]?.Amount);
        if (Number.isFinite(v)) costs[k] = v;
      }
      const q = g.Metrics?.UsageQuantity;
      out.push({
        period,
        key: (g.Keys ?? []).join(" / ") || "(none)",
        amount,
        unit: m?.Unit ?? "USD",
        estimated: !!r.Estimated,
        ...(Object.keys(costs).length > 1 ? { costs } : {}),
        ...(q
          ? {
              quantity: Number.isFinite(Number(q.Amount))
                ? Number(q.Amount)
                : null,
              quantityUnit: q.Unit ?? null,
            }
          : {}),
      });
    }
  }
  return out;
}

export function failure(e: unknown): Omit<PartState, "at" | "requests"> {
  if ((e as Error)?.name === "CapReached")
    return {
      state: "cap",
      error: "Daily Cost Explorer request budget reached",
    };
  if ((e as Error)?.name === "Unavailable")
    return { state: "unavailable", error: (e as Error).message };
  const k = classify(e);
  const msg = `${k.code}: ${k.message}`.slice(0, 300);
  if (
    /not enabled for cost explorer|DataUnavailable|not enrolled|enroll|opt.?in|not eligible/i.test(
      k.message,
    ) ||
    /DataUnavailable/i.test(k.code)
  )
    return { state: "not_enabled", error: msg };
  if (k.kind === "permission") return { state: "denied", error: msg };
  return { state: "failed", error: msg };
}

// --- Reading ------------------------------------------------------------------------------------------------------------
interface Clients {
  ce: { send(c: unknown): Promise<any>; destroy(): void };
  budgets: { send(c: unknown): Promise<any>; destroy(): void };
  freetier: { send(c: unknown): Promise<any>; destroy(): void };
  coh: { send(c: unknown): Promise<any>; destroy(): void };
  // Tests only: the AWS Billing API client and its GetCredits command (the real one is loaded on demand).
  billing?: {
    client: { send(c: unknown): Promise<any>; destroy(): void };
    BillingClient: new (cfg: unknown) => { send(c: unknown): Promise<any>; destroy(): void };
    GetCreditsCommand: new (input: Record<string, unknown>) => unknown;
  };
}
export function billingClients(auth: AwsAuth): Clients {
  const cfg = sdkConfig(auth, BILLING_REGION);
  return {
    ce: new CostExplorerClient(cfg),
    budgets: new BudgetsClient(cfg),
    freetier: new FreeTierClient(cfg),
    coh: new CostOptimizationHubClient(cfg),
  };
}

async function replacePoints(
  billingId: string,
  granularity: "day" | "month",
  dimension: string,
  from: string,
  points: Point[],
) {
  await tx(async (db) => {
    await db.query(
      "DELETE FROM aws_cost_points WHERE billing_id = $1 AND granularity = $2 AND dimension = $3 AND period >= $4",
      [billingId, granularity, dimension, from],
    );
    if (points.length)
      await db.query(
        `INSERT INTO aws_cost_points (billing_id, granularity, period, dimension, key, amount, unit, estimated, costs, quantity, quantity_unit)
         SELECT $1, $2, x.period, $3, x.key, x.amount, x.unit, x.estimated, x.costs, x.quantity, x."quantityUnit"
         FROM jsonb_to_recordset($4::jsonb) AS x(period date, key text, amount numeric, unit text, estimated boolean, costs jsonb,
           quantity numeric, "quantityUnit" text)
         ON CONFLICT (billing_id, granularity, period, dimension, key) DO UPDATE SET amount = EXCLUDED.amount, unit = EXCLUDED.unit,
           estimated = EXCLUDED.estimated, costs = EXCLUDED.costs, quantity = EXCLUDED.quantity, quantity_unit = EXCLUDED.quantity_unit,
           read_at = NOW()`,
        [
          billingId,
          granularity,
          dimension,
          JSON.stringify(points.slice(0, 20000)),
        ],
      );
  });
}

async function saveData(billingId: string, part: string, data: unknown) {
  await query(
    `INSERT INTO aws_billing_data (billing_id, part, data, read_at) VALUES ($1, $2, $3, NOW())
     ON CONFLICT (billing_id, part) DO UPDATE SET data = EXCLUDED.data, read_at = NOW()`,
    [billingId, part, JSON.stringify(data)],
  );
}

// One full refresh, part by part. A part that fails (or hits the request budget) is recorded and the rest go on.
export async function refreshBilling(
  b: BillingRow,
  injected?: Clients,
): Promise<Record<string, PartState>> {
  const c = injected ?? billingClients(await billingAuth(b));
  const parts: Record<string, PartState> = {};
  const now = today();
  const run = async (
    part: string,
    fn: (count: () => Promise<void>) => Promise<void>,
  ) => {
    let requests = 0;
    const count = async () => {
      await takeRequest(b.id, b.daily_request_cap);
      requests++;
    };
    try {
      await fn(count);
      parts[part] = {
        at: new Date().toISOString(),
        state: "ok",
        error: null,
        requests,
      };
    } catch (e) {
      parts[part] = { at: new Date().toISOString(), ...failure(e), requests };
    }
  };
  // Cost Explorer queries, paged; each page takes one request from the budget.
  const costQuery = async (
    count: () => Promise<void>,
    start: string,
    end: string,
    granularity: "DAILY" | "MONTHLY",
    groupBy: string,
    secondGroup?: string | GroupDefinition,
    filter?: Expression,
  ) => {
    const all: ResultByTime[] = [];
    let token: string | undefined;
    const second: GroupDefinition | undefined =
      typeof secondGroup === "string"
        ? { Type: "DIMENSION", Key: secondGroup }
        : secondGroup;
    // Usage quantities only make sense per usage type.
    const withQuantity = second?.Type === "DIMENSION";
    for (let page = 0; page < 5; page++) {
      await count();
      const o: GetCostAndUsageCommandOutput = await c.ce.send(
        new GetCostAndUsageCommand({
          TimePeriod: { Start: start, End: end },
          Granularity: granularity,
          Metrics: [...COST_METRICS, ...(withQuantity ? ["UsageQuantity"] : [])],
          GroupBy: [
            { Type: "DIMENSION", Key: groupBy },
            ...(second ? [second] : []),
          ],
          ...(filter ? { Filter: filter } : {}),
          NextPageToken: token,
        }),
      );
      all.push(...(o.ResultsByTime ?? []));
      token = o.NextPageToken;
      if (!token) break;
    }
    return pointsOf(all);
  };
  // A part read successfully within the last `hours` isn't read again (closed months and slow data don't change).
  const fresh = (part: string, hours: number) => {
    const p = b.parts?.[part];
    return (
      p?.state === "ok" && Date.now() - Date.parse(p.at) < hours * 3_600_000
    );
  };
  const historyDue = !fresh("history", DAILY_PART_HOURS);
  const usageOnly: Expression = {
    Not: { Dimensions: { Key: "RECORD_TYPE", Values: ["Credit", "Refund"] } },
  };
  try {
    const dayFrom = ymd(monthStart(now, 1));
    const tomorrow = ymd(addDays(now, 1));
    await run("daily", async (count) =>
      replacePoints(
        b.id,
        "day",
        "service",
        dayFrom,
        // Before credits and refunds: what each service used, even when credits cover all of it.
        // Credits and refunds come from the record-type read (same request count).
        await costQuery(
          count,
          dayFrom,
          tomorrow,
          "DAILY",
          "SERVICE",
          undefined,
          {
            Not: {
              Dimensions: { Key: "RECORD_TYPE", Values: ["Credit", "Refund"] },
            },
          },
        ),
      ),
    );
    const monthFrom = ymd(monthStart(now, 2));
    const nextMonth = ymd(monthStart(now, -1));
    // Once a day the same reads cover 13 months (the history); otherwise the last 3. Same request count either way,
    // unless AWS pages the longer answer.
    const historyFrom = ymd(monthStart(now, HISTORY_MONTHS - 1));
    const wideFrom = historyDue ? historyFrom : monthFrom;
    for (const [part, dim, key] of [
      ["by_region", "region", "REGION"],
      ["by_account", "account", "LINKED_ACCOUNT"],
      ["by_record_type", "record_type", "RECORD_TYPE"],
    ] as const)
      await run(part, async (count) =>
        replacePoints(
          b.id,
          "month",
          dim,
          wideFrom,
          await costQuery(count, wideFrom, nextMonth, "MONTHLY", key),
        ),
      );
    // Usage types per service (billing dimensions with their quantities): where the money goes inside a service.
    await run("by_usage_type", async (count) =>
      replacePoints(
        b.id,
        "month",
        "usage_type",
        monthFrom,
        await costQuery(
          count,
          monthFrom,
          nextMonth,
          "MONTHLY",
          "SERVICE",
          "USAGE_TYPE",
        ),
      ),
    );
    await run("forecast", async (count) => {
      await count();
      const o = await c.ce.send(
        new GetCostForecastCommand({
          TimePeriod: { Start: ymd(now), End: nextMonth },
          Metric: "UNBLENDED_COST",
          Granularity: "MONTHLY",
          PredictionIntervalLevel: 80,
        }),
      );
      const r = o.ForecastResultsByTime?.[0];
      await saveData(b.id, "forecast", {
        from: ymd(now),
        to: nextMonth,
        amount: Number(o.Total?.Amount ?? NaN),
        unit: o.Total?.Unit ?? "USD",
        low:
          r?.PredictionIntervalLowerBound !== undefined
            ? Number(r.PredictionIntervalLowerBound)
            : null,
        high:
          r?.PredictionIntervalUpperBound !== undefined
            ? Number(r.PredictionIntervalUpperBound)
            : null,
      });
    });
    // AWS runs anomaly detection once a day, so OpsX reads it at most once a day.
    if (!fresh("anomalies", DAILY_PART_HOURS))
    await run("anomalies", async (count) => {
      await count();
      const o = await c.ce.send(
        new GetAnomaliesCommand({
          DateInterval: {
            StartDate: ymd(addDays(now, -60)),
            EndDate: ymd(now),
          },
          MaxResults: 50,
        }),
      );
      await saveData(
        b.id,
        "anomalies",
        (o.Anomalies ?? []).map((a: any) => ({
          id: a.AnomalyId,
          start: a.AnomalyStartDate ?? null,
          end: a.AnomalyEndDate ?? null,
          dimension: a.DimensionValue ?? null,
          impact: a.Impact?.TotalImpact ?? a.Impact?.MaxImpact ?? null,
          actual: a.Impact?.TotalActualSpend ?? null,
          expected: a.Impact?.TotalExpectedSpend ?? null,
          causes: (a.RootCauses ?? []).slice(0, 5).map((r: any) => ({
            service: r.Service ?? null,
            region: r.Region ?? null,
            account: r.LinkedAccount ?? null,
            usageType: r.UsageType ?? null,
          })),
        })),
      );
    });
    // Not Cost Explorer: not counted against its budget.
    await run("budgets", async () => {
      if (!b.account_id)
        throw new Error(
          "The account ID isn't known yet: run the doctor first.",
        );
      const o = await c.budgets.send(
        new DescribeBudgetsCommand({
          AccountId: b.account_id,
          MaxResults: 100,
        }),
      );
      await saveData(
        b.id,
        "budgets",
        (o.Budgets ?? []).map((x: any) => ({
          name: x.BudgetName,
          type: x.BudgetType ?? null,
          timeUnit: x.TimeUnit ?? null,
          limit: x.BudgetLimit ? Number(x.BudgetLimit.Amount) : null,
          unit: x.BudgetLimit?.Unit ?? null,
          actual: x.CalculatedSpend?.ActualSpend
            ? Number(x.CalculatedSpend.ActualSpend.Amount)
            : null,
          forecast: x.CalculatedSpend?.ForecastedSpend
            ? Number(x.CalculatedSpend.ForecastedSpend.Amount)
            : null,
          start: x.TimePeriod?.Start
            ? new Date(x.TimePeriod.Start).toISOString()
            : null,
          // What the budget counts: its cost types and filters decide why it differs from Cost Explorer totals.
          costTypes: x.CostTypes ?? null,
          filters: x.CostFilters ?? null,
          updated: x.LastUpdatedTime
            ? new Date(x.LastUpdatedTime).toISOString()
            : null,
        })),
      );
    });
    await run("freetier", async () => {
      const items: any[] = [];
      let token: string | undefined;
      for (let page = 0; page < 3; page++) {
        const o = await c.freetier.send(
          new GetFreeTierUsageCommand({ maxResults: 100, nextToken: token }),
        );
        items.push(...(o.freeTierUsages ?? []));
        token = o.nextToken;
        if (!token) break;
      }
      await saveData(
        b.id,
        "freetier",
        items.map((u) => ({
          service: u.service ?? null,
          usageType: u.usageType ?? null,
          region: u.region ?? null,
          actual: u.actualUsageAmount ?? null,
          forecast: u.forecastedUsageAmount ?? null,
          limit: u.limit ?? null,
          unit: u.unit ?? null,
          description: u.description ?? null,
          type: u.freeTierType ?? null,
        })),
      );
    });
    await run("recommendations", async () => {
      const items: any[] = [];
      let token: string | undefined;
      for (let page = 0; page < 3; page++) {
        const o = await c.coh.send(
          new ListRecommendationsCommand({ maxResults: 100, nextToken: token }),
        );
        items.push(...(o.items ?? []));
        token = o.nextToken;
        if (!token) break;
      }
      await saveData(
        b.id,
        "recommendations",
        items.map((r) => ({
          id: r.recommendationId ?? null,
          account: r.accountId ?? null,
          region: r.region ?? null,
          resourceId: r.resourceId ?? null,
          current: r.currentResourceType ?? null,
          action: r.actionType ?? null,
          savings: r.estimatedMonthlySavings ?? null,
          savingsPct: r.estimatedSavingsPercentage ?? null,
          cost: r.estimatedMonthlyCost ?? null,
          currency: r.currencyCode ?? null,
          effort: r.implementationEffort ?? null,
          restart: r.restartNeeded ?? null,
          summary: r.recommendedResourceSummary ?? null,
          refreshed: r.lastRefreshTimestamp
            ? new Date(r.lastRefreshTimestamp).toISOString()
            : null,
        })),
      );
    });
    // --- Phase 5 parts, after everything above so the request budget protects the existing reads. ---
    // 13 months by service, before credits and refunds: what each service used, month by month.
    if (historyDue)
      await run("history", async (count) =>
        replacePoints(
          b.id,
          "month",
          "service",
          historyFrom,
          await costQuery(
            count,
            historyFrom,
            nextMonth,
            "MONTHLY",
            "SERVICE",
            undefined,
            usageOnly,
          ),
        ),
      );
    // Customer allocation: cost before credits and refunds by linked account, and by the allocation tag key (the key
    // most approved tag rules use) when there is one. Rows are "<account>" or "<account> / <key>$<value>". AWS
    // attributes cost to a tag only after the key is activated as a cost allocation tag; until then the value is empty.
    await run("allocation", async (count) => {
      const rules = await query<{ tag_key: string }>(
        "SELECT tag_key FROM aws_customer_tag_rules",
      );
      const { key } = allocationKey(rules);
      await replacePoints(
        b.id,
        "month",
        "tag",
        monthFrom,
        await costQuery(
          count,
          monthFrom,
          nextMonth,
          "MONTHLY",
          "LINKED_ACCOUNT",
          key ? { Type: "TAG", Key: key } : undefined,
          usageOnly,
        ),
      );
    });
    // Credits with their remaining balance and expiry, from the AWS Billing API (not Cost Explorer: not counted).
    if (!fresh("credits", DAILY_PART_HOURS))
      await run("credits", async () => {
        if (!b.account_id)
          throw new Error(
            "The account ID isn't known yet: run the doctor first.",
          );
        const sdk = injected?.billing ?? (await loadBillingSdk());
        if (!sdk) throw new BillingSdkMissing();
        const client =
          injected?.billing?.client ??
          new sdk.BillingClient(sdkConfig(await billingAuth(b), BILLING_REGION));
        try {
          const credits = await readCredits(
            client,
            sdk.GetCreditsCommand,
            b.account_id,
            monthStart(now, HISTORY_MONTHS - 1),
          );
          await saveData(b.id, "credits", credits);
        } finally {
          if (!injected?.billing) client.destroy();
        }
      });
  } finally {
    if (!injected) Object.values(c).forEach((x) => x.destroy());
  }
  const got = parts.daily?.state === "ok";
  await query(
    `UPDATE aws_billing SET parts = parts || $2::jsonb, last_refresh = CASE WHEN $3 THEN NOW() ELSE last_refresh END,
       refresh_requested_at = NULL, updated_at = NOW() WHERE id = $1`,
    [b.id, JSON.stringify(parts), got],
  );
  return parts;
}

// --- Analysis of AWS's numbers (pure; labelled as OpsX comparisons wherever shown) ------------------------------------
export interface DayRow {
  period: string;
  key: string;
  amount: number;
  unit: string;
  estimated: boolean;
}
export function summarize(days: DayRow[], now = new Date()) {
  const t = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  );
  const thisMonth = ymd(monthStart(t));
  const lastMonth = ymd(monthStart(t, 1));
  const dayOfMonth = t.getUTCDate();
  const samePeriodEnd = ymd(addDays(monthStart(t, 1), dayOfMonth)); // same number of days into last month (exclusive)
  const unit = days[0]?.unit ?? "USD";
  const byDay = new Map<string, { amount: number; estimated: boolean }>();
  for (const d of days) {
    const x = byDay.get(d.period) ?? { amount: 0, estimated: false };
    x.amount += d.amount;
    x.estimated ||= d.estimated;
    byDay.set(d.period, x);
  }
  const sum = (from: string, to: string, key?: string) =>
    days
      .filter(
        (d) => d.period >= from && d.period < to && (!key || d.key === key),
      )
      .reduce((m, d) => m + d.amount, 0);
  const tomorrow = ymd(addDays(t, 1));
  const mtd = sum(thisMonth, tomorrow);
  const prevSame = sum(lastMonth, samePeriodEnd);
  const prevMonth = sum(lastMonth, thisMonth);
  const services = [...new Set(days.map((d) => d.key))]
    .map((key) => ({
      service: key,
      mtd: sum(thisMonth, tomorrow, key),
      prevSame: sum(lastMonth, samePeriodEnd, key),
    }))
    .filter((s) => s.mtd > 0.0049 || s.prevSame > 0.0049)
    .sort((a, b) => b.mtd - a.mtd);
  // Spending increases: last 7 complete days against the 7 before, per service, from AWS's daily numbers.
  const d7 = ymd(addDays(t, -7));
  const d14 = ymd(addDays(t, -14));
  const today = ymd(t);
  const increases = services
    .map((s) => ({
      service: s.service,
      last7: sum(d7, today, s.service),
      prev7: sum(d14, d7, s.service),
    }))
    .filter(
      (s) => s.last7 >= 1 && s.last7 - s.prev7 >= Math.max(1, 0.3 * s.prev7),
    )
    .map((s) => ({
      ...s,
      change: s.prev7 > 0 ? (s.last7 - s.prev7) / s.prev7 : null,
    }))
    .sort((a, b) => b.last7 - b.prev7 - (a.last7 - a.prev7));
  return {
    unit,
    mtd,
    prevSame,
    prevMonth,
    daily: [...byDay]
      .map(([day, v]) => ({ day, ...v }))
      .sort((a, b) => a.day.localeCompare(b.day)),
    services,
    increases,
    window: { thisMonth, lastMonth, samePeriodEnd, d7, d14, today },
  };
}

// --- Doctor -------------------------------------------------------------------------------------------------------------
// Credentials → identity → account → one probe per billing API. The Cost Explorer probe is a real (charged) request, so
// it uses one unit of today's budget and says so; the others are free reads of one item.
export async function billingDoctor(
  b: BillingRow,
  injected?: Clients & { sts?: { send(c: unknown): Promise<any> } },
) {
  const steps: Array<{
    name: string;
    state: "ok" | "warn" | "fail" | "skip";
    detail: string;
    fix?: string;
  }> = [];
  const auth = await billingAuth(b);
  const { STSClient, GetCallerIdentityCommand } =
    await import("@aws-sdk/client-sts");
  const sts = injected?.sts ?? new STSClient(sdkConfig(auth, BILLING_REGION));
  let accountId: string | null = null;
  let identity: string | null = null;
  try {
    const me = await sts.send(new GetCallerIdentityCommand({}));
    accountId = me.Account ?? null;
    identity = me.Arn ?? null;
    steps.push({
      name: "Identity",
      state: "ok",
      detail: `Account ${accountId}.`,
    });
  } catch (e) {
    const k = classify(e);
    steps.push({
      name: "Identity",
      state: "fail",
      detail: `${k.code}: ${k.message}`.slice(0, 300),
      fix: "Check the credentials (instance role, or the role to assume).",
    });
    return { status: "failed" as const, accountId, identity, steps };
  } finally {
    if (!injected?.sts) (sts as { destroy(): void }).destroy();
  }
  if (b.expected_account_id && b.expected_account_id !== accountId) {
    steps.push({
      name: "Account",
      state: "fail",
      detail: `Credentials belong to ${accountId}, but ${b.expected_account_id} is registered.`,
      fix: "Use the billing account's role, or correct the account ID.",
    });
    return { status: "failed" as const, accountId, identity, steps };
  }
  steps.push({
    name: "Account",
    state: b.expected_account_id ? "ok" : "warn",
    detail: b.expected_account_id
      ? "Matches the registered account."
      : `No account ID registered. Seen: ${accountId}.`,
  });
  const c = injected ?? billingClients(auth);
  const probe = async (
    name: string,
    action: string,
    fn: () => Promise<unknown>,
  ) => {
    try {
      await fn();
      steps.push({ name, state: "ok", detail: `Allowed (${action}).` });
    } catch (e) {
      const f = failure(e);
      steps.push({
        name,
        state: "warn",
        detail: f.error ?? "failed",
        fix:
          f.state === "denied"
            ? `Add ${action} to the OpsX billing policy.`
            : f.state === "not_enabled"
              ? "The AWS feature isn't turned on for this account. OpsX never turns it on."
              : f.state === "cap"
                ? "Today's request budget is used up; try tomorrow or raise the limit."
                : undefined,
      });
    }
  };
  try {
    const d = today();
    await probe(
      "Cost Explorer (uses 1 of today's requests)",
      "ce:GetCostAndUsage",
      async () => {
        await takeRequest(b.id, b.daily_request_cap);
        await c.ce.send(
          new GetCostAndUsageCommand({
            TimePeriod: { Start: ymd(addDays(d, -1)), End: ymd(d) },
            Granularity: "DAILY",
            Metrics: ["UnblendedCost"],
          }),
        );
      },
    );
    await probe("Budgets", "budgets:ViewBudget", () =>
      c.budgets.send(
        new DescribeBudgetsCommand({ AccountId: accountId!, MaxResults: 1 }),
      ),
    );
    await probe("Free Tier", "freetier:GetFreeTierUsage", () =>
      c.freetier.send(new GetFreeTierUsageCommand({ maxResults: 1 })),
    );
    await probe(
      "Cost Optimization Hub",
      "cost-optimization-hub:ListRecommendations",
      () => c.coh.send(new ListRecommendationsCommand({ maxResults: 1 })),
    );
  } finally {
    if (!injected) Object.values(c).forEach((x) => x.destroy());
  }
  const ce = steps.find((s) => s.name.startsWith("Cost Explorer"));
  const status =
    ce?.state === "ok"
      ? steps.some((s) => s.state !== "ok")
        ? ("partial" as const)
        : ("ok" as const)
      : ("failed" as const);
  return { status, accountId, identity, steps };
}

export function billingPolicy() {
  return {
    Version: "2012-10-17",
    Statement: [
      {
        Sid: "OpsXBillingReadOnly",
        Effect: "Allow",
        Action: BILLING_ACTIONS.map(([a]) => a),
        Resource: "*",
      },
    ],
  };
}
