import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import { inflateSync } from "node:zlib";
import { audit } from "../audit";
import { REC_RESTORE } from "../operations/splunkctl-bundle";
import { one, query } from "../db";
import { proofPublicKey, signProof } from "../security/proof-signing";
import { agentOf, runAgent, type RecoveryAgent } from "./channel";
import { RecoveryError } from "./protocol";
import { agentStore, backupStorage, ensureRepo, forgetBackup, repoFor, resticFor, verifyInBackground } from "./backup";
import { checkIntegrity, hashToken, newToken, packagePath, removePackage } from "./store";

// Recovery jobs (ADR-0016): after an approval, OpsX signs a plan, hands it to the agent in chunks and starts it; the
// worker then polls the agent's status every 15 s and records the result. Exports end in a recorded, signed package.
// Restoring is the engineer's, with the package alone (D1): OpsX starts no restores. Every state change is audited.

type Obj = Record<string, unknown>;
const SYSTEM = { system: "recovery" } as const;
const CHUNK = 2500;
const PLAN_HOURS = 24;
const EXPORT_TOKEN_DAYS = 7;

export interface JobRow {
  id: string;
  kind: "export" | "restore";
  server_id: string | null;
  server_name: string;
  store_id: string | null;
  package_id: string | null;
  schedule_id: string | null;
  options: Obj;
  preview: Obj;
  risk: string;
  state: string;
  progress: Obj | null;
  requested_by: string | null;
}
export interface StoreRow {
  id: string;
  name: string;
  kind: "opsx" | "folder" | "s3";
  agent_url: string | null;
  tls_pin: string | null;
  folder: string | null;
  off_site: boolean;
}

export const jobOf = (id: string) => one<JobRow>("SELECT * FROM recovery_jobs WHERE id = $1", [id]);
export const storeOf = (id: string | null) => (id ? one<StoreRow>("SELECT * FROM recovery_stores WHERE id = $1", [id]) : Promise.resolve(null));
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

async function sendPlan(a: RecoveryAgent, verb: "prepare" | "restore_prepare", job: string, plan: Obj): Promise<Obj> {
  let last: Obj = {};
  for (const c of planChunks(job, plan)) last = await runAgent(a, verb, c, 60_000);
  return last;
}

const failedChecks = (ans: Obj) =>
  (Array.isArray(ans.checks) ? (ans.checks as Array<{ ok: boolean; name: string; detail: string }>) : []).filter((c) => !c.ok);

/** Active recovery keys (public only). At least one primary is required. */
export async function recipients(): Promise<{ keys: string[]; labels: string[]; problem: string | null; warning: string | null }> {
  const rows = await query<{ name: string; public_key: string; role: string }>("SELECT name, public_key, role FROM recovery_keys WHERE retired_at IS NULL ORDER BY role, created_at");
  const problem = rows.some((r) => r.role === "primary") ? null : "No primary recovery key is registered: add one (its public key only) in Recovery › Keys.";
  const warning = rows.some((r) => r.role === "break_glass") ? null : "No break-glass key: losing the primary key would lose every package. Add a second key kept apart.";
  return { keys: rows.map((r) => r.public_key), labels: rows.map((r) => `${r.name} (${r.role}, ${r.public_key.slice(0, 12)}…)`), problem, warning };
}

