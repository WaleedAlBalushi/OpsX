import { query } from "../db";
import { partsThatCount } from "./exports.controller";
import { everyHoursOf, expandScope, nextRun, parseSchedule, type ScopeServer } from "./policies";
import type { PolicyRow } from "./policy-run";
import type { TargetStatus } from "./resources";
import { BUILTIN_SIGNATURES, customSignature, type Signature } from "./signatures";

// What OpsX knows about each saved item (ADR-0026 amendment 1): its newest backup, its newest usable one, its newest
// failure, whether it is being saved now, and the schedules that cover it. Read once per page load.

type Obj = Record<string, unknown>;
export const OPSX_SERVER = "opsx";
export const tkey = (serverId: string | null, key: string) => `${serverId ?? OPSX_SERVER}|${key}`;

/** Built-in plus admin-added signatures (bad ones are skipped, never fatal). */
export async function signatures(): Promise<Signature[]> {
  const rows = await query<{ id: string; name: string; match: Signature["match"]; category: Signature["category"]; method: Signature["method"]; data_paths: string[]; config_paths: string[]; notes: string | null }>(
    "SELECT id, name, match, category, method, data_paths, config_paths, notes FROM recovery_signatures WHERE enabled ORDER BY created_at");
  return [...rows.map(customSignature).filter((s): s is Signature => !!s), ...BUILTIN_SIGNATURES];
}

export interface ItemStatus extends TargetStatus {
  nextRunAt: string | null;
  job: { id: string; state: string; progress: Obj | null; error: string | null; at: string } | null;
  missing: Array<{ name: string; detail: string }>;
}

/** Each item's record, keyed "<server>|<key>" ("opsx|opsx:self" for OpsX itself). */
export async function itemStatuses(policies: PolicyRow[], servers: ScopeServer[]): Promise<Map<string, ItemStatus>> {
  const map = new Map<string, ItemStatus>();
  const get = (sid: string | null, key: string) => {
    const k = tkey(sid, key);
    if (!map.has(k)) map.set(k, { policies: [], last: null, lastGood: null, lastFailure: null, running: false, nextRunAt: null, job: null, missing: [] });
    return map.get(k)!;
  };
  const pkgs = await query<{ id: string; server_id: string | null; target_key: string; created_at: string; state: string; integrity_ok: boolean | null; components: Obj[] }>(
    `SELECT p.id, p.server_id, COALESCE(p.target_key, CASE WHEN jsonb_array_length(COALESCE(j.options->'apps', '[]')) = 1 THEN j.options->'apps'->>0 END) AS target_key,
       p.created_at, p.state, p.integrity_ok, p.components
     FROM recovery_packages p LEFT JOIN recovery_jobs j ON j.id = p.job_id WHERE p.deleted_at IS NULL ORDER BY p.created_at DESC`);
  for (const p of pkgs) {
    if (!p.target_key) continue;
    const t = get(p.server_id, p.target_key);
    const complete = p.state === "complete" && partsThatCount(p.components).every((c) => c.complete !== false);
    if (!t.last) {
      const checks = p.components.flatMap((c) => ((c.completeness as { checks?: Array<{ name: string; ok: boolean; detail: string }> } | undefined)?.checks ?? []));
      t.last = { id: p.id, at: p.created_at, complete, verified: p.integrity_ok, checks };
      t.missing = checks.filter((c) => !c.ok).map((c) => ({ name: c.name, detail: c.detail }));
    }
    if (!t.lastGood && complete && p.integrity_ok === true) t.lastGood = { id: p.id, at: p.created_at };
  }
  // The newest job per item: running now, or the newest failure after the newest backup.
  const jobs = await query<{ id: string; server_id: string | null; target_key: string; state: string; at: string; error: string | null; progress: Obj | null }>(
    `SELECT DISTINCT ON (server_id, target_key) id, server_id, target_key, state, COALESCE(finished_at, polled_at, requested_at) AS at, error, progress FROM recovery_jobs
     WHERE target_key IS NOT NULL AND kind IN ('export', 'self') ORDER BY server_id, target_key, requested_at DESC`);
  for (const j of jobs) {
    const t = get(j.server_id, j.target_key);
    if (["failed", "interrupted"].includes(j.state)) t.lastFailure = { at: j.at, error: j.state === "interrupted" ? `interrupted: ${j.error ?? "the server stopped it"}` : j.error };
    if (["pending_approval", "approved", "preparing", "running", "waiting"].includes(j.state)) t.running = true;
    if (j.state !== "done") t.job = { id: j.id, state: j.state, progress: j.progress, error: j.error, at: j.at };
  }
  const now = new Date();
  for (const p of policies) {
    const sched = parseSchedule(p.schedule);
    const every = typeof sched === "string" ? 24 : everyHoursOf(sched);
    const active = p.state === "active" && !!p.approved_by;
    const entry = { id: p.id, name: p.name, everyHours: every, active };
    const next = active ? (p.next_run_at ? new Date(p.next_run_at).toISOString() : typeof sched === "string" ? null : nextRun(sched, now, p.last_run_at).toISOString()) : null;
    const cover = (t: ItemStatus) => {
      t.policies.push(entry);
      if (next && (!t.nextRunAt || next < t.nextRunAt)) t.nextRunAt = next;
    };
    const x = expandScope(p.scope, servers);
    for (const t of x.targets) cover(get(t.serverId, t.key));
    if (p.scope.level === "opsx" || (p.scope.level === "selection" && (p.scope.selection?.all || p.scope.selection?.opsx || (p.scope.selection?.groups ?? []).includes("internal")
      || (p.scope.selection?.targets ?? []).some((t) => t.serverId === OPSX_SERVER)) && !(p.scope.selection?.exclude ?? []).some((e) => e.serverId === OPSX_SERVER)))
      cover(get(null, "opsx:self"));
  }
  return map;
}

