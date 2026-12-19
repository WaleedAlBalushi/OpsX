import { Controller, Get, Query } from "@nestjs/common";
import type { BillingPartState, CostOverview } from "@opsx/contracts";
import { projectOwnCost, summarize, TARGETS, type DayRow } from "@opsx/aws";
import { isUuid } from "@opsx/db";
import { Auth } from "./auth/guard";
import { ctxOf, type AuthContext } from "./auth/session";
import { inContext } from "./db";
import { problems } from "./http";

// Cost Intelligence (Phase 2c part 2). Three kinds of number, never mixed: `aws` = AWS's own billing figures (with its
// estimated flag), `opsx` = OpsX's comparisons of those figures, `own` = OpsX's measured cost of reading this account
// (the ledger), with a 30-day projection labelled as such.

@Controller("aws/cost")
export class CostController {
  @Get()
  async overview(@Auth() a: AuthContext, @Query("connection") connection?: string): Promise<CostOverview> {
    if (connection && !isUuid(connection)) throw problems.notFound("That AWS connection");
    return inContext(ctxOf(a), async (tx) => {
      const connections = await tx.query<CostOverview["connections"][number]>(
        `SELECT c.id, c.tenant_id, e.name AS environment_name, t.name AS tenant_name, c.billing_enabled
         FROM aws_connections c JOIN environments e ON e.id = c.environment_id JOIN tenants t ON t.id = c.tenant_id
         ORDER BY c.billing_enabled DESC, t.name, e.name`,
      );
      const chosen = connection ? connections.find((c) => c.id === connection) : connections[0];
      if (connection && !chosen) throw problems.notFound("That AWS connection");
      const empty: CostOverview = {
        connections,
        connectionId: chosen?.id ?? null,
        billingEnabled: false,
        refreshedAt: null,
        parts: {},
        ce: { usedToday: 0, cap: 0 },
        aws: null,
        opsx: null,
        own: {
          days: 0,
          calls: 0,
          usd: 0,
          usdPerMonth: null,
          eventsPerMonth: null,
          withinTargets: null,
          targets: { ...TARGETS },
          byService: [],
        },
      };
      if (!chosen) return empty;
      const id = chosen.id;

      // OpsX's own cost: the last 7 complete UTC days of the ledger (today is still growing, so it's left out).
      const ownDays = await tx.query<{ day: string; calls: number; usd: number }>(
        `SELECT day::text, sum(calls)::int AS calls, sum(est_usd)::float8 AS usd FROM api_call_ledger
         WHERE connection_id = $1 AND day < (now() AT TIME ZONE 'UTC')::date AND day >= (now() AT TIME ZONE 'UTC')::date - 7
         GROUP BY day ORDER BY day`,
        [id],
      );
      const byService = await tx.query<CostOverview["own"]["byService"][number]>(
        `SELECT service, operation, sum(calls)::int AS calls, sum(est_usd)::float8 AS usd FROM api_call_ledger
         WHERE connection_id = $1 AND day < (now() AT TIME ZONE 'UTC')::date AND day >= (now() AT TIME ZONE 'UTC')::date - 7
         GROUP BY service, operation ORDER BY sum(est_usd) DESC, sum(calls) DESC LIMIT 15`,
        [id],
      );
      const own = { ...projectOwnCost(ownDays), targets: { ...TARGETS }, byService };

      const conn = await tx.one<{
        billing_refreshed_at: string | null;
        billing_parts: CostOverview["parts"];
        ce_requests_per_day: number;
      }>("SELECT billing_refreshed_at, billing_parts, ce_requests_per_day FROM aws_connections WHERE id = $1", [id]);
      const usedToday = (await tx.one<{ n: number }>(
        `SELECT coalesce(sum(calls), 0)::int AS n FROM api_call_ledger
         WHERE connection_id = $1 AND day = (now() AT TIME ZONE 'UTC')::date AND service = 'CostExplorer'`,
        [id],
      ))!.n;
      const base = {
        ...empty,
        billingEnabled: chosen.billing_enabled,
        own,
        ce: { usedToday, cap: conn!.ce_requests_per_day },
      };
      if (!chosen.billing_enabled) return base;

      const days = await tx.query<DayRow>(
        `SELECT period::text, key, amount::float8 AS amount, unit, estimated FROM aws_cost_points
         WHERE connection_id = $1 AND granularity = 'day' AND dimension = 'service' ORDER BY period`,
        [id],
      );
      const recordTypes = await tx.query<{ key: string; amount: number }>(
        `SELECT key, amount::float8 AS amount FROM aws_cost_points
         WHERE connection_id = $1 AND granularity = 'month' AND dimension = 'record_type'
           AND period = date_trunc('month', now() AT TIME ZONE 'UTC')::date ORDER BY amount DESC`,
        [id],
      );
      const data = await tx.query<{ part: string; data: unknown; read_at: string }>(
        "SELECT part, data, read_at FROM aws_billing_data WHERE connection_id = $1",
        [id],
      );
      const forecastRow = data.find((d) => d.part === "forecast");
      const budgetsRow = data.find((d) => d.part === "budgets");
      const parts = conn!.billing_parts as Record<
        string,
        { state: BillingPartState; error: string | null; requests: number }
      >;
      if (!days.length) return { ...base, refreshedAt: conn!.billing_refreshed_at, parts };
      const s = summarize(days);
      return {
        ...base,
        refreshedAt: conn!.billing_refreshed_at,
        parts,
        aws: {
          unit: s.unit,
          mtd: s.mtd,
          daily: s.daily,
          services: s.services,
          recordTypes,
          forecast: forecastRow
            ? {
                ...(forecastRow.data as NonNullable<NonNullable<CostOverview["aws"]>["forecast"]>),
                readAt: forecastRow.read_at,
              }
            : null,
          budgets: (budgetsRow?.data as NonNullable<CostOverview["aws"]>["budgets"]) ?? null,
        },
        opsx: { prevSame: s.prevSame, prevMonth: s.prevMonth, increases: s.increases, window: s.window },
      };
    });
  }
}
