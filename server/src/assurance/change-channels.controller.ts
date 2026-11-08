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
  Req,
} from "@nestjs/common";
import { audit, clientIp } from "../audit";
import { one, query } from "../db";
import { AuthedRequest, Roles } from "../auth/guard";
import { postSlack, slackUrl } from "../notify";
import { open } from "../security/secretbox";
import { email as emailIn, oneOf, text, uuid } from "../validate";
import {
  approvalEmail,
  mailConnection,
  sendMail,
  type MailChange,
} from "./change-mail";
import { transition } from "./changes.controller";

// Approval channels (Change Management C5). The request always waits in OpsX; email and Slack only bring the approver
// to it. Email decision links are single-use, bound to one approver and one request version, expire after 72 h and
// grant nothing alone: the page needs a signed-in OpsX session (password + MFA) as that approver, and the decision runs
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

async function mailChange(id: string): Promise<
  | (MailChange & {
      id: string;
      status: string;
      requested_by: string | null;
      version: number;
    })
  | null
> {
  const c = await one<
    MailChange & {
      id: string;
      status: string;
      requested_by: string | null;
      version: number;
    }
  >(
    `SELECT r.id, r.number, r.title, r.status::text AS status, r.version, r.requested_by, r.change_type, r.risk, c.name AS customer_name,
       r.environment, r.window_start, r.window_end, ru.name AS requested_by_name, r.what_changes, r.reason, r.impact, r.steps,
       r.verification_plan, r.rollback, r.suppress_alerts,
       COALESCE((SELECT json_agg(json_build_object('kind', t.kind, 'name', t.name)) FROM change_targets t WHERE t.change_id = r.id), '[]') AS targets,
       COALESCE((SELECT json_agg(json_build_object('kind', e.kind, 'title', e.title, 'condition', e.condition, 'summary', e.summary) ORDER BY e.added_at)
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

  // Email the request to an approver: an OpsX user who is a SOC lead or admin and not the requester. An address typed
  // by hand must belong to such a user; OpsX never sends a decision link to anyone else.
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
    const lead =
      req.auth.user.role === "admin" || req.auth.user.role === "soc_lead";
    if (c.requested_by !== req.auth.user.id && !lead)
      throw new ForbiddenException(
        "Only the requester, a SOC lead or an admin can send it.",
      );
    const approver = body?.approverId
      ? await one<{
          id: string;
          name: string;
          email: string;
          role: string;
          disabled: boolean;
        }>("SELECT id, name, email, role, disabled FROM users WHERE id = $1", [
          uuid(String(body.approverId)),
        ])
      : await one<{
          id: string;
          name: string;
          email: string;
          role: string;
          disabled: boolean;
        }>(
          "SELECT id, name, email, role, disabled FROM users WHERE lower(email) = $1",
          [emailIn(body, "address")],
        );
    if (!approver)
      throw new BadRequestException(
        "That address doesn't belong to an OpsX user. Approvers sign in to OpsX, so they need an account (SOC lead or admin).",
      );
    if (approver.disabled)
      throw new BadRequestException(`${approver.name}'s account is disabled.`);
    if (approver.role !== "admin" && approver.role !== "soc_lead")
      throw new BadRequestException(
        `${approver.name} isn't a SOC lead or admin, so can't approve.`,
      );
    if (approver.id === c.requested_by)
      throw new BadRequestException(
        "The requester can't approve their own request.",
      );
    const st = await settings();
    const mail = await mailConnection(st.mail_connection_id);
    if (!mail)
      throw new BadRequestException(
        "No email sender is set up (Setup › Connections › Email: SMTP or Microsoft 365).",
      );
    if (mail.status !== "ok" && mail.status !== "partial")
      throw new BadRequestException(
        `${mail.name}: run the Connection Doctor first.`,
      );
    const token = randomBytes(32).toString("base64url");
    const expires = new Date(Date.now() + LINK_HOURS * 3600_000).toISOString();
    await query(
      "INSERT INTO change_decision_links (change_id, version, approver_id, channel, token_hash, expires_at, created_by) VALUES ($1, $2, $3, 'email', $4, $5, $6)",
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
    let result = "";
    try {
      result = await sendMail(mail, { to: approver.email, ...m });
    } catch (e) {
      await logSent(
        c.id,
        req,
        `Email to ${approver.name} failed: ${(e as Error).message}`,
        {
          channel: "email",
          to: approver.email,
          ok: false,
          error: (e as Error).message.slice(0, 300),
        },
      );
      throw new BadRequestException(
        `The email wasn't sent: ${(e as Error).message}`,
      );
    }
    await logSent(
      c.id,
      req,
      `Approval request emailed to ${approver.name} <${approver.email}>${links ? "" : " (no OpsX address set: the email says to open OpsX)"}.`,
      {
        channel: "email",
        to: approver.email,
        ok: true,
        result,
        links: !!links,
        expires,
        version: c.version,
      },
    );
    await audit(
      req.auth.user,
      "change.sent_email",
      { type: "change_request", id: c.id },
      { to: approver.email, via: mail.name },
      clientIp(req),
    );
    return { ok: true, to: approver.email, links: !!links };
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

  // Open a decision link. The guard already requires a full sign-in (password + MFA); here: it must be the approver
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
