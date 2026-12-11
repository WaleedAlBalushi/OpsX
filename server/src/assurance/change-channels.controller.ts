import { createHash, randomBytes } from "node:crypto";
import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Post,
  Put,
  Query,
  Req,
  Res,
} from "@nestjs/common";
import type { Response } from "express";
import { audit, clientIp } from "../audit";
import { one, query } from "../db";
import { AuthedRequest, Roles } from "../auth/guard";
import { postSlack, slackUrl } from "../notify";
import { open } from "../security/secretbox";
import { email as emailIn, oneOf, text, uuid } from "../validate";
import {
  account as mailAccount,
  sendFromAccount,
  type Outgoing,
} from "../account/mail-oauth";
import {
  approvalEmail,
  mailConnection,
  sendMail,
  type MailChange,
} from "./change-mail";
import { transition } from "./changes.controller";

// Approval channels (Change Management C5). The request always waits in OpsX; email and Slack only bring the approver
// to it. Email decision links are single-use, bound to one approver and one request version, expire after 72 h and
// grant nothing alone: the page needs a signed-in OpsX session as that approver, and the decision runs
// through the same transition as the screen (row lock, status, version), so it can't be decided twice.

const LINK_HOURS = 72;
const hash = (t: string) => createHash("sha256").update(t).digest("hex");
const ref = (n: number) => `CHG-${String(n).padStart(3, "0")}`;

async function settings() {
  return (
    (await one<{
      public_url: string | null;
      mail_connection_id: string | null;
    }>(
      "SELECT public_url, mail_connection_id FROM change_settings WHERE id = 1",
    )) ?? {
      public_url: null,
      mail_connection_id: null,
    }
  );
}

type Change = MailChange & {
  id: string;
  status: string;
  requested_by: string | null;
  version: number;
  approver_id: string | null;
  notify_to: string[];
  notify_cc: string[];
  mail_sender: string | null;
};

async function mailChange(id: string): Promise<Change | null> {
  const c = await one<Change>(
    `SELECT r.id, r.number, r.title, r.status::text AS status, r.version, r.requested_by, r.change_type, r.risk, c.name AS customer_name,
       r.environment, r.window_start, r.window_end, ru.name AS requested_by_name, r.what_changes, r.reason, r.impact, r.steps,
       r.verification_plan, r.rollback, r.suppress_alerts,
       COALESCE((SELECT json_agg(json_build_object('kind', t.kind, 'name', t.name)) FROM change_targets t WHERE t.change_id = r.id), '[]') AS targets,
       r.approver_id, r.notify_to, r.notify_cc, r.mail_sender,
       COALESCE((SELECT json_agg(json_build_object('kind', e.kind, 'title', e.title, 'condition', e.condition, 'summary', e.summary,
                 'period_from', e.period_from, 'period_to', e.period_to) ORDER BY e.added_at)
                 FROM change_evidence e WHERE e.change_id = r.id AND e.removed_at IS NULL), '[]') AS evidence
     FROM change_requests r LEFT JOIN customers c ON c.id = r.customer_id LEFT JOIN users ru ON ru.id = r.requested_by WHERE r.id = $1`,
    [id],
  );
  return c;
}

async function logSent(
  changeId: string,
  req: AuthedRequest,
  note: string,
  detail: Record<string, unknown>,
) {
  await query(
    "INSERT INTO change_events (change_id, actor_id, actor_label, kind, note, detail) VALUES ($1, $2, $3, 'sent', $4, $5)",
    [
      changeId,
      req.auth.user.id,
      req.auth.user.name,
      note.slice(0, 4000),
      JSON.stringify(detail),
    ],
  );
  await query(
    "INSERT INTO change_logs (change_id, kind, detail) VALUES ($1, 'delivery', $2)",
    [changeId, JSON.stringify(detail)],
  );
}

// ---- Senders (C7): the organization's email connections, and the signed-in user's own connected mailboxes ----------

interface Sender {
  key: string;
  label: string;
  from: string;
  send(m: Outgoing): Promise<string>;
}

