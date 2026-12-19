// Assurance checks: approved expectation + actual evidence → explainable result. Pure — no I/O.

export type Condition = "healthy" | "degraded" | "broken" | "unknown";
export type Evidence =
  | "fresh"
  | "stale"
  | "empty"
  | "integration_failed"
  | "not_configured"
  | "never_observed";

export interface CheckResult {
  condition: Condition;
  evidence: Evidence;
  expected: string;
  actual: string | null;
  explanation: string;
  sourceTime: Date | null;
  detail: Record<string, unknown>;
}

const mib = (n: number) => `${Math.round(n * 100) / 100} MiB`;
const minutes = (ms: number) => Math.floor(ms / 60_000);

// Midnight that starts `now`'s day in an IANA time zone, and that day as YYYY-MM-DD.
export function dayStart(
  now: Date,
  timeZone: string,
): { start: Date; day: string } {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    })
      .formatToParts(now)
      .map((x) => [x.type, Number(x.value)]),
  );
  const wall = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  const offset = wall - Math.floor(now.getTime() / 1000) * 1000;
  const day = `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
  return {
    start: new Date(Date.UTC(p.year, p.month - 1, p.day) - offset),
    day,
  };
}

// --- Daily ingestion vs approved allowance --------------------------------------------------

export const ALLOWANCE = {
  degradedAtPercent: 80,
  brokenAtPercent: 100,
  // Splunk writes its licence usage log about every minute while data arrives.
  staleAfterMinutes: 15,
};

export function evaluateAllowance(input: {
  approvedMib: number;
  timeZone: string;
  // Today's usage from the customer Splunk's licence log, from local midnight to now.
  usage: { mib: number; lastEntry: Date | null } | { error: string };
  now: Date;
}): CheckResult {
  const { approvedMib, timeZone, usage, now } = input;
  const { day } = dayStart(now, timeZone);
  const expected = `≤ ${mib(approvedMib)} per day (${timeZone})`;
  const unknown = (evidence: Evidence, explanation: string): CheckResult => ({
    condition: "unknown",
    evidence,
    expected,
    actual: null,
    explanation,
    sourceTime: "lastEntry" in usage ? usage.lastEntry : null,
    detail: {},
  });
  if ("error" in usage)
    return unknown(
      "integration_failed",
      `Could not read Splunk's licence usage log (${usage.error}), so today's ingestion is not known.`,
    );
  if (!usage.lastEntry)
    return unknown(
      "never_observed",
      `Splunk's licence usage log has no entry yet for ${day}, so today's ingestion is not known.`,
    );
  const age = minutes(now.getTime() - usage.lastEntry.getTime());
  if (age > ALLOWANCE.staleAfterMinutes)
    return unknown(
      "stale",
      `Splunk's licence usage log is ${age} min behind, so today's ingestion is not known.`,
    );

  // Thresholds compare the exact value; the shown percentage is rounded down so it never claims a threshold early.
  const exact = (usage.mib / approvedMib) * 100;
  const percent = Math.floor(exact * 100) / 100;
  const condition: Condition =
    exact >= ALLOWANCE.brokenAtPercent
      ? "broken"
      : exact >= ALLOWANCE.degradedAtPercent
        ? "degraded"
        : "healthy";
  // Verdict first, numbers after: the sentence Slack, reports and the issue list show.
  const verdict =
    condition === "broken"
      ? "Over the allowance"
      : condition === "degraded"
        ? `Near the allowance (${percent}%)`
        : `Within the allowance (${percent}%)`;
  return {
    condition,
    evidence: "fresh",
    expected,
    actual: `${mib(usage.mib)} (${percent}%)`,
    explanation: `${verdict}: ${mib(usage.mib)} of ${mib(approvedMib)} used on ${day} (${timeZone}).`,
    sourceTime: usage.lastEntry,
    detail: { usedMib: usage.mib, approvedMib, percent, day, timeZone },
  };
}

// --- Data keeps arriving --------------------------------------------------------------------

export function evaluateSilence(input: {
  // What is watched, in words, e.g. "opsx_aster" or "host PCERF-L in opsx_aster".
  what: string;
  maxSilenceMinutes: number;
  // From the source's own rhythm: later than this it is Late (Degraded, needs a check), still under its level.
  lateMinutes?: number | null;
  lastEvent: Date | null;
  error?: string;
  now: Date;
}): CheckResult {
  const { what, maxSilenceMinutes, lastEvent, now } = input;
  const expected = `new events from ${what} at least every ${maxSilenceMinutes} min`;
  if (input.error)
    return {
      condition: "unknown",
      evidence: "integration_failed",
      expected,
      actual: null,
      // No subject in this text: one connection failure reads the same for every source it affects.
      explanation: `Could not search the customer's Splunk (${input.error}), so it is not known whether data arrives.`,
      sourceTime: null,
      detail: {},
    };
  if (!lastEvent)
    return {
      condition: "broken",
      evidence: "empty",
      expected,
      actual: "no events in 24 h",
      explanation: `The search worked, but there are no events from ${what} in the last 24 h.`,
      sourceTime: null,
      // At least 24 h of silence (the search window); charted as 1440 min.
      detail: { silentMinutes: 1440, noEventsIn24h: true },
    };
  const silent = Math.max(0, minutes(now.getTime() - lastEvent.getTime()));
  const ok = silent <= maxSilenceMinutes;
  const late = input.lateMinutes ?? null;
  if (ok && late !== null && silent > late)
    return {
      condition: "degraded",
      evidence: "fresh",
      expected,
      actual: `last event ${silent} min ago`,
      explanation: `Late, needs a check: no new events from ${what} for ${silent} min — later than its usual rhythm (${late} min). Not reporting after ${maxSilenceMinutes} min.`,
      sourceTime: lastEvent,
      detail: { silentMinutes: silent, late: true, lateMinutes: late },
    };
  return {
    condition: ok ? "healthy" : "broken",
    evidence: "fresh",
    expected,
    actual: `last event ${silent} min ago`,
    explanation: ok
      ? `Data is arriving: the newest event from ${what} is ${silent} min old (allowed ${maxSilenceMinutes}).`
      : `No new events from ${what} for ${silent} min — more than the ${maxSilenceMinutes} min allowed.`,
    sourceTime: lastEvent,
    detail: { silentMinutes: silent },
  };
}

