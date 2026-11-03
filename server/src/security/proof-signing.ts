import {
  createHash,
  createPrivateKey,
  createPublicKey,
  hkdfSync,
  KeyObject,
  sign,
  verify,
} from "crypto";
import { config } from "../config";

// Ed25519 signatures for evidence (delivery proofs). The private key is derived from the master key (deploy/.env,
// outside the database) with HKDF, so someone who can only change the database cannot re-sign an altered proof.
// Anyone with the public key can verify a proof with standard tools (OpenSSL 3: pkeyutl -verify -rawin).

// PKCS#8 header for a raw 32-byte Ed25519 seed (RFC 8410).
const PKCS8_ED25519 = Buffer.from("302e020100300506032b657004220420", "hex");
const cache = new Map<
  string,
  { priv: KeyObject; pub: KeyObject; pem: string; keyId: string }
>();

function keys(rawKey = config.masterKey()) {
  const hit = cache.get(rawKey);
  if (hit) return hit;
  const master = Buffer.from(rawKey, "base64");
  if (master.length !== 32)
    throw new Error("OPSX_MASTER_KEY must be 32 bytes, base64-encoded");
  const seed = Buffer.from(
    hkdfSync("sha256", master, Buffer.alloc(0), "opsx-proof-signing-v1", 32),
  );
  const priv = createPrivateKey({
    key: Buffer.concat([PKCS8_ED25519, seed]),
    format: "der",
    type: "pkcs8",
  });
  const pub = createPublicKey(priv);
  const der = pub.export({ format: "der", type: "spki" });
  const k = {
    priv,
    pub,
    pem: pub.export({ format: "pem", type: "spki" }).toString(),
    keyId: createHash("sha256").update(der).digest("hex").slice(0, 16),
  };
  cache.set(rawKey, k);
  return k;
}

export function signProof(
  payload: string,
  rawKey?: string,
): { signature: string; keyId: string } {
  const k = keys(rawKey);
  return {
    signature: sign(null, Buffer.from(payload), k.priv).toString("base64"),
    keyId: k.keyId,
  };
}

export function verifyProof(
  payload: string,
  signature: string,
  rawKey?: string,
): boolean {
  try {
    return verify(
      null,
      Buffer.from(payload),
      keys(rawKey).pub,
      Buffer.from(signature, "base64"),
    );
  } catch {
    return false;
  }
}

export function proofPublicKey(rawKey?: string): {
  pem: string;
  keyId: string;
} {
  const k = keys(rawKey);
  return { pem: k.pem, keyId: k.keyId };
}
