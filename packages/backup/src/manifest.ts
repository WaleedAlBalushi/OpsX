import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  randomBytes,
  sign,
  verify,
} from "node:crypto";
import { canonical, open, seal, type Keyring } from "@opsx/crypto";
import type { ArtifactStore } from "./store";

// Recovery points and their signed manifest (docs/03-workload-mobility.md D6 §5). Files are cut into chunks (64 MiB);
// each chunk is encrypted with AES-256-GCM under a data key of its own recovery point (the key is stored wrapped by
// the OpsX keyring, never in plain); its position is bound into the encryption (AAD), so chunks can't be swapped.
// The manifest lists every file and chunk with SHA-256 of the plain and the stored bytes and is signed with the
// organization's Ed25519 key: tampering, a missing chunk or a corrupted byte is found before anything is restored.

export const CHUNK_BYTES = 64 * 1024 * 1024;
export const SCHEMA = "opsx.manifest/v1";

export interface ChunkRef {
  index: number;
  bytes: number;
  /** SHA-256 of the plain bytes. */
  sha256: string;
  /** SHA-256 of the stored (encrypted) object, so a copy can be checked without decrypting. */
  storedSha256: string;
  object: string;
}
export interface FileEntry {
  path: string;
  kind: "config" | "data" | "other";
  bytes: number;
  sha256: string;
  mode: number;
  chunks: ChunkRef[];
}
export interface Manifest {
  schema: typeof SCHEMA;
  id: string;
  tenantId: string;
  createdAt: string;
  createdBy: string;
  application: { adapter: string; version: string | null; role: string | null };
  source: { kind: "ec2" | "host" | "fixture"; ref: string; host: string | null };
  consistency: { method: string; capturedAt: string };
  encryption: { alg: "AES-256-GCM"; keyRef: string; chunkBytes: number };
  inventory: FileEntry[];
  totals: { files: number; bytes: number; chunks: number };
  signature?: { kid: string; alg: "Ed25519"; sig: string };
}

export const sha256 = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
const aad = (id: string, file: number, chunk: number) => Buffer.from(`${id}|${file}|${chunk}`);
export const objectKey = (tenantId: string, rpId: string, name: string) => `t/${tenantId}/rp/${rpId}/${name}`;

// --- Data key ---------------------------------------------------------------------------------------------------------

export function newDataKey(ring: Keyring): { key: Buffer; ref: string } {
  const key = randomBytes(32);
  return { key, ref: seal(key.toString("base64"), ring) };
}
export const openDataKey = (ref: string, ring: Keyring): Buffer => Buffer.from(open(ref, ring), "base64");

export function encryptChunk(key: Buffer, id: string, file: number, chunk: number, plain: Buffer): Buffer {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv);
  c.setAAD(aad(id, file, chunk));
  const body = Buffer.concat([c.update(plain), c.final()]);
  return Buffer.concat([iv, body, c.getAuthTag()]);
}
export function decryptChunk(key: Buffer, id: string, file: number, chunk: number, stored: Buffer): Buffer {
  if (stored.length < 28) throw new Error("too short to be an OpsX chunk");
  const d = createDecipheriv("aes-256-gcm", key, stored.subarray(0, 12));
  d.setAAD(aad(id, file, chunk));
  d.setAuthTag(stored.subarray(stored.length - 16));
  return Buffer.concat([d.update(stored.subarray(12, stored.length - 16)), d.final()]);
}

// --- Signing ----------------------------------------------------------------------------------------------------------

export interface SigningKey {
  kid: string;
  publicKeyPem: string;
  privateKeySealed: string;
}

export function newSigningKey(ring: Keyring, kid = `ed-${randomBytes(4).toString("hex")}`): SigningKey {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  return {
    kid,
    publicKeyPem: publicKey.export({ type: "spki", format: "pem" }).toString(),
    privateKeySealed: seal(privateKey.export({ type: "pkcs8", format: "pem" }).toString(), ring),
  };
}

const unsigned = (m: Manifest) => {
  const { signature: _s, ...rest } = m;
  return Buffer.from(canonical(rest));
};

