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
  Query,
  Req,
} from "@nestjs/common";
import { randomBytes } from "node:crypto";
import {
  EC2Client,
  StartInstancesCommand,
  StopInstancesCommand,
  RebootInstancesCommand,
  CreateTagsCommand,
  CreateSnapshotCommand,
} from "@aws-sdk/client-ec2";
import { GetCallerIdentityCommand, STSClient } from "@aws-sdk/client-sts";
import { audit, clientIp } from "../audit";
import { Roles, type AuthedRequest } from "../auth/guard";
import { one, query, tx } from "../db";
import { seal } from "../security/secretbox";
import { text, uuid } from "../validate";
import { assumeRole, HTTP } from "../aws/client";
import {
  ACTION,
  ACTIONS,
  DEPLOY_ROLE,
  REGION,
  TIERS,
  deployRolePolicies,
  environmentOf,
  riskFor,
  stateHash,
  tierPolicy,
  type Input,
  type Tier,
} from "./catalog";
import { STACK_NAME } from "./actions-stack";
import { checkPassword, LOCKED_TEXT } from "../auth/credentials";
import { decide, type PolicyRule, SELF_REASON, SELF_REFUSED, unavailable } from "./policy";
import { SPLUNK_ACTION, type SplunkActionId } from "./splunk-control";
import { isMacroAction } from "../search-studio/splunk-macro";
import { isConfigAction } from "../splunk-config/change";
import { MIN_REASON, OVERRIDABLE, operationEnvironment, overrideEnvironments, overrideProblem, type OverrideTarget } from "./override";
import {
  impactOf,
  isOwnInstance,
  changeConnections,
  changeRole,
  paused,
  policies,
  portFor,
  targetRow,
  type TargetRow,
} from "./store";
import { errText } from "./run";

// AWS Control Center API (ADR-0010). Every operation goes through here — the web UI, opsxctl
// and later workflow nodes — with the same catalog, policy, approval and audit. Nothing here calls a write API: the
// operator process executes queued operations.

type B = Record<string, unknown> | undefined;
const ROLE_ARN = /^arn:aws[\w-]*:iam::\d{12}:role\/[\w+=,.@/-]{1,64}$/;
const isLead = (r: AuthedRequest) =>
  r.auth.user.role === "admin" || r.auth.user.role === "soc_lead";
const ACTIVE = ["prechecking", "executing", "verifying"];
const OPEN = ["pending_approval", "queued", ...ACTIVE];

const ctxOf = (
  t: TargetRow,
  role: string,
  action: string,
  risk: ReturnType<typeof riskFor>,
) => ({
  role,
  action,
  account_ref: t.account_ref,
  region: t.region,
  customer_id: t.customer_id,
  resource_type: t.type,
  environment: environmentOf(t.tags),
  risk,
});

// The target: a discovered resource (resourceRow) or a CloudFormation stack OpsX deploys (stack: account, Region, name).
async function resolveTarget(b: B): Promise<TargetRow> {
  if (b?.stack && typeof b.stack === "object") {
    const st = b.stack as Record<string, unknown>;
    const accountRef = uuid(String(st.accountRef ?? ""));
    const region = String(st.region ?? "");
    const name = String(st.name ?? "");
    if (!REGION.test(region)) throw new BadRequestException("Give a Region like eu-west-1.");
    if (!STACK_NAME.test(name)) throw new BadRequestException("Stack names start with opsx- (letters, digits, -).");
    const a = await one<{ account_id: string | null }>("SELECT account_id FROM aws_accounts WHERE id = $1", [accountRef]);
    if (!a) throw new NotFoundException();
    return { id: "", account_ref: accountRef, aws_account: a.account_id, region, type: "cfn_stack", resource_id: name, name, tags: {}, customer_id: null, customer: null };
  }
  const t = await targetRow(uuid(String(b?.resourceRow ?? "")));
  if (!t) throw new NotFoundException();
  return t;
}

// A deployment carries the exact template version and the deploy role, so approvers approve exactly what runs.
async function enrich(actionId: string, input: Input, t: TargetRow): Promise<Input> {
  if (actionId !== "cfn.change_set") return input;
  const v = await one<{ body: unknown }>("SELECT body FROM infra_templates WHERE id = $1 AND version = $2", [
    uuid(String(input.template_id ?? "")),
    Number(input.version),
  ]);
  if (!v) throw new BadRequestException("Unknown template version.");
  if (!t.aws_account) throw new BadRequestException("The account's ID isn't known yet; run its Connection Doctor first.");
  return { ...input, body: JSON.stringify(v.body), role_arn: `arn:aws:iam::${t.aws_account}:role/${DEPLOY_ROLE}` };
}

