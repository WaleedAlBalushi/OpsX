import { describe, expect, it } from "vitest";
import { computeKpis, monthRange, stats } from "./kpis";

const at = (d: number, h = 0, m = 0) => new Date(Date.UTC(2026, 10, d, h, m));
const from = at(1);
const to = at(31); // whole of November 2026 is in the past for these tests
const now = new Date(Date.UTC(2026, 11, 2));

const alarm = (o: Partial<Parameters<typeof computeKpis>[0]["alarms"][0]>) => ({
  kind: "telemetry_host",
  missingMinutes: null as number | null,
  subject: "opsx_aster/fw1",
  sensitivity: "critical",
  limitMinutes: 10,
  problemStartedAt: at(10, 9, 0),
  openedAt: at(10, 9, 6),
  closedAt: at(10, 10, 0),
  ...o,
});
const situation = (
  o: Partial<Parameters<typeof computeKpis>[0]["situations"][0]>,
) => ({
  openedAt: at(10, 9, 6),
  closedAt: at(10, 10, 0),
  acknowledgedAt: at(10, 9, 16),
  closedBy: "verified",
  mergedInto: null,
  urgent: true,
  ...o,
});

describe("assurance KPIs", () => {
  it("average and 90th percentile", () => {
    expect(stats([])).toEqual({ count: 0, avg: null, p90: null });
    expect(stats([1, 2, 3, 4, 5, 6, 7, 8, 9, 100])).toEqual({
      count: 10,
      avg: 14.5,
      p90: 9,
    });
  });
  it("MTTD from the source's last event to the alarm; target = level limit + one check", () => {
    const k = computeKpis({
      from,
      to,
      now,
      alarms: [
        alarm({}), // 6 min, within 10 + 1
        alarm({
          subject: "opsx_aster/fw2",
          openedAt: at(12, 9, 20),
          problemStartedAt: at(12, 9, 0),
          closedAt: at(12, 9, 40),
        }), // 20 min, missed
        alarm({ subject: "opsx_aster/x", problemStartedAt: null }), // unknown start: not in MTTD
      ],
      situations: [],
      watched: [],
    });
    expect(k.mttd).toMatchObject({ count: 2, avg: 13, met: 1 });
    expect(k.mttd.byLevel.critical.count).toBe(2);
  });
  it("MTTA and MTTR per situation; merged ones are not counted twice", () => {
    const k = computeKpis({
      from,
      to,
      now,
      alarms: [],
      situations: [
        situation({}), // acked in 10 min (urgent target 15), recovered in 54 min
        situation({ acknowledgedAt: at(10, 9, 46), urgent: false }), // 40 min, other target 60 → met
        situation({ acknowledgedAt: null, closedAt: null, closedBy: null }), // still open, not acked
        situation({ mergedInto: "S1" }),
        situation({ closedBy: "not_watched" }),
      ],
      watched: [],
    });
    expect(k.mtta).toMatchObject({ count: 3, met: 3, notAcknowledged: 1 });
    expect(k.mttr).toMatchObject({ count: 2, avg: 54 });
    expect(k.closings).toEqual({
      opened: 4,
      verified: 2,
      notVerified: 1,
      stillOpen: 1,
    });
  });
  it("blind time is clipped to the period; visibility = 1 − blind ÷ watched", () => {
    const k = computeKpis({
      from,
      to,
      now,
      // Started before the month: only the part inside November counts (60 min).
      alarms: [
        alarm({
          problemStartedAt: at(1, 0, 0),
          openedAt: new Date(Date.UTC(2026, 9, 31, 23, 0)),
          closedAt: at(1, 1, 0),
        }),
      ],
      situations: [],
      // One source watched the whole month (30 days).
      watched: [
        {
          kind: "telemetry_host",
          subject: "opsx_aster/fw1",
          from: new Date(Date.UTC(2026, 9, 1)),
          to: null,
        },
      ],
    });
    expect(k.blind).toMatchObject({
      sourceMinutes: 60,
      uncheckedMinutes: 60,
      worst: [{ subject: "host fw1", minutes: 60 }],
    });
    expect(k.visibility.watchedSourceMinutes).toBe(30 * 1440);
    expect(k.visibility.percent).toBe(99.9);
  });
  it("one firewall feed raising host, log-type and index alarms is one source, blind once", () => {
    const watched = [
      "telemetry_host",
      "telemetry_index",
      "telemetry_sourcetype",
    ].map((kind) => ({
      kind,
      subject:
        kind === "telemetry_index"
          ? "opsx_aster"
          : kind === "telemetry_host"
            ? "opsx_aster/fw1"
            : "opsx_aster/pan:traffic",
      from: new Date(Date.UTC(2026, 9, 1)),
      to: null,
    }));
    const k = computeKpis({
      from,
      to,
      now,
      alarms: watched.map((w) =>
        alarm({
          kind: w.kind,
          subject: w.subject,
          closedAt: at(10, 9, 10),
          missingMinutes: 4,
          lateMinutes: 6,
        }),
      ),
      situations: [],
      watched,
    });
    // 09:00 → 09:10 once, not 30 source-minutes; 4 min never arrived, 6 min arrived later.
    expect(k.blind).toMatchObject({
      sourceMinutes: 10,
      missingMinutes: 4,
      delayedMinutes: 6,
      uncheckedMinutes: 0,
      sources: 1,
    });
    expect(k.mttd.count).toBe(1);
    // Watched in the same units: one host for the month.
    expect(k.visibility.watchedSourceMinutes).toBe(30 * 1440);
  });
  it("minutes that arrived on time after the data resumed (recovery checks) are not blind", () => {
    const k = computeKpis({
      from,
      to,
      now,
      // Blind 09:00 → verified 09:16, but data was back at 09:13: 13 lost, 0 late, 3 on time.
      alarms: [
        alarm({ closedAt: at(10, 9, 16), missingMinutes: 13, lateMinutes: 0 }),
      ],
      situations: [],
      watched: [],
    });
    expect(k.blind).toMatchObject({
      sourceMinutes: 13,
      missingMinutes: 13,
      delayedMinutes: 0,
    });
  });
  it("an index without host checks is its own source; overlapping alarms are merged", () => {
    const k = computeKpis({
      from,
      to,
      now,
      alarms: [
        alarm({
          kind: "telemetry_index",
          subject: "cloud",
          problemStartedAt: at(5, 1, 0),
          openedAt: at(5, 1, 30),
          closedAt: at(5, 2, 0),
        }),
        alarm({
          kind: "telemetry_sourcetype",
          subject: "cloud/aws:cloudtrail",
          problemStartedAt: at(5, 1, 30),
          openedAt: at(5, 2, 0),
          closedAt: at(5, 2, 30),
        }),
      ],
      situations: [],
      watched: [],
    });
    expect(k.blind).toMatchObject({
      sourceMinutes: 90,
      sources: 1,
      worst: [{ subject: "index cloud", minutes: 90 }],
    });
  });
  it("months are whole UTC months; anything else is refused", () => {
    expect(monthRange("2026-11")).toEqual({
      from: at(1),
      to: new Date(Date.UTC(2026, 11, 1)),
    });
    expect(monthRange("2026-13")).toBeNull();
    expect(monthRange("x")).toBeNull();
  });
});
