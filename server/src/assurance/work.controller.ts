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
import { one, query } from "../db";
import { AuthedRequest, Roles } from "../auth/guard";
import { req as reqText, text, uuid } from "../validate";
import { judgeRun, RunIssue, SCENARIOS } from "./lab";
import { PLAYBOOKS, runPlaybook } from "./playbooks";

// Playbooks, Change Approval and Lab & Scenarios. All read-only towards customer systems:
// playbooks only read, change requests are a decision record, lab runs are started by hand on the lab.

@Controller()
export class WorkController {
  // --- Playbooks: "When something breaks, what does OpsX check, and what did it find?" ---------

  @Get("playbooks")
  async playbooks() {
    const runs = await query<{
      playbook: string;
      open: number;
      last_run: string | null;
    }>(
      `SELECT investigation->>'playbook' AS playbook,
         count(*) FILTER (WHERE closed_at IS NULL)::int AS open,
         max(investigation->>'ranAt') AS last_run
       FROM issues WHERE investigation IS NOT NULL GROUP BY 1`,
    );
    const recent = await query(
      `SELECT i.id, i.title, i.condition, i.closed_at, c.name AS customer_name, k.name AS connection_name,
         i.investigation->>'playbook' AS playbook, i.investigation->>'conclusion' AS conclusion,
         i.investigation->>'ranAt' AS ran_at
       FROM issues i LEFT JOIN customers c ON c.id = i.customer_id LEFT JOIN connections k ON k.id = i.connection_id
       WHERE i.investigation IS NOT NULL ORDER BY i.investigation->>'ranAt' DESC LIMIT 20`,
    );
    return { playbooks: PLAYBOOKS, runs, recent };
  }

  @Post("issues/:id/investigate")
  @Roles("admin", "soc_lead", "engineer")
  async investigate(@Param("id") id: string, @Req() req: AuthedRequest) {
    const issue = await one("SELECT id FROM issues WHERE id = $1", [uuid(id)]);
    if (!issue) throw new NotFoundException();
    const result = await runPlaybook(id);
    if (!result)
      throw new BadRequestException("No playbook covers this issue.");
    await audit(
      req.auth.user,
      "issue.investigated",
      { type: "issue", id },
      { playbook: result.playbook },
      clientIp(req),
    );
    return result;
  }

  // --- Change Approval: "What is waiting for a decision, and who decided what?" ----------------

  @Get("changes")
  async changes() {
    const baseline = await query(
      `SELECT b.id, b.customer_id, c.name AS customer_name, b.kind, b.subject, b.expected_value::float8 AS value, b.unit,
         b.provenance_note, b.created_at,
         (SELECT a.expected_value::float8 FROM baseline_items a
           WHERE a.customer_id = b.customer_id AND a.kind = b.kind AND a.subject = b.subject AND a.status = 'approved') AS approved_value
       FROM baseline_items b JOIN customers c ON c.id = b.customer_id
       WHERE b.status = 'proposed' ORDER BY lower(c.name), b.kind, b.subject`,
    );
    const requests = await query(
      `SELECT r.*, c.name AS customer_name, i.title AS issue_title,
         ru.name AS requested_by_name, du.name AS decided_by_name, xu.name AS done_by_name
       FROM change_requests r LEFT JOIN customers c ON c.id = r.customer_id LEFT JOIN issues i ON i.id = r.issue_id
       LEFT JOIN users ru ON ru.id = r.requested_by LEFT JOIN users du ON du.id = r.decided_by
       LEFT JOIN users xu ON xu.id = r.done_by
       ORDER BY array_position(ARRAY['requested','approved','done','rejected']::text[], r.status::text), r.requested_at DESC
       LIMIT 200`,
    );
    const decisions = await query(
      `SELECT at, actor_label, action, detail FROM audit_log
       WHERE action IN ('baseline.approved', 'baseline.ignored', 'baseline.manual')
       ORDER BY at DESC LIMIT 30`,
    );
    return { baseline, requests, decisions };
  }

