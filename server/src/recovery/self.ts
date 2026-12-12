import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import { audit } from "../audit";
import { config } from "../config";
import { one, query } from "../db";
import { signProof } from "../security/proof-signing";
import { backupStorage, ensureRepo, escrowText, installationId, measureRepo, repoPassword, scopeOf, selfRepo, verifyInBackground, writerSession } from "./backup";
import { recipients } from "./jobs";
import { RESTIC, repoUrl } from "./s3";
import { ensureS3Store } from "./store";

// OpsX protects itself (ADR-0026 §8) without an agent: the worker dumps OpsX's own database (pg_dump, consistent) and a
// description of the deployment straight into OpsX's own Restic repository (repos/<nil customer>/<installation id>/
// opsx-self/), and escrows the master key for the recovery keys (escrow/<nil>/<installation id>/opsx-master-key.age).
// With the bucket and a recovery key alone, a new OpsX can be rebuilt (docs/operations/recovery.md › Rebuild OpsX).

const SYSTEM = { system: "backup" } as const;
type Obj = Record<string, unknown>;

interface Stored { name: string; bytes: number; sha256: string; snapshot: string; dataAdded: number }

/** One stream into one Restic snapshot (a single file from stdin), hashed on the way. Optional read-back check. */
function storeStream(src: NodeJS.ReadableStream | null, name: string, env: NodeJS.ProcessEnv, tags: string[], check?: string[]): Promise<Stored & { checkOut: string; checkOk: boolean | null }> {
  return new Promise((resolve, reject) => {
    const r = spawn(RESTIC, ["backup", "--stdin", "--stdin-filename", name, "--json", "--no-cache", "--host", "opsx", ...tags.flatMap((t) => ["--tag", t])], { env, stdio: ["pipe", "pipe", "pipe"] });
    const c = check ? spawn(check[0], check.slice(1), { env: { PATH: "/usr/local/bin:/usr/bin:/bin" }, stdio: ["pipe", "pipe", "pipe"] }) : null;
    const h = createHash("sha256");
    let bytes = 0;
    let out = "";
    let err = "";
    let checkOut = "";
    r.stdout.on("data", (d: Buffer) => (out += d.toString()));
    r.stderr.on("data", (d: Buffer) => (err += d.toString()));
    c?.stdout.on("data", (d: Buffer) => (checkOut += d.toString()));
    c?.stdin.on("error", () => undefined);
    r.stdin.on("error", () => undefined);
    let checkCode: number | null = null;
    const checkDone = c ? new Promise<void>((ok) => c.on("close", (code) => { checkCode = code; ok(); })) : Promise.resolve();
    // Backpressure: a large dump waits for Restic (and the checker) instead of piling up in memory.
    src?.on("data", (d: Buffer) => {
      h.update(d);
      bytes += d.length;
      const waits: Array<Promise<void>> = [];
      if (!r.stdin.write(d)) waits.push(new Promise((ok) => r.stdin.once("drain", ok)));
      if (c && c.exitCode === null && !c.stdin.write(d)) waits.push(new Promise((ok) => { c.stdin.once("drain", ok); c.once("close", ok); }));
      if (waits.length) {
        src.pause();
        void Promise.all(waits).then(() => src.resume());
      }
    });
    src?.on("end", () => {
      r.stdin.end();
      c?.stdin.end();
    });
    src?.on("error", reject);
    r.on("error", reject);
    r.on("close", async (code) => {
      await checkDone;
      const summary = out.trim().split("\n").reverse().map((l) => { try { return JSON.parse(l) as Obj; } catch { return null; } }).find((j) => j?.message_type === "summary");
      if (code !== 0 || !summary) return reject(new Error(`Restic couldn't store ${name}: ${err.trim().slice(-300)}`));
      resolve({ name, bytes, sha256: h.digest("hex"), snapshot: String(summary.snapshot_id), dataAdded: Number(summary.data_added ?? 0), checkOut, checkOk: c ? checkCode === 0 : null });
    });
  });
}

const bufferStream = (b: Buffer) => Readable.from([b]);

