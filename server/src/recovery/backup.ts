import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { ListObjectVersionsCommand, ListObjectsV2Command, PutObjectCommand } from "@aws-sdk/client-s3";
import { audit } from "../audit";
import { one, query } from "../db";
import { open, seal } from "../security/secretbox";
import { assume, isDenied, maintainerPolicy, repoPrefix, repoUrl, restic, resticStream, RESTIC_SHA256, RESTIC_VERSION, s3Client, sessionPolicy, type Creds, type Scope, type Storage } from "./s3";
import { BUNZIP } from "./storage-test";

// Backups in S3 (ADR-0016 amendment 4, ADR-0026): one Restic repository per target (or OpsX itself). OpsX makes it (maintainer role), keeps its
// password sealed and escrows it in the bucket for the recovery keys (escrow/<customer>/<server>/<app>.age), hands the
// agent a one-hour writer session for one backup, and does the upkeep itself: statistics, checks, forget and prune.
// Backup data never passes through OpsX; reads for verification and downloads come from S3 on request.

const SYSTEM = { system: "backup" } as const;
export const NO_CUSTOMER = "00000000-0000-0000-0000-000000000000";
/** S3 Standard, first 50 TB per month (eu-north-1 and us-east-1; check AWS's price page for another Region). */
export const PRICE_GB_MONTH = 0.023;

