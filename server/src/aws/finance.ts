// Phase 5: Cloud Financial Intelligence (pure). Turns AWS's own billing numbers, as stored by the billing collector,
// into the figures the Cost page shows. Rules (PHASES_2_5.md Phase 5):
// - AWS cost, credits remaining, budget remaining and the estimated payable amount are different numbers, each with
//   its own definition, source and read time. They are never added into one figure.
// - A forecast and anything built on it is an estimate and says so; a payable amount is a range with its assumptions.
// - Remaining credits come only from AWS (GetCredits). Without it they are "unavailable", never estimated.
// - Customer figures are AWS cost attributed by explicit rules, never a customer charge. What no rule assigns stays
//   shared or unattributed, never split by a guessed ratio.
import { budgetDefinition } from "./cost-analysis";
import type { Credit } from "./credits";

const r2 = (v: number) => Math.round(v * 100) / 100;

export interface MonthPoint {
  period: string; // first day of the month, YYYY-MM-DD
  key: string;
  amount: number;
  unit: string;
  estimated: boolean;
}
export interface DayPoint {
  period: string;
  key: string;
  amount: number;
  unit: string;
  estimated: boolean;
}
export interface PartInfo {
  at: string;
  state: string;
  error: string | null;
  requests?: number;
}
export interface BudgetData {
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
export interface ForecastData {
  from: string;
  to: string;
  amount: number;
  unit: string;
  low?: number | null;
  high?: number | null;
}
export interface AccountCustomers {
  awsAccountId: string;
  name: string | null;
  customers: Array<{ id: string; name: string }>;
}
export interface Rule {
  awsAccountId: string | null; // null: every account
  tagKey: string;
  tagValue: string;
  customerId: string;
  customer: string;
}

const isCredit = (k: string) => /credit/i.test(k);
const isRefund = (k: string) => /refund/i.test(k);
const isTax = (k: string) => /^tax$/i.test(k);

const monthKey = (d: Date) =>
  new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)).toISOString().slice(0, 10);
const addMonths = (period: string, n: number) => {
  const d = new Date(`${period}T00:00:00Z`);
  return monthKey(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1)));
};
const daysInMonth = (period: string) => {
  const d = new Date(`${period}T00:00:00Z`);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
};

// --- History: 13 months of cost before credits, credits and refunds, by month ---------------------------------------
export interface HistoryMonth {
  period: string;
  gross: number | null; // before credits and refunds (sum of services)
  credits: number | null; // negative
  refunds: number | null; // negative
  tax: number | null;
  net: number | null; // gross + credits + refunds (OpsX sum of AWS numbers)
  estimated: boolean;
  closed: boolean; // a past calendar month (AWS may still finalise it in the first days of the next month)
  change: number | null; // gross vs the previous month, as a fraction
}
export function history(input: {
  services: MonthPoint[]; // month × service, before credits and refunds
  recordTypes: MonthPoint[]; // month × record type
  months: number;
  now: Date;
}): { unit: string; months: HistoryMonth[]; services: Array<{ service: string; total: number; byMonth: Record<string, number> }> } {
  const thisMonth = monthKey(input.now);
  const periods = Array.from({ length: input.months }, (_, i) => addMonths(thisMonth, i - input.months + 1));
  const unit = input.services[0]?.unit ?? input.recordTypes[0]?.unit ?? "USD";
  const sumOf = (rows: MonthPoint[], period: string, f: (k: string) => boolean) => {
    const xs = rows.filter((r) => r.period === period && f(r.key));
    return xs.length ? xs.reduce((m, r) => m + r.amount, 0) : null;
  };
  const out: HistoryMonth[] = [];
  for (const p of periods) {
    const svc = input.services.filter((r) => r.period === p);
    const rt = input.recordTypes.filter((r) => r.period === p);
    // Gross comes from the same read as credits when there is one (record types: usage, tax, fees…), so net is never
    // an old service total minus newer credits. The 13-month service read runs once a day and the record types twice:
    // on 30 Nov that mix showed November at −2.08 net while credits had covered it exactly.
    const rtGross = rt.filter((r) => !isCredit(r.key) && !isRefund(r.key));
    const gross = rtGross.length
      ? rtGross.reduce((m, r) => m + r.amount, 0)
      : svc.length
        ? svc.reduce((m, r) => m + r.amount, 0)
        : null;
    const credits = rt.length ? (sumOf(rt, p, isCredit) ?? 0) : null;
    const refunds = rt.length ? (sumOf(rt, p, isRefund) ?? 0) : null;
    const tax = rt.length ? (sumOf(rt, p, isTax) ?? 0) : null;
    const prev = out.at(-1)?.gross ?? null;
    out.push({
      period: p,
      gross,
      credits,
      refunds,
      tax,
      net: gross === null || credits === null ? null : gross + credits + (refunds ?? 0),
      estimated: svc.some((r) => r.estimated) || rt.some((r) => r.estimated),
      closed: p < thisMonth,
      change: gross !== null && prev !== null && prev > 0 ? (gross - prev) / prev : null,
    });
  }
  const totals = new Map<string, Record<string, number>>();
  for (const r of input.services) {
    if (!periods.includes(r.period)) continue;
    const m = totals.get(r.key) ?? {};
    m[r.period] = (m[r.period] ?? 0) + r.amount;
    totals.set(r.key, m);
  }
  const services = [...totals]
    .map(([service, byMonth]) => ({ service, byMonth, total: Object.values(byMonth).reduce((a, b) => a + b, 0) }))
    .filter((s) => Math.abs(s.total) >= 0.005)
    .sort((a, b) => b.total - a.total);
  return { unit, months: out, services };
}

