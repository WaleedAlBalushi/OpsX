import { audit } from "../audit";
import { one, query } from "../db";
import { backupStorage } from "./backup";
import { agentOf } from "./channel";
import { applyPolicyRetention, continueJob, jobOf, notifyProblem, startExport } from "./jobs";
import { planExport } from "./planner";
import { expandScope, expandSelection, groupOf, nextRun, parseSchedule, type PolicyScope, type Schedule, type ScopeServer } from "./policies";
import { runSelfBackup } from "./self";
import { ensureS3Store } from "./store";

// Running backup policies (ADR-0026 §4): each run expands the policy's scope against the newest discoveries and queues
// one job per target under the policy's standing approval. Secrets or downtime wait for an approval each time. The
// queue starts jobs one per server and at most OPSX_BACKUP_CONCURRENCY at once. Failed runs are retried (an
// interrupted one resumes) up to the policy's limit; then a notice goes out. Retention keeps the last usable backup.

const SYSTEM = { system: "backup-policy" } as const;
export const CONCURRENCY = Math.max(1, Math.min(20, Number(process.env.OPSX_BACKUP_CONCURRENCY ?? 3) || 3));
const ACTIVE = "('approved', 'preparing', 'running', 'waiting')";

export interface PolicyRow {
  id: string; name: string; scope: PolicyScope; backup_type: string; schedule: Schedule; keep_last: number; retries: number; rate_mib: number | null;
  include_secrets?: boolean; secrets_authorized_by?: string | null;
  state: string; approved_by: string | null; approved_at: Date | null; created_by: string | null; next_run_at: Date | null; last_run_at: Date | null;
}

/** Servers a policy may reach (agents set up, not deleted), with their newest discovery. */
export async function scopeServers(customers: ReadonlySet<string> | null = null): Promise<ScopeServer[]> {
  const rows = await query<{ id: string; name: string; customer_id: string | null; tags: Record<string, unknown> | null; inventory: Record<string, unknown> | null; exports: unknown; version: string | null; custom: string[] | null }>(
    `SELECT s.id, s.name, s.customer_id, s.tags, a.inventory, a.agent_info->'exports' AS exports, a.agent_info->>'version' AS version,
       (SELECT array_agg(c.path ORDER BY c.path) FROM recovery_custom_paths c WHERE c.server_id = s.id) AS custom
     FROM recovery_agents a JOIN servers s ON s.id = a.server_id AND s.deleted_at IS NULL WHERE a.enabled ORDER BY s.name`);
  return rows.filter((r) => !customers || (r.customer_id !== null && customers.has(r.customer_id)))
    .map((r) => ({ id: r.id, name: r.name, customerId: r.customer_id, tags: r.tags, group: groupOf({ customerId: r.customer_id, tags: r.tags }), inventory: r.inventory,
      ready: !!r.exports && !!r.version, customPaths: r.custom ?? [] }));
}

