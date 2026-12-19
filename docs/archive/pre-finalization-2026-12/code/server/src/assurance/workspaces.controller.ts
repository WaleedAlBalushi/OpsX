import { Controller, Get, NotFoundException, Param, Query } from "@nestjs/common";
import { one, query } from "../db";
import { uuid } from "../validate";
import { splitSource } from "./baseline";
import { STALE_MINUTES } from "./states";
import {
  bucketMinutes,
  dayProjection,
  ingestionSignal,
  interruptions,
  matrixCell,
  RECOVERY_WINDOW_MINUTES,
  workerGaps,
} from "./workspaces";

// Read models for the monitoring workspaces. All come from recorded results and facts, so opening a page adds no load
// on Splunk, and a missing value stays missing.

const MATRIX_HOSTS = 200;
const MATRIX_TYPES = 40;
const HISTORY_ROWS = 120;
const CHANGED_ROWS = 200;
const HOURS = [6, 24, 168];
const hoursOf = (raw?: string) =>
  HOURS.includes(Number(raw)) ? Number(raw) : 24;

const WORST = `max(CASE r.condition WHEN 'broken' THEN 3 WHEN 'degraded' THEN 2 WHEN 'unknown' THEN 1 ELSE 0 END)`;
const CONDITION = ["healthy", "unknown", "degraded", "broken"];

