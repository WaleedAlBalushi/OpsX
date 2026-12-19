import {
  Controller,
  Get,
  NotFoundException,
  Param,
  Query,
} from "@nestjs/common";
import { STALE_MINUTES } from "./states";
import { one, query } from "../db";
import {
  readUsageBreakdown,
  readLicenceHourly,
  readResourceHistory,
  readTopProcesses,
  readVolume,
} from "../connectors/splunk-reads";
import { uuid } from "../validate";
import {
  BASELINE_KINDS,
  indexOfItem,
  splitLogtype,
  splitSource,
} from "./baseline";
import { Condition, dayStart, overall } from "./checks";
import { itemConnectionId, loadSplunkTarget } from "./discovery";
import { concludeHealth, DATA_PATH } from "./playbooks";
import { explainUsage } from "./investigate";
import { OWNS_INDEX } from "./customer-resources";
import { RECOVERY_NEEDED_SQL } from "./runner";
import { problemSummary } from "./problems";

// Data for charts and diagrams. Everything comes from stored results or a live read-only Splunk search;
// a missing value stays null (drawn as a gap), never 0.

const TELEMETRY = [
  "telemetry_index",
  "telemetry_host",
  "telemetry_sourcetype",
  "telemetry_logtype",
  "telemetry_volume",
  "telemetry_quality",
  "telemetry_forwarder",
];
const SERVICE = ["customer_allowance", "ingestion_allowance", "index_retention"];