async function senders(userId: string) {
  const st = await settings();
  const org = await query<{
    id: string;
    name: string;
    settings: Record<string, unknown>;
    status: string | null;
  }>(
    "SELECT id, name, settings, status::text AS status FROM connections WHERE kind = 'email' ORDER BY name",
  );
  const mine = await query<{
    id: string;
    provider: string;
    address: string;
    status: string;
  }>(
    "SELECT id, provider, address, status FROM user_mail_accounts WHERE user_id = $1 ORDER BY created_at",
    [userId],
  );
  const orgDefault = st.mail_connection_id ?? org[0]?.id ?? null;
  return [
    ...org.map((k) => ({
      key: `org:${k.id}`,
      kind: "org" as const,
      label: `${k.name} (organization, ${k.settings?.provider === "m365" ? "Microsoft 365" : "SMTP"})`,
      from: String(k.settings?.from ?? ""),
      ready: k.status === "ok" || k.status === "partial",
      problem:
        k.status === "ok" || k.status === "partial"
          ? null
          : "Run the Connection Doctor for this sender first.",
      isDefault: k.id === orgDefault,
    })),
    ...mine.map((a) => ({
      key: `account:${a.id}`,
      kind: "account" as const,
      label: `${a.address} (my ${a.provider === "gmail" ? "Gmail" : a.provider === "m365" ? "Microsoft 365" : "mailbox"})`,
      from: a.address,
      ready: a.status === "ok",
      problem:
        a.status === "ok" ? null : "Reconnect this mailbox in My account.",
      isDefault: false,
    })),
  ];
}

// The sender to use: the one asked for, else the request's saved one, else the organization default. A personal
// mailbox sends only for its owner.
export async function resolveSender(
  key: string | null,
  userId: string,
): Promise<Sender> {
  const list = await senders(userId);
  const want = key
    ? list.find((s) => s.key === key)
    : (list.find((s) => s.isDefault) ?? list[0]);
  if (!want)
    throw new BadRequestException(
      key
        ? "That sender isn't available to you (removed, or another person's own mailbox: a personal mailbox sends only for the person who connected it). Choose another sender."
        : "No email sender is set up: connect your mailbox in My account, or an admin adds one in Setup › Connections (SMTP or Microsoft 365).",
    );
  if (!want.ready)
    throw new BadRequestException(`${want.label}: ${want.problem}`);
  if (want.kind === "org") {
    const mail = await mailConnection(want.key.slice(4));
    if (!mail) throw new BadRequestException("That sender no longer exists.");
    return {
      key: want.key,
      label: want.label,
      from: mail.from,
      send: (m) => sendMail(mail, m),
    };
  }
  const acc = await mailAccount(want.key.slice(8));
  if (!acc || acc.user_id !== userId)
    throw new BadRequestException("That mailbox isn't yours.");
  return {
    key: want.key,
    label: want.label,
    from: acc.address,
    send: (m) => sendFromAccount(acc, m),
  };
}

const MAX_RECIPIENTS = 20;
export function addresses(raw: unknown, what: string): string[] {
  if (raw === undefined || raw === null) return [];
  const list = Array.isArray(raw)
    ? raw
    : String(raw)
        .split(/[,;\s]+/)
        .filter(Boolean);
  const out = [
    ...new Set(list.map((x) => String(x).trim().toLowerCase()).filter(Boolean)),
  ];
  if (out.length > MAX_RECIPIENTS)
    throw new BadRequestException(
      `${what}: at most ${MAX_RECIPIENTS} addresses.`,
    );
  const bad = out.find(
    (a) =>
      a.length > 254 || !/^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/.test(a),
  );
  if (bad)
    throw new BadRequestException(`${what}: "${bad}" isn't an email address.`);
  return out;
}
function senderKey(raw: unknown): string | null {
  if (raw === undefined || raw === null || raw === "") return null;
  const k = String(raw);
  if (!/^(org|account):[0-9a-f-]{36}$/.test(k))
    throw new BadRequestException("The sender isn't valid.");
  return k;
}

