import { STSClient, GetCallerIdentityCommand } from "@aws-sdk/client-sts";
import { classify, Ledger, operatorConfig, type AwsTarget } from "@opsx/aws";
import type { ConnRef, OpRef, PreviewInput, PreviewOutput, Role } from "@opsx/contracts";
import { appendEvidence, withContext, type DbContext, type Tx } from "@opsx/db";
import {
  ACTION,
  decide,
  ec2Port,
  environmentOf,
  executeOnce,
  operatorRoleArn,
  precheck,
  riskOf,
  stateHash,
  verifyOnce,
  type ActionDef,
  type Checked,
  type PolicyRule,
  type Sent,
  type Target,
  type Tier,
} from "@opsx/operations";
import { pool } from "../db";
import { storeLedger } from "../aws/store";
import { portFactory, sessionName } from "./port";

// Operation activities (Phase 3). They run only in the operations worker: the only process that can assume an
// Operator role. Reads (preview, precheck, read-back) use the connection's read-only role. Every activity is safe to
// run twice: status changes are guarded by the current status, the lock is keyed by operation, and `opFinish` records
// evidence only when it is the one that closed the operation.

const ctxOf = (r: { orgId: string; tenantId: string }): DbContext => ({
  orgId: r.orgId,
  tenantIds: [r.tenantId],
  orgWide: false,
  userId: null,
});
const inTenant = <T>(r: { orgId: string; tenantId: string }, f: (tx: Tx) => Promise<T>) =>
  withContext(pool(), ctxOf(r), f);

export type FinalStatus = "succeeded" | "failed" | "unknown" | "rejected" | "expired" | "cancelled";

interface ConnRow {
  id: string;
  aws_account_id: string;
  role_arn: string;
  external_id: string;
  home_region: string;
  status: string;
  operator_tiers: string[];
}
interface OpDb {
  id: string;
  number: string;
  org_id: string;
  tenant_id: string;
  connection_id: string;
  region: string;
  resource_type: string;
  resource_id: string;
  resource_name: string | null;
  action: string;
  tier: Tier;
  input: Record<string, unknown>;
  risk: string;
  environment: string;
  state_hash: string;
  approvals_required: number;
  security_admin_required: boolean;
  requested_by: string;
  status: string;
  result: Record<string, unknown>;
  before_state: Record<string, unknown> | null;
  after_state: Record<string, unknown> | null;
  expires_at: Date;
}

const readTarget = (tenantId: string, c: ConnRow): AwsTarget => ({
  tenantId,
  connectionId: c.id,
  roleArn: c.role_arn,
  externalId: c.external_id,
  homeRegion: c.home_region,
});
const partitionOf = (arn: string) => /^arn:(aws[\w-]*):/.exec(arn)?.[1] ?? "aws";
const writeTarget = (tenantId: string, c: ConnRow, tier: Tier): AwsTarget => ({
  ...readTarget(tenantId, c),
  roleArn: operatorRoleArn(c.aws_account_id, tier, partitionOf(c.role_arn)),
});
const targetOf = (op: OpDb): Target => ({
  resourceType: op.resource_type,
  resourceId: op.resource_id,
  name: op.resource_name,
  region: op.region,
});
const connRef = (op: OpDb): ConnRef => ({ orgId: op.org_id, tenantId: op.tenant_id, connectionId: op.connection_id });

async function loadOp(ref: OpRef): Promise<{ op: OpDb; conn: ConnRow; action: ActionDef } | null> {
  return inTenant(ref, async (tx) => {
    const op = await tx.one<OpDb>("SELECT * FROM operations WHERE id = $1", [ref.operationId]);
    if (!op) return null;
    const conn = await tx.one<ConnRow>("SELECT * FROM aws_connections WHERE id = $1", [op.connection_id]);
    const action = ACTION.get(op.action);
    return conn && action ? { op, conn, action } : null;
  });
}

