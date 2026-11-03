// Assurance KPIs for one period (a month), from OpsX's own records only. Pure — no I/O, tested.
// MTTD: a reporting alarm's problem start (the source's last event) → the alarm opened.
// MTTA: a situation opened → a person acknowledged it. MTTR: a situation opened → verified recovery.
// Blind time: source-minutes with no data (problem start → recovery, clipped to the period).
// Visibility: 1 − blind ÷ watched source-minutes. Targets as agreed on 2026-11-03.

export interface KpiAlarm {
  subject: string;
  sensitivity: string | null;
  limitMinutes: number;
  problemStartedAt: Date | null;
  openedAt: Date;
  closedAt: Date | null;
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
  const { from, to, now, alarms, situations, watched } = input;
  const end = new Date(Math.min(to.getTime(), now.getTime()));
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
  // Blind time: each alarm's problem start (or opening) → recovery, clipped to the period.
  const blindBy = new Map<string, number>();
  for (const a of alarms) {
    const start = a.problemStartedAt ?? a.openedAt;
    const stop = a.closedAt ?? end;
    const m = overlap(start, stop, from, end);
    if (m > 0) blindBy.set(a.subject, (blindBy.get(a.subject) ?? 0) + m);
  }
  const blind = [...blindBy.values()].reduce((n, v) => n + v, 0);
  const watchedMinutes = watched.reduce(
    (n, w) => n + overlap(w.from, w.to ?? end, from, end),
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
      worst: [...blindBy.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5)
        .map(([subject, m]) => ({ subject, minutes: Math.round(m) })),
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
