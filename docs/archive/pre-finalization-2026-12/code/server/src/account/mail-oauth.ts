import { createHash, randomBytes } from "node:crypto";
import { promises as dns } from "node:dns";
import { isIP } from "node:net";
import { addressProblem } from "../execution/http-api";
import { one, query } from "../db";
import { open, seal } from "../security/secretbox";

// A user's own mailbox as an email sender (Change Management C7): Gmail or Microsoft 365, connected by OAuth 2.0
// (authorization code + PKCE, confidential client). OpsX asks only for permission to send:
//  - Google: `gmail.send` (a "sensitive" scope: an External app in production needs Google's verification; an
//    Internal Workspace app or a Testing app with listed test users does not), plus `openid email` for the address;
//  - Microsoft: delegated `Mail.Send` + `User.Read` + `offline_access`, sent through Graph `POST /me/sendMail`.
// The refresh token is sealed; an access token is fetched for each send and never stored.

export type Provider = "gmail" | "m365";
// A mailbox added with an app password: Gmail, Microsoft 365 or any SMTP server.
export type PasswordProvider = "gmail" | "m365" | "smtp";
export const PROVIDERS: Provider[] = ["gmail", "m365"];

const GMAIL_SEND = "https://www.googleapis.com/auth/gmail.send";

export interface OAuthApp {
  provider: Provider;
  clientId: string;
  tenant: string | null;
  secret: string;
  // null = the shared app (Admin › Email sign-in); else the user whose own app it is.
  ownerId: string | null;
}

// The shared app (ownerId null) or one user's own app.
export async function oauthApp(
  p: Provider,
  ownerId: string | null = null,
): Promise<OAuthApp | null> {
  const a = await one<{
    client_id: string;
    tenant: string | null;
    ciphertext: string;
  }>(
    ownerId
      ? "SELECT a.client_id, a.tenant, s.ciphertext FROM user_oauth_apps a JOIN secrets s ON s.id = a.secret_id WHERE a.provider = $1 AND a.user_id = $2"
      : "SELECT a.client_id, a.tenant, s.ciphertext FROM mail_oauth_apps a JOIN secrets s ON s.id = a.secret_id WHERE a.provider = $1",
    ownerId ? [p, ownerId] : [p],
  );
  return a
    ? {
        provider: p,
        clientId: a.client_id,
        tenant: a.tenant,
        secret: open(a.ciphertext),
        ownerId,
      }
    : null;
}

// For a sign-in: the user's own app if they added one, else the shared app.
export async function appFor(
  p: Provider,
  userId: string,
): Promise<OAuthApp | null> {
  return (await oauthApp(p, userId)) ?? (await oauthApp(p));
}

const msBase = (a: OAuthApp) =>
  `https://login.microsoftonline.com/${encodeURIComponent(a.tenant || "organizations")}/oauth2/v2.0`;
const endpoints = (a: OAuthApp) =>
  a.provider === "gmail"
    ? {
        auth: "https://accounts.google.com/o/oauth2/v2/auth",
        token: "https://oauth2.googleapis.com/token",
        scope: `openid email ${GMAIL_SEND}`,
      }
    : {
        auth: `${msBase(a)}/authorize`,
        token: `${msBase(a)}/token`,
        scope: "openid email offline_access User.Read Mail.Send",
      };

const sha = (v: string) => createHash("sha256").update(v).digest("hex");
const b64url = (b: Buffer) => b.toString("base64url");

// Step 1: where to send the browser. The state is single-use, bound to this user, and expires in 10 minutes.
export async function startSignIn(
  a: OAuthApp,
  userId: string,
  redirectUri: string,
): Promise<string> {
  const state = b64url(randomBytes(32));
  const verifier = b64url(randomBytes(48));
  await query("DELETE FROM mail_oauth_states WHERE expires_at < NOW()");
  await query(
    "INSERT INTO mail_oauth_states (state_hash, user_id, provider, verifier_enc, redirect_uri, expires_at, app_user_id) VALUES ($1, $2, $3, $4, $5, NOW() + interval '10 minutes', $6)",
    [sha(state), userId, a.provider, seal(verifier), redirectUri, a.ownerId],
  );
  const e = endpoints(a);
  const q = new URLSearchParams({
    client_id: a.clientId,
    response_type: "code",
    redirect_uri: redirectUri,
    scope: e.scope,
    state,
    code_challenge: b64url(createHash("sha256").update(verifier).digest()),
    code_challenge_method: "S256",
    ...(a.provider === "gmail"
      ? { access_type: "offline", prompt: "consent" }
      : { prompt: "select_account", response_mode: "query" }),
  });
  return `${e.auth}?${q.toString()}`;
}

