// Export to S3 (ADR-0026 amendment 2): saved backups prepared as ordinary files under exports/<date>-<id>/ in the backup
// bucket, for a move OpsX doesn't perform. The worker reads each item's newest usable backup (or the one as of a time)
// with a read-only session, streams it through gzip (folders) and age (encrypted to the recovery keys) straight into an S3
// multipart upload, then reads the object back and compares its SHA-256. Nothing is stored on OpsX's disk; memory holds
// one part (64 MiB+). The Restic repositories are only read. Sessions are renewed while a long item runs (Restic gets them
// from a local endpoint, like the agent's). An interrupted export continues at its first unfinished item. Exports expire
// (OpsX deletes them; the bucket's lifecycle rule is the backstop) and are never made automatically.

import { spawn } from "node:child_process";
import { createHash, createHmac, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGzip } from "node:zlib";
import {
  AbortMultipartUploadCommand, CompleteMultipartUploadCommand, CreateMultipartUploadCommand, DeleteObjectsCommand, GetObjectCommand, ListObjectsV2Command, PutObjectCommand,
  UploadPartCommand, type S3Client,
} from "@aws-sdk/client-s3";
import { audit } from "../audit";
import { one, query } from "../db";
import { agentOf } from "./channel";
import { backupStorage, readerOf, repoOf, repoPassword, scopeOf, type RepoRow } from "./backup";
import { expandSelection, groupOf, type Selection } from "./policies";
import { scopeServers } from "./policy-run";
import { assume, repoUrl, RESTIC, s3Client, type Creds, type Storage } from "./s3";
import { CATEGORIES, categoryOf, groupLabel } from "./workspace";

const SYSTEM = { system: "export" } as const;

export interface IndexFile { name: string; bytes: number; sha256: string | null; snapshot?: string; kind?: string; files?: number; paths?: string[] }
interface PkgRow {
  id: string; name: string; repo_id: string; created_at: string; state: string; integrity_ok: boolean | null; index: { files?: IndexFile[] };
  components: Array<{ completeness?: { checks?: Array<{ name: string; ok: boolean; detail: string }> } }>;
}
export interface Picked {
  serverId: string | null; server: string; group: string; groupName: string; key: string; name: string; category: string; pkg: PkgRow; missing: string[];
}
export interface NotSaved { server: string; item: string; why: string }

// ---- Which backup of each selected item (shared with Retrieve) ---------------------------------------------------------

/** The newest usable backup of every selected item (complete and checked first, else the newest), or the newest at or
 *  before `asOf`; what has none, or may not be read by this role, is named with the reason. */
export async function pickPackages(sel: Selection, who: { customers: ReadonlySet<string> | null; role: string }, asOf: Date | null): Promise<{ items: Picked[]; notSaved: NotSaved[] }> {
  const servers = await scopeServers(who.customers);
  const x = expandSelection(sel, servers);
  const customers = new Map((await query<{ id: string; name: string }>("SELECT id, name FROM customers")).map((c) => [c.id, c.name]));
  const wanted = [...x.targets.map((t) => {
    const s = servers.find((v) => v.id === t.serverId)!;
    const g = s.group ?? groupOf(s);
    return { serverId: t.serverId as string | null, server: t.serverName, group: g, key: t.key, name: t.name };
  }), ...(x.opsx && !who.customers ? [{ serverId: null, server: "OpsX", group: "internal", key: "opsx:self", name: "OpsX itself" }] : [])];
  const items: Picked[] = [];
  const notSaved: NotSaved[] = x.skipped.map((s) => ({ server: s.serverName, item: s.key ?? "everything on it", why: s.why }));
  for (const w of wanted.slice(0, 500)) {
    const p = await one<PkgRow>(
      `SELECT id, name, repo_id, created_at, state, integrity_ok, index, components FROM recovery_packages
       WHERE server_id IS NOT DISTINCT FROM $1 AND target_key = $2 AND deleted_at IS NULL AND repo_id IS NOT NULL AND ($3::timestamptz IS NULL OR created_at <= $3)
       ORDER BY (state = 'complete' AND integrity_ok IS TRUE) DESC, created_at DESC LIMIT 1`, [w.serverId, w.key, asOf]);
    if (!p) { notSaved.push({ server: w.server, item: w.name, why: asOf ? `no backup at or before ${asOf.toISOString()}` : "not saved yet" }); continue; }
    if (w.serverId) {
      const a = await agentOf(w.serverId);
      if (a && !a.downloadRoles.includes(who.role)) { notSaved.push({ server: w.server, item: w.name, why: "your role may not read this server's backups" }); continue; }
    }
    const missing = p.components.flatMap((c) => (c.completeness?.checks ?? []).filter((k) => !k.ok).map((k) => `${k.name}: ${k.detail}`));
    items.push({ serverId: w.serverId, server: w.server, group: w.group, groupName: groupLabel(w.group, customers), key: w.key, name: w.name,
      category: w.key === "opsx:self" ? "applications" : categoryOf(w.key, w.key.split(":")[0] ?? ""), pkg: p, missing });
  }
  // Secrets inside what is selected that its backups left out (splunk.secret, keys…): named, so neither an export nor a
  // retrieval ever looks more complete than it is.
  for (const sid of new Set(items.map((i) => i.serverId).filter((x): x is string => !!x))) {
    const mine = items.filter((i) => i.serverId === sid);
    const inv = (await one<{ inventory: { secrets?: Array<{ path: string; why?: string }> } | null }>("SELECT inventory FROM recovery_agents WHERE server_id = $1", [sid]))?.inventory;
    const kept = new Set((await query<{ p: string }>(
      "SELECT jsonb_array_elements_text(COALESCE(j.options->'secrets', '[]')) AS p FROM recovery_packages p JOIN recovery_jobs j ON j.id = p.job_id WHERE p.id = ANY($1::uuid[])",
      [mine.map((i) => i.pkg.id)])).map((r) => r.p));
    const roots = mine.flatMap((i) => (i.pkg.index.files ?? []).flatMap((f) => f.paths ?? []));
    for (const s of inv?.secrets ?? [])
      if (!kept.has(s.path) && roots.some((r) => s.path === r || s.path.startsWith(r.endsWith("/") ? r : `${r}/`)))
        notSaved.push({ server: mine[0]!.server, item: `secret ${s.path}`, why: `left out of its backups (included only when a SOC lead or admin includes secrets): ${s.why ?? "sensitive"}` });
  }
  return { items, notSaved };
}

