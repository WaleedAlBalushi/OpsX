import { one, query, tx } from "../db";
import { SplunkTarget } from "../connectors/splunk";
import {
  readIndexActivity,
  readIndexConfigs,
  readMonitorRecords,
  readSourceActivity,
  readHostTypes,
  readPairHistory,
  readPairRhythm,
  readPairVolume,
  readForwarderReports,
  readWindowsOs,
  FORWARDER_INFO_SPL,
  WIN_OS_SPL,
  readSavedSearches,
  readSchedulerRuns,
  schedulerRunsSpl,
  searchSubject,
  readPipelineStats,
  PAIR_HISTORY_SPL,
  FORWARDERS_SPL,
  INDEX_ACTIVITY_SPL,
  monitorSpl,
  sourceActivitySpl,
  SourceField,
} from "../connectors/splunk-reads";
import {
  delaySpl,
  hourlySpl,
  readDelay,
  readHourly,
} from "../connectors/blindspots";
import { open } from "../security/secretbox";
import type { Check } from "../setup/doctor";
import {
  BASELINE_KINDS,
  BaselineKind,
  decide,
  delayThresholdMinutes,
  fitSensitivity,
  indexOfItem,
  isSilenceKind,
  loweredWithoutDecision,
  lateThresholdMinutes,
  SENSITIVITY,
  Sensitivity,
  sensitivityForTypes,
  classifyPair,
  logtypeSubject,
  LogRole,
  PairHistory,
  roleForType,
  splitLogtype,
  searchLateSeconds,
} from "./baseline";
import { cronIntervalMinutes } from "./cron";
import { OWNS_INDEX } from "./customer-resources";
import { profileHost } from "./host-profile";
import { viaOf } from "../execution/tunnel";

// Discovery: read what a Splunk connection reports, keep it as facts, and turn facts into proposals.
// Proposals are candidates only — nothing becomes expected until a person approves it.

export interface ConnectionTarget {
  id: string;
  name: string;
  customerId: string | null;
  target: SplunkTarget;
}

export async function loadSplunkTarget(
  connectionId: string,
): Promise<ConnectionTarget | null> {
  const row = await one<{
    id: string;
    name: string;
    customer_id: string | null;
    host: string;
    port: number;
    use_tls: boolean;
    username: string | null;
    tls_fingerprint: string | null;
    settings: Record<string, unknown> | null;
    ciphertext: string | null;
  }>(
    `SELECT k.id, k.name, k.customer_id, k.host, k.port, k.use_tls, k.username, k.tls_fingerprint, k.settings, s.ciphertext
     FROM connections k LEFT JOIN secrets s ON s.id = k.secret_id WHERE k.id = $1 AND k.kind = 'splunk'`,
    [connectionId],
  );
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    customerId: row.customer_id,
    target: {
      host: row.host,
      port: row.port,
      useTls: row.use_tls,
      tlsFingerprint: row.tls_fingerprint,
      via: viaOf(row.settings, row.port),
      username: row.username,
      token: row.ciphertext ? open(row.ciphertext) : null,
    },
  };
}

export async function saveFact(
  connectionId: string,
  kind: string,
  subject: string,
  value: Record<string, unknown>,
  source: string,
  sourceTime: Date | null,
): Promise<void> {
  await query(
    `INSERT INTO discovered_facts (connection_id, kind, subject, value, source, source_time)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (connection_id, kind, subject) DO UPDATE
       SET value = EXCLUDED.value, source = EXCLUDED.source, source_time = EXCLUDED.source_time, observed_at = NOW()`,
    [connectionId, kind, subject, JSON.stringify(value), source, sourceTime],
  );
}

const failedStep = (
  name: string,
  r: { kind: string; detail: string },
): Check => ({
  name,
  state: "fail",
  detail: `${r.kind.replace("_", " ")}: ${r.detail}`,
});

