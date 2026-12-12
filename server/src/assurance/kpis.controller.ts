import { BadRequestException, Controller, Get, Query } from "@nestjs/common";
import { one, query } from "../db";
import { uuid } from "../validate";
import { SILENCE_KINDS, splitLogtype, splitSource } from "./baseline";
import { readDelivery, SourceField } from "../connectors/splunk-reads";
import { itemConnectionId, loadSplunkTarget } from "./discovery";
import { bucketMinutes, findGaps, latePeriods } from "./delivery";
import { computeKpis, Kpis, monthRange } from "./kpis";

// Reports · KPIs. Primary question: "How fast do we detect, take and fix problems, and how much did
// customers lose visibility?" Owner API: GET /api/kpis?customerId=&month=YYYY-MM. From OpsX's own records only;
// a finished month is frozen as a snapshot (worker job "kpi-snapshots").

const monthKey = (d: Date) => d.toISOString().slice(0, 7);

export async function kpisFor(
  customerId: string | null,
  from: Date,
  to: Date,
  now = new Date(),
): Promise<Kpis> {
  const alarms = await query<{
    kind: string;
    missing: number | null;
    late: number | null;
    subject: string;
    sensitivity: string | null;
    limit_minutes: number;
    problem_started_at: Date | null;
    opened_at: Date;
    closed_at: Date | null;
  }>(
    `SELECT b.kind, b.subject, b.sensitivity, b.expected_value::float8 AS limit_minutes, i.problem_started_at, i.opened_at,
       i.closed_at, i.blind_missing_minutes::float8 AS missing, i.blind_late_minutes::float8 AS late
     FROM issues i JOIN baseline_items b ON b.id = i.baseline_item_id
     WHERE b.kind = ANY($1) AND ($2::uuid IS NULL OR i.customer_id = $2)
       AND i.opened_at < $4 AND (i.closed_at IS NULL OR i.closed_at >= $3)`,
    [SILENCE_KINDS, customerId, from, to],
  );
  const situations = await query<{
    opened_at: Date;
    closed_at: Date | null;
    acknowledged_at: Date | null;
    closed_by: string | null;
    merged_into: string | null;
    urgent: boolean;
  }>(
    `SELECT s.opened_at, s.closed_at, s.analysis->>'closedBy' AS closed_by, s.merged_into,
       (SELECT min(i.acknowledged_at) FROM issues i WHERE i.situation_id = s.id) AS acknowledged_at,
       (s.root_level IN ('opsx', 'access', 'server') OR EXISTS (
          SELECT 1 FROM issues i JOIN baseline_items b ON b.id = i.baseline_item_id
          WHERE i.situation_id = s.id AND b.sensitivity IN ('critical', 'high'))) AS urgent
     FROM situations s
     WHERE ($1::uuid IS NULL OR s.customer_id = $1) AND s.opened_at >= $2 AND s.opened_at < $3`,
    [customerId, from, to],
  );
  // Every version of a watched reporting check, from approval until it was replaced (or now).
  const watched = await query<{
    kind: string;
    subject: string;
    from: Date;
    to: Date | null;
  }>(
    `SELECT b.kind, b.subject, b.decided_at AS "from", CASE WHEN b.status = 'superseded' THEN b.updated_at END AS "to"
     FROM baseline_items b JOIN customers c ON c.id = b.customer_id
     WHERE b.kind = ANY($1) AND b.status IN ('approved', 'superseded') AND b.decided_at IS NOT NULL
       AND b.sensitivity IS DISTINCT FROM 'not_watched' AND c.status <> 'paused'
       AND ($2::uuid IS NULL OR b.customer_id = $2) AND b.decided_at < $4
       AND (b.status = 'approved' OR b.updated_at >= $3)`,
    [SILENCE_KINDS, customerId, from, to],
  );
  return computeKpis({
    from,
    to,
    now,
    alarms: alarms.map((a) => ({
      kind: a.kind,
      missingMinutes: a.missing,
      lateMinutes: a.late,
      subject: a.subject,
      sensitivity: a.sensitivity,
      limitMinutes: a.limit_minutes,
      problemStartedAt: a.problem_started_at,
      openedAt: a.opened_at,
      closedAt: a.closed_at,
    })),
    situations: situations.map((s) => ({
      openedAt: s.opened_at,
      closedAt: s.closed_at,
      acknowledgedAt: s.acknowledged_at,
      closedBy: s.closed_by,
      mergedInto: s.merged_into,
      urgent: s.urgent,
    })),
    watched,
  });
}

