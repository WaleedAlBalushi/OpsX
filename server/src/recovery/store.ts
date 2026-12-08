import { createHash, randomBytes } from "node:crypto";
import { createReadStream, createWriteStream, promises as fs } from "node:fs";
import { join, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { Transform, type Readable } from "node:stream";
import { one, query } from "../db";
import { proofPublicKey } from "../security/proof-signing";

// Recovery package store on OpsX's own volume (ADR-0016, kind "opsx"): the agent PUTs finished, encrypted parts with a
// one-job token; OpsX keeps them under <dir>/<package>/<name>. Only ciphertext and the plaintext index arrive here.
// Labelled "not off-site": it lives with OpsX, so it is no disaster-recovery location for OpsX itself.

export const STORE_DIR = process.env.OPSX_RECOVERY_DIR || "/var/lib/opsx/recovery";
const PACKAGE = /^opsx-recovery-[A-Za-z0-9._-]{1,150}$/;
// Every file a package may hold; anything else is refused before a byte is written.
// A lab package without encryption has manifest.json, APPLICATION.md and parts without .age.
const FILE = /^(PACKAGE\.json(\.sig)?|manifest\.(age|json)|APPLICATION\.md(\.age)?|README-RESTORE\.md|restore\/(opsx-restore|opsx-signing-key\.pem)|parts\/[a-z0-9][a-z0-9._-]{0,60}\/[A-Za-z0-9._-]{1,120}\.[0-9]{4}(\.age)?)$/;

export const isPackageName = (n: string) => PACKAGE.test(n);
export const isPackageFile = (n: string) => FILE.test(n) && !n.split("/").includes("..");

export function packagePath(pkg: string, name?: string): string {
  if (!isPackageName(pkg)) throw new Error("Not a package name.");
  if (name !== undefined && !isPackageFile(name)) throw new Error("Not a package file name.");
  const root = resolve(STORE_DIR, pkg);
  const p = name === undefined ? root : resolve(root, name);
  if (!p.startsWith(resolve(STORE_DIR) + "/")) throw new Error("Outside the store.");
  return p;
}

/** A random token for the agent (shown to it once, in the signed plan) and the hash OpsX keeps. */
export function newToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString("base64url");
  return { token, hash: hashToken(token) };
}
export const hashToken = (t: string) => createHash("sha256").update(`opsx-recovery-token:${t}`).digest("hex");

/** Stream a request body into the store; refuses above maxBytes and when the SHA-256 the agent sent doesn't match. */
export async function receive(body: Readable, pkg: string, name: string, maxBytes: number, expectSha: string | null): Promise<{ bytes: number; sha256: string }> {
  const dst = packagePath(pkg, name);
  await fs.mkdir(join(dst, ".."), { recursive: true, mode: 0o700 });
  const tmp = `${dst}.upload-${randomBytes(4).toString("hex")}`;
  const h = createHash("sha256");
  let n = 0;
  const meter = new Transform({
    transform(chunk: Buffer, _e, cb) {
      n += chunk.length;
      if (n > maxBytes) return cb(new Error(`more than ${maxBytes} bytes`));
      h.update(chunk);
      cb(null, chunk);
    },
  });
  try {
    await pipeline(body, meter, createWriteStream(tmp, { mode: 0o600 }));
    const sha = h.digest("hex");
    if (expectSha && sha !== expectSha) throw new Error("the SHA-256 doesn't match what the agent sent (damaged on the way)");
    await fs.rename(tmp, dst);
    return { bytes: n, sha256: sha };
  } catch (e) {
    await fs.rm(tmp, { force: true });
    throw e;
  }
}

export const readStream = (pkg: string, name: string) => createReadStream(packagePath(pkg, name));

export async function fileHash(path: string): Promise<{ bytes: number; sha256: string }> {
  const h = createHash("sha256");
  let n = 0;
  for await (const chunk of createReadStream(path)) {
    n += (chunk as Buffer).length;
    h.update(chunk as Buffer);
  }
  return { bytes: n, sha256: h.digest("hex") };
}

