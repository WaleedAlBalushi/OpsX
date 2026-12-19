import { randomBytes } from "node:crypto";
import { Body, Controller, Get, HttpCode, Param, Patch, Post } from "@nestjs/common";
import {
  awsDiscoveryWorkflowId,
  can,
  CreateAwsConnectionBody,
  DISCOVERY_TASK_QUEUE,
  REFRESH_SIGNAL,
  UpdateAwsConnectionBody,
  WORKFLOWS,
  type AwsConnectionRow,
  type AwsDoctorReport,
  type AwsSetupKit,
  type ConnRef,
  type CoverageRow,
  type LedgerRow,
  type RegionRow,
} from "@opsx/contracts";
import { billingStatement, collector, monitorTask, policyDocument, roleTemplate, trustPolicy } from "@opsx/aws";
import { isUuid } from "@opsx/db";
import { Auth } from "./auth/guard";
import { ctxOf, type AuthContext } from "./auth/session";
import { inContext } from "./db";
import { recordBy } from "./evidence";
import { parse, problems } from "./http";
import { temporal } from "./temporal";

// AWS connections (Phase 2a). The API never holds AWS credentials: the doctor and discovery run in the discovery
// worker (Temporal queue opsx-discovery); the API starts them and reads what they stored.

const SELECT = `
  SELECT c.id, c.tenant_id, t.name AS tenant_name, c.environment_id, e.name AS environment_name, c.aws_account_id,
         c.role_arn, c.external_id, c.home_region, c.region_mode, c.regions, c.enabled_regions, c.status, c.paused,
         c.last_doctor, c.last_doctor_at, c.budget_calls_per_day, c.budget_usd_per_day::text,
         c.billing_enabled, c.ce_requests_per_day, c.billing_refreshed_at,
         (SELECT count(*)::int FROM aws_resources r WHERE r.connection_id = c.id AND r.gone_at IS NULL) AS resources,
         (SELECT max(last_success) FROM aws_coverage v WHERE v.connection_id = c.id) AS last_success,
         (SELECT coalesce(sum(calls), 0)::int FROM api_call_ledger l WHERE l.connection_id = c.id
            AND l.day = (now() AT TIME ZONE 'UTC')::date) AS calls_today,
         (SELECT coalesce(sum(est_usd), 0)::text FROM api_call_ledger l WHERE l.connection_id = c.id
            AND l.day = (now() AT TIME ZONE 'UTC')::date) AS usd_today
  FROM aws_connections c JOIN tenants t ON t.id = c.tenant_id JOIN environments e ON e.id = c.environment_id`;

async function getConn(a: AuthContext, id: string): Promise<AwsConnectionRow> {
  if (!isUuid(id)) throw problems.notFound("That AWS connection");
  const row = await inContext(ctxOf(a), (tx) => tx.one<AwsConnectionRow>(`${SELECT} WHERE c.id = $1`, [id]));
  if (!row) throw problems.notFound("That AWS connection");
  return row;
}

const refOf = (a: AuthContext, c: AwsConnectionRow): ConnRef => ({
  orgId: a.orgId,
  tenantId: c.tenant_id,
  connectionId: c.id,
});

async function ensureDiscovery(ref: ConnRef, kick: boolean): Promise<void> {
  const client = await temporal();
  const handle = await client.workflow.start(WORKFLOWS.awsDiscovery, {
    taskQueue: DISCOVERY_TASK_QUEUE,
    workflowId: awsDiscoveryWorkflowId(ref.connectionId),
    workflowIdConflictPolicy: "USE_EXISTING",
    args: [ref],
  });
  if (kick) await handle.signal(REFRESH_SIGNAL);
}

@Controller("aws/connections")
export class AwsController {
  @Get()
  list(@Auth() a: AuthContext): Promise<AwsConnectionRow[]> {
    return inContext(ctxOf(a), (tx) => tx.query<AwsConnectionRow>(`${SELECT} ORDER BY t.name, e.name`));
  }

