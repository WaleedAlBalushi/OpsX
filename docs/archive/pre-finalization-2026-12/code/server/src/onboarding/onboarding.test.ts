import { spawnSync } from "node:child_process";
import { constants, publicEncrypt } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { utils } from "ssh2";
import { beforeAll, describe, expect, it } from "vitest";

// Universal onboarding (ADR-0018, ADR-0021): the state machine, the adapters and the Splunk link. The script: connect.test.ts.
process.env.OPSX_MASTER_KEY ??= Buffer.alloc(32, 7).toString("base64");

type Link = typeof import("./splunk-link");
type State = typeof import("./state");
let link: Link, st: State, reg: typeof import("./registry");
beforeAll(async () => {
  link = await import("./splunk-link");
  st = await import("./state");
  reg = await import("./registry");
});


describe("state machine", () => {
  const s = (key: string, state: import("./state").StepState, attempts = 0) => ({ key, state, attempts });
  it("runs steps in order and stops at one that waits or failed", () => {
    expect(st.nextStep([s("a", "done"), s("b", "pending"), s("c", "pending")])?.key).toBe("b");
    expect(st.enrollmentState([s("a", "done"), s("b", "needs_you"), s("c", "pending")])).toBe("needs_you");
    expect(st.enrollmentState([s("a", "done"), s("b", "failed"), s("c", "pending")])).toBe("failed");
    expect(st.enrollmentState([s("a", "running")])).toBe("running");
  });
  it("is active only when something was really verified", () => {
    expect(st.enrollmentState([s("connect:x", "done"), s("verify:a", "done"), s("verify:b", "unavailable")])).toBe("active");
    expect(st.enrollmentState([s("connect:x", "done"), s("verify:a", "unavailable")])).toBe("failed");
    expect(st.summaryOf([s("verify:a", "done"), s("verify:b", "unavailable"), s("connect:x", "done")])).toEqual({ verified: 1, total: 2 });
  });
  it("retries with a growing pause and then fails, never succeeds", () => {
    expect(st.afterStep({ attempts: 0 }, { state: "retry", detail: "x" })).toEqual({ state: "pending", attempts: 1, waitMs: 5_000 });
    expect(st.afterStep({ attempts: 3 }, { state: "retry", detail: "x" })).toMatchObject({ state: "pending", waitMs: 120_000 });
    expect(st.afterStep({ attempts: 4 }, { state: "retry", detail: "x" }).state).toBe("failed");
  });
  it("waiting for a person never uses up the attempts", () => {
    const r = { state: "needs_you", detail: "x", help: { why: "", where: "" } } as const;
    expect(st.afterStep({ attempts: 4 }, r)).toEqual({ state: "needs_you", attempts: 0, waitMs: st.CHECK_MS });
  });
  it("refuses impossible moves", () => {
    expect(st.canMove("awaiting_approval", "active")).toBe(false);
    expect(st.canMove("cancelled", "running")).toBe(false);
    expect(st.canMove("needs_you", "running")).toBe(true);
  });
});

describe("catalogue", () => {
  it("leaves every capability that can change something off", () => {
    for (const a of reg.ADAPTERS) for (const c of a.capabilities) if (c.sensitive) expect(c.default, c.id).toBe(false);
  });
  it("has a unique key per step, for every combination", () => {
    for (const a of reg.ADAPTERS) {
      const keys = a.steps({ capabilities: a.capabilities.map((c) => c.id) }).map((x) => x.key);
      expect(new Set(keys).size).toBe(keys.length);
    }
  });
});

