import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

// AES-256-GCM sealed values (ported from OpsX v2 `security/secretbox.ts`, format v1 → v2).
// v2 adds a key ID, so keys can rotate and, later, per-tenant data keys can be wrapped by a KEK (D9 §5).
// Format: v2:<kid>:<iv>:<tag>:<ciphertext> (base64 parts). The key ID is bound as AAD, so a value can't be
// re-labelled to another key.

export interface Keyring {
  /** Key used for new values. */
  current: string;
  /** All keys that can still open values, by ID. 32 bytes each. */
  keys: ReadonlyMap<string, Buffer>;
}

const KID = /^[A-Za-z0-9_-]{1,32}$/;

/** Parses "kid1:base64key,kid2:base64key"; the first entry is the current key. */
export function parseKeyring(spec: string): Keyring {
  const keys = new Map<string, Buffer>();
  let current = "";
  for (const part of spec
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)) {
    const i = part.indexOf(":");
    const kid = i > 0 ? part.slice(0, i) : "";
    const raw = i > 0 ? part.slice(i + 1) : "";
    if (!KID.test(kid)) throw new Error("Each master key needs an ID: <kid>:<base64 key>.");
    const key = Buffer.from(raw, "base64");
    if (key.length !== 32) throw new Error(`Master key ${kid} must be 32 bytes, base64-encoded.`);
    if (keys.has(kid)) throw new Error(`Master key ID ${kid} is listed twice.`);
    keys.set(kid, key);
    current ||= kid;
  }
  if (!current) throw new Error("No master key configured (OPSX_MASTER_KEYS).");
  return { current, keys };
}

export function seal(plaintext: string, ring: Keyring): string {
  const key = ring.keys.get(ring.current);
  if (!key) throw new Error("Current master key is missing from the keyring.");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(`v2:${ring.current}`));
  const ct = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return [
    "v2",
    ring.current,
    iv.toString("base64"),
    cipher.getAuthTag().toString("base64"),
    ct.toString("base64"),
  ].join(":");
}

export function open(sealed: string, ring: Keyring): string {
  const [version, kid, iv, tag, ct] = sealed.split(":");
  if (version !== "v2" || !kid || !iv || !tag || ct === undefined) throw new Error("Unrecognised secret format.");
  const key = ring.keys.get(kid);
  if (!key) throw new Error(`Secret was sealed with key ${kid}, which is not configured.`);
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64"));
  decipher.setAAD(Buffer.from(`v2:${kid}`));
  decipher.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(ct, "base64")), decipher.final()]).toString("utf8");
}

/** Key ID a value was sealed with (for rotation reports), without opening it. */
export function keyIdOf(sealed: string): string | null {
  const [version, kid] = sealed.split(":");
  return version === "v2" && kid ? kid : null;
}
