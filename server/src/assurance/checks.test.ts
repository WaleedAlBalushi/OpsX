import { describe, expect, it } from "vitest";
import { evaluateAllowance, evaluateSilence, overall } from "./checks";

const T = new Date("2026-10-28T06:46:26Z");
const at = (minutesAfter: number) => new Date(T.getTime() + minutesAfter * 60_000);
// The record recorded from Server 02 on 2026-10-28.
const record = { time: T, usedMib: 17.617, planMib: 20, collectionStatus: "AVAILABLE", dayUtc: "2026-10-28" };

describe("ingestion vs approved allowance", () => {
  it.each([
    ["healthy below 80%", 15.99, "healthy"],
    ["degraded at exactly 80%", 16, "degraded"],
    ["degraded — the real Aster record (88.08%)", 17.617, "degraded"],
    ["broken at exactly 100%", 20, "broken"],
    ["broken above 100%", 24.5, "broken"],
  ])("%s", (_n, used, condition) => {
    const r = evaluateAllowance({ approvedMib: 20, record: { ...record, usedMib: used }, now: at(2) });
    expect(r).toMatchObject({ condition, evidence: "fresh" });
  });
  it("explains the real record in plain words", () => {
    const r = evaluateAllowance({ approvedMib: 20, record, now: at(2) });
    expect(r.explanation).toBe("17.62 MiB of the approved 20 MiB used today (UTC) — at or above 80%.");
    expect(r.actual).toBe("17.62 MiB (88.08%)"); // same as the monitor's own usage_percent
  });
  it.each([
    ["no record → unknown, never observed", { record: null }, "never_observed"],
    ["monitor unreadable → unknown, integration failed", { record: null, recordError: "timeout" }, "integration_failed"],
    ["record 16 min old → unknown, stale", { record, now: at(16) }, "stale"],
    ["collection failed → unknown", { record: { ...record, collectionStatus: "UNAVAILABLE" } }, "integration_failed"],
    ["yesterday's record → unknown, stale", { record: { ...record, dayUtc: "2026-10-27" } }, "stale"],
  ])("%s", (_n, input, evidence) => {
    const r = evaluateAllowance({ approvedMib: 20, now: at(2), ...input } as Parameters<typeof evaluateAllowance>[0]);
    expect(r).toMatchObject({ condition: "unknown", evidence, actual: null });
  });
  it("is still current at exactly 15 min", () => {
    expect(evaluateAllowance({ approvedMib: 20, record, now: at(15) }).condition).toBe("degraded");
  });
  it("uses the approved value, not the monitor's configured plan", () => {
    const r = evaluateAllowance({ approvedMib: 17, record, now: at(2) });
    expect(r.condition).toBe("broken");
    expect(r.explanation).toContain("configured with 20 MiB/day; OpsX uses the approved 17 MiB");
  });
  it("records agreement with the second measurement", () => {
    const r = evaluateAllowance({ approvedMib: 20, record, native: { mib: 17.5 }, now: at(2) });
    expect(r.detail.crossCheck).toEqual({ state: "agrees", nativeMib: 17.5 });
    expect(r.explanation).toContain("Confirmed by the customer Splunk's own licence log");
  });
  it("uses the higher value when the two measurements disagree — a breach is never hidden", () => {
    const r = evaluateAllowance({ approvedMib: 20, record, native: { mib: 21 }, now: at(2) });
    expect(r.condition).toBe("broken");
    expect(r.detail.crossCheck).toMatchObject({ state: "disagrees" });
  });
  it("says when only one source is available", () => {
    const r = evaluateAllowance({ approvedMib: 20, record, native: { error: "timeout" }, now: at(2) });
    expect(r.explanation).toContain("single source");
  });
});

describe("data keeps arriving", () => {
  const base = { index: "opsx_aster", maxSilenceMinutes: 15, now: at(0) };
  it.each([
    ["healthy when recent", at(-1), "healthy"],
    ["healthy at exactly the limit", at(-15), "healthy"],
    ["broken past the limit", at(-16), "broken"],
  ])("%s", (_n, lastEvent, condition) =>
    expect(evaluateSilence({ ...base, lastEvent }).condition).toBe(condition),
  );
  it("no events in 24 h is broken with empty evidence (the search worked)", () => {
    expect(evaluateSilence({ ...base, lastEvent: null })).toMatchObject({ condition: "broken", evidence: "empty" });
  });
  it("a failed search is unknown, not broken", () => {
    expect(evaluateSilence({ ...base, lastEvent: null, error: "timeout" })).toMatchObject({
      condition: "unknown",
      evidence: "integration_failed",
    });
  });
});

describe("overall", () => {
  it.each([
    [[], "unknown"],
    [["healthy"], "healthy"],
    [["healthy", "unknown"], "unknown"],
    [["unknown", "degraded"], "degraded"],
    [["unknown", "broken", "healthy"], "broken"],
  ])("%j → %s", (conditions, expected) =>
    expect(overall(conditions as Parameters<typeof overall>[0])).toBe(expected),
  );
});
