import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
} from "@nestjs/common";
import { audit, clientIp } from "../audit";
import { Roles, type AuthedRequest } from "../auth/guard";
import { one, query } from "../db";
import { uuid } from "../validate";
import { redact } from "../change-recorder";
import { resolveSender } from "../assurance/change-channels.controller";
import { readableReport, reportRef } from "../assurance/report-documents.controller";

// Change History and "Send to manager". The list itself is the activity log
// filtered to changes (GET /activity?kind=changes); this controller adds what sits around it:
//  - GET  summary:    what needs a manager or a second look (requests waiting, operations waiting, failures, shared
//                     with me and not opened yet);
//  - GET  managers:   who an engineer can send to (SOC leads and admins, not themselves, not disabled);
//  - GET  evidence:   exactly what OpsX would attach for one recorded change or one proposed action, secrets removed;
//  - POST share:      send it: always in OpsX (the manager's "Shared with me"), and by email when a sender is set up;
//  - GET  shared:     what I received, or sent;
//  - POST shared/:id/seen.
// Sending informs; it never approves or runs anything. Approvals stay where they are (change requests, the operations
// queue, workflow approvals), with their separation of duties.

type Body = Record<string, unknown>;
const isLead = (r: AuthedRequest) => r.auth.user.role === "admin" || r.auth.user.role === "soc_lead";
const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

interface Evidence {
  title: string;
  kind: "done" | "proposed" | "report";
  /** A generated report: its reference and what it is. The document itself is opened from the Reports workspace. */
  report?: { id: string; ref: string; audience: string };
  action: string | null;
  result: string | null;
  when: string | null;
  actor: string | null;
  customer_id: string | null;
  customer: string | null;
  resources: Array<{ type: string | null; id: string; name: string | null }>;
  before: unknown;
  requested: unknown;
  after: unknown;
  detail: unknown;
  context: unknown;
  open_problems: Array<{ title: string; condition: string; since: string }>;
  recent_changes: Array<{ action: string; result: string; actor: string | null; at: string }>;
  audit_id: string | null;
  activity_id: string | null;
}

const humanize = (a: string) => a.replace(/[._:]/g, " ").replace(/\s+/g, " ").trim();

async function recordedChange(req: AuthedRequest, auditId?: string, activityId?: string) {
  const lead = isLead(req);
  const row = await one<{
    id: string;
    source_event_id: string;
    source: string;
    occurred_at: Date;
    category: string;
    actor: string | null;
    customer_id: string | null;
    customer: string | null;
    resources: Evidence["resources"];
    action: string;
    result: string;
    before: unknown;
    requested: unknown;
    after: unknown;
    evidence: Record<string, unknown>;
  }>(
    activityId
      ? "SELECT e.id::text AS id, e.source_event_id, e.source, e.occurred_at, e.category, e.actor, e.customer_id, e.customer, e.resources, e.action, e.result, e.before, e.requested, e.after, e.evidence FROM activity_events e WHERE e.id = $1"
      : "SELECT e.id::text AS id, e.source_event_id, e.source, e.occurred_at, e.category, e.actor, e.customer_id, e.customer, e.resources, e.action, e.result, e.before, e.requested, e.after, e.evidence FROM activity_events e WHERE e.source = 'opsx' AND e.source_event_id = $1",
    [activityId ?? auditId],
  );
  if (row) {
    if (!lead && row.category === "access") throw new NotFoundException();
    const { ip: _ip, ...ev } = row.evidence ?? {};
    return {
      audit_id: row.source === "opsx" ? row.source_event_id : null,
      activity_id: row.id,
      when: row.occurred_at.toISOString(),
      actor: row.actor,
      customer_id: row.customer_id,
      customer: row.customer,
      resources: row.resources ?? [],
      action: row.action,
      result: row.result,
      before: row.before,
      requested: row.requested,
      after: row.after,
      detail: (ev as { detail?: unknown }).detail ?? null,
    };
  }
  if (!auditId) throw new NotFoundException();
  // Not copied into the activity log yet (the worker does it every minute): read the audit entry itself.
  const a = await one<{
    id: string;
    at: Date;
    actor_label: string;
    action: string;
    target_type: string | null;
    target_id: string | null;
    detail: Record<string, unknown>;
  }>("SELECT id::text AS id, at, actor_label, action, target_type, target_id, detail FROM audit_log WHERE id = $1", [auditId]);
  if (!a) throw new NotFoundException();
  const head = a.action.split(".")[0] ?? "";
  if (!lead && ["auth", "user", "setup", "account"].includes(head)) throw new NotFoundException();
  const d = a.detail ?? {};
  const failed = /fail/.test(a.action) || d.ok === false || typeof d.error === "string";
  return {
    audit_id: a.id,
    activity_id: null,
    when: a.at.toISOString(),
    actor: a.actor_label,
    customer_id: typeof d.customer_id === "string" ? d.customer_id : a.target_type === "customer" ? a.target_id : null,
    customer: typeof d.customer === "string" ? d.customer : null,
    resources: a.target_type ? [{ type: a.target_type, id: a.target_id ?? "", name: typeof d.name === "string" ? d.name : null }] : [],
    action: a.action,
    result: failed ? "failed" : "succeeded",
    before: d.before ?? null,
    requested: d.requested ?? d.request ?? null,
    after: d.after ?? null,
    detail: d,
  };
}