// --- Splunk's own health report -------------------------------------------------------------
// Splunk's own thresholds decide the colours (disk space, skipped searches, queues, buckets …).

export function evaluateHealth(input: {
  server: string;
  report: {
    features: Array<{ name: string; health: string; reasons: string[] }>;
  } | null;
  error?: string;
}): CheckResult {
  const { server, report } = input;
  const expected = "every feature green in Splunk's health report";
  const base = {
    expected,
    sourceTime: null,
    detail: {} as Record<string, unknown>,
  };
  if (input.error || !report)
    return {
      ...base,
      condition: "unknown",
      evidence: "integration_failed",
      actual: null,
      explanation: `Could not read ${server}'s health report (${input.error ?? "no answer"}), so Splunk's own health is not known.`,
    };
  if (!report.features.length)
    return {
      ...base,
      condition: "unknown",
      evidence: "empty",
      actual: null,
      explanation: `${server}'s health report lists no features.`,
    };
  const of = (c: string) => report.features.filter((f) => f.health === c);
  const red = of("red");
  const yellow = of("yellow");
  const words = (list: typeof red) =>
    list
      .map((f) => (f.reasons.length ? `${f.name} (${f.reasons[0]})` : f.name))
      .join("; ");
  const condition: Condition = red.length
    ? "broken"
    : yellow.length
      ? "degraded"
      : "healthy";
  return {
    ...base,
    condition,
    evidence: "fresh",
    actual: `${red.length} red, ${yellow.length} yellow of ${report.features.length}`,
    explanation:
      condition === "healthy"
        ? `All ${report.features.length} features of ${server} are green in Splunk's health report.`
        : [
            red.length && `Red on ${server}: ${words(red)}.`,
            yellow.length && `Yellow: ${words(yellow)}.`,
          ]
            .filter(Boolean)
            .join(" "),
    detail: { notGreen: [...red, ...yellow] },
  };
}