export const usable = (p: { state: string; integrity_ok: boolean | null }) => p.state === "complete" && p.integrity_ok === true;

// ---- Layout (pure) ---------------------------------------------------------------------------------------------------

const part = (s: string) => s.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[-.]+|-+$/g, "").slice(0, 80) || "item";
const CAT = new Map(CATEGORIES.map(([id, label]) => [id as string, label]));

/** Each item's folder: <group>/<server>/<category>/<item>, unique within the export. */
export function layout(items: Array<{ groupName: string; server: string; category: string; name: string; key: string }>): string[] {
  const used = new Set<string>();
  return items.map((i) => {
    const base = i.key === "opsx:self" ? `${part(i.groupName)}/OpsX/OpsX-itself` : `${part(i.groupName)}/${part(i.server)}/${part(CAT.get(i.category) ?? i.category)}/${part(i.name)}`;
    let f = base;
    for (let n = 2; used.has(f); n++) f = `${base}-${n}`;
    used.add(f);
    return f;
  });
}

/** How one file of a backup is written out: folders as a gzip'd tar (paths, owners and permissions kept), a tar stream
 *  of an older agent gzip'd, dumps and documents as they are; everything encrypted with age. */
export function outputOf(f: IndexFile): { name: string; folder: boolean; gzip: boolean; args: string[] } {
  const folder = !f.sha256;
  if (folder) return { name: `${f.name}.tar.gz.age`, folder, gzip: true, args: ["dump", "--no-lock", "--archive", "tar", f.snapshot!, "/"] };
  const tar = f.name.endsWith(".tar");
  return { name: `${f.name.replace(/\//g, "__")}${tar ? ".gz" : ""}.age`, folder, gzip: tar, args: ["dump", "--no-lock", f.snapshot!, `/${f.name.replace(/\//g, "__")}`] };
}

/** Plain-text README at the top of every export: how to get the content back without OpsX. Holds nothing secret. */
export function exportReadme(name: string, bucket: string, prefix: string): string {
  return [`OpsX export ${name}`, "",
    "Everything here except this file and SHA256SUMS is encrypted with age (https://age-encryption.org) to your OpsX",
    "recovery keys. To use it without OpsX:", "",
    `  aws s3 sync s3://${bucket}/${prefix} ${name}/      # or download the objects any other way`,
    `  cd ${name} && sha256sum -c SHA256SUMS              # the encrypted files arrived intact`,
    "  find . -name '*.age' -exec sh -c 'age -d -i /path/to/recovery.key -o \"${1%.age}\" \"$1\" && rm \"$1\"' _ {} \\;",
    "  sha256sum -c CHECKSUMS.sha256                       # the decrypted content is exactly what was backed up", "",
    "Then read ENVIRONMENT.md: every server, item, backup date, what is incomplete or missing and why, and how to use",
    "each kind of file. Each server folder has SERVER.md (OS, packages, services, users, network, firewall); each item",
    "folder has APPLICATION.md. Folders are .tar.gz with their original paths, owners and permissions (tar -xpzf as root).", ""].join("\n");
}

/** plain*: the content as backed up (before gzip); file*: the file after decryption (a folder's .tar.gz); bytes/sha256: the
 *  encrypted object in S3; sourceSha256: what the server recorded at backup time (dumps and documents). */
export interface ExportedObject {
  key: string; path: string; kind: string; plainBytes: number; plainSha256: string; fileBytes: number; fileSha256: string; bytes: number; sha256: string; sourceSha256: string | null;
}
export interface ItemRecord {
  label: string; folder: string; server: string; group: string; key: string; backup: { id: string; name: string; at: string; complete: boolean; verified: boolean | null };
  missing: string[]; state: string; error: string | null; objects: ExportedObject[];
}

