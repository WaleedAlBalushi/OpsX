import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Post,
  Req,
} from "@nestjs/common";
import { audit, clientIp } from "../audit";
import { one, query, tx } from "../db";
import { AuthedRequest, Roles } from "../auth/guard";
import { int, oneOf, req as reqText, text, uuid } from "../validate";

// Change Approval. An engineer picks the asset and writes the plan; OpsX writes the evidence report (why, impact,
// during the window, proof). Another person approves, which opens a maintenance window. OpsX never executes the
// change; it verifies recovery with fresh evidence afterwards.

const TYPES = [
  "Restart service",
  "Configuration change",
  "Grow disk",
  "Renew certificate",
  "Patch OS",
  "Raise allowance",
  "Change package",
  "Other",
] as const;
const RISKS = ["low", "medium", "high"] as const;

interface Report {
  why: string[];
  impact: string[];
  during: string[];
  proof: string[];
}

// The report OpsX writes from evidence it already has — nothing here is typed by the requester.
async function buildReport(
  kind: "connection" | "customer",
  assetId: string,
  issueId: string | null,
  windowMinutes: number | null,
): Promise<{ report: Report; assetName: string }> {
  const issues = await query<{
    id: string;
    title: string;
    condition: string;
    explanation: string;
    investigation: { conclusion?: string } | null;
    customer_name: string | null;
  }>(
    `SELECT i.id, i.title, i.condition::text AS condition, i.explanation, i.investigation, c.name AS customer_name
     FROM issues i LEFT JOIN customers c ON c.id = i.customer_id
     WHERE i.closed_at IS NULL AND (i.id = $2::uuid OR ${kind === "connection" ? "i.connection_id = $1" : "i.customer_id = $1"})
     ORDER BY (i.id = $2::uuid) DESC NULLS LAST, array_position(ARRAY['broken','degraded','unknown'], i.condition::text) LIMIT 4`,
    [assetId, issueId],
  );
  let assetName = "";
  const impact: string[] = [];
  const during: string[] = [];
  const proof: string[] = [];
  if (kind === "connection") {
    const k = await one<{
      name: string;
      customer_id: string | null;
      customer_name: string | null;
      health: string | null;
    }>(
      `SELECT k.name, k.customer_id, c.name AS customer_name, f.value->>'condition' AS health FROM connections k
       LEFT JOIN customers c ON c.id = k.customer_id LEFT JOIN discovered_facts f ON f.connection_id = k.id AND f.kind = 'health_report'
       WHERE k.id = $1`,
      [assetId],
    );
    if (!k) throw new NotFoundException();
    assetName = k.name;
    const sources = k.customer_id
      ? await one<{ n: number; bad: number }>(
          `SELECT count(*)::int AS n, count(*) FILTER (WHERE i.id IS NOT NULL)::int AS bad FROM baseline_items b
           LEFT JOIN issues i ON i.baseline_item_id = b.id AND i.closed_at IS NULL
           WHERE b.customer_id = $1 AND b.status = 'approved' AND b.kind LIKE 'telemetry_%'`,
          [k.customer_id],
        )
      : null;
    impact.push(
      k.customer_name
        ? `${k.customer_name}: ${sources?.n ?? 0} source checks depend on ${k.name}${sources?.bad ? ` (${sources.bad} already failing)` : ""}`
        : `${k.name} is shared — every customer reading through it may show Unknown while it is down`,
    );
    impact.push(`Health report now: ${k.health ?? "not read"}`);
    during.push(
      `Alerts for ${k.name} paused${windowMinutes ? ` for ${windowMinutes} min` : ""} (evidence still recorded)`,
    );
    if (k.customer_name)
      during.push(`${k.customer_name} sees "planned work" in its report`);
    proof.push(
      `${k.name} health report green and the Connection Doctor passes`,
    );
  } else {
    const c = await one<{ name: string }>(
      "SELECT name FROM customers WHERE id = $1",
      [assetId],
    );
    if (!c) throw new NotFoundException();
    assetName = c.name;
    const counts = await one<{ n: number; open: number }>(
      `SELECT (SELECT count(*) FROM baseline_items WHERE customer_id = $1 AND status = 'approved')::int AS n,
              (SELECT count(*) FROM issues WHERE customer_id = $1 AND closed_at IS NULL)::int AS open`,
      [assetId],
    );
    impact.push(
      `${c.name}: ${counts?.n ?? 0} approved expectations · ${counts?.open ?? 0} open issue(s)`,
    );
    during.push(
      `Alerts for ${c.name} paused${windowMinutes ? ` for ${windowMinutes} min` : ""} (evidence still recorded)`,
    );
    during.push(`${c.name} sees "planned work" in its report`);
  }
  const why = issues.length
    ? issues.flatMap((i) => [
        `${i.title} · ${i.condition} — ${i.explanation.split(/(?<=\.)\s/)[0]}`,
        ...(i.investigation?.conclusion
          ? [
              `Hypothesis (OpsX): ${i.investigation.conclusion.split(/(?<=\.)\s/)[0]}`,
            ]
          : []),
      ])
    : ["No open issue on this asset — the reason comes only from the plan."];
  if (issues.length)
    proof.push(
      `${issues[0].title} recovers with 3 Healthy checks in a row (fresh evidence)`,
    );
  proof.push('Only then does the request move to "Closed · verified"');
  return { report: { why, impact, during, proof }, assetName };
}

