import { describe, expect, it } from "vitest";
import { decide, silenceThresholdMinutes, splitSource } from "./baseline";

describe("silence threshold", () => {
  it.each([
    [null, 1440],
    [60, 15],
    [300, 15],
    [600, 30],
    [3600, 180],
    [36000, 1440],
  ])("largest gap %s s → %s min", (gap, minutes) =>
    expect(silenceThresholdMinutes(gap)).toBe(minutes),
  );
});

describe("source subject", () => {
  it("splits at the first slash only", () =>
    expect(splitSource("opsx_aster/WinEventLog:Security/x")).toEqual({
      index: "opsx_aster",
      value: "WinEventLog:Security/x",
    }));
});

describe("decide (discovered value vs current baseline)", () => {
  it.each([
    [
      "nothing yet → propose v1",
      {},
      20,
      { action: "create", version: 1, isChange: false },
    ],
    [
      "same as approved → nothing",
      { approved: { value: 20, version: 1 } },
      20,
      { action: "none" },
    ],
    [
      "config changed → propose v2 as a change, approved stays",
      { approved: { value: 20, version: 1 } },
      25,
      { action: "create", version: 2, isChange: true },
    ],
    [
      "change reverted → withdraw the change proposal",
      { approved: { value: 20, version: 1 }, proposed: { id: "p", value: 25 } },
      20,
      { action: "withdraw", id: "p" },
    ],
    [
      "proposal value moved → update it",
      { proposed: { id: "p", value: 20 } },
      22,
      { action: "update", id: "p" },
    ],
    [
      "same proposal → nothing",
      { proposed: { id: "p", value: 20 } },
      20,
      { action: "none" },
    ],
    [
      "ignored before with same value → stay quiet",
      { lastIgnored: { value: 20 } },
      20,
      { action: "none" },
    ],
    [
      "ignored before, new value → propose again",
      { lastIgnored: { value: 20 } },
      30,
      { action: "create", version: 1, isChange: false },
    ],
  ])("%s", (_name, current, value, expected) =>
    expect(decide("ingestion_allowance", value as number, current)).toEqual(
      expected,
    ),
  );
  it("does not track changes of learned thresholds once approved", () => {
    expect(
      decide("telemetry_index", 30, { approved: { value: 15, version: 1 } }),
    ).toEqual({ action: "none" });
  });
});