@Controller()
export class WorkspacesController {
  // Telemetry · Matrix: hosts by log type, for one customer.
  @Get("telemetry/matrix")
  async matrix(@Query("customerId") customerRaw: string) {
    const customerId = uuid(customerRaw ?? "");
    const rows = await query<{
      subject: string;
      pattern: string | null;
      role: string | null;
      events: number | null;
      host_types: number | null;
      provisional: boolean | null;
      item_id: string | null;
      status: string | null;
      condition: string | null;
      actual: string | null;
      stale: boolean;
    }>(
      `WITH seen AS (
         SELECT DISTINCT ON (f.subject) f.subject, f.value->>'pattern' AS pattern, f.value->>'role' AS role,
           (f.value->>'events24h')::float8 AS events, (f.value->>'hostTypes')::int AS host_types,
           (f.value->>'provisional')::boolean AS provisional
         FROM discovered_facts f JOIN connections k ON k.id = f.connection_id
         WHERE k.customer_id = $1 AND f.kind = 'logtype_pattern' ORDER BY f.subject, f.observed_at DESC),
       items AS (
         SELECT DISTINCT ON (b.subject) b.id, b.subject, b.status::text AS status, b.log_pattern, b.log_role
         FROM baseline_items b WHERE b.customer_id = $1 AND b.kind = 'telemetry_logtype' AND b.status IN ('approved', 'proposed')
         ORDER BY b.subject, (b.status = 'approved') DESC)
       SELECT COALESCE(s.subject, i.subject) AS subject, COALESCE(i.log_pattern, s.pattern) AS pattern,
         COALESCE(i.log_role, s.role) AS role, s.events, s.host_types, s.provisional, i.id AS item_id, i.status,
         r.condition::text AS condition, r.actual,
         COALESCE(r.evaluated_at < NOW() - make_interval(mins => $2), false) AS stale
       FROM seen s FULL JOIN items i ON i.subject = s.subject
       LEFT JOIN LATERAL (SELECT condition, actual, evaluated_at FROM assurance_results
         WHERE baseline_item_id = i.id ORDER BY evaluated_at DESC LIMIT 1) r ON true`,
      [customerId, STALE_MINUTES],
    );
    const cells = rows.map((r) => {
      const { index, value } = splitSource(r.subject);
      const bar = value.indexOf("|");
      return {
        index,
        host: value.slice(0, bar),
        type: value.slice(bar + 1),
        state: matrixCell({ ...r, hostTypes: r.host_types }),
        pattern: r.pattern,
        provisional: r.provisional === true,
        role: r.role,
        actual: r.actual,
        itemId: r.item_id,
      };
    });
    const weight = (s: string) =>
      ({ lost: 3, cannot_evaluate: 2, no_check: 1 })[s] ?? 0;
    const score = new Map<string, number>();
    const typeScore = new Map<string, number>();
    for (const c of cells) {
      score.set(c.host, (score.get(c.host) ?? 0) + weight(c.state) * 100 + 1);
      typeScore.set(c.type, (typeScore.get(c.type) ?? 0) + weight(c.state) * 100 + 1);
    }
    const order = (m: Map<string, number>) =>
      [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([k]) => k);
    const hosts = order(score);
    const types = order(typeScore);
    const shownHosts = new Set(hosts.slice(0, MATRIX_HOSTS));
    const shownTypes = new Set(types.slice(0, MATRIX_TYPES));
    // What each host is (host profiles from discovery), and every host OpsX knows of with its host check, so hosts
    // that stopped (no log type in 14 days) still show as missing instead of disappearing.
    const profiles = await query<{ host: string; value: Record<string, unknown> }>(
      `SELECT DISTINCT ON (f.subject) f.subject AS host, f.value FROM discovered_facts f JOIN connections k ON k.id = f.connection_id
       WHERE k.customer_id = $1 AND f.kind = 'host_profile' ORDER BY f.subject, f.observed_at DESC`,
      [customerId],
    );
    const watched = await query<{ host: string; condition: string | null; stale: boolean | null; status: string }>(
      `SELECT DISTINCT ON (host) host, condition, stale, status FROM (
         SELECT substring(b.subject from position('/' in b.subject) + 1) AS host, b.status::text AS status,
           r.condition::text AS condition, r.evaluated_at < NOW() - make_interval(mins => $2) AS stale
         FROM baseline_items b LEFT JOIN LATERAL (SELECT condition, evaluated_at FROM assurance_results
           WHERE baseline_item_id = b.id ORDER BY evaluated_at DESC LIMIT 1) r ON true
         WHERE b.customer_id = $1 AND b.kind = 'telemetry_host' AND b.status IN ('approved', 'proposed')
         UNION ALL
         SELECT substring(f.subject from position('/' in f.subject) + 1), 'none', NULL, NULL
         FROM discovered_facts f JOIN connections k ON k.id = f.connection_id
         WHERE k.customer_id = $1 AND f.kind = 'host_activity') x
       ORDER BY host, (status = 'approved') DESC, (status = 'proposed') DESC`,
      [customerId, STALE_MINUTES],
    );
    const hostState = (w: (typeof watched)[number]) =>
      w.status !== "approved" ? "not_watched" : !w.condition || w.stale || w.condition === "unknown" ? "unknown" : w.condition === "healthy" ? "reporting" : "missing";
    const states = watched.map((w) => ({ host: w.host, state: hostState(w) }));
    const count = (s: string) => states.filter((x) => x.state === s).length;
    const items = cells.filter((c) => c.itemId);
    return {
      totalHosts: hosts.length,
      totalTypes: types.length,
      hosts: hosts.slice(0, MATRIX_HOSTS),
      types: types.slice(0, MATRIX_TYPES),
      cells: cells.filter((c) => shownHosts.has(c.host) && shownTypes.has(c.type)),
      profiles: Object.fromEntries(profiles.map((p) => [p.host, p.value])),
      // Every host OpsX has discovered for this customer, by its host check.
      hostStates: states,
      hostSummary: { known: states.length, reporting: count("reporting"), missing: count("missing"), unknown: count("unknown"), notWatched: count("not_watched") },
      // Whether log-type monitoring is set up at all: without approved log types, "nothing lost" means nothing.
      monitoring: {
        approved: items.filter((c) => c.state !== "waiting_approval").length,
        proposed: items.filter((c) => c.state === "waiting_approval").length,
        learning: cells.filter((c) => c.state === "learning").length,
        hostCheck: cells.filter((c) => c.state === "host_check").length,
        provisional: cells.filter((c) => c.provisional).length,
      },
    };
  }

