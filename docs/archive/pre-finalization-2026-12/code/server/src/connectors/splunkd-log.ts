import { Result } from "./http";
import { parseResults, search, SplunkTarget } from "./splunk";

// splunkd.log, read through Splunk itself: Splunk indexes its own log into _internal (sourcetype=splunkd),
// so OpsX needs no shell access, sudo or file read on the server. Read-only searches only.
// Every value that reaches a search string is validated here; nothing user-typed is passed raw.

export const LEVELS = ["FATAL", "CRIT", "ERROR", "WARN"] as const;
export type Level = (typeof LEVELS)[number];

// "4h" or "1d" … "30d" (Splunk keeps _internal for 30 days by default).
export function parseRange(
  raw: unknown,
): { earliest: string; hours: number } | null {
  if (raw === "4h") return { earliest: "-4h", hours: 4 };
  const m =
    typeof raw === "string" ? /^([1-9]|[12][0-9]|30)d$/.exec(raw) : null;
  return m ? { earliest: `-${m[1]}d`, hours: Number(m[1]) * 24 } : null;
}

// Chart bucket: 10 min for 4 h, 1 h up to 3 days, 1 day beyond.
export const spanFor = (hours: number) =>
  hours <= 4 ? "10m" : hours <= 72 ? "1h" : "1d";

export const isComponent = (v: unknown): v is string =>
  typeof v === "string" && /^[A-Za-z0-9_:.-]{1,80}$/.test(v);
export const isSigId = (v: unknown): v is string =>
  typeof v === "string" && /^[0-9a-f]{32}$/.test(v);
// Free-text filter: letters, digits and a few separators only; used inside like() as a literal.
export const isFilterText = (v: unknown): v is string =>
  typeof v === "string" && /^[A-Za-z0-9 .:/=-]{1,60}$/.test(v);
// A level, or "errors" for FATAL, CRIT and ERROR together.
export type LevelFilter = Level | "errors";
export const isLevel = (v: unknown): v is LevelFilter =>
  typeof v === "string" &&
  (v === "errors" || (LEVELS as readonly string[]).includes(v));

// The same problem logged with different numbers, addresses or ids becomes one pattern.
// Regexes use character classes only, so no backslash escaping inside SPL strings is needed.
const BASE =
  "search index=_internal sourcetype=splunkd (log_level=FATAL OR log_level=CRIT OR log_level=ERROR OR log_level=WARN)" +
  ' | eval msg=coalesce(event_message, _raw), component=coalesce(component, "unknown")' +
  // Some components wrap another one's message ("IPCBroker - Failed …"): use the inner component.
  ' | rex field=msg "^ *(?<inner>[A-Za-z][A-Za-z0-9_:.]+) - (?<rest>.+)$"' +
  " | eval component=if(isnotnull(inner), inner, component), msg=if(isnotnull(rest), rest, msg)";
const PATTERN =
  ' | eval sig=replace(msg, "[0-9a-fA-F]{8}-[0-9a-fA-F-]{27,}", "<id>")' +
  ' | eval sig=replace(sig, "[0-9]+[.][0-9]+[.][0-9]+[.][0-9]+(:[0-9]+)?", "<ip>")' +
  ' | eval sig=replace(sig, "(/[A-Za-z0-9_.$-]+){2,}/?", "<path>")' +
  ' | eval sig=replace(sig, "0x[0-9a-fA-F]+", "<hex>")' +
  ' | eval sig=replace(sig, "[0-9]+", "N")' +
  ' | eval sig=substr(sig, 1, 300), sig_id=md5(log_level."|".component."|".sig)';

export function patternsSpl(): string {
  return (
    BASE +
    PATTERN +
    ' | eval day=strftime(_time, "%F"), recent=if(_time >= relative_time(now(), "-24h"), 1, 0)' +
    " | stats count, sum(recent) as last24h, dc(day) as days, min(_time) as first, max(_time) as last," +
    " dc(host) as hosts, values(host) as host_list, latest(msg) as example by sig_id log_level component sig" +
    " | sort - count | head 300"
  );
}

export function chartSpl(span: string): string {
  return BASE + ` | timechart span=${span} count by log_level`;
}

