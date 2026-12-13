import { storeHours } from "./volume-hours";
import { siemKinds } from "../siem/adapters";
import { one, query } from "../db";
import { Result } from "../connectors/http";
import { licenceDeniedCheck } from "../connectors/splunk";
import {
  Latest,
  readHealth,
  readHostMetrics,
  readPipelineStats,
  readLatest,
  readLicenceCapacity,
  readLicenceUsage,
  readScopeUsage,
  readSavedSearches,
  readSchedulerRuns,
  readUsageBreakdown,
  LATE_STEPS,
  SavedSearch,
  SearchRuns,
  searchSubject,
} from "../connectors/splunk-reads";
import {
  BASELINE_KINDS,
  BaselineKind,
  isSilenceKind,
  Sensitivity,
  searchLateSeconds,
  splitLogtype,
  splitSource,
} from "./baseline";
import {
  Parsing,
  readDelay,
  readHourly,
  readParsing,
} from "../connectors/blindspots";
import {
  CheckResult,
  dayStart,
  evaluateAllowance,
  evaluateForwarder,
  evaluateHealth,
  evaluateLogType,
  evaluateQuality,
  evaluateScheduledSearch,
  evaluateScheduler,
  LogTypeExpectation,
  evaluateSilence,
  evaluateVolume,
} from "./checks";
import {
  ConnectionTarget,
  itemConnectionId,
  loadSplunkTarget,
  saveFact,
} from "./discovery";
import { explainUsage } from "./investigate";
import { customerResources, OWNS_INDEX } from "./customer-resources";
import { Part, sumParts } from "./customer-usage";
import { cronIntervalMinutes } from "./cron";
import { runPlaybook } from "./playbooks";

// Consecutive Healthy checks (5 min apart) before a recovery counts as verified.
export const RECOVERY_CHECKS = 3;
// A platform condition such as Splunk health can flip on and off for hours, whatever the customer's size. It stays
// one open problem until it has been stable for an hour (12 checks, every 5 min) instead of reopening each time.
export const STABLE_RECOVERY_CHECKS = 12;
export const RECOVERY_NEEDED_SQL = `CASE WHEN i.key LIKE 'health:%' THEN ${STABLE_RECOVERY_CHECKS} ELSE ${RECOVERY_CHECKS} END`;
export const recoveryChecksFor = (key: string) =>
  key.startsWith("health:") ? STABLE_RECOVERY_CHECKS : RECOVERY_CHECKS;

// Runs every approved, evaluated baseline item against fresh evidence, stores the result and keeps issues current.

interface Item {
  id: string;
  customer_id: string;
  kind: BaselineKind;
  subject: string;
  value: number;
  time_zone: string;
  sensitivity: Sensitivity | null;
  late_minutes: number | null;
  log_role: "security" | "health" | null;
}

// Per run: each connection is loaded once, and each index is searched once for all its silence checks.
interface RunCache {
  targets: Map<string, Promise<ConnectionTarget | null>>;
  latest: Map<string, Promise<Result<Latest[]>>>;
  parsing: Map<string, Promise<Result<Parsing>>>;
  // Approved expected log types per customer + host ("customer|index/host").
  logTypes: Map<string, Promise<LogTypeExpectation[]>>;
  // Scheduled searches per connection, and scheduler runs per connection + window.
  saved: Map<string, Promise<Result<SavedSearch[]>>>;
  runs: Map<string, Promise<Result<SearchRuns[]>>>;
}

// 8 days of hourly volume change only once an hour: kept across runs, per connection, index and hour.
const hourlyCache = new Map<
  string,
  Promise<Result<Array<{ start: Date; count: number }>>>
>();
const QUALITY_WINDOW_MINUTES = 60;

// Each failed read counts once, however many checks share its cached result.
const counted = new WeakSet<object>();
const failure = (r: { kind: string }, conn: { id?: string; name: string }) => {
  const text = `${r.kind.replace("_", " ")} on ${conn.name}`;
  if (conn.id && (r.kind === "timeout" || r.kind === "unreachable") && !counted.has(r)) {
    counted.add(r);
    strike(conn.id, r.kind, text);
  }
  return text;
};