// --- Budgets: each budget on its own, with what is left (an OpsX subtraction of AWS's two numbers) -----------------
export function budgetsView(budgets: BudgetData[]) {
  return budgets.map((b) => {
    const remaining = b.limit !== null && b.actual !== null ? b.limit - b.actual : null;
    return {
      name: b.name,
      // The budget's figures are for the period AWS Budgets last calculated (for a monthly budget, the month of
      // `updated`): on the 1st this is still last month while the month view has moved on.
      period: b.timeUnit === "MONTHLY" && b.updated ? monthKey(new Date(b.updated)) : null,
      timeUnit: b.timeUnit,
      unit: b.unit,
      limit: b.limit,
      actual: b.actual,
      forecast: b.forecast,
      remaining,
      used: b.limit && b.actual !== null ? b.actual / b.limit : null,
      overNow: remaining !== null && remaining < 0,
      overByForecast: b.limit !== null && b.forecast !== null && b.forecast > b.limit,
      counts: budgetDefinition(b),
      updated: b.updated,
      definition:
        "Remaining = the budget's limit minus AWS Budgets' own spend for it. Each budget counts only what its cost types and filters say, so budgets are never added together or compared with account totals directly.",
    };
  });
}

// --- Credits: as AWS reports them; OpsX adds only how long a balance lasts at last month's rate, labelled ------------
export function creditsView(input: {
  part: PartInfo | undefined;
  credits: Credit[] | null;
  history: HistoryMonth[];
  now: Date;
}) {
  const state = input.part?.state ?? "never";
  const active = (input.credits ?? []).filter(
    (c) =>
      (c.status ?? "ENABLED").toUpperCase() !== "DISABLED" &&
      (!c.expires || Date.parse(c.expires) > input.now.getTime()) &&
      (c.remaining.amount ?? 0) > 0,
  );
  const byCurrency = new Map<string, number>();
  for (const c of active)
    if (c.remaining.amount !== null)
      byCurrency.set(c.remaining.currency ?? "USD", (byCurrency.get(c.remaining.currency ?? "USD") ?? 0) + c.remaining.amount);
  const lastClosed = [...input.history].reverse().find((m) => m.closed && m.credits !== null);
  const monthlyUse = lastClosed?.credits !== null && lastClosed?.credits !== undefined ? -lastClosed.credits : null;
  return {
    state: input.credits === null ? (state === "ok" ? "unavailable" : state) : "ok",
    reason: input.credits === null ? (input.part?.error ?? "Not read yet.") : null,
    readAt: input.part?.state === "ok" ? input.part.at : null,
    credits: (input.credits ?? []).map((c) => {
      const expiresIn = c.expires ? Math.ceil((Date.parse(c.expires) - input.now.getTime()) / 86_400_000) : null;
      // OpsX estimate: at last closed month's credit use, when would this balance run out? Only for a single credit,
      // since AWS doesn't say which credit it applies first.
      const lastsDays =
        monthlyUse && monthlyUse > 0 && c.remaining.amount !== null && active.length === 1 && active[0] === c
          ? Math.floor((c.remaining.amount / monthlyUse) * 30)
          : null;
      return {
        ...c,
        expiresIn,
        runsOutBeforeExpiry: lastsDays !== null && expiresIn !== null ? lastsDays < expiresIn : null,
        lastsDays,
      };
    }),
    remainingByCurrency: Object.fromEntries([...byCurrency].map(([k, v]) => [k, r2(v)])),
    appliedLastClosedMonth: lastClosed ? { period: lastClosed.period, amount: lastClosed.credits } : null,
    definition:
      "Remaining balance and expiry are AWS's own (AWS Billing API GetCredits). Credits applied each month come from Cost Explorer's Credit record type. 'Lasts about' is an OpsX estimate at last closed month's credit use.",
  };
}

