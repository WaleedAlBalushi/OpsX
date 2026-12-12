import {
  BadRequestException,
  Body,
  Controller,
  Delete,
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
import { oneOf, req as reqText, text, uuid } from "../validate";
import { findRule, parsePattern } from "./commands";
import { approvedRules } from "./run";
import { setPolicy } from "../workflows/approvals.controller";

// Allowed commands (Workflow Studio U4). Anyone who builds workflows proposes a rule; a SOC lead or admin who did not
// write it approves it (decision 2026-11-08). Only approved rules let a command run. Every change is audited.

const ENGINEER = ["admin", "soc_lead", "engineer"] as const;
const LEAD = ["admin", "soc_lead"] as const;
type B = Record<string, unknown>;

@Controller("command-rules")
export class CommandRulesController {
  // The allow-list of diagnostic commands with their state.
  @Get()
  async list() {
    return query(
      `SELECT r.id, r.name, r.pattern, r.description, r.os, r.status, r.min_role, r.needs_approval, r.created_at, r.approved_at,
         r.created_by, cu.name AS created_by_name, au.name AS approved_by_name
       FROM command_rules r LEFT JOIN users cu ON cu.id = r.created_by LEFT JOIN users au ON au.id = r.approved_by
       ORDER BY r.status = 'approved' DESC, r.status = 'draft' DESC, lower(r.name)`,
    );
  }

  // Which approved rule a command matches, or why none does (the editor's "Try a command").
  @Post("try")
  async try(@Body() body: B) {
    const command = reqText(body, "command", 1000);
    const os = oneOf(body, "os", ["linux", "windows"] as const, "linux");
    const m = findRule(command, await approvedRules(), os);
    return m.ok
      ? { ok: true, rule: m.rule, argv: m.argv, params: m.params }
      : { ok: false, why: m.why };
  }

  // Propose a command pattern for the allow-list; another person approves it.
  @Post()
  @Roles(...ENGINEER)
  async create(@Body() body: B, @Req() req: AuthedRequest) {
    const pattern = reqText(body, "pattern", 1000).replace(/ +/g, " ");
    const p = parsePattern(pattern);
    if ("problem" in p) throw new BadRequestException(p.problem);
    const os = oneOf(body, "os", ["linux", "windows"] as const, "linux");
    try {
      const row = await one<{ id: string }>(
        `INSERT INTO command_rules (name, pattern, description, os, created_by) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [
          reqText(body, "name", 120),
          pattern,
          text(body, "description", { optional: true, max: 1000 }) ?? "",
          os,
          req.auth.user.id,
        ],
      );
      await audit(
        req.auth.user,
        "command_rule.proposed",
        { type: "command_rule", id: row!.id },
        { pattern, os },
        clientIp(req),
      );
      return row;
    } catch (e) {
      if ((e as { code?: string }).code === "23505")
        throw new BadRequestException("This pattern already exists.");
      throw e;
    }
  }

  // Approve a proposed command pattern. Nobody approves their own.
  @Post(":id/approve")
  @Roles(...LEAD)
  async approve(@Param("id") id: string, @Req() req: AuthedRequest) {
    const r = await one<{
      created_by: string | null;
      status: string;
      pattern: string;
    }>("SELECT created_by, status, pattern FROM command_rules WHERE id = $1", [
      uuid(id),
    ]);
    if (!r) throw new NotFoundException();
    if (r.created_by === req.auth.user.id)
      throw new ForbiddenException(
        "The author of a rule can't approve it; another SOC lead or admin does.",
      );
    if (r.status === "approved") return { ok: true };
    await query(
      "UPDATE command_rules SET status = 'approved', approved_by = $2, approved_at = NOW(), updated_at = NOW() WHERE id = $1",
      [id, req.auth.user.id],
    );
    await audit(
      req.auth.user,
      "command_rule.approved",
      { type: "command_rule", id },
      { pattern: r.pattern },
      clientIp(req),
    );
    return { ok: true };
  }

  // Set who may run a command pattern and whether each run needs an approval.
  @Post(":id/policy")
  @Roles(...LEAD)
  policy(@Param("id") id: string, @Body() body: B, @Req() req: AuthedRequest) {
    return setPolicy("command_rules", id, body, req);
  }

  // Switch off a command pattern.
  @Post(":id/disable")
  @Roles(...LEAD)
  async disable(@Param("id") id: string, @Req() req: AuthedRequest) {
    const r = await one<{ pattern: string }>(
      "UPDATE command_rules SET status = 'disabled', updated_at = NOW() WHERE id = $1 RETURNING pattern",
      [uuid(id)],
    );
    if (!r) throw new NotFoundException();
    await audit(
      req.auth.user,
      "command_rule.disabled",
      { type: "command_rule", id },
      { pattern: r.pattern },
      clientIp(req),
    );
    return { ok: true };
  }

  // Only a draft can be deleted; an approved rule is disabled instead, so the record of what was allowed stays.
  @Delete(":id")
  @Roles(...ENGINEER)
  async remove(@Param("id") id: string, @Req() req: AuthedRequest) {
    const r = await one<{ pattern: string }>(
      "DELETE FROM command_rules WHERE id = $1 AND status = 'draft' RETURNING pattern",
      [uuid(id)],
    );
    if (!r)
      throw new BadRequestException(
        "Only a draft can be deleted; disable an approved rule instead.",
      );
    await audit(
      req.auth.user,
      "command_rule.deleted",
      { type: "command_rule", id },
      { pattern: r.pattern },
      clientIp(req),
    );
    return { ok: true };
  }
}
