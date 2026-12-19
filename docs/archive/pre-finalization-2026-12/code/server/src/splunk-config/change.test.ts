import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { applierConnectionProblem, type ConfigAccess } from "./channel";
import {
  chunksOf,
  diffSummary,
  editProblem,
  isEditablePath,
  lint,
  newCheckLines,
  runConfigOperation,
  secretLines,
  setupMoved,
  sha256,
  verifyConfigOperation,
  type ConfigDeps,
  type ConfigOpRow,
} from "./change";
import { ConfigError } from "./protocol";

const access: ConfigAccess = {
  splunkId: "sp", splunkName: "Splunk 01", splunkHost: "s.lab", customerId: null, customer: null, serverId: "srv", serverName: "lab01",
  address: null, instanceId: "i-1", os: "linux", connectionId: "rd", connectionName: "reader", connectionKind: "aws_ssm", document: "OpsX-SplunkConfig",
  environment: "lab", viewRoles: ["admin"], editRoles: ["admin"], applier: { id: "ap", name: "apply", kind: "aws_ssm", document: "OpsX-SplunkConfigApply" },
  enabled: true, lastInfo: null, lastInfoAt: null,
};
const OLD = "[monitor:///var/log/a.log]\nindex = a\n";
const NEW = "[monitor:///var/log/a.log]\nindex = b\n";

function fakeServer(start: string | null) {
  let file: string | null = start;
  const staged: string[] = [];
  const calls: string[] = [];
  let backup: string | null = null;
  const d: ConfigDeps & { calls: string[]; file: () => string | null } = {
    calls,
    file: () => file,
    status: async () => undefined,
    step: async () => undefined,
    sleep: async () => undefined,
    access: async () => access,
    rest: async () => ({ ok: true, health: "green", version: "9.4", startedAt: "2026-11-29T08:00:00.000Z", detail: "answers" }),
    reader: async (_a, verb, args) => {
      calls.push(`read:${verb}`);
      if (verb === "stat") return file === null ? { absent: true, path: args.path } : { sha256: sha256(file) };
      if (verb === "check") return { lines: file?.includes("bogus") ? ["Invalid key in stanza [x] in etc/system/local/inputs.conf, line 3: bogus"] : [] };
      throw new Error(`unexpected ${verb}`);
    },
    applier: async (_a, verb, args) => {
      calls.push(`apply:${verb}`);
      if (verb === "stage") {
        staged[Number(args.i)] = String(args.data);
        return { staged: true };
      }
      if (verb === "apply") {
        const cur = file === null ? "absent" : sha256(file);
        if (cur !== args.expect) throw new ConfigError("refused", "Refused on the server: the file changed since the request was approved.");
        backup = file;
        file = inflateSync(Buffer.from(staged.join(""), "base64")).toString("utf8");
        return { ok: true, after: sha256(file) };
      }
      if (verb === "restore") {
        file = backup;
        return { ok: true };
      }
      throw new Error("unexpected");
    },
  };
  return d;
}
const op = (o: Partial<ConfigOpRow> & { input: Record<string, unknown> }): ConfigOpRow => ({
  id: "11111111-2222-4333-8444-555555555555", action: "splunk.config.apply", state_hash: sha256(OLD), resource_id: "sp", result: {}, ...o,
});
const pin = { server_id: "srv", applier_id: "ap", reader_id: "rd", environment: "lab" };