// The evidence OpsX attaches: the recorded change (or the proposed action as described by the page), what is wrong
// for that customer now, and the last changes on the same resources. Secrets are removed again on the way out.
export async function collectEvidence(req: AuthedRequest, b: Body): Promise<Evidence> {
  if (typeof b.reportId === "string") {
    const r = await readableReport(req, b.reportId);
    const customer = r.customer_id ? ((await one<{ name: string }>("SELECT name FROM customers WHERE id = $1", [r.customer_id]))?.name ?? null) : null;
    return {
      title: r.title, kind: "report", report: { id: r.id, ref: reportRef(r), audience: r.audience },
      action: null, result: null, when: r.created_at.toISOString(), actor: r.created_label, customer_id: r.customer_id, customer,
      resources: [], before: null, requested: null, after: null, detail: null, context: null, open_problems: [], recent_changes: [],
      audit_id: null, activity_id: null,
    };
  }
  const auditId = typeof b.auditId === "string" && /^\d{1,18}$/.test(b.auditId) ? b.auditId : undefined;
  const activityId = typeof b.activityId === "string" && /^\d{1,18}$/.test(b.activityId) ? b.activityId : undefined;
  const ctx = (b.context && typeof b.context === "object" ? b.context : {}) as Record<string, unknown>;
  const rec = auditId || activityId ? await recordedChange(req, auditId, activityId) : null;
  const customerId =
    rec?.customer_id ?? (typeof b.customerId === "string" && /^[0-9a-f-]{36}$/i.test(b.customerId) ? b.customerId : null);
  if (customerId && req.auth.customers && !req.auth.customers.has(customerId)) throw new ForbiddenException("That customer isn't one of yours.");
  const customer = rec?.customer ?? (customerId ? ((await one<{ name: string }>("SELECT name FROM customers WHERE id = $1", [customerId]))?.name ?? null) : null);
  const ctxRes = ctx.resource && typeof ctx.resource === "object" ? (ctx.resource as Record<string, unknown>) : null;
  const resources: Evidence["resources"] = rec?.resources?.length
    ? rec.resources
    : ctxRes && typeof ctxRes.id === "string"
      ? [{ type: typeof ctxRes.type === "string" ? ctxRes.type.slice(0, 60) : null, id: ctxRes.id.slice(0, 300), name: typeof ctxRes.name === "string" ? ctxRes.name.slice(0, 200) : null }]
      : [];
  const ids = resources.map((r) => r.id).filter(Boolean).slice(0, 5);
  const [problems, recent] = await Promise.all([
    customerId
      ? query<{ title: string; condition: string; since: string }>(
          `SELECT s.title, s.condition::text AS condition, s.opened_at::text AS since FROM situations s
           WHERE s.customer_id = $1 AND s.resolved_at IS NULL ORDER BY s.opened_at DESC LIMIT 5`,
          [customerId],
        ).catch(() => [])
      : Promise.resolve([]),
    ids.length
      ? query<{ action: string; result: string; actor: string | null; at: string }>(
          `SELECT e.action, e.result, e.actor, e.occurred_at::text AS at FROM activity_events e
           WHERE e.category <> 'view' AND e.action NOT LIKE 'auth.%' ${rec?.activity_id ? "AND e.id <> $2::bigint" : ""}
             AND EXISTS (SELECT 1 FROM unnest($1::text[]) x WHERE e.resources @> jsonb_build_array(jsonb_build_object('id', x)))
           ORDER BY e.occurred_at DESC LIMIT 5`,
          rec?.activity_id ? [ids, rec.activity_id] : [ids],
        )
      : Promise.resolve([]),
  ]);
  const kind = b.kind === "proposed" ? "proposed" : "done";
  const title =
    text(b.title, 200) ||
    (rec ? `${humanize(rec.action)}${resources[0] ? ` · ${resources[0].name ?? resources[0].id}` : ""}` : "") ||
    text(ctx.action, 200) ||
    "Change";
  return {
    title,
    kind: rec ? "done" : kind,
    action: rec?.action ?? (text(ctx.action, 200) || null),
    result: rec?.result ?? (kind === "proposed" ? "not done yet" : null),
    when: rec?.when ?? null,
    actor: rec?.actor ?? req.auth.user.username,
    customer_id: customerId,
    customer,
    resources,
    before: redact(rec?.before ?? ctx.current ?? null),
    requested: redact(rec?.requested ?? ctx.proposed ?? null),
    after: redact(rec?.after ?? null),
    detail: redact(rec?.detail ?? null),
    context: redact({ page: text(b.page, 300) || null, status: ctx.status ?? null, affects: ctx.affects ?? null, details: ctx.details ?? null }),
    open_problems: problems,
    recent_changes: recent,
    audit_id: rec?.audit_id ?? null,
    activity_id: rec?.activity_id ?? null,
  };
}

