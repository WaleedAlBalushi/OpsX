import { createHash } from "node:crypto";
import { inflateSync } from "node:zlib";
import { audit } from "../audit";
import { one, query } from "../db";
import { proofPublicKey, signProof } from "../security/proof-signing";
import { notifyText } from "../notify";
import { backupStorage, busyRepo, ensureRepo, forgetBackup, measureRepo, repoFor, repoOf, repoPassword, resticFor, scopeOf, verifyInBackground, writerSession } from "./backup";
import { retentionVictims } from "./policies";
import { agentOf, runAgent, type RecoveryAgent } from "./channel";
import { RecoveryError } from "./protocol";
import { repoUrl, sealFor } from "./s3";
import { checkIntegrity, removePackage } from "./store";

// Backup jobs (ADR-0016 amendment 4): after an approval, OpsX signs a plan, hands it to the agent in chunks and starts
// it; the worker then polls the agent every 15 s, renews its S3 session before it ends, and records the result. The
// plan's secrets (a one-hour writer session for one application, the repository's password) are encrypted to the
// server's own key, so the command channel and its history hold ciphertext only. Every state change is audited.

type Obj = Record<string, unknown>;
const SYSTEM = { system: "recovery" } as const;
const CHUNK = 2500;
const PLAN_HOURS = 24;
/** A session lasts one hour (role chaining); a running backup gets a new one after this long. */
const RENEW_AFTER_MS = 40 * 60_000;

export interface JobRow {
  id: string;
  kind: "export" | "restore";
  server_id: string | null;
  server_name: string;
  store_id: string | null;
  package_id: string | null;
  schedule_id: string | null;
  policy_id: string | null;
  target_key: string | null;
  attempt: number;
  options: Obj;
  preview: Obj;
  risk: string;
  state: string;
  progress: Obj | null;
  requested_by: string | null;
}

export const jobOf = (id: string) => one<JobRow>("SELECT * FROM recovery_jobs WHERE id = $1", [id]);
const storeKind = async (id: string | null) => (id ? (await one<{ kind: string }>("SELECT kind FROM recovery_stores WHERE id = $1", [id]))?.kind ?? null : null);
const iso = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, "Z");
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9.-]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "server";

export async function setJob(id: string, fields: Obj): Promise<void> {
  const keys = Object.keys(fields);
  await query(`UPDATE recovery_jobs SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(", ")} WHERE id = $1`, [
    id,
    ...keys.map((k) => (fields[k] !== null && typeof fields[k] === "object" && !(fields[k] instanceof Date) ? JSON.stringify(fields[k]) : fields[k])),
  ]);
}

/** Splits a signed plan into the agent's prepare calls (each argument stays under the channel's 6,000 characters). */
export function planChunks(job: string, plan: Obj): Obj[] {
  const text = JSON.stringify(plan);
  const { signature } = signProof(text);
  const bytes = Buffer.from(text, "utf8");
  const parts: Buffer[] = [];
  for (let i = 0; i < bytes.length; i += CHUNK) parts.push(bytes.subarray(i, i + CHUNK));
  return parts.map((p, i) => ({ job, seq: i, of: parts.length, data: p.toString("base64"), ...(i === parts.length - 1 ? { sig: signature } : {}) }));
}

async function hostOf(a: RecoveryAgent): Promise<string> {
  const r = await one<{ host: string | null }>("SELECT agent_info->>'host' AS host FROM recovery_agents WHERE server_id = $1", [a.serverId]);
  if (r?.host) return r.host;
  const info = await runAgent(a, "info");
  return String(info.host ?? "");
}

/** The server's own public key (agent 0.4.1+), asked again once when OpsX's copy has none. */
export async function sealKeyOf(a: RecoveryAgent): Promise<string> {
  const r = await one<{ key: string | null }>("SELECT agent_info->>'sealKey' AS key FROM recovery_agents WHERE server_id = $1", [a.serverId]);
  if (r?.key) return r.key;
  const info = await runAgent(a, "info");
  if (info.opsx_recover === 1) await query("UPDATE recovery_agents SET agent_info = $2, agent_info_at = NOW() WHERE server_id = $1", [a.serverId, JSON.stringify(info)]);
  if (typeof info.sealKey !== "string" || !info.sealKey) throw new RecoveryError("failed", "The server's agent is older than 0.4.1 (it has no key for sealed secrets): run OpsX's connection command once more.");
  return info.sealKey;
}

