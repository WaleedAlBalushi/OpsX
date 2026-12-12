import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Post,
  Put,
  Req,
} from "@nestjs/common";
import { audit, clientIp } from "../audit";
import { Roles, type AuthedRequest } from "../auth/guard";
import { one, query } from "../db";
import { int, oneOf, text, uuid } from "../validate";
import { decide } from "./policy";
import { paused, policies } from "./store";
import {
  changeProblem,
  confirmProblem,
  controlOf,
  ENVIRONMENTS,
  factsOf,
  isCloud,
  parseLogs,
  planOf,
  preconditionOf,
  readLive,
  requestFor,
  runWrapper,
  pinnedTarget,
  serviceHash,
  SPLUNK_ACTION,
  SPLUNK_ACTIONS,
  SPLUNK_RESOURCE,
  splunkRisk,
  type Control,
  type SplunkActionDef,
  type SplunkActionId,
} from "./splunk-control";
import { installCommand, installProblem, wrapperSha256, type InstallOptions } from "./splunkctl-install";

// Splunk Control Center API. Home: the Splunk environment page (/infrastructure/:id › Control).
// Reading the last known state: everyone signed in. Reading live (status, logs): engineers and up, audited, because it
// runs the wrapper on the server. Start, stop, restart: requested here as operations, decided in the same approval
// queue as AWS operations (POST /api/aws/operations/:id/approve), executed only by the operator process.
// Set-up (which server and control connection): admins.

type B = Record<string, unknown> | undefined;
const OPEN = ["pending_approval", "queued", "prechecking", "executing", "verifying"];
const ENGINEERS = ["engineer", "soc_lead", "admin"] as const;

const policyCtx = (c: Control, role: string, a: SplunkActionDef) => ({
  role,
  action: a.id,
  account_ref: "",
  region: "",
  customer_id: c.customerId,
  resource_type: SPLUNK_RESOURCE,
  environment: c.environment,
  resource_id: c.splunkId,
  risk: splunkRisk(a, c.environment),
});

async function mustControl(id: string): Promise<Control> {
  const c = await controlOf(uuid(id));
  if (!c) throw new NotFoundException("Control isn't set up for this Splunk instance.");
  return c;
}

@Controller("splunk/control")
export class SplunkControlController {
  // Everything the Control view needs without touching the server: set-up, last known state, what each role may
  // request, the open operation and the history of actions on this instance.
  @Get(":id")
  @Roles("viewer", "engineer", "soc_lead", "admin")
  async summary(@Param("id") id: string, @Req() req: AuthedRequest) {
    const splunk = await one<{ id: string; name: string; host: string; customer_id: string | null }>(
      "SELECT id, name, host, customer_id FROM connections WHERE id = $1 AND kind = 'splunk'",
      [uuid(id)],
    );
    if (!splunk) throw new NotFoundException();
    const history = await query(
      `SELECT o.id, o.number, o.action, o.risk, o.status, o.requested_at, o.started_at, o.finished_at, o.error, o.note,
         o.approvals_needed, u.name AS requester, o.change_ref, o.situation_ref,
         (SELECT count(*)::int FROM operation_approvals p WHERE p.operation_id = o.id AND p.decision = 'approve') AS approvals,
         EXISTS (SELECT 1 FROM operation_approvals p WHERE p.operation_id = o.id AND p.decision = 'override') AS overridden
       FROM operations o JOIN users u ON u.id = o.requested_by
       WHERE o.target_kind = 'splunk' AND o.resource_id = $1 AND o.resource_type = $2 ORDER BY o.requested_at DESC LIMIT 20`,
      // Service actions only; macro changes (ADR-0012) are listed in Search studio and Changes › Operations.
      [splunk.id, SPLUNK_RESOURCE],
    );
    const c = await controlOf(splunk.id);
    const cloud = isCloud(splunk.host ?? "");
    if (!c) return { configured: false, cloud, splunk: { id: splunk.id, name: splunk.name }, history };
    const facts = await factsOf(c);
    const rules = await policies();
    const role = req.auth.user.role;
    return {
      configured: true,
      cloud,
      paused: await paused(),
      splunk: { id: c.splunkId, name: c.splunkName, customer: c.customer, shared: !c.customerId },
      target: {
        server: { id: c.serverId, name: c.serverName, address: c.address, instanceId: c.instanceId },
        connection: { id: c.connectionId, name: c.connectionName, kind: c.connectionKind, document: c.document },
        environment: c.environment,
        enabled: c.enabled,
        self: facts.self,
      },
      lastStatus: c.lastStatus,
      lastStatusAt: c.lastStatusAt,
      busy: history.find((h) => OPEN.includes(String((h as { status: string }).status))) ?? null,
      actions: SPLUNK_ACTIONS.map((a) => ({
        id: a.id,
        label: a.label,
        verb: a.verb,
        risk: splunkRisk(a, c.environment),
        from: a.from,
        policy: decide(rules, policyCtx(c, role, a)),
        needsChange: !!changeProblem(a, c.environment, null),
        confirm: a.verb !== "start",
      })),
      history,
    };
  }

