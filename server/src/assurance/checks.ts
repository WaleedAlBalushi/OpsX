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
export const utcDay = (d: Date) => d.toISOString().slice(0, 10);

// --- Daily ingestion vs approved allowance --------------------------------------------------

export const ALLOWANCE = {
  degradedAtPercent: 80,
  brokenAtPercent: 100,
  staleAfterMinutes: 15,
};

export interface UsageRecord {
  time: Date;
  usedMib: number | null;
  planMib: number | null;
  collectionStatus: string | null;
  dayUtc: string | null;
}

export function evaluateAllowance(input: {
  approvedMib: number;
  record: UsageRecord | null;
  recordError?: string;
  // Second measurement from the customer's own Splunk, same UTC day up to the record time.
  native?: { mib: number } | { error: string } | null;
  now: Date;
}): CheckResult {
  const { approvedMib, record, now } = input;
  const expected = `≤ ${mib(approvedMib)} per UTC day`;
  const unknown = (evidence: Evidence, explanation: string): CheckResult => ({
    condition: "unknown",
    evidence,
    expected,
    actual: null,
    explanation,
    sourceTime: record?.time ?? null,
    detail: {},
  });

  if (input.recordError)
    return unknown(
      "integration_failed",
      `Could not read the central monitor (${input.recordError}), so today's ingestion is not known.`,
    );
  if (!record)
    return unknown(
      "never_observed",
      "No monitor record for this index in the last 24 h.",
    );
  const age = minutes(now.getTime() - record.time.getTime());
  if (age > ALLOWANCE.staleAfterMinutes)
    return unknown(
      "stale",
      `The latest monitor record is ${age} min old (the monitor reports every 5 min), so today's usage is not known.`,
    );
  if (record.collectionStatus !== "AVAILABLE" || record.usedMib === null)
    return unknown(
      "integration_failed",
      `The monitor could not collect usage (status ${record.collectionStatus ?? "missing"}).`,
    );
  if (record.dayUtc !== utcDay(now))
    return unknown(
      "stale",
      `The latest record is for ${record.dayUtc ?? "an unknown day"}, not today (UTC).`,
    );

  const notes: string[] = [];
  const detail: Record<string, unknown> = {
    monitorMib: record.usedMib,
    planMib: record.planMib,
  };
  let used = record.usedMib;
  if (input.native && "mib" in input.native) {
    const n = input.native.mib;
    const agrees =
      Math.abs(n - record.usedMib) <= Math.max(0.1, record.usedMib * 0.03);
    detail.crossCheck = {
      state: agrees ? "agrees" : "disagrees",
      nativeMib: n,
    };
    if (agrees)
      notes.push(
        `Confirmed by the customer Splunk's own licence log (${mib(n)}).`,
      );
    else {
      notes.push(
        `The customer Splunk's own licence log says ${mib(n)} — the two measurements disagree; the higher one is used.`,
      );
      used = Math.max(used, n);
    }
  } else if (input.native && "error" in input.native) {
    detail.crossCheck = { state: "unavailable", reason: input.native.error };
    notes.push("Second measurement unavailable — single source.");
  } else detail.crossCheck = { state: "not_configured" };
  if (record.planMib !== null && record.planMib !== approvedMib)
    notes.push(
      `The monitor is configured with ${mib(record.planMib)}/day; OpsX uses the approved ${mib(approvedMib)}.`,
    );

  // Thresholds compare the exact value; the shown percentage is rounded down so it never claims a threshold early.
  const exact = (used / approvedMib) * 100;
  const percent = Math.floor(exact * 100) / 100;
  detail.percent = percent;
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
    actual: `${mib(used)} (${percent}%)`,
    explanation: [
      `${mib(used)} of the approved ${mib(approvedMib)} used today (UTC) — ${verdict}.`,
      ...notes,
    ].join(" "),
    sourceTime: record.time,
    detail,
  };
}

// --- Data keeps arriving --------------------------------------------------------------------

export function evaluateSilence(input: {
  index: string;
  maxSilenceMinutes: number;
  lastEvent: Date | null;
  error?: string;
  now: Date;
}): CheckResult {
  const { index, maxSilenceMinutes, lastEvent, now } = input;
  const expected = `new events in ${index} at least every ${maxSilenceMinutes} min`;
  if (input.error)
    return {
      condition: "unknown",
      evidence: "integration_failed",
      expected,
      actual: null,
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
      explanation: `The search worked, but ${index} has no events in the last 24 h.`,
      sourceTime: null,
      detail: {},
    };
  const silent = Math.max(0, minutes(now.getTime() - lastEvent.getTime()));
  const ok = silent <= maxSilenceMinutes;
  return {
    condition: ok ? "healthy" : "broken",
    evidence: "fresh",
    expected,
    actual: `last event ${silent} min ago`,
    explanation: ok
      ? `Data is arriving: the newest event in ${index} is ${silent} min old (allowed ${maxSilenceMinutes}).`
      : `No new events in ${index} for ${silent} min — more than the ${maxSilenceMinutes} min allowed.`,
    sourceTime: lastEvent,
    detail: { silentMinutes: silent },
  };
}

// Overall view: a real Broken is never hidden by Unknown parts.
export function overall(conditions: Condition[]): Condition {
  for (const c of ["broken", "degraded", "unknown"] as const)
    if (conditions.includes(c)) return c;
  return conditions.length ? "healthy" : "unknown";
}