const failedChecks = (ans: Obj) =>
  (Array.isArray(ans.checks) ? (ans.checks as Array<{ ok: boolean; name: string; detail: string }>) : []).filter((c) => !c.ok);

/** Active recovery keys (public only). At least one primary is required: each repository's password is escrowed to them. */
export async function recipients(): Promise<{ keys: string[]; labels: string[]; problem: string | null; warning: string | null }> {
  const rows = await query<{ name: string; public_key: string; role: string }>("SELECT name, public_key, role FROM recovery_keys WHERE retired_at IS NULL ORDER BY role, created_at");
  const problem = rows.some((r) => r.role === "primary") ? null : "No recovery key yet: generate one in Recovery › Settings › Recovery keys (it takes a minute, in your browser).";
  const warning = rows.some((r) => r.role === "break_glass") ? null : "No break-glass key: losing the primary key would leave backups readable only through OpsX. Add a second key kept apart.";
  return { keys: rows.map((r) => r.public_key), labels: rows.map((r) => `${r.name} (${r.role}, ${r.public_key.slice(0, 12)}…)`), problem, warning };
}

/** Called once a backup job is approved (Back up now, a schedule, or a decision): repository → sealed plan → agent → start. */
export async function startExport(jobId: string): Promise<void> {
  // Claim it first (the API and the worker's queue may both try): only one caller moves it out of "approved".
  if (!(await one("UPDATE recovery_jobs SET state = 'preparing' WHERE id = $1 AND kind = 'export' AND state = 'approved' RETURNING id", [jobId]))) return;
  const j = await jobOf(jobId);
  if (!j) return;
  try {
    const a = j.server_id ? await agentOf(j.server_id) : null;
    if (!a) throw new RecoveryError("failed", "The server's recovery agent isn't set up any more.");
    if ((await storeKind(j.store_id)) !== "s3") throw new RecoveryError("failed", "This request was made for a package store that was retired; back up again (backups go to S3).");
    const st = await backupStorage();
    if (!st) throw new RecoveryError("failed", "The backup storage isn't tested yet: Recovery › Settings › Backup storage.");
    const p = j.preview as Obj;
    const app = (p.application ?? null) as { key: string; name: string; adapter: string; version: string | null } | null;
    if (!app) throw new RecoveryError("failed", "A backup is made per target (an application, project, container, folder or the system settings): discover the server again and choose one.");
    const sealKey = await sealKeyOf(a);
    const repo = await repoFor(j.server_id!, app.key, st);
    await ensureRepo(repo, st);
    const arch = await one<{ arch: string | null }>("SELECT inventory->'host'->>'arch' AS arch FROM recovery_agents WHERE server_id = $1", [j.server_id]);
    const now = new Date();
    const pkg = `opsx-recovery-${slug(j.server_name)}-${slug(app.name).slice(0, 30)}-${iso(now).replace(/[-:]/g, "")}-${j.id.slice(0, 8)}`;
    const key = proofPublicKey();
    const plan: Obj = {
      format: "opsx-plan/1", kind: "export", job: j.id, host: await hostOf(a), serverName: j.server_name,
      createdAt: iso(now), expiresAt: iso(new Date(now.getTime() + PLAN_HOURS * 3_600_000)), package: pkg, recipients: [], encryption: "restic", signingKeyId: key.keyId,
      store: { kind: "s3", repo: repoUrl(st, scopeOf(repo)), sealed: sealFor(sealKey, { password: repoPassword(repo), aws: await writerSession(repo, st) }) },
      restic: resticFor(arch?.arch ?? null), appSlug: repo.app_slug, backupType: p.backupType ?? "complete",
      rateLimit: p.rateBytes, estimateBytes: p.estimateBytes,
      exclude: (p.exclusions as Array<{ path: string; why: string }>).filter((e) => !e.why.startsWith("not portable")).map((e) => e.path),
      exclusions: p.exclusions, secrets: p.secrets, notPortable: p.notPortable, components: p.components, application: app,
    };
    const progress = { package: pkg, stage: "preparing", repo: repo.id, credsAt: now.toISOString() };
    await setJob(j.id, { state: "preparing", progress });
    let ans: Obj = {};
    for (const c of planChunks(j.id, plan)) ans = await runAgent(a, "prepare", c, 60_000);
    const bad = failedChecks(ans);
    if (bad.length) throw new RecoveryError("refused", `The server isn't ready: ${bad.map((c) => `${c.name} (${c.detail})`).join("; ")}`);
    await runAgent(a, "start", { job: j.id });
    await setJob(j.id, { state: "running", started_at: new Date(), progress: { ...progress, stage: "running", checks: ans.checks } });
    await audit(SYSTEM, "recovery.export.started", { type: "recovery_job", id: j.id }, { server: j.server_name, package: pkg, repository: repo.id, bucket: st.bucket });
  } catch (e) {
    const msg = (e as Error).message.slice(0, 600);
    await setJob(jobId, { state: "failed", error: msg, finished_at: new Date() });
    await audit(SYSTEM, "recovery.export.failed", { type: "recovery_job", id: jobId }, { server: j.server_name, error: msg });
  }
}

