import { Body, Controller, Delete, Get, HttpCode, Param, Post, Res } from "@nestjs/common";
import {
  can,
  CopyBody,
  CreateDestinationBody,
  CreateWorkloadBody,
  MOBILITY_TASK_QUEUE,
  WORKFLOWS,
  type BackupOverview,
  type CopyRow,
  type DestinationView,
  type IntegrityReport,
  type RecoveryPointDetail,
  type RecoveryPointRow,
  type RpRef,
  type WorkloadView,
} from "@opsx/contracts";
import {
  fileHeader,
  filePadding,
  LocalDiskStore,
  readVerifiedFile,
  signatureValid,
  tarEnd,
  type Manifest,
} from "@opsx/backup";
import { isUuid, type Tx } from "@opsx/db";
import { Auth } from "./auth/guard";
import { ctxOf, type AuthContext } from "./auth/session";
import { config } from "./config";
import { inContext } from "./db";
import { recordBy } from "./evidence";
import { parse, problems } from "./http";
import { temporal } from "./temporal";

// Backup & Recovery (Phase 4a). The API lists, records and streams; checks and copies run in the backup worker
// (queue opsx-mobility). A download is a plain .tar of the recovery point: the manifest's signature is checked first
// and every chunk is checked against the manifest while it streams; a mismatch aborts the download.

const ARTIFACT_DIR = process.env.OPSX_ARTIFACT_DIR ?? "/var/lib/opsx/artifacts";

const RP_SELECT = `
  SELECT r.id, r.tenant_id, t.name AS tenant_name, r.workload_id, w.name AS workload_name, r.label, r.status, r.provenance, r.store,
         r.files, r.bytes::text, r.error, r.created_by, r.created_at, r.completed_at, r.integrity_at,
         (r.integrity->>'ok')::boolean AS integrity_ok, r.restore_tested_at, r.verified_at,
         (SELECT count(*)::int FROM backup_copies c WHERE c.recovery_point_id = r.id AND c.status = 'verified') AS copies_verified
  FROM recovery_points r JOIN tenants t ON t.id = r.tenant_id LEFT JOIN workloads w ON w.id = r.workload_id`;

const COPY_SELECT = `
  SELECT c.id, c.recovery_point_id, c.destination_id, d.name AS destination_name, c.status, c.error, c.created_at, c.finished_at
  FROM backup_copies c JOIN backup_destinations d ON d.id = c.destination_id`;

interface Streamable {
  setHeader(name: string, value: string): void;
  write(chunk: Buffer): boolean;
  end(): void;
  destroy(error?: Error): void;
  once(event: "drain", f: () => void): void;
}

async function rp(a: AuthContext, id: string, tx: Tx): Promise<RecoveryPointRow & { manifest: Manifest | null }> {
  if (!isUuid(id)) throw problems.notFound("That recovery point");
  const r = await tx.one<RecoveryPointRow & { manifest: Manifest | null }>(
    `${RP_SELECT.replace("r.verified_at,", "r.verified_at, r.manifest,")} WHERE r.id = $1`,
    [id],
  );
  if (!r) throw problems.notFound("That recovery point");
  return r;
}

async function runMobility<T>(workflow: string, workflowId: string, args: unknown[]): Promise<T> {
  try {
    const client = await temporal();
    return await client.workflow.execute(workflow, {
      taskQueue: MOBILITY_TASK_QUEUE,
      workflowId,
      args,
      workflowExecutionTimeout: "30 minutes",
    });
  } catch (e) {
    throw problems.unavailable(
      `The backup worker didn't answer (${(e as Error).message.slice(0, 160)}). Check that worker-mobility runs: cli/opsxctl status.`,
    );
  }
}