/** Called once a person (or a schedule's standing approval) approved an export: plan → agent → start. */
export async function startExport(jobId: string): Promise<void> {
  const j = await jobOf(jobId);
  if (!j || j.kind !== "export" || j.state !== "approved") return;
  try {
    const a = j.server_id ? await agentOf(j.server_id) : null;
    if (!a) throw new RecoveryError("failed", "The server's recovery agent isn't set up any more.");
    const store = await storeOf(j.store_id);
    if (!store) throw new RecoveryError("failed", "The chosen store was removed.");
    const p = j.preview as Obj;
    // A lab package an admin authorized without encryption (exports.controller.ts) has no recipients; every other has keys.
    // In S3, Restic encrypts; the repository's password is escrowed for the recovery keys instead (backup.ts).
    const plain = p.encryption === "none";
    const s3 = store.kind === "s3";
    const r = plain || s3 ? { keys: [] as string[], labels: [] as string[], problem: null } : await recipients();
    if (r.problem) throw new RecoveryError("failed", r.problem);
    const now = new Date();
    const app = (p.application ?? null) as { key: string; name: string; adapter: string; version: string | null } | null;
    const pkg = `opsx-recovery-${slug(j.server_name)}${app ? `-${slug(app.name).slice(0, 30)}` : ""}-${iso(now).replace(/[-:]/g, "")}-${j.id.slice(0, 8)}`;
    const { token, hash } = newToken();
    const key = proofPublicKey();
    let s3Part: Obj = {};
    let repoId: string | null = null;
    if (s3) {
      const st = await backupStorage();
      if (!st) throw new RecoveryError("failed", "The backup storage isn't tested yet: Recovery › Backup storage (S3).");
      if (!app) throw new RecoveryError("failed", "A backup to S3 is made per application.");
      const repo = await repoFor(j.server_id!, app.key, st);
      await ensureRepo(repo, st);
      repoId = repo.id;
      const arch = await one<{ arch: string | null }>("SELECT inventory->'host'->>'arch' AS arch FROM recovery_agents WHERE server_id = $1", [j.server_id]);
      s3Part = { store: await agentStore(repo, st), restic: resticFor(arch?.arch ?? null), appSlug: repo.app_slug, backupType: p.backupType ?? "complete", encryption: "restic" };
    }
    const plan: Obj = {
      format: "opsx-plan/1", kind: "export", job: j.id, host: await hostOf(a), serverName: j.server_name,
      createdAt: iso(now), expiresAt: iso(new Date(now.getTime() + PLAN_HOURS * 3_600_000)), package: pkg,
      recipients: r.keys, keyFingerprints: r.labels, signingKeyPem: key.pem, signingKeyId: key.keyId,
      store: store.kind === "opsx" ? { kind: "opsx", url: `${store.agent_url!.replace(/\/+$/, "")}/api/recovery/uploads/${j.id}`, token, ...(store.tls_pin ? { tlsPin: store.tls_pin } : {}) }
        : { kind: "folder", path: store.folder },
      partBytes: p.partBytes, rateLimit: p.rateBytes, estimateBytes: p.estimateBytes,
      exclude: (p.exclusions as Array<{ path: string; why: string }>).filter((e) => !e.why.startsWith("not portable")).map((e) => e.path),
      exclusions: p.exclusions, secrets: p.secrets, notPortable: p.notPortable,
      components: p.components, application: app, ...(plain ? { encryption: "none" } : {}), ...s3Part,
    };
    await setJob(j.id, { state: "preparing", token_hash: s3 ? null : hash, token_expires_at: s3 ? null : new Date(now.getTime() + EXPORT_TOKEN_DAYS * 86_400_000),
      progress: { package: pkg, stage: "preparing", ...(repoId ? { repo: repoId } : {}) } });
    const ans = await sendPlan(a, "prepare", j.id, plan);
    const bad = failedChecks(ans);
    if (bad.length) throw new RecoveryError("refused", `The server isn't ready: ${bad.map((c) => `${c.name} (${c.detail})`).join("; ")}`);
    await runAgent(a, "start", { job: j.id });
    await setJob(j.id, { state: "running", started_at: new Date(), progress: { package: pkg, stage: "running", checks: ans.checks, ...(repoId ? { repo: repoId } : {}) } });
    await audit(SYSTEM, "recovery.export.started", { type: "recovery_job", id: j.id }, { server: j.server_name, package: pkg, store: store.name });
  } catch (e) {
    const msg = (e as Error).message.slice(0, 600);
    await setJob(jobId, { state: "failed", error: msg, finished_at: new Date(), token_hash: null });
    await audit(SYSTEM, "recovery.export.failed", { type: "recovery_job", id: jobId }, { server: j.server_name, error: msg });
  }
}

const inflate = (b64: unknown) => JSON.parse(inflateSync(Buffer.from(String(b64), "base64")).toString("utf8")) as Obj;

