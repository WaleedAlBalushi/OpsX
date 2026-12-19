import { describe, expect, it } from "vitest";
import { roleFixCommand } from "../connectors/splunk";
import { scopeUsageSpl } from "../connectors/splunk-reads";
import { evaluateAllowance } from "./checks";
import { dailyTotals, resourcesOf, sumParts } from "./customer-usage";

const row = (connectionId: string, fingerprint: string | null, index?: string) => ({ connectionId, name: `Splunk ${connectionId}`, fingerprint, index });

describe("resourcesOf: what counts for a customer", () => {
  it("counts a dedicated Splunk whole and a shared Splunk only for its assigned indexes", () => {
    expect(resourcesOf([row("a", "FA")], [row("s", "FS", "cust_fw"), row("s", "FS", "cust_win")])).toEqual([
      { connectionId: "a", name: "Splunk a", shared: false, indexes: null },
      { connectionId: "s", name: "Splunk s", shared: true, indexes: ["cust_fw", "cust_win"] },
    ]);
  });
  it("never counts the same Splunk twice (two connections with one certificate)", () => {
    expect(resourcesOf([row("a", "F1"), row("b", "F1")], [])).toHaveLength(1);
    // An assigned index on a Splunk already counted whole is not added again.
    expect(resourcesOf([row("a", "F1")], [row("b", "F1", "x")])).toEqual([{ connectionId: "a", name: "Splunk a", shared: false, indexes: null }]);
  });
  it("keeps connections without a certificate apart, and nothing gives nothing", () => {
    expect(resourcesOf([row("a", null), row("b", null)], [])).toHaveLength(2);
    expect(resourcesOf([], [])).toEqual([]);
  });
});

describe("sumParts: today's total", () => {
  const t1 = new Date("2026-12-06T10:00:00Z");
  const t2 = new Date("2026-12-06T10:04:00Z");
  it("adds the parts, and the oldest newest-entry decides freshness", () => {
    expect(sumParts([{ name: "A", mib: 100, lastEntry: t2 }, { name: "B", mib: 50.5, lastEntry: t1 }])).toEqual({ mib: 150.5, lastEntry: t1 });
  });
  it("one unreadable part makes the total unknown, never a smaller number", () => {
    expect(sumParts([{ name: "A", mib: 100, lastEntry: t1 }, { name: "B", error: "permission denied" }])).toEqual({ error: "B: permission denied" });
  });
  it("a part with no log entry today leaves the time unknown", () => {
    expect(sumParts([{ name: "A", mib: 0, lastEntry: null }, { name: "B", mib: 5, lastEntry: t1 }])).toEqual({ mib: 5, lastEntry: null });
  });
});

describe("customer allowance result (evaluateAllowance on the summed usage)", () => {
  const now = new Date("2026-12-06T12:00:00Z");
  const fresh = new Date("2026-12-06T11:58:00Z");
  const run = (usage: Parameters<typeof evaluateAllowance>[0]["usage"]) => evaluateAllowance({ approvedMib: 1000, timeZone: "UTC", usage, now });
  it.each([
    ["healthy", { mib: 500, lastEntry: fresh }],
    ["degraded", { mib: 850, lastEntry: fresh }],
    ["broken", { mib: 1000, lastEntry: fresh }],
    ["unknown", { mib: 10, lastEntry: null }],
    ["unknown", { error: "Splunk B: permission denied" }],
  ] as const)("%s", (condition, usage) => {
    expect(run(usage).condition).toBe(condition);
  });
  it("stale log → Unknown · Stale, even when the last value was fine", () => {
    const r = run({ mib: 10, lastEntry: new Date("2026-12-06T09:00:00Z") });
    expect([r.condition, r.evidence]).toEqual(["unknown", "stale"]);
  });
});

describe("dailyTotals", () => {
  it("sums hours per customer-local day; a day without entries is a gap, not 0", () => {
    const now = new Date("2026-12-06T12:00:00Z");
    const days = dailyTotals(
      [
        { start: new Date("2026-12-04T21:00:00Z"), mib: 1 }, // 5 Dec 01:00 in Muscat (UTC+4)
        { start: new Date("2026-12-06T01:00:00Z"), mib: 2 },
        { start: new Date("2026-12-06T02:00:00Z"), mib: 3 },
      ],
      "Asia/Muscat",
      now,
      3,
    );
    expect(days).toEqual([
      { day: "2026-12-04", mib: null },
      { day: "2026-12-05", mib: 1 },
      { day: "2026-12-06", mib: 5 },
    ]);
  });
});

describe("Splunk searches and the role fix", () => {
  it("counts the whole Splunk or only the given indexes", () => {
    expect(scopeUsageSpl(null)).toContain("stats sum(b) as bytes");
    expect(scopeUsageSpl(["a", "b"])).toContain('sum(eval(if(idx="a" OR idx="b", b, 0)))');
  });
  it("the role fix asks for the password itself and grants only the two read capabilities", () => {
    const c = roleFixCommand(8089);
    expect(c).toContain("https://127.0.0.1:8089/services/authorization/roles/opsx_reader");
    expect(c).toContain("-d capabilities=list_health -d capabilities=license_read");
    expect(c).toContain('-u "$U"');
    expect(c).not.toMatch(/-u "\$U:/);
  });
});