export interface RepoRow {
  id: string; server_id: string | null; scope_server: string | null; app_key: string; customer_id: string; app_slug: string; bucket: string; region: string; password_sealed: string;
  escrow_keys: string[]; escrowed_at: Date | null; initialized_at: Date | null; stored_bytes: string | null; stats_at: Date | null;
  checked_at: Date | null; check_ok: boolean | null; check_detail: string | null; forgotten_at: Date | null; pruned_at: Date | null;
  s3_bytes: string | null; s3_objects: string | null; measured_at: Date | null; measure_error: string | null;
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "app";
/** A stable folder name for an application key ("splunk:/opt/splunk" → "splunk-opt-splunk-1a2b3c4d"). */
export const appSlug = (key: string) => `${slug(key).slice(0, 50)}-${createHash("sha256").update(key).digest("hex").slice(0, 8)}`;
/** The S3 folder of a repository: a server's (its id) or OpsX's own (its installation id). */
export const scopeOf = (r: RepoRow): Scope => ({ customer: r.customer_id, server: r.server_id ?? r.scope_server!, app: r.app_slug });

/** This OpsX installation's id (the folder of its own backups). */
export async function installationId(): Promise<string> {
  const r = await one<{ installation_id: string }>("SELECT installation_id FROM opsx_installation");
  if (!r) throw new Error("This OpsX has no installation id (migration 202612271000 didn't run).");
  return r.installation_id;
}

/** OpsX's own repository (database, deployment, manifests), made on first use. */
export async function selfRepo(st: Storage): Promise<RepoRow> {
  const inst = await installationId();
  const have = await one<RepoRow>("SELECT * FROM backup_repos WHERE server_id IS NULL AND scope_server = $1 AND app_key = 'opsx:self'", [inst]);
  if (have) {
    if (have.bucket !== st.bucket) throw new Error(`OpsX's own backups are in bucket ${have.bucket}, not ${st.bucket}: OpsX doesn't move repositories.`);
    return have;
  }
  await query(
    `INSERT INTO backup_repos (server_id, scope_server, app_key, customer_id, app_slug, bucket, region, password_sealed) VALUES (NULL, $1, 'opsx:self', $2, 'opsx-self', $3, $4, $5)
     ON CONFLICT DO NOTHING`, [inst, NO_CUSTOMER, st.bucket, st.region, seal(randomBytes(32).toString("base64url"))]);
  return (await one<RepoRow>("SELECT * FROM backup_repos WHERE server_id IS NULL AND scope_server = $1 AND app_key = 'opsx:self'", [inst]))!;
}

/** Restic's errors in plain words, with what to do (ADR-0026 §10). The raw lines stay with it. */
export function explainRestic(text: string): { reason: string; action: string; lines: string } {
  const lines = text.split("\n").map((l) => l.trim()).filter((l) => /error|fatal|invalid|fail|missing|denied|locked|wrong|unable|timeout|damaged|ciphertext/i.test(l)).slice(-8).join("\n").slice(0, 900)
    || text.trim().slice(-400);
  const t = text.toLowerCase();
  if (/already locked|unable to create lock/.test(t))
    return { reason: "Another task held the repository (a backup writing to it, or a lock a stopped process left behind).", action: "Nothing to do: OpsX tries again when no backup runs. A lock older than 30 minutes is removed automatically.", lines };
  if (/accessdenied|access denied|403|not authorized/.test(t))
    return { reason: "S3 refused the request: the backup role isn't allowed to do this.", action: "Run the storage test (Recovery › Settings › Backup storage); if it fails, run OpsX's connection command again to update the roles.", lines };
  if (/wrong password|no key found/.test(t))
    return { reason: "The repository's password doesn't open it.", action: "Don't delete anything. Compare the escrowed password (recovery key) with the repository; contact support if they differ.", lines };
  if (/ciphertext verification failed|contains errors|pack .* (missing|damaged)|tree .* (missing|could not be loaded)|blob .* not found|unreferenced/.test(t))
    return { reason: "Restic found missing or damaged data in the repository.", action: "Keep the backups (don't prune). Run a new backup of the application (it writes missing data again), then check again; if it stays, run restic check --read-data from a retrieval session.", lines };
  if (/timeout|deadline|context canceled|signal: terminated|killed/.test(t))
    return { reason: "The task took longer than its time limit or was stopped.", action: "OpsX tries again later; a large repository can need a longer upkeep window.", lines };
  if (/no such host|dial tcp|connection refused|connection reset|tls/.test(t))
    return { reason: "OpsX couldn't reach S3 (network).", action: "Check the OpsX server's outbound HTTPS access to S3; it is retried automatically.", lines };
  return { reason: "Restic reported an error.", action: "Read the lines below; OpsX checks again in 24 hours.", lines };
}

/** The backup bucket once its real test passed (else null: S3 backups wait for a working storage). */
export async function backupStorage(): Promise<Storage | null> {
  const r = await one<{ bucket: string; region: string; account_id: string }>("SELECT bucket, region, account_id FROM backup_storage WHERE test_state = 'passed'");
  return r ? { bucket: r.bucket, region: r.region, accountId: r.account_id } : null;
}

/** The repository of one application on one server, made on first use (customer from the server, fixed from then on). */
export async function repoFor(serverId: string, appKey: string, st: Storage): Promise<RepoRow> {
  const have = await one<RepoRow>("SELECT * FROM backup_repos WHERE server_id = $1 AND app_key = $2", [serverId, appKey]);
  if (have) {
    if (have.bucket !== st.bucket) throw new Error(`This application's backups are in bucket ${have.bucket}, not ${st.bucket}: OpsX doesn't move repositories.`);
    return have;
  }
  const s = await one<{ customer_id: string | null }>("SELECT customer_id FROM servers WHERE id = $1", [serverId]);
  await query(
    `INSERT INTO backup_repos (server_id, app_key, customer_id, app_slug, bucket, region, password_sealed) VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (server_id, app_key) DO NOTHING`,
    [serverId, appKey, s?.customer_id ?? NO_CUSTOMER, appSlug(appKey), st.bucket, st.region, seal(randomBytes(32).toString("base64url"))],
  );
  return (await one<RepoRow>("SELECT * FROM backup_repos WHERE server_id = $1 AND app_key = $2", [serverId, appKey]))!;
}

const s3 = (st: Storage, c: Creds) => s3Client(st.region, c);

/** The password encrypted for every active recovery key, with the `age` tool (OpsX holds only the public keys). */
function ageEncrypt(text: string, keys: string[]): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const p = spawn("age", ["-e", ...keys.flatMap((k) => ["-r", k])], { stdio: ["pipe", "pipe", "pipe"], env: { PATH: "/usr/bin:/bin" } });
    const out: Buffer[] = [];
    let err = "";
    p.stdout.on("data", (d: Buffer) => out.push(d));
    p.stderr.on("data", (d: Buffer) => (err += d.toString()));
    p.on("error", reject);
    p.on("close", (code) => (code === 0 ? resolve(Buffer.concat(out)) : reject(new Error(`age: ${err.trim().slice(-200)}`))));
    p.stdin.end(text);
  });
}

/** The escrowed password's object of a repository. */
const escrowKey = (r: RepoRow) => { const sc = scopeOf(r); return `escrow/${sc.customer}/${sc.server}/${sc.app}.age`; };

/** An upkeep session for one repository only (and its escrowed password): never the whole bucket. */
export const upkeepFor = (r: RepoRow, st: Storage) => assume(st, "Maintainer", null, maintainerPolicy(st, [`${repoPrefix(scopeOf(r))}/`, escrowKey(r)]));

