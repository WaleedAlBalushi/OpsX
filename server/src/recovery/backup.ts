import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { PutObjectCommand } from "@aws-sdk/client-s3";
import { audit } from "../audit";
import { one, query } from "../db";
import { open, seal } from "../security/secretbox";
import { assume, repoPrefix, repoUrl, restic, resticStream, RESTIC_SHA256, RESTIC_VERSION, s3Client, sessionPolicy, type Creds, type Scope, type Storage } from "./s3";
import { BUNZIP } from "./storage-test";

// Backups in S3 (ADR-0016 amendment 4): one Restic repository per application. OpsX makes it (maintainer role), keeps its
// password sealed and escrows it in the bucket for the recovery keys (escrow/<customer>/<server>/<app>.age), hands the
// agent a one-hour writer session for one backup, and does the upkeep itself: statistics, checks, forget and prune.
// Backup data never passes through OpsX; reads for verification and downloads come from S3 on request.

const SYSTEM = { system: "backup" } as const;
export const NO_CUSTOMER = "00000000-0000-0000-0000-000000000000";
/** S3 Standard, first 50 TB per month (eu-north-1 and us-east-1; check AWS's price page for another Region). */
export const PRICE_GB_MONTH = 0.023;

export interface RepoRow {
  id: string; server_id: string; app_key: string; customer_id: string; app_slug: string; bucket: string; region: string; password_sealed: string;
  escrow_keys: string[]; escrowed_at: Date | null; initialized_at: Date | null; stored_bytes: string | null; stats_at: Date | null;
  checked_at: Date | null; check_ok: boolean | null; check_detail: string | null; forgotten_at: Date | null; pruned_at: Date | null;
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "app";
/** A stable folder name for an application key ("splunk:/opt/splunk" → "splunk-opt-splunk-1a2b3c4d"). */
export const appSlug = (key: string) => `${slug(key).slice(0, 50)}-${createHash("sha256").update(key).digest("hex").slice(0, 8)}`;
export const scopeOf = (r: RepoRow): Scope => ({ customer: r.customer_id, server: r.server_id, app: r.app_slug });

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

/** Makes the repository (once) and keeps its escrowed password current with the recovery keys. */
export async function ensureRepo(r: RepoRow, st: Storage): Promise<void> {
  const password = open(r.password_sealed);
  const m = await assume(st, "Maintainer", null, null);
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
  await s3(st, m).send(new PutObjectCommand({ Bucket: st.bucket, Key: `escrow/${r.customer_id}/${r.server_id}/${r.app_slug}.age`, Body: body }));
  await query("UPDATE backup_repos SET escrow_keys = $2, escrowed_at = NOW() WHERE id = $1", [r.id, keys]);
  await audit(SYSTEM, "backup.password.escrowed", { type: "backup_repo", id: r.id }, { keys: keys.map((k) => k.slice(0, 16)), object: `escrow/${r.customer_id}/${r.server_id}/${r.app_slug}.age` });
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

async function readerOf(r: RepoRow, st: Storage): Promise<Creds> {
  const sc = scopeOf(r);
  return assume(st, "Reader", { customer: sc.customer, server: sc.server }, sessionPolicy(st, "Reader", sc));
}

/** Forgets every snapshot of one backup (by its job tag); the data goes at the next prune. Maintainer only. */
export async function forgetBackup(repoId: string, jobId: string): Promise<number> {
  const st = await backupStorage();
  const r = await repoOf(repoId);
  if (!st || !r) throw new Error("The backup storage or the repository is gone.");
  const m = await assume(st, "Maintainer", null, null);
  const url = repoUrl(st, scopeOf(r));
  const pw = open(r.password_sealed);
  const list = await restic(["snapshots", "--json", "--no-lock", "--tag", `opsx-job=${jobId}`], url, pw, m, st.region);
  if (list.code !== 0) throw new Error(`Restic couldn't list the backup: ${list.err.trim().slice(-300)}`);
  const ids = (JSON.parse(list.out || "[]") as Array<{ id: string }>).map((x) => x.id);
  if (ids.length) {
    await restic(["unlock"], url, pw, m, st.region); // only stale locks; a live backup's stays and forget waits for it
    const f = await restic(["forget", ...ids], url, pw, m, st.region);
    if (f.code !== 0) throw new Error(`Restic couldn't forget the backup: ${f.err.trim().slice(-300)}`);
    await query("UPDATE backup_repos SET forgotten_at = NOW() WHERE id = $1", [r.id]);
  }
  return ids.length;
}

interface IndexFile { name: string; bytes: number; sha256: string; snapshot?: string }

/** Reads every file of a backup back from S3 with a retrieval (read-only) session and compares its SHA-256 with what the
 *  server recorded: proof the backup can be retrieved intact. The data goes through OpsX only to be hashed. */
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
  for (const f of files) {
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
  return { ok: files.length > 0, detail: files.length ? `${files.length} file(s), ${total} bytes read back from S3 with a retrieval session; every SHA-256 matches.` : "No file to read back." };
}

/** Checks a backup now and records the result (background; one at a time per backup). */
const VERIFYING = new Set<string>();
export function verifyInBackground(pkgId: string, by: string): boolean {
  if (VERIFYING.has(pkgId)) return false;
  VERIFYING.add(pkgId);
  void (async () => {
    const r = await verifyBackup(pkgId).catch((e: unknown) => ({ ok: false, detail: e instanceof Error ? e.message : String(e) }));
    await query("UPDATE recovery_packages SET integrity_at = NOW(), integrity_ok = $2, integrity_detail = $3 WHERE id = $1", [pkgId, r.ok, r.detail.slice(0, 500)]);
    await audit(SYSTEM, r.ok ? "backup.verified" : "backup.verify_failed", { type: "recovery_package", id: pkgId }, { detail: r.detail.slice(0, 300), by });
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
  return { file: f, proc: resticStream(["dump", "--no-lock", f.snapshot!, `/${f.name.replace(/\//g, "__")}`], repoUrl(st, scopeOf(r)), open(r.password_sealed), c, st.region) };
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
      ...files.map((f) => `echo ${sh(`${f.sha256}  ${f.file}`)} | sha256sum -c --status - 2>/dev/null || ./restic restore --no-lock --no-cache ${f.snapshot} --target .`),
      `printf '%s\\n' ${files.map((f) => sh(`${f.sha256}  ${f.file}`)).join(" ")} | sha256sum -c - && echo "Done: the files are in $PWD (see APPLICATION.md)."`,
    ]
    : [
      `# OpsX: retrieve ${p.name} straight from S3 (PowerShell; session valid until ${c.expiration?.toISOString() ?? "one hour"}). Run it again to finish an interrupted one.`,
      `$ErrorActionPreference = "Stop"; $D = ${ps(p.name)}; New-Item -ItemType Directory -Force $D | Out-Null; Set-Location $D`,
      `if (-not (Test-Path restic.exe)) { Invoke-WebRequest -UseBasicParsing -Uri ${ps(`${base}windows_amd64.zip`)} -OutFile restic.zip; if ((Get-FileHash restic.zip -Algorithm SHA256).Hash.ToLower() -ne ${ps(RESTIC_SHA256.windows_amd64)}) { throw "The Restic download doesn't match its SHA-256." }; Expand-Archive restic.zip -DestinationPath rz -Force; Move-Item (Get-ChildItem rz -Filter *.exe -Recurse | Select-Object -First 1).FullName restic.exe; Remove-Item -Recurse rz, restic.zip }`,
      ...env.map(([k, v]) => `$env:${k} = ${ps(v)}`),
      ...files.map((f) => `if (-not ((Test-Path ${ps(f.file)}) -and (Get-FileHash ${ps(f.file)} -Algorithm SHA256).Hash.ToLower() -eq ${ps(f.sha256)})) { .\\restic.exe restore --no-lock --no-cache ${f.snapshot} --target . }`),
      ...files.map((f) => `if ((Get-FileHash ${ps(f.file)} -Algorithm SHA256).Hash.ToLower() -ne ${ps(f.sha256)}) { throw ${ps(`${f.file} doesn't match its SHA-256`)} }`),
      `Write-Host "Done: the files are in $PWD (see APPLICATION.md)."`,
    ];
  return lines.join("\n");
}

/** Upkeep, one repository per call (the worker calls it): statistics and a structure check daily, a prune after a forget. */
export async function maintainOne(): Promise<void> {
  const st = await backupStorage();
  if (!st) return;
  const r = await one<RepoRow>(
    `SELECT * FROM backup_repos WHERE initialized_at IS NOT NULL AND bucket = $1 AND (stats_at IS NULL OR stats_at < NOW() - INTERVAL '24 hours'
       OR (forgotten_at IS NOT NULL AND (pruned_at IS NULL OR pruned_at < forgotten_at) AND forgotten_at < NOW() - INTERVAL '10 minutes'))
     ORDER BY stats_at NULLS FIRST LIMIT 1`, [st.bucket]);
  if (r) await maintainRepo(r, st);
}

/** Prune (when something was forgotten), check and statistics for one repository, now. */
export async function maintainRepo(r: RepoRow, st: Storage): Promise<{ stored: number | null; check: string }> {
  const m = await assume(st, "Maintainer", null, null);
  const url = repoUrl(st, scopeOf(r));
  const pw = open(r.password_sealed);
  await restic(["unlock"], url, pw, m, st.region); // only stale locks (a killed backup's); live ones stay
  if (r.forgotten_at && (!r.pruned_at || r.pruned_at < r.forgotten_at)) {
    const p = await restic(["prune"], url, pw, m, st.region, 30 * 60_000);
    if (p.code === 0) {
      await query("UPDATE backup_repos SET pruned_at = NOW() WHERE id = $1", [r.id]);
      await audit(SYSTEM, "backup.repository.pruned", { type: "backup_repo", id: r.id }, { folder: repoPrefix(scopeOf(r)) });
    }
  }
  const c = await restic(["check"], url, pw, m, st.region, 30 * 60_000);
  const checkOk = c.code === 0;
  const detail = checkOk ? "Restic's check found no errors." : c.err.trim().slice(-400) || c.out.trim().slice(-400);
  const s = await restic(["stats", "--mode", "raw-data", "--json", "--no-lock"], url, pw, m, st.region);
  let stored: number | null = null;
  try {
    stored = s.code === 0 ? Number((JSON.parse(s.out) as { total_size?: number }).total_size ?? null) : null;
  } catch {
    stored = null;
  }
  await query("UPDATE backup_repos SET checked_at = NOW(), check_ok = $2, check_detail = $3, stored_bytes = COALESCE($4, stored_bytes), stats_at = NOW() WHERE id = $1",
    [r.id, checkOk, detail, stored]);
  if (!checkOk) {
    await query("UPDATE recovery_packages SET integrity_ok = false, integrity_at = NOW(), integrity_detail = $2 WHERE repo_id = $1 AND deleted_at IS NULL", [r.id, `Repository check failed: ${detail}`.slice(0, 500)]);
    await audit(SYSTEM, "backup.repository.check_failed", { type: "backup_repo", id: r.id }, { detail: detail.slice(0, 300) });
  }
  return { stored, check: detail };
}

/** Storage use and a monthly cost estimate (stored bytes as Restic counts them, after compression and deduplication). */
export async function usage() {
  const rows = await query<{ stored: string | null; repos: number; logical: string | null; packages: number }>(
    `SELECT (SELECT sum(stored_bytes) FROM backup_repos) AS stored, (SELECT count(*)::int FROM backup_repos WHERE initialized_at IS NOT NULL) AS repos,
       (SELECT sum(bytes) FROM recovery_packages WHERE repo_id IS NOT NULL AND deleted_at IS NULL) AS logical,
       (SELECT count(*)::int FROM recovery_packages WHERE repo_id IS NOT NULL AND deleted_at IS NULL) AS packages`);
  const u = rows[0]!;
  const stored = Number(u.stored ?? 0);
  return { storedBytes: stored, logicalBytes: Number(u.logical ?? 0), repositories: u.repos, backups: u.packages, priceGbMonth: PRICE_GB_MONTH,
    monthlyCost: Math.round((stored / 1024 ** 3) * PRICE_GB_MONTH * 100) / 100 };
}
