import { describe, expect, it } from "vitest";
import {
  bucketMinutes,
  dayProjection,
  ingestionSignal,
  matrixCell,
  interruptions,
  workerGaps,
} from "./workspaces";

describe("ingestionSignal", () => {
  const week = [100, 110, 90, 105, 95, 100, 102];
  it("needs seven finished days", () => {
    expect(ingestionSignal([100, 100], 500)).toMatchObject({
      signal: "learning",
      needDays: 5,
    });
  });
  it("says nothing without a projection", () => {
    expect(ingestionSignal(week, null).signal).toBe("learning");
  });
  it("flags high and low against the median", () => {
    expect(ingestionSignal(week, 200).signal).toBe("high");
    expect(ingestionSignal(week, 30).signal).toBe("low");
    expect(ingestionSignal(week, 120).signal).toBe("normal");
  });
  it("one huge day doesn't move normal", () => {
    expect(ingestionSignal([...week, 9000], 120).signal).toBe("normal");
  });
});

describe("dayProjection", () => {
  it("refuses before 4 hours", () => {
    expect(dayProjection(10, 3)).toBeNull();
    expect(dayProjection(null, 10)).toBeNull();
  });
  it("is never high confidence", () => {
    expect(dayProjection(120, 6)).toEqual({ value: 480, confidence: "low" });
    expect(dayProjection(120, 23)?.confidence).toBe("medium");
  });
});

describe("matrixCell", () => {
  it("separates every state", () => {
    const c = (status: string | null, condition: string | null, stale = false) =>
      matrixCell({ status, condition, stale });
    expect(c(null, null)).toBe("seen");
    expect(c("proposed", null)).toBe("waiting_approval");
    expect(c("approved", null)).toBe("no_check");
    expect(c("approved", "healthy")).toBe("reporting");
    expect(c("approved", "broken")).toBe("lost");
    expect(c("approved", "degraded")).toBe("lost");
    expect(c("approved", "unknown")).toBe("cannot_evaluate");
  });
  it("tells a host's only log type, a learning one and a seen one apart", () => {
    const none = { status: null, condition: null, stale: false };
    expect(matrixCell({ ...none, hostTypes: 1, pattern: "steady" })).toBe("host_check");
    expect(matrixCell({ ...none, hostTypes: 4, pattern: "learning" })).toBe("learning");
    expect(matrixCell({ ...none, hostTypes: 4, pattern: "event_driven" })).toBe("seen");
    // An approved check always decides, whatever the host sends.
    expect(matrixCell({ status: "approved", condition: "healthy", stale: false, hostTypes: 1 })).toBe("reporting");
  });
  it("old healthy evidence is not reporting", () => {
    expect(matrixCell({ status: "approved", condition: "healthy", stale: true })).toBe("cannot_evaluate");
  });
});

describe("workerGaps", () => {
  const at = (m: number) => new Date(Date.UTC(2026, 0, 1, 0, m));
  it("finds a gap between runs and at both ends", () => {
    const gaps = workerGaps([at(20), at(21), at(50)], at(0), at(100));
    expect(gaps.map((g) => g.minutes)).toEqual([20, 29, 50]);
  });
  it("short pauses aren't gaps", () => {
    expect(workerGaps([at(5), at(10)], at(0), at(14))).toEqual([]);
  });
  it("no runs at all is one whole gap", () => {
    expect(workerGaps([], at(0), at(60))[0]?.minutes).toBe(60);
  });
});

it("buckets widen with the window", () => {
  expect([6, 24, 168].map(bucketMinutes)).toEqual([30, 60, 360]);
});

describe("interruptions", () => {
  const at = (m: number) => new Date(Date.UTC(2026, 0, 1, 9, m)).toISOString();
  it("finds when a source stopped and when it resumed", () => {
    const r = interruptions([
      { at: at(0), condition: "healthy" },
      { at: at(20), condition: "degraded" },
      { at: at(30), condition: "broken" },
      { at: at(65), condition: "healthy" },
    ]);
    expect(r).toEqual([{ from: at(20), to: at(65), minutes: 45, kind: "failed", worst: "broken" }]);
  });
  it("keeps unknown apart from a failure", () => {
    const r = interruptions([
      { at: at(0), condition: "unknown" },
      { at: at(10), condition: "broken" },
      { at: at(20), condition: "healthy" },
    ]);
    expect(r.map((x) => x.kind)).toEqual(["unknown", "failed"]);
  });
  it("leaves a run still going without an end, timed to now", () => {
    const r = interruptions([{ at: at(0), condition: "healthy" }, { at: at(5), condition: "broken" }], new Date(at(35)));
    expect(r[0]).toMatchObject({ to: null, minutes: 30 });
  });
  it("nothing to report when all healthy", () => {
    expect(interruptions([{ at: at(0), condition: "healthy" }])).toEqual([]);
  });
});
