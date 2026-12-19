import { Result } from "./http";
import { parseResults, search, SplunkTarget } from "./splunk";
import { isIndexName, isSourceValue, SourceField } from "./splunk-reads";

// Blind spots: data that still arrives but too little, too late or with the wrong time, and the data path
// into Splunk (forwarder connections, receiving throughput, blocked queues). Read-only searches; every value
// placed in SPL is validated (index names, host/sourcetype values without quotes or backslashes).

const num = (v: unknown): number | null => {
  const n =
    typeof v === "number"
      ? v
      : typeof v === "string" && v.trim()
        ? Number(v)
        : NaN;
  return Number.isFinite(n) ? n : null;
};
const time = (v: unknown): Date | null => {
  const n = num(v);
  if (n !== null) return new Date(n * 1000);
  const d = typeof v === "string" ? new Date(v) : null;
  return d && !Number.isNaN(d.getTime()) ? d : null;
};
function rows(r: Result<unknown>): Result<Array<Record<string, unknown>>> {
  if (!r.ok) return r;
  const v = parseResults(r.value);
  return v
    ? { ok: true, value: v }
    : {
        ok: false,
        kind: "bad_response",
        detail: "Search answer has no results field.",
      };
}
const invalid = {
  ok: false as const,
  kind: "bad_response" as const,
  detail: "Invalid index or source name.",
};
// One host or sourcetype, or (with "and") one host + sourcetype pair.
export interface SourceFilter {
  field: SourceField;
  value: string;
  and?: { field: SourceField; value: string };
}
const safeValue = (v: string) => isSourceValue(v) && !/["\\]/.test(v);
const safe = (f: SourceFilter | null) =>
  !f || (safeValue(f.value) && (!f.and || safeValue(f.and.value)));
const where = (f: SourceFilter | null) =>
  f
    ? ` ${f.field}="${f.value}"` +
      (f.and ? ` ${f.and.field}="${f.and.value}"` : "")
    : "";

// --- Volume per hour (8 days) for "is this hour normal?" ---------------------------------------

export const hourlySpl = (index: string, f: SourceFilter | null = null) =>
  `| tstats count where index="${index}"${where(f)} by _time span=1h`;

export async function readHourly(
  t: SplunkTarget,
  index: string,
  f: SourceFilter | null = null,
): Promise<Result<Array<{ start: Date; count: number }>>> {
  if (!isIndexName(index) || !safe(f)) return invalid;
  // Whole hours only: the hour in progress is never compared.
  const r = rows(await search(t, hourlySpl(index, f), "-8d@h", "@h"));
  if (!r.ok) return r;
  return {
    ok: true,
    value: r.value.flatMap((row) => {
      const start = time(row._time);
      return start ? [{ start, count: num(row.count) ?? 0 }] : [];
    }),
  };
}

// --- Indexing delay and event-time problems --------------------------------------------------
// Events indexed in the last `minutes` (by _indextime), compared with their own event time (_time).
// _time is searched from 7 days back to 1 day ahead so late (replayed, wrong time zone) and future-dated
// events are caught. A sample of the newest 5000 events keeps the search cheap.

export const delaySpl = (
  index: string,
  minutes: number,
  f: SourceFilter | null = null,
) =>
  `search index="${index}"${where(f)} _index_earliest=-${minutes}m` +
  " | head 5000 | eval lag=_indextime-_time" +
  " | stats count, perc50(lag) as p50, perc95(lag) as p95, max(_indextime) as last_indexed," +
  " sum(eval(if(lag<-300,1,0))) as future, sum(eval(if(lag>86400,1,0))) as old";

export interface Delay {
  count: number;
  p50Seconds: number | null;
  p95Seconds: number | null;
  future: number;
  old: number;
  lastIndexed: Date | null;
}

export function parseDelay(r: Array<Record<string, unknown>>): Delay {
  const row = r[0] ?? {};
  return {
    count: num(row.count) ?? 0,
    p50Seconds: num(row.p50),
    p95Seconds: num(row.p95),
    future: num(row.future) ?? 0,
    old: num(row.old) ?? 0,
    lastIndexed: time(row.last_indexed),
  };
}

export async function readDelay(
  t: SplunkTarget,
  index: string,
  minutes: number,
  f: SourceFilter | null = null,
): Promise<Result<Delay>> {
  if (
    !isIndexName(index) ||
    !safe(f) ||
    !Number.isInteger(minutes) ||
    minutes < 1 ||
    minutes > 1440
  )
    return invalid;
  const r = rows(await search(t, delaySpl(index, minutes, f), "-7d", "+1d"));
  return r.ok ? { ok: true, value: parseDelay(r.value) } : r;
}

// --- Data path inside Splunk (metrics.log in _internal) ----------------------------------------

// Throughput Splunk received for one host, sourcetype or index in the last 15 min. Splunk only writes the
// busiest series per interval (maxseries, default 10), so "not listed" is not proof that nothing arrived.
export const thruputSpl = (group: string, series: string) =>
  `search index=_internal source=*metrics.log* group=${group} series="${series}"` +
  " | stats sum(kb) as kb max(_time) as last";

export async function readThruput(
  t: SplunkTarget,
  kind: "host" | "sourcetype" | "index",
  series: string,
): Promise<Result<{ kb: number; last: Date | null } | null>> {
  if (!isSourceValue(series) || /["\\]/.test(series)) return invalid;
  const group = `per_${kind}_thruput`;
  const r = rows(await search(t, thruputSpl(group, series), "-15m"));
  if (!r.ok) return r;
  const kb = num(r.value[0]?.kb);
  return {
    ok: true,
    value: kb === null ? null : { kb, last: time(r.value[0]?.last) },
  };
}

// Queues that reported "blocked" in the last 15 min (parsing, aggregation, typing, indexing, tcpout …).
export const BLOCKED_SPL =
  "search index=_internal source=*metrics.log* group=queue blocked=true" +
  " | stats count as blocked max(_time) as last by name";

export async function readBlockedQueues(
  t: SplunkTarget,
): Promise<
  Result<Array<{ name: string; blocked: number; last: Date | null }>>
> {
  const r = rows(await search(t, BLOCKED_SPL, "-15m"));
  if (!r.ok) return r;
  return {
    ok: true,
    value: r.value.flatMap((row) => {
      const name = typeof row.name === "string" ? row.name : "";
      return name
        ? [{ name, blocked: num(row.blocked) ?? 0, last: time(row.last) }]
        : [];
    }),
  };
}

// Parsing problems Splunk logged in the last hour, per log type: timestamps it could not read
// (DateParserVerbose) and lines it had to break or merge (LineBreakingProcessor, AggregatorMiningProcessor).
export const PARSING_SPL =
  "search index=_internal sourcetype=splunkd log_level=WARN" +
  " (component=DateParserVerbose OR component=LineBreakingProcessor OR component=AggregatorMiningProcessor)" +
  ' | rex "Context: source=[^|]*[|]host=[^|]*[|](?<ctx_st>[^|]+)[|]"' +
  " | eval st=coalesce(data_sourcetype, ctx_st) | where isnotnull(st)" +
  ' | eval what=if(component="DateParserVerbose", "timestamp", "breaking")' +
  " | stats count by st what";

export type Parsing = Map<string, { timestamp: number; breaking: number }>;

export function parseParsing(r: Array<Record<string, unknown>>): Parsing {
  const out: Parsing = new Map();
  for (const row of r) {
    const st = typeof row.st === "string" ? row.st : "";
    if (!st) continue;
    const cur = out.get(st) ?? { timestamp: 0, breaking: 0 };
    if (row.what === "timestamp") cur.timestamp += num(row.count) ?? 0;
    else cur.breaking += num(row.count) ?? 0;
    out.set(st, cur);
  }
  return out;
}

export async function readParsing(t: SplunkTarget): Promise<Result<Parsing>> {
  const r = rows(await search(t, PARSING_SPL, "-60m"));
  return r.ok ? { ok: true, value: parseParsing(r.value) } : r;
}

// --- Who changed: per host and log type ------------------------------------------------------------

// Events per host and log type in the last full hour and the same hour yesterday: who dropped the most.
export const dropSpl = (index: string) =>
  `| tstats count where index="${index}" by host sourcetype`;

export interface Drop {
  host: string;
  sourcetype: string;
  now: number;
  before: number;
}

export async function readDrops(
  t: SplunkTarget,
  index: string,
): Promise<Result<Drop[]>> {
  if (!isIndexName(index)) return invalid;
  const a = rows(await search(t, dropSpl(index), "-1h@h", "@h"));
  if (!a.ok) return a;
  const b = rows(await search(t, dropSpl(index), "-25h@h", "-24h@h"));
  if (!b.ok) return b;
  const key = (r: Record<string, unknown>) => `${r.host}\u0000${r.sourcetype}`;
  const map = new Map<string, Drop>();
  for (const [list, field] of [
    [a.value, "now"],
    [b.value, "before"],
  ] as const)
    for (const r of list) {
      if (typeof r.host !== "string" || typeof r.sourcetype !== "string")
        continue;
      const d = map.get(key(r)) ?? {
        host: r.host,
        sourcetype: r.sourcetype,
        now: 0,
        before: 0,
      };
      d[field] += num(r.count) ?? 0;
      map.set(key(r), d);
    }
  return {
    ok: true,
    value: [...map.values()].sort(
      (x, y) => y.before - y.now - (x.before - x.now),
    ),
  };
}

// Indexing delay per host and log type (last 60 min): which source is late or has a wrong clock.
export const lagBySourceSpl = (index: string) =>
  `search index="${index}" _index_earliest=-60m | head 5000 | eval lag=_indextime-_time` +
  " | stats count, perc50(lag) as p50, perc95(lag) as p95, sum(eval(if(lag<-300,1,0))) as future, sum(eval(if(lag>86400,1,0))) as old by host sourcetype" +
  " | eval score=max(p95, if(future>0, 999999, 0), if(old>0, 999998, 0)) | sort - score | head 5";

export async function readLagBySource(
  t: SplunkTarget,
  index: string,
): Promise<
  Result<
    Array<{
      host: string;
      sourcetype: string;
      count: number;
      p50Seconds: number | null;
      p95Seconds: number | null;
      future: number;
      old: number;
    }>
  >
> {
  if (!isIndexName(index)) return invalid;
  const r = rows(await search(t, lagBySourceSpl(index), "-7d", "+1d"));
  if (!r.ok) return r;
  return {
    ok: true,
    value: r.value.map((x) => ({
      host: String(x.host ?? ""),
      sourcetype: String(x.sourcetype ?? ""),
      count: num(x.count) ?? 0,
      p50Seconds: num(x.p50),
      p95Seconds: num(x.p95),
      future: num(x.future) ?? 0,
      old: num(x.old) ?? 0,
    })),
  };
}
