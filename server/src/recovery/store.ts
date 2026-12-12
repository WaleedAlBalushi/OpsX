import { createHash } from "node:crypto";
import { createReadStream, promises as fs } from "node:fs";
import { resolve } from "node:path";
import { one, query } from "../db";
import { proofPublicKey } from "../security/proof-signing";

// Stores (ADR-0016). Backups go to S3 (amendment 4): OpsX makes that store itself (builtin 's3') and tells every agent
// the one bucket it may send to. Packages made before S3 may still sit in OpsX's own volume (kind "opsx"): they stay
// listed, downloadable and checked until they expire or are deleted; nothing new is written there.

export const STORE_DIR = process.env.OPSX_RECOVERY_DIR || "/var/lib/opsx/recovery";
const PACKAGE = /^opsx-recovery-[A-Za-z0-9._-]{1,150}$/;
// Every file an older package may hold.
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

export async function fileHash(path: string): Promise<{ bytes: number; sha256: string }> {
  const h = createHash("sha256");
  let n = 0;
  for await (const chunk of createReadStream(path)) {
    n += (chunk as Buffer).length;
    h.update(chunk as Buffer);
  }
  return { bytes: n, sha256: h.digest("hex") };
}

/** An older package in OpsX's volume: every file of its index present with its size and SHA-256. */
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

/** OpsX's public signing key as the agent's recovery.conf wants it (base64 of the SPKI DER). */
export const signingKeySpki = () => proofPublicKey().pem.replace(/-----[^-]+-----|\s/g, "");

/** The S3 store of the backup bucket, made by OpsX itself (one row, builtin 's3', renamed when the bucket changes). */
export async function ensureS3Store(bucket: string): Promise<{ id: string; name: string } | null> {
  await query("INSERT INTO recovery_stores (name, kind, builtin) VALUES ($1, 's3', 's3') ON CONFLICT DO NOTHING", [`S3 (${bucket})`]);
  await query("UPDATE recovery_stores SET name = $1 WHERE builtin = 's3' AND name <> $1", [`S3 (${bucket})`]);
  return one<{ id: string; name: string }>("SELECT id, name FROM recovery_stores WHERE builtin = 's3'");
}

/** Where every agent may send backups (recovery.conf STORES): the backup bucket, once OpsX has one. */
export async function storeSpecs(): Promise<string[]> {
  const b = await one<{ bucket: string }>("SELECT bucket FROM backup_storage");
  return b ? [`s3:${b.bucket}`] : [];
}
