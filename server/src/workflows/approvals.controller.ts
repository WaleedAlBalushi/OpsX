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
import { one, query } from "../db";
import { AuthedRequest, Roles } from "../auth/guard";
import { oneOf, text, uuid } from "../validate";
import { requeueDecided } from "./approvals";

// Approvals and the execution log (Workflow Studio U7). A SOC lead or admin who didn't start the run decides; the
// run resumes when nothing of it is pending any more. Every decision is audited.

const LEAD = ["admin", "soc_lead"] as const;

@Controller("workflow-approvals")
export class WorkflowApprovalsController {
  // Approvals that workflows wait for, and the decided ones.
  @Get()
  async list(@Query("status") status?: string) {
    const st = ["pending", "approved", "rejected", "expired"].includes(
      status ?? "",
    )
      ? status
      : null;
    return query(
      `SELECT a.id, a.run_id, r.number AS run_number, r.mode, w.id AS workflow_id, w.name AS workflow_name, a.node_id,
         a.target_key, a.item_key, s.item_label, a.reason, a.request, a.status, a.note, a.created_at, a.expires_at, a.decided_at,
         a.requested_by, ru.name AS requested_by_name, du.name AS decided_by_name
       FROM workflow_approvals a JOIN workflow_runs r ON r.id = a.run_id JOIN workflows w ON w.id = r.workflow_id
       LEFT JOIN workflow_steps s ON s.run_id = a.run_id AND s.node_id = a.node_id AND s.target_key = a.target_key AND s.item_key = a.item_key
       LEFT JOIN users ru ON ru.id = a.requested_by LEFT JOIN users du ON du.id = a.decided_by
       WHERE ($1::text IS NULL OR a.status = $1) ORDER BY a.status = 'pending' DESC, a.created_at DESC LIMIT 300`,
      [st],
    );
  }

  // Approve or reject a waiting workflow step. Nobody approves a run they started.
  @Post(":id/decide")
  @Roles(...LEAD)
  async decide(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    const decision = oneOf(body, "decision", ["approve", "reject"] as const);
    const note = text(body, "note", { optional: true, max: 1000 }) ?? "";
    if (decision === "reject" && !note)
      throw new BadRequestException("Say why you reject it (note).");
    const a = await one<{
      run_id: string;
      requested_by: string | null;
      status: string;
      reason: string;
    }>(
      "SELECT run_id, requested_by, status, reason FROM workflow_approvals WHERE id = $1",
      [uuid(id)],
    );
    if (!a) throw new NotFoundException();
    if (a.status !== "pending")
      throw new BadRequestException(`Already ${a.status}.`);
    if (a.requested_by === req.auth.user.id)
      throw new ForbiddenException(
        "You started this run; another SOC lead or admin decides.",
      );
    await query(
      "UPDATE workflow_approvals SET status = $2, decided_by = $3, decided_at = NOW(), note = $4 WHERE id = $1 AND status = 'pending'",
      [
        id,
        decision === "approve" ? "approved" : "rejected",
        req.auth.user.id,
        note,
      ],
    );
    await audit(
      req.auth.user,
      `workflow_approval.${decision === "approve" ? "approved" : "rejected"}`,
      { type: "workflow_approval", id },
      { run: a.run_id, reason: a.reason, note },
      clientIp(req),
    );
    const resumed = await requeueDecided([a.run_id]);
    return { ok: true, resumed: resumed > 0 };
  }

  // Every pending request of one run at once (a For each over many servers asks once per server).
  @Post("run/:runId/decide")
  @Roles(...LEAD)
  async decideRun(
    @Param("runId") runId: string,
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    const decision = oneOf(body, "decision", ["approve", "reject"] as const);
    const note = text(body, "note", { optional: true, max: 1000 }) ?? "";
    if (decision === "reject" && !note)
      throw new BadRequestException("Say why you reject it (note).");
    const run = await one<{ started_by: string | null }>(
      "SELECT started_by FROM workflow_runs WHERE id = $1",
      [uuid(runId)],
    );
    if (!run) throw new NotFoundException();
    if (run.started_by === req.auth.user.id)
      throw new ForbiddenException(
        "You started this run; another SOC lead or admin decides.",
      );
    const r = await query<{ id: string }>(
      "UPDATE workflow_approvals SET status = $2, decided_by = $3, decided_at = NOW(), note = $4 WHERE run_id = $1 AND status = 'pending' RETURNING id",
      [
        runId,
        decision === "approve" ? "approved" : "rejected",
        req.auth.user.id,
        note,
      ],
    );
    await audit(
      req.auth.user,
      `workflow_approval.run_${decision === "approve" ? "approved" : "rejected"}`,
      { type: "workflow_run", id: runId },
      { count: r.length, note },
      clientIp(req),
    );
    const resumed = await requeueDecided([runId]);
    return { ok: true, decided: r.length, resumed: resumed > 0 };
  }
}

// What workflows did outside OpsX: every remote command and API call, with the run, workflow and who started it.
@Controller("workflow-activity")
export class WorkflowActivityController {
  // Workflow runs, newest first.
  @Get()
  @Roles(...LEAD, "engineer")
  async list(@Query("kind") kind?: string, @Query("days") days?: string) {
    const actions =
      kind === "command"
        ? ["exec.command"]
        : kind === "http"
          ? ["http.request"]
          : ["exec.command", "http.request"];
    const d = Math.min(90, Math.max(1, Number(days) || 7));
    return query(
      `SELECT l.id, l.at, l.action, l.detail, l.target_id, w.name AS workflow_name, r.number AS run_number, r.mode, u.name AS started_by_name
       FROM audit_log l
       LEFT JOIN workflow_runs r ON r.id::text = l.detail->>'run'
       LEFT JOIN workflows w ON w.id = r.workflow_id
       LEFT JOIN users u ON u.id = r.started_by
       WHERE l.action = ANY($1) AND l.at > NOW() - make_interval(days => $2)
       ORDER BY l.at DESC LIMIT 500`,
      [actions, d],
    );
  }
}

const ROLE_OPTIONS = ["engineer", "soc_lead", "admin"] as const;

// Policy of an allowed command or an integration package: lowest role of the run's starter, approval for each use.
export async function setPolicy(
  table: "command_rules" | "integration_packages",
  id: string,
  body: Record<string, unknown>,
  req: AuthedRequest,
) {
  const minRole = oneOf(body, "minRole", ROLE_OPTIONS);
  const needsApproval = body?.needsApproval === true;
  const r = await one(
    `UPDATE ${table} SET min_role = $2, needs_approval = $3 WHERE id = $1 RETURNING id`,
    [uuid(id), minRole, needsApproval],
  );
  if (!r) throw new NotFoundException();
  await audit(
    req.auth.user,
    `${table === "command_rules" ? "command_rule" : "integration_package"}.policy`,
    { type: table, id },
    { minRole, needsApproval },
    clientIp(req),
  );
  return { ok: true };
}