  // Live service state (through the wrapper) and Splunk's REST answer. Runs a fixed read on the server: engineers only.
  @Post(":id/status")
  @Roles(...ENGINEERS)
  async status(@Param("id") id: string, @Req() req: AuthedRequest) {
    const c = await mustControl(id);
    if (!c.enabled) throw new BadRequestException("Control of this Splunk instance is switched off.");
    const live = await readLive(c);
    await audit(req.auth.user, "splunk.control.status", { type: "connection", id: c.splunkId },
      { server: c.serverName, via: c.connectionName, state: live.service?.state ?? null, error: live.serviceError, rest: live.rest.ok }, clientIp(req));
    return live;
  }

  // The last N lines of splunkd.log, read by the wrapper. Engineers only, audited (the lines are not stored).
  @Post(":id/logs")
  @Roles(...ENGINEERS)
  async logs(@Param("id") id: string, @Body() b: B, @Req() req: AuthedRequest) {
    const c = await mustControl(id);
    if (!c.enabled) throw new BadRequestException("Control of this Splunk instance is switched off.");
    const lines = int(b, "lines", 1, 500);
    const at = new Date().toISOString();
    let out: { lines: ReturnType<typeof parseLogs>; error: string | null; truncated: boolean };
    try {
      const r = await runWrapper(c, requestFor("logs", lines), 90_000, 512_000);
      out = r.exitCode === 0
        ? { lines: parseLogs(r.stdout, lines), error: null, truncated: r.truncated }
        : { lines: [], error: `The wrapper answered with exit ${r.exitCode}: ${(r.stderr || r.stdout).trim().slice(0, 300)}`, truncated: false };
    } catch (e) {
      out = { lines: [], error: (e as Error).message, truncated: false };
    }
    await audit(req.auth.user, "splunk.control.logs", { type: "connection", id: c.splunkId },
      { server: c.serverName, via: c.connectionName, lines, returned: out.lines.length, error: out.error }, clientIp(req));
    return { ...out, readAt: at, server: c.serverName, source: "splunkd.log" };
  }

  // Preview: the live state, what will happen, risk, what the policy says, and whether it can be requested now.
  @Post(":id/preview")
  @Roles(...ENGINEERS)
  async preview(@Param("id") id: string, @Body() b: B, @Req() req: AuthedRequest) {
    const c = await mustControl(id);
    return this.previewOf(c, b, req.auth.user.role);
  }

  private async previewOf(c: Control, b: B, role: string) {
    const a = SPLUNK_ACTION.get(String(b?.action ?? "") as SplunkActionId);
    if (!a) throw new BadRequestException("Unknown Splunk action.");
    if (!c.enabled) throw new BadRequestException("Control of this Splunk instance is switched off.");
    const facts = await factsOf(c);
    const live = await readLive(c);
    const precondition = preconditionOf(a, live.service, facts);
    return {
      action: a.id,
      label: a.label,
      verb: a.verb,
      risk: splunkRisk(a, c.environment),
      target: { splunk: c.splunkName, server: c.serverName, address: c.address, instanceId: c.instanceId, environment: c.environment, customer: c.customer, via: c.connectionName },
      live,
      state_hash: live.service ? serviceHash(live.service) : null,
      precondition,
      ...(live.service ? planOf(a, live.service, facts) : { changes: [], warnings: [], cost: "" }),
      policy: decide(await policies(), policyCtx(c, role, a)),
      needsChange: !!changeProblem(a, c.environment, null),
      confirm: a.verb !== "start" ? c.serverName : null,
    };
  }

