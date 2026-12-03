import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, NotFoundException, Param, Post, Req } from "@nestjs/common";
import { audit, clientIp } from "../audit";
import { checkPassword, LOCKED_TEXT } from "../auth/credentials";
import { allowedCustomers, CustomerScope } from "../auth/customer-scope";
import { Roles, type AuthedRequest } from "../auth/guard";
import { one, query, tx } from "../db";
import { seal } from "../security/secretbox";
import { uuid } from "../validate";
import { ownRole } from "./aws-account";
import { closeSessions, planHash, planOf, removePlanned } from "./disconnect";
import { CHANGE_CAPS, COMMAND_HOURS, COMMAND_LIMIT, connectCommand } from "./aws-kit";
import { siemKinds } from "../siem/adapters";
import { adapterOf } from "./registry";
import { enrollmentOf } from "./runner";
import { keysOf, linkedInstances } from "./servers";
import { newSessionKeys, publicOf, readAnswer, sshPublicOf } from "./splunk-link";
import { summaryOf, type StepRow } from "./state";
import { ensureSteps } from "./steps";
import type { Enrollment } from "./types";

// Add connection (ADR-0021). Home: /connect. One button, one command. Engineers, SOC leads and admins see progress;
// admins start and answer. Letting OpsX change Splunk asks for the admin's password, and in production for a second
// person. Nothing here holds AWS administrator rights or a Splunk admin password.

type B = Record<string, unknown> | undefined;
const ANY_STATE = ["awaiting_approval", "running", "needs_you", "failed", "active", "cancelled"];

async function confirm(req: AuthedRequest, b: B, what: string) {
  if (typeof b?.password !== "string" || !b.password) throw new ForbiddenException(`Enter your password to ${what}.`);
  const c = await checkPassword(req.auth.user, b.password);
  if (c.result === "ok") return;
  await audit(req.auth.user, "enrollment.confirm_refused", { type: "user", id: req.auth.user.id }, { what }, clientIp(req));
  throw new ForbiddenException(c.result === "locked" ? LOCKED_TEXT : "That password is wrong.");
}

type FullStep = StepRow & { enrollment_id: string; stage: string; title: string; detail: string | null; help: unknown };
const stepsOf = (ids: string[]) =>
  query<FullStep>("SELECT enrollment_id, key, stage, title, state, attempts, detail, evidence, help, started_at, finished_at FROM enrollment_steps WHERE enrollment_id = ANY($1) ORDER BY position", [ids]);

/** The workspace of what was connected, or null when several things were: then the page lists them. */
async function landingOf(children: Array<{ id: string; provider: string; state: string; target: string; server_id: string | null }>): Promise<string | null> {
  const ok = children.filter((c) => c.state === "active");
  if (ok.length !== 1 || children.some((c) => !["active", "cancelled"].includes(c.state))) return null;
  const c = ok[0]!;
  if (c.provider === "aws_account") {
    const a = await one<{ id: string }>("SELECT id FROM aws_accounts WHERE COALESCE(account_id, expected_account_id) = $1 ORDER BY created_at LIMIT 1", [c.target.replace("aws:", "")]);
    return a ? `/aws?account=${a.id}` : "/aws";
  }
  const s = await one<{ id: string }>("SELECT id FROM connections WHERE kind::text = ANY($2) AND enrollment_id = $1 LIMIT 1", [c.id, siemKinds()]);
  return s ? "/splunk" : c.server_id ? `/servers/${c.server_id}` : null;
}

