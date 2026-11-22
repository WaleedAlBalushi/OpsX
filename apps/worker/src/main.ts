import { hostname } from "node:os";
import { PLATFORM_TASK_QUEUE } from "@opsx/contracts";
import { withoutContext } from "@opsx/db";
import { NativeConnection, Worker } from "@temporalio/worker";
import * as activities from "./activities";
import { closePool, pool } from "./db";

// The platform worker: runs OpsX's own durable jobs (Phase 1: evidence chain verification). Later phases add
// separate workers with separate credentials (discovery, operations, mobility): docs/02-architecture.md §1.

const address = process.env.OPSX_TEMPORAL_ADDRESS ?? "temporal:7233";
const namespace = process.env.OPSX_TEMPORAL_NAMESPACE ?? "default";
const version = process.env.OPSX_VERSION ?? "0.1.0-dev";
const workerId = `${hostname()}:${process.pid}`;

async function beat(): Promise<void> {
  await withoutContext(pool(), async (tx) => {
    await tx.query(
      `INSERT INTO worker_heartbeats (worker_id, task_queue, version, last_beat) VALUES ($1, $2, $3, now())
       ON CONFLICT (worker_id) DO UPDATE SET last_beat = now(), version = EXCLUDED.version`,
      [workerId, PLATFORM_TASK_QUEUE, version],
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
  const connection = await connect();
  const worker = await Worker.create({
    connection,
    namespace,
    taskQueue: PLATFORM_TASK_QUEUE,
    workflowsPath: require.resolve("./workflows"),
    activities,
    identity: workerId,
  });
  await beat();
  const timer = setInterval(() => beat().catch((e: Error) => console.error(`[worker] heartbeat failed: ${e.message}`)), 30_000);
  console.log(`[worker] ${workerId} polling task queue ${PLATFORM_TASK_QUEUE} on ${address}`);
  try {
    await worker.run(); // returns after SIGINT/SIGTERM once in-flight tasks are handed back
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
