import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query } from "@nestjs/common";
import {
  CANCEL_SIGNAL,
  can,
  CreateOperationBody,
  DECIDED_SIGNAL,
  DecideOperationBody,
  KillSwitchBody,
  OPEN_STATUSES,
  OPERATIONS_TASK_QUEUE,
  operationWorkflowId,
  OperationPolicyBody,
  OperatorTiersBody,
  PreviewOperationBody,
  RESUME_SIGNAL,
  WORKFLOWS,
  type CatalogAction,
  type ConnRef,
  type KillSwitchState,
  type OperationDetail,
  type OperationPolicyRow,
  type OperationPreview,
  type OperationRow,
  type OpRef,
  type PreviewOutput,
  type Role,
} from "@opsx/contracts";
import {
  ACTION,
  ACTIONS,
  decide,
  demoInstanceTemplate,
  environmentOf,
  OPERATOR_ROLE,
  operatorPolicy,
  operatorRoleArn,
  operatorTemplate,
  riskOf,
  TIER_LABEL,
  TIERS,
  type PolicyRule,
  type Risk,
  type Tier,
} from "@opsx/operations";
import { isUuid, type Tx } from "@opsx/db";
import { Auth } from "./auth/guard";
import { ctxOf, fullCtxOf, type AuthContext } from "./auth/session";
import { inContext } from "./db";
import { recordBy } from "./evidence";
import { parse, problems } from "./http";
import { temporal } from "./temporal";

// Operations Studio API (Phase 3). Every write is a request, not an action: the API records it and starts the
// OperationWorkflow in the operations worker, the only process that can assume an Operator role. The API itself
// never holds AWS credentials. Risk, environment and the state hash come from OpsX's own read (the preview), never
// from the browser.

const roleOn = (a: AuthContext, tenantId: string): Role[] => [
  ...new Set(a.bindings.filter((b) => b.tenantId === null || b.tenantId === tenantId).map((b) => b.role)),
];

const SELECT_ROW = `
  SELECT o.id, o.number::int AS number, o.tenant_id, t.name AS tenant_name, o.connection_id, e.name AS environment_name,
         o.region, o.resource_type, o.resource_id, o.resource_name, o.action, o.tier, o.risk, o.environment, o.status,
         o.approvals_required,
         (SELECT count(*)::int FROM operation_approvals x WHERE x.operation_id = o.id AND x.decision = 'approve') AS approvals,
         o.requested_by, u.name AS requested_by_name, o.created_at, o.updated_at, o.finished_at, o.error
  FROM operations o JOIN tenants t ON t.id = o.tenant_id JOIN aws_connections c ON c.id = o.connection_id
  JOIN environments e ON e.id = c.environment_id JOIN users u ON u.id = o.requested_by`;

const rulesOf = (tx: Tx, tenantId: string) =>
  tx.query<PolicyRule>(
    `SELECT id, effect, roles, actions, connection_id AS "connectionId", region, resource_type AS "resourceType", environment, note
     FROM operation_policies WHERE tenant_id = $1 ORDER BY created_at`,
    [tenantId],
  );

async function signal(operationId: string, name: string): Promise<boolean> {
  try {
    const client = await temporal();
    await client.workflow.getHandle(operationWorkflowId(operationId)).signal(name);
    return true;
  } catch {
    return false;
  }
}

async function getOp(a: AuthContext, id: string): Promise<OperationRow & { input: Record<string, unknown> }> {
  if (!isUuid(id)) throw problems.notFound("That operation");
  const row = await inContext(ctxOf(a), (tx) =>
    tx.one<OperationRow & { input: Record<string, unknown> }>(
      `${SELECT_ROW.replace("o.error", "o.error, o.input")} WHERE o.id = $1`,
      [id],
    ),
  );
  if (!row) throw problems.notFound("That operation");
  return row;
}

interface ConnLite {
  id: string;
  tenant_id: string;
  aws_account_id: string;
  role_arn: string;
  external_id: string;
  region_mode: string;
  regions: string[];
  status: string;
  operator_tiers: string[];
  operator_check: unknown;
  operator_checked_at: string | null;
  last_doctor: { baseIdentity?: string | null } | null;
}