/** ENVIRONMENT.md of an export: plain facts from what OpsX recorded; nothing guessed. */
export function environmentDoc(name: string, at: string, asOf: string | null, items: ItemRecord[], notIncluded: NotSaved[], serverDocs: Map<string, string | null>): string {
  const L = [`# Export ${name}`, "", `Prepared ${at} from ${asOf ? `the newest backups at or before ${asOf}` : "the newest usable backups"}.`, ""];
  const bad = items.filter((i) => i.state !== "done" || !i.backup.complete || i.backup.verified !== true);
  L.push(bad.length || notIncluded.length ? `**Not everything selected is here complete: see "Incomplete" and "Not included" below.**` : "Every selected item is here, complete and checked.", "");
  const groups = [...new Set(items.map((i) => i.group))];
  for (const g of groups) {
    L.push(`## ${g}`, "");
    for (const s of [...new Set(items.filter((i) => i.group === g).map((i) => i.server))]) {
      const doc = serverDocs.get(`${g}|${s}`);
      L.push(`### ${s}`, "", doc ? `Server description: \`${doc}\`` : "No server description (its backups were made before agent 0.6.0).", "",
        "| Item | Folder | Backup | State | Files |", "|---|---|---|---|---|");
      for (const i of items.filter((x) => x.group === g && x.server === s))
        L.push(`| ${i.label.split(" · ").slice(1).join(" · ") || i.label} | \`${i.folder}\` | ${i.backup.at} | ${i.state !== "done" ? `not exported: ${i.error ?? "failed"}` : !i.backup.complete ? "incomplete (below)" : i.backup.verified ? "complete, checked" : "complete, not checked"} | ${i.objects.map((o) => o.path.split("/").pop()!.replace(/\.age$/, "")).join(", ")} |`);
      L.push("");
    }
  }
  const gaps = items.filter((i) => i.missing.length);
  if (gaps.length) L.push("## Incomplete", "", ...gaps.flatMap((i) => [`- ${i.label}:`, ...i.missing.map((m) => `  - ${m}`)]), "");
  if (notIncluded.length) L.push("## Not included", "", ...notIncluded.map((n) => `- ${n.server} · ${n.item}: ${n.why}`), "");
  L.push("## Using the files", "",
    "- `*.tar.gz`: a folder snapshot with its original paths, owners and permissions: `sudo tar -xpzf X.tar.gz -C /target` (or `-C /` on the new server).",
    "- `postgresql.*.dump`: `pg_restore` (custom format) into a server of the same or a newer major version; `postgresql.globals.sql` first (roles).",
    "- `*.sql` from MySQL/MariaDB: `mysql < file.sql`. Splunk's own PostgreSQL: `embedded-postgres` is a pg_dumpall script (`psql -f`).",
    "- `APPLICATION.md` (each item): versions, paths, dependencies, completeness, compatibility. `SERVER.md` (each server): what to rebuild.",
    "- `CHECKSUMS.sha256`: the SHA-256 of every decrypted file; `manifest.json`: everything above as data.", "");
  return L.join("\n");
}

// ---- S3: sessions, signing, upload -------------------------------------------------------------------------------------

/** A session narrowed to one export's folder (write, read back, or delete), from OpsX's maintainer role. */
export function exportPolicy(st: Storage, prefix: string, mode: "write" | "read" | "delete"): string {
  const b = `arn:aws:s3:::${st.bucket}`;
  const actions = { write: ["s3:GetObject", "s3:PutObject", "s3:AbortMultipartUpload"], read: ["s3:GetObject"], delete: ["s3:GetObject", "s3:DeleteObject", "s3:AbortMultipartUpload"] }[mode];
  return JSON.stringify({ Version: "2012-10-17", Statement: [
    { Effect: "Allow", Action: "s3:ListBucket", Resource: b, Condition: { StringLike: { "s3:prefix": [`${prefix}*`] } } },
    { Effect: "Allow", Action: actions, Resource: `${b}/${prefix}*` },
  ] });
}

/** Credentials that renew themselves well before they expire (one-hour role sessions; exports can run longer). */
class Session {
  private c: Creds | null = null;
  constructor(private readonly make: () => Promise<Creds>) {}
  async get(): Promise<Creds> {
    if (!this.c || (this.c.expiration && this.c.expiration.getTime() - Date.now() < 15 * 60_000)) this.c = await this.make();
    return this.c;
  }
}

/** An S3 client whose session renews itself (the SDK calls the provider again when the one it holds nears expiry). */
const s3ClientWith = (region: string, provider: () => Promise<Creds>): S3Client => s3Client(region, provider);

/** Restic's session from 127.0.0.1 only, with a random token (like the agent's): Restic asks again when it expires. */
async function credentialEndpoint(s: Session): Promise<{ env: Record<string, string>; close: () => void }> {
  const token = randomBytes(24).toString("hex");
  const srv = createServer((req, res) => {
    if (req.headers.authorization !== token) { res.statusCode = 403; res.end(); return; }
    s.get().then((c) => {
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ AccessKeyId: c.accessKeyId, SecretAccessKey: c.secretAccessKey, Token: c.sessionToken, Expiration: (c.expiration ?? new Date(Date.now() + 3_000_000)).toISOString() }));
    }, () => { res.statusCode = 500; res.end(); });
  });
  await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", resolve));
  const port = (srv.address() as AddressInfo).port;
  return { env: { AWS_CONTAINER_CREDENTIALS_FULL_URI: `http://127.0.0.1:${port}/creds`, AWS_CONTAINER_AUTHORIZATION_TOKEN: token }, close: () => srv.close() };
}

const MIB = 1024 * 1024;

/** Reads a stream into S3 in parts (bounded memory) and hashes what it sends; completes only when told the source ended
 *  well, else aborts (a half object is never left as if whole). */
