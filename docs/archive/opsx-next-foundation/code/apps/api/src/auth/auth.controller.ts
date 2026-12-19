import { Body, Controller, Get, HttpCode, Post, Req, Res } from "@nestjs/common";
import { CodeBody, LoginBody, PasswordChangeBody, SetupBody, type Me, type Stage } from "@opsx/contracts";
import {
  DUMMY_HASH,
  hashPassword,
  newToken,
  newTotpSecret,
  open,
  otpauthUri,
  safeEqual,
  seal,
  tokenHash,
  verifyPassword,
  verifyTotp,
} from "@opsx/crypto";
import type { DbContext } from "@opsx/db";
import type { Request, Response } from "express";
import { config } from "../config";
import { inContext, noContext } from "../db";
import { recordAs, recordBy } from "../evidence";
import { parse, problems } from "../http";
import { AnyStage, Auth, Public } from "./guard";
import { LOCK_AFTER_FAILURES, LOCK_MINUTES, loginByEmail, loginByIp, mfaBySession } from "./limiter";
import { clearCookie, cookieFor, createSession, type AuthContext } from "./session";

const maxAge = () => config.sessionHours * 3600;
const meta = (req: Request) => ({ ip: req.ip, userAgent: req.headers["user-agent"] });
const selfCtx = (a: AuthContext): DbContext => ({ orgId: a.orgId, tenantIds: [], orgWide: false, userId: a.user.id });

@Controller("auth")
export class AuthController {
  @Public()
  @Get("state")
  async state() {
    const setupNeeded = await noContext(
      async (tx) => (await tx.one<{ n: boolean }>("SELECT opsx_setup_needed() AS n"))!.n,
    );
    return { setupNeeded, version: config.version };
  }

  /** First admin and organization. Needs the one-time setup token printed by `opsxctl init`. */
  @Public()
  @Post("setup")
  @HttpCode(200)
  async setup(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const b = parse(SetupBody, body);
    const expected = config.setupToken();
    if (expected.length < 16 || !safeEqual(b.setupToken, expected))
      throw problems.forbidden("The setup token is not valid.");
    const hash = await hashPassword(b.password);
    const created = await noContext(async (tx) => {
      if (!(await tx.one<{ n: boolean }>("SELECT opsx_setup_needed() AS n"))!.n) return null;
      return tx.one<{ org_id: string; user_id: string }>("SELECT * FROM opsx_setup_create($1, $2, $3, $4)", [
        b.organization,
        b.name,
        b.email,
        hash,
      ]);
    });
    if (!created) throw problems.conflict("Setup is already done. Sign in instead.");
    const ctx: DbContext = { orgId: created.org_id, tenantIds: [], orgWide: true, userId: created.user_id };
    const token = await inContext(ctx, async (tx) => {
      await recordAs(
        tx,
        { id: created.user_id, label: b.email },
        {
          tenantId: null,
          action: "org.created",
          targetType: "organization",
          targetId: created.org_id,
          outcome: "succeeded",
          detail: { organization: b.organization, firstAdmin: b.email },
        },
      );
      return createSession(tx, created.user_id, created.org_id, meta(req));
    });
    res.setHeader("Set-Cookie", cookieFor(token, maxAge()));
    return { stage: "mfa_enroll" satisfies Stage };
  }