describe("Config changes: rules", () => {
  it("allows only local .conf files, never default or passwords.conf", () => {
    expect(isEditablePath("etc/system/local/inputs.conf")).toBe(true);
    expect(isEditablePath("etc/apps/my_app/local/props.conf")).toBe(true);
    for (const p of ["etc/system/default/inputs.conf", "etc/apps/x/default/props.conf", "etc/apps/x/local/passwords.conf", "etc/apps/.x/local/a.conf",
      "etc/apps/x/local/sub/a.conf", "etc/apps/x/local/a.meta", "var/log/splunk/splunkd.log", "etc/users/u/x/local/a.conf"])
      expect(isEditablePath(p), p).toBe(false);
  });
  it("refuses editing files with hidden secrets, cut-off reads or no hash", () => {
    expect(editProblem("etc/system/local/server.conf", { hidden: 2, sha256: "x" })).toMatch(/secret/);
    expect(editProblem("etc/system/local/big.conf", { truncated: true, sha256: "x" })).toMatch(/larger/);
    expect(editProblem("etc/system/local/a.conf", { sha256: null })).toMatch(/SHA-256/);
    expect(editProblem("etc/system/local/a.conf", { sha256: "abc" })).toBeNull();
    expect(editProblem("etc/system/local/new.conf", null)).toBeNull();
  });
  it("lints: hard errors block, warnings explain", () => {
    expect(lint("[x]\npass4SymmKey = ********\n").errors[0]).toMatch(/hidden secret/);
    expect(lint("[x\nkey = 1\n").errors[0]).toMatch(/must end with \]/);
    const w = lint("[x]\na = 1\na = 2\njust words\n[x]\nb = \\\n  continued\n").warnings.map((x) => x.message);
    expect(w.some((m) => /already set on line 2/.test(m))).toBe(true);
    expect(w.some((m) => /Splunk ignores this line/.test(m))).toBe(true);
    expect(w.some((m) => /merges both/.test(m))).toBe(true);
    expect(w.filter((m) => /ignores/.test(m))).toHaveLength(1); // the continued line isn't flagged
    expect(lint(OLD)).toEqual({ errors: [], warnings: [] });
  });
  it("keeps secrets out of OpsX: secret keys with values, encrypted values and private keys are errors", () => {
    expect(secretLines("[x]\nsslPassword = hunter2\npass4SymmKey = abc\ntoken = t\n")).toEqual([2, 3, 4]);
    expect(secretLines("[x]\npassword =\nTOKENIZER = \\s+\npassAuth = admin\n# password = x\nindex = main\n")).toEqual([]);
    expect(secretLines("[x]\nsomething = $7$abcdefghij==\n-----BEGIN RSA PRIVATE KEY-----\n")).toEqual([2, 3]);
    expect(lint("[x]\nsslPassword = hunter2\n").errors[0]).toMatch(/can't go through OpsX/);
  });
  it("summarises the diff for approvers", () => {
    const d = diffSummary(OLD, NEW);
    expect([d.added, d.removed]).toEqual([1, 1]);
    expect(d.lines.map((l) => l.t)).toEqual(["same", "del", "add"]);
    expect(diffSummary("", "a = 1\n")).toMatchObject({ added: 1, removed: 0 });
  });
  it("sends content in small chunks that round-trip", () => {
    const big = Array.from({ length: 3000 }, (_, i) => `key${i} = ${Math.random().toString(36)}`).join("\n");
    const c = chunksOf(big);
    expect(c.every((x) => x.length <= 3000)).toBe(true);
    expect(inflateSync(Buffer.from(c.join(""), "base64")).toString()).toBe(big);
    expect(inflateSync(Buffer.from(chunksOf("").join(""), "base64")).toString()).toBe("");
  });
  it("compares btool check lines without line numbers", () => {
    expect(newCheckLines(["Invalid key x, line 3: a"], ["Invalid key x, line 4: a", "Invalid key y, line 9: b"])).toEqual(["Invalid key y, line 9: b"]);
    expect(newCheckLines(null, null)).toEqual([]);
  });
  it("needs the apply channel's own document or user and notices a moved set-up", () => {
    expect(applierConnectionProblem({ kind: "aws_ssm", settings: { document: "OpsX-SplunkConfigApply" }, username: null })).toBeNull();
    expect(applierConnectionProblem({ kind: "aws_ssm", settings: { document: "OpsX-SplunkConfig" }, username: null })).toMatch(/OpsX-SplunkConfigApply/);
    expect(applierConnectionProblem({ kind: "ssh", settings: null, username: "opsx-splunkconf" })).toMatch(/opsx-splunkapply/);
    expect(setupMoved(pin, access)).toBeNull();
    expect(setupMoved({ ...pin, environment: "production" }, access)).toMatch(/changed/);
    expect(setupMoved({ ...pin, applier_id: "other" }, access)).toMatch(/changed/);
  });
});

