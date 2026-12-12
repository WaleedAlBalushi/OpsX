// Technical connections to Splunk, AWS and other systems: create, edit, test, remove. Secrets go in, never out.
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Post,
  Put,
  Req,
} from "@nestjs/common";
import { SSM_DOCUMENT } from "../execution/adapters";
import { applierConnectionProblem, readerConnectionProblem } from "../splunk-config/channel";
import { fsConnectionProblem } from "../server-files/channel";
import { agentConnectionProblem } from "../recovery/channel";
import { audit, clientIp } from "../audit";
import { one, query, tx } from "../db";
import { AuthedRequest, Roles } from "../auth/guard";
import { open, seal } from "../security/secretbox";
import { bool, int, oneOf, req as reqText, text, uuid } from "../validate";
import { peerCertificate, runDoctor, summarize, type Check } from "./doctor";
import { execDoctor } from "../execution/run";
import { viaOf } from "../execution/tunnel";
import { pathProblem } from "../execution/http-api";
import { apiDoctor } from "../execution/api";
import { mailConnection, mailDoctor, sendMail } from "../assurance/change-mail";

const KINDS = [
  "splunk",
  "aws",
  // No "slack": email is the only notification channel. Slack rows from older versions stay, unused.
  "email",
  "http",
  "ssh",
  "aws_ssm",
] as const;
// Execution connections (Workflow Studio U3): a credential for many servers, so no host. Their own kinds, so a
// monitoring credential can never be used to run commands.
const EXEC = new Set<string>(["ssh", "aws_ssm"]);

function httpSettings(body: Record<string, unknown>): Record<string, unknown> {
  const s = (body?.settings ?? {}) as Record<string, unknown>;
  const auth = String(s.auth ?? "none");
  if (!["none", "bearer", "basic", "header"].includes(auth))
    throw new BadRequestException(
      "settings.auth is none, bearer, basic or header.",
    );
  const out: Record<string, unknown> = {
    auth,
    allowPrivate: s.allowPrivate === true,
  };
  if (auth === "header") {
    if (
      typeof s.authHeader !== "string" ||
      !/^[A-Za-z0-9-]{1,64}$/.test(s.authHeader)
    )
      throw new BadRequestException(
        "settings.authHeader is the header name, e.g. X-API-Key.",
      );
    out.authHeader = s.authHeader;
  }
  for (const k of ["basePath", "healthPath"] as const)
    if (s[k]) {
      const bad = pathProblem(String(s[k]));
      if (bad) throw new BadRequestException(`settings.${k}: ${bad}`);
      out[k] = String(s[k]);
    }
  // Which integration package may use this connection's credentials; empty = only the HTTP request node.
  if (s.integration) {
    if (
      typeof s.integration !== "string" ||
      !/^[a-z][a-z0-9_-]{1,40}$/.test(s.integration)
    )
      throw new BadRequestException(
        "settings.integration is a package key, e.g. acme-fw.",
      );
    out.integration = s.integration;
  }
  return out;
}

// Email sender for change approvals (C5): SMTP (host, port, security, user + sealed password) or Microsoft 365
// (Graph sendMail with an app registration: tenant, client ID, sealed client secret, sending mailbox).
function emailSettings(body: Record<string, unknown>): Record<string, unknown> {
  const s = (body?.settings ?? {}) as Record<string, unknown>;
  const provider = s.provider === "m365" ? "m365" : "smtp";
  const from = String(s.from ?? "").trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(from) || from.length > 254)
    throw new BadRequestException(
      "settings.from is the sender address, e.g. opsx@example.com.",
    );
  if (provider === "m365") {
    const guid =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const tenantId = String(s.tenantId ?? "");
    if (!guid.test(tenantId) && !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(tenantId))
      throw new BadRequestException(
        "settings.tenantId is the Microsoft 365 tenant ID or domain.",
      );
    if (!guid.test(String(s.clientId ?? "")))
      throw new BadRequestException(
        "settings.clientId is the app registration's client ID.",
      );
    return { provider, from, tenantId, clientId: s.clientId };
  }
  const security = ["starttls", "tls", "none"].includes(String(s.security))
    ? String(s.security)
    : "starttls";
  return { provider, from, security };
}