async function getConn(a: AuthContext, id: string): Promise<ConnLite> {
  if (!isUuid(id)) throw problems.notFound("That AWS connection");
  const c = await inContext(ctxOf(a), (tx) => tx.one<ConnLite>("SELECT * FROM aws_connections WHERE id = $1", [id]));
  if (!c) throw problems.notFound("That AWS connection");
  return c;
}

@Controller("operations")
export class OperationsController {
  /** What OpsX can change, and how risky each action is. */
  @Get("catalog")
  catalog(): CatalogAction[] {
    return ACTIONS.map((x) => ({
      id: x.id,
      label: x.label,
      resourceTypes: x.resourceTypes,
      tier: x.tier,
      risk: x.risk,
      fields: x.fields,
      retrySafe: x.retrySafe,
    }));
  }

  /** Reads the resource now (read-only role, in the operations worker) and says what would happen and who must agree. */
  @Post("preview")
  @HttpCode(200)
  async preview(@Auth() a: AuthContext, @Body() body: unknown): Promise<OperationPreview> {
    const b = parse(PreviewOperationBody, body);
    const conn = await getConn(a, b.connectionId);
    if (!can(a.bindings, { kind: "operation.request", tenantId: conn.tenant_id }))
      throw problems.forbidden("Only an Engineer of this customer can prepare a change.");
    const action = ACTION.get(b.action);
    if (!action) throw problems.invalid(`Unknown action ${b.action}.`);
    const ref: ConnRef = { orgId: a.orgId, tenantId: conn.tenant_id, connectionId: conn.id };
    let out: PreviewOutput;
    try {
      const client = await temporal();
      out = await client.workflow.execute(WORKFLOWS.operationPreview, {
        taskQueue: OPERATIONS_TASK_QUEUE,
        workflowId: `operation-preview-${conn.id}-${Date.now()}`,
        args: [
          {
            ref,
            region: b.region,
            resourceType: b.resourceType,
            resourceId: b.resourceId,
            action: b.action,
            input: b.input,
          },
        ],
        workflowExecutionTimeout: "90 seconds",
      });
    } catch (e) {
      throw problems.unavailable(
        `The operations worker didn't answer (${(e as Error).message.slice(0, 160)}). Check that the worker-operations service runs: cli/opsxctl status.`,
      );
    }
    if (!out.ok) throw problems.invalid(out.problem);
    return this.storePreview(a, conn, b, out);
  }

  /** Stores a preview from the worker's read (split out so tests can feed a recorded read without AWS). */
  async storePreview(
    a: AuthContext,
    conn: ConnLite,
    b: { region: string; resourceType: string; resourceId: string; action: string; input: Record<string, unknown> },
    out: Extract<PreviewOutput, { ok: true }>,
  ): Promise<OperationPreview> {
    const action = ACTION.get(b.action)!;
    const env = environmentOf(out.tags);
    const risk = riskOf(action, b.input);
    return inContext(ctxOf(a), async (tx) => {
      const decision = decide(await rulesOf(tx, conn.tenant_id), {
        roles: roleOn(a, conn.tenant_id),
        action: b.action,
        connectionId: conn.id,
        region: b.region,
        resourceType: b.resourceType,
        environment: env.cls,
        risk,
      });
      const p = await tx.one<{ id: string; expires_at: string }>(
        `INSERT INTO operation_previews (org_id, tenant_id, connection_id, region, resource_type, resource_id, resource_name, action,
           input, live, state_hash, plan, risk, environment, environment_reason, previewed_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16) RETURNING id, expires_at`,
        [
          a.orgId,
          conn.tenant_id,
          conn.id,
          b.region,
          b.resourceType,
          b.resourceId,
          out.name,
          b.action,
          JSON.stringify(b.input),
          JSON.stringify(out.live),
          out.stateHash,
          JSON.stringify(out.plan),
          risk,
          env.cls,
          env.reason,
          a.user.id,
        ],
      );
      return {
        id: p!.id,
        expiresAt: p!.expires_at,
        action: b.action,
        label: action.label,
        target: {
          connectionId: conn.id,
          region: b.region,
          resourceType: b.resourceType,
          resourceId: b.resourceId,
          name: out.name,
        },
        live: out.live,
        plan: out.plan,
        risk,
        environment: env.cls,
        environmentReason: env.reason,
        decision,
        operatorMissing: !conn.operator_tiers.includes(action.tier),
      };
    });
  }