type Stage =
  | "waiting"
  | "changes_requested"
  | "scheduled"
  | "window"
  | "verifying"
  | "closed"
  | "rejected";

@Controller("changes")
export class ChangesController {
  // What can be changed: SIEM servers (connections) and customers (packages, allowances), with their state now.
  @Get("assets")
  async assets() {
    const conns = await query(
      `SELECT k.id, k.name, 'connection' AS kind, c.name AS customer_name,
         COALESCE(f.value->>'condition', 'unknown') AS state, k.host AS detail
       FROM connections k LEFT JOIN customers c ON c.id = k.customer_id
       LEFT JOIN discovered_facts f ON f.connection_id = k.id AND f.kind = 'health_report'
       WHERE k.kind = 'splunk' ORDER BY k.name`,
    );
    const customers = await query(
      `SELECT c.id, c.name, 'customer' AS kind, NULL AS customer_name,
         CASE WHEN EXISTS (SELECT 1 FROM issues i WHERE i.customer_id = c.id AND i.closed_at IS NULL AND i.condition = 'broken') THEN 'broken'
              WHEN EXISTS (SELECT 1 FROM issues i WHERE i.customer_id = c.id AND i.closed_at IS NULL) THEN 'degraded' ELSE 'healthy' END AS state,
         c.status::text AS detail
       FROM customers c ORDER BY c.name`,
    );
    const approvers = await query(
      "SELECT id, name, role FROM users WHERE NOT disabled AND role IN ('soc_lead', 'admin') ORDER BY name",
    );
    return { assets: [...conns, ...customers], types: TYPES, approvers };
  }

  @Post("preview")
  @Roles("admin", "soc_lead", "engineer")
  async preview(@Body() body: Record<string, unknown>) {
    const kind = oneOf(body, "assetKind", ["connection", "customer"] as const);
    const assetId = uuid(reqText(body, "assetId", 36));
    const issueId = text(body, "issueId", { optional: true, max: 36 });
    const minutes = body?.windowMinutes ? Number(body.windowMinutes) : null;
    return (
      await buildReport(
        kind,
        assetId,
        issueId ? uuid(issueId) : null,
        Number.isFinite(minutes) ? minutes : null,
      )
    ).report;
  }

  @Get()
  async list() {
    const rows = await query<
      Record<string, unknown> & {
        status: string;
        window_start: string | null;
        window_minutes: number | null;
        issue_id: string | null;
        issue_closed_at: string | null;
        issue_streak: number | null;
      }
    >(
      `SELECT r.*, c.name AS customer_name, i.title AS issue_title, i.closed_at AS issue_closed_at, i.healthy_streak AS issue_streak, i.situation_id,
         ru.name AS requested_by_name, du.name AS decided_by_name, xu.name AS done_by_name, au.name AS approver_name
       FROM change_requests r LEFT JOIN customers c ON c.id = r.customer_id LEFT JOIN issues i ON i.id = r.issue_id
       LEFT JOIN users ru ON ru.id = r.requested_by LEFT JOIN users du ON du.id = r.decided_by
       LEFT JOIN users xu ON xu.id = r.done_by LEFT JOIN users au ON au.id = r.approver_id
       ORDER BY r.requested_at DESC LIMIT 200`,
    );
    const now = Date.now();
    const requests = rows.map((r) => {
      const start = r.window_start ? new Date(r.window_start).getTime() : null;
      const end =
        start !== null ? start + (r.window_minutes ?? 0) * 60_000 : null;
      const stage: Stage =
        r.status === "requested"
          ? "waiting"
          : r.status === "changes_requested"
            ? "changes_requested"
            : r.status === "rejected"
              ? "rejected"
              : r.status === "approved"
                ? start !== null && end !== null && now >= start && now <= end
                  ? "window"
                  : "scheduled"
                : r.issue_id && !r.issue_closed_at
                  ? "verifying"
                  : "closed";
      return {
        ...r,
        stage,
        verified: r.status === "done" && !!r.issue_id && !!r.issue_closed_at,
      };
    });
    const baseline = await query(
      `SELECT b.id, b.customer_id, c.name AS customer_name, b.kind, b.subject, b.expected_value::float8 AS value, b.unit,
         (SELECT a.expected_value::float8 FROM baseline_items a
           WHERE a.customer_id = b.customer_id AND a.kind = b.kind AND a.subject = b.subject AND a.status = 'approved') AS approved_value
       FROM baseline_items b JOIN customers c ON c.id = b.customer_id
       WHERE b.status = 'proposed' ORDER BY lower(c.name), b.kind, b.subject`,
    );
    const decisions = await query(
      `SELECT at, actor_label, action, detail FROM audit_log
       WHERE action IN ('baseline.approved', 'baseline.ignored', 'baseline.manual') ORDER BY at DESC LIMIT 30`,
    );
    return { requests, baseline, decisions };
  }

