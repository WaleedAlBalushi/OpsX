import type { AwsDoctorReport, ConnRef } from "@opsx/contracts";
import {
  backoffMinutes,
  classifyRegion,
  collectOnce,
  collector,
  COLLECTORS,
  CRITICAL_INTERVAL_MIN,
  CRITICAL_TAG,
  enabledRegions,
  failureOf,
  GLOBAL,
  intervalFor,
  Ledger,
  makeCtx,
  monitorTask,
  MONITOR_TASKS,
  nextDue,
  overBudget,
  readInstanceMetrics,
  readStatusChecks,
  runDoctor,
  WORKLOAD_TYPES,
  type Activity,
  type AwsCollector,
  type AwsTarget,
} from "@opsx/aws";
import { appendEvidence, withContext, type DbContext } from "@opsx/db";
import { Context } from "@temporalio/activity";
import { pool } from "../db";
import { coverage, storeLedger, storeRun } from "./store";

// Discovery activities. They run only in the discovery worker, which alone holds the AWS base identity. Each is safe
// to run twice: reads are reads, storage upserts and diffs against what is stored.

const ctxOf = (r: ConnRef): DbContext => ({ orgId: r.orgId, tenantIds: [r.tenantId], orgWide: false, userId: null });
const REGIONS_EVERY_MS = 6 * 3_600_000;

interface ConnRow {
  aws_account_id: string;
  role_arn: string;
  external_id: string;
  home_region: string;
  region_mode: "list" | "all";
  regions: string[];
  enabled_regions: string[] | null;
  enabled_regions_at: Date | null;
  status: string;
  paused: boolean;
  budget_calls_per_day: number;
  budget_usd_per_day: string;
}

async function loadConn(ref: ConnRef): Promise<ConnRow | null> {
  return withContext(pool(), ctxOf(ref), (tx) => tx.one<ConnRow>("SELECT * FROM aws_connections WHERE id = $1", [ref.connectionId]));
}

const targetOf = (ref: ConnRef, c: ConnRow): AwsTarget => ({
  tenantId: ref.tenantId,
  connectionId: ref.connectionId,
  roleArn: c.role_arn,
  externalId: c.external_id,
  homeRegion: c.home_region,
});

export function regionsInScope(c: Pick<ConnRow, "region_mode" | "regions" | "enabled_regions" | "home_region">): string[] {
  if (c.region_mode === "all") return c.enabled_regions?.length ? c.enabled_regions : [c.home_region];
  return c.regions.length ? c.regions : [c.home_region];
}

export interface Task {
  collector: string;
  region: string;
  intervalMin: number;
}

export interface Plan {
  stop: boolean;
  tasks: Task[];
  sleepMs: number;
  note: string | null;
}

const clampSleep = (ms: number) => Math.min(Math.max(ms, 60_000), 15 * 60_000);