@Controller("backup")
export class BackupController {
  @Get()
  overview(@Auth() a: AuthContext): Promise<BackupOverview> {
    return inContext(ctxOf(a), async (tx) => ({
      recoveryPoints: await tx.query<RecoveryPointRow>(`${RP_SELECT} ORDER BY r.created_at DESC LIMIT 200`),
      destinations: await tx.query<DestinationView>(
        `SELECT d.id, d.tenant_id, t.name AS tenant_name, d.name, d.kind, d.config, d.created_at
         FROM backup_destinations d JOIN tenants t ON t.id = d.tenant_id ORDER BY t.name, d.name`,
      ),
      workloads: await tx.query<WorkloadView>(
        `SELECT w.id, w.tenant_id, t.name AS tenant_name, w.name, w.adapter, w.connection_id, w.region, w.resource_id, w.paths,
                (SELECT max(created_at) FROM recovery_points r WHERE r.workload_id = w.id AND r.status = 'complete') AS last_backup_at
         FROM workloads w JOIN tenants t ON t.id = w.tenant_id ORDER BY t.name, w.name`,
      ),
    }));
  }

  @Get("recovery-points/:id")
  detail(@Auth() a: AuthContext, @Param("id") id: string): Promise<RecoveryPointDetail> {
    return inContext(ctxOf(a), async (tx) => {
      const r = await rp(a, id, tx);
      const m = r.manifest;
      const integrity = (await tx.one<{ integrity: IntegrityReport | null }>(
        "SELECT integrity FROM recovery_points WHERE id = $1",
        [id],
      ))!.integrity;
      const { manifest: _m, ...row } = r;
      return {
        ...row,
        application: m?.application ?? null,
        source: m?.source ?? null,
        consistency: m?.consistency ?? null,
        signature: m?.signature ? { kid: m.signature.kid, alg: m.signature.alg } : null,
        inventory: (m?.inventory ?? []).map((f) => ({
          path: f.path,
          kind: f.kind,
          bytes: f.bytes,
          sha256: f.sha256,
          chunks: f.chunks.length,
        })),
        integrity,
        copies: await tx.query<CopyRow>(`${COPY_SELECT} WHERE c.recovery_point_id = $1 ORDER BY c.created_at DESC`, [
          id,
        ]),
      };
    });
  }

  /** Full integrity check in the backup worker: signature, every chunk decrypted and hashed. Not a restore test. */
  @Post("recovery-points/:id/verify")
  @HttpCode(200)
  async verify(@Auth() a: AuthContext, @Param("id") id: string) {
    const r = await inContext(ctxOf(a), (tx) => rp(a, id, tx));
    const ref: RpRef = { orgId: a.orgId, tenantId: r.tenant_id, recoveryPointId: id };
    await inContext(ctxOf(a), (tx) =>
      recordBy(tx, a, {
        tenantId: r.tenant_id,
        action: "backup.integrity_requested",
        targetType: "recovery_point",
        targetId: id,
        outcome: "succeeded",
      }),
    );
    const out = await runMobility<IntegrityReport | { error: string }>(
      WORKFLOWS.recoveryPointVerify,
      `rp-verify-${id}-${Date.now()}`,
      [ref, a.user.email],
    );
    if ("error" in out) throw problems.conflict(out.error);
    return out;
  }

  /** Copies to a destination and checks the copy there. */
  @Post("recovery-points/:id/copy")
  @HttpCode(200)
  async copy(@Auth() a: AuthContext, @Param("id") id: string, @Body() body: unknown) {
    const b = parse(CopyBody, body);
    const { r, copyId } = await inContext(ctxOf(a), async (tx) => {
      const r = await rp(a, id, tx);
      if (!can(a.bindings, { kind: "environment.manage", tenantId: r.tenant_id }))
        throw problems.forbidden("Only a Tenant Admin of this customer (or a Platform Admin) copies backups out.");
      if (r.status !== "complete")
        throw problems.conflict(`The recovery point is ${r.status}: only a complete one can be copied.`);
      const d = await tx.one<{ name: string }>(
        "SELECT name FROM backup_destinations WHERE id = $1 AND tenant_id = $2",
        [b.destinationId, r.tenant_id],
      );
      if (!d) throw problems.notFound("That destination");
      const c = await tx.one<{ id: string }>(
        "INSERT INTO backup_copies (org_id, tenant_id, recovery_point_id, destination_id, status, requested_by) VALUES ($1, $2, $3, $4, 'copying', $5) RETURNING id",
        [a.orgId, r.tenant_id, id, b.destinationId, a.user.id],
      );
      await recordBy(tx, a, {
        tenantId: r.tenant_id,
        action: "backup.copy_requested",
        targetType: "recovery_point",
        targetId: id,
        outcome: "succeeded",
        detail: { destination: d.name },
      });
      return { r, copyId: c!.id };
    });
    return runMobility<{ ok: boolean; error: string | null }>(WORKFLOWS.recoveryPointCopy, `rp-copy-${copyId}`, [
      { orgId: a.orgId, tenantId: r.tenant_id, recoveryPointId: id } satisfies RpRef,
      copyId,
      a.user.email,
    ]);
  }