// Overall view: a real Broken is never hidden by Unknown parts.
export function overall(conditions: Condition[]): Condition {
  for (const c of ["broken", "degraded", "unknown"] as const)
    if (conditions.includes(c)) return c;
  return conditions.length ? "healthy" : "unknown";
}

// --- Blind spots: data that still arrives, but too little, too late or with the wrong time ----------

export const VOLUME = {
  // Previous days needed at the same hour before a drop can be judged.
  minDays: 3,
  // Below this normal (events per hour) a drop is not meaningful; the silence check still watches.
  minNormal: 30,
};

const hourLabel = (d: Date, timeZone: string) =>
  new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(d);

// Last full hour against the median of the same hour on up to 7 previous days that had any data.
// Degraded below `minPercent` of normal, Broken below half of that.
export function evaluateVolume(input: {
  what: string;
  minPercent: number;
  timeZone: string;
  hours: Array<{ start: Date; count: number }> | { error: string };
  now: Date;
}): CheckResult {
  const { what, minPercent, timeZone, hours, now } = input;
  const expected = `last hour ≥ ${minPercent}% of the normal for that hour (${what})`;
  if ("error" in hours)
    return {
      condition: "unknown",
      evidence: "integration_failed",
      expected,
      actual: null,
      explanation: `Could not search the customer's Splunk (${hours.error}), so the volume is not known.`,
      sourceTime: null,
      detail: {},
    };
  const H = 3_600_000;
  const last = Math.floor(now.getTime() / H) * H - H;
  const at = (t: number) =>
    hours.find((h) => h.start.getTime() === t)?.count ?? 0;
  const dayHad = (t: number) =>
    hours.some((h) => Math.abs(h.start.getTime() - t) < 12 * H && h.count > 0);
  const previous = [1, 2, 3, 4, 5, 6, 7]
    .map((k) => last - k * 24 * H)
    .filter(dayHad)
    .map(at)
    .sort((a, b) => a - b);
  const count = at(last);
  const from = new Date(last);
  const label = `${hourLabel(from, timeZone)}–${hourLabel(new Date(last + H), timeZone)}`;
  if (previous.length < VOLUME.minDays)
    return {
      condition: "unknown",
      evidence: "never_observed",
      expected,
      actual: `${count} events`,
      explanation: `Still learning the normal volume of ${what}: ${previous.length} of ${VOLUME.minDays} previous days with data at this hour.`,
      sourceTime: from,
      detail: { count, days: previous.length },
    };
  const mid = previous.length >> 1;
  const normal =
    previous.length % 2
      ? previous[mid]
      : (previous[mid - 1] + previous[mid]) / 2;
  const base = {
    count,
    normal,
    days: previous.length,
    hourStart: from.toISOString(),
  };
  if (normal < VOLUME.minNormal)
    return {
      condition: "healthy",
      evidence: "fresh",
      expected,
      actual: `${count} events (normal ${Math.round(normal)})`,
      explanation: `${label}: ${count} events. Normal traffic at this hour is too low (${Math.round(normal)}) for a drop to mean anything; the "keeps arriving" check still watches ${what}.`,
      sourceTime: from,
      detail: { ...base, percent: null },
    };
  const percent = Math.floor((count / normal) * 100);
  const condition: Condition =
    percent < minPercent / 2
      ? "broken"
      : percent < minPercent
        ? "degraded"
        : "healthy";
  return {
    condition,
    evidence: "fresh",
    expected,
    actual: `${count} events · ${percent}% of normal`,
    explanation:
      (condition === "healthy"
        ? `Volume within normal: `
        : `Down ${100 - percent}% from normal: `) +
      `${count.toLocaleString("en-US")} events from ${what} ${label}, normal ${Math.round(normal).toLocaleString("en-US")} ` +
      `(median of ${previous.length} days)` +
      (condition === "healthy"
        ? "."
        : `, allowed at least ${minPercent}%. Data still arrives, so part of the feed may be missing.`),
    sourceTime: from,
    detail: { ...base, percent },
  };
}