async function upload(c: S3Client, bucket: string, key: string, src: AsyncIterable<Buffer>, partSize: number, stop: () => boolean) {
  const h = createHash("sha256");
  let bytes = 0;
  let buf: Buffer[] = [];
  let held = 0;
  let uploadId: string | null = null;
  const parts: Array<{ ETag: string; PartNumber: number }> = [];
  const send = async (body: Buffer) => {
    if (!uploadId) uploadId = (await c.send(new CreateMultipartUploadCommand({ Bucket: bucket, Key: key, ContentType: "application/octet-stream" }))).UploadId ?? null;
    if (!uploadId) throw new Error("S3 didn't start the upload.");
    const r = await c.send(new UploadPartCommand({ Bucket: bucket, Key: key, UploadId: uploadId, PartNumber: parts.length + 1, Body: body }));
    parts.push({ ETag: r.ETag ?? "", PartNumber: parts.length + 1 });
  };
  const abort = async () => {
    if (uploadId) await c.send(new AbortMultipartUploadCommand({ Bucket: bucket, Key: key, UploadId: uploadId })).catch(() => undefined);
  };
  try {
    for await (const chunk of src) {
      if (stop()) throw new Error("cancelled");
      h.update(chunk);
      bytes += chunk.length;
      buf.push(chunk);
      held += chunk.length;
      if (held >= partSize) {
        const all = Buffer.concat(buf);
        buf = [all.subarray(partSize)];
        held = buf[0]!.length;
        await send(all.subarray(0, partSize));
      }
    }
  } catch (e) {
    await abort();
    throw e;
  }
  return {
    bytes, sha256: h.digest("hex"), abort,
    commit: async () => {
      const rest = Buffer.concat(buf);
      if (!uploadId) {
        await c.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: rest, ContentType: "application/octet-stream" }));
        return;
      }
      if (rest.length) await send(rest);
      await c.send(new CompleteMultipartUploadCommand({ Bucket: bucket, Key: key, UploadId: uploadId, MultipartUpload: { Parts: parts } }));
    },
  };
}

/** Reads an object back from S3 and hashes it. */
async function readBack(c: S3Client, bucket: string, key: string): Promise<{ bytes: number; sha256: string }> {
  const o = await c.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
  const h = createHash("sha256");
  let bytes = 0;
  for await (const chunk of o.Body as Readable) { h.update(chunk as Buffer); bytes += (chunk as Buffer).length; }
  return { bytes, sha256: h.digest("hex") };
}

function ageProcess(keys: string[]) {
  return spawn("age", ["-e", ...keys.flatMap((k) => ["-r", k])], { stdio: ["pipe", "pipe", "pipe"], env: { PATH: "/usr/bin:/bin" } });
}
const exited = (p: ReturnType<typeof spawn>) => new Promise<number>((resolve) => p.on("close", (code) => resolve(code ?? 1)));

/** One encrypted object from a stream of plain bytes (a Restic dump, or a document made here); read back and checked. */
async function writeObject(o: { c: S3Client; bucket: string; key: string; keys: string[]; plain: Readable; gzip: boolean; partSize: number; stop: () => boolean;
  onBytes: (n: number) => void; source?: { proc: ReturnType<typeof spawn>; err: () => string } }) {
  const plainHash = createHash("sha256");
  let plainBytes = 0;
  const tap = new Transform({
    transform(chunk: Buffer, _e: BufferEncoding, cb: (err: Error | null, data?: Buffer) => void) { plainHash.update(chunk); plainBytes += chunk.length; o.onBytes(chunk.length); cb(null, chunk); },
  });
  // The file as it will be after decryption (the .tar.gz for a folder): its checksum goes to CHECKSUMS.sha256.
  const fileHash = createHash("sha256");
  let fileBytes = 0;
  const fileTap = new Transform({
    transform(chunk: Buffer, _e: BufferEncoding, cb: (err: Error | null, data?: Buffer) => void) { fileHash.update(chunk); fileBytes += chunk.length; cb(null, chunk); },
  });
  const age = ageProcess(o.keys);
  let ageErr = "";
  age.stderr!.on("data", (d: Buffer) => (ageErr += d.toString()));
  const ageDone = exited(age);
  const srcDone = o.source ? exited(o.source.proc) : Promise.resolve(0);
  const feeding = pipeline([o.plain, tap, ...(o.gzip ? [createGzip({ level: 3 })] : []), fileTap, age.stdin!]);
  const sending = upload(o.c, o.bucket, o.key, age.stdout as AsyncIterable<Buffer>, o.partSize, o.stop);
  let up: Awaited<typeof sending>;
  try {
    [, up] = await Promise.all([feeding, sending]);
    const [src, code] = await Promise.all([srcDone, ageDone]);
    if (src !== 0) throw new Error(`Restic couldn't read it: ${o.source!.err().trim().slice(-300) || `exit ${src}`}`);
    if (code !== 0) throw new Error(`age couldn't encrypt it: ${ageErr.trim().slice(-200)}`);
    await up.commit();
  } catch (e) {
    // Stop both programs; the upload then ends and is aborted, so no half object is ever completed.
    o.source?.proc.kill("SIGTERM");
    age.kill("SIGTERM");
    await (await sending.catch(() => null))?.abort();
    throw e;
  }
  const back = await readBack(o.c, o.bucket, o.key);
  if (back.bytes !== up.bytes || back.sha256 !== up.sha256) throw new Error(`${o.key}: read back ${back.bytes} bytes with another SHA-256 than was sent.`);
  return { plainBytes, plainSha256: plainHash.digest("hex"), fileBytes, fileSha256: fileHash.digest("hex"), bytes: up.bytes, sha256: up.sha256 };
}

// ---- Running an export (worker) ------------------------------------------------------------------------------------------

interface ExportRow { id: string; name: string; prefix: string; state: string; as_of: string | null; requested_at: string; not_included: NotSaved[]; attempt: number; bytes_done: string }
interface ItemRow { seq: number; server_id: string | null; target_key: string; label: string; folder: string; package_id: string; complete: boolean; state: string; objects: ExportedObject[]; error: string | null }

