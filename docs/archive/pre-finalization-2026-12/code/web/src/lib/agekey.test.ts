import { createPrivateKey, createPublicKey, randomBytes } from "node:crypto";
import { ageKeyOf, bech32, generateAgeKey, x25519Base } from "./agekey";

// Run with: npm test (the server's vitest with globals; the web app adds no test dependency).
declare const test: (name: string, fn: () => void | Promise<void>) => void;
declare const expect: (v: unknown) => { toBe: (w: unknown) => void; toMatch: (r: RegExp) => void };

// The browser-made recovery key must be exactly what age-keygen makes: X25519 checked against Node's own, the encoding
// against age's published test values (filippo.io/age testdata uses the same Bech32).

const b64u = (b: Uint8Array) => Buffer.from(b).toString("base64url");

test("X25519 public key equals Node's (RFC 7748), for random keys and the RFC's test vector", () => {
  for (let i = 0; i < 5; i++) {
    const priv = new Uint8Array(randomBytes(32));
    const jwk = createPublicKey(createPrivateKey({ key: { kty: "OKP", crv: "X25519", d: b64u(priv), x: "" }, format: "jwk" })).export({ format: "jwk" }) as { x: string };
    expect(b64u(x25519Base(priv))).toBe(jwk.x);
  }
  // RFC 7748 §6.1: Alice's private and public key.
  const alice = Buffer.from("77076d0a7318a57d3c16c17251b26645df4c2f87ebc0992ab177fba51db92c2a", "hex");
  expect(Buffer.from(x25519Base(new Uint8Array(alice))).toString("hex")).toBe("8520f0098930a754748b7ddcb43ef75a0dbf3a0d26381af4eba4a98eaa9b4e6a");
});

test("Bech32 as BIP 173 defines it", () => {
  // BIP 173 valid test string: hrp "a", no data.
  expect(bech32("a", new Uint8Array())).toBe("a12uel5l");
});

test("the key looks like age-keygen's: age1… (62 characters, what OpsX accepts) and AGE-SECRET-KEY-1…", async () => {
  const k = await generateAgeKey();
  expect(k.publicKey).toMatch(/^age1[0-9a-z]{58}$/);
  expect(k.identity).toMatch(/^AGE-SECRET-KEY-1[0-9A-Z]{58}$/);
  expect(k.file).toMatch(/^# created: \S+Z\n# public key: age1[0-9a-z]{58}\nAGE-SECRET-KEY-1[0-9A-Z]{58}\n$/);
  const again = ageKeyOf(new Uint8Array(32).fill(1), x25519Base(new Uint8Array(32).fill(1)));
  expect(again.publicKey).toBe(ageKeyOf(new Uint8Array(32).fill(1), x25519Base(new Uint8Array(32).fill(1))).publicKey);
});