// Data quality of an index: how late data is indexed (95th percentile), events stamped far in the future or
// more than a day old, and Splunk's own parsing warnings (timestamps, event breaking) for its log types.
export function evaluateQuality(input: {
  what: string;
  maxMinutes: number;
  windowMinutes: number;
  // Parsing warnings in the same window for the index's log types; null = could not be read.
  parsing: { timestamp: number; breaking: number; types: string[] } | null;
  delay:
    | {
        count: number;
        p50Seconds: number | null;
        p95Seconds: number | null;
        future: number;
        old: number;
        lastIndexed: Date | null;
      }
    | { error: string };
}): CheckResult {
  const { what, maxMinutes, windowMinutes, delay, parsing } = input;
  const expected = `indexed within ${maxMinutes} min of the event time, correct timestamps, events parsed cleanly (${what})`;
  if ("error" in delay)
    return {
      condition: "unknown",
      evidence: "integration_failed",
      expected,
      actual: null,
      explanation: `Could not search the customer's Splunk (${delay.error}), so the indexing delay is not known.`,
      sourceTime: null,
      detail: {},
    };
  if (!delay.count)
    return {
      condition: "unknown",
      evidence: "empty",
      expected,
      actual: "nothing indexed",
      explanation: `Nothing from ${what} was indexed in the last ${windowMinutes} min, so the delay cannot be measured. The "keeps arriving" check covers a stop.`,
      sourceTime: null,
      detail: { count: 0 },
    };
  const p95 = Math.max(0, Math.round((delay.p95Seconds ?? 0) / 60));
  const p50 = Math.max(0, Math.round((delay.p50Seconds ?? 0) / 60));
  const futureShare = delay.future / delay.count;
  const oldShare = delay.old / delay.count;
  const pct = (x: number) => `${Math.round(x * 100)}%`;
  const problems: string[] = [];
  if (p95 > maxMinutes)
    problems.push(
      `95% of events arrive within ${p95} min (allowed ${maxMinutes})`,
    );
  if (futureShare >= 0.05)
    problems.push(
      `${pct(futureShare)} of events are stamped more than 5 min in the future — a clock or time-zone setting is wrong`,
    );
  if (oldShare >= 0.05)
    problems.push(
      `${pct(oldShare)} of events are more than a day old when indexed — a backlog, a replay or a wrong time zone`,
    );
  // Parsing warnings matter when they are not a handful: at least 10 and 1% of the events indexed.
  const parseWarnings = parsing ? parsing.timestamp + parsing.breaking : 0;
  if (parsing && parseWarnings >= 10 && parseWarnings >= delay.count * 0.01)
    problems.push(
      `Splunk logged ${parseWarnings} parsing warning(s) for ${parsing.types.join(", ")} ` +
        `(${parsing.timestamp} unreadable timestamp, ${parsing.breaking} event breaking) — fields and times may be wrong`,
    );
  // Broken only when data is extremely late; mis-timed or badly parsed data is there, so Degraded.
  const condition: Condition =
    p95 > 4 * maxMinutes ? "broken" : problems.length ? "degraded" : "healthy";
  return {
    condition,
    evidence: "fresh",
    expected,
    actual: `p95 ${p95} min${delay.future ? ` · ${delay.future} future` : ""}${delay.old ? ` · ${delay.old} > 1 day old` : ""}`,
    explanation:
      condition === "healthy"
        ? `${what} is indexed on time: typical delay ${p50} min, 95% within ${p95} min (allowed ${maxMinutes}), timestamps look right` +
          `${parsing ? (parseWarnings ? `, ${parseWarnings} minor parsing warning(s)` : ", no parsing warnings") : ""} (${delay.count.toLocaleString("en-US")} events, last ${windowMinutes} min).`
        : `${what}: ${problems.join("; ")}. Detections and searches by time can miss these events.`,
    sourceTime: delay.lastIndexed,
    detail: {
      count: delay.count,
      p50Minutes: p50,
      p95Minutes: p95,
      future: delay.future,
      old: delay.old,
      parsing: parsing
        ? { timestamp: parsing.timestamp, breaking: parsing.breaking }
        : null,
    },
  };
}

