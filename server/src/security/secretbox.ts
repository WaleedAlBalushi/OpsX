import { createCipheriv, createDecipheriv, randomBytes } from "crypto";
import { config } from "../config";

// AES-256-GCM. Format: v1:<iv>:<tag>:<ciphertext> (base64 parts).
function key(rawKey = config.masterKey()): Buffer {
  const k = Buffer.from(rawKey, "base64");
  if (k.length !== 32)
    throw new Error("OPSX_MASTER_KEY must be 32 bytes, base64-encoded");
  return k;
}

export function seal(plaintext: string, rawKey?: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(rawKey), iv);
  const ct = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return [
    "v1",
    iv.toString("base64"),
    cipher.getAuthTag().toString("base64"),
    ct.toString("base64"),
  ].join(":");
}

export function open(sealed: string, rawKey?: string): string {
  const [version, iv, tag, ct] = sealed.split(":");
  if (version !== "v1" || !iv || !tag || !ct)
    throw new Error("unrecognised secret format");
  const decipher = createDecipheriv(
    "aes-256-gcm",
    key(rawKey),
    Buffer.from(iv, "base64"),
  );
  decipher.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([
    decipher.update(Buffer.from(ct, "base64")),
    decipher.final(),
  ]).toString("utf8");
}