/** A new one-hour session for a running or resumed backup, sealed to the server's key and signed by OpsX. */
export async function renewSession(j: JobRow, a: RecoveryAgent): Promise<void> {
  const repoId = String((j.progress ?? {}).repo ?? "");
  const st = await backupStorage();
  const repo = repoId ? await repoOf(repoId) : null;
  if (!st || !repo) throw new RecoveryError("failed", "The backup storage or the repository is gone.");
  const sealed = sealFor(await sealKeyOf(a), { aws: await writerSession(repo, st) });
  await runAgent(a, "renew", { job: j.id, sealed, sig: signProof(`${j.id}\n${sealed.join("\n")}`).signature }, 60_000);
  await setJob(j.id, { progress: { ...(j.progress ?? {}), credsAt: new Date().toISOString() } });
}

/** Resumes an interrupted backup: a fresh session, then the agent goes on (parts already in S3 aren't sent again). */
export async function continueJob(j: JobRow, a: RecoveryAgent): Promise<void> {
  await renewSession(j, a);
  await runAgent(a, "start", { job: j.id });
  await setJob(j.id, { state: "running", error: null });
}

const inflate = (b64: unknown) => JSON.parse(inflateSync(Buffer.from(String(b64), "base64")).toString("utf8")) as Obj;

/** One look at a running job on its agent (the worker calls this every 15 s). */
export async function pollJob(jobId: string): Promise<void> {
  const j = await jobOf(jobId);
  if (!j || !["running", "waiting"].includes(j.state) || !j.server_id) return;
  const a = await agentOf(j.server_id);
  if (!a) return setJob(j.id, { state: "failed", error: "The recovery agent was removed during the job.", finished_at: new Date() });
  let st: Obj;
  try {
    st = await runAgent(a, "status", { job: j.id }, 60_000);
  } catch (e) {
    // The channel can be down for a while (agent busy, network): the job keeps running on the server.
    await setJob(j.id, { polled_at: new Date(), progress: { ...(j.progress ?? {}), lastPollError: (e as Error).message.slice(0, 300) } });
    return;
  }
  const keep = ["component", "stream", "bytesIn", "rate", "note", "phase", "updatedAt", "checks", "filesDone", "filesTotal", "bytesTotal"];
  const progress: Obj = { ...(j.progress ?? {}), lastPollError: null };
  for (const k of keep) if (st[k] !== undefined) progress[k] = st[k];
  progress.stage = st.state;
  const state = String(st.state);
  if (state === "running" || state === "prepared") {
    await setJob(j.id, { polled_at: new Date(), progress });
    // A long backup gets a new session before the one it has ends (it can't be longer than an hour).
    if (Date.now() - new Date(String(progress.credsAt ?? 0)).getTime() > RENEW_AFTER_MS)
      await renewSession({ ...j, progress }, a).catch((e: unknown) => setJob(j.id, { progress: { ...progress, lastPollError: `renewing the S3 session: ${(e as Error).message.slice(0, 200)}` } }));
    return;
  }
  if (state === "done") return finishExport(j, a, st, progress);
  const final = state === "cancelled" ? "cancelled" : state === "interrupted" ? "interrupted" : "failed";
  await setJob(j.id, { state: final, error: (st.error as string | undefined) ?? null, polled_at: new Date(), progress, ...(final === "interrupted" ? {} : { finished_at: new Date() }) });
  await audit(SYSTEM, `recovery.export.${final}`, { type: "recovery_job", id: j.id }, { server: j.server_name, error: st.error ?? null });
  // A failed or cancelled job's folder on the server holds its decrypted session and password: removed now. Back up
  // again to retry (what reached S3 isn't sent twice). An interrupted one keeps it, to continue.
  if (final !== "interrupted") await runAgent(a, "cleanup", { job: j.id }).catch(() => undefined);
}