  /** Requests the change previewed. Returns at once; the workflow waits for approvals, then prechecks, sends and verifies. */
  @Post()
  @HttpCode(202)
  async request(
    @Auth() a: AuthContext,
    @Body() body: unknown,
  ): Promise<{ id: string; number: number; status: string; duplicate: boolean }> {
    const b = parse(CreateOperationBody, body);
    const made = await inContext(ctxOf(a), async (tx) => {
      const p = await tx.one<{
        tenant_id: string;
        connection_id: string;
        region: string;
        resource_type: string;
        resource_id: string;
        resource_name: string | null;
        action: string;
        input: Record<string, unknown>;
        live: Record<string, unknown>;
        state_hash: string;
        plan: unknown;
        risk: string;
        environment: "production" | "non_production";
        environment_reason: string;
        previewed_by: string;
        expired: boolean;
      }>("SELECT *, expires_at < now() AS expired FROM operation_previews WHERE id = $1", [b.previewId]);
      if (!p) throw problems.notFound("That preview");
      if (!can(a.bindings, { kind: "operation.request", tenantId: p.tenant_id }))
        throw problems.forbidden("Only an Engineer of this customer can request a change.");
      if (p.previewed_by !== a.user.id) throw problems.forbidden("Request a change from your own preview.");
      const dup = await tx.one<{ id: string; number: number; status: string }>(
        "SELECT id, number::int AS number, status FROM operations WHERE tenant_id = $1 AND requested_by = $2 AND idempotency_key = $3",
        [p.tenant_id, a.user.id, b.idempotencyKey],
      );
      if (dup) return { ...dup, duplicate: true, start: false, tenantId: p.tenant_id };
      if (p.expired)
        throw problems.conflict(
          "The preview is older than 15 minutes: preview again so the change is based on what AWS shows now.",
        );
      const action = ACTION.get(p.action)!;
      const decision = decide(await rulesOf(tx, p.tenant_id), {
        roles: roleOn(a, p.tenant_id),
        action: p.action,
        connectionId: p.connection_id,
        region: p.region,
        resourceType: p.resource_type,
        environment: p.environment,
        risk: p.risk as Risk,
      });
      if (decision.decision === "deny") {
        await recordBy(tx, a, {
          tenantId: p.tenant_id,
          action: "operation.denied",
          targetType: "aws_resource",
          targetId: p.resource_id,
          outcome: "denied",
          detail: { action: p.action, region: p.region, reason: decision.reason },
        });
        return { denied: decision.reason };
      }
      const conn = await tx.one<{ operator_tiers: string[] }>(
        "SELECT operator_tiers FROM aws_connections WHERE id = $1",
        [p.connection_id],
      );
      if (!conn?.operator_tiers.includes(action.tier))
        throw problems.conflict(
          `The ${action.tier} Operator role isn't enabled on this connection yet. A Tenant Admin deploys it and checks it in the connection's Setup tab.`,
        );
      const op = await tx.one<{ id: string; number: number; status: string }>(
        `INSERT INTO operations (org_id, tenant_id, connection_id, region, resource_type, resource_id, resource_name, action, tier, input,
           risk, environment, environment_reason, state_hash, plan, decision, approvals_required, security_admin_required, requested_by,
           idempotency_key, status, before_state)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22)
         RETURNING id, number::int AS number, status`,
        [
          a.orgId,
          p.tenant_id,
          p.connection_id,
          p.region,
          p.resource_type,
          p.resource_id,
          p.resource_name,
          p.action,
          action.tier,
          JSON.stringify(p.input),
          p.risk,
          p.environment,
          p.environment_reason,
          p.state_hash,
          JSON.stringify(p.plan),
          JSON.stringify(decision),
          decision.approvals,
          decision.securityAdmin,
          a.user.id,
          b.idempotencyKey,
          decision.approvals ? "awaiting_approval" : "ready",
          JSON.stringify(p.live),
        ],
      );
      await tx.query("UPDATE operations SET workflow_id = $2 WHERE id = $1", [op!.id, operationWorkflowId(op!.id)]);
      await tx.query(
        "INSERT INTO operation_steps (operation_id, org_id, tenant_id, name, detail) VALUES ($1, $2, $3, 'requested', $4)",
        [
          op!.id,
          a.orgId,
          p.tenant_id,
          decision.approvals ? `${decision.reason} Waiting for approval.` : decision.reason,
        ],
      );
      await recordBy(tx, a, {
        tenantId: p.tenant_id,
        action: "operation.requested",
        targetType: "operation",
        targetId: op!.id,
        outcome: "succeeded",
        detail: {
          number: op!.number,
          action: p.action,
          resource: { type: p.resource_type, id: p.resource_id, name: p.resource_name },
          region: p.region,
          risk: p.risk,
          environment: p.environment,
          approvalsRequired: decision.approvals,
          rule: decision.rule,
        },
      });
      return { ...op!, duplicate: false, start: true, tenantId: p.tenant_id };
    });
    if ("denied" in made) throw problems.forbidden(made.denied);
    if (made.start) {
      try {
        const client = await temporal();
        await client.workflow.start(WORKFLOWS.operationRun, {
          taskQueue: OPERATIONS_TASK_QUEUE,
          workflowId: operationWorkflowId(made.id),
          workflowIdConflictPolicy: "USE_EXISTING",
          args: [{ orgId: a.orgId, tenantId: made.tenantId, operationId: made.id } satisfies OpRef],
        });
      } catch (e) {
        await inContext(ctxOf(a), async (tx) => {
          const closed = await tx.one<{ id: string }>(
            `UPDATE operations SET status = 'failed', error = $2, finished_at = now(), updated_at = now()
             WHERE id = $1 AND status IN ('awaiting_approval', 'ready') RETURNING id`,
            [
              made.id,
              "The job service (Temporal) wasn't reachable, so the request was never started. Nothing was sent to AWS.",
            ],
          );
          if (closed)
            await recordBy(tx, a, {
              tenantId: made.tenantId,
              action: "operation.failed",
              targetType: "operation",
              targetId: made.id,
              outcome: "failed",
              detail: { reason: "job service unreachable" },
            });
        });
        throw problems.unavailable(
          `The job service (Temporal) isn't reachable (${(e as Error).message.slice(0, 120)}). Nothing was sent to AWS.`,
        );
      }
    }
    return { id: made.id, number: made.number, status: made.status, duplicate: made.duplicate };
  }