// Claim a state: it must exist, belong to this user and be unexpired; it is deleted either way.
export async function claimState(
  state: string,
  userId: string,
): Promise<{
  provider: Provider;
  verifier: string;
  redirectUri: string;
  appUserId: string | null;
}> {
  const s = await one<{
    user_id: string;
    provider: Provider;
    verifier_enc: string;
    redirect_uri: string;
    app_user_id: string | null;
    expired: boolean;
  }>(
    "DELETE FROM mail_oauth_states WHERE state_hash = $1 RETURNING user_id, provider, verifier_enc, redirect_uri, app_user_id, expires_at < NOW() AS expired",
    [sha(state)],
  );
  if (!s || s.user_id !== userId)
    throw new Error("This sign-in isn't valid any more. Start again.");
  if (s.expired) throw new Error("The sign-in took too long. Start again.");
  return {
    provider: s.provider,
    verifier: open(s.verifier_enc),
    redirectUri: s.redirect_uri,
    appUserId: s.app_user_id,
  };
}

interface Tokens {
  access_token?: string;
  refresh_token?: string;
  id_token?: string;
  scope?: string;
  error?: string;
  error_description?: string;
}

async function tokenCall(
  a: OAuthApp,
  params: Record<string, string>,
): Promise<Tokens> {
  const r = await fetch(endpoints(a).token, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: a.clientId,
      client_secret: a.secret,
      ...params,
    }),
    signal: AbortSignal.timeout(15_000),
  });
  const d = (await r.json().catch(() => ({}))) as Tokens;
  if (!r.ok || !d.access_token) {
    const err = new Error(
      (d.error_description ?? d.error ?? `HTTP ${r.status}`).slice(0, 300),
    ) as Error & { code?: string };
    err.code = d.error;
    throw err;
  }
  return d;
}

// The id_token comes straight from the provider's token endpoint over TLS (OIDC Core 3.1.3.7), so its claims are read
// without verifying the signature; only the address is taken from it.
function idClaims(idToken?: string): Record<string, unknown> {
  const part = idToken?.split(".")[1];
  if (!part) return {};
  try {
    return JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
  } catch {
    return {};
  }
}

// Step 2: exchange the code, find the mailbox address, keep only the sealed refresh token.
export async function finishSignIn(
  a: OAuthApp,
  code: string,
  verifier: string,
  redirectUri: string,
): Promise<{ address: string; name: string | null; refresh: string }> {
  const t = await tokenCall(a, {
    grant_type: "authorization_code",
    code,
    redirect_uri: redirectUri,
    code_verifier: verifier,
  });
  if (!t.refresh_token)
    throw new Error(
      "The provider gave no long-term permission (refresh token). Remove OpsX from the account's connected apps and connect again.",
    );
  if (a.provider === "gmail") {
    if (!(t.scope ?? "").split(" ").includes(GMAIL_SEND))
      throw new Error(
        "Permission to send email wasn't granted. Connect again and allow “Send email on your behalf”.",
      );
    const c = idClaims(t.id_token);
    if (typeof c.email !== "string" || c.email_verified === false)
      throw new Error("Google didn't confirm the account's address.");
    return {
      address: c.email.toLowerCase(),
      name: typeof c.name === "string" ? c.name : null,
      refresh: t.refresh_token,
    };
  }
  const me = await fetch(
    "https://graph.microsoft.com/v1.0/me?$select=displayName,mail,userPrincipalName",
    {
      headers: { Authorization: `Bearer ${t.access_token}` },
      signal: AbortSignal.timeout(15_000),
    },
  );
  const m = (await me.json().catch(() => ({}))) as {
    displayName?: string;
    mail?: string | null;
    userPrincipalName?: string;
  };
  const address = (m.mail ?? m.userPrincipalName ?? "").toLowerCase();
  if (!me.ok || !address.includes("@"))
    throw new Error("Microsoft didn't return the mailbox address.");
  return { address, name: m.displayName ?? null, refresh: t.refresh_token };
}

export interface Account {
  id: string;
  user_id: string;
  provider: PasswordProvider;
  method: "oauth" | "password";
  address: string;
  display_name: string | null;
  secret_id: string;
  ciphertext: string;
  smtp_host: string | null;
  smtp_port: number | null;
  smtp_security: "starttls" | "tls" | null;
  smtp_user: string | null;
  app_user_id: string | null;
}