// A forwarder that held a connection to the customer's Splunk must keep doing so.
export function evaluateForwarder(input: {
  name: string;
  maxMinutes: number;
  seen: Date | null;
  readAt: Date | null;
  error?: string;
  now: Date;
}): CheckResult {
  const { name, maxMinutes, seen, readAt, now } = input;
  const expected = `forwarder ${name} connected within the last ${maxMinutes} min`;
  if (input.error)
    return {
      condition: "unknown",
      evidence: "integration_failed",
      expected,
      actual: null,
      explanation: `Could not read Splunk's connection metrics (${input.error}), so it is not known whether ${name} is connected.`,
      sourceTime: null,
      detail: {},
    };
  if (!readAt || now.getTime() - readAt.getTime() > 15 * 60_000)
    return {
      condition: "unknown",
      evidence: "stale",
      expected,
      actual: null,
      explanation: `Splunk's connection metrics were last read ${readAt ? `${minutes(now.getTime() - readAt.getTime())} min ago` : "never"}, so ${name}'s connection is not known now.`,
      sourceTime: null,
      detail: {},
    };
  if (!seen)
    return {
      condition: "broken",
      evidence: "empty",
      expected,
      actual: "not connected in 24 h",
      explanation: `Forwarder ${name} has not connected to Splunk in the last 24 h. Everything it collects is missing.`,
      sourceTime: null,
      detail: { minutesSince: 1440 },
    };
  const since = Math.max(0, minutes(now.getTime() - seen.getTime()));
  const ok = since <= maxMinutes;
  return {
    condition: ok ? "healthy" : "broken",
    evidence: "fresh",
    expected,
    actual: `last connected ${since} min ago`,
    explanation: ok
      ? `Forwarder ${name} is connected (last seen ${since} min ago).`
      : `Forwarder ${name} stopped connecting ${since} min ago (allowed ${maxMinutes}). Everything it collects is missing until it reconnects.`,
    sourceTime: seen,
    detail: { minutesSince: since },
  };
}

// --- Expected log types (host + sourcetype) -------------------------------------------------------
// The host's security visibility, not only whether it sends something:
//   Healthy  — this log type arrives within its limit.
//   Degraded — Late (its own rhythm, screen only), or Partial reporting: this log type is past its limit while the
//              host still sends some of its security data.
//   Broken   — every approved security log type of the host is past its limit, even if health logs (system,
//              heartbeat) still arrive; or the host sends nothing at all.
//   Unknown  — Splunk could not be read.

export interface LogTypeExpectation {
  sourcetype: string;
  role: "security" | "health";
  limitMinutes: number;
  lateMinutes: number | null;
}