/** Which collector × Region reads are due now, given Region classes, back-offs and the daily budget. */
export async function planCycle(ref: ConnRef, force: boolean): Promise<Plan> {
  const conn = await loadConn(ref);
  if (!conn) return { stop: true, tasks: [], sleepMs: 0, note: "Connection removed." };
  if (conn.status !== "ok" && conn.status !== "partial")
    return { stop: true, tasks: [], sleepMs: 0, note: "The connection doctor hasn't passed: discovery waits for it." };
  if (conn.paused) return { stop: false, tasks: [], sleepMs: 10 * 60_000, note: "Paused by an administrator." };

  // All-Region mode: refresh the list of enabled Regions every 6 h (one DescribeRegions call).
  if (conn.region_mode === "all" && (!conn.enabled_regions_at || Date.now() - new Date(conn.enabled_regions_at).getTime() > REGIONS_EVERY_MS)) {
    const ledger = new Ledger();
    try {
      const list = await enabledRegions(targetOf(ref, conn), ledger);
      conn.enabled_regions = list;
      await withContext(pool(), ctxOf(ref), async (tx) => {
        await tx.query("UPDATE aws_connections SET enabled_regions = $2, enabled_regions_at = now() WHERE id = $1", [ref.connectionId, list]);
        await storeLedger(tx, ref, ledger.drain());
      });
    } catch {
      await withContext(pool(), ctxOf(ref), (tx) => storeLedger(tx, ref, ledger.drain()));
    }
  }

  const now = Date.now();
  const { spent, cov, classes, instanceRegions } = await withContext(pool(), ctxOf(ref), async (tx) => ({
    spent: (await tx.one<{ calls: string; usd: string }>(
      `SELECT coalesce(sum(calls), 0)::text AS calls, coalesce(sum(est_usd), 0)::text AS usd FROM api_call_ledger
       WHERE connection_id = $1 AND day = (now() AT TIME ZONE 'UTC')::date`,
      [ref.connectionId],
    ))!,
    cov: await tx.query<{ region: string; collector: string; last_attempt: Date | null; backoff_until: Date | null }>(
      "SELECT region, collector, last_attempt, backoff_until FROM aws_coverage WHERE connection_id = $1",
      [ref.connectionId],
    ),
    classes: await tx.query<{ region: string; activity: Activity }>("SELECT region, activity FROM aws_regions WHERE connection_id = $1", [ref.connectionId]),
    // Monitoring runs only where instances exist (D10 C4).
    instanceRegions: await tx.query<{ region: string; critical: boolean }>(
      `SELECT region, bool_or(lower(tags->>$2) = 'critical') AS critical FROM aws_resources
       WHERE connection_id = $1 AND type = 'ec2_instance' AND gone_at IS NULL GROUP BY region`,
      [ref.connectionId, CRITICAL_TAG],
    ),
  }));

  const covMap = new Map(cov.map((c) => [`${c.region}|${c.collector}`, c]));
  const classMap = new Map(classes.map((c) => [c.region, c.activity]));
  const regions = regionsInScope(conn);
  const tasks: Task[] = [];
  let soonest = Infinity;
  for (const col of COLLECTORS)
    for (const region of col.scope === "global" ? [GLOBAL] : regions) {
      const c = covMap.get(`${region}|${col.id}`);
      const interval = intervalFor(col.intervalMin, classMap.get(region) ?? "unknown", col.scope);
      const due = nextDue({ lastAttempt: c?.last_attempt ?? null, intervalMin: interval, backoffUntil: c?.backoff_until ?? null, now }).getTime();
      if (force || due <= now) tasks.push({ collector: col.id, region, intervalMin: interval });
      else soonest = Math.min(soonest, due);
    }
  for (const r of instanceRegions) {
    if (!regions.includes(r.region)) continue;
    for (const m of MONITOR_TASKS) {
      const activity = classMap.get(r.region) ?? "unknown";
      const interval = m.id === "monitor.metrics" && r.critical ? CRITICAL_INTERVAL_MIN : intervalFor(m.intervalMin, activity, "regional");
      const c = covMap.get(`${r.region}|${m.id}`);
      const due = nextDue({ lastAttempt: c?.last_attempt ?? null, intervalMin: interval, backoffUntil: c?.backoff_until ?? null, now }).getTime();
      if (force || due <= now) tasks.push({ collector: m.id, region: r.region, intervalMin: interval });
      else soonest = Math.min(soonest, due);
    }
  }

  const reason = overBudget(
    { calls: Number(spent.calls), usd: Number(spent.usd) },
    { callsPerDay: conn.budget_calls_per_day, usdPerDay: Number(conn.budget_usd_per_day) },
  );
  if (reason && tasks.length) {
    await withContext(pool(), ctxOf(ref), async (tx) => {
      for (const t of tasks)
        await tx.query(
          `UPDATE aws_coverage SET state = 'budget_paused', note = $4 WHERE connection_id = $1 AND region = $2 AND collector = $3`,
          [ref.connectionId, t.region, t.collector, reason],
        );
    });
    return { stop: false, tasks: [], sleepMs: 60 * 60_000, note: reason };
  }
  return { stop: false, tasks, sleepMs: clampSleep(soonest - now), note: null };
}

/** Runs one collector in one Region and stores the result with its ledger lines. */
export async function runTask(ref: ConnRef, task: Task): Promise<{ state: string; count: number | null; changes: number; calls: number }> {
  if (monitorTask(task.collector)) return runMonitor(ref, task);
  const col = collector(task.collector);
  if (!col) return { state: "failed", count: null, changes: 0, calls: 0 };
  const conn = await loadConn(ref);
  if (!conn) return { state: "failed", count: null, changes: 0, calls: 0 };
  Context.current().heartbeat(task);
  const ledger = new Ledger();
  const outcome = await collectOnce(targetOf(ref, conn), conn.aws_account_id, col, task.region, ledger);
  const calls = ledger.calls;
  const r = await withContext(pool(), ctxOf(ref), async (tx) => {
    const out = await storeRun(tx, ref, col, task.region, outcome, task.intervalMin);
    await storeLedger(tx, ref, ledger.drain());
    return out;
  });
  return { ...r, calls };
}