async function step(
  tx: Tx,
  op: Pick<OpDb, "id" | "org_id" | "tenant_id">,
  name: string,
  detail?: string,
): Promise<void> {
  await tx.query(
    "INSERT INTO operation_steps (operation_id, org_id, tenant_id, name, detail) VALUES ($1, $2, $3, $4, $5)",
    [op.id, op.org_id, op.tenant_id, name, detail?.slice(0, 2000) ?? null],
  );
}

/** Runs `f` with a port and saves what its AWS calls cost to the ledger, even when `f` throws. */
async function withPort<T>(
  ref: ConnRef,
  conn: ConnRow,
  region: string,
  write: { tier: Tier; session: string } | null,
  f: (port: ReturnType<typeof ec2Port>) => Promise<T>,
): Promise<T> {
  const ledger = new Ledger();
  const port = portFactory()({
    read: readTarget(ref.tenantId, conn),
    region,
    ledger,
    write: write ? { target: writeTarget(ref.tenantId, conn, write.tier), sessionName: write.session } : null,
  });
  try {
    return await f(port);
  } finally {
    port.close();
    const lines = ledger.drain();
    await inTenant(ref, (tx) => storeLedger(tx, ref, lines)).catch(() => undefined);
  }
}

// --- Preview (read-only) ----------------------------------------------------------------------------------------------

export async function opPreview(p: PreviewInput): Promise<PreviewOutput> {
  const a = ACTION.get(p.action);
  if (!a) return { ok: false, problem: `Unknown action ${p.action}.` };
  if (!a.resourceTypes.includes(p.resourceType))
    return { ok: false, problem: `${a.label} doesn't apply to this kind of resource.` };
  const bad = a.inputProblem(p.input);
  if (bad) return { ok: false, problem: bad };
  const conn = await inTenant(p.ref, (tx) =>
    tx.one<ConnRow>("SELECT * FROM aws_connections WHERE id = $1", [p.ref.connectionId]),
  );
  if (!conn) return { ok: false, problem: "That AWS connection no longer exists." };
  if (conn.status !== "ok" && conn.status !== "partial")
    return { ok: false, problem: "Run the connection doctor first." };
  const target: Target = { resourceType: p.resourceType, resourceId: p.resourceId, name: null, region: p.region };
  try {
    return await withPort(p.ref, conn, p.region, null, async (port) => {
      const live = await a.read(port, target, p.input);
      if (!live)
        return { ok: false as const, problem: "AWS doesn't know this resource any more (it may have been deleted)." };
      const tags = (live.tags ?? {}) as Record<string, string>;
      return {
        ok: true as const,
        live,
        stateHash: stateHash(live),
        plan: a.plan(live, p.input, target),
        tags,
        name: tags.Name ?? null,
      };
    });
  } catch (e) {
    const c = classify(e);
    return {
      ok: false,
      problem: `OpsX couldn't read the resource through the read-only role (${c.code}): ${c.message.slice(0, 300)}`,
    };
  }
}

// --- Run ------------------------------------------------------------------------------------------------------------

export interface OpInfo {
  number: string;
  status: string;
  expiresAtMs: number;
  timeoutMs: number;
  pollMs: number;
  retrySafe: boolean;
}

export async function opLoad(ref: OpRef): Promise<OpInfo | null> {
  const x = await loadOp(ref);
  if (!x) return null;
  return {
    number: x.op.number,
    status: x.op.status,
    expiresAtMs: new Date(x.op.expires_at).getTime(),
    timeoutMs: x.action.timeoutMs,
    pollMs: x.action.pollMs,
    retrySafe: x.action.retrySafe,
  };
}

