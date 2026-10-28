import { describe, expect, it } from "vitest";
import indexes from "../../test/fixtures/splunk/data-indexes.json";
import activity from "../../test/fixtures/splunk/search-index-activity.json";
import monitor from "../../test/fixtures/splunk/search-monitor-records.json";
import { parseResults } from "./splunk";
import {
  isIndexName,
  monitorSpl,
  nativeUsageSpl,
  parseIndexActivity,
  parseIndexConfigs,
  parseMonitorRecords,
  readLastEvent,
  readMonitorRecords,
} from "./splunk-reads";

describe("splunk discovery parsers", () => {
  it("reads the recorded central-monitor record exactly, units in MiB", () => {
    expect(parseMonitorRecords(parseResults(monitor)!)).toEqual([
      {
        time: new Date("2026-10-28T06:46:26Z"),
        customer: "Aster Finance",
        customerIndex: "opsx_aster",
        planMib: 20,
        usedMib: 17.617,
        usagePercent: 88.08,
        collectionStatus: "AVAILABLE",
        monitorStatus: "WARNING",
        dayUtc: "2026-10-28",
      },
    ]);
  });
  it("reads index activity and drops invalid index names", () => {
    expect(parseIndexActivity(parseResults(activity)!)).toEqual([
      {
        index: "opsx_aster",
        events24h: 53075,
        lastBucket: new Date(1793170740 * 1000),
        activeMinutes: 1440,
        maxGapSeconds: 60,
      },
    ]);
  });
  it("reads retention in days and skips internal and disabled indexes", () => {
    expect(parseIndexConfigs(indexes)).toEqual([
      {
        index: "opsx_aster",
        retentionDays: 2184,
        maxSizeMb: 500000,
        currentSizeMb: 412,
        oldestEvent: new Date("2026-10-20T08:00:00Z"),
        newestEvent: new Date("2026-10-28T06:58:00Z"),
      },
    ]);
    expect(parseIndexConfigs({ nope: 1 })).toBeNull();
  });
});

describe("search safety", () => {
  it("accepts only plain index names", () => {
    expect(isIndexName("opsx_aster")).toBe(true);
    expect(isIndexName("cust-01")).toBe(true);
    for (const bad of ['a" | delete', "a b", "", "x*", "-lead"]) expect(isIndexName(bad)).toBe(false);
  });
  it("puts the index name only inside quotes", () => {
    expect(monitorSpl("opsx_aster")).toContain('customer_index="opsx_aster"');
    expect(nativeUsageSpl("opsx_aster")).toContain('idx="opsx_aster"');
  });
  it("refuses an unsafe index name before any request is made", async () => {
    const t = { host: "203.0.113.1", port: 1, useTls: false, tlsFingerprint: null, username: null, token: "x" };
    expect(await readMonitorRecords(t, 'x" | delete')).toMatchObject({ ok: false, kind: "bad_response" });
    expect(await readLastEvent(t, "a b")).toMatchObject({ ok: false, kind: "bad_response" });
  });
});
