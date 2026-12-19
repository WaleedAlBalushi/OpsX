import { describe, expect, it } from "vitest";
import { evidenceOf, instanceHealth, type HealthInput } from "./health";
import { isCritical } from "./monitor";
import { metricQueries, normalizeStatus, pointsFrom } from "./reads";

const now = Date.UTC(2026, 10, 22, 12, 0);
const minsAgo = (m: number) => new Date(now - m * 60_000);
const ok = { state: "running", instanceStatus: "ok", systemStatus: "ok", ebsStatus: "ok", failing: [], events: [] };
const base = (over: Partial<HealthInput> = {}): HealthInput => ({
  state: "running",
  status: ok,
  statusAt: minsAgo(3),
  coverage: { state: "complete", lastSuccess: minsAgo(3) },
  alarms: [],
  now,
  ...over,
});

describe("evidence", () => {
  it("is fresh only within 15 minutes, and names denied and failed reads", () => {
    expect(evidenceOf(base())).toBe("fresh");
    expect(evidenceOf(base({ statusAt: minsAgo(16) }))).toBe("stale");
    expect(evidenceOf(base({ statusAt: null, coverage: null }))).toBe("never");
    expect(evidenceOf(base({ coverage: { state: "denied", lastSuccess: null } }))).toBe("denied");
    expect(evidenceOf(base({ statusAt: minsAgo(40), coverage: { state: "failed", lastSuccess: minsAgo(40) } }))).toBe(
      "failed",
    );
  });
});

describe("instance health", () => {
  it("healthy needs fresh evidence and passing checks", () => {
    expect(instanceHealth(base())).toMatchObject({ condition: "healthy", evidence: "fresh" });
  });

  it("no fresh evidence is unknown, never healthy, even if the last read was fine", () => {
    for (const over of [
      { statusAt: minsAgo(30) },
      { statusAt: null },
      { coverage: { state: "denied", lastSuccess: null } },
    ]) {
      const h = instanceHealth(base(over));
      expect(h.condition).toBe("unknown");
      expect(h.reasons[0]).toBeTruthy();
    }
  });

  it("an impaired check is broken and says which", () => {
    const h = instanceHealth(base({ status: { ...ok, systemStatus: "impaired", failing: ["reachability: failed"] } }));
    expect(h.condition).toBe("broken");
    expect(h.reasons.join(" ")).toMatch(/System status check is impaired/);
    expect(h.reasons.join(" ")).toMatch(/reachability/);
  });

  it("stopped is not running (not broken, not healthy)", () => {
    expect(instanceHealth(base({ state: "stopped", status: { state: "stopped" } })).condition).toBe("not_running");
  });

  it("checks still initializing are unknown", () => {
    expect(instanceHealth(base({ status: { ...ok, instanceStatus: "initializing" } })).condition).toBe("unknown");
  });

  it("scheduled events and alarms in ALARM degrade, with their names", () => {
    const h = instanceHealth(
      base({
        status: {
          ...ok,
          events: [{ code: "system-reboot", description: "maintenance", notBefore: "2026-11-25T00:00:00.000Z" }],
        },
        alarms: [
          { name: "cpu-high", state: "ALARM" },
          { name: "disk", state: "INSUFFICIENT_DATA" },
        ],
      }),
    );
    expect(h.condition).toBe("degraded");
    expect(h.reasons.join(" ")).toMatch(/system-reboot/);
    expect(h.reasons.join(" ")).toMatch(/cpu-high/);
    expect(h.reasons.join(" ")).not.toMatch(/disk/);
  });
});

describe("monitoring reads (ported)", () => {
  it("one query per metric per instance, mapped back by id", () => {
    const q = metricQueries(["i-a", "i-b"]);
    expect(q).toHaveLength(8);
    const pts = pointsFrom(
      ["i-a", "i-b"],
      [
        { Id: "cpu_1", Timestamps: [new Date(now)], Values: [42] },
        { Id: "net_in_0", Timestamps: [new Date(now)], Values: [Number.NaN] },
        { Id: "bogus", Timestamps: [new Date(now)], Values: [1] },
      ],
    );
    expect(pts).toEqual([{ instanceId: "i-b", metric: "cpu", at: new Date(now).toISOString(), value: 42 }]);
  });

  it("status rows list the failing checks", () => {
    const s = normalizeStatus({
      InstanceId: "i-1",
      InstanceState: { Name: "running" },
      SystemStatus: { Status: "impaired", Details: [{ Name: "reachability", Status: "failed" }] },
      InstanceStatus: { Status: "ok" },
    });
    expect(s).toMatchObject({ id: "i-1", systemStatus: "impaired", failing: ["reachability: failed"] });
  });

  it("only the opsx:monitoring=critical tag asks for 5-minute metrics", () => {
    expect(isCritical({ "opsx:monitoring": "Critical" })).toBe(true);
    expect(isCritical({ Name: "x" })).toBe(false);
    expect(isCritical(null)).toBe(false);
  });
});