async function previewOf(t: TargetRow, actionId: string, raw: Input, role: string, rules: PolicyRule[]) {
  const a = ACTION.get(actionId);
  if (!a || !a.resourceTypes.includes(t.type)) throw new BadRequestException("This action doesn't apply to this resource.");
  const input = await enrich(a.id, raw, t);
  const bad = a.inputProblem(input);
  if (bad) throw new BadRequestException(bad);
  const port = await portFor(t.account_ref, t.region, a.tier === "build" && t.type === "cfn_stack" ? await changeRole(t.account_ref, "build") : null);
  const target = { resource_type: t.type, resource_id: t.resource_id, name: t.name, region: t.region, tags: t.tags };
  let live;
  try {
    live = await a.read(port, target, input);
  } catch (e) {
    throw new BadRequestException(`OpsX couldn't read the resource from AWS: ${errText(e)}`);
  }
  if (!live) throw new BadRequestException("AWS no longer has this resource.");
  const risk = riskFor(a, t.tags, input);
  const impact = t.type === "cfn_stack" ? null : await impactOf(t);
  // OpsX never stops, reboots or resizes the instance it runs on: it would cut itself off mid-operation.
  // Nor does it remove a rule from a security group, or detach a volume, that its own instance uses.
  const selfStop =
    impact?.self && SELF_REFUSED.includes(a.id)
      ? SELF_REASON
      : impact?.selfLinked && ["sg.ingress_remove", "ebs.detach"].includes(a.id)
        ? "The instance OpsX runs on uses this resource. OpsX won't remove its rules or detach it (it could cut itself off); do it from the AWS console."
        : null;
  return {
    impact,
    action: a.id,
    label: a.label,
    risk,
    tier: a.tier,
    input,
    live,
    state_hash: stateHash(live),
    precondition: selfStop ?? a.precondition(live, input),
    ...a.plan(live, input, target),
    policy: decide(rules, ctxOf(t, role, a.id, risk)),
  };
}

const LIST = `SELECT o.id, o.account_ref, o.target_kind, o.number, o.action, o.risk, o.aws_account, o.region, o.resource_row, o.resource_type, o.resource_id,
  o.resource_name, o.customer, o.status, o.decision, o.approvals_needed, o.requested_at, o.started_at, o.finished_at,
  o.error, o.note, o.requested_by, u.name AS requester,
  (SELECT count(*)::int FROM operation_approvals p WHERE p.operation_id = o.id AND p.decision = 'approve') AS approvals,
  EXISTS (SELECT 1 FROM operation_approvals p WHERE p.operation_id = o.id AND p.decision = 'override') AS overridden
  FROM operations o JOIN users u ON u.id = o.requested_by`;

@Controller("aws/operations")
@Roles("engineer", "soc_lead", "admin")
export class OperationsController {
  // Which actions this person may run on one resource now, and why not. With live=1 an instance's state is read from AWS
  // first (read-only); if that fails, the stored state is used and the answer says so.
  @Get("catalog")
  async catalog(
    @Query("resourceRow") rowId: string,
    @Query("live") live: string | undefined,
    @Req() req: AuthedRequest,
  ) {
    const t = await targetRow(uuid(rowId ?? ""));
    if (!t) throw new NotFoundException();
    const rules = await policies();
    const conns = await changeConnections(t.account_ref);
    const busy = await one<{ id: string; number: number; status: string; action: string }>(
      `SELECT id, number, status, action FROM operations WHERE account_ref = $1 AND resource_id = $2 AND status = ANY($3) ORDER BY requested_at DESC LIMIT 1`,
      [t.account_ref, t.resource_id, OPEN],
    );
    const isPaused = await paused();
    const self = await isOwnInstance(t);
    const state = { value: t.state ?? null, live: false, error: null as string | null };
    if (live === "1" && t.type === "ec2_instance") {
      try {
        const i = await (await portFor(t.account_ref, t.region, null)).instance(t.resource_id);
        Object.assign(state, i ? { value: i.state, live: true } : { error: "AWS no longer has this instance." });
      } catch (e) {
        state.error = `The current state couldn't be read from AWS: ${errText(e)}`;
      }
    }
    return {
      paused: isPaused,
      busy,
      self,
      state,
      actions: ACTIONS.filter((a) => a.resourceTypes.includes(t.type)).map(
        (a) => {
          const risk = riskFor(a, t.tags);
          const conn = conns.find((c) => c.tier === a.tier);
          const connection = conn ? (conn.enabled ? ("ready" as const) : ("disabled" as const)) : ("missing" as const);
          const policy = decide(rules, ctxOf(t, req.auth.user.role, a.id, risk));
          return {
            id: a.id,
            label: a.label,
            tier: a.tier,
            fields: a.fields,
            risk,
            connection,
            policy,
            unavailable: unavailable(a, { self, paused: isPaused, connection, policy, state: state.value }),
          };
        },
      ),
    };
  }

  // What an operation would do: current state, changes, impact, risk and approvals. Nothing is changed.
  @Post("preview")
  async preview(@Body() b: B, @Req() req: AuthedRequest) {
    const t = await resolveTarget(b);
    return previewOf(
      t,
      String(b?.action ?? ""),
      (b?.input as Input) ?? {},
      req.auth.user.role,
      await policies(),
    );
  }

