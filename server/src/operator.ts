import { hostname } from "node:os";
import { audit } from "./audit";
import { one, pool, query } from "./db";
import { ACTION, environmentOf, riskFor } from "./operations/catalog";
import { decide } from "./operations/policy";
import { onboardingTick } from "./onboarding/runner";
import {
  runOperation,
  verifyOperation,
  type Deps,
  type OpRow,
  type Outcome,
} from "./operations/run";
import { changeRole, paused, policies, portFor, targetRow } from "./operations/store";
import {
  controlOf,
  runSplunkOperation,
  SPLUNK_ACTION,
  SPLUNK_RESOURCE,
  splunkRisk,
  verifySplunkOperation,
  type SplunkActionId,
  type SplunkDeps,
} from "./operations/splunk-control";
import {
  isMacroAction,
  MACRO_ACTION,
  MACRO_RESOURCE,
  macroAccessOf,
  macroRisk,
  runMacroOperation,
  verifyMacroOperation,
  type MacroActionId,
  type MacroDeps,
} from "./search-studio/splunk-macro";
import { operationEnvironment, overrideEnvironments, overrideProblem } from "./operations/override";
import { configAccessOf } from "./splunk-config/channel";
import {
  CONFIG_ACTION,
  CONFIG_RESOURCE,
  configRisk,
  isConfigAction,
  runConfigOperation,
  verifyConfigOperation,
  type ConfigActionId,
  type ConfigDeps,
} from "./splunk-config/change";
import { runFor, setProcessOrigin } from "./request-context";

setProcessOrigin("operator");

// Operator: the only process that changes infrastructure (ADR-0010 rules 1 and 6; Splunk services: ADR-0011). Its own container: the worker, the
// aws-collector and the monitoring checks never import it, so a stuck or slow operation can only block this queue.
// Each operation: claim → precheck (unchanged since preview) → execute with the change role → read back → audit.

const RUNNER = `${hostname()}:${process.pid}`;
const MAX_PARALLEL = 4;
const STALE = "interval '2 minutes'";
const REFRESH: Record<string, string[]> = {
  ec2_instance: ["ec2.instances", "ec2.images", "ec2.snapshots"],
  ebs_volume: ["ec2.volumes", "ec2.snapshots"],
  ebs_snapshot: ["ec2.snapshots", "ec2.volumes"],
  ami: ["ec2.images", "ec2.snapshots"],
  security_group: ["ec2.security_groups"],
  cfn_stack: ["vpc.vpcs", "vpc.subnets", "vpc.route_tables", "vpc.internet_gateways", "ec2.instances", "ec2.volumes", "ec2.security_groups"],
};
const inflight = new Set<string>();
let stopping = false;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

type Row = OpRow & {
  target_kind: "aws" | "splunk";
  customer_id: string | null;
  customer: string | null;
  account_ref: string;
  aws_account: string | null;
  tier: "routine";
  risk: string;
  requested_by: string;
  resource_row: string | null;
  status: string;
};