  // Telemetry · Fleet (part 2, owner: global = overview and priority, customer = investigation). One row per customer
  // from recorded results only: approved hosts and log types by their latest result (reporting / missing or lost /
  // can't evaluate, a stale or absent result counts as can't evaluate, never as fine), what waits for approval, the
  // first few missing names, and when the last result arrived. Customers needing attention sort first.
  @Get("telemetry/fleet")
  async fleet() {
    const rows = await query<{
      id: string; name: string; status: string;
      hosts: number; hosts_ok: number; hosts_bad: number;
      types: number; types_ok: number; types_bad: number;
      proposed: number; last_at: string | null;
      missing_hosts: string[] | null; missing_types: string[] | null;
    }>(
      `WITH latest AS (
         SELECT b.customer_id, b.kind, b.subject, r.condition::text AS condition, r.evaluated_at,
           (r.evaluated_at IS NULL OR r.evaluated_at < NOW() - make_interval(mins => $1) OR r.condition::text = 'unknown') AS blind
         FROM baseline_items b
         LEFT JOIN LATERAL (SELECT condition, evaluated_at FROM assurance_results
           WHERE baseline_item_id = b.id ORDER BY evaluated_at DESC LIMIT 1) r ON true
         WHERE b.status = 'approved' AND b.kind IN ('telemetry_host', 'telemetry_logtype'))
       SELECT c.id, c.name, c.status::text AS status,
         count(l.kind) FILTER (WHERE l.kind = 'telemetry_host')::int AS hosts,
         count(*) FILTER (WHERE l.kind = 'telemetry_host' AND NOT l.blind AND l.condition = 'healthy')::int AS hosts_ok,
         count(*) FILTER (WHERE l.kind = 'telemetry_host' AND NOT l.blind AND l.condition <> 'healthy')::int AS hosts_bad,
         count(l.kind) FILTER (WHERE l.kind = 'telemetry_logtype')::int AS types,
         count(*) FILTER (WHERE l.kind = 'telemetry_logtype' AND NOT l.blind AND l.condition = 'healthy')::int AS types_ok,
         count(*) FILTER (WHERE l.kind = 'telemetry_logtype' AND NOT l.blind AND l.condition <> 'healthy')::int AS types_bad,
         (SELECT count(*)::int FROM baseline_items p WHERE p.customer_id = c.id AND p.status = 'proposed'
            AND p.kind IN ('telemetry_host', 'telemetry_logtype')) AS proposed,
         max(l.evaluated_at) AS last_at,
         (array_agg(substring(l.subject from position('/' in l.subject) + 1) ORDER BY l.subject)
            FILTER (WHERE l.kind = 'telemetry_host' AND NOT l.blind AND l.condition <> 'healthy'))[1:5] AS missing_hosts,
         (array_agg(replace(substring(l.subject from position('/' in l.subject) + 1), '|', ' · ') ORDER BY l.subject)
            FILTER (WHERE l.kind = 'telemetry_logtype' AND NOT l.blind AND l.condition <> 'healthy'))[1:5] AS missing_types
       FROM customers c LEFT JOIN latest l ON l.customer_id = c.id
       GROUP BY c.id ORDER BY lower(c.name)`,
      [STALE_MINUTES],
    );
    return rows.map((r) => ({
      ...r,
      hosts_blind: r.hosts - r.hosts_ok - r.hosts_bad,
      types_blind: r.types - r.types_ok - r.types_bad,
      missing_hosts: r.missing_hosts ?? [],
      missing_types: r.missing_types ?? [],
    }));
  }

  // Telemetry · History: when each source was fine, late, silent or unverifiable.
  @Get("telemetry/history")
  async history(
    @Query("customerId") customerRaw: string,
    @Query("hours") hoursRaw?: string,
  ) {
    const customerId = uuid(customerRaw ?? "");
    const hours = hoursOf(hoursRaw);
    const minutes = bucketMinutes(hours);
    const rows = await query<{
      id: string;
      kind: string;
      subject: string;
      pattern: string | null;
      bucket: string | null;
      worst: number | null;
    }>(
      `SELECT b.id, b.kind, b.subject, b.log_pattern AS pattern,
         date_bin(make_interval(mins => $3), r.evaluated_at, TIMESTAMPTZ '2026-01-01 00:00:00+00') AS bucket, ${WORST} AS worst
       FROM baseline_items b
       LEFT JOIN assurance_results r ON r.baseline_item_id = b.id AND r.evaluated_at > NOW() - make_interval(hours => $2)
       WHERE b.customer_id = $1 AND b.status = 'approved' AND b.kind IN ('telemetry_host', 'telemetry_logtype')
       GROUP BY b.id, bucket`,
      [customerId, hours, minutes],
    );
    const items = new Map<
      string,
      { id: string; kind: string; subject: string; pattern: string | null; cells: Record<string, string>; bad: number }
    >();
    for (const r of rows) {
      const it =
        items.get(r.id) ??
        { id: r.id, kind: r.kind, subject: r.subject, pattern: r.pattern, cells: {}, bad: 0 };
      if (r.bucket && r.worst !== null) {
        it.cells[new Date(r.bucket).toISOString()] = CONDITION[r.worst]!;
        if (r.worst >= 1) it.bad += r.worst;
      }
      items.set(r.id, it);
    }
    const step = minutes * 60_000;
    const end = Math.floor(Date.now() / step) * step;
    const buckets: string[] = [];
    const origin = Date.UTC(2026, 0, 1);
    const aligned = end - ((end - origin) % step);
    for (let t = aligned - (hours * 60 / minutes - 1) * step; t <= aligned; t += step)
      buckets.push(new Date(t).toISOString());
    const sorted = [...items.values()].sort(
      (a, b) => b.bad - a.bad || a.subject.localeCompare(b.subject),
    );
    // Interruptions from the raw results, not the squares: when each one started, when it ended, how long it lasted.
    const shown = sorted.slice(0, HISTORY_ROWS);
    const raw = shown.length
      ? await query<{ id: string; at: string; condition: string }>(
          `SELECT baseline_item_id AS id, evaluated_at AS at, condition::text AS condition FROM assurance_results
           WHERE baseline_item_id = ANY($1) AND evaluated_at > NOW() - make_interval(hours => $2) ORDER BY evaluated_at`,
          [shown.map((r) => r.id), hours],
        )
      : [];
    const episodes = shown.flatMap((r) =>
      interruptions(raw.filter((x) => x.id === r.id)).map((e) => ({ ...e, id: r.id, subject: r.subject, kind: r.kind, state: e.kind })),
    );
    return {
      hours,
      minutes,
      buckets,
      total: sorted.length,
      rows: shown,
      episodes: episodes.sort((a, b) => new Date(b.from).getTime() - new Date(a.from).getTime()),
    };
  }

