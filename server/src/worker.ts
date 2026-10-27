import { hostname } from "os";
import { config } from "./config";
import { pool, query } from "./db";

const workerId = `${hostname()}-${process.pid}`;

// Each job runs on its own: one failing job never stops the others or the loop.
const jobs: Array<{ name: string; run: () => Promise<void> }> = [
  {
    name: "heartbeat",
    run: async () => {
      await query(
        `INSERT INTO worker_heartbeat (worker_id, version, last_beat) VALUES ($1, $2, NOW())
         ON CONFLICT (worker_id) DO UPDATE SET version = EXCLUDED.version, last_beat = NOW()`,
        [workerId, config.version],
      );
      await query(
        `DELETE FROM worker_heartbeat WHERE last_beat < NOW() - interval '1 day'`,
      );
    },
  },
  {
    name: "expire-sessions",
    run: async () => {
      await query("DELETE FROM sessions WHERE expires_at < NOW()");
    },
  },
];

let stopping = false;

async function cycle(): Promise<void> {
  for (const job of jobs) {
    try {
      await job.run();
    } catch (error) {
      console.error(`job ${job.name} failed: ${(error as Error).message}`);
    }
  }
}

async function loop(): Promise<void> {
  console.log(
    `OpsX worker ${workerId} started (every ${config.workerIntervalMs} ms)`,
  );
  while (!stopping) {
    await cycle();
    await new Promise((r) => setTimeout(r, config.workerIntervalMs));
  }
  await pool.end();
}

for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => (stopping = true));
loop();