export interface LineFilter {
  level?: LevelFilter;
  component?: string;
  sigId?: string;
  text?: string;
  offset: number;
  limit: number;
}

export function linesSpl(f: LineFilter): string {
  const where: string[] = [];
  if (f.level === "errors") where.push('log_level!="WARN"');
  else if (f.level) where.push(`log_level="${f.level}"`);
  if (f.component) where.push(`component="${f.component}"`);
  if (f.text) where.push(`like(lower(msg), "%${f.text.toLowerCase()}%")`);
  return (
    BASE +
    (f.sigId ? PATTERN : "") +
    (where.length ? ` | where ${where.join(" AND ")}` : "") +
    (f.sigId ? ` | where sig_id="${f.sigId}"` : "") +
    ` | head ${f.offset + f.limit + 1} | streamstats count as n | where n > ${f.offset}` +
    " | eval raw=substr(_raw, 1, 4000), msg=substr(msg, 1, 600)" +
    " | table _time host log_level component msg raw"
  );
}

const num = (v: unknown): number | null => {
  const n =
    typeof v === "number"
      ? v
      : typeof v === "string" && v.trim()
        ? Number(v)
        : NaN;
  return Number.isFinite(n) ? n : null;
};
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const list = (v: unknown): string[] =>
  Array.isArray(v)
    ? v.filter((x): x is string => typeof x === "string")
    : typeof v === "string"
      ? [v]
      : [];
const time = (v: unknown): Date | null => {
  const n = num(v);
  if (n !== null) return new Date(n * 1000);
  const d = typeof v === "string" ? new Date(v) : null;
  return d && !Number.isNaN(d.getTime()) ? d : null;
};

export interface Pattern {
  id: string;
  level: string;
  component: string;
  pattern: string;
  example: string;
  count: number;
  last24h: number;
  days: number;
  first: Date | null;
  last: Date | null;
  hosts: string[];
}

export function parsePatterns(rows: Array<Record<string, unknown>>): Pattern[] {
  return rows.flatMap((r) => {
    const id = str(r.sig_id);
    if (!isSigId(id)) return [];
    return [
      {
        id,
        level: str(r.log_level) || "WARN",
        component: str(r.component) || "unknown",
        pattern: str(r.sig),
        example: str(r.example).slice(0, 600),
        count: num(r.count) ?? 0,
        last24h: num(r.last24h) ?? 0,
        days: num(r.days) ?? 0,
        first: time(r.first),
        last: time(r.last),
        hosts: list(r.host_list).slice(0, 10),
      },
    ];
  });
}

export interface ChartPoint {
  start: Date;
  counts: Record<string, number>;
}

export function parseChart(rows: Array<Record<string, unknown>>): ChartPoint[] {
  return rows.flatMap((r) => {
    const start = time(r._time);
    if (!start) return [];
    const counts: Record<string, number> = {};
    for (const l of LEVELS) counts[l] = num(r[l]) ?? 0;
    return [{ start, counts }];
  });
}

export interface Line {
  time: Date | null;
  host: string;
  level: string;
  component: string;
  message: string;
  raw: string;
}

export function parseLines(rows: Array<Record<string, unknown>>): Line[] {
  return rows.map((r) => ({
    time: time(r._time),
    host: str(r.host),
    level: str(r.log_level),
    component: str(r.component),
    message: str(r.msg),
    raw: str(r.raw),
  }));
}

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

export async function readPatterns(
  t: SplunkTarget,
  earliest: string,
  latest = "now",
): Promise<Result<Pattern[]>> {
  const r = rows(await search(t, patternsSpl(), earliest, latest));
  return r.ok ? { ok: true, value: parsePatterns(r.value) } : r;
}

export async function readChart(
  t: SplunkTarget,
  earliest: string,
  span: string,
): Promise<Result<ChartPoint[]>> {
  const r = rows(await search(t, chartSpl(span), earliest));
  return r.ok ? { ok: true, value: parseChart(r.value) } : r;
}

export async function readLines(
  t: SplunkTarget,
  earliest: string,
  f: LineFilter,
): Promise<Result<Line[]>> {
  const r = rows(await search(t, linesSpl(f), earliest));
  return r.ok ? { ok: true, value: parseLines(r.value) } : r;
}