export async function account(id: string): Promise<Account | null> {
  return one<Account>(
    `SELECT a.id, a.user_id, a.provider, a.method, a.address, a.display_name, a.secret_id, s.ciphertext,
       a.smtp_host, a.smtp_port, a.smtp_security, a.smtp_user, a.app_user_id
     FROM user_mail_accounts a JOIN secrets s ON s.id = a.secret_id WHERE a.id = $1`,
    [id],
  );
}

// A fresh access token for one send. Microsoft rotates refresh tokens: the new one replaces the old.
// A refused refresh (revoked, password changed, consent removed) marks the account "reconnect".
export async function accessToken(acc: Account): Promise<string> {
  const a = await oauthApp(acc.provider as Provider, acc.app_user_id);
  if (!a)
    throw new Error(
      acc.app_user_id
        ? `Your ${acc.provider === "gmail" ? "Google" : "Microsoft"} sign-in app was removed (My account). Add it again and reconnect.`
        : `${acc.provider === "gmail" ? "Google" : "Microsoft"} sign-in isn't set up in OpsX any more (Admin › Email sign-in).`,
    );
  try {
    const t = await tokenCall(a, {
      grant_type: "refresh_token",
      refresh_token: open(acc.ciphertext),
      ...(a.provider === "m365" ? { scope: endpoints(a).scope } : {}),
    });
    if (t.refresh_token)
      await query(
        "UPDATE secrets SET ciphertext = $2, rotated_at = NOW() WHERE id = $1",
        [acc.secret_id, seal(t.refresh_token)],
      );
    return t.access_token!;
  } catch (e) {
    const code = (e as { code?: string }).code;
    if (code === "invalid_grant" || code === "interaction_required")
      await query(
        "UPDATE user_mail_accounts SET status = 'reconnect', last_error = $2 WHERE id = $1",
        [acc.id, (e as Error).message.slice(0, 300)],
      );
    throw new Error(
      `${acc.address}: the provider refused the saved permission (${(e as Error).message}). Reconnect it in My account.`,
    );
  }
}

export interface Outgoing {
  to: string[];
  cc: string[];
  subject: string;
  html: string;
  text: string;
}

// nodemailer (pinned 10.2.1) builds the RFC 5322 message for Gmail's `raw` field (stream transport, buffered) and
// sends app-password mailboxes over SMTP.
interface StreamTransport {
  sendMail(
    m: Record<string, unknown>,
  ): Promise<{ message: Buffer; messageId?: string }>;
  verify(): Promise<true>;
  close(): void;
}
// eslint-disable-next-line @typescript-eslint/no-require-imports
const nodemailer = require("nodemailer") as {
  createTransport(o: Record<string, unknown>): StreamTransport;
};

// ---- App-password mailboxes (no admin step) -----------------------------------------------------------------------
// Gmail: 2-Step Verification on, then an app password (Google account › Security › App passwords).
// Microsoft 365: SMTP AUTH must be allowed for the mailbox; Microsoft turns it off by default for existing tenants at
// the end of December 2026 (an admin can turn it back on), after which OAuth is the way.
export const PRESETS: Record<
  "gmail" | "m365",
  { host: string; port: number; security: "starttls" }
> = {
  gmail: { host: "smtp.gmail.com", port: 587, security: "starttls" },
  m365: { host: "smtp.office365.com", port: 587, security: "starttls" },
};

export interface SmtpBox {
  host: string;
  port: number;
  security: "starttls" | "tls";
  user: string;
  password: string;
}

// The server is resolved once and checked (never loopback, link-local / cloud metadata or a private address: a user's
// own mailbox is a public mail service), then OpsX connects to that address, with TLS checked against the host name.
export async function smtpTransport(b: SmtpBox): Promise<StreamTransport> {
  let ip = b.host;
  if (!isIP(b.host)) {
    try {
      ip = (await dns.lookup(b.host)).address;
    } catch {
      throw new Error(`Can't resolve ${b.host}.`);
    }
  }
  const bad = addressProblem(ip, false);
  if (bad)
    throw new Error(
      `${b.host}: ${bad.replace(/; an admin must allow.*$/, ". Personal mailboxes use public mail services; an organization relay is set up by an admin in Setup › Connections.")}`,
    );
  return nodemailer.createTransport({
    host: ip,
    port: b.port,
    secure: b.security === "tls",
    requireTLS: b.security === "starttls",
    tls: { servername: b.host },
    auth: { user: b.user, pass: b.password },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });
}

