import { describe, expect, it } from "vitest";
import {
  delaySpl,
  hourlySpl,
  lagBySourceSpl,
  parseParsing,
  PARSING_SPL,
} from "../connectors/blindspots";
import { delayThresholdMinutes, indexOfItem } from "./baseline";
import { evaluateForwarder, evaluateQuality, evaluateVolume } from "./checks";
import { choosePlaybook } from "./playbooks";
import { concludePipeline, constantOffset, PipelineFindings } from "./pipeline";

const NOW = new Date("2026-11-01T12:20:00Z");
const H = 3_600_000;
const LAST = Date.UTC(2026, 10, 1, 11); // last full hour 11:00–12:00

// `days` previous days with `normal` events at 11:00, plus `now` events in the last full hour.
const hours = (normal: number, now: number, days = 7) => [
  { start: new Date(LAST), count: now },
  ...Array.from({ length: days }, (_, k) => ({
    start: new Date(LAST - (k + 1) * 24 * H),
    count: normal,
  })),
];

describe("volume within normal", () => {
  const v = (normal: number, now: number, days = 7) =>
    evaluateVolume({
      what: "opsx_aster",
      minPercent: 50,
      timeZone: "UTC",
      hours: hours(normal, now, days),
      now: NOW,
    });

  it("is Healthy near the normal for that hour", () => {
    expect(v(1000, 800).condition).toBe("healthy");
  });
  it("is Degraded below the minimum and Broken below half of it", () => {
    expect(v(1000, 400)).toMatchObject({
      condition: "degraded",
      detail: { percent: 40, normal: 1000 },
    });
    expect(v(1000, 200).condition).toBe("broken");
  });
  it("keeps learning until 3 previous days have data", () => {
    expect(v(1000, 0, 2)).toMatchObject({
      condition: "unknown",
      evidence: "never_observed",
    });
  });
  it("does not judge a drop when the normal is tiny", () => {
    expect(v(10, 0).condition).toBe("healthy");
    expect(v(10, 0).explanation).toMatch(/too low/);
  });
  it("is Unknown, not Healthy, when Splunk cannot be searched", () => {
    expect(
      evaluateVolume({
        what: "x",
        minPercent: 50,
        timeZone: "UTC",
        hours: { error: "timeout" },
        now: NOW,
      }),
    ).toMatchObject({ condition: "unknown", evidence: "integration_failed" });
  });
});

describe("on time and well-formed", () => {
  const q = (
    over: Partial<{ count: number; p95: number; future: number; old: number }>,
    parsing: {
      timestamp: number;
      breaking: number;
      types: string[];
    } | null = null,
  ) =>
    evaluateQuality({
      what: "opsx_aster",
      maxMinutes: 10,
      windowMinutes: 60,
      parsing,
      delay: {
        count: over.count ?? 1000,
        p50Seconds: 30,
        p95Seconds: over.p95 ?? 120,
        future: over.future ?? 0,
        old: over.old ?? 0,
        lastIndexed: NOW,
      },
    });

  it("is Healthy when data is indexed in time with sane timestamps", () => {
    expect(q({}).condition).toBe("healthy");
  });
  it("is Degraded for late data, and Broken only when extremely late", () => {
    expect(q({ p95: 15 * 60 }).condition).toBe("degraded");
    expect(q({ p95: 50 * 60 }).condition).toBe("broken");
  });
  it("calls mis-timed data Degraded (it is there), never Broken", () => {
    const r = q({ future: 900 });
    expect(r.condition).toBe("degraded");
    expect(r.explanation).toMatch(/in the future/);
    expect(q({ old: 900 }).explanation).toMatch(/more than a day old/);
  });
  it("counts parsing warnings only when they are not a handful", () => {
    expect(q({}, { timestamp: 3, breaking: 0, types: ["fw"] }).condition).toBe(
      "healthy",
    );
    expect(
      q({}, { timestamp: 40, breaking: 5, types: ["fw"] }).explanation,
    ).toMatch(/45 parsing warning/);
  });
  it("is Unknown when nothing was indexed (the silence check covers a stop)", () => {
    expect(q({ count: 0 })).toMatchObject({
      condition: "unknown",
      evidence: "empty",
    });
  });
});

