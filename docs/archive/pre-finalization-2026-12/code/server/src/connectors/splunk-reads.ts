import { requestJson, Result } from "./http";
import { parseResults, search, SplunkTarget } from "./splunk";

// Read-only Splunk reads used by discovery and checks. Vendor field names stop here.

// Splunk index names: letters, digits, underscore, hyphen. Anything else never reaches a search string.
export function isIndexName(name: string): boolean {
  return /^[A-Za-z0-9_][A-Za-z0-9_-]{0,79}$/.test(name);
}

const num = (v: unknown): number | null => {
  const n =
    typeof v === "number"
      ? v
      : typeof v === "string" && v.trim() !== ""
        ? Number(v)
        : NaN;
  return Number.isFinite(n) ? n : null;
};
const epoch = (v: unknown): Date | null => {
  const n = num(v);
  return n !== null && n > 0 ? new Date(n * 1000) : null;
};
const date = (v: unknown): Date | null => {
  if (typeof v !== "string" || !v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};
const str = (v: unknown): string | null =>
  typeof v === "string" && v ? v : null;

function rowsOf(r: Result<unknown>): Result<Array<Record<string, unknown>>> {
  if (!r.ok) return r;
  const rows = parseResults(r.value);
  return rows
    ? { ok: true, value: rows }
    : {
        ok: false,
        kind: "bad_response",
        detail: "Search answer has no results field.",
      };
}

// --- Index activity and rhythm (last 24 h, 1-minute buckets) ---------------------------------

export interface IndexActivity {
  index: string;
  events24h: number;
  lastBucket: Date | null;
  activeMinutes: number;
  maxGapSeconds: number | null;
  // Longest silence that happened at least 3 times (null with fewer than 3 silences), and the number of silences.
  pauseSeconds: number | null;
  gaps: number;
  // The source's usual rhythm: 95th percentile of the gaps between minutes with events.
  typicalGapSeconds: number | null;
}

// Silences between minutes with events, per group. pause_s is the third-longest silence: a pause that happened at
// least 3 times is the source's rhythm; one or two longer silences are outages (a stopped feed), not its rhythm.
const gapSpl = (by: string) =>
  ` | sort 0 ${by} _time` +
  ` | streamstats current=f last(_time) as prev by ${by}` +
  " | eval gap=_time-prev, has_gap=if(isnull(gap), 0, 1)" +
  ` | sort 0 ${by} -gap` +
  ` | streamstats sum(has_gap) as gap_rank by ${by}` +
  " | eval gap3=if(has_gap=1 AND gap_rank=3, gap, null())";
const gapStats =
  "max(gap) as max_gap_s max(gap3) as pause_s count(gap) as gaps perc95(gap) as p95_gap_s";

export const INDEX_ACTIVITY_SPL =
  "| tstats count where index=* by index _time span=1m" +
  gapSpl("index") +
  ` | stats sum(count) as events max(_time) as last_bucket ${gapStats} dc(_time) as active_minutes by index`;

export function parseIndexActivity(
  rows: Array<Record<string, unknown>>,
): IndexActivity[] {
  return rows
    .filter((r) => typeof r.index === "string" && isIndexName(r.index))
    .map((r) => ({
      index: r.index as string,
      events24h: num(r.events) ?? 0,
      lastBucket: epoch(r.last_bucket),
      activeMinutes: num(r.active_minutes) ?? 0,
      maxGapSeconds: num(r.max_gap_s),
      pauseSeconds: num(r.pause_s),
      gaps: num(r.gaps) ?? 0,
      typicalGapSeconds: num(r.p95_gap_s),
    }));
}

export async function readIndexActivity(
  t: SplunkTarget,
): Promise<Result<IndexActivity[]>> {
  const r = rowsOf(await search(t, INDEX_ACTIVITY_SPL, "-24h"));
  return r.ok ? { ok: true, value: parseIndexActivity(r.value) } : r;
}

// --- Host and sourcetype activity (same rhythm, one level deeper) ---------------------------

export type SourceField = "host" | "sourcetype";

export interface SourceActivity {
  index: string;
  value: string;
  events24h: number;
  lastBucket: Date | null;
  maxGapSeconds: number | null;
  pauseSeconds: number | null;
  gaps: number;
  typicalGapSeconds: number | null;
}

export function sourceActivitySpl(field: SourceField): string {
  return (
    `| tstats count where index=* by index ${field} _time span=1m` +
    gapSpl(`index ${field}`) +
    ` | stats sum(count) as events max(_time) as last_bucket ${gapStats} by index ${field}`
  );
}

// Host and sourcetype values are free text: kept only when printable and short. They never reach a search string.
export function isSourceValue(v: unknown): v is string {
  return typeof v === "string" && /^[\x21-\x7e][\x20-\x7e]{0,199}$/.test(v);
}

export function parseSourceActivity(
  rows: Array<Record<string, unknown>>,
  field: SourceField,
): SourceActivity[] {
  return rows.flatMap((r) => {
    const value = r[field];
    if (
      typeof r.index !== "string" ||
      !isIndexName(r.index) ||
      !isSourceValue(value)
    )
      return [];
    return [
      {
        index: r.index,
        value,
        events24h: num(r.events) ?? 0,
        lastBucket: epoch(r.last_bucket),
        maxGapSeconds: num(r.max_gap_s),
        pauseSeconds: num(r.pause_s),
        gaps: num(r.gaps) ?? 0,
        typicalGapSeconds: num(r.p95_gap_s),
      },
    ];
  });
}

export async function readSourceActivity(
  t: SplunkTarget,
  field: SourceField,
): Promise<Result<SourceActivity[]>> {
  const r = rowsOf(await search(t, sourceActivitySpl(field), "-24h"));
  return r.ok ? { ok: true, value: parseSourceActivity(r.value, field) } : r;
}

// Which log types each host sends (24 h): a host's reporting level follows its most sensitive log type.
export const HOST_TYPES_SPL =
  "| tstats count where index=* by index host sourcetype | sort 0 - count | head 5000";

export async function readHostTypes(
  t: SplunkTarget,
): Promise<Result<Array<{ index: string; host: string; sourcetype: string }>>> {
  const r = rowsOf(await search(t, HOST_TYPES_SPL, "-24h"));
  if (!r.ok) return r;
  return {
    ok: true,
    value: r.value.flatMap((row) =>
      typeof row.index === "string" &&
      isIndexName(row.index) &&
      isSourceValue(row.host) &&
      isSourceValue(row.sourcetype)
        ? [{ index: row.index, host: row.host, sourcetype: row.sourcetype }]
        : [],
    ),
  };
}

// --- Host + log type pairs (expected log types) ---------------------------------------------------
// Every host's log types are learned and shown; host_types says how many the host sends, because a host with only one
// is already covered by its host check and gets no second proposal (discovery.ts). Both searches run at most once a
// day per connection (discovery), never in the check loop, and use tstats (index-time fields only).

const TYPES_ON_HOST = " | eventstats dc(sourcetype) as host_types by index host";

// 14 days of hourly counts per pair → pattern (steady, regular batch, event-driven).
export const PAIR_HISTORY_SPL =
  "| tstats count where index=* by index host sourcetype _time span=1h" +
  TYPES_ON_HOST +
  gapSpl("index host sourcetype") +
  " | eval day=floor(_time/86400)" +
  " | stats dc(_time) as active_hours dc(day) as active_days min(_time) as first_hour max(_time) as last_hour" +
  " sum(count) as events14d max(gap) as max_gap_s median(gap) as p50_gap_s count(gap) as gaps max(host_types) as host_types" +
  " by index host sourcetype | head 5000";

// The last 24 h at 1-minute resolution per pair: the usual gap that sets Late for a steady log type.
export const PAIR_RHYTHM_SPL =
  "| tstats count where index=* by index host sourcetype _time span=1m" +
  gapSpl("index host sourcetype") +
  ` | stats sum(count) as events max(_time) as last_bucket ${gapStats} by index host sourcetype | head 5000`;

export interface PairRow {
  index: string;
  host: string;
  sourcetype: string;
  values: Record<string, number | null>;
}

function parsePairs(rows: Array<Record<string, unknown>>, fields: string[]) {
  return rows.flatMap((r): PairRow[] =>
    typeof r.index === "string" &&
    isIndexName(r.index) &&
    isSourceValue(r.host) &&
    isSourceValue(r.sourcetype) &&
    !r.host.includes("|") &&
    !r.sourcetype.includes("|")
      ? [
          {
            index: r.index,
            host: r.host,
            sourcetype: r.sourcetype,
            values: Object.fromEntries(fields.map((f) => [f, num(r[f])])),
          },
        ]
      : [],
  );
}

export async function readPairHistory(
  t: SplunkTarget,
): Promise<Result<PairRow[]>> {
  const r = rowsOf(await search(t, PAIR_HISTORY_SPL, "-14d@h", "@h"));
  return r.ok
    ? {
        ok: true,
        value: parsePairs(r.value, [
          "active_hours",
          "active_days",
          "first_hour",
          "last_hour",
          "events14d",
          "max_gap_s",
          "p50_gap_s",
          "gaps",
          "host_types",
        ]),
      }
    : r;
}

export async function readPairRhythm(
  t: SplunkTarget,
): Promise<Result<PairRow[]>> {
  const r = rowsOf(await search(t, PAIR_RHYTHM_SPL, "-24h"));
  return r.ok
    ? {
        ok: true,
        value: parsePairs(r.value, [
          "events",
          "last_bucket",
          "max_gap_s",
          "pause_s",
          "gaps",
          "p95_gap_s",
        ]),
      }
    : r;
}

// Licensed volume per host + log type over 24 h, from Splunk's licence log. Splunk leaves h and st empty ("squashing")
// when a pool has too many distinct values: those pairs get no volume, never a guessed one.
export const PAIR_VOLUME_SPL =
  "search index=_internal source=*license_usage.log* type=Usage" +
  " | stats sum(b) as bytes by idx h st | rename idx as index h as host st as sourcetype | head 5000";

export async function readPairVolume(
  t: SplunkTarget,
): Promise<Result<PairRow[]>> {
  const r = rowsOf(await search(t, PAIR_VOLUME_SPL, "-24h"));
  return r.ok ? { ok: true, value: parsePairs(r.value, ["bytes"]) } : r;
}

// What a host reports about itself, for its operating system and address:
// - its forwarder's connection to Splunk (metrics.log, group=tcpin_connections), last 24 h;
// - Windows host monitoring (sourcetype WinHostMon, Type=OperatingSystem: OS and Version fields), last 3 days.
export const FORWARDER_INFO_SPL =
  "search index=_internal source=*metrics.log* group=tcpin_connections" +
  " | stats latest(os) as os latest(arch) as arch latest(version) as fwd_version latest(fwdType) as fwd_type" +
  " latest(sourceIp) as ip max(_time) as last by hostname | head 2000";
export const WIN_OS_SPL =
  "search index=* sourcetype=WinHostMon Type=OperatingSystem" +
  " | stats latest(OS) as os latest(Version) as version max(_time) as last by host | head 2000";

export interface HostReport {
  host: string;
  os: string | null;
  version: string | null;
  forwarderVersion: string | null;
  arch: string | null;
  ip: string | null;
  fwdType: string | null;
  last: Date | null;
}
const text = (v: unknown): string | null => (isSourceValue(v) ? v.trim() : null);

export function parseHostReports(
  rows: Array<Record<string, unknown>>,
  hostField: "hostname" | "host",
): HostReport[] {
  return rows.flatMap((r) => {
    const host = text(r[hostField]);
    if (!host) return [];
    const ip = text(r.ip);
    return [
      {
        host,
        os: text(r.os),
        // The OS version (WinHostMon); a forwarder's own version is kept apart, it says nothing about the OS.
        version: text(r.version),
        forwarderVersion: text(r.fwd_version),
        arch: text(r.arch),
        // Only a real IPv4/IPv6 address is kept.
        ip: ip && /^[0-9a-fA-F:.]{3,45}$/.test(ip) ? ip : null,
        fwdType: text(r.fwd_type),
        last: epoch(r.last),
      },
    ];
  });
}

export async function readForwarderReports(
  t: SplunkTarget,
): Promise<Result<HostReport[]>> {
  const r = rowsOf(await search(t, FORWARDER_INFO_SPL, "-24h"));
  return r.ok ? { ok: true, value: parseHostReports(r.value, "hostname") } : r;
}

export async function readWindowsOs(
  t: SplunkTarget,
): Promise<Result<HostReport[]>> {
  const r = rowsOf(await search(t, WIN_OS_SPL, "-3d"));
  return r.ok ? { ok: true, value: parseHostReports(r.value, "host") } : r;
}

// Log types of one host in 24 h with their first and last event: a log type that first appeared after another one
// stopped may be the same data under a new name (an add-on update or a parsing change).
export async function readHostTypeSpans(
  t: SplunkTarget,
  index: string,
  host: string,
): Promise<Result<Array<{ sourcetype: string; first: Date; last: Date }>>> {
  if (!isIndexName(index) || !isSourceValue(host) || /["\\]/.test(host))
    return {
      ok: false,
      kind: "bad_response",
      detail: "Invalid index or host.",
    };
  const r = rowsOf(
    await search(
      t,
      `| tstats min(_time) as first max(_time) as last where index="${index}" host="${host}" by sourcetype`,
      "-24h",
    ),
  );
  if (!r.ok) return r;
  return {
    ok: true,
    value: r.value.flatMap((row) => {
      const first = epoch(row.first);
      const last = epoch(row.last);
      return isSourceValue(row.sourcetype) && first && last
        ? [{ sourcetype: row.sourcetype, first, last }]
        : [];
    }),
  };
}

// --- Index settings (configured retention and size) -----------------------------------------

export interface IndexConfig {
  index: string;
  retentionDays: number | null;
  maxSizeMb: number | null;
  currentSizeMb: number | null;
  oldestEvent: Date | null;
  newestEvent: Date | null;
}

export function parseIndexConfigs(body: unknown): IndexConfig[] | null {
  const entries = (body as { entry?: unknown })?.entry;
  if (!Array.isArray(entries)) return null;
  return entries
    .map((e) => e as { name?: unknown; content?: Record<string, unknown> })
    .filter(
      (e) =>
        typeof e.name === "string" &&
        isIndexName(e.name) &&
        !e.name.startsWith("_"),
    )
    .filter((e) => e.content?.disabled !== true && e.content?.disabled !== "1")
    .map((e) => {
      const frozen = num(e.content?.frozenTimePeriodInSecs);
      return {
        index: e.name as string,
        retentionDays:
          frozen === null ? null : Math.round((frozen / 86400) * 100) / 100,
        maxSizeMb: num(e.content?.maxTotalDataSizeMB),
        currentSizeMb: num(e.content?.currentDBSizeMB),
        oldestEvent: date(e.content?.minTime),
        newestEvent: date(e.content?.maxTime),
      };
    });
}

export async function readIndexConfigs(
  t: SplunkTarget,
): Promise<Result<IndexConfig[]>> {
  const r = await requestJson(
    t,
    "/services/data/indexes?output_mode=json&count=0",
    {
      bearer: t.token ?? undefined,
    },
  );
  if (!r.ok) return r;
  const parsed = parseIndexConfigs(r.value);
  return parsed
    ? { ok: true, value: parsed }
    : {
        ok: false,
        kind: "bad_response",
        detail: "Unexpected answer from data/indexes.",
      };
}

// --- Central monitor records ---------------------------------------------------------------
// Records written by the lab's central ingestion monitor (source=opsx_license_usage).
// It is an API-based monitor, not a Splunk License Manager. Units are MiB per UTC day.

export const MONITOR_SOURCE = "opsx_license_usage";

export interface MonitorRecord {
  time: Date;
  customer: string | null;
  customerIndex: string;
  planMib: number | null;
  usedMib: number | null;
  usagePercent: number | null;
  collectionStatus: string | null;
  monitorStatus: string | null;
  dayUtc: string | null;
}

const MONITOR_FIELDS =
  "_time customer customer_index plan_mib used_mib usage_percent collection_status assurance_status day_utc";

export function monitorSpl(customerIndex?: string): string {
  const filter = customerIndex ? ` customer_index="${customerIndex}"` : "";
  return `search index=* source=${MONITOR_SOURCE}${filter} | sort 0 -_time | dedup customer_index | table ${MONITOR_FIELDS}`;
}

export function parseMonitorRecords(
  rows: Array<Record<string, unknown>>,
): MonitorRecord[] {
  return rows.flatMap((r) => {
    const time = date(r._time);
    const customerIndex = str(r.customer_index);
    if (!time || !customerIndex || !isIndexName(customerIndex)) return [];
    return [
      {
        time,
        customer: str(r.customer),
        customerIndex,
        planMib: num(r.plan_mib),
        usedMib: num(r.used_mib),
        usagePercent: num(r.usage_percent),
        collectionStatus: str(r.collection_status),
        monitorStatus: str(r.assurance_status),
        dayUtc: str(r.day_utc),
      },
    ];
  });
}

export async function readMonitorRecords(
  t: SplunkTarget,
  customerIndex?: string,
): Promise<Result<MonitorRecord[]>> {
  if (customerIndex && !isIndexName(customerIndex))
    return { ok: false, kind: "bad_response", detail: "Invalid index name." };
  const r = rowsOf(await search(t, monitorSpl(customerIndex), "-24h"));
  return r.ok ? { ok: true, value: parseMonitorRecords(r.value) } : r;
}

// --- Splunk's own licence usage log -------------------------------------------------------
// Bytes counted against the licence for one index, plus the newest log entry for any index
// (proves the log is being written, so zero usage is not mistaken for "no log").

export function licenceUsageSpl(index: string): string {
  return (
    "search index=_internal source=*license_usage.log* type=Usage" +
    ` | stats sum(eval(if(idx="${index}", b, 0))) as bytes max(_time) as last_time`
  );
}

export interface LicenceUsage {
  mib: number;
  lastEntry: Date | null;
}

export async function readLicenceUsage(
  t: SplunkTarget,
  index: string,
  from: Date,
  to: Date,
): Promise<Result<LicenceUsage>> {
  if (!isIndexName(index))
    return { ok: false, kind: "bad_response", detail: "Invalid index name." };
  const r = rowsOf(
    await search(
      t,
      licenceUsageSpl(index),
      String(Math.floor(from.getTime() / 1000)),
      String(Math.ceil(to.getTime() / 1000)),
    ),
  );
  if (!r.ok) return r;
  return {
    ok: true,
    value: {
      mib: (num(r.value[0]?.bytes) ?? 0) / 1024 / 1024,
      lastEntry: epoch(r.value[0]?.last_time),
    },
  };
}

// --- A customer's part of one Splunk (ADR-0025): the whole Splunk (null) or the indexes assigned on a shared one ----

const scopeOk = (indexes: string[] | null) =>
  indexes === null || (indexes.length > 0 && indexes.every(isIndexName));
const scopeTerm = (indexes: string[] | null) =>
  indexes === null ? "" : ` (${indexes.map((i) => `idx="${i}"`).join(" OR ")})`;

// Bytes counted against the licence for the scope, plus the newest log entry for any index (as licenceUsageSpl).
export function scopeUsageSpl(indexes: string[] | null): string {
  const bytes =
    indexes === null
      ? "sum(b)"
      : `sum(eval(if(${indexes.map((i) => `idx="${i}"`).join(" OR ")}, b, 0)))`;
  return (
    "search index=_internal source=*license_usage.log* type=Usage" +
    ` | stats ${bytes} as bytes max(_time) as last_time`
  );
}

export async function readScopeUsage(
  t: SplunkTarget,
  indexes: string[] | null,
  from: Date,
  to: Date,
): Promise<Result<LicenceUsage>> {
  if (!scopeOk(indexes))
    return { ok: false, kind: "bad_response", detail: "Invalid index name." };
  const r = rowsOf(
    await search(
      t,
      scopeUsageSpl(indexes),
      String(Math.floor(from.getTime() / 1000)),
      String(Math.ceil(to.getTime() / 1000)),
    ),
  );
  if (!r.ok) return r;
  return {
    ok: true,
    value: {
      mib: (num(r.value[0]?.bytes) ?? 0) / 1024 / 1024,
      lastEntry: epoch(r.value[0]?.last_time),
    },
  };
}

// MiB per hour and index for the scope. Hours without entries are absent (gaps, never 0).
// shortcut: one row per hour and index (30 days × 24 × indexes); fine for tens of indexes, aggregate in SPL past that.
export async function readScopeHourly(
  t: SplunkTarget,
  indexes: string[] | null,
  from: Date,
  to: Date,
): Promise<Result<Array<{ start: Date; index: string; mib: number }>>> {
  if (!scopeOk(indexes))
    return { ok: false, kind: "bad_response", detail: "Invalid index name." };
  const r = rowsOf(
    await search(
      t,
      `search index=_internal source=*license_usage.log* type=Usage${scopeTerm(indexes)} | bin _time span=1h | stats sum(b) as bytes by _time idx`,
      String(Math.floor(from.getTime() / 1000)),
      String(Math.ceil(to.getTime() / 1000)),
    ),
  );
  if (!r.ok) return r;
  return {
    ok: true,
    value: r.value.flatMap((row) => {
      const start = epoch(row._time) ?? date(row._time);
      const index = str(row.idx);
      return start && index
        ? [{ start, index, mib: (num(row.bytes) ?? 0) / 1024 / 1024 }]
        : [];
    }),
  };
}

// --- Who used the licence: today, the same hours yesterday, and the 7 days before today --------------------
// Part 2 (ingestion analysis): one search over the licence usage log, split by host, sourcetype and index. Splunk
// "squashes" host and source when a pool has too many distinct values: those rows come back with an empty h / st and
// are reported as not attributed, never guessed.
export interface UsageSplit {
  period: "today" | "yesterday" | "week";
  index: string;
  host: string;
  sourcetype: string;
  mib: number;
}
export async function readScopeBreakdown(
  t: SplunkTarget,
  indexes: string[] | null,
  todayStart: Date,
  now: Date,
): Promise<Result<UsageSplit[]>> {
  if (!scopeOk(indexes))
    return { ok: false, kind: "bad_response", detail: "Invalid index name." };
  const t0 = Math.floor(todayStart.getTime() / 1000);
  const y0 = t0 - 86_400;
  const y1 = Math.floor(now.getTime() / 1000) - 86_400;
  const w0 = t0 - 7 * 86_400;
  const r = rowsOf(
    await search(
      t,
      `search index=_internal source=*license_usage.log* type=Usage${scopeTerm(indexes)}` +
        ` | eval period=case(_time>=${t0}, "today", _time>=${w0} AND _time<${t0}, "week", true(), "other")` +
        ` | eval period=if(_time>=${y0} AND _time<${y1}, mvappend(period, "yesterday"), period)` +
        ` | mvexpand period | where period!="other"` +
        // Squashed entries have no h / st: without fillnull, stats would silently drop their bytes.
        ` | fillnull value="(none)" h st` +
        ` | stats sum(b) as bytes by period idx h st`,
      String(w0),
      String(Math.ceil(now.getTime() / 1000)),
    ),
  );
  if (!r.ok) return r;
  return {
    ok: true,
    value: r.value.flatMap((row) => {
      const period = str(row.period);
      if (period !== "today" && period !== "yesterday" && period !== "week") return [];
      const named = (v: unknown) => (str(v) === "(none)" ? "" : (str(v) ?? ""));
      return [{ period, index: str(row.idx) ?? "", host: named(row.h), sourcetype: named(row.st), mib: (num(row.bytes) ?? 0) / 1024 / 1024 }];
    }),
  };
}

// --- Newest event per host and sourcetype in one index (all silence checks, one search) ---------

export interface Latest {
  host: string;
  sourcetype: string;
  last: Date;
}

export function parseLatest(rows: Array<Record<string, unknown>>): Latest[] {
  return rows.flatMap((r) => {
    const last = epoch(r.last_time);
    return typeof r.host === "string" &&
      typeof r.sourcetype === "string" &&
      last
      ? [{ host: r.host, sourcetype: r.sourcetype, last }]
      : [];
  });
}

export async function readLatest(
  t: SplunkTarget,
  index: string,
): Promise<Result<Latest[]>> {
  if (!isIndexName(index))
    return { ok: false, kind: "bad_response", detail: "Invalid index name." };
  const r = rowsOf(
    await search(
      t,
      `| tstats max(_time) as last_time where index="${index}" by host sourcetype`,
      "-24h",
    ),
  );
  return r.ok ? { ok: true, value: parseLatest(r.value) } : r;
}

// --- Splunk's own health report (disk space, skipped searches, queues, buckets …) ---------------
// GET /services/server/health/splunkd/details. Needs the list_health capability.
// The tree is walked generically: each feature without sub-features is one leaf with a colour.

export interface HealthFeature {
  name: string;
  health: string;
  reasons: string[];
}

function reasonTexts(node: unknown, out: string[] = []): string[] {
  if (node && typeof node === "object")
    for (const [k, v] of Object.entries(node))
      if (k === "reason" && typeof v === "string") out.push(v.slice(0, 300));
      else reasonTexts(v, out);
  return out;
}

function walkFeatures(node: unknown, path: string, out: HealthFeature[]): void {
  const features = (node as { features?: unknown })?.features;
  if (!features || typeof features !== "object") return;
  for (const [name, child] of Object.entries(features)) {
    const p = path ? `${path} › ${name}` : name;
    const c = child as {
      features?: unknown;
      health?: unknown;
      reasons?: unknown;
    };
    if (c?.features && typeof c.features === "object") walkFeatures(c, p, out);
    else if (typeof c?.health === "string")
      out.push({ name: p, health: c.health, reasons: reasonTexts(c.reasons) });
  }
}

export function parseHealth(
  body: unknown,
): { health: string; features: HealthFeature[] } | null {
  const content = (body as { entry?: Array<{ content?: unknown }> })?.entry?.[0]
    ?.content as { health?: unknown } | undefined;
  if (typeof content?.health !== "string") return null;
  const features: HealthFeature[] = [];
  walkFeatures(content, "", features);
  return { health: content.health, features };
}

export async function readHealth(
  t: SplunkTarget,
): Promise<Result<{ health: string; features: HealthFeature[] }>> {
  const r = await requestJson(
    t,
    "/services/server/health/splunkd/details?output_mode=json",
    { bearer: t.token ?? undefined },
  );
  if (!r.ok) return r;
  const parsed = parseHealth(r.value);
  return parsed
    ? { ok: true, value: parsed }
    : {
        ok: false,
        kind: "bad_response",
        detail: "Unexpected answer from server/health/splunkd/details.",
      };
}

// --- Why is usage high? Licence usage today vs the same time yesterday, and by hour ------------
// Run only when the allowance check is Degraded or Broken. Splunk may leave `h` empty when it
// squashes host/source values in the licence log.

export interface UsageRow {
  day: "today" | "yesterday";
  sourcetype: string;
  host: string;
  bytes: number;
}

export function usageBreakdownSpl(
  index: string,
  start: number,
  now: number,
): string {
  return (
    `search index=_internal source=*license_usage.log* type=Usage idx="${index}"` +
    ` | where _time>=${start} OR _time<${now - 86400}` +
    ` | eval day=if(_time>=${start}, "today", "yesterday")` +
    " | stats sum(b) as bytes by day st h"
  );
}

export function usageByHourSpl(index: string): string {
  return (
    `search index=_internal source=*license_usage.log* type=Usage idx="${index}"` +
    " | bin _time span=1h | stats sum(b) as bytes by _time"
  );
}

export function parseUsageRows(
  rows: Array<Record<string, unknown>>,
): UsageRow[] {
  return rows.flatMap((r) =>
    r.day === "today" || r.day === "yesterday"
      ? [
          {
            day: r.day,
            sourcetype: str(r.st) ?? "",
            host: str(r.h) ?? "",
            bytes: num(r.bytes) ?? 0,
          },
        ]
      : [],
  );
}

export function parseUsageHours(
  rows: Array<Record<string, unknown>>,
): Array<{ start: Date; bytes: number }> {
  return rows.flatMap((r) => {
    const start = epoch(r._time) ?? date(r._time);
    return start ? [{ start, bytes: num(r.bytes) ?? 0 }] : [];
  });
}

export async function readUsageBreakdown(
  t: SplunkTarget,
  index: string,
  dayStart: Date,
  now: Date,
): Promise<
  Result<{ rows: UsageRow[]; hours: Array<{ start: Date; bytes: number }> }>
> {
  if (!isIndexName(index))
    return { ok: false, kind: "bad_response", detail: "Invalid index name." };
  const start = Math.floor(dayStart.getTime() / 1000);
  const end = Math.ceil(now.getTime() / 1000);
  const split = rowsOf(
    await search(
      t,
      usageBreakdownSpl(index, start, end),
      String(start - 86400),
      String(end),
    ),
  );
  if (!split.ok) return split;
  const hours = rowsOf(
    await search(t, usageByHourSpl(index), String(start), String(end)),
  );
  if (!hours.ok) return hours;
  return {
    ok: true,
    value: {
      rows: parseUsageRows(split.value),
      hours: parseUsageHours(hours.value),
    },
  };
}

// --- Server resources from Splunk's own platform instrumentation (_introspection) ---------------
// Hostwide (CPU, memory) and Partitions (disk) are written by splunkd about every 10 min on each Splunk server.
// Field names follow resource_usage.log; missing fields stay null ("not reported"), never 0.

export const HOSTWIDE_SPL =
  "search index=_introspection component=Hostwide" +
  " | stats latest(_time) as t latest(data.cpu_system_pct) as cpu_sys latest(data.cpu_user_pct) as cpu_user" +
  " latest(data.mem) as mem_mb latest(data.mem_used) as mem_used_mb latest(data.normalized_load_avg_1min) as load by host";

export const PARTITIONS_SPL =
  "search index=_introspection component=Partitions" +
  ' | rename "data.mount_point" as mount "data.capacity" as capacity_mb "data.available" as available_mb' +
  " | stats latest(_time) as t latest(capacity_mb) as capacity_mb latest(available_mb) as available_mb by host mount";

export interface HostMetrics {
  host: string;
  time: Date | null;
  cpuPercent: number | null;
  memUsedMb: number | null;
  memTotalMb: number | null;
  load1m: number | null;
  partitions: Array<{
    mount: string;
    capacityMb: number | null;
    availableMb: number | null;
    time: Date | null;
  }>;
}

export function parseHostMetrics(
  hostwide: Array<Record<string, unknown>>,
  partitions: Array<Record<string, unknown>>,
): HostMetrics[] {
  const hosts = new Map<string, HostMetrics>();
  const get = (host: string) => {
    if (!hosts.has(host))
      hosts.set(host, {
        host,
        time: null,
        cpuPercent: null,
        memUsedMb: null,
        memTotalMb: null,
        load1m: null,
        partitions: [],
      });
    return hosts.get(host)!;
  };
  for (const r of hostwide) {
    const host = str(r.host);
    if (!host || !isSourceValue(host)) continue;
    const h = get(host);
    const sys = num(r.cpu_sys);
    const user = num(r.cpu_user);
    h.time = epoch(r.t) ?? date(r.t);
    h.cpuPercent =
      sys === null && user === null
        ? null
        : Math.round(((sys ?? 0) + (user ?? 0)) * 10) / 10;
    h.memUsedMb = num(r.mem_used_mb);
    h.memTotalMb = num(r.mem_mb);
    h.load1m = num(r.load);
  }
  for (const r of partitions) {
    const host = str(r.host);
    const mount = str(r.mount);
    if (!host || !isSourceValue(host) || !mount || !isSourceValue(mount))
      continue;
    get(host).partitions.push({
      mount,
      capacityMb: num(r.capacity_mb),
      availableMb: num(r.available_mb),
      time: epoch(r.t) ?? date(r.t),
    });
  }
  return [...hosts.values()];
}

export async function readHostMetrics(
  t: SplunkTarget,
): Promise<Result<HostMetrics[]>> {
  const hw = rowsOf(await search(t, HOSTWIDE_SPL, "-30m"));
  if (!hw.ok) return hw;
  const parts = rowsOf(await search(t, PARTITIONS_SPL, "-30m"));
  if (!parts.ok) return parts;
  return { ok: true, value: parseHostMetrics(hw.value, parts.value) };
}

// --- History for charts (read on demand by the UI, cached briefly by the API) --------------------

// MiB per hour counted against the licence for one index. Hours without entries are absent (shown as gaps).
export async function readLicenceHourly(
  t: SplunkTarget,
  index: string,
  from: Date,
  to: Date,
): Promise<Result<Array<{ start: Date; mib: number }>>> {
  if (!isIndexName(index))
    return { ok: false, kind: "bad_response", detail: "Invalid index name." };
  const r = rowsOf(
    await search(
      t,
      `search index=_internal source=*license_usage.log* type=Usage idx="${index}" | bin _time span=1h | stats sum(b) as bytes by _time`,
      String(Math.floor(from.getTime() / 1000)),
      String(Math.ceil(to.getTime() / 1000)),
    ),
  );
  if (!r.ok) return r;
  return {
    ok: true,
    value: parseUsageHours(r.value).map((h) => ({
      start: h.start,
      mib: h.bytes / 1024 / 1024,
    })),
  };
}

// 10-minute points; hourly for windows over 2 days so 7 days stay a readable size.
export const resourceHistorySpl = (span: string) =>
  "search index=_introspection component=Hostwide" +
  ` | bin _time span=${span}` +
  " | stats avg(data.cpu_system_pct) as cpu_sys avg(data.cpu_user_pct) as cpu_user avg(data.mem_used) as mem_used_mb max(data.mem) as mem_mb by _time host";

export const diskHistorySpl = (span: string) =>
  "search index=_introspection component=Partitions" +
  ' | rename "data.mount_point" as mount "data.capacity" as capacity_mb "data.available" as available_mb' +
  ` | bin _time span=${span}` +
  " | stats min(available_mb) as available_mb max(capacity_mb) as capacity_mb by _time host mount";

export interface ResourcePoint {
  time: Date;
  host: string;
  cpuPercent: number | null;
  memPercent: number | null;
}
export interface DiskPoint {
  time: Date;
  host: string;
  mount: string;
  availableMb: number | null;
  capacityMb: number | null;
}

export async function readResourceHistory(
  t: SplunkTarget,
  hours = 24,
): Promise<Result<{ resources: ResourcePoint[]; disks: DiskPoint[] }>> {
  const span = hours > 48 ? "1h" : "10m";
  const hw = rowsOf(await search(t, resourceHistorySpl(span), `-${hours}h`));
  if (!hw.ok) return hw;
  const dk = rowsOf(await search(t, diskHistorySpl(span), `-${hours}h`));
  if (!dk.ok) return dk;
  const resources = hw.value.flatMap((r) => {
    const time = epoch(r._time) ?? date(r._time);
    const host = str(r.host);
    if (!time || !host || !isSourceValue(host)) return [];
    const sys = num(r.cpu_sys);
    const user = num(r.cpu_user);
    const used = num(r.mem_used_mb);
    const total = num(r.mem_mb);
    return [
      {
        time,
        host,
        cpuPercent:
          sys === null && user === null
            ? null
            : Math.round(((sys ?? 0) + (user ?? 0)) * 10) / 10,
        memPercent:
          used !== null && total
            ? Math.round((used / total) * 1000) / 10
            : null,
      },
    ];
  });
  const disks = dk.value.flatMap((r) => {
    const time = epoch(r._time) ?? date(r._time);
    const host = str(r.host);
    const mount = str(r.mount);
    if (
      !time ||
      !host ||
      !mount ||
      !isSourceValue(host) ||
      !isSourceValue(mount)
    )
      return [];
    return [
      {
        time,
        host,
        mount,
        availableMb: num(r.available_mb),
        capacityMb: num(r.capacity_mb),
      },
    ];
  });
  return { ok: true, value: { resources, disks } };
}

// One host or sourcetype, or (with "and") one host + sourcetype pair.
export interface SourceFilter {
  field: SourceField;
  value: string;
  and?: { field: SourceField; value: string };
}
const safeValue = (v: string) => isSourceValue(v) && !/["\\]/.test(v);
function validFilter(index: string, filter: SourceFilter | null) {
  return (
    isIndexName(index) &&
    (!filter ||
      (safeValue(filter.value) && (!filter.and || safeValue(filter.and.value))))
  );
}
export function whereOf(filter: SourceFilter | null): string {
  if (!filter) return "";
  return (
    ` ${filter.field}="${filter.value}"` +
    (filter.and ? ` ${filter.and.field}="${filter.and.value}"` : "")
  );
}

// Events per 5 minutes for an index, optionally one host or sourcetype, for the "expected vs observed" chart.
// Values with quotes or backslashes are refused rather than escaped. Missing buckets are real zeros.
export async function readVolume(
  t: SplunkTarget,
  index: string,
  filter: SourceFilter | null,
  hours = 27,
): Promise<Result<Array<{ start: Date; count: number }>>> {
  if (!validFilter(index, filter))
    return {
      ok: false,
      kind: "bad_response",
      detail: "Invalid index or source name.",
    };
  const where = whereOf(filter);
  const r = rowsOf(
    await search(
      t,
      `| tstats count where index="${index}"${where} by _time span=5m`,
      `-${hours}h`,
    ),
  );
  if (!r.ok) return r;
  return {
    ok: true,
    value: r.value.flatMap((row) => {
      const start = epoch(row._time) ?? date(row._time);
      return start ? [{ start, count: num(row.count) ?? 0 }] : [];
    }),
  };
}

// --- Log delivery verification: events per bucket and indexing delay in a fixed window ----------------
// Same safety as readVolume: index validated, host/sourcetype values with quotes or backslashes refused.

// Events per bucket by event time, with the latest time Splunk indexed any event of that bucket.
export function deliverySpl(
  index: string,
  filter: SourceFilter | null,
  spanMinutes: number,
): string {
  const where = whereOf(filter);
  return `| tstats count max(_indextime) as arrived where index="${index}"${where} by _time span=${spanMinutes}m`;
}

// Counts by indexing time (verified on Splunk 10: tstats honours _index_earliest/_index_latest):
// received = indexed inside the window (any event time in the 7 days before to 1 day after);
// after = happened inside the window but indexed after it ended.
export function deliveryCountsSpl(
  index: string,
  filter: SourceFilter | null,
  fromSec: number,
  toSec: number,
): { received: string; after: string } {
  const where = whereOf(filter);
  return {
    received: `| tstats count where index="${index}"${where} _index_earliest=${fromSec} _index_latest=${toSec}`,
    after: `| tstats count where index="${index}"${where} _index_earliest=${toSec}`,
  };
}

export async function readDeliveryCounts(
  t: SplunkTarget,
  index: string,
  filter: SourceFilter | null,
  from: Date,
  to: Date,
): Promise<Result<{ received: number; after: number }>> {
  if (!validFilter(index, filter))
    return {
      ok: false,
      kind: "bad_response",
      detail: "Invalid index or source name.",
    };
  const f = Math.floor(from.getTime() / 1000);
  const t2 = Math.ceil(to.getTime() / 1000);
  const spl = deliveryCountsSpl(index, filter, f, t2);
  const received = rowsOf(
    await search(t, spl.received, String(f - 7 * 86400), String(t2 + 86400)),
  );
  if (!received.ok) return received;
  const after = rowsOf(await search(t, spl.after, String(f), String(t2)));
  if (!after.ok) return after;
  return {
    ok: true,
    value: {
      received: num(received.value[0]?.count) ?? 0,
      after: num(after.value[0]?.count) ?? 0,
    },
  };
}

export function deliveryDelaySpl(
  index: string,
  filter: SourceFilter | null,
): string {
  const where = whereOf(filter);
  return (
    `search index="${index}"${where} | head 5000 | eval d=_indextime-_time` +
    " | stats count as sample median(d) as p50 perc95(d) as p95"
  );
}

export async function readDelivery(
  t: SplunkTarget,
  index: string,
  filter: SourceFilter | null,
  from: Date,
  to: Date,
  spanMinutes: number,
): Promise<
  Result<Array<{ start: Date; count: number; arrived: Date | null }>>
> {
  if (!validFilter(index, filter))
    return {
      ok: false,
      kind: "bad_response",
      detail: "Invalid index or source name.",
    };
  const r = rowsOf(
    await search(
      t,
      deliverySpl(index, filter, spanMinutes),
      String(Math.floor(from.getTime() / 1000)),
      String(Math.ceil(to.getTime() / 1000)),
    ),
  );
  if (!r.ok) return r;
  return {
    ok: true,
    value: r.value.flatMap((row) => {
      const start = epoch(row._time) ?? date(row._time);
      return start
        ? [{ start, count: num(row.count) ?? 0, arrived: epoch(row.arrived) }]
        : [];
    }),
  };
}

// Indexing delay of the newest events in the window (at most 5000), in seconds.
export async function readDeliveryDelay(
  t: SplunkTarget,
  index: string,
  filter: SourceFilter | null,
  from: Date,
  to: Date,
): Promise<Result<{ sample: number; p50: number | null; p95: number | null }>> {
  if (!validFilter(index, filter))
    return {
      ok: false,
      kind: "bad_response",
      detail: "Invalid index or source name.",
    };
  const r = rowsOf(
    await search(
      t,
      deliveryDelaySpl(index, filter),
      String(Math.floor(from.getTime() / 1000)),
      String(Math.ceil(to.getTime() / 1000)),
    ),
  );
  if (!r.ok) return r;
  const row = r.value[0] ?? {};
  return {
    ok: true,
    value: {
      sample: num(row.sample) ?? 0,
      p50: num(row.p50),
      p95: num(row.p95),
    },
  };
}

// --- Pipeline inside Splunk: indexing queue fill and connected forwarders (metrics.log in _internal) ----

export const QUEUE_SPL =
  "search index=_internal source=*metrics.log* group=queue name=indexqueue" +
  " | eval fill=if(max_size_kb>0, current_size_kb/max_size_kb*100, null()) | stats avg(fill) as fill max(_time) as t";

export const FORWARDERS_SPL =
  "search index=_internal source=*metrics.log* group=tcpin_connections" +
  " | stats max(_time) as last by hostname";

export interface PipelineStats {
  queueFillPercent: number | null;
  forwarders: Array<{ name: string; last: Date }>;
}

export async function readPipelineStats(
  t: SplunkTarget,
): Promise<Result<PipelineStats>> {
  const q = rowsOf(await search(t, QUEUE_SPL, "-15m"));
  if (!q.ok) return q;
  const f = rowsOf(await search(t, FORWARDERS_SPL, "-24h"));
  if (!f.ok) return f;
  const fill = num(q.value[0]?.fill);
  return {
    ok: true,
    value: {
      queueFillPercent: fill === null ? null : Math.round(fill * 10) / 10,
      forwarders: f.value.flatMap((r) => {
        const name = str(r.hostname);
        const last = epoch(r.last);
        return name && isSourceValue(name) && last ? [{ name, last }] : [];
      }),
    },
  };
}

// Top processes by CPU and memory over the last 10 min (splunkd, searches, python …), from _introspection.
export const TOP_PROCESSES_SPL =
  "search index=_introspection component=PerProcess" +
  ' | rename "data.process" as process "data.pct_cpu" as cpu "data.mem_used" as mem' +
  " | stats avg(cpu) as cpu avg(mem) as mem_mb by process | sort - cpu | head 8";

export async function readTopProcesses(
  t: SplunkTarget,
): Promise<
  Result<
    Array<{ process: string; cpuPercent: number | null; memMb: number | null }>
  >
> {
  const r = rowsOf(await search(t, TOP_PROCESSES_SPL, "-10m"));
  if (!r.ok) return r;
  return {
    ok: true,
    value: r.value.flatMap((row) => {
      const p = str(row.process);
      return p && isSourceValue(p)
        ? [
            {
              process: p,
              cpuPercent:
                num(row.cpu) === null
                  ? null
                  : Math.round(num(row.cpu)! * 10) / 10,
              memMb:
                num(row.mem_mb) === null ? null : Math.round(num(row.mem_mb)!),
            },
          ]
        : [];
    }),
  };
}

// --- Scheduled searches (R2: execution health, not detection quality) ------------------------------
// Which saved searches are scheduled (REST, those this account can read), and how their runs went (the scheduler
// log plus Splunk's search messages, both in _internal; joined by sid). A run that fails at search time is logged by
// the scheduler as status=success: only its ERROR search message shows the failure (verified on Splunk 10).

export interface SavedSearch {
  app: string;
  name: string;
  owner: string | null;
  sharing: string | null;
  cron: string | null;
  disabled: boolean;
  scheduled: boolean;
  updated: Date | null;
}

// App names cannot contain "/", so "app/name" splits at the first "/".
export const searchSubject = (app: string, name: string) => `${app}/${name}`;

export function parseSavedSearches(body: unknown): SavedSearch[] | null {
  const entries = (body as { entry?: unknown })?.entry;
  if (!Array.isArray(entries)) return null;
  return entries.flatMap((e): SavedSearch[] => {
    const x = e as {
      name?: unknown;
      updated?: unknown;
      acl?: { app?: unknown; owner?: unknown; sharing?: unknown };
      content?: Record<string, unknown>;
    };
    const app = x.acl?.app;
    if (
      typeof x.name !== "string" ||
      !isSourceValue(x.name) ||
      typeof app !== "string" ||
      !/^[A-Za-z0-9_.-]{1,100}$/.test(app)
    )
      return [];
    const c = x.content ?? {};
    const flag = (v: unknown) =>
      v === true || v === 1 || v === "1" || v === "true";
    const updated = typeof x.updated === "string" ? new Date(x.updated) : null;
    return [
      {
        app,
        name: x.name,
        owner: typeof x.acl?.owner === "string" ? x.acl.owner : null,
        sharing: typeof x.acl?.sharing === "string" ? x.acl.sharing : null,
        cron: typeof c.cron_schedule === "string" ? c.cron_schedule : null,
        disabled: flag(c.disabled),
        scheduled: flag(c.is_scheduled),
        updated: updated && !Number.isNaN(updated.getTime()) ? updated : null,
      },
    ];
  });
}

export async function readSavedSearches(
  t: SplunkTarget,
): Promise<Result<SavedSearch[]>> {
  // Every saved search this account can read, enabled or not: a disabled or unscheduled approved search must be seen.
  const r = await requestJson(
    t,
    "/servicesNS/-/-/saved/searches?output_mode=json&count=0&f=cron_schedule&f=disabled&f=is_scheduled",
    { bearer: t.token ?? undefined },
  );
  if (!r.ok) return r;
  const parsed = parseSavedSearches(r.value);
  return parsed
    ? { ok: true, value: parsed }
    : {
        ok: false,
        kind: "bad_response",
        detail: "Unexpected answer from saved/searches.",
      };
}

// Per search over the window: runs, skipped, errored (ERROR search message), late at several thresholds (seconds
// after its scheduled time), the last successful run without an error, the last skip reason and last error.
export const schedulerRunsSpl = () =>
  "search index=_internal ((sourcetype=scheduler search_type=scheduled) OR (sourcetype=splunk_search_messages log_level=ERROR sid=scheduler_*))" +
  ' | eval err=if(sourcetype="splunk_search_messages", message, null())' +
  " | stats values(savedsearch_name) as name values(app) as app values(status) as status values(reason) as reason" +
  " values(err) as error max(scheduled_time) as scheduled max(eval(dispatch_time-scheduled_time)) as delay by sid" +
  " | where isnotnull(name)" +
  ' | eval ok=if(status="success" AND isnull(error), scheduled, null()), skipped=if(status="skipped", 1, 0),' +
  " errored=if(isnotnull(error), 1, 0)" +
  " | stats count as runs sum(skipped) as skipped sum(errored) as errored max(ok) as last_ok max(scheduled) as last_run" +
  " count(eval(delay>30)) as late30 count(eval(delay>60)) as late60 count(eval(delay>120)) as late120" +
  " count(eval(delay>150)) as late150 count(eval(delay>240)) as late240 count(eval(delay>300)) as late300" +
  " max(eval(if(skipped=1 OR errored=1 OR delay>150, scheduled, null()))) as last_problem" +
  " last(reason) as reason last(error) as error by app name | head 5000";

export interface SearchRuns {
  app: string;
  name: string;
  runs: number;
  skipped: number;
  errored: number;
  lastOk: Date | null;
  lastRun: Date | null;
  // The latest run that was skipped, failed or started more than 150 s late.
  lastProblem: Date | null;
  // Runs that started later than N seconds after their scheduled time, for N in LATE_STEPS.
  late: Record<number, number>;
  reason: string | null;
  error: string | null;
}
export const LATE_STEPS = [30, 60, 120, 150, 240, 300] as const;

export function parseSchedulerRuns(
  rows: Array<Record<string, unknown>>,
): SearchRuns[] {
  const one = (v: unknown) => (Array.isArray(v) ? v[0] : v);
  return rows.flatMap((r): SearchRuns[] => {
    const app = one(r.app);
    const name = one(r.name);
    if (typeof app !== "string" || typeof name !== "string") return [];
    const text = (v: unknown) =>
      typeof one(v) === "string" ? String(one(v)).slice(0, 300) : null;
    return [
      {
        app,
        name,
        runs: num(r.runs) ?? 0,
        skipped: num(r.skipped) ?? 0,
        errored: num(r.errored) ?? 0,
        lastOk: epoch(r.last_ok),
        lastRun: epoch(r.last_run),
        lastProblem: epoch(r.last_problem),
        late: Object.fromEntries(
          LATE_STEPS.map((s) => [s, num(r[`late${s}`]) ?? 0]),
        ),
        reason: text(r.reason),
        error: text(r.error),
      },
    ];
  });
}

export async function readSchedulerRuns(
  t: SplunkTarget,
  minutes: number,
): Promise<Result<SearchRuns[]>> {
  const r = rowsOf(
    await search(
      t,
      schedulerRunsSpl(),
      `-${Math.max(5, Math.round(minutes))}m`,
    ),
  );
  return r.ok ? { ok: true, value: parseSchedulerRuns(r.value) } : r;
}

// --- Splunk licence capacity ------------------------------------------------------------------
// The licensed daily volume of this Splunk, a different thing from a customer's approved allowance. Only stacks in the
// active licence group count. A role without access, or a Splunk that reads its licence elsewhere, gives a typed failure.

export interface LicenceCapacity {
  quotaBytes: number | null;
  usedBytes: number | null;
  stacks: string[];
}

interface Entry {
  name?: string;
  content?: Record<string, unknown>;
}
const entries = (body: unknown): Entry[] => {
  const e = (body as { entry?: unknown })?.entry;
  return Array.isArray(e) ? (e as Entry[]) : [];
};
const bytes = (v: unknown): number | null => {
  const n = typeof v === "string" && v.trim() ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
};

export function parseLicenceCapacity(
  groups: unknown,
  stacks: unknown,
  pools: unknown,
): LicenceCapacity | null {
  const active = entries(groups).find(
    (g) => g.content?.is_active === true || g.content?.is_active === "1",
  );
  const ids = active?.content?.stack_ids;
  if (!Array.isArray(ids) || !ids.length) return null;
  const names = ids.map(String);
  const inUse = entries(stacks).filter((x) => names.includes(x.name ?? ""));
  if (!inUse.length) return null;
  const quotas = inUse.map((x) => bytes(x.content?.quota));
  const used = entries(pools)
    .filter((x) => names.includes(String(x.content?.stack_id ?? "")))
    .map((x) => bytes(x.content?.used_bytes));
  return {
    quotaBytes: quotas.every((q) => q !== null)
      ? quotas.reduce<number>((a, b) => a + b!, 0)
      : null,
    usedBytes:
      used.length && used.every((u) => u !== null)
        ? used.reduce<number>((a, b) => a + b!, 0)
        : null,
    stacks: names,
  };
}

export async function readLicenceCapacity(
  t: SplunkTarget,
): Promise<Result<LicenceCapacity>> {
  const get = (path: string) =>
    requestJson(t, `/services/licenser/${path}?output_mode=json&count=0`, {
      bearer: t.token ?? undefined,
    });
  const groups = await get("groups");
  if (!groups.ok) return groups;
  const stacks = await get("stacks");
  if (!stacks.ok) return stacks;
  const pools = await get("pools");
  if (!pools.ok) return pools;
  const parsed = parseLicenceCapacity(groups.value, stacks.value, pools.value);
  return parsed
    ? { ok: true, value: parsed }
    : {
        ok: false,
        kind: "bad_response",
        detail: "No active licence stack in the answer from licenser.",
      };
}