export async function runDiscovery(connectionId: string): Promise<{
  id: string;
  status: "ok" | "partial" | "failed";
  steps: Check[];
}> {
  const conn = await loadSplunkTarget(connectionId);
  if (!conn) throw new Error("Not a Splunk connection.");
  const run = await one<{ id: string }>(
    "INSERT INTO discovery_runs (connection_id) VALUES ($1) RETURNING id",
    [conn.id],
  );
  const steps: Check[] = [];

  const activity = await readIndexActivity(conn.target);
  if (!activity.ok) steps.push(failedStep("Indexes and rhythm", activity));
  else {
    for (const a of activity.value)
      await saveFact(
        conn.id,
        "index_activity",
        a.index,
        {
          events24h: a.events24h,
          activeMinutes: a.activeMinutes,
          maxGapSeconds: a.maxGapSeconds,
          pauseSeconds: a.pauseSeconds,
          gaps: a.gaps,
          typicalGapSeconds: a.typicalGapSeconds,
          lastBucket: a.lastBucket?.toISOString() ?? null,
        },
        INDEX_ACTIVITY_SPL,
        a.lastBucket,
      );
    steps.push({
      name: "Indexes and rhythm",
      state: activity.value.length ? "ok" : "warn",
      detail: activity.value.length
        ? `${activity.value.length} index(es) with events in 24 h: ${activity.value.map((a) => a.index).join(", ")}.`
        : "No events in the last 24 h in the indexes this account can see.",
    });
  }

  const sources: string[] = [];
  // Log types per host, for the host's reporting level. Missing types only mean the level is not suggested from them.
  const hostTypes = new Map<string, string[]>();
  const ht = await readHostTypes(conn.target);
  if (ht.ok)
    for (const r of ht.value) {
      const key = `${r.index}/${r.host}`;
      const list = hostTypes.get(key) ?? [];
      if (list.length < 10 && !list.includes(r.sourcetype))
        list.push(r.sourcetype);
      hostTypes.set(key, list);
    }
  for (const field of ["host", "sourcetype"] as SourceField[]) {
    const r = await readSourceActivity(conn.target, field);
    if (!r.ok) {
      steps.push(
        failedStep(`${field === "host" ? "Hosts" : "Sourcetypes"}`, r),
      );
      continue;
    }
    for (const a of r.value)
      await saveFact(
        conn.id,
        `${field}_activity`,
        `${a.index}/${a.value}`,
        {
          events24h: a.events24h,
          maxGapSeconds: a.maxGapSeconds,
          pauseSeconds: a.pauseSeconds,
          gaps: a.gaps,
          typicalGapSeconds: a.typicalGapSeconds,
          lastBucket: a.lastBucket?.toISOString() ?? null,
          ...(field === "host"
            ? { types: hostTypes.get(`${a.index}/${a.value}`) ?? [] }
            : {}),
        },
        sourceActivitySpl(field),
        a.lastBucket,
      );
    sources.push(
      `${r.value.length} ${field === "host" ? "host" : "sourcetype"}(s)`,
    );
  }
  if (sources.length)
    steps.push({
      name: "Hosts and sourcetypes",
      state: "ok",
      detail: `${sources.join(" and ")} with events in 24 h, with their rhythm.`,
    });

  if (conn.customerId) steps.push(await learnLogTypes(conn));
  steps.push(await learnSearches(conn));

  // Blind spots: how much each index normally sends per hour (7 days), how late it is indexed (24 h sample),
  // and which forwarders connect. Only for a customer's own Splunk: these become that customer's checks.
  if (conn.customerId && activity.ok && activity.value.length) {
    const learned: string[] = [];
    for (const a of activity.value) {
      const h = await readHourly(conn.target, a.index);
      if (h.ok) {
        // 24-hour periods (0 = the last 24 h … 6) that had any data; at most 7.
        const days = new Set(
          h.value
            .filter((x) => x.count > 0)
            .map((x) =>
              Math.floor((Date.now() - x.start.getTime()) / 86_400_000),
            )
            .filter((d) => d >= 0 && d < 7),
        );
        const total = h.value.reduce((n, x) => n + x.count, 0);
        await saveFact(
          conn.id,
          "index_history",
          a.index,
          {
            daysWithData: days.size,
            avgPerHour: Math.round(total / Math.max(1, h.value.length)),
          },
          hourlySpl(a.index),
          null,
        );
      }
      const d = await readDelay(conn.target, a.index, 1440);
      if (d.ok && d.value.count)
        await saveFact(
          conn.id,
          "index_delay",
          a.index,
          {
            p95Seconds: d.value.p95Seconds,
            p50Seconds: d.value.p50Seconds,
            sample: d.value.count,
          },
          delaySpl(a.index, 1440),
          d.value.lastIndexed,
        );
      if (h.ok || d.ok) learned.push(a.index);
    }
    const fw = await readPipelineStats(conn.target);
    if (fw.ok)
      for (const f of fw.value.forwarders)
        await saveFact(
          conn.id,
          "forwarder",
          f.name,
          { last: f.last.toISOString() },
          FORWARDERS_SPL,
          f.last,
        );
    steps.push({
      name: "Normal volume, delay and forwarders",
      state: learned.length ? "ok" : "warn",
      detail:
        `${learned.length} index(es) measured (hourly volume over 7 days, indexing delay over 24 h)` +
        (fw.ok
          ? `; ${fw.value.forwarders.length} forwarder(s) connected in 24 h.`
          : `; forwarders not read (${fw.detail}).`),
    });
  }

  const configs = await readIndexConfigs(conn.target);
  if (!configs.ok)
    steps.push({
      ...failedStep("Index settings", configs),
      state: "warn",
      fix: "Retention cannot be discovered with this role. It can still be entered manually with its source.",
    });
  else {
    for (const c of configs.value)
      await saveFact(
        conn.id,
        "index_config",
        c.index,
        {
          retentionDays: c.retentionDays,
          maxSizeMb: c.maxSizeMb,
          currentSizeMb: c.currentSizeMb,
          oldestEvent: c.oldestEvent?.toISOString() ?? null,
          newestEvent: c.newestEvent?.toISOString() ?? null,
        },
        "GET /services/data/indexes",
        null,
      );
    steps.push({
      name: "Index settings",
      state: "ok",
      detail: `${configs.value.length} index setting(s) read (retention, size, oldest and newest event).`,
    });
  }

  const monitor = await readMonitorRecords(conn.target);
  if (!monitor.ok) steps.push(failedStep("Central monitor records", monitor));
  else {
    for (const m of monitor.value)
      await saveFact(
        conn.id,
        "monitor_record",
        m.customerIndex,
        {
          customer: m.customer,
          planMib: m.planMib,
          usedMib: m.usedMib,
          usagePercent: m.usagePercent,
          collectionStatus: m.collectionStatus,
          monitorStatus: m.monitorStatus,
          dayUtc: m.dayUtc,
        },
        monitorSpl(),
        m.time,
      );
    steps.push({
      name: "Central monitor records",
      state: monitor.value.length ? "ok" : "skip",
      detail: monitor.value.length
        ? `${monitor.value.length} monitored customer index(es): ${monitor.value.map((m) => `${m.customerIndex} (${m.customer ?? "?"})`).join(", ")}.`
        : "None on this Splunk.",
    });
  }

  const proposals = await proposeAll();
  const waiting = await one<{ n: number }>(
    "SELECT count(*)::int AS n FROM baseline_items WHERE status = 'proposed'",
  );
  steps.push({
    name: "Proposals",
    state: proposals.unmatched.length ? "warn" : "ok",
    detail:
      `${proposals.created} new, ${proposals.updated} updated, ${proposals.withdrawn} withdrawn · ${waiting?.n ?? 0} waiting for approval in total.` +
      (proposals.unmatched.length
        ? ` Not matched to a customer: ${proposals.unmatched.join(", ")}.`
        : ""),
    ...(proposals.unmatched.length > 0 && {
      fix: "Add the customer in OpsX and connect its own Splunk, or give the OpsX customer the same name as in the monitor.",
    }),
  });

  const reads = steps.filter((s) => s.name !== "Proposals");
  const status = reads.every((s) => s.state === "fail")
    ? "failed"
    : steps.some((s) => s.state === "fail" || s.state === "warn")
      ? "partial"
      : "ok";
  await query(
    "UPDATE discovery_runs SET finished_at = NOW(), status = $2, steps = $3 WHERE id = $1",
    [run!.id, status, JSON.stringify(steps)],
  );
  return { id: run!.id, status, steps };
}

