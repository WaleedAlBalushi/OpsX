import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Post,
  Req,
  Res,
  UnauthorizedException,
} from "@nestjs/common";
import { timingSafeEqual } from "crypto";
import type { Request, Response } from "express";
import { audit, clientIp } from "../audit";
import { config } from "../config";
import { one, query, tx } from "../db";
import {
  hashPassword,
  passwordProblem,
  verifyPassword,
} from "../security/password";
import { open, seal } from "../security/secretbox";
import { newTotpSecret, otpauthUri, verifyTotp } from "../security/totp";
import { email, req as reqText } from "../validate";
import { AnyStage, AuthedRequest, Public } from "./guard";
import {
  createSession,
  hashToken,
  nextStage,
  parseCookies,
  publicUser,
  SESSION_COOKIE,
  UserRow,
} from "./session";

const MAX_FAILED = 5;
const LOCK_MINUTES = 15;
// Used when the email is unknown so the response time does not reveal which accounts exist.
const DUMMY_HASH =
  "scrypt$16384$8$1$AAAAAAAAAAAAAAAAAAAAAA==$" + "A".repeat(86) + "==";

function setCookie(res: Response, token: string): void {
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "strict",
    secure: config.cookieSecure,
    path: "/",
    maxAge: config.sessionHours * 3600 * 1000,
  });
}

