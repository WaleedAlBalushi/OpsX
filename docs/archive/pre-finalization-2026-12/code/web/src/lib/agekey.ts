// An age recovery key made in the browser (ADR-0016): X25519, encoded as age-keygen writes it. The private half
// (AGE-SECRET-KEY-1…) never leaves this page: it is offered as a file download and then forgotten; only the public half
// (age1…) goes to OpsX. The browser's own X25519 (Web Crypto) is used where it exists, else RFC 7748 in BigInt.

const P = 2n ** 255n - 19n;
const mod = (a: bigint) => ((a % P) + P) % P;
const leToBig = (b: Uint8Array) => b.reduceRight((n, x) => (n << 8n) | BigInt(x), 0n);
function bigToLe(n: bigint): Uint8Array {
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i++, n >>= 8n) out[i] = Number(n & 255n);
  return out;
}
function inv(z: bigint): bigint {
  let r = 1n, b = mod(z), e = P - 2n;
  for (; e > 0n; e >>= 1n, b = (b * b) % P) if (e & 1n) r = (r * b) % P;
  return r;
}

/** X25519(k, 9): the public key of a private key (RFC 7748 §5, Montgomery ladder). */
export function x25519Base(k: Uint8Array): Uint8Array {
  const c = Uint8Array.from(k);
  c[0] = c[0]! & 248;
  c[31] = (c[31]! & 127) | 64;
  const s = leToBig(c);
  const x1 = 9n;
  let x2 = 1n, z2 = 0n, x3 = 9n, z3 = 1n, swap = 0n;
  for (let t = 254n; t >= 0n; t--) {
    const kt = (s >> t) & 1n;
    if (swap ^ kt) [x2, x3, z2, z3] = [x3, x2, z3, z2];
    swap = kt;
    const A = mod(x2 + z2), AA = (A * A) % P, B = mod(x2 - z2), BB = (B * B) % P, E = mod(AA - BB);
    const C = mod(x3 + z3), D = mod(x3 - z3), DA = (D * A) % P, CB = (C * B) % P;
    x3 = mod((DA + CB) * (DA + CB));
    z3 = mod(x1 * mod((DA - CB) * (DA - CB)));
    x2 = (AA * BB) % P;
    z2 = mod(E * (AA + 121665n * E));
  }
  if (swap) [x2, z2] = [x3, z3];
  return bigToLe(mod(x2 * inv(z2)));
}

// Bech32 (BIP 173), as age uses it.
const CHARS = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
function polymod(v: number[]): number {
  const G = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  let chk = 1;
  for (const x of v) {
    const b = chk >>> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ x;
    for (let i = 0; i < 5; i++) if ((b >>> i) & 1) chk ^= G[i]!;
  }
  return chk >>> 0;
}
export function bech32(hrp: string, data: Uint8Array): string {
  const h = hrp.toLowerCase();
  const five: number[] = [];
  let acc = 0, bits = 0;
  for (const byte of data) {
    acc = (acc << 8) | byte;
    bits += 8;
    while (bits >= 5) five.push((acc >>> (bits -= 5)) & 31);
  }
  if (bits) five.push((acc << (5 - bits)) & 31);
  const pre = [...h].map((c) => c.charCodeAt(0) >> 5).concat([0], [...h].map((c) => c.charCodeAt(0) & 31));
  const mod_ = polymod([...pre, ...five, 0, 0, 0, 0, 0, 0]) ^ 1;
  const sum = [0, 1, 2, 3, 4, 5].map((i) => (mod_ >>> (5 * (5 - i))) & 31);
  return h + "1" + [...five, ...sum].map((d) => CHARS[d]).join("");
}

export interface AgeKey { publicKey: string; identity: string; file: string }

/** The identity (private) and recipient (public) strings of a 32-byte X25519 private key, and the key file's text. */
export function ageKeyOf(priv: Uint8Array, pub: Uint8Array, created = new Date()): AgeKey {
  const publicKey = bech32("age", pub);
  const identity = bech32("AGE-SECRET-KEY-", priv).toUpperCase();
  const file = `# created: ${created.toISOString().replace(/\.\d{3}Z$/, "Z")}\n# public key: ${publicKey}\n${identity}\n`;
  return { publicKey, identity, file };
}

const b64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

/** A new recovery key, made here. */
export async function generateAgeKey(): Promise<AgeKey> {
  try {
    const k = (await crypto.subtle.generateKey({ name: "X25519" }, true, ["deriveBits"])) as CryptoKeyPair;
    const jwk = await crypto.subtle.exportKey("jwk", k.privateKey);
    if (jwk.d && jwk.x) return ageKeyOf(b64u(jwk.d), b64u(jwk.x));
  } catch {
    /* this browser has no X25519 in Web Crypto: the same math below */
  }
  const priv = crypto.getRandomValues(new Uint8Array(32));
  return ageKeyOf(priv, x25519Base(priv));
}
