import { one, query } from "../db";
import { Result } from "../connectors/http";
import {
  Latest,
  readHealth,
  readHostMetrics,
  readLatest,
  readLicenceUsage,
  readUsageBreakdown,
} from "../connectors/splunk-reads";
import { BASELINE_KINDS, BaselineKind, splitSource } from "./baseline";
import {
  CheckResult,
  dayStart,
  evaluateAllowance,
  evaluateHealth,
  evaluateSilence,
} from "./checks";
import { ConnectionTarget, loadSplunkTarget, saveFact } from "./discovery";
import { explainUsage } from "./investigate";

// Runs every approved, evaluated baseline item against fresh evidence, stores the result and keeps issues current.

interface Item {
  id: string;
  customer_id: string;
  kind: BaselineKind;
  subject: string;
  value: number;
  time_zone: string;
}

// Per run: each connection is loaded once, and each index is searched once for all its silence checks.
interface RunCache {
  targets: Map<string, Promise<ConnectionTarget | null>>;
  latest: Map<string, Promise<Result<Latest[]>>>;
}

const failure = (r: { kind: string }, conn: { name: string }) =>
  `${r.kind.replace("_", " ")} on ${conn.name}`;

function notConfigured(kind: BaselineKind, explanation: string): CheckResult {
  return {
    condition: "unknown",
    evidence: "not_configured",
    expected: BASELINE_KINDS[kind].label,
    actual: null,
    explanation,
    sourceTime: null,
    detail: {},
  };
}

// The customer's own connection that reports this index.
async function ownConnection(
  item: Item,
  index: string,
  cache: RunCache,
): Promise<ConnectionTarget | null> {
  const row = await one<{ id: string }>(
    `SELECT f.connection_id AS id FROM discovered_facts f JOIN connections k ON k.id = f.connection_id
     WHERE f.kind IN ('index_activity', 'index_config') AND f.subject = $1 AND k.customer_id = $2
     ORDER BY f.observed_at DESC LIMIT 1`,
    [index, item.customer_id],
  );
  if (!row) return null;
  if (!cache.targets.has(row.id))
    cache.targets.set(row.id, loadSplunkTarget(row.id));
  return cache.targets.get(row.id)!;
}

async function evaluateAllowanceItem(
  item: Item,
  now: Date,
  cache: RunCache,
): Promise<CheckResult> {
  const conn = await ownConnection(item, item.subject, cache);
  if (!conn)
    return notConfigured(
      item.kind,
      "No connection of this customer has this index. Run discovery.",
    );
  const { start } = dayStart(now, item.time_zone);
  const r = await readLicenceUsage(conn.target, item.subject, start, now);
  const result = evaluateAllowance({
    approvedMib: item.value,
    timeZone: item.time_zone,
    usage: r.ok ? r.value : { error: failure(r, conn) },
    now,
  });
  if (result.condition !== "degraded" && result.condition !== "broken")
    return result;
  // Over the line: find out why — which sources, compared with the same time yesterday, and when.
  const b = await readUsageBreakdown(conn.target, item.subject, start, now);
  if (!b.ok)
    return {
      ...result,
      detail: { ...result.detail, whyError: failure(b, conn) },
    };
  const why = explainUsage(b.value.rows, b.value.hours);
  return {
    ...result,
    explanation: `${result.explanation} ${why.summary}`,
    detail: { ...result.detail, why },
  };
}

async function evaluateSilenceItem(
  item: Item,
  now: Date,
  cache: RunCache,
): Promise<CheckResult> {
  const source =
    item.kind === "telemetry_index" ? null : splitSource(item.subject);
  const index = source?.index ?? item.subject;
  const conn = await ownConnection(item, index, cache);
  if (!conn)
    return notConfigured(
      item.kind,
      "No connection of this customer has this index. Run discovery.",
    );
  const key = `${conn.id}/${index}`;
  if (!cache.latest.has(key))
    cache.latest.set(key, readLatest(conn.target, index));
  const r = await cache.latest.get(key)!;
  const field = item.kind === "telemetry_host" ? "host" : "sourcetype";
  const what = source ? `${field} ${source.value} in ${index}` : index;
  if (!r.ok)
    return evaluateSilence({
      what,
      maxSilenceMinutes: item.value,
      lastEvent: null,
      error: failure(r, conn),
      now,
    });
  const times = r.value
    .filter((l) => !source || l[field] === source.value)
    .map((l) => l.last.getTime());
  return evaluateSilence({
    what,
    maxSilenceMinutes: item.value,
    lastEvent: times.length ? new Date(Math.max(...times)) : null,
    now,
  });
}