interface Approver {
  id: string;
  name: string;
  email: string | null;
  role: string;
  disabled: boolean;
}
export function approverProblem(a: Approver | null, requester: string | null) {
  if (!a)
    return "That address doesn't belong to an OpsX user. Approvers sign in to OpsX, so they need an account (SOC lead or admin).";
  if (a.disabled) return `${a.name}'s account is disabled.`;
  if (a.role !== "admin" && a.role !== "soc_lead")
    return `${a.name} isn't a SOC lead or admin, so can't approve.`;
  if (a.id === requester)
    return "The requester can't approve their own request.";
  if (!a.email)
    return `${a.name} has no email address in OpsX. They can decide in OpsX; to email them, an admin adds an address in Users & roles.`;
  return null;
}
const approverById = (id: string) =>
  one<Approver>(
    "SELECT id, name, email, role, disabled FROM users WHERE id = $1",
    [id],
  );

function canSend(c: Change, req: AuthedRequest) {
  const lead =
    req.auth.user.role === "admin" || req.auth.user.role === "soc_lead";
  if (c.requested_by !== req.auth.user.id && !lead)
    throw new ForbiddenException(
      "Only the requester, a SOC lead or an admin can send it.",
    );
}

async function record(
  c: Change,
  req: AuthedRequest,
  m: {
    kind: "approval" | "notification";
    sender: Sender;
    to: string[];
    cc: string[];
    subject: string;
    approverId?: string | null;
    linkId?: string | null;
    ok: boolean;
    result?: string;
    error?: string;
  },
) {
  const row = await one<{ id: string }>(
    `INSERT INTO change_messages (change_id, version, kind, sender, from_address, to_addrs, cc_addrs, approver_id, link_id, subject, status, result, error, sent_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) RETURNING id`,
    [
      c.id,
      c.version,
      m.kind,
      m.sender.label,
      m.sender.from,
      m.to,
      m.cc,
      m.approverId ?? null,
      m.linkId ?? null,
      m.subject.slice(0, 300),
      m.ok ? "accepted" : "failed",
      m.result ?? null,
      m.error?.slice(0, 500) ?? null,
      req.auth.user.id,
    ],
  );
  const who = [...m.to, ...m.cc.map((x) => `cc ${x}`)].join(", ");
  await logSent(
    c.id,
    req,
    m.ok
      ? `${m.kind === "approval" ? "Approval request" : "Notification"} emailed to ${who} from ${m.sender.from}.`
      : `${m.kind === "approval" ? "Approval request" : "Notification"} to ${who} failed: ${m.error}`,
    {
      channel: "email",
      kind: m.kind,
      message: row?.id,
      to: m.to,
      cc: m.cc,
      from: m.sender.from,
      ok: m.ok,
      ...(m.ok ? { result: m.result } : { error: m.error?.slice(0, 300) }),
      version: c.version,
    },
  );
}

// The approval email for one OpsX approver: a fresh single-use decision link, sent only to that person.
async function sendApproval(
  c: Change,
  approver: Approver,
  sender: Sender,
  req: AuthedRequest,
) {
  const st = await settings();
  const token = randomBytes(32).toString("base64url");
  const expires = new Date(Date.now() + LINK_HOURS * 3600_000).toISOString();
  const link = await one<{ id: string }>(
    "INSERT INTO change_decision_links (change_id, version, approver_id, channel, token_hash, expires_at, created_by) VALUES ($1, $2, $3, 'email', $4, $5, $6) RETURNING id",
    [c.id, c.version, approver.id, hash(token), expires, req.auth.user.id],
  );
  const base = st.public_url?.replace(/\/+$/, "");
  const links = base
    ? {
        approve: `${base}/changes/decide/${token}?d=approve`,
        changes: `${base}/changes/decide/${token}?d=return`,
        reject: `${base}/changes/decide/${token}?d=reject`,
        page: `${base}/changes/${c.id}`,
      }
    : null;
  const m = approvalEmail(c, links, expires);
  const to = [approver.email!.toLowerCase()]; // approverProblem refused an approver without one
  try {
    const result = await sender.send({ to, cc: [], ...m });
    await record(c, req, {
      kind: "approval",
      sender,
      to,
      cc: [],
      subject: m.subject,
      approverId: approver.id,
      linkId: link?.id,
      ok: true,
      result,
    });
    return { kind: "approval", to, ok: true, result, links: !!links };
  } catch (e) {
    // The link was never delivered: retire it.
    await query(
      "UPDATE change_decision_links SET used_at = NOW() WHERE id = $1",
      [link?.id],
    );
    await record(c, req, {
      kind: "approval",
      sender,
      to,
      cc: [],
      subject: m.subject,
      approverId: approver.id,
      linkId: link?.id,
      ok: false,
      error: (e as Error).message,
    });
    return { kind: "approval", to, ok: false, error: (e as Error).message };
  }
}

