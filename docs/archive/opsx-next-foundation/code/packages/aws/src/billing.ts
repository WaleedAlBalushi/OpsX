import { BudgetsClient, DescribeBudgetsCommand } from "@aws-sdk/client-budgets";
import {
  CostExplorerClient,
  GetCostAndUsageCommand,
  GetCostForecastCommand,
  type Expression,
  type ResultByTime,
} from "@aws-sdk/client-cost-explorer";
import { classify } from "./client";
import type { CollectCtx } from "./collectors/types";

// Cost Intelligence (Phase 2c part 2). Ported from OpsX v2 `aws/billing.ts`: the pure parts (dates, `pointsOf`,
// `summarize`, failure kinds) unchanged; the reading rewritten around the ledger. Every amount is AWS's own number,
// with AWS's "estimated" flag; OpsX only compares them and labels the comparison as its own. Cost Explorer charges
// per request (each page counts), so every request first asks the daily cap.

export const BILLING_REGION = "us-east-1"; // Cost Explorer and Budgets endpoints
export const BILLING_TASK = { id: "billing.costs", title: "Cost and budgets", intervalMin: 24 * 60 } as const;
export const BILLING_ACTIONS: Array<[string, string]> = [
  ["ce:GetCostAndUsage", "Daily cost by service and monthly record types (charged per request)"],
  ["ce:GetCostForecast", "AWS's month-end forecast (charged per request)"],
  ["budgets:ViewBudget", "Budgets and their thresholds"],
];

/** The extra policy statement a connection gets only when billing is switched on. */
export function billingStatement() {
  return { Sid: "OpsXReadOnlyBilling", Effect: "Allow", Action: BILLING_ACTIONS.map(([a]) => a), Resource: "*" };
}

// --- Dates (UTC, as Cost Explorer uses) ---------------------------------------------------------------------------------
export const ymd = (d: Date) => d.toISOString().slice(0, 10);
export const monthStart = (d: Date, back = 0) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - back, 1));
export const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000);
export const utcDay = (d = new Date()) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));

// --- Request cap --------------------------------------------------------------------------------------------------------
export class CapReached extends Error {
  constructor() {
    super("Today's Cost Explorer request cap is used up.");
    this.name = "CapReached";
  }
}

/** A gate that allows at most `cap - usedToday` more Cost Explorer requests in this run. */
export function requestGate(cap: number, usedToday: number): { take(): void; used(): number } {
  let used = 0;
  return {
    take() {
      if (usedToday + used >= cap) throw new CapReached();
      used++;
    },
    used: () => used,
  };
}

// --- Parsing (pure) -----------------------------------------------------------------------------------------------------
export interface Point {
  period: string;
  key: string;
  amount: number;
  unit: string;
  estimated: boolean;
}

export function pointsOf(results: ResultByTime[] | undefined, metric = "UnblendedCost"): Point[] {
  const out: Point[] = [];
  for (const r of results ?? []) {
    const period = r.TimePeriod?.Start;
    if (!period) continue;
    for (const g of r.Groups ?? []) {
      const m = g.Metrics?.[metric];
      const amount = Number(m?.Amount);
      if (!Number.isFinite(amount)) continue;
      out.push({
        period,
        key: (g.Keys ?? []).join(" / ") || "(none)",
        amount,
        unit: m?.Unit ?? "USD",
        estimated: !!r.Estimated,
      });
    }
  }
  return out;
}

export type PartState = "ok" | "denied" | "not_enabled" | "failed" | "cap";

export function billingFailure(e: unknown): { state: PartState; error: string } {
  if ((e as Error)?.name === "CapReached") return { state: "cap", error: "Daily Cost Explorer request cap reached." };
  const k = classify(e);
  const msg = `${k.code}: ${k.message}`.slice(0, 300);
  if (
    /not enabled for cost explorer|DataUnavailable|not enrolled|enroll|opt.?in|not eligible/i.test(k.message) ||
    /DataUnavailable/i.test(k.code)
  )
    return { state: "not_enabled", error: msg };
  if (k.kind === "permission") return { state: "denied", error: msg };
  return { state: "failed", error: msg };
}