  // Ingestion & Licensing: every customer's day against their approved allowance, plus each Splunk's licensed capacity.
  @Get("ingestion/fleet")
  async ingestionFleet(@Query("customerId") customerRaw?: string) {
    const only = customerRaw ? uuid(customerRaw) : null;
    const allowances = await query<{
      id: string;
      kind: string;
      customer_id: string;
      customer: string;
      timezone: string;
      subject: string;
      allowed: number;
      hours_elapsed: number;
    }>(
      `SELECT b.id, b.kind, b.customer_id, c.name AS customer, c.timezone, b.subject, b.expected_value::float8 AS allowed,
         extract(epoch FROM (NOW() AT TIME ZONE c.timezone) - date_trunc('day', NOW() AT TIME ZONE c.timezone)) / 3600 AS hours_elapsed
       FROM baseline_items b JOIN customers c ON c.id = b.customer_id
       WHERE b.kind IN ('customer_allowance', 'ingestion_allowance') AND b.status = 'approved'
         AND ($1::uuid IS NULL OR b.customer_id = $1)
       ORDER BY lower(c.name), b.kind = 'customer_allowance' DESC, b.subject`,
      [only],
    );
    const ids = allowances.map((a) => a.id);
    const days = ids.length
      ? await query<{ item: string; day: string; mib: number | null; today: boolean }>(
          `SELECT r.baseline_item_id AS item, to_char((r.evaluated_at AT TIME ZONE c.timezone)::date, 'YYYY-MM-DD') AS day,
             max((r.detail->>'usedMib')::float8) AS mib,
             (r.evaluated_at AT TIME ZONE c.timezone)::date = (NOW() AT TIME ZONE c.timezone)::date AS today
           FROM assurance_results r JOIN customers c ON c.id = r.customer_id
           WHERE r.baseline_item_id = ANY($1) AND r.evaluated_at > NOW() - interval '31 days' AND r.detail ? 'usedMib'
           GROUP BY 1, 2, 4 ORDER BY 2`,
          [ids],
        )
      : [];
    const latest = ids.length
      ? await query<{
          item: string;
          condition: string;
          explanation: string;
          evaluated_at: string;
        }>(
          `SELECT DISTINCT ON (baseline_item_id) baseline_item_id AS item, condition::text AS condition, explanation, evaluated_at
           FROM assurance_results WHERE baseline_item_id = ANY($1) ORDER BY baseline_item_id, evaluated_at DESC`,
          [ids],
        )
      : [];
    const capacity = await query<{
      id: string;
      name: string;
      customer: string | null;
      customer_id: string | null;
      value: { quotaBytes?: number | null; usedBytes?: number | null; error?: string } | null;
      observed_at: string | null;
    }>(
      `SELECT k.id, k.name, c.name AS customer, k.customer_id, f.value, f.observed_at
       FROM connections k LEFT JOIN customers c ON c.id = k.customer_id
       LEFT JOIN discovered_facts f ON f.connection_id = k.id AND f.kind = 'license_capacity'
       WHERE k.kind = 'splunk' AND ($1::uuid IS NULL OR k.customer_id = $1) ORDER BY lower(k.name)`,
      [only],
    );
    return {
      allowances: allowances.map((a) => {
        const own = days.filter((d) => d.item === a.id);
        const today = own.find((d) => d.today)?.mib ?? null;
        const finished = own
          .filter((d) => !d.today && d.mib !== null)
          .map((d) => d.mib!);
        const projection = dayProjection(today, a.hours_elapsed);
        const last = latest.find((l) => l.item === a.id);
        const fresh =
          last &&
          Date.now() - new Date(last.evaluated_at).getTime() <
            STALE_MINUTES * 60_000;
        return {
          id: a.id,
          // "customer": the customer allowance (all its data, ADR-0025); "index": an optional index allowance.
          scope: a.kind === "customer_allowance" ? "customer" : "index",
          customerId: a.customer_id,
          customer: a.customer,
          // The days below are this customer's days (midnight in this time zone), not UTC days.
          timezone: a.timezone,
          index: a.subject,
          allowedMib: a.allowed,
          usedMib: today,
          percent: today === null ? null : (today / a.allowed) * 100,
          condition: fresh ? last.condition : "unknown",
          explanation: last?.explanation ?? "No check result yet.",
          evaluatedAt: last?.evaluated_at ?? null,
          hoursElapsed: a.hours_elapsed,
          projection,
          ...ingestionSignal(finished, projection?.value ?? null),
          days: own.map(({ day, mib }) => ({ day, mib })),
        };
      }),
      capacity: capacity.map((k) => ({
        id: k.id,
        name: k.name,
        customer: k.customer,
        customerId: k.customer_id,
        quotaBytes: k.value?.quotaBytes ?? null,
        usedBytes: k.value?.usedBytes ?? null,
        error: k.value
          ? (k.value.error ?? null)
          : "Not read yet. It is read on the next Splunk health check.",
        observedAt: k.observed_at,
      })),
    };
  }