/** What a rebuild needs to know about this OpsX: version, migrations, settings names (never values), storage, keys. */
async function deployment(inst: string): Promise<Obj> {
  const migrations = await query<{ name: string }>("SELECT filename AS name FROM schema_migrations ORDER BY filename").catch(() => [] as Array<{ name: string }>);
  const db = await one<{ version: string; size: string }>("SELECT version() AS version, pg_database_size(current_database())::text AS size");
  const st = await one<{ bucket: string; region: string; account_id: string }>("SELECT bucket, region, account_id FROM backup_storage");
  const keys = await query<{ name: string; public_key: string; role: string }>("SELECT name, public_key, role FROM recovery_keys WHERE retired_at IS NULL ORDER BY role, created_at");
  return {
    format: "opsx-deployment/1", installationId: inst, at: new Date().toISOString(), opsxVersion: config.version, node: process.version,
    database: { version: db?.version ?? null, bytes: Number(db?.size ?? 0), name: config.db.database, user: config.db.user },
    migrations: migrations.map((m) => m.name), lastMigration: migrations.at(-1)?.name ?? null,
    settings: Object.keys(process.env).filter((k) => k.startsWith("OPSX_") || k === "POSTGRES_PASSWORD").sort(),
    storage: st, recoveryKeys: keys.map((k) => ({ name: k.name, role: k.role, publicKey: k.public_key })),
    escrow: { masterKey: `escrow/00000000-0000-0000-0000-000000000000/${inst}/opsx-master-key.age`, repositoryPassword: `escrow/00000000-0000-0000-0000-000000000000/${inst}/opsx-self.age` },
    rebuild: [
      "Install the same OpsX version (git checkout of the release) on the new server; run cli/opsxctl init.",
      "Decrypt the master key with a recovery key (age -d -i recovery.key opsx-master-key.age) and put it in deploy/.env as OPSX_MASTER_KEY.",
      "Decrypt the repository password (opsx-self.age), then restic dump the newest opsx-db.dump snapshot.",
      "cli/opsxctl start, then restore the dump into the db container (pg_restore --clean --if-exists -d opsx).",
      "Restart OpsX; servers reconnect with their existing agents (their settings are in the database).",
    ],
  };
}

const RUNNING = { busy: false };

