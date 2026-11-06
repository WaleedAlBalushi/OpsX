import { describe, expect, it } from "vitest";
import {
  bucketMinutes,
  dayProjection,
  ingestionSignal,
  matrixCell,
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
