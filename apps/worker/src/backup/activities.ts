import type { RpRef } from "@opsx/contracts";
import { copyRecoveryPoint, verifyRecoveryPoint, type Manifest, type VerifyReport } from "@opsx/backup";
import { appendEvidence, withContext, type DbContext, type Tx } from "@opsx/db";
import { pool } from "../db";
import { artifactStore, destinationStore, keyring, publicKey, type DestinationRow } from "./stores";

// Backup activities (Phase 4a). They run only in the backup worker, the only one with the artifact store and the
// exports volume. Both are safe to run twice: verifying reads; a copy overwrites the same objects and re-checks them.

const ctxOf = (r: RpRef): DbContext => ({ orgId: r.orgId, tenantIds: [r.tenantId], orgWide: false, userId: null });
const inTenant = <T>(r: RpRef, f: (tx: Tx) => Promise<T>) => withContext(pool(), ctxOf(r), f);

async function load(r: RpRef): Promise<{ manifest: Manifest; key: string } | { error: string }> {
  return inTenant(r, async (tx) => {
    const rp = await tx.one<{ status: string; manifest: Manifest | null }>(
      "SELECT status, manifest FROM recovery_points WHERE id = $1",
      [r.recoveryPointId],
    );
    if (!rp) return { error: "That recovery point doesn't exist." };
    if (rp.status !== "complete" || !rp.manifest)
      return { error: `The recovery point is ${rp.status}: only a complete one can be checked or copied.` };
    const key = await publicKey(tx, rp.manifest.signature?.kid ?? "");
    if (!key) return { error: "The key that signed this manifest isn't known to this organization." };
    return { manifest: rp.manifest, key };
  });
}

/** Full integrity check: signature, every chunk decrypted and hashed, every file's total. Not a restore test. */
export async function rpVerify(r: RpRef, actor: string): Promise<VerifyReport | { error: string }> {
  const x = await load(r);
  if ("error" in x) return x;
  const report = await verifyRecoveryPoint(x.manifest, artifactStore(), x.key, { ring: keyring(), depth: "full" });
  await inTenant(r, async (tx) => {
    await tx.query("UPDATE recovery_points SET integrity = $2, integrity_at = now() WHERE id = $1", [
      r.recoveryPointId,
      JSON.stringify(report),
    ]);
    await appendEvidence(tx, {
      tenantId: r.tenantId,
      actorType: "workflow",
      actorId: null,
      actorLabel: actor,
      action: "backup.integrity_checked",
      targetType: "recovery_point",
      targetId: r.recoveryPointId,
      outcome: report.ok ? "succeeded" : "failed",
      detail: {
        checkedChunks: report.checkedChunks,
        checkedBytes: report.checkedBytes,
        problems: report.problems.slice(0, 20),
      },
    });
  });
  return report;
}

/** Copies a recovery point to a destination and checks the copy there; the copy row records the result. */
export async function rpCopy(r: RpRef, copyId: string, actor: string): Promise<{ ok: boolean; error: string | null }> {
  const x = await load(r);
  const dest = await inTenant(r, (tx) =>
    tx.one<DestinationRow & { copy_status: string }>(
      `SELECT d.id, d.name, d.kind, d.config, c.status AS copy_status FROM backup_copies c JOIN backup_destinations d ON d.id = c.destination_id
       WHERE c.id = $1 AND c.recovery_point_id = $2`,
      [copyId, r.recoveryPointId],
    ),
  );
  let result: { ok: boolean; error: string | null; report: VerifyReport | null };
  if ("error" in x) result = { ok: false, error: x.error, report: null };
  else if (!dest) result = { ok: false, error: "The copy or its destination no longer exists.", report: null };
  else {
    try {
      const report = await copyRecoveryPoint(x.manifest, artifactStore(), destinationStore(dest), x.key);
      result = {
        ok: report.ok,
        error: report.ok ? null : "The copy at the destination doesn't match the manifest.",
        report,
      };
    } catch (e) {
      result = { ok: false, error: (e as Error).message.slice(0, 500), report: null };
    }
  }
  await inTenant(r, async (tx) => {
    const done = await tx.one(
      `UPDATE backup_copies SET status = $2, report = $3, error = $4, finished_at = now() WHERE id = $1 AND status = 'copying' RETURNING id`,
      [copyId, result.ok ? "verified" : "failed", result.report ? JSON.stringify(result.report) : null, result.error],
    );
    if (done)
      await appendEvidence(tx, {
        tenantId: r.tenantId,
        actorType: "workflow",
        actorId: null,
        actorLabel: actor,
        action: "backup.copied",
        targetType: "recovery_point",
        targetId: r.recoveryPointId,
        outcome: result.ok ? "succeeded" : "failed",
        detail: {
          destination: dest?.name ?? null,
          kind: dest?.kind ?? null,
          checkedChunks: result.report?.checkedChunks ?? 0,
          error: result.error,
        },
      });
  });
  return { ok: result.ok, error: result.error };
}