/** One OpsX self-backup now (the worker or "Run now"). Returns the backup's id. */
export async function runSelfBackup(policyId: string | null, by: string): Promise<string> {
  if (RUNNING.busy) throw new Error("OpsX's own backup is already running.");
  RUNNING.busy = true;
  const st = await backupStorage();
  if (!st) { RUNNING.busy = false; throw new Error("The backup storage isn't tested yet: Recovery › Settings › Backup storage."); }
  const keys = await recipients();
  if (keys.problem) { RUNNING.busy = false; throw new Error(keys.problem); }
  const inst = await installationId();
  const store = await ensureS3Store(st.bucket);
  if (!store) { RUNNING.busy = false; throw new Error("The S3 store record couldn't be made."); }
  const now = new Date();
  const name = `opsx-recovery-opsx-self-${now.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z")}`;
  const j = (await one<{ id: string }>(
    `INSERT INTO recovery_jobs (kind, server_id, server_name, store_id, options, preview, risk, reason, state, requested_by, decided_by, decided_at, decision_note, policy_id, target_key, started_at)
     VALUES ('self', NULL, 'OpsX', $1, '{}', '{}', 'low', $2, 'running', NULL, NULL, NOW(), 'OpsX backs itself up (standing rule, ADR-0026)', $3, 'opsx:self', NOW()) RETURNING id`,
    [store.id, by === "policy" ? "scheduled backup of OpsX itself" : `OpsX backup now (${by})`.slice(0, 500), policyId]))!;
  try {
    const repo = await selfRepo(st);
    await ensureRepo(repo, st);
    await query("UPDATE recovery_jobs SET progress = $2 WHERE id = $1", [j.id, JSON.stringify({ repo: repo.id, stage: "running", package: name })]);
    const w = await writerSession(repo, st);
    const env = { PATH: "/usr/local/bin:/usr/bin:/bin", HOME: "/tmp", RESTIC_REPOSITORY: repoUrl(st, scopeOf(repo)), RESTIC_PASSWORD: repoPassword(repo),
      AWS_ACCESS_KEY_ID: w.accessKeyId, AWS_SECRET_ACCESS_KEY: w.secretAccessKey, AWS_SESSION_TOKEN: w.sessionToken, AWS_DEFAULT_REGION: st.region };
    const tags = [`opsx-job=${j.id}`, "opsx-app=opsx-self", "opsx-type=complete"];
    // 1. The database: pg_dump's custom format (one consistent snapshot), read back by pg_restore while it passes.
    const pg = spawn("pg_dump", ["-Fc", "-h", config.db.host, "-p", String(config.db.port), "-U", config.db.user, "-d", config.db.database], {
      env: { PATH: "/usr/local/bin:/usr/bin:/bin", PGPASSWORD: config.db.password, PGCONNECT_TIMEOUT: "10" }, stdio: ["ignore", "pipe", "pipe"] });
    let pgErr = "";
    pg.stderr.on("data", (d: Buffer) => (pgErr += d.toString()));
    const pgDone = new Promise<number>((ok) => pg.on("close", (c) => ok(c ?? 1)));
    const dbFile = await storeStream(pg.stdout, "opsx-db.dump", env, tags, ["pg_restore", "-l"]);
    const pgCode = await pgDone;
    if (pgCode !== 0) throw new Error(`pg_dump failed: ${pgErr.trim().slice(-300)}`);
    const toc = dbFile.checkOut.split("\n").filter((l) => /^\d+;/.test(l)).length;
    // 2. The deployment description and 3. the master key, escrowed (never in the repository itself).
    const dep = await deployment(inst);
    const depFile = await storeStream(bufferStream(Buffer.from(JSON.stringify(dep, null, 2))), "opsx-deployment.json", env, tags);
    // 4. The environment it manages, described (servers, items, versions, where each backup is): reference for a rebuild.
    const envDocs = await environmentDocs().catch((e: unknown) => ({ body: { error: (e as Error).message }, markdown: `Environment description not made: ${(e as Error).message}` }));
    const envJson = await storeStream(bufferStream(Buffer.from(JSON.stringify(envDocs.body, null, 2))), "environment.json", env, tags);
    const envMd = await storeStream(bufferStream(Buffer.from(envDocs.markdown)), "ENVIRONMENT.md", env, tags);
    await escrowText(st, `${scopeOf(repo).customer}/${inst}/opsx-master-key.age`, `${config.masterKey()}\n`);
    const files = [dbFile, depFile, envJson, envMd].map((f) => ({ name: f.name, bytes: f.bytes, sha256: f.sha256, snapshot: f.snapshot, dataAdded: f.dataAdded }));
    const checks = [
      { name: "database dumped (pg_dump)", ok: dbFile.checkOk === true && toc > 0, detail: dbFile.checkOk ? `${toc} table-of-contents entries read back with pg_restore` : "pg_restore couldn't read the dump back" },
      { name: "deployment description", ok: true, detail: `${(dep.migrations as string[]).length} migrations, version ${config.version}` },
      { name: "environment description", ok: !("error" in envDocs.body), detail: "error" in envDocs.body ? String(envDocs.body.error) : "every server and item, with where each backup is" },
      { name: "master key escrowed for the recovery keys", ok: true, detail: `${keys.keys.length} recovery key(s)` },
    ];
    const complete = checks.every((c) => c.ok);
    const index = { format: "opsx-backup/1", package: name, state: complete ? "complete" : "incomplete", backupType: "complete", files,
      components: [{ name: "opsx", adapter: "opsx", complete, completeness: { ok: complete, checks }, consistency: "application (pg_dump)" }] };
    const raw = JSON.stringify(index);
    await query(
      `INSERT INTO recovery_packages (id, job_id, server_id, server_name, store_id, name, state, bytes, files, index, index_sha256, signature, key_fingerprints, components,
         encrypted, repo_id, data_added, duration_seconds, backup_type, policy_id, target_key)
       VALUES ($1, $1, NULL, 'OpsX', $2, $3, $4, $5, $6, $7, $8, $9, '{}', $10, true, $11, $12, $13, 'complete', $14, 'opsx:self')`,
      [j.id, store.id, name, complete ? "complete" : "incomplete", files.reduce((m, f) => m + f.bytes, 0), files.length, raw, createHash("sha256").update(raw).digest("hex"),
        signProof(raw).signature, JSON.stringify(index.components), repo.id, files.reduce((m, f) => m + f.dataAdded, 0), Math.round((Date.now() - now.getTime()) / 1000), policyId]);
    await query("UPDATE recovery_jobs SET state = 'done', finished_at = NOW(), package_id = $1 WHERE id = $1", [j.id]);
    await audit(SYSTEM, "backup.opsx.done", { type: "recovery_package", id: j.id }, { package: name, bytes: dbFile.bytes, tables: toc, by });
    verifyInBackground(j.id, "after OpsX's own backup");
    void measureRepo(repo, st);
    return j.id;
  } catch (e) {
    const msg = (e as Error).message.slice(0, 600);
    await query("UPDATE recovery_jobs SET state = 'failed', error = $2, finished_at = NOW() WHERE id = $1", [j.id, msg]);
    await audit(SYSTEM, "backup.opsx.failed", { type: "recovery_job", id: j.id }, { error: msg, by });
    throw e;
  } finally {
    RUNNING.busy = false;
  }
}