export function signManifest(m: Manifest, key: SigningKey, ring: Keyring): Manifest {
  const priv = createPrivateKey(open(key.privateKeySealed, ring));
  return { ...m, signature: { kid: key.kid, alg: "Ed25519", sig: sign(null, unsigned(m), priv).toString("base64") } };
}

export function signatureValid(m: Manifest, publicKeyPem: string): boolean {
  if (!m.signature || m.signature.alg !== "Ed25519") return false;
  try {
    return verify(null, unsigned(m), createPublicKey(publicKeyPem), Buffer.from(m.signature.sig, "base64"));
  } catch {
    return false;
  }
}

// --- Building a recovery point ----------------------------------------------------------------------------------------

export interface SourceFile {
  path: string;
  kind: FileEntry["kind"];
  mode?: number;
  /** Yields the file's bytes in order, in pieces of any size. */
  read(): AsyncIterable<Buffer>;
}

export interface BuildInput {
  id: string;
  tenantId: string;
  createdBy: string;
  application: Manifest["application"];
  source: Manifest["source"];
  consistency: Manifest["consistency"];
  files: SourceFile[];
  store: ArtifactStore;
  ring: Keyring;
  signingKey: SigningKey;
  chunkBytes?: number;
  now?: Date;
}

/** Cuts, encrypts and stores every file, then writes and returns the signed manifest. Safe to run again (same objects). */
export async function buildRecoveryPoint(b: BuildInput): Promise<Manifest> {
  const size = b.chunkBytes ?? CHUNK_BYTES;
  const dk = newDataKey(b.ring);
  const inventory: FileEntry[] = [];
  let totalBytes = 0;
  let totalChunks = 0;
  for (const [fi, f] of b.files.entries()) {
    const whole = createHash("sha256");
    const chunks: ChunkRef[] = [];
    let pending = Buffer.alloc(0);
    let bytes = 0;
    const flush = async (plain: Buffer) => {
      const index = chunks.length;
      const stored = encryptChunk(dk.key, b.id, fi, index, plain);
      const object = objectKey(b.tenantId, b.id, `${fi}-${index}.bin`);
      await b.store.put(object, stored);
      chunks.push({ index, bytes: plain.length, sha256: sha256(plain), storedSha256: sha256(stored), object });
    };
    for await (const piece of f.read()) {
      whole.update(piece);
      bytes += piece.length;
      pending = Buffer.concat([pending, piece]);
      while (pending.length >= size) {
        await flush(pending.subarray(0, size));
        pending = pending.subarray(size);
      }
    }
    if (pending.length || chunks.length === 0) await flush(pending);
    inventory.push({ path: f.path, kind: f.kind, bytes, sha256: whole.digest("hex"), mode: f.mode ?? 0o644, chunks });
    totalBytes += bytes;
    totalChunks += chunks.length;
  }
  const manifest = signManifest(
    {
      schema: SCHEMA,
      id: b.id,
      tenantId: b.tenantId,
      createdAt: (b.now ?? new Date()).toISOString(),
      createdBy: b.createdBy,
      application: b.application,
      source: b.source,
      consistency: b.consistency,
      encryption: { alg: "AES-256-GCM", keyRef: dk.ref, chunkBytes: size },
      inventory,
      totals: { files: inventory.length, bytes: totalBytes, chunks: totalChunks },
    },
    b.signingKey,
    b.ring,
  );
  await b.store.put(objectKey(b.tenantId, b.id, "manifest.json"), Buffer.from(JSON.stringify(manifest, null, 2)));
  return manifest;
}

// --- Verification -----------------------------------------------------------------------------------------------------

export interface Problem {
  path: string | null;
  object: string | null;
  issue: "signature" | "missing" | "changed" | "corrupted" | "file_changed";
  detail: string;
}
export interface VerifyReport {
  ok: boolean;
  checkedChunks: number;
  checkedBytes: number;
  problems: Problem[];
  store: string;
  /** Plain-text verification also decrypts and hashes every chunk; stored-only compares the encrypted bytes. */
  depth: "full" | "stored";
}

/**
 * Checks a recovery point in a store. `full` decrypts every chunk and checks the plain SHA-256 and each file's total;
 * `stored` (for copies at a destination) compares the encrypted bytes' SHA-256 only. The signature is always checked.
 */