const METRIC_RETENTION_DAYS = 14;

/** Status checks or metrics for the instances of one Region. Same coverage, back-off and ledger rules as collectors. */
async function runMonitor(ref: ConnRef, task: Task): Promise<{ state: string; count: number | null; changes: number; calls: number }> {
  const m = monitorTask(task.collector)!;
  const conn = await loadConn(ref);
  if (!conn) return { state: "failed", count: null, changes: 0, calls: 0 };
  Context.current().heartbeat(task);
  const ledger = new Ledger();
  const started = Date.now();
  const { ctx, close } = makeCtx(targetOf(ref, conn), conn.aws_account_id, task.region, task.region, ledger);
  let count = 0;
  let failure: ReturnType<typeof failureOf> | null = null;
  try {
    if (m.id === "monitor.status") {
      const rows = await readStatusChecks(ctx);
      count = rows.length;
      await withContext(pool(), ctxOf(ref), (tx) =>
        tx.query(
          `UPDATE aws_resources r SET status = x.status, status_at = now()
           FROM jsonb_to_recordset($3::jsonb) AS x(id text, status jsonb)
           WHERE r.connection_id = $1 AND r.region = $2 AND r.type = 'ec2_instance' AND r.resource_id = x.id`,
          [ref.connectionId, task.region, JSON.stringify(rows.map((s) => ({ id: s.id, status: s })))],
        ),
      );
    } else {
      const ids = await withContext(pool(), ctxOf(ref), (tx) =>
        tx.query<{ id: string }>(
          `SELECT resource_id AS id FROM aws_resources WHERE connection_id = $1 AND region = $2 AND type = 'ec2_instance'
             AND gone_at IS NULL AND state = 'running'`,
          [ref.connectionId, task.region],
        ),
      );
      const points = await readInstanceMetrics(ctx, ids.map((r) => r.id));
      count = points.length;
      await withContext(pool(), ctxOf(ref), async (tx) => {
        if (points.length)
          await tx.query(
            `INSERT INTO aws_metrics (org_id, tenant_id, connection_id, region, resource_id, metric, at, value)
             SELECT $1, $2, $3, $4, x.instance_id, x.metric, x.at, x.value
             FROM jsonb_to_recordset($5::jsonb) AS x(instance_id text, metric text, at timestamptz, value double precision)
             ON CONFLICT (connection_id, resource_id, metric, at) DO UPDATE SET value = EXCLUDED.value, read_at = now()`,
            [ref.orgId, ref.tenantId, ref.connectionId, task.region, JSON.stringify(points.map((p) => ({ instance_id: p.instanceId, metric: p.metric, at: p.at, value: p.value })))],
          );
        await tx.query("DELETE FROM aws_metrics WHERE connection_id = $1 AND at < now() - make_interval(days => $2)", [ref.connectionId, METRIC_RETENTION_DAYS]);
      });
    }
  } catch (e) {
    failure = failureOf(e, { actions: m.actions } as AwsCollector);
  } finally {
    close();
  }
  const calls = ledger.calls;
  await withContext(pool(), ctxOf(ref), async (tx) => {
    const prev = await tx.one<{ failures: number }>(
      "SELECT failures FROM aws_coverage WHERE connection_id = $1 AND region = $2 AND collector = $3",
      [ref.connectionId, task.region, m.id],
    );
    const failures = failure ? (prev?.failures ?? 0) + 1 : 0;
    const backoff = failure ? backoffMinutes(failure.state, failures) : 0;
    await coverage(tx, ref, task.region, m.id, {
      state: failure?.state ?? "complete",
      count: failure ? null : count,
      durationMs: Date.now() - started,
      error: failure?.error ?? null,
      missing: failure?.missing ?? null,
      cause: failure?.cause ?? null,
      note: failure?.note ?? null,
      success: !failure,
      failures,
      nextDueMin: Math.max(task.intervalMin, backoff),
      backoffMin: backoff,
    });
    await storeLedger(tx, ref, ledger.drain());
  });
  return { state: failure?.state ?? "complete", count: failure ? null : count, changes: 0, calls };
}