const RUNNING = new Set<string>();
const SERVER_DOCS = new Set(["SERVER.md", "server.json"]);

const recoveryKeys = async () => (await query<{ public_key: string }>("SELECT public_key FROM recovery_keys WHERE retired_at IS NULL ORDER BY public_key")).map((k) => k.public_key);

async function runExport(id: string): Promise<void> {
  const ex = await one<ExportRow>("SELECT id, name, prefix, state, as_of, requested_at, not_included, attempt, bytes_done FROM recovery_exports WHERE id = $1", [id]);
  if (!ex) return;
  const st = await backupStorage();
  const keys = await recoveryKeys();
  if (!st || !keys.length) {
    await query("UPDATE recovery_exports SET state = 'failed', error = $2, finished_at = NOW() WHERE id = $1", [id, !st ? "The backup storage isn't connected." : "No recovery key: the export couldn't be encrypted for you."]);
    return;
  }
  await query("UPDATE recovery_exports SET state = 'running', started_at = COALESCE(started_at, NOW()), heartbeat_at = NOW(), attempt = attempt + 1, error = NULL WHERE id = $1", [id]);
  // Progress counts what is finished; a retried item's earlier, aborted bytes don't count twice.
  let done = Number((await one<{ n: string }>(
    "SELECT COALESCE(SUM((o->>'plainBytes')::bigint), 0) AS n FROM recovery_export_items i, jsonb_array_elements(i.objects) o WHERE i.export_id = $1 AND i.state = 'done'", [id]))?.n ?? 0);
  let lastSave = 0;
  let stopped = false;
  let lastCheck = 0;
  const stop = () => {
    if (Date.now() - lastCheck > 10_000) {
      lastCheck = Date.now();
      void one<{ state: string }>("SELECT state FROM recovery_exports WHERE id = $1", [id]).then((r) => { if (r?.state !== "running") stopped = true; });
    }
    return stopped;
  };
  const beat = setInterval(() => void query("UPDATE recovery_exports SET heartbeat_at = NOW() WHERE id = $1 AND state = 'running'", [id]), 20_000);
  const writer = new Session(() => assume(st, "Maintainer", null, exportPolicy(st, ex.prefix, "write")));
  const c = s3ClientWith(st.region, () => writer.get());
  /** A document of the export, encrypted like the content. */
  const put = async (path: string, text: string): Promise<ExportedObject> => {
    const key = `${ex.prefix}${path}.age`;
    const r = await writeObject({ c, bucket: st.bucket, key, keys, plain: Readable.from([Buffer.from(text, "utf8")]), gzip: false, partSize: 64 * MIB, stop: () => false, onBytes: () => undefined });
    return { key, path: `${path}.age`, kind: "document", ...r, sourceSha256: null };
  };
  /** README.txt and SHA256SUMS: plain on purpose (they hold nothing secret and are needed before decrypting). */
  const putPlain = (path: string, text: string) =>
    c.send(new PutObjectCommand({ Bucket: st.bucket, Key: `${ex.prefix}${path}`, Body: text, ContentType: "text/plain; charset=utf-8" }));
  try {
    const items = await query<ItemRow>("SELECT seq, server_id, target_key, label, folder, package_id, complete, state, objects, error FROM recovery_export_items WHERE export_id = $1 ORDER BY seq", [id]);
    // The newest backup of each server carries the server description that goes to the server's folder.
    const pkgs = new Map<string, PkgRow>();
    for (const it of items) {
      const p = await one<PkgRow>("SELECT id, name, repo_id, created_at, state, integrity_ok, index, components FROM recovery_packages WHERE id = $1", [it.package_id]);
      if (p) pkgs.set(it.package_id, p);
    }
    const serverFolder = (it: ItemRow) => it.folder.split("/").slice(0, 2).join("/");
    const docSource = new Map<string, string>();
    for (const it of items) {
      const p = pkgs.get(it.package_id);
      if (!p || !(p.index.files ?? []).some((f) => f.name === "SERVER.md")) continue;
      const k = serverFolder(it);
      const cur = docSource.get(k);
      if (!cur || Date.parse(pkgs.get(cur)!.created_at) < Date.parse(p.created_at)) docSource.set(k, p.id);
    }
    for (const it of items) {
      if (stop()) break;
      if (it.state === "done") continue;
      const p = pkgs.get(it.package_id);
      await query("UPDATE recovery_export_items SET state = 'running', error = NULL WHERE export_id = $1 AND seq = $2", [id, it.seq]);
      try {
        if (!p) throw new Error("its backup was deleted after the export was requested");
        const repo = await repoOf(p.repo_id);
        if (!repo) throw new Error("its repository record is gone");
        const objects = await exportItem(ex, it, p, repo, st, c, keys, docSource.get(serverFolder(it)) === p.id ? serverFolder(it) : null, stop, (n) => {
          done += n;
          if (Date.now() - lastSave > 5000) {
            lastSave = Date.now();
            void query("UPDATE recovery_exports SET bytes_done = $2, progress = $3 WHERE id = $1", [id, done, JSON.stringify({ item: it.label, at: new Date().toISOString() })]);
          }
        });
        await query("UPDATE recovery_export_items SET state = 'done', objects = $3, finished_at = NOW() WHERE export_id = $1 AND seq = $2", [id, it.seq, JSON.stringify(objects)]);
      } catch (e) {
        if (stopped) break;
        await query("UPDATE recovery_export_items SET state = 'failed', error = $3 WHERE export_id = $1 AND seq = $2", [id, it.seq, (e as Error).message.slice(0, 500)]);
      }
    }
    if (stopped) {
      await query("UPDATE recovery_export_items SET state = 'pending' WHERE export_id = $1 AND state = 'running'", [id]);
      return;
    }
    // The documents at the top, written last so they describe what really is in S3.
    const final = await query<ItemRow & { pkg_name: string; created_at: string; pstate: string; integrity_ok: boolean | null; components: PkgRow["components"]; server_name: string | null }>(
      `SELECT i.*, p.name AS pkg_name, p.created_at, p.state AS pstate, p.integrity_ok, p.components FROM recovery_export_items i JOIN recovery_packages p ON p.id = i.package_id
       WHERE i.export_id = $1 ORDER BY i.seq`, [id]);
    const records: ItemRecord[] = final.map((i) => ({
      label: i.label, folder: i.folder, server: i.folder.split("/")[1] ?? "", group: i.folder.split("/")[0] ?? "", key: i.target_key,
      backup: { id: i.package_id, name: i.pkg_name, at: new Date(i.created_at).toISOString(), complete: i.pstate === "complete", verified: i.integrity_ok },
      missing: i.components.flatMap((cc) => (cc.completeness?.checks ?? []).filter((k) => !k.ok).map((k) => `${k.name}: ${k.detail}`)),
      state: i.state, error: i.error, objects: i.objects }));
    const serverDocs = new Map<string, string | null>();
    for (const r of records) {
      const doc = `${r.group}/${r.server}/SERVER.md`;
      if (!serverDocs.get(`${r.group}|${r.server}`)) serverDocs.set(`${r.group}|${r.server}`, records.some((x) => x.objects.some((o) => o.path === `${doc}.age`)) ? doc : null);
    }
    const at = new Date().toISOString();
    const all = records.flatMap((r) => r.objects);
    const env = await put("ENVIRONMENT.md", environmentDoc(ex.name, at, ex.as_of ? new Date(ex.as_of).toISOString() : null, records, ex.not_included, serverDocs));
    const manifest = await put("manifest.json", JSON.stringify({ format: "opsx-export/1", name: ex.name, preparedAt: at, asOf: ex.as_of, bucket: st.bucket, prefix: ex.prefix,
      encryption: "age, to the OpsX recovery keys", items: records, notIncluded: ex.not_included }, null, 1));
    const plainSums = [...all, env, manifest].map((o) => `${o.fileSha256}  ${o.path.replace(/\.age$/, "")}`).join("\n") + "\n";
    const checks = await put("CHECKSUMS.sha256", plainSums);
    const encSums = [...all, env, manifest, checks].map((o) => `${o.sha256}  ${o.path}`).join("\n") + "\n";
    await putPlain("SHA256SUMS", encSums);
    await putPlain("README.txt", exportReadme(ex.name, st.bucket, ex.prefix));
    const s3Bytes = [...all, env, manifest, checks].reduce((m, o) => m + o.bytes, 0) + Buffer.byteLength(encSums);
    const failed = records.filter((r) => r.state !== "done");
    await query("UPDATE recovery_exports SET state = $2, finished_at = NOW(), s3_bytes = $3, bytes_done = $4, error = $5, progress = '{}' WHERE id = $1 AND state = 'running'",
      [id, failed.length ? "failed" : "done", s3Bytes, done, failed.length ? `${failed.length} item(s) not exported: ${failed.slice(0, 3).map((f) => `${f.label}: ${f.error}`).join("; ")}`.slice(0, 900) : null]);
    await audit(SYSTEM, failed.length ? "recovery.export.failed" : "recovery.export.done", { type: "recovery_export", id }, { name: ex.name, items: records.length, failed: failed.length, s3Bytes });
  } catch (e) {
    await query("UPDATE recovery_export_items SET state = 'pending' WHERE export_id = $1 AND state = 'running'", [id]);
    await query("UPDATE recovery_exports SET state = 'interrupted', error = $2 WHERE id = $1 AND state = 'running'", [id, (e as Error).message.slice(0, 500)]);
  } finally {
    clearInterval(beat);
  }
}