// --- This month: actual, forecast, expected total and the payable range ---------------------------------------------
export function thisMonth(input: {
  days: DayPoint[]; // daily, by service, before credits and refunds
  recordTypes: MonthPoint[]; // this month, by record type
  forecast: ForecastData | null;
  remainingCredit: { amount: number; currency: string } | null; // null: unknown
  creditsKnown: boolean;
  /** When the daily cost was last read; a read from before this month began knows nothing about this month. */
  dailyReadAt?: string | null;
  now: Date;
}) {
  const t = new Date(Date.UTC(input.now.getUTCFullYear(), input.now.getUTCMonth(), input.now.getUTCDate()));
  const month = monthKey(t);
  const today = t.toISOString().slice(0, 10);
  const unit = input.days[0]?.unit ?? input.forecast?.unit ?? "USD";
  // Missing is not zero (1 Dec: December showed $0 from a read made on 30 Nov).
  if (input.dailyReadAt !== undefined && (!input.dailyReadAt || input.dailyReadAt.slice(0, 10) < month))
    return {
      month,
      unit,
      notRead: {
        lastRead: input.dailyReadAt ?? null,
        reason: input.dailyReadAt
          ? `Not read yet for this month: the last cost read (${input.dailyReadAt.slice(0, 16).replace("T", " ")} UTC) was before the month began. AWS bills in UTC months.`
          : "Cost has not been read yet.",
      },
      gross: null,
      credits: null,
      refunds: null,
      afterCredits: null,
      estimatedDays: [] as string[],
      forecast: null,
      expected: null,
      payable: null,
    };
  const inMonth = input.days.filter((d) => d.period >= month && d.period <= today);
  const gross = inMonth.reduce((m, d) => m + d.amount, 0);
  const beforeToday = inMonth.filter((d) => d.period < today).reduce((m, d) => m + d.amount, 0);
  const rt = input.recordTypes.filter((r) => r.period === month);
  const credits = rt.filter((r) => isCredit(r.key)).reduce((m, r) => m + r.amount, 0);
  const refunds = rt.filter((r) => isRefund(r.key)).reduce((m, r) => m + r.amount, 0);
  // Not clamped, so it matches the history's net for the same month; the payable range below never goes under zero.
  const afterCredits = rt.length ? gross + credits + refunds : null;
  const f = input.forecast && Number.isFinite(input.forecast.amount) ? input.forecast : null;
  const expected = f
    ? {
        amount: beforeToday + f.amount,
        low: f.low != null ? beforeToday + f.low : null,
        high: f.high != null ? beforeToday + f.high : null,
      }
    : null;
  // Payable range: what this month costs after credits so far, plus the rest of the month. Low assumes remaining
  // credits (AWS's figure) keep covering the rest; with the balance unknown, low assumes they cover all of it. High
  // assumes no more credits apply (for example, they don't cover those services).
  let payable: null | {
    low: number;
    high: number;
    assumptions: string[];
  } = null;
  if (f && afterCredits !== null) {
    const restLow = f.low ?? f.amount;
    const restHigh = f.high ?? f.amount;
    const sameCurrency = !input.remainingCredit || input.remainingCredit.currency === (f.unit || unit);
    const cover = !input.creditsKnown
      ? Infinity
      : input.remainingCredit && sameCurrency
        ? input.remainingCredit.amount
        : 0;
    const paid = Math.max(0, afterCredits);
    const low = paid + Math.max(0, restLow - cover);
    const high = paid + restHigh;
    const assumptions = [
      `So far this month after credits and refunds: ${r2(afterCredits)} ${unit} (AWS numbers).`,
      `Rest of the month: AWS forecast ${r2(f.amount)} ${f.unit}${f.low != null && f.high != null ? `, 80% range ${r2(f.low)} to ${r2(f.high)}` : ""}.`,
      !input.creditsKnown
        ? "The remaining credit balance is unknown, so the low end assumes credits cover the whole rest of the month."
        : cover > 0
          ? `Low end: AWS reports ${r2(cover)} ${input.remainingCredit!.currency} of credit left, assumed to keep covering the rest of the month.`
          : "AWS reports no remaining credit in this currency, so the low end assumes no more credits.",
      "High end: no more credits apply (for example, they don't cover those services).",
      "The invoice can still differ: tax and credits are finalised when AWS closes the month.",
    ];
    payable = { low: r2(low), high: r2(Math.max(low, high)), assumptions };
  }
  return {
    month,
    unit,
    notRead: null as null | { lastRead: string | null; reason: string },
    gross: r2(gross) as number | null,
    credits: rt.length ? r2(credits) : null,
    refunds: rt.length ? r2(refunds) : null,
    afterCredits: afterCredits === null ? null : r2(afterCredits),
    estimatedDays: inMonth.filter((d) => d.estimated).map((d) => d.period).filter((v, i, a) => a.indexOf(v) === i),
    forecast: f,
    expected: expected && {
      amount: r2(expected.amount),
      low: expected.low === null ? null : r2(expected.low),
      high: expected.high === null ? null : r2(expected.high),
    },
    payable,
  };
}