describe("forwarder connected", () => {
  const f = (seen: Date | null, readAt: Date | null = NOW) =>
    evaluateForwarder({ name: "fw01", maxMinutes: 15, seen, readAt, now: NOW });
  it("is Healthy when connected recently and Broken when not", () => {
    expect(f(new Date(NOW.getTime() - 5 * 60_000)).condition).toBe("healthy");
    expect(f(new Date(NOW.getTime() - 40 * 60_000)).condition).toBe("broken");
    expect(f(null).condition).toBe("broken");
  });
  it("is Unknown when the connection metrics are stale", () => {
    expect(f(null, new Date(NOW.getTime() - 30 * 60_000))).toMatchObject({
      condition: "unknown",
      evidence: "stale",
    });
  });
});

describe("data pipeline analysis", () => {
  const base: PipelineFindings = {
    source: "host FW-01 in opsx_aster",
    indexedRecently: 0,
    wrongTime: null,
    received: null,
    forwarder: null,
    blockedQueues: [],
  };
  it("says a 'silent' source is really mis-timed when it is still indexed", () => {
    expect(
      concludePipeline({
        ...base,
        indexedRecently: 200,
        wrongTime: { future: 0, old: 180, p50Minutes: 1440 },
      }),
    ).toMatch(/is not silent.*24 h in the past/);
    expect(
      concludePipeline({
        ...base,
        indexedRecently: 200,
        wrongTime: { future: 150, old: 0, p50Minutes: 0 },
      }),
    ).toMatch(/stamped in the future/);
  });
  it("names a blocked queue before anything else on the path", () => {
    expect(
      concludePipeline({ ...base, blockedQueues: ["indexqueue"] }),
    ).toMatch(/indexqueue queue is blocked/);
  });
  it("blames the sender side when its forwarder stopped connecting", () => {
    expect(
      concludePipeline({
        ...base,
        forwarder: { name: "FW-01", minutesSince: 40 },
      }),
    ).toMatch(/Forwarder FW-01 has not connected .* for 40 min/);
  });
  it("spots data received but not indexed (routing or parsing)", () => {
    expect(concludePipeline({ ...base, received: true })).toMatch(
      /receives data .* nothing is indexed/,
    );
  });
  it("returns nothing when the pipeline shows no cause", () => {
    expect(concludePipeline(base)).toBeNull();
  });
});

describe("constant offset", () => {
  it("tells a clock or time-zone offset from slow delivery", () => {
    expect(constantOffset({ p50Seconds: 10790, p95Seconds: 10810 })).toBe(true);
    expect(constantOffset({ p50Seconds: 60, p95Seconds: 3600 })).toBe(false);
    expect(constantOffset({ p50Seconds: 600, p95Seconds: 610 })).toBe(false);
  });
});

describe("blind-spot searches and helpers", () => {
  it("never put a backslash or an unvalidated value in SPL", () => {
    for (const spl of [
      hourlySpl("opsx_aster", { field: "host", value: "FW-01" }),
      delaySpl("opsx_aster", 60),
      lagBySourceSpl("opsx_aster"),
      PARSING_SPL,
    ])
      expect(spl).not.toContain("\\");
    expect(delaySpl("opsx_aster", 60)).toContain("_index_earliest=-60m");
  });
  it("adds parsing warnings up per log type", () => {
    const p = parseParsing([
      { st: "fw", what: "timestamp", count: "4" },
      { st: "fw", what: "breaking", count: "2" },
      { st: "dns", what: "timestamp", count: "1" },
    ]);
    expect(p.get("fw")).toEqual({ timestamp: 4, breaking: 2 });
    expect(p.get("dns")).toEqual({ timestamp: 1, breaking: 0 });
  });
  it("knows which index a check is about", () => {
    expect(indexOfItem("telemetry_volume", "opsx_aster")).toBe("opsx_aster");
    expect(indexOfItem("telemetry_host", "opsx_aster/FW-01")).toBe(
      "opsx_aster",
    );
    expect(indexOfItem("telemetry_forwarder", "fw01")).toBeNull();
  });
  it("learns the delay allowed: 3× the 95th percentile, 5 to 60 min", () => {
    expect(delayThresholdMinutes(60)).toBe(5);
    expect(delayThresholdMinutes(400)).toBe(20);
    expect(delayThresholdMinutes(7200)).toBe(60);
  });
  it("sends the new checks to the Data Pipeline Analysis playbook", () => {
    for (const kind of [
      "telemetry_volume",
      "telemetry_quality",
      "telemetry_forwarder",
    ])
      expect(choosePlaybook({ kind, evidence: "fresh", health: false })).toBe(
        "data_pipeline",
      );
    expect(
      choosePlaybook({
        kind: "telemetry_host",
        evidence: "fresh",
        health: false,
      }),
    ).toBe("source_silent");
  });
});
