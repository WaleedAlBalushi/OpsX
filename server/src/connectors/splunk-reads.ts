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
}

export const INDEX_ACTIVITY_SPL =
  "| tstats count where index=* by index _time span=1m" +
  " | sort 0 index _time" +
  " | streamstats current=f last(_time) as prev by index" +
  " | eval gap=_time-prev" +
  " | stats sum(count) as events max(_time) as last_bucket max(gap) as max_gap_s dc(_time) as active_minutes by index";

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
    }));
}

export async function readIndexActivity(
  t: SplunkTarget,
): Promise<Result<IndexActivity[]>> {
  const r = rowsOf(await search(t, INDEX_ACTIVITY_SPL, "-24h"));
  return r.ok ? { ok: true, value: parseIndexActivity(r.value) } : r;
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

// --- Splunk's own licence usage log (independent second measurement) ------------------------

export function nativeUsageSpl(index: string): string {
  return `search index=_internal source=*license_usage.log* type=Usage idx="${index}" | stats sum(b) as bytes`;
}

// MiB indexed into `index` between `from` and `to` according to this Splunk's licence usage log.
export async function readNativeUsageMib(
  t: SplunkTarget,
  index: string,
  from: Date,
  to: Date,
): Promise<Result<number>> {
  if (!isIndexName(index))
    return { ok: false, kind: "bad_response", detail: "Invalid index name." };
  const r = rowsOf(
    await search(
      t,
      nativeUsageSpl(index),
      String(Math.floor(from.getTime() / 1000)),
      String(Math.ceil(to.getTime() / 1000)),
    ),
  );
  if (!r.ok) return r;
  const bytes = num(r.value[0]?.bytes) ?? 0;
  return { ok: true, value: bytes / 1024 / 1024 };
}

// --- Latest event in an index (silence check) ------------------------------------------------

export async function readLastEvent(
  t: SplunkTarget,
  index: string,
): Promise<Result<Date | null>> {
  if (!isIndexName(index))
    return { ok: false, kind: "bad_response", detail: "Invalid index name." };
  const r = rowsOf(
    await search(
      t,
      `| tstats max(_time) as last_time where index="${index}"`,
      "-24h",
    ),
  );
  return r.ok ? { ok: true, value: epoch(r.value[0]?.last_time) } : r;
}