  @Post()
  @Roles("admin", "soc_lead", "engineer")
  async request(
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    const reason = text(body, "reason", { optional: true, max: 2000 });
    const issueId = text(body, "issueId", { optional: true, max: 36 });
    const assetKind = body?.assetKind
      ? oneOf(body, "assetKind", ["connection", "customer"] as const)
      : null;
    const assetId = assetKind ? uuid(reqText(body, "assetId", 36)) : null;
    const changeType = body?.changeType
      ? oneOf(body, "changeType", TYPES)
      : null;
    const risk = body?.risk ? oneOf(body, "risk", RISKS) : null;
    const windowMinutes = body?.windowMinutes
      ? int(body, "windowMinutes", 5, 4320)
      : null;
    const windowStart = text(body, "windowStart", { optional: true, max: 40 });
    if (windowStart && Number.isNaN(Date.parse(windowStart)))
      throw new BadRequestException("windowStart must be a date and time.");
    const approverId = text(body, "approverId", { optional: true, max: 36 });
    const built =
      assetKind && assetId
        ? await buildReport(
            assetKind,
            assetId,
            issueId ? uuid(issueId) : null,
            windowMinutes,
          )
        : null;
    const title =
      text(body, "title", { optional: true, max: 200 }) ??
      (changeType && built ? `${changeType} · ${built.assetName}` : null);
    if (!title)
      throw new BadRequestException(
        "title is required (or choose an asset and a change type).",
      );
    if (!reason && !built) throw new BadRequestException("reason is required.");
    const customerId =
      text(body, "customerId", { optional: true, max: 36 }) ??
      (assetKind === "customer"
        ? assetId
        : assetKind === "connection"
          ? ((
              await one<{ customer_id: string | null }>(
                "SELECT customer_id FROM connections WHERE id = $1",
                [assetId],
              )
            )?.customer_id ?? null)
          : null);
    const row = await one<{ id: string; number: number }>(
      `INSERT INTO change_requests (title, reason, customer_id, issue_id, requested_by, asset_kind, asset_id, asset_name, change_type, risk,
         window_start, window_minutes, approver_id, steps, rollback, report)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16) RETURNING id, number`,
      [
        title,
        reason ?? "See OpsX report",
        customerId ? uuid(customerId) : null,
        issueId ? uuid(issueId) : null,
        req.auth.user.id,
        assetKind,
        assetId,
        built?.assetName ?? null,
        changeType,
        risk,
        windowStart ? new Date(windowStart) : null,
        windowMinutes,
        approverId ? uuid(approverId) : null,
        text(body, "steps", { optional: true, max: 4000 }),
        text(body, "rollback", { optional: true, max: 4000 }),
        built ? JSON.stringify(built.report) : null,
      ],
    );
    await audit(
      req.auth.user,
      "change.requested",
      { type: "change_request", id: row!.id },
      { title, number: row!.number },
      clientIp(req),
    );
    return row;
  }

  @Post(":id/approve")
  @Roles("admin", "soc_lead")
  approve(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    return this.decide(
      id,
      "approved",
      text(body, "note", { optional: true, max: 2000 }),
      req,
    );
  }

  @Post(":id/reject")
  @Roles("admin", "soc_lead")
  reject(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    return this.decide(id, "rejected", reqText(body, "note", 2000), req);
  }

