import { describe, expect, it } from "vitest";
import {
  dayStart,
  evaluateAllowance,
  evaluateHealth,
  evaluateSilence,
  overall,
} from "./checks";

const T = new Date("2026-10-28T06:46:26Z");
const at = (minutesAfter: number) =>
  new Date(T.getTime() + minutesAfter * 60_000);
const usage = (mib: number, lastEntry: Date | null = at(-1)) => ({
  mib,
  lastEntry,
});

describe("customer day", () => {
  it.each([
    // Bahrain is UTC+3 all year.
    [
      "2026-10-28T20:59:59Z",
      "Asia/Bahrain",
      "2026-10-27T21:00:00.000Z",
      "2026-10-28",
    ],
    [
      "2026-10-28T21:00:00Z",
      "Asia/Bahrain",
      "2026-10-28T21:00:00.000Z",
      "2026-10-29",
    ],
    ["2026-10-28T06:46:26Z", "UTC", "2026-10-28T00:00:00.000Z", "2026-10-28"],
  ])("%s in %s starts at %s", (now, tz, start, day) => {
    const d = dayStart(new Date(now), tz);
    expect(d.start.toISOString()).toBe(start);
    expect(d.day).toBe(day);
  });
});

describe("ingestion vs approved allowance", () => {
  const base = { approvedMib: 20, timeZone: "Asia/Bahrain", now: at(0) };
  it.each([
    ["healthy below 80%", 15.99, "healthy"],
    ["degraded at exactly 80%", 16, "degraded"],
    [
      "degraded — the real Aster value on 2026-10-28 (88.08%)",
      17.617,
      "degraded",
    ],
    ["degraded just below 100%", 19.99, "degraded"],
    ["broken at exactly 100%", 20, "broken"],
    ["broken — the real Aster value later that day", 20.38, "broken"],
  ])("%s", (_n, used, condition) => {
    expect(evaluateAllowance({ ...base, usage: usage(used) })).toMatchObject({
      condition,
      evidence: "fresh",
    });
  });
  it("does not round 79.95% up to the degraded threshold", () => {
    const r = evaluateAllowance({ ...base, usage: usage(15.99) });
    expect(r.condition).toBe("healthy");
    expect(r.actual).toBe("15.99 MiB (79.95%)");
  });
  it("explains the day in the customer's time zone", () => {
    const r = evaluateAllowance({ ...base, usage: usage(17.617) });
    expect(r.explanation).toBe(
      "17.62 MiB of the approved 20 MiB used on 2026-10-28 (Asia/Bahrain) — at or above 80%.",
    );
    expect(r.actual).toBe("17.62 MiB (88.08%)");
    expect(r.detail).toMatchObject({
      usedMib: 17.617,
      approvedMib: 20,
      percent: 88.08,
    });
  });
  it.each([
    [
      "licence log unreadable → integration failed",
      { error: "timeout on Splunk 01" },
      "integration_failed",
    ],
    [
      "no entry yet today → never observed (zero is not assumed)",
      usage(0, null),
      "never_observed",
    ],
    ["log 16 min behind → stale", usage(5, at(-16)), "stale"],
  ])("%s", (_n, u, evidence) => {
    expect(evaluateAllowance({ ...base, usage: u })).toMatchObject({
      condition: "unknown",
      evidence,
      actual: null,
    });
  });
  it("is still current at exactly 15 min", () => {
    expect(
      evaluateAllowance({ ...base, usage: usage(17.617, at(-15)) }).condition,
    ).toBe("degraded");
  });
});

describe("data keeps arriving", () => {
  const base = { what: "opsx_aster", maxSilenceMinutes: 15, now: at(0) };
  it.each([
    ["healthy when recent", at(-1), "healthy"],
    ["healthy at exactly the limit", at(-15), "healthy"],
    ["broken past the limit", at(-16), "broken"],
  ])("%s", (_n, lastEvent, condition) =>
    expect(evaluateSilence({ ...base, lastEvent }).condition).toBe(condition),
  );
  it("no events in 24 h is broken with empty evidence (the search worked)", () => {
    expect(evaluateSilence({ ...base, lastEvent: null })).toMatchObject({
      condition: "broken",
      evidence: "empty",
    });
  });
  it("a failed search is unknown, not broken", () => {
    expect(
      evaluateSilence({ ...base, lastEvent: null, error: "timeout" }),
    ).toMatchObject({
      condition: "unknown",
      evidence: "integration_failed",
    });
  });
});

describe("Splunk health report", () => {
  const f = (name: string, health: string, reasons: string[] = []) => ({
    name,
    health,
    reasons,
  });
  it("all green is healthy", () => {
    expect(
      evaluateHealth({
        server: "Splunk 02",
        report: { features: [f("a", "green"), f("b", "green")] },
      }).condition,
    ).toBe("healthy");
  });
  it("red is broken and names the feature with Splunk's reason", () => {
    const r = evaluateHealth({
      server: "Splunk 02",
      report: {
        features: [
          f("Index Processor › Disk Space", "red", [
            "Free space below 5000 MB.",
          ]),
          f("x", "yellow"),
        ],
      },
    });
    expect(r.condition).toBe("broken");
    expect(r.explanation).toBe(
      "Red on Splunk 02: Index Processor › Disk Space (Free space below 5000 MB.). Yellow: x.",
    );
  });
  it("yellow only is degraded", () => {
    expect(
      evaluateHealth({
        server: "s",
        report: {
          features: [f("Search Scheduler › Searches Skipped", "yellow")],
        },
      }).condition,
    ).toBe("degraded");
  });
  it("an unreadable report is unknown, never healthy", () => {
    expect(
      evaluateHealth({ server: "s", report: null, error: "permission denied" }),
    ).toMatchObject({
      condition: "unknown",
      evidence: "integration_failed",
    });
    expect(
      evaluateHealth({ server: "s", report: { features: [] } }),
    ).toMatchObject({ condition: "unknown", evidence: "empty" });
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

describe("reporting · late before not reporting", () => {
  const now = new Date("2026-11-03T10:00:00Z");
  const ago = (m: number) => new Date(now.getTime() - m * 60_000);
  const run = (silent: number) =>
    evaluateSilence({
      what: "host fw01 in opsx_aster",
      maxSilenceMinutes: 10,
      lateMinutes: 5,
      lastEvent: ago(silent),
      now,
    });
  it("Healthy within its rhythm, Late after it, Not reporting after the level", () => {
    expect(run(4).condition).toBe("healthy");
    const late = run(7);
    expect(late.condition).toBe("degraded");
    expect(late.explanation).toBe(
      "Late, needs a check: no new events from host fw01 in opsx_aster for 7 min — later than its usual rhythm (5 min). Not reporting after 10 min.",
    );
    expect(run(11).condition).toBe("broken");
  });
  it("without a learned rhythm there is no Late step", () =>
    expect(
      evaluateSilence({
        what: "x",
        maxSilenceMinutes: 10,
        lastEvent: ago(7),
        now,
      }).condition,
    ).toBe("healthy"));
});