@Controller("enrollments")
@Roles("engineer", "soc_lead", "admin")
export class OnboardingController {
  /** Connections, newest first. Open sessions are listed until they end; what they connected is listed itself. */
  @Get()
  @CustomerScope("filtered")
  async list(@Req() req: AuthedRequest) {
    const rows = await query<Enrollment & { steps: StepRow[] }>(
      `SELECT e.id, e.provider, e.name, e.customer_id, c.name AS customer, e.environment, e.target, e.capabilities, e.state, e.server_id, e.created_at, e.updated_at,
         COALESCE((SELECT json_agg(json_build_object('key', s.key, 'state', s.state, 'title', s.title, 'attempts', s.attempts) ORDER BY s.position) FROM enrollment_steps s WHERE s.enrollment_id = e.id), '[]') AS steps
       FROM enrollments e LEFT JOIN customers c ON c.id = e.customer_id
       WHERE ($1::uuid[] IS NULL OR e.customer_id = ANY($1)) AND (e.state <> 'cancelled' OR (EXISTS (SELECT 1 FROM connections k WHERE k.enrollment_id = e.id)
         AND NOT EXISTS (SELECT 1 FROM enrollments o WHERE o.server_id = e.server_id AND o.state <> 'cancelled')))
         AND (e.provider <> 'session' OR (e.state <> 'active' AND e.created_at > NOW() - make_interval(hours => $2)))
       ORDER BY e.created_at DESC LIMIT 200`,
      [allowedCustomers(req.auth), COMMAND_HOURS],
    );
    return { enrollments: rows.map((r) => ({ ...r, label: adapterOf(r.provider)?.label ?? r.provider, summary: summaryOf(r.steps) })) };
  }

  @Get(":id")
  @CustomerScope("filtered")
  async get(@Param("id") id: string, @Req() req: AuthedRequest) {
    const COLS = `e.id, e.provider, e.name, e.customer_id, c.name AS customer, e.environment, e.parent_id, e.server_id, e.target, e.capabilities, e.facts, e.input, e.state, e.created_by, e.created_at, u.name AS creator, a.name AS approver`;
    const FROM = "FROM enrollments e LEFT JOIN customers c ON c.id = e.customer_id JOIN users u ON u.id = e.created_by LEFT JOIN users a ON a.id = e.approved_by";
    type Row = Enrollment & { approver: string | null; customer: string | null; creator: string };
    const scope = allowedCustomers(req.auth);
    const e = await one<Row>(`SELECT ${COLS} ${FROM} WHERE e.id = $1 AND ($2::uuid[] IS NULL OR e.customer_id = ANY($2))`, [uuid(id), scope]);
    if (!e) throw new NotFoundException();
    const kids = Array.isArray(e.facts.children) ? e.facts.children.map(String) : [];
    const children = kids.length ? await query<Row>(`SELECT ${COLS} ${FROM} WHERE e.id = ANY($1) AND ($2::uuid[] IS NULL OR e.customer_id = ANY($2)) ORDER BY e.provider <> 'aws_account', e.created_at`, [kids, scope]) : [];
    const steps = await stepsOf([e.id, ...kids]);
    const admin = req.auth.user.role === "admin";
    const view = ({ input, facts, ...r }: Row) => {
      const own = steps.filter((s) => s.enrollment_id === r.id);
      return {
        ...r, label: adapterOf(r.provider)?.label ?? r.provider, summary: summaryOf(own), splunk: (facts.splunk as { name: string; version: string | null } | null | undefined) ?? null,
        // The AWS administrator allowed it for this server; switching it on is an admin's decision here.
        canChange: r.provider === "linux_ssm" && input.changeAllowed === true && !!facts.splunk && !CHANGE_CAPS.some((c) => r.capabilities.includes(c)),
        steps: own.map((s) => (admin ? s : { ...s, help: s.help ? { why: "An admin has to do this step." } : null })),
      };
    };
    const open = async (r: Row) => (r.provider === "session" ? null : landingOf([r]));
    return { ...view(e), open: await open(e), children: await Promise.all(children.map(async (c) => ({ ...view(c), open: await open(c) }))), landing: e.provider === "session" ? await landingOf(children) : null };
  }

