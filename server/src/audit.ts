import type { Request } from "express";
import { query } from "./db";
import type { UserRow } from "./auth/session";

export function clientIp(req: Request): string {
  return (req.ip ?? "").replace(/^::ffff:/, "");
}

// Never put secrets in `detail`.
export async function audit(
  actor: Pick<UserRow, "id" | "username"> | { system: string } | null,
  action: string,
  target: { type: string; id?: string } | null,
  detail: Record<string, unknown>,
  ip?: string,
): Promise<void> {
  const label = !actor
    ? "anonymous"
    : "system" in actor
      ? `system:${actor.system}`
      : actor.username;
  const actorId = actor && "id" in actor ? actor.id : null;
  await query(
    `INSERT INTO audit_log (actor_user_id, actor_label, action, target_type, target_id, detail, ip)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      actorId,
      label,
      action,
      target?.type ?? null,
      target?.id ?? null,
      JSON.stringify(detail),
      ip ?? null,
    ],
  );
}