// The same request for people who only need to know; no decision link.
async function sendNotification(
  c: Change,
  to: string[],
  cc: string[],
  sender: Sender,
  req: AuthedRequest,
) {
  const base = (await settings()).public_url?.replace(/\/+$/, "");
  const m = approvalEmail(c, null, new Date().toISOString(), {
    page: base ? `${base}/changes/${c.id}` : null,
  });
  // Mail services need someone in To: with CC only, the CC list moves to To.
  const [t, k] = to.length ? [to, cc] : [cc, []];
  try {
    const result = await sender.send({ to: t, cc: k, ...m });
    await record(c, req, {
      kind: "notification",
      sender,
      to: t,
      cc: k,
      subject: m.subject,
      ok: true,
      result,
    });
    return { kind: "notification", to: t, cc: k, ok: true, result };
  } catch (e) {
    await record(c, req, {
      kind: "notification",
      sender,
      to: t,
      cc: k,
      subject: m.subject,
      ok: false,
      error: (e as Error).message,
    });
    return {
      kind: "notification",
      to: t,
      cc: k,
      ok: false,
      error: (e as Error).message,
    };
  }
}

// Exactly what would be sent, from the request's recipients (or the values given), without sending anything.
async function buildPreview(
  c: Change,
  userId: string,
  body: Record<string, unknown> = {},
) {
  const to =
    body?.notifyTo !== undefined ? addresses(body.notifyTo, "To") : c.notify_to;
  const cc =
    body?.notifyCc !== undefined ? addresses(body.notifyCc, "CC") : c.notify_cc;
  const key =
    body?.mailSender !== undefined ? senderKey(body.mailSender) : c.mail_sender;
  const approverId =
    body?.approverId !== undefined
      ? body.approverId
        ? uuid(String(body.approverId))
        : null
      : c.approver_id;
  const problems: string[] = [];
  let from: string | null = null;
  try {
    from = (await resolveSender(key, userId)).from;
  } catch (e) {
    problems.push((e as Error).message);
  }
  const approver = approverId ? await approverById(approverId) : null;
  const ap = approver ? approverProblem(approver, c.requested_by) : null;
  if (ap) problems.push(ap);
  const base = (await settings()).public_url?.replace(/\/+$/, "");
  if (!base)
    problems.push(
      "OpsX's address for managers isn't set (Change Management › History › settings): emails say to open OpsX instead of linking to it.",
    );
  const expires = new Date(Date.now() + LINK_HOURS * 3600_000).toISOString();
  const sample = base ? `${base}/changes/${c.id}` : null;
  const approval =
    approver && !ap
      ? {
          to: [approver.email!],
          ...approvalEmail(
            c,
            sample
              ? {
                  approve: sample,
                  changes: sample,
                  reject: sample,
                  page: sample,
                }
              : null,
            expires,
          ),
        }
      : null;
  // Same split as the send: the approver gets only their own email.
  const skip = approval ? approver!.email!.toLowerCase() : "";
  const nTo = to.filter((x) => x !== skip);
  const nCc = cc.filter((x) => x !== skip && !nTo.includes(x));
  const [t, k] = nTo.length ? [nTo, nCc] : [nCc, []];
  const notification = t.length
    ? { to: t, cc: k, ...approvalEmail(c, null, expires, { page: sample }) }
    : null;
  return { from, approval, notification, problems };
}