// A Splunk that doesn't answer (30 Nov: one unreachable Splunk made every check round take ~500 s instead of ~2 s,
// so every customer's results went stale). After it refuses the connection once, or times out twice, within 2 minutes,
// its remaining checks say so at once (Unknown, integration failed) instead of each waiting for its own timeout. Each
// failed request costs ~16 s (3 tries × 5 s connect), and a round runs longer than 2 minutes, so the skip lasts
// 10 minutes; the 5-minute health read still asks it each time and clears the skip once it answers. One slow search
// alone doesn't trip it.
const SKIP_MS = 10 * 60_000;
const strikes = new Map<string, { n: number; at: number; kind: string; text: string }>();
function strike(id: string, kind: string, text: string, now = Date.now()) {
  const s = strikes.get(id);
  const fresh = s && now - s.at <= SKIP_MS;
  strikes.set(id, { n: fresh ? s.n + 1 : 1, at: now, kind, text });
}
/** A Splunk answered: forget its failures. */
function answered(id: string) {
  strikes.delete(id);
}
export function skipReason(id: string, now = Date.now()): string | null {
  const s = strikes.get(id);
  if (!s || now - s.at > SKIP_MS) return null;
  return s.kind === "unreachable" || s.n >= 2 ? s.text : null;
}
function answering(t: ConnectionTarget | null): ConnectionTarget | null {
  const why = t ? skipReason(t.id) : null;
  if (t && why)
    throw new Error(
      `${t.name} didn't answer earlier in this check round (${why}); OpsX asks it again within 2 minutes.`,
    );
  return t;
}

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
     WHERE f.kind IN ('index_activity', 'index_config') AND f.subject = $1 AND ${OWNS_INDEX("$1", "$2")}
     ORDER BY f.observed_at DESC LIMIT 1`,
    [index, item.customer_id],
  );
  if (!row) return null;
  if (!cache.targets.has(row.id))
    cache.targets.set(row.id, loadSplunkTarget(row.id));
  return answering(await cache.targets.get(row.id)!);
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

// ADR-0025: today's total over everything the customer owns, against the contract's daily allowance. Each Splunk is
// searched once; any part that can't be read makes the total Unknown.
async function evaluateCustomerAllowanceItem(
  item: Item,
  now: Date,
  cache: RunCache,
): Promise<CheckResult> {
  const resources = await customerResources(item.customer_id);
  if (!resources.length)
    return notConfigured(
      item.kind,
      "This customer has no Splunk of its own and no index assigned on a shared Splunk, so nothing can be counted.",
    );
  const { start } = dayStart(now, item.time_zone);
  const parts: Part[] = [];
  for (const res of resources) {
    if (!cache.targets.has(res.connectionId))
      cache.targets.set(res.connectionId, loadSplunkTarget(res.connectionId));
    const conn = answering(await cache.targets.get(res.connectionId)!);
    if (!conn) {
      parts.push({ name: res.name, error: "connection removed" });
      continue;
    }
    const r = await readScopeUsage(conn.target, res.indexes, start, now);
    parts.push(
      r.ok
        ? { name: res.name, ...r.value }
        : { name: res.name, error: failure(r, conn) },
    );
  }
  const result = evaluateAllowance({
    approvedMib: item.value,
    timeZone: item.time_zone,
    usage: sumParts(parts),
    now,
  });
  return {
    ...result,
    detail: {
      ...result.detail,
      parts: parts.map((p) =>
        "error" in p
          ? { name: p.name, error: p.error }
          : { name: p.name, mib: Math.round(p.mib * 10000) / 10000 },
      ),
      scope: resources.map((r) => ({
        name: r.name,
        shared: r.shared,
        indexes: r.indexes,
      })),
    },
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
      lateMinutes: item.late_minutes,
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
    lateMinutes: item.late_minutes,
    lastEvent: times.length ? new Date(Math.max(...times)) : null,
    now,
  });
}

// One host + log type: the same newest-event search as every silence check of the index, judged together with the
// host's other approved log types (how much security visibility is left).
async function evaluateLogTypeItem(
  item: Item,
  now: Date,
  cache: RunCache,
): Promise<CheckResult> {
  const { index, host, sourcetype } = splitLogtype(item.subject);
  const conn = await ownConnection(item, index, cache);
  if (!conn)
    return notConfigured(
      item.kind,
      "No connection of this customer has this index. Run discovery.",
    );
  const key = `${conn.id}/${index}`;
  if (!cache.latest.has(key))
    cache.latest.set(key, readLatest(conn.target, index));
  const hostKey = `${item.customer_id}|${index}/${host}`;
  if (!cache.logTypes.has(hostKey))
    cache.logTypes.set(
      hostKey,
      query<{
        subject: string;
        value: number;
        late: number | null;
        role: string | null;
      }>(
        `SELECT subject, expected_value::float8 AS value, late_minutes::float8 AS late, log_role AS role
         FROM baseline_items WHERE customer_id = $1 AND kind = 'telemetry_logtype' AND status = 'approved'
           AND sensitivity IS DISTINCT FROM 'not_watched' AND starts_with(subject, $2)`,
        [item.customer_id, `${index}/${host}|`],
      ).then((rows) =>
        rows.map((r) => ({
          sourcetype: splitLogtype(r.subject).sourcetype,
          role:
            r.role === "health" ? ("health" as const) : ("security" as const),
          limitMinutes: r.value,
          lateMinutes: r.late,
        })),
      ),
    );
  const approved = await cache.logTypes.get(hostKey)!;
  const self: LogTypeExpectation = {
    sourcetype,
    role: item.log_role === "health" ? "health" : "security",
    limitMinutes: item.value,
    lateMinutes: item.late_minutes,
  };
  const r = await cache.latest.get(key)!;
  return evaluateLogType({
    host,
    self,
    approved: approved.some((a) => a.sourcetype === sourcetype)
      ? approved
      : [...approved, self],
    latest: r.ok
      ? r.value
          .filter((l) => l.host === host)
          .map((l) => ({ sourcetype: l.sourcetype, last: l.last }))
      : [],
    error: r.ok ? undefined : failure(r, conn),
    now,
  });
}

// Scheduler windows: the smallest that covers 2 × a search's interval, so one search per Splunk serves all searches
// of similar frequency and "recent runs" stays recent for frequent searches.
const SEARCH_WINDOWS = [60, 180, 1500, 2890];
const windowFor = (interval: number) =>
  SEARCH_WINDOWS.find((w) => w >= 2 * interval + 10) ?? 2890;
// Late count at the largest measured threshold not above the search's own Late point.
export function lateCount(r: SearchRuns, interval: number): number {
  const limit = searchLateSeconds(interval);
  const step =
    [...LATE_STEPS].reverse().find((s) => s <= limit) ?? LATE_STEPS[0];
  return r.late[step] ?? 0;
}

async function evaluateScheduledSearchItem(
  item: Item,
  now: Date,
  cache: RunCache,
): Promise<CheckResult> {
  const conn = await connectionOf(item, cache);
  if (!conn)
    return notConfigured(item.kind, "No Splunk connection for this customer.");
  const at = item.subject.indexOf("/");
  const app = item.subject.slice(0, at);
  const name = item.subject.slice(at + 1);
  const win = windowFor(item.value);
  if (!cache.saved.has(conn.id))
    cache.saved.set(conn.id, readSavedSearches(conn.target));
  const runKey = `${conn.id}/${win}`;
  if (!cache.runs.has(runKey))
    cache.runs.set(runKey, readSchedulerRuns(conn.target, win));
  const saved = await cache.saved.get(conn.id)!;
  const runs = await cache.runs.get(runKey)!;
  const s = saved.ok
    ? saved.value.find((x) => x.app === app && x.name === name)
    : undefined;
  const r = runs.ok
    ? runs.value.find((x) => searchSubject(x.app, x.name) === item.subject)
    : undefined;
  return evaluateScheduledSearch({
    name,
    intervalMinutes: item.value,
    windowMinutes: win,
    state: saved.ok
      ? {
          exists: !!s,
          disabled: !!s?.disabled,
          scheduled: !!s?.scheduled,
          intervalNow: cronIntervalMinutes(s?.cron),
          updated: s?.updated ?? null,
          owner: s?.owner ?? null,
        }
      : { failed: failure(saved, conn) },
    runs: runs.ok
      ? {
          runs: r?.runs ?? 0,
          skipped: r?.skipped ?? 0,
          errored: r?.errored ?? 0,
          late: r ? lateCount(r, item.value) : 0,
          lastOk: r?.lastOk ?? null,
          lastRun: r?.lastRun ?? null,
          lastProblem: r?.lastProblem ?? null,
          reason: r?.reason ?? null,
          error: r?.error ?? null,
        }
      : { failed: failure(runs, conn) },
    now,
  });
}

async function connectionOf(
  item: Item,
  cache: RunCache,
): Promise<ConnectionTarget | null> {
  const id = await itemConnectionId(item.customer_id, item.kind, item.subject);
  if (!id) return null;
  if (!cache.targets.has(id)) cache.targets.set(id, loadSplunkTarget(id));
  return answering(await cache.targets.get(id)!);
}

async function evaluateVolumeItem(
  item: Item,
  now: Date,
  cache: RunCache,
): Promise<CheckResult> {
  const conn = await connectionOf(item, cache);
  if (!conn)
    return notConfigured(
      item.kind,
      "No connection of this customer has this index. Run discovery.",
    );
  const key = `${conn.id}/${item.subject}/${Math.floor(now.getTime() / 3_600_000)}`;
  if (!hourlyCache.has(key)) {
    hourlyCache.set(key, readHourly(conn.target, item.subject).then(async (r) => {
      if (r.ok) await storeHours(conn.id, item.subject, r.value, now).catch((e: Error) => console.error(`volume of ${item.subject}: ${e.message}`));
      return r;
    }));
    if (hourlyCache.size > 500)
      hourlyCache.delete(hourlyCache.keys().next().value!);
  }
  const r = await hourlyCache.get(key)!;
  if (!r.ok) hourlyCache.delete(key);
  return evaluateVolume({
    what: item.subject,
    minPercent: item.value,
    timeZone: item.time_zone,
    hours: r.ok ? r.value : { error: failure(r, conn) },
    now,
  });
}

async function evaluateQualityItem(
  item: Item,
  cache: RunCache,
): Promise<CheckResult> {
  const conn = await connectionOf(item, cache);
  if (!conn)
    return notConfigured(
      item.kind,
      "No connection of this customer has this index. Run discovery.",
    );
  const delay = await readDelay(
    conn.target,
    item.subject,
    QUALITY_WINDOW_MINUTES,
  );
  if (!cache.parsing.has(conn.id))
    cache.parsing.set(conn.id, readParsing(conn.target));
  const p = await cache.parsing.get(conn.id)!;
  // The index's log types, as discovery saw them.
  const types = (
    await query<{ subject: string }>(
      "SELECT subject FROM discovered_facts WHERE connection_id = $1 AND kind = 'sourcetype_activity' AND subject LIKE $2",
      [conn.id, `${item.subject.replace(/[\\%_]/g, (m) => `\\${m}`)}/%`],
    )
  ).map((r) => splitSource(r.subject).value);
  const mine = types.filter((t) => p.ok && p.value.has(t));
  return evaluateQuality({
    what: item.subject,
    maxMinutes: item.value,
    windowMinutes: QUALITY_WINDOW_MINUTES,
    parsing: p.ok
      ? {
          timestamp: mine.reduce((n, t) => n + p.value.get(t)!.timestamp, 0),
          breaking: mine.reduce((n, t) => n + p.value.get(t)!.breaking, 0),
          types: mine,
        }
      : null,
    delay: delay.ok ? delay.value : { error: failure(delay, conn) },
  });
}

// A forwarder's last connection, from the metrics the Splunk health job reads every 5 min.
async function evaluateForwarderItem(
  item: Item,
  now: Date,
  cache: RunCache,
): Promise<CheckResult> {
  const conn = await connectionOf(item, cache);
  if (!conn)
    return notConfigured(item.kind, "No Splunk connection for this customer.");
  const f = await one<{
    value: {
      forwarders?: Array<{ name: string; last: string }>;
      pipelineError?: string;
    };
    observed_at: Date;
  }>(
    "SELECT value, observed_at FROM discovered_facts WHERE connection_id = $1 AND kind = 'host_metrics'",
    [conn.id],
  );
  const seen = f?.value.forwarders?.find(
    (x) => x.name.toLowerCase() === item.subject.toLowerCase(),
  );
  return evaluateForwarder({
    name: item.subject,
    maxMinutes: item.value,
    seen: seen ? new Date(seen.last) : null,
    readAt: f?.observed_at ?? null,
    error: f?.value.pipelineError,
    now,
  });
}

// Opens an issue on the first non-healthy result, keeps it current, and closes it when healthy again.
// A new issue (or one that gets worse) is investigated by its playbook. Issues that share one cause (same
// customer, condition and explanation) reuse the first one's investigation. Notifications are about situations, not
// single issues: correlate.ts groups them after the checks and notifies once per situation.
export async function trackIssue(
  key: string,
  ref: {
    customerId: string | null;
    itemId: string | null;
    connectionId: string | null;
    title: string;
    // Reporting checks: the source's last event, recorded when the alarm opens (time to detect).
    problemStartedAt?: Date | null;
  },
  result: CheckResult,
  now: Date,
  // AWS issues (aws/aws-checks.ts) have no Splunk playbook: they carry their AWS evidence in `detail`.
  opts: { investigate?: boolean } = {},
): Promise<void> {
  if (result.condition === "healthy") {
    // Recovering until RECOVERY_CHECKS Healthy results in a row; only then is the recovery verified and closed.
    await query(
      `UPDATE issues SET healthy_streak = healthy_streak + 1, last_seen_at = $2::timestamptz,
         closed_at = CASE WHEN healthy_streak + 1 >= $3::int THEN $2::timestamptz ELSE NULL END
       WHERE key = $1 AND closed_at IS NULL`,
      [key, now, recoveryChecksFor(key)],
    );
    return;
  }
  const row = await one<{
    id: string;
    inserted: boolean;
    previous: string | null;
    previous_late: boolean | null;
  }>(
    `WITH prev AS (SELECT condition::text AS condition, (detail->>'late')::boolean AS late FROM issues
                  WHERE key = $1 AND closed_at IS NULL)
     INSERT INTO issues (key, customer_id, baseline_item_id, connection_id, title, condition, evidence, explanation, detail, opened_at, last_seen_at,
       problem_started_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $10, $9, $9, $11)
     ON CONFLICT (key) WHERE closed_at IS NULL DO UPDATE
       SET condition = EXCLUDED.condition, evidence = EXCLUDED.evidence, explanation = EXCLUDED.explanation,
           detail = EXCLUDED.detail, title = EXCLUDED.title, last_seen_at = EXCLUDED.last_seen_at, healthy_streak = 0
     RETURNING id, (xmax = 0) AS inserted, (SELECT condition FROM prev) AS previous,
       (SELECT late FROM prev) AS previous_late`,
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
      ref.problemStartedAt ?? null,
    ],
  );
  if (!row) return;
  // Worse: it became Broken, or a Late source passed its limit while staying Degraded (a missing log type with the
  // host still sending) — investigated again so the evidence is from the moment it stopped reporting.
  const worse =
    !row.inserted &&
    ((row.previous !== "broken" && result.condition === "broken") ||
      (row.previous_late === true && result.detail.late !== true));
  if (!row.inserted && !worse) return;
  if (opts.investigate === false) return;
  const sibling = row.inserted
    ? await one<{ investigation: unknown }>(
        `SELECT investigation FROM issues
         WHERE closed_at IS NULL AND id <> $1 AND customer_id IS NOT DISTINCT FROM $2
           AND condition = $3 AND explanation = $4 AND investigation IS NOT NULL LIMIT 1`,
        [row.id, ref.customerId, result.condition, result.explanation],
      )
    : null;
  if (sibling) {
    await query("UPDATE issues SET investigation = $2 WHERE id = $1", [
      row.id,
      JSON.stringify(sibling.investigation),
    ]);
    return;
  }
  try {
    await runPlaybook(row.id);
  } catch (e) {
    console.error(
      `investigation of issue ${row.id} failed: ${(e as Error).message}`,
    );
  }
}

// Silence checks run every minute (worker job "silence-checks"): Critical and High sources every run, the others
// every 5 min. Everything else runs every 5 min ("assurance-checks"). A silence result is stored when its condition
// changes or every 5 min (in between, the latest stored result is updated), so a 1-minute check keeps pages current
// without multiplying the stored history.
const FAST_LEVELS: Array<Sensitivity | null> = ["critical", "high"];
const lastEvaluated = new Map<string, number>();
const lastStored = new Map<
  string,
  { id: string; condition: string; at: number }
>();
const FIVE_MIN = 5 * 60_000;

export async function runChecks(
  now = new Date(),
  scope: "silence" | "other" = "other",
): Promise<number> {
  const evaluated = (Object.keys(BASELINE_KINDS) as BaselineKind[]).filter(
    (k) =>
      BASELINE_KINDS[k].evaluated && (scope === "silence") === isSilenceKind(k),
  );
  const all = await query<Item>(
    `SELECT b.id, b.customer_id, b.kind, b.subject, b.expected_value::float8 AS value, c.timezone AS time_zone,
       b.sensitivity, b.late_minutes::float8 AS late_minutes, b.log_role
     FROM baseline_items b JOIN customers c ON c.id = b.customer_id
     WHERE b.status = 'approved' AND c.status <> 'paused' AND b.kind = ANY($1)
       AND b.sensitivity IS DISTINCT FROM 'not_watched'
     ORDER BY b.customer_id, b.subject`,
    [evaluated],
  );
  const items =
    scope === "silence"
      ? all.filter(
          (i) =>
            FAST_LEVELS.includes(i.sensitivity) ||
            now.getTime() - (lastEvaluated.get(i.id) ?? 0) >= FIVE_MIN - 15_000,
        )
      : all;
  const cache: RunCache = {
    targets: new Map(),
    latest: new Map(),
    parsing: new Map(),
    logTypes: new Map(),
    saved: new Map(),
    runs: new Map(),
  };
  for (const item of items) {
    let result: CheckResult;
    try {
      result =
        item.kind === "ingestion_allowance"
          ? await evaluateAllowanceItem(item, now, cache)
          : item.kind === "customer_allowance"
            ? await evaluateCustomerAllowanceItem(item, now, cache)
          : item.kind === "telemetry_volume"
            ? await evaluateVolumeItem(item, now, cache)
            : item.kind === "telemetry_quality"
              ? await evaluateQualityItem(item, cache)
              : item.kind === "telemetry_forwarder"
                ? await evaluateForwarderItem(item, now, cache)
                : item.kind === "telemetry_logtype"
                  ? await evaluateLogTypeItem(item, now, cache)
                  : item.kind === "scheduled_search"
                    ? await evaluateScheduledSearchItem(item, now, cache)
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
    lastEvaluated.set(item.id, now.getTime());
    const stored = lastStored.get(item.id);
    const values = [
      result.evidence,
      result.actual,
      result.explanation,
      JSON.stringify(result.detail),
      result.sourceTime,
      now,
    ];
    if (
      scope === "silence" &&
      stored &&
      stored.condition === result.condition &&
      now.getTime() - stored.at < FIVE_MIN - 15_000
    )
      // Same condition within 5 min: the latest stored result is brought up to date instead of adding a row.
      await query(
        `UPDATE assurance_results SET evidence = $2, actual = $3, explanation = $4, detail = $5, source_time = $6,
           evaluated_at = $7 WHERE id = $1`,
        [stored.id, ...values],
      );
    else {
      const row = await one<{ id: string }>(
        `INSERT INTO assurance_results (baseline_item_id, customer_id, condition, expected, evidence, actual, explanation,
           detail, source_time, evaluated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
        [
          item.id,
          item.customer_id,
          result.condition,
          result.expected,
          ...values,
        ],
      );
      if (row)
        lastStored.set(item.id, {
          id: row.id,
          condition: result.condition,
          at: now.getTime(),
        });
    }
    await trackIssue(
      `item:${item.id}`,
      {
        customerId: item.customer_id,
        itemId: item.id,
        connectionId: null,
        // A failing check is titled by what went wrong ("Volume below normal"), not by the expectation it failed
        // ("Volume within normal" read as fine). Unknown keeps the neutral label: no evidence is not a failure.
        title:
          item.kind === "telemetry_logtype"
            ? `${titleLabel(item.kind, result.condition)} · ${item.subject.replace("|", " · ")}`
            : item.kind === "customer_allowance"
              ? `${titleLabel(item.kind, result.condition)} · all data`
              : `${titleLabel(item.kind, result.condition)} · ${item.subject}`,
        problemStartedAt: isSilenceKind(item.kind) ? result.sourceTime : null,
      },
      result,
      now,
    );
  }
  // Issues of items that are no longer approved, set to Not watched, or of paused customers are not watched any more.
  await query(
    `UPDATE issues i SET closed_at = $1
     FROM baseline_items b JOIN customers c ON c.id = b.customer_id
     WHERE i.baseline_item_id = b.id AND i.closed_at IS NULL
       AND (b.status <> 'approved' OR c.status = 'paused' OR b.sensitivity = 'not_watched')`,
    [now],
  );
  return items.length;
}

