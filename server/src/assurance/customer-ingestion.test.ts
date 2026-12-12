import { describe, expect, it } from "vitest";
import { splitUsage } from "./customer-ingestion.controller";

describe("splitUsage (ingestion analysis)", () => {
  const rows = [
    { period: "today", index: "win", host: "dc01", sourcetype: "WinEventLog", mib: 30 },
    { period: "today", index: "win", host: "", sourcetype: "", mib: 5 },
    { period: "yesterday", index: "win", host: "dc01", sourcetype: "WinEventLog", mib: 20 },
    { period: "week", index: "win", host: "dc01", sourcetype: "WinEventLog", mib: 140 },
    { period: "week", index: "fw", host: "fw01", sourcetype: "pan:traffic", mib: 70 },
  ];
  it("adds periods per contributor and averages the week per day", () => {
    const s = splitUsage(rows);
    expect(s.hosts[0]).toEqual({ name: "dc01", today: 30, yesterday: 20, weekAvg: 20 });
    expect(s.hosts.find((h) => h.name === "fw01")).toEqual({ name: "fw01", today: 0, yesterday: 0, weekAvg: 10 });
    expect(s.totals).toEqual({ today: 35, yesterday: 20, weekAvg: 30 });
  });
  it("keeps squashed rows unattributed instead of inventing a name", () => {
    const s = splitUsage(rows);
    expect(s.unattributed.host.today).toBe(5);
    expect(s.unattributed.sourcetype.today).toBe(5);
    expect(s.hosts.some((h) => h.name === "")).toBe(false);
    expect(s.indexes.find((i) => i.name === "win")!.today).toBe(35);
  });
});