  @Post("changes")
  @Roles("admin", "soc_lead", "engineer")
  async request(
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    const title = reqText(body, "title", 200);
    const reason = reqText(body, "reason", 2000);
    const customerId = text(body, "customerId", { optional: true, max: 36 });
    const issueId = text(body, "issueId", { optional: true, max: 36 });
    const row = await one<{ id: string }>(
      `INSERT INTO change_requests (title, reason, customer_id, issue_id, requested_by)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [
        title,
        reason,
        customerId ? uuid(customerId) : null,
        issueId ? uuid(issueId) : null,
        req.auth.user.id,
      ],
    );
    await audit(
      req.auth.user,
      "change.requested",
      { type: "change_request", id: row!.id },
      { title },
      clientIp(req),
    );
    return row;
  }

  @Post("changes/:id/approve")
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

  @Post("changes/:id/reject")
  @Roles("admin", "soc_lead")
  reject(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    return this.decide(id, "rejected", reqText(body, "note", 2000), req);
  }

  // Separation of duties: the person who asked cannot approve their own request.
  private async decide(
    id: string,
    to: "approved" | "rejected",
    note: string | null,
    req: AuthedRequest,
  ) {
    const r = await one<{ status: string; requested_by: string | null }>(
      "SELECT status, requested_by FROM change_requests WHERE id = $1",
      [uuid(id)],
    );
    if (!r) throw new NotFoundException();
    if (r.status !== "requested")
      throw new ConflictException("Only a waiting request can be decided.");
    if (r.requested_by === req.auth.user.id)
      throw new ForbiddenException("You cannot decide your own request.");
    await query(
      "UPDATE change_requests SET status = $2, decided_by = $3, decided_at = NOW(), decision_note = $4 WHERE id = $1",
      [id, to, req.auth.user.id, note],
    );
    await audit(
      req.auth.user,
      `change.${to}`,
      { type: "change_request", id },
      { note },
      clientIp(req),
    );
    return { ok: true };
  }

  // OpsX does not carry out the change; a person records that it was done and how.
  @Post("changes/:id/done")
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

  // --- Lab & Scenarios: "Does OpsX catch what it should?" ---------------------------------------

  @Get("lab")
  async lab() {
    const runs = await query<{
      id: string;
      scenario: string;
      customer_id: string | null;
      customer_name: string | null;
      note: string | null;
      started_by_name: string | null;
      started_at: Date;
      finished_at: Date | null;
    }>(
      `SELECT r.id, r.scenario, r.customer_id, c.name AS customer_name, r.note, u.name AS started_by_name,
         r.started_at, r.finished_at
       FROM lab_runs r LEFT JOIN customers c ON c.id = r.customer_id LEFT JOIN users u ON u.id = r.started_by
       ORDER BY r.started_at DESC LIMIT 50`,
    );
    const now = new Date();
    const judged = [];
    for (const r of runs) {
      const s = SCENARIOS[r.scenario];
      if (!s) continue;
      const issues = await query<RunIssue>(
        `SELECT i.id, i.title, i.condition::text AS condition, i.evidence::text AS evidence, b.kind,
           (i.baseline_item_id IS NULL AND i.connection_id IS NOT NULL) AS health, i.opened_at
         FROM issues i LEFT JOIN baseline_items b ON b.id = i.baseline_item_id
         WHERE (i.closed_at IS NULL OR i.closed_at >= $1) AND i.opened_at <= COALESCE($2, NOW())
           AND ($3::uuid IS NULL OR i.customer_id = $3 OR i.customer_id IS NULL)`,
        [r.started_at, r.finished_at, r.customer_id],
      );
      judged.push({ ...r, judgement: judgeRun(s, r, issues, now) });
    }
    return { scenarios: SCENARIOS, runs: judged };
  }

  @Post("lab/runs")
  @Roles("admin", "soc_lead", "engineer")
  async start(
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    const scenario = reqText(body, "scenario", 60);
    if (!SCENARIOS[scenario])
      throw new BadRequestException("Unknown scenario.");
    const customerId = text(body, "customerId", { optional: true, max: 36 });
    const row = await one<{ id: string }>(
      "INSERT INTO lab_runs (scenario, customer_id, note, started_by) VALUES ($1, $2, $3, $4) RETURNING id",
      [
        scenario,
        customerId ? uuid(customerId) : null,
        text(body, "note", { optional: true, max: 500 }),
        req.auth.user.id,
      ],
    );
    await audit(
      req.auth.user,
      "lab.started",
      { type: "lab_run", id: row!.id },
      { scenario },
      clientIp(req),
    );
    return row;
  }

  @Post("lab/runs/:id/finish")
  @Roles("admin", "soc_lead", "engineer")
  async finish(@Param("id") id: string, @Req() req: AuthedRequest) {
    const r = await one<{ id: string }>(
      "UPDATE lab_runs SET finished_at = NOW() WHERE id = $1 AND finished_at IS NULL RETURNING id",
      [uuid(id)],
    );
    if (!r) throw new ConflictException("Run not found or already finished.");
    await audit(
      req.auth.user,
      "lab.finished",
      { type: "lab_run", id },
      {},
      clientIp(req),
    );
    return { ok: true };
  }
}