async function exportItem(ex: ExportRow, it: ItemRow, p: PkgRow, repo: RepoRow, st: Storage, c: S3Client, keys: string[], serverDocsTo: string | null, stop: () => boolean,
  onBytes: (n: number) => void): Promise<ExportedObject[]> {
  const reader = new Session(() => readerOf(repo, st));
  const ep = await credentialEndpoint(reader);
  const env = { PATH: "/usr/local/bin:/usr/bin:/bin", HOME: "/tmp", RESTIC_REPOSITORY: repoUrl(st, scopeOf(repo)), RESTIC_PASSWORD: repoPassword(repo), AWS_DEFAULT_REGION: st.region, ...ep.env };
  const out: ExportedObject[] = [];
  try {
    for (const f of (p.index.files ?? []).filter((x) => x.snapshot)) {
      if (stop()) throw new Error("cancelled");
      const o = outputOf(f);
      const isServerDoc = SERVER_DOCS.has(f.name);
      if (isServerDoc && !serverDocsTo) continue; // another backup of this server carries the newer description
      const path = isServerDoc ? `${serverDocsTo}/${o.name}` : `${it.folder}/${o.name}`;
      const proc = spawn(RESTIC, [...o.args, "--no-cache"], { env, stdio: ["ignore", "pipe", "pipe"] });
      let err = "";
      proc.stderr!.on("data", (d: Buffer) => (err = (err + d.toString()).slice(-4000)));
      const partSize = Math.max(64 * MIB, Math.ceil((f.bytes * 1.05) / 9000));
      const r = await writeObject({ c, bucket: st.bucket, key: `${ex.prefix}${path}`, keys, plain: proc.stdout as Readable, gzip: o.gzip, partSize, stop, onBytes, source: { proc, err: () => err } });
      if (f.sha256 && r.plainSha256 !== f.sha256) throw new Error(`${f.name}: its content differs from what the server recorded (SHA-256); the backup may be damaged.`);
      out.push({ key: `${ex.prefix}${path}`, path, kind: o.folder ? "folder" : f.kind ?? "file", ...r, sourceSha256: f.sha256 });
    }
  } finally {
    ep.close();
  }
  return out;
}