@Controller("changes")
export class ChangeChannelsController {
  // What can be used to ask for approval right now.
  @Get("channels/status")
  async status() {
    const st = await settings();
    const mail = await mailConnection(st.mail_connection_id);
    const slack = await query<{
      id: string;
      name: string;
      status: string | null;
    }>(
      "SELECT id, name, status::text AS status FROM connections WHERE kind = 'slack' ORDER BY name",
    );
    return {
      publicUrl: st.public_url,
      mail: mail
        ? {
            id: mail.id,
            name: mail.name,
            provider: mail.provider,
            from: mail.from,
            status: mail.status,
          }
        : null,
      slack,
    };
  }

  // Who can send for the signed-in user: organization senders and their own mailboxes.
  @Get("channels/senders")
  async senderList(@Req() req: AuthedRequest) {
    return senders(req.auth.user.id);
  }

  // Recipients of a request (C7). Not part of the request's content, so saving them doesn't make a new version.
  @Put(":id/recipients")
  @Roles("admin", "soc_lead", "engineer")
  async recipients(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    const c = await mailChange(uuid(id));
    if (!c) throw new NotFoundException();
    canSend(c, req);
    if (["rejected", "cancelled", "closed"].includes(c.status))
      throw new BadRequestException(`The change is ${c.status}.`);
    const to = addresses(body?.notifyTo, "To");
    const cc = addresses(body?.notifyCc, "CC");
    const sender = senderKey(body?.mailSender);
    await query(
      "UPDATE change_requests SET notify_to = $2, notify_cc = $3, mail_sender = $4 WHERE id = $1",
      [c.id, to, cc, sender],
    );
    return { notifyTo: to, notifyCc: cc, mailSender: sender };
  }

  // Exactly what would be sent, without sending: the approver's email and the notification email.
  @Post(":id/send/preview")
  @Roles("admin", "soc_lead", "engineer")
  async preview(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    const c = await mailChange(uuid(id));
    if (!c) throw new NotFoundException();
    return buildPreview(c, req.auth.user.id, body);
  }

