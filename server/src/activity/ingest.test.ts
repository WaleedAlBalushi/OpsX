import { describe, expect, it } from "vitest";
import { csvCell, filters } from "./activity.controller";
import {
  canonical,
  categoryOfAudit,
  fromAudit,
  fromResourceChange,
  fromRun,
  fromTrail,
  hashOf,
  verifyChain,
  type ActivityIn,
} from "./ingest";

const at = new Date("2026-11-16T10:00:00.123Z");
const audit = (action: string, detail: Record<string, unknown> = {}) =>
  fromAudit({
    id: "7",
    at,
    actor_user_id: "u1",
    actor_label: "eng@example.org",
    action,
    target_type: "workflow_run",
    target_id: "r1",
    detail,
    ip: "10.0.0.1",
    customer: null,
  });

function chain(events: ActivityIn[]) {
  let prev: string | null = null;
  return events.map((e, i) => {
    const hash = hashOf(prev, e);
    const row = { ...e, id: String(i + 1), prev_hash: prev, hash };
    prev = hash;
    return row;
  });
}

describe("activity hashing", () => {
  it("is independent of key order (JSONB reorders keys)", () => {
    expect(canonical({ b: 1, a: { d: [2, { y: 1, x: null }], c: "s" } })).toBe(
      canonical({ a: { c: "s", d: [2, { x: null, y: 1 }] }, b: 1 }),
    );
    const e = audit("workflow.run");
    const read = JSON.parse(JSON.stringify(e)) as ActivityIn; // as read back: dates become strings
    expect(hashOf(null, read)).toBe(hashOf(null, e));
    // The database returns every unset column as NULL.
    const fromDb = { ...read, before: null, after: null, requested: null, customer: null } as ActivityIn;
    expect(hashOf(null, fromDb)).toBe(hashOf(null, e));
  });

  it("detects an edited row and a removed row", () => {
    const rows = chain([audit("a.one"), audit("a.two"), audit("a.three")]);
    expect(verifyChain(rows, undefined).ok).toBe(true);
    const edited = rows.map((r) =>
      r.id === "2" ? { ...r, actor: "someone@else" } : r,
    );
    expect(verifyChain(edited, undefined)).toMatchObject({
      ok: false,
      badId: "2",
    });
    const gap = [rows[0]!, rows[2]!];
    expect(verifyChain(gap, undefined)).toMatchObject({
      ok: false,
      badId: "3",
    });
  });

  it("accepts a chain whose oldest rows were removed by retention", () => {
    const rows = chain([audit("a.one"), audit("a.two"), audit("a.three")]);
    expect(verifyChain(rows.slice(1), undefined).ok).toBe(true);
  });
});

describe("activity mappers", () => {
  it("classifies OpsX audit actions", () => {
    expect(categoryOfAudit("auth.login_failed")).toBe("access");
    expect(categoryOfAudit("aws.resource_viewed")).toBe("view");
    expect(categoryOfAudit("workflow_approval.approved")).toBe("workflow");
    expect(categoryOfAudit("change.requested")).toBe("change");
    expect(categoryOfAudit("connection.created")).toBe("opsx");
    expect(audit("auth.login_failed").result).toBe("failed");
    expect(audit("workflow.run").run_id).toBe("r1");
  });

  it("keeps CloudTrail calls as calls, with action and outcome", () => {
    const e = fromTrail(
      {
        account_id: "acc",
        account: "123456789012",
        event_id: "ev1",
        region: "eu-north-1",
        event_time: at,
        event_name: "StopInstances",
        event_source: "ec2.amazonaws.com",
        actor: "arn:aws:iam::123456789012:user/alice",
        actor_type: "IAMUser",
        source_ip: "1.2.3.4",
        outcome: "failed",
        error_code: "UnauthorizedOperation",
        resources: [{ type: "AWS::EC2::Instance", name: "i-1" }],
        refreshed: [],
      },
      { customer_id: null, customer: null },
    );
    expect(e).toMatchObject({
      category: "aws_call",
      action: "ec2:StopInstances",
      result: "failed",
      source_event_id: "acc:ev1",
      resources: [{ id: "i-1" }],
    });
  });

  it("never invents the actor of a confirmed change", () => {
    const e = fromResourceChange(
      {
        id: "5",
        account_id: "acc",
        account: "123456789012",
        region: "eu-north-1",
        type: "ec2_instance",
        resource_id: "i-1",
        name: "splunk-01",
        kind: "changed",
        at,
        source: "opsx_diff",
        fields: ["instance_type"],
        before: { instance_type: "t3.large" },
        after: { instance_type: "t3.xlarge" },
      },
      { customer_id: null, customer: null },
    );
    expect(e.actor).toBeNull();
    expect(e.category).toBe("aws_config");
    expect(e.before).toEqual({ instance_type: "t3.large" });
  });

  it("maps workflow run results", () => {
    const run = (status: string) =>
      fromRun({
        id: "r1",
        number: 3,
        workflow_id: "w1",
        workflow: "Restart check",
        mode: "run",
        trigger: "manual",
        status,
        started_by: "u1",
        starter: "eng@example.org",
        finished_at: at,
        targets: 2,
        error: null,
      }).result;
    expect(
      ["completed", "partial", "timed_out", "cancelled", "weird"].map(run),
    ).toEqual(["succeeded", "partial", "failed", "cancelled", "unknown"]);
  });
});

describe("activity API helpers", () => {
  it("hides sign-in activity from non-leads and validates filters", () => {
    expect(filters({}, false).where).toContain("e.category <> 'access'");
    expect(filters({}, true).where).toBe("");
    expect(() => filters({ source: "nope" }, true)).toThrow();
    expect(() => filters({ from: "yesterday-ish" }, true)).toThrow();
    const f = filters({ q: "100%_", result: "failed" }, true);
    expect(f.params).toEqual([["failed"], "%100\\%\\_%"]);
  });

  it("hides or keeps only routine AWS calls on request (Phase 5 C4)", () => {
    const hide = filters({ routine: "hide" }, true);
    expect(hide.where).toContain("NOT (e.action = ANY($1))");
    expect(hide.params[0]).toContain("ssm:UpdateInstanceInformation");
    expect(filters({ routine: "only" }, true).where).toContain("e.action = ANY($1)");
    expect(() => filters({ routine: "maybe" }, true)).toThrow();
  });

  it("neutralizes spreadsheet formulas in CSV", () => {
    expect(csvCell("=HYPERLINK(1)")).toBe(`"'=HYPERLINK(1)"`);
    expect(csvCell('say "hi"')).toBe(`"say ""hi"""`);
    expect(csvCell(null)).toBe(`""`);
  });
});
