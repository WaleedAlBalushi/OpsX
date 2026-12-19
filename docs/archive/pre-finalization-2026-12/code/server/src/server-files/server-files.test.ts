import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { FS_HELPER, FS_INSTALLER, FS_READER } from "../operations/splunkctl-bundle";
import { fsConnectionProblem } from "./channel";
import { fsInstallCommand, fsInstallProblem } from "./install";
import { cleanFsPath, decodeFs, FsError, fsRequestArgv } from "./protocol";

const deploy = (f: string) => readFileSync(resolve(__dirname, "../../../deploy/server-files", f), "utf8");
const answer = (o: unknown, exitCode = 0) => ({ exitCode, stdout: `OPSXFS1 ${deflateSync(Buffer.from(JSON.stringify(o))).toString("base64")}\n`, stderr: "" });

describe("Server files: paths", () => {
  it("takes paths relative to / anywhere in the file system", () => {
    expect(cleanFsPath("")).toBe("");
    expect(cleanFsPath("/etc/nginx/nginx.conf")).toBe("etc/nginx/nginx.conf");
    expect(cleanFsPath("home/alice/My Documents/notes.txt")).toBe("home/alice/My Documents/notes.txt");
    expect(cleanFsPath("var/log/syslog")).toBe("var/log/syslog");
  });
  it("refuses traversal, control characters, /proc /sys /dev /run and never-shown files", () => {
    for (const p of ["etc/../root", "etc/./x", "a\nb", "proc/self/environ", "sys/kernel", "dev/sda", "run/secrets/x", "etc/shadow",
      "home/alice/.ssh/id_rsa", "root/.bash_history", 5, null])
      expect(() => cleanFsPath(p as string), String(p)).toThrow(FsError);
  });
});

describe("Server files: talking to the reader", () => {
  it("sends one verb and one base64url argument", () => {
    const [v, a] = fsRequestArgv("read", { path: "etc/hosts" });
    expect(v).toBe("read");
    expect(a).toMatch(/^[A-Za-z0-9_-]+$/);
  });
  it("decodes answers and keeps permission-denied apart from refusals", () => {
    expect(decodeFs(answer({ path: "etc", entries: [] }))).toEqual({ path: "etc", entries: [] });
    expect(() => decodeFs(answer({ error: "permission denied: the reader user can't read this file", code: "denied" }, 2))).toThrow(/^Permission denied: the reader user can't read this file\.$/);
    try {
      decodeFs(answer({ error: "protected (key, credential or history file)", code: "refused" }, 2));
    } catch (e) {
      expect((e as FsError).code).toBe("refused");
    }
    expect(() => decodeFs({ exitCode: 3, stdout: "", stderr: "not set up: python3 not found" })).toThrow(/isn't set up/);
    expect(() => decodeFs({ exitCode: 0, stdout: "OPSXCONF1 x", stderr: "" })).toThrow(/not as the OpsX file reader/);
  });
  it("uses only its own document or user", () => {
    expect(fsConnectionProblem({ kind: "aws_ssm", settings: { document: "OpsX-FileRead" }, username: null })).toBeNull();
    expect(fsConnectionProblem({ kind: "aws_ssm", settings: { document: "OpsX-Diagnostic" }, username: null })).toMatch(/OpsX-FileRead/);
    expect(fsConnectionProblem({ kind: "aws_ssm", settings: { document: "OpsX-SplunkConfig" }, username: null })).toMatch(/OpsX-FileRead/);
    expect(fsConnectionProblem({ kind: "ssh", settings: null, username: "opsx-fsread" })).toBeNull();
    expect(fsConnectionProblem({ kind: "ssh", settings: null, username: "root" })).toMatch(/opsx-fsread/);
  });
});

describe("Server files: install command", () => {
  it("the bundled files equal deploy/server-files (else run deploy/splunk-control/bundle.sh)", () => {
    expect(FS_READER).toBe(deploy("opsx-fsread"));
    expect(FS_HELPER).toBe(deploy("fsread.py"));
    expect(FS_INSTALLER).toBe(deploy("install.sh"));
  });
  it("writes three files, checks two hashes and passes the scope as single-quoted arguments", () => {
    const c = fsInstallCommand({ roots: ["/etc", "/var/log"], deny: ["/srv/private"], groups: ["adm"], hidden: false });
    expect(c).toContain("<<'OPSX_FSREAD_EOF'\n#!/usr/bin/env bash\n# OpsX server file reader");
    const last = c.trim().split("\n").pop()!;
    expect(last.match(/[0-9a-f]{64} {2}\/root\/opsx-fsread-setup\//g)).toHaveLength(2);
    expect(last).toMatch(/install\.sh '--root' '\/etc' '--root' '\/var\/log' '--deny' '\/srv\/private' '--group' 'adm' '--no-hidden'$/);
    expect(fsInstallCommand({}).trim().split("\n").pop()).toMatch(/install\.sh$/);
  });
  it("refuses unsafe paths and root-equivalent groups", () => {
    expect(fsInstallProblem({ roots: ["etc"] })).toMatch(/absolute/);
    expect(fsInstallProblem({ roots: ["/etc/../root"] })).toMatch(/absolute/);
    expect(fsInstallProblem({ roots: ["/etc'; id"] })).toMatch(/absolute/);
    for (const g of ["root", "docker", "sudo", "wheel", "disk", "shadow"]) expect(fsInstallProblem({ groups: [g] })).toMatch(/root-level/);
    expect(fsInstallProblem({ groups: ["adm", "splunk"] })).toBeNull();
    expect(fsInstallProblem({ sshKey: "not a key" })).toMatch(/public key/);
  });
});
