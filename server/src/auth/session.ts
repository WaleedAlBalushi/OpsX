// Sessions: random tokens, stored only as a hash, with an end time.
import { createHash, randomBytes } from "crypto";
import { config } from "../config";
import { one, query } from "../db";

export const SESSION_COOKIE = "opsx_session";
export type Role = "viewer" | "engineer" | "soc_lead" | "admin";
export type Stage = "change_password" | "full";

export interface UserRow {
  id: string;
  username: string;
  /** Optional: only for notifications. */
  email: string | null;
  name: string;
  role: Role;
  password_hash: string;
  must_change_password: boolean;
  failed_attempts: number;
  locked_until: Date | null;
  disabled: boolean;
  customer_scope: "all" | "list";
  last_login_at: Date | null;
  created_at: Date;
}

export interface SessionRow {
  id: string;
  user_id: string;
  expires_at: Date;
}

// A temporary password (set by an admin) only lets the user choose their own; nothing else works until then.
export function nextStage(user: Pick<UserRow, "must_change_password">): Stage {
  return user.must_change_password ? "change_password" : "full";
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export async function createSession(
  userId: string,
  ip: string,
  userAgent: string,
): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  await query(
    `INSERT INTO sessions (token_hash, user_id, ip, user_agent, expires_at)
     VALUES ($1, $2, $3, $4, NOW() + make_interval(hours => $5))`,
    [
      hashToken(token),
      userId,
      ip,
      userAgent.slice(0, 300),
      config.sessionHours,
    ],
  );
  return token;
}

export async function loadSession(
  token: string | undefined,
): Promise<{ session: SessionRow; user: UserRow } | null> {
  if (!token) return null;
  const session = await one<SessionRow>(
    "SELECT id, user_id, expires_at FROM sessions WHERE token_hash = $1 AND expires_at > NOW()",
    [hashToken(token)],
  );
  if (!session) return null;
  const user = await one<UserRow>(
    "SELECT * FROM users WHERE id = $1 AND disabled = FALSE",
    [session.user_id],
  );
  return user ? { session, user } : null;
}

export function parseCookies(
  header: string | undefined,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (header ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0)
      out[part.slice(0, i).trim()] = decodeURIComponent(
        part.slice(i + 1).trim(),
      );
  }
  return out;
}

export function publicUser(u: UserRow) {
  return {
    id: u.id,
    username: u.username,
    email: u.email,
    name: u.name,
    role: u.role,
  };
}
