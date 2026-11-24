import { randomUUID } from "node:crypto";
import type { OpRef } from "@opsx/contracts";
import { createTestDb, type TestDb } from "@opsx/db/test";
import { stateHash, type Ec2Port, type InstanceLive, type PortOptions } from "@opsx/operations";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { closePool } from "../db";
import { opApprovalState, opExecute, opFinish, opLoad, opPrecheck, opVerify } from "./activities";
import { usePortFactoryForTests } from "./port";

// The operation activities on a real (throwaway) PostgreSQL with a fake EC2 (fixture, labelled as such): the D12 demo
// sequence stop → resize → start, the refused-drift and concurrent-lock cases, the kill switch, the policy evaluated
// again at precheck, requester ≠ approver in the database, and tenant isolation.

let t: TestDb;
let org = "";
let A = "";
let B = "";
let conn = "";
let requester = "";
let approver = "";

// --- Fake EC2 (test fixture) ---------------------------------------------------------------------------------------
const instances = new Map<string, InstanceLive>();
const sent: { call: string; id: string; session: string | null; role: string | null }[] = [];
function fakePort(o: PortOptions): Ec2Port & { close(): void } {
  const w = (call: string, id: string, change: (i: InstanceLive) => InstanceLive) => {
    if (!o.write) throw new Error("write without an Operator role");
    sent.push({ call, id, session: o.write.sessionName, role: o.write.target.roleArn });
    instances.set(id, change(instances.get(id)!));
  };
  return {
    region: o.region,
    close: () => undefined,
    instance: async (id) => (instances.has(id) ? structuredClone(instances.get(id)!) : null),
    instanceStatusOk: async () => true,
    volume: async () => null,
    snapshot: async () => null,
    snapshotByTag: async () => null,
    image: async () => null,
    imageByTag: async () => null,
    start: async (id) => w("start", id, (i) => ({ ...i, state: "running" })),
    stop: async (id) => w("stop", id, (i) => ({ ...i, state: "stopped" })),
    reboot: async (id) => w("reboot", id, (i) => i),
    createTags: async (id, tags) => w("tags", id, (i) => ({ ...i, tags: { ...i.tags, ...tags } })),
    createSnapshot: async () => "snap-1",
    modifyInstanceType: async (id, type) => w("resize", id, (i) => ({ ...i, type })),
    createImage: async () => "ami-1",
  };
}

const live = (id: string) => {
  const i = instances.get(id)!;
  return { state: i.state, type: i.type, tags: i.tags };
};

async function newOp(p: {
  action: string;
  tier?: string;
  resource: string;
  input?: Record<string, unknown>;
  hashOf?: Record<string, unknown>;
  approvals?: number;
  status?: string;
  tenant?: string;
}): Promise<OpRef> {
  const tenant = p.tenant ?? A;
  const r = await t.admin.query<{ id: string }>(
    `INSERT INTO operations (org_id, tenant_id, connection_id, region, resource_type, resource_id, resource_name, action, tier, input, risk,
       environment, environment_reason, state_hash, plan, decision, approvals_required, requested_by, idempotency_key, status)
     VALUES ($1, $2, $3, 'eu-north-1', 'ec2_instance', $4, 'demo', $5, $6, $7, 'medium', 'non_production', 'Tag Environment=lab',
       $8, '{"changes":[],"warnings":[],"cost":""}', '{"decision":"allow"}', $9, $10, $11, $12) RETURNING id`,
    [
      org,
      tenant,
      conn,
      p.resource,
      p.action,
      p.tier ?? "routine",
      JSON.stringify(p.input ?? {}),
      stateHash(p.hashOf ?? live(p.resource)),
      p.approvals ?? 0,
      requester,
      randomUUID(),
      p.status ?? "ready",
    ],
  );
  return { orgId: org, tenantId: tenant, operationId: r.rows[0]!.id };
}

const status = async (ref: OpRef) =>
  (
    await t.admin.query<{ status: string; error: string | null }>(
      "SELECT status, error FROM operations WHERE id = $1",
      [ref.operationId],
    )
  ).rows[0]!;
