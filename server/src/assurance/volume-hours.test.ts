import { describe, expect, it } from "vitest";
import { gapsOf, measuredHours, volumeSeries, type VolumeFacts } from "./volume-hours";

const H = 3_600_000;
const NOW = new Date("2026-12-14T12:20:00Z");
const at = (hoursAgo: number) => Math.floor(NOW.getTime() / H) * H - hoursAgo * H;
const facts = (o: Partial<VolumeFacts> = {}): VolumeFacts => ({ hours: new Map(), worker: new Set(), failed: new Map(), workerSince: at(1000), ...o });

describe("events per hour", () => {
  it("an hour Splunk answered for without events is zero; before its first row nothing is claimed", () => {
    const r = measuredHours([{ start: new Date(at(5)), count: 7 }, { start: new Date(at(3)), count: 2 }], NOW);
    expect(r.map((x) => [x.start.getTime(), x.count])).toEqual([[at(5), 7], [at(4), 0], [at(3), 2], [at(2), 0], [at(1), 0]]);
    expect(measuredHours([], NOW)).toEqual([]);
  });

  it("tells zero from not measured, and says why an hour is missing", () => {
    const s = volumeSeries(facts({
      hours: new Map([[at(4), { events: 0, measured_at: new Date(at(3)) }], [at(3), { events: 9, measured_at: NOW }]]),
      worker: new Set([at(1)]), // a check at 11:xx looks at the hour before
      failed: new Map([[at(0), "Splunk timed out"]]),
    }), 4, NOW);
    expect(s.map((p) => [p.count, p.why])).toEqual([[0, null], [9, null], [null, "Not measured"], [null, "Splunk didn't answer"]]);
    expect(s[1]!.backfilled).toBe(true);
    expect(s[0]!.backfilled).toBe(false);
    expect(volumeSeries(facts(), 2, NOW).map((p) => p.why)).toEqual(["OpsX wasn't running", "OpsX wasn't running"]);
    // Older than the worker's own record: not claimed either way.
    expect(volumeSeries(facts({ workerSince: null }), 1, NOW)[0]!.why).toBe("Not measured");
    expect(gapsOf(s)).toEqual([{ why: "Not measured", hours: 1 }, { why: "Splunk didn't answer", hours: 1 }]);
  });

  it("the normal is the median of the same hour on the earlier days, from three days on", () => {
    const day = (d: number, events: number) => [at(1) - d * 24 * H, { events, measured_at: NOW }] as const;
    expect(volumeSeries(facts({ hours: new Map([day(1, 10), day(2, 30)]) }), 1, NOW)[0]!.normal).toBeNull();
    expect(volumeSeries(facts({ hours: new Map([day(1, 10), day(2, 30), day(3, 20)]) }), 1, NOW)[0]!.normal).toBe(20);
    expect(volumeSeries(facts({ hours: new Map([day(1, 10), day(2, 30), day(3, 20), day(4, 40)]) }), 1, NOW)[0]!.normal).toBe(25);
  });
});
