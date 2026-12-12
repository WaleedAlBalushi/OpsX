import { BadRequestException, Body, Controller, Get, NotFoundException, Param, Post, Query, Req, Res } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import type { Response } from "express";
import { audit, clientIp } from "../audit";
import { Roles, type AuthedRequest } from "../auth/guard";
import { one, query } from "../db";
import { text, uuid } from "../validate";
import { REGION } from "./types";
import { STACK_NAME } from "./actions-stack";
import {
  MAX_TEMPLATE_BYTES,
  buildTemplate,
  diffTemplates,
  type Row,
} from "./templates";
import { PROVIDERS, assess, clonePlan, type CloneStep, type Provider } from "./planning";

// Templates & Migration and Backup & Recovery (Cloud Operations Phases 3–5). Everything here reads or plans; every
// step that changes AWS is an operation (/api/aws/operations) with its own preview, policy, approval and audit.

type B = Record<string, unknown> | undefined;

async function scopeRows(accountRef: string, vpcId: string) {
  return query<Row & { region: string }>(
    `SELECT type, resource_id, name, state, tags, config, region FROM aws_resources
     WHERE account_id = $1 AND gone_at IS NULL AND (resource_id = $2 OR config->>'vpcId' = $2 OR (type = 'internet_gateway' AND config->'vpcs' ? $2))`,
    [accountRef, vpcId],
  );
}

const TEMPLATE_LIST = `SELECT DISTINCT ON (t.id) t.id, t.version, t.name, t.note, t.region, t.vpc_id, t.account_ref, a.account_id AS aws_account,
  t.created_at, u.name AS created_by, jsonb_array_length(t.manual) AS manual_items, jsonb_array_length(t.resources) AS resources,
  length(t.body::text) AS bytes
  FROM infra_templates t LEFT JOIN aws_accounts a ON a.id = t.account_ref LEFT JOIN users u ON u.id = t.created_by`;

@Controller("aws/templates")
@Roles("engineer", "soc_lead", "admin")
export class TemplatesController {
  // The infrastructure templates made from discovered VPCs.
  @Get()
  list() {
    return query(`${TEMPLATE_LIST} ORDER BY t.id, t.version DESC`);
  }

  // The discovered VPCs a template can be made from.
  @Get("vpcs")
  vpcs(@Query("accountRef") accountRef: string) {
    return query(
      `SELECT v.resource_id AS id, v.name, v.region, v.config->>'cidr' AS cidr,
         (SELECT count(*)::int FROM aws_resources x WHERE x.account_id = v.account_id AND x.gone_at IS NULL AND x.config->>'vpcId' = v.resource_id) AS resources
       FROM aws_resources v WHERE v.account_id = $1 AND v.type = 'vpc' AND v.gone_at IS NULL ORDER BY v.region, v.name`,
      [uuid(accountRef ?? "")],
    );
  }

