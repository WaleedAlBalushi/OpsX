import { describe, expect, it } from "vitest";
import { normalizeEnv, overrideProblem, type OverrideCase } from "./override";

const base: OverrideCase = { role: "admin", userId: "a", requestedBy: "a", status: "pending_approval", risk: "high", environment: "lab", allowed: ["lab"] };

describe("Admin Override rules (ADR-0013)", () => {
  it("an admin may authorize their own high-risk lab operation", () => {
    expect(overrideProblem(base)).toBeNull();
  });
  it("only admins; SOC leads, engineers and viewers never self-authorize", () => {
    for (const role of ["soc_lead", "engineer", "viewer"]) expect(overrideProblem({ ...base, role })).toMatch(/Only an admin/);
  });
  it("only for the admin's own request (others' requests get a normal approval)", () => {
    expect(overrideProblem({ ...base, requestedBy: "someone-else" })).toMatch(/only for your own request/);
  });
  it("never for production, an unknown environment, or one not permitted", () => {
    expect(overrideProblem({ ...base, environment: "production", allowed: ["lab", "production"] })).toMatch(/Production operations always need an independent approver/);
    expect(overrideProblem({ ...base, environment: null })).toMatch(/doesn't know this target's environment/);
    expect(overrideProblem({ ...base, environment: "staging" })).toMatch(/permitted only in lab; this target is staging/);
    expect(overrideProblem({ ...base, allowed: [] })).toMatch(/no environment/);
  });
  it("never for critical risk, and only while waiting for a decision", () => {
    expect(overrideProblem({ ...base, risk: "critical" })).toMatch(/two independent approvers/);
    expect(overrideProblem({ ...base, status: "queued" })).toMatch(/isn't waiting/);
  });
  it("reads AWS environment tags the way people write them", () => {
    expect(normalizeEnv("Prod")).toBe("production");
    expect(normalizeEnv(" LAB ")).toBe("lab");
    expect(normalizeEnv("stg")).toBe("staging");
    expect(normalizeEnv("")).toBeNull();
    expect(normalizeEnv(null)).toBeNull();
  });
});