/** One look at a running job's status on its agent (the worker calls this every 15 s). */
export async function pollJob(jobId: string): Promise<void> {
  const j = await jobOf(jobId);
  if (!j || !["running", "waiting"].includes(j.state) || !j.server_id) return;
  const a = await agentOf(j.server_id);
  if (!a) return setJob(j.id, { state: "failed", error: "The recovery agent was removed during the job.", finished_at: new Date(), token_hash: null });
  let st: Obj;
  try {
    st = await runAgent(a, "status", { job: j.id }, 60_000);
  } catch (e) {
    // The channel can be down for a while (agent busy, network): the job keeps running on the server.
    await setJob(j.id, { polled_at: new Date(), progress: { ...(j.progress ?? {}), lastPollError: (e as Error).message.slice(0, 300) } });
    return;
  }
  const keep = ["component", "stream", "bytesIn", "partsDone", "partsTotal", "rate", "note", "phase", "updatedAt", "checks"];
  const progress: Obj = { ...(j.progress ?? {}), lastPollError: null };
  for (const k of keep) if (st[k] !== undefined) progress[k] = st[k];
  progress.stage = st.state;
  const state = String(st.state);
  if (state === "running" || state === "prepared") return setJob(j.id, { polled_at: new Date(), progress });
  if (state === "waiting") {
    if (j.state !== "waiting") await audit(SYSTEM, "recovery.export.waiting", { type: "recovery_job", id: j.id }, { server: j.server_name, note: st.note });
    return setJob(j.id, { state: "waiting", polled_at: new Date(), progress });
  }
  if (state === "done") {
    if (j.kind === "export") return finishExport(j, a, st, progress);
    // Restores through OpsX were removed (D1); one started before the upgrade ends here, its report on the server.
    return setJob(j.id, { state: "done", finished_at: new Date(), token_hash: null, polled_at: new Date(), progress: { ...progress, note: "restore report kept on the destination server" } });
  }
  const final = state === "cancelled" ? "cancelled" : state === "interrupted" ? "interrupted" : "failed";
  await setJob(j.id, { state: final, error: (st.error as string | undefined) ?? null, polled_at: new Date(), progress, ...(final === "interrupted" ? {} : { finished_at: new Date(), token_hash: null }) });
  await audit(SYSTEM, `recovery.${j.kind}.${final}`, { type: "recovery_job", id: j.id }, { server: j.server_name, error: st.error ?? null });
}

async function finishExport(j: JobRow, a: RecoveryAgent, st: Obj, progress: Obj): Promise<void> {
  if (!st.indexZ) return setJob(j.id, { state: "failed", error: "The agent finished but its package index was too large to report; use a larger part size.", finished_at: new Date(), token_hash: null, progress });
  const ix = inflate(st.indexZ) as { raw?: string; sha256?: string };
  const raw = String(ix.raw ?? "");
  if (createHash("sha256").update(raw, "utf8").digest("hex") !== ix.sha256)
    return setJob(j.id, { state: "failed", error: "The package index didn't arrive intact.", finished_at: new Date(), token_hash: null, progress });
  const index = JSON.parse(raw) as Obj & { package: string; files: Array<{ name: string; bytes: number; sha256: string }>; state: string };
  const store = await storeOf(j.store_id);
  let signed = raw;
  let integrity: { ok: boolean; detail: string } | null = null;
  if (store?.kind === "opsx") {
    const onDisk = await fs.readFile(packagePath(index.package, "PACKAGE.json"), "utf8").catch(() => null);
    if (onDisk !== raw) return setJob(j.id, { state: "failed", error: "PACKAGE.json in the store differs from what the agent reported.", finished_at: new Date(), token_hash: null, progress });
    // OpsX adds the restore tool, so every package carries the exact tool its signed index vouches for.
    if (!index.files.some((f) => f.name === "restore/opsx-restore")) {
      await fs.mkdir(packagePath(index.package, "restore/opsx-restore").replace(/\/opsx-restore$/, ""), { recursive: true, mode: 0o700 });
      await fs.writeFile(packagePath(index.package, "restore/opsx-restore"), REC_RESTORE, { mode: 0o600 });
      index.files = [...index.files, { name: "restore/opsx-restore", bytes: Buffer.byteLength(REC_RESTORE), sha256: createHash("sha256").update(REC_RESTORE).digest("hex") }]
        .sort((a, b) => (a.name < b.name ? -1 : 1));
      signed = `${JSON.stringify(index, null, 1)}\n`;
      await fs.writeFile(packagePath(index.package, "PACKAGE.json"), signed, { mode: 0o600 });
    }
    await fs.writeFile(packagePath(index.package, "PACKAGE.json.sig"), `${signProof(signed).signature}\n`, { mode: 0o600 });
    integrity = await checkIntegrity(index.package, index);
  } else if (store?.kind === "folder") {
    await runAgent(a, "seal", { job: j.id, sig: signProof(raw).signature });
  }
  const signature = signProof(signed).signature;
  const indexSha = createHash("sha256").update(signed, "utf8").digest("hex");
  const bytes = index.files.reduce((m, f) => m + f.bytes, 0);
  const repoId = typeof progress.repo === "string" ? progress.repo : null;
  const added = (index.files as Array<{ dataAdded?: number }>).reduce((m, f) => m + (f.dataAdded ?? 0), 0);
  const started = (await one<{ started_at: Date | null }>("SELECT started_at FROM recovery_jobs WHERE id = $1", [j.id]))?.started_at;
  await query(
    `INSERT INTO recovery_packages (id, job_id, server_id, server_name, store_id, schedule_id, name, state, bytes, files, index, index_sha256, signature,
       key_fingerprints, components, integrity_at, integrity_ok, integrity_detail, encrypted, expires_at, repo_id, data_added, duration_seconds, backup_type)
     VALUES ($1, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18,
       CASE WHEN $19 THEN NOW() + INTERVAL '7 days' END, $20, $21, $22, $23) ON CONFLICT (id) DO NOTHING`,
    [j.id, j.server_id, j.server_name, j.store_id, j.schedule_id, index.package, index.state === "complete" ? "complete" : "incomplete", bytes, index.files.length,
      signed, indexSha, signature, (index.recipients as string[]) ?? [], JSON.stringify(index.components ?? []),
      integrity ? new Date() : null, integrity?.ok ?? null, integrity?.detail ?? null, index.encryption !== "none",
      // A simple export kept in OpsX's volume is temporary; scheduled backups keep their own retention.
      (j.preview as Obj).temporary === true && store?.kind === "opsx",
      repoId, repoId ? added : null, started ? Math.round((Date.now() - new Date(started).getTime()) / 1000) : null,
      repoId ? String(index.backupType ?? "complete") : null],
  );
  await setJob(j.id, { state: "done", finished_at: new Date(), token_hash: null, polled_at: new Date(), package_id: j.id, progress: { ...progress, package: index.package, bytes } });
  await audit(SYSTEM, "recovery.export.done", { type: "recovery_package", id: j.id }, { server: j.server_name, package: index.package, bytes, state: index.state, integrity: integrity?.ok ?? null });
  if (repoId) verifyInBackground(j.id, "after the backup"); // read every file back from S3 and compare its SHA-256
  if (j.schedule_id) await applyRetention(j.schedule_id);
  await runAgent(a, "cleanup", { job: j.id }).catch(() => undefined);
}

