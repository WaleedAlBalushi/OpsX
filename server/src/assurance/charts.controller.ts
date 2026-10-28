import {
  Controller,
  Get,
  NotFoundException,
  Param,
  Query,
} from "@nestjs/common";
import { one, query } from "../db";
import {
  readLicenceHourly,
  readResourceHistory,
} from "../connectors/splunk-reads";
import { uuid } from "../validate";
import { BASELINE_KINDS } from "./baseline";
import { Condition, dayStart, overall } from "./checks";
import { loadSplunkTarget } from "./discovery";
import { concludeHealth } from "./playbooks";

// Data for charts and diagrams. Everything comes from stored results or a live read-only Splunk search;
// a missing value stays null (drawn as a gap), never 0.

const STALE_MINUTES = 15;
const TELEMETRY = ["telemetry_index", "telemetry_host", "telemetry_sourcetype"];
const SERVICE = ["ingestion_allowance", "index_retention"];

// Live Splunk reads for charts are cached briefly so a page refresh does not search again.
const cache = new Map<string, { at: number; value: unknown }>();
async function cached<T>(
  key: string,
  ms: number,
  load: () => Promise<T>,
): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ms) return hit.value as T;
  const value = await load();
  cache.set(key, { at: Date.now(), value });
  return value;
}

async function ownConnectionId(
  customerId: string,
  index: string,
): Promise<string | null> {
  const row = await one<{ id: string }>(
    `SELECT f.connection_id AS id FROM discovered_facts f JOIN connections k ON k.id = f.connection_id
     WHERE f.kind IN ('index_activity', 'index_config') AND f.subject = $1 AND k.customer_id = $2
     ORDER BY f.observed_at DESC LIMIT 1`,
    [index, customerId],
  );
  return row?.id ?? null;
}

interface Latest {
  item_id: string;
  customer_id: string;
  kind: string;
  condition: Condition;
}

async function latestResults(): Promise<Latest[]> {
  return query<Latest>(
    `SELECT b.id AS item_id, b.customer_id, b.kind,
       CASE WHEN r.evaluated_at IS NULL OR r.evaluated_at < NOW() - make_interval(mins => $1) THEN 'unknown'
            ELSE r.condition::text END AS condition
     FROM baseline_items b
     LEFT JOIN LATERAL (SELECT condition, evaluated_at FROM assurance_results
                        WHERE baseline_item_id = b.id ORDER BY evaluated_at DESC LIMIT 1) r ON true
     WHERE b.status = 'approved' AND b.kind = ANY($2)`,
    [
      STALE_MINUTES,
      Object.keys(BASELINE_KINDS).filter(
        (k) => BASELINE_KINDS[k as keyof typeof BASELINE_KINDS].evaluated,
      ),
    ],
  );
}

