import { pool as db, query } from "./db";
import { retention, runCycle } from "./aws/scheduler";
import { setProcessOrigin } from "./request-context";

setProcessOrigin("collector");

// AWS collector: its own process and container (docs/integrations/aws.md), so AWS discovery never
// shares the assurance worker's time or limits. Strictly read-only towards AWS. If it stops, Splunk monitoring is
// unchanged and AWS pages say the collector isn't running.

const CONCURRENCY = Math.min(
  8,
  Math.max(1, Number(process.env.OPSX_AWS_CONCURRENCY ?? 3) || 3),
);
const CYCLE_MS = 30_000;
const BUDGET_MS = 10 * 60_000; // one cycle never runs longer than this; what's left is due next cycle
let stopping = false;
let wake: (() => void) | null = null;
let lastRetention = 0;

async function beat(last: unknown) {
  await query(
    `INSERT INTO aws_collector_state (id, heartbeat_at, last_cycle) VALUES ('aws-collector', NOW(), $1)
     ON CONFLICT (id) DO UPDATE SET heartbeat_at = NOW(), last_cycle = COALESCE($1, aws_collector_state.last_cycle)`,
    [last === null ? null : JSON.stringify(last)],
  );
}

async function loop() {
  console.log(`aws-collector started (concurrency ${CONCURRENCY})`);
  while (!stopping) {
    const started = Date.now();
    try {
      await beat(null);
      // Heartbeat while a long cycle runs, so "running" stays true.
      const hb = setInterval(
        () => void beat(null).catch(() => undefined),
        20_000,
      );
      try {
        const s = await runCycle(CONCURRENCY, BUDGET_MS);
        await beat({ ...s, at: new Date().toISOString() });
        if (s.tasks)
          console.log(
            `aws cycle: ${s.tasks} tasks, ${s.ok} ok, ${s.failed} failed, ${s.changes} changes, ${s.ms} ms`,
          );
      } finally {
        clearInterval(hb);
      }
      if (Date.now() - lastRetention > 24 * 3_600_000) {
        lastRetention = Date.now();
        await retention();
      }
    } catch (e) {
      console.error(`aws cycle failed: ${(e as Error).message}`);
    }
    const wait = Math.max(1_000, CYCLE_MS - (Date.now() - started));
    await new Promise<void>((r) => {
      const t = setTimeout(r, wait);
      wake = () => {
        clearTimeout(t);
        r();
      };
    });
  }
  await db.end();
}

for (const sig of ["SIGTERM", "SIGINT"] as const)
  process.on(sig, () => {
    stopping = true;
    wake?.();
  });

void loop();