describe("a session follows what it started", () => {
  const child = (state: import("./state").EnrollmentState, ...steps: Array<[string, import("./state").StepState]>) => ({ state, steps: steps.map(([stage, s]) => ({ stage, state: s })) });
  it("is past a stage when those steps are settled, or the child ended", () => {
    expect(st.childPast(child("running", ["install", "done"], ["verify", "pending"]), ["install"])).toBe(true);
    expect(st.childPast(child("running", ["install", "running"]), ["install"])).toBe(false);
    expect(st.childPast(child("needs_you", ["configure", "needs_you"]), ["configure"])).toBe(false);
    expect(st.childPast(child("failed", ["install", "failed"]), ["install"])).toBe(true);
  });
  it("waiting for something else never uses up the attempts and never counts as done", () => {
    expect(st.afterStep({ attempts: 3 }, { state: "wait", detail: "x" })).toEqual({ state: "running", attempts: 0, waitMs: 5_000 });
  });
});

describe("the session's SSH key", () => {
  it("is never one the SSH library can't read back (1 in 256 of what it makes)", () => {
    let broken = "";
    for (let n = 0; n < 20_000 && !broken; n++) {
      const k = utils.generateKeyPairSync("ed25519").private;
      if (utils.parseKey(k) instanceof Error) broken = k;
    }
    expect(broken, "ssh2 no longer makes unreadable keys: newSshKey can become a plain call").not.toBe("");
    expect(link.sshKeyOk(broken)).toBe(false);
    expect(() => link.sshPublicOf(broken)).toThrow(/can't be read/);
    const made = [broken, broken, utils.generateKeyPairSync("ed25519").private, link.newSshKey()];
    expect(link.sshKeyOk(link.newSshKey(() => made.shift()!))).toBe(true);
    expect(() => link.newSshKey(() => broken)).toThrow(/usable SSH key/);
    for (let n = 0; n < 300; n++) expect(link.sshPublicOf(link.newSshKey())).toMatch(/^ssh-ed25519 [A-Za-z0-9+/]{68} opsx$/);
  }, 60_000);
});

describe("Splunk link", () => {
  const id = "11111111-1111-4111-8111-111111111111";
  const answer = (pub: string, v: Record<string, unknown>) => {
    const b = Buffer.from(JSON.stringify(v));
    const parts: string[] = [];
    for (let i = 0; i < b.length; i += 300) parts.push(publicEncrypt({ key: pub, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, b.subarray(i, i + 300)).toString("base64url"));
    return link.LINK_MARK + parts.join(".");
  };
  const good = { n: id, port: 8089, username: "opsx_reader", token: "t".repeat(700), fingerprint: Array(32).fill("AB").join(":"), version: "9.3.1", serverName: "splunk-01" };

  it("reads only its own enrollment's answer", () => {
    const k = link.newSessionKeys();
    const publicPem = link.publicOf(k.pem);
    const line = answer(publicPem, good);
    expect(link.readLink(`  ${line}\n`, k.pem, id).token).toHaveLength(700);
    expect(line).not.toContain("tttt");
    expect(() => link.readLink(line, link.newSessionKeys().pem, id)).toThrow(/another connection/);
    expect(() => link.readLink(line, k.pem, "22222222-2222-4222-8222-222222222222")).toThrow(/another connection/);
    expect(() => link.readLink(line.slice(0, -40), k.pem, id)).toThrow();
    expect(() => link.readLink("hello", k.pem, id)).toThrow(/OPSXLINK1/);
    expect(() => link.readLink(answer(publicPem, { ...good, fingerprint: "nope" }), k.pem, id)).toThrow(/fingerprint/);
  }, 30_000);
  it("signs in on the server only: the helper never prints the password or the token, and its command takes only a session id", () => {
    const py = readFileSync(resolve(__dirname, "../../../deploy/splunk-control/splunklink.py"), "utf8");
    expect(py).not.toMatch(/print\([^)]*\b(pw|tok|auth)\b/);
    expect(py).toContain("rsa_padding_mode:oaep");
    const r = spawnSync("python3", ["-c", py, "x; id", "y"], { encoding: "utf8" });
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain("Use the command OpsX shows.");
    expect(link.linkCommand(link.publicOf(link.newSessionKeys().pem), id)).toMatch(/^sudo python3 -I \/usr\/local\/lib\/opsx\/splunklink\.py [0-9a-f-]{36} [A-Za-z0-9+/=]+$/);
  }, 30_000);
});