/** One run of a policy now: queue its targets. by = the user who asked, or "schedule". */
export async function runPolicy(p: PolicyRow, by: { id: string | null; label: string }): Promise<{ queued: number; waiting: number; skipped: Array<{ server: string; key: string | null; why: string }> }> {
  const out = { queued: 0, waiting: 0, skipped: [] as Array<{ server: string; key: string | null; why: string }> };
  const servers = await scopeServers();
  const withOpsx = p.scope.level === "opsx" || (p.scope.level === "selection" && expandSelection(p.scope.selection ?? {}, servers).opsx);
  if (withOpsx) {
    void runSelfBackup(p.id, by.label).catch((e: unknown) => notifyProblem(`:red_circle: OpsX's own backup failed (${p.name}): ${(e as Error).message}`));
    out.queued++;
    if (p.scope.level === "opsx") return out;
  }
  const st = await backupStorage();
  if (!st) {
    out.skipped.push({ server: "—", key: null, why: "the backup storage isn't tested yet" });
    return out;
  }
  const store = await ensureS3Store(st.bucket);
  if (!store) throw new Error("The S3 store record couldn't be made.");
  const { targets, skipped } = expandScope(p.scope, servers);
  out.skipped.push(...skipped.map((s) => ({ server: s.serverName, key: s.key, why: s.why })));
  const ready = new Set(servers.filter((s) => s.ready).map((s) => s.id));
  for (const t of targets) {
    if (!ready.has(t.serverId)) continue; // listed in skipped already
    // Never twice at once: two schedules covering the same item, or a run still going, don't queue it again.
    if (await one(`SELECT 1 FROM recovery_jobs WHERE server_id = $1 AND target_key = $2 AND state IN ('pending_approval', ${ACTIVE.slice(1, -1)})`, [t.serverId, t.key])) {
      out.skipped.push({ server: t.serverName, key: t.key, why: "already queued or running" });
      continue;
    }
    const inv = await one<{ inventory: Record<string, unknown> }>("SELECT inventory FROM recovery_agents WHERE server_id = $1", [t.serverId]);
    const secrets = p.include_secrets && p.secrets_authorized_by ? ((inv!.inventory.secrets as Array<{ path: string }> | undefined) ?? []).map((x) => x.path) : [];
    const plan = planExport(inv!.inventory, { apps: [t.key], linux: false, backupType: p.backup_type as "config" | "data" | "complete", rateMiB: p.rate_mib ?? undefined, secrets });
    if (!plan.components.length || !plan.application) {
      out.skipped.push({ server: t.serverName, key: t.key, why: "nothing to back up for this target in the newest discovery" });
      continue;
    }
    if (plan.downtime) {
      out.skipped.push({ server: t.serverName, key: t.key, why: "needs downtime: a maintenance backup is approved separately each time" });
      continue;
    }
    // Routine runs go ahead under the schedule; secrets only when a SOC lead or admin authorised them for this schedule.
    const standing = !plan.downtime && (plan.risk !== "high" || (!!p.secrets_authorized_by && plan.secrets.some((x) => x.included)));
    const j = await one<{ id: string }>(
      `INSERT INTO recovery_jobs (kind, server_id, server_name, store_id, options, preview, risk, reason, state, requested_by, decided_by, decided_at, decision_note, policy_id, target_key)
       VALUES ('export', $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) RETURNING id`,
      [t.serverId, t.serverName, store.id, JSON.stringify({ apps: [t.key], linux: false, backupType: p.backup_type, rateMiB: p.rate_mib ?? undefined, secrets }), JSON.stringify(plan), plan.risk,
        `${by.label === "schedule" ? "Scheduled" : `Run now by ${by.label}`}: policy ${p.name}`.slice(0, 500), standing ? "approved" : "pending_approval",
        by.id ?? p.created_by, standing ? p.approved_by : null, standing ? new Date() : null,
        standing ? `standing approval of the policy ${p.name}` : null, p.id, t.key]);
    if (standing) out.queued++;
    else out.waiting++;
    await audit(SYSTEM, standing ? "backup.policy.queued" : "backup.policy.needs_approval", { type: "recovery_job", id: j!.id }, { policy: p.name, server: t.serverName, target: t.key, risk: plan.risk });
  }
  await audit(SYSTEM, "backup.policy.run", { type: "backup_policy", id: p.id }, { policy: p.name, by: by.label, queued: out.queued, waiting: out.waiting, skipped: out.skipped.slice(0, 20) });
  return out;
}

/** Due policies (the worker, every cycle). */
export async function runDuePolicies(): Promise<void> {
  const due = await query<PolicyRow>("SELECT * FROM backup_policies WHERE state = 'active' AND approved_by IS NOT NULL AND next_run_at <= NOW() ORDER BY next_run_at LIMIT 5");
  for (const p of due) {
    const s = parseSchedule(p.schedule);
    const now = new Date();
    const next = typeof s === "string" ? new Date(now.getTime() + 86_400_000) : nextRun(s, now, now);
    await query("UPDATE backup_policies SET last_run_at = NOW(), next_run_at = $2 WHERE id = $1", [p.id, next]);
    await runPolicy(p, { id: null, label: "schedule" }).catch((e: unknown) => console.error(`backup policy ${p.id}: ${(e as Error).message}`));
  }
}

/** Starts queued (approved) jobs: one per server, at most CONCURRENCY at once, oldest first. */
export async function startQueued(): Promise<void> {
  const running = Number((await one<{ n: number }>("SELECT count(*)::int AS n FROM recovery_jobs WHERE kind = 'export' AND state IN ('preparing', 'running', 'waiting')"))?.n ?? 0);
  if (running >= CONCURRENCY) return;
  const ready = await query<{ id: string }>(
    `SELECT j.id FROM recovery_jobs j WHERE j.kind = 'export' AND j.state = 'approved' AND NOT EXISTS
       (SELECT 1 FROM recovery_jobs o WHERE o.server_id = j.server_id AND o.state IN ('preparing', 'running', 'waiting'))
     ORDER BY j.decided_at NULLS LAST LIMIT $1`, [CONCURRENCY - running]);
  const started = new Set<string>();
  for (const r of ready) {
    const j = await jobOf(r.id);
    if (!j?.server_id || started.has(j.server_id)) continue;
    started.add(j.server_id);
    await startExport(r.id);
  }
}