async function finishExport(j: JobRow, a: RecoveryAgent, st: Obj, progress: Obj): Promise<void> {
  if (!st.indexZ) return setJob(j.id, { state: "failed", error: "The agent finished but its index was too large to report.", finished_at: new Date(), progress });
  const ix = inflate(st.indexZ) as { raw?: string; sha256?: string };
  const raw = String(ix.raw ?? "");
  if (createHash("sha256").update(raw, "utf8").digest("hex") !== ix.sha256)
    return setJob(j.id, { state: "failed", error: "The backup's index didn't arrive intact.", finished_at: new Date(), progress });
  const index = JSON.parse(raw) as Obj & { package: string; files: Array<{ name: string; bytes: number; sha256: string; dataAdded?: number }>; state: string };
  const signature = signProof(raw).signature;
  const indexSha = createHash("sha256").update(raw, "utf8").digest("hex");
  const bytes = index.files.reduce((m, f) => m + f.bytes, 0);
  const repoId = typeof progress.repo === "string" ? progress.repo : null;
  const added = index.files.reduce((m, f) => m + (f.dataAdded ?? 0), 0);
  const started = (await one<{ started_at: Date | null }>("SELECT started_at FROM recovery_jobs WHERE id = $1", [j.id]))?.started_at;
  await query(
    `INSERT INTO recovery_packages (id, job_id, server_id, server_name, store_id, schedule_id, name, state, bytes, files, index, index_sha256, signature,
       key_fingerprints, components, encrypted, repo_id, data_added, duration_seconds, backup_type, policy_id, target_key)
     VALUES ($1, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, '{}', $13, true, $14, $15, $16, $17, $18, $19) ON CONFLICT (id) DO NOTHING`,
    [j.id, j.server_id, j.server_name, j.store_id, j.schedule_id, index.package, index.state === "complete" ? "complete" : "incomplete", bytes, index.files.length,
      raw, indexSha, signature, JSON.stringify(index.components ?? []), repoId, added,
      started ? Math.round((Date.now() - new Date(started).getTime()) / 1000) : null, String(index.backupType ?? "complete"), j.policy_id, j.target_key],
  );
  await setJob(j.id, { state: "done", finished_at: new Date(), polled_at: new Date(), package_id: j.id, progress: { ...progress, package: index.package, bytes } });
  await audit(SYSTEM, "recovery.export.done", { type: "recovery_package", id: j.id }, { server: j.server_name, package: index.package, bytes, newBytes: added, state: index.state });
  if (index.state !== "complete") {
    const missing = (index.components as Array<{ name?: string; completeness?: { checks?: Array<{ name: string; ok: boolean; detail: string }> } }> | undefined ?? [])
      .flatMap((c) => (c.completeness?.checks ?? []).filter((x) => !x.ok).map((x) => `${c.name}: ${x.name} (${x.detail})`));
    await notifyProblem(`Backup incomplete — ${j.server_name} · ${index.package}\n${missing.slice(0, 4).join("\n") || "see Recovery › History"}`);
  }
  verifyInBackground(j.id, "after the backup"); // read every file back from S3 and compare its SHA-256
  if (repoId) void (async () => { const st = await backupStorage(); const r = await repoOf(repoId); if (st && r) await measureRepo(r, st); })().catch(() => undefined);
  await runAgent(a, "cleanup", { job: j.id }).catch(() => undefined);
}

/** Failure notices: the audit log always, email to leads and admins when a sender is set up (never with secrets). */
export async function notifyProblem(text: string): Promise<void> {
  await notifyText(text.slice(0, 1500)).catch(() => false);
}