@Controller()
export class ChartsController {
  // Home · Control Tower: "Are we delivering what we promised — and what proves it?"
  @Get("control-tower")
  async controlTower(@Query("days") daysRaw?: string) {
    const days = [1, 7, 30].includes(Number(daysRaw)) ? Number(daysRaw) : 30;
    const customers = await query<{
      id: string;
      name: string;
      status: string;
      timezone: string;
    }>("SELECT id, name, status, timezone FROM customers ORDER BY lower(name)");
    const latest = await latestResults();
    const health = await query<{
      id: string;
      name: string;
      customer_id: string | null;
      customer_name: string | null;
      status: string;
      condition: string | null;
      explanation: string | null;
      observed_at: string | null;
    }>(
      `SELECT k.id, k.name, k.customer_id, c.name AS customer_name, k.status,
         CASE WHEN f.observed_at < NOW() - make_interval(mins => $1) THEN 'unknown' ELSE f.value->>'condition' END AS condition,
         f.value->>'explanation' AS explanation, f.observed_at
       FROM connections k LEFT JOIN customers c ON c.id = k.customer_id
       LEFT JOIN discovered_facts f ON f.connection_id = k.id AND f.kind = 'health_report'
       WHERE k.kind = 'splunk' ORDER BY lower(k.name)`,
      [STALE_MINUTES],
    );
    const slo = await query<{
      customer_id: string;
      healthy: number;
      total: number;
    }>(
      `SELECT r.customer_id, count(*) FILTER (WHERE r.condition = 'healthy')::int AS healthy, count(*)::int AS total
       FROM assurance_results r JOIN baseline_items b ON b.id = r.baseline_item_id
       WHERE r.evaluated_at > NOW() - make_interval(days => $1) AND b.kind = ANY($2)
       GROUP BY r.customer_id`,
      [days, TELEMETRY],
    );
    // Per bucket (hour for 24 h, day otherwise): share of telemetry results that were Healthy. No results → null.
    const series = await query<{
      bucket: string;
      healthy: number;
      total: number;
    }>(
      `SELECT date_trunc($3::text, r.evaluated_at) AS bucket,
         count(*) FILTER (WHERE r.condition = 'healthy')::int AS healthy, count(*)::int AS total
       FROM assurance_results r JOIN baseline_items b ON b.id = r.baseline_item_id
       WHERE r.evaluated_at > NOW() - make_interval(days => $1) AND b.kind = ANY($2)
       GROUP BY 1 ORDER BY 1`,
      [days, TELEMETRY, days === 1 ? "hour" : "day"],
    );
    const issues = await query<{
      customer_id: string | null;
      condition: string;
      n: number;
    }>(
      "SELECT customer_id, condition::text, count(*)::int AS n FROM issues WHERE closed_at IS NULL GROUP BY 1, 2",
    );

    const area = (customerId: string, kinds: string[]) => {
      const c = latest
        .filter((l) => l.customer_id === customerId && kinds.includes(l.kind))
        .map((l) => l.condition);
      return c.length ? overall(c) : null;
    };
    const rows = customers.map((c) => {
      const infra = health
        .filter((h) => h.customer_id === c.id)
        .map((h) => (h.condition ?? "unknown") as Condition);
      const s = slo.find((x) => x.customer_id === c.id);
      return {
        id: c.id,
        name: c.name,
        status: c.status,
        telemetry: area(c.id, TELEMETRY),
        service: area(c.id, SERVICE),
        infrastructure: infra.length ? overall(infra) : null,
        slo:
          s && s.total ? Math.round((s.healthy / s.total) * 1000) / 10 : null,
        sloResults: s?.total ?? 0,
        openIssues: issues
          .filter((i) => i.customer_id === c.id)
          .reduce((n, i) => n + i.n, 0),
      };
    });
    const checked = rows.filter(
      (r) => r.telemetry || r.service || r.infrastructure,
    );
    const onPromise = checked.filter((r) =>
      [r.telemetry, r.service, r.infrastructure].every(
        (x) => x === null || x === "healthy",
      ),
    );
    const all = slo.reduce(
      (t, s) => ({ h: t.h + s.healthy, n: t.n + s.total }),
      { h: 0, n: 0 },
    );
    return {
      days,
      kpis: {
        onPromise: onPromise.length,
        checkedCustomers: checked.length,
        slo: all.n ? Math.round((all.h / all.n) * 1000) / 10 : null,
        sloResults: all.n,
        openIssues: issues.reduce((n, i) => n + i.n, 0),
        brokenIssues: issues
          .filter((i) => i.condition === "broken")
          .reduce((n, i) => n + i.n, 0),
        visibilityGaps: latest.filter((l) => l.condition === "unknown").length,
        evaluated: latest.length,
      },
      customers: rows,
      estate: health,
      series: series.map((s) => ({
        bucket: s.bucket,
        percent: s.total ? Math.round((s.healthy / s.total) * 1000) / 10 : null,
        results: s.total,
      })),
      lastCheck:
        (
          await one<{ at: string | null }>(
            "SELECT max(evaluated_at) AS at FROM assurance_results",
          )
        )?.at ?? null,
    };
  }

  // Issues · Why?: one issue with its evidence history, investigation and timeline.
  @Get("issues/:id")
  async issue(@Param("id") id: string) {
    const i = await one<
      Record<string, unknown> & {
        baseline_item_id: string | null;
        connection_id: string | null;
        customer_id: string | null;
        condition: string;
        explanation: string;
        opened_at: string;
      }
    >(
      `SELECT i.*, c.name AS customer_name, c.status AS customer_status, c.timezone, k.name AS connection_name,
         b.kind, b.subject, b.expected_value::float8 AS expected_value, b.unit
       FROM issues i LEFT JOIN customers c ON c.id = i.customer_id LEFT JOIN connections k ON k.id = i.connection_id
       LEFT JOIN baseline_items b ON b.id = i.baseline_item_id WHERE i.id = $1`,
      [uuid(id)],
    );
    if (!i) throw new NotFoundException();
    const history = i.baseline_item_id
      ? await query(
          `SELECT evaluated_at, condition, actual, (detail->>'silentMinutes')::float8 AS silent_minutes,
             (detail->>'usedMib')::float8 AS used_mib
           FROM assurance_results WHERE baseline_item_id = $1 AND evaluated_at > NOW() - interval '24 hours'
           ORDER BY evaluated_at`,
          [i.baseline_item_id],
        )
      : [];
    const sameCause = await one<{ n: number }>(
      `SELECT count(*)::int AS n FROM issues WHERE closed_at IS NULL AND id <> $1
         AND customer_id IS NOT DISTINCT FROM $2 AND condition = $3 AND explanation = $4`,
      [id, i.customer_id, i.condition, i.explanation],
    );
    const changes = await query(
      "SELECT id, title, status, requested_at FROM change_requests WHERE issue_id = $1 ORDER BY requested_at",
      [id],
    );
    const events = await query(
      `SELECT at, actor_label, action FROM audit_log WHERE target_type = 'issue' AND target_id = $1 ORDER BY at`,
      [id],
    );
    const health = i.connection_id
      ? await one(
          "SELECT value, observed_at FROM discovered_facts WHERE connection_id = $1 AND kind = 'health_report'",
          [i.connection_id],
        )
      : null;
    return {
      issue: i,
      label: i.kind
        ? (BASELINE_KINDS[i.kind as keyof typeof BASELINE_KINDS]?.label ??
          i.kind)
        : "Splunk health report",
      history,
      sameCause: sameCause?.n ?? 0,
      changes,
      events,
      health,
    };
  }

