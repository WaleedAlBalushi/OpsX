import { one, query } from "../db";

// Approvals (Workflow Studio U7). A step that needs a person asks here: approved → it runs; rejected or expired → it
// fails with the reason; otherwise a pending request is recorded and the step waits. The run then pauses (status
// "waiting") and is queued again when nothing is pending any more; it resumes from its checkpoints, so finished steps
// never run twice. The person who started the run can't approve it (database check too).

export class WaitForApproval extends Error {}

export const ROLE_RANK: Record<string, number> = {
  viewer: 0,
  engineer: 1,
  soc_lead: 2,
  admin: 3,
};
export const ROLE_WORD: Record<string, string> = {
  engineer: "an engineer",
  soc_lead: "a SOC lead",
  admin: "an admin",
};

export interface ApprovalKey {
  runId: string;
  nodeId: string;
  targetKey: string;
  itemKey: string;
  requestedBy: string | null;
  hours: number;
}

export async function requireApproval(
  k: ApprovalKey,
  reason: string,
  request: Record<string, unknown>,
): Promise<{ by: string; note: string; at: string }> {
  const a = await one<{
    status: string;
    note: string;
    decided_at: string | null;
    by: string | null;
  }>(
    `SELECT a.status, a.note, a.decided_at::text AS decided_at, u.name AS by FROM workflow_approvals a
     LEFT JOIN users u ON u.id = a.decided_by
     WHERE a.run_id = $1 AND a.node_id = $2 AND a.target_key = $3 AND a.item_key = $4`,
    [k.runId, k.nodeId, k.targetKey, k.itemKey],
  );
  if (a?.status === "approved")
    return { by: a.by ?? "—", note: a.note, at: a.decided_at ?? "" };
  if (a?.status === "rejected")
    throw new Error(
      `Rejected by ${a.by ?? "—"}${a.note ? `: ${a.note}` : "."}`,
    );
  if (a?.status === "expired")
    throw new Error(
      `Nobody approved it within ${k.hours} h; the request expired.`,
    );
  if (!a)
    await query(
      `INSERT INTO workflow_approvals (run_id, node_id, target_key, item_key, reason, request, requested_by, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, NOW() + make_interval(hours => $8)) ON CONFLICT DO NOTHING`,
      [
        k.runId,
        k.nodeId,
        k.targetKey,
        k.itemKey,
        reason.slice(0, 1000),
        JSON.stringify(request),
        k.requestedBy,
        k.hours,
      ],
    );
  throw new WaitForApproval(`Waiting for approval: ${reason}`);
}

// Runs whose approvals are all decided go back to the queue (decision, expiry).
export async function requeueDecided(runIds?: string[]): Promise<number> {
  const r = await query<{ id: string }>(
    `UPDATE workflow_runs r SET status = 'queued', runner_id = NULL
     WHERE r.status = 'waiting' ${runIds ? "AND r.id = ANY($1)" : ""}
       AND NOT EXISTS (SELECT 1 FROM workflow_approvals a WHERE a.run_id = r.id AND a.status = 'pending')
     RETURNING r.id`,
    runIds ? [runIds] : [],
  );
  return r.length;
}

export async function expireApprovals(): Promise<number> {
  const r = await query<{ run_id: string }>(
    "UPDATE workflow_approvals SET status = 'expired', decided_at = NOW() WHERE status = 'pending' AND expires_at < NOW() RETURNING run_id",
  );
  if (r.length) await requeueDecided([...new Set(r.map((x) => x.run_id))]);
  return r.length;
}