  // Request the action. It waits for approval or goes to the queue; only the operator process runs it.
  @Post(":id/operations")
  @Roles(...ENGINEERS)
  async request(@Param("id") id: string, @Body() b: B, @Req() req: AuthedRequest) {
    const key = uuid(String(b?.idempotencyKey ?? ""));
    const existing = await one<{ id: string; requested_by: string }>("SELECT id, requested_by FROM operations WHERE idempotency_key = $1", [key]);
    if (existing) {
      if (existing.requested_by !== req.auth.user.id) throw new ConflictException("This request key is already used.");
      return { id: existing.id };
    }
    const c = await mustControl(id);
    const a = SPLUNK_ACTION.get(String(b?.action ?? "") as SplunkActionId);
    if (!a) throw new BadRequestException("Unknown Splunk action.");
    if (await paused()) throw new BadRequestException("Operations are paused by an admin. Nothing new can be requested.");
    const busy = await one<{ number: number }>(
      "SELECT number FROM operations WHERE target_kind = 'splunk' AND resource_id = $1 AND status = ANY($2) LIMIT 1",
      [c.splunkId, OPEN],
    );
    if (busy) throw new ConflictException(`Operation ${busy.number} on this Splunk instance is still open; wait for it or cancel it.`);
    const confirm = confirmProblem(a, c.serverName, b?.confirm);
    if (confirm) throw new BadRequestException(confirm);
    const changeRef = b?.changeRef ? uuid(String(b.changeRef)) : null;
    const change = changeRef ? await one<{ status: string }>("SELECT status::text AS status FROM change_requests WHERE id = $1", [changeRef]) : null;
    if (changeRef && !change) throw new BadRequestException("The linked change request doesn't exist.");
    const cp = changeProblem(a, c.environment, change);
    if (cp) throw new BadRequestException(cp);
    const situationRef = b?.situationRef ? uuid(String(b.situationRef)) : null;
    if (situationRef && !(await one("SELECT 1 FROM situations WHERE id = $1", [situationRef])))
      throw new BadRequestException("The linked situation doesn't exist.");
    const note = text(b, "note", { optional: true, max: 1000 });
    const p = await this.previewOf(c, b, req.auth.user.role);
    if (p.policy.decision === "deny") throw new ForbiddenException(p.policy.reason);
    if (p.precondition) throw new BadRequestException(p.precondition);
    if (!p.state_hash || p.state_hash !== b?.stateHash) throw new ConflictException("The service state changed since your preview. Preview it again.");
    const status = p.policy.decision === "approve" ? "pending_approval" : "queued";
    const row = await one<{ id: string; number: number }>(
      `INSERT INTO operations (target_kind, action, tier, risk, account_ref, aws_account, region, resource_row, resource_type, resource_id,
         resource_name, customer_id, customer, input, preview, state_hash, decision, approvals_needed, policy_ref, status,
         requested_by, note, change_ref, situation_ref, idempotency_key, expires_at)
       VALUES ('splunk', $1, 'routine', $2, NULL, NULL, '', NULL, $3, $4, $5, $6, $7, $19::jsonb, $8, $9, $10, $11, $12, $13,
         $14, $15, $16, $17, $18, CASE WHEN $13 = 'pending_approval' THEN NOW() + interval '24 hours' END)
       RETURNING id, number`,
      [
        a.id, p.risk, SPLUNK_RESOURCE, c.splunkId, `${c.splunkName} on ${c.serverName}`, c.customerId, c.customer,
        JSON.stringify({ live: p.live, changes: p.changes, warnings: p.warnings, cost: p.cost, policy: p.policy, target: p.target }),
        p.state_hash, p.policy.decision, p.policy.approvals, p.policy.rule, status,
        req.auth.user.id, note, changeRef, situationRef, key,
        // The exact target the requester saw and approvers approve: the operator refuses to run if the set-up moved.
        JSON.stringify(pinnedTarget(c)),
      ],
    );
    await audit(req.auth.user, "operation.requested", { type: "operation", id: row!.id }, {
      number: row!.number, action: a.id, risk: p.risk, decision: p.policy.decision, target_kind: "splunk",
      type: SPLUNK_RESOURCE, resource_id: c.splunkId, name: `${c.splunkName} on ${c.serverName}`,
      splunk: c.splunkName, server: c.serverName, environment: c.environment, customer_id: c.customerId, customer: c.customer,
      before: p.live.service, change_ref: changeRef, situation_ref: situationRef,
    }, clientIp(req));
    return { id: row!.id, number: row!.number, status };
  }

  // ---- Set-up (admins) ----