  // Telemetry · Ingestion & licence: MiB per customer day for 30 days, from Splunk's licence usage log.
  @Get("telemetry/licence")
  async licence(@Query("customerId") customerId: string) {
    const c = await one<{ id: string; name: string; timezone: string }>(
      "SELECT id, name, timezone FROM customers WHERE id = $1",
      [uuid(customerId ?? "")],
    );
    if (!c) throw new NotFoundException();
    const items = await query<{ id: string; subject: string; value: number }>(
      `SELECT id, subject, expected_value::float8 AS value FROM baseline_items
       WHERE customer_id = $1 AND kind = 'ingestion_allowance' AND status = 'approved' ORDER BY subject`,
      [c.id],
    );
    const out = [];
    for (const item of items) {
      const latest = await one<{
        condition: string;
        actual: string | null;
        explanation: string;
        detail: Record<string, unknown>;
        evaluated_at: string;
      }>(
        `SELECT condition, actual, explanation, detail, evaluated_at FROM assurance_results
         WHERE baseline_item_id = $1 ORDER BY evaluated_at DESC LIMIT 1`,
        [item.id],
      );
      const connId = await ownConnectionId(c.id, item.subject);
      const conn = connId ? await loadSplunkTarget(connId) : null;
      const now = new Date();
      const today = dayStart(now, c.timezone);
      const from = dayStart(
        new Date(today.start.getTime() - 29 * 86_400_000 + 3_600_000),
        c.timezone,
      ).start;
      const hourly = conn
        ? await cached(
            `lic:${conn.id}:${item.subject}:${today.day}`,
            5 * 60_000,
            () => readLicenceHourly(conn.target, item.subject, from, now),
          )
        : null;
      const byDay = new Map<string, number>();
      if (hourly?.ok)
        for (const h of hourly.value) {
          const d = dayStart(h.start, c.timezone).day;
          byDay.set(d, (byDay.get(d) ?? 0) + h.mib);
        }
      const daysList: Array<{ day: string; mib: number | null }> = [];
      for (
        let t = from.getTime() + 3_600_000;
        t <= now.getTime();
        t += 86_400_000
      ) {
        const d = dayStart(new Date(t), c.timezone).day;
        if (!daysList.some((x) => x.day === d))
          daysList.push({
            day: d,
            mib: hourly?.ok
              ? Math.round((byDay.get(d) ?? 0) * 100) / 100
              : null,
          });
      }
      out.push({
        itemId: item.id,
        index: item.subject,
        approvedMib: item.value,
        timeZone: c.timezone,
        connection: conn?.name ?? null,
        error: !conn
          ? "No connection of this customer has this index."
          : hourly && !hourly.ok
            ? `${hourly.kind.replace("_", " ")}: ${hourly.detail}`
            : null,
        days: daysList,
        latest,
      });
    }
    return { customer: c, allowances: out };
  }