// --- Why it changed: the last two closed months, by service and by usage type --------------------------------------
// AWS's own monthly figures before credits; OpsX only subtracts. The biggest movers first, both directions.
export function monthChange(input: {
  services: Array<{ service: string; byMonth: Record<string, number> }>;
  usageTypes: MonthPoint[];
  now: Date;
}) {
  const to = addMonths(monthKey(input.now), -1);
  const from = addMonths(to, -1);
  const rows = (pairs: Array<{ key: string; from: number; to: number }>) =>
    pairs
      .map((p) => ({ ...p, from: r2(p.from), to: r2(p.to), diff: r2(p.to - p.from) }))
      .filter((p) => Math.abs(p.diff) >= 0.01)
      .sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff))
      .slice(0, 12);
  const services = rows(
    input.services.map((s) => ({ key: s.service, from: s.byMonth[from] ?? 0, to: s.byMonth[to] ?? 0 })),
  );
  const ut = new Map<string, { from: number; to: number }>();
  for (const u of input.usageTypes) {
    if (u.period !== from && u.period !== to) continue;
    const v = ut.get(u.key) ?? { from: 0, to: 0 };
    if (u.period === from) v.from += u.amount;
    else v.to += u.amount;
    ut.set(u.key, v);
  }
  const fromTotal = input.services.reduce((m, s) => m + (s.byMonth[from] ?? 0), 0);
  const toTotal = input.services.reduce((m, s) => m + (s.byMonth[to] ?? 0), 0);
  return {
    from,
    to,
    total: { from: r2(fromTotal), to: r2(toTotal), diff: r2(toTotal - fromTotal) },
    services,
    usageTypes: rows([...ut].map(([key, v]) => ({ key, ...v }))),
    usageTypesRead: input.usageTypes.some((u) => u.period === to),
    definition:
      "Cost before credits and refunds for the two last full calendar months (AWS Cost Explorer, by service and by usage type). A change is a fact; why it happened is shown separately and stays a hypothesis unless a change record supports it.",
  };
}