function render(e: Evidence, from: string, reason: string, link: string | null) {
  const lines = [
    e.kind === "report" ? `${from} sends you a report from OpsX.` : e.kind === "proposed" ? `${from} proposes a change and asks for your view before doing it.` : `${from} shares a change and its result.`,
    "",
    `What: ${e.title}`,
    ...(e.action ? [`Action: ${e.action}`] : []),
    ...(e.report ? [`Report: ${e.report.ref} (${e.report.audience === "customer" ? "customer copy" : "internal"})`] : [`Result: ${e.result ?? "—"}`]),
    ...(e.when ? [`When: ${new Date(e.when).toUTCString()}`] : []),
    `Customer: ${e.customer ?? "shared / none"}`,
    ...(e.resources.length ? [`Resources: ${e.resources.map((r) => r.name ?? r.id).join(", ")}`] : []),
    ...(reason ? ["", `Reason: ${reason}`] : []),
    ...(e.open_problems.length ? ["", "Open problems for this customer now:", ...e.open_problems.map((p) => `  - ${p.title} (${p.condition})`)] : []),
    ...(e.recent_changes.length ? ["", "Recent changes on the same resources:", ...e.recent_changes.map((c) => `  - ${c.at.slice(0, 16)} ${c.action} (${c.result}) by ${c.actor ?? "—"}`)] : []),
    "",
    link ? `Open it in OpsX (sign-in required): ${link}` : "Open OpsX › Changes › Change history › Shared with me.",
    "This message informs; it approves nothing and runs nothing.",
  ];
  const text = lines.join("\n");
  const html = `<div style="font-family:system-ui,sans-serif;font-size:14px;line-height:1.5;color:#1b2230"><pre style="font-family:inherit;white-space:pre-wrap;margin:0">${esc(text)}</pre></div>`;
  return { text, html };
}

@Controller("change-history")
@Roles("engineer", "soc_lead", "admin")
export class ChangeHistoryController {
  // What needs a second look: requests and operations waiting, failed changes, unopened shares.
  @Get("summary")
  async summary(@Req() req: AuthedRequest) {
    const r = await one<{ requests: number; operations: number; failed: number; inbox: number }>(
      `SELECT (SELECT count(*)::int FROM change_requests WHERE status = 'requested') AS requests,
         (SELECT count(*)::int FROM operations WHERE status = 'pending_approval') AS operations,
         (SELECT count(*)::int FROM activity_events e WHERE e.result = 'failed' AND e.occurred_at > NOW() - interval '7 days'
            AND e.category <> 'view' AND e.action NOT LIKE 'auth.%' ${isLead(req) ? "" : "AND e.category <> 'access'"}) AS failed,
         (SELECT count(*)::int FROM change_shares WHERE to_user_id = $1 AND seen_at IS NULL) AS inbox`,
      [req.auth.user.id],
    );
    return r;
  }

  // Who a change can be sent to: active SOC leads and admins, not yourself.
  @Get("managers")
  async managers(@Req() req: AuthedRequest) {
    return query<{ id: string; name: string; role: string; email: boolean }>(
      `SELECT id, name, role, (email IS NOT NULL AND email <> '') AS email FROM users
       WHERE role IN ('soc_lead', 'admin') AND NOT disabled AND id <> $1 ORDER BY role = 'soc_lead' DESC, name`,
      [req.auth.user.id],
    );
  }

  // What would be attached, for the dialog to show before anything is sent (POST: the context can be long).
  @Post("evidence/preview")
  async preview(@Body() b: Body, @Req() req: AuthedRequest) {
    return collectEvidence(req, b ?? {});
  }

