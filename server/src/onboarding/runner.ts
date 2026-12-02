import { audit } from "../audit";
import { one, query } from "../db";
import { adapterOf } from "./registry";
import { afterStep, enrollmentState, nextStep, summaryOf, type StepResult, type StepRow } from "./state";
import type { Enrollment } from "./types";

// Runs enrollments (ADR-0018) inside the operator process. One runner holds an enrollment at a time (a lease in the
// database). If OpsX stops in the middle, the lease runs out and the step is started again: every step looks before it
// acts, so that never creates anything twice.

const LEASE = "INTERVAL '12 minutes'"; // longer than the longest step (an installer: 7 minutes)
const MAX_PARALLEL = 3;
const busy = new Set<string>();

export interface StoredStep extends StepRow {
  id: string;
}

const COLUMNS = "id, provider, name, customer_id, environment, parent_id, server_id, target, capabilities, input, facts, state, key_secret_id, created_by";
export const enrollmentOf = (id: string) => one<Enrollment>(`SELECT ${COLUMNS} FROM enrollments WHERE id = $1`, [id]);

/** Creates missing step rows and leaves existing ones alone, so a repeated run continues where it was. */
export async function ensureSteps(e: Enrollment): Promise<void> {
  const steps = adapterOf(e.provider)?.steps(e) ?? [];
  for (const [i, s] of steps.entries())
    await query(
      `INSERT INTO enrollment_steps (enrollment_id, key, stage, title, position) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (enrollment_id, key) DO UPDATE SET stage = EXCLUDED.stage, title = EXCLUDED.title, position = EXCLUDED.position`,
      [e.id, s.key, s.stage, s.title, i],
    );
}

async function claim(): Promise<string | null> {
  const r = await one<{ id: string }>(
    `UPDATE enrollments SET lease_until = NOW() + ${LEASE} WHERE id = (
       SELECT id FROM enrollments WHERE state IN ('running', 'needs_you') AND next_run_at <= NOW() AND (lease_until IS NULL OR lease_until < NOW())
       ORDER BY next_run_at FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING id`,
  );
  return r?.id ?? null;
}

async function advance(id: string): Promise<void> {
  for (;;) {
    const e = await enrollmentOf(id);
    if (!e || (e.state !== "running" && e.state !== "needs_you")) return;
    const adapter = adapterOf(e.provider);
    if (!adapter?.available) return;
    const specs = new Map(adapter.steps(e).map((s) => [s.key, s]));
    const rows = await query<StoredStep>("SELECT id, key, state, attempts FROM enrollment_steps WHERE enrollment_id = $1 ORDER BY position", [id]);
    const step = nextStep(rows);
    if (!step) return settle(e, rows);
    const spec = specs.get(step.key);
    await query("UPDATE enrollments SET lease_until = NOW() + " + LEASE + " WHERE id = $1", [id]);
    // A step that waits for a person keeps showing its help while it's checked again.
    await query("UPDATE enrollment_steps SET state = CASE WHEN state = 'needs_you' THEN state ELSE 'running' END, started_at = COALESCE(started_at, NOW()) WHERE id = $1", [step.id]);
    let r: StepResult;
    try {
      r = spec ? await spec.run(e) : { state: "unavailable", detail: "This step no longer exists in this version." };
    } catch (x) {
      r = { state: "retry", detail: (x as Error).message.slice(0, 400) };
    }
    const next = afterStep(step, r);
    await query(
      `UPDATE enrollment_steps SET state = $2, attempts = $3, detail = $4, evidence = $5, help = $6, finished_at = CASE WHEN $2 IN ('done', 'unavailable', 'failed') THEN NOW() END WHERE id = $1`,
      [step.id, next.state, next.attempts, r.detail, "evidence" in r && r.evidence ? JSON.stringify(r.evidence) : null, r.state === "needs_you" ? JSON.stringify(r.help) : null],
    );
    if ("facts" in r && r.facts) await query("UPDATE enrollments SET facts = facts || $2::jsonb WHERE id = $1", [id, JSON.stringify(r.facts)]);
    step.state = next.state;
    if (next.state === "done" || next.state === "unavailable") continue;
    await query("UPDATE enrollments SET next_run_at = NOW() + make_interval(secs => $2) WHERE id = $1", [id, next.waitMs / 1000]);
    return settle(e, rows);
  }
}

async function settle(e: Enrollment, rows: StoredStep[]): Promise<void> {
  const state = enrollmentState(rows);
  // Cancelled meanwhile: stays cancelled.
  const moved = await one(
    `UPDATE enrollments SET state = $2, updated_at = NOW(), finished_at = CASE WHEN $2 IN ('active', 'failed') THEN NOW() END
     WHERE id = $1 AND state IN ('running', 'needs_you') RETURNING id`,
    [e.id, state],
  );
  if (moved && state !== e.state && (state === "active" || state === "failed")) {
    const s = summaryOf(rows);
    await audit({ system: "onboarding" }, `enrollment.${state}`, { type: "enrollment", id: e.id }, { name: e.name, provider: e.provider, target: e.target, verified: s.verified, capabilities: s.total });
  }
}

/** Called by the operator on every tick. Never throws; a paused OpsX starts nothing. */
export async function onboardingTick(): Promise<void> {
  while (busy.size < MAX_PARALLEL) {
    const id = await claim();
    if (!id) return;
    busy.add(id);
    void advance(id)
      .catch((x) => console.error(`enrollment ${id}: ${(x as Error).message}`))
      .finally(async () => {
        await query("UPDATE enrollments SET lease_until = NULL WHERE id = $1", [id]).catch(() => undefined);
        busy.delete(id);
      });
  }
}