function sameToken(a: string, b: string): boolean {
  const x = Buffer.from(a),
    y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

@Controller("auth")
export class AuthController {
  @Public()
  @Get("setup")
  async setupStatus() {
    const row = await one<{ n: string }>("SELECT count(*) AS n FROM users");
    return { needsSetup: Number(row?.n) === 0 };
  }

  // Creates the first admin. Needs the one-time token from the installer; disabled once any user exists.
  @Public()
  @Post("setup")
  async setup(@Body() body: Record<string, unknown>, @Req() req: Request) {
    const expected = config.setupToken();
    const given = typeof body?.setupToken === "string" ? body.setupToken : "";
    if (!expected || !sameToken(given, expected))
      throw new ForbiddenException("Setup token is not valid.");
    const problem = passwordProblem(body?.password);
    if (problem) throw new BadRequestException(problem);
    const user = await tx(async (c) => {
      await c.query("LOCK TABLE users IN EXCLUSIVE MODE");
      const { rows } = await c.query("SELECT count(*) AS n FROM users");
      if (Number(rows[0].n) > 0)
        throw new ForbiddenException("Setup is already complete.");
      const created = await c.query<UserRow>(
        `INSERT INTO users (email, name, role, password_hash) VALUES ($1, $2, 'admin', $3) RETURNING *`,
        [
          email(body),
          reqText(body, "name", 120),
          await hashPassword(body.password as string),
        ],
      );
      return created.rows[0];
    });
    await audit(
      user,
      "setup.first_admin",
      { type: "user", id: user.id },
      {},
      clientIp(req),
    );
    return { ok: true };
  }

  @Public()
  @Post("login")
  @HttpCode(200)
  async login(
    @Body() body: Record<string, unknown>,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const address =
      typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
    const password = typeof body?.password === "string" ? body.password : "";
    const ip = clientIp(req);
    const user = await one<UserRow>(
      "SELECT * FROM users WHERE lower(email) = $1",
      [address],
    );

    if (!user || user.disabled) {
      await verifyPassword(password, DUMMY_HASH);
      await audit(
        null,
        "auth.login_failed",
        null,
        { email: address.slice(0, 254), reason: "unknown_or_disabled" },
        ip,
      );
      throw new UnauthorizedException("Email or password is wrong.");
    }
    if (user.locked_until && user.locked_until > new Date()) {
      await audit(
        user,
        "auth.login_blocked",
        { type: "user", id: user.id },
        { reason: "locked" },
        ip,
      );
      throw new UnauthorizedException(
        `Account locked. Try again after ${LOCK_MINUTES} minutes.`,
      );
    }
    if (!(await verifyPassword(password, user.password_hash))) {
      const attempts = user.failed_attempts + 1;
      await query(
        `UPDATE users SET failed_attempts = $2,
           locked_until = CASE WHEN $3 THEN NOW() + interval '${LOCK_MINUTES} minutes' ELSE locked_until END
         WHERE id = $1`,
        [
          user.id,
          attempts >= MAX_FAILED ? 0 : attempts,
          attempts >= MAX_FAILED,
        ],
      );
      await audit(
        user,
        attempts >= MAX_FAILED ? "auth.locked" : "auth.login_failed",
        { type: "user", id: user.id },
        { attempts },
        ip,
      );
      throw new UnauthorizedException("Email or password is wrong.");
    }

    await query(
      "UPDATE users SET failed_attempts = 0, locked_until = NULL WHERE id = $1",
      [user.id],
    );
    setCookie(
      res,
      await createSession(
        user.id,
        false,
        ip,
        String(req.headers["user-agent"] ?? ""),
      ),
    );
    await audit(
      user,
      "auth.password_ok",
      { type: "user", id: user.id },
      {},
      ip,
    );
    return { stage: nextStage(user, false) };
  }

  @AnyStage()
  @Get("me")
  me(@Req() req: AuthedRequest) {
    return { user: publicUser(req.auth.user), stage: req.auth.stage, devAutoLogin: !!req.auth.dev };
  }

  @AnyStage()
  @Post("mfa/verify")
  @HttpCode(200)
  async verifyMfa(
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    const { user, session } = req.auth;
    if (!user.mfa_enabled || !user.mfa_secret_enc)
      throw new BadRequestException("MFA is not set up.");
    const step = verifyTotp(
      open(user.mfa_secret_enc),
      String(body?.code ?? ""),
      Number(user.mfa_last_step),
    );
    if (step === null) {
      await audit(
        user,
        "auth.mfa_failed",
        { type: "user", id: user.id },
        {},
        clientIp(req),
      );
      throw new UnauthorizedException("Code is not valid.");
    }
    await query(
      "UPDATE users SET mfa_last_step = $2, last_login_at = NOW() WHERE id = $1",
      [user.id, step],
    );
    await query("UPDATE sessions SET mfa_passed = TRUE WHERE id = $1", [
      session.id,
    ]);
    await audit(
      user,
      "auth.login",
      { type: "user", id: user.id },
      {},
      clientIp(req),
    );
    return { stage: nextStage(user, true) };
  }

  @AnyStage()
  @Post("mfa/enroll/start")
  @HttpCode(200)
  async startEnroll(@Req() req: AuthedRequest) {
    const { user, stage } = req.auth;
    if (stage === "mfa")
      throw new ForbiddenException("Verify your current code first.");
    const secret = newTotpSecret();
    await query("UPDATE users SET mfa_pending_enc = $2 WHERE id = $1", [
      user.id,
      seal(secret),
    ]);
    return { secret, otpauth: otpauthUri(secret, user.email) };
  }

  @AnyStage()
  @Post("mfa/enroll/confirm")
  @HttpCode(200)
  async confirmEnroll(
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    const { user, session, stage } = req.auth;
    if (stage === "mfa" || !user.mfa_pending_enc)
      throw new BadRequestException("Start MFA setup first.");
    const secret = open(user.mfa_pending_enc);
    const step = verifyTotp(secret, String(body?.code ?? ""), 0);
    if (step === null)
      throw new BadRequestException(
        "Code is not valid. Check the time on your phone.",
      );
    await query(
      `UPDATE users SET mfa_secret_enc = mfa_pending_enc, mfa_pending_enc = NULL, mfa_enabled = TRUE,
         mfa_last_step = $2, last_login_at = NOW(), updated_at = NOW() WHERE id = $1`,
      [user.id, step],
    );
    await query("UPDATE sessions SET mfa_passed = TRUE WHERE id = $1", [
      session.id,
    ]);
    await audit(
      user,
      "auth.mfa_enrolled",
      { type: "user", id: user.id },
      {},
      clientIp(req),
    );
    return { stage: nextStage({ ...user, mfa_enabled: true }, true) };
  }

  @AnyStage()
  @Post("password")
  @HttpCode(200)
  async changePassword(
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    const { user, session, stage } = req.auth;
    if (stage === "mfa")
      throw new ForbiddenException("Verify your code first.");
    if (
      !(await verifyPassword(String(body?.current ?? ""), user.password_hash))
    )
      throw new BadRequestException("Current password is wrong.");
    const problem = passwordProblem(body?.next);
    if (problem) throw new BadRequestException(problem);
    if (body.next === body.current)
      throw new BadRequestException("Choose a new password.");
    await query(
      "UPDATE users SET password_hash = $2, must_change_password = FALSE, updated_at = NOW() WHERE id = $1",
      [user.id, await hashPassword(body.next as string)],
    );
    // Sign out every other session of this user.
    await query("DELETE FROM sessions WHERE user_id = $1 AND id <> $2", [
      user.id,
      session.id,
    ]);
    await audit(
      user,
      "auth.password_changed",
      { type: "user", id: user.id },
      {},
      clientIp(req),
    );
    return {
      stage: nextStage(
        { ...user, must_change_password: false },
        session.mfa_passed,
      ),
    };
  }

  @Public()
  @Post("logout")
  @HttpCode(200)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
    if (token)
      await query("DELETE FROM sessions WHERE token_hash = $1", [
        hashToken(token),
      ]);
    res.clearCookie(SESSION_COOKIE, { path: "/" });
    return { ok: true };
  }
}