  /** The one button. An unused command of yours is reused, so clicking twice makes no second connection. */
  @Post("start")
  @Roles("admin")
  async start(@Body() b: B, @Req() req: AuthedRequest) {
    const customer = b?.customerId ? uuid(String(b.customerId)) : null;
    const open = await one<{ id: string }>(
      `SELECT e.id FROM enrollments e WHERE e.provider = 'session' AND e.created_by = $1 AND e.customer_id IS NOT DISTINCT FROM $2 AND e.state IN ('running', 'needs_you') AND e.created_at > NOW() - INTERVAL '12 hours'
       AND NOT EXISTS (SELECT 1 FROM enrollment_steps s WHERE s.enrollment_id = e.id AND s.state = 'done') ORDER BY e.created_at DESC LIMIT 1`,
      [req.auth.user.id, customer],
    );
    if (open) return { id: open.id };
    const id = await tx(async (c) => {
      const key = (await c.query<{ id: string }>("INSERT INTO secrets (purpose, ciphertext) VALUES ('enrollment_key', $1) RETURNING id", [seal(JSON.stringify(newSessionKeys()))])).rows[0]!.id;
      return (await c.query<{ id: string }>(
        `INSERT INTO enrollments (provider, name, customer_id, environment, target, capabilities, state, key_secret_id, created_by) VALUES ('session', 'New connection', $1, 'production', 'session:' || gen_random_uuid(), '{auto}', 'running', $2, $3) RETURNING id`,
        [customer, key, req.auth.user.id],
      )).rows[0]!.id;
    });
    await ensureSteps((await enrollmentOf(id))!);
    await audit(req.auth.user, "enrollment.session_started", { type: "enrollment", id }, { customer }, clientIp(req));
    return { id };
  }

  /** The command, made on request. It holds no secret: an external id that only works for OpsX's own role, and public keys. */
  @Post(":id/command")
  @Roles("admin")
  async command(@Param("id") id: string, @Req() req: AuthedRequest) {
    const e = await this.mine(id, ["running", "needs_you", "failed"]);
    const keys = e.provider === "session" ? await keysOf(e) : null;
    if (!keys) throw new ConflictException("This connection has no command. Click Add connection.");
    const known = await query<{ target: string }>("SELECT target FROM enrollments WHERE provider = 'aws_account' AND state = 'active'");
    const [instance, region] = [process.env.OPSX_HOST_INSTANCE, process.env.OPSX_HOST_REGION];
    const command = connectCommand({
      session: e.id, principal: (await ownRole())?.arn ?? null, host: instance && region ? { instance, region } : null, known: known.map((k) => k.target.replace("aws:", "")), linked: await linkedInstances(), publicPem: publicOf(keys.pem), sshPublic: sshPublicOf(keys.ssh),
    });
    await audit(req.auth.user, "enrollment.command_issued", { type: "enrollment", id: e.id }, {}, clientIp(req));
    return { command, fitsCloudShell: command.length <= COMMAND_LIMIT };
  }

  /** The line the script prints where OpsX can't look by itself. */
  @Post(":id/answer")
  @Roles("admin")
  async answer(@Param("id") id: string, @Body() b: B, @Req() req: AuthedRequest) {
    const e = await this.mine(id, ["running", "needs_you"]);
    if (e.provider !== "session" || (await one("SELECT 1 FROM enrollment_steps WHERE enrollment_id = $1 AND key = 'authorize:script' AND state = 'done'", [e.id]))) throw new ConflictException("This connection isn't waiting for a line. Click Add connection for a new one.");
    let v;
    try {
      v = readAnswer(typeof b?.line === "string" ? b.line : "", e.id);
    } catch (x) {
      throw new BadRequestException((x as Error).message);
    }
    await query("UPDATE enrollments SET facts = facts || $2::jsonb, next_run_at = NOW() WHERE id = $1", [e.id, JSON.stringify(v.kind === "aws" ? { aws: { account: v.account, region: v.region } } : { host: v })]);
    await audit(req.auth.user, "enrollment.answered", { type: "enrollment", id: e.id }, v.kind === "aws" ? { account: v.account } : { server: v.name, addresses: v.ips, splunk: v.hasSplunk }, clientIp(req));
    return { ok: true };
  }