function kindSettings(
  kind: string,
  body: Record<string, unknown>,
): Record<string, unknown> {
  if (kind === "http") return httpSettings(body);
  if (kind === "email") return emailSettings(body);
  if (kind !== "aws_ssm") return {};
  const s = (body?.settings ?? {}) as Record<string, unknown>;
  const str = (k: string, re: RegExp, msg: string, optional = false) => {
    const v = s[k];
    if ((v === undefined || v === "") && optional) return undefined;
    if (typeof v !== "string" || !re.test(v))
      throw new BadRequestException(msg);
    return v;
  };
  const out: Record<string, string | undefined> = {
    region: str(
      "region",
      /^[a-z]{2}(-[a-z]+)+-\d$/,
      "settings.region looks like eu-north-1.",
    ),
    accountId: str(
      "accountId",
      /^\d{12}$/,
      "settings.accountId is the 12-digit AWS account ID.",
    ),
    // Optional: a separate role only for SSM. Empty = OpsX's own instance role (default credential chain).
    roleArn: str(
      "roleArn",
      /^arn:aws:iam::\d{12}:role\/[\w+=,.@\/-]{1,64}$/,
      "settings.roleArn isn't an IAM role ARN.",
      true,
    ),
    externalId: str(
      "externalId",
      /^[\w+=,.@:\/-]{2,1224}$/,
      "settings.externalId isn't valid.",
      true,
    ),
    // OpsX's own SSM document that runs only allow-listed commands (U4).
    document: str(
      "document",
      /^[\w.-]{3,128}$/,
      "settings.document isn't a valid SSM document name.",
      true,
    ),
  };
  return Object.fromEntries(
    Object.entries(out).filter(([, v]) => v !== undefined),
  ) as Record<string, string>;
}
/** SSM connections always store their document by name (never an implicit default the Doctor has to guess). */
function withDocument(kind: string, s: Record<string, unknown>): Record<string, unknown> {
  return kind === "aws_ssm" && !s.document ? { ...s, document: SSM_DOCUMENT } : s;
}

/**
 * Why this edit would break a place that relies on the connection (null = fine): Splunk control needs its own
 * document/user, the configuration reader and apply step theirs. Pure, so it is tested without a database.
 */
export function usageProblem(
  uses: { control: string[]; reader: string[]; applier: string[]; files?: string[]; discover?: string[] },
  next: { kind: string; settings: Record<string, unknown>; username: string | null },
): string | null {
  const c = { kind: next.kind, settings: next.settings as Record<string, string>, username: next.username };
  const list = (xs: string[]) => xs.join(", ");
  if (uses.control.length) {
    const ok = c.kind === "aws_ssm" ? c.settings.document === "OpsX-SplunkControl" : c.username === "opsx-splunkctl";
    if (!ok) return `This connection is the Splunk control channel for ${list(uses.control)}: it must keep ${c.kind === "aws_ssm" ? "the document OpsX-SplunkControl" : "the user opsx-splunkctl"}. Change the set-up there first.`;
  }
  if (uses.reader.length) {
    const p = readerConnectionProblem(c);
    if (p) return `This connection is the configuration reader for ${list(uses.reader)}. ${p} Change the set-up in Configuration › Access first.`;
  }
  if (uses.applier.length) {
    const p = applierConnectionProblem(c);
    if (p) return `This connection is the configuration apply channel for ${list(uses.applier)}. ${p} Change the set-up in Configuration › Access first.`;
  }
  if (uses.files?.length) {
    const p = fsConnectionProblem(c);
    if (p) return `This connection is the file reader for ${list(uses.files)}. ${p} Change the set-up in Server files › Access first.`;
  }
  if (uses.discover?.length) {
    const p = agentConnectionProblem(c);
    if (p) return `This connection is the recovery agent's channel for ${list(uses.discover)}. ${p} Change the set-up in Recovery first.`;
  }
  return null;
}

