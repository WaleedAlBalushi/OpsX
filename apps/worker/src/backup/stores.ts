import { join } from "node:path";
import { S3Client } from "@aws-sdk/client-s3";
import { LocalDiskStore, newSigningKey, S3Store, type ArtifactStore, type SigningKey } from "@opsx/backup";
import { parseKeyring, type Keyring } from "@opsx/crypto";
import type { Tx } from "@opsx/db";

// The backup worker's stores and keys. The artifact store is the OpsX host's disk (owner direction: local first, S3
// later); folder destinations live under the exports volume, which the owner can bind to any host folder
// (OPSX_EXPORT_DIR). Nothing here ever writes outside those two roots.

export const ARTIFACT_DIR = process.env.OPSX_ARTIFACT_DIR ?? "/var/lib/opsx/artifacts";
export const EXPORT_DIR = process.env.OPSX_EXPORT_DIR ?? "/var/lib/opsx/exports";

let ring: Keyring | null = null;
export function keyring(): Keyring {
  const spec = process.env.OPSX_MASTER_KEYS;
  if (!spec) throw new Error("OPSX_MASTER_KEYS is not set for the backup worker.");
  return (ring ??= parseKeyring(spec));
}

export const artifactStore = (): ArtifactStore => new LocalDiskStore(ARTIFACT_DIR);

export interface DestinationRow {
  id: string;
  name: string;
  kind: "folder" | "s3";
  config: { folder?: string; bucket?: string; prefix?: string; region?: string };
}

export function destinationStore(d: DestinationRow): ArtifactStore {
  if (d.kind === "folder") {
    const folder = d.config.folder ?? "";
    if (!/^[A-Za-z0-9._-]{1,80}$/.test(folder))
      throw new Error("A folder destination is one folder name under the exports volume.");
    return new LocalDiskStore(join(EXPORT_DIR, folder));
  }
  if (!d.config.bucket || !d.config.region) throw new Error("An S3 destination needs a bucket and a Region.");
  // OpsX's own AWS identity (the SDK default chain): the bucket's policy must allow it to write.
  return new S3Store(new S3Client({ region: d.config.region }), d.config.bucket, d.config.prefix ?? "");
}

/** The organization's current signing key, created on first use. */
export async function signingKey(tx: Tx): Promise<SigningKey> {
  const k = await tx.one<{ kid: string; public_key: string; private_key_sealed: string }>(
    "SELECT kid, public_key, private_key_sealed FROM signing_keys WHERE org_id = opsx_org() AND retired_at IS NULL",
  );
  if (k) return { kid: k.kid, publicKeyPem: k.public_key, privateKeySealed: k.private_key_sealed };
  const n = newSigningKey(keyring());
  await tx.query(
    "INSERT INTO signing_keys (kid, org_id, public_key, private_key_sealed) VALUES ($1, opsx_org(), $2, $3) ON CONFLICT DO NOTHING",
    [n.kid, n.publicKeyPem, n.privateKeySealed],
  );
  return (await signingKey(tx))!;
}

export async function publicKey(tx: Tx, kid: string): Promise<string | null> {
  return (
    (await tx.one<{ public_key: string }>("SELECT public_key FROM signing_keys WHERE kid = $1", [kid]))?.public_key ??
    null
  );
}

export const artifactRoot = (...p: string[]) => join(ARTIFACT_DIR, ...p);
