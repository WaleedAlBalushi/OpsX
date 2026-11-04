// Assurance KPIs for one period (a month), from OpsX's own records only. Pure — no I/O, tested.
// MTTD: a reporting alarm's problem start (the source's last event) → the alarm opened.
// MTTA: a situation opened → a person acknowledged it. MTTR: a situation opened → verified recovery.
// Blind time: minutes a monitored source had no data (problem start → recovery, clipped to the period), counted once
// per source: a host is the unit; an index or log-type alarm counts only where no host check covers that index, and
// overlapping alarms of one source are merged. Split into missing (no data even now), delayed (it arrived later) and
// not checked yet (OpsX re-checks Splunk after recovery). Visibility: 1 − blind ÷ watched source-minutes, same units.
// Partial security visibility (2026-11-04): minutes a host kept reporting while an approved log type was missing,
// counted once per host however many log types were missing, and never in a minute the host was already counted
// as fully blind. Kept apart from blind time: a missing log type is not complete blindness.
// Targets as agreed on 2026-11-03.

export interface KpiAlarm {
  kind: string;
  subject: string;
  sensitivity: string | null;
  limitMinutes: number;
  problemStartedAt: Date | null;
  openedAt: Date;
  closedAt: Date | null;
  // After recovery OpsX searches Splunk again for the blind period, minute by minute (null = not re-checked yet):
  // minutes still without data, and minutes whose data Splunk indexed late. On-time minutes were not blind.
  missingMinutes: number | null;
  lateMinutes?: number | null;
}
export interface KpiSituation {
  openedAt: Date;
  closedAt: Date | null;
  acknowledgedAt: Date | null;
  closedBy: string | null;
  mergedInto: string | null;
  // A Critical or High source, or a Splunk server / access problem: acknowledged within 15 min.
  urgent: boolean;
}
export interface KpiWatched {
  kind: string;
  subject: string;
  // When this version of a reporting check was watched (approved → superseded or now).
  from: Date;
  to: Date | null;
}

export const MTTA_TARGET_MIN = { urgent: 15, other: 60 };
// One check after the limit: Critical and High are checked every minute, the others every 5 min.
const checkMinutes = (sensitivity: string | null) =>
  sensitivity === "critical" || sensitivity === "high" ? 1 : 5;

const minutes = (a: Date, b: Date) => (b.getTime() - a.getTime()) / 60_000;
const round1 = (n: number) => Math.round(n * 10) / 10;

export function stats(values: number[]): {
  count: number;
  avg: number | null;
  p90: number | null;
} {
  if (!values.length) return { count: 0, avg: null, p90: null };
  const sorted = [...values].sort((a, b) => a - b);
  return {
    count: values.length,
    avg: round1(values.reduce((n, v) => n + v, 0) / values.length),
    p90: round1(
      sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.9) - 1)],
    ),
  };
}

// The monitored source an alarm or check belongs to, or null when a host check already covers its index.
export function unitOf(
  kind: string,
  subject: string,
  hostIndexes: Set<string>,
): string | null {
  const at = subject.indexOf("/");
  const index = at === -1 ? subject : subject.slice(0, at);
  if (kind === "telemetry_host")
    return `host:${subject.slice(at + 1).toLowerCase()}`;
  // Partial visibility, counted on its own (partialOf).
  if (kind === "telemetry_logtype") return null;
  return hostIndexes.has(index) ? null : `index:${index}`;
}

// The host a log-type alarm belongs to (same unit key as a host check).
const logTypeHost = (subject: string) => {
  const value = subject.slice(subject.indexOf("/") + 1);
  const bar = value.indexOf("|");
  return `host:${(bar === -1 ? value : value.slice(0, bar)).toLowerCase()}`;
};

// Total length of the union of intervals (ms), clipped to [from, to].
function unionMinutes(
  spans: Array<[number, number]>,
  from: number,
  to: number,
) {
  const s = spans
    .map(([a, b]) => [Math.max(a, from), Math.min(b, to)] as [number, number])
    .filter(([a, b]) => b > a)
    .sort((x, y) => x[0] - y[0]);
  let total = 0;
  let cur: [number, number] | null = null;
  for (const sp of s) {
    if (cur && sp[0] <= cur[1]) cur[1] = Math.max(cur[1], sp[1]);
    else {
      if (cur) total += cur[1] - cur[0];
      cur = [...sp];
    }
  }
  if (cur) total += cur[1] - cur[0];
  return total / 60_000;
}

const overlap = (a: Date, b: Date, from: Date, to: Date) =>
  Math.max(
    0,
    Math.min(b.getTime(), to.getTime()) - Math.max(a.getTime(), from.getTime()),
  ) / 60_000;