// Policies and roles may change while an operation waits: check again right before acting.
async function stillAllowed(op: Row): Promise<string | null> {
  const who = await one<{ role: string }>("SELECT role FROM users WHERE id = $1", [op.requested_by]);
  if (op.target_kind === "splunk" && isMacroAction(op.action)) {
    const a = MACRO_ACTION.get(op.action as MacroActionId)!;
    const acc = await macroAccessOf(op.resource_id);
    if (!who || !acc) return "The requester or the Splunk connection no longer exists.";
    const d = decide(await policies(), {
      role: who.role,
      action: a.id,
      account_ref: "",
      region: "",
      customer_id: acc.customerId,
      resource_type: MACRO_RESOURCE,
      environment: acc.environment,
      risk: macroRisk(a, acc.environment),
    });
    return d.decision === "deny" ? `The policy no longer allows it: ${d.reason}` : null;
  }
  if (op.target_kind === "splunk" && isConfigAction(op.action)) {
    const a = CONFIG_ACTION.get(op.action as ConfigActionId)!;
    const acc = await configAccessOf(op.resource_id);
    if (!who || !acc) return "The requester or the configuration set-up no longer exists.";
    if (!acc.enabled) return "Configuration access to this Splunk was switched off by an admin.";
    if (!acc.editRoles.includes(who.role)) return "The requester's role may no longer propose configuration changes on this Splunk.";
    const d = decide(await policies(), {
      role: who.role,
      action: a.id,
      account_ref: "",
      region: "",
      customer_id: acc.customerId,
      resource_type: CONFIG_RESOURCE,
      environment: acc.environment,
      risk: configRisk(a, acc.environment),
    });
    return d.decision === "deny" ? `The policy no longer allows it: ${d.reason}` : null;
  }
  if (op.target_kind === "splunk") {
    const a = SPLUNK_ACTION.get(op.action as SplunkActionId);
    const c = await controlOf(op.resource_id);
    if (!who || !a || !c) return "The requester, the Splunk control set-up or the action no longer exists.";
    if (!c.enabled) return "Control of this Splunk instance was switched off by an admin.";
    const d = decide(await policies(), {
      role: who.role,
      action: a.id,
      account_ref: "",
      region: "",
      customer_id: c.customerId,
      resource_type: SPLUNK_RESOURCE,
      environment: c.environment,
      resource_id: op.resource_id,
      risk: splunkRisk(a, c.environment),
    });
    return d.decision === "deny" ? `The policy no longer allows it: ${d.reason}` : null;
  }
  // Stacks OpsX deploys have no discovered row: their scope is the account and Region of the operation.
  const t = op.resource_row
    ? await targetRow(op.resource_row)
    : op.resource_type === "cfn_stack"
      ? { account_ref: op.account_ref, region: op.region, customer_id: null, type: "cfn_stack", tags: {} as Record<string, string> }
      : null;
  const a = ACTION.get(op.action);
  if (!who || !t || !a) return "The requester, the resource or the action no longer exists.";
  const d = decide(await policies(), {
    role: who.role,
    action: a.id,
    account_ref: t.account_ref,
    region: t.region,
    customer_id: t.customer_id,
    resource_type: t.type,
    environment: environmentOf(t.tags),
    risk: riskFor(a, t.tags, op.input),
  });
  return d.decision === "deny" ? `The policy no longer allows it: ${d.reason}` : null;
}

async function authorizationOf(op: Row): Promise<string> {
  const d = await query<{ decision: string }>("SELECT decision FROM operation_approvals WHERE operation_id = $1", [op.id]);
  return d.some((x) => x.decision === "override") ? "admin_override" : d.some((x) => x.decision === "approve") ? "approved" : "policy";
}

// An Admin Override (ADR-0013) holds only while its rules still hold: the requester is still an admin and the target's
// environment is still permitted (an admin may have re-pointed the set-up to production since). Else: independent approval.
async function overrideStillValid(op: Row): Promise<string | null> {
  const ov = await one<{ user_id: string }>("SELECT user_id FROM operation_approvals WHERE operation_id = $1 AND decision = 'override'", [op.id]);
  if (!ov) return null;
  const who = await one<{ role: string }>("SELECT role FROM users WHERE id = $1", [ov.user_id]);
  const problem = overrideProblem({
    role: who?.role ?? "",
    userId: ov.user_id,
    requestedBy: op.requested_by,
    status: "pending_approval", // the rules as at the decision; the operation itself has moved on to running
    risk: op.risk,
    environment: await operationEnvironment(op),
    allowed: await overrideEnvironments(),
  });
  return problem ? `The Admin Override no longer applies (${problem}) It needs an independent approver; nothing was done.` : null;
}

async function step(id: string, name: string, detail?: string) {
  await query(
    "UPDATE operations SET steps = steps || $2::jsonb, heartbeat_at = NOW() WHERE id = $1",
    [
      id,
      JSON.stringify([
        { at: new Date().toISOString(), name, detail: detail ?? null },
      ]),
    ],
  );
}

