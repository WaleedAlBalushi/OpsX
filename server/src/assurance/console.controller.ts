import { itemConnectionId } from "./discovery";
import { gapsOf, volumeFacts, volumeSeries } from "./volume-hours";
import { Controller, Get, Query } from "@nestjs/common";
import { query } from "../db";
import { uuid } from "../validate";
import { Condition, overall } from "./checks";
import { STALE_MINUTES } from "./states";

// The engineer's first screen: every customer's dedicated Splunk at a glance. Read from recorded results only.
// A missing or old value stays Unknown. Owner of the Overview page.

const TELEMETRY = [
  "telemetry_index",
  "telemetry_host",
  "telemetry_sourcetype",
  "telemetry_logtype",
  "telemetry_volume",
  "telemetry_quality",
  "telemetry_forwarder",
];
const SOURCES = ["telemetry_host", "telemetry_sourcetype", "telemetry_logtype"];
const DISK_FLOOR_MB = 5120 * 1.2; // Splunk's default minimum free space, plus 20%.

interface Host {
  cpuPercent?: number | null;
  memUsedMb?: number | null;
  memTotalMb?: number | null;
  partitions?: Array<{ mount: string; availableMb?: number | null; capacityMb?: number | null }>;
}

// The numbers an environment card shows: the busiest host's CPU and memory, and its fullest partition.
export function resourcesOf(hosts: Host[] | null) {
  if (!hosts?.length) return null;
  const pct = (a?: number | null, b?: number | null) =>
    a != null && b ? Math.round((a / b) * 1000) / 10 : null;
  const parts = hosts.flatMap((h) =>
    (h.partitions ?? []).map((p) => ({
      mount: p.mount,
      freeMb: p.availableMb ?? null,
      usedPercent: pct(
        p.capacityMb != null && p.availableMb != null ? p.capacityMb - p.availableMb : null,
        p.capacityMb,
      ),
    })),
  );
  const fullest = [...parts].sort((a, b) => (b.usedPercent ?? -1) - (a.usedPercent ?? -1))[0] ?? null;
  const cpu = hosts.map((h) => h.cpuPercent).filter((v): v is number => v != null);
  const mem = hosts.map((h) => pct(h.memUsedMb, h.memTotalMb)).filter((v): v is number => v != null);
  return {
    cpuPercent: cpu.length ? Math.max(...cpu) : null,
    memPercent: mem.length ? Math.max(...mem) : null,
    disk: fullest,
  };
}

// Server resources as Splunk records them. Unknown without a fresh reading, never Healthy.
export function infrastructureCondition(
  hosts: Host[] | null | undefined,
  fresh: boolean,
): { condition: Condition; note: string } {
  if (!fresh || !hosts?.length)
    return { condition: "unknown", note: "No fresh server reading" };
  const problems: string[] = [];
  let worst: Condition = "healthy";
  for (const h of hosts) {
    const mem =
      h.memUsedMb && h.memTotalMb ? (h.memUsedMb / h.memTotalMb) * 100 : null;
    if ((h.cpuPercent ?? 0) >= 90) {
      problems.push(`CPU ${Math.round(h.cpuPercent ?? 0)}%`);
      worst = worst === "broken" ? worst : "degraded";
    }
    if ((mem ?? 0) >= 90) {
      problems.push(`Memory ${Math.round(mem ?? 0)}%`);
      worst = worst === "broken" ? worst : "degraded";
    }
    for (const d of h.partitions ?? [])
      if (d.availableMb != null && d.availableMb < DISK_FLOOR_MB) {
        problems.push(`Disk ${d.mount} low`);
        worst = "broken";
      }
  }
  return {
    condition: worst,
    note: problems.join(" · ") || "CPU, memory and disk within limits",
  };
}