// --- Reading ------------------------------------------------------------------------------------------------------------
export interface Forecast {
  from: string;
  to: string;
  amount: number | null;
  unit: string;
  low: number | null;
  high: number | null;
}

export interface AwsBudget {
  name: string;
  type: string | null;
  timeUnit: string | null;
  limit: number | null;
  unit: string | null;
  actual: number | null;
  forecast: number | null;
  costTypes: unknown;
  filters: unknown;
}

export interface BillingRead {
  daily: Point[] | null;
  recordTypes: Point[] | null;
  forecast: Forecast | null;
  budgets: AwsBudget[] | null;
  parts: Record<string, { state: PartState; error: string | null; requests: number }>;
  dailyFrom: string;
  monthFrom: string;
}

/** One billing refresh, part by part. A part that fails (or hits the cap) is recorded; the others go on. */
export async function readBilling(
  ctx: CollectCtx,
  accountId: string,
  gate: ReturnType<typeof requestGate>,
  now = new Date(),
): Promise<BillingRead> {
  const ce = ctx.client(CostExplorerClient, BILLING_REGION);
  const budgets = ctx.client(BudgetsClient, BILLING_REGION);
  const today = utcDay(now);
  const dailyFrom = ymd(monthStart(today, 1));
  const monthFrom = ymd(monthStart(today, 1));
  const nextMonth = ymd(monthStart(today, -1));
  const tomorrow = ymd(addDays(today, 1));
  const out: BillingRead = {
    daily: null,
    recordTypes: null,
    forecast: null,
    budgets: null,
    parts: {},
    dailyFrom,
    monthFrom,
  };

  const part = async <T>(name: string, fn: () => Promise<T>): Promise<T | null> => {
    const before = gate.used();
    try {
      const v = await fn();
      out.parts[name] = { state: "ok", error: null, requests: gate.used() - before };
      return v;
    } catch (e) {
      out.parts[name] = { ...billingFailure(e), requests: gate.used() - before };
      return null;
    }
  };
  const costQuery = async (
    start: string,
    end: string,
    granularity: "DAILY" | "MONTHLY",
    groupBy: string,
    filter?: Expression,
  ) => {
    const all: ResultByTime[] = [];
    let token: string | undefined;
    for (let page = 0; page < 5; page++) {
      gate.take();
      const o = await ce.send(
        new GetCostAndUsageCommand({
          TimePeriod: { Start: start, End: end },
          Granularity: granularity,
          Metrics: ["UnblendedCost"],
          GroupBy: [{ Type: "DIMENSION", Key: groupBy }],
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

  // What each service used, before credits and refunds (those come from the record types).
  out.daily = await part("daily", () =>
    costQuery(dailyFrom, tomorrow, "DAILY", "SERVICE", {
      Not: { Dimensions: { Key: "RECORD_TYPE", Values: ["Credit", "Refund"] } },
    }),
  );
  out.recordTypes = await part("record_types", () => costQuery(monthFrom, nextMonth, "MONTHLY", "RECORD_TYPE"));
  out.forecast = await part("forecast", async () => {
    gate.take();
    const o = await ce.send(
      new GetCostForecastCommand({
        TimePeriod: { Start: ymd(today), End: nextMonth },
        Metric: "UNBLENDED_COST",
        Granularity: "MONTHLY",
        PredictionIntervalLevel: 80,
      }),
    );
    const r = o.ForecastResultsByTime?.[0];
    const num = (v: string | undefined) => (v !== undefined && Number.isFinite(Number(v)) ? Number(v) : null);
    return {
      from: ymd(today),
      to: nextMonth,
      amount: num(o.Total?.Amount),
      unit: o.Total?.Unit ?? "USD",
      low: num(r?.PredictionIntervalLowerBound),
      high: num(r?.PredictionIntervalUpperBound),
    };
  });
  // Budgets: not Cost Explorer, not counted against its cap.
  out.budgets = await part("budgets", async () => {
    const o = await budgets.send(new DescribeBudgetsCommand({ AccountId: accountId, MaxResults: 100 }));
    const n = (a?: { Amount?: string }) =>
      a?.Amount !== undefined && Number.isFinite(Number(a.Amount)) ? Number(a.Amount) : null;
    return (o.Budgets ?? []).map((x) => ({
      name: x.BudgetName ?? "(unnamed)",
      type: x.BudgetType ?? null,
      timeUnit: x.TimeUnit ?? null,
      limit: n(x.BudgetLimit),
      unit: x.BudgetLimit?.Unit ?? null,
      actual: n(x.CalculatedSpend?.ActualSpend),
      forecast: n(x.CalculatedSpend?.ForecastedSpend),
      // What the budget counts decides why it differs from Cost Explorer totals.
      costTypes: x.CostTypes ?? null,
      filters: x.CostFilters ?? null,
    }));
  });
  return out;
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
  const t = utcDay(now);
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
    days.filter((d) => d.period >= from && d.period < to && (!key || d.key === key)).reduce((m, d) => m + d.amount, 0);
  const tomorrow = ymd(addDays(t, 1));
  const mtd = sum(thisMonth, tomorrow);
  const prevSame = sum(lastMonth, samePeriodEnd);
  const prevMonth = sum(lastMonth, thisMonth);
  const services = [...new Set(days.map((d) => d.key))]
    .map((key) => ({ service: key, mtd: sum(thisMonth, tomorrow, key), prevSame: sum(lastMonth, samePeriodEnd, key) }))
    .filter((s) => s.mtd > 0.0049 || s.prevSame > 0.0049)
    .sort((a, b) => b.mtd - a.mtd);
  // Spending increases: last 7 complete days against the 7 before, per service, from AWS's daily numbers.
  const d7 = ymd(addDays(t, -7));
  const d14 = ymd(addDays(t, -14));
  const today = ymd(t);
  const increases = services
    .map((s) => ({ service: s.service, last7: sum(d7, today, s.service), prev7: sum(d14, d7, s.service) }))
    .filter((s) => s.last7 >= 1 && s.last7 - s.prev7 >= Math.max(1, 0.3 * s.prev7))
    .map((s) => ({ ...s, change: s.prev7 > 0 ? (s.last7 - s.prev7) / s.prev7 : null }))
    .sort((a, b) => b.last7 - b.prev7 - (a.last7 - a.prev7));
  return {
    unit,
    mtd,
    prevSame,
    prevMonth,
    daily: [...byDay].map(([day, v]) => ({ day, ...v })).sort((a, b) => a.day.localeCompare(b.day)),
    services,
    increases,
    window: { thisMonth, lastMonth, samePeriodEnd, d7, d14, today },
  };
}

// --- OpsX's own AWS cost (D10 targets) ----------------------------------------------------------------------------------
export const TARGETS = { usdPerMonth: 5, eventsPerMonth: 150_000 } as const;

/**
 * A 30-day projection from measured ledger days (labelled as a projection). Each OpsX API call is one CloudTrail
 * management event in the customer account, so calls double as the event estimate.
 */
export function projectOwnCost(days: { day: string; calls: number; usd: number }[]) {
  const n = days.length;
  const calls = days.reduce((s, d) => s + d.calls, 0);
  const usd = days.reduce((s, d) => s + d.usd, 0);
  const perMonth = (v: number) => (n ? (v / n) * 30 : null);
  const usdMonth = perMonth(usd);
  const eventsMonth = perMonth(calls);
  return {
    days: n,
    calls,
    usd,
    usdPerMonth: usdMonth,
    eventsPerMonth: eventsMonth,
    withinTargets:
      n >= 7 && usdMonth !== null && eventsMonth !== null
        ? usdMonth <= TARGETS.usdPerMonth && eventsMonth <= TARGETS.eventsPerMonth
        : null,
  };
}