describe("Config changes: the operation", () => {
  it("applies, reads back the approved content and reports what to do next", async () => {
    const d = fakeServer(OLD);
    const o = await runConfigOperation(op({ input: { path: "etc/system/local/inputs.conf", sha: sha256(NEW), content: NEW, ...pin } }), d);
    expect(o.status).toBe("succeeded");
    expect(d.file()).toBe(NEW);
    expect(o.result.after_sha).toBe(sha256(NEW));
    expect(o.result.backup).toBe("11111111-2222-4333-8444-555555555555");
    expect(String(o.result.note)).toMatch(/reload or restart/);
    expect(d.calls).toEqual(["read:stat", "read:check", "apply:stage", "apply:apply", "read:stat", "read:check"]);
  });
  it("does nothing when the file moved since approval", async () => {
    const d = fakeServer("[other]\n");
    const o = await runConfigOperation(op({ input: { path: "etc/system/local/inputs.conf", sha: sha256(NEW), content: NEW, ...pin } }), d);
    expect(o.status).toBe("failed");
    expect(o.error).toMatch(/changed on the server/);
    expect(d.calls.some((c) => c.startsWith("apply:"))).toBe(false);
  });
  it("refuses content that doesn't match its approved hash, a moved set-up and non-editable paths", async () => {
    expect((await runConfigOperation(op({ input: { path: "etc/system/local/inputs.conf", sha: sha256(NEW), content: "tampered", ...pin } }), fakeServer(OLD))).error).toMatch(/approved SHA-256/);
    expect((await runConfigOperation(op({ input: { path: "etc/system/local/inputs.conf", sha: sha256(NEW), content: NEW, ...pin, environment: "test" } }), fakeServer(OLD))).error).toMatch(/set-up changed/);
    expect((await runConfigOperation(op({ input: { path: "etc/system/default/inputs.conf", sha: sha256(NEW), content: NEW, ...pin } }), fakeServer(OLD))).error).toMatch(/can't be changed/);
  });
  it("creates a new file (approved against 'absent') and flags new btool check lines", async () => {
    const d = fakeServer(null);
    const content = "[x]\nbogus = 1\n";
    const o = await runConfigOperation(op({ state_hash: "absent", input: { path: "etc/apps/a/local/inputs.conf", sha: sha256(content), content, ...pin } }), d);
    expect(o.status).toBe("succeeded");
    expect(o.result.btool_check_new).toHaveLength(1);
  });
  it("after an unclear answer, decides from what it reads back", async () => {
    const d = fakeServer(OLD);
    const real = d.applier!;
    d.applier = async (a, verb, args) => {
      const r = await real(a, verb, args);
      if (verb === "apply") throw new ConfigError("failed", "SSM timed out");
      return r;
    };
    const o = await runConfigOperation(op({ input: { path: "etc/system/local/inputs.conf", sha: sha256(NEW), content: NEW, ...pin } }), d);
    expect(o.status).toBe("succeeded"); // it was written: the read-back proves it
    const d2 = fakeServer(OLD);
    d2.applier = async (_a, verb) => {
      if (verb === "apply") throw new ConfigError("failed", "SSM timed out");
      return {};
    };
    const o2 = await runConfigOperation(op({ input: { path: "etc/system/local/inputs.conf", sha: sha256(NEW), content: NEW, ...pin } }), d2);
    expect(o2.status).toBe("failed");
    expect(o2.error).toMatch(/unchanged/);
  });
  it("rolls back to the backup and verifies it; resuming only reads", async () => {
    const d = fakeServer(OLD);
    await runConfigOperation(op({ input: { path: "etc/system/local/inputs.conf", sha: sha256(NEW), content: NEW, ...pin } }), d);
    const rb = op({ action: "splunk.config.rollback", state_hash: sha256(NEW), input: { path: "etc/system/local/inputs.conf", backup_op: "x", restore_to: sha256(OLD), ...pin } });
    const o = await runConfigOperation(rb, d);
    expect(o.status).toBe("succeeded");
    expect(d.file()).toBe(OLD);
    const before = d.calls.length;
    expect((await verifyConfigOperation(rb, d)).status).toBe("succeeded");
    expect(d.calls.slice(before).every((c) => c.startsWith("read:"))).toBe(true);
  });
});
