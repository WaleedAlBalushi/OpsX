import { describe, expect, it } from "vitest";
import { infrastructureCondition } from "./console.controller";
import { monitoringState } from "./states";

const now = new Date("2026-11-06T12:00:00Z");
const fresh = new Date("2026-11-06T11:55:00Z");

describe("monitoring states", () => {
  it("keeps a proposed item out of the monitored states", () => {
    expect(
      monitoringState({ status: "proposed", condition: null, evaluatedAt: null }, now),
    ).toBe("proposed");
  });

  it("does not call an approved item without a result healthy", () => {
    expect(
      monitoringState({ status: "approved", condition: null, evaluatedAt: null }, now),
    ).toBe("no_check");
  });

  it("separates a failing source from one that cannot be evaluated", () => {
    expect(
      monitoringState({ status: "approved", condition: "broken", evaluatedAt: fresh }, now),
    ).toBe("not_reporting");
    expect(
      monitoringState({ status: "approved", condition: "degraded", evaluatedAt: fresh }, now),
    ).toBe("not_reporting");
    expect(
      monitoringState({ status: "approved", condition: "unknown", evaluatedAt: fresh }, now),
    ).toBe("cannot_evaluate");
  });

  it("treats an old healthy result as not known", () => {
    expect(
      monitoringState(
        { status: "approved", condition: "healthy", evaluatedAt: "2026-11-06T11:40:00Z" },
        now,
      ),
    ).toBe("cannot_evaluate");
  });

  it("counts only a fresh healthy result as reporting", () => {
    expect(
      monitoringState({ status: "approved", condition: "healthy", evaluatedAt: fresh }, now),
    ).toBe("reporting");
  });
});

describe("server resources on the overview", () => {
  it("never calls a missing reading healthy", () => {
    expect(infrastructureCondition(null, true).condition).toBe("unknown");
    expect(infrastructureCondition([{ cpuPercent: 5 }], false).condition).toBe(
      "unknown",
    );
  });

  it("flags low disk as broken and high CPU as degraded", () => {
    expect(
      infrastructureCondition(
        [{ partitions: [{ mount: "/", availableMb: 4000 }] }],
        true,
      ).condition,
    ).toBe("broken");
    expect(
      infrastructureCondition([{ cpuPercent: 95 }], true).condition,
    ).toBe("degraded");
    expect(
      infrastructureCondition(
        [{ cpuPercent: 20, partitions: [{ mount: "/", availableMb: 90000 }] }],
        true,
      ).condition,
    ).toBe("healthy");
  });
});