export function computeKpis(input: {
  from: Date;
  to: Date;
  now: Date;
  alarms: KpiAlarm[];
  situations: KpiSituation[];
  watched: KpiWatched[];
}) {
  const { from, to, now, situations, watched } = input;
  const end = new Date(Math.min(to.getTime(), now.getTime()));
  const hostIndexes = new Set(
    watched
      .filter((w) => w.kind === "telemetry_host")
      .map((w) => w.subject.slice(0, w.subject.indexOf("/"))),
  );
  // Only alarms of counted units: one problem is one source, not host + log type + index.
  const alarms = input.alarms
    .map((a) => ({ ...a, unit: unitOf(a.kind, a.subject, hostIndexes) }))
    .filter((a) => a.unit !== null);
  // MTTD: alarms opened in the period with a known problem start.
  const detected = alarms.filter(
    (a) => a.problemStartedAt && a.openedAt >= from && a.openedAt < to,
  );
  const mttdValues = detected.map((a) =>
    minutes(a.problemStartedAt!, a.openedAt),
  );
  const mttdMet = detected.filter(
    (a) =>
      minutes(a.problemStartedAt!, a.openedAt) <=
      a.limitMinutes + checkMinutes(a.sensitivity),
  ).length;
  const byLevel: Record<string, ReturnType<typeof stats>> = {};
  for (const level of ["critical", "high", "standard", "low"]) {
    const v = detected
      .filter((a) => a.sensitivity === level)
      .map((a) => minutes(a.problemStartedAt!, a.openedAt));
    if (v.length) byLevel[level] = stats(v);
  }
  // Situations opened in the period.
  const opened = situations.filter(
    (s) => s.openedAt >= from && s.openedAt < to && !s.mergedInto,
  );
  const acked = opened.filter((s) => s.acknowledgedAt);
  const mttaMet = acked.filter(
    (s) =>
      minutes(s.openedAt, s.acknowledgedAt!) <=
      (s.urgent ? MTTA_TARGET_MIN.urgent : MTTA_TARGET_MIN.other),
  ).length;
  const recovered = opened.filter(
    (s) => s.closedAt && s.closedBy === "verified",
  );
  // Blind time per unit: merged intervals, then split into missing / delayed / not checked yet.
  const units = new Map<string, typeof alarms>();
  for (const a of alarms)
    units.set(a.unit!, [...(units.get(a.unit!) ?? []), a]);
  const blindBy: Array<{
    unit: string;
    minutes: number;
    missing: number;
    unchecked: number;
  }> = [];
  for (const [unit, list] of units) {
    const span = (a: (typeof list)[number]): [number, number] => [
      (a.problemStartedAt ?? a.openedAt).getTime(),
      (a.closedAt ?? end).getTime(),
    ];
    const union = unionMinutes(list.map(span), from.getTime(), end.getTime());
    if (union <= 0) continue;
    let missing = 0;
    let late = 0;
    let unchecked = 0;
    for (const a of list) {
      const [x, y] = span(a);
      const inside = unionMinutes([[x, y]], from.getTime(), end.getTime());
      if (a.missingMinutes === null) {
        unchecked += inside;
        continue;
      }
      // The part of this alarm's re-checked minutes that falls in the period, in proportion.
      const share = y > x ? inside / ((y - x) / 60_000) : 0;
      missing += a.missingMinutes * share;
      late += (a.lateMinutes ?? 0) * share;
    }
    // Re-checked alarms count only their lost and late minutes; not re-checked ones count their whole span.
    const total = Math.min(union, missing + late + unchecked);
    if (total <= 0) continue;
    missing = Math.min(total, missing);
    unchecked = Math.min(total - missing, unchecked);
    blindBy.push({ unit, minutes: total, missing, unchecked });
  }
  const blind = blindBy.reduce((n, b) => n + b.minutes, 0);
  // Partial visibility per host: log-type alarm minutes outside the host's own full-blind minutes.
  const span = (a: KpiAlarm): [number, number] => [
    (a.problemStartedAt ?? a.openedAt).getTime(),
    (a.closedAt ?? end).getTime(),
  ];
  const logAlarms = input.alarms.filter((a) => a.kind === "telemetry_logtype");
  const partialHosts = new Map<string, KpiAlarm[]>();
  for (const a of logAlarms) {
    const h = logTypeHost(a.subject);
    partialHosts.set(h, [...(partialHosts.get(h) ?? []), a]);
  }
  const partialBy: Array<{
    unit: string;
    minutes: number;
    missing: number;
    unchecked: number;
  }> = [];
  for (const [unit, list] of partialHosts) {
    const full = (units.get(unit) ?? []).map(span);
    const f = from.getTime();
    const e = end.getTime();
    const total =
      unionMinutes([...list.map(span), ...full], f, e) -
      unionMinutes(full, f, e);
    if (total <= 0) continue;
    let missing = 0;
    let late = 0;
    let unchecked = 0;
    for (const a of list) {
      const [x, y] = span(a);
      const inside = unionMinutes([[x, y]], f, e);
      if (a.missingMinutes === null) {
        unchecked += inside;
        continue;
      }
      const share = y > x ? inside / ((y - x) / 60_000) : 0;
      missing += a.missingMinutes * share;
      late += (a.lateMinutes ?? 0) * share;
    }
    const minutesLost = Math.min(total, missing + late + unchecked);
    if (minutesLost <= 0) continue;
    const m = Math.min(minutesLost, missing);
    partialBy.push({
      unit,
      minutes: minutesLost,
      missing: m,
      unchecked: Math.min(minutesLost - m, unchecked),
    });
  }
  const partial = partialBy.reduce((n, b) => n + b.minutes, 0);
  const partialMissing = partialBy.reduce((n, b) => n + b.missing, 0);
  const partialUnchecked = partialBy.reduce((n, b) => n + b.unchecked, 0);
  const missing = blindBy.reduce((n, b) => n + b.missing, 0);
  const unchecked = blindBy.reduce((n, b) => n + b.unchecked, 0);
  // Watched source-minutes in the same units, merged across versions of a check.
  const watchedBy = new Map<string, Array<[number, number]>>();
  for (const w of watched) {
    const unit = unitOf(w.kind, w.subject, hostIndexes);
    if (!unit) continue;
    watchedBy.set(unit, [
      ...(watchedBy.get(unit) ?? []),
      [w.from.getTime(), (w.to ?? end).getTime()],
    ]);
  }
  const watchedMinutes = [...watchedBy.values()].reduce(
    (n, spans) => n + unionMinutes(spans, from.getTime(), end.getTime()),
    0,
  );
  return {
    period: {
      from: from.toISOString(),
      to: to.toISOString(),
      complete: now >= to,
    },
    mttd: { ...stats(mttdValues), met: mttdMet, byLevel },
    mtta: {
      ...stats(acked.map((s) => minutes(s.openedAt, s.acknowledgedAt!))),
      met: mttaMet,
      notAcknowledged: opened.length - acked.length,
    },
    mttr: stats(recovered.map((s) => minutes(s.openedAt, s.closedAt!))),
    blind: {
      sourceMinutes: Math.round(blind),
      // Data that never arrived (lost), arrived later (delayed: detections were blind at the time), not re-checked yet.
      missingMinutes: Math.round(missing),
      delayedMinutes: Math.round(Math.max(0, blind - missing - unchecked)),
      uncheckedMinutes: Math.round(unchecked),
      sources: blindBy.length,
      worst: blindBy
        .sort((a, b) => b.minutes - a.minutes)
        .slice(0, 5)
        .map((b) => ({
          subject: b.unit
            .replace(/^host:/, "host ")
            .replace(/^index:/, "index "),
          minutes: Math.round(b.minutes),
          missing: Math.round(b.missing),
        })),
    },
    partial: {
      hostMinutes: Math.round(partial),
      missingMinutes: Math.round(partialMissing),
      delayedMinutes: Math.round(
        Math.max(0, partial - partialMissing - partialUnchecked),
      ),
      uncheckedMinutes: Math.round(partialUnchecked),
      hosts: partialBy.length,
      worst: partialBy
        .sort((a, b) => b.minutes - a.minutes)
        .slice(0, 5)
        .map((b) => ({
          subject: b.unit.replace(/^host:/, "host "),
          minutes: Math.round(b.minutes),
          missing: Math.round(b.missing),
        })),
    },
    visibility: {
      percent:
        watchedMinutes > 0
          ? round1(Math.max(0, (1 - blind / watchedMinutes) * 100))
          : null,
      watchedSourceMinutes: Math.round(watchedMinutes),
    },
    closings: {
      opened: opened.length,
      verified: opened.filter((s) => s.closedBy === "verified").length,
      notVerified: opened.filter(
        (s) => s.closedAt && s.closedBy && s.closedBy !== "verified",
      ).length,
      stillOpen: opened.filter((s) => !s.closedAt).length,
    },
  };
}

export type Kpis = ReturnType<typeof computeKpis>;

// "2026-11" → the month's first instant and the next month's, in UTC.
export function monthRange(month: string): { from: Date; to: Date } | null {
  const m = /^(\d{4})-(\d{2})$/.exec(month);
  if (!m || +m[2] < 1 || +m[2] > 12) return null;
  return {
    from: new Date(Date.UTC(+m[1], +m[2] - 1, 1)),
    to: new Date(Date.UTC(+m[1], +m[2], 1)),
  };
}
