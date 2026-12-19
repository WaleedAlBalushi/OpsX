import { describe, expect, it } from "vitest";
import indexes from "../../test/fixtures/splunk/data-indexes.json";
import activity from "../../test/fixtures/splunk/search-index-activity.json";
import monitor from "../../test/fixtures/splunk/search-monitor-records.json";
import { parseResults } from "./splunk";
import {
  isIndexName,
  isSourceValue,
  licenceUsageSpl,
  monitorSpl,
  parseHealth,
  parseHostMetrics,
  parseIndexActivity,
  parseIndexConfigs,
  parseLatest,
  parseMonitorRecords,
  parseSourceActivity,
  readLatest,
  readLicenceUsage,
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
        pauseSeconds: null,
        gaps: 0,
        typicalGapSeconds: null,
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
    for (const bad of ['a" | delete', "a b", "", "x*", "-lead"])
      expect(isIndexName(bad)).toBe(false);
  });
  it("puts the index name only inside quotes", () => {
    expect(monitorSpl("opsx_aster")).toContain('customer_index="opsx_aster"');
    expect(licenceUsageSpl("opsx_aster")).toContain('idx="opsx_aster"');
  });
  it("refuses an unsafe index name before any request is made", async () => {
    const t = {
      host: "203.0.113.1",
      port: 1,
      useTls: false,
      tlsFingerprint: null,
      username: null,
      token: "x",
    };
    expect(await readMonitorRecords(t, 'x" | delete')).toMatchObject({
      ok: false,
      kind: "bad_response",
    });
    expect(await readLatest(t, "a b")).toMatchObject({
      ok: false,
      kind: "bad_response",
    });
    expect(
      await readLicenceUsage(t, "a b", new Date(0), new Date()),
    ).toMatchObject({ ok: false, kind: "bad_response" });
  });
  it("keeps only printable, short host and sourcetype values", () => {
    expect(isSourceValue("WinEventLog:Security")).toBe(true);
    expect(isSourceValue("PCERF-L.froth.ly")).toBe(true);
    for (const bad of ["", " lead", "a\nb", "x".repeat(201), 5])
      expect(isSourceValue(bad)).toBe(false);
  });
});

describe("sources and health", () => {
  it("reads host activity per index", () => {
    const rows = [
      {
        index: "opsx_aster",
        host: "PCERF-L",
        events: "120",
        last_bucket: "1793170740",
        max_gap_s: "300",
        pause_s: "120",
        gaps: "40",
      },
      { index: "opsx_aster", host: "bad\nhost", events: "1" },
    ];
    expect(parseSourceActivity(rows, "host")).toEqual([
      {
        index: "opsx_aster",
        value: "PCERF-L",
        events24h: 120,
        lastBucket: new Date(1793170740 * 1000),
        maxGapSeconds: 300,
        pauseSeconds: 120,
        gaps: 40,
        typicalGapSeconds: null,
      },
    ]);
  });
  it("reads the newest event per host and sourcetype", () => {
    expect(
      parseLatest([
        { host: "h", sourcetype: "syslog", last_time: "1793170740" },
        { host: "h" },
      ]),
    ).toEqual([
      { host: "h", sourcetype: "syslog", last: new Date(1793170740 * 1000) },
    ]);
  });
  // Synthetic shape (not yet recorded from the lab): categories hold features, leaves carry a colour.
  it("flattens the health report to leaf features with their reasons", () => {
    const body = {
      entry: [
        {
          content: {
            health: "red",
            features: {
              "Index Processor": {
                health: "red",
                features: {
                  "Disk Space": {
                    health: "red",
                    reasons: {
                      red: {
                        a: { indicator: "x", reason: "Free space is low." },
                      },
                    },
                  },
                  Buckets: { health: "green" },
                },
              },
            },
          },
        },
      ],
    };
    expect(parseHealth(body)).toEqual({
      health: "red",
      features: [
        {
          name: "Index Processor › Disk Space",
          health: "red",
          reasons: ["Free space is low."],
        },
        { name: "Index Processor › Buckets", health: "green", reasons: [] },
      ],
    });
    expect(parseHealth({ entry: [{}] })).toBeNull();
  });
});

describe("server resources", () => {
  // Synthetic rows in the shape of the stats searches above (not yet recorded from the lab).
  it("combines CPU, memory and disk per host; missing values stay null", () => {
    const m = parseHostMetrics(
      [
        {
          host: "splunk01",
          t: "1793170740",
          cpu_sys: "3.5",
          cpu_user: "20.1",
          mem_mb: "15884",
          mem_used_mb: "9120.5",
          load: "0.42",
        },
      ],
      [
        {
          host: "splunk01",
          mount: "/",
          capacity_mb: "19800",
          available_mb: "7900",
          t: "1793170740",
        },
        { host: "server02", mount: "/", capacity_mb: "19800" },
      ],
    );
    expect(m[0]).toMatchObject({
      host: "splunk01",
      cpuPercent: 23.6,
      memUsedMb: 9120.5,
      memTotalMb: 15884,
      load1m: 0.42,
    });
    expect(m[0].partitions[0]).toMatchObject({
      mount: "/",
      capacityMb: 19800,
      availableMb: 7900,
    });
    expect(m[1]).toMatchObject({
      host: "server02",
      cpuPercent: null,
      memUsedMb: null,
    });
    expect(m[1].partitions[0].availableMb).toBeNull();
  });
});