/** Approvals so far. Approvals from users who are no longer active, or no longer approvers on this tenant, don't count. */
export async function opApprovalState(ref: OpRef): Promise<{ status: string; enough: boolean; rejected: boolean }> {
  return inTenant(ref, async (tx) => {
    const op = await tx.one<OpDb>("SELECT * FROM operations WHERE id = $1", [ref.operationId]);
    if (!op) return { status: "missing", enough: false, rejected: false };
    const rows = await tx.query<{ decision: string; roles: string[]; active: boolean }>(
      `SELECT a.decision, a.roles, (u.status = 'active') AS active
       FROM operation_approvals a JOIN users u ON u.id = a.user_id WHERE a.operation_id = $1`,
      [op.id],
    );
    const approvals = rows.filter((r) => r.decision === "approve" && r.active);
    const securityOk = !op.security_admin_required || approvals.some((r) => r.roles.includes("security_admin"));
    return {
      status: op.status,
      enough: approvals.length >= op.approvals_required && securityOk,
      rejected: rows.some((r) => r.decision === "reject"),
    };
  });
}

/** Moves an open operation to another open status (never out of a final one). */
export async function opSetStatus(
  ref: OpRef,
  status: "ready" | "paused" | "executing" | "verifying",
  stepName?: string,
  detail?: string,
): Promise<void> {
  await inTenant(ref, async (tx) => {
    const op = await tx.one<OpDb>(
      `UPDATE operations SET status = $2, updated_at = now(),
         approved_at = CASE WHEN $2 = 'ready' AND approved_at IS NULL AND approvals_required > 0 THEN now() ELSE approved_at END
       WHERE id = $1 AND status NOT IN ('succeeded', 'failed', 'unknown', 'rejected', 'expired', 'cancelled') RETURNING *`,
      [ref.operationId, status],
    );
    if (op && stepName) await step(tx, op, stepName, detail);
  });
}

export type PrecheckResult =
  | { kind: "ok" }
  | { kind: "paused"; reason: string }
  | { kind: "failed"; error: string; before: Record<string, unknown> | null };

const paused = (tx: Tx) =>
  tx.one<{ operations_paused: boolean; operations_pause_reason: string | null }>(
    "SELECT operations_paused, operations_pause_reason FROM organizations WHERE id = opsx_org()",
  );

/**
 * Immediately before sending: kill switch off, Operator role enabled, policy and approvals still sufficient (re-read
 * with the resource's current tags), the resource lock held, and the resource exactly as previewed.
 */