/** Deletes an export's objects (maintainer session narrowed to its folder); the backups are never touched. */
export async function deleteExportObjects(st: Storage, prefix: string): Promise<number> {
  if (!/^exports\/[0-9]{4}-[0-9]{2}-[0-9]{2}-[a-f0-9]{8}\/$/.test(prefix)) throw new Error("Not an export folder.");
  const c = s3Client(st.region, await assume(st, "Maintainer", null, exportPolicy(st, prefix, "delete")));
  let n = 0;
  let token: string | undefined;
  do {
    const l = await c.send(new ListObjectsV2Command({ Bucket: st.bucket, Prefix: prefix, ContinuationToken: token, MaxKeys: 1000 }));
    const objs = (l.Contents ?? []).map((o) => ({ Key: o.Key! }));
    if (objs.length) {
      await c.send(new DeleteObjectsCommand({ Bucket: st.bucket, Delete: { Objects: objs, Quiet: true } }));
      n += objs.length;
    }
    token = l.IsTruncated ? l.NextContinuationToken : undefined;
  } while (token);
  return n;
}

/** The worker's part: interrupted exports continue (three attempts), expired ones are deleted, one export runs at a time. */
export async function exportTick(): Promise<void> {
  // Running without a heartbeat for two minutes, and not in this process: OpsX restarted mid-way.
  const lost = await query<{ id: string; attempt: number }>(
    "SELECT id, attempt FROM recovery_exports WHERE state = 'running' AND (heartbeat_at IS NULL OR heartbeat_at < NOW() - INTERVAL '2 minutes')");
  for (const l of lost.filter((x) => !RUNNING.has(x.id))) {
    await query("UPDATE recovery_export_items SET state = 'pending' WHERE export_id = $1 AND state = 'running'", [l.id]);
    await query("UPDATE recovery_exports SET state = $2, error = $3 WHERE id = $1", [l.id, l.attempt < 3 ? "queued" : "interrupted",
      l.attempt < 3 ? null : "Stopped three times (OpsX restarted); continue it when OpsX runs steadily"]);
  }
  await query("UPDATE recovery_exports SET state = 'queued' WHERE state = 'interrupted' AND attempt < 3 AND COALESCE(error, '') NOT LIKE 'Stopped three times%'");
  const st = await backupStorage();
  if (st) {
    for (const e of await query<{ id: string; prefix: string; name: string }>(
      "SELECT id, prefix, name FROM recovery_exports WHERE deleted_at IS NULL AND expires_at < NOW() AND state IN ('done', 'failed', 'cancelled', 'interrupted') LIMIT 5")) {
      const n = await deleteExportObjects(st, e.prefix).catch((err: unknown) => { console.error(`export ${e.id}: ${(err as Error).message}`); return -1; });
      if (n < 0) continue;
      await query("UPDATE recovery_exports SET state = 'expired', deleted_at = NOW() WHERE id = $1", [e.id]);
      await audit(SYSTEM, "recovery.export.expired", { type: "recovery_export", id: e.id }, { name: e.name, objects: n });
    }
  }
  if (RUNNING.size) return;
  const next = await one<{ id: string }>("SELECT id FROM recovery_exports WHERE state = 'queued' ORDER BY requested_at LIMIT 1");
  if (!next) return;
  RUNNING.add(next.id);
  void runExport(next.id).catch((e: unknown) => console.error(`export ${next.id}: ${(e as Error).message}`)).finally(() => RUNNING.delete(next.id));
}

// ---- Getting an export onto a machine ------------------------------------------------------------------------------------

