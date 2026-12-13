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
import type { Request, Response } from "express";
import { audit, clientIp } from "../audit";
import { config } from "../config";
import { one, query, tx } from "../db";
import {
  hashPassword,
  passwordProblem,
  verifyPassword,
} from "../security/password";
import { optionalEmail, req as reqText, username } from "../validate";
import { checkPassword, LOCKED_TEXT, setupAllowed } from "./credentials";
import { CustomerScope } from "./customer-scope";
import { AnyStage, AuthedRequest, Public } from "./guard";
import {
  createSession,
  hashToken,
  nextStage,
  parseCookies,
  publicUser,
  SESSION_COOKIE,
  UserRow,
  loadSession,
} from "./session";

// Used when the username is unknown so the response time does not reveal which accounts exist.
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

const mayEnrolFirstAdmin = (req: Request, token: string) =>
  setupAllowed({
    bind: config.bind(),
    host: req.headers.host,
    forwardedFor: req.headers["x-forwarded-for"],
    token,
    expected: config.setupToken(),
  });

@Controller("auth")
@CustomerScope("global")
export class AuthController {
  // Whether the first admin still has to be created, and whether this address needs the one-time link.
  @Public()
  @Get("setup")
  async setupStatus(@Req() req: Request) {
    const row = await one<{ n: string }>("SELECT count(*) AS n FROM users");
    const needsSetup = Number(row?.n) === 0;
    // linkNeeded: this address needs the one-time link from opsxctl (see setupAllowed).
    return { needsSetup, linkNeeded: needsSetup && !mayEnrolFirstAdmin(req, "") };
  }

  // Creates the first admin: on this machine or through a tunnel, or with the installer's one-time link. Refused for
  // good once any user exists (checked under a table lock, so two requests can't both win).
  @Public()
  @Post("setup")
  async setup(@Body() body: Record<string, unknown>, @Req() req: Request) {
    const given = typeof body?.setupToken === "string" ? body.setupToken : "";
    if (!mayEnrolFirstAdmin(req, given))
      throw new ForbiddenException(
        "Open the setup link that `opsxctl setup-link` prints on the OpsX server, or open OpsX through localhost.",
      );
    const problem = passwordProblem(body?.password);
    if (problem) throw new BadRequestException(problem);
    const user = await tx(async (c) => {
      await c.query("LOCK TABLE users IN EXCLUSIVE MODE");
      const { rows } = await c.query("SELECT count(*) AS n FROM users");
      if (Number(rows[0].n) > 0)
        throw new ForbiddenException("Setup is already complete.");
      const created = await c.query<UserRow>(
        `INSERT INTO users (username, email, name, role, password_hash) VALUES ($1, $2, $3, 'admin', $4) RETURNING *`,
        [
          username(body),
          optionalEmail(body),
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

  // Sign in with username and password. Five wrong passwords lock the account for 15 minutes; an unknown username
  // gets the same answer.
  @Public()
  @Post("login")
  @HttpCode(200)
  async login(
    @Body() body: Record<string, unknown>,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const name =
      typeof body?.username === "string"
        ? body.username.trim().toLowerCase()
        : "";
    const password = typeof body?.password === "string" ? body.password : "";
    const ip = clientIp(req);
    const user = await one<UserRow>(
      // An account that already had an email can still type it here: usernames never contain "@", so the two can't be
      // confused, and nobody is locked out by the upgrade.
      "SELECT * FROM users WHERE username = $1 OR lower(email) = $1",
      [name],
    );

    if (!user || user.disabled) {
      await verifyPassword(password, DUMMY_HASH);
      await audit(
        null,
        "auth.login_failed",
        null,
        { username: name.slice(0, 254), reason: "unknown_or_disabled" },
        ip,
      );
      throw new UnauthorizedException("Username or password is wrong.");
    }
    const check = await checkPassword(user, password);
    if (check.result === "locked") {
      await audit(
        user,
        "auth.login_blocked",
        { type: "user", id: user.id },
        { reason: "locked" },
        ip,
      );
      throw new UnauthorizedException(LOCKED_TEXT);
    }
    if (check.result === "wrong") {
      await audit(
        user,
        check.nowLocked ? "auth.locked" : "auth.login_failed",
        { type: "user", id: user.id },
        { attempts: check.attempts },
        ip,
      );
      throw new UnauthorizedException("Username or password is wrong.");
    }

    await query("UPDATE users SET last_login_at = NOW() WHERE id = $1", [
      user.id,
    ]);
    setCookie(
      res,
      await createSession(
        user.id,
        ip,
        String(req.headers["user-agent"] ?? ""),
      ),
    );
    await audit(
      user,
      "auth.login",
      { type: "user", id: user.id },
      {},
      ip,
    );
    return { stage: nextStage(user) };
  }

  // Who is signed in, the role, the stage (a temporary password must be changed first) and whether the account is
  // limited to some customers.
  @AnyStage()
  @Get("me")
  me(@Req() req: AuthedRequest) {
    return { user: publicUser(req.auth.user), stage: req.auth.stage, limited: !!req.auth.customers };
  }

  // Change your own password. Every other session of the account ends.
  @AnyStage()
  @Post("password")
  @HttpCode(200)
  async changePassword(
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    const { user, session } = req.auth;
    const check = await checkPassword(user, String(body?.current ?? ""));
    if (check.result !== "ok") {
      await audit(
        user,
        "auth.password_change_failed",
        { type: "user", id: user.id },
        {},
        clientIp(req),
      );
      throw new BadRequestException(
        check.result === "locked" ? LOCKED_TEXT : "Current password is wrong.",
      );
    }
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
    return { stage: nextStage({ must_change_password: false }) };
  }

  // End this session.
  @Public()
  @Post("logout")
  @HttpCode(200)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
    const who = token ? await loadSession(token) : null;
    if (token) await query("DELETE FROM sessions WHERE token_hash = $1", [hashToken(token)]);
    if (who) await audit(who.user, "auth.logout", { type: "user", id: who.user.id }, {}, clientIp(req));
    res.clearCookie(SESSION_COOKIE, { path: "/" });
    return { ok: true };
  }
}