const listText = (xs: string[]) =>
  xs.length <= 1
    ? (xs[0] ?? "")
    : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`;

export function evaluateLogType(input: {
  host: string;
  self: LogTypeExpectation;
  // Every approved log type of this host (including this one).
  approved: LogTypeExpectation[];
  // Newest event of every log type the host sent in the last 24 h (approved or not).
  latest: Array<{ sourcetype: string; last: Date }>;
  error?: string;
  now: Date;
}): CheckResult {
  const { host, self, now } = input;
  const what = `${self.sourcetype} from ${host}`;
  const expected = `${what} at least every ${self.limitMinutes} min`;
  if (input.error)
    return {
      condition: "unknown",
      evidence: "integration_failed",
      expected,
      actual: null,
      explanation: `Could not search the customer's Splunk (${input.error}), so it is not known whether these logs arrive.`,
      sourceTime: null,
      detail: {},
    };
  const lastOf = (st: string) =>
    input.latest.find((l) => l.sourcetype === st)?.last ?? null;
  const silentOf = (st: string) => {
    const last = lastOf(st);
    return last ? Math.max(0, minutes(now.getTime() - last.getTime())) : null;
  };
  const isMissing = (e: LogTypeExpectation) => {
    const s = silentOf(e.sourcetype);
    return s === null || s > e.limitMinutes;
  };
  const last = lastOf(self.sourcetype);
  const silent = silentOf(self.sourcetype);
  const base = {
    logType: self.sourcetype,
    role: self.role,
    silentMinutes: silent ?? 1440,
    ...(silent === null ? { noEventsIn24h: true } : {}),
  };
  if (!isMissing(self)) {
    if (self.lateMinutes !== null && silent! > self.lateMinutes)
      return {
        condition: "degraded",
        evidence: "fresh",
        expected,
        actual: `last event ${silent} min ago`,
        explanation: `Late, needs a check: no ${what} for ${silent} min — later than its usual rhythm (${self.lateMinutes} min). Not reporting after ${self.limitMinutes} min.`,
        sourceTime: last,
        detail: { ...base, late: true, lateMinutes: self.lateMinutes },
      };
    return {
      condition: "healthy",
      evidence: "fresh",
      expected,
      actual: `last event ${silent} min ago`,
      explanation: `Arriving: the newest ${what} is ${silent} min old (allowed ${self.limitMinutes}).`,
      sourceTime: last,
      detail: base,
    };
  }
  // Past the limit: what the host still sends decides how much visibility is lost.
  const missing = input.approved.filter(isMissing);
  const arriving = input.latest
    .filter(
      (l) => now.getTime() - l.last.getTime() <= self.limitMinutes * 60_000,
    )
    .map((l) => l.sourcetype)
    .sort();
  const security = input.approved.filter((e) => e.role === "security");
  const securityLost =
    security.length > 0 && security.every((e) => isMissing(e));
  const missingNames = missing.map((m) => m.sourcetype).sort();
  const detail = {
    ...base,
    missing: missing.map((m) => ({
      sourcetype: m.sourcetype,
      role: m.role,
      silentMinutes: silentOf(m.sourcetype),
    })),
    arriving,
    hostSending: arriving.length > 0,
    securityLost,
  };
  const since =
    silent === null ? "no events in 24 h" : `missing for ${silent} min`;
  if (!arriving.length)
    return {
      condition: "broken",
      evidence: silent === null ? "empty" : "fresh",
      expected,
      actual:
        silent === null ? "no events in 24 h" : `last event ${silent} min ago`,
      explanation: `${host} sends nothing: ${self.sourcetype} ${since}, and no other log type from it within ${self.limitMinutes} min.`,
      sourceTime: last,
      detail,
    };
  const still = `${listText(arriving)} still arriving`;
  return {
    condition: securityLost ? "broken" : "degraded",
    evidence: "fresh",
    expected,
    actual:
      silent === null ? "no events in 24 h" : `last event ${silent} min ago`,
    explanation: `${securityLost ? `Security visibility lost on ${host}` : `Partial reporting on ${host}`}: ${
      missingNames.length > 1
        ? `${listText(missingNames)} missing (${self.sourcetype} ${since})`
        : `${self.sourcetype} ${since}`
    }; ${securityLost ? "only " : ""}${still}.`,
    sourceTime: last,
    detail,
  };
}

// --- Scheduled searches (R2: execution health only) ------------------------------------------------
// Healthy  — ran on time without errors (said as "execution only": it does not prove the detection works).
// Degraded — it runs less often than approved, or in its recent runs 2 or more were skipped, late or ended with an
//            error (1 is enough for a search that runs hourly or less often).
// Broken   — a person approved it and it is now disabled, no longer scheduled or deleted, or it has had no
//            successful run for 2 × its interval. Losing an approved search is never accepted silently.
// Unknown  — Splunk could not be read.

export interface SearchState {
  exists: boolean;
  disabled: boolean;
  scheduled: boolean;
  intervalNow: number | null;
  updated: Date | null;
  owner: string | null;
}
export interface SearchRunStats {
  runs: number;
  skipped: number;
  errored: number;
  late: number;
  lastOk: Date | null;
  lastRun: Date | null;
  // The latest skipped, failed or late run: problems count only while recent, so a fixed search recovers.
  lastProblem?: Date | null;
  reason: string | null;
  error: string | null;
}

