import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, NotFoundException, Param, Post, Req } from "@nestjs/common";
import { audit, clientIp } from "../audit";
import { checkPassword, LOCKED_TEXT } from "../auth/credentials";
import { allowedCustomers, CustomerScope } from "../auth/customer-scope";
import { Roles, type AuthedRequest } from "../auth/guard";
import { one, query, tx } from "../db";
import { open, seal } from "../security/secretbox";
import { oneOf, req as reqText, uuid } from "../validate";
import { ownRole, planOf } from "./aws-account";
import { connectScript } from "./aws-kit";
import { saveSplunkLink } from "./linux-ssm";
import { ADAPTERS, adapterOf } from "./registry";
import { enrollmentOf, ensureSteps } from "./runner";
import { newLinkKey, readLink } from "./splunk-link";
import { summaryOf, type StepRow } from "./state";
import type { Enrollment } from "./types";

// Connect environment (ADR-0018). Home: /connect. Engineers, SOC leads and admins see progress; admins start, approve
// and answer. A capability that can change something asks for the admin's password, and in production for a second
// person. Nothing here holds AWS administrator rights or a Splunk admin password.

type B = Record<string, unknown> | undefined;
const ENVS = ["production", "staging", "test", "lab"] as const;
const REGION = /^[a-z]{2}(-[a-z]+)+-\d$/;

async function confirm(req: AuthedRequest, b: B, what: string) {
  if (typeof b?.password !== "string" || !b.password) throw new ForbiddenException(`Enter your password to ${what}.`);
  const c = await checkPassword(req.auth.user, b.password);
  if (c.result === "ok") return;
  await audit(req.auth.user, "enrollment.confirm_refused", { type: "user", id: req.auth.user.id }, { what }, clientIp(req));
  throw new ForbiddenException(c.result === "locked" ? LOCKED_TEXT : "That password is wrong.");
}
const sensitive = (provider: string, caps: string[]) => (adapterOf(provider)?.capabilities ?? []).filter((c) => c.sensitive && caps.includes(c.id));

@Controller("enrollments")
@Roles("engineer", "soc_lead", "admin")
export class OnboardingController {
  @Get("catalog")
  @CustomerScope("global")
  catalog() {
    return { adapters: ADAPTERS.map(({ steps: _steps, ...a }) => a) };
  }

  /** Servers of connected AWS accounts that can be enrolled, and whether they already are. */
  @Get("candidates")
  @CustomerScope("filtered")
  async candidates(@Req() req: AuthedRequest) {
    const rows = await query(
      `SELECT p.id AS parent_id, p.name AS account, p.target, r.resource_id AS instance_id, r.name, r.region, r.state, r.config->>'privateIp' AS ip, r.tags->>'opsx-enroll' = 'allowed' AS allowed,
         (SELECT e.id FROM enrollments e WHERE e.provider = 'linux_ssm' AND e.target = 'ec2:' || r.resource_id AND e.state <> 'cancelled') AS enrollment_id,
         (SELECT s.name FROM servers s WHERE s.aws_instance_id = r.resource_id AND s.deleted_at IS NULL LIMIT 1) AS server
       FROM enrollments p JOIN aws_accounts a ON 'aws:' || COALESCE(a.account_id, a.expected_account_id) = p.target
       JOIN aws_resources r ON r.account_id = a.id AND r.type = 'ec2_instance' AND r.gone_at IS NULL
       WHERE p.provider = 'aws_account' AND 'servers' = ANY(p.capabilities) AND p.state <> 'cancelled' AND r.state IN ('running', 'stopped')
         AND r.region IN (SELECT jsonb_array_elements_text(p.input->'regions')) AND ($1::uuid[] IS NULL OR p.customer_id = ANY($1))
       ORDER BY p.name, lower(COALESCE(r.name, r.resource_id)) LIMIT 500`,
      [allowedCustomers(req.auth)],
    );
    return { servers: rows };
  }