  @Get()
  async list(
    @Auth() a: AuthContext,
    @Query("status") status?: string,
    @Query("resource") resource?: string,
  ): Promise<OperationRow[]> {
    const open = status === "open";
    return inContext(ctxOf(a), (tx) =>
      tx.query<OperationRow>(
        `${SELECT_ROW} WHERE ($1::boolean IS FALSE OR o.status = ANY ($2)) AND ($3::text IS NULL OR o.resource_id = $3)
         ORDER BY o.created_at DESC LIMIT 200`,
        [open, OPEN_STATUSES, resource ?? null],
      ),
    );
  }

  // --- Policies (Security Admin) ------------------------------------------------------------------------------------

  @Get("policies")
  policies(@Auth() a: AuthContext): Promise<OperationPolicyRow[]> {
    return inContext(ctxOf(a), (tx) =>
      tx.query<OperationPolicyRow>(
        `SELECT p.id, p.tenant_id, t.name AS tenant_name, p.effect, p.roles, p.actions, p.connection_id, p.region, p.resource_type,
                p.environment, p.note, p.created_at
         FROM operation_policies p JOIN tenants t ON t.id = p.tenant_id ORDER BY t.name, p.created_at`,
      ),
    );
  }

  @Post("policies")
  async addPolicy(@Auth() a: AuthContext, @Body() body: unknown): Promise<{ id: string }> {
    const b = parse(OperationPolicyBody, body);
    if (!can(a.bindings, { kind: "operation.policy.manage", tenantId: b.tenantId }))
      throw problems.forbidden("Only a Security Admin manages operation policies.");
    for (const x of b.actions) if (!ACTION.get(x)) throw problems.invalid(`Unknown action ${x}.`);
    return inContext(ctxOf(a), async (tx) => {
      const t = await tx.one("SELECT id FROM tenants WHERE id = $1", [b.tenantId]);
      if (!t) throw problems.notFound("That customer");
      if (
        b.connectionId &&
        !(await tx.one("SELECT id FROM aws_connections WHERE id = $1 AND tenant_id = $2", [b.connectionId, b.tenantId]))
      )
        throw problems.notFound("That AWS connection");
      const r = await tx.one<{ id: string }>(
        `INSERT INTO operation_policies (org_id, tenant_id, effect, roles, actions, connection_id, region, resource_type, environment, note, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
        [
          a.orgId,
          b.tenantId,
          b.effect,
          b.roles,
          b.actions,
          b.connectionId,
          b.region,
          b.resourceType,
          b.environment,
          b.note,
          a.user.id,
        ],
      );
      await recordBy(tx, a, {
        tenantId: b.tenantId,
        action: "operation.policy_added",
        targetType: "operation_policy",
        targetId: r!.id,
        outcome: "succeeded",
        detail: b,
      });
      return r!;
    });
  }

  @Delete("policies/:id")
  async removePolicy(@Auth() a: AuthContext, @Param("id") id: string): Promise<{ removed: true }> {
    if (!isUuid(id)) throw problems.notFound("That policy");
    return inContext(ctxOf(a), async (tx) => {
      const p = await tx.one<{ tenant_id: string; effect: string; note: string }>(
        "SELECT tenant_id, effect, note FROM operation_policies WHERE id = $1",
        [id],
      );
      if (!p) throw problems.notFound("That policy");
      if (!can(a.bindings, { kind: "operation.policy.manage", tenantId: p.tenant_id }))
        throw problems.forbidden("Only a Security Admin manages operation policies.");
      await tx.query("DELETE FROM operation_policies WHERE id = $1", [id]);
      await recordBy(tx, a, {
        tenantId: p.tenant_id,
        action: "operation.policy_removed",
        targetType: "operation_policy",
        targetId: id,
        outcome: "succeeded",
        detail: p,
      });
      return { removed: true as const };
    });
  }

  // --- Kill switch (Platform Admin) ----------------------------------------------------------------------------------

  @Get("kill-switch")
  killSwitch(@Auth() a: AuthContext): Promise<KillSwitchState> {
    return inContext(fullCtxOf(a), async (tx) => {
      const o = await tx.one<{
        operations_paused: boolean;
        operations_paused_at: string | null;
        name: string | null;
        operations_pause_reason: string | null;
      }>(
        `SELECT o.operations_paused, o.operations_paused_at, u.name, o.operations_pause_reason
         FROM organizations o LEFT JOIN users u ON u.id = o.operations_paused_by WHERE o.id = $1`,
        [a.orgId],
      );
      return {
        paused: o!.operations_paused,
        pausedAt: o!.operations_paused_at,
        pausedBy: o!.name,
        reason: o!.operations_pause_reason,
      };
    });
  }

  @Put("kill-switch")
  async setKillSwitch(@Auth() a: AuthContext, @Body() body: unknown): Promise<KillSwitchState> {
    const b = parse(KillSwitchBody, body);
    if (!can(a.bindings, { kind: "operations.kill_switch" }))
      throw problems.forbidden("Only a Platform Admin uses the kill switch.");
    const paused = await inContext(fullCtxOf(a), async (tx) => {
      await tx.query(
        `UPDATE organizations SET operations_paused = $2, operations_paused_at = CASE WHEN $2 THEN now() ELSE NULL END,
           operations_paused_by = CASE WHEN $2 THEN $3::uuid ELSE NULL END, operations_pause_reason = CASE WHEN $2 THEN $4 ELSE NULL END
         WHERE id = $1`,
        [a.orgId, b.paused, a.user.id, b.reason ?? null],
      );
      await recordBy(tx, a, {
        tenantId: null,
        action: b.paused ? "operations.paused" : "operations.resumed",
        targetType: "organization",
        targetId: a.orgId,
        outcome: "succeeded",
        detail: { reason: b.reason ?? null },
      });
      return b.paused ? [] : tx.query<{ id: string }>("SELECT id FROM operations WHERE status = 'paused'");
    });
    // Waiting operations continue at once (they also re-check every 5 minutes on their own).
    for (const p of paused) await signal(p.id, RESUME_SIGNAL);
    return this.killSwitch(a);
  }

  // --- Operator roles (Tenant Admin) ---------------------------------------------------------------------------------

  /** The CloudFormation the customer's administrator deploys, plus the demo instance template. */
  @Get("operator/:connectionId")
  async operatorSetup(@Auth() a: AuthContext, @Param("connectionId") id: string) {
    const c = await getConn(a, id);
    const regions = c.region_mode === "list" ? c.regions : null;
    const base = c.last_doctor?.baseIdentity ?? null;
    const raw = base && /^arn:/.test(base) ? base : null;
    return {
      tiers: TIERS.map((t) => ({
        tier: t,
        label: TIER_LABEL[t],
        roleName: OPERATOR_ROLE[t],
        roleArn: operatorRoleArn(c.aws_account_id, t),
        enabled: c.operator_tiers.includes(t),
        permissionsPolicy: operatorPolicy(t, regions),
      })),
      cloudFormation: raw
        ? operatorTemplate({ callerArn: raw, externalId: c.external_id, regions, tiers: [...TIERS] })
        : null,
      demoInstance: demoInstanceTemplate(),
      check: c.operator_check,
      checkedAt: c.operator_checked_at,
      note: raw
        ? null
        : "Run the connection doctor first: the Operator roles must trust OpsX's own AWS identity, which the doctor finds.",
    };
  }

  /** Checks the Operator roles by assuming each once (no change), then enables exactly the tiers that passed. */
  @Post("operator/:connectionId")
  @HttpCode(200)
  async operatorEnable(@Auth() a: AuthContext, @Param("connectionId") id: string, @Body() body: unknown) {
    const c = await getConn(a, id);
    if (!can(a.bindings, { kind: "environment.manage", tenantId: c.tenant_id }))
      throw problems.forbidden("Only a Tenant Admin of this customer (or a Platform Admin) enables Operator roles.");
    const b = parse(OperatorTiersBody, body);
    let check: { tier: Tier; ok: boolean; arn: string; error: string | null }[] = [];
    if (b.tiers.length) {
      try {
        const client = await temporal();
        check = await client.workflow.execute(WORKFLOWS.operatorCheck, {
          taskQueue: OPERATIONS_TASK_QUEUE,
          workflowId: `operator-check-${id}-${Date.now()}`,
          args: [{ orgId: a.orgId, tenantId: c.tenant_id, connectionId: c.id } satisfies ConnRef, b.tiers],
          workflowExecutionTimeout: "90 seconds",
        });
      } catch (e) {
        throw problems.unavailable(
          `The operations worker didn't answer (${(e as Error).message.slice(0, 160)}). Check that worker-operations runs.`,
        );
      }
    }
    const enabled = check.filter((x) => x.ok).map((x) => x.tier);
    await inContext(ctxOf(a), async (tx) => {
      await tx.query(
        "UPDATE aws_connections SET operator_tiers = $2, operator_check = $3, operator_checked_at = now() WHERE id = $1",
        [id, enabled, JSON.stringify(check)],
      );
      await recordBy(tx, a, {
        tenantId: c.tenant_id,
        action: "aws.operator_tiers_set",
        targetType: "aws_connection",
        targetId: id,
        outcome: enabled.length === b.tiers.length ? "succeeded" : "failed",
        detail: { requested: b.tiers, enabled, check },
      });
    });
    return { enabled, check };
  }