  // The preview email as its own document, for the page's preview frame (nginx gives this path a CSP that allows the
  // email's inline styles and nothing else: no scripts, sandboxed, framed only by OpsX). Uses the saved recipients.
  @Get(":id/send/preview.html")
  async previewHtml(
    @Param("id") id: string,
    @Query("kind") kind: string,
    @Req() req: AuthedRequest,
    @Res() res: Response,
  ) {
    const c = await mailChange(uuid(id));
    if (!c) throw new NotFoundException();
    const p = await buildPreview(c, req.auth.user.id);
    const m = kind === "notification" ? p.notification : p.approval;
    if (!m) throw new NotFoundException("Nothing to preview for this email.");
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    // Framed by OpsX's own page only; the same policy nginx sets for this path.
    res.setHeader("X-Frame-Options", "SAMEORIGIN");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'none'; style-src 'unsafe-inline'; img-src data:; frame-ancestors 'self'; sandbox",
    );
    res.end(m.html);
  }

  // Send a submitted request with its saved recipients: the approver's email (with a decision link) and one
  // notification email to To + CC. Each message is recorded with what the mail service answered.
  @Post(":id/send/now")
  @Roles("admin", "soc_lead", "engineer")
  async send(@Param("id") id: string, @Req() req: AuthedRequest) {
    const c = await mailChange(uuid(id));
    if (!c) throw new NotFoundException();
    canSend(c, req);
    if (c.status !== "requested")
      throw new BadRequestException(
        "Only a submitted request waiting for a decision can be sent.",
      );
    const approver = c.approver_id ? await approverById(c.approver_id) : null;
    const ap = approver ? approverProblem(approver, c.requested_by) : null;
    if (ap) throw new BadRequestException(ap);
    if (!approver && !c.notify_to.length && !c.notify_cc.length)
      throw new BadRequestException(
        "Nobody to send to: choose an approver or add recipients.",
      );
    const sender = await resolveSender(c.mail_sender, req.auth.user.id);
    const results = [];
    if (approver) results.push(await sendApproval(c, approver, sender, req));
    const skip = approver ? approver.email!.toLowerCase() : "";
    const to = c.notify_to.filter((x) => x !== skip);
    const cc = c.notify_cc.filter((x) => x !== skip && !to.includes(x));
    if (to.length || cc.length)
      results.push(await sendNotification(c, to, cc, sender, req));
    await audit(
      req.auth.user,
      "change.sent_email",
      { type: "change_request", id: c.id },
      {
        via: sender.label,
        approver: approver?.email ?? null,
        to,
        cc,
        ok: results.every((r) => r.ok),
      },
      clientIp(req),
    );
    return { from: sender.from, results };
  }

  // Delivery log of a change: every email, its recipients and what the mail service answered.
  @Get(":id/messages")
  async messages(@Param("id") id: string) {
    return query(
      `SELECT m.id, m.version, m.kind, m.sender, m.from_address, m.to_addrs, m.cc_addrs, m.subject, m.status, m.result, m.error, m.sent_at,
         u.name AS sent_by_name, a.name AS approver_name, l.used_at AS link_used_at, l.expires_at AS link_expires_at
       FROM change_messages m LEFT JOIN users u ON u.id = m.sent_by LEFT JOIN users a ON a.id = m.approver_id
       LEFT JOIN change_decision_links l ON l.id = m.link_id WHERE m.change_id = $1 ORDER BY m.sent_at DESC LIMIT 200`,
      [uuid(id)],
    );
  }

  // Email the request to one approver (kept from C5): an OpsX SOC lead or admin, not the requester. An address typed by
  // hand must belong to such a user; OpsX never sends a decision link to anyone else.
  @Post(":id/send/email")
  @Roles("admin", "soc_lead", "engineer")
  async email(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    const c = await mailChange(uuid(id));
    if (!c) throw new NotFoundException();
    if (c.status !== "requested")
      throw new BadRequestException(
        "Only a submitted request waiting for a decision can be sent.",
      );
    canSend(c, req);
    const approver = body?.approverId
      ? await approverById(uuid(String(body.approverId)))
      : await one<Approver>(
          "SELECT id, name, email, role, disabled FROM users WHERE lower(email) = $1",
          [emailIn(body, "address")],
        );
    const ap = approverProblem(approver, c.requested_by);
    if (ap) throw new BadRequestException(ap);
    const sender = await resolveSender(
      senderKey(body?.mailSender) ?? c.mail_sender,
      req.auth.user.id,
    );
    const r = await sendApproval(c, approver!, sender, req);
    if (!r.ok)
      throw new BadRequestException(`The email wasn't sent: ${r.error}`);
    await audit(
      req.auth.user,
      "change.sent_email",
      { type: "change_request", id: c.id },
      { to: approver!.email, via: sender.label },
      clientIp(req),
    );
    return { ok: true, to: approver!.email, links: r.links };
  }

  // Post the request to a configured Slack channel with a link to it in OpsX (deciding happens in OpsX).
  @Post(":id/send/slack")
  @Roles("admin", "soc_lead", "engineer")
  async slack(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    const c = await mailChange(uuid(id));
    if (!c) throw new NotFoundException();
    if (c.status !== "requested")
      throw new BadRequestException(
        "Only a submitted request waiting for a decision can be sent.",
      );
    const k = await one<{ name: string; ciphertext: string | null }>(
      "SELECT k.name, s.ciphertext FROM connections k LEFT JOIN secrets s ON s.id = k.secret_id WHERE k.id = $1 AND k.kind = 'slack'",
      [uuid(String(body?.connectionId ?? ""))],
    );
    const url = k?.ciphertext ? slackUrl(open(k.ciphertext)) : null;
    if (!k || !url)
      throw new BadRequestException(
        "Choose a Slack connection with a valid webhook.",
      );
    const base = (await settings()).public_url?.replace(/\/+$/, "");
    const msg = [
      `:clipboard: *Approval requested · ${ref(c.number)} ${c.title}*`,
      `Type ${c.change_type ?? "—"} · risk *${c.risk ?? "—"}* · ${c.customer_name ?? "no single customer"} · ${c.targets.map((t) => t.name).join(", ") || "no resource"}`,
      c.window_start && c.window_end
        ? `Window ${new Date(c.window_start).toUTCString()} → ${new Date(c.window_end).toUTCString()}`
        : "Window: not scheduled yet",
      `Requested by ${c.requested_by_name ?? "—"} · evidence ${c.evidence.length}`,
      base
        ? `<${base}/changes/${c.id}|Review and decide in OpsX> (sign-in required)`
        : "Review and decide in OpsX › Change Management › Pending approvals.",
    ].join("\n");
    const r = await postSlack(url, msg);
    await logSent(
      c.id,
      req,
      r.ok
        ? `Posted to Slack (${k.name}).`
        : `Slack (${k.name}) failed: ${r.detail}`,
      {
        channel: "slack",
        to: k.name,
        ok: r.ok,
        ...(r.ok ? {} : { error: r.detail }),
      },
    );
    if (!r.ok)
      throw new BadRequestException(`Slack refused the message: ${r.detail}`);
    await audit(
      req.auth.user,
      "change.sent_slack",
      { type: "change_request", id: c.id },
      { connection: k.name },
      clientIp(req),
    );
    return { ok: true };
  }

  // Open a decision link. The guard already requires a full sign-in; here: it must be the approver
  // the link was sent to, the link unused and unexpired, and the request still the version that was sent.
  @Get("decide/:token")
  async open(@Param("token") token: string, @Req() req: AuthedRequest) {
    const l = await this.link(token, req);
    const c = await mailChange(l.change_id);
    return { change: c, linkFor: l.approver_name, expires: l.expires_at };
  }

  @Post("decide/:token/confirm")
  @Roles("admin", "soc_lead")
  async confirm(
    @Param("token") token: string,
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    const l = await this.link(token, req);
    const decision = oneOf(body, "decision", [
      "approve",
      "return",
      "reject",
    ] as const);
    // Claim the link first: a second click or a parallel request finds it used.
    const claimed = await one(
      "UPDATE change_decision_links SET used_at = NOW() WHERE id = $1 AND used_at IS NULL RETURNING id",
      [l.id],
    );
    if (!claimed) throw new BadRequestException("This link was already used.");
    try {
      const r = await transition(
        l.change_id,
        decision,
        {
          version: l.version,
          note: text(body, "note", { optional: true, max: 4000 }) ?? undefined,
        },
        {
          id: req.auth.user.id,
          name: req.auth.user.name,
          role: req.auth.user.role,
        },
        clientIp(req),
        req.auth.user,
        "email",
      );
      return r;
    } catch (e) {
      // Nothing was decided: the link can be used again (e.g. a reject without the required note).
      await query(
        "UPDATE change_decision_links SET used_at = NULL WHERE id = $1",
        [l.id],
      );
      throw e;
    }
  }

  private async link(token: string, req: AuthedRequest) {
    if (!/^[A-Za-z0-9_-]{40,60}$/.test(token))
      throw new NotFoundException("This link isn't valid.");
    const l = await one<{
      id: string;
      change_id: string;
      version: number;
      approver_id: string;
      approver_name: string;
      expires_at: string;
      used_at: string | null;
      cur_version: number;
      status: string;
    }>(
      `SELECT l.id, l.change_id, l.version, l.approver_id, u.name AS approver_name, l.expires_at, l.used_at, r.version AS cur_version, r.status::text AS status
       FROM change_decision_links l JOIN users u ON u.id = l.approver_id JOIN change_requests r ON r.id = l.change_id WHERE l.token_hash = $1`,
      [hash(token)],
    );
    if (!l) throw new NotFoundException("This link isn't valid.");
    if (l.approver_id !== req.auth.user.id)
      throw new ForbiddenException(
        `This link was sent to ${l.approver_name}. Sign in as ${l.approver_name}, or decide from Pending approvals.`,
      );
    if (l.used_at) throw new BadRequestException("This link was already used.");
    if (new Date(l.expires_at).getTime() < Date.now())
      throw new BadRequestException(
        "This link expired. Open the request in OpsX to decide.",
      );
    if (l.status !== "requested")
      throw new BadRequestException(
        "This request is no longer waiting for a decision.",
      );
    if (l.version !== l.cur_version)
      throw new BadRequestException(
        "The request changed after this email was sent; open it in OpsX to see the new version.",
      );
    return l;
  }
}