/** A schedule keeps its newest `keep_last` packages; older ones in OpsX's store are deleted (held ones never). */
export async function applyRetention(scheduleId: string): Promise<void> {
  const s = await one<{ keep_last: number }>("SELECT keep_last FROM recovery_schedules WHERE id = $1", [scheduleId]);
  if (!s) return;
  const old = await query<{ id: string; name: string; kind: string; repo_id: string | null }>(
    `SELECT p.id, p.name, st.kind, p.repo_id FROM recovery_packages p JOIN recovery_stores st ON st.id = p.store_id
     WHERE p.schedule_id = $1 AND p.deleted_at IS NULL AND NOT p.held ORDER BY p.created_at DESC OFFSET $2`,
    [scheduleId, s.keep_last],
  );
  for (const p of old) {
    if (p.kind === "s3" && p.repo_id) {
      // Restic's forget: the snapshots go now, their data at the next prune (OpsX's upkeep).
      if (!(await forgetBackup(p.repo_id, p.id).then(() => true).catch(() => false))) continue;
    } else if (p.kind !== "opsx") continue; // a folder on a server isn't OpsX's to delete; the package page says so
    else await removePackage(p.name);
    await query("UPDATE recovery_packages SET deleted_at = NOW() WHERE id = $1", [p.id]);
    await audit(SYSTEM, "recovery.package.expired", { type: "recovery_package", id: p.id }, { package: p.name, schedule: scheduleId });
  }
}

/** Temporary packages (simple exports in OpsX's volume) are deleted once they expire. Held ones never. */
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

/** L1 for every package in OpsX's store not checked in the last 24 h. */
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

/** Is this token valid for this job and purpose right now? (Hash compare; tokens end with their job.) */
export async function tokenJob(jobId: string, token: string, kind: "export"): Promise<JobRow | null> {
  if (!/^[0-9a-f-]{36}$/.test(jobId) || !token) return null;
  const j = await one<JobRow & { token_hash: string | null; token_expires_at: Date | null }>("SELECT * FROM recovery_jobs WHERE id = $1", [jobId]);
  if (!j || j.kind !== kind || !j.token_hash || j.token_hash !== hashToken(token)) return null;
  if (!j.token_expires_at || new Date(j.token_expires_at) < new Date()) return null;
  if (!["preparing", "running", "waiting"].includes(j.state)) return null;
  return j;
}