  // --- One operation -----------------------------------------------------------------------------------------------

  @Get(":id")
  async one(@Auth() a: AuthContext, @Param("id") id: string): Promise<OperationDetail> {
    if (!isUuid(id)) throw problems.notFound("That operation");
    return inContext(ctxOf(a), async (tx) => {
      const o = await tx.one<OperationDetail>(
        `${SELECT_ROW.replace(
          "o.error",
          "o.error, o.input, o.plan, o.decision, o.environment_reason, o.security_admin_required, o.before_state, o.after_state, o.result, o.expires_at, o.approved_at, o.sent_at",
        )} WHERE o.id = $1`,
        [id],
      );
      if (!o) throw problems.notFound("That operation");
      o.decisions = await tx.query(
        `SELECT a.user_id, u.name, a.decision, a.note, a.decided_at FROM operation_approvals a JOIN users u ON u.id = a.user_id
         WHERE a.operation_id = $1 ORDER BY a.decided_at`,
        [id],
      );
      o.steps = await tx.query("SELECT at, name, detail FROM operation_steps WHERE operation_id = $1 ORDER BY id", [
        id,
      ]);
      o.cloudtrail = await tx.query(
        `SELECT event_time, event_name, outcome, error_code, region FROM aws_cloudtrail_events
         WHERE connection_id = $1 AND actor LIKE $2 ORDER BY event_time`,
        [o.connection_id, `%/opsx-op-${o.number}`],
      );
      const open = (OPEN_STATUSES as readonly string[]).includes(o.status);
      o.can = {
        approve:
          o.status === "awaiting_approval" &&
          o.requested_by !== a.user.id &&
          !o.decisions.some((d) => d.user_id === a.user.id) &&
          can(a.bindings, { kind: "operation.approve", tenantId: o.tenant_id }),
        cancel:
          open &&
          !["executing", "verifying"].includes(o.status) &&
          (o.requested_by === a.user.id || can(a.bindings, { kind: "operation.approve", tenantId: o.tenant_id })),
      };
      return o;
    });
  }

