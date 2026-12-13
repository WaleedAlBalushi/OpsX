// Writes the audit log: who did what to which target. Every write action calls it, or the change recorder does.
import type { Request } from "express";
import { query } from "./db";
import type { UserRow } from "./auth/session";
import { context } from "./request-context";

export function clientIp(req: Request): string {
  return (req.ip ?? "").replace(/^::ffff:/, "");
}

/** Entries about the same operation, change request, run or job belong together, whoever or whatever wrote them. */
const CHAINED = new Set(["operation", "change_request", "workflow_run", "workflow_approval", "recovery_job", "enrollment"]);

// Never put secrets in `detail`. Returns the entry's id; inside a request, the change recorder learns it too
// (change-recorder.ts), so the request isn't recorded twice and the page can share exactly this entry.
export async function audit(
  actor: (Pick<UserRow, "id" | "username"> & { role?: string }) | { system: string } | null,
  action: string,
  target: { type: string; id?: string } | null,
  detail: Record<string, unknown>,
  ip?: string,
): Promise<string> {
  const label = !actor
    ? "anonymous"
    : "system" in actor
      ? `system:${actor.system}`
      : actor.username;
  const actorId = actor && "id" in actor ? actor.id : null;
  const ctx = context();
  const rows = await query<{ id: string }>(
    `INSERT INTO audit_log (actor_user_id, actor_label, action, target_type, target_id, detail, ip, actor_role, origin, request_id, correlation_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id::text AS id`,
    [
      actorId,
      label,
      action,
      target?.type ?? null,
      target?.id ?? null,
      JSON.stringify(detail),
      ip ?? null,
      actor && "role" in actor ? (actor.role ?? null) : (ctx?.actor?.id === actorId && actorId ? ctx!.actor!.role : null),
      ctx?.origin ?? null,
      ctx?.request ?? null,
      target?.id && CHAINED.has(target.type) ? target.id : (ctx?.request ?? null),
    ],
  );
  const id = rows[0]?.id ?? "";
  if (id) ctx?.audited.push(id);
  return id;
}
