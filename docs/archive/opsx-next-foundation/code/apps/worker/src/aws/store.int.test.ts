import { randomUUID } from "node:crypto";
import type { ConnRef } from "@opsx/contracts";
import { collector, type CollectOutcome, type ResourceRow } from "@opsx/aws";
import { withContext, type DbContext } from "@opsx/db";
import { createTestDb, type TestDb } from "@opsx/db/test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { storeLedger, storeRun } from "./store";

// Storage half of discovery on a real (throwaway) PostgreSQL: baseline, diffs, "gone" only after a complete
// listing, denied reads, the ledger, and tenant isolation of everything AWS discovery writes.

let t: TestDb;
let ref: ConnRef;
let other = "";
const sg = collector("ec2.security_groups")!;
const ctx = (): DbContext => ({ orgId: ref.orgId, tenantIds: [ref.tenantId], orgWide: false, userId: null });

const row = (id: string, ingress: number[]): ResourceRow => ({
  type: "security_group",
  id,
  name: id,
  state: null,
  tags: {},
  config: { vpcId: "vpc-1", ingress: ingress.map((p) => ({ protocol: "tcp", from: p, to: p, cidrs: ["0.0.0.0/0"] })) },
});
const ok = (rows: ResourceRow[], complete = true): CollectOutcome => ({
  ok: true,
  result: { rows, links: [], complete },
  durationMs: 5,
});
const run = (o: CollectOutcome) => withContext(t.app, ctx(), (tx) => storeRun(tx, ref, sg, "eu-north-1", o, 15));

beforeAll(async () => {
  t = await createTestDb();
  const org = randomUUID();
  const tenant = randomUUID();
  other = randomUUID();
  const env = randomUUID();
  const conn = randomUUID();
  // Fixture rows written as the owner (test setup only).
  await t.admin.query("INSERT INTO organizations (id, name) VALUES ($1, 'Org')", [org]);
  await t.admin.query(
    "INSERT INTO tenants (id, org_id, slug, name) VALUES ($1, $2, 'aster', 'Aster'), ($3, $2, 'cedar', 'Cedar')",
    [tenant, org, other],
  );
  await t.admin.query(
    "INSERT INTO environments (id, org_id, tenant_id, name, kind, classification) VALUES ($1, $2, $3, 'aster-prod', 'aws_account', 'lab')",
    [env, org, tenant],
  );
  await t.admin.query(
    `INSERT INTO aws_connections (id, org_id, tenant_id, environment_id, aws_account_id, role_arn, external_id, home_region, status)
     VALUES ($1, $2, $3, $4, '123456789012', 'arn:aws:iam::123456789012:role/OpsX-ReadOnly', $5, 'eu-north-1', 'ok')`,
    [conn, org, tenant, env, "e".repeat(48)],
  );
  ref = { orgId: org, tenantId: tenant, connectionId: conn };
}, 60_000);

afterAll(async () => {
  await t?.drop();
});

describe("discovery storage", () => {
  it("the first read is the baseline: resources stored, no changes recorded", async () => {
    const r = await run(ok([row("sg-1", [443]), row("sg-2", [22])]));
    expect(r).toMatchObject({ state: "complete", count: 2, changes: 0 });
  });

  it("records a configuration change with only the changed part as before / after", async () => {
    const r = await run(ok([row("sg-1", [443, 22]), row("sg-2", [22])]));
    expect(r.changes).toBe(1);
    const c = await withContext(t.app, ctx(), (tx) =>
      tx.one<{ kind: string; fields: string[]; resource_id: string }>(
        "SELECT kind, fields, resource_id FROM aws_resource_changes",
      ),
    );
    expect(c).toEqual({ kind: "changed", fields: ["config.ingress"], resource_id: "sg-1" });
  });

  it("an incomplete listing never marks anything gone; a complete one does", async () => {
    expect((await run(ok([row("sg-1", [443, 22])], false))).changes).toBe(0);
    const still = await withContext(t.app, ctx(), (tx) =>
      tx.one<{ g: Date | null }>("SELECT gone_at AS g FROM aws_resources WHERE resource_id = 'sg-2'"),
    );
    expect(still!.g).toBeNull();
    expect((await run(ok([row("sg-1", [443, 22])]))).changes).toBe(1);
    const gone = await withContext(t.app, ctx(), (tx) =>
      tx.one<{ g: Date | null }>("SELECT gone_at AS g FROM aws_resources WHERE resource_id = 'sg-2'"),
    );
    expect(gone!.g).not.toBeNull();
  });

  it("a denied read leaves stored resources alone and backs off for a day", async () => {
    const denied: CollectOutcome = {
      ok: false,
      durationMs: 3,
      failure: {
        state: "denied",
        error: "UnauthorizedOperation: ...",
        missing: "ec2:DescribeSecurityGroups",
        cause: "missing_allow",
        note: null,
      },
    };
    expect((await run(denied)).state).toBe("denied");
    const cov = await withContext(t.app, ctx(), (tx) =>
      tx.one<{ state: string; count: number; missing_action: string; hours: number; last_success: Date | null }>(
        `SELECT state, count, missing_action, last_success,
                round(extract(epoch FROM backoff_until - now()) / 3600)::int AS hours FROM aws_coverage`,
      ),
    );
    expect(cov).toMatchObject({ state: "denied", count: 1, missing_action: "ec2:DescribeSecurityGroups", hours: 24 });
    expect(cov!.last_success).not.toBeNull(); // the last good read is kept, not erased
    const live = await withContext(t.app, ctx(), (tx) =>
      tx.one<{ n: number }>("SELECT count(*)::int AS n FROM aws_resources WHERE gone_at IS NULL"),
    );
    expect(live!.n).toBe(1);
  });

  it("the ledger adds up calls per day and operation", async () => {
    const line = {
      region: "eu-north-1",
      service: "EC2",
      operation: "DescribeSecurityGroups",
      calls: 2,
      units: 2,
      errors: 0,
      estUsd: 0,
    };
    await withContext(t.app, ctx(), (tx) => storeLedger(tx, ref, [line]));
    await withContext(t.app, ctx(), (tx) => storeLedger(tx, ref, [{ ...line, calls: 3, units: 3, errors: 1 }]));
    const l = await withContext(t.app, ctx(), (tx) =>
      tx.one<{ calls: string; errors: string }>("SELECT calls::text, errors::text FROM api_call_ledger"),
    );
    expect(l).toEqual({ calls: "5", errors: "1" });
  });

  it("another tenant sees none of it, and change history is append-only", async () => {
    await withContext(t.app, { orgId: ref.orgId, tenantIds: [other], orgWide: false, userId: null }, async (tx) => {
      for (const table of [
        "aws_connections",
        "aws_resources",
        "aws_resource_changes",
        "aws_coverage",
        "api_call_ledger",
      ])
        expect((await tx.one<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`))!.n, table).toBe(0);
    });
    await expect(
      withContext(t.app, ctx(), (tx) => tx.query("UPDATE aws_resource_changes SET kind = 'created'")),
    ).rejects.toThrow();
  });
});