const every = (m: number) =>
  m % 1440 === 0
    ? `${m / 1440} day${m === 1440 ? "" : "s"}`
    : m % 60 === 0
      ? `${m / 60} h`
      : `${m} min`;

export function evaluateScheduledSearch(input: {
  name: string;
  intervalMinutes: number;
  state: SearchState | { failed: string };
  runs: SearchRunStats | { failed: string };
  windowMinutes: number;
  now: Date;
}): CheckResult {
  const { name, intervalMinutes: interval, now } = input;
  const expected = `"${name}" runs every ${every(interval)} on time, without errors (execution only)`;
  const fail =
    "failed" in input.state
      ? input.state.failed
      : "failed" in input.runs
        ? input.runs.failed
        : null;
  if (fail)
    return {
      condition: "unknown",
      evidence: "integration_failed",
      expected,
      actual: null,
      explanation: `Could not read the search scheduler (${fail}), so it is not known whether "${name}" runs.`,
      sourceTime: null,
      detail: {},
    };
  const st = input.state as SearchState;
  const r = input.runs as SearchRunStats;
  const changedBy = st.updated
    ? ` Last changed ${st.updated.toISOString().slice(0, 16).replace("T", " ")} UTC${st.owner ? ` (owner ${st.owner})` : ""}.`
    : "";
  const base = {
    intervalMinutes: interval,
    intervalNow: st.intervalNow,
    runs: r.runs,
    skipped: r.skipped,
    errored: r.errored,
    late: r.late,
    lastOk: r.lastOk?.toISOString() ?? null,
    lastRun: r.lastRun?.toISOString() ?? null,
    reason: r.reason,
    error: r.error,
    windowMinutes: input.windowMinutes,
  };
  const broken = (explanation: string, state: string): CheckResult => ({
    condition: "broken",
    evidence: "fresh",
    expected,
    actual: state,
    explanation,
    sourceTime: r.lastOk,
    detail: { ...base, searchState: state },
  });
  if (!st.exists)
    return broken(
      `The approved search "${name}" no longer exists (or OpsX can no longer read it) — it does not run.`,
      "deleted",
    );
  if (st.disabled)
    return broken(
      `"${name}" is disabled — it no longer runs.${changedBy}`,
      "disabled",
    );
  if (!st.scheduled)
    return broken(
      `"${name}" is no longer scheduled — it does not run by itself.${changedBy}`,
      "unscheduled",
    );
  const sinceOk = r.lastOk
    ? Math.floor((now.getTime() - r.lastOk.getTime()) / 60_000)
    : null;
  if (sinceOk === null || sinceOk > 2 * interval + 1)
    return broken(
      `No successful run of "${name}" for ${sinceOk === null ? `${every(input.windowMinutes)} or more` : every(sinceOk)} (it runs every ${every(interval)}).` +
        (r.error
          ? ` Last error: ${r.error}`
          : r.skipped
            ? ` Runs were skipped: ${r.reason ?? "no reason given"}.`
            : r.runs === 0
              ? " The scheduler logged no run of it."
              : ""),
      "not running",
    );
  if (st.intervalNow !== null && st.intervalNow > interval)
    return {
      condition: "degraded",
      evidence: "fresh",
      expected,
      actual: `runs every ${every(st.intervalNow)}`,
      explanation: `"${name}" runs less often than approved: every ${every(st.intervalNow)}, approved every ${every(interval)}.${changedBy}`,
      sourceTime: r.lastOk,
      detail: { ...base, searchState: "slower" },
    };
  const problems = r.skipped + r.late + r.errored;
  // Recent: within 15 min or 3 runs. Older problems are history once the search runs cleanly again.
  const recent =
    r.lastProblem === undefined ||
    (r.lastProblem !== null &&
      now.getTime() - r.lastProblem.getTime() <=
        Math.max(15, 3 * interval) * 60_000);
  if (problems >= (interval >= 60 ? 1 : 2) && recent)
    return {
      condition: "degraded",
      evidence: "fresh",
      expected,
      actual: `${problems} of ${r.runs} runs with a problem`,
      explanation:
        `"${name}": ${[r.skipped && `${r.skipped} skipped`, r.late && `${r.late} started late`, r.errored && `${r.errored} ended with an error`].filter(Boolean).join(", ")} of ${r.runs} runs in the last ${every(input.windowMinutes)}.` +
        (r.error
          ? ` Last error: ${r.error}`
          : r.reason
            ? ` Skip reason: ${r.reason}.`
            : ""),
      sourceTime: r.lastOk,
      detail: { ...base, searchState: "problems" },
    };
  return {
    condition: "healthy",
    evidence: "fresh",
    expected,
    actual: `last successful run ${sinceOk} min ago`,
    explanation: `Ran on time: last successful run of "${name}" ${sinceOk} min ago (every ${every(interval)}). Execution only — not proof the detection works.`,
    sourceTime: r.lastOk,
    detail: { ...base, searchState: "ok" },
  };
}

