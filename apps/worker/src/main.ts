import { hostname } from "node:os";
import { DISCOVERY_TASK_QUEUE, MOBILITY_TASK_QUEUE, OPERATIONS_TASK_QUEUE, PLATFORM_TASK_QUEUE } from "@opsx/contracts";
import { withoutContext } from "@opsx/db";
import { NativeConnection, Worker } from "@temporalio/worker";
import * as platformActivities from "./activities";
import * as discoveryActivities from "./aws/activities";
import { closePool, pool } from "./db";
import * as operationActivities from "./ops/activities";
import * as backupActivities from "./backup/activities";

// One binary, separate containers (docs/02-architecture.md §1): OPSX_WORKER_QUEUES=platform runs OpsX's own jobs;
// OPSX_WORKER_QUEUES=discovery runs AWS discovery (read-only role); OPSX_WORKER_QUEUES=operations runs changes and is
// the only one that assumes Operator roles. Both AWS workers get the AWS base identity; nothing else does.

const address = process.env.OPSX_TEMPORAL_ADDRESS ?? "temporal:7233";
const namespace = process.env.OPSX_TEMPORAL_NAMESPACE ?? "default";
const version = process.env.OPSX_VERSION ?? "0.1.0-dev";
const QUEUES = {
  platform: { taskQueue: PLATFORM_TASK_QUEUE, activities: platformActivities },
  discovery: { taskQueue: DISCOVERY_TASK_QUEUE, activities: discoveryActivities },
  operations: { taskQueue: OPERATIONS_TASK_QUEUE, activities: operationActivities },
  mobility: { taskQueue: MOBILITY_TASK_QUEUE, activities: backupActivities },
} as const;
const selected = (process.env.OPSX_WORKER_QUEUES ?? "platform").split(",").map((s) => s.trim()) as Array<
  keyof typeof QUEUES
>;
const workerId = `${hostname()}:${process.pid}`;

async function beat(): Promise<void> {
  await withoutContext(pool(), async (tx) => {
    for (const q of selected)
      await tx.query(
        `INSERT INTO worker_heartbeats (worker_id, task_queue, version, last_beat) VALUES ($1, $2, $3, now())
         ON CONFLICT (worker_id) DO UPDATE SET last_beat = now(), version = EXCLUDED.version, task_queue = EXCLUDED.task_queue`,
        [`${workerId}/${q}`, QUEUES[q].taskQueue, version],
      );
    // Rows of workers that stopped long ago (each container restart has a new id).
    await tx.query("DELETE FROM worker_heartbeats WHERE last_beat < now() - interval '1 day'");
  });
}

async function connect(): Promise<NativeConnection> {
  // Temporal may still be starting (compose): retry for up to ~2 minutes.
  for (let attempt = 1; ; attempt++) {
    try {
      return await NativeConnection.connect({ address });
    } catch (e) {
      if (attempt >= 24) throw e;
      console.log(`[worker] Temporal not reachable at ${address} (attempt ${attempt}), retrying in 5 s`);
      await new Promise((r) => setTimeout(r, 5_000));
    }
  }
}

async function main(): Promise<void> {
  for (const q of selected)
    if (!QUEUES[q]) throw new Error(`Unknown worker queue "${q}" (use platform, discovery, operations, mobility).`);
  const connection = await connect();
  const workers = await Promise.all(
    selected.map((q) =>
      Worker.create({
        connection,
        namespace,
        taskQueue: QUEUES[q].taskQueue,
        workflowsPath: require.resolve("./workflows"),
        activities: QUEUES[q].activities,
        identity: `${workerId}/${q}`,
      }),
    ),
  );
  await beat();
  const timer = setInterval(
    () => beat().catch((e: Error) => console.error(`[worker] heartbeat failed: ${e.message}`)),
    30_000,
  );
  console.log(`[worker] ${workerId} polling ${selected.map((q) => QUEUES[q].taskQueue).join(", ")} on ${address}`);
  try {
    await Promise.all(workers.map((w) => w.run())); // return after SIGINT/SIGTERM once in-flight tasks are handed back
  } finally {
    clearInterval(timer);
    await connection.close();
    await closePool();
  }
}

main().catch((e: Error) => {
  console.error(`[worker] stopped: ${e.message}`);
  process.exit(1);
});