  // Telemetry · Blind spots: what OpsX expects but can't see, and when it wasn't able to look.
  @Get("console/blindspots")
  async blindspots(@Query("customerId") customerRaw?: string) {
    const only = customerRaw ? uuid(customerRaw) : null;
    const items = await query<{
      id: string;
      customer_id: string;
      customer: string;
      kind: string;
      subject: string;
      status: string;
      condition: string | null;
      evidence: string | null;
      evaluated_at: string | null;
      explanation: string | null;
    }>(
      `SELECT b.id, b.customer_id, c.name AS customer, b.kind, b.subject, b.status::text AS status,
         r.condition::text AS condition, r.evidence::text AS evidence, r.evaluated_at, r.explanation
       FROM baseline_items b JOIN customers c ON c.id = b.customer_id
       LEFT JOIN LATERAL (SELECT condition, evidence, evaluated_at, explanation FROM assurance_results
         WHERE baseline_item_id = b.id ORDER BY evaluated_at DESC LIMIT 1) r ON true
       WHERE b.status IN ('approved', 'proposed') AND b.kind <> 'index_retention' AND ($1::uuid IS NULL OR b.customer_id = $1)`,
      [only],
    );
    const stale = (at: string | null) =>
      !!at && Date.now() - new Date(at).getTime() > STALE_MINUTES * 60_000;
    const pick = (fn: (i: (typeof items)[number]) => boolean) =>
      items.filter(fn).map((i) => ({
        id: i.id,
        customerId: i.customer_id,
        customer: i.customer,
        kind: i.kind,
        subject: i.subject,
        evidence: i.evidence,
        evaluatedAt: i.evaluated_at,
        explanation: i.explanation,
      }));
    const facts = await query<{
      id: string;
      name: string;
      customer: string | null;
      customer_id: string | null;
      status: string;
      metrics_error: string | null;
      pipeline_error: string | null;
      metrics_at: string | null;
      licence_error: string | null;
    }>(
      `SELECT k.id, k.name, c.name AS customer, k.customer_id, k.status::text AS status,
         m.value->>'error' AS metrics_error, m.value->>'pipelineError' AS pipeline_error, m.observed_at AS metrics_at,
         l.value->>'error' AS licence_error
       FROM connections k LEFT JOIN customers c ON c.id = k.customer_id
       LEFT JOIN discovered_facts m ON m.connection_id = k.id AND m.kind = 'host_metrics'
       LEFT JOIN discovered_facts l ON l.connection_id = k.id AND l.kind = 'license_capacity'
       WHERE k.kind = 'splunk' AND ($1::uuid IS NULL OR k.customer_id = $1) ORDER BY lower(k.name)`,
      [only],
    );
    const metrics = facts.flatMap((k) => {
      const base = { connectionId: k.id, connection: k.name, customerId: k.customer_id, customer: k.customer };
      return [
        ...(k.status !== "ok" ? [{ ...base, what: "Connection Doctor", why: `Last result: ${k.status.replace("_", " ")}` }] : []),
        ...(!k.metrics_at ? [{ ...base, what: "Server resources", why: "Never read" }] : []),
        ...(k.metrics_error ? [{ ...base, what: "Server resources", why: k.metrics_error }] : []),
        ...(k.pipeline_error ? [{ ...base, what: "Queues and forwarders", why: k.pipeline_error }] : []),
        ...(k.licence_error ? [{ ...base, what: "Splunk licence capacity", why: k.licence_error }] : []),
      ];
    });
    const recorded = await query<{
      id: string;
      name: string;
      kind: string;
      customer_id: string | null;
      customer: string | null;
    }>(
      `SELECT n.id, n.name, n.kind, n.customer_id, c.name AS customer FROM topology_nodes n
       LEFT JOIN customers c ON c.id = n.customer_id
       WHERE $1::uuid IS NULL OR n.customer_id = $1 OR n.customer_id IS NULL ORDER BY lower(n.name) LIMIT 100`,
      [only],
    );
    const to = new Date();
    const from = new Date(to.getTime() - 7 * 86_400_000);
    const cycles = await query<{ started_at: string }>(
      "SELECT started_at FROM worker_cycles WHERE started_at > $1 ORDER BY started_at",
      [from],
    );
    const firstCheck = await one<{ at: string | null }>(
      "SELECT min(evaluated_at) AS at FROM assurance_results",
    );
    const start = firstCheck?.at && new Date(firstCheck.at) > from ? new Date(firstCheck.at) : from;
    const failed = await query<{ customer: string; at: string; items: number }>(
      `SELECT c.name AS customer, date_trunc('hour', r.evaluated_at) AS at, count(DISTINCT r.baseline_item_id)::int AS items
       FROM assurance_results r JOIN customers c ON c.id = r.customer_id
       WHERE r.evidence = 'integration_failed' AND r.evaluated_at > $1 AND ($2::uuid IS NULL OR r.customer_id = $2)
       GROUP BY 1, 2 ORDER BY 2 DESC LIMIT 48`,
      [from, only],
    );
    return {
      noCheck: pick((i) => i.status === "approved" && !i.condition),
      cannotEvaluate: pick(
        (i) =>
          i.status === "approved" &&
          !!i.condition &&
          (i.condition === "unknown" || stale(i.evaluated_at)),
      ),
      waiting: pick((i) => i.status === "proposed"),
      metrics,
      recorded,
      workerGaps: firstCheck?.at ? workerGaps(cycles.map((c) => c.started_at), start, to) : [],
      integrationFailed: failed,
    };
  }