// Expected log types: each host + sourcetype pair's pattern from 14 days of hourly counts, and its usual gap from the
// last 24 h. The heaviest read discovery makes, so it runs at most once a day per connection.
const LEARN_EVERY_MS = 20 * 3_600_000;

async function learnLogTypes(conn: ConnectionTarget): Promise<Check> {
  const name = "Expected log types";
  const last = await one<{ at: Date; hosts: string | null }>(
    "SELECT observed_at AS at, value->>'hosts' AS hosts FROM discovered_facts WHERE connection_id = $1 AND kind = 'logtype_run' AND subject = 'all'",
    [conn.id],
  );
  // A run from before host profiles (no "hosts" in it) is learned again at once.
  if (last && last.hosts !== null && Date.now() - new Date(last.at).getTime() < LEARN_EVERY_MS)
    return {
      name,
      state: "ok",
      detail: `Learned at ${new Date(last.at).toISOString().slice(0, 16).replace("T", " ")} UTC; relearned once a day to keep the load on Splunk low.`,
    };
  const started = new Date();
  const hist = await readPairHistory(conn.target);
  if (!hist.ok) return failedStep(name, hist);
  const rhythm = await readPairRhythm(conn.target);
  const volume = await readPairVolume(conn.target);
  const key = (r: { index: string; host: string; sourcetype: string }) =>
    logtypeSubject(r.index, r.host, r.sourcetype);
  const byPair = new Map(
    rhythm.ok ? rhythm.value.map((r) => [key(r), r.values]) : [],
  );
  const bytesOf = new Map(
    volume.ok ? volume.value.map((r) => [key(r), r.values.bytes]) : [],
  );
  const nowHour = Math.floor(Date.now() / 3_600_000) * 3600;
  const counts = {
    steady: 0,
    regular: 0,
    mostly_steady: 0,
    event_driven: 0,
    learning: 0,
  };
  let provisional = 0;
  const hosts = new Map<string, { types: string[]; indexes: string[]; first: number | null; last: number | null }>();
  for (const p of hist.value) {
    const v = p.values;
    const hoursObserved =
      v.first_hour === null
        ? 0
        : Math.max(1, Math.round((nowHour - v.first_hour) / 3600));
    const h: PairHistory = {
      hoursObserved,
      activeHours: v.active_hours ?? 0,
      // Calendar days (UTC), the same way the search counts the days with events.
      daysObserved:
        v.first_hour === null
          ? 0
          : Math.floor((nowHour - 3600) / 86400) -
            Math.floor(v.first_hour / 86400) +
            1,
      activeDays: v.active_days ?? 0,
      maxGapSeconds: v.max_gap_s,
      medianGapSeconds: v.p50_gap_s,
      gaps: v.gaps ?? 0,
    };
    const c = classifyPair(h);
    counts[c.pattern]++;
    if (c.provisional) provisional++;
    const r = byPair.get(key(p));
    const lastBucket = r?.last_bucket ? new Date(r.last_bucket * 1000) : null;
    const hostKey = `${p.host}`;
    const seen = hosts.get(hostKey) ?? { types: [], indexes: [], first: null, last: null };
    seen.types.push(p.sourcetype);
    seen.indexes.push(p.index);
    if (v.first_hour !== null) seen.first = Math.min(seen.first ?? Infinity, v.first_hour);
    const lastHour = Math.max(v.last_hour ?? 0, r?.last_bucket ?? 0) || null;
    if (lastHour !== null) seen.last = Math.max(seen.last ?? 0, lastHour);
    hosts.set(hostKey, seen);
    await saveFact(
      conn.id,
      "logtype_pattern",
      key(p),
      {
        ...h,
        pattern: c.pattern,
        provisional: c.provisional,
        limitMinutes: c.limitMinutes,
        lateMinutes: c.lateMinutes,
        why: c.why,
        role: roleForType(p.sourcetype),
        // How many log types this host sends: with one, the host check covers it and no pair is proposed.
        hostTypes: v.host_types ?? null,
        firstEvent: v.first_hour !== null ? new Date(v.first_hour * 1000).toISOString() : null,
        lastEvent: lastHour !== null ? new Date(lastHour * 1000).toISOString() : null,
        events14d: v.events14d ?? null,
        // Licensed bytes in 24 h; null when the licence log has no line for this pair (squashed or not readable).
        bytes24h: bytesOf.get(key(p)) ?? null,
        events24h: r?.events ?? 0,
        maxGapSeconds24h: r?.max_gap_s ?? null,
        pauseSeconds24h: r?.pause_s ?? null,
        gaps24h: r?.gaps ?? 0,
        typicalGapSeconds: r?.p95_gap_s ?? null,
        lastBucket: lastBucket?.toISOString() ?? null,
      },
      PAIR_HISTORY_SPL,
      lastBucket,
    );
  }
  // Host profiles: operating system, address, type and role, from what each host reports and the log types it sends.
  const [fwd, win] = await Promise.all([readForwarderReports(conn.target), readWindowsOs(conn.target)]);
  const fwdOf = new Map(fwd.ok ? fwd.value.map((x) => [x.host.toLowerCase(), x]) : []);
  const winOf = new Map(win.ok ? win.value.map((x) => [x.host.toLowerCase(), x]) : []);
  for (const [host, s] of hosts)
    await saveFact(
      conn.id,
      "host_profile",
      host,
      {...profileHost({
        host,
        types: s.types,
        indexes: s.indexes,
        firstSeen: s.first !== null ? new Date(s.first * 1000) : null,
        lastSeen: s.last !== null ? new Date(s.last * 1000) : null,
        forwarder: fwdOf.get(host.toLowerCase()) ?? null,
        windows: winOf.get(host.toLowerCase()) ?? null,
      })},
      `${PAIR_HISTORY_SPL}; ${FORWARDER_INFO_SPL}; ${WIN_OS_SPL}`,
      s.last !== null ? new Date(s.last * 1000) : null,
    );
  // Pairs and hosts not seen in 14 days are no longer known.
  await query(
    "DELETE FROM discovered_facts WHERE connection_id = $1 AND kind IN ('logtype_pattern', 'host_profile') AND observed_at < $2",
    [conn.id, started],
  );
  await saveFact(
    conn.id,
    "logtype_run",
    "all",
    { pairs: hist.value.length, hosts: hosts.size, provisional, ...counts },
    PAIR_HISTORY_SPL,
    null,
  );
  const unread = [
    !rhythm.ok && `usual gaps (${rhythm.detail})`,
    !volume.ok && `volume per log type (${volume.detail})`,
    !fwd.ok && `forwarder reports (${fwd.detail})`,
    !win.ok && `Windows host monitoring (${win.detail})`,
  ].filter(Boolean);
  return {
    name,
    state: rhythm.ok ? "ok" : "warn",
    detail:
      `${hist.value.length} host + log type pair(s) on ${hosts.size} host(s) (14 days, hourly): ` +
      `${counts.steady} steady, ${counts.regular} regular batch, ${counts.mostly_steady} mostly steady, ${counts.event_driven} event-driven (never judged by silence), ` +
      `${counts.learning} still learning; ${provisional} provisional (fewer than 7 days seen).` +
      (unread.length ? ` Not read: ${unread.join("; ")}.` : ""),
  };
}

