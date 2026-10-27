import { createHash, randomBytes } from "crypto";
import { config } from "../config";
import { one, query } from "../db";

export const SESSION_COOKIE = "opsx_session";
export type Role = "viewer" | "engineer" | "soc_lead" | "admin";
export type Stage = "mfa" | "change_password" | "enroll" | "full";

export interface UserRow {
  id: string;
  email: string;
  name: string;
  role: Role;
  password_hash: string;
  must_change_password: boolean;
  mfa_secret_enc: string | null;
  mfa_pending_enc: string | null;
  mfa_enabled: boolean;
  mfa_last_step: string;
  failed_attempts: number;
  locked_until: Date | null;
  disabled: boolean;
  last_login_at: Date | null;
  created_at: Date;
}

export interface SessionRow {
  id: string;
  user_id: string;
  mfa_passed: boolean;
  expires_at: Date;
}

// Order matters: prove MFA first, then change a temporary password, then enrol MFA if missing.
export function nextStage(
  user: Pick<UserRow, "mfa_enabled" | "must_change_password">,
  mfaPassed: boolean,
): Stage {
  if (user.mfa_enabled && !mfaPassed) return "mfa";
  if (user.must_change_password) return "change_password";
  if (!user.mfa_enabled) return "enroll";
  return "full";
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export async function createSession(
  userId: string,
  mfaPassed: boolean,
  ip: string,
  userAgent: string,
): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  await query(
    `INSERT INTO sessions (token_hash, user_id, mfa_passed, ip, user_agent, expires_at)
     VALUES ($1, $2, $3, $4, $5, NOW() + make_interval(hours => $6))`,
    [
      hashToken(token),
      userId,
      mfaPassed,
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
    "SELECT id, user_id, mfa_passed, expires_at FROM sessions WHERE token_hash = $1 AND expires_at > NOW()",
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
    email: u.email,
    name: u.name,
    role: u.role,
    mfaEnabled: u.mfa_enabled,
  };
}