@Controller("console")
export class ConsoleController {
  // Every customer's dedicated Splunk at a glance, from recorded results only.
  @Get("overview")
  async overview(
    @Query("customerId") customerRaw?: string,
    @Query("hours") hoursRaw?: string,
  ) {
    const only = customerRaw ? uuid(customerRaw) : null;
    const hours = [6, 24, 168].includes(Number(hoursRaw))
      ? Number(hoursRaw)
      : 24;
    const customers = await query<{ id: string; name: string; status: string }>(
      `SELECT id, name, status::text AS status FROM customers
       WHERE $1::uuid IS NULL OR id = $1 ORDER BY lower(name)`,
      [only],
    );
    const environments = await query<{
      id: string;
      name: string;
      customer_id: string | null;
      doctor: string;
      health: string | null;
      health_at: string | null;
      health_note: string | null;
      hosts: Host[] | null;
      metrics_at: string | null;
    }>(
      `SELECT k.id, k.name, k.customer_id, k.status::text AS doctor,
         h.value->>'condition' AS health, h.observed_at AS health_at, h.value->>'explanation' AS health_note,
         m.value->'hosts' AS hosts, m.observed_at AS metrics_at
       FROM connections k
       LEFT JOIN discovered_facts h ON h.connection_id = k.id AND h.kind = 'health_report'
       LEFT JOIN discovered_facts m ON m.connection_id = k.id AND m.kind = 'host_metrics'
       WHERE k.kind = 'splunk' AND ($1::uuid IS NULL OR k.customer_id = $1) ORDER BY lower(k.name)`,
      [only],
    );
    const items = await query<{
      customer_id: string;
      kind: string;
      condition: string | null;
      stale: boolean;
    }>(
      `SELECT b.customer_id, b.kind, l.condition::text AS condition,
         COALESCE(l.evaluated_at < NOW() - make_interval(mins => $2), true) AS stale
       FROM baseline_items b
       LEFT JOIN LATERAL (SELECT condition, evaluated_at FROM assurance_results r
         WHERE r.baseline_item_id = b.id ORDER BY evaluated_at DESC LIMIT 1) l ON true
       WHERE b.status = 'approved' AND b.kind <> 'index_retention' AND ($1::uuid IS NULL OR b.customer_id = $1)`,
      [only, STALE_MINUTES],
    );
    const open = await query<{
      id: string;
      customer_id: string | null;
      connection_id: string | null;
      kind: string | null;
      key: string;
      condition: string;
      situation_id: string | null;
    }>(
      `SELECT i.id, i.customer_id, i.connection_id, b.kind, i.key, i.condition::text AS condition, i.situation_id
       FROM issues i LEFT JOIN baseline_items b ON b.id = i.baseline_item_id
       WHERE i.closed_at IS NULL AND ($1::uuid IS NULL OR i.customer_id = $1 OR i.customer_id IS NULL)
       ORDER BY CASE i.condition WHEN 'broken' THEN 0 WHEN 'degraded' THEN 1 ELSE 2 END`,
      [only],
    );
    const fresh = (at: string | null) =>
      !!at && Date.now() - new Date(at).getTime() < STALE_MINUTES * 60_000;

    const environmentRows = environments.map((k) => {
      const reachable = fresh(k.health_at);
      const infra = infrastructureCondition(k.hosts, fresh(k.metrics_at));
      return {
        id: k.id,
        name: k.name,
        customerId: k.customer_id,
        reachable,
        health: reachable ? (k.health ?? "unknown") : "unknown",
        healthNote: reachable
          ? k.health_note
          : "Integration unavailable: no fresh reading from this Splunk",
        lastRead: k.health_at,
        metricsAt: k.metrics_at,
        infrastructure: infra,
        resources: fresh(k.metrics_at) ? resourcesOf(k.hosts) : null,
      };
    });

    const matrix = customers.map((c) => {
      const mine = items.filter((i) => i.customer_id === c.id);
      const issues = open.filter((i) => i.customer_id === c.id);
      const envs = environmentRows.filter((e) => e.customerId === c.id);
      const cell = (kinds: string[], page: string) => {
        const list = mine.filter((i) => kinds.includes(i.kind));
        if (!list.length)
          return { condition: null, note: "No approved check", to: page };
        const worst = overall(
          list.map((i) =>
            i.stale || !i.condition ? "unknown" : (i.condition as Condition),
          ),
        );
        const hit = issues.find((i) => i.kind && kinds.includes(i.kind));
        const bad = list.filter(
          (i) => !i.stale && i.condition && i.condition !== "healthy",
        ).length;
        return {
          condition: worst,
          note:
            worst === "healthy"
              ? `${list.length} check${list.length > 1 ? "s" : ""} healthy`
              : worst === "unknown"
                ? "Can't be verified now"
                : `${bad} of ${list.length} not healthy`,
          to: hit ? `/issues/${hit.id}` : page,
        };
      };
      const healthIssue = issues.find((i) => i.key.startsWith("health:"));
      const siemItems = cell(["scheduled_search"], "/siem/searches");
      const siem = !envs.length
        ? { condition: null, note: "No Splunk connected", to: "/connections" }
        : {
            condition: overall([
              ...envs.map((e) => e.health as Condition),
              ...(siemItems.condition ? [siemItems.condition] : []),
            ]),
            note: envs.every((e) => e.reachable)
              ? (envs.find((e) => e.health !== "healthy")?.healthNote ??
                (siemItems.condition
                  ? siemItems.note
                  : "Splunk healthy · no approved searches"))
              : "Integration unavailable",
            to: healthIssue ? `/issues/${healthIssue.id}` : "/siem",
          };
      const infra = !envs.length
        ? { condition: null, note: "No Splunk connected", to: "/connections" }
        : {
            condition: overall(envs.map((e) => e.infrastructure.condition)),
            note: envs[0].infrastructure.note,
            to: "/siem/performance",
          };
      return {
        id: c.id,
        name: c.name,
        status: c.status,
        splunk: envs.map((e) => e.name).join(", ") || null,
        telemetry: cell(TELEMETRY, "/telemetry"),
        siem,
        ingestion: cell(["customer_allowance", "ingestion_allowance"], "/telemetry/licence"),
        infrastructure: infra,
        active: new Set(issues.map((i) => i.situation_id ?? i.id)).size,
      };
    });

    const events = await query<{
      id: string;
      at: string;
      what: string;
      title: string;
      condition: string;
      evidence: string;
      customer: string | null;
      situation_id: string | null;
    }>(
      `SELECT * FROM (
         SELECT i.id, i.opened_at AS at, 'opened' AS what, i.title, i.condition::text AS condition,
           i.evidence::text AS evidence, c.name AS customer, i.situation_id
         FROM issues i LEFT JOIN customers c ON c.id = i.customer_id
         WHERE i.opened_at > NOW() - make_interval(hours => $2) AND ($1::uuid IS NULL OR i.customer_id = $1 OR i.customer_id IS NULL)
         UNION ALL
         SELECT i.id, i.closed_at, 'recovered', i.title, 'healthy', i.evidence::text, c.name, i.situation_id
         FROM issues i LEFT JOIN customers c ON c.id = i.customer_id
         WHERE i.closed_at > NOW() - make_interval(hours => $2) AND ($1::uuid IS NULL OR i.customer_id = $1 OR i.customer_id IS NULL)
       ) x ORDER BY at DESC LIMIT 60`,
      [only, hours],
    );
    const waiting = await query<{ at: string; n: number }>(
      `SELECT date_trunc('hour', created_at) AS at, count(*)::int AS n FROM baseline_items
       WHERE status = 'proposed' AND created_at > NOW() - make_interval(hours => $2)
         AND ($1::uuid IS NULL OR customer_id = $1) GROUP BY 1 ORDER BY 1 DESC LIMIT 10`,
      [only, hours],
    );
    return {
      hours,
      summary: {
        customers: matrix.length,
        attention: matrix.filter((m) => m.active > 0).length,
        situations: new Set(open.map((i) => i.situation_id ?? i.id)).size,
        splunkProblems: environmentRows.filter(
          (e) => e.health !== "healthy" || !e.reachable,
        ).length,
        environments: environmentRows.length,
        sourcesAffected: open.filter((i) => i.kind && SOURCES.includes(i.kind))
          .length,
        unverifiable: items.filter((i) => i.stale || i.condition === "unknown")
          .length,
      },
      lastCheck:
        environments
          .map((e) => e.health_at)
          .filter((x): x is string => !!x)
          .sort()
          .pop() ?? null,
      matrix,
      environments: environmentRows,
      activity: [
        ...events.map((e) => ({
          key: `${e.what}${e.id}`,
          at: e.at,
          kind:
            e.evidence === "integration_failed" && e.what === "opened"
              ? "connection"
              : e.what,
          title: e.title,
          condition: e.condition,
          customer: e.customer,
          to: e.situation_id
            ? `/issues/situations/${e.situation_id}`
            : `/issues/${e.id}`,
        })),
        ...waiting.map((w) => ({
          key: `w${w.at}`,
          at: w.at,
          kind: "review",
          title: `${w.n} new item${w.n > 1 ? "s" : ""} waiting for review`,
          condition: "unknown",
          customer: null,
          to: "/connections/baselines",
        })),
      ].sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime()),
    };
  }

  // Volume & Quality: "Are logs arriving in normal amounts, on time and usable?" From recorded check results.
  @Get("volume-quality")
  async volumeQuality(
    @Query("customerId") customerRaw?: string,
    @Query("hours") hoursRaw?: string,
  ) {
    const only = customerRaw ? uuid(customerRaw) : null;
    const hours = [6, 24, 168].includes(Number(hoursRaw))
      ? Number(hoursRaw)
      : 24;
    const items = await query<{
      id: string;
      kind: string;
      subject: string;
      customer_id: string;
      customer: string;
      expected_value: number | null;
      condition: string | null;
      actual: string | null;
      explanation: string | null;
      evaluated_at: string | null;
    }>(
      `SELECT b.id, b.kind, b.subject, b.customer_id, c.name AS customer, b.expected_value::float8 AS expected_value,
         r.condition::text AS condition, r.actual, r.explanation, r.evaluated_at
       FROM baseline_items b JOIN customers c ON c.id = b.customer_id
       LEFT JOIN LATERAL (SELECT condition, actual, explanation, evaluated_at FROM assurance_results
         WHERE baseline_item_id = b.id ORDER BY evaluated_at DESC LIMIT 1) r ON true
       WHERE b.status = 'approved' AND b.kind IN ('telemetry_volume', 'telemetry_quality')
         AND ($1::uuid IS NULL OR b.customer_id = $1) ORDER BY c.name, b.kind, b.subject`,
      [only],
    );
    const history = items.length
      ? await query<{
          baseline_item_id: string;
          at: string;
          detail: Record<string, unknown> | null;
          condition: string;
        }>(
          `SELECT baseline_item_id, date_trunc('hour', evaluated_at) AS at, (array_agg(detail ORDER BY evaluated_at DESC))[1] AS detail,
             (array_agg(condition::text ORDER BY evaluated_at DESC))[1] AS condition
           FROM assurance_results WHERE baseline_item_id = ANY($1) AND evaluated_at > NOW() - make_interval(hours => $2)
           GROUP BY 1, 2 ORDER BY 2`,
          [items.map((i) => i.id), hours],
        )
      : [];
    // Volume: every hour of the window from the stored counts; a check's own results only hold the hour before each run.
    const now = new Date();
    const where = new Map<string, string>();
    for (const i of items) {
      const id = await itemConnectionId(i.customer_id, i.kind, i.subject);
      if (id) where.set(i.id, id);
    }
    const mine = items.filter((i) => where.has(i.id));
    const facts = mine.length ? await volumeFacts(mine.map((i) => ({ id: i.id, connection: where.get(i.id)!, index: i.subject })), hours) : new Map<string, never>();
    return {
      hours,
      items: items.map((i) => {
        const f = facts.get(i.id);
        const series = f ? volumeSeries(f, hours, now) : [];
        const own = history.filter((h) => h.baseline_item_id === i.id);
        // Quality is measured at the moment of the check and can't be filled in later: its missing hours say why.
        const checked = new Set(own.map((h) => new Date(h.at).getTime()));
        const gaps = i.kind === "telemetry_volume" ? series : series.map((p) => ({ why: checked.has(new Date(p.at).getTime()) ? null : f && f.workerSince !== null && new Date(p.at).getTime() >= f.workerSince && !f.worker.has(new Date(p.at).getTime()) ? "OpsX wasn't running" : "Not measured" }));
        return {
          ...i,
          stale: !i.evaluated_at || Date.now() - new Date(i.evaluated_at).getTime() > STALE_MINUTES * 60_000,
          history: i.kind === "telemetry_volume" ? series.map((p) => ({ at: p.at, condition: "", detail: p.count === null ? null : { count: p.count, normal: p.normal ?? undefined }, why: p.why, backfilled: p.backfilled })) : own,
          gaps: gapsOf(gaps),
        };
      }),
    };
  }
}