/** Makes the repository (once) and keeps its escrowed password current with the recovery keys. */
export async function ensureRepo(r: RepoRow, st: Storage): Promise<void> {
  const password = open(r.password_sealed);
  const m = await upkeepFor(r, st);
  if (!r.initialized_at) {
    const res = await restic(["init"], repoUrl(st, scopeOf(r)), password, m, st.region);
    if (res.code !== 0 && !/already (exists|initialized)/i.test(res.err)) throw new Error(`Restic couldn't make the repository: ${res.err.trim().slice(-300)}`);
    await query("UPDATE backup_repos SET initialized_at = NOW() WHERE id = $1", [r.id]);
    await audit(SYSTEM, "backup.repository.created", { type: "backup_repo", id: r.id }, { bucket: st.bucket, folder: repoPrefix(scopeOf(r)) });
  }
  const keys = (await query<{ public_key: string }>("SELECT public_key FROM recovery_keys WHERE retired_at IS NULL ORDER BY public_key")).map((k) => k.public_key);
  if (!keys.length) throw new Error("No recovery key is registered (Recovery › Advanced › Keys): without one the backup's password couldn't be recovered without OpsX.");
  if (r.escrowed_at && [...r.escrow_keys].sort().join() === keys.join()) return;
  const body = await ageEncrypt(`${password}\n`, keys);
  await s3(st, m).send(new PutObjectCommand({ Bucket: st.bucket, Key: escrowKey(r), Body: body }));
  await query("UPDATE backup_repos SET escrow_keys = $2, escrowed_at = NOW() WHERE id = $1", [r.id, keys]);
  await audit(SYSTEM, "backup.password.escrowed", { type: "backup_repo", id: r.id }, { keys: keys.map((k) => k.slice(0, 16)), object: escrowKey(r) });
}

/** Any secret text, encrypted to the active recovery keys and put under escrow/ (OpsX's master key, for example). */
export async function escrowText(st: Storage, key: string, text: string): Promise<string[]> {
  const keys = (await query<{ public_key: string }>("SELECT public_key FROM recovery_keys WHERE retired_at IS NULL ORDER BY public_key")).map((k) => k.public_key);
  if (!keys.length) throw new Error("No recovery key is registered: generate one first (Recovery › Settings › Recovery keys).");
  const m = await assume(st, "Maintainer", null, maintainerPolicy(st, [`escrow/${key}`]));
  await s3(st, m).send(new PutObjectCommand({ Bucket: st.bucket, Key: `escrow/${key}`, Body: await ageEncrypt(text, keys) }));
  return keys;
}

/** The real size of a repository in S3, what is billed: every version of its objects (with versioning on, a replaced or
 *  deleted object is kept 30 days as an older version), not an estimate. Without the right to list versions (a bucket not
 *  updated yet), the current objects. */
export async function measureRepo(r: RepoRow, st: Storage, m?: Creds): Promise<{ bytes: number; objects: number } | null> {
  try {
    const creds = m ?? (await upkeepFor(r, st));
    const prefix = `${repoPrefix(scopeOf(r))}/`;
    let bytes = 0;
    let objects = 0;
    try {
      let key: string | undefined;
      let ver: string | undefined;
      do {
        const out = await s3(st, creds).send(new ListObjectVersionsCommand({ Bucket: st.bucket, Prefix: prefix, KeyMarker: key, VersionIdMarker: ver, MaxKeys: 1000 }));
        for (const o of out.Versions ?? []) {
          bytes += o.Size ?? 0;
          if (o.IsLatest) objects++;
        }
        [key, ver] = out.IsTruncated ? [out.NextKeyMarker, out.NextVersionIdMarker] : [undefined, undefined];
      } while (key);
    } catch (e) {
      if (!isDenied((e as Error).message ?? String(e))) throw e;
      bytes = 0;
      objects = 0;
      let token: string | undefined;
      do {
        const out = await s3(st, creds).send(new ListObjectsV2Command({ Bucket: st.bucket, Prefix: prefix, ContinuationToken: token, MaxKeys: 1000 }));
        for (const o of out.Contents ?? []) {
          bytes += o.Size ?? 0;
          objects++;
        }
        token = out.IsTruncated ? out.NextContinuationToken : undefined;
      } while (token);
    }
    await query("UPDATE backup_repos SET s3_bytes = $2, s3_objects = $3, measured_at = NOW(), measure_error = NULL WHERE id = $1", [r.id, bytes, objects]);
    // One sample a day for the growth chart (the day's last measurement wins).
    await query(
      `INSERT INTO backup_storage_samples (day, repo_id, s3_bytes, s3_objects) VALUES (CURRENT_DATE, $1, $2, $3)
       ON CONFLICT (day, repo_id) DO UPDATE SET s3_bytes = EXCLUDED.s3_bytes, s3_objects = EXCLUDED.s3_objects, measured_at = NOW()`,
      [r.id, bytes, objects],
    );
    return { bytes, objects };
  } catch (e) {
    await query("UPDATE backup_repos SET measure_error = $2, measured_at = NOW() WHERE id = $1", [r.id, (e as Error).message.slice(0, 300)]);
    return null;
  }
}

/** A one-hour writer session for this application only (the agent gets it sealed to its own key; renewed while it runs). */
export async function writerSession(r: RepoRow, st: Storage) {
  const sc = scopeOf(r);
  const c = await assume(st, "Writer", { customer: sc.customer, server: sc.server }, sessionPolicy(st, "Writer", sc));
  return { accessKeyId: c.accessKeyId, secretAccessKey: c.secretAccessKey, sessionToken: c.sessionToken, region: st.region, expiration: c.expiration?.toISOString() ?? null };
}
export const repoPassword = (r: RepoRow) => open(r.password_sealed);
export const repoOf = (id: string) => one<RepoRow>("SELECT * FROM backup_repos WHERE id = $1", [id]);