  /** The one command to paste on the Splunk server (wrapper + installer, readable). Nothing runs from OpsX. */
  @Post("install-command")
  @Roles("admin")
  installCommand(@Body() b: B) {
    const o = {
      mode: b?.mode ? (String(b.mode) as InstallOptions["mode"]) : undefined,
      name: b?.name ? String(b.name).trim() : undefined,
      sshKey: b?.sshKey ? String(b.sshKey).trim() : undefined,
      config: b?.config === true,
      configSshKey: b?.configSshKey ? String(b.configSshKey).trim() : undefined,
      apply: b?.apply === true,
      applySshKey: b?.applySshKey ? String(b.applySshKey).trim() : undefined,
    };
    const problem = installProblem(o);
    if (problem) throw new BadRequestException(problem);
    return { command: installCommand(o), wrapperSha256: wrapperSha256() };
  }

  // Set up service control for a Splunk: its server, control connection and environment.
  @Put(":id/setup")
  @Roles("admin")
  async setup(@Param("id") id: string, @Body() b: B, @Req() req: AuthedRequest) {
    const splunk = await one<{ id: string; name: string; host: string }>("SELECT id, name, host FROM connections WHERE id = $1 AND kind = 'splunk'", [uuid(id)]);
    if (!splunk) throw new NotFoundException();
    if (isCloud(splunk.host ?? "")) throw new BadRequestException("Splunk Cloud has no service control.");
    const serverId = uuid(String(b?.serverId ?? ""));
    const connId = uuid(String(b?.connectionId ?? ""));
    const environment = oneOf(b, "environment", ENVIRONMENTS);
    const enabled = typeof b?.enabled === "boolean" ? b.enabled : true;
    const server = await one<{ name: string; os: string; address: string | null; aws_instance_id: string | null }>(
      "SELECT name, os, address, aws_instance_id FROM servers WHERE id = $1 AND deleted_at IS NULL", [serverId]);
    if (!server) throw new BadRequestException("Pick a registered server (Settings › Automation access).");
    if (server.os !== "linux") throw new BadRequestException("Splunk control works on Linux servers only.");
    const conn = await one<{ name: string; kind: string; settings: Record<string, string> | null; username: string | null }>(
      "SELECT name, kind::text AS kind, settings, username FROM connections WHERE id = $1", [connId]);
    if (!conn || !["ssh", "aws_ssm"].includes(conn.kind)) throw new BadRequestException("Pick an SSH or AWS SSM connection.");
    if (conn.kind === "aws_ssm" && (conn.settings?.document ?? "") !== "OpsX-SplunkControl")
      throw new BadRequestException("Use an SSM connection whose document is OpsX-SplunkControl (a separate one from diagnostics).");
    if (conn.kind === "ssh" && conn.username !== "opsx-splunkctl")
      throw new BadRequestException("Use an SSH connection for the opsx-splunkctl user (a separate one from diagnostics).");
    if (conn.kind === "aws_ssm" && !server.aws_instance_id) throw new BadRequestException(`${server.name} has no EC2 instance id; SSM needs one.`);
    if (conn.kind === "ssh" && !server.address) throw new BadRequestException(`${server.name} has no address; SSH needs one.`);
    await query(
      `INSERT INTO splunk_controls (splunk_connection_id, server_id, control_connection_id, environment, enabled, created_by)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (splunk_connection_id) DO UPDATE SET server_id = EXCLUDED.server_id, control_connection_id = EXCLUDED.control_connection_id,
         environment = EXCLUDED.environment, enabled = EXCLUDED.enabled, updated_at = NOW(), last_status = NULL, last_status_at = NULL`,
      [splunk.id, serverId, connId, environment, enabled, req.auth.user.id],
    );
    await audit(req.auth.user, "splunk.control.setup", { type: "connection", id: splunk.id },
      { splunk: splunk.name, server: server.name, connection: conn.name, kind: conn.kind, environment, enabled }, clientIp(req));
    return this.summary(splunk.id, req);
  }

  // Remove a Splunk's service-control set-up from OpsX.
  @Delete(":id/setup")
  @Roles("admin")
  async remove(@Param("id") id: string, @Req() req: AuthedRequest) {
    const c = await mustControl(id);
    const open = await one("SELECT 1 FROM operations WHERE target_kind = 'splunk' AND resource_id = $1 AND status = ANY($2)", [c.splunkId, OPEN]);
    if (open) throw new ConflictException("An operation on this instance is still open; wait for it or cancel it first.");
    await query("DELETE FROM splunk_controls WHERE splunk_connection_id = $1", [c.splunkId]);
    await audit(req.auth.user, "splunk.control.removed", { type: "connection", id: c.splunkId }, { splunk: c.splunkName, server: c.serverName }, clientIp(req));
    return { removed: true };
  }
}
