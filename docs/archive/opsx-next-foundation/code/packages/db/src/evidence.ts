import { hashEvent, verifyChain, type ChainRow, type ChainVerdict } from "@opsx/crypto";
import { asOrgWide, type Tx } from "./context";

// Evidence writer: appends to the tenant's hash chain (or the org chain when tenantId is null) in the caller's
// transaction, so the event commits or rolls back with the change it records. The chain head row is locked
// (FOR UPDATE), so concurrent writers line up and every event gets the next sequence number.

export interface EvidenceIn {
  tenantId: string | null;
  actorType: "user" | "system" | "workflow";
  actorId: string | null;
  actorLabel: string;
  action: string;
  targetType?: string | null;
  targetId?: string | null;
  outcome: "succeeded" | "failed" | "denied";
  detail?: Record<string, unknown>;
  occurredAt?: Date;
}

const SENSITIVE = /pass(word)?|secret|token|totp|code|key|credential/i;

/** Drops values whose key names a secret: evidence must never carry one (D9 §5). */
export function scrub(detail: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(detail)) {
    if (SENSITIVE.test(k)) out[k] = "[removed]";
    else if (v && typeof v === "object" && !Array.isArray(v)) out[k] = scrub(v as Record<string, unknown>);
    else out[k] = v;
  }
  return out;
}

export async function appendEvidence(tx: Tx, e: EvidenceIn): Promise<{ seq: number; hash: string }> {
  if (!tx.ctx) throw new Error("Evidence needs a tenant context.");
  const orgId = tx.ctx.orgId;
  const write = async () => {
    await tx.query(
      `INSERT INTO chain_heads (org_id, tenant_id) VALUES ($1, $2) ON CONFLICT (org_id, tenant_id) DO NOTHING`,
      [orgId, e.tenantId],
    );
    const head = await tx.one<{ seq: string; head: string | null }>(
      `SELECT seq, head FROM chain_heads WHERE org_id = $1 AND tenant_id IS NOT DISTINCT FROM $2 FOR UPDATE`,
      [orgId, e.tenantId],
    );
    if (!head) throw new Error("Evidence chain is not visible in this context.");
    const seq = Number(head.seq) + 1;
    // Millisecond precision: what PostgreSQL stores is what gets hashed and read back.
    const occurredAt = new Date((e.occurredAt ?? new Date()).getTime());
    const row = {
      seq,
      occurred_at: occurredAt,
      org_id: orgId,
      tenant_id: e.tenantId,
      actor_type: e.actorType,
      actor_id: e.actorId,
      actor_label: e.actorLabel,
      action: e.action,
      target_type: e.targetType ?? null,
      target_id: e.targetId ?? null,
      outcome: e.outcome,
      detail: scrub(e.detail ?? {}),
    };
    const hash = hashEvent(head.head, row);
    await tx.query(
      `INSERT INTO activity_events (org_id, tenant_id, seq, occurred_at, actor_type, actor_id, actor_label, action,
         target_type, target_id, outcome, detail, prev_hash, hash)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
      [
        orgId,
        e.tenantId,
        seq,
        occurredAt,
        row.actor_type,
        row.actor_id,
        row.actor_label,
        row.action,
        row.target_type,
        row.target_id,
        row.outcome,
        JSON.stringify(row.detail),
        head.head,
        hash,
      ],
    );
    await tx.query(
      `UPDATE chain_heads SET seq = $3, head = $4, updated_at = now()
       WHERE org_id = $1 AND tenant_id IS NOT DISTINCT FROM $2`,
      [orgId, e.tenantId, seq, hash],
    );
    return { seq, hash };
  };
  return e.tenantId === null ? asOrgWide(tx, write) : write();
}

type DbChainRow = Omit<ChainRow, "seq"> & { seq: string };

/** Reads one batch of a chain in sequence order, starting after `afterSeq`. */
export async function readChainBatch(
  tx: Tx,
  tenantId: string | null,
  afterSeq: number,
  limit: number,
): Promise<ChainRow[]> {
  const rows = await tx.query<DbChainRow>(
    `SELECT id::text, seq::text, occurred_at, org_id::text, tenant_id::text, actor_type, actor_id::text, actor_label,
            action, target_type, target_id, outcome, detail, prev_hash, hash
     FROM activity_events
     WHERE org_id = $1 AND tenant_id IS NOT DISTINCT FROM $2 AND activity_events.seq > $3
     ORDER BY activity_events.seq LIMIT $4`, // qualified: a bare "seq" would sort by the text output column (1, 10, 2…)
    [tx.ctx!.orgId, tenantId, afterSeq, limit],
  );
  return rows.map((r) => ({ ...r, seq: Number(r.seq) }));
}

/** Verifies a whole chain from its genesis (null anchor). For small chains and tests; workflows batch. */
export async function verifyWholeChain(tx: Tx, tenantId: string | null): Promise<ChainVerdict> {
  let anchor: string | null | undefined = null;
  let after = 0;
  let checked = 0;
  for (;;) {
    const batch = await readChainBatch(tx, tenantId, after, 1000);
    if (!batch.length) return { ok: true, badId: null, head: anchor ?? null, checked };
    const v = verifyChain(batch, anchor);
    checked += v.checked;
    if (!v.ok) return { ...v, checked };
    anchor = v.head;
    after = Number(batch[batch.length - 1]!.seq);
  }
}