// Opens an issue on the first non-healthy result, keeps it current, and closes it when healthy again.
async function trackIssue(
  key: string,
  ref: {
    customerId: string | null;
    itemId: string | null;
    connectionId: string | null;
    title: string;
  },
  result: CheckResult,
  now: Date,
): Promise<void> {
  if (result.condition === "healthy") {
    await query(
      "UPDATE issues SET closed_at = $2 WHERE key = $1 AND closed_at IS NULL",
      [key, now],
    );
    return;
  }
  await query(
    `INSERT INTO issues (key, customer_id, baseline_item_id, connection_id, title, condition, evidence, explanation, detail, opened_at, last_seen_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $10, $9, $9)
     ON CONFLICT (key) WHERE closed_at IS NULL DO UPDATE
       SET condition = EXCLUDED.condition, evidence = EXCLUDED.evidence, explanation = EXCLUDED.explanation,
           detail = EXCLUDED.detail, title = EXCLUDED.title, last_seen_at = EXCLUDED.last_seen_at`,
    [
      key,
      ref.customerId,
      ref.itemId,
      ref.connectionId,
      ref.title,
      result.condition,
      result.evidence,
      result.explanation,
      now,
      JSON.stringify(result.detail),
    ],
  );
}

export async function runChecks(now = new Date()): Promise<number> {
  const evaluated = (Object.keys(BASELINE_KINDS) as BaselineKind[]).filter(
    (k) => BASELINE_KINDS[k].evaluated,
  );
  const items = await query<Item>(
    `SELECT b.id, b.customer_id, b.kind, b.subject, b.expected_value::float8 AS value, c.timezone AS time_zone
     FROM baseline_items b JOIN customers c ON c.id = b.customer_id
     WHERE b.status = 'approved' AND c.status <> 'paused' AND b.kind = ANY($1)
     ORDER BY b.customer_id, b.subject`,
    [evaluated],
  );
  const cache: RunCache = { targets: new Map(), latest: new Map() };
  for (const item of items) {
    let result: CheckResult;
    try {
      result =
        item.kind === "ingestion_allowance"
          ? await evaluateAllowanceItem(item, now, cache)
          : await evaluateSilenceItem(item, now, cache);
    } catch (e) {
      // One item failing never stops the others; its result says why it is not known.
      result = {
        condition: "unknown",
        evidence: "integration_failed",
        expected: BASELINE_KINDS[item.kind].label,
        actual: null,
        explanation: `The check could not run: ${(e as Error).message}`,
        sourceTime: null,
        detail: {},
      };
    }
    await query(
      `INSERT INTO assurance_results (baseline_item_id, customer_id, condition, evidence, expected, actual, explanation, detail, source_time, evaluated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        item.id,
        item.customer_id,
        result.condition,
        result.evidence,
        result.expected,
        result.actual,
        result.explanation,
        JSON.stringify(result.detail),
        result.sourceTime,
        now,
      ],
    );
    await trackIssue(
      `item:${item.id}`,
      {
        customerId: item.customer_id,
        itemId: item.id,
        connectionId: null,
        title: `${BASELINE_KINDS[item.kind].label} · ${item.subject}`,
      },
      result,
      now,
    );
  }
  // Issues of items that are no longer approved, or of paused customers, are not watched any more.
  await query(
    `UPDATE issues i SET closed_at = $1
     FROM baseline_items b JOIN customers c ON c.id = b.customer_id
     WHERE i.baseline_item_id = b.id AND i.closed_at IS NULL AND (b.status <> 'approved' OR c.status = 'paused')`,
    [now],
  );
  return items.length;
}

// Splunk's own health report for every tested Splunk connection, customer-owned or shared.
// Nothing is learned here: Splunk's own thresholds are the expectation, so no approval is needed.
export async function runHealthChecks(now = new Date()): Promise<number> {
  const conns = await query<{ id: string }>(
    "SELECT id FROM connections WHERE kind = 'splunk' AND status <> 'not_tested'",
  );
  for (const { id } of conns) {
    const conn = await loadSplunkTarget(id);
    if (!conn) continue;
    const r = await readHealth(conn.target);
    const result = evaluateHealth({
      server: conn.name,
      report: r.ok ? r.value : null,
      error: r.ok
        ? undefined
        : r.kind === "permission_denied"
          ? "permission denied — give the OpsX role the list_health capability"
          : r.kind.replace("_", " "),
    });
    await saveFact(
      id,
      "health_report",
      "splunkd",
      {
        condition: result.condition,
        actual: result.actual,
        explanation: result.explanation,
        features: r.ok ? r.value.features.length : null,
        ...result.detail,
      },
      "GET /services/server/health/splunkd/details",
      null,
    );
    // Server resources (CPU, memory, disk) as Splunk itself records them; shown on Infrastructure.
    const m = await readHostMetrics(conn.target);
    await saveFact(
      id,
      "host_metrics",
      "introspection",
      m.ok
        ? { hosts: m.value }
        : { hosts: [], error: `${m.kind.replace("_", " ")}: ${m.detail}` },
      "index=_introspection component=Hostwide / Partitions (last 30 min)",
      null,
    );
    await trackIssue(
      `health:${id}`,
      {
        customerId: conn.customerId,
        itemId: null,
        connectionId: id,
        title: `Splunk health · ${conn.name}`,
      },
      result,
      now,
    );
  }
  return conns.length;
}