  @Post(":id/approve")
  @HttpCode(200)
  approve(@Auth() a: AuthContext, @Param("id") id: string, @Body() body: unknown) {
    return this.decide(a, id, "approve", parse(DecideOperationBody, body ?? {}).note ?? null);
  }

  @Post(":id/reject")
  @HttpCode(200)
  reject(@Auth() a: AuthContext, @Param("id") id: string, @Body() body: unknown) {
    return this.decide(a, id, "reject", parse(DecideOperationBody, body ?? {}).note ?? null);
  }

  private async decide(a: AuthContext, id: string, decision: "approve" | "reject", note: string | null) {
    const op = await getOp(a, id);
    if (!can(a.bindings, { kind: "operation.approve", tenantId: op.tenant_id }))
      throw problems.forbidden("Only an Approver or Security Admin of this customer can decide.");
    if (op.requested_by === a.user.id)
      throw problems.forbidden("You requested this change: another person must approve or reject it.");
    if (op.status !== "awaiting_approval")
      throw problems.conflict(`This operation is ${op.status.replace("_", " ")}; it no longer takes approvals.`);
    await inContext(ctxOf(a), async (tx) => {
      const already = await tx.one("SELECT 1 FROM operation_approvals WHERE operation_id = $1 AND user_id = $2", [
        id,
        a.user.id,
      ]);
      if (already) throw problems.conflict("You already decided on this operation.");
      await tx.query(
        `INSERT INTO operation_approvals (operation_id, org_id, tenant_id, user_id, requested_by, decision, roles, note)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [id, a.orgId, op.tenant_id, a.user.id, op.requested_by, decision, roleOn(a, op.tenant_id), note],
      );
      await tx.query(
        "INSERT INTO operation_steps (operation_id, org_id, tenant_id, name, detail) VALUES ($1, $2, $3, $4, $5)",
        [
          id,
          a.orgId,
          op.tenant_id,
          decision === "approve" ? "approval" : "rejection",
          `${a.user.name}${note ? `: ${note}` : ""}`,
        ],
      );
      await recordBy(tx, a, {
        tenantId: op.tenant_id,
        action: decision === "approve" ? "operation.approved" : "operation.rejected_by_user",
        targetType: "operation",
        targetId: id,
        outcome: "succeeded",
        detail: { number: op.number, note },
      });
    });
    const delivered = await signal(id, DECIDED_SIGNAL);
    return { recorded: true, delivered };
  }

  @Post(":id/cancel")
  @HttpCode(202)
  async cancel(@Auth() a: AuthContext, @Param("id") id: string) {
    const op = await getOp(a, id);
    const mine = op.requested_by === a.user.id;
    if (!mine && !can(a.bindings, { kind: "operation.approve", tenantId: op.tenant_id }))
      throw problems.forbidden("Only the requester or an approver can cancel.");
    if (!["awaiting_approval", "ready", "paused"].includes(op.status))
      throw problems.conflict(
        op.status === "executing" || op.status === "verifying"
          ? "It has been sent to AWS already: it can't be cancelled, only followed to its result."
          : `This operation is already ${op.status}.`,
      );
    await inContext(ctxOf(a), (tx) =>
      recordBy(tx, a, {
        tenantId: op.tenant_id,
        action: "operation.cancel_requested",
        targetType: "operation",
        targetId: id,
        outcome: "succeeded",
        detail: { number: op.number },
      }),
    );
    if (!(await signal(id, CANCEL_SIGNAL)))
      throw problems.unavailable("The job service (Temporal) isn't reachable; try again.");
    return { requested: true };
  }
}