export async function opPrecheck(ref: OpRef): Promise<PrecheckResult> {
  const x = await loadOp(ref);
  if (!x) return { kind: "failed", error: "The operation or its connection no longer exists.", before: null };
  const { op, conn, action } = x;
  const gate = await inTenant(ref, async (tx) => {
    const k = await paused(tx);
    if (k?.operations_paused)
      return { kind: "paused" as const, reason: k.operations_pause_reason ?? "Operations are paused (kill switch)." };
    if (!conn.operator_tiers.includes(op.tier))
      return {
        kind: "failed" as const,
        error: `The ${op.tier} Operator role isn't enabled on this connection. Deploy it and check it in the connection's Setup tab.`,
      };
    // One operation at a time per resource. Re-running this activity finds its own lock.
    await tx.query(
      `INSERT INTO resource_locks (connection_id, region, resource_id, org_id, tenant_id, operation_id) VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT DO NOTHING`,
      [op.connection_id, op.region, op.resource_id, op.org_id, op.tenant_id, op.id],
    );
    const lock = await tx.one<{ operation_id: string; number: string }>(
      "SELECT l.operation_id, o.number::text FROM resource_locks l JOIN operations o ON o.id = l.operation_id WHERE l.connection_id = $1 AND l.region = $2 AND l.resource_id = $3",
      [op.connection_id, op.region, op.resource_id],
    );
    if (lock && lock.operation_id !== op.id)
      return {
        kind: "failed" as const,
        error: `Operation #${lock.number} is changing this resource right now. Nothing was done; try again after it finishes.`,
      };
    return { kind: "ok" as const };
  });
  if (gate.kind !== "ok") return gate.kind === "paused" ? gate : { kind: "failed", error: gate.error, before: null };

  const pc = await withPort(connRef(op), conn, op.region, null, (port) =>
    precheck(action, port, targetOf(op), op.input, op.state_hash),
  );
  if (!pc.ok) return { kind: "failed", error: pc.error, before: pc.live };

  // The policy and approvals are evaluated again with what AWS shows now (a tag may have changed the environment).
  const tags = (pc.live.tags ?? {}) as Record<string, string>;
  const again = await inTenant(ref, async (tx) => {
    const roles = await tx.query<{ role: Role }>(
      "SELECT role FROM role_bindings WHERE user_id = $1 AND (tenant_id IS NULL OR tenant_id = $2)",
      [op.requested_by, op.tenant_id],
    );
    const rules = await tx.query<PolicyRule>(
      `SELECT id, effect, roles, actions, connection_id AS "connectionId", region, resource_type AS "resourceType", environment, note
       FROM operation_policies WHERE tenant_id = $1`,
      [op.tenant_id],
    );
    const env = environmentOf(tags);
    return decide(rules, {
      roles: roles.map((r) => r.role),
      action: op.action,
      connectionId: op.connection_id,
      region: op.region,
      resourceType: op.resource_type,
      environment: env.cls,
      risk: riskOf(action, op.input),
    });
  });
  if (again.decision === "deny")
    return { kind: "failed", error: `Not allowed any more: ${again.reason}`, before: pc.live };
  if (again.approvals > op.approvals_required)
    return {
      kind: "failed",
      error: `This change now needs ${again.approvals} approval(s), more than it was approved with: ${again.reason} Request it again.`,
      before: pc.live,
    };
  await inTenant(ref, async (tx) => {
    await tx.query("UPDATE operations SET before_state = $2, updated_at = now() WHERE id = $1", [
      op.id,
      JSON.stringify(pc.live),
    ]);
    await step(
      tx,
      op,
      "prechecked",
      "The resource is as previewed; policy and approvals still hold; the resource is locked for this operation.",
    );
  });
  return { kind: "ok" };
}

/** Sends the change once, through the Operator role (session opsx-op-<n>). The kill switch is checked right before. */
export async function opExecute(ref: OpRef, attempt: number): Promise<Sent | { kind: "paused"; reason: string }> {
  const x = await loadOp(ref);
  if (!x) return { kind: "refused", error: "The operation or its connection no longer exists." };
  const { op, conn, action } = x;
  const k = await inTenant(ref, async (tx) => {
    const s = await paused(tx);
    if (s?.operations_paused) return s;
    await tx.query(
      "UPDATE operations SET status = 'executing', sent_at = coalesce(sent_at, now()), updated_at = now() WHERE id = $1",
      [op.id],
    );
    await step(
      tx,
      op,
      attempt === 1 ? "sending" : "retry",
      attempt === 1
        ? `Sending ${action.label.toLowerCase()} to AWS as session ${sessionName(op.number)}.`
        : "No clear answer the first time; sending again (safe for this action).",
    );
    return null;
  });
  if (k) return { kind: "paused", reason: k.operations_pause_reason ?? "Operations are paused (kill switch)." };
  const sent = await withPort(
    connRef(op),
    conn,
    op.region,
    { tier: op.tier, session: sessionName(op.number) },
    (port) => executeOnce(action, port, targetOf(op), op.input, sessionName(op.number)),
  );
  if (sent.kind === "sent")
    await inTenant(ref, async (tx) => {
      await tx.query("UPDATE operations SET status = 'verifying', result = $2, updated_at = now() WHERE id = $1", [
        op.id,
        JSON.stringify(sent.result),
      ]);
      await step(
        tx,
        op,
        "sent",
        "AWS accepted the request. Reading the result back: only the read-back decides success.",
      );
    });
  return sent;
}