  // Infrastructure · Server why?: 24 h of CPU, memory and disk, Splunk's health report and a conclusion.
  @Get("infrastructure/:id")
  async server(@Param("id") id: string) {
    const conn = await loadSplunkTarget(uuid(id));
    if (!conn) throw new NotFoundException();
    const facts = await query<{
      kind: string;
      value: Record<string, unknown>;
      observed_at: string;
    }>(
      "SELECT kind, value, observed_at FROM discovered_facts WHERE connection_id = $1 AND kind IN ('health_report', 'host_metrics')",
      [conn.id],
    );
    const health = facts.find((f) => f.kind === "health_report") ?? null;
    const metrics = facts.find((f) => f.kind === "host_metrics") ?? null;
    const history = await cached(`res:${conn.id}`, 5 * 60_000, () =>
      readResourceHistory(conn.target, 24),
    );
    const hosts =
      (metrics?.value.hosts as Array<{
        host: string;
        cpuPercent: number | null;
        memUsedMb: number | null;
        memTotalMb: number | null;
        partitions: Array<{ mount: string; availableMb: number | null }>;
      }>) ?? [];
    const lowDisk = hosts.flatMap((h) =>
      h.partitions
        .filter((p) => p.availableMb !== null && p.availableMb < 6000)
        .map((p) => ({
          host: h.host,
          mount: p.mount,
          availableMb: p.availableMb!,
        })),
    );
    const busy = hosts.flatMap((h) => [
      ...(h.cpuPercent !== null && h.cpuPercent >= 90
        ? [`${h.host} CPU ${h.cpuPercent}%`]
        : []),
      ...(h.memUsedMb !== null &&
      h.memTotalMb &&
      h.memUsedMb / h.memTotalMb >= 0.9
        ? [`${h.host} memory high`]
        : []),
    ]);
    const notGreen =
      (health?.value.notGreen as Array<{
        name: string;
        health: string;
        reasons: string[];
      }>) ?? [];
    const issues = await query(
      `SELECT id, title, condition, explanation, opened_at, closed_at FROM issues
       WHERE connection_id = $1 AND (closed_at IS NULL OR closed_at > NOW() - interval '24 hours') ORDER BY opened_at DESC`,
      [conn.id],
    );
    return {
      id: conn.id,
      name: conn.name,
      host: conn.target.host,
      customerId: conn.customerId,
      health,
      metrics,
      history: history.ok ? history.value : null,
      historyError: history.ok
        ? null
        : `${history.kind.replace("_", " ")}: ${history.detail}`,
      conclusion:
        health || metrics ? concludeHealth({ notGreen, lowDisk, busy }) : null,
      issues,
    };
  }

  // Infrastructure · Dependency map: who depends on what, and how OpsX knows each link.
  @Get("map")
  async map() {
    const customers = await query<{ id: string; name: string; status: string }>(
      "SELECT id, name, status FROM customers ORDER BY lower(name)",
    );
    const conns = await query<{
      id: string;
      name: string;
      customer_id: string | null;
      status: string;
      health: string | null;
    }>(
      `SELECT k.id, k.name, k.customer_id, k.status,
         CASE WHEN f.observed_at < NOW() - make_interval(mins => $1) THEN 'unknown' ELSE f.value->>'condition' END AS health
       FROM connections k LEFT JOIN discovered_facts f ON f.connection_id = k.id AND f.kind = 'health_report'
       WHERE k.kind = 'splunk' ORDER BY lower(k.name)`,
      [STALE_MINUTES],
    );
    const indexes = await query<{
      connection_id: string;
      subject: string;
      events: number;
      observed_at: string;
    }>(
      `SELECT connection_id, subject, (value->>'events24h')::float8 AS events, observed_at FROM discovered_facts
       WHERE kind = 'index_activity' AND (value->>'events24h')::float8 > 0`,
    );
    const monitors = await query<{
      connection_id: string;
      subject: string;
      observed_at: string;
    }>(
      "SELECT connection_id, subject, observed_at FROM discovered_facts WHERE kind = 'monitor_record'",
    );
    const latest = await latestResults();
    const items = await query<{
      id: string;
      customer_id: string;
      subject: string;
    }>(
      "SELECT id, customer_id, subject FROM baseline_items WHERE status = 'approved' AND kind = 'telemetry_index'",
    );
    const cond = (customerId: string) => {
      const c = latest
        .filter((l) => l.customer_id === customerId)
        .map((l) => l.condition);
      return c.length ? overall(c) : null;
    };
    const indexCondition = (customerId: string | null, subject: string) => {
      const item = items.find(
        (i) => i.customer_id === customerId && i.subject === subject,
      );
      return item
        ? (latest.find((l) => l.item_id === item.id)?.condition ?? "unknown")
        : null;
    };
    return {
      customers: customers.map((c) => ({ ...c, condition: cond(c.id) })),
      connections: conns,
      indexes: indexes.map((x) => {
        const owner =
          conns.find((k) => k.id === x.connection_id)?.customer_id ?? null;
        return {
          ...x,
          customer_id: owner,
          condition: indexCondition(owner, x.subject),
        };
      }),
      monitors,
    };
  }
}