// Splunk's own health report for every tested Splunk connection, customer-owned or shared.
// Nothing is learned here: Splunk's own thresholds are the expectation, so no approval is needed.
export async function runHealthChecks(now = new Date()): Promise<number> {
  const conns = await query<{ id: string }>(
    "SELECT id FROM connections WHERE kind::text = ANY($1) AND status <> 'not_tested'",
    [siemKinds()],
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
    // It answered: checks skipped because of earlier failures run again. It didn't answer at all: the other reads below
    // would each wait for the same timeout, so this round records the health result only and the checks skip it.
    if (r.ok) answered(id);
    else if (r.kind === "timeout" || r.kind === "unreachable") {
      strike(id, "unreachable", `${r.kind} on ${conn.name}`);
      await trackIssue(
        `health:${id}`,
        { customerId: conn.customerId, itemId: null, connectionId: id, title: `Splunk health · ${conn.name}` },
        result,
        now,
      );
      continue;
    }
    // Server resources (CPU, memory, disk) as Splunk itself records them; shown on Infrastructure.
    const m = await readHostMetrics(conn.target);
    const pipe = await readPipelineStats(conn.target);
    await saveFact(
      id,
      "host_metrics",
      "introspection",
      {
        ...(m.ok
          ? { hosts: m.value }
          : { hosts: [], error: `${m.kind.replace("_", " ")}: ${m.detail}` }),
        ...(pipe.ok
          ? {
              queueFillPercent: pipe.value.queueFillPercent,
              forwarders: pipe.value.forwarders,
            }
          : {
              pipelineError: `${pipe.kind.replace("_", " ")}: ${pipe.detail}`,
            }),
      },
      "index=_introspection component=Hostwide / Partitions (last 30 min)",
      null,
    );
    // The licensed volume of this Splunk, kept apart from any customer's allowance.
    const capacity = await readLicenceCapacity(conn.target);
    await saveFact(
      id,
      "license_capacity",
      "licenser",
      capacity.ok
        ? { ...capacity.value }
        : { error: `${capacity.kind.replace("_", " ")}: ${capacity.detail}` },
      "GET /services/licenser/groups, stacks, pools",
      null,
    );
    // Fresh evidence that the Doctor's "ok" no longer holds (licence permission missing or taken away): the connection
    // shows Partly with the reason, never healthy. Back to ok only when the Doctor runs again and passes.
    if (!capacity.ok && capacity.kind === "permission_denied")
      await query(
        `UPDATE connections SET status = 'partial', updated_at = NOW(),
           last_test_result = COALESCE(last_test_result, '[]'::jsonb) || $2::jsonb
         WHERE id = $1 AND status = 'ok'`,
        [id, JSON.stringify([licenceDeniedCheck(capacity.detail)])],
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
    // The search scheduler as a whole: Splunk's own behaviour, so nothing to approve, like the health report.
    const [runs, saved] = await Promise.all([
      readSchedulerRuns(conn.target, 15),
      readSavedSearches(conn.target),
    ]);
    const frequent = saved.ok
      ? saved.value.filter(
          (x) =>
            x.scheduled &&
            !x.disabled &&
            (cronIntervalMinutes(x.cron) ?? Infinity) <= 10,
        ).length
      : 0;
    const sched = evaluateScheduler({
      server: conn.name,
      frequent,
      runs: runs.ok
        ? {
            runs: runs.value.reduce((n, x) => n + x.runs, 0),
            skipped: runs.value.reduce((n, x) => n + x.skipped, 0),
            errored: runs.value.reduce((n, x) => n + x.errored, 0),
            late: runs.value.reduce((n, x) => n + (x.late[300] ?? 0), 0),
            reasons: [
              ...new Set(
                runs.value
                  .filter((x) => x.skipped && x.reason)
                  .map((x) => x.reason!),
              ),
            ].slice(0, 3),
          }
        : { error: failure(runs, conn) },
    });
    await saveFact(
      id,
      "scheduler_health",
      "scheduler",
      {
        condition: sched.condition,
        explanation: sched.explanation,
        ...sched.detail,
        searches: runs.ok
          ? runs.value
              .filter((x) => x.skipped || x.errored)
              .slice(0, 20)
              .map((x) => ({
                subject: searchSubject(x.app, x.name),
                runs: x.runs,
                skipped: x.skipped,
                errored: x.errored,
                reason: x.reason,
                error: x.error,
              }))
          : [],
      },
      "index=_internal sourcetype=scheduler + splunk_search_messages (last 15 min)",
      null,
    );
    await trackIssue(
      `scheduler:${id}`,
      {
        customerId: conn.customerId,
        itemId: null,
        connectionId: id,
        title: `Search scheduler · ${conn.name}`,
      },
      sched,
      now,
    );
  }
  return conns.length;
}

// What a failing check is titled by: what went wrong, not the expectation it failed. Only for a check that is Broken or
// Degraded; Unknown (no or stale evidence) keeps the neutral expectation label, never a claim that something failed.
const FAILING_LABEL: Partial<Record<BaselineKind, string>> = {
  telemetry_index: "Data stopped arriving",
  telemetry_host: "Host stopped sending",
  telemetry_sourcetype: "Sourcetype stopped arriving",
  telemetry_logtype: "Expected log type missing",
  telemetry_volume: "Volume below normal",
  telemetry_quality: "Late or malformed data",
  telemetry_forwarder: "Forwarder disconnected",
  scheduled_search: "Scheduled search not running as approved",
  ingestion_allowance: "Index over its allowance",
  customer_allowance: "Customer over its ingestion allowance",
};
export function titleLabel(kind: BaselineKind, condition: string): string {
  const failing = condition === "broken" || condition === "degraded";
  return (failing ? FAILING_LABEL[kind] : undefined) ?? BASELINE_KINDS[kind].label;
}