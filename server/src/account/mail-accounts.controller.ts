import {
  BadRequestException,
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Post,
  Put,
  Req,
} from "@nestjs/common";
import { audit, clientIp } from "../audit";
import { one, query, tx } from "../db";
import { AuthedRequest, Roles } from "../auth/guard";
import { open, seal } from "../security/secretbox";
import { req as reqText, text, uuid } from "../validate";
import {
  appFor,
  claimState,
  finishSignIn,
  oauthApp,
  PRESETS,
  PROVIDERS,
  smtpHint,
  smtpTransport,
  startSignIn,
  type PasswordProvider,
  type Provider,
} from "./mail-oauth";

// My account › Email accounts: connect your own Gmail or Microsoft 365 mailbox to send change
// emails from it. Settings › Email sign-in: the OAuth app per provider (client id + sealed secret).
// The browser comes back from the provider to the OpsX page /account/mail/callback (the session cookie is
// SameSite=Strict, so the API isn't called by the provider's redirect); that page posts code + state here.

const provider = (p: string): Provider => {
  if (!PROVIDERS.includes(p as Provider))
    throw new BadRequestException("Unknown provider.");
  return p as Provider;
};
const NAME: Record<PasswordProvider, string> = {
  gmail: "Gmail",
  m365: "Microsoft 365",
  smtp: "SMTP",
};

// The callback address on the OpsX origin the browser is using. It must also be registered in the provider's app.
function redirectUri(req: AuthedRequest): string {
  const origin = String(req.headers.origin ?? "");
  if (!/^https?:\/\/[A-Za-z0-9.-]+(:\d{1,5})?$/.test(origin))
    throw new BadRequestException("The browser didn't send its origin.");
  return `${origin}/account/mail/callback`;
}

@Controller()
export class MailAccountsController {
  // Your own connected mailboxes and, per provider, whether a sign-in app is available. Never a token.
  @Get("account/mail")
  async mine(@Req() req: AuthedRequest) {
    const apps = await query<{ provider: Provider }>(
      "SELECT provider FROM mail_oauth_apps",
    );
    const own = await query(
      "SELECT provider, client_id, tenant, updated_at FROM user_oauth_apps WHERE user_id = $1 ORDER BY provider",
      [req.auth.user.id],
    );
    const accounts = await query(
      "SELECT id, provider, method, address, display_name, status, last_error, last_used_at, created_at, smtp_host FROM user_mail_accounts WHERE user_id = $1 ORDER BY created_at",
      [req.auth.user.id],
    );
    return {
      available: Object.fromEntries(
        PROVIDERS.map((p) => [p, apps.some((a) => a.provider === p)]),
      ),
      ownApps: own,
      accounts,
    };
  }

  // Start connecting a mailbox: returns the provider's sign-in address with a single-use state and PKCE challenge.
  @Post("account/mail/:provider/start")
  @Roles("admin", "soc_lead", "engineer")
  async start(@Param("provider") p: string, @Req() req: AuthedRequest) {
    const a = await appFor(provider(p), req.auth.user.id);
    if (!a)
      throw new BadRequestException(
        `OpsX has no shared ${NAME[provider(p)]} sign-in app: add your own sign-in app (client ID and secret) first.`,
      );
    const uri = redirectUri(req);
    return {
      url: await startSignIn(a, req.auth.user.id, uri),
      redirectUri: uri,
    };
  }

  // Finish the sign-in: claims the state, exchanges the code and keeps only the sealed refresh token.
  @Post("account/mail/finish")
  @Roles("admin", "soc_lead", "engineer")
  async finish(
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    const code = reqText(body, "code", 4000);
    const state = reqText(body, "state", 200);
    let s;
    try {
      s = await claimState(state, req.auth.user.id);
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }
    const a = await oauthApp(s.provider, s.appUserId);
    if (!a) throw new BadRequestException("The sign-in app was removed.");
    let got;
    try {
      got = await finishSignIn(a, code, s.verifier, s.redirectUri);
    } catch (e) {
      throw new BadRequestException(
        `${NAME[s.provider]} sign-in failed: ${(e as Error).message}`,
      );
    }
    const row = await tx(async (db) => {
      const old = (
        await db.query<{ id: string; secret_id: string }>(
          "SELECT id, secret_id FROM user_mail_accounts WHERE user_id = $1 AND provider = $2 AND lower(address) = $3",
          [req.auth.user.id, s.provider, got.address],
        )
      ).rows[0];
      if (old) {
        await db.query(
          "UPDATE secrets SET ciphertext = $2, rotated_at = NOW() WHERE id = $1",
          [old.secret_id, seal(got.refresh)],
        );
        await db.query(
          "UPDATE user_mail_accounts SET status = 'ok', last_error = NULL, display_name = $2, method = 'oauth', app_user_id = $3 WHERE id = $1",
          [old.id, got.name, s.appUserId],
        );
        return old;
      }
      const sec = (
        await db.query<{ id: string }>(
          "INSERT INTO secrets (purpose, ciphertext) VALUES ($1, $2) RETURNING id",
          [`mail-${s.provider}`, seal(got.refresh)],
        )
      ).rows[0]!;
      return (
        await db.query<{ id: string }>(
          "INSERT INTO user_mail_accounts (user_id, provider, address, display_name, secret_id, app_user_id) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id",
          [
            req.auth.user.id,
            s.provider,
            got.address,
            got.name,
            sec.id,
            s.appUserId,
          ],
        )
      ).rows[0]!;
    });
    await audit(
      req.auth.user,
      "account.mail_connected",
      { type: "user_mail_account", id: row.id },
      { provider: s.provider, address: got.address },
      clientIp(req),
    );
    return { id: row.id, provider: s.provider, address: got.address };
  }

  // Add (or update) your own mailbox with an app password. OpsX signs in to the mail server first (no email is sent)
  // and keeps the password only if that works. No admin step.
  @Post("account/mail/password")
  @Roles("admin", "soc_lead", "engineer")
  async password(
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    const provider = body?.provider as PasswordProvider;
    if (!["gmail", "m365", "smtp"].includes(provider))
      throw new BadRequestException(
        "Choose Gmail, Microsoft 365 or another SMTP server.",
      );
    const address = reqText(body, "address", 254).trim().toLowerCase();
    if (!/^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/.test(address))
      throw new BadRequestException("Enter the mailbox's email address.");
    // App passwords are shown with spaces (Gmail: "abcd efgh ijkl mnop"); they are typed without.
    const password = reqText(body, "password", 500).replace(/\s+/g, "");
    let host: string | null = null;
    let port: number | null = null;
    let security: "starttls" | "tls" | null = null;
    if (provider === "smtp") {
      host = reqText(body, "host", 253).trim().toLowerCase();
      if (!/^[a-z0-9.-]{1,253}$/.test(host) || !host.includes("."))
        throw new BadRequestException(
          "Server: a host name such as smtp.example.com.",
        );
      port = Number(body?.port ?? 587);
      if (![25, 465, 587, 2525].includes(port))
        throw new BadRequestException(
          "Port: 587 (STARTTLS), 465 (TLS), 25 or 2525.",
        );
      security = body?.security === "tls" || port === 465 ? "tls" : "starttls";
    }
    const user =
      text(body, "username", { optional: true, max: 254 })?.trim() || address;
    const preset = provider === "smtp" ? null : PRESETS[provider];
    try {
      const t = await smtpTransport({
        host: preset?.host ?? host!,
        port: preset?.port ?? port!,
        security: preset?.security ?? security!,
        user,
        password,
      });
      try {
        await t.verify();
      } finally {
        t.close();
      }
    } catch (e) {
      throw new BadRequestException(
        `Sign-in failed: ${smtpHint(provider, e as Error)}`,
      );
    }
    const row = await tx(async (db) => {
      const old = (
        await db.query<{ id: string; secret_id: string }>(
          "SELECT id, secret_id FROM user_mail_accounts WHERE user_id = $1 AND provider = $2 AND lower(address) = $3",
          [req.auth.user.id, provider, address],
        )
      ).rows[0];
      if (old) {
        await db.query(
          "UPDATE secrets SET ciphertext = $2, rotated_at = NOW() WHERE id = $1",
          [old.secret_id, seal(password)],
        );
        await db.query(
          `UPDATE user_mail_accounts SET method = 'password', status = 'ok', last_error = NULL, smtp_host = $2, smtp_port = $3,
             smtp_security = $4, smtp_user = $5 WHERE id = $1`,
          [old.id, host, port, security, user === address ? null : user],
        );
        return old;
      }
      const sec = (
        await db.query<{ id: string }>(
          "INSERT INTO secrets (purpose, ciphertext) VALUES ($1, $2) RETURNING id",
          [`mail-password-${provider}`, seal(password)],
        )
      ).rows[0]!;
      return (
        await db.query<{ id: string }>(
          `INSERT INTO user_mail_accounts (user_id, provider, method, address, secret_id, smtp_host, smtp_port, smtp_security, smtp_user)
           VALUES ($1, $2, 'password', $3, $4, $5, $6, $7, $8) RETURNING id`,
          [
            req.auth.user.id,
            provider,
            address,
            sec.id,
            host,
            port,
            security,
            user === address ? null : user,
          ],
        )
      ).rows[0]!;
    });
    await audit(
      req.auth.user,
      "account.mail_connected",
      { type: "user_mail_account", id: row.id },
      { provider, method: "password", address, host: preset?.host ?? host },
      clientIp(req),
    );
    return { id: row.id, provider, address };
  }

  // Disconnect a mailbox: its sealed refresh token or app password is deleted.
  @Post("account/mail/:id/remove")
  async remove(@Param("id") id: string, @Req() req: AuthedRequest) {
    const a = await one<{
      id: string;
      provider: PasswordProvider;
      method: string;
      address: string;
      secret_id: string;
      ciphertext: string;
    }>(
      "SELECT a.id, a.provider, a.method, a.address, a.secret_id, s.ciphertext FROM user_mail_accounts a JOIN secrets s ON s.id = a.secret_id WHERE a.id = $1 AND a.user_id = $2",
      [uuid(id), req.auth.user.id],
    );
    if (!a) throw new NotFoundException();
    // Google lets the app give the permission back; Microsoft's is removed by the user in their account settings.
    if (a.provider === "gmail" && a.method === "oauth")
      await fetch("https://oauth2.googleapis.com/revoke", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ token: open(a.ciphertext) }),
        signal: AbortSignal.timeout(10_000),
      }).catch(() => undefined);
    await tx(async (db) => {
      await db.query("DELETE FROM user_mail_accounts WHERE id = $1", [a.id]);
      await db.query("DELETE FROM secrets WHERE id = $1", [a.secret_id]);
      await db.query(
        "UPDATE change_requests SET mail_sender = NULL WHERE mail_sender = $1",
        [`account:${a.id}`],
      );
    });
    await audit(
      req.auth.user,
      "account.mail_removed",
      { type: "user_mail_account", id: a.id },
      { provider: a.provider, address: a.address },
      clientIp(req),
    );
    return { ok: true };
  }

  // ---- My own sign-in app (no admin step) -------------------------------------------------------------------------
  // Used for my sign-ins when OpsX has no shared app (or I prefer mine). Only I can use it; the secret is sealed.

  // Save your own OAuth app (client id and sealed secret) for one provider.
  @Put("account/mail-apps/:provider")
  @Roles("admin", "soc_lead", "engineer")
  async saveOwnApp(
    @Param("provider") p: string,
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    const prov = provider(p);
    const clientId = reqText(body, "clientId", 200).trim();
    const secret = text(body, "clientSecret", { optional: true, max: 500 });
    const tenant =
      prov === "m365"
        ? text(body, "tenant", { optional: true, max: 100 })?.trim() || "common"
        : null;
    if (tenant && !/^[A-Za-z0-9.-]{1,100}$/.test(tenant))
      throw new BadRequestException(
        "Tenant: a tenant id or domain, organizations, consumers (Outlook.com) or common.",
      );
    await tx(async (db) => {
      const old = (
        await db.query<{ secret_id: string }>(
          "SELECT secret_id FROM user_oauth_apps WHERE user_id = $1 AND provider = $2",
          [req.auth.user.id, prov],
        )
      ).rows[0];
      if (!old && !secret)
        throw new BadRequestException("Enter the client secret.");
      let secretId = old?.secret_id;
      if (secret && old)
        await db.query(
          "UPDATE secrets SET ciphertext = $2, rotated_at = NOW() WHERE id = $1",
          [old.secret_id, seal(secret)],
        );
      if (secret && !old)
        secretId = (
          await db.query<{ id: string }>(
            "INSERT INTO secrets (purpose, ciphertext) VALUES ($1, $2) RETURNING id",
            [`mail-own-app-${prov}`, seal(secret)],
          )
        ).rows[0]!.id;
      await db.query(
        `INSERT INTO user_oauth_apps (user_id, provider, client_id, tenant, secret_id) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (user_id, provider) DO UPDATE SET client_id = $3, tenant = $4, updated_at = NOW()`,
        [req.auth.user.id, prov, clientId, tenant, secretId],
      );
    });
    await audit(
      req.auth.user,
      "account.mail_app_set",
      { type: "user_oauth_app", id: prov },
      { clientId, tenant, secretChanged: !!secret },
      clientIp(req),
    );
    return { ok: true };
  }

  // Remove your own OAuth app and its secret.
  @Post("account/mail-apps/:provider/remove")
  async removeOwnApp(@Param("provider") p: string, @Req() req: AuthedRequest) {
    const prov = provider(p);
    const a = await one<{ secret_id: string }>(
      "DELETE FROM user_oauth_apps WHERE user_id = $1 AND provider = $2 RETURNING secret_id",
      [req.auth.user.id, prov],
    );
    if (!a) throw new NotFoundException();
    await query("DELETE FROM secrets WHERE id = $1", [a.secret_id]);
    await audit(
      req.auth.user,
      "account.mail_app_removed",
      { type: "user_oauth_app", id: prov },
      {},
      clientIp(req),
    );
    return { ok: true };
  }

  // ---- Settings › Email sign-in --------------------------------------------------------------------------------------

  // The organization's OAuth apps per provider, without secrets.
  @Get("admin/mail-apps")
  @Roles("admin")
  async apps() {
    return query(
      "SELECT a.provider, a.client_id, a.tenant, a.updated_at, u.name AS updated_by_name FROM mail_oauth_apps a LEFT JOIN users u ON u.id = a.updated_by ORDER BY a.provider",
    );
  }

  // Save the organization's OAuth app for one provider; the secret is sealed.
  @Put("admin/mail-apps/:provider")
  @Roles("admin")
  async saveApp(
    @Param("provider") p: string,
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    const prov = provider(p);
    const clientId = reqText(body, "clientId", 200);
    const secret = text(body, "clientSecret", { optional: true, max: 500 });
    const tenant =
      prov === "m365"
        ? (text(body, "tenant", { optional: true, max: 100 }) ??
          "organizations")
        : null;
    if (tenant && !/^[A-Za-z0-9.-]{1,100}$/.test(tenant))
      throw new BadRequestException(
        "Tenant: a tenant id, a domain, or organizations.",
      );
    if (tenant === "common" || tenant === "consumers")
      throw new BadRequestException(
        "Use your tenant id or organizations: OpsX sends from work or school Microsoft 365 mailboxes.",
      );
    await tx(async (db) => {
      const old = (
        await db.query<{ secret_id: string }>(
          "SELECT secret_id FROM mail_oauth_apps WHERE provider = $1",
          [prov],
        )
      ).rows[0];
      if (!old && !secret)
        throw new BadRequestException("Enter the client secret.");
      let secretId = old?.secret_id;
      if (secret && old)
        await db.query(
          "UPDATE secrets SET ciphertext = $2, rotated_at = NOW() WHERE id = $1",
          [old.secret_id, seal(secret)],
        );
      if (secret && !old)
        secretId = (
          await db.query<{ id: string }>(
            "INSERT INTO secrets (purpose, ciphertext) VALUES ($1, $2) RETURNING id",
            [`mail-app-${prov}`, seal(secret)],
          )
        ).rows[0]!.id;
      await db.query(
        `INSERT INTO mail_oauth_apps (provider, client_id, tenant, secret_id, updated_by) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (provider) DO UPDATE SET client_id = $2, tenant = $3, updated_by = $5, updated_at = NOW()`,
        [prov, clientId, tenant, secretId, req.auth.user.id],
      );
    });
    await audit(
      req.auth.user,
      "admin.mail_app_set",
      { type: "mail_oauth_app", id: prov },
      { clientId, tenant, secretChanged: !!secret },
      clientIp(req),
    );
    return this.apps();
  }

  // Removing an app stops new sign-ins and sends through mailboxes of that provider (they show "reconnect").
  @Post("admin/mail-apps/:provider/remove")
  @Roles("admin")
  async removeApp(@Param("provider") p: string, @Req() req: AuthedRequest) {
    const prov = provider(p);
    const a = await one<{ secret_id: string }>(
      "DELETE FROM mail_oauth_apps WHERE provider = $1 RETURNING secret_id",
      [prov],
    );
    if (!a) throw new NotFoundException();
    await query("DELETE FROM secrets WHERE id = $1", [a.secret_id]);
    await audit(
      req.auth.user,
      "admin.mail_app_removed",
      { type: "mail_oauth_app", id: prov },
      {},
      clientIp(req),
    );
    return { ok: true };
  }
}
