// Events per hour, kept. Every read of an index's volume returns the last eight days hour by hour; this stores all of it, so
// the hours when OpsX or its connection was off are filled in by the next read. What stays empty was never measured, and
// the reason is said; an hour Splunk answered for with no events is a real zero.
import { query } from "../db";

const H = 3_600_000;
export const KEEP_DAYS = 35;
/** Earlier days at the same hour needed before there is a normal (the check's own rule, checks.ts VOLUME.minDays). */
const MIN_DAYS = 3;

/** Pure: the whole span Splunk answered for. Hours it returned no row for are zero, but nothing is claimed before its first row. */
export function measuredHours(rows: Array<{ start: Date; count: number }>, now: Date): Array<{ start: Date; count: number }> {
  const got = new Map(rows.map((r) => [Math.floor(r.start.getTime() / H) * H, r.count]));
  if (!got.size) return [];
  const last = Math.floor(now.getTime() / H) * H - H;
  const out: Array<{ start: Date; count: number }> = [];
  for (let t = Math.min(...got.keys()); t <= last; t += H) out.push({ start: new Date(t), count: got.get(t) ?? 0 });
  return out;
}

export async function storeHours(connectionId: string, index: string, rows: Array<{ start: Date; count: number }>, now: Date): Promise<void> {
  const h = measuredHours(rows, now);
  if (!h.length) return;
  // Late events raise an hour's count; data Splunk has aged out since must not lower it.
  await query(
    `INSERT INTO volume_hours (connection_id, index_name, hour, events) SELECT $1, $2, x.hour, x.events FROM unnest($3::timestamptz[], $4::bigint[]) AS x(hour, events)
     ON CONFLICT (connection_id, index_name, hour) DO UPDATE SET events = EXCLUDED.events WHERE EXCLUDED.events > volume_hours.events`,
    [connectionId, index, h.map((x) => x.start.toISOString()), h.map((x) => x.count)],
  );
}

export interface VolumePoint {
  at: string;
  /** null = not measured; `why` says why. 0 = measured, no events. */
  count: number | null;
  normal: number | null;
  /** Measured later, when OpsX read again. */
  backfilled: boolean;
  why: string | null;
}
export interface VolumeFacts {
  hours: Map<number, { events: number; measured_at: Date }>;
  /** Hours in which the worker ran at all, and in which this check ran but got no answer. */
  worker: Set<number>;
  failed: Map<number, string>;
  /** The worker's own record starts here (it is kept for 7 days). */
  workerSince: number | null;
}
const WHY = { off: "OpsX wasn't running", failed: "Splunk didn't answer", none: "Not measured" } as const;

/** Pure: one point per whole hour of the window, with its normal (the median of the same hour on the earlier days). */
export function volumeSeries(f: VolumeFacts, span: number, now: Date): VolumePoint[] {
  const end = Math.floor(now.getTime() / H) * H;
  return Array.from({ length: span }, (_, i) => {
    const t = end - (span - i) * H;
    const x = f.hours.get(t);
    const before = [1, 2, 3, 4, 5, 6, 7].map((d) => f.hours.get(t - d * 24 * H)?.events).filter((v): v is number => v !== undefined).sort((a, b) => a - b);
    const mid = before.length >> 1;
    const normal = before.length < MIN_DAYS ? null : before.length % 2 ? before[mid]! : (before[mid - 1]! + before[mid]!) / 2;
    // A check at 14:05 measures 13:00–14:00, so the hour after decides whether anyone looked.
    const looked = f.worker.has(t + H);
    const why = x ? null : f.failed.has(t + H) ? WHY.failed : !looked && f.workerSince !== null && t + H >= f.workerSince ? WHY.off : WHY.none;
    return { at: new Date(t).toISOString(), count: x?.events ?? null, normal, backfilled: !!x && x.measured_at.getTime() > t + 3 * H, why };
  });
}

/** The gaps of a series in words: how many hours, and why. */
export function gapsOf(points: Array<{ why: string | null }>): Array<{ why: string; hours: number }> {
  const n = new Map<string, number>();
  for (const p of points) if (p.why) n.set(p.why, (n.get(p.why) ?? 0) + 1);
  return [...n].map(([why, hours]) => ({ why, hours })).sort((a, b) => b.hours - a.hours);
}

/** The stored facts of several checks at once. `items`: check id → its Splunk connection and index. */
export async function volumeFacts(items: Array<{ id: string; connection: string; index: string }>, span: number): Promise<Map<string, VolumeFacts>> {
  const back = span + 8 * 24;
  const [hours, worker, since, failed] = await Promise.all([
    query<{ connection_id: string; index_name: string; hour: Date; events: string; measured_at: Date }>(
      `SELECT v.connection_id, v.index_name, v.hour, v.events, v.measured_at FROM volume_hours v JOIN (SELECT DISTINCT * FROM unnest($1::uuid[], $2::text[]) AS i(c, n)) i ON i.c = v.connection_id AND i.n = v.index_name
       WHERE v.hour > NOW() - make_interval(hours => $3)`, [items.map((i) => i.connection), items.map((i) => i.index), back]),
    query<{ h: Date }>("SELECT DISTINCT date_trunc('hour', started_at) AS h FROM worker_cycles WHERE started_at > NOW() - make_interval(hours => $1)", [span + 2]),
    query<{ at: Date | null }>("SELECT date_trunc('hour', min(started_at)) AS at FROM worker_cycles"),
    query<{ id: string; h: Date; why: string }>(
      `SELECT baseline_item_id AS id, date_trunc('hour', evaluated_at) AS h, max(explanation) AS why FROM assurance_results
       WHERE baseline_item_id = ANY($1) AND evidence = 'integration_failed' AND evaluated_at > NOW() - make_interval(hours => $2) GROUP BY 1, 2`, [items.map((i) => i.id), span + 2]),
  ]);
  const ran = new Set(worker.map((w) => w.h.getTime()));
  return new Map(items.map((i) => [i.id, {
    hours: new Map(hours.filter((h) => h.connection_id === i.connection && h.index_name === i.index).map((h) => [h.hour.getTime(), { events: Number(h.events), measured_at: h.measured_at }])),
    worker: ran,
    failed: new Map(failed.filter((x) => x.id === i.id).map((x) => [x.h.getTime(), x.why])),
    workerSince: since[0]?.at?.getTime() ?? null,
  }]));
}