// Scheduled searches: the list (every run, cheap REST read) and how each ran in the last 25 h (at most once a day).
// Every Splunk is read, so the scheduler and its searches show on SIEM health; only a customer's own Splunk gets
// per-search proposals — a shared Splunk's searches are never assigned to a customer by guess.
async function learnSearches(conn: ConnectionTarget): Promise<Check> {
  const name = "Scheduled searches";
  const list = await readSavedSearches(conn.target);
  if (!list.ok) return { ...failedStep(name, list), state: "warn" };
  const scheduled = list.value.filter((x) => x.scheduled);
  const last = await one<{ at: Date }>(
    "SELECT observed_at AS at FROM discovered_facts WHERE connection_id = $1 AND kind = 'search_run' AND subject = 'all'",
    [conn.id],
  );
  const fresh =
    last && Date.now() - new Date(last.at).getTime() < LEARN_EVERY_MS;
  const runs = fresh ? null : await readSchedulerRuns(conn.target, 25 * 60);
  const byName = new Map(
    runs?.ok ? runs.value.map((r) => [searchSubject(r.app, r.name), r]) : [],
  );
  const started = new Date();
  for (const x of scheduled) {
    const subject = searchSubject(x.app, x.name);
    const r = byName.get(subject);
    const prev = fresh
      ? await one<{ value: Record<string, unknown> }>(
          "SELECT value FROM discovered_facts WHERE connection_id = $1 AND kind = 'saved_search' AND subject = $2",
          [conn.id, subject],
        )
      : null;
    await saveFact(
      conn.id,
      "saved_search",
      subject,
      {
        app: x.app,
        name: x.name,
        owner: x.owner,
        sharing: x.sharing,
        cron: x.cron,
        intervalMinutes: cronIntervalMinutes(x.cron),
        disabled: x.disabled,
        updated: x.updated?.toISOString() ?? null,
        // Runs in the last 25 h (kept from the last daily read between reads).
        runs25h: r ? r.runs : fresh ? (prev?.value.runs25h ?? null) : 0,
        ok25h: r ? !!r.lastOk : fresh ? (prev?.value.ok25h ?? null) : false,
        errored25h: r
          ? r.errored
          : fresh
            ? (prev?.value.errored25h ?? null)
            : 0,
        skipped25h: r
          ? r.skipped
          : fresh
            ? (prev?.value.skipped25h ?? null)
            : 0,
        lastOk:
          r?.lastOk?.toISOString() ??
          (fresh ? (prev?.value.lastOk ?? null) : null),
        lastError: r?.error ?? (fresh ? (prev?.value.lastError ?? null) : null),
      },
      "GET /servicesNS/-/-/saved/searches",
      x.updated,
    );
  }
  await query(
    "DELETE FROM discovered_facts WHERE connection_id = $1 AND kind = 'saved_search' AND observed_at < $2",
    [conn.id, started],
  );
  if (runs?.ok)
    await saveFact(
      conn.id,
      "search_run",
      "all",
      { searches: runs.value.length },
      schedulerRunsSpl(),
      null,
    );
  const enabled = scheduled.filter((x) => !x.disabled);
  return {
    name,
    state: runs && !runs.ok ? "warn" : "ok",
    detail:
      `${scheduled.length} scheduled search(es) this account can read, ${enabled.length} enabled.` +
      (runs && !runs.ok
        ? ` Runs not read (${runs.detail}).`
        : fresh
          ? " Runs re-read once a day."
          : ` Runs read for the last 25 h (${runs?.ok ? runs.value.length : 0} searches ran).`) +
      " Private searches of other users are not visible to a read-only account.",
  };
}