  // Issues · What changed: one timeline across monitoring, OpsX and people's actions. For troubleshooting, not change control.
  @Get("console/changed")
  async changed(
    @Query("customerId") customerRaw?: string,
    @Query("hours") hoursRaw?: string,
  ) {
    const only = customerRaw ? uuid(customerRaw) : null;
    const hours = hoursOf(hoursRaw);
    const rows = await query<{
      at: string;
      source: string;
      what: string;
      detail: string | null;
      customer: string | null;
      to: string | null;
    }>(
      `SELECT * FROM (
         SELECT i.opened_at AS at, 'Monitoring' AS source, 'Issue opened' AS what, i.title AS detail, c.name AS customer, '/issues/' || i.id AS to
         FROM issues i LEFT JOIN customers c ON c.id = i.customer_id
         WHERE i.opened_at > NOW() - make_interval(hours => $2) AND ($1::uuid IS NULL OR i.customer_id = $1)
         UNION ALL
         SELECT i.closed_at, 'Monitoring', 'Recovery verified', i.title, c.name, '/issues/' || i.id
         FROM issues i LEFT JOIN customers c ON c.id = i.customer_id
         WHERE i.closed_at > NOW() - make_interval(hours => $2) AND ($1::uuid IS NULL OR i.customer_id = $1)
         UNION ALL
         SELECT f.first_seen, 'Splunk', 'New ' || replace(replace(f.kind, '_activity', ''), '_pattern', ''), f.subject, c.name, NULL
         FROM discovered_facts f JOIN connections k ON k.id = f.connection_id LEFT JOIN customers c ON c.id = k.customer_id
         WHERE f.first_seen > NOW() - make_interval(hours => $2) AND f.kind IN ('index_activity', 'host_activity', 'logtype_pattern', 'forwarder', 'saved_search')
           AND f.first_seen > k.created_at + interval '1 day' AND ($1::uuid IS NULL OR k.customer_id = $1)
         UNION ALL
         SELECT r.requested_at, 'Change approval', 'CR-' || r.number || ' requested', r.title, c.name, '/changes?id=' || r.id
         FROM change_requests r LEFT JOIN customers c ON c.id = r.customer_id
         WHERE r.requested_at > NOW() - make_interval(hours => $2) AND ($1::uuid IS NULL OR r.customer_id = $1)
         UNION ALL
         SELECT r.done_at, 'Change approval', 'CR-' || r.number || ' done', r.title, c.name, '/changes?id=' || r.id
         FROM change_requests r LEFT JOIN customers c ON c.id = r.customer_id
         WHERE r.done_at > NOW() - make_interval(hours => $2) AND ($1::uuid IS NULL OR r.customer_id = $1)
         UNION ALL
         SELECT m.starts_at, 'Maintenance', 'Maintenance window', m.reason, c.name, NULL
         FROM maintenance_windows m LEFT JOIN customers c ON c.id = m.customer_id
         WHERE m.starts_at > NOW() - make_interval(hours => $2) AND ($1::uuid IS NULL OR m.customer_id = $1 OR m.customer_id IS NULL)
         UNION ALL
         SELECT a.at, 'OpsX', replace(a.action, '.', ' · '), a.actor_label, c.name, NULL
         FROM audit_log a LEFT JOIN customers c ON c.id::text = COALESCE(a.detail->>'customerId', CASE WHEN a.target_type = 'customer' THEN a.target_id END)
         WHERE a.at > NOW() - make_interval(hours => $2)
           AND (a.action LIKE 'baseline.%' OR a.action LIKE 'topology.%' OR a.action LIKE 'connection.%' OR a.action LIKE 'customer.%')
           AND ($1::uuid IS NULL OR c.id = $1)
       ) t ORDER BY at DESC LIMIT ${CHANGED_ROWS}`,
      [only, hours],
    );
    const connected = await one<{ n: number }>(
      "SELECT count(*)::int AS n FROM connections WHERE kind = 'aws'",
    );
    return { hours, rows, limit: CHANGED_ROWS, awsConnected: (connected?.n ?? 0) > 0 };
  }