const evidence = async (ref: OpRef) =>
  (
    await t.admin.query<{ action: string }>("SELECT action FROM activity_events WHERE target_id = $1 ORDER BY seq", [
      ref.operationId,
    ])
  ).rows.map((r) => r.action);

/** The workflow's sequence, step by step (the workflow itself is exercised by the smoke test). */
async function runAll(ref: OpRef) {
  const pc = await opPrecheck(ref);
  if (pc.kind !== "ok") return pc;
  const s = await opExecute(ref, 1);
  if (s.kind !== "sent") return s;
  const v = await opVerify(ref, Date.now());
  if ("error" in v || !v.done) return v;
  await opFinish(ref, { status: v.ok ? "succeeded" : "failed", error: null, after: v.observed });
  return { kind: "done" as const, observed: v.observed };
}

beforeAll(async () => {
  t = await createTestDb();
  process.env.OPSX_DATABASE_URL = t.appUrl;
  usePortFactoryForTests(fakePort);
  org = randomUUID();
  A = randomUUID();
  B = randomUUID();
  conn = randomUUID();
  requester = randomUUID();
  approver = randomUUID();
  const env = randomUUID();
  // Fixture rows written as the owner (test setup only).
  await t.admin.query("INSERT INTO organizations (id, name) VALUES ($1, 'Org')", [org]);
  await t.admin.query(
    "INSERT INTO tenants (id, org_id, slug, name) VALUES ($1, $2, 'aster', 'Aster'), ($3, $2, 'cedar', 'Cedar')",
    [A, org, B],
  );
  await t.admin.query(
    "INSERT INTO users (id, org_id, email, name, password_hash) VALUES ($1, $3, 'eng@x.test', 'Eng', 'x'), ($2, $3, 'appr@x.test', 'Appr', 'x')",
    [requester, approver, org],
  );
  await t.admin.query(
    "INSERT INTO role_bindings (org_id, user_id, role, tenant_id) VALUES ($1, $2, 'engineer', $3), ($1, $4, 'approver', $3)",
    [org, requester, A, approver],
  );
  await t.admin.query(
    "INSERT INTO environments (id, org_id, tenant_id, name, kind, classification) VALUES ($1, $2, $3, 'lab', 'aws_account', 'lab')",
    [env, org, A],
  );
  await t.admin.query(
    `INSERT INTO aws_connections (id, org_id, tenant_id, environment_id, aws_account_id, role_arn, external_id, home_region, status, operator_tiers)
     VALUES ($1, $2, $3, $4, '123456789012', 'arn:aws:iam::123456789012:role/OpsX-ReadOnly', $5, 'eu-north-1', 'ok', '{routine,modify}')`,
    [conn, org, A, env, "e".repeat(48)],
  );
  await t.admin.query(
    "INSERT INTO operation_policies (org_id, tenant_id, effect, roles, note) VALUES ($1, $2, 'allow', '{engineer}', 'engineers may change lab')",
    [org, A],
  );
}, 60_000);

beforeEach(async () => {
  sent.length = 0;
  instances.clear();
  instances.set("i-demo", { state: "running", type: "t3.micro", tags: { Environment: "lab", Name: "opsx-demo" } });
  await t.admin.query("UPDATE organizations SET operations_paused = false");
});

afterAll(async () => {
  usePortFactoryForTests(null);
  await closePool();
  await t?.drop();
});