async function monthKpis(customerId: string | null, month: string, now: Date) {
  const range = monthRange(month)!;
  if (now >= range.to) {
    const snap = await one<{ data: Kpis; created_at: string }>(
      `SELECT data, created_at FROM kpi_snapshots WHERE month = $1 AND customer_id IS NOT DISTINCT FROM $2`,
      [range.from, customerId],
    );
    if (snap) return { month, snapshotAt: snap.created_at, kpis: snap.data };
  }
  return {
    month,
    snapshotAt: null,
    kpis: await kpisFor(customerId, range.from, range.to, now),
  };
}

// Worker job, every 5 min: for reporting alarms that recovered at least 10 min ago, search Splunk again for the
// blind period, minute by minute: still without data (gaps longer than the source's rhythm) = lost; indexed later
// than its Late threshold = late; on time = data had resumed (not blind, e.g. the minutes of recovery checks).
// A failed search is retried on a later run; nothing is guessed.
export async function recheckBlindPeriods(limit = 20): Promise<number> {
  const due = await query<{
    id: string;
    customer_id: string;
    kind: string;
    subject: string;
    started: Date;
    closed: Date;
  }>(
    `SELECT i.id, i.customer_id, b.kind, b.subject, i.problem_started_at AS started, i.closed_at AS closed
     FROM issues i JOIN baseline_items b ON b.id = i.baseline_item_id
     WHERE b.kind = ANY($1) AND i.problem_started_at IS NOT NULL AND i.blind_checked_at IS NULL
       AND i.closed_at IS NOT NULL AND i.closed_at < NOW() - interval '10 minutes'
       AND i.closed_at > NOW() - interval '35 days'
     ORDER BY i.closed_at LIMIT $2`,
    [SILENCE_KINDS, limit],
  );
  let done = 0;
  for (const i of due) {
    const connId = await itemConnectionId(i.customer_id, i.kind, i.subject);
    const conn = connId ? await loadSplunkTarget(connId) : null;
    if (!conn) continue;
    const index =
      i.kind === "telemetry_index" ? i.subject : splitSource(i.subject).index;
    const pair =
      i.kind === "telemetry_logtype" ? splitLogtype(i.subject) : null;
    const filter = pair
      ? {
          field: "host" as SourceField,
          value: pair.host,
          and: { field: "sourcetype" as SourceField, value: pair.sourcetype },
        }
      : i.kind === "telemetry_index"
        ? null
        : {
            field: (i.kind === "telemetry_host"
              ? "host"
              : "sourcetype") as SourceField,
            value: splitSource(i.subject).value,
          };
    const step = bucketMinutes(i.started.getTime(), i.closed.getTime());
    const r = await readDelivery(
      conn.target,
      index,
      filter,
      i.started,
      i.closed,
      step,
    );
    if (!r.ok) continue;
    const fact = await one<{ typical: number | null }>(
      `SELECT (value->>'typicalGapSeconds')::float8 AS typical FROM discovered_facts
       WHERE connection_id = $1 AND kind = $2 AND subject = $3`,
      [
        conn.id,
        i.kind === "telemetry_index"
          ? "index_activity"
          : i.kind === "telemetry_host"
            ? "host_activity"
            : i.kind === "telemetry_logtype"
              ? "logtype_pattern"
              : "sourcetype_activity",
        i.subject,
      ],
    );
    const g = findGaps({
      buckets: r.value,
      fromMs: i.started.getTime(),
      toMs: i.closed.getTime(),
      stepMinutes: step,
      typicalGapSeconds: fact?.typical ?? null,
    });
    // Late: buckets Splunk indexed later than the source's Late threshold (detections were blind until then).
    const late = latePeriods({
      buckets: r.value,
      stepMinutes: step,
      lateMinutes: g.minGapMinutes,
    });
    const lateMinutes = late.reduce(
      (n, l) => n + (Date.parse(l.to) - Date.parse(l.from)) / 60_000,
      0,
    );
    await query(
      `UPDATE issues SET blind_missing_minutes = $2, blind_late_minutes = $3, blind_checked_at = NOW() WHERE id = $1`,
      [i.id, g.gapMinutes, lateMinutes],
    );
    done++;
  }
  return done;
}

