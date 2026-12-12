// User accounts, roles, customer scope and reading the audit log (admin).
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Req,
} from "@nestjs/common";
import { audit, clientIp } from "../audit";
import { one, query, tx } from "../db";
import { AuthedRequest, Roles } from "../auth/guard";
import type { Role } from "../auth/session";
import { hashPassword, temporaryPassword } from "../security/password";
import { bool, oneOf, optionalEmail, req as reqText, username, uuid } from "../validate";

const ROLES: readonly Role[] = ["viewer", "engineer", "soc_lead", "admin"];
const COLUMNS =
  "id, username, email, name, role, disabled, must_change_password, last_login_at, created_at, customer_scope,\n  ARRAY(SELECT customer_id FROM user_customers uc WHERE uc.user_id = users.id) AS customers";

/** Usernames and (when given) emails are unique. `self` = the user being edited. */
async function refuseTaken(name: string, address: string | null, self: string | null = null) {
  if (await one("SELECT 1 FROM users WHERE username = $1 AND id IS DISTINCT FROM $2::uuid", [name, self]))
    throw new BadRequestException("This username is already taken.");
  if (address && (await one("SELECT 1 FROM users WHERE lower(email) = $1 AND id IS DISTINCT FROM $2::uuid", [address, self])))
    throw new BadRequestException("A user with this email already exists.");
}

@Controller("users")
@Roles("admin")
export class UsersController {
  // Every account with its role, state and customer scope. Never a password hash.
  @Get()
  list() {
    return query(`SELECT ${COLUMNS} FROM users ORDER BY created_at`);
  }

  // Returns a temporary password once; the user must change it at first sign-in.
  @Post()
  async create(
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    const name = username(body);
    const address = optionalEmail(body);
    await refuseTaken(name, address);
    const temp = temporaryPassword();
    const user = await one<{ id: string }>(
      `INSERT INTO users (username, email, name, role, password_hash, must_change_password) VALUES ($1, $2, $3, $4, $5, TRUE) RETURNING id`,
      [
        name,
        address,
        reqText(body, "name", 120),
        oneOf(body, "role", ROLES),
        await hashPassword(temp),
      ],
    );
    await audit(
      req.auth.user,
      "user.created",
      { type: "user", id: user!.id },
      { username: name, email: address, role: body.role },
      clientIp(req),
    );
    return { id: user!.id, temporaryPassword: temp };
  }

  // Change an account's role, name, username, email, customers or disabled state. Nobody changes their own role or
  // disables themselves.
  @Patch(":id")
  async update(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    uuid(id);
    if (id === req.auth.user.id && (body?.role !== undefined || body?.disabled !== undefined))
      throw new BadRequestException(
        "You cannot change your own role or disable yourself.",
      );
    const current = await one<{ username: string; email: string | null; name: string; role: Role; disabled: boolean }>(
      "SELECT username, email, name, role, disabled FROM users WHERE id = $1",
      [id],
    );
    if (!current) throw new NotFoundException();
    const role =
      body?.role === undefined ? current.role : oneOf(body, "role", ROLES);
    const disabled = bool(body, "disabled", current.disabled);
    const login = body?.username === undefined ? current.username : username(body);
    // An empty email removes it; leaving the field out keeps it.
    const address = body?.email === undefined ? current.email : optionalEmail(body);
    const name = body?.name === undefined ? current.name : reqText(body, "name", 120);
    await refuseTaken(login, address === current.email ? null : address, id);
    // customers: null = all of them; a list = only those (an admin always sees all).
    const scope = body?.customers === undefined ? undefined : body.customers === null ? null : (Array.isArray(body.customers) ? body.customers : [body.customers]).map((c) => uuid(String(c)));
    if (scope && role === "admin") throw new BadRequestException("An admin sees every customer. Choose another role to limit this user.");
    await tx(async (c) => {
      // An admin sees all customers, so a promotion lifts the limit.
      await c.query(
        `UPDATE users SET role = $2::user_role, disabled = $3, username = $4, email = $5, name = $6, updated_at = NOW(),
           customer_scope = CASE WHEN $2::user_role = 'admin' THEN 'all' ELSE COALESCE($7::text, customer_scope) END WHERE id = $1`,
        [id, role, disabled, login, address, name, scope === undefined ? null : scope ? "list" : "all"],
      );
      if (scope !== undefined || role === "admin") await c.query("DELETE FROM user_customers WHERE user_id = $1", [id]);
      if (scope) await c.query("INSERT INTO user_customers (user_id, customer_id) SELECT $1, unnest($2::uuid[]) ON CONFLICT DO NOTHING", [id, scope]);
    });
    if (disabled) await query("DELETE FROM sessions WHERE user_id = $1", [id]);
    await audit(
      req.auth.user,
      "user.updated",
      { type: "user", id },
      { from: current, to: { username: login, email: address, name, role, disabled }, ...(scope === undefined ? {} : { customers: scope ?? "all" }) },
      clientIp(req),
    );
    return { ok: true };
  }

  // Set a temporary password (shown once) and end the person's sessions; they must choose their own at the next
  // sign-in.
  @Post(":id/reset-password")
  async resetPassword(@Param("id") id: string, @Req() req: AuthedRequest) {
    uuid(id);
    const temp = temporaryPassword();
    const done = await query(
      "UPDATE users SET password_hash = $2, must_change_password = TRUE, failed_attempts = 0, locked_until = NULL, updated_at = NOW() WHERE id = $1 RETURNING id",
      [id, await hashPassword(temp)],
    );
    if (!done.length) throw new NotFoundException();
    await query("DELETE FROM sessions WHERE user_id = $1", [id]);
    await audit(
      req.auth.user,
      "user.password_reset",
      { type: "user", id },
      {},
      clientIp(req),
    );
    return { temporaryPassword: temp };
  }

}

@Controller("audit")
@Roles("admin", "soc_lead")
export class AuditController {
  // The audit log, newest first (paged, filtered by action, actor and target).
  @Get()
  list() {
    return query(
      `SELECT id, at, actor_label, action, target_type, target_id, detail, ip FROM audit_log ORDER BY id DESC LIMIT 500`,
    );
  }
}