// The whole search scheduler of one Splunk, last 15 min. Splunk's own scheduler, so nothing to approve.
export function evaluateScheduler(input: {
  server: string;
  runs:
    | {
        runs: number;
        skipped: number;
        late: number;
        errored: number;
        reasons: string[];
      }
    | { error: string };
  // Enabled scheduled searches that should run at least every 10 min (from the saved-search list).
  frequent: number;
}): CheckResult {
  const expected = "scheduled searches start on time and are not skipped";
  if ("error" in input.runs)
    return {
      condition: "unknown",
      evidence: "integration_failed",
      expected,
      actual: null,
      explanation: `Could not read the search scheduler on ${input.server} (${input.runs.error}).`,
      sourceTime: null,
      detail: {},
    };
  const r = input.runs;
  const detail = {
    ...r,
    frequent: input.frequent,
    windowMinutes: 15,
    scheduler: true,
  };
  if (r.runs === 0)
    return input.frequent > 0
      ? {
          condition: "broken",
          evidence: "empty",
          expected,
          actual: "no runs in 15 min",
          explanation: `The search scheduler on ${input.server} logged no runs in 15 min, although ${input.frequent} enabled search(es) should run at least every 10 min.`,
          sourceTime: null,
          detail,
        }
      : {
          condition: "healthy",
          evidence: "fresh",
          expected,
          actual: "no searches due",
          explanation: `No scheduled search was due on ${input.server} in the last 15 min.`,
          sourceTime: null,
          detail,
        };
  const skipPct = Math.round((r.skipped / r.runs) * 100);
  const latePct = Math.round((r.late / r.runs) * 100);
  const why = r.reasons.length ? ` Skip reason: ${r.reasons[0]}.` : "";
  if (r.runs >= 4 && skipPct >= 50)
    return {
      condition: "broken",
      evidence: "fresh",
      expected,
      actual: `${skipPct}% skipped`,
      explanation: `The search scheduler on ${input.server} is overloaded: ${r.skipped} of ${r.runs} runs skipped in 15 min (${skipPct}%).${why}`,
      sourceTime: null,
      detail,
    };
  if ((r.skipped >= 2 && skipPct >= 5) || (r.late >= 2 && latePct >= 20))
    return {
      condition: "degraded",
      evidence: "fresh",
      expected,
      actual: `${skipPct}% skipped · ${latePct}% late`,
      explanation: `The search scheduler on ${input.server} is falling behind: ${r.skipped} skipped and ${r.late} late of ${r.runs} runs in 15 min.${why}`,
      sourceTime: null,
      detail,
    };
  return {
    condition: "healthy",
    evidence: "fresh",
    expected,
    actual: `${r.runs} runs, ${r.skipped} skipped`,
    explanation:
      `The search scheduler on ${input.server} keeps up: ${r.runs} runs in 15 min, ${r.skipped} skipped, ${r.late} late.` +
      (r.errored
        ? ` ${r.errored} run(s) ended with an error (see the searches).`
        : ""),
    sourceTime: null,
    detail,
  };
}
