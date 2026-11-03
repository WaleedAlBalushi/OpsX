// Log delivery verification: "did we receive X between T1 and T2?" Pure — no I/O, tested.
// Splunk answers events per time bucket; OpsX finds the gaps against the source's own rhythm, says honestly what
// is older than the index keeps, and fingerprints the answer (SHA-256) so the exported proof cannot change unseen.

import { createHash } from "crypto";

export const MAX_WINDOW_DAYS = 31;

// Finer buckets for short windows; the gap resolution is one bucket.
export function bucketMinutes(fromMs: number, toMs: number): number {
  const hours = (toMs - fromMs) / 3_600_000;
  return hours <= 24 ? 1 : hours <= 7 * 24 ? 5 : 15;
}

export interface Gap {
  from: string;
  to: string;
  minutes: number;
}

// A gap is a run of empty buckets at least as long as the source's Late threshold (2 × its usual gap, at least
// 5 min) and at least two buckets. Buckets before `dataFrom` (older than the index keeps) are not gaps: unknown.
export function findGaps(input: {
  buckets: Array<{ start: Date; count: number }>;
  fromMs: number;
  toMs: number;
  stepMinutes: number;
  typicalGapSeconds: number | null;
  dataFromMs?: number | null;
}): { gaps: Gap[]; gapMinutes: number; minGapMinutes: number } {
  const step = input.stepMinutes * 60_000;
  const minGap = Math.max(
    2 * input.stepMinutes,
    input.typicalGapSeconds === null
      ? 5
      : Math.max(5, Math.ceil((input.typicalGapSeconds * 2) / 60)),
  );
  const seen = new Set(
    input.buckets
      .filter((b) => b.count > 0)
      .map((b) => Math.floor(b.start.getTime() / step) * step),
  );
  const start = Math.max(
    Math.floor(input.fromMs / step) * step,
    input.dataFromMs ? Math.ceil(input.dataFromMs / step) * step : -Infinity,
  );
  const gaps: Gap[] = [];
  let runStart: number | null = null;
  const close = (end: number) => {
    if (runStart === null) return;
    const minutes = Math.round((end - runStart) / 60_000);
    if (minutes >= minGap)
      gaps.push({
        from: new Date(runStart).toISOString(),
        to: new Date(end).toISOString(),
        minutes,
      });
    runStart = null;
  };
  for (let t = start; t < input.toMs; t += step) {
    if (seen.has(t)) close(t);
    else if (runStart === null) runStart = t;
  }
  close(Math.min(input.toMs, Math.ceil(input.toMs / step) * step));
  return {
    gaps,
    gapMinutes: gaps.reduce((n, g) => n + g.minutes, 0),
    minGapMinutes: minGap,
  };
}

// What the index still keeps: the later of "now − retention" and its oldest event. Before that, the answer is
// "not available", never "no events".
export function keptFrom(input: {
  nowMs: number;
  retentionDays: number | null;
  oldestEvent: string | null;
}): number | null {
  const byRetention =
    input.retentionDays !== null
      ? input.nowMs - input.retentionDays * 86_400_000
      : null;
  const oldest = input.oldestEvent ? Date.parse(input.oldestEvent) : null;
  const all = [byRetention, oldest].filter(
    (v): v is number => v !== null && Number.isFinite(v),
  );
  return all.length ? Math.max(...all) : null;
}

// Stable JSON (sorted keys) so the same answer always gives the same fingerprint.
export function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object")
    return `{${Object.keys(v)
      .sort()
      .map(
        (k) =>
          `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`,
      )
      .join(",")}}`;
  return JSON.stringify(v ?? null);
}

export const fingerprint = (v: unknown) =>
  createHash("sha256").update(canonical(v)).digest("hex");

// The answer in one sentence, as a customer would read it.
export function verdict(input: {
  what: string;
  events: number;
  gaps: Gap[];
  notKeptBefore: string | null;
  windowText: string;
}): string {
  const parts: string[] = [];
  if (input.events === 0)
    parts.push(
      `No events from ${input.what} were received ${input.windowText}.`,
    );
  else
    parts.push(
      `Yes: ${input.events.toLocaleString("en-US")} events from ${input.what} were received ${input.windowText}` +
        (input.gaps.length
          ? `, with ${input.gaps.length} gap(s) longer than its usual rhythm (longest ${Math.max(...input.gaps.map((g) => g.minutes))} min).`
          : ", with no gap longer than its usual rhythm."),
    );
  if (input.notKeptBefore)
    parts.push(
      `Data before ${input.notKeptBefore} is no longer kept by the index, so that part cannot be verified.`,
    );
  return parts.join(" ");
}
