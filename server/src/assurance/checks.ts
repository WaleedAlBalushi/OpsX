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
  const verdict =
    condition === "broken"
      ? "allowance exceeded"
      : condition === "degraded"
        ? `at or above ${ALLOWANCE.degradedAtPercent}%`
        : `below ${ALLOWANCE.degradedAtPercent}%`;
  return {
    condition,
    evidence: "fresh",
    expected,
    actual: `${mib(usage.mib)} (${percent}%)`,
    explanation: `${mib(usage.mib)} of the approved ${mib(approvedMib)} used on ${day} (${timeZone}) — ${verdict}.`,
    sourceTime: usage.lastEntry,
    detail: { usedMib: usage.mib, approvedMib, percent, day, timeZone },
  };
}

// --- Data keeps arriving --------------------------------------------------------------------

export function evaluateSilence(input: {
  // What is watched, in words, e.g. "opsx_aster" or "host PCERF-L in opsx_aster".
  what: string;
  maxSilenceMinutes: number;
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