// --- Customer allocation ------------------------------------------------------------------------------------------
export interface AllocationRow {
  period: string;
  key: string; // "<account>" or "<account> / <tagKey>$<value>"
  amount: number;
  unit: string;
  estimated: boolean;
}
export function parseAllocationKey(key: string): { account: string; tagKey: string | null; tagValue: string | null } {
  const [account, tag] = key.split(" / ");
  if (!tag) return { account: account ?? key, tagKey: null, tagValue: null };
  const i = tag.indexOf("$");
  return i < 0
    ? { account: account!, tagKey: tag, tagValue: null }
    : { account: account!, tagKey: tag.slice(0, i), tagValue: tag.slice(i + 1) || null };
}

export function allocate(input: {
  rows: AllocationRow[];
  period: string;
  accounts: AccountCustomers[];
  rules: Rule[];
  key: string | null;
  unusedKeys: string[];
}) {
  const rows = input.rows.filter((r) => r.period === input.period);
  const unit = rows[0]?.unit ?? "USD";
  const acct = new Map(input.accounts.map((a) => [a.awsAccountId, a]));
  const customers = new Map<string, { id: string; name: string; amount: number; byAccount: number; byTag: number; how: Set<string> }>();
  const add = (id: string, name: string, amount: number, via: "account" | "tag", how: string) => {
    const c = customers.get(id) ?? { id, name, amount: 0, byAccount: 0, byTag: 0, how: new Set<string>() };
    c.amount += amount;
    if (via === "account") c.byAccount += amount;
    else c.byTag += amount;
    c.how.add(how);
    customers.set(id, c);
  };
  const shared = new Map<string, { account: string; name: string | null; amount: number; customers: string[]; reason: string }>();
  const unattributed = new Map<string, { account: string; name: string | null; amount: number; reason: string }>();
  let total = 0;
  let inMixed = 0; // cost in accounts that need a tag to say whose it is
  let tagged = 0; // of which a rule assigned it
  for (const r of rows) {
    total += r.amount;
    const k = parseAllocationKey(r.key);
    const a = acct.get(k.account);
    const owners = a?.customers ?? [];
    if (owners.length === 1) {
      add(owners[0]!.id, owners[0]!.name, r.amount, "account", `account ${k.account} belongs only to ${owners[0]!.name}`);
      continue;
    }
    inMixed += r.amount;
    const matches =
      k.tagKey && k.tagValue !== null
        ? input.rules.filter(
            (x) =>
              x.tagKey === k.tagKey &&
              x.tagValue === k.tagValue &&
              (x.awsAccountId === null || x.awsAccountId === k.account),
          )
        : [];
    const ids = [...new Set(matches.map((m) => m.customerId))];
    if (ids.length === 1) {
      tagged += r.amount;
      add(ids[0]!, matches[0]!.customer, r.amount, "tag", `tag ${k.tagKey} = ${k.tagValue}`);
      continue;
    }
    const tagWords =
      ids.length > 1
        ? `rules give tag ${k.tagKey} = ${k.tagValue} to several customers (conflict)`
        : k.tagValue !== null
          ? `tag ${k.tagKey} = ${k.tagValue} has no rule`
          : input.key
            ? `no ${input.key} tag`
            : "no allocation tag key";
    if (owners.length > 1 && ids.length <= 1) {
      const s = shared.get(k.account) ?? {
        account: k.account,
        name: a?.name ?? null,
        amount: 0,
        customers: owners.map((o) => o.name),
        reason: `account shared by ${owners.map((o) => o.name).join(", ")}`,
      };
      s.amount += r.amount;
      shared.set(k.account, s);
    } else {
      const reason = !a ? "account not registered in OpsX" : owners.length === 0 ? "account has no customer" : "";
      const id = `${k.account}|${tagWords}`;
      const u = unattributed.get(id) ?? {
        account: k.account,
        name: a?.name ?? null,
        amount: 0,
        reason: [reason, tagWords].filter(Boolean).join("; "),
      };
      u.amount += r.amount;
      unattributed.set(id, u);
    }
  }
  const list = [...customers.values()]
    .map((c) => ({ ...c, amount: r2(c.amount), byAccount: r2(c.byAccount), byTag: r2(c.byTag), how: [...c.how] }))
    .sort((a, b) => b.amount - a.amount);
  const sharedList = [...shared.values()].map((s) => ({ ...s, amount: r2(s.amount) })).sort((a, b) => b.amount - a.amount);
  const unList = [...unattributed.values()].map((s) => ({ ...s, amount: r2(s.amount) })).sort((a, b) => b.amount - a.amount);
  const sum = (xs: Array<{ amount: number }>) => xs.reduce((m, x) => m + x.amount, 0);
  return {
    period: input.period,
    unit,
    total: r2(total),
    estimated: rows.some((r) => r.estimated),
    key: input.key,
    unusedKeys: input.unusedKeys,
    customers: list,
    shared: { amount: r2(sum(sharedList)), accounts: sharedList },
    unattributed: { amount: r2(sum(unList)), items: unList },
    // Of the cost that needs a tag (accounts with no or several customers), the share a rule assigned.
    tagCoverage: inMixed > 0.005 ? tagged / inMixed : null,
    // Buckets always add up to the total (rounding aside).
    checks: r2(total - sum(list) - sum(sharedList) - sum(unList)),
    definition:
      "AWS cost before credits and refunds, attributed by OpsX rules: an account that belongs to one customer, or an approved tag rule on the allocation tag key. This is not what a customer is charged. Cost no rule assigns stays shared or unattributed and is never split by a guessed ratio.",
  };
}

