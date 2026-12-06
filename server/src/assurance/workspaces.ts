// Rules behind the monitoring workspaces. Pure, tested. Every estimate says when it has too little data to speak.

const MIN_DAYS = 7;
const HIGH_RATIO = 1.5;
const LOW_RATIO = 0.5;

export type Signal = "learning" | "normal" | "high" | "low";

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

// Compares a day's expected total with the median of finished days. The median keeps one huge day from moving "normal".
export function ingestionSignal(
  finishedDays: number[],
  projected: number | null,
): { signal: Signal; normal: number | null; needDays: number } {
  const needDays = Math.max(0, MIN_DAYS - finishedDays.length);
  if (needDays || projected === null)
    return { signal: "learning", normal: null, needDays };
  const normal = median(finishedDays);
  if (!normal) return { signal: "learning", normal: null, needDays: 0 };
  const ratio = projected / normal;
  return {
    signal: ratio > HIGH_RATIO ? "high" : ratio < LOW_RATIO ? "low" : "normal",
    normal,
    needDays: 0,
  };
}

// Where a day ends at its current pace. Needs 4 hours of the day. Confidence stays low until most of the day is measured.
export function dayProjection(
  usedMib: number | null,
  hoursElapsed: number,
): { value: number; confidence: "low" | "medium" } | null {
  if (usedMib === null || hoursElapsed < 4 || hoursElapsed > 24) return null;
  return {
    value: (usedMib / hoursElapsed) * 24,
    confidence: hoursElapsed < 12 ? "low" : "medium",
  };
}

export const bucketMinutes = (hours: number) =>
  hours <= 6 ? 30 : hours <= 24 ? 60 : 360;

export type CellState =
  | "reporting"
  | "lost"
  | "cannot_evaluate"
  | "no_check"
  | "waiting_approval"
  | "host_check"
  | "learning"
  | "seen";

// One host and log type. Unknown never reads as reporting. An event-driven log type is judged by its own check, so a
// quiet one stays Reporting and is marked as allowed to be quiet. Without any expectation: the only log type of a host
// is watched by the host check; a pair still learning has no proposal yet; anything else is seen, not expected.
export function matrixCell(c: {
  status: string | null;
  condition: string | null;
  stale: boolean;
  pattern?: string | null;
  hostTypes?: number | null;
}): CellState {
  if (!c.status)
    return c.hostTypes === 1 ? "host_check" : c.pattern === "learning" ? "learning" : "seen";
  if (c.status === "proposed") return "waiting_approval";
  if (!c.condition) return "no_check";
  if (c.stale || c.condition === "unknown") return "cannot_evaluate";
  return c.condition === "healthy" ? "reporting" : "lost";
}

// Periods OpsX itself wasn't checking, from when its worker ran. Nothing was evaluated then, so nothing can be claimed.
export function workerGaps(
  starts: Array<Date | string>,
  from: Date,
  to: Date,
  minMinutes = 15,
): Array<{ from: string; to: string; minutes: number }> {
  const times = [
    from.getTime(),
    ...starts.map((s) => new Date(s).getTime()).sort((a, b) => a - b),
    to.getTime(),
  ];
  const gaps = [];
  for (let i = 1; i < times.length; i++) {
    const minutes = Math.round((times[i]! - times[i - 1]!) / 60_000);
    if (minutes >= minMinutes)
      gaps.push({
        from: new Date(times[i - 1]!).toISOString(),
        to: new Date(times[i]!).toISOString(),
        minutes,
      });
  }
  return gaps;
}

export const RECOVERY_WINDOW_MINUTES = 120;

type Run = { from: string; to: string | null; minutes: number; kind: "failed" | "unknown"; worst: string };

// Runs of results that weren't healthy, in time order. A run still going has no end. Unknown runs stay apart from
// failures: they mean OpsX couldn't tell, not that the source stopped.
export function interruptions(
  results: Array<{ at: string | Date; condition: string }>,
  now = new Date(),
): Run[] {
  const out: Run[] = [];
  let run: { from: Date; kind: "failed" | "unknown"; worst: string } | null = null;
  const close = (end: Date | null) => {
    if (!run) return;
    const stop = end ?? now;
    out.push({
      from: run.from.toISOString(),
      to: end ? end.toISOString() : null,
      minutes: Math.max(0, Math.round((stop.getTime() - run.from.getTime()) / 60_000)),
      kind: run.kind,
      worst: run.worst,
    });
    run = null;
  };
  for (const r of results) {
    const at = new Date(r.at);
    const kind = r.condition === "healthy" ? null : r.condition === "unknown" ? "unknown" : "failed";
    if (run && kind !== run.kind) close(at);
    if (kind && !run) run = { from: at, kind, worst: r.condition };
    if (run && r.condition === "broken") run.worst = "broken";
  }
  close(null);
  return out;
}