export type Simple = "saving" | "failed" | "gaps" | "checking" | "stale" | "saved" | "scheduled" | "not_saved";

/** One plain status per item, for the tree. The details stay available underneath. */
export function simpleStatus(st: ItemStatus | undefined, now = Date.now()): { state: Simple; label: string; why: string } {
  if (!st) return { state: "not_saved", label: "Not saved", why: "No backup yet." };
  if (st.running && st.job) {
    const p = (st.job.progress ?? {}) as Obj;
    const s = st.job.state;
    const prev = st.lastGood ? ` The last complete copy (${st.lastGood.at}) stays available meanwhile.` : "";
    if (s === "pending_approval") return { state: "saving", label: "Waiting for approval", why: `It includes secrets or needs downtime: a SOC lead or admin approves it.${prev}` };
    if (s === "approved") return { state: "saving", label: "Queued", why: `Starts when its server's current backup ends (one per server, a few at once).${prev}` };
    return { state: "saving", label: "Saving…", why: `${String(p.stage ?? s)}.${prev}` };
  }
  const lastAt = st.last ? Date.parse(st.last.at) : 0;
  if (st.lastFailure && Date.parse(st.lastFailure.at) > lastAt) return { state: "failed", label: "Last backup failed", why: st.lastFailure.error ?? "No reason was recorded." };
  if (st.last && !st.last.complete) return { state: "gaps", label: "Saved, with gaps", why: st.missing.map((m) => `${m.name}: ${m.detail}`).slice(0, 3).join(" · ") || "The agent reported it incomplete." };
  if (st.last && st.last.verified === false) return { state: "failed", label: "Saved copy failed its check", why: "Reading it back from S3 didn't match: back it up again." };
  if (st.last && st.last.verified === null) return { state: "checking", label: "Saved, being checked", why: "OpsX is checking the copy in S3." };
  if (st.lastGood) {
    const every = Math.min(...st.policies.filter((p) => p.active).map((p) => p.everyHours ?? 24), Infinity);
    const ageH = (now - Date.parse(st.lastGood.at)) / 3_600_000;
    if (Number.isFinite(every) && ageH > every * 2) return { state: "stale", label: "Out of date", why: `Last saved ${Math.round(ageH)} h ago; its schedule runs every ${every} h.` };
    return { state: "saved", label: "Saved", why: "Complete, and checked in S3." };
  }
  if (st.policies.some((p) => p.active)) return { state: "scheduled", label: "Scheduled", why: "Not saved yet: its first scheduled backup hasn't run." };
  return { state: "not_saved", label: "Not saved", why: "No backup yet." };
}