/** L1 integrity: every file of the index present with its size and SHA-256. No key needed. */
export async function checkIntegrity(pkg: string, index: { files?: Array<{ name: string; bytes: number; sha256: string }> }): Promise<{ ok: boolean; detail: string }> {
  const bad: string[] = [];
  for (const f of index.files ?? []) {
    try {
      const got = await fileHash(packagePath(pkg, f.name));
      if (got.bytes !== f.bytes || got.sha256 !== f.sha256) bad.push(`${f.name}: changed`);
    } catch {
      bad.push(`${f.name}: missing`);
    }
  }
  return { ok: bad.length === 0, detail: bad.length ? bad.slice(0, 10).join("; ") : `${index.files?.length ?? 0} files match` };
}

export async function removePackage(pkg: string): Promise<void> {
  await fs.rm(packagePath(pkg), { recursive: true, force: true });
}

export async function storeUsage(): Promise<number> {
  let total = 0;
  const walk = async (d: string): Promise<void> => {
    for (const e of await fs.readdir(d, { withFileTypes: true }).catch(() => [])) {
      const p = join(d, e.name);
      if (e.isDirectory()) await walk(p);
      else total += (await fs.stat(p).catch(() => ({ size: 0 }))).size;
    }
  };
  await walk(STORE_DIR);
  return total;
}

/** OpsX's public signing key as the agent's recovery.conf wants it (base64 of the SPKI DER). */
export const signingKeySpki = () => proofPublicKey().pem.replace(/-----[^-]+-----|\s/g, "");

/** The folder on each server where "Keep on the server" packages go: the agent always allows it, root-only. */
export const SERVER_FOLDER = "/var/lib/opsx-recover/exports";
/** The address agents upload to (opsxctl sets OPSX_AGENT_URL on AWS: the private address, upload-only port), or null. */
export const agentUploadUrl = (): string | null => {
  const u = (process.env.OPSX_AGENT_URL ?? "").trim().replace(/\/+$/, "");
  return /^https?:\/\/[A-Za-z0-9.\-:[\]]+$/.test(u) ? u : null;
};

/** The two stores a simple export uses, made by OpsX itself: each server's own disk, and OpsX's volume when it has an upload address. */
export async function ensureBuiltinStores(): Promise<void> {
  await query("INSERT INTO recovery_stores (name, kind, folder, builtin) VALUES ('On the server', 'folder', $1, 'server') ON CONFLICT DO NOTHING", [SERVER_FOLDER]);
  // The backup bucket (ADR-0016 amendment 4), once OpsX has one.
  const b = await one<{ bucket: string }>("SELECT bucket FROM backup_storage");
  if (b) {
    await query("INSERT INTO recovery_stores (name, kind, builtin) VALUES ($1, 's3', 's3') ON CONFLICT DO NOTHING", [`S3 (${b.bucket})`]);
    await query("UPDATE recovery_stores SET name = $1 WHERE builtin = 's3' AND name <> $1", [`S3 (${b.bucket})`]);
  }
  const url = agentUploadUrl();
  if (!url) return;
  await query("INSERT INTO recovery_stores (name, kind, agent_url, builtin) VALUES ('OpsX (temporary)', 'opsx', $1, 'opsx') ON CONFLICT DO NOTHING", [url]);
  await query("UPDATE recovery_stores SET agent_url = $1 WHERE builtin = 'opsx' AND agent_url <> $1", [url]);
}

/** The stores every agent may send to (recovery.conf STORES), for install commands. */
export async function storeSpecs(): Promise<string[]> {
  await ensureBuiltinStores();
  const rows = await query<{ kind: string; agent_url: string | null; folder: string | null }>("SELECT kind, agent_url, folder FROM recovery_stores WHERE kind <> 's3' ORDER BY created_at");
  const b = await one<{ bucket: string }>("SELECT bucket FROM backup_storage");
  return [...rows.map((r) => (r.kind === "opsx" ? r.agent_url!.replace(/\/+$/, "") : `folder:${r.folder}`)), ...(b ? [`s3:${b.bucket}`] : [])];
}