export async function verifyRecoveryPoint(
  m: Manifest,
  store: ArtifactStore,
  publicKeyPem: string,
  opts: { ring?: Keyring; depth?: "full" | "stored" } = {},
): Promise<VerifyReport> {
  const depth = opts.depth ?? (opts.ring ? "full" : "stored");
  const problems: Problem[] = [];
  let checkedChunks = 0;
  let checkedBytes = 0;
  if (!signatureValid(m, publicKeyPem))
    problems.push({
      path: null,
      object: null,
      issue: "signature",
      detail: "The manifest's signature doesn't match: it was changed or isn't OpsX's.",
    });
  const key = depth === "full" && opts.ring ? openDataKey(m.encryption.keyRef, opts.ring) : null;
  for (const [fi, f] of m.inventory.entries()) {
    const whole = createHash("sha256");
    let fileOk = true;
    for (const c of f.chunks) {
      const stored = await store.get(c.object);
      if (!stored) {
        problems.push({
          path: f.path,
          object: c.object,
          issue: "missing",
          detail: `Chunk ${c.index} isn't in ${store.label}.`,
        });
        fileOk = false;
        continue;
      }
      if (sha256(stored) !== c.storedSha256) {
        problems.push({
          path: f.path,
          object: c.object,
          issue: "changed",
          detail: `Chunk ${c.index}'s stored bytes don't match the manifest.`,
        });
        fileOk = false;
        continue;
      }
      if (key) {
        let plain: Buffer;
        try {
          plain = decryptChunk(key, m.id, fi, c.index, stored);
        } catch {
          problems.push({
            path: f.path,
            object: c.object,
            issue: "corrupted",
            detail: `Chunk ${c.index} fails decryption (authentication tag).`,
          });
          fileOk = false;
          continue;
        }
        if (sha256(plain) !== c.sha256) {
          problems.push({
            path: f.path,
            object: c.object,
            issue: "changed",
            detail: `Chunk ${c.index}'s content doesn't match the manifest.`,
          });
          fileOk = false;
          continue;
        }
        whole.update(plain);
      }
      checkedChunks++;
      checkedBytes += c.bytes;
    }
    if (key && fileOk && whole.digest("hex") !== f.sha256)
      problems.push({
        path: f.path,
        object: null,
        issue: "file_changed",
        detail: "The file's chunks verify but its whole SHA-256 doesn't.",
      });
  }
  return { ok: problems.length === 0, checkedChunks, checkedBytes, problems, store: store.label, depth };
}

/** Yields a file's plain bytes, chunk by chunk, each checked against the manifest (throws on the first mismatch). */
export async function* readVerifiedFile(
  m: Manifest,
  fileIndex: number,
  store: ArtifactStore,
  ring: Keyring,
): AsyncIterable<Buffer> {
  const f = m.inventory[fileIndex]!;
  const key = openDataKey(m.encryption.keyRef, ring);
  for (const c of f.chunks) {
    const stored = await store.get(c.object);
    if (!stored) throw new Error(`${f.path}: chunk ${c.index} is missing.`);
    const plain = decryptChunk(key, m.id, fileIndex, c.index, stored);
    if (sha256(plain) !== c.sha256) throw new Error(`${f.path}: chunk ${c.index} doesn't match the manifest.`);
    yield plain;
  }
}

/** Copies every object and the manifest to another store, then checks the copy there (stored bytes + signature). */
export async function copyRecoveryPoint(
  m: Manifest,
  from: ArtifactStore,
  to: ArtifactStore,
  publicKeyPem: string,
): Promise<VerifyReport> {
  for (const f of m.inventory)
    for (const c of f.chunks) {
      const b = await from.get(c.object);
      if (!b) throw new Error(`Source chunk ${c.object} is missing: verify the recovery point first.`);
      if (sha256(b) !== c.storedSha256)
        throw new Error(`Source chunk ${c.object} doesn't match the manifest: not copied.`);
      await to.put(c.object, b);
    }
  await to.put(objectKey(m.tenantId, m.id, "manifest.json"), Buffer.from(JSON.stringify(m, null, 2)));
  return verifyRecoveryPoint(m, to, publicKeyPem, { depth: "stored" });
}
