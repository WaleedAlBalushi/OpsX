import { randomBytes } from "crypto";
import { describe, expect, it } from "vitest";
import { nextStage } from "../auth/session";
import { daysUntil, summarize } from "../setup/doctor";
import { hashPassword, passwordProblem, verifyPassword } from "./password";
import { open, seal } from "./secretbox";
import { base32Decode, base32Encode, totpAt, verifyTotp } from "./totp";

// RFC 6238 appendix B secret ("12345678901234567890"), SHA-1.
const RFC_SECRET = base32Encode(Buffer.from("12345678901234567890"));

describe("totp", () => {
  it("matches RFC 6238 test vectors (last 6 digits)", () => {
    expect(totpAt(RFC_SECRET, Math.floor(59 / 30))).toBe("287082");
    expect(totpAt(RFC_SECRET, Math.floor(1111111109 / 30))).toBe("081804");
    expect(totpAt(RFC_SECRET, Math.floor(1234567890 / 30))).toBe("005924");
  });

  it("round-trips base32", () => {
    const buf = randomBytes(20);
    expect(base32Decode(base32Encode(buf)).equals(buf)).toBe(true);
  });

  it("accepts ±1 step and rejects replay", () => {
    const now = 1_700_000_000_000;
    const step = Math.floor(now / 30000);
    const code = totpAt(RFC_SECRET, step);
    expect(verifyTotp(RFC_SECRET, code, 0, now)).toBe(step);
    expect(verifyTotp(RFC_SECRET, totpAt(RFC_SECRET, step - 1), 0, now)).toBe(
      step - 1,
    );
    expect(verifyTotp(RFC_SECRET, code, step, now)).toBeNull();
    expect(
      verifyTotp(RFC_SECRET, totpAt(RFC_SECRET, step + 3), 0, now),
    ).toBeNull();
    expect(verifyTotp(RFC_SECRET, "abc123", 0, now)).toBeNull();
  });
});

describe("password", () => {
  it("hashes and verifies", async () => {
    const hash = await hashPassword("correct horse battery");
    expect(await verifyPassword("correct horse battery", hash)).toBe(true);
    expect(await verifyPassword("wrong password!!", hash)).toBe(false);
    expect(await verifyPassword("x", "garbage")).toBe(false);
  });

  it("enforces minimum length", () => {
    expect(passwordProblem("short")).not.toBeNull();
    expect(passwordProblem(undefined)).not.toBeNull();
    expect(passwordProblem("long enough pass")).toBeNull();
  });
});

describe("secretbox", () => {
  const key = randomBytes(32).toString("base64");

  it("round-trips and does not leak plaintext", () => {
    const sealed = seal("splunk-password", key);
    expect(sealed).not.toContain("splunk-password");
    expect(open(sealed, key)).toBe("splunk-password");
  });

  it("rejects tampering and wrong keys", () => {
    const sealed = seal("secret", key);
    const parts = sealed.split(":");
    parts[3] = Buffer.from("tampered").toString("base64");
    expect(() => open(parts.join(":"), key)).toThrow();
    expect(() => open(sealed, randomBytes(32).toString("base64"))).toThrow();
  });
});

describe("sign-in stages", () => {
  it("orders MFA → password change → enrolment → full", () => {
    expect(
      nextStage({ mfa_enabled: true, must_change_password: true }, false),
    ).toBe("mfa");
    expect(
      nextStage({ mfa_enabled: true, must_change_password: true }, true),
    ).toBe("change_password");
    expect(
      nextStage({ mfa_enabled: false, must_change_password: true }, false),
    ).toBe("change_password");
    expect(
      nextStage({ mfa_enabled: false, must_change_password: false }, false),
    ).toBe("enroll");
    expect(
      nextStage({ mfa_enabled: true, must_change_password: false }, true),
    ).toBe("full");
  });
});

describe("connection doctor", () => {
  it("never reports skipped checks as ok", () => {
    expect(summarize([{ name: "DNS", state: "ok", detail: "" }])).toBe("ok");
    expect(
      summarize([
        { name: "DNS", state: "ok", detail: "" },
        { name: "Login", state: "skip", detail: "" },
      ]),
    ).toBe("partial");
    expect(
      summarize([
        { name: "DNS", state: "fail", detail: "" },
        { name: "Login", state: "skip", detail: "" },
      ]),
    ).toBe("failed");
  });

  it("counts days to certificate expiry", () => {
    const now = new Date("2026-10-26T00:00:00Z");
    expect(daysUntil(new Date("2026-11-25T00:00:00Z"), now)).toBe(30);
    expect(daysUntil(new Date("2026-10-25T00:00:00Z"), now)).toBe(-1);
  });
});
