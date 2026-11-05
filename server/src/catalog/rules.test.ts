import { describe, expect, it } from "vitest";
import {
  canApprove,
  checkParams,
  diffAgreement,
  KIND_INFO,
  ReqLike,
  todayIn,
} from "./rules";

// Service catalog (R4 Step A): values per requirement type, contract vs operational approvals, who may approve.

describe("requirement values", () => {
  it("accepts a firewall count with suggested log types, refuses a missing quantity", () => {
    expect(
      checkParams("source_count", {
        quantity: 5,
        label: "firewalls",
        logTypes: ["pan:*", "fortigate*"],
      }),
    ).toBeNull();
    expect(checkParams("source_count", { label: "firewalls" })).toMatch(
      /quantity/,
    );
    expect(
      checkParams("source_count", {
        quantity: 5,
        label: "fw",
        logTypes: ['bad"quote'],
      }),
    ).toMatch(/logTypes/);
  });
  it("needs a seen-within window for an event-driven log type (never judged by silence alone)", () => {
    expect(
      checkParams("event_logtype", {
        logTypes: ["pan:threat"],
        seenWithinDays: 14,
      }),
    ).toBeNull();
    expect(checkParams("event_logtype", { logTypes: ["pan:threat"] })).toMatch(
      /seenWithinDays/,
    );
  });
  it("checks levels, allowance, retention, targets and manual text", () => {
    expect(checkParams("reporting_level", { level: "critical" })).toBeNull();
    expect(checkParams("reporting_level", { level: "urgent" })).toMatch(
      /level/,
    );
    expect(checkParams("ingestion_allowance", { mibPerDay: 2048 })).toBeNull();
    expect(checkParams("retention", { days: 0 })).toMatch(/days/);
    expect(checkParams("response_targets", {})).toMatch(/mtta/);
    expect(
      checkParams("manual", {
        text: "Monthly service review",
        reviewEveryDays: 30,
      }),
    ).toBeNull();
  });
  it("marks quantities, allowance, retention, targets and manual promises as contractual; levels and log types as operational", () => {
    expect(KIND_INFO.source_count.contractual).toBe(true);
    expect(KIND_INFO.retention.contractual).toBe(true);
    expect(KIND_INFO.reporting_level.contractual).toBe(false);
    expect(KIND_INFO.event_logtype.contractual).toBe(false);
    expect(KIND_INFO.manual.verifiable).toBe(false);
  });
});

describe("which approvals a change needs", () => {
  const header = {
    packageId: "p1",
    contractRef: "C-2026-014",
    contractOwnerId: "u-owner",
    effectiveFrom: null,
    effectiveTo: null,
  };
  const r = (o: Partial<ReqLike>): ReqLike => ({
    key: "fw-count",
    kind: "source_count",
    name: "Approved firewalls",
    params: { quantity: 5, label: "firewalls" },
    contractual: true,
    scope: {},
    ...o,
  });
  const level = r({
    key: "fw-level",
    kind: "reporting_level",
    name: "Reporting level",
    params: { level: "critical" },
    contractual: false,
  });

  it("a first agreement needs the contract owner, and a SOC Lead for its operational requirements", () => {
    const d = diffAgreement(null, { header, reqs: [r({}), level] });
    expect(d.needsContract).toBe(true);
    expect(d.needsOps).toBe(true);
  });
  it("changing a quantity is contractual only", () => {
    const d = diffAgreement(
      { header, reqs: [r({}), level] },
      {
        header,
        reqs: [r({ params: { quantity: 6, label: "firewalls" } }), level],
      },
    );
    expect(d).toMatchObject({ needsContract: true, needsOps: false });
    expect(d.changes[0].what).toBe(
      "Approved firewalls: quantity 5 · label firewalls → quantity 6 · label firewalls",
    );
  });
  it("changing a level or a scope is operational only", () => {
    const d = diffAgreement(
      { header, reqs: [r({}), level] },
      {
        header,
        reqs: [
          r({ scope: { indexes: ["opsx_aster"] } }),
          { ...level, params: { level: "high" } },
        ],
      },
    );
    expect(d).toMatchObject({ needsContract: false, needsOps: true });
  });
  it("removing a contractual requirement or changing the effective date needs the contract owner", () => {
    expect(
      diffAgreement({ header, reqs: [r({}), level] }, { header, reqs: [level] })
        .needsContract,
    ).toBe(true);
    expect(
      diffAgreement(
        { header, reqs: [level] },
        { header: { ...header, effectiveFrom: "2026-12-01" }, reqs: [level] },
      ),
    ).toMatchObject({ needsContract: true, needsOps: false });
  });
  it("nothing changed means nothing to approve", () => {
    expect(
      diffAgreement({ header, reqs: [r({})] }, { header, reqs: [r({})] })
        .changes,
    ).toHaveLength(0);
  });
});

describe("who may approve", () => {
  const lead = { id: "u-lead", role: "soc_lead" as const };
  it("nobody approves their own change, not even an Admin", () => {
    expect(
      canApprove({
        as: "ops",
        user: { id: "a", role: "admin" },
        authorId: "a",
        contractOwnerId: null,
      }),
    ).toMatch(/own/);
  });
  it("a SOC Lead approves operational requirements; an engineer cannot", () => {
    expect(
      canApprove({
        as: "ops",
        user: lead,
        authorId: "x",
        contractOwnerId: null,
      }),
    ).toBeNull();
    expect(
      canApprove({
        as: "ops",
        user: { id: "e", role: "engineer" },
        authorId: "x",
        contractOwnerId: null,
      }),
    ).toMatch(/SOC Lead/);
  });
  it("only the named contract owner (or an Admin) approves contractual commitments", () => {
    expect(
      canApprove({
        as: "contract",
        user: lead,
        authorId: "x",
        contractOwnerId: "u-owner",
      }),
    ).toMatch(/contract owner/);
    expect(
      canApprove({
        as: "contract",
        user: { id: "u-owner", role: "soc_lead" },
        authorId: "x",
        contractOwnerId: "u-owner",
      }),
    ).toBeNull();
    expect(
      canApprove({
        as: "contract",
        user: { id: "z", role: "admin" },
        authorId: "x",
        contractOwnerId: "u-owner",
      }),
    ).toBeNull();
  });
});

describe("effective dates", () => {
  it("uses the customer's own day", () => {
    const t = new Date("2026-11-30T22:30:00Z");
    expect(todayIn("Asia/Bahrain", t)).toBe("2026-12-01");
    expect(todayIn("UTC", t)).toBe("2026-11-30");
  });
});