/** Everything that stops working without this connection: as a server's channel, or as the Splunk the set-up is for. */
async function usesOf(connectionId: string) {
  return query<{ capability: string; label: string; name: string; as: "channel" | "splunk" }>(
    `SELECT c.capability, c.label, s.name, CASE WHEN c.connection_id = $1 THEN 'channel' ELSE 'splunk' END AS "as"
     FROM server_capabilities c JOIN servers s ON s.id = c.server_id AND s.deleted_at IS NULL
     WHERE c.connection_id = $1 OR c.splunk_connection_id = $1
     UNION ALL
     SELECT 'splunk_tunnel', 'The SSH route to Splunk', k.name, 'channel' FROM connections k WHERE k.settings #>> '{tunnel,connectionId}' = $1::uuid::text
     ORDER BY 2, 3`,
    [connectionId],
  );
}

const COLUMNS = `k.id, k.name, k.kind, k.customer_id, c.name AS customer_name, k.host, k.port, k.use_tls, k.username, k.settings,
  (k.secret_id IS NOT NULL) AS has_secret, k.tls_fingerprint, k.status, k.last_test_at, k.last_test_result, k.created_at,
  (SELECT row_to_json(d) FROM (SELECT status, started_at, finished_at, steps FROM discovery_runs
     WHERE connection_id = k.id ORDER BY started_at DESC LIMIT 1) d) AS last_discovery,
  (SELECT row_to_json(h) FROM (SELECT value, observed_at FROM discovered_facts
     WHERE connection_id = k.id AND kind = 'health_report') h) AS health`;

@Controller("connections")
export class ConnectionsController {
  // Every technical connection with its last test. Never a secret.
  @Get()
  list() {
    return query(
      `SELECT ${COLUMNS} FROM connections k LEFT JOIN customers c ON c.id = k.customer_id ORDER BY lower(k.name)`,
    );
  }