  @Get()
  @CustomerScope("filtered")
  async list(@Req() req: AuthedRequest) {
    const rows = await query<Enrollment & { steps: StepRow[] }>(
      `SELECT e.id, e.provider, e.name, e.customer_id, c.name AS customer, e.environment, e.target, e.capabilities, e.state, e.server_id, e.created_at, e.updated_at,
         COALESCE((SELECT json_agg(json_build_object('key', s.key, 'state', s.state, 'title', s.title, 'attempts', s.attempts) ORDER BY s.position) FROM enrollment_steps s WHERE s.enrollment_id = e.id), '[]') AS steps
       FROM enrollments e LEFT JOIN customers c ON c.id = e.customer_id WHERE ($1::uuid[] IS NULL OR e.customer_id = ANY($1)) ORDER BY e.created_at DESC LIMIT 200`,
      [allowedCustomers(req.auth)],
    );
    return { enrollments: rows.map((r) => ({ ...r, summary: summaryOf(r.steps) })) };
  }

  @Get(":id")
  @CustomerScope("filtered")
  async get(@Param("id") id: string, @Req() req: AuthedRequest) {
    const e = await one<Enrollment & { approver: string | null; customer: string | null; creator: string }>(
      `SELECT e.id, e.provider, e.name, e.customer_id, c.name AS customer, e.environment, e.parent_id, e.server_id, e.target, e.capabilities, e.facts, e.state, e.next_run_at, e.created_by, e.created_at,
         e.finished_at, u.name AS creator, a.name AS approver FROM enrollments e LEFT JOIN customers c ON c.id = e.customer_id JOIN users u ON u.id = e.created_by LEFT JOIN users a ON a.id = e.approved_by
       WHERE e.id = $1 AND ($2::uuid[] IS NULL OR e.customer_id = ANY($2))`,
      [uuid(id), allowedCustomers(req.auth)],
    );
    if (!e) throw new NotFoundException();
    const steps = await query<StepRow & { help: unknown }>("SELECT key, stage, title, state, attempts, detail, evidence, help, started_at, finished_at FROM enrollment_steps WHERE enrollment_id = $1 ORDER BY position", [e.id]);
    const admin = req.auth.user.role === "admin";
    return { ...e, summary: summaryOf(steps), steps: steps.map((s) => (admin ? s : { ...s, help: s.help ? { why: "An admin has to do this step." } : null })), capabilitySpecs: adapterOf(e.provider)?.capabilities ?? [] };
  }

