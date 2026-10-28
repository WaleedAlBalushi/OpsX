import { describe, expect, it } from "vitest";
import { explainUsage } from "./investigate";

const M = 1024 * 1024;
const row = (
  day: "today" | "yesterday",
  sourcetype: string,
  host: string,
  mib: number,
) => ({
  day,
  sourcetype,
  host,
  bytes: mib * M,
});

describe("why is ingestion high", () => {
  const rows = [
    row("today", "osquery:results", "PCERF-L", 12),
    row("today", "stream:tcp", "hoth", 6),
    row("today", "syslog", "", 2),
    row("yesterday", "osquery:results", "PCERF-L", 3),
    row("yesterday", "stream:tcp", "hoth", 5),
  ];
  const hours = [
    { start: new Date("2026-10-28T01:00:00Z"), bytes: 2 * M },
    { start: new Date("2026-10-27T21:00:00Z"), bytes: 1 * M },
  ];
  const why = explainUsage(rows, hours);

  it("compares the same window with yesterday and names the largest and fastest-growing source", () => {
    expect(why.todayMib).toBe(20);
    expect(why.yesterdayMib).toBe(8);
    expect(why.summary).toBe(
      "Same time yesterday: 8 MiB, today 20 MiB (+150%). Largest: sourcetype osquery:results (60%), host PCERF-L (60%). " +
        "Biggest increase: osquery:results 3 → 12 MiB.",
    );
  });
  it("labels an empty host instead of hiding it", () => {
    expect(why.hosts.map((h) => h.name)).toContain("(not recorded by Splunk)");
  });
  it("orders hours oldest first", () => {
    expect(why.hours.map((h) => h.start)).toEqual([
      "2026-10-27T21:00:00.000Z",
      "2026-10-28T01:00:00.000Z",
    ]);
  });
  it("says when nothing was counted yesterday", () => {
    expect(explainUsage([row("today", "a", "b", 1)], []).summary).toMatch(
      /^Nothing was counted at the same time yesterday\./,
    );
  });
});