  /** A plain .tar of the recovery point, every chunk checked while it streams. Recorded before the first byte. */
  @Get("recovery-points/:id/download")
  async download(@Auth() a: AuthContext, @Param("id") id: string, @Res() res: Streamable): Promise<void> {
    const { manifest } = await inContext(ctxOf(a), async (tx) => {
      const r = await rp(a, id, tx);
      if (!can(a.bindings, { kind: "environment.manage", tenantId: r.tenant_id }))
        throw problems.forbidden("Only a Tenant Admin of this customer (or a Platform Admin) downloads backups.");
      if (r.status !== "complete" || !r.manifest)
        throw problems.conflict(`The recovery point is ${r.status}: only a complete one can be downloaded.`);
      const k = await tx.one<{ public_key: string }>("SELECT public_key FROM signing_keys WHERE kid = $1", [
        r.manifest.signature?.kid ?? "",
      ]);
      if (!k || !signatureValid(r.manifest, k.public_key))
        throw problems.conflict(
          "The manifest's signature doesn't verify: the recovery point won't be downloaded. Run an integrity check.",
        );
      await recordBy(tx, a, {
        tenantId: r.tenant_id,
        action: "backup.downloaded",
        targetType: "recovery_point",
        targetId: id,
        outcome: "succeeded",
        detail: { files: r.files, bytes: r.bytes },
      });
      return { manifest: r.manifest };
    });
    const store = new LocalDiskStore(ARTIFACT_DIR);
    const name = `opsx-${manifest.id.slice(0, 8)}-${manifest.createdAt.slice(0, 10)}.tar`;
    res.setHeader("Content-Type", "application/x-tar");
    res.setHeader("Content-Disposition", `attachment; filename="${name}"`);
    res.setHeader("Cache-Control", "no-store");
    const write = async (b: Buffer) => {
      if (!res.write(b)) await new Promise<void>((r) => res.once("drain", r));
    };
    const mtime =
      Math.floor(new Date(manifest.consistency.capturedAt).getTime() / 1000) || Math.floor(Date.now() / 1000);
    try {
      for (const [i, f] of manifest.inventory.entries()) {
        await write(fileHeader(f.path, f.bytes, f.mode, mtime));
        for await (const piece of readVerifiedFile(manifest, i, store, config.keyring())) await write(piece);
        await write(filePadding(f.bytes));
      }
      // The manifest travels with the files (its data-key reference stays in OpsX), so the copy can be checked anywhere.
      const mf = Buffer.from(
        JSON.stringify({ ...manifest, encryption: { ...manifest.encryption, keyRef: "[not exported]" } }, null, 2),
      );
      await write(fileHeader("opsx-manifest.json", mf.length, 0o644, mtime));
      await write(mf);
      await write(filePadding(mf.length));
      await write(tarEnd());
      res.end();
    } catch (e) {
      // A chunk failed its check mid-stream: abort, so the file is visibly incomplete rather than silently wrong.
      res.destroy(e as Error);
    }
  }