// --- Freshness: every part with its read time and state, and AWS's own delays ---------------------------------------
export const PART_LABEL: Record<string, string> = {
  daily: "Daily cost by service",
  by_region: "Monthly cost by Region",
  by_account: "Monthly cost by account",
  by_record_type: "Monthly charges, credits and refunds",
  by_usage_type: "Monthly cost by usage type",
  forecast: "AWS forecast",
  anomalies: "AWS anomaly detection",
  budgets: "AWS Budgets",
  freetier: "Free Tier usage",
  recommendations: "Cost Optimization Hub recommendations",
  history: "13-month cost by service",
  allocation: "Cost by account and allocation tag",
  credits: "Credits (balance and expiry)",
};
export function freshness(parts: Record<string, PartInfo | undefined>, now: Date) {
  return Object.keys(PART_LABEL).map((id) => {
    const p = parts[id];
    return {
      id,
      label: PART_LABEL[id]!,
      state: p?.state ?? "never",
      at: p?.at ?? null,
      ageHours: p?.at ? Math.round(((now.getTime() - Date.parse(p.at)) / 3_600_000) * 10) / 10 : null,
      error: p?.error ?? null,
      requests: p?.requests ?? 0,
    };
  });
}
export const AWS_DELAYS = [
  "Cost Explorer updates cost at least once a day, so the latest day can be up to about 24 hours behind.",
  "Days and months AWS marks as estimated still change; a month is final only after AWS closes the bill early in the next month.",
  "AWS Budgets recalculates on its own schedule and can lag Cost Explorer by several hours.",
  "A cost allocation tag counts only from the day it was activated in the Billing console; earlier cost has no tag.",
];