  @Post()
  @Roles("admin")
  async create(@Body() b: B, @Req() req: AuthedRequest) {
    const adapter = adapterOf(String(b?.provider ?? ""));
    if (!adapter) throw new BadRequestException("Unknown kind of environment.");
    if (!adapter.available) throw new BadRequestException(`${adapter.label} isn't available yet.`);
    const caps = Array.isArray(b?.capabilities) ? [...new Set(b.capabilities.map(String))] : [];
    if (!caps.length || caps.some((c) => !adapter.capabilities.some((x) => x.id === c))) throw new BadRequestException("Pick at least one of the listed capabilities.");
    const environment = oneOf(b, "environment", ENVS);
    let customer = b?.customerId ? uuid(String(b.customerId)) : null;
    let name = b?.name ? reqText(b, "name", 100) : "";
    let target: string, input: Record<string, unknown>, parent: string | null = null, production = environment === "production";
    if (adapter.id === "aws_account") {
      const account = reqText(b, "account", 12);
      const regions = Array.isArray(b?.regions) ? [...new Set(b.regions.map(String))] : [];
      if (!/^\d{12}$/.test(account)) throw new BadRequestException("The AWS account ID has 12 digits.");
      if (!regions.length || regions.length > 10 || !regions.every((r) => REGION.test(r))) throw new BadRequestException("Give 1 to 10 Regions, such as eu-north-1. The first one is the home Region.");
      if (caps.includes("splunk_control") && !caps.includes("servers")) throw new BadRequestException("Splunk service control needs Server access too.");
      if (!caps.includes("inventory")) throw new BadRequestException("Inventory is needed: OpsX can't work with an account it can't see.");
      target = `aws:${account}`;
      input = { account, regions };
      name ||= `AWS ${account}`;
    } else {
      parent = uuid(String(b?.parentId ?? ""));
      const instanceId = reqText(b, "instanceId", 20);
      const p = await one<{ input: { account: string; regions: string[] }; capabilities: string[]; customer_id: string | null; environment: string; region: string | null; name: string | null }>(
        `SELECT p.input, p.capabilities, p.customer_id, p.environment, r.region, r.name FROM enrollments p LEFT JOIN aws_accounts a ON COALESCE(a.account_id, a.expected_account_id) = p.input->>'account'
         LEFT JOIN aws_resources r ON r.account_id = a.id AND r.type = 'ec2_instance' AND r.resource_id = $2 AND r.gone_at IS NULL
         WHERE p.id = $1 AND p.provider = 'aws_account' AND p.state <> 'cancelled' ORDER BY r.region NULLS LAST LIMIT 1`,
        [parent, instanceId],
      );
      if (!p?.region || !p.capabilities.includes("servers")) throw new BadRequestException("Pick a server of a connected AWS account that has Server access.");
      if (caps.includes("splunk_control") && !p.capabilities.includes("splunk_control")) throw new BadRequestException("The AWS account was connected without Splunk service control. Connect the account again with it first.");
      if (!caps.includes("discover")) throw new BadRequestException("Discovery is needed: it's how OpsX finds what runs on the server.");
      target = `ec2:${instanceId}`;
      input = { account: p.input.account, region: p.region, instanceId };
      customer ??= p.customer_id;
      // A server of a production account is never less strict than the account, whatever it is called here.
      production ||= p.environment === "production";
      name ||= (p.name ?? instanceId).slice(0, 100);
    }
    const risky = sensitive(adapter.id, caps);
    if (risky.length) await confirm(req, b, `allow ${risky.map((c) => c.label.toLowerCase()).join(" and ")}`);
    const waits = risky.length > 0 && production;
    const old = await one<{ id: string }>("SELECT id FROM enrollments WHERE provider = $1 AND target = $2 AND state <> 'cancelled'", [adapter.id, target]);
    if (old) throw new ConflictException({ message: "This is already enrolled. Open it to retry or change it.", enrollmentId: old.id });
    const id = await tx(async (c) => {
      const key = adapter.id === "linux_ssm" ? (await c.query<{ id: string }>("INSERT INTO secrets (purpose, ciphertext) VALUES ('enrollment_key', $1) RETURNING id", [seal(newLinkKey().privatePem)])).rows[0]!.id : null;
      return (await c.query<{ id: string }>(
        `INSERT INTO enrollments (provider, name, customer_id, environment, parent_id, target, capabilities, input, state, key_secret_id, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
        [adapter.id, name, customer, environment, parent, target, caps, JSON.stringify(input), waits ? "awaiting_approval" : "running", key, req.auth.user.id],
      )).rows[0]!.id;
    });
    await ensureSteps((await enrollmentOf(id))!);
    await audit(req.auth.user, "enrollment.created", { type: "enrollment", id }, { provider: adapter.id, name, target, capabilities: caps, environment, waitsForApproval: waits }, clientIp(req));
    return { id, state: waits ? "awaiting_approval" : "running" };
  }

  /** The script for AWS CloudShell. Generated on request; holds no secret (the external id only works for OpsX's own role). */
  @Post(":id/script")
  @Roles("admin")
  async script(@Param("id") id: string, @Req() req: AuthedRequest) {
    const e = await this.mine(id, ["running", "needs_you", "failed", "active"]);
    if (e.provider !== "aws_account") throw new BadRequestException("Only an AWS account has a script.");
    const p = planOf(e, (await ownRole(String((e.input.regions as string[])[0])))?.arn ?? null);
    const body = connectScript(p);
    await audit(req.auth.user, "enrollment.script_issued", { type: "enrollment", id: e.id }, { account: p.account, regions: p.regions, capabilities: e.capabilities, principal: p.principal }, clientIp(req));
    return { name: "opsx-connect.sh", script: body };
  }

  /** Production with a sensitive capability: someone else decides, with their password. */
  @Post(":id/approve")
  @Roles("admin", "soc_lead")
  async approve(@Param("id") id: string, @Body() b: B, @Req() req: AuthedRequest) {
    const e = await this.mine(id, ["awaiting_approval"]);
    if (e.created_by === req.auth.user.id) throw new ForbiddenException("Nobody approves their own request.");
    await confirm(req, b, "approve this");
    const ok = await one("UPDATE enrollments SET state = 'running', approved_by = $2, approved_at = NOW(), next_run_at = NOW(), updated_at = NOW() WHERE id = $1 AND state = 'awaiting_approval' RETURNING id", [e.id, req.auth.user.id]);
    if (!ok) throw new ConflictException("Someone else decided meanwhile.");
    await audit(req.auth.user, "enrollment.approved", { type: "enrollment", id: e.id }, { name: e.name, capabilities: e.capabilities }, clientIp(req));
    return { ok: true };
  }

  @Post(":id/check")
  @Roles("admin")
  async check(@Param("id") id: string) {
    const e = await this.mine(id, ["running", "needs_you"]);
    await query("UPDATE enrollments SET next_run_at = NOW() WHERE id = $1", [e.id]);
    return { ok: true };
  }

  /** Runs again from the first step that isn't done. `all` re-checks every step (after changing something by hand). */
  @Post(":id/retry")
  @Roles("admin")
  async retry(@Param("id") id: string, @Body() b: B, @Req() req: AuthedRequest) {
    const e = await this.mine(id, ["failed", "active", "needs_you"]);
    await ensureSteps(e);
    await query("UPDATE enrollment_steps SET state = 'pending', attempts = 0, help = NULL, finished_at = NULL WHERE enrollment_id = $1 AND ($2 OR state <> 'done')", [e.id, b?.all === true]);
    await query("UPDATE enrollments SET state = 'running', next_run_at = NOW(), finished_at = NULL, updated_at = NOW() WHERE id = $1 AND state <> 'cancelled'", [e.id]);
    await audit(req.auth.user, "enrollment.retried", { type: "enrollment", id: e.id }, { name: e.name, all: b?.all === true }, clientIp(req));
    return { ok: true };
  }

  /** Stops it. What already works keeps working; connections and agents are removed where they live, on purpose. */
  @Post(":id/cancel")
  @Roles("admin")
  async cancel(@Param("id") id: string, @Req() req: AuthedRequest) {
    const e = await this.mine(id, ["awaiting_approval", "running", "needs_you", "failed", "active"]);
    await query("UPDATE enrollments SET state = 'cancelled', finished_at = NOW(), updated_at = NOW(), key_secret_id = NULL WHERE id = $1", [e.id]);
    if (e.key_secret_id) await query("DELETE FROM secrets WHERE id = $1", [e.key_secret_id]);
    await audit(req.auth.user, "enrollment.cancelled", { type: "enrollment", id: e.id }, { name: e.name, target: e.target }, clientIp(req));
    return { ok: true };
  }

  /** The line the Splunk command printed, encrypted for this enrollment. */
  @Post(":id/result")
  @Roles("admin")
  async result(@Param("id") id: string, @Body() b: B, @Req() req: AuthedRequest) {
    const e = await this.mine(id, ["needs_you"]);
    const waiting = await one("SELECT 1 FROM enrollment_steps WHERE enrollment_id = $1 AND state = 'needs_you' AND help->>'paste' = 'true'", [e.id]);
    const key = e.key_secret_id ? await one<{ ciphertext: string }>("SELECT ciphertext FROM secrets WHERE id = $1", [e.key_secret_id]) : null;
    if (!waiting || !key) throw new ConflictException("This enrollment isn't waiting for a pasted line.");
    let link;
    try {
      link = readLink(typeof b?.line === "string" ? b.line : "", open(key.ciphertext), e.id);
    } catch (x) {
      throw new BadRequestException((x as Error).message);
    }
    const connection = await saveSplunkLink(e, link);
    await query("UPDATE enrollments SET next_run_at = NOW() WHERE id = $1", [e.id]);
    await audit(req.auth.user, "enrollment.splunk_linked", { type: "enrollment", id: e.id }, { connection, splunk: link.serverName, version: link.version, user: link.username, certificate: link.fingerprint }, clientIp(req));
    return { ok: true };
  }

  private async mine(id: string, states: string[]): Promise<Enrollment> {
    const e = await enrollmentOf(uuid(id));
    if (!e) throw new NotFoundException();
    if (!states.includes(e.state)) throw new ConflictException(`This isn't possible while the enrollment is ${e.state.replace("_", " ")}.`);
    return e;
  }
}