  // Generate a template (or its next version) from what OpsX discovered now.
  @Post()
  async create(@Body() b: B, @Req() req: AuthedRequest) {
    const accountRef = uuid(String(b?.accountRef ?? ""));
    const vpcId = text(b, "vpcId", { max: 32 })!;
    if (!/^vpc-[0-9a-f]{8,17}$/.test(vpcId))
      throw new BadRequestException(
        "Give a VPC ID like vpc-0123456789abcdef0.",
      );
    const name = text(b, "name", { max: 120 })!;
    const note = text(b, "note", { optional: true, max: 1000 });
    const prior = b?.templateId ? uuid(String(b.templateId)) : null;
    const rows = await scopeRows(accountRef, vpcId);
    const vpc = rows.find((r) => r.type === "vpc");
    if (!vpc)
      throw new BadRequestException(
        "OpsX hasn't discovered that VPC in this account.",
      );
    const t = buildTemplate(vpcId, rows, vpc.region);
    if (t.bytes > MAX_TEMPLATE_BYTES)
      throw new BadRequestException(
        `The template is ${t.bytes} bytes, over CloudFormation's ${MAX_TEMPLATE_BYTES}-byte inline limit. Split the VPC's resources.`,
      );
    const id = prior ?? randomUUID();
    const version = prior
      ? ((
          await one<{ v: number }>(
            "SELECT max(version) AS v FROM infra_templates WHERE id = $1",
            [prior],
          )
        )?.v ?? 0) + 1
      : 1;
    if (prior && version === 1) throw new NotFoundException();
    await query(
      `INSERT INTO infra_templates (id, version, name, note, account_ref, region, vpc_id, body, parameters, manual, resources, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [
        id,
        version,
        name,
        note,
        accountRef,
        vpc.region,
        vpcId,
        JSON.stringify(t.body),
        JSON.stringify(t.parameters),
        JSON.stringify(t.manual),
        JSON.stringify(t.resources),
        req.auth.user.id,
      ],
    );
    await audit(
      req.auth.user,
      "template.created",
      { type: "infra_template", id },
      {
        version,
        name,
        vpcId,
        resources: t.resources.length,
        manual: t.manual.length,
      },
      clientIp(req),
    );
    return {
      id,
      version,
      manual: t.manual,
      resources: t.resources.length,
      bytes: t.bytes,
    };
  }

  // The current values a template's parameters need in a Region.
  @Get("resolve")
  async resolve(
    @Query("accountRef") accountRef: string,
    @Query("type") type: string,
    @Query("resourceId") rid: string,
  ) {
    const r = await one<{ id: string }>(
      "SELECT id FROM aws_resources WHERE account_id = $1 AND type = $2 AND resource_id = $3 AND gone_at IS NULL LIMIT 1",
      [
        uuid(accountRef ?? ""),
        String(type ?? "").slice(0, 64),
        String(rid ?? "").slice(0, 128),
      ],
    );
    return { row: r?.id ?? null };
  }

  // How each resource type could move to another Region or provider. An assessment, not a migration.
  @Get("portability")
  async portability(
    @Query("accountRef") accountRef: string,
    @Query("vpcId") vpcId: string,
    @Query("to") to: string,
  ) {
    if (!PROVIDERS.includes(to as Provider))
      throw new BadRequestException(
        `Destination is one of ${PROVIDERS.join(", ")}.`,
      );
    const rows = await scopeRows(uuid(accountRef ?? ""), String(vpcId ?? ""));
    if (!rows.length) throw new NotFoundException();
    const items = assess(rows, to as Provider);
    const count = (a: string) => items.filter((x) => x.automation === a).length;
    return {
      to,
      items,
      summary: {
        automated: count("automated"),
        partial: count("partial"),
        manual: count("manual"),
      },
      note:
        to === "aws_region"
          ? "OpsX runs these steps as operations (image, copy, template)."
          : "OpsX prepares and checks the AWS side only. The move itself uses the destination provider's migration service; no one-click migration across providers exists.",
    };
  }

  // ---- Clone plans ----

  // The plans to copy an environment to another Region or account.
  @Get("clone-plans")
  clonePlans() {
    return query(
      `SELECT c.id, c.name, c.template_id, c.template_version, c.target_region, c.stack_name, a.account_id AS target_account,
         c.created_at, jsonb_array_length(c.steps) AS steps,
         (SELECT count(*)::int FROM jsonb_array_elements(c.steps) s JOIN operations o ON o.id::text = s->>'operation_id' WHERE o.status = 'succeeded') AS done
       FROM clone_plans c JOIN aws_accounts a ON a.id = c.target_account_ref ORDER BY c.created_at DESC`,
    );
  }

  // Make a clone plan: operations, checks and manual steps in order.
  @Post("clone-plans")
  async createClonePlan(@Body() b: B, @Req() req: AuthedRequest) {
    const templateId = uuid(String(b?.templateId ?? ""));
    const version = Number(b?.version);
    const target = uuid(String(b?.targetAccountRef ?? ""));
    const region = String(b?.targetRegion ?? "");
    const stack = String(b?.stackName ?? "");
    const name = text(b, "name", { max: 120 })!;
    if (!REGION.test(region))
      throw new BadRequestException("Give a Region like eu-west-1.");
    if (!STACK_NAME.test(stack))
      throw new BadRequestException(
        "Stack names start with opsx- (letters, digits, -).",
      );
    const t = await one<{
      region: string;
      source: string | null;
      resources: Array<{ type: string; id: string; logical: string }>;
      manual: Array<{ resource: string; why: string }>;
    }>(
      `SELECT t.region, a.account_id AS source, t.resources, t.manual FROM infra_templates t LEFT JOIN aws_accounts a ON a.id = t.account_ref WHERE t.id = $1 AND t.version = $2`,
      [templateId, version],
    );
    if (!t) throw new NotFoundException();
    const tgt = await one<{ account_id: string | null }>(
      "SELECT account_id FROM aws_accounts WHERE id = $1",
      [target],
    );
    if (!tgt?.account_id || !t.source)
      throw new BadRequestException(
        "Both accounts need their account ID (run the Connection Doctor).",
      );
    const names = await query<{ resource_id: string; name: string | null }>(
      "SELECT resource_id, name FROM aws_resources WHERE type = 'ec2_instance' AND resource_id = ANY($1)",
      [t.resources.filter((r) => r.type === "ec2_instance").map((r) => r.id)],
    );
    const steps = clonePlan({
      instances: t.resources
        .filter((r) => r.type === "ec2_instance")
        .map((r) => ({
          id: r.id,
          logical: r.logical,
          name: names.find((n) => n.resource_id === r.id)?.name ?? null,
        })),
      sourceAccount: t.source,
      sourceRegion: t.region,
      targetAccount: tgt.account_id,
      targetRegion: region,
      stackName: stack,
      manual: t.manual,
    });
    const row = await one<{ id: string }>(
      `INSERT INTO clone_plans (name, template_id, template_version, target_account_ref, target_region, stack_name, steps, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
      [
        name,
        templateId,
        version,
        target,
        region,
        stack,
        JSON.stringify(steps),
        req.auth.user.id,
      ],
    );
    await audit(
      req.auth.user,
      "clone_plan.created",
      { type: "clone_plan", id: row!.id },
      { templateId, version, target, region, stack },
      clientIp(req),
    );
    return row;
  }

  // One clone plan with the state of each step.
  @Get("clone-plans/:id")
  async clonePlanDetail(@Param("id") id: string) {
    const c = await one<{
      steps: CloneStep[];
      template_id: string;
      template_version: number;
      target_account_ref: string;
      account_ref: string | null;
      region: string;
    }>(
      `SELECT c.*, a.account_id AS target_account, t.account_ref, t.region, t.parameters FROM clone_plans c
       JOIN aws_accounts a ON a.id = c.target_account_ref JOIN infra_templates t ON t.id = c.template_id AND t.version = c.template_version WHERE c.id = $1`,
      [uuid(id)],
    );
    if (!c) throw new NotFoundException();
    const ops = await query<{
      id: string;
      number: number;
      status: string;
      result: Record<string, unknown>;
      error: string | null;
    }>(
      "SELECT id, number, status, result, error FROM operations WHERE id = ANY($1::uuid[])",
      [c.steps.map((s) => s.operation_id).filter(Boolean)],
    );
    return {
      ...c,
      steps: c.steps.map((s) => ({
        ...s,
        operation: ops.find((o) => o.id === s.operation_id) ?? null,
      })),
    };
  }

  // Record which operation carried out a step (the plan never runs anything by itself).
  @Post("clone-plans/:id/steps/:n")
  async linkStep(
    @Param("id") id: string,
    @Param("n") n: string,
    @Body() b: B,
    @Req() req: AuthedRequest,
  ) {
    const opId = uuid(String(b?.operationId ?? ""));
    const c = await one<{ steps: CloneStep[] }>(
      "SELECT steps FROM clone_plans WHERE id = $1",
      [uuid(id)],
    );
    const step = c?.steps.find((s) => s.n === Number(n));
    if (!c || !step) throw new NotFoundException();
    const op = await one<{ action: string }>(
      "SELECT action FROM operations WHERE id = $1",
      [opId],
    );
    if (!op || op.action !== step.action)
      throw new BadRequestException("That operation isn't this step's action.");
    await query(
      "UPDATE clone_plans SET steps = jsonb_set(steps, $2::text[], to_jsonb($3::text)), updated_at = NOW() WHERE id = $1",
      [id, [String(c.steps.indexOf(step)), "operation_id"], opId],
    );
    await audit(
      req.auth.user,
      "clone_plan.step_linked",
      { type: "clone_plan", id },
      { step: step.n, operation: opId },
      clientIp(req),
    );
    return { ok: true };
  }

  // A template version as a CloudFormation file.
  @Get(":id/:version/download")
  async download(
    @Param("id") id: string,
    @Param("version") version: string,
    @Res() res: Response,
  ) {
    const t = await one<{ name: string; body: unknown }>(
      "SELECT name, body FROM infra_templates WHERE id = $1 AND version = $2",
      [uuid(id), Number(version)],
    );
    if (!t) throw new NotFoundException();
    res.setHeader("Content-Type", "application/json");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${t.name.replace(/[^A-Za-z0-9._-]/g, "_")}-v${version}.cfn.json"`,
    );
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.end(JSON.stringify(t.body, null, 2));
  }

