import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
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
import { judgeRun, reactions, RunIssue, SCENARIOS } from "./lab";
import { PLAYBOOKS, STEP_LIBRARY, runPlaybook } from "./playbooks";

// Playbooks, Change Approval and Lab & Scenarios. All read-only towards customer systems:
// playbooks only read, change requests are a decision record, lab runs are started by hand on the lab.

@Controller()
export class WorkController {
  // --- Playbooks: "When something breaks, what does OpsX check, and what did it find?" ---------

  // The automatic investigations, their steps and recent results.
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
      `SELECT i.id, i.title, i.condition, i.closed_at, i.customer_id, c.name AS customer_name, k.name AS connection_name,
         i.investigation->>'playbook' AS playbook, i.investigation->>'conclusion' AS conclusion,
         i.investigation->>'ranAt' AS ran_at
       FROM issues i LEFT JOIN customers c ON c.id = i.customer_id LEFT JOIN connections k ON k.id = i.connection_id
       WHERE i.investigation IS NOT NULL ORDER BY i.investigation->>'ranAt' DESC LIMIT 20`,
    );
    // Test cases: issues this playbook ran on (open first) — a dry run replays the playbook on one of them.
    const cases = await query<{
      id: string;
      title: string;
      playbook: string;
      customer_id: string | null;
      customer_name: string | null;
      closed_at: string | null;
    }>(
      `SELECT DISTINCT ON (i.investigation->>'playbook') i.id, i.title, i.investigation->>'playbook' AS playbook,
         i.customer_id, c.name AS customer_name, i.closed_at
       FROM issues i LEFT JOIN customers c ON c.id = i.customer_id
       WHERE i.investigation IS NOT NULL AND (i.closed_at IS NULL OR i.closed_at > NOW() - interval '7 days')
       ORDER BY i.investigation->>'playbook', (i.closed_at IS NULL) DESC, i.opened_at DESC`,
    );
    const total = await query<{ playbook: string; n: number }>(
      "SELECT investigation->>'playbook' AS playbook, count(*)::int AS n FROM issues WHERE investigation IS NOT NULL GROUP BY 1",
    );
    return {
      playbooks: PLAYBOOKS,
      library: STEP_LIBRARY,
      runs,
      recent,
      cases,
      total,
    };
  }

  // Dry run: replay a playbook on a real issue now and show every step's result, without saving it.
  @Post("playbooks/:id/dry-run")
  @Roles("admin", "soc_lead", "engineer")
  async dryRun(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    if (!(id in PLAYBOOKS)) throw new NotFoundException();
    const issueId = text(body, "issueId", { optional: true, max: 36 });
    const target = issueId
      ? await one<{ id: string }>("SELECT id FROM issues WHERE id = $1", [
          uuid(issueId),
        ])
      : await one<{ id: string }>(
          `SELECT id FROM issues WHERE investigation->>'playbook' = $1
           ORDER BY (closed_at IS NULL) DESC, opened_at DESC LIMIT 1`,
          [id],
        );
    if (!target)
      throw new BadRequestException("No issue to test this playbook on yet.");
    const result = await runPlaybook(target.id, false);
    if (!result || result.playbook !== id)
      throw new BadRequestException(
        "That issue is handled by a different playbook.",
      );
    await audit(
      req.auth.user,
      "playbook.dry_run",
      { type: "issue", id: target.id },
      { playbook: id },
      clientIp(req),
    );
    return { issueId: target.id, result };
  }

  // Run the matching playbook on an alarm again, now.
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

  // --- Lab & Scenarios: "Does OpsX catch what it should?" ---------------------------------------

  // The lab scenarios and their runs with what OpsX did.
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
        `SELECT i.id, i.title, i.condition::text AS condition, i.evidence::text AS evidence, b.kind, b.subject, i.explanation,
           (i.baseline_item_id IS NULL AND i.connection_id IS NOT NULL AND i.key NOT LIKE 'scheduler:%') AS health,
           i.key LIKE 'scheduler:%' AS scheduler, i.opened_at, i.closed_at,
           i.investigation->>'playbook' AS playbook, i.investigation->>'conclusion' AS conclusion,
           i.situation_id, s.root_issue_id = i.id AS is_root, s.root_level
         FROM issues i LEFT JOIN baseline_items b ON b.id = i.baseline_item_id
         LEFT JOIN situations s ON s.id = i.situation_id
         WHERE (i.closed_at IS NULL OR i.closed_at >= $1) AND i.opened_at <= COALESCE($2, NOW())
           AND ($3::uuid IS NULL OR i.customer_id = $3 OR i.customer_id IS NULL)`,
        [r.started_at, r.finished_at, r.customer_id],
      );
      const judgement = judgeRun(s, r, issues, now);
      const during = issues.filter(
        (i) =>
          i.opened_at >= r.started_at &&
          (!r.finished_at || i.opened_at <= r.finished_at),
      );
      judged.push({
        ...r,
        judgement,
        reactions: reactions(r.scenario, judgement, during),
      });
    }
    // The checklist each scenario is tested against, before any run.
    const expected = Object.fromEntries(
      Object.keys(SCENARIOS).map((k) => [
        k,
        reactions(k, { state: "waiting", violations: [] }, []).map(
          (r) => r.text,
        ),
      ]),
    );
    return { scenarios: SCENARIOS, expected, runs: judged };
  }

  // Record that a lab scenario starts now. OpsX changes nothing; a person causes the failure by hand.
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

  // End a lab run and judge whether OpsX caught the failure in time.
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