// Worker job, once a day: freeze last month's KPIs (all customers and each customer) if not done yet.
export async function snapshotLastMonth(now = new Date()): Promise<number> {
  const last = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1),
  );
  const range = monthRange(monthKey(last))!;
  const customers = await query<{ id: string }>("SELECT id FROM customers");
  let saved = 0;
  for (const id of [null, ...customers.map((c) => c.id)]) {
    const exists = await one(
      "SELECT 1 FROM kpi_snapshots WHERE month = $1 AND customer_id IS NOT DISTINCT FROM $2",
      [range.from, id],
    );
    if (exists) continue;
    const data = await kpisFor(id, range.from, range.to, now);
    await query(
      "INSERT INTO kpi_snapshots (month, customer_id, data) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING",
      [range.from, id, JSON.stringify(data)],
    );
    saved++;
  }
  return saved;
}

@Controller()
export class KpisController {
  // Detection, acknowledgement and recovery times, blind time and visibility for one month.
  @Get("kpis")
  async kpis(
    @Query("customerId") customerId?: string,
    @Query("month") monthRaw?: string,
  ) {
    const now = new Date();
    const month = monthRaw ?? monthKey(now);
    if (!monthRange(month) || month > monthKey(now))
      throw new BadRequestException(
        "month must be YYYY-MM, not in the future.",
      );
    const id = customerId ? uuid(customerId) : null;
    const current = await monthKpis(id, month, now);
    // The 6 months up to the chosen one, for the trend.
    const [y, m] = month.split("-").map(Number);
    const trend = [];
    for (let k = 5; k >= 0; k--) {
      const key = monthKey(new Date(Date.UTC(y, m - 1 - k, 1)));
      const r = k === 0 ? current : await monthKpis(id, key, now);
      trend.push({
        month: key,
        mttd: r.kpis.mttd.avg,
        mttr: r.kpis.mttr.avg,
        visibility: r.kpis.visibility.percent,
        blind: r.kpis.blind.sourceMinutes,
      });
    }
    // Confirmed causes: situations verified recovered in the month, by whose side, and what keeps coming back.
    const range = monthRange(month)!;
    const causes = await one<{
      verified: number;
      with_cause: number;
      customer: number;
      ours: number;
      undetermined: number;
      repeats: number;
      repeats_ours: number;
      repeats_customer: number;
    }>(
      `WITH v AS (
         SELECT s.id, s.analysis,
           (SELECT i.cause_side FROM issues i WHERE i.situation_id = s.id AND i.cause IS NOT NULL
            ORDER BY i.cause_at DESC NULLS LAST LIMIT 1) AS side,
           EXISTS (SELECT 1 FROM issues i WHERE i.situation_id = s.id AND i.cause IS NOT NULL) AS has_cause
         FROM situations s
         WHERE s.closed_at >= $2 AND s.closed_at < $3 AND s.merged_into IS NULL AND s.analysis->>'closedBy' = 'verified'
           AND ($1::uuid IS NULL OR s.customer_id = $1))
       SELECT count(*)::int AS verified, count(*) FILTER (WHERE has_cause)::int AS with_cause,
         count(*) FILTER (WHERE has_cause AND side = 'customer')::int AS customer,
         count(*) FILTER (WHERE has_cause AND side = 'ours')::int AS ours,
         count(*) FILTER (WHERE has_cause AND (side IS NULL OR side = 'undetermined'))::int AS undetermined,
         count(*) FILTER (WHERE (analysis->'seenBefore'->>'repeats')::int > 0)::int AS repeats,
         count(*) FILTER (WHERE (analysis->'seenBefore'->>'repeats')::int > 0
           AND analysis->'seenBefore'->'matches'->0->>'side' = 'ours')::int AS repeats_ours,
         count(*) FILTER (WHERE (analysis->'seenBefore'->>'repeats')::int > 0
           AND analysis->'seenBefore'->'matches'->0->>'side' = 'customer')::int AS repeats_customer
       FROM v`,
      [id, range.from, range.to],
    );
    return { ...current, trend, causes };
  }
}