interface Candidate {
  customerId: string;
  kind: BaselineKind;
  subject: string;
  value: number;
  factId: string;
  note: string;
  // Silence checks only: the reporting level and when the source counts as Late.
  sensitivity?: Sensitivity;
  lateMinutes?: number | null;
  exceptionLevel?: Sensitivity | null;
  // Expected log types only.
  logRole?: LogRole;
  logPattern?: "steady" | "regular";
  // Learned from fewer than 7 days: an approved provisional limit gets a new proposal once the final one differs.
  provisional?: boolean;
}

// An approved provisional log-type limit whose final (7-day) limit differs is proposed again; a person decides.
export function settledLimit(
  c: { kind: string; value: number; provisional?: boolean },
  approved?: { value: number; note: string | null },
): boolean {
  return (
    c.kind === "telemetry_logtype" &&
    !!approved &&
    !c.provisional &&
    /Provisional:/.test(approved.note ?? "") &&
    approved.value !== c.value
  );
}

const num = (v: unknown): number | null =>
  v === null || v === undefined || v === "" || !Number.isFinite(Number(v))
    ? null
    : Number(v);
const gapText = (s: number | null) =>
  s === null
    ? "unknown"
    : s < 60
      ? `${Math.round(s)} s`
      : `${Math.ceil(s / 60)} min`;

// The reporting level a silence check is proposed with, and the words that explain it.
// The device's level is never lowered automatically: poor reporting must not weaken the customer's protection. When
// its normal pauses do not fit, the proposal keeps the level and names the level its rhythm would fit as an
// exception that only a person can approve (with a reason). A normal pause is one seen at least 3 times in 24 h; one
// or two longer silences are outages (a stopped feed) and never ask for an exception. With fewer than 3 silences
// (a sparse source) the rhythm cannot be told from an outage, so the longest silence is used and a person decides.
export function reportingProposal(input: {
  types: string[];
  maxGapSeconds: number | null;
  pauseSeconds?: number | null;
  gaps?: number | null;
  typicalGapSeconds: number | null;
}): {
  sensitivity: Sensitivity;
  value: number;
  lateMinutes: number | null;
  exceptionLevel: Sensitivity | null;
  note: string;
} {
  const suggested = sensitivityForTypes(input.types);
  const label = SENSITIVITY[suggested.level].label;
  const repeated = (input.gaps ?? 0) >= 3 && input.pauseSeconds != null;
  const pause = repeated ? input.pauseSeconds! : input.maxGapSeconds;
  const fit = fitSensitivity(suggested.level, pause);
  const outage =
    repeated &&
    !fit.lowered &&
    fitSensitivity(suggested.level, input.maxGapSeconds).lowered;
  const max = SENSITIVITY[suggested.level].maxMinutes!;
  const late = lateThresholdMinutes(input.typicalGapSeconds, max);
  const note =
    `Level ${label} for ${suggested.why}: Not reporting after ${max} min of silence. ` +
    (fit.lowered
      ? `Exception needed: its ${repeated ? "normal pauses (seen at least 3 times in 24 h)" : "longest silence (too few events to tell a rhythm from an outage)"} reach ${gapText(pause)}, longer than ${label} allows, so it would raise alarms during normal pauses. ` +
        `Keep ${label} and check the device, or approve an exception to ${SENSITIVITY[fit.level].label} with a reason. `
      : "") +
    (outage
      ? `Its longest silence (${gapText(input.maxGapSeconds)}) happened only once or twice in 24 h: an outage, not its rhythm. `
      : "") +
    (late
      ? `Usually sends every ${gapText(input.typicalGapSeconds)} → Late (needs a check) after ${late} min.`
      : "No earlier Late warning: its usual rhythm is too slow for one.");
  return {
    sensitivity: suggested.level,
    value: max,
    lateMinutes: late,
    exceptionLevel: fit.lowered ? fit.level : null,
    note,
  };
}