/** The whole environment, described for a rebuild elsewhere (servers, items, versions, where each item's backup is):
 *  stored with every OpsX backup, so the bucket alone still says what existed if OpsX is gone. */
async function environmentDocs(): Promise<{ body: Obj; markdown: string }> {
  const { scopeServers } = await import("./policy-run");
  const { itemStatuses, signatures, tkey } = await import("./status");
  const { resourcesOf } = await import("./resources");
  const { buildManifest } = await import("./manifest");
  const { repoPrefix } = await import("./s3");
  const servers = await scopeServers();
  const policies = await query<import("./policy-run").PolicyRow>("SELECT * FROM backup_policies");
  const statuses = await itemStatuses(policies, servers);
  const sigs = await signatures();
  const names = new Map((await query<{ id: string; name: string }>("SELECT s.id, c.name FROM servers s JOIN customers c ON c.id = s.customer_id")).map((r) => [r.id, r.name]));
  const resources = servers.filter((s) => s.inventory).flatMap((s) =>
    resourcesOf({ id: s.id, name: s.name, customer: names.get(s.id) ?? null, discoveredAt: null, agentVersion: null }, s.inventory!, sigs, (k) => statuses.get(tkey(s.id, k))));
  const pk = await query<{ id: string; name: string; server_id: string | null; target_key: string; created_at: string; state: string; integrity_ok: boolean | null; repo_id: string | null;
    index: { files?: Array<{ name: string; snapshot?: string; bytes: number; sha256: string | null }> }; components: Obj[] }>(
    `SELECT DISTINCT ON (p.server_id, p.target_key) p.id, p.name, p.server_id, p.target_key, p.created_at, p.state, p.integrity_ok, p.repo_id, p.index, p.components
     FROM recovery_packages p WHERE p.deleted_at IS NULL AND p.target_key IS NOT NULL AND p.repo_id IS NOT NULL
     ORDER BY p.server_id, p.target_key, (p.state = 'complete' AND p.integrity_ok IS TRUE) DESC, p.created_at DESC`);
  const repos = new Map((await query<import("./backup").RepoRow>("SELECT * FROM backup_repos")).map((r) => [r.id, r]));
  const cloud = await query<{ type: string; id: string; name: string | null; region: string; state: string | null; config: Obj }>(
    "SELECT type, resource_id AS id, name, region, state, config FROM aws_resources WHERE gone_at IS NULL ORDER BY type, resource_id LIMIT 2000").catch(() => []);
  const st = await backupStorage();
  return buildManifest({
    at: new Date().toISOString(), destination: null, scopeLabel: "whole environment",
    servers: servers.map((s) => ({ id: s.id, name: s.name, customer: names.get(s.id) ?? null, inventory: s.inventory, discoveredAt: null })),
    resources, cloud,
    backups: pk.map((p) => ({ serverId: p.server_id, target: p.target_key, packageId: p.id, name: p.name, at: p.created_at, complete: p.state === "complete", verified: p.integrity_ok,
      repository: p.repo_id && repos.get(p.repo_id) ? repoPrefix(scopeOf(repos.get(p.repo_id)!)) : "?",
      files: (p.index.files ?? []).filter((f) => f.snapshot).map((f) => ({ name: f.name, snapshot: f.snapshot!, bytes: f.bytes, sha256: f.sha256 ?? "" })), restore: p.components })),
    opsx: { installationId: await installationId(), lastBackupAt: null, repository: null },
    storage: st ? { bucket: st.bucket, region: st.region } : null,
  });
}