// What a failed sign-in means, in words a user can act on.
export function smtpHint(provider: PasswordProvider, e: Error): string {
  const m = e.message;
  if (
    /5\.7\.30|basic authentication is not supported|SmtpClientAuthentication is disabled/i.test(
      m,
    )
  )
    return "Microsoft 365 refused password sign-in for sending (SMTP AUTH is off for this mailbox or tenant). Ask your Microsoft 365 admin to allow it, or use Sign in with Microsoft (My account › Add my email).";
  if (/Application-specific password required|534|5\.7\.9/i.test(m))
    return "Gmail needs an app password, not your normal password: turn on 2-Step Verification, then create one in Google account › Security › App passwords.";
  if (
    /535|Invalid login|Username and Password not accepted|authentication failed/i.test(
      m,
    )
  )
    return provider === "gmail"
      ? "Gmail didn't accept the address and app password. Check both (the app password is 16 letters)."
      : "The mail server didn't accept the user name and password.";
  return m.slice(0, 300);
}

export function boxOf(acc: Account, password: string): SmtpBox {
  const p = acc.provider === "smtp" ? null : PRESETS[acc.provider];
  return {
    host: p?.host ?? acc.smtp_host ?? "",
    port: p?.port ?? acc.smtp_port ?? 587,
    security: p?.security ?? acc.smtp_security ?? "starttls",
    user: acc.smtp_user ?? acc.address,
    password,
  };
}

export async function rawMessage(from: string, m: Outgoing): Promise<string> {
  const t = nodemailer.createTransport({
    streamTransport: true,
    buffer: true,
    newline: "windows",
  });
  const info = await t.sendMail({
    from,
    to: m.to,
    cc: m.cc.length ? m.cc : undefined,
    subject: m.subject,
    text: m.text,
    html: m.html,
  });
  return info.message.toString("base64url");
}

export async function sendFromAccount(
  acc: Account,
  m: Outgoing,
): Promise<string> {
  if (acc.method === "password") {
    const t = await smtpTransport(boxOf(acc, open(acc.ciphertext)));
    try {
      const info = await t.sendMail({
        from: acc.address,
        to: m.to,
        cc: m.cc.length ? m.cc : undefined,
        subject: m.subject,
        text: m.text,
        html: m.html,
      });
      await query(
        "UPDATE user_mail_accounts SET last_used_at = NOW(), status = 'ok', last_error = NULL WHERE id = $1",
        [acc.id],
      );
      return info.messageId
        ? `accepted, message ${info.messageId}`
        : "accepted";
    } catch (e) {
      const hint = smtpHint(acc.provider, e as Error);
      if ((e as { code?: string }).code === "EAUTH")
        await query(
          "UPDATE user_mail_accounts SET status = 'reconnect', last_error = $2 WHERE id = $1",
          [acc.id, hint],
        );
      throw new Error(`${acc.address}: ${hint}`);
    } finally {
      t.close();
    }
  }
  const token = await accessToken(acc);
  let result: string;
  if (acc.provider === "gmail") {
    const r = await fetch(
      "https://gmail.googleapis.com/gmail/v1/users/me/messages/send",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ raw: await rawMessage(acc.address, m) }),
        signal: AbortSignal.timeout(20_000),
      },
    );
    const d = (await r.json().catch(() => ({}))) as {
      id?: string;
      error?: { message?: string };
    };
    if (!r.ok)
      throw new Error(
        `Gmail refused the email: HTTP ${r.status} ${(d.error?.message ?? "").slice(0, 200)}`,
      );
    result = `accepted by Gmail, message ${d.id ?? "?"}`;
  } else {
    const r = await fetch("https://graph.microsoft.com/v1.0/me/sendMail", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        message: {
          subject: m.subject,
          body: { contentType: "HTML", content: m.html },
          toRecipients: m.to.map((address) => ({ emailAddress: { address } })),
          ccRecipients: m.cc.map((address) => ({ emailAddress: { address } })),
        },
        saveToSentItems: true,
      }),
      signal: AbortSignal.timeout(20_000),
    });
    if (r.status !== 202)
      throw new Error(
        `Microsoft Graph refused the email: HTTP ${r.status} ${(await r.text()).slice(0, 200)}`,
      );
    result = "accepted by Microsoft 365";
  }
  await query(
    "UPDATE user_mail_accounts SET last_used_at = NOW(), status = 'ok', last_error = NULL WHERE id = $1",
    [acc.id],
  );
  return result;
}