async function finish(op: Row, o: Outcome) {
  if (o.status === "queued") {
    await query(
      "UPDATE operations SET status = 'queued', runner_id = NULL, started_at = NULL WHERE id = $1",
      [op.id],
    );
    await step(
      op.id,
      "paused",
      "Operations were paused before execution; it waits in the queue.",
    );
    return;
  }
  await query(
    `UPDATE operations SET status = $2, result = $3, error = $4, finished_at = NOW(), runner_id = NULL,
       steps = steps || $5::jsonb WHERE id = $1`,
    [
      op.id,
      o.status,
      JSON.stringify({
        ...op.result,
        ...o.result,
        before: o.before,
        after: o.after,
      }),
      o.error,
      JSON.stringify([
        { at: new Date().toISOString(), name: o.status, detail: o.error },
      ]),
    ],
  );
  // A passed restore test is the evidence Backup & Recovery shows as "recovery verified".
  if (op.action === "snapshot.restore_test" && (o.status === "succeeded" || o.status === "failed"))
    await query(
      `INSERT INTO restore_tests (operation_id, account_ref, region, snapshot_id, ok, available_after_s, detail)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [op.id, op.account_ref, op.region, op.resource_id, o.status === "succeeded", Number(o.result.available_after_s ?? o.after?.available_after_s) || null, JSON.stringify({ error: o.error, after: o.after })],
    );
  // Discovery re-reads the resource now, so Resource 360°, topology and cost show the new state.
  for (const collector of REFRESH[op.resource_type] ?? [])
    await query(
      "INSERT INTO aws_refresh_requests (account_id, region, collector, reason) VALUES ($1, $2, $3, $4)",
      [op.account_ref, op.region, collector, `operation ${op.number}`],
    );
  await audit(
    { system: "operator" },
    `operation.${o.status}`,
    { type: "operation", id: op.id },
    {
      number: op.number,
      action: op.action,
      account: op.aws_account,
      account_ref: op.account_ref,
      region: op.region,
      type: op.resource_type,
      resource_id: op.resource_id,
      name: op.resource_name,
      customer_id: op.customer_id,
      customer: op.customer,
      requested_by: op.requested_by,
      // How it was authorized: policy, independent approval, or an admin's own override (ADR-0013).
      authorization: await authorizationOf(op),
      approvals: await query("SELECT u.username AS by, u.role, p.decision, p.at FROM operation_approvals p JOIN users u ON u.id = p.user_id WHERE p.operation_id = $1 ORDER BY p.at", [op.id]),
      before: o.before,
      requested: op.input,
      after: o.after,
      result: o.result,
      error: o.error,
    },
  );
}

async function deps(op: Row): Promise<Deps> {
  const role = await changeRole(op.account_ref, op.tier);
  if (!role?.enabled)
    throw new Error(
      "The change connection for this account was removed or disabled.",
    );
  const tags =
    (
      await one<{ tags: Record<string, string> }>(
        "SELECT tags FROM aws_resources WHERE account_id = $1 AND resource_id = $2 LIMIT 1",
        [op.account_ref, op.resource_id],
      )
    )?.tags ?? {};
  return {
    port: await portFor(
      op.account_ref,
      op.region,
      role,
      `opsx-op-${op.number}`,
    ),
    tags,
    paused,
    status: async (s, patch) => {
      await query(
        "UPDATE operations SET status = $2, result = COALESCE($3, result), heartbeat_at = NOW() WHERE id = $1",
        [op.id, s, patch?.result ? JSON.stringify(patch.result) : null],
      );
    },
    step: (name, detail) => step(op.id, name, detail),
    sleep,
    now: () => Date.now(),
  };
}

function splunkDeps(op: Row): SplunkDeps {
  return {
    paused,
    status: async (s, patch) => {
      await query(
        "UPDATE operations SET status = $2, result = COALESCE($3, result), heartbeat_at = NOW() WHERE id = $1",
        [op.id, s, patch?.result ? JSON.stringify(patch.result) : null],
      );
    },
    step: (name, detail) => step(op.id, name, detail),
    sleep,
    now: () => Date.now(),
  };
}

async function run(op: Row, resume: boolean) {
  inflight.add(op.id);
  const hb = setInterval(
    () =>
      void query("UPDATE operations SET heartbeat_at = NOW() WHERE id = $1", [
        op.id,
      ]).catch(() => undefined),
    20_000,
  );
  try {
    let o: Outcome;
    try {
      const denied = resume ? null : ((await stillAllowed(op)) ?? (await overrideStillValid(op)));
      if (denied) throw new Error(denied);
      if (op.target_kind === "splunk" && isMacroAction(op.action)) {
        const md: MacroDeps = { status: splunkDeps(op).status, step: (name, detail) => step(op.id, name, detail), sleep };
        o = resume ? await verifyMacroOperation(op, md) : await runMacroOperation(op, md);
      } else if (op.target_kind === "splunk" && isConfigAction(op.action)) {
        const cd: ConfigDeps = { status: splunkDeps(op).status, step: (name, detail) => step(op.id, name, detail), sleep };
        o = resume ? await verifyConfigOperation(op, cd) : await runConfigOperation(op, cd);
      } else if (op.target_kind === "splunk") {
        const sd = splunkDeps(op);
        const sent = Date.parse(String(op.result?.sent_at ?? "")) || new Date(op.started_at ?? Date.now()).getTime();
        o = resume ? await verifySplunkOperation(op, sd, op.result, sent) : await runSplunkOperation(op, sd);
      } else {
        const d = await deps(op);
        o = resume
          ? {
              ...(await verifyOperation(
                op,
                d,
                op.result,
                new Date(op.started_at ?? Date.now()).getTime(),
              )),
              before: null,
            }
          : await runOperation(op, d);
      }
    } catch (e) {
      o = {
        status: "failed",
        result: {},
        error: (e as Error).message,
        before: null,
        after: null,
      };
    }
    await finish(op, o);
    console.log(
      `operation ${op.number} ${op.action} ${op.resource_id}: ${o.status}`,
    );
  } catch (e) {
    console.error(
      `operation ${op.number} could not be recorded: ${(e as Error).message}`,
    );
  } finally {
    clearInterval(hb);
    inflight.delete(op.id);
  }
}

// Recovery after a crash or restart. Nothing sent yet → back to the queue. Sent but not read back → resume reading.
// Possibly sent (the process died during the call) → unknown, never retried blindly.
async function recover() {
  await query(
    `UPDATE operations SET status = 'queued', runner_id = NULL, started_at = NULL
     WHERE status = 'prechecking' AND heartbeat_at < NOW() - ${STALE}`,
  );
  const lost = await query<Row>(
    `UPDATE operations SET status = 'unknown', finished_at = NOW(), runner_id = NULL,
       error = 'OpsX stopped while sending the request; the target may or may not have acted. Check the resource and the Activity Log.'
     WHERE status = 'executing' AND heartbeat_at < NOW() - ${STALE} RETURNING *`,
  );
  for (const op of lost)
    await audit(
      { system: "operator" },
      "operation.unknown",
      { type: "operation", id: op.id },
      {
        number: op.number,
        action: op.action,
        account: op.aws_account,
        account_ref: op.account_ref,
        region: op.region,
        type: op.resource_type,
        resource_id: op.resource_id,
        name: op.resource_name,
        error: "operator stopped during the call",
      },
    );
  const resume = await query<Row>(
    `UPDATE operations SET runner_id = $1, heartbeat_at = NOW()
     WHERE id IN (SELECT id FROM operations WHERE status = 'verifying' AND heartbeat_at < NOW() - ${STALE} FOR UPDATE SKIP LOCKED)
     RETURNING *`,
    [RUNNER],
  );
  for (const op of resume) void runFor("operator", op.requested_by, op.id, () => run(op, true));
}

async function expire() {
  const r = await query<{ id: string; number: number }>(
    "UPDATE operations SET status = 'expired', finished_at = NOW(), error = 'Nobody decided within 24 hours.' WHERE status = 'pending_approval' AND expires_at < NOW() RETURNING id, number",
  );
  for (const x of r)
    await audit(
      { system: "operator" },
      "operation.expired",
      { type: "operation", id: x.id },
      { number: x.number },
    );
}

async function claim(): Promise<Row | null> {
  try {
    return await one<Row>(
      `UPDATE operations SET status = 'prechecking', runner_id = $1, heartbeat_at = NOW(), started_at = NOW()
       WHERE id = (
         SELECT o.id FROM operations o WHERE o.status = 'queued'
           AND NOT EXISTS (SELECT 1 FROM operations x WHERE x.target_kind = o.target_kind
                           AND x.account_ref IS NOT DISTINCT FROM o.account_ref AND x.resource_id = o.resource_id
                           AND x.status IN ('prechecking', 'executing', 'verifying'))
         ORDER BY o.requested_at FOR UPDATE SKIP LOCKED LIMIT 1)
       RETURNING *`,
      [RUNNER],
    );
  } catch (e) {
    // Two runners raced for the same resource: the unique index refused the second. Try again next tick.
    if ((e as { code?: string }).code === "23505") return null;
    throw e;
  }
}

async function loop() {
  console.log(
    `operator started (${RUNNER}); actions: ${[...ACTION.keys()].join(", ")}`,
  );
  let lastHousekeeping = 0;
  while (!stopping) {
    try {
      if (Date.now() - lastHousekeeping > 30_000) {
        lastHousekeeping = Date.now();
        await expire();
        await recover();
      }
      // Connecting environments (ADR-0018): the same kill switch stops it.
      if (!(await paused())) await onboardingTick();
      while (inflight.size < MAX_PARALLEL && !(await paused())) {
        const op = await claim();
        if (!op) break;
        void runFor("operator", op.requested_by, op.id, () => run(op, false));
      }
    } catch (e) {
      console.error(`operator tick failed: ${(e as Error).message}`);
    }
    await sleep(3_000);
  }
  // Docker stops us within ~10 s; whatever is still being read back resumes on the next start.
  const until = Date.now() + 8_000;
  while (inflight.size && Date.now() < until) await sleep(500);
  await pool.end();
}

for (const sig of ["SIGTERM", "SIGINT"] as const)
  process.on(sig, () => {
    stopping = true;
  });
void loop();
