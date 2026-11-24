import { Body, Controller, Delete, Get, Param, Post } from "@nestjs/common";
import { can, CreateBindingBody, CreateUserBody, ROLES, type Role } from "@opsx/contracts";
import { hashPassword, temporaryPassword } from "@opsx/crypto";
import { isUuid } from "@opsx/db";
import { Auth } from "./auth/guard";
import { fullCtxOf, type AuthContext } from "./auth/session";
import { inContext } from "./db";
import { recordBy } from "./evidence";
import { parse, problems } from "./http";

// Users belong to the organization; what they can see comes only from role bindings (org-wide or per tenant).

interface UserRow {
  id: string;
  name: string;
  email: string;
  status: "active" | "disabled";
  mfa: boolean;
  must_change_password: boolean;
  last_login_at: string | null;
  created_at: string;
  bindings: { id: string; role: Role; tenant_id: string | null; tenant_name: string | null }[];
}

@Controller("users")
export class UsersController {
  @Get()
  list(@Auth() a: AuthContext): Promise<UserRow[]> {
    if (!can(a.bindings, { kind: "user.manage" })) throw problems.forbidden("Only a Platform Admin can list users.");
    return inContext(fullCtxOf(a), (tx) =>
      tx.query<UserRow>(
        `SELECT u.id, u.name, u.email, u.status, u.totp_enrolled_at IS NOT NULL AS mfa, u.must_change_password,
                u.last_login_at, u.created_at,
                coalesce(json_agg(json_build_object('id', b.id, 'role', b.role, 'tenant_id', b.tenant_id, 'tenant_name', t.name)
                         ORDER BY b.created_at) FILTER (WHERE b.id IS NOT NULL), '[]') AS bindings
         FROM users u
         LEFT JOIN role_bindings b ON b.user_id = u.id
         LEFT JOIN tenants t ON t.id = b.tenant_id
         GROUP BY u.id ORDER BY u.name`,
      ),
    );
  }

  /** Creates a user with a one-time password (shown once); they must change it and enrol MFA at first sign-in. */
  @Post()
  async create(@Auth() a: AuthContext, @Body() body: unknown) {
    if (!can(a.bindings, { kind: "user.manage" })) throw problems.forbidden("Only a Platform Admin can add users.");
    const b = parse(CreateUserBody, body);
    const once = temporaryPassword();
    const hash = await hashPassword(once);
    return inContext(fullCtxOf(a), async (tx) => {
      const u = await tx.one<{ id: string }>(
        `INSERT INTO users (org_id, email, name, password_hash, must_change_password) VALUES ($1, $2, $3, $4, true) RETURNING id`,
        [a.orgId, b.email, b.name, hash],
      );
      await recordBy(tx, a, {
        tenantId: null,
        action: "user.created",
        targetType: "user",
        targetId: u!.id,
        outcome: "succeeded",
        detail: { email: b.email },
      });
      return { id: u!.id, email: b.email, oneTimePassword: once };
    });
  }

  @Post(":id/disable")
  async disable(@Auth() a: AuthContext, @Param("id") id: string) {
    if (!can(a.bindings, { kind: "user.manage" })) throw problems.forbidden();
    if (!isUuid(id)) throw problems.notFound("That user");
    if (id === a.user.id) throw problems.invalid("You can't disable your own account.");
    return inContext(fullCtxOf(a), async (tx) => {
      const r = await tx.query("UPDATE users SET status = 'disabled' WHERE id = $1 RETURNING id", [id]);
      if (!r.length) throw problems.notFound("That user");
      await tx.query("DELETE FROM sessions WHERE user_id = $1", [id]);
      await recordBy(tx, a, {
        tenantId: null,
        action: "user.disabled",
        targetType: "user",
        targetId: id,
        outcome: "succeeded",
      });
      return { ok: true };
    });
  }
}

@Controller("role-bindings")
export class BindingsController {
  @Post()
  async grant(@Auth() a: AuthContext, @Body() body: unknown) {
    const b = parse(CreateBindingBody, body);
    if (b.tenantId !== null && !a.visibleTenantIds.includes(b.tenantId)) throw problems.notFound("That customer");
    if (!can(a.bindings, { kind: "binding.grant", role: b.role, tenantId: b.tenantId }))
      throw problems.forbidden("You can't grant this role here.");
    return inContext(fullCtxOf(a), async (tx) => {
      const user = await tx.one<{ id: string }>("SELECT id FROM users WHERE id = $1 AND status = 'active'", [b.userId]);
      if (!user) throw problems.notFound("That user");
      const row = await tx.one<{ id: string }>(
        `INSERT INTO role_bindings (org_id, user_id, role, tenant_id, created_by) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [a.orgId, b.userId, b.role, b.tenantId, a.user.id],
      );
      await recordBy(tx, a, {
        tenantId: b.tenantId,
        action: "role.granted",
        targetType: "user",
        targetId: b.userId,
        outcome: "succeeded",
        detail: { role: b.role, scope: b.tenantId ?? "org" },
      });
      return { id: row!.id };
    });
  }

  @Delete(":id")
  async revoke(@Auth() a: AuthContext, @Param("id") id: string) {
    if (!isUuid(id)) throw problems.notFound("That role");
    return inContext(fullCtxOf(a), async (tx) => {
      const b = await tx.one<{ user_id: string; role: Role; tenant_id: string | null }>(
        "SELECT user_id, role, tenant_id FROM role_bindings WHERE id = $1 FOR UPDATE",
        [id],
      );
      if (!b || !ROLES.includes(b.role)) throw problems.notFound("That role");
      if (!can(a.bindings, { kind: "binding.grant", role: b.role, tenantId: b.tenant_id }))
        throw problems.forbidden("You can't remove this role.");
      if (b.role === "platform_admin" && b.tenant_id === null) {
        const left = await tx.one<{ n: number }>(
          `SELECT count(*)::int AS n FROM role_bindings rb JOIN users u ON u.id = rb.user_id
           WHERE rb.role = 'platform_admin' AND rb.tenant_id IS NULL AND u.status = 'active' AND rb.id <> $1`,
          [id],
        );
        if (!left || left.n === 0) throw problems.conflict("This is the last Platform Admin; add another one first.");
      }
      await tx.query("DELETE FROM role_bindings WHERE id = $1", [id]);
      await recordBy(tx, a, {
        tenantId: b.tenant_id,
        action: "role.revoked",
        targetType: "user",
        targetId: b.user_id,
        outcome: "succeeded",
        detail: { role: b.role, scope: b.tenant_id ?? "org" },
      });
      return { ok: true };
    });
  }
}