  // Request an operation from its preview. It runs only after the policy's approvals, and only if the target hasn't
  // changed since.
  @Post()
  async create(@Body() b: B, @Req() req: AuthedRequest) {
    const key = uuid(String(b?.idempotencyKey ?? ""));
    const existing = await one<{ id: string; requested_by: string }>(
      "SELECT id, requested_by FROM operations WHERE idempotency_key = $1",
      [key],
    );
    if (existing) {
      if (existing.requested_by !== req.auth.user.id)
        throw new ConflictException("This request key is already used.");
      return this.detail(existing.id, req);
    }
    const t = await resolveTarget(b);
    const note = text(b, "note", { optional: true, max: 1000 });
    const changeRef = b?.changeRef ? uuid(String(b.changeRef)) : null;
    if (await paused())
      throw new BadRequestException(
        "Operations are paused by an admin. Nothing new can be requested.",
      );
    const p = await previewOf(
      t,
      String(b?.action ?? ""),
      (b?.input as Input) ?? {},
      req.auth.user.role,
      await policies(),
    );
    if (p.policy.decision === "deny")
      throw new ForbiddenException(p.policy.reason);
    if (p.precondition) throw new BadRequestException(p.precondition);
    if (p.state_hash !== b?.stateHash)
      throw new ConflictException(
        "The resource changed since your preview. Preview it again.",
      );
    const role = await changeRole(t.account_ref, ACTION.get(p.action)!.tier);
    if (!role?.enabled)
      throw new BadRequestException(
        "No enabled change connection for this account. An admin sets one up in Cloud › Accounts › Change role and policies.",
      );
    const status =
      p.policy.decision === "approve" ? "pending_approval" : "queued";
    const row = await one<{ id: string; number: number }>(
      `INSERT INTO operations (action, tier, risk, account_ref, aws_account, region, resource_row, resource_type, resource_id,
         resource_name, customer_id, customer, input, preview, state_hash, decision, approvals_needed, policy_ref, status,
         requested_by, note, change_ref, idempotency_key, expires_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,
         CASE WHEN $19 = 'pending_approval' THEN NOW() + interval '24 hours' END)
       RETURNING id, number`,
      [
        p.action,
        p.tier,
        p.risk,
        t.account_ref,
        t.aws_account,
        t.region,
        t.id || null,
        t.type,
        t.resource_id,
        t.name,
        t.customer_id,
        t.customer,
        JSON.stringify(p.input),
        JSON.stringify({
          live: p.live,
          changes: p.changes,
          warnings: p.warnings,
          cost: p.cost,
          policy: p.policy,
        }),
        p.state_hash,
        p.policy.decision,
        p.policy.approvals,
        p.policy.rule,
        status,
        req.auth.user.id,
        note,
        changeRef,
        key,
      ],
    );
    await audit(
      req.auth.user,
      "operation.requested",
      { type: "operation", id: row!.id },
      {
        number: row!.number,
        action: p.action,
        risk: p.risk,
        decision: p.policy.decision,
        account: t.aws_account,
        account_ref: t.account_ref,
        region: t.region,
        type: t.type,
        resource_id: t.resource_id,
        name: t.name,
        before: p.live,
        requested: { input: { ...p.input, ...(p.input.body ? { body: `${String(p.input.body).length} bytes` } : {}) }, changes: p.changes },
        change_ref: changeRef,
      },
      clientIp(req),
    );
    return this.detail(row!.id, req);
  }

  // Operations (AWS and Splunk) with their state, newest first.
  @Get()
  list(
    @Query("status") status: string | undefined,
    @Query("resourceRow") rowId: string | undefined,
  ) {
    const sts =
      status === "open"
        ? OPEN
        : status === "waiting"
          ? ["pending_approval"]
          : null;
    return query(
      `${LIST} WHERE ($1::text[] IS NULL OR o.status = ANY($1)) AND ($2::uuid IS NULL OR o.resource_row = $2)
       ORDER BY o.requested_at DESC LIMIT 200`,
      [sts, rowId ? uuid(rowId) : null],
    );
  }

  // Whether operations are paused, and by whom.
  @Get("settings")
  async settings() {
    return one(
      "SELECT s.paused, s.paused_at, s.note, u.name AS paused_by, s.override_environments FROM operation_settings s LEFT JOIN users u ON u.id = s.paused_by",
    );
  }

  /** Where an admin may authorize their own operations (ADR-0013). Production can't be listed. */
  @Post("settings/override")
  @Roles("admin")
  async setOverride(@Body() b: B, @Req() req: AuthedRequest) {
    const envs = Array.isArray(b?.environments) ? [...new Set(b.environments.map(String))] : null;
    if (!envs || envs.some((e) => !(OVERRIDABLE as readonly string[]).includes(e)))
      throw new BadRequestException(`Environments are any of ${OVERRIDABLE.join(", ")}. Production can never allow Admin Override.`);
    const before = await overrideEnvironments();
    await query("UPDATE operation_settings SET override_environments = $1", [envs]);
    await audit(req.auth.user, "operation.override_settings", null, { before, after: envs }, clientIp(req));
    return this.settings();
  }