  // Investigation: aligned evidence around a problem, and the same check before and after it.
  @Get("issues/:id/evidence")
  async issueEvidence(@Param("id") id: string) {
    const i = await one<{
      id: string;
      customer_id: string | null;
      connection_id: string | null;
      baseline_item_id: string | null;
      opened_at: string;
      closed_at: string | null;
      problem_started_at: string | null;
    }>(
      `SELECT id, customer_id, connection_id, baseline_item_id, opened_at, closed_at, problem_started_at
       FROM issues WHERE id = $1`,
      [uuid(id)],
    );
    if (!i) throw new NotFoundException();
    const started = new Date(i.problem_started_at ?? i.opened_at);
    const ended = i.closed_at ? new Date(i.closed_at) : new Date();
    const hour = 3_600_000;
    const from = new Date(Math.max(started.getTime() - 2 * hour, ended.getTime() - 48 * hour));
    const to = new Date(Math.min(Date.now(), ended.getTime() + hour));
    const minutes = Math.max(5, Math.ceil((to.getTime() - from.getTime()) / 60_000 / 48 / 5) * 5);
    const bucket = `date_bin(make_interval(mins => ${minutes}), r.evaluated_at, TIMESTAMPTZ '2026-01-01 00:00:00+00')`;
    const lane = async (where: string, params: unknown[]) =>
      (
        await query<{ at: string; worst: number }>(
          `SELECT ${bucket} AS at, ${WORST} AS worst FROM assurance_results r
           WHERE r.evaluated_at BETWEEN $1 AND $2 AND ${where} GROUP BY 1 ORDER BY 1`,
          [from, to, ...params],
        )
      ).map((p) => ({ at: p.at, state: CONDITION[p.worst]! }));
    const customer = i.customer_id;
    const reach = customer
      ? await query<{ at: string; failed: boolean }>(
          `SELECT ${bucket} AS at, bool_or(r.evidence = 'integration_failed') AS failed FROM assurance_results r
           WHERE r.evaluated_at BETWEEN $1 AND $2 AND r.customer_id = $3 GROUP BY 1 ORDER BY 1`,
          [from, to, customer],
        )
      : [];
    const own = i.baseline_item_id
      ? await lane("r.baseline_item_id = $3", [i.baseline_item_id])
      : [];
    const related = customer
      ? await lane(
          `r.customer_id = $3 AND ($4::uuid IS NULL OR r.baseline_item_id <> $4)
           AND r.baseline_item_id IN (SELECT id FROM baseline_items WHERE kind IN ('telemetry_host', 'telemetry_logtype', 'telemetry_index'))`,
          [customer, i.baseline_item_id],
        )
      : [];
    const lastGood = customer
      ? await one<{ at: string | null }>(
          "SELECT max(evaluated_at) AS at FROM assurance_results WHERE customer_id = $1 AND evidence <> 'integration_failed'",
          [customer],
        )
      : null;
    const events = customer
      ? await query<{ at: string; what: string; to: string }>(
          `SELECT * FROM (
             SELECT opened_at AS at, 'Opened: ' || title AS what, '/issues/' || id AS to FROM issues
             WHERE customer_id = $1 AND opened_at BETWEEN $2 AND $3
             UNION ALL
             SELECT closed_at, 'Recovered: ' || title, '/issues/' || id FROM issues
             WHERE customer_id = $1 AND closed_at BETWEEN $2 AND $3
             UNION ALL
             SELECT done_at, 'CR-' || number || ' done: ' || title, '/changes?id=' || id FROM change_requests
             WHERE customer_id = $1 AND done_at BETWEEN $2 AND $3
           ) t ORDER BY at LIMIT 40`,
          [customer, from, to],
        )
      : [];
    const period = async (a: Date, b: Date) => {
      if (!i.baseline_item_id) return null;
      return one<{ total: number; healthy: number; actual: string | null }>(
        `SELECT count(*)::int AS total, count(*) FILTER (WHERE condition = 'healthy')::int AS healthy,
           (array_agg(actual ORDER BY evaluated_at DESC))[1] AS actual
         FROM assurance_results WHERE baseline_item_id = $1 AND evaluated_at BETWEEN $2 AND $3`,
        [i.baseline_item_id, a, b],
      );
    };
    const aws = await one<{ n: number }>(
      "SELECT count(*)::int AS n FROM connections WHERE kind = 'aws'",
    );
    return {
      from,
      to,
      minutes,
      started,
      ended: i.closed_at,
      lanes: {
        reach: reach.map((r) => ({ at: r.at, state: r.failed ? "unknown" : "healthy" })),
        own,
        related,
      },
      lastGoodRead: lastGood?.at ?? null,
      events,
      before: await period(new Date(started.getTime() - 2 * hour), started),
      after: i.closed_at
        ? await period(new Date(i.closed_at), new Date(Math.min(Date.now(), new Date(i.closed_at).getTime() + RECOVERY_WINDOW_MINUTES * 60_000)))
        : null,
      afterMinutes: i.closed_at
        ? Math.round(Math.min(RECOVERY_WINDOW_MINUTES, (Date.now() - new Date(i.closed_at).getTime()) / 60_000))
        : null,
      // The last checks up to closing: these are the ones that verified recovery.
      verifiedBy: i.baseline_item_id && i.closed_at
        ? await query<{ at: string; condition: string }>(
            `SELECT evaluated_at AS at, condition::text AS condition FROM assurance_results
             WHERE baseline_item_id = $1 AND evaluated_at <= $2 ORDER BY evaluated_at DESC LIMIT 12`,
            [i.baseline_item_id, i.closed_at],
          )
        : [],
      awsConnected: (aws?.n ?? 0) > 0,
    };
  }