// Which OpsX customer a monitored index belongs to: the customer whose own Splunk has that index,
// otherwise the customer with the same name. Ambiguous matches are left unmatched.
async function matchCustomer(
  customerIndex: string,
  monitorName: string | null,
): Promise<string | null> {
  const byIndex = await query<{ id: string }>(
    `SELECT DISTINCT k.customer_id AS id FROM discovered_facts f JOIN connections k ON k.id = f.connection_id
     WHERE k.customer_id IS NOT NULL AND f.kind IN ('index_activity', 'index_config') AND f.subject = $1`,
    [customerIndex],
  );
  if (byIndex.length === 1) return byIndex[0].id;
  if (byIndex.length > 1 || !monitorName) return null;
  const byName = await query<{ id: string }>(
    "SELECT id FROM customers WHERE lower(name) = lower($1)",
    [monitorName],
  );
  return byName.length === 1 ? byName[0].id : null;
}

async function candidates(): Promise<{
  list: Candidate[];
  unmatched: string[];
}> {
  const facts = await query<{
    id: string;
    connection_id: string;
    connection_name: string;
    customer_id: string | null;
    kind: string;
    subject: string;
    value: Record<string, unknown>;
  }>(
    `SELECT f.id, f.connection_id, k.name AS connection_name, k.customer_id, f.kind, f.subject, f.value
     FROM discovered_facts f JOIN connections k ON k.id = f.connection_id`,
  );
  const list: Candidate[] = [];
  const unmatched: string[] = [];
  const active = new Set(
    facts
      .filter(
        (f) => f.kind === "index_activity" && Number(f.value.events24h) > 0,
      )
      .map((f) => `${f.connection_id}/${f.subject}`),
  );
  for (const f of facts) {
    if (
      f.kind === "index_activity" &&
      f.customer_id &&
      Number(f.value.events24h) > 0
    ) {
      const types = facts
        .filter(
          (x) =>
            x.kind === "sourcetype_activity" &&
            x.connection_id === f.connection_id &&
            x.subject.startsWith(`${f.subject}/`),
        )
        .map((x) => x.subject.slice(f.subject.length + 1));
      const p = reportingProposal({
        types,
        maxGapSeconds: num(f.value.maxGapSeconds),
        pauseSeconds: num(f.value.pauseSeconds),
        gaps: num(f.value.gaps),
        typicalGapSeconds: num(f.value.typicalGapSeconds),
      });
      list.push({
        customerId: f.customer_id,
        kind: "telemetry_index",
        subject: f.subject,
        value: p.value,
        sensitivity: p.sensitivity,
        lateMinutes: p.lateMinutes,
        exceptionLevel: p.exceptionLevel,
        factId: f.id,
        note: `Learned from 24 h of traffic on ${f.connection_name}: ${Number(f.value.events24h).toLocaleString("en-US")} events. ${p.note}`,
      });
    }
    if (
      (f.kind === "host_activity" || f.kind === "sourcetype_activity") &&
      f.customer_id &&
      Number(f.value.events24h) > 0
    ) {
      const field = f.kind === "host_activity" ? "host" : "sourcetype";
      const value = f.subject.slice(f.subject.indexOf("/") + 1);
      const p = reportingProposal({
        types:
          field === "sourcetype"
            ? [value]
            : Array.isArray(f.value.types)
              ? (f.value.types as string[])
              : [],
        maxGapSeconds: num(f.value.maxGapSeconds),
        pauseSeconds: num(f.value.pauseSeconds),
        gaps: num(f.value.gaps),
        typicalGapSeconds: num(f.value.typicalGapSeconds),
      });
      list.push({
        customerId: f.customer_id,
        kind: field === "host" ? "telemetry_host" : "telemetry_sourcetype",
        subject: f.subject,
        value: p.value,
        sensitivity: p.sensitivity,
        lateMinutes: p.lateMinutes,
        exceptionLevel: p.exceptionLevel,
        factId: f.id,
        note: `Learned from 24 h of traffic on ${f.connection_name}: ${Number(f.value.events24h).toLocaleString("en-US")} events from this ${field}. ${p.note}`,
      });
    }
    // Expected log types: only a reliable pattern gets an absence limit. Event-driven and still-learning pairs are
    // shown, never proposed.
    // A host with only one log type is covered by its host check: no second check for the same silence.
    if (
      f.kind === "logtype_pattern" &&
      f.customer_id &&
      f.value.hostTypes !== 1 &&
      (f.value.pattern === "steady" ||
        f.value.pattern === "regular" ||
        f.value.pattern === "mostly_steady")
    ) {
      const { sourcetype } = splitLogtype(f.subject);
      const role: LogRole = f.value.role === "health" ? "health" : "security";
      const roleText =
        `Role: ${role === "security" ? "security data" : "health (the device is alive)"}, from the log type name. ` +
        (f.value.provisional === true
          ? "Provisional: fewer than 7 days seen; once 7 days are seen OpsX proposes a different limit if the rhythm differs. "
          : "");
      if (f.value.pattern === "steady") {
        const p = reportingProposal({
          types: [sourcetype],
          maxGapSeconds: num(f.value.maxGapSeconds24h),
          pauseSeconds: num(f.value.pauseSeconds24h),
          gaps: num(f.value.gaps24h),
          typicalGapSeconds: num(f.value.typicalGapSeconds),
        });
        list.push({
          customerId: f.customer_id,
          kind: "telemetry_logtype",
          subject: f.subject,
          value: p.value,
          sensitivity: p.sensitivity,
          lateMinutes: p.lateMinutes,
          exceptionLevel: p.exceptionLevel,
          logRole: role,
          logPattern: "steady",
          provisional: f.value.provisional === true,
          factId: f.id,
          note: `Learned on ${f.connection_name} (up to 14 days of history): steady, ${f.value.why}. ${roleText}${p.note}`,
        });
      } else {
        const level = sensitivityForTypes([sourcetype]).level;
        const max = SENSITIVITY[level].maxMinutes!;
        const limit = Math.max(max, num(f.value.limitMinutes) ?? max);
        const late = num(f.value.lateMinutes);
        list.push({
          customerId: f.customer_id,
          kind: "telemetry_logtype",
          subject: f.subject,
          value: limit,
          sensitivity: level,
          lateMinutes: late !== null && late < limit ? late : null,
          exceptionLevel: null,
          logRole: role,
          logPattern: "regular",
          provisional: f.value.provisional === true,
          factId: f.id,
          note:
            f.value.pattern === "mostly_steady"
              ? `Learned on ${f.connection_name} (up to 14 days of history): mostly steady, ${f.value.why}. ${roleText}` +
                `Not reporting after ${limit} min (its longest normal pause plus a margin, never shorter than the ${SENSITIVITY[level].label} level).`
              : `Learned on ${f.connection_name} (up to 14 days of history): regular, ${f.value.why}. ${roleText}` +
                `Not reporting after ${limit} min (1.5 × its longest normal gap, never shorter than the ${SENSITIVITY[level].label} level).`,
        });
      }
    }
    // Scheduled searches: enabled, at least daily, and they really ran successfully in the last 25 h. Only on a
    // customer's own Splunk. A disabled one is never proposed — an approved one that becomes disabled is an alarm.
    if (
      f.kind === "saved_search" &&
      f.customer_id &&
      f.value.disabled !== true &&
      typeof f.value.intervalMinutes === "number" &&
      f.value.intervalMinutes <= 1440 &&
      f.value.ok25h === true
    ) {
      const interval = f.value.intervalMinutes;
      list.push({
        customerId: f.customer_id,
        kind: "scheduled_search",
        subject: f.subject,
        value: interval,
        lateMinutes: searchLateSeconds(interval) / 60,
        factId: f.id,
        note:
          `Scheduled on ${f.connection_name} (cron ${String(f.value.cron)}): runs every ${interval} min and ran successfully in the last 25 h. ` +
          "Watched for execution only (on time, not skipped, no errors) — not for detection quality.",
      });
    }
    // Volume within normal: needs 3 days of history at a volume where a drop means something.
    if (
      f.kind === "index_history" &&
      f.customer_id &&
      Number(f.value.daysWithData) >= 3 &&
      Number(f.value.avgPerHour) >= 100
    )
      list.push({
        customerId: f.customer_id,
        kind: "telemetry_volume",
        subject: f.subject,
        value: 50,
        factId: f.id,
        note:
          `Measured on ${f.connection_name}: data on ${f.value.daysWithData} of the last 7 days, about ${Number(f.value.avgPerHour).toLocaleString("en-US")} events per hour. ` +
          "Proposed: Degraded below 50% of the normal for that hour, Broken below 25%.",
      });
    if (f.kind === "index_delay" && f.customer_id) {
      const p95 =
        f.value.p95Seconds === null ? null : Number(f.value.p95Seconds);
      list.push({
        customerId: f.customer_id,
        kind: "telemetry_quality",
        subject: f.subject,
        value: delayThresholdMinutes(p95),
        factId: f.id,
        note:
          `Measured on ${f.connection_name} from ${Number(f.value.sample).toLocaleString("en-US")} recent events: 95% indexed within ${p95 === null ? "?" : Math.ceil(p95 / 60)} min. ` +
          "Proposed: 3× that delay (5–60 min), plus timestamp and parsing checks.",
      });
    }
    if (f.kind === "forwarder" && f.customer_id)
      list.push({
        customerId: f.customer_id,
        kind: "telemetry_forwarder",
        subject: f.subject,
        value: 15,
        factId: f.id,
        note: `Connected to ${f.connection_name} in the last 24 h. Proposed: it must keep a connection, at most 15 min without one.`,
      });
    if (
      f.kind === "index_config" &&
      f.customer_id &&
      typeof f.value.retentionDays === "number" &&
      active.has(`${f.connection_id}/${f.subject}`)
    )
      list.push({
        customerId: f.customer_id,
        kind: "index_retention",
        subject: f.subject,
        value: f.value.retentionDays,
        factId: f.id,
        note:
          `Configured on ${f.connection_name} (frozenTimePeriodInSecs). Configuration only — ` +
          "not proof of what the customer was promised, or that old data still exists.",
      });
    if (f.kind === "monitor_record" && typeof f.value.planMib === "number") {
      const monitorName =
        typeof f.value.customer === "string" ? f.value.customer : null;
      const customerId = await matchCustomer(f.subject, monitorName);
      if (!customerId) {
        unmatched.push(`${f.subject} (${monitorName ?? "?"})`);
        continue;
      }
      list.push({
        customerId,
        kind: "ingestion_allowance",
        subject: f.subject,
        value: f.value.planMib,
        factId: f.id,
        note:
          `Configured in the central monitor read through ${f.connection_name} (plan_mib for "${monitorName ?? "?"}"). ` +
          "Configuration only — approve if it matches the contract.",
      });
    }
  }
  return { list, unmatched };
}

