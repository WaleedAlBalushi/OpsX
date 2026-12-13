import { hostname } from "os";
import { pool, query } from "./db";
import { expireApprovals } from "./workflows/approvals";
import { executeRun, loadSettings } from "./workflows/engine";
import { registerAll } from "./workflows/nodes";
import { runFor, setProcessOrigin } from "./request-context";

setProcessOrigin("workflow");

// Workflow runner: its own process and container, separate from the assurance worker (ADR-0009). It only touches the
// workflow tables and the read-only connectors; if it stops, monitoring carries on unchanged.

registerAll();
const runnerId = `${hostname()}-${process.pid}`;
const active = new Map<string, AbortController>();
let stopping = false;

// Claims the oldest queued run, or a running one whose runner stopped sending heartbeats (crash or restart).
async function claim(): Promise<string | null> {
  const rows = await query<{ id: string }>(
    `UPDATE workflow_runs SET status = 'running', runner_id = $1, heartbeat_at = NOW(), started_at = COALESCE(started_at, NOW())
     WHERE id = (SELECT id FROM workflow_runs
                 WHERE status = 'queued' OR (status = 'running' AND heartbeat_at < NOW() - interval '90 seconds')
                 ORDER BY queued_at FOR UPDATE SKIP LOCKED LIMIT 1)
     RETURNING id`,
    [runnerId],
  );
  return rows[0]?.id ?? null;
}

async function start(id: string) {
  const ac = new AbortController();
  active.set(id, ac);
  try {
    const who = (await query<{ started_by: string | null }>("SELECT started_by::text FROM workflow_runs WHERE id = $1", [id]))[0];
    await runFor("workflow", who?.started_by ?? null, id, () => executeRun(id, ac.signal));
  } catch (e) {
    await query(
      "UPDATE workflow_runs SET status = 'failed', error = $2, finished_at = NOW() WHERE id = $1 AND status = 'running'",
      [id, (e as Error).message.slice(0, 2000)],
    );
  } finally {
    active.delete(id);
  }
}

let lastCleanup = 0;
async function tick() {
  const { enabled, limits } = await loadSettings();
  // Kill switch: stop running runs at their next step, claim nothing new.
  if (!enabled) {
    if (active.size)
      await query(
        "UPDATE workflow_runs SET cancel_requested = true WHERE status = 'running' AND runner_id = $1",
        [runnerId],
      );
    return;
  }
  if (active.size)
    await query(
      "UPDATE workflow_runs SET heartbeat_at = NOW() WHERE id = ANY($1)",
      [[...active.keys()]],
    );
  // Approvals nobody decided in time expire; their runs resume and the step fails with that reason.
  await expireApprovals();
  while (active.size < limits.maxRuns && !stopping) {
    const id = await claim();
    if (!id) break;
    void start(id);
  }
  if (Date.now() - lastCleanup > 3_600_000) {
    lastCleanup = Date.now();
    // Retention: runs and steps go after the limit; findings stay (their run link becomes empty).
    await query(
      "DELETE FROM workflow_runs WHERE queued_at < NOW() - make_interval(days => $1) AND status NOT IN ('queued', 'running', 'waiting')",
      [limits.retentionDays],
    );
  }
}

async function loop() {
  console.log(`OpsX workflow runner ${runnerId} started`);
  while (!stopping) {
    try {
      await tick();
    } catch (e) {
      console.error(`runner tick failed: ${(e as Error).message}`);
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  // Running runs are not cancelled on shutdown: their heartbeat stops, and the next runner resumes them from
  // their last finished step.
  await pool.end();
}

for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => (stopping = true));
void loop();
