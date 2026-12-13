import { fromRecords, valuesOf, type RecordRow } from "./ingest";
import { parseChange } from "../connectors/splunk-changes";
import { readFileSync } from "node:fs";
import { RECORDED_TABLES, writesRecorded } from "../request-context";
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

  it("hides or keeps only routine AWS calls on request", () => {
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

describe("configuration changes recorded by the database", () => {
  const row = (o: Partial<RecordRow>): RecordRow => ({ id: "7", at: "2026-12-14T10:00:00Z", table_name: "servers", row_key: "s1", label: "web-01", customer_id: "c1", customer: "Aster", op: "updated", before: { address: "10.0.0.1" }, after: { address: "10.0.0.2" }, request_id: "r1", actor_user_id: null, actor: null, actor_role: null, origin: "worker:discovery", ...o });
  it("has a trigger for every table the code hands its author to", () => {
    const sql = readFileSync(`${__dirname}/../../migrations/202612311600_accountability.sql`, "utf8");
    expect([...sql.matchAll(/CREATE TRIGGER record_change AFTER INSERT OR UPDATE OR DELETE ON (\w+)/g)].map((m) => m[1]).sort()).toEqual([...RECORDED_TABLES].sort());
    expect(writesRecorded("UPDATE servers SET address = $1")).toBe(true);
    expect(writesRecorded("INSERT INTO server_access_checks (a) VALUES (1)")).toBe(true);
    expect(writesRecorded("INSERT INTO assurance_results (a) VALUES (1)")).toBe(false);
    expect(writesRecorded("SELECT * FROM servers")).toBe(false);
  });
  it("names the job that did it, and nobody when it happened without OpsX", () => {
    expect(fromRecords([row({})])).toMatchObject({ action: "server.updated", actor: "system:worker:discovery", actor_type: "system", customer: "Aster", before: { address: "10.0.0.1" }, after: { address: "10.0.0.2" } });
    const out = fromRecords([row({ origin: null, request_id: null })]);
    expect(out).toMatchObject({ actor: null, actor_type: "unknown" });
    expect(String(out.evidence.note)).toMatch(/can't say who/);
  });
  it("puts many rows of one job into one entry, for one customer only when all are theirs", () => {
    const e = fromRecords([row({}), row({ id: "8", row_key: "s2", label: "web-02", customer_id: "c2" })]);
    expect(e.resources).toHaveLength(2);
    expect(e.customer_id).toBeNull();
    expect(Object.keys(e.after as object)).toEqual(["server web-01", "server web-02"]);
  });
  it("gives an audit entry the values its request changed, unless it brought its own", () => {
    const a = { id: "1", at: new Date(), actor_user_id: "u", actor_label: "eve", action: "server.updated", target_type: "server", target_id: "s1", ip: null, customer: null, changes: [row({})], actor_role: "engineer", origin: "web", correlation_id: "r1" };
    expect(fromAudit({ ...a, detail: {} })).toMatchObject({ before: { address: "10.0.0.1" }, after: { address: "10.0.0.2" }, customer_id: "c1", evidence: { role: "engineer", origin: "web", correlation_id: "r1" } });
    expect(fromAudit({ ...a, detail: { before: { x: 1 }, after: { x: 2 } } })).toMatchObject({ before: { x: 1 }, after: { x: 2 } });
  });
  it("shortens long texts and never shows a key", () => {
    expect(JSON.stringify(valuesOf([row({ after: { notes: "x".repeat(900), v: "AKIA" + "ABCDEFGHIJKLMNOP" } })]))).not.toMatch(/x{400}|AKIA/);
  });
});

describe("changes made in Splunk itself", () => {
  const ev = (path: string, p: object[]) => JSON.stringify({ datetime: "12-14-2026 10:00:00.000 +0000", data: { path, action: "update", epoch_time: "1797242400", changes: [{ stanza: "tcpout", properties: p }] } });
  it("keeps file, stanza, old and new value, hides secrets, names nobody", () => {
    const [c] = parseChange(ev("/opt/splunk/etc/system/local/outputs.conf", [{ name: "server", old_value: "a:9997", new_value: "b:9997" }, { name: "sslPassword", old_value: "1", new_value: "2" }]));
    expect(c).toMatchObject({ stanza: "tcpout", before: { server: "a:9997", sslPassword: "[hidden]" }, after: { server: "b:9997", sslPassword: "[hidden]" } });
  });
  it("leaves out files Splunk writes by itself, and anything it can't read", () => {
    expect(parseChange(ev("/opt/splunk/etc/apps/learned/local/props.conf", []))).toEqual([]);
    expect(parseChange("not json")).toEqual([]);
  });
});