/** Retries a policy's failed run (or resumes an interrupted one) up to its limit, then notifies once. */
export async function retryOrNotify(): Promise<void> {
  const rows = await query<{ id: string; state: string; attempt: number; policy_id: string; server_id: string | null; server_name: string; target_key: string | null;
    error: string | null; at: Date; retries: number; policy: string; options: Record<string, unknown>; preview: Record<string, unknown>; risk: string; store_id: string; decided_by: string | null }>(
    `SELECT j.id, j.state, j.attempt, j.policy_id, j.server_id, j.server_name, j.target_key, j.error, COALESCE(j.finished_at, j.polled_at, j.requested_at) AS at,
       p.retries, p.name AS policy, j.options, j.preview, j.risk, j.store_id, j.decided_by
     FROM recovery_jobs j JOIN backup_policies p ON p.id = j.policy_id
     WHERE j.kind = 'export' AND j.state IN ('failed', 'interrupted') AND NOT COALESCE((j.progress->>'handled')::boolean, false)
       AND COALESCE(j.finished_at, j.polled_at, j.requested_at) > NOW() - INTERVAL '2 days' LIMIT 10`);
  for (const j of rows) {
    const handled = () => query("UPDATE recovery_jobs SET progress = COALESCE(progress, '{}'::jsonb) || '{\"handled\": true}'::jsonb WHERE id = $1", [j.id]);
    if (await one("SELECT 1 FROM recovery_jobs WHERE policy_id = $1 AND server_id IS NOT DISTINCT FROM $2 AND target_key IS NOT DISTINCT FROM $3 AND requested_at > (SELECT requested_at FROM recovery_jobs WHERE id = $4)",
      [j.policy_id, j.server_id, j.target_key, j.id])) { await handled(); continue; }
    if (j.attempt <= j.retries) {
      if (Date.now() - new Date(j.at).getTime() < j.attempt * 10 * 60_000) continue; // back off: 10, 20, 30… minutes
      await handled();
      if (j.state === "interrupted" && j.server_id) {
        const a = await agentOf(j.server_id);
        const row = await jobOf(j.id);
        if (a && row) {
          await continueJob(row, a).then(() => query("UPDATE recovery_jobs SET attempt = attempt + 1 WHERE id = $1", [j.id]))
            .catch((e: unknown) => query("UPDATE recovery_jobs SET state = 'failed', error = $2, finished_at = NOW() WHERE id = $1", [j.id, `resume failed: ${(e as Error).message}`.slice(0, 600)]));
          await audit(SYSTEM, "backup.policy.resumed", { type: "recovery_job", id: j.id }, { policy: j.policy, attempt: j.attempt + 1 });
          continue;
        }
      }
      const n = await one<{ id: string }>(
        `INSERT INTO recovery_jobs (kind, server_id, server_name, store_id, options, preview, risk, reason, state, decided_by, decided_at, decision_note, policy_id, target_key, attempt, retry_of)
         VALUES ('export', $1, $2, $3, $4, $5, $6, $7, 'approved', $8, NOW(), $9, $10, $11, $12, $13) RETURNING id`,
        [j.server_id, j.server_name, j.store_id, JSON.stringify(j.options), JSON.stringify(j.preview), j.risk, `Retry ${j.attempt} of ${j.retries}: policy ${j.policy}`.slice(0, 500),
          j.decided_by, `standing approval of the policy ${j.policy} (retry)`, j.policy_id, j.target_key, j.attempt + 1, j.id]);
      await audit(SYSTEM, "backup.policy.retry", { type: "recovery_job", id: n!.id }, { policy: j.policy, retryOf: j.id, attempt: j.attempt + 1, error: j.error });
      continue;
    }
    await handled();
    await audit(SYSTEM, "backup.policy.gave_up", { type: "recovery_job", id: j.id }, { policy: j.policy, server: j.server_name, target: j.target_key, attempts: j.attempt, error: j.error });
    await notifyProblem(`:red_circle: Backup failed after ${j.attempt} attempt(s) — ${j.server_name} · ${j.target_key ?? "?"} (policy ${j.policy})\n${(j.error ?? "no reason recorded").slice(0, 400)}`);
  }
}

/** Retention for every policy's targets (hourly): after verification has had time to finish. */
export async function retentionSweep(): Promise<void> {
  const rows = await query<{ policy_id: string; server_id: string | null; target_key: string | null }>(
    "SELECT DISTINCT policy_id, server_id, target_key FROM recovery_packages WHERE policy_id IS NOT NULL AND deleted_at IS NULL");
  for (const r of rows) await applyPolicyRetention(r.policy_id, r.server_id, r.target_key).catch((e: unknown) => console.error(`retention ${r.policy_id}: ${(e as Error).message}`));
}

/** The next run of an approved, active policy, computed from its schedule. */
export function firstRun(schedule: Schedule, now = new Date()): Date {
  return nextRun(schedule, now, null);
}
