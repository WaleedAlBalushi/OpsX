import { audit } from "../audit";
import { one, query } from "../db";
import { applyRetention, pollJob, recheckIntegrity, startExport, startRestore } from "./jobs";
import { planExport, type ExportOptions } from "./planner";

// The worker's part of recovery (ADR-0016): follow running jobs, start approved ones that weren't started (an API
// restart between approval and start), run due schedules under their standing approval, and re-check packages (L1).

const SYSTEM = { system: "recovery" } as const;
let lastIntegrity = 0;

export async function recoveryTick(): Promise<void> {
  for (const j of await query<{ id: string }>("SELECT id FROM recovery_jobs WHERE state IN ('running', 'waiting') ORDER BY polled_at NULLS FIRST LIMIT 10"))
    await pollJob(j.id).catch((e) => console.error(`recovery job ${j.id}: ${(e as Error).message}`));
  for (const j of await query<{ id: string; kind: string }>("SELECT id, kind FROM recovery_jobs WHERE state = 'approved' AND decided_at < NOW() - INTERVAL '2 minutes' LIMIT 5"))
    await (j.kind === "export" ? startExport(j.id) : startRestore(j.id));
  // A job stuck in "preparing" (the API stopped mid-way) is marked interrupted, never left looking busy.
  await query("UPDATE recovery_jobs SET state = 'interrupted', error = 'stopped while preparing (OpsX restarted); continue or cancel it' WHERE state = 'preparing' AND started_at IS NULL AND decided_at < NOW() - INTERVAL '15 minutes'");
  await runSchedules();
  if (Date.now() - lastIntegrity > 3_600_000) {
    lastIntegrity = Date.now();
    await recheckIntegrity();
  }
}

async function runSchedules(): Promise<void> {
  const due = await query<{ id: string; server_id: string; store_id: string; options: ExportOptions; interval_hours: number; approved_by: string; server_name: string }>(
    `SELECT sc.id, sc.server_id, sc.store_id, sc.options, sc.interval_hours, sc.approved_by, s.name AS server_name
     FROM recovery_schedules sc JOIN servers s ON s.id = sc.server_id AND s.deleted_at IS NULL
     WHERE sc.enabled AND sc.approved_by IS NOT NULL AND sc.next_run_at <= NOW() LIMIT 5`);
  for (const s of due) {
    await query("UPDATE recovery_schedules SET last_run_at = NOW(), next_run_at = NOW() + make_interval(hours => $2) WHERE id = $1", [s.id, s.interval_hours]);
    const busy = await one("SELECT 1 FROM recovery_jobs WHERE server_id = $1 AND state IN ('approved', 'preparing', 'running', 'waiting')", [s.server_id]);
    if (busy) {
      await audit(SYSTEM, "recovery.schedule.skipped", { type: "recovery_schedule", id: s.id }, { server: s.server_name, why: "another recovery job is running on this server" });
      continue;
    }
    const inv = await one<{ inventory: Record<string, unknown> | null }>("SELECT inventory FROM recovery_agents WHERE server_id = $1", [s.server_id]);
    if (!inv?.inventory) {
      await audit(SYSTEM, "recovery.schedule.skipped", { type: "recovery_schedule", id: s.id }, { server: s.server_name, why: "no discovery" });
      continue;
    }
    const p = planExport(inv.inventory, s.options);
    if (p.downtime) {
      await audit(SYSTEM, "recovery.schedule.skipped", { type: "recovery_schedule", id: s.id }, { server: s.server_name, why: "a scheduled export never stops services" });
      continue;
    }
    const j = await one<{ id: string }>(
      `INSERT INTO recovery_jobs (kind, server_id, server_name, store_id, schedule_id, options, preview, risk, reason, state, requested_by, decided_by, decided_at, decision_note)
       VALUES ('export', $1, $2, $3, $4, $5, $6, $7, 'scheduled backup', 'approved', $8, $8, NOW(), 'standing approval of the schedule') RETURNING id`,
      [s.server_id, s.server_name, s.store_id, s.id, JSON.stringify(s.options), JSON.stringify(p), p.risk, s.approved_by],
    );
    await audit(SYSTEM, "recovery.schedule.run", { type: "recovery_job", id: j!.id }, { server: s.server_name, schedule: s.id });
    await startExport(j!.id);
  }
}

export { applyRetention };