/** The pinned Restic release for a server's architecture (the agent checks the SHA-256 before using it). */
export function resticFor(arch: string | null) {
  const a = /aarch64|arm64/i.test(arch ?? "") ? "arm64" : "amd64";
  return { version: RESTIC_VERSION, url: `https://github.com/restic/restic/releases/download/v${RESTIC_VERSION}/restic_${RESTIC_VERSION}_linux_${a}.bz2`, sha256: RESTIC_SHA256[`linux_${a}`] };
}

export async function readerOf(r: RepoRow, st: Storage): Promise<Creds> {
  const sc = scopeOf(r);
  return assume(st, "Reader", { customer: sc.customer, server: sc.server }, sessionPolicy(st, "Reader", sc));
}

/** Forgets every snapshot of one backup (by its job tag); the data goes at the next prune. Maintainer only. */
export async function forgetBackup(repoId: string, jobId: string): Promise<number> {
  const st = await backupStorage();
  const r = await repoOf(repoId);
  if (!st || !r) throw new Error("The backup storage or the repository is gone.");
  const m = await upkeepFor(r, st);
  const url = repoUrl(st, scopeOf(r));
  const pw = open(r.password_sealed);
  const list = await restic(["snapshots", "--json", "--no-lock", "--tag", `opsx-job=${jobId}`], url, pw, m, st.region);
  if (list.code !== 0) throw new Error(`Restic couldn't list the backup: ${list.err.trim().slice(-300)}`);
  const ids = (JSON.parse(list.out || "[]") as Array<{ id: string }>).map((x) => x.id);
  if (ids.length) {
    await restic(["unlock"], url, pw, m, st.region); // only stale locks; a live backup's stays and forget waits for it
    // Forget needs the repository to itself: wait a little for a short task instead of failing at once.
    const f = await restic(["forget", "--retry-lock", "2m", ...ids], url, pw, m, st.region, 5 * 60_000);
    if (f.code !== 0) throw new Error(`Restic couldn't forget the backup: ${f.err.trim().slice(-300)}`);
    await query("UPDATE backup_repos SET forgotten_at = NOW() WHERE id = $1", [r.id]);
  }
  return ids.length;
}

interface IndexFile { name: string; bytes: number; sha256: string | null; snapshot?: string; kind?: string; files?: number; paths?: string[] }
/** Dumps up to this size are read back in full and hashed; anything larger, and folders, are checked from S3's listing. */
const READ_BACK_MAX = 1024 ** 3;

/** One snapshot's listing from S3 (metadata only): how many files, and how many bytes they hold. */
async function listing(snapshot: string, url: string, pw: string, c: Creds, region: string): Promise<{ files: number; bytes: number; err: string; code: number }> {
  return new Promise((resolve) => {
    const proc = resticStream(["ls", "--json", "--no-lock", snapshot], url, pw, c, region);
    let buf = "";
    let files = 0;
    let bytes = 0;
    let err = "";
    const take = (line: string) => {
      try {
        const j = JSON.parse(line) as { type?: string; struct_type?: string; size?: number };
        if (j.type === "file") { files++; bytes += j.size ?? 0; }
      } catch {
        /* not a node line */
      }
    };
    proc.stdout.on("data", (d: Buffer) => {
      buf += d.toString();
      const lines = buf.split("\n");
      buf = lines.pop() ?? "";
      lines.forEach(take);
    });
    proc.stderr.on("data", (d: Buffer) => (err += d.toString()));
    proc.on("close", (code) => { if (buf) take(buf); resolve({ files, bytes, err, code: code ?? 1 }); });
  });
}

/** Checks a backup in S3 with a retrieval (read-only) session: database dumps and documents up to 1 GiB are read back and
 *  their SHA-256 compared; folders and larger files are listed from the snapshot and every file and byte counted against
 *  what the server recorded. Nothing large passes through OpsX; the stored data itself is re-read in rotation by the
 *  daily repository check (restic check --read-data-subset). */
