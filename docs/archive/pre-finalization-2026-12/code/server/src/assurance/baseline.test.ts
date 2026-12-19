import { describe, expect, it } from "vitest";
import {
  loweredWithoutDecision,
  decide,
  fitSensitivity,
  lateThresholdMinutes,
  sensitivityForTypes,
  splitSource,
} from "./baseline";
import { reportingProposal } from "./discovery";

describe("reporting levels", () => {
  it.each([
    [["pan:traffic"], "critical"],
    [["cisco:asa", "syslog"], "critical"],
    [["crowdstrike:events:sensor"], "critical"],
    [["stream:dns"], "critical"],
    [["WinEventLog:Security"], "high"],
    [["aws:config"], "low"],
    [["my_app_log"], "standard"],
    [[], "standard"],
  ])("log types %j → %s", (types, level) =>
    expect(sensitivityForTypes(types as string[]).level).toBe(level),
  );
  it("lowers a level whose limit the normal pauses would break", () => {
    expect(fitSensitivity("critical", 60)).toEqual({
      level: "critical",
      lowered: false,
    });
    expect(fitSensitivity("critical", 600)).toEqual({
      level: "high",
      lowered: true,
    });
    expect(fitSensitivity("critical", 3 * 3600)).toEqual({
      level: "low",
      lowered: true,
    });
    expect(fitSensitivity("high", null)).toEqual({
      level: "high",
      lowered: false,
    });
  });
  it("Late after twice the usual gap (at least 5 min), only before the level's limit", () => {
    expect(lateThresholdMinutes(30, 10)).toBe(5);
    expect(lateThresholdMinutes(600, 120)).toBe(20);
    expect(lateThresholdMinutes(600, 10)).toBeNull();
    expect(lateThresholdMinutes(null, 10)).toBeNull();
  });
  it("explains the proposal in plain words", () => {
    expect(
      reportingProposal({
        types: ["pan:traffic"],
        maxGapSeconds: 120,
        typicalGapSeconds: 60,
      }),
    ).toEqual({
      sensitivity: "critical",
      value: 10,
      lateMinutes: 5,
      exceptionLevel: null,
      note: "Level Critical for firewall (pan:traffic): Not reporting after 10 min of silence. Usually sends every 1 min → Late (needs a check) after 5 min.",
    });
  });
  it("never lowers a device's level: a pattern that does not fit becomes an exception for a person", () => {
    const p = reportingProposal({
      types: ["pan:traffic"],
      maxGapSeconds: 2400,
      pauseSeconds: 2400,
      gaps: 36,
      typicalGapSeconds: 60,
    });
    expect(p).toMatchObject({
      sensitivity: "critical",
      value: 10,
      exceptionLevel: "standard",
    });
    expect(p.note).toBe(
      "Level Critical for firewall (pan:traffic): Not reporting after 10 min of silence. Exception needed: its normal pauses (seen at least 3 times in 24 h) reach 40 min, longer than Critical allows, so it would raise alarms during normal pauses. Keep Critical and check the device, or approve an exception to Standard with a reason. Usually sends every 1 min → Late (needs a check) after 5 min.",
    );
  });
  it("one long silence is an outage, not a normal pause: no exception", () => {
    const p = reportingProposal({
      types: ["cisco:asa"],
      maxGapSeconds: 57600,
      pauseSeconds: 120,
      gaps: 900,
      typicalGapSeconds: 60,
    });
    expect(p.exceptionLevel).toBeNull();
    expect(p.note).toContain(
      "Its longest silence (960 min) happened only once or twice in 24 h: an outage, not its rhythm.",
    );
  });
  it("a sparse source (fewer than 3 silences) still asks a person", () => {
    const p = reportingProposal({
      types: ["cisco:asa"],
      maxGapSeconds: 57600,
      pauseSeconds: null,
      gaps: 2,
      typicalGapSeconds: 57600,
    });
    expect(p.exceptionLevel).toBe("low");
    expect(p.note).toContain("too few events to tell a rhythm from an outage");
  });
  it("an approved check from before levels gets one levelled proposal", () => {
    expect(
      decide("telemetry_host", 10, { approved: { value: 180, version: 1 } }),
    ).toEqual({ action: "none" });
    expect(
      decide(
        "telemetry_host",
        10,
        { approved: { value: 180, version: 1 } },
        true,
      ),
    ).toEqual({ action: "create", version: 2, isChange: true });
  });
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

describe("loweredWithoutDecision", () => {
  const learned = (
    sensitivity: string,
    note = "Level Standard for firewall",
  ) => ({
    sensitivity,
    provenance: "learned",
    note,
  });
  it("re-proposes a learned level below the device's level", () => {
    expect(loweredWithoutDecision(learned("standard"), "critical")).toBe(true);
  });
  it("keeps a person's decision and equal or higher levels", () => {
    expect(
      loweredWithoutDecision(
        learned("standard", "… Decision: exception approved, Standard — lab"),
        "critical",
      ),
    ).toBe(false);
    expect(
      loweredWithoutDecision(
        {
          sensitivity: "low",
          provenance: "manual",
          note: "Level Low: test box",
        },
        "critical",
      ),
    ).toBe(false);
    expect(loweredWithoutDecision(learned("critical"), "critical")).toBe(false);
    expect(loweredWithoutDecision(learned("critical"), "standard")).toBe(false);
    expect(loweredWithoutDecision(learned("not_watched"), "critical")).toBe(
      false,
    );
  });
});