  // Send one recorded or proposed change, or a report, to a manager: in OpsX always, by email when a sender is set
  // up.
  @Post("share")
  async share(@Body() b: Body, @Req() req: AuthedRequest) {
    const to = await one<{ id: string; name: string; email: string | null; role: string; disabled: boolean }>(
      "SELECT id, name, email, role, disabled FROM users WHERE id = $1",
      [uuid(String(b?.to ?? ""))],
    );
    if (!to || to.disabled || (to.role !== "soc_lead" && to.role !== "admin"))
      throw new BadRequestException("Choose a SOC lead or admin to send it to.");
    if (to.id === req.auth.user.id) throw new BadRequestException("Choose someone other than yourself.");
    const reason = text(b?.reason, 2000);
    const ev = await collectEvidence(req, b ?? {});
    // The manager must be able to open it: a limited account only opens its own customers' reports.
    if (ev.report) {
      const sees = await one<{ ok: boolean }>(
        `SELECT customer_scope <> 'list' OR EXISTS (SELECT 1 FROM user_customers c WHERE c.user_id = u.id AND c.customer_id = $2) AS ok FROM users u WHERE u.id = $1`,
        [to.id, ev.customer_id],
      );
      if (!sees?.ok) throw new BadRequestException(`${to.name}'s account doesn't include this report's customer.`);
    }
    if (ev.kind === "proposed" && !reason) throw new BadRequestException("Say why this change is needed.");
    const row = await one<{ id: string }>(
      `INSERT INTO change_shares (from_user_id, from_label, to_user_id, to_label, kind, title, reason, customer_id, customer, resource,
         evidence, audit_id, activity_id, page, report_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15) RETURNING id`,
      [
        req.auth.user.id,
        req.auth.user.name,
        to.id,
        to.name,
        ev.kind,
        ev.title,
        reason || null,
        ev.customer_id,
        ev.customer,
        ev.resources[0] ? JSON.stringify(ev.resources[0]) : null,
        JSON.stringify(ev),
        ev.audit_id,
        ev.activity_id,
        text(b?.page, 300) || null,
        ev.report?.id ?? null,
      ],
    );
    const id = row!.id;
    const delivery: Array<{ channel: string; ok: boolean; detail: string }> = [{ channel: "opsx", ok: true, detail: `In ${to.name}'s Shared with me` }];
    const base = (await one<{ public_url: string | null }>("SELECT public_url FROM change_settings WHERE id = 1"))?.public_url?.replace(/\/+$/, "") ?? null;
    const link = base ? (ev.report ? `${base}/reports?doc=${ev.report.id}` : `${base}/changes?shared=${id}`) : null;
    const msg = render(ev, req.auth.user.name, reason, link);
    const subject = `[OpsX] ${ev.kind === "report" ? "Report" : ev.kind === "proposed" ? "Proposed" : "Done"}: ${ev.title}`.slice(0, 200);
    if (b?.email !== false) {
      if (!to.email) delivery.push({ channel: "email", ok: false, detail: `${to.name} has no email address in OpsX.` });
      else
        try {
          const sender = await resolveSender(null, req.auth.user.id);
          await sender.send({ to: [to.email], cc: [], subject, text: msg.text, html: msg.html });
          delivery.push({ channel: "email", ok: true, detail: `To ${to.email} via ${sender.label}` });
        } catch (e) {
          delivery.push({ channel: "email", ok: false, detail: (e as Error).message.slice(0, 300) });
        }
    }
    await query("UPDATE change_shares SET delivery = $2 WHERE id = $1", [id, JSON.stringify(delivery)]);
    await audit(
      req.auth.user,
      "change.shared",
      { type: "change_share", id },
      {
        name: ev.title,
        kind: ev.kind,
        to: to.name,
        customer_id: ev.customer_id,
        customer: ev.customer,
        shared_change: ev.audit_id ?? ev.activity_id,
        delivery: delivery.map((d) => `${d.channel}: ${d.ok ? "sent" : "not sent"}`),
      },
      clientIp(req),
    );
    return { id, delivery };
  }

  // What was shared with you, or by you, with its read state.
  @Get("shared")
  async shared(@Query("box") box: string | undefined, @Req() req: AuthedRequest) {
    const sent = box === "sent";
    return query(
      `SELECT id, created_at, from_label, to_label, kind, title, reason, customer, resource, evidence, audit_id::text AS audit_id,
         activity_id::text AS activity_id, page, delivery, seen_at
       FROM change_shares WHERE ${sent ? "from_user_id" : "to_user_id"} = $1 ORDER BY created_at DESC LIMIT 100`,
      [req.auth.user.id],
    );
  }

  // Mark one item shared with you as opened.
  @Post("shared/:id/seen")
  async seen(@Param("id") id: string, @Req() req: AuthedRequest) {
    const r = await query<{ id: string }>(
      "UPDATE change_shares SET seen_at = COALESCE(seen_at, NOW()) WHERE id = $1 AND to_user_id = $2 RETURNING id",
      [uuid(id), req.auth.user.id],
    );
    if (!r.length) throw new NotFoundException();
    return { ok: true };
  }
}
