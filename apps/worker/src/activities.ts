import type { ChainVerificationResult } from "@opsx/contracts";
import { verifyChain } from "@opsx/crypto";
import { appendEvidence, readChainBatch, withContext, type DbContext } from "@opsx/db";
import { Context } from "@temporalio/activity";
import { pool } from "./db";

// Activities do the I/O. Each one is safe to run twice (Temporal retries after crashes and timeouts): reads are
// pure, progress writes overwrite, and finishing a run only acts while it is still "running".

/** Org-wide context for this organization's tenants. The worker never mixes organizations in one transaction. */
async function orgCtx(orgId: string): Promise<DbContext> {
  const base: DbContext = { orgId, tenantIds: [], orgWide: true, userId: null };
  const ids = await withContext(pool(), base, (tx) =>
    tx.query<{ id: string }>("SELECT opsx_org_tenant_ids AS id FROM opsx_org_tenant_ids($1)", [orgId]),
  );
  return { ...base, tenantIds: ids.map((r) => r.id) };
}

export async function listChains(orgId: string): Promise<{ tenantId: string | null; events: number }[]> {
  const ctx = await orgCtx(orgId);
  return withContext(pool(), ctx, async (tx) =>
    (
      await tx.query<{ tenant_id: string | null; seq: string }>(
        "SELECT tenant_id, seq FROM chain_heads ORDER BY tenant_id NULLS FIRST",
      )
    ).map((r) => ({ tenantId: r.tenant_id, events: Number(r.seq) })),
  );
}

export interface BatchIn {
  orgId: string;
  tenantId: string | null;
  afterSeq: number;
  anchor: string | null;
  limit: number;
}

export interface BatchOut {
  ok: boolean;
  done: boolean;
  checked: number;
  badId: string | null;
  head: string | null;
  lastSeq: number;
}

export async function verifyBatch(b: BatchIn): Promise<BatchOut> {
  Context.current().heartbeat({ afterSeq: b.afterSeq });
  const ctx = await orgCtx(b.orgId);
  return withContext(pool(), ctx, async (tx) => {
    const rows = await readChainBatch(tx, b.tenantId, b.afterSeq, b.limit);
    if (!rows.length) return { ok: true, done: true, checked: 0, badId: null, head: b.anchor, lastSeq: b.afterSeq };
    const v = verifyChain(rows, b.anchor);
    return {
      ok: v.ok,
      done: rows.length < b.limit,
      checked: v.checked,
      badId: v.badId,
      head: v.head,
      lastSeq: Number(rows[rows.length - 1]!.seq),
    };
  });
}

export async function recordProgress(p: {
  orgId: string;
  runId: string;
  chains: number;
  eventsChecked: number;
}): Promise<void> {
  const ctx = await orgCtx(p.orgId);
  await withContext(pool(), ctx, (tx) =>
    tx.query("UPDATE verification_runs SET chains = $2, events_checked = $3 WHERE id = $1 AND status = 'running'", [
      p.runId,
      p.chains,
      p.eventsChecked,
    ]),
  );
}

export async function finishRun(p: {
  orgId: string;
  runId: string;
  status: "completed" | "failed";
  result: ChainVerificationResult;
  error?: string;
}): Promise<void> {
  const ctx = await orgCtx(p.orgId);
  await withContext(pool(), ctx, async (tx) => {
    const updated = await tx.query(
      `UPDATE verification_runs
       SET status = $2, finished_at = now(), chains = $3, events_checked = $4, broken_chains = $5, result = $6
       WHERE id = $1 AND status = 'running' RETURNING id`,
      [
        p.runId,
        p.status,
        p.result.chains,
        p.result.eventsChecked,
        p.result.broken.length,
        JSON.stringify(p.error ? [...p.result.broken, { error: p.error.slice(0, 300) }] : p.result.broken),
      ],
    );
    if (!updated.length) return; // already finished by an earlier attempt
    await appendEvidence(tx, {
      tenantId: null,
      actorType: "workflow",
      actorId: null,
      actorLabel: "chainVerification",
      action: "evidence.verification_finished",
      targetType: "verification_run",
      targetId: p.runId,
      outcome: p.status === "completed" && p.result.broken.length === 0 ? "succeeded" : "failed",
      detail: {
        chains: p.result.chains,
        eventsChecked: p.result.eventsChecked,
        brokenChains: p.result.broken.length,
        error: p.error ?? null,
      },
    });
  });
}
