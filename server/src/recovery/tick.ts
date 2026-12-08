import { audit } from "../audit";
import { one, query } from "../db";
import { maintainOne } from "./backup";
import { applyRetention, expirePackages, pollJob, recheckIntegrity, startExport } from "./jobs";
import { planExport, type ExportOptions } from "./planner";

// The worker's part of recovery (ADR-0016): follow running jobs, start approved ones that weren't started (an API
// restart between approval and start), run due backup policies under their standing approval, and re-check packages (L1).

const SYSTEM = { system: "recovery" } as const;
let lastIntegrity = 0;

export async function recoveryTick(): Promise<void> {
  for (const j of await query<{ id: string }>("SELECT id FROM recovery_jobs WHERE state IN ('running', 'waiting') ORDER BY polled_at NULLS FIRST LIMIT 10"))
    await pollJob(j.id).catch((e) => console.error(`recovery job ${j.id}: ${(e as Error).message}`));
  for (const j of await query<{ id: string }>("SELECT id FROM recovery_jobs WHERE kind = 'export' AND state = 'approved' AND decided_at < NOW() - INTERVAL '2 minutes' LIMIT 5"))
    await startExport(j.id);
  // A job stuck in "preparing" (the API stopped mid-way) is marked interrupted, never left looking busy.
  await query("UPDATE recovery_jobs SET state = 'interrupted', error = 'stopped while preparing (OpsX restarted); continue or cancel it' WHERE state = 'preparing' AND started_at IS NULL AND decided_at < NOW() - INTERVAL '15 minutes'");
  await runSchedules();
  await expirePackages();
  if (Date.now() - lastIntegrity > 3_600_000) {
    lastIntegrity = Date.now();
    await recheckIntegrity();
  }
  // S3 repositories: one per 10 minutes at most (statistics and a check daily, prune after a forget).
  if (Date.now() - lastUpkeep > 600_000) {
    lastUpkeep = Date.now();
    await maintainOne().catch((e) => console.error(`backup upkeep: ${(e as Error).message}`));
  }
}
let lastUpkeep = 0;

async function runSchedules(): Promise<void> {
  const due = await query<{ id: string; server_id: string; store_id: string; options: ExportOptions; interval_hours: number; approved_by: string; created_by: string | null; server_name: string }>(
    `SELECT sc.id, sc.server_id, sc.store_id, sc.options, sc.interval_hours, sc.approved_by, sc.created_by, s.name AS server_name
     FROM recovery_schedules sc JOIN servers s ON s.id = sc.server_id AND s.deleted_at IS NULL
     WHERE sc.enabled AND sc.approved_by IS NOT NULL AND sc.next_run_at <= NOW() LIMIT 5`);
  for (const s of due) {
    await query("UPDATE recovery_schedules SET last_run_at = NOW(), next_run_at = NOW() + make_interval(hours => $2) WHERE id = $1", [s.id, s.interval_hours]);
    // One backup per server at a time, so a running service is never slowed by two copies at once.
    const busy = await one("SELECT 1 FROM recovery_jobs WHERE server_id = $1 AND state IN ('approved', 'preparing', 'running', 'waiting')", [s.server_id]);
    if (busy) {
      await audit(SYSTEM, "recovery.schedule.skipped", { type: "recovery_schedule", id: s.id }, { server: s.server_name, why: "another backup is running on this server" });
      continue;
    }
    const inv = await one<{ inventory: Record<string, unknown> | null }>("SELECT inventory FROM recovery_agents WHERE server_id = $1", [s.server_id]);
    if (!inv?.inventory) {
      await audit(SYSTEM, "recovery.schedule.skipped", { type: "recovery_schedule", id: s.id }, { server: s.server_name, why: "no discovery" });
      continue;
    }
    const p = planExport(inv.inventory, s.options);
    if (p.downtime) {
      await audit(SYSTEM, "recovery.schedule.skipped", { type: "recovery_schedule", id: s.id }, { server: s.server_name, why: "a scheduled backup never stops services" });
      continue;
    }
    if (s.options.apps?.length && !p.components.length) {
      await audit(SYSTEM, "recovery.schedule.skipped", { type: "recovery_schedule", id: s.id }, { server: s.server_name, why: "the application wasn't found in the latest discovery" });
      continue;
    }
    // Secrets need an approval every time (D2): the run waits for one instead of starting, once per policy.
    const standing = p.risk !== "high";
    if (!standing && (await one("SELECT 1 FROM recovery_jobs WHERE schedule_id = $1 AND state = 'pending_approval'", [s.id]))) continue;
    const j = await one<{ id: string }>(
      `INSERT INTO recovery_jobs (kind, server_id, server_name, store_id, schedule_id, options, preview, risk, reason, state, requested_by, decided_by, decided_at, decision_note)
       VALUES ('export', $1, $2, $3, $4, $5, $6, $7, 'scheduled backup', $8, $9, $10, $11, $12) RETURNING id`,
      [s.server_id, s.server_name, s.store_id, s.id, JSON.stringify(s.options), JSON.stringify(p), p.risk, standing ? "approved" : "pending_approval",
        standing ? s.approved_by : s.created_by, standing ? s.approved_by : null, standing ? new Date() : null, standing ? "standing approval of the backup policy" : null],
    );
    await audit(SYSTEM, standing ? "recovery.schedule.run" : "recovery.schedule.needs_approval", { type: "recovery_job", id: j!.id },
      { server: s.server_name, schedule: s.id, application: p.application?.name ?? null });
    if (standing) await startExport(j!.id);
  }
}

export { applyRetention };