const enc = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`);
const hmac = (k: Buffer | string, s: string) => createHmac("sha256", k).update(s).digest();

/** A presigned GET (SigV4, query auth) valid as long as the session behind it, an hour at most. */
export function presign(o: { bucket: string; region: string; key: string; creds: Creds; now?: Date; expiresIn?: number; base?: string; pathStyle?: boolean }): string {
  const now = o.now ?? new Date();
  const amz = now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const day = amz.slice(0, 8);
  const endpoint = (process.env.OPSX_S3_ENDPOINT ?? "").replace(/\/+$/, "");
  const pathStyle = o.pathStyle ?? (!!endpoint || o.bucket.includes("."));
  const base = o.base ?? (endpoint || (pathStyle ? `https://s3.${o.region}.amazonaws.com` : `https://${o.bucket}.s3.${o.region}.amazonaws.com`));
  const host = new URL(base).host;
  const path = `${pathStyle ? `/${o.bucket}` : ""}/${o.key.split("/").map(enc).join("/")}`;
  const scope = `${day}/${o.region}/s3/aws4_request`;
  const q: Array<[string, string]> = [["X-Amz-Algorithm", "AWS4-HMAC-SHA256"], ["X-Amz-Credential", `${o.creds.accessKeyId}/${scope}`], ["X-Amz-Date", amz],
    ["X-Amz-Expires", String(Math.min(o.expiresIn ?? 3600, 604800))], ...(o.creds.sessionToken ? [["X-Amz-Security-Token", o.creds.sessionToken] as [string, string]] : []), ["X-Amz-SignedHeaders", "host"]];
  const qs = q.sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${enc(k)}=${enc(v)}`).join("&");
  const canonical = ["GET", path, qs, `host:${host}\n`, "host", "UNSIGNED-PAYLOAD"].join("\n");
  const toSign = ["AWS4-HMAC-SHA256", amz, scope, createHash("sha256").update(canonical).digest("hex")].join("\n");
  const key = hmac(hmac(hmac(hmac(`AWS4${o.creds.secretAccessKey}`, day), o.region), "s3"), "aws4_request");
  return `${base}${path}?${qs}&X-Amz-Signature=${createHmac("sha256", key).update(toSign).digest("hex")}`;
}

const sh = (s: string) => `'${s.replace(/'/g, "'\\''")}'`;

/** A bash command (Linux, macOS, WSL) that downloads an export with links valid for an hour, checks every file, decrypts
 *  it with the recovery key and checks the content. Run again (with a new command) to continue: finished files stay. */
export function downloadScript(name: string, files: Array<{ path: string; sha256: string; url: string }>, until: Date | null): string {
  const L = [
    `# OpsX: download export ${name} (${files.length} files; links valid until ${until?.toISOString() ?? "one hour from now"}). Needs curl and age.`,
    `# Usage: OPSX_RECOVERY_KEY=/path/to/recovery.key bash this-file. Run a new command from OpsX to continue after the links expire.`,
    `set -eu; KEY="\${OPSX_RECOVERY_KEY:?set OPSX_RECOVERY_KEY to your recovery key file}"`,
    `command -v age >/dev/null || { echo "Install age first (apt install age, dnf install age, brew install age)."; exit 1; }`,
    `S() { if command -v sha256sum >/dev/null; then sha256sum "$@"; else shasum -a 256 "$@"; fi; }`,
    `D=${sh(name)}; mkdir -p "$D"; cd "$D"`,
    `get() { mkdir -p "$(dirname "$1")"; if [ -f "$1" ] && [ "$(S "$1" | cut -c1-64)" = "$2" ]; then return 0; fi`,
    `  [ -f "\${1%.age}" ] && [ "$1" != "\${1%.age}" ] && return 0`,
    `  curl -fsS --retry 3 -o "$1.part" "$3" || { echo "Couldn't download $1 (the links may have expired: make a new command in OpsX and run it here to continue)."; exit 2; }`,
    `  mv "$1.part" "$1"; }`,
  ];
  for (const f of files) L.push(`get ${sh(f.path)} ${f.sha256} ${sh(f.url)}`);
  L.push(
    `for f in $(awk '{print $2}' SHA256SUMS); do [ -f "$f" ] || [ -f "\${f%.age}" ] || { echo "missing: $f"; exit 1; }; done`,
    `grep -v -e '^$' SHA256SUMS | while read -r h f; do [ -f "$f" ] || continue; [ "$(S "$f" | cut -c1-64)" = "$h" ] || { echo "damaged download: $f"; exit 1; }; done`,
    `find . -name '*.age' -type f | while read -r f; do age -d -i "$KEY" -o "\${f%.age}" "$f" && rm "$f"; done`,
    `S --quiet -c CHECKSUMS.sha256 && echo "Done: every file decrypted and its content checked. Read $PWD/ENVIRONMENT.md first."`,
  );
  return L.join("\n");
}

/** Presigned links for every object of an export (a read session narrowed to it). */
export async function exportLinks(st: Storage, prefix: string): Promise<{ files: Array<{ path: string; sha256: string; url: string }>; until: Date | null }> {
  const creds = await assume(st, "Maintainer", null, exportPolicy(st, prefix, "read"));
  const c = s3Client(st.region, creds);
  const sums = await c.send(new GetObjectCommand({ Bucket: st.bucket, Key: `${prefix}SHA256SUMS` }));
  const text = await (sums.Body as { transformToString: () => Promise<string> }).transformToString();
  const files = text.split("\n").filter(Boolean).map((l) => { const [sha256, path] = [l.slice(0, 64), l.slice(66)]; return { path, sha256, url: presign({ bucket: st.bucket, region: st.region, key: `${prefix}${path}`, creds }) }; });
  files.push({ path: "SHA256SUMS", sha256: createHash("sha256").update(text).digest("hex"), url: presign({ bucket: st.bucket, region: st.region, key: `${prefix}SHA256SUMS`, creds }) });
  files.push({ path: "README.txt", sha256: "-", url: presign({ bucket: st.bucket, region: st.region, key: `${prefix}README.txt`, creds }) });
  return { files, until: creds.expiration ?? null };
}

/** S3 storage the exports occupy (extra to the backups). */
export async function exportBytes(): Promise<number> {
  return Number((await one<{ n: string }>("SELECT COALESCE(SUM(s3_bytes), 0) AS n FROM recovery_exports WHERE deleted_at IS NULL"))?.n ?? 0);
}

export const exportPrefix = (id: string, at = new Date()) => `exports/${at.toISOString().slice(0, 10)}-${id.replace(/-/g, "").slice(0, 8)}/`;