async function applyCandidate(
  c: Candidate,
): Promise<"created" | "updated" | "withdrawn" | null> {
  return tx(async (db) => {
    const { rows } = await db.query<{
      id: string;
      status: string;
      value: number;
      version: number;
      sensitivity: string | null;
      late: number | null;
      exception: string | null;
      provenance: string;
      note: string | null;
      role: string | null;
      pattern: string | null;
    }>(
      `SELECT id, status, expected_value::float8 AS value, version, sensitivity, late_minutes::float8 AS late,
         exception_level AS exception, provenance::text AS provenance, provenance_note AS note,
         log_role AS role, log_pattern AS pattern FROM baseline_items
       WHERE customer_id = $1 AND kind = $2 AND subject = $3 AND status IN ('approved', 'proposed', 'ignored')
       ORDER BY decided_at DESC NULLS LAST FOR UPDATE`,
      [c.customerId, c.kind, c.subject],
    );
    const approved = rows.find((r) => r.status === "approved");
    const proposed = rows.find((r) => r.status === "proposed");
    const lastIgnored = rows.find((r) => r.status === "ignored");
    // Silence checks approved before reporting levels existed, or with a level lowered automatically, get one
    // levelled proposal.
    const upgrade =
      (isSilenceKind(c.kind) &&
        !!approved &&
        (approved.sensitivity === null ||
          loweredWithoutDecision(approved, c.sensitivity))) ||
      settledLimit(c, approved);
    let d = decide(
      c.kind,
      c.value,
      { approved, proposed, lastIgnored },
      upgrade,
    );
    // A waiting proposal also follows a new level or Late threshold, not only a new limit.
    if (
      d.action === "none" &&
      proposed &&
      c.sensitivity !== undefined &&
      (proposed.sensitivity !== c.sensitivity ||
        proposed.late !== (c.lateMinutes ?? null) ||
        proposed.exception !== (c.exceptionLevel ?? null) ||
        proposed.role !== (c.logRole ?? null) ||
        proposed.pattern !== (c.logPattern ?? null))
    )
      d = { action: "update", id: proposed.id };
    if (d.action === "none") return null;
    if (d.action === "withdraw") {
      await db.query("DELETE FROM baseline_items WHERE id = $1", [d.id]);
      return "withdrawn";
    }
    if (d.action === "update") {
      await db.query(
        `UPDATE baseline_items SET expected_value = $2, provenance_note = $3, fact_id = $4, sensitivity = $5,
           late_minutes = $6, exception_level = $7, log_role = $8, log_pattern = $9, updated_at = NOW() WHERE id = $1`,
        [
          d.id,
          c.value,
          c.note,
          c.factId,
          c.sensitivity ?? null,
          c.lateMinutes ?? null,
          c.exceptionLevel ?? null,
          c.logRole ?? null,
          c.logPattern ?? null,
        ],
      );
      return "updated";
    }
    const kind = BASELINE_KINDS[c.kind];
    await db.query(
      `INSERT INTO baseline_items (customer_id, area, kind, subject, expected_value, unit, provenance, provenance_note, fact_id,
         version, sensitivity, late_minutes, exception_level, log_role, log_pattern)
       VALUES ($1, $2, $3, $4, $5, $6, 'learned', $7, $8, $9, $10, $11, $12, $13, $14)`,
      [
        c.customerId,
        kind.area,
        c.kind,
        c.subject,
        c.value,
        kind.unit,
        c.note,
        c.factId,
        d.version,
        c.sensitivity ?? null,
        c.lateMinutes ?? null,
        c.exceptionLevel ?? null,
        c.logRole ?? null,
        c.logPattern ?? null,
      ],
    );
    return "created";
  });
}