  // The secret is encrypted before it is stored and is never returned by any endpoint.
  @Post()
  @Roles("admin")
  async create(
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    const kind = oneOf(body, "kind", KINDS);
    const exec = EXEC.has(kind);
    const host = exec ? null : reqText(body, "host", 253);
    if (host && !/^[A-Za-z0-9.-]+$|^[0-9a-fA-F:]+$/.test(host))
      throw new BadRequestException(
        "Host must be a hostname or IP address (no URL).",
      );
    const customerId = text(body, "customerId", { optional: true, max: 36 });
    const secret =
      typeof body?.secret === "string" && body.secret ? body.secret : null;
    if (kind === "aws_ssm" && secret)
      throw new BadRequestException(
        "An SSM connection has no secret: it uses OpsX's instance role or a role to assume.",
      );
    if (secret && secret.length > (kind === "ssh" ? 16000 : 4000))
      throw new BadRequestException("Secret is too long.");
    try {
      const row = await tx(async (c) => {
        const secretId = secret
          ? (
              await c.query<{ id: string }>(
                "INSERT INTO secrets (purpose, ciphertext) VALUES ($1, $2) RETURNING id",
                ["connection", seal(secret)],
              )
            ).rows[0].id
          : null;
        const { rows } = await c.query<{ id: string }>(
          `INSERT INTO connections (name, kind, customer_id, host, port, use_tls, username, secret_id, settings)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
          [
            reqText(body, "name", 120),
            kind,
            customerId ? uuid(customerId) : null,
            host,
            kind === "aws_ssm"
              ? 443
              : kind === "ssh" && body?.port === undefined
                ? 22
                : int(body, "port", 1, 65535),
            exec ? false : bool(body, "useTls", true),
            text(body, "username", { optional: true, max: 200 }),
            secretId,
            JSON.stringify(withDocument(kind, kindSettings(kind, body))),
          ],
        );
        return rows[0];
      });
      await audit(
        req.auth.user,
        "connection.created",
        { type: "connection", id: row.id },
        { kind, host, hasSecret: !!secret },
        clientIp(req),
      );
      return row;
    } catch (error) {
      if ((error as { code?: string }).code === "23505")
        throw new BadRequestException(
          "A connection with this name already exists.",
        );
      throw error;
    }
  }

  /**
   * Edits a connection in place: same id, so server bindings, host-key pins and every set-up that points at it stay.
   * The type can't change. An empty secret keeps the stored one (it is never returned); a new one replaces it.
   * Anything that changes how OpsX connects resets the Doctor result, and a new host forgets a pinned certificate.
   */
  @Put(":id")
  @Roles("admin")
  async update(@Param("id") id: string, @Body() body: Record<string, unknown>, @Req() req: AuthedRequest) {
    const cur = await one<{
      id: string; name: string; kind: string; customer_id: string | null; host: string | null; port: number; use_tls: boolean;
      username: string | null; settings: Record<string, unknown> | null; secret_id: string | null;
    }>("SELECT id, name, kind::text AS kind, customer_id, host, port, use_tls, username, settings, secret_id FROM connections WHERE id = $1", [uuid(id)]);
    if (!cur) throw new NotFoundException();
    if (body?.kind !== undefined && body.kind !== cur.kind) throw new BadRequestException("A connection's type can't change; add a new connection instead.");
    const kind = cur.kind;
    const exec = EXEC.has(kind);
    const has = (k: string) => body !== null && typeof body === "object" && k in body;
    const name = has("name") ? reqText(body, "name", 120) : cur.name;
    let host = cur.host;
    if (!exec && has("host")) {
      host = reqText(body, "host", 253);
      if (!/^[A-Za-z0-9.-]+$|^[0-9a-fA-F:]+$/.test(host)) throw new BadRequestException("Host must be a hostname or IP address (no URL).");
    }
    const port = kind === "aws_ssm" ? 443 : has("port") ? int(body, "port", 1, 65535) : cur.port;
    const useTls = exec ? false : has("useTls") ? bool(body, "useTls", true) : cur.use_tls;
    const username = kind === "aws_ssm" ? null : has("username") ? (text(body, "username", { optional: true, max: 200 }) ?? null) : cur.username;
    const customerId = has("customerId") ? (body.customerId ? uuid(String(body.customerId)) : null) : cur.customer_id;
    // Kinds whose settings OpsX validates are replaced as a whole when sent; others keep what they have.
    const validated = ["http", "email", "aws_ssm"].includes(kind);
    const { tunnel, ...kept } = cur.settings ?? {};
    // A Splunk moved to another address or port isn't behind the same SSH forward any more.
    const same = host === cur.host && port === cur.port;
    const settings = validated && has("settings") ? withDocument(kind, kindSettings(kind, body)) : { ...kept, ...(tunnel && same ? { tunnel } : {}) };
    const secret = typeof body?.secret === "string" && body.secret ? body.secret : null;
    if (kind === "aws_ssm" && secret) throw new BadRequestException("An SSM connection has no secret: it uses OpsX's instance role or a role to assume.");
    if (secret && secret.length > (kind === "ssh" ? 16000 : 4000)) throw new BadRequestException("Secret is too long.");
    // Places that rely on this connection keep working, or the edit is refused.
    const uses = await usesOf(cur.id);
    const named = (capability: string) => uses.filter((u) => u.capability === capability && u.as === "channel").map((u) => u.name);
    const problem = usageProblem(
      { control: named("splunk_control"), reader: named("splunk_config_read"), applier: named("splunk_config_apply"), files: named("files"), discover: named("discover") },
      { kind, settings, username },
    );
    if (problem) throw new ConflictException(problem);
    const changed = [
      name !== cur.name && "name",
      host !== cur.host && "host",
      port !== cur.port && "port",
      useTls !== cur.use_tls && "useTls",
      username !== cur.username && "username",
      customerId !== cur.customer_id && "customer",
      JSON.stringify(settings) !== JSON.stringify(cur.settings ?? {}) && "settings",
      secret && "secret",
    ].filter(Boolean) as string[];
    if (!changed.length) return { ok: true, changed };
    const reconnect = changed.some((c) => ["host", "port", "useTls", "username", "settings", "secret"].includes(c));
    const newHost = host !== cur.host || port !== cur.port;
    try {
      await tx(async (c) => {
        let secretId = cur.secret_id;
        if (secret) {
          secretId = (await c.query<{ id: string }>("INSERT INTO secrets (purpose, ciphertext) VALUES ($1, $2) RETURNING id", ["connection", seal(secret)])).rows[0].id;
        }
        await c.query(
          `UPDATE connections SET name = $2, host = $3, port = $4, use_tls = $5, username = $6, customer_id = $7, settings = $8, secret_id = $9,
             tls_fingerprint = CASE WHEN $10 THEN NULL ELSE tls_fingerprint END,
             status = CASE WHEN $11 THEN 'not_tested' ELSE status END,
             last_test_result = CASE WHEN $11 THEN NULL ELSE last_test_result END,
             updated_at = NOW()
           WHERE id = $1`,
          [cur.id, name, host, port, useTls, username, customerId, JSON.stringify(settings), secretId, newHost, reconnect],
        );
        if (secret && cur.secret_id) await c.query("DELETE FROM secrets WHERE id = $1", [cur.secret_id]);
      });
    } catch (error) {
      if ((error as { code?: string }).code === "23505") throw new BadRequestException("A connection with this name already exists.");
      throw error;
    }
    await audit(req.auth.user, "connection.updated", { type: "connection", id: cur.id },
      { name, kind, changed, document: kind === "aws_ssm" ? settings.document : undefined, certificateForgotten: newHost && !exec }, clientIp(req));
    return { ok: true, changed };
  }

  // Email only (Slack removed, 11 Dec): send one test email through this sender to the signed-in person's own address.
  // The secret is never returned or logged; the attempt is written to the notification log.
  @Post(":id/notify-test")
  @Roles("admin", "soc_lead")
  async notifyTest(@Param("id") id: string, @Req() req: AuthedRequest) {
    const conn = await one<{ name: string; kind: string }>("SELECT name, kind FROM connections WHERE id = $1", [uuid(id)]);
    if (!conn) throw new NotFoundException();
    if (conn.kind !== "email") throw new BadRequestException("Only an email sender can send a test message.");
    const me = await one<{ email: string | null }>("SELECT email FROM users WHERE id = $1", [req.auth.user.id]);
    if (!me?.email) throw new BadRequestException("Your account has no email address: add one in My account first.");
    const mail = await mailConnection(id);
    let ok = true;
    let detail: string;
    try {
      detail = await sendMail(mail!, {
        to: [me.email],
        subject: "[OpsX] Test notification",
        text: `OpsX test message from ${req.auth.user.username}: notifications through ${conn.name} work.`,
        html: `<p>OpsX test message: notifications through this sender work.</p>`,
      });
    } catch (e) {
      ok = false;
      detail = (e as Error).message.slice(0, 300);
    }
    await query(
      "INSERT INTO notification_log (kind, ref, subject, recipients, ok, detail) VALUES ('test', $1, $2, 1, $3, $4)",
      [id, `Test notification (${conn.name})`, ok, detail],
    ).catch(() => undefined);
    await audit(req.auth.user, "connection.notify_test", { type: "connection", id }, { ok }, clientIp(req));
    if (!ok) throw new BadRequestException(`The email wasn't sent: ${detail}`);
    return { ok: true, to: me.email };
  }

  // Notification history: every alarm, backup notice and test email OpsX tried to send, newest first.
  @Get("notifications/log")
  @Roles("engineer", "soc_lead", "admin")
  async notificationLog() {
    return query(
      "SELECT id::text, at, kind, ref, subject, recipients, ok, detail FROM notification_log ORDER BY at DESC LIMIT 200",
    );
  }

  // Delete a connection nothing uses, with its secret.
  @Delete(":id")
  @Roles("admin")
  async remove(@Param("id") id: string, @Req() req: AuthedRequest) {
    const row = await one<{ secret_id: string | null; name: string }>(
      "SELECT secret_id, name FROM connections WHERE id = $1",
      [uuid(id)],
    );
    if (!row) throw new NotFoundException();
    // Deleting it would silently remove these set-ups (the database cascades), so they are removed on purpose first.
    const uses = await usesOf(id);
    if (uses.length)
      throw new ConflictException(
        `${row.name} is in use: ${uses.map((u) => `${u.label} of ${u.name}`).join(", ")}. Remove ${uses.length === 1 ? "that set-up" : "those set-ups"} first.`,
      );
    await tx(async (c) => {
      await c.query("DELETE FROM connections WHERE id = $1", [id]);
      await c.query("DELETE FROM operation_policies WHERE resource_id = $1::text", [id]);
      if (row.secret_id)
        await c.query("DELETE FROM secrets WHERE id = $1", [row.secret_id]);
    });
    await audit(
      req.auth.user,
      "connection.deleted",
      { type: "connection", id },
      { name: row.name },
      clientIp(req),
    );
    return { ok: true };
  }

  // Run the Connection Doctor: address, network, TLS, sign-in, permissions and a real request.
  @Post(":id/test")
  @Roles("admin", "soc_lead", "engineer")
  async test(@Param("id") id: string, @Req() req: AuthedRequest) {
    const conn = await one<{
      host: string;
      port: number;
      use_tls: boolean;
      kind: string;
      username: string | null;
      tls_fingerprint: string | null;
      settings: Record<string, unknown> | null;
      ciphertext: string | null;
    }>(
      `SELECT k.host, k.port, k.use_tls, k.kind, k.username, k.tls_fingerprint, k.settings, s.ciphertext
       FROM connections k LEFT JOIN secrets s ON s.id = k.secret_id WHERE k.id = $1`,
      [uuid(id)],
    );
    if (!conn) throw new NotFoundException();
    const checks: Check[] = EXEC.has(conn.kind)
      ? await execDoctor(id)
      : conn.kind === "http"
        ? await apiDoctor(id)
        : conn.kind === "email"
          ? await mailConnection(id).then((m) => (m ? mailDoctor(m) : []))
          : await runDoctor({
              host: conn.host,
              port: conn.port,
              useTls: conn.use_tls,
              kind: conn.kind,
              username: conn.username,
              secret: conn.ciphertext ? open(conn.ciphertext) : null,
              tlsFingerprint: conn.tls_fingerprint,
              via: viaOf(conn.settings, conn.port),
            });
    const status = summarize(checks);
    await query(
      "UPDATE connections SET status = $2, last_test_at = NOW(), last_test_result = $3, updated_at = NOW() WHERE id = $1",
      [id, status, JSON.stringify(checks)],
    );
    await audit(
      req.auth.user,
      "connection.tested",
      { type: "connection", id },
      { status },
      clientIp(req),
    );
    return { status, checks };
  }

  // Pins the certificate the admin saw in the Doctor. It must still be the one the server presents now.
  @Post(":id/trust-certificate")
  @Roles("admin")
  async trust(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    const fingerprint = reqText(body, "fingerprint", 100).toUpperCase();
    if (!/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(fingerprint))
      throw new BadRequestException(
        "fingerprint must be a SHA-256 fingerprint (AB:CD:…).",
      );
    const conn = await one<{ host: string; port: number; use_tls: boolean; settings: Record<string, unknown> | null }>(
      "SELECT host, port, use_tls, settings FROM connections WHERE id = $1",
      [uuid(id)],
    );
    if (!conn) throw new NotFoundException();
    if (!conn.host)
      throw new BadRequestException(
        "This connection has no certificate to trust.",
      );
    if (!conn.use_tls)
      throw new BadRequestException("This connection does not use TLS.");
    let current: string;
    try {
      current = (await peerCertificate(conn.host, conn.port, viaOf(conn.settings, conn.port))).fingerprint;
    } catch {
      throw new BadRequestException(
        "Could not read the server certificate. Run the Connection Doctor.",
      );
    }
    if (current !== fingerprint)
      throw new ConflictException(
        "The server now presents a different certificate. Run the Connection Doctor again.",
      );
    await query(
      "UPDATE connections SET tls_fingerprint = $2, status = 'not_tested', updated_at = NOW() WHERE id = $1",
      [id, fingerprint],
    );
    await audit(
      req.auth.user,
      "connection.certificate_trusted",
      { type: "connection", id },
      { fingerprint },
      clientIp(req),
    );
    return { ok: true };
  }

  // Forget a pinned certificate (a renewed one must be trusted again).
  @Delete(":id/trust-certificate")
  @Roles("admin")
  async forget(@Param("id") id: string, @Req() req: AuthedRequest) {
    const row = await one<{ id: string }>(
      "UPDATE connections SET tls_fingerprint = NULL, status = 'not_tested', updated_at = NOW() WHERE id = $1 RETURNING id",
      [uuid(id)],
    );
    if (!row) throw new NotFoundException();
    await audit(
      req.auth.user,
      "connection.certificate_forgotten",
      { type: "connection", id },
      {},
      clientIp(req),
    );
    return { ok: true };
  }
}