  @Post("destinations")
  async addDestination(@Auth() a: AuthContext, @Body() body: unknown): Promise<{ id: string }> {
    const b = parse(CreateDestinationBody, body);
    if (!can(a.bindings, { kind: "environment.manage", tenantId: b.tenantId }))
      throw problems.forbidden("Only a Tenant Admin of this customer (or a Platform Admin) adds destinations.");
    const cfg = b.kind === "folder" ? { folder: b.folder } : { bucket: b.bucket, prefix: b.prefix, region: b.region };
    return inContext(ctxOf(a), async (tx) => {
      if (!(await tx.one("SELECT id FROM tenants WHERE id = $1", [b.tenantId])))
        throw problems.notFound("That customer");
      const r = await tx.one<{ id: string }>(
        "INSERT INTO backup_destinations (org_id, tenant_id, name, kind, config, created_by) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id",
        [a.orgId, b.tenantId, b.name, b.kind, JSON.stringify(cfg), a.user.id],
      );
      await recordBy(tx, a, {
        tenantId: b.tenantId,
        action: "backup.destination_added",
        targetType: "backup_destination",
        targetId: r!.id,
        outcome: "succeeded",
        detail: { name: b.name, kind: b.kind, ...cfg },
      });
      return r!;
    });
  }

  @Delete("destinations/:id")
  async removeDestination(@Auth() a: AuthContext, @Param("id") id: string) {
    if (!isUuid(id)) throw problems.notFound("That destination");
    return inContext(ctxOf(a), async (tx) => {
      const d = await tx.one<{ tenant_id: string; name: string }>(
        "SELECT tenant_id, name FROM backup_destinations WHERE id = $1",
        [id],
      );
      if (!d) throw problems.notFound("That destination");
      if (!can(a.bindings, { kind: "environment.manage", tenantId: d.tenant_id })) throw problems.forbidden();
      await tx.query("DELETE FROM backup_destinations WHERE id = $1", [id]);
      await recordBy(tx, a, {
        tenantId: d.tenant_id,
        action: "backup.destination_removed",
        targetType: "backup_destination",
        targetId: id,
        outcome: "succeeded",
        detail: { name: d.name },
      });
      return { removed: true };
    });
  }

  @Post("workloads")
  async addWorkload(@Auth() a: AuthContext, @Body() body: unknown): Promise<{ id: string }> {
    const b = parse(CreateWorkloadBody, body);
    if (!can(a.bindings, { kind: "environment.manage", tenantId: b.tenantId }))
      throw problems.forbidden("Only a Tenant Admin of this customer (or a Platform Admin) adds workloads.");
    return inContext(ctxOf(a), async (tx) => {
      if (!(await tx.one("SELECT id FROM tenants WHERE id = $1", [b.tenantId])))
        throw problems.notFound("That customer");
      if (
        b.connectionId &&
        !(await tx.one("SELECT id FROM aws_connections WHERE id = $1 AND tenant_id = $2", [b.connectionId, b.tenantId]))
      )
        throw problems.notFound("That AWS connection");
      const r = await tx.one<{ id: string }>(
        `INSERT INTO workloads (org_id, tenant_id, connection_id, region, resource_id, name, adapter, paths, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
        [a.orgId, b.tenantId, b.connectionId, b.region, b.resourceId, b.name, b.adapter, b.paths, a.user.id],
      );
      await recordBy(tx, a, {
        tenantId: b.tenantId,
        action: "backup.workload_added",
        targetType: "workload",
        targetId: r!.id,
        outcome: "succeeded",
        detail: { name: b.name, adapter: b.adapter, resource: b.resourceId, paths: b.paths },
      });
      return r!;
    });
  }

  /** Taking a backup from a server needs the SSM channel (Phase 4b): refused honestly until it exists. */
  @Post("workloads/:id/backup")
  backupNow(@Auth() a: AuthContext, @Param("id") id: string) {
    void a;
    void id;
    throw problems.conflict(
      "Backups from a server run through the SSM channel (Phase 4b), which isn't built yet. Nothing was started.",
    );
  }
}