describe("an authorized change (fake EC2)", () => {
  it("stop → resize → start: each sent once through its tier's Operator role as opsx-op-<n>, each verified by its read-back", async () => {
    const stop = await newOp({ action: "ec2.stop", resource: "i-demo" });
    expect(await runAll(stop)).toMatchObject({ kind: "done", observed: { state: "stopped" } });
    const resize = await newOp({
      action: "ec2.resize",
      tier: "modify",
      resource: "i-demo",
      input: { instance_type: "t3.small" },
    });
    expect(await runAll(resize)).toMatchObject({ kind: "done", observed: { type: "t3.small", state: "stopped" } });
    const start = await newOp({ action: "ec2.start", resource: "i-demo" });
    expect(await runAll(start)).toMatchObject({ kind: "done", observed: { state: "running" } });

    const n = async (ref: OpRef) => (await opLoad(ref))!.number;
    expect(sent).toEqual([
      {
        call: "stop",
        id: "i-demo",
        session: `opsx-op-${await n(stop)}`,
        role: "arn:aws:iam::123456789012:role/OpsX-Operator-Routine",
      },
      {
        call: "resize",
        id: "i-demo",
        session: `opsx-op-${await n(resize)}`,
        role: "arn:aws:iam::123456789012:role/OpsX-Operator-Modify",
      },
      {
        call: "start",
        id: "i-demo",
        session: `opsx-op-${await n(start)}`,
        role: "arn:aws:iam::123456789012:role/OpsX-Operator-Routine",
      },
    ]);
    for (const ref of [stop, resize, start]) {
      expect((await status(ref)).status).toBe("succeeded");
      expect(await evidence(ref)).toEqual(["operation.succeeded"]);
    }
    // Finishing twice (a retried activity) records nothing twice, and the lock is gone.
    await opFinish(start, { status: "failed", error: "late duplicate" });
    expect(await status(start)).toMatchObject({ status: "succeeded", error: null });
    expect(await evidence(start)).toEqual(["operation.succeeded"]);
    expect((await t.admin.query("SELECT * FROM resource_locks")).rowCount).toBe(0);
    const steps = await t.admin.query<{ name: string }>(
      "SELECT name FROM operation_steps WHERE operation_id = $1 ORDER BY id",
      [start.operationId],
    );
    expect(steps.rows.map((r) => r.name)).toEqual(["prechecked", "sending", "sent", "succeeded"]);
  });

  it("refuses a resource that changed after the preview (drift), sending nothing", async () => {
    const ref = await newOp({
      action: "ec2.stop",
      resource: "i-demo",
      hashOf: { state: "running", type: "t3.large", tags: { Environment: "lab" } },
    });
    expect(await opPrecheck(ref)).toMatchObject({
      kind: "failed",
      error: expect.stringMatching(/changed after the preview/),
    });
    expect(sent).toEqual([]);
    await opFinish(ref, { status: "failed", error: "drift" }); // the workflow always finishes, which releases the lock
  });

  it("refuses a second operation on a resource another one is changing (lock)", async () => {
    const first = await newOp({ action: "ec2.stop", resource: "i-demo" });
    expect((await opPrecheck(first)).kind).toBe("ok");
    const second = await newOp({ action: "ec2.reboot", resource: "i-demo" });
    const n = (await opLoad(first))!.number;
    expect(await opPrecheck(second)).toMatchObject({
      kind: "failed",
      error: `Operation #${n} is changing this resource right now. Nothing was done; try again after it finishes.`,
    });
    expect((await opPrecheck(first)).kind).toBe("ok"); // the holder re-running its precheck keeps its own lock
    await opFinish(first, { status: "cancelled", error: null });
    await opFinish(second, { status: "failed", error: "locked" });
    expect(sent).toEqual([]);
  });

  it("sends nothing while the kill switch is on, at precheck or right before sending", async () => {
    const ref = await newOp({ action: "ec2.stop", resource: "i-demo" });
    await t.admin.query(
      "UPDATE organizations SET operations_paused = true, operations_pause_reason = 'incident drill'",
    );
    expect(await opPrecheck(ref)).toEqual({ kind: "paused", reason: "incident drill" });
    expect(await opExecute(ref, 1)).toEqual({ kind: "paused", reason: "incident drill" });
    expect(sent).toEqual([]);
    await opFinish(ref, { status: "cancelled", error: null });
  });

  it("evaluates the policy again at precheck: a resource re-tagged as production now needs an approval", async () => {
    const ref = await newOp({ action: "ec2.stop", resource: "i-demo" });
    instances.get("i-demo")!.tags.Environment = "production";
    // The hash covers the tags, so this is caught as drift first; with a fresh hash the policy check speaks.
    await t.admin.query("UPDATE operations SET state_hash = $2 WHERE id = $1", [
      ref.operationId,
      stateHash(live("i-demo")),
    ]);
    expect(await opPrecheck(ref)).toMatchObject({
      kind: "failed",
      error: expect.stringMatching(/now needs 1 approval/),
    });
    expect(sent).toEqual([]);
    await opFinish(ref, { status: "failed", error: "x" });
  });

  it("refuses when the tier's Operator role isn't enabled on the connection", async () => {
    await t.admin.query("UPDATE aws_connections SET operator_tiers = '{routine}' WHERE id = $1", [conn]);
    instances.get("i-demo")!.state = "stopped";
    const ref = await newOp({
      action: "ec2.resize",
      tier: "modify",
      resource: "i-demo",
      input: { instance_type: "t3.small" },
    });
    expect(await opPrecheck(ref)).toMatchObject({
      kind: "failed",
      error: expect.stringMatching(/modify Operator role isn't enabled/),
    });
    await t.admin.query("UPDATE aws_connections SET operator_tiers = '{routine,modify}' WHERE id = $1", [conn]);
    await opFinish(ref, { status: "failed", error: "x" });
  });
});

describe("approvals", () => {
  it("counts approvals, never the requester's own (refused by the database), and a rejection ends it", async () => {
    const ref = await newOp({ action: "ec2.stop", resource: "i-demo", approvals: 1, status: "awaiting_approval" });
    expect(await opApprovalState(ref)).toMatchObject({ enough: false, rejected: false });
    await expect(
      t.admin.query(
        "INSERT INTO operation_approvals (operation_id, org_id, tenant_id, user_id, requested_by, decision) VALUES ($1, $2, $3, $4, $4, 'approve')",
        [ref.operationId, org, A, requester],
      ),
    ).rejects.toThrow(/check constraint/);
    // Claiming someone else requested it doesn't get past the trigger either.
    await expect(
      t.admin.query(
        "INSERT INTO operation_approvals (operation_id, org_id, tenant_id, user_id, requested_by, decision) VALUES ($1, $2, $3, $4, $5, 'approve')",
        [ref.operationId, org, A, requester, approver],
      ),
    ).rejects.toThrow(/does not match/);
    await t.admin.query(
      "INSERT INTO operation_approvals (operation_id, org_id, tenant_id, user_id, requested_by, decision, roles) VALUES ($1, $2, $3, $4, $5, 'approve', '{approver}')",
      [ref.operationId, org, A, approver, requester],
    );
    expect(await opApprovalState(ref)).toMatchObject({ enough: true });
    await expect(
      t.admin.query("DELETE FROM operation_approvals WHERE operation_id = $1", [ref.operationId]),
    ).rejects.toThrow(/append-only/);
    // An approver who is disabled afterwards no longer counts.
    await t.admin.query("UPDATE users SET status = 'disabled' WHERE id = $1", [approver]);
    expect(await opApprovalState(ref)).toMatchObject({ enough: false });
    await t.admin.query("UPDATE users SET status = 'active' WHERE id = $1", [approver]);
    await opFinish(ref, { status: "cancelled", error: null });
  });
});

describe("tenant isolation", () => {
  it("an activity working for another tenant can't see or change this tenant's operation", async () => {
    const ref = await newOp({ action: "ec2.stop", resource: "i-demo" });
    const foreign: OpRef = { ...ref, tenantId: B };
    expect(await opLoad(foreign)).toBeNull();
    expect(await opPrecheck(foreign)).toMatchObject({ kind: "failed" });
    await opFinish(foreign, { status: "failed", error: "foreign" });
    expect((await status(ref)).status).toBe("ready");
    expect(sent).toEqual([]);
    await opFinish(ref, { status: "cancelled", error: null });
  });
});