  // Pause or resume all operations (the kill switch; connections being made pause too).
  @Post("settings")
  @Roles("admin")
  async setSettings(@Body() b: B, @Req() req: AuthedRequest) {
    if (typeof b?.paused !== "boolean")
      throw new BadRequestException("paused is true or false.");
    const note = text(b, "note", { optional: true, max: 500 });
    await query(
      "UPDATE operation_settings SET paused = $1, paused_by = $2, paused_at = NOW(), note = $3",
      [b.paused, req.auth.user.id, note],
    );
    await audit(
      req.auth.user,
      b.paused ? "operation.paused_all" : "operation.resumed_all",
      null,
      { note },
      clientIp(req),
    );
    return this.settings();
  }

  // Who may request which action, where. Without a policy everything is denied.
  @Get("policies")
  policies() {
    return query(
      `SELECT p.*, a.account_id AS aws_account, c.name AS customer, u.name AS created_by_name FROM operation_policies p
       LEFT JOIN aws_accounts a ON a.id = p.account_ref LEFT JOIN customers c ON c.id = p.customer_id
       LEFT JOIN users u ON u.id = p.created_by ORDER BY p.created_at`,
    );
  }

  // Add an operation policy (allow or deny).
  @Post("policies")
  @Roles("admin")
  async addPolicy(@Body() b: B, @Req() req: AuthedRequest) {
    const effect = String(b?.effect ?? "");
    if (!["allow", "approve", "deny"].includes(effect))
      throw new BadRequestException("Effect is allow, approve or deny.");
    const roles = Array.isArray(b?.roles)
      ? (b!.roles as unknown[]).map(String)
      : [];
    if (
      !roles.length ||
      roles.some((r) => !["engineer", "soc_lead", "admin"].includes(r))
    )
      throw new BadRequestException(
        "Pick at least one role: engineer, soc_lead, admin.",
      );
    const actions = Array.isArray(b?.actions)
      ? (b!.actions as unknown[]).map(String)
      : [];
    // AWS catalog actions, Splunk service actions (ADR-0011), macro changes (ADR-0012) and configuration file changes
    // (ADR-0014) share one policy table.
    if (actions.some((a) => !ACTION.has(a) && !SPLUNK_ACTION.has(a as SplunkActionId) && !isMacroAction(a) && !isConfigAction(a)))
      throw new BadRequestException("Unknown action.");
    const opt = (k: string, max = 64) => text(b, k, { optional: true, max });
    const accountRef = b?.accountRef ? uuid(String(b.accountRef)) : null;
    const customerId = b?.customerId ? uuid(String(b.customerId)) : null;
    const note = text(b, "note", { max: 500 })!;
    const row = await one<{ id: string }>(
      `INSERT INTO operation_policies (effect, roles, actions, account_ref, region, customer_id, resource_type, environment, note, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
      [
        effect,
        roles,
        actions,
        accountRef,
        opt("region"),
        customerId,
        opt("resourceType"),
        opt("environment")?.toLowerCase() ?? null,
        note,
        req.auth.user.id,
      ],
    );
    await audit(
      req.auth.user,
      "operation.policy_added",
      { type: "operation_policy", id: row!.id },
      { effect, roles, actions, accountRef, customerId, note },
      clientIp(req),
    );
    return row;
  }

  // Remove an operation policy.
  @Delete("policies/:id")
  @Roles("admin")
  async removePolicy(@Param("id") id: string, @Req() req: AuthedRequest) {
    const r = await one<{ note: string }>(
      "DELETE FROM operation_policies WHERE id = $1 RETURNING note",
      [uuid(id)],
    );
    if (!r) throw new NotFoundException();
    await audit(
      req.auth.user,
      "operation.policy_removed",
      { type: "operation_policy", id },
      { note: r.note },
      clientIp(req),
    );
    return { ok: true };
  }

  // ---- Change connections (admin): a separate role per account and tier ----

  // The AWS change roles per account and tier, without their ARNs.
  @Get("connections")
  connections() {
    return changeConnections();
  }

  // The IAM policies to create a change role with: generated from the catalog, limited to the account's Regions.
  @Get("iam")
  @Roles("admin")
  async iam(@Query("accountRef") accountRef: string, @Query("tier") tierQ: string | undefined) {
    const tier = (tierQ ?? "routine") as Tier;
    if (!TIERS.includes(tier)) throw new BadRequestException("Tier is routine, modify or build.");
    const a = await one<{ account_id: string | null; identity: string | null; regions: string[] }>(
      "SELECT account_id, identity, regions FROM aws_accounts WHERE id = $1",
      [uuid(accountRef ?? "")],
    );
    if (!a) throw new NotFoundException();
    const account = a.account_id ?? "<ACCOUNT_ID>";
    const m = a.identity?.match(/^arn:(aws[\w-]*):sts::(\d{12}):assumed-role\/([^/]+)\//);
    const principal = m ? `arn:${m[1]}:iam::${m[2]}:role/${m[3]}` : (a.identity ?? "arn:aws:iam::<OPSX_ACCOUNT>:role/<OPSX_ROLE>");
    const externalId = randomBytes(16).toString("hex");
    return {
      tier,
      role_name: `OpsX-Operator-${tier[0]!.toUpperCase()}${tier.slice(1)}`,
      external_id: externalId,
      permissions: tierPolicy(tier, a.regions, account),
      trust: {
        Version: "2012-10-17",
        Statement: [
          { Effect: "Allow", Principal: { AWS: principal }, Action: "sts:AssumeRole", Condition: { StringEquals: { "sts:ExternalId": externalId } } },
        ],
      },
      deploy_role: tier === "build" ? { name: DEPLOY_ROLE, ...deployRolePolicies(account) } : null,
      note: "If OpsX runs in another AWS account than this role, its own role also needs sts:AssumeRole on this role's ARN.",
    };
  }

  // Register a change role for an account and tier.
  @Post("connections")
  @Roles("admin")
  async addConnection(@Body() b: B, @Req() req: AuthedRequest) {
    const accountRef = uuid(String(b?.accountRef ?? ""));
    const acc = await one<{ account_id: string | null }>(
      "SELECT account_id FROM aws_accounts WHERE id = $1",
      [accountRef],
    );
    if (!acc) throw new BadRequestException("Unknown AWS account.");
    const roleArn = text(b, "roleArn", { max: 2048 })!;
    if (!ROLE_ARN.test(roleArn))
      throw new BadRequestException(
        "Role ARN looks like arn:aws:iam::123456789012:role/OpsX-Operator-Routine.",
      );
    if (acc.account_id && !roleArn.includes(`::${acc.account_id}:`))
      throw new BadRequestException(
        `The role must be in account ${acc.account_id}.`,
      );
    const tier = String(b?.tier ?? "routine") as Tier;
    if (!TIERS.includes(tier)) throw new BadRequestException("Tier is routine, modify or build.");
    const externalId = text(b, "externalId", { max: 1224 })!;
    if (externalId.length < 16)
      throw new BadRequestException(
        "Use an external ID of at least 16 characters.",
      );
    const name = `AWS change · ${acc.account_id ?? accountRef.slice(0, 8)} · ${tier}`;
    try {
      const row = await tx(async (c) => {
        const s = await c.query<{ id: string }>(
          "INSERT INTO secrets (purpose, ciphertext) VALUES ('aws_change_role', $1) RETURNING id",
          [seal(JSON.stringify({ roleArn, externalId }))],
        );
        const k = await c.query<{ id: string }>(
          "INSERT INTO connections (name, kind, host, port, use_tls, secret_id) VALUES ($1, 'aws_change', 'sts.amazonaws.com', 443, true, $2) RETURNING id",
          [name, s.rows[0]!.id],
        );
        return (
          await c.query<{ id: string }>(
            "INSERT INTO aws_change_connections (connection_id, account_ref, tier, created_by) VALUES ($1, $2, $3, $4) RETURNING id",
            [k.rows[0]!.id, accountRef, tier, req.auth.user.id],
          )
        ).rows[0]!;
      });
      await audit(
        req.auth.user,
        "aws_change.created",
        { type: "aws_change_connection", id: row.id },
        { accountRef, tier },
        clientIp(req),
      );
      return row;
    } catch (e) {
      if ((e as { code?: string }).code === "23505")
        throw new BadRequestException(
          "This account already has a change connection of this tier.",
        );
      throw e;
    }
  }

  // Test: assume the role, confirm the account, and ask AWS (DryRun: nothing happens) whether each action is allowed.
  @Post("connections/:id/test")
  @Roles("admin")
  async testConnection(@Param("id") id: string, @Req() req: AuthedRequest) {
    const c = await one<{
      account_ref: string;
      tier: Tier;
      account_id: string | null;
      regions: string[];
    }>(
      `SELECT c.account_ref, c.tier, a.account_id, a.regions FROM aws_change_connections c JOIN aws_accounts a ON a.id = c.account_ref WHERE c.id = $1`,
      [uuid(id)],
    );
    if (!c) throw new NotFoundException();
    const role = await changeRole(c.account_ref, c.tier);
    if (!role) throw new NotFoundException();
    const region = c.regions[0]!;
    const checks: Array<{
      name: string;
      state: "ok" | "warn" | "fail";
      detail: string;
    }> = [];
    const creds = assumeRole(
      {
        mode: "assume_role",
        roleArn: role.roleArn,
        externalId: role.externalId,
      },
      region,
      "opsx-change-test",
    );
    try {
      const who = await new STSClient({
        region,
        requestHandler: HTTP,
        maxAttempts: 1,
        credentials: creds,
      }).send(new GetCallerIdentityCommand({}));
      const same = !c.account_id || who.Account === c.account_id;
      checks.push({
        name: "Assume the change role",
        state: same ? "ok" : "fail",
        detail: same
          ? `Signed in as ${who.Arn}.`
          : `The role is in account ${who.Account}, not ${c.account_id}.`,
      });
    } catch (e) {
      checks.push({
        name: "Assume the change role",
        state: "fail",
        detail: `${errText(e)} Check the trust policy (principal and external ID).`,
      });
    }
    if (checks[0]!.state === "ok" && c.tier !== "routine")
      checks.push({
        name: `${c.tier} actions`,
        state: "ok",
        detail: "Role assumed. These actions aren't dry-run tested (some can't be without a real target); a missing permission makes AWS refuse the operation and nothing changes.",
      });
    if (checks[0]!.state === "ok" && c.tier === "routine") {
      const inst = await one<{ resource_id: string }>(
        "SELECT resource_id FROM aws_resources WHERE account_id = $1 AND region = $2 AND type = 'ec2_instance' AND gone_at IS NULL LIMIT 1",
        [c.account_ref, region],
      );
      const vol = await one<{ resource_id: string }>(
        "SELECT resource_id FROM aws_resources WHERE account_id = $1 AND region = $2 AND type = 'ebs_volume' AND gone_at IS NULL LIMIT 1",
        [c.account_ref, region],
      );
      const ec2 = new EC2Client({
        region,
        requestHandler: HTTP,
        maxAttempts: 1,
        credentials: creds,
      });
      const probes: Array<[string, (() => Promise<unknown>) | null]> = [
        [
          "ec2:StartInstances",
          inst
            ? () =>
                ec2.send(
                  new StartInstancesCommand({
                    InstanceIds: [inst.resource_id],
                    DryRun: true,
                  }),
                )
            : null,
        ],
        [
          "ec2:StopInstances",
          inst
            ? () =>
                ec2.send(
                  new StopInstancesCommand({
                    InstanceIds: [inst.resource_id],
                    DryRun: true,
                  }),
                )
            : null,
        ],
        [
          "ec2:RebootInstances",
          inst
            ? () =>
                ec2.send(
                  new RebootInstancesCommand({
                    InstanceIds: [inst.resource_id],
                    DryRun: true,
                  }),
                )
            : null,
        ],
        [
          "ec2:CreateTags",
          inst
            ? () =>
                ec2.send(
                  new CreateTagsCommand({
                    Resources: [inst.resource_id],
                    Tags: [{ Key: "opsx:test", Value: "dry-run" }],
                    DryRun: true,
                  }),
                )
            : null,
        ],
        [
          "ec2:CreateSnapshot",
          vol
            ? () =>
                ec2.send(
                  new CreateSnapshotCommand({
                    VolumeId: vol.resource_id,
                    DryRun: true,
                  }),
                )
            : null,
        ],
      ];
      for (const [name, run] of probes) {
        if (!run) {
          checks.push({
            name,
            state: "warn",
            detail: `No discovered resource in ${region} to check it against.`,
          });
          continue;
        }
        try {
          await run();
          checks.push({
            name,
            state: "warn",
            detail:
              "AWS answered without the dry-run result; couldn't confirm.",
          });
        } catch (e) {
          const n = (e as { name?: string }).name;
          checks.push(
            n === "DryRunOperation"
              ? {
                  name,
                  state: "ok",
                  detail: "Allowed (checked with DryRun; nothing was changed).",
                }
              : n === "UnauthorizedOperation"
                ? {
                    name,
                    state: "fail",
                    detail: "Not allowed by the role's policy.",
                  }
                : { name, state: "warn", detail: errText(e) },
          );
        }
      }
    }
    const status = checks.some((x) => x.state === "fail")
      ? "fail"
      : checks.some((x) => x.state === "warn")
        ? "partial"
        : "ok";
    await query(
      "UPDATE aws_change_connections SET doctor = $2, doctor_at = NOW() WHERE id = $1",
      [id, JSON.stringify({ status, checks })],
    );
    await audit(
      req.auth.user,
      "aws_change.tested",
      { type: "aws_change_connection", id },
      { status },
      clientIp(req),
    );
    return { status, checks };
  }

  // Switch a change role on or off.
  @Post("connections/:id/enabled")
  @Roles("admin")
  async enableConnection(
    @Param("id") id: string,
    @Body() b: B,
    @Req() req: AuthedRequest,
  ) {
    if (typeof b?.enabled !== "boolean")
      throw new BadRequestException("enabled is true or false.");
    const r = await one(
      "UPDATE aws_change_connections SET enabled = $2 WHERE id = $1 RETURNING id",
      [uuid(id), b.enabled],
    );
    if (!r) throw new NotFoundException();
    await audit(
      req.auth.user,
      b.enabled ? "aws_change.enabled" : "aws_change.disabled",
      { type: "aws_change_connection", id },
      {},
      clientIp(req),
    );
    return { ok: true };
  }

  // Remove a change role from OpsX.
  @Delete("connections/:id")
  @Roles("admin")
  async removeConnection(@Param("id") id: string, @Req() req: AuthedRequest) {
    const c = await one<{ connection_id: string; account_ref: string }>(
      "SELECT connection_id, account_ref FROM aws_change_connections WHERE id = $1",
      [uuid(id)],
    );
    if (!c) throw new NotFoundException();
    const running = await one(
      "SELECT 1 FROM operations WHERE account_ref = $1 AND status = ANY($2) LIMIT 1",
      [c.account_ref, ACTIVE],
    );
    if (running)
      throw new BadRequestException(
        "An operation is running on this account; remove the connection after it ends.",
      );
    await tx(async (q) => {
      const k = await q.query<{ secret_id: string | null }>(
        "DELETE FROM connections WHERE id = $1 RETURNING secret_id",
        [c.connection_id],
      );
      if (k.rows[0]?.secret_id)
        await q.query("DELETE FROM secrets WHERE id = $1", [
          k.rows[0].secret_id,
        ]);
    });
    await audit(
      req.auth.user,
      "aws_change.deleted",
      { type: "aws_change_connection", id },
      {},
      clientIp(req),
    );
    return { ok: true };
  }

  // ---- One operation ----

  // One operation: request, risk, approvals, steps, result and what was read back.
  @Get(":id")
  async detail(@Param("id") id: string, @Req() req: AuthedRequest) {
    const o = await one<Record<string, unknown> & OverrideTarget & { requested_by: string; status: string; risk: string }>(
      `${LIST.replace("SELECT o.id,", "SELECT o.input, o.preview, o.result, o.steps, o.state_hash, o.change_ref, o.expires_at, o.id,")} WHERE o.id = $1`,
      [uuid(id)],
    );
    if (!o) throw new NotFoundException();
    const decisions = await query(
      "SELECT p.decision, p.note, p.at, p.environment, u.name FROM operation_approvals p JOIN users u ON u.id = p.user_id WHERE p.operation_id = $1 ORDER BY p.at",
      [id],
    );
    // Whether the signed-in admin may authorize this, their own request, with an Admin Override (ADR-0013).
    let override: { allowed: boolean; reason: string | null; environment: string | null } | null = null;
    if (req.auth.user.role === "admin" && o.requested_by === req.auth.user.id && o.status === "pending_approval") {
      const environment = await operationEnvironment(o);
      const reason = overrideProblem({ role: "admin", userId: req.auth.user.id, requestedBy: o.requested_by, status: o.status, risk: o.risk, environment, allowed: await overrideEnvironments() });
      override = { allowed: !reason, reason, environment };
    }
    return { ...o, decisions, override };
  }

  /** An admin authorizes their own operation (permitted environments only). Recorded as an override, not an approval. */
  @Post(":id/override")
  @Roles("admin")
  async adminOverride(@Param("id") id: string, @Body() b: B, @Req() req: AuthedRequest) {
    if (b?.confirm !== true) throw new BadRequestException("Confirm that you are authorizing your own operation with an Admin Override.");
    const reason = text(b, "reason", { max: 1000 });
    if (!reason || reason.length < MIN_REASON) throw new BadRequestException(`Give a reason (at least ${MIN_REASON} characters).`);
    const o = await one<OverrideTarget & { id: string; number: number; requested_by: string; status: string; risk: string; resource_name: string | null; resource_type: string; customer_id: string | null; customer: string | null }>(
      "SELECT id, number, target_kind, action, resource_id, resource_row, resource_type, resource_name, customer_id, customer, requested_by, status, risk FROM operations WHERE id = $1",
      [uuid(id)],
    );
    if (!o) throw new NotFoundException();
    const environment = await operationEnvironment(o);
    const problem = overrideProblem({ role: req.auth.user.role, userId: req.auth.user.id, requestedBy: o.requested_by, status: o.status, risk: o.risk, environment, allowed: await overrideEnvironments() });
    if (problem) throw new ForbiddenException(problem);
    await tx(async (c) => {
      const cur = (await c.query<{ status: string }>("SELECT status FROM operations WHERE id = $1 FOR UPDATE", [o.id])).rows[0];
      if (cur?.status !== "pending_approval") throw new BadRequestException("This operation isn't waiting for a decision any more.");
      // The trigger re-checks: admin, own operation, not critical, environment permitted and not production, reason.
      await c.query("INSERT INTO operation_approvals (operation_id, user_id, decision, note, environment) VALUES ($1, $2, 'override', $3, $4)", [o.id, req.auth.user.id, reason, environment]);
      await c.query("UPDATE operations SET status = 'queued' WHERE id = $1", [o.id]);
    });
    await audit(req.auth.user, "operation.admin_override", { type: "operation", id: o.id }, {
      number: o.number, action: o.action, target_kind: o.target_kind, type: o.resource_type, resource_id: o.resource_id, name: o.resource_name,
      environment, risk: o.risk, reason, customer_id: o.customer_id, customer: o.customer,
    }, clientIp(req));
    return this.detail(o.id, req);
  }

  // Approve an operation. Nobody approves their own; a critical one needs two people, each with their password.
  @Post(":id/approve")
  @Roles("soc_lead", "admin")
  approve(@Param("id") id: string, @Body() b: B, @Req() req: AuthedRequest) {
    return this.decideOn(id, "approve", b, req);
  }

  // Reject a waiting operation with a reason.
  @Post(":id/reject")
  @Roles("soc_lead", "admin")
  reject(@Param("id") id: string, @Body() b: B, @Req() req: AuthedRequest) {
    return this.decideOn(id, "reject", b, req);
  }

  private async decideOn(
    id: string,
    decision: "approve" | "reject",
    b: B,
    req: AuthedRequest,
  ) {
    const note = text(b, "note", { optional: true, max: 1000 });
    // Critical actions: each approver confirms with their password again (ADR-0010 rule 3), so an unlocked browser
    // alone can't approve one. Checked before the transaction: a wrong password must still be counted and audited.
    let confirmed = false;
    if (decision === "approve") {
      const pre = await one<{ risk: string; status: string; requested_by: string }>(
        "SELECT risk, status, requested_by FROM operations WHERE id = $1",
        [uuid(id)],
      );
      if (pre?.risk === "critical" && pre.status === "pending_approval" && pre.requested_by !== req.auth.user.id) {
        // Nothing typed isn't a guess: ask for it without counting towards the lock.
        if (typeof b?.password !== "string" || !b.password)
          throw new ForbiddenException("This is a critical operation: enter your current password to approve it.");
        const check = await checkPassword(req.auth.user, b.password);
        if (check.result !== "ok") {
          await audit(req.auth.user, "operation.approve_refused", { type: "operation", id }, { reason: check.result === "locked" ? "locked" : "wrong password" }, clientIp(req));
          throw new ForbiddenException(check.result === "locked" ? LOCKED_TEXT : "This is a critical operation: enter your current password to approve it.");
        }
        confirmed = true;
      }
    }
    const out = await tx(async (c) => {
      const o = (
        await c.query<{
          status: string;
          requested_by: string;
          approvals_needed: number;
          number: number;
          risk: string;
        }>(
          "SELECT status, requested_by, approvals_needed, number, risk FROM operations WHERE id = $1 FOR UPDATE",
          [uuid(id)],
        )
      ).rows[0];
      if (!o) throw new NotFoundException();
      if (o.status !== "pending_approval")
        throw new BadRequestException(
          "This operation isn't waiting for a decision.",
        );
      if (o.requested_by === req.auth.user.id)
        throw new ForbiddenException(
          req.auth.user.role === "admin"
            ? "Nobody approves their own request. As an admin you can use Admin Override, in permitted environments only."
            : "Nobody decides on their own request.",
        );
      if (decision === "approve" && o.risk === "critical" && !confirmed)
        throw new ForbiddenException("This is a critical operation: enter your current password to approve it.");
      await c.query(
        `INSERT INTO operation_approvals (operation_id, user_id, decision, note) VALUES ($1, $2, $3, $4)
         ON CONFLICT (operation_id, user_id) DO UPDATE SET decision = EXCLUDED.decision, note = EXCLUDED.note, at = NOW()`,
        [id, req.auth.user.id, decision, note],
      );
      if (decision === "reject") {
        await c.query(
          "UPDATE operations SET status = 'rejected', finished_at = NOW(), error = $2 WHERE id = $1",
          [id, `Rejected${note ? `: ${note}` : "."}`],
        );
        return { number: o.number, status: "rejected" };
      }
      const n = (
        await c.query<{ n: number }>(
          "SELECT count(*)::int AS n FROM operation_approvals WHERE operation_id = $1 AND decision = 'approve'",
          [id],
        )
      ).rows[0]!.n;
      const status = n >= o.approvals_needed ? "queued" : "pending_approval";
      if (status === "queued")
        await c.query("UPDATE operations SET status = 'queued' WHERE id = $1", [
          id,
        ]);
      return { number: o.number, status };
    });
    await audit(
      req.auth.user,
      decision === "approve" ? "operation.approved" : "operation.rejected",
      { type: "operation", id },
      { number: out.number, note, status: out.status },
      clientIp(req),
    );
    return this.detail(id, req);
  }

  // Cancel an operation that hasn't started.
  @Post(":id/cancel")
  async cancel(@Param("id") id: string, @Req() req: AuthedRequest) {
    const o = await one<{
      requested_by: string;
      status: string;
      number: number;
    }>("SELECT requested_by, status, number FROM operations WHERE id = $1", [
      uuid(id),
    ]);
    if (!o) throw new NotFoundException();
    if (o.requested_by !== req.auth.user.id && !isLead(req))
      throw new ForbiddenException(
        "Only the requester or a SOC lead can cancel.",
      );
    const r = await one(
      "UPDATE operations SET status = 'cancelled', finished_at = NOW() WHERE id = $1 AND status IN ('pending_approval', 'queued') RETURNING id",
      [id],
    );
    if (!r)
      throw new BadRequestException(
        "It has already started or ended; a running operation can't be cancelled halfway.",
      );
    await audit(
      req.auth.user,
      "operation.cancelled",
      { type: "operation", id },
      { number: o.number },
      clientIp(req),
    );
    return this.detail(id, req);
  }
}
