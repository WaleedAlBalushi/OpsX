import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { readerConnectionProblem } from "./channel";
import {
  changedSinceStart,
  cleanPath,
  compareReported,
  ConfigError,
  decodeAnswer,
  effectiveOf,
  encodeArg,
  layerOf,
  requestArgv,
  restartMessages,
  type BtoolAnswer,
} from "./protocol";

const answer = (o: unknown, exitCode = 0) => ({ exitCode, stdout: `OPSXCONF1 ${deflateSync(Buffer.from(JSON.stringify(o))).toString("base64")}\n`, stderr: "" });

describe("Configuration Explorer: paths", () => {
  it("allows the Splunk locations and the folders leading to them", () => {
    expect(cleanPath("")).toBe("");
    expect(cleanPath("/etc/")).toBe("etc");
    expect(cleanPath("etc/system")).toBe("etc/system");
    expect(cleanPath("etc/apps/search/local/props.conf")).toBe("etc/apps/search/local/props.conf");
    expect(cleanPath("var/log/splunk/splunkd.log")).toBe("var/log/splunk/splunkd.log");
    expect(cleanPath("etc/splunk.version")).toBe("etc/splunk.version");
  });
  it("refuses traversal, absolute escapes, other places and protected names", () => {
    for (const p of ["etc/apps/../auth/splunk.secret", "etc/auth/splunk.secret", "etc/passwd", "var/lib/splunk/defaultdb",
      "etc/system/bin/x", "etc/apps/x/local/passwords.conf", "etc/apps/x/.git/config", "etc/apps/x/auth/a.conf",
      "etc/apps/x/local/a;b.conf", "etc/apps/x\0", "bin/splunk", "etc/apps/x/./y", 5, null])
      expect(() => cleanPath(p as string), String(p)).toThrow(ConfigError);
  });
});

describe("Configuration Explorer: talking to the reader", () => {
  it("sends one verb and one base64url argument with no quotes or spaces", () => {
    const argv = requestArgv("read", { path: "etc/apps/my app/local/props.conf", from: "end" });
    expect(argv[0]).toBe("read");
    expect(argv[1]).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(JSON.parse(Buffer.from(argv[1], "base64url").toString())).toEqual({ path: "etc/apps/my app/local/props.conf", from: "end" });
    expect(() => encodeArg({ q: "x".repeat(3000) })).toThrow(/too long/);
  });
  it("decodes the compressed answer and turns the reader's errors into plain reasons", () => {
    expect(decodeAnswer(answer({ path: "etc", entries: [] }))).toEqual({ path: "etc", entries: [] });
    expect(() => decodeAnswer(answer({ error: "protected folder", code: "refused" }, 2))).toThrow(/Refused on the server: protected folder/);
    expect(() => decodeAnswer({ exitCode: 3, stdout: "", stderr: "not set up: /etc/opsx/splunkctl.conf is missing" })).toThrow(/isn't set up/);
    expect(() => decodeAnswer({ exitCode: 0, stdout: "Linux\n", stderr: "" })).toThrow(/not as the OpsX configuration reader/);
    expect(() => decodeAnswer({ exitCode: 0, stdout: "OPSXCONF1 abc", stderr: "" })).toThrow(/couldn't be decoded/);
  });
  it("accepts only the dedicated reader document or user", () => {
    expect(readerConnectionProblem({ kind: "aws_ssm", settings: { document: "OpsX-SplunkConfig" }, username: null })).toBeNull();
    expect(readerConnectionProblem({ kind: "aws_ssm", settings: { document: "OpsX-SplunkControl" }, username: null })).toMatch(/OpsX-SplunkConfig/);
    expect(readerConnectionProblem({ kind: "aws_ssm", settings: { document: "OpsX-Diagnostic" }, username: null })).toMatch(/OpsX-SplunkConfig/);
    expect(readerConnectionProblem({ kind: "ssh", settings: null, username: "opsx-splunkconf" })).toBeNull();
    expect(readerConnectionProblem({ kind: "ssh", settings: null, username: "opsx-splunkctl" })).toMatch(/opsx-splunkconf/);
    expect(readerConnectionProblem({ kind: "splunk", settings: null, username: null })).toMatch(/SSH or AWS SSM/);
  });
});

describe("Configuration Explorer: layers", () => {
  const b: BtoolAnswer = {
    conf: "inputs", stanza: null, app: null, hidden: 1, exit: 0, stderr: "", partial: null,
    files: ["etc/system/local/inputs.conf", "etc/system/default/inputs.conf", "etc/apps/search/local/inputs.conf"],
    stanzas: [
      { name: "monitor:///var/log/app.log", file: 0, settings: [["index", "app", 2], ["host", "lab01", 1], ["password", "********", 0]] },
      { name: "default", file: 1, count: 4 },
    ],
  };
  it("names where each file sits", () => {
    expect(layerOf("etc/system/local/inputs.conf").label).toBe("system/local");
    expect(layerOf("etc/apps/search/default/props.conf")).toMatchObject({ kind: "app_default", app: "search" });
    expect(layerOf("etc/users/admin/search/local/savedsearches.conf")).toMatchObject({ kind: "user", user: "admin", app: "search" });
    expect(layerOf("etc/slave-apps/_cluster/local/indexes.conf").kind).toBe("cluster");
  });
  it("keeps btool's own attribution of each setting to its source file", () => {
    const e = effectiveOf(b);
    expect(e[0].settings[0]).toMatchObject({ key: "index", value: "app", file: "etc/apps/search/local/inputs.conf" });
    expect(e[0].settings[1].layer.label).toBe("system/default");
    expect(e[1]).toMatchObject({ name: "default", count: 4, settings: [] });
  });
  it("compares with what Splunk reports, never revealing or comparing hidden values", () => {
    const [s] = effectiveOf(b);
    const r = compareReported(s.settings, { index: "main", host: "lab01", password: "x" });
    expect(r[0].reported).toEqual({ state: "different", value: "main" });
    expect(r[1].reported).toEqual({ state: "same", value: "lab01" });
    expect(r[2].reported).toEqual({ state: "same", value: "********" });
    expect(compareReported(s.settings, {})[0].reported?.state).toBe("not_reported");
    expect(compareReported([{ ...s.settings[0], value: "true" }], { index: true })[0].reported?.state).toBe("same");
    expect(compareReported(s.settings, null)).toBe(s.settings);
  });
  it("flags only files changed after the last start, and only with a known start time", () => {
    const files = [{ path: "a", mtime: 200 }, { path: "b", mtime: 100 }, { path: "c", error: "refused" }];
    expect(changedSinceStart(files, 150)).toEqual(["a"]);
    expect(changedSinceStart(files, null)).toEqual([]);
  });
  it("finds Splunk's restart messages", () => {
    expect(restartMessages({ entry: [{ name: "restart_required", content: { message: "Splunk must be restarted for changes to take effect." } }, { name: "x", content: { message: "disk ok" } }] }))
      .toEqual(["Splunk must be restarted for changes to take effect."]);
    expect(restartMessages(null)).toEqual([]);
  });
});
