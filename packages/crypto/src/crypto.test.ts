import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  CHAIN_FIELDS,
  DUMMY_HASH,
  base32Encode,
  canonical,
  hashEvent,
  hashPassword,
  keyIdOf,
  open,
  parseKeyring,
  passwordProblem,
  seal,
  totpAt,
  verifyChain,
  verifyPassword,
  verifyTotp,
  type ChainRow,
} from "./index";

const k = () => randomBytes(32).toString("base64");

describe("secretbox v2", () => {
  it("round-trips and records the key ID", () => {
    const ring = parseKeyring(`k1:${k()}`);
    const s = seal("hunter2-secret", ring);
    expect(s.startsWith("v2:k1:")).toBe(true);
    expect(keyIdOf(s)).toBe("k1");
    expect(open(s, ring)).toBe("hunter2-secret");
  });

  it("opens values sealed with an older key after rotation", () => {
    const old = `k1:${k()}`;
    const s = seal("x", parseKeyring(old));
    const rotated = parseKeyring(`k2:${k()},${old}`);
    expect(rotated.current).toBe("k2");
    expect(open(s, rotated)).toBe("x");
    expect(keyIdOf(seal("y", rotated))).toBe("k2");
  });

  it("refuses tampered ciphertext and a relabelled key ID", () => {
    const key = k();
    const ring = parseKeyring(`a:${key},b:${key}`);
    const s = seal("secret", ring);
    const parts = s.split(":");
    const ct = Buffer.from(parts[4]!, "base64");
    ct[0] = ct[0]! ^ 1;
    expect(() => open([...parts.slice(0, 4), ct.toString("base64")].join(":"), ring)).toThrow();
    // same key bytes under another ID: AAD binds the ID, so it must fail
    expect(() => open(s.replace("v2:a:", "v2:b:"), ring)).toThrow();
  });

  it("rejects malformed keyrings", () => {
    expect(() => parseKeyring("")).toThrow();
    expect(() => parseKeyring(`nokid`)).toThrow();
    expect(() => parseKeyring(`k1:${Buffer.alloc(16).toString("base64")}`)).toThrow(/32 bytes/);
    expect(() => parseKeyring(`k1:${k()},k1:${k()}`)).toThrow(/twice/);
  });
});

describe("password", () => {
  it("verifies the right password only", async () => {
    const h = await hashPassword("correct horse battery");
    expect(await verifyPassword("correct horse battery", h)).toBe(true);
    expect(await verifyPassword("wrong horse battery", h)).toBe(false);
    expect(await verifyPassword("anything", DUMMY_HASH)).toBe(false);
    expect(await verifyPassword("anything", "garbage")).toBe(false);
  });
  it("enforces length", () => {
    expect(passwordProblem("short")).toMatch(/at least/);
    expect(passwordProblem("long enough pass")).toBeNull();
    expect(passwordProblem(undefined)).toMatch(/required/);
  });
});

describe("TOTP (RFC 6238 SHA-1 vectors, 6-digit truncation)", () => {
  const secret = base32Encode(Buffer.from("12345678901234567890"));
  it("matches the RFC test vectors", () => {
    expect(totpAt(secret, Math.floor(59 / 30))).toBe("287082");
    expect(totpAt(secret, Math.floor(1111111109 / 30))).toBe("081804");
    expect(totpAt(secret, Math.floor(2000000000 / 30))).toBe("279037");
  });
  it("accepts ±1 step and refuses replay", () => {
    const now = 1111111109_000;
    const step = verifyTotp(secret, "081804", 0, now);
    expect(step).toBe(Math.floor(1111111109 / 30));
    expect(verifyTotp(secret, "081804", step!, now)).toBeNull();
    expect(verifyTotp(secret, "12345", 0, now)).toBeNull();
  });
});

describe("evidence chain", () => {
  const build = (n: number): ChainRow[] => {
    const rows: ChainRow[] = [];
    let prev: string | null = null;
    for (let i = 1; i <= n; i++) {
      const e = {
        seq: i,
        occurred_at: new Date(Date.UTC(2026, 10, 22, 10, i)),
        org_id: "org",
        tenant_id: "t1",
        actor_type: "user",
        actor_id: "u1",
        actor_label: "a@b",
        action: "tenant.created",
        target_type: "tenant",
        target_id: `t${i}`,
        outcome: "succeeded",
        detail: { b: 2, a: [1, { z: true, y: null }] },
      };
      const hash = hashEvent(prev, e);
      rows.push({ ...e, id: String(i), prev_hash: prev, hash });
      prev = hash;
    }
    return rows;
  };

  it("canonical JSON is key-order independent", () => {
    expect(canonical({ b: 1, a: { d: 2, c: 3 } })).toBe(canonical({ a: { c: 3, d: 2 }, b: 1 }));
  });

  it("covers every chain field", () => {
    const [row] = build(1);
    for (const f of CHAIN_FIELDS) {
      const changed = { ...row!, [f]: f === "occurred_at" ? new Date(0) : f === "seq" ? 99 : "changed" };
      expect(hashEvent(null, changed), f).not.toBe(row!.hash);
    }
  });

  it("verifies an intact chain", () => {
    const v = verifyChain(build(5), null);
    expect(v).toMatchObject({ ok: true, badId: null, checked: 5 });
  });

  it("detects an edited, removed or reordered event", () => {
    const edited = build(5);
    edited[2] = { ...edited[2]!, outcome: "failed" };
    expect(verifyChain(edited, null)).toMatchObject({ ok: false, badId: "3" });

    const removed = build(5);
    removed.splice(1, 1);
    expect(verifyChain(removed, null)).toMatchObject({ ok: false, badId: "3" });

    const swapped = build(5);
    [swapped[1], swapped[2]] = [swapped[2]!, swapped[1]!];
    expect(verifyChain(swapped, null).ok).toBe(false);
  });

  it("continues from a verified batch head", () => {
    const rows = build(6);
    const first = verifyChain(rows.slice(0, 3), null);
    expect(verifyChain(rows.slice(3), first.head)).toMatchObject({ ok: true, checked: 3 });
    expect(verifyChain(rows.slice(4), first.head).ok).toBe(false);
  });
});
