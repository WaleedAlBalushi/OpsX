import { randomBytes } from "crypto";
import { describe, expect, it } from "vitest";
import { nextStage } from "../auth/session";
import { daysUntil, summarize } from "../setup/doctor";
import { hashPassword, passwordProblem, verifyPassword } from "./password";
import { open, seal } from "./secretbox";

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
  it("a temporary password must be changed first, then nothing else is asked", () => {
    expect(nextStage({ must_change_password: true })).toBe("change_password");
    expect(nextStage({ must_change_password: false })).toBe("full");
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