  // A template's versions.
  @Get(":id")
  async versions(@Param("id") id: string) {
    const v = await query(
      `SELECT t.version, t.name, t.note, t.created_at, u.name AS created_by, jsonb_array_length(t.resources) AS resources, jsonb_array_length(t.manual) AS manual_items
       FROM infra_templates t LEFT JOIN users u ON u.id = t.created_by WHERE t.id = $1 ORDER BY t.version DESC`,
      [uuid(id)],
    );
    if (!v.length) throw new NotFoundException();
    return v;
  }

  // One version of a template, with what it can't recreate.
  @Get(":id/:version")
  async version(@Param("id") id: string, @Param("version") version: string) {
    const t = await one<{ body: Record<string, unknown> }>(
      `SELECT t.*, a.account_id AS aws_account FROM infra_templates t LEFT JOIN aws_accounts a ON a.id = t.account_ref WHERE t.id = $1 AND t.version = $2`,
      [uuid(id), Number(version)],
    );
    if (!t) throw new NotFoundException();
    const prev = await one<{ body: Record<string, unknown> }>(
      "SELECT body FROM infra_templates WHERE id = $1 AND version = $2",
      [id, Number(version) - 1],
    );
    return { ...t, diff: prev ? diffTemplates(prev.body, t.body) : null };
  }
}