  /** Lets OpsX change this server's Splunk: the admin's password, and in production another person's. */
  @Post(":id/allow-changes")
  @Roles("admin")
  async allowChanges(@Param("id") id: string, @Body() b: B, @Req() req: AuthedRequest) {
    const e = await this.mine(id, ["active"]);
    if (e.provider !== "linux_ssm" || e.input.changeAllowed !== true || !e.facts.splunk) throw new BadRequestException("The AWS administrator hasn't allowed Splunk changes for this server. Run the connection command again and answer yes to that question.");
    if (CHANGE_CAPS.some((c) => e.capabilities.includes(c))) throw new ConflictException("It's switched on already.");
    await confirm(req, b, "let OpsX change this Splunk");
    const parent = e.parent_id ? await one<{ environment: string }>("SELECT environment FROM enrollments WHERE id = $1", [e.parent_id]) : null;
    const waits = e.environment === "production" || parent?.environment === "production";
    await this.widen(e, waits, req.auth.user.id);
    await audit(req.auth.user, "enrollment.changes_allowed", { type: "enrollment", id: e.id }, { name: e.name, waitsForApproval: waits }, clientIp(req));
    return { ok: true, waits };
  }

  /** No to the Splunk changes, by anyone who may decide or by the person who asked. The connection goes on as it was. */
  @Post(":id/decline")
  @Roles("admin", "soc_lead")
  async decline(@Param("id") id: string, @Req() req: AuthedRequest) {
    const e = await this.mine(id, ["awaiting_approval"]);
    await query("UPDATE enrollments SET state = 'active', updated_at = NOW() WHERE id = $1 AND state = 'awaiting_approval'", [e.id]);
    await audit(req.auth.user, "enrollment.changes_declined", { type: "enrollment", id: e.id }, { name: e.name }, clientIp(req));
    return { ok: true };
  }

  /** Production: someone else decides, with their password. What is connected keeps working meanwhile. */
  @Post(":id/approve")
  @Roles("admin", "soc_lead")
  async approve(@Param("id") id: string, @Body() b: B, @Req() req: AuthedRequest) {
    const e = await this.mine(id, ["awaiting_approval"]);
    if (e.input.askedBy === req.auth.user.id) throw new ForbiddenException("Nobody approves their own request.");
    await confirm(req, b, "approve this");
    const ok = await one("UPDATE enrollments SET approved_by = $2, approved_at = NOW(), state = 'active' WHERE id = $1 AND state = 'awaiting_approval' RETURNING id", [e.id, req.auth.user.id]);
    if (!ok) throw new ConflictException("Someone else decided meanwhile.");
    await this.widen(e, false, String(e.input.askedBy));
    await audit(req.auth.user, "enrollment.approved", { type: "enrollment", id: e.id }, { name: e.name, capabilities: CHANGE_CAPS }, clientIp(req));
    return { ok: true };
  }

  private async widen(e: Enrollment, waits: boolean, askedBy: string) {
    const input = JSON.stringify({ ...e.input, askedBy });
    if (waits) return query("UPDATE enrollments SET state = 'awaiting_approval', input = $2, updated_at = NOW() WHERE id = $1", [e.id, input]);
    const capabilities = [...new Set([...e.capabilities, ...CHANGE_CAPS])];
    await query("UPDATE enrollments SET capabilities = $2, input = $3, updated_at = NOW() WHERE id = $1", [e.id, capabilities, input]);
    await ensureSteps({ ...e, capabilities });
    return query("UPDATE enrollments SET state = 'running', next_run_at = NOW(), finished_at = NULL WHERE id = $1", [e.id]);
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
    await query("UPDATE enrollment_steps SET state = 'pending', attempts = 0, help = NULL, finished_at = NULL WHERE enrollment_id = $1 AND ($2 OR state <> 'done')", [e.id, b?.all === true && e.provider !== "session"]);
    await query("UPDATE enrollments SET state = 'running', next_run_at = NOW(), finished_at = NULL, updated_at = NOW() WHERE id = $1 AND state <> 'cancelled'", [e.id]);
    await audit(req.auth.user, "enrollment.retried", { type: "enrollment", id: e.id }, { name: e.name, all: b?.all === true }, clientIp(req));
    return { ok: true };
  }