  @Public()
  @Post("login")
  @HttpCode(200)
  async login(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const b = parse(LoginBody, body);
    if (!loginByIp.hit(req.ip ?? "?") || !loginByEmail.hit(b.email))
      throw problems.rateLimited("Too many sign-in attempts. Wait a few minutes and try again.");
    const u = await noContext((tx) =>
      tx.one<{ id: string; org_id: string; password_hash: string; status: string; locked_until: Date | null }>(
        "SELECT * FROM opsx_auth_find_user($1)",
        [b.email],
      ),
    );
    const ok = await verifyPassword(b.password, u?.password_hash ?? DUMMY_HASH);
    const wrong = problems.unauthorized("Email or password is wrong.");
    if (!u) throw wrong;
    const ctx: DbContext = { orgId: u.org_id, tenantIds: [], orgWide: false, userId: u.id };
    const locked = u.locked_until !== null && new Date(u.locked_until).getTime() > Date.now();
    if (!ok || locked || u.status !== "active") {
      await inContext(ctx, async (tx) => {
        if (!ok && !locked)
          await tx.query(
            `UPDATE users SET failed_logins = failed_logins + 1,
               locked_until = CASE WHEN failed_logins + 1 >= $2 THEN now() + make_interval(mins => $3) ELSE locked_until END
             WHERE id = $1`,
            [u.id, LOCK_AFTER_FAILURES, LOCK_MINUTES],
          );
        await recordAs(
          tx,
          { id: u.id, label: b.email },
          {
            tenantId: null,
            action: "auth.login",
            targetType: "user",
            targetId: u.id,
            outcome: "denied",
            detail: {
              reason: locked ? "locked" : u.status !== "active" ? "disabled" : "wrong_password",
              ip: req.ip ?? null,
            },
          },
        );
      });
      if (locked) throw problems.rateLimited("This account is locked after too many failed attempts. Try again later.");
      throw wrong;
    }
    const token = await inContext(ctx, async (tx) => {
      await tx.query("UPDATE users SET failed_logins = 0, locked_until = NULL, last_login_at = now() WHERE id = $1", [
        u.id,
      ]);
      await recordAs(
        tx,
        { id: u.id, label: b.email },
        {
          tenantId: null,
          action: "auth.login",
          targetType: "user",
          targetId: u.id,
          outcome: "succeeded",
          detail: { ip: req.ip ?? null, step: "password" },
        },
      );
      return createSession(tx, u.id, u.org_id, meta(req));
    });
    loginByEmail.reset(b.email);
    res.setHeader("Set-Cookie", cookieFor(token, maxAge()));
    const stage = await inContext(ctx, async (tx) => {
      const r = await tx.one<{ m: boolean; t: Date | null }>(
        "SELECT must_change_password AS m, totp_enrolled_at AS t FROM users WHERE id = $1",
        [u.id],
      );
      return r!.m ? "password_change" : r!.t ? "mfa_verify" : "mfa_enroll";
    });
    return { stage };
  }

  @AnyStage()
  @Post("logout")
  @HttpCode(200)
  async logout(@Auth() a: AuthContext, @Res({ passthrough: true }) res: Response) {
    await inContext(selfCtx(a), async (tx) => {
      await tx.query("DELETE FROM sessions WHERE id = $1", [a.sessionId]);
      await recordBy(tx, a, {
        tenantId: null,
        action: "auth.logout",
        targetType: "user",
        targetId: a.user.id,
        outcome: "succeeded",
      });
    });
    res.setHeader("Set-Cookie", clearCookie());
    return { ok: true };
  }

  @AnyStage()
  @Get("me")
  async me(@Auth() a: AuthContext): Promise<Me> {
    const tenants =
      a.stage === "full"
        ? await inContext({ orgId: a.orgId, tenantIds: a.visibleTenantIds, orgWide: false, userId: a.user.id }, (tx) =>
            tx.query<{ id: string; name: string; slug: string }>("SELECT id, name, slug FROM tenants ORDER BY name"),
          )
        : [];
    return {
      user: { id: a.user.id, name: a.user.name, email: a.user.email },
      organization: { id: a.orgId, name: a.orgName },
      stage: a.stage,
      bindings: a.bindings,
      tenants,
    };
  }

  @AnyStage()
  @Post("password")
  @HttpCode(200)
  async password(@Auth() a: AuthContext, @Body() body: unknown) {
    const b = parse(PasswordChangeBody, body);
    if (b.current === b.next) throw problems.invalid("Choose a new password that differs from the current one.");
    await inContext(selfCtx(a), async (tx) => {
      const u = await tx.one<{ password_hash: string }>("SELECT password_hash FROM users WHERE id = $1", [a.user.id]);
      if (!u || !(await verifyPassword(b.current, u.password_hash)))
        throw problems.invalid("The current password is wrong.", [{ path: "current", message: "Wrong password." }]);
      await tx.query("UPDATE users SET password_hash = $2, must_change_password = false WHERE id = $1", [
        a.user.id,
        await hashPassword(b.next),
      ]);
      // Other sessions end: a changed password must lock out whoever else had it.
      await tx.query("DELETE FROM sessions WHERE user_id = $1 AND id <> $2", [a.user.id, a.sessionId]);
      await recordBy(tx, a, {
        tenantId: null,
        action: "auth.password_changed",
        targetType: "user",
        targetId: a.user.id,
        outcome: "succeeded",
      });
    });
    return { stage: a.user.totpEnrolled ? "mfa_verify" : "mfa_enroll" };
  }