export async function proposeAll(): Promise<{
  created: number;
  updated: number;
  withdrawn: number;
  unmatched: string[];
}> {
  const { list, unmatched } = await candidates();
  const out = { created: 0, updated: 0, withdrawn: 0, unmatched };
  for (const c of list) {
    try {
      const r = await applyCandidate(c);
      if (r) out[r]++;
    } catch (e) {
      // Another run proposed the same item at the same moment; the next run settles it.
      if ((e as { code?: string }).code !== "23505") throw e;
    }
  }
  return out;
}

// The customer's Splunk connection that serves a check: the one that reports its index, or for a forwarder
// check the one the forwarder connects to (any of the customer's Splunk connections as a fallback).
export async function itemConnectionId(
  customerId: string,
  kind: string,
  subject: string,
): Promise<string | null> {
  // A scheduled search: the customer's Splunk where discovery saw it.
  if (kind === "scheduled_search") {
    const r = await one<{ id: string }>(
      `SELECT f.connection_id AS id FROM discovered_facts f JOIN connections k ON k.id = f.connection_id
       WHERE f.kind = 'saved_search' AND f.subject = $1 AND k.customer_id = $2 ORDER BY f.observed_at DESC LIMIT 1`,
      [subject, customerId],
    );
    if (r) return r.id;
  }
  const index = indexOfItem(kind, subject);
  const row = index
    ? await one<{ id: string }>(
        `SELECT f.connection_id AS id FROM discovered_facts f JOIN connections k ON k.id = f.connection_id
         WHERE f.kind IN ('index_activity', 'index_config') AND f.subject = $1 AND ${OWNS_INDEX("$1", "$2")}
         ORDER BY f.observed_at DESC LIMIT 1`,
        [index, customerId],
      )
    : await one<{ id: string }>(
        `SELECT k.id FROM connections k
         LEFT JOIN discovered_facts f ON f.connection_id = k.id AND f.kind = 'forwarder' AND f.subject = $1
         WHERE k.customer_id = $2 AND k.kind = 'splunk' ORDER BY (f.id IS NULL), k.name LIMIT 1`,
        [subject, customerId],
      );
  return row?.id ?? null;
}