/** One read-back through the read-only role. */
export async function opVerify(ref: OpRef, sinceMs: number): Promise<Checked> {
  const x = await loadOp(ref);
  if (!x) return { error: "The operation or its connection no longer exists." };
  const { op, conn, action } = x;
  return withPort(connRef(op), conn, op.region, null, (port) =>
    verifyOnce(action, port, targetOf(op), op.input, op.result, sinceMs, Date.now()),
  );
}

export interface FinishInput {
  status: FinalStatus;
  error: string | null;
  after?: Record<string, unknown> | null;
  before?: Record<string, unknown> | null;
  note?: string | null;
}

/** Closes the operation (once), releases its lock and records the evidence in the same transaction. */
export async function opFinish(ref: OpRef, f: FinishInput): Promise<void> {
  await inTenant(ref, async (tx) => {
    const op = await tx.one<OpDb>(
      `UPDATE operations SET status = $2, error = $3, after_state = coalesce($4, after_state), before_state = coalesce($5, before_state),
         result = result || $6::jsonb, finished_at = now(), updated_at = now()
       WHERE id = $1 AND status NOT IN ('succeeded', 'failed', 'unknown', 'rejected', 'expired', 'cancelled') RETURNING *`,
      [
        ref.operationId,
        f.status,
        f.error,
        f.after ? JSON.stringify(f.after) : null,
        f.before ? JSON.stringify(f.before) : null,
        JSON.stringify(f.note ? { note: f.note } : {}),
      ],
    );
    await tx.query("DELETE FROM resource_locks WHERE operation_id = $1", [ref.operationId]);
    if (!op) return; // already closed by an earlier attempt of this activity
    await step(tx, op, f.status, f.error ?? f.note ?? undefined);
    await appendEvidence(tx, {
      tenantId: op.tenant_id,
      actorType: "workflow",
      actorId: null,
      actorLabel: `operation #${op.number}`,
      action: `operation.${f.status}`,
      targetType: "operation",
      targetId: op.id,
      outcome: f.status === "succeeded" ? "succeeded" : f.status === "rejected" ? "denied" : "failed",
      detail: {
        number: Number(op.number),
        action: op.action,
        connection: op.connection_id,
        region: op.region,
        resource: { type: op.resource_type, id: op.resource_id, name: op.resource_name },
        risk: op.risk,
        environment: op.environment,
        approvalsRequired: op.approvals_required,
        requestedBy: op.requested_by,
        session: sessionName(op.number),
        before: op.before_state ?? null,
        after: op.after_state ?? null,
        error: f.error,
      },
    });
  });
}

// --- Operator role check ----------------------------------------------------------------------------------------------

export interface OperatorCheck {
  tier: Tier;
  ok: boolean;
  arn: string;
  error: string | null;
}

/** Assumes each Operator role once (no change is made) to prove it exists and trusts OpsX with this external ID. */
export async function operatorCheck(ref: ConnRef, tiers: Tier[]): Promise<OperatorCheck[]> {
  const conn = await inTenant(ref, (tx) =>
    tx.one<ConnRow>("SELECT * FROM aws_connections WHERE id = $1", [ref.connectionId]),
  );
  if (!conn) return [];
  const ledger = new Ledger();
  const out: OperatorCheck[] = [];
  for (const tier of tiers) {
    const t = writeTarget(ref.tenantId, conn, tier);
    const sts = new STSClient(operatorConfig(t, conn.home_region, "opsx-check", ledger));
    try {
      const me = await sts.send(new GetCallerIdentityCommand({}));
      out.push({ tier, ok: Boolean(me.Arn), arn: t.roleArn, error: null });
    } catch (e) {
      const c = classify(e);
      out.push({ tier, ok: false, arn: t.roleArn, error: `${c.code}: ${c.message.slice(0, 300)}` });
    } finally {
      sts.destroy();
    }
  }
  await inTenant(ref, (tx) => storeLedger(tx, ref, ledger.drain())).catch(() => undefined);
  return out;
}