  // Splunk Operations · Forwarders: what Splunk reports about its forwarders. A missing report is not a lost forwarder.
  @Get("splunk/forwarders")
  async forwarders(@Query("customerId") customerRaw?: string) {
    const only = customerRaw ? uuid(customerRaw) : null;
    return query(
      `SELECT k.id AS connection_id, k.name AS connection, k.customer_id, c.name AS customer, f.subject AS name, f.value, f.observed_at, f.first_seen,
         b.id AS item_id, b.status::text AS status, r.condition::text AS condition, r.actual, r.evaluated_at
       FROM discovered_facts f JOIN connections k ON k.id = f.connection_id LEFT JOIN customers c ON c.id = k.customer_id
       LEFT JOIN baseline_items b ON b.customer_id = k.customer_id AND b.kind = 'telemetry_forwarder' AND b.subject = f.subject AND b.status IN ('approved', 'proposed')
       LEFT JOIN LATERAL (SELECT condition, actual, evaluated_at FROM assurance_results WHERE baseline_item_id = b.id ORDER BY evaluated_at DESC LIMIT 1) r ON true
       WHERE f.kind = 'forwarder' AND ($1::uuid IS NULL OR k.customer_id = $1)
       ORDER BY CASE r.condition WHEN 'broken' THEN 0 WHEN 'degraded' THEN 1 WHEN 'unknown' THEN 2 ELSE 3 END, lower(f.subject) LIMIT 500`,
      [only],
    );
  }
}
