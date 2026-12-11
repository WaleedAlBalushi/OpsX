import { describe, expect, it } from "vitest";
import { kindOf, services, tally } from "./account-coverage";

const row = (collector: string, region: string, state: string, cause?: string, extra: Record<string, unknown> = {}) => ({
  collector, region, state, error: null, missing_action: null, last_success: null,
  denial: cause ? { cause, label: cause, fix: `fix ${cause}`, iamFixes: cause === "missing_allow" } : null, ...extra,
});

describe("kindOf: one plain cause per read", () => {
  it.each([
    [row("x", "r", "complete"), "ok"],
    [row("x", "r", "partial"), "ok"],
    [row("x", "r", "denied", "scp"), "org"],
    [row("x", "r", "denied", "missing_allow"), "iam"],
    [row("x", "r", "denied", "explicit_identity"), "iam"],
    [row("x", "r", "failed", "plan_required"), "plan"],
    [row("x", "r", "failed", "temporary"), "temporary"],
    [row("x", "r", "failed"), "temporary"],
    [row("x", "r", "not_enabled"), "not_enabled"],
    [row("x", "r", "not_supported"), "unsupported"],
    [row("x", "r", "denied"), "unknown"],
    [row("x", "r", "never"), "never"],
  ] as const)("%o -> %s", (r, k) => expect(kindOf(r)).toBe(k));
  it("a collector switched off is off whatever its last state", () => expect(kindOf(row("x", "r", "denied", "scp"), true)).toBe("off"));
});

describe("services: worst cause over the Regions, IAM actions only for IAM", () => {
  const cols = [
    { id: "guardduty.findings", title: "GuardDuty", categoryLabel: "Security", scope: "regional" as const },
    { id: "kms.keys", title: "KMS", categoryLabel: "Security", scope: "regional" as const },
    { id: "health.events", title: "Health", categoryLabel: "Monitoring", scope: "global" as const },
    { id: "ec2.instances", title: "EC2", categoryLabel: "Compute", scope: "regional" as const },
  ];
  const rows = [
    row("guardduty.findings", "a", "denied", "scp", { missing_action: "guardduty:ListDetectors" }),
    row("guardduty.findings", "b", "denied", "scp", { missing_action: "guardduty:ListDetectors" }),
    row("kms.keys", "a", "complete"),
    row("kms.keys", "b", "denied", "missing_allow", { missing_action: "kms:ListKeys" }),
    row("health.events", "global", "failed", "plan_required"),
    row("ec2.instances", "a", "complete"),
  ];
  const list = services(cols, rows, ["a", "b"], "global", []);
  it("classifies each service", () => {
    expect(list.map((s) => [s.id, s.kind])).toEqual([["guardduty.findings", "org"], ["kms.keys", "iam"], ["health.events", "plan"], ["ec2.instances", "never"]]);
  });
  it("never asks for IAM actions an SCP refused", () => {
    expect(list[0]!.refused).toEqual([]);
    expect(list[1]!.refused).toEqual(["kms:ListKeys"]);
  });
  it("a Region with no record is not read yet, not readable", () => expect(list[3]!.cells.map((c) => c.kind)).toEqual(["ok", "never"]));
  it("counts what needs someone separately from what only informs", () => {
    const t = tally(list);
    expect(t).toMatchObject({ total: 4, on: 4, readable: 0, problems: 2 });
  });
});