  @Post(":id/request-changes")
  @Roles("admin", "soc_lead")
  requestChanges(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    return this.decide(
      id,
      "changes_requested",
      reqText(body, "note", 2000),
      req,
    );
  }

  // Separation of duties: the requester never decides their own request.
  private async decide(
    id: string,
    to: "approved" | "rejected" | "changes_requested",
    note: string | null,
    req: AuthedRequest,
  ) {
    const result = await tx(async (db) => {
      const r = (
        await db.query<{
          status: string;
          requested_by: string | null;
          number: number;
          title: string;
          asset_kind: string | null;
          asset_id: string | null;
          window_start: Date | null;
          window_minutes: number | null;
        }>(
          "SELECT status, requested_by, number, title, asset_kind, asset_id, window_start, window_minutes FROM change_requests WHERE id = $1 FOR UPDATE",
          [uuid(id)],
        )
      ).rows[0];
      if (!r) throw new NotFoundException();
      if (r.status !== "requested")
        throw new ConflictException("Only a waiting request can be decided.");
      if (r.requested_by === req.auth.user.id)
        throw new ForbiddenException("You cannot decide your own request.");
      let maintenanceId: string | null = null;
      // Approval opens the maintenance window: alerts pause for the asset, evidence keeps being recorded.
      if (to === "approved" && r.asset_kind && r.asset_id && r.window_minutes) {
        const start = r.window_start ?? new Date();
        maintenanceId = (
          await db.query<{ id: string }>(
            `INSERT INTO maintenance_windows (customer_id, connection_id, reason, starts_at, ends_at, created_by)
             VALUES ($1, $2, $3, $4::timestamptz, $4::timestamptz + make_interval(mins => $5::int), $6) RETURNING id`,
            [
              r.asset_kind === "customer" ? r.asset_id : null,
              r.asset_kind === "connection" ? r.asset_id : null,
              `CHG-${String(r.number).padStart(3, "0")} ${r.title}`,
              start,
              r.window_minutes,
              req.auth.user.id,
            ],
          )
        ).rows[0].id;
      }
      await db.query(
        "UPDATE change_requests SET status = $2, decided_by = $3, decided_at = NOW(), decision_note = $4, maintenance_id = COALESCE($5, maintenance_id) WHERE id = $1",
        [id, to, req.auth.user.id, note, maintenanceId],
      );
      return { maintenanceId };
    });
    await audit(
      req.auth.user,
      `change.${to}`,
      { type: "change_request", id },
      { note, maintenance: result.maintenanceId },
      clientIp(req),
    );
    return { ok: true };
  }

  // After "request changes": the requester updates the plan and sends it again.
  @Post(":id/resubmit")
  @Roles("admin", "soc_lead", "engineer")
  async resubmit(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    const r = await one<{ status: string; requested_by: string | null }>(
      "SELECT status, requested_by FROM change_requests WHERE id = $1",
      [uuid(id)],
    );
    if (!r) throw new NotFoundException();
    if (r.status !== "changes_requested")
      throw new ConflictException(
        "Only a request sent back for changes can be resubmitted.",
      );
    if (r.requested_by !== req.auth.user.id)
      throw new ForbiddenException("Only the requester can resubmit.");
    await query(
      `UPDATE change_requests SET status = 'requested', steps = COALESCE($2, steps), rollback = COALESCE($3, rollback),
         decided_by = NULL, decided_at = NULL WHERE id = $1`,
      [
        id,
        text(body, "steps", { optional: true, max: 4000 }),
        text(body, "rollback", { optional: true, max: 4000 }),
      ],
    );
    await audit(
      req.auth.user,
      "change.resubmitted",
      { type: "change_request", id },
      {},
      clientIp(req),
    );
    return { ok: true };
  }

  // OpsX does not carry out the change; the person who did it records what was done. Recovery is then verified.
  @Post(":id/done")
  @Roles("admin", "soc_lead", "engineer")
  async done(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    const note = reqText(body, "note", 2000);
    const r = await one<{ status: string }>(
      "SELECT status FROM change_requests WHERE id = $1",
      [uuid(id)],
    );
    if (!r) throw new NotFoundException();
    if (r.status !== "approved")
      throw new ConflictException(
        "Only an approved request can be marked done.",
      );
    await query(
      "UPDATE change_requests SET status = 'done', done_by = $2, done_at = NOW(), done_note = $3 WHERE id = $1",
      [id, req.auth.user.id, note],
    );
    await audit(
      req.auth.user,
      "change.done",
      { type: "change_request", id },
      { note },
      clientIp(req),
    );
    return { ok: true };
  }
}
