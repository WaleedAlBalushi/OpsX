import { visibleTenants, type Binding, type Role, type Stage } from "@opsx/contracts";
import { newToken, tokenHash } from "@opsx/crypto";
import type { DbContext, Tx } from "@opsx/db";
import { config } from "../config";
import { inContext, noContext } from "../db";

export const SESSION_COOKIE = "opsx_session";

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  mustChangePassword: boolean;
  totpEnrolled: boolean;
}

/** Everything a request knows about its caller. Built once per request by the guard. */
export interface AuthContext {
  sessionId: string;
  orgId: string;
  orgName: string;
  user: AuthUser;
  stage: Stage;
  bindings: Binding[];
  /** Tenants the user may see at all. */
  visibleTenantIds: string[];
  /** Tenants this request is scoped to (the header scope ∩ visible). */
  scopedTenantIds: string[];
  /** The user has an org-wide binding and the request is not narrowed to one tenant. */
  orgWide: boolean;
  /** Raw: the user has any org-wide binding (for org-level administration). */
  hasOrgWideBinding: boolean;
}

export function nextStage(u: AuthUser, mfaPassed: boolean): Stage {
  if (u.mustChangePassword) return "password_change";
  if (!u.totpEnrolled) return "mfa_enroll";
  if (!mfaPassed) return "mfa_verify";
  return "full";
}

/** The DB context for this request's scope. */
export function ctxOf(a: AuthContext): DbContext {
  return { orgId: a.orgId, tenantIds: a.scopedTenantIds, orgWide: a.orgWide, userId: a.user.id };
}

/** The DB context across everything the user can see (org administration, tenant creation). */
export function fullCtxOf(a: AuthContext, extraTenantIds: string[] = []): DbContext {
  return {
    orgId: a.orgId,
    tenantIds: [...a.visibleTenantIds, ...extraTenantIds],
    orgWide: a.hasOrgWideBinding,
    userId: a.user.id,
  };
}

export function cookieFor(token: string, maxAgeSeconds: number): string {
  return [
    `${SESSION_COOKIE}=${token}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Strict",
    `Max-Age=${maxAgeSeconds}`,
    ...(config.cookieSecure ? ["Secure"] : []),
  ].join("; ");
}

export const clearCookie = (): string => cookieFor("", 0);

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (header ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

export async function createSession(
  tx: Tx,
  userId: string,
  orgId: string,
  meta: { ip?: string; userAgent?: string },
): Promise<string> {
  const token = newToken();
  await tx.query(
    `INSERT INTO sessions (org_id, user_id, token_hash, expires_at, ip, user_agent)
     VALUES ($1, $2, $3, now() + make_interval(hours => $4), $5, $6)`,
    [orgId, userId, tokenHash(token), config.sessionHours, meta.ip ?? null, (meta.userAgent ?? "").slice(0, 300)],
  );
  return token;
}

interface SessionRow {
  session_id: string;
  user_id: string;
  org_id: string;
  mfa_passed: boolean;
  last_seen_at: Date;
}

/** Resolves a session cookie to an AuthContext, or null (expired, idle, revoked, disabled user). */
export async function loadSession(token: string | undefined, scope: string | undefined): Promise<AuthContext | null> {
  if (!token || token.length > 100) return null;
  const s = await noContext((tx) =>
    tx.one<SessionRow>("SELECT * FROM opsx_auth_find_session($1)", [tokenHash(token)]),
  );
  if (!s) return null;
  if (Date.now() - new Date(s.last_seen_at).getTime() > config.idleMinutes * 60_000) return null;

  const self: DbContext = { orgId: s.org_id, tenantIds: [], orgWide: false, userId: s.user_id };
  return inContext(self, async (tx) => {
    const u = await tx.one<{
      id: string;
      name: string;
      email: string;
      must_change_password: boolean;
      totp_enrolled_at: Date | null;
      org_name: string;
    }>(
      `SELECT u.id, u.name, u.email, u.must_change_password, u.totp_enrolled_at, o.name AS org_name
       FROM users u JOIN organizations o ON o.id = u.org_id WHERE u.id = $1`,
      [s.user_id],
    );
    if (!u) return null;
    const bindings = (
      await tx.query<{ role: Role; tenant_id: string | null }>(
        "SELECT role, tenant_id FROM role_bindings WHERE user_id = $1",
        [s.user_id],
      )
    ).map((b) => ({ role: b.role, tenantId: b.tenant_id }));
    const all = (await tx.query<{ id: string }>("SELECT opsx_org_tenant_ids AS id FROM opsx_org_tenant_ids($1)", [s.org_id])).map(
      (r) => r.id,
    );
    const visible = visibleTenants(bindings, all);
    const hasOrgWideBinding = bindings.some((b) => b.tenantId === null);
    let scoped = visible;
    if (scope && scope !== "all") scoped = visible.includes(scope) ? [scope] : [];
    if (Date.now() - new Date(s.last_seen_at).getTime() > 60_000)
      await tx.query("UPDATE sessions SET last_seen_at = now() WHERE id = $1", [s.session_id]);
    const user: AuthUser = {
      id: u.id,
      name: u.name,
      email: u.email,
      mustChangePassword: u.must_change_password,
      totpEnrolled: u.totp_enrolled_at !== null,
    };
    return {
      sessionId: s.session_id,
      orgId: s.org_id,
      orgName: u.org_name,
      user,
      stage: nextStage(user, s.mfa_passed),
      bindings,
      visibleTenantIds: visible,
      scopedTenantIds: scoped,
      orgWide: hasOrgWideBinding && (!scope || scope === "all"),
      hasOrgWideBinding,
    };
  });
}