// Live Splunk reads for charts are cached briefly so a page refresh does not search again.
const cache = new Map<string, { at: number; value: unknown }>();
export async function cached<T>(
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
     WHERE f.kind IN ('index_activity', 'index_config') AND f.subject = $1 AND ${OWNS_INDEX("$1", "$2")}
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

function data_note(i: Record<string, unknown>): string {
  return i.kind === "ingestion_allowance" || i.kind === "customer_allowance"
    ? "over its daily allowance"
    : i.kind
      ? "source checks failing"
      : "server";
}

// Cause → where → what it carries → who is harmed, for one issue. Built only from evidence OpsX holds:
// failing investigation steps and Splunk's own log (cause), the Splunk server, the indexes discovery saw on
// it, and the customers whose approved checks use those indexes. "confirmed" = a failing check of that
// customer proves it; "possible" = it only shares the server, nothing proves harm.
type Node = {
  label: string;
  detail: string;
  tone: "bad" | "warn" | "ok" | "muted";
  source: string;
};
async function causeMap(
  i: Record<string, unknown> & {
    id?: unknown;
    customer_id: string | null;
    condition: string;
    explanation: string;
  },
  connId: string | null,
) {
  const inv = i.investigation as {
    steps?: Array<{
      name: string;
      state: string;
      detail: string;
      query?: string;
      offPath?: boolean;
    }>;
    log?: {
      top: Array<{
        area: string;
        component: string;
        count: number;
        pattern: string;
      }>;
      connection: string;
    };
  } | null;
  const tone = (c: string | null | undefined): Node["tone"] =>
    c === "broken" || c === "fail"
      ? "bad"
      : c === "degraded" || c === "warn"
        ? "warn"
        : c === "healthy" || c === "ok"
          ? "ok"
          : "muted";
  // The check itself is the page title; the cause column holds only what the investigation found, and only
  // splunkd.log patterns on the data path (an error elsewhere in Splunk does not explain missing data).
  const cause: Node[] = [
    ...(inv?.steps ?? [])
      .filter(
        (st) =>
          (st.state === "fail" || st.state === "warn") &&
          !st.offPath &&
          st.name !== "Splunk's own log" &&
          // "When did it last send?" restates the check, which is the page title.
          !st.name.startsWith("When did") &&
          !i.explanation.includes(st.detail) &&
          !st.detail.includes(i.explanation),
      )
      .slice(0, 3)
      .map((st) => ({
        label: st.name,
        detail: st.detail.split(/(?<=[.!?])\s/)[0].slice(0, 160),
        tone: tone(st.state),
        source: st.query ?? "investigation step",
      })),
    ...(inv?.log?.top ?? [])
      .filter((p) => DATA_PATH.includes(p.area))
      .slice(0, 2)
      .map((p) => ({
        label: `splunkd.log · ${p.area}`,
        detail: `${p.component} logged this ${p.count}× near the start`,
        tone: "warn" as const,
        source: `${inv!.log!.connection} · _internal, ±30 min of the start`,
      })),
  ];
  if (!connId) return { cause, server: null, carries: [], harmed: [] };
  const server = await one<{
    id: string;
    name: string;
    customer_id: string | null;
    health: string | null;
  }>(
    `SELECT k.id, k.name, k.customer_id, f.value->>'condition' AS health FROM connections k
     LEFT JOIN discovered_facts f ON f.connection_id = k.id AND f.kind = 'health_report' WHERE k.id = $1`,
    [connId],
  );
  // Indexes on this server and whose approved checks use them.
  const carries = await query<{
    index: string;
    customer_id: string | null;
    customer: string | null;
  }>(
    `SELECT DISTINCT f.subject AS index, b.customer_id, c.name AS customer
     FROM discovered_facts f
     LEFT JOIN baseline_items b ON b.status = 'approved' AND b.kind = 'telemetry_index' AND b.subject = f.subject
       AND (b.customer_id = (SELECT customer_id FROM connections WHERE id = f.connection_id)
            OR (SELECT customer_id FROM connections WHERE id = f.connection_id) IS NULL)
     LEFT JOIN customers c ON c.id = b.customer_id
     WHERE f.connection_id = $1 AND f.kind = 'index_activity' ORDER BY 1 LIMIT 12`,
    [connId],
  );
  const owners = [
    ...new Map(
      carries
        .filter((x) => x.customer_id)
        .map((x) => [x.customer_id!, x.customer!]),
    ),
  ];
  if (
    server?.customer_id &&
    !owners.some(([id]) => id === server.customer_id)
  ) {
    const c = await one<{ name: string }>(
      "SELECT name FROM customers WHERE id = $1",
      [server.customer_id],
    );
    if (c) owners.push([server.customer_id, c.name]);
  }
  const open = await query<{ customer_id: string; n: number; worst: string }>(
    `SELECT customer_id, count(*)::int AS n,
       (array_agg(condition::text ORDER BY CASE condition WHEN 'broken' THEN 0 WHEN 'degraded' THEN 1 ELSE 2 END))[1] AS worst
     FROM issues WHERE closed_at IS NULL AND customer_id = ANY($1) GROUP BY 1`,
    [owners.map(([id]) => id)],
  );
  const harmed = owners.map(([id, name]) => {
    const o = open.find((x) => x.customer_id === id);
    const self = id === i.customer_id;
    return {
      id,
      label: name,
      effect: self ? "confirmed" : o ? "affected now" : "possible",
      detail: self
        ? `this issue${o && o.n > 1 ? ` + ${o.n - 1} more open` : ""}`
        : o
          ? `${o.n} open issue(s) of its own`
          : "shares this server; no failing check",
      tone: self || o ? tone(o?.worst ?? i.condition) : "muted",
    };
  });
  return {
    cause,
    server: server
      ? {
          id: server.id,
          label: server.name,
          detail: server.customer_id ? "customer server" : "shared server",
          tone: tone(server.health),
        }
      : null,
    carries: carries.map((x) => ({
      label: x.index,
      detail: x.customer ?? "no customer check uses it",
      tone: "muted" as const,
    })),
    harmed,
  };
}

@Controller()
export class ChartsController {
  // Issues · Why?: events per 5 min for the last 3 h against the typical range of the 24 h before.
  @Get("issues/:id/volume")
  async volume(@Param("id") id: string, @Query("hours") hoursRaw?: string) {
    // The window shown, plus the 24 h before it for the typical range.
    const hours = [3, 6, 24].includes(Number(hoursRaw)) ? Number(hoursRaw) : 3;
    const i = await one<{
      customer_id: string | null;
      kind: string | null;
      subject: string | null;
    }>(
      `SELECT i.customer_id, b.kind, b.subject FROM issues i LEFT JOIN baseline_items b ON b.id = i.baseline_item_id WHERE i.id = $1`,
      [uuid(id)],
    );
    if (!i) throw new NotFoundException();
    return this.volumeOf(i, id, hours);
  }

  // One monitored source: its recorded results, past gaps and measured events, for the source detail panel.
  @Get("telemetry/source/:itemId")
  async source(
    @Param("itemId") itemId: string,
    @Query("hours") hoursRaw?: string,
  ) {
    const asked = Number(hoursRaw);
    const hours = [6, 24, 168].includes(asked) ? asked : 24;
    const item = await one<{
      id: string;
      customer_id: string;
      kind: string;
      subject: string;
      expected_value: number | null;
      unit: string | null;
      late_minutes: number | null;
      log_role: string | null;
      log_pattern: string | null;
      sensitivity: string | null;
    }>(
      `SELECT id, customer_id, kind, subject, expected_value::float8 AS expected_value, unit,
         late_minutes::float8 AS late_minutes, log_role, log_pattern, sensitivity FROM baseline_items WHERE id = $1`,
      [uuid(itemId)],
    );
    if (!item) throw new NotFoundException();
    const history = await query<{
      at: string;
      condition: string;
      silent_minutes: number | null;
    }>(
      `SELECT date_trunc('hour', evaluated_at) AS at, (array_agg(condition::text ORDER BY evaluated_at DESC))[1] AS condition,
         max((detail->>'silentMinutes')::float8) AS silent_minutes
       FROM assurance_results WHERE baseline_item_id = $1 AND evaluated_at > NOW() - make_interval(hours => $2)
       GROUP BY 1 ORDER BY 1`,
      [item.id, hours],
    );
    const gaps = await query(
      `SELECT id, title, condition::text AS condition, COALESCE(problem_started_at, opened_at) AS started_at, closed_at
       FROM issues WHERE baseline_item_id = $1 ORDER BY opened_at DESC LIMIT 10`,
      [item.id],
    );
    const chart = await this.volumeOf(
      item,
      `src:${item.id}`,
      Math.min(hours, 24),
    );
    return { item, history, gaps, ...chart };
  }

  // One monitored source as an engineer thinks of it: a host, an index or a sourcetype of one customer, with every
  // expectation OpsX has about it (a host has its host check plus one per expected log type), their latest results,
  // hourly history, problems, delivery verifications and related sources. Stored results only, plus one bounded,
  // cached, read-only volume search for the source itself.
  @Get("telemetry/sources/:customerId/:type/:name")
  async sourceDetail(
    @Param("customerId") customerRaw: string,
    @Param("type") type: string,
    @Param("name") name: string,
    @Query("hours") hoursRaw?: string,
  ) {
    if (!["host", "index", "sourcetype"].includes(type)) throw new NotFoundException();
    if (!name || name.length > 256) throw new NotFoundException();
    const asked = Number(hoursRaw);
    const hours = [6, 24, 168].includes(asked) ? asked : 24;
    const customer = await one<{ id: string; name: string; timezone: string }>(
      "SELECT id, name, timezone FROM customers WHERE id = $1",
      [uuid(customerRaw)],
    );
    if (!customer) throw new NotFoundException();
    // "value" = the part of a subject after its index: the host or sourcetype, and for a log type "host|sourcetype".
    const value = "substring(b.subject from position('/' in b.subject) + 1)";
    const member =
      type === "host"
        ? `((b.kind = 'telemetry_host' AND ${value} = $2)
            OR (b.kind = 'telemetry_logtype' AND split_part(${value}, '|', 1) = $2)
            OR (b.kind = 'telemetry_forwarder' AND b.subject = $2))`
        : type === "index"
          ? `(b.subject = $2 AND b.kind IN ('telemetry_index', 'telemetry_volume', 'telemetry_quality', 'index_retention', 'ingestion_allowance'))`
          : `(b.kind = 'telemetry_sourcetype' AND ${value} = $2)`;
    const items = await query<{
      id: string;
      kind: string;
      subject: string;
      status: string;
      sensitivity: string | null;
      log_role: string | null;
      log_pattern: string | null;
      value: number | null;
      unit: string | null;
      late_minutes: number | null;
      condition: string | null;
      evidence: string | null;
      actual: string | null;
      explanation: string | null;
      source_time: string | null;
      evaluated_at: string | null;
      stale: boolean | null;
      issue_id: string | null;
    }>(
      `SELECT b.id, b.kind, b.subject, b.status::text AS status, b.sensitivity, b.log_role, b.log_pattern,
         b.expected_value::float8 AS value, b.unit, b.late_minutes::float8 AS late_minutes,
         r.condition, r.evidence, r.actual, r.explanation, r.source_time, r.evaluated_at,
         r.evaluated_at < NOW() - make_interval(mins => $3) AS stale,
         (SELECT i.id FROM issues i WHERE i.baseline_item_id = b.id AND i.closed_at IS NULL LIMIT 1) AS issue_id
       FROM baseline_items b
       LEFT JOIN LATERAL (SELECT condition::text AS condition, evidence::text AS evidence, actual, explanation,
                            source_time, evaluated_at FROM assurance_results
                          WHERE baseline_item_id = b.id ORDER BY evaluated_at DESC LIMIT 1) r ON true
       WHERE b.customer_id = $1 AND b.status IN ('approved', 'proposed') AND ${member}
       ORDER BY b.kind, b.subject`,
      [customer.id, name, STALE_MINUTES],
    );
    const approved = items.filter((i) => i.status === "approved");
    const ids = approved.map((i) => i.id);
    const history = ids.length
      ? await query<{ id: string; at: string; condition: string }>(
          `SELECT baseline_item_id AS id, date_trunc('hour', evaluated_at) AS at,
             (array_agg(condition::text ORDER BY evaluated_at DESC))[1] AS condition
           FROM assurance_results WHERE baseline_item_id = ANY($1) AND evaluated_at > NOW() - make_interval(hours => $2)
           GROUP BY 1, 2 ORDER BY 2`,
          [ids, hours],
        )
      : [];
    const issues = ids.length
      ? await query(
          `SELECT id, title, condition::text AS condition, baseline_item_id AS item_id,
             COALESCE(problem_started_at, opened_at) AS started_at, closed_at
           FROM issues WHERE baseline_item_id = ANY($1) ORDER BY opened_at DESC LIMIT 20`,
          [ids],
        )
      : [];
    const proofs = await query(
      `SELECT id, number, subject, window_from, window_to, created_at, result->>'verdict' AS verdict
       FROM delivery_checks WHERE customer_id = $1 AND kind = $2
         AND (CASE WHEN kind = 'index' THEN subject ELSE substring(subject from position('/' in subject) + 1) END) = $3
       ORDER BY created_at DESC LIMIT 10`,
      [customer.id, type, name],
    );
    // What a delivery check can be run on: the subjects discovery saw for this source on the customer's Splunk.
    const deliverable = await query<{ subject: string }>(
      `SELECT DISTINCT f.subject FROM discovered_facts f JOIN connections k ON k.id = f.connection_id
       WHERE k.customer_id = $1 AND f.kind = $2
         AND (CASE WHEN $2 = 'index_activity' THEN f.subject ELSE substring(f.subject from position('/' in f.subject) + 1) END) = $3
       ORDER BY 1 LIMIT 20`,
      [customer.id, `${type}_activity`, name],
    );
    // Log types discovery saw on this host that nobody marked as expected: shown, never judged.
    const seen =
      type === "host"
        ? await query<{ subject: string; pattern: string | null }>(
            `SELECT DISTINCT ON (f.subject) f.subject, f.value->>'pattern' AS pattern
             FROM discovered_facts f JOIN connections k ON k.id = f.connection_id
             WHERE k.customer_id = $1 AND f.kind = 'logtype_pattern'
               AND split_part(substring(f.subject from position('/' in f.subject) + 1), '|', 1) = $2
               AND NOT EXISTS (SELECT 1 FROM baseline_items b WHERE b.customer_id = $1 AND b.kind = 'telemetry_logtype'
                               AND b.subject = f.subject AND b.status = 'approved')
             ORDER BY f.subject, f.observed_at DESC LIMIT 50`,
            [customer.id, name],
          )
        : [];
    // Host only: what it is (host profile) and every log type discovery learned on it, with its evidence.
    const profile =
      type === "host"
        ? ((
            await one<{ value: Record<string, unknown>; observed_at: string; connection: string }>(
              `SELECT f.value, f.observed_at, k.name AS connection FROM discovered_facts f JOIN connections k ON k.id = f.connection_id
               WHERE k.customer_id = $1 AND f.kind = 'host_profile' AND f.subject = $2 ORDER BY f.observed_at DESC LIMIT 1`,
              [customer.id, name],
            )
          ) ?? null)
        : null;
    const logTypes =
      type === "host"
        ? await query<{ subject: string; value: Record<string, unknown>; observed_at: string; connection: string }>(
            `SELECT DISTINCT ON (f.subject) f.subject, f.value, f.observed_at, k.name AS connection
             FROM discovered_facts f JOIN connections k ON k.id = f.connection_id
             WHERE k.customer_id = $1 AND f.kind = 'logtype_pattern'
               AND split_part(substring(f.subject from position('/' in f.subject) + 1), '|', 1) = $2
             ORDER BY f.subject, f.observed_at DESC LIMIT 200`,
            [customer.id, name],
          )
        : [];
    // Related sources: the other side of the host / index / sourcetype relationship, as OpsX's expectations record it.
    const indexes = [
      ...new Set(
        approved
          .map((i) => indexOfItem(i.kind, i.subject))
          .filter((x): x is string => !!x),
      ),
    ];
    const related = await query<{
      kind: string;
      subject: string;
      condition: string | null;
    }>(
      `SELECT b.kind, b.subject, r.condition::text AS condition
       FROM baseline_items b
       LEFT JOIN LATERAL (SELECT condition FROM assurance_results WHERE baseline_item_id = b.id
                          ORDER BY evaluated_at DESC LIMIT 1) r ON true
       WHERE b.customer_id = $1 AND b.status = 'approved' AND (
         ($2 = 'host' AND b.kind = 'telemetry_index' AND b.subject = ANY($3))
         OR ($2 = 'host' AND b.kind = 'telemetry_sourcetype' AND b.subject = ANY(
               SELECT split_part(x.subject, '/', 1) || '/' || split_part(x.subject, '|', 2)
               FROM baseline_items x WHERE x.customer_id = $1 AND x.kind = 'telemetry_logtype'
                 AND split_part(substring(x.subject from position('/' in x.subject) + 1), '|', 1) = $4))
         OR ($2 = 'index' AND b.kind IN ('telemetry_host', 'telemetry_sourcetype') AND split_part(b.subject, '/', 1) = $4)
         OR ($2 = 'sourcetype' AND b.kind = 'telemetry_index' AND b.subject = ANY($3))
         OR ($2 = 'sourcetype' AND b.kind = 'telemetry_host' AND b.subject = ANY(
               SELECT split_part(x.subject, '|', 1) FROM baseline_items x WHERE x.customer_id = $1
                 AND x.kind = 'telemetry_logtype' AND split_part(x.subject, '|', 2) = $4))
       )
       ORDER BY b.kind, b.subject LIMIT 200`,
      [customer.id, type, indexes, name],
    );
    const connections = await query<{ id: string; name: string }>(
      "SELECT id, name FROM connections WHERE customer_id = $1 AND kind = 'splunk' ORDER BY name",
      [customer.id],
    );
    // The source's own volume: the host or sourcetype check (first index), or the index check.
    const main =
      approved.find((i) => i.kind === `telemetry_${type}`) ?? null;
    const chart = main
      ? await this.volumeOf(
          { customer_id: customer.id, kind: main.kind, subject: main.subject },
          `src:${main.id}`,
          Math.min(hours, 24),
        )
      : { points: null };
    return {
      customer,
      type,
      name,
      hours,
      connections,
      items,
      history,
      issues,
      proofs,
      deliverable: deliverable.map((d) => d.subject),
      seen,
      profile,
      logTypes,
      related,
      volume: chart,
    };
  }

  private async volumeOf(
    i: { customer_id: string | null; kind: string | null; subject: string | null },
    id: string,
    hours: number,
  ) {
    if (!i.kind?.startsWith("telemetry_") || !i.customer_id || !i.subject)
      return { points: null };
    const index = indexOfItem(i.kind, i.subject);
    if (!index) return { points: null };
    const src =
      BASELINE_KINDS[i.kind as keyof typeof BASELINE_KINDS]?.subject ===
      "source"
        ? splitSource(i.subject)
        : null;
    const connId = await itemConnectionId(i.customer_id, i.kind, i.subject);
    const conn = connId ? await loadSplunkTarget(connId) : null;
    if (!conn)
      return {
        points: null,
        error: "No connection of this customer has this index.",
      };
    const field = i.kind === "telemetry_host" ? "host" : "sourcetype";
    const pair =
      i.kind === "telemetry_logtype" ? splitLogtype(i.subject) : null;
    const r = await cached(`vol:${id}:${hours}`, 2 * 60_000, () =>
      readVolume(
        conn.target,
        index,
        pair
          ? {
              field: "host",
              value: pair.host,
              and: { field: "sourcetype", value: pair.sourcetype },
            }
          : src
            ? { field, value: src.value }
            : null,
        hours + 24,
      ),
    );
    if (!r.ok)
      return {
        points: null,
        error: `${r.kind.replace("_", " ")}: ${r.detail}`,
      };
    const step = 300_000;
    const end = Math.floor(Date.now() / step) * step;
    const at = new Map(
      r.value.map((p) => [
        Math.floor(p.start.getTime() / step) * step,
        p.count,
      ]),
    );
    const series = (from: number, to: number) => {
      const out: Array<{ start: string; count: number }> = [];
      for (let t = from; t < to; t += step)
        out.push({ start: new Date(t).toISOString(), count: at.get(t) ?? 0 });
      return out;
    };
    const before = series(
      end - (hours + 24) * 3_600_000,
      end - hours * 3_600_000,
    )
      .map((p) => p.count)
      .sort((a, b) => a - b);
    const pct = (q: number) =>
      before[Math.min(before.length - 1, Math.floor(q * before.length))] ?? 0;
    return {
      hours,
      points: series(end - hours * 3_600_000, end),
      band: { low: pct(0.1), high: pct(0.9) },
      source: `${conn.name} · | tstats count where index="${index}"${src ? ` ${field}="${src.value}"` : ""} by _time span=5m`,
    };
  }

  // Overview: "What needs attention, and what proves it — and what proves it?"
  // customerId narrows everything to one customer; shared servers and their issues stay in,
  // because a shared server's problem affects that customer too.
  @Get("control-tower")
  async controlTower(
    @Query("days") daysRaw?: string,
    @Query("customerId") customerRaw?: string,
  ) {
    const days = [1, 7, 30].includes(Number(daysRaw)) ? Number(daysRaw) : 30;
    const only = customerRaw ? uuid(customerRaw) : null;
    const customers = await query<{
      id: string;
      name: string;
      status: string;
      timezone: string;
    }>(
      "SELECT id, name, status, timezone FROM customers WHERE $1::uuid IS NULL OR id = $1 ORDER BY lower(name)",
      [only],
    );
    if (only && !customers.length) throw new NotFoundException();
    const latest = (await latestResults()).filter(
      (l) => !only || l.customer_id === only,
    );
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
       WHERE k.kind = 'splunk' AND ($2::uuid IS NULL OR k.customer_id = $2 OR k.customer_id IS NULL)
       ORDER BY lower(k.name)`,
      [STALE_MINUTES, only],
    );
    const slo = await query<{
      customer_id: string;
      healthy: number;
      total: number;
    }>(
      `SELECT r.customer_id, count(*) FILTER (WHERE r.condition = 'healthy')::int AS healthy, count(*)::int AS total
       FROM assurance_results r JOIN baseline_items b ON b.id = r.baseline_item_id
       WHERE r.evaluated_at > NOW() - make_interval(days => $1) AND b.kind = ANY($2)
         AND ($3::uuid IS NULL OR r.customer_id = $3)
       GROUP BY r.customer_id`,
      [days, TELEMETRY, only],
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
         AND ($4::uuid IS NULL OR r.customer_id = $4)
       GROUP BY 1 ORDER BY 1`,
      [days, TELEMETRY, days === 1 ? "hour" : "day", only],
    );
    const issues = await query<{
      customer_id: string | null;
      condition: string;
      n: number;
    }>(
      `SELECT customer_id, condition::text, count(*)::int AS n FROM issues
       WHERE closed_at IS NULL AND ($1::uuid IS NULL OR customer_id = $1 OR customer_id IS NULL) GROUP BY 1, 2`,
      [only],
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
    // What changed: the latest problems opened and closed.
    const recent = await query<{
      id: string;
      title: string;
      condition: string;
      at: string;
      what: string;
      customer: string | null;
    }>(
      `SELECT * FROM (
         SELECT i.id, i.title, i.condition::text AS condition, i.opened_at AS at, 'opened' AS what, c.name AS customer
         FROM issues i LEFT JOIN customers c ON c.id = i.customer_id
         WHERE i.opened_at > NOW() - interval '24 hours' AND ($1::uuid IS NULL OR i.customer_id = $1 OR i.customer_id IS NULL)
         UNION ALL
         SELECT i.id, i.title, 'healthy', i.closed_at, 'recovered', c.name
         FROM issues i LEFT JOIN customers c ON c.id = i.customer_id
         WHERE i.closed_at > NOW() - interval '24 hours' AND ($1::uuid IS NULL OR i.customer_id = $1 OR i.customer_id IS NULL)
       ) x ORDER BY at DESC LIMIT 8`,
      [only],
    );
    return {
      days,
      recent,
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
            "SELECT max(evaluated_at) AS at FROM assurance_results WHERE $1::uuid IS NULL OR customer_id = $1",
            [only],
          )
        )?.at ?? null,
    };
  }

  // Customers · portfolio: one card per customer so engineers can go through them quickly —
  // the three areas, today's licence use, open issues, 14 days of results and what setup step is missing.
  @Get("portfolio")
  async portfolio() {
    const customers = await query<{
      id: string;
      name: string;
      code: string;
      status: string;
      timezone: string;
      owner_team: string | null;
      connections: number;
      proposed: number;
      approved: number;
      last_evidence: string | null;
    }>(
      `SELECT c.id, c.name, c.code, c.status::text AS status, c.timezone, c.owner_team,
         (SELECT count(*) FROM connections k WHERE k.customer_id = c.id)::int AS connections,
         (SELECT count(*) FROM baseline_items b WHERE b.customer_id = c.id AND b.status = 'proposed')::int AS proposed,
         (SELECT count(*) FROM baseline_items b WHERE b.customer_id = c.id AND b.status = 'approved')::int AS approved,
         (SELECT max(evaluated_at) FROM assurance_results r WHERE r.customer_id = c.id) AS last_evidence
       FROM customers c ORDER BY lower(c.name)`,
    );
    const latest = await latestResults();
    const health = await query<{ customer_id: string; condition: string }>(
      `SELECT k.customer_id,
         CASE WHEN f.observed_at IS NULL OR f.observed_at < NOW() - make_interval(mins => $1) THEN 'unknown'
              ELSE f.value->>'condition' END AS condition
       FROM connections k LEFT JOIN discovered_facts f ON f.connection_id = k.id AND f.kind = 'health_report'
       WHERE k.kind = 'splunk' AND k.customer_id IS NOT NULL`,
      [STALE_MINUTES],
    );
    const licence = await query<{
      customer_id: string;
      kind: string;
      subject: string;
      approved: number;
      condition: string | null;
      used: number | null;
      percent: number | null;
      evaluated_at: string | null;
      stale: boolean | null;
    }>(
      `SELECT b.customer_id, b.kind, b.subject, b.expected_value::float8 AS approved, r.condition::text AS condition,
         (r.detail->>'usedMib')::float8 AS used, (r.detail->>'percent')::float8 AS percent, r.evaluated_at,
         r.evaluated_at < NOW() - make_interval(mins => $1) AS stale
       FROM baseline_items b
       LEFT JOIN LATERAL (SELECT condition, detail, evaluated_at FROM assurance_results
                          WHERE baseline_item_id = b.id ORDER BY evaluated_at DESC LIMIT 1) r ON true
       WHERE b.status = 'approved' AND b.kind IN ('customer_allowance', 'ingestion_allowance')`,
      [STALE_MINUTES],
    );
    const issues = await query<{
      customer_id: string;
      id: string;
      title: string;
      condition: string;
      open: number;
      broken: number;
    }>(
      `SELECT DISTINCT ON (customer_id) customer_id, id, title, condition::text AS condition,
         count(*) OVER (PARTITION BY customer_id)::int AS open,
         count(*) FILTER (WHERE condition = 'broken') OVER (PARTITION BY customer_id)::int AS broken
       FROM issues WHERE closed_at IS NULL AND customer_id IS NOT NULL
       ORDER BY customer_id, CASE condition WHEN 'broken' THEN 0 WHEN 'degraded' THEN 1 ELSE 2 END, opened_at`,
    );
    const problems = await problemSummary();
    // 14 customer-local days: share of Healthy results per day (null = no checks ran that day).
    const days = await query<{
      customer_id: string;
      day: string;
      healthy: number;
      total: number;
    }>(
      `SELECT r.customer_id, to_char(date_trunc('day', r.evaluated_at AT TIME ZONE c.timezone), 'YYYY-MM-DD') AS day,
         count(*) FILTER (WHERE r.condition = 'healthy')::int AS healthy, count(*)::int AS total
       FROM assurance_results r JOIN customers c ON c.id = r.customer_id
       WHERE r.evaluated_at > NOW() - interval '15 days' GROUP BY 1, 2`,
    );

    return customers.map((c) => {
      const mine = latest.filter((l) => l.customer_id === c.id);
      const area = (kinds: string[]) => {
        const cs = mine
          .filter((l) => kinds.includes(l.kind))
          .map((l) => l.condition);
        return cs.length ? overall(cs) : null;
      };
      const infra = health
        .filter((h) => h.customer_id === c.id)
        .map((h) => (h.condition ?? "unknown") as Condition);
      const areas = {
        telemetry: area(TELEMETRY),
        service: area(SERVICE),
        infrastructure: infra.length ? overall(infra) : null,
      };
      const known = Object.values(areas).filter(
        (x): x is Condition => x !== null,
      );
      // The customer allowance (ADR-0025) when set, otherwise the index allowance closest to (or furthest over) its
      // limit; a stale result is not today's answer.
      const lic = licence
        .filter((l) => l.customer_id === c.id)
        .sort(
          (a, b) =>
            Number(b.kind === "customer_allowance") -
              Number(a.kind === "customer_allowance") ||
            (b.percent ?? -1) - (a.percent ?? -1),
        )[0];
      const issue = issues.find((i) => i.customer_id === c.id);
      const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: c.timezone });
      const strip = Array.from({ length: 14 }, (_, n) => {
        const day = fmt.format(new Date(Date.now() - (13 - n) * 86_400_000));
        const r = days.find((d) => d.customer_id === c.id && d.day === day);
        return {
          day,
          value:
            r && r.total ? Math.round((r.healthy / r.total) * 1000) / 10 : null,
        };
      });
      const next = !c.connections
        ? { text: "Connect their Splunk", to: "/connections" }
        : c.proposed
          ? {
              text: `Review ${c.proposed} proposed check${c.proposed > 1 ? "s" : ""}`,
              to: `/customers/${c.id}/telemetry?mode=baselines`, // Part 5: proposed checks are reviewed in its Baselines
            }
          : !c.approved
            ? { text: "Run discovery", to: "/connections/manage" }
            : null;
      return {
        id: c.id,
        name: c.name,
        code: c.code,
        status: c.status,
        timezone: c.timezone,
        ownerTeam: c.owner_team,
        connections: c.connections,
        overall: known.length ? overall(known) : null,
        areas,
        checks: {
          total: mine.length,
          healthy: mine.filter((l) => l.condition === "healthy").length,
          unknown: mine.filter((l) => l.condition === "unknown").length,
        },
        licence: lic
          ? {
              scope: lic.kind === "customer_allowance" ? "customer" : "index",
              index:
                lic.kind === "customer_allowance" ? "all data" : lic.subject,
              approvedMib: lic.approved,
              usedMib: lic.stale ? null : lic.used,
              percent: lic.stale ? null : lic.percent,
              condition: lic.stale ? "unknown" : (lic.condition ?? "unknown"),
              evaluatedAt: lic.evaluated_at,
            }
          : null,
        // Open problems by the one definition (R15); `issues` below stays the raw open-alarm count.
        problems: problems.byCustomer[c.id] ?? { open: 0, broken: 0 },
        issues: {
          open: issue?.open ?? 0,
          broken: issue?.broken ?? 0,
          worst: issue
            ? { id: issue.id, title: issue.title, condition: issue.condition }
            : null,
        },
        days: strip,
        lastEvidence: c.last_evidence,
        next,
      };
    });
  }

  // Issues · Why?: one issue with its evidence history, investigation and timeline.
  @Get("issues/:id")
  async issue(@Param("id") id: string, @Query("hours") hoursRaw?: string) {
    const hours = [6, 24, 168].includes(Number(hoursRaw))
      ? Number(hoursRaw)
      : 24;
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
      `SELECT i.*, ${RECOVERY_NEEDED_SQL} AS recovery_needed, c.name AS customer_name, c.status AS customer_status,
         c.timezone, k.name AS connection_name, b.kind, b.subject, b.expected_value::float8 AS expected_value, b.unit, b.late_minutes::float8 AS late_minutes
       FROM issues i LEFT JOIN customers c ON c.id = i.customer_id LEFT JOIN connections k ON k.id = i.connection_id
       LEFT JOIN baseline_items b ON b.id = i.baseline_item_id WHERE i.id = $1`,
      [uuid(id)],
    );
    if (!i) throw new NotFoundException();
    const history = i.baseline_item_id
      ? await query(
          `SELECT evaluated_at, condition, actual, (detail->>'silentMinutes')::float8 AS silent_minutes,
             (detail->>'usedMib')::float8 AS used_mib
           FROM assurance_results WHERE baseline_item_id = $1 AND evaluated_at > NOW() - make_interval(hours => $2)
           ORDER BY evaluated_at`,
          [i.baseline_item_id, hours],
        )
      : [];
    // The situation this issue belongs to: its probable root cause and how many alarms it groups.
    const situation = await one<{
      id: string;
      title: string;
      condition: string;
      root_issue_id: string | null;
      summary: string | null;
      cause: string | null;
      members: number;
      closed_at: string | null;
      seen_before: unknown;
    }>(
      `SELECT s.id, s.title, s.condition::text AS condition, s.root_issue_id, s.analysis->>'summary' AS summary, s.analysis->>'cause' AS cause,
         s.analysis->'seenBefore' AS seen_before,
         s.closed_at, (SELECT count(*)::int FROM issues x WHERE x.situation_id = s.id) AS members
       FROM issues i JOIN situations s ON s.id = i.situation_id WHERE i.id = $1`,
      [id],
    );
    const changes = await query(
      "SELECT id, title, status, requested_at FROM change_requests WHERE issue_id = $1 ORDER BY requested_at",
      [id],
    );
    const events = await query(
      `SELECT at, actor_label, action, detail FROM audit_log WHERE target_type = 'issue' AND target_id = $1 ORDER BY at`,
      [id],
    );
    const health = i.connection_id
      ? await one(
          "SELECT value, observed_at FROM discovered_facts WHERE connection_id = $1 AND kind = 'health_report'",
          [i.connection_id],
        )
      : null;
    // Timeline facts: newest event seen, first failed check of this episode.
    const lastEvent = i.baseline_item_id
      ? await one<{ at: string | null }>(
          `SELECT source_time AS at FROM assurance_results WHERE baseline_item_id = $1 AND source_time IS NOT NULL
           ORDER BY evaluated_at DESC LIMIT 1`,
          [i.baseline_item_id],
        )
      : null;
    const firstFailed = i.baseline_item_id
      ? await one<{ at: string | null }>(
          `SELECT min(evaluated_at) AS at FROM assurance_results WHERE baseline_item_id = $1 AND condition <> 'healthy'
             AND evaluated_at >= COALESCE((SELECT max(evaluated_at) FROM assurance_results
               WHERE baseline_item_id = $1 AND condition = 'healthy' AND evaluated_at < $2), '-infinity')`,
          [i.baseline_item_id, i.opened_at],
        )
      : null;
    // Impact: the customer this is about, and who else shares the same Splunk server.
    const conn = i.connection_id
      ? i.connection_id
      : i.customer_id && i.subject
        ? await itemConnectionId(
            i.customer_id,
            String(i.kind ?? ""),
            i.subject as string,
          )
        : null;
    const sharing = conn
      ? await query<{ name: string; id: string }>(
          `SELECT DISTINCT c.id, c.name FROM connections k JOIN customers c ON c.id = k.customer_id WHERE k.id = $1`,
          [conn],
        )
      : [];
    const impact = [
      ...(i.customer_id
        ? [
            {
              who: i.customer_name as string,
              effect:
                i.condition === "unknown" ? "Visibility lost" : "Confirmed",
              note: data_note(i),
            },
          ]
        : sharing.map((c) => ({
            who: c.name,
            effect: i.condition === "broken" ? "Possible" : "Watch",
            note: "uses this Splunk server",
          }))),
      ...(i.customer_id
        ? [
            {
              who: "Daily report",
              effect: "Shows it",
              note: `reported as ${i.condition}`,
            },
          ]
        : []),
    ];
    const map = await causeMap(i, conn);
    const inv = i.investigation as {
      log?: { top: Array<{ area: string }> };
    } | null;
    if (inv?.log?.top)
      inv.log.top = inv.log.top.map((p) => ({
        ...p,
        onPath: DATA_PATH.includes(p.area),
      }));
    return {
      lastEvent: lastEvent?.at ?? null,
      firstFailed: firstFailed?.at ?? null,
      impact,
      map,
      connectionId: conn,
      issue: i,
      label: i.kind
        ? (BASELINE_KINDS[i.kind as keyof typeof BASELINE_KINDS]?.label ??
          i.kind)
        : "Splunk health report",
      history,
      hours,
      situation,
      sameCause: situation ? situation.members - 1 : 0,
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
            // A day without any licence-log entry is a gap (nothing indexed, or Splunk not running) — never 0.
            mib:
              hourly?.ok && byDay.has(d)
                ? Math.round(byDay.get(d)! * 10000) / 10000
                : null,
          });
      }
      // What makes up today's usage — read live for every customer, healthy or not (cached 5 min).
      const breakdown = conn
        ? await cached(
            `why:${conn.id}:${item.subject}:${today.day}`,
            5 * 60_000,
            () =>
              readUsageBreakdown(conn.target, item.subject, today.start, now),
          )
        : null;
      out.push({
        itemId: item.id,
        index: item.subject,
        // Hourly MiB for the 30 days (customer-local day of each hour), for "click a day → its hours".
        hours: hourly?.ok
          ? hourly.value.map((h) => ({
              start: h.start.toISOString(),
              day: dayStart(h.start, c.timezone).day,
              mib: Math.round(h.mib * 1000) / 1000,
            }))
          : [],
        why: breakdown?.ok
          ? explainUsage(breakdown.value.rows, breakdown.value.hours)
          : null,
        whyError:
          breakdown && !breakdown.ok
            ? `${breakdown.kind.replace("_", " ")}: ${breakdown.detail}`
            : null,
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
  async server(@Param("id") id: string, @Query("hours") hoursRaw?: string) {
    const hours = [6, 24, 168].includes(Number(hoursRaw))
      ? Number(hoursRaw)
      : 24;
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
    // Both live reads at once: an unreachable Splunk then costs one timeout, not two.
    const [history, processes] = await Promise.all([
      cached(`res:${conn.id}:${hours}`, 5 * 60_000, () => readResourceHistory(conn.target, hours)),
      cached(`proc:${conn.id}`, 2 * 60_000, () => readTopProcesses(conn.target)),
    ]);
    // Disk: which indexes take the space (from index settings read by discovery).
    const indexes = await query<{
      subject: string;
      size_mb: number | null;
      max_mb: number | null;
      observed_at: string;
    }>(
      `SELECT subject, (value->>'currentSizeMb')::float8 AS size_mb, (value->>'maxSizeMb')::float8 AS max_mb, observed_at
       FROM discovered_facts WHERE connection_id = $1 AND kind = 'index_config'
       ORDER BY (value->>'currentSizeMb')::float8 DESC NULLS LAST LIMIT 8`,
      [conn.id],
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
      hours,
      host: conn.target.host,
      customerId: conn.customerId,
      health,
      metrics,
      history: history.ok ? history.value : null,
      historyError: history.ok
        ? null
        : `${history.kind.replace("_", " ")}: ${history.detail}`,
      processes: processes.ok ? processes.value : null,
      processesError: processes.ok
        ? null
        : `${processes.kind.replace("_", " ")}: ${processes.detail}`,
      indexes,
      conclusion:
        health || metrics ? concludeHealth({ notGreen, lowDisk, busy }) : null,
      issues,
    };
  }

  // Customers · Assurance profile: "Is this customer getting what they were promised, area by area?"
  @Get("customers/:id/profile")
  async profile(@Param("id") id: string) {
    const c = await one<{
      id: string;
      name: string;
      status: string;
      timezone: string;
      owner_team: string | null;
    }>(
      "SELECT id, name, status, timezone, owner_team FROM customers WHERE id = $1",
      [uuid(id)],
    );
    if (!c) throw new NotFoundException();
    const items = await query<{
      id: string;
      area: string;
      kind: string;
      subject: string;
      value: number;
      unit: string;
      connection_name: string | null;
      condition: string | null;
      evidence: string | null;
      actual: string | null;
      explanation: string | null;
      evaluated_at: string | null;
      stale: boolean | null;
      issue_id: string | null;
    }>(
      `SELECT b.id, b.area::text AS area, b.kind, b.subject, b.expected_value::float8 AS value, b.unit, k.name AS connection_name,
         r.condition::text AS condition, r.evidence::text AS evidence, r.actual, r.explanation, r.evaluated_at,
         r.evaluated_at < NOW() - make_interval(mins => $2) AS stale,
         (SELECT i.id FROM issues i WHERE i.baseline_item_id = b.id AND i.closed_at IS NULL LIMIT 1) AS issue_id
       FROM baseline_items b
       LEFT JOIN discovered_facts f ON f.id = b.fact_id LEFT JOIN connections k ON k.id = f.connection_id
       LEFT JOIN LATERAL (SELECT condition, evidence, actual, explanation, evaluated_at FROM assurance_results
                          WHERE baseline_item_id = b.id ORDER BY evaluated_at DESC LIMIT 1) r ON true
       WHERE b.customer_id = $1 AND b.status = 'approved' ORDER BY b.area, b.kind, b.subject`,
      [c.id, STALE_MINUTES],
    );
    const conns = await query<{
      id: string;
      name: string;
      kind: string;
      status: string;
      health: string | null;
      health_explanation: string | null;
      last_discovery: string | null;
    }>(
      `SELECT k.id, k.name, k.kind::text AS kind, k.status::text AS status,
         CASE WHEN f.observed_at < NOW() - make_interval(mins => $2) THEN 'unknown' ELSE f.value->>'condition' END AS health,
         f.value->>'explanation' AS health_explanation,
         (SELECT max(finished_at) FROM discovery_runs d WHERE d.connection_id = k.id) AS last_discovery
       FROM connections k LEFT JOIN discovered_facts f ON f.connection_id = k.id AND f.kind = 'health_report'
       WHERE k.customer_id = $1 ORDER BY k.name`,
      [c.id, STALE_MINUTES],
    );
    const counts = await one<{
      proposed: number;
      open_issues: number;
      broken_issues: number;
    }>(
      `SELECT (SELECT count(*) FROM baseline_items WHERE customer_id = $1 AND status = 'proposed')::int AS proposed,
         (SELECT count(*) FROM issues WHERE customer_id = $1 AND closed_at IS NULL)::int AS open_issues,
         (SELECT count(*) FROM issues WHERE customer_id = $1 AND closed_at IS NULL AND condition = 'broken')::int AS broken_issues`,
      [c.id],
    );
    const state = (i: (typeof items)[number]) =>
      !BASELINE_KINDS[i.kind as keyof typeof BASELINE_KINDS]?.evaluated
        ? "none"
        : !i.condition || i.stale
          ? "unknown"
          : i.condition;
    const area = (a: string) => {
      const list = items.filter((i) => i.area === a && state(i) !== "none");
      const cs = list.map((i) => state(i) as Condition);
      return {
        total: list.length,
        healthy: cs.filter((x) => x === "healthy").length,
        condition: cs.length ? overall(cs) : null,
      };
    };
    const infra = conns
      .filter((k) => k.kind === "splunk")
      .map((k) => (k.health ?? "unknown") as Condition);
    // 30 days per area: share of Healthy results per day (null = no checks that day).
    const days = await query<{
      area: string;
      day: string;
      healthy: number;
      total: number;
    }>(
      `SELECT b.area::text AS area, to_char(date_trunc('day', r.evaluated_at AT TIME ZONE $2), 'YYYY-MM-DD') AS day,
         count(*) FILTER (WHERE r.condition = 'healthy')::int AS healthy, count(*)::int AS total
       FROM assurance_results r JOIN baseline_items b ON b.id = r.baseline_item_id
       WHERE b.customer_id = $1 AND r.evaluated_at > NOW() - interval '30 days' GROUP BY 1, 2`,
      [c.id, c.timezone],
    );
    const verified = await one<{ n: number }>(
      "SELECT count(*)::int AS n FROM issues WHERE customer_id = $1 AND closed_at > NOW() - interval '7 days'",
      [c.id],
    );
    const fresh = items.filter((i) => i.condition && !i.stale).length;
    const evaluated = items.filter((i) => state(i) !== "none").length;
    return {
      customer: c,
      areas: {
        service: area("service"),
        telemetry: area("telemetry"),
        infrastructure: {
          total: infra.length,
          healthy: infra.filter((x) => x === "healthy").length,
          condition: infra.length ? overall(infra) : null,
        },
      },
      // How this customer's promise is checked, step by step — each step says whether it is in place.
      steps: [
        {
          name: "Connections verified",
          state: !conns.length
            ? "fail"
            : conns.every((k) => k.status === "ok")
              ? "ok"
              : "warn",
          detail: conns.length
            ? `${conns.filter((k) => k.status === "ok").length} of ${conns.length} pass the Connection Doctor`
            : "No connection — nothing can be checked.",
        },
        {
          name: "Discovery",
          state: conns.some((k) => k.last_discovery) ? "ok" : "warn",
          detail: conns.some((k) => k.last_discovery)
            ? "Indexes, hosts, log types and settings found"
            : "Not run yet",
        },
        {
          name: "Baseline approved",
          state: items.length ? (counts?.proposed ? "warn" : "ok") : "fail",
          detail: `${items.length} approved${counts?.proposed ? ` · ${counts.proposed} waiting for review` : ""}`,
        },
        {
          name: "Checks running",
          state: !evaluated ? "skip" : fresh === evaluated ? "ok" : "warn",
          detail: evaluated
            ? `${fresh} of ${evaluated} checked in the last 15 min`
            : "Nothing to check yet",
        },
        {
          name: "Issues",
          state: counts?.broken_issues
            ? "fail"
            : counts?.open_issues
              ? "warn"
              : "ok",
          detail: counts?.open_issues
            ? `${counts.open_issues} open · ${counts.broken_issues} broken`
            : "None open",
        },
      ],
      items: items.map((i) => ({
        ...i,
        label:
          BASELINE_KINDS[i.kind as keyof typeof BASELINE_KINDS]?.label ??
          i.kind,
        state: state(i),
      })),
      connections: conns,
      openIssues: counts?.open_issues ?? 0,
      areaDays: days,
      verifiedRecoveries: verified?.n ?? 0,
    };
  }
}
