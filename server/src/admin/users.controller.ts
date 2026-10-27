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
import { one, query } from "../db";
import { AuthedRequest, Roles } from "../auth/guard";
import type { Role } from "../auth/session";
import { hashPassword, temporaryPassword } from "../security/password";
import { bool, email, oneOf, req as reqText, uuid } from "../validate";

const ROLES: readonly Role[] = ["viewer", "engineer", "soc_lead", "admin"];
const COLUMNS =
  "id, email, name, role, mfa_enabled, disabled, must_change_password, last_login_at, created_at";

@Controller("users")
@Roles("admin")
export class UsersController {
  @Get()
  list() {
    return query(`SELECT ${COLUMNS} FROM users ORDER BY created_at`);
  }

  // Returns a temporary password once; the user must change it and set up MFA at first sign-in.
  @Post()
  async create(
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    const address = email(body);
    if (await one("SELECT 1 FROM users WHERE lower(email) = $1", [address]))
      throw new BadRequestException("A user with this email already exists.");
    const temp = temporaryPassword();
    const user = await one<{ id: string }>(
      `INSERT INTO users (email, name, role, password_hash, must_change_password) VALUES ($1, $2, $3, $4, TRUE) RETURNING id`,
      [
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
      { email: address, role: body.role },
      clientIp(req),
    );
    return { id: user!.id, temporaryPassword: temp };
  }

  @Patch(":id")
  async update(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    uuid(id);
    if (id === req.auth.user.id)
      throw new BadRequestException(
        "You cannot change your own role or disable yourself.",
      );
    const current = await one<{ role: Role; disabled: boolean }>(
      "SELECT role, disabled FROM users WHERE id = $1",
      [id],
    );
    if (!current) throw new NotFoundException();
    const role =
      body?.role === undefined ? current.role : oneOf(body, "role", ROLES);
    const disabled = bool(body, "disabled", current.disabled);
    await query(
      "UPDATE users SET role = $2, disabled = $3, updated_at = NOW() WHERE id = $1",
      [id, role, disabled],
    );
    if (disabled) await query("DELETE FROM sessions WHERE user_id = $1", [id]);
    await audit(
      req.auth.user,
      "user.updated",
      { type: "user", id },
      { from: current, to: { role, disabled } },
      clientIp(req),
    );
    return { ok: true };
  }

  @Post(":id/reset-password")
  async resetPassword(@Param("id") id: string, @Req() req: AuthedRequest) {
    uuid(id);
    const temp = temporaryPassword();
    const done = await query(
      "UPDATE users SET password_hash = $2, must_change_password = TRUE, updated_at = NOW() WHERE id = $1 RETURNING id",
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

  @Post(":id/reset-mfa")
  async resetMfa(@Param("id") id: string, @Req() req: AuthedRequest) {
    uuid(id);
    const done = await query(
      `UPDATE users SET mfa_enabled = FALSE, mfa_secret_enc = NULL, mfa_pending_enc = NULL, mfa_last_step = 0, updated_at = NOW()
       WHERE id = $1 RETURNING id`,
      [id],
    );
    if (!done.length) throw new NotFoundException();
    await query("DELETE FROM sessions WHERE user_id = $1", [id]);
    await audit(
      req.auth.user,
      "user.mfa_reset",
      { type: "user", id },
      {},
      clientIp(req),
    );
    return { ok: true };
  }
}

@Controller("audit")
@Roles("admin", "soc_lead")
export class AuditController {
  @Get()
  list() {
    return query(
      `SELECT id, at, actor_label, action, target_type, target_id, detail, ip FROM audit_log ORDER BY id DESC LIMIT 500`,
    );
  }
}
