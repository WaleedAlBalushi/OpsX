import { randomUUID } from "node:crypto";
import { buildRecoveryPoint, type Manifest, type SourceFile } from "@opsx/backup";
import { appendEvidence, withContext, type DbContext } from "@opsx/db";
import { pool } from "../db";
import { artifactStore, keyring, signingKey } from "./stores";

// Records a recovery point: row "running" → chunks + signed manifest in the artifact store → "complete" with evidence.
// A failure leaves it "failed" with the reason; stored chunks of a failed point are never used for a restore.
// Used by the channel ingest (Phase 4b) and by tests / labelled fixtures. Kept out of activities.ts on purpose.

export interface RecordInput {
  orgId: string;
  tenantId: string;
  workloadId: string | null;
  label: string;
  provenance: "real" | "lab" | "fixture";
  createdBy: string;
  application: Manifest["application"];
  source: Manifest["source"];
  consistency: Manifest["consistency"];
  files: SourceFile[];
  chunkBytes?: number;
}

export async function recordRecoveryPoint(
  r: RecordInput,
): Promise<{ id: string; manifest: Manifest | null; error: string | null }> {
  const ctx: DbContext = { orgId: r.orgId, tenantIds: [r.tenantId], orgWide: false, userId: null };
  const store = artifactStore();
  const id = randomUUID();
  const key = await withContext(pool(), ctx, async (tx) => {
    await tx.query(
      `INSERT INTO recovery_points (id, org_id, tenant_id, workload_id, label, status, provenance, store, created_by)
       VALUES ($1, $2, $3, $4, $5, 'running', $6, $7, $8)`,
      [id, r.orgId, r.tenantId, r.workloadId, r.label, r.provenance, store.label, r.createdBy],
    );
    return signingKey(tx);
  });
  try {
    const manifest = await buildRecoveryPoint({
      id,
      tenantId: r.tenantId,
      createdBy: r.createdBy,
      application: r.application,
      source: r.source,
      consistency: r.consistency,
      files: r.files,
      store,
      ring: keyring(),
      signingKey: key,
      chunkBytes: r.chunkBytes,
    });
    await withContext(pool(), ctx, async (tx) => {
      await tx.query(
        `UPDATE recovery_points SET status = 'complete', manifest = $2, files = $3, bytes = $4, chunks = $5, completed_at = now() WHERE id = $1`,
        [id, JSON.stringify(manifest), manifest.totals.files, manifest.totals.bytes, manifest.totals.chunks],
      );
      await appendEvidence(tx, {
        tenantId: r.tenantId,
        actorType: "workflow",
        actorId: null,
        actorLabel: r.createdBy,
        action: "backup.recovery_point_created",
        targetType: "recovery_point",
        targetId: id,
        outcome: "succeeded",
        detail: {
          label: r.label,
          provenance: r.provenance,
          files: manifest.totals.files,
          bytes: manifest.totals.bytes,
          signature: manifest.signature?.kid ?? null,
        },
      });
    });
    return { id, manifest, error: null };
  } catch (e) {
    const error = (e as Error).message.slice(0, 500);
    await withContext(pool(), ctx, (tx) =>
      tx.query("UPDATE recovery_points SET status = 'failed', error = $2, completed_at = now() WHERE id = $1", [
        id,
        error,
      ]),
    );
    return { id, manifest: null, error };
  }
}
