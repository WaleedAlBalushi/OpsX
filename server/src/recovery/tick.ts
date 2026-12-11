import { maintainOne } from "./backup";
import { discoverDue } from "./discovery";
import { retireExports } from "./retire-exports";
import { expirePackages, pollJob, recheckIntegrity } from "./jobs";
import { query } from "../db";
import { retentionSweep, retryOrNotify, runDuePolicies, startQueued } from "./policy-run";

// The worker's part of recovery (ADR-0016, ADR-0026): follow running jobs, run due backup policies, start queued jobs
// (one per server, a few at once), retry failed policy runs, keep retention, re-check older packages, upkeep in S3.

let lastIntegrity = 0;
let lastUpkeep = 0;
let lastRetention = 0;

export async function recoveryTick(): Promise<void> {
  for (const j of await query<{ id: string }>("SELECT id FROM recovery_jobs WHERE kind = 'export' AND state IN ('running', 'waiting') ORDER BY polled_at NULLS FIRST LIMIT 10"))
    await pollJob(j.id).catch((e) => console.error(`recovery job ${j.id}: ${(e as Error).message}`));
  // A job stuck in "preparing" (the API stopped mid-way) is marked interrupted, never left looking busy.
  await query("UPDATE recovery_jobs SET state = 'interrupted', error = 'stopped while preparing (OpsX restarted); continue or cancel it' WHERE state = 'preparing' AND started_at IS NULL AND decided_at < NOW() - INTERVAL '15 minutes'");
  // OpsX's own backup runs inside the worker: one left "running" by a restart is failed (the next run starts clean).
  await query("UPDATE recovery_jobs SET state = 'failed', error = 'OpsX restarted during its own backup; it runs again with the next schedule', finished_at = NOW() WHERE kind = 'self' AND state = 'running' AND started_at < NOW() - INTERVAL '6 hours'");
  void discoverDue().catch((e) => console.error(`discovery: ${(e as Error).message}`)); // up to five minutes: in the background
  await runDuePolicies();
  await startQueued();
  await retryOrNotify();
  await expirePackages();
  await retireExports().catch((e) => console.error(`exports clean-up: ${(e as Error).message}`));
  if (Date.now() - lastIntegrity > 3_600_000) {
    lastIntegrity = Date.now();
    await recheckIntegrity();
  }
  if (Date.now() - lastRetention > 3_600_000) {
    lastRetention = Date.now();
    await retentionSweep();
  }
  // S3 repositories: one per 10 minutes at most (size and a check daily, prune after a forget).
  if (Date.now() - lastUpkeep > 600_000) {
    lastUpkeep = Date.now();
    await maintainOne().catch((e) => console.error(`backup upkeep: ${(e as Error).message}`));
  }
}