  @Post()
  async create(@Auth() a: AuthContext, @Body() body: unknown): Promise<AwsConnectionRow> {
    const b = parse(CreateAwsConnectionBody, body);
    const env = await inContext(ctxOf(a), (tx) =>
      tx.one<{ tenant_id: string; kind: string }>("SELECT tenant_id, kind FROM environments WHERE id = $1", [
        b.environmentId,
      ]),
    );
    if (!env) throw problems.notFound("That environment");
    if (!can(a.bindings, { kind: "environment.manage", tenantId: env.tenant_id }))
      throw problems.forbidden("Only a Tenant Admin of this customer (or a Platform Admin) can connect AWS.");
    if (env.kind !== "aws_account")
      throw problems.invalid("Only an environment of kind “AWS account” can have an AWS connection.");
    if (b.regionMode === "list" && !b.regions.includes(b.homeRegion)) b.regions = [b.homeRegion, ...b.regions];
    const externalId = randomBytes(24).toString("hex");
    const roleArn = `arn:aws:iam::${b.awsAccountId}:role/${b.roleName}`;
    return inContext(ctxOf(a), async (tx) => {
      const r = await tx.one<{ id: string }>(
        `INSERT INTO aws_connections (org_id, tenant_id, environment_id, aws_account_id, role_arn, external_id, home_region,
           region_mode, regions, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
        [
          a.orgId,
          env.tenant_id,
          b.environmentId,
          b.awsAccountId,
          roleArn,
          externalId,
          b.homeRegion,
          b.regionMode,
          b.regions,
          a.user.id,
        ],
      );
      await recordBy(tx, a, {
        tenantId: env.tenant_id,
        action: "aws.connection_created",
        targetType: "aws_connection",
        targetId: r!.id,
        outcome: "succeeded",
        detail: {
          account: b.awsAccountId,
          role: roleArn,
          homeRegion: b.homeRegion,
          regionMode: b.regionMode,
          regions: b.regions,
        },
      });
      return (await tx.one<AwsConnectionRow>(`${SELECT} WHERE c.id = $1`, [r!.id]))!;
    });
  }

  @Get(":id")
  async one(@Auth() a: AuthContext, @Param("id") id: string) {
    const conn = await getConn(a, id);
    const detail = await inContext(ctxOf(a), async (tx) => ({
      coverage: await tx.query<Omit<CoverageRow, "title">>(
        `SELECT region, collector, state, count, last_attempt, last_success, next_due, missing_action, denial_cause, error, note
         FROM aws_coverage WHERE connection_id = $1 ORDER BY region, collector`,
        [id],
      ),
      regions: await tx.query<RegionRow>(
        "SELECT region, activity, workload_count, last_change_at FROM aws_regions WHERE connection_id = $1 ORDER BY region",
        [id],
      ),
      ledger: await tx.query<LedgerRow>(
        `SELECT day::text, service, operation, sum(calls)::int AS calls, sum(units)::int AS units, sum(errors)::int AS errors,
                sum(est_usd)::text AS est_usd
         FROM api_call_ledger WHERE connection_id = $1 AND day > (now() AT TIME ZONE 'UTC')::date - 7
         GROUP BY day, service, operation ORDER BY day DESC, sum(calls) DESC`,
        [id],
      ),
      types: await tx.query<{ type: string; region: string; n: number }>(
        `SELECT type, region, count(*)::int AS n FROM aws_resources WHERE connection_id = $1 AND gone_at IS NULL
         GROUP BY type, region ORDER BY type, region`,
        [id],
      ),
    }));
    return {
      connection: conn,
      coverage: detail.coverage.map((c) => ({
        ...c,
        title: collector(c.collector)?.title ?? monitorTask(c.collector)?.title ?? c.collector,
      })) as CoverageRow[],
      regions: detail.regions,
      ledger: detail.ledger,
      types: detail.types,
    };
  }

  /** What the customer's administrator deploys: trust policy, permissions, CloudFormation. */
  @Get(":id/setup")
  async setup(@Auth() a: AuthContext, @Param("id") id: string): Promise<AwsSetupKit> {
    const c = await getConn(a, id);
    const regions = c.region_mode === "list" ? c.regions : null;
    const base = c.last_doctor?.baseIdentity ?? null;
    const raw = base && /^arn:/.test(base) ? base : null;
    let trust: unknown = null;
    let cfn: unknown = null;
    let note: string | null = null;
    try {
      if (raw) {
        trust = trustPolicy(raw, c.external_id);
        cfn = roleTemplate({ callerArn: raw, externalId: c.external_id, regions, billing: c.billing_enabled });
      } else if (c.last_doctor)
        note =
          "The doctor couldn't find OpsX's own AWS identity, which the trust policy must name. Set up the discovery worker's AWS sign-in (docs/runbooks/aws-connect.md), then run the doctor again.";
      else note = "Run the connection doctor once: OpsX then shows its own identity, which the trust policy must name.";
    } catch (e) {
      note = (e as Error).message;
    }
    return {
      baseIdentity: raw,
      roleArn: c.role_arn,
      externalId: c.external_id,
      trustPolicy: trust,
      permissionsPolicy: (() => {
        const p = policyDocument([], regions);
        if (c.billing_enabled) (p.Statement as unknown[]).push(billingStatement());
        return p;
      })(),
      cloudFormation: cfn,
      note,
    };
  }

  /** Runs the doctor in the discovery worker; when it passes, discovery starts (or is woken). */
  @Post(":id/doctor")
  @HttpCode(200)
  async doctor(@Auth() a: AuthContext, @Param("id") id: string): Promise<AwsDoctorReport> {
    const c = await getConn(a, id);
    if (!can(a.bindings, { kind: "environment.manage", tenantId: c.tenant_id })) throw problems.forbidden();
    await inContext(ctxOf(a), (tx) =>
      recordBy(tx, a, {
        tenantId: c.tenant_id,
        action: "aws.doctor_requested",
        targetType: "aws_connection",
        targetId: id,
        outcome: "succeeded",
      }),
    );
    const ref = refOf(a, c);
    let report: AwsDoctorReport;
    try {
      const client = await temporal();
      report = await client.workflow.execute(WORKFLOWS.awsDoctor, {
        taskQueue: DISCOVERY_TASK_QUEUE,
        workflowId: `aws-doctor-${id}-${Date.now()}`,
        args: [ref],
        workflowExecutionTimeout: "3 minutes",
      });
    } catch (e) {
      throw problems.unavailable(
        `The discovery worker didn't answer (${(e as Error).message.slice(0, 160)}). Check that the worker-discovery service runs: cli/opsxctl status.`,
      );
    }
    if (report.status !== "failed") await ensureDiscovery(ref, true).catch(() => undefined);
    return report;
  }

  @Post(":id/refresh")
  @HttpCode(202)
  async refresh(@Auth() a: AuthContext, @Param("id") id: string) {
    const c = await getConn(a, id);
    if (!can(a.bindings, { kind: "tenant.read", tenantId: c.tenant_id })) throw problems.forbidden();
    if (c.status !== "ok" && c.status !== "partial")
      throw problems.conflict("Run the connection doctor first: discovery starts once it passes.");
    try {
      await ensureDiscovery(refOf(a, c), true);
    } catch {
      throw problems.unavailable("The job service (Temporal) isn't reachable.");
    }
    await inContext(ctxOf(a), (tx) =>
      recordBy(tx, a, {
        tenantId: c.tenant_id,
        action: "aws.refresh_requested",
        targetType: "aws_connection",
        targetId: id,
        outcome: "succeeded",
      }),
    );
    return { queued: true };
  }

  /** Asks for a cost refresh now (Cost Explorer requests count against the connection's daily cap). */
  @Post(":id/billing-refresh")
  @HttpCode(202)
  async billingRefresh(@Auth() a: AuthContext, @Param("id") id: string) {
    const c = await getConn(a, id);
    if (!can(a.bindings, { kind: "environment.manage", tenantId: c.tenant_id })) throw problems.forbidden();
    if (!c.billing_enabled)
      throw problems.conflict("Cost reading is off for this connection. Turn it on first (Setup tab).");
    if (c.status !== "ok" && c.status !== "partial") throw problems.conflict("Run the connection doctor first.");
    await inContext(ctxOf(a), async (tx) => {
      await tx.query("UPDATE aws_connections SET billing_requested_at = now() WHERE id = $1", [id]);
      await recordBy(tx, a, {
        tenantId: c.tenant_id,
        action: "aws.billing_refresh_requested",
        targetType: "aws_connection",
        targetId: id,
        outcome: "succeeded",
      });
    });
    try {
      await ensureDiscovery(refOf(a, c), true);
    } catch {
      throw problems.unavailable("The job service (Temporal) isn't reachable.");
    }
    return { queued: true };
  }

  @Patch(":id")
  async update(@Auth() a: AuthContext, @Param("id") id: string, @Body() body: unknown): Promise<AwsConnectionRow> {
    const c = await getConn(a, id);
    if (!can(a.bindings, { kind: "environment.manage", tenantId: c.tenant_id })) throw problems.forbidden();
    const b = parse(UpdateAwsConnectionBody, body);
    return inContext(ctxOf(a), async (tx) => {
      await tx.query(
        `UPDATE aws_connections SET region_mode = coalesce($2, region_mode), regions = coalesce($3, regions),
           budget_calls_per_day = coalesce($4, budget_calls_per_day), budget_usd_per_day = coalesce($5, budget_usd_per_day),
           paused = coalesce($6, paused), billing_enabled = coalesce($7, billing_enabled),
           ce_requests_per_day = coalesce($8, ce_requests_per_day),
           enabled_regions_at = CASE WHEN $2 = 'all' THEN NULL ELSE enabled_regions_at END
         WHERE id = $1`,
        [
          id,
          b.regionMode ?? null,
          b.regions ?? null,
          b.budgetCallsPerDay ?? null,
          b.budgetUsdPerDay ?? null,
          b.paused ?? null,
          b.billingEnabled ?? null,
          b.ceRequestsPerDay ?? null,
        ],
      );
      await recordBy(tx, a, {
        tenantId: c.tenant_id,
        action: "aws.connection_updated",
        targetType: "aws_connection",
        targetId: id,
        outcome: "succeeded",
        detail: b,
      });
      return (await tx.one<AwsConnectionRow>(`${SELECT} WHERE c.id = $1`, [id]))!;
    });
  }
}