  /**
   * Stops it, and removes nothing: servers, connections, agents, Splunk's user and token stay. Running the command again
   * finds and reuses them. Connections and agents are removed where they live, on purpose.
   */
  @Post(":id/cancel")
  @Roles("admin")
  async cancel(@Param("id") id: string, @Req() req: AuthedRequest) {
    const e = await this.mine(id, ["awaiting_approval", "running", "needs_you", "failed", "active"]);
    await query("UPDATE enrollments SET state = 'cancelled', finished_at = NOW(), updated_at = NOW(), key_secret_id = NULL WHERE id = $1", [e.id]);
    // The session's servers share its key: it goes with the last one.
    if (e.key_secret_id) await query("DELETE FROM secrets WHERE id = $1 AND NOT EXISTS (SELECT 1 FROM enrollments WHERE key_secret_id = $1)", [e.key_secret_id]);
    await tx(closeSessions);
    await audit(req.auth.user, "enrollment.cancelled", { type: "enrollment", id: e.id }, { name: e.name, target: e.target }, clientIp(req));
    return { ok: true };
  }

  /** What Disconnect would remove, what stays and why. Changes nothing. */
  @Get(":id/disconnect")
  @Roles("admin")
  async disconnectPlan(@Param("id") id: string) {
    const e = await this.mine(id, ANY_STATE);
    const { all: _all, ...plan } = await tx((c) => planOf(c, e));
    return { ...plan, seen: planHash(plan), name: e.name };
  }

  /**
   * Disconnect environment (ADR-0022): removes everything this connection made in OpsX, in one transaction, after the admin
   * saw the list and gave their password. Works in every state, also after a failed or cancelled one, and again afterwards.
   */
  @Post(":id/disconnect")
  @Roles("admin")
  async disconnect(@Param("id") id: string, @Body() b: B, @Req() req: AuthedRequest) {
    const e = await this.mine(id, ANY_STATE);
    await confirm(req, b, "disconnect this");
    const first = await tx((c) => planOf(c, e));
    if (first.blockers.length) throw new ConflictException(first.blockers.join(" "));
    if (b?.seen !== planHash(first)) throw new ConflictException("Something changed since you opened this list. Look at it again.");
    // Stop first, so no step starts. One that is running may still add something: then wait for it.
    const ids = first.all.map((x) => x.id);
    await query("UPDATE enrollments SET state = 'cancelled', finished_at = NOW(), updated_at = NOW() WHERE id = ANY($1) AND state <> 'cancelled'", [ids]);
    // Sessions that started one of them count too.
    const busy = () => one("SELECT 1 FROM enrollments WHERE lease_until > NOW() AND (id = ANY($1) OR (provider = 'session' AND facts->'children' ?| $1::text[]))", [ids]);
    for (let n = 0; n < 20 && (await busy()); n++) await new Promise((r) => setTimeout(r, 1000));
    if (await busy()) throw new ConflictException("The connection is stopped, but its last step is still finishing. Nothing was removed yet: press Disconnect again in a minute.");
    const done = await tx(async (c) => {
      const p = await planOf(c, e);
      if (p.blockers.length || planHash(p) !== planHash(first)) throw new ConflictException(["The connection is stopped, but something changed meanwhile. Nothing was removed yet: look at the list again.", ...p.blockers].join(" "));
      await removePlanned(c, p);
      return p;
    });
    await audit(req.auth.user, "enrollment.disconnected", { type: "enrollment", id: e.id }, {
      name: e.name, enrollments: done.enrollments.map((x) => x.name), servers: done.servers.map((s) => s.name), connections: done.connections.map((k) => k.name),
      setUps: done.setUps.map((s) => `${s.label} of ${s.name}`), kept: done.kept.map((k) => k.name), alsoRemoved: done.also,
    }, clientIp(req));
    return { ok: true, outside: done.outside, removed: { servers: done.servers.length, connections: done.connections.length, setUps: done.setUps.length } };
  }

  private async mine(id: string, states: string[]): Promise<Enrollment> {
    const e = await enrollmentOf(uuid(id));
    if (!e) throw new NotFoundException();
    if (!states.includes(e.state)) throw new ConflictException(`This isn't possible while the connection is ${e.state.replace("_", " ")}.`);
    return e;
  }
}