/** A policy keeps its newest `keep_last` usable backups (complete and verified); older ones in S3 are forgotten (their
 *  data goes at the next prune). The last usable backup is never removed, whatever newer runs did. Held ones never. */
export async function applyPolicyRetention(policyId: string, serverId: string | null, targetKey: string | null): Promise<void> {
  const s = await one<{ keep_last: number }>("SELECT keep_last FROM backup_policies WHERE id = $1", [policyId]);
  if (!s) return;
  const pkgs = await query<{ id: string; name: string; kind: string; repo_id: string | null; state: string; integrity_ok: boolean | null; held: boolean }>(
    `SELECT p.id, p.name, st.kind, p.repo_id, p.state, p.integrity_ok, p.held FROM recovery_packages p JOIN recovery_stores st ON st.id = p.store_id
     WHERE p.policy_id = $1 AND p.server_id IS NOT DISTINCT FROM $2 AND p.target_key IS NOT DISTINCT FROM $3 AND p.deleted_at IS NULL ORDER BY p.created_at DESC`,
    [policyId, serverId, targetKey]);
  const victims = new Set(retentionVictims(pkgs.map((p) => ({ id: p.id, complete: p.state === "complete", verified: p.integrity_ok, held: p.held })), s.keep_last));
  for (const p of pkgs.filter((x) => victims.has(x.id))) {
    if (p.kind === "s3" && p.repo_id) {
      // Never while a backup writes to the repository (forget would lock it out); the hourly sweep does it later.
      if (await busyRepo(p.repo_id)) continue;
      if (!(await forgetBackup(p.repo_id, p.id).then(() => true).catch(() => false))) continue;
    } else if (p.kind === "opsx") await removePackage(p.name);
    else continue;
    await query("UPDATE recovery_packages SET deleted_at = NOW() WHERE id = $1", [p.id]);
    await audit(SYSTEM, "recovery.package.expired", { type: "recovery_package", id: p.id }, { package: p.name, policy: policyId, rule: `keep the newest ${s.keep_last} usable backup(s)` });
  }
}

/** Older temporary packages in OpsX's volume (simple exports before S3) are deleted once they expire. Held ones never. */
export async function expirePackages(): Promise<void> {
  const old = await query<{ id: string; name: string; downloaded: boolean }>(
    `SELECT p.id, p.name, p.downloaded_at IS NOT NULL AS downloaded FROM recovery_packages p JOIN recovery_stores s ON s.id = p.store_id
     WHERE s.kind = 'opsx' AND p.expires_at < NOW() AND p.deleted_at IS NULL AND NOT p.held LIMIT 20`);
  for (const p of old) {
    await removePackage(p.name);
    await query("UPDATE recovery_packages SET deleted_at = NOW() WHERE id = $1", [p.id]);
    await audit(SYSTEM, "recovery.package.expired", { type: "recovery_package", id: p.id }, { package: p.name, why: p.downloaded ? "24 hours after the download" : "7 days, never downloaded" });
  }
}

/** Older packages in OpsX's volume: their files still match the index (every 24 h). */
export async function recheckIntegrity(limit = 20): Promise<void> {
  const rows = await query<{ id: string; name: string; index: Obj; integrity_ok: boolean | null }>(
    `SELECT p.id, p.name, p.index, p.integrity_ok FROM recovery_packages p JOIN recovery_stores s ON s.id = p.store_id
     WHERE s.kind = 'opsx' AND p.deleted_at IS NULL AND (p.integrity_at IS NULL OR p.integrity_at < NOW() - INTERVAL '24 hours')
     ORDER BY p.integrity_at NULLS FIRST LIMIT $1`,
    [limit],
  );
  for (const p of rows) {
    const r = await checkIntegrity(p.name, p.index as { files?: Array<{ name: string; bytes: number; sha256: string }> });
    await query("UPDATE recovery_packages SET integrity_at = NOW(), integrity_ok = $2, integrity_detail = $3 WHERE id = $1", [p.id, r.ok, r.detail]);
    if (p.integrity_ok !== false && !r.ok) await audit(SYSTEM, "recovery.package.damaged", { type: "recovery_package", id: p.id }, { package: p.name, detail: r.detail });
  }
}