export async function verifyBackup(pkgId: string): Promise<{ ok: boolean; detail: string }> {
  const p = await one<{ repo_id: string | null; index: { files?: IndexFile[] } }>("SELECT repo_id, index FROM recovery_packages WHERE id = $1", [pkgId]);
  const st = await backupStorage();
  const r = p?.repo_id ? await repoOf(p.repo_id) : null;
  if (!p || !st || !r) return { ok: false, detail: "The backup storage, the repository or the backup is gone." };
  const files = (p.index.files ?? []).filter((f) => f.snapshot);
  const c = await readerOf(r, st);
  const url = repoUrl(st, scopeOf(r));
  const pw = open(r.password_sealed);
  let total = 0;
  let readBack = 0;
  let listed = 0;
  for (const f of files) {
    if (!f.sha256 || f.bytes > READ_BACK_MAX) {
      const l = await listing(f.snapshot!, url, pw, c, st.region);
      if (l.code !== 0) return { ok: false, detail: `${f.name}: Restic couldn't list it in S3: ${explainRestic(l.err).reason}` };
      const wantFiles = f.sha256 ? 1 : f.files ?? null;
      if ((wantFiles !== null && l.files < wantFiles) || l.bytes !== f.bytes)
        return { ok: false, detail: `${f.name}: S3 holds ${l.files} file(s), ${l.bytes} bytes; the server recorded ${wantFiles ?? "?"} file(s), ${f.bytes} bytes.` };
      listed++;
      total += l.bytes;
      continue;
    }
    readBack++;
    const got = await new Promise<{ sha: string; bytes: number; err: string; code: number }>((resolve) => {
      const h = createHash("sha256");
      let bytes = 0;
      let err = "";
      const proc = resticStream(["dump", "--no-lock", f.snapshot!, `/${f.name.replace(/\//g, "__")}`], url, pw, c, st.region);
      proc.stdout.on("data", (d: Buffer) => { h.update(d); bytes += d.length; });
      proc.stderr.on("data", (d: Buffer) => (err += d.toString()));
      proc.on("close", (code) => resolve({ sha: h.digest("hex"), bytes, err, code: code ?? 1 }));
    });
    if (got.code !== 0) return { ok: false, detail: `${f.name}: Restic couldn't read it back: ${got.err.trim().slice(-200)}` };
    if (got.sha !== f.sha256 || got.bytes !== f.bytes) return { ok: false, detail: `${f.name}: read back ${got.bytes} bytes with another SHA-256 than the server recorded.` };
    total += got.bytes;
  }
  return { ok: files.length > 0, detail: files.length ? [readBack ? `${readBack} dump(s) and document(s) read back, every SHA-256 matching` : null,
    listed ? `${listed} folder or large-file snapshot(s) listed in S3 with every file and byte present` : null].filter(Boolean).join("; ") + ` (${total} bytes in all).` : "Nothing to check." };
}

/** Checks a backup now and records the result (background; one at a time per backup). */
const VERIFYING = new Set<string>();
export function verifyInBackground(pkgId: string, by: string): boolean {
  if (VERIFYING.has(pkgId)) return false;
  VERIFYING.add(pkgId);
  void (async () => {
    const r = await verifyBackup(pkgId).catch((e: unknown) => ({ ok: false, detail: e instanceof Error ? e.message : String(e) }));
    const p = await one<{ policy_id: string | null; server_id: string | null; target_key: string | null }>(
      "UPDATE recovery_packages SET integrity_at = NOW(), integrity_ok = $2, integrity_detail = $3 WHERE id = $1 RETURNING policy_id, server_id, target_key", [pkgId, r.ok, r.detail.slice(0, 500)]);
    await audit(SYSTEM, r.ok ? "backup.verified" : "backup.verify_failed", { type: "recovery_package", id: pkgId }, { detail: r.detail.slice(0, 300), by });
    // A newly verified backup may make an older one surplus: retention now (it never removes the last usable one).
    if (r.ok && p?.policy_id) await import("./jobs").then((m) => m.applyPolicyRetention(p.policy_id!, p.server_id, p.target_key)).catch(() => undefined);
  })().finally(() => VERIFYING.delete(pkgId));
  return true;
}

/** One file of a backup, streamed from S3 (a download): the response gets restic's stdout. */
export async function dumpFile(pkgId: string, name: string) {
  const p = await one<{ repo_id: string | null; index: { files?: IndexFile[] } }>("SELECT repo_id, index FROM recovery_packages WHERE id = $1 AND deleted_at IS NULL", [pkgId]);
  const f = p?.index.files?.find((x) => x.name === name && x.snapshot);
  const st = await backupStorage();
  const r = p?.repo_id ? await repoOf(p.repo_id) : null;
  if (!f || !st || !r) return null;
  const c = await readerOf(r, st);
  // A dump or document is one file; a folder snapshot comes as one tar of everything in it.
  const args = f.sha256 ? ["dump", "--no-lock", f.snapshot!, `/${f.name.replace(/\//g, "__")}`] : ["dump", "--no-lock", "--archive", "tar", f.snapshot!, "/"];
  return { file: f, tar: !f.sha256, proc: resticStream(args, repoUrl(st, scopeOf(r)), open(r.password_sealed), c, st.region) };
}

const sh = (s: string) => `'${s.replace(/'/g, "'\\''")}'`;
const ps = (s: string) => `'${s.replace(/'/g, "''")}'`;

/** A command that fetches one backup onto another machine straight from S3 (Linux or Windows): pinned Restic, a one-hour
 *  read-only session for this application, then each file restored and its SHA-256 checked. Installs nothing else. */