  /** Starts (or restarts) authenticator enrolment. The secret is shown once and stored sealed. */
  @AnyStage()
  @Post("mfa/enroll")
  @HttpCode(200)
  async enroll(@Auth() a: AuthContext) {
    if (a.stage !== "mfa_enroll") throw problems.forbidden("Multi-factor sign-in is already set up for this account.");
    const secret = newTotpSecret();
    await inContext(selfCtx(a), (tx) =>
      tx.query("UPDATE users SET totp_secret_sealed = $2 WHERE id = $1 AND totp_enrolled_at IS NULL", [
        a.user.id,
        seal(secret, config.keyring()),
      ]),
    );
    return { secret, uri: otpauthUri(secret, a.user.email) };
  }

  @AnyStage()
  @Post("mfa/confirm")
  @HttpCode(200)
  async confirm(@Auth() a: AuthContext, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const { code } = parse(CodeBody, body);
    if (a.stage !== "mfa_enroll") throw problems.forbidden("Multi-factor sign-in is already set up for this account.");
    if (!mfaBySession.hit(a.sessionId)) throw problems.rateLimited("Too many codes. Wait a few minutes.");
    const token = await inContext(selfCtx(a), async (tx) => {
      const u = await tx.one<{ s: string | null }>("SELECT totp_secret_sealed AS s FROM users WHERE id = $1", [
        a.user.id,
      ]);
      if (!u?.s) throw problems.invalid("Start enrolment first.");
      const step = verifyTotp(open(u.s, config.keyring()), code, 0);
      if (step === null) throw problems.invalid("That code doesn't match. Check the time on your phone and try again.");
      await tx.query("UPDATE users SET totp_enrolled_at = now(), totp_last_step = $2 WHERE id = $1", [a.user.id, step]);
      await recordBy(tx, a, {
        tenantId: null,
        action: "auth.mfa_enrolled",
        targetType: "user",
        targetId: a.user.id,
        outcome: "succeeded",
      });
      return this.elevate(tx, a);
    });
    mfaBySession.reset(a.sessionId);
    res.setHeader("Set-Cookie", cookieFor(token, maxAge()));
    return { stage: "full" satisfies Stage };
  }

  @AnyStage()
  @Post("mfa/verify")
  @HttpCode(200)
  async verify(@Auth() a: AuthContext, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const { code } = parse(CodeBody, body);
    if (a.stage !== "mfa_verify") throw problems.forbidden("No code is needed at this step.", a.stage);
    if (!mfaBySession.hit(a.sessionId)) throw problems.rateLimited("Too many codes. Sign in again in a few minutes.");
    const token = await inContext(selfCtx(a), async (tx) => {
      const u = await tx.one<{ s: string; last: string }>(
        "SELECT totp_secret_sealed AS s, totp_last_step::text AS last FROM users WHERE id = $1 FOR UPDATE",
        [a.user.id],
      );
      const step = u ? verifyTotp(open(u.s, config.keyring()), code, Number(u.last)) : null;
      if (step === null) {
        await recordBy(tx, a, {
          tenantId: null,
          action: "auth.mfa",
          targetType: "user",
          targetId: a.user.id,
          outcome: "denied",
        });
        return null;
      }
      await tx.query("UPDATE users SET totp_last_step = $2 WHERE id = $1", [a.user.id, step]);
      await recordBy(tx, a, {
        tenantId: null,
        action: "auth.mfa",
        targetType: "user",
        targetId: a.user.id,
        outcome: "succeeded",
      });
      return this.elevate(tx, a);
    });
    if (!token) throw problems.invalid("That code doesn't match (or was already used).");
    mfaBySession.reset(a.sessionId);
    res.setHeader("Set-Cookie", cookieFor(token, maxAge()));
    return { stage: "full" satisfies Stage };
  }

  /** MFA passed: the session gets a new token (no fixation) and full access. */
  private async elevate(tx: Parameters<Parameters<typeof inContext>[1]>[0], a: AuthContext): Promise<string> {
    const token = newToken();
    await tx.query("UPDATE sessions SET mfa_passed = true, token_hash = $2 WHERE id = $1", [
      a.sessionId,
      tokenHash(token),
    ]);
    return token;
  }
}
