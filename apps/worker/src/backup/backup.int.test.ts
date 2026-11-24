import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RpRef } from "@opsx/contracts";
import { createTestDb, type TestDb } from "@opsx/db/test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// The backup worker's half on a real (throwaway) PostgreSQL and temporary folders (test data only): record, integrity
// check, a corrupted chunk caught, a copy to a folder destination verified there, evidence, tenant isolation.

let t: TestDb;
let dir = "";
let org = "";
let A = "";
let B = "";
let mod: {
  record: typeof import("./record");
  act: typeof import("./activities");
  db: typeof import("../db");
};
const files = {
  "etc/system/local/server.conf": Buffer.from("[general]\nserverName = lab-01\n"),
  "var/data/blob.bin": randomBytes(5000),
};
const source = () =>
  Object.entries(files).map(([path, body]) => ({
    path,
    kind: "config" as const,
    read: async function* () {
      yield body;
    },
  }));

beforeAll(async () => {
  t = await createTestDb();
  dir = await mkdtemp(join(tmpdir(), "opsx-bk-"));
  process.env.OPSX_DATABASE_URL = t.appUrl;
  process.env.OPSX_MASTER_KEYS = `t1:${randomBytes(32).toString("base64")}`;
  process.env.OPSX_ARTIFACT_DIR = join(dir, "artifacts");
  process.env.OPSX_EXPORT_DIR = join(dir, "exports");
  mod = { record: await import("./record"), act: await import("./activities"), db: await import("../db") };
  org = randomUUID();
  A = randomUUID();
  B = randomUUID();
  await t.admin.query("INSERT INTO organizations (id, name) VALUES ($1, 'Org')", [org]);
  await t.admin.query(
    "INSERT INTO tenants (id, org_id, slug, name) VALUES ($1, $2, 'aster', 'Aster'), ($3, $2, 'cedar', 'Cedar')",
    [A, org, B],
  );
}, 60_000);

afterAll(async () => {
  await mod?.db.closePool();
  await t?.drop();
  await rm(dir, { recursive: true, force: true });
});

const rec = (tenant = A) =>
  mod.record.recordRecoveryPoint({
    orgId: org,
    tenantId: tenant,
    workloadId: null,
    label: "test fixture",
    provenance: "fixture",
    createdBy: "test",
    application: { adapter: "files", version: null, role: null },
    source: { kind: "fixture", ref: "test", host: null },
    consistency: { method: "test fixture", capturedAt: new Date().toISOString() },
    files: source(),
    chunkBytes: 1024,
  });

describe("backup worker", () => {
  let ref: RpRef;
  it("records a complete, signed recovery point with evidence", async () => {
    const r = await rec();
    expect(r.error).toBeNull();
    ref = { orgId: org, tenantId: A, recoveryPointId: r.id };
    const row = (
      await t.admin.query("SELECT status, files, bytes, provenance FROM recovery_points WHERE id = $1", [r.id])
    ).rows[0];
    const total = Object.values(files).reduce((s, b) => s + b.length, 0);
    expect(row).toMatchObject({ status: "complete", files: 2, bytes: String(total), provenance: "fixture" });
    expect(
      (
        await t.admin.query(
          "SELECT 1 FROM activity_events WHERE action = 'backup.recovery_point_created' AND target_id = $1",
          [r.id],
        )
      ).rowCount,
    ).toBe(1);
    expect(
      (await t.admin.query("SELECT count(*)::int AS n FROM signing_keys WHERE org_id = $1", [org])).rows[0].n,
    ).toBe(1);
  });

  it("checks integrity, and catches one corrupted chunk by file and chunk", async () => {
    expect(await mod.act.rpVerify(ref, "test")).toMatchObject({ ok: true, depth: "full", checkedChunks: 6 });
    const m = (await t.admin.query("SELECT manifest FROM recovery_points WHERE id = $1", [ref.recoveryPointId])).rows[0]
      .manifest;
    const { LocalDiskStore } = await import("@opsx/backup");
    const store = new LocalDiskStore(process.env.OPSX_ARTIFACT_DIR!);
    const obj = m.inventory[1].chunks[3].object as string;
    const good = (await store.get(obj))!;
    const bad = Buffer.from(good);
    bad[40] = bad[40]! ^ 1;
    await store.put(obj, bad);
    const r = await mod.act.rpVerify(ref, "test");
    expect(r).toMatchObject({
      ok: false,
      problems: [expect.objectContaining({ path: "var/data/blob.bin", object: obj, issue: "changed" })],
    });
    const ev = await t.admin.query(
      "SELECT outcome FROM activity_events WHERE action = 'backup.integrity_checked' AND target_id = $1 ORDER BY seq",
      [ref.recoveryPointId],
    );
    expect(ev.rows.map((x) => x.outcome)).toEqual(["succeeded", "failed"]);
    await store.put(obj, good);
  });

  it("copies to a folder destination and verifies the copy there", async () => {
    const d = (
      await t.admin.query(
        "INSERT INTO backup_destinations (org_id, tenant_id, name, kind, config) VALUES ($1, $2, 'nas', 'folder', '{\"folder\":\"nas-a\"}') RETURNING id",
        [org, A],
      )
    ).rows[0].id;
    const c = (
      await t.admin.query(
        "INSERT INTO backup_copies (org_id, tenant_id, recovery_point_id, destination_id, status) VALUES ($1, $2, $3, $4, 'copying') RETURNING id",
        [org, A, ref.recoveryPointId, d],
      )
    ).rows[0].id;
    expect(await mod.act.rpCopy(ref, c, "test")).toEqual({ ok: true, error: null });
    expect((await t.admin.query("SELECT status FROM backup_copies WHERE id = $1", [c])).rows[0].status).toBe(
      "verified",
    );
    const there = await readdir(join(process.env.OPSX_EXPORT_DIR!, "nas-a", "t", A, "rp", ref.recoveryPointId));
    expect(there).toContain("manifest.json");
    expect(there.length).toBe(7); // 6 chunks + manifest
  });

  it("never touches another customer's recovery point", async () => {
    const foreign: RpRef = { ...ref, tenantId: B };
    expect(await mod.act.rpVerify(foreign, "test")).toEqual({ error: "That recovery point doesn't exist." });
  });
});