/** Recomputes each Region's activity class from what is stored (no AWS call). */
export async function reclassify(ref: ConnRef): Promise<void> {
  const conn = await loadConn(ref);
  if (!conn) return;
  const regions = regionsInScope(conn);
  const regional = COLLECTORS.filter((c) => c.scope === "regional").map((c) => c.id);
  await withContext(pool(), ctxOf(ref), async (tx) => {
    for (const region of regions) {
      const read = await tx.one<{ n: number }>(
        "SELECT count(*)::int AS n FROM aws_coverage WHERE connection_id = $1 AND region = $2 AND collector = ANY($3) AND last_success IS NOT NULL",
        [ref.connectionId, region, regional],
      );
      const workload = read && read.n > 0
        ? (await tx.one<{ n: number }>(
            `SELECT count(*)::int AS n FROM aws_resources WHERE connection_id = $1 AND region = $2 AND gone_at IS NULL
               AND (type = ANY($3) OR (type = 'vpc' AND config->>'isDefault' = 'false'))`,
            [ref.connectionId, region, [...WORKLOAD_TYPES]],
          ))!.n
        : null;
      const last = await tx.one<{ at: Date | null }>(
        "SELECT max(detected_at) AS at FROM aws_resource_changes WHERE connection_id = $1 AND region = $2",
        [ref.connectionId, region],
      );
      const activity = classifyRegion({ workload, lastChangeAt: last?.at ?? null, now: Date.now() });
      await tx.query(
        `INSERT INTO aws_regions (org_id, tenant_id, connection_id, region, activity, workload_count, last_change_at, classified_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, now())
         ON CONFLICT (connection_id, region) DO UPDATE SET activity = EXCLUDED.activity, workload_count = EXCLUDED.workload_count,
           last_change_at = EXCLUDED.last_change_at, classified_at = now()`,
        [ref.orgId, ref.tenantId, ref.connectionId, region, activity, workload, last?.at ?? null],
      );
    }
  });
}

/** Connection Doctor: base identity → assume role → account → Regions → one probe per collector. */
export async function doctor(ref: ConnRef): Promise<AwsDoctorReport> {
  const conn = await loadConn(ref);
  if (!conn) throw new Error("Connection not found.");
  const ledger = new Ledger();
  const report = await runDoctor({
    target: targetOf(ref, conn),
    expectedAccountId: conn.aws_account_id,
    regions: regionsInScope(conn),
    collectors: COLLECTORS,
    ledger,
  });
  await withContext(pool(), ctxOf(ref), async (tx) => {
    await tx.query("UPDATE aws_connections SET last_doctor = $2, last_doctor_at = now(), status = $3 WHERE id = $1", [
      ref.connectionId,
      JSON.stringify(report),
      report.status,
    ]);
    // Once the doctor passes, seed coverage rows so the matrix shows every collector × Region, "never" until first
    // read. A failed doctor seeds nothing: nothing will be read, so nothing may look pending.
    if (report.status !== "failed")
      for (const col of COLLECTORS)
        for (const region of col.scope === "global" ? [GLOBAL] : regionsInScope(conn))
        await tx.query(
          `INSERT INTO aws_coverage (org_id, tenant_id, connection_id, region, collector, state) VALUES ($1, $2, $3, $4, $5, 'never')
           ON CONFLICT DO NOTHING`,
          [ref.orgId, ref.tenantId, ref.connectionId, region, col.id],
        );
    await storeLedger(tx, ref, ledger.drain());
    await appendEvidence(tx, {
      tenantId: ref.tenantId,
      actorType: "workflow",
      actorId: null,
      actorLabel: "awsDoctor",
      action: "aws.doctor_finished",
      targetType: "aws_connection",
      targetId: ref.connectionId,
      outcome: report.status === "failed" ? "failed" : "succeeded",
      detail: { status: report.status, account: report.accountId, failing: report.steps.filter((s) => s.state !== "ok").map((s) => s.name) },
    });
  });
  return report;
}

// Re-exported for the coverage seed in tests.
export { coverage };