export async function retrievalScript(pkgId: string, os: "linux" | "windows"): Promise<{ script: string; expires: Date | undefined; files: number } | null> {
  const p = await one<{ name: string; repo_id: string | null; index: { files?: IndexFile[] } }>("SELECT name, repo_id, index FROM recovery_packages WHERE id = $1 AND deleted_at IS NULL", [pkgId]);
  const st = await backupStorage();
  const r = p?.repo_id ? await repoOf(p.repo_id) : null;
  if (!p || !st || !r) return null;
  const files = (p.index.files ?? []).filter((f) => f.snapshot);
  const c = await readerOf(r, st);
  const env: Array<[string, string]> = [["RESTIC_REPOSITORY", repoUrl(st, scopeOf(r))], ["RESTIC_PASSWORD", open(r.password_sealed)], ["AWS_ACCESS_KEY_ID", c.accessKeyId],
    ["AWS_SECRET_ACCESS_KEY", c.secretAccessKey], ["AWS_SESSION_TOKEN", c.sessionToken], ["AWS_DEFAULT_REGION", st.region]];
  return { script: retrievalText(os, p.name, files, env, c.expiration), expires: c.expiration, files: files.length };
}

/** The retrieval command's text (pure, so it can be tested): pinned Restic, the session, each file restored and checked. */
export function retrievalText(os: "linux" | "windows", name: string, indexFiles: IndexFile[], env: Array<[string, string]>, expiration?: Date): string {
  const files = indexFiles.filter((f) => f.snapshot).map((f) => ({ ...f, file: f.name.replace(/\//g, "__") }));
  const base = `https://github.com/restic/restic/releases/download/v${RESTIC_VERSION}/restic_${RESTIC_VERSION}_`;
  const p = { name };
  const c = { expiration };
  const lines = os === "linux"
    ? [
      `# OpsX: retrieve ${p.name} straight from S3 (session valid until ${c.expiration?.toISOString() ?? "one hour"}). Run it again to finish an interrupted one.`,
      `set -e; D=${sh(p.name)}; mkdir -p "$D"; cd "$D"`,
      `A=amd64; H=${RESTIC_SHA256.linux_amd64}; [ "$(uname -m)" = aarch64 ] && A=arm64 && H=${RESTIC_SHA256.linux_arm64}`,
      `[ -x ./restic ] || { curl -fsSLo restic.bz2 ${base}linux_$A.bz2 && echo "$H  restic.bz2" | sha256sum -c - && ${BUNZIP("restic.bz2", "restic")} && chmod +x restic; }`,
      `export ${env.map(([k, v]) => `${k}=${sh(v)}`).join(" ")}`,
      ...files.map((f) => (f.sha256 ? `echo ${sh(`${f.sha256}  ${f.file}`)} | sha256sum -c --status - 2>/dev/null || ./restic restore --no-lock --no-cache ${f.snapshot} --target .`
        : `./restic restore --no-lock --no-cache ${f.snapshot} --target . --overwrite if-changed --verify`)),
      `printf '%s\\n' ${files.filter((f) => f.sha256).map((f) => sh(`${f.sha256}  ${f.file}`)).join(" ")} | sha256sum -c - && echo "Done: the files are in $PWD (see APPLICATION.md and SERVER.md)."`,
    ]
    : [
      `# OpsX: retrieve ${p.name} straight from S3 (PowerShell; session valid until ${c.expiration?.toISOString() ?? "one hour"}). Run it again to finish an interrupted one.`,
      `$ErrorActionPreference = "Stop"; $D = ${ps(p.name)}; New-Item -ItemType Directory -Force $D | Out-Null; Set-Location $D`,
      `if (-not (Test-Path restic.exe)) { Invoke-WebRequest -UseBasicParsing -Uri ${ps(`${base}windows_amd64.zip`)} -OutFile restic.zip; if ((Get-FileHash restic.zip -Algorithm SHA256).Hash.ToLower() -ne ${ps(RESTIC_SHA256.windows_amd64)}) { throw "The Restic download doesn't match its SHA-256." }; Expand-Archive restic.zip -DestinationPath rz -Force; Move-Item (Get-ChildItem rz -Filter *.exe -Recurse | Select-Object -First 1).FullName restic.exe; Remove-Item -Recurse rz, restic.zip }`,
      ...env.map(([k, v]) => `$env:${k} = ${ps(v)}`),
      ...files.map((f) => (f.sha256 ? `if (-not ((Test-Path ${ps(f.file)}) -and (Get-FileHash ${ps(f.file)} -Algorithm SHA256).Hash.ToLower() -eq ${ps(f.sha256)})) { .\\restic.exe restore --no-lock --no-cache ${f.snapshot} --target . }`
        : `.\\restic.exe restore --no-lock --no-cache ${f.snapshot} --target . --overwrite if-changed --verify`)),
      ...files.filter((f) => f.sha256).map((f) => `if ((Get-FileHash ${ps(f.file)} -Algorithm SHA256).Hash.ToLower() -ne ${ps(f.sha256!)}) { throw ${ps(`${f.file} doesn't match its SHA-256`)} }`),
      `Write-Host "Done: the files are in $PWD (see APPLICATION.md)."`,
    ];
  return lines.join("\n");
}

/** A backup is writing to this repository now (upkeep waits: a check or prune then would only see half-written data). */
export const busyRepo = async (id: string) =>
  !!(await one("SELECT 1 FROM recovery_jobs WHERE state IN ('preparing', 'running', 'waiting') AND progress->>'repo' = $1", [id]));

/** Upkeep, one repository per call (the worker calls it): S3 size and a structure check daily, a prune after a forget.
 *  Repositories with a backup running are skipped until it ends. */
export async function maintainOne(): Promise<void> {
  const st = await backupStorage();
  if (!st) return;
  const r = await one<RepoRow>(
    `SELECT * FROM backup_repos r WHERE initialized_at IS NOT NULL AND bucket = $1 AND retired_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM recovery_jobs j WHERE j.state IN ('preparing', 'running', 'waiting') AND j.progress->>'repo' = r.id::text)
       AND (stats_at IS NULL OR stats_at < NOW() - INTERVAL '24 hours'
         OR (forgotten_at IS NOT NULL AND (pruned_at IS NULL OR pruned_at < forgotten_at) AND forgotten_at < NOW() - INTERVAL '10 minutes'))
     ORDER BY stats_at NULLS FIRST LIMIT 1`, [st.bucket]);
  if (r) await maintainRepo(r, st);
}

/** Snapshots no backup needs: what a failed or cancelled run had already sent (it never became a backup, and a retry
 *  makes its own), and what is left of a deleted backup. Forgotten so the next prune frees their data. Snapshots of
 *  kept, running, interrupted or unknown runs are never touched. Returns how many were forgotten. */
export async function forgetOrphans(r: RepoRow, url: string, pw: string, m: Creds, region: string): Promise<number> {
  const list = await restic(["snapshots", "--json", "--no-lock"], url, pw, m, region, 5 * 60_000);
  if (list.code !== 0) return 0;
  const snaps = JSON.parse(list.out || "[]") as Array<{ id: string; tags?: string[] }>;
  const byJob = new Map<string, string[]>();
  for (const x of snaps) {
    const job = (x.tags ?? []).find((t) => t.startsWith("opsx-job="))?.slice(9);
    if (job && /^[0-9a-f-]{36}$/.test(job)) byJob.set(job, [...(byJob.get(job) ?? []), x.id]);
  }
  if (!byJob.size) return 0;
  const rows = await query<{ id: string; state: string; finished_at: string | null; pkg: boolean | null; deleted: boolean | null }>(
    `SELECT j.id, j.state, j.finished_at, p.id IS NOT NULL AS pkg, p.deleted_at IS NOT NULL AS deleted
     FROM recovery_jobs j LEFT JOIN recovery_packages p ON p.id = j.id WHERE j.id = ANY($1::uuid[])`, [[...byJob.keys()]]);
  const dayAgo = Date.now() - 86_400_000;
  const gone = rows.filter((j) => (j.pkg && j.deleted)
    || (!j.pkg && ["failed", "cancelled", "rejected"].includes(j.state) && !!j.finished_at && Date.parse(j.finished_at) < dayAgo));
  const ids = gone.flatMap((j) => byJob.get(j.id) ?? []);
  if (!ids.length) return 0;
  const f = await restic(["forget", "--retry-lock", "2m", ...ids], url, pw, m, region, 5 * 60_000);
  if (f.code !== 0) return 0;
  await query("UPDATE backup_repos SET forgotten_at = NOW() WHERE id = $1", [r.id]);
  await audit(SYSTEM, "backup.repository.orphans_forgotten", { type: "backup_repo", id: r.id }, { snapshots: ids.length, runs: gone.map((j) => j.id).slice(0, 20) });
  return ids.length;
}

/** Prune (when something was forgotten), check, S3 size and Restic statistics for one repository, now. */
export async function maintainRepo(repo: RepoRow, st: Storage): Promise<{ stored: number | null; check: string }> {
  let r = repo;
  if (await busyRepo(r.id)) return { stored: r.s3_bytes != null ? Number(r.s3_bytes) : null, check: "Skipped: a backup is writing to this repository; checked after it ends." };
  const m = await upkeepFor(r, st);
  const url = repoUrl(st, scopeOf(r));
  const pw = open(r.password_sealed);
  await restic(["unlock"], url, pw, m, st.region); // only stale locks (a killed backup's); live ones stay
  const orphans = await forgetOrphans(r, url, pw, m, st.region);
  if (orphans) r = (await repoOf(r.id)) ?? r;
  if (r.forgotten_at && (!r.pruned_at || r.pruned_at < r.forgotten_at)) {
    const p = await restic(["prune"], url, pw, m, st.region, 30 * 60_000);
    if (p.code === 0) {
      await query("UPDATE backup_repos SET pruned_at = NOW() WHERE id = $1", [r.id]);
      await audit(SYSTEM, "backup.repository.pruned", { type: "backup_repo", id: r.id }, { folder: repoPrefix(scopeOf(r)) });
    } else await audit(SYSTEM, "backup.repository.prune_failed", { type: "backup_repo", id: r.id }, explainRestic(p.err || p.out));
  }
  const measured = await measureRepo(r, st, m);
  // Structure every day, and a different 1/30 of the stored data itself each day: all of it re-read within a month.
  const slice = (Math.floor(Date.now() / 86_400_000) % 30) + 1;
  const c = await restic(["check", "--read-data-subset", `${slice}/30`], url, pw, m, st.region, 60 * 60_000);
  const checkOk = c.code === 0;
  const why = checkOk ? null : explainRestic(`${c.err}\n${c.out}`);
  // A lock held by a backup that started meanwhile isn't a broken repository: try again later, record nothing as failed.
  if (why && /Another task held the repository/.test(why.reason)) {
    await query("UPDATE backup_repos SET check_detail = $2 WHERE id = $1", [r.id, `${why.reason} ${why.action}`]);
    return { stored: measured?.bytes ?? null, check: why.reason };
  }
  const detail = checkOk ? "Restic's check found no errors." : `${why!.reason} ${why!.action}\n${why!.lines}`;
  const s = await restic(["stats", "--mode", "raw-data", "--json", "--no-lock"], url, pw, m, st.region, 15 * 60_000);
  let stored: number | null = null;
  try {
    stored = s.code === 0 ? Number((JSON.parse(s.out) as { total_size?: number }).total_size ?? null) : null;
  } catch {
    stored = null;
  }
  await query("UPDATE backup_repos SET checked_at = NOW(), check_ok = $2, check_detail = $3, stored_bytes = COALESCE($4, stored_bytes), stats_at = NOW() WHERE id = $1",
    [r.id, checkOk, detail.slice(0, 1500), stored]);
  if (!checkOk) {
    await query("UPDATE recovery_packages SET integrity_ok = false, integrity_at = NOW(), integrity_detail = $2 WHERE repo_id = $1 AND deleted_at IS NULL", [r.id, `Repository check failed: ${why!.reason} ${why!.action}`.slice(0, 500)]);
    await audit(SYSTEM, "backup.repository.check_failed", { type: "backup_repo", id: r.id }, { reason: why!.reason, action: why!.action, lines: why!.lines.slice(0, 600) });
  }
  return { stored: measured?.bytes ?? stored, check: detail };
}

/** Storage use. Measured: the bytes S3 holds for the repositories (object sizes, what is billed). Estimated: the monthly
 *  storage price for those bytes (S3 Standard; requests and data transfer not included). */
export async function usage() {
  const rows = await query<{ s3: string | null; measured: number; unmeasured: number; restic: string | null; repos: number; logical: string | null; packages: number; oldest: string | null; errors: number }>(
    `SELECT (SELECT sum(s3_bytes) FROM backup_repos) AS s3, (SELECT count(*)::int FROM backup_repos WHERE s3_bytes IS NOT NULL) AS measured,
       (SELECT count(*)::int FROM backup_repos WHERE initialized_at IS NOT NULL AND s3_bytes IS NULL) AS unmeasured,
       (SELECT sum(stored_bytes) FROM backup_repos) AS restic, (SELECT count(*)::int FROM backup_repos WHERE initialized_at IS NOT NULL) AS repos,
       (SELECT sum(bytes) FROM recovery_packages WHERE repo_id IS NOT NULL AND deleted_at IS NULL) AS logical,
       (SELECT count(*)::int FROM recovery_packages WHERE repo_id IS NOT NULL AND deleted_at IS NULL) AS packages,
       (SELECT min(measured_at) FROM backup_repos WHERE s3_bytes IS NOT NULL) AS oldest,
       (SELECT count(*)::int FROM backup_repos WHERE measure_error IS NOT NULL) AS errors`);
  const u = rows[0]!;
  const s3Bytes = Number(u.s3 ?? 0);
  return {
    s3Bytes, measuredRepositories: u.measured, unmeasuredRepositories: u.unmeasured, measureErrors: u.errors, oldestMeasurement: u.oldest,
    resticBytes: u.restic != null ? Number(u.restic) : null, logicalBytes: Number(u.logical ?? 0), repositories: u.repos, backups: u.packages, priceGbMonth: PRICE_GB_MONTH,
    estimatedMonthlyCost: Math.round((s3Bytes / 1024 ** 3) * PRICE_GB_MONTH * 100) / 100,
    // kept for older pages
    storedBytes: s3Bytes, monthlyCost: Math.round((s3Bytes / 1024 ** 3) * PRICE_GB_MONTH * 100) / 100,
  };
}
