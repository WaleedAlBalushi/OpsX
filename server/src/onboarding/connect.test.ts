import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { gunzipSync } from "node:zlib";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { inspectDocument } from "../execution/ssm-documents";

// The one connection command (ADR-0021), pasted for real and run in a real terminal against a stand-in for the AWS CLI
// (test/fixtures/fake-aws.py), because it is what an administrator runs in a real account.
process.env.OPSX_MASTER_KEY ??= Buffer.alloc(32, 7).toString("base64");

vi.setConfig({ testTimeout: 90_000 }); // each run starts a terminal and dozens of small processes

type Kit = typeof import("./aws-kit");
type Link = typeof import("./splunk-link");
let kit: Kit, link: Link;
const ACCOUNT = "123456789012";
const SESSION = "11111111-1111-4111-8111-111111111111";
let keys: import("./splunk-link").SessionKeys;
let command: (over?: Partial<import("./aws-kit").CommandInput>) => string;
beforeAll(async () => {
  kit = await import("./aws-kit");
  link = await import("./splunk-link");
  keys = link.newSessionKeys();
  command = (over = {}) => kit.connectCommand({ session: SESSION, principal: null, host: { instance: "i-0aaaaaaaaaaaaaaaa", region: "eu-north-1" }, known: ["999999999999"], linked: [S1], publicPem: link.publicOf(keys.pem), sshPublic: link.sshPublicOf(keys.ssh), ...over });
});

/** A terminal that answers when a question appears: [[part of the question, answer], …]. */
const DRIVER = `
import json, os, pty, select, sys, time
steps = json.loads(os.environ["ANSWERS"])
pid, fd = pty.fork()
if pid == 0:
    os.execvp(sys.argv[1], sys.argv[1:])
out = ""
end = time.time() + 40
while time.time() < end:
    try:
        if select.select([fd], [], [], 0.2)[0]:
            out += os.read(fd, 65536).decode("utf-8", "replace")
    except OSError:
        break
    at = next((i for i, (q, _) in enumerate(steps) if q in out), None)
    if at is not None:
        q, a = steps.pop(at)
        out = out.replace(q, "<asked>" + q[:3] + "\\u2026", 1)
        os.write(fd, (a + "\\n").encode())
print(out)
sys.exit(os.waitstatus_to_exitcode(os.waitpid(pid, 0)[1]))
`;

const server = (id: string, name: string, over: Record<string, unknown> = {}) => ({ InstanceId: id, region: "eu-north-1", State: { Name: "running" }, PrivateIpAddress: "10.0.0.9", VpcId: "vpc-1", SecurityGroups: [{ GroupId: `sg-${name}` }], Tags: [{ Key: "Name", Value: name }], ...over });
const OPSX = "i-0aaaaaaaaaaaaaaaa", S1 = "i-0bbbbbbbbbbbbbbbb", S2 = "i-0cccccccccccccccc";

function world(over: Record<string, unknown> = {}) {
  const dir = mkdtempSync(join(tmpdir(), "opsx-connect-"));
  mkdirSync(join(dir, "bin"));
  copyFileSync(resolve(__dirname, "../../test/fixtures/fake-aws.py"), join(dir, "bin/aws"));
  chmodSync(join(dir, "bin/aws"), 0o755);
  writeFileSync(join(dir, "bin/session-manager-plugin"), "#!/bin/sh\n");
  chmodSync(join(dir, "bin/session-manager-plugin"), 0o755);
  writeFileSync(join(dir, "calls"), "");
  writeFileSync(join(dir, "world.json"), JSON.stringify({ account: ACCOUNT, instances: [server(OPSX, "opsx", { PrivateIpAddress: "10.0.0.5" }), server(S1, "splunk-01"), server(S2, "splunk-02", { profile: "Own" }), server("i-0dddddddddddddddd", "web", {})], roles: ["Own"], online: [S2], splunk: [S1, S2], ...over }));
  const env = { ...process.env, HOME: dir, FAKE_STATE: dir, PATH: `${join(dir, "bin")}:${process.env.PATH}`, AWS_EXECUTION_ENV: "CloudShell", AWS_REGION: "eu-north-1" };
  // The paste itself: unpacks, then stops at once because this place is "Azure Cloud Shell".
  const paste = (cmd = command(), extra: Record<string, string> = { ACC_CLOUD: "AZUREPUBLICCLOUD", AWS_EXECUTION_ENV: "" }) => spawnSync("bash", [], { input: cmd, env: { ...env, ...extra }, cwd: dir, encoding: "utf8" });
  const run = (answers: Array<[string, string]>, ...args: string[]) => {
    const f = join(dir, "opsx-connect/params.json");
    writeFileSync(f, JSON.stringify({ ...(JSON.parse(readFileSync(f, "utf8")) as object), poll: 0, wait: 2 })); // no waiting in tests
    const r = spawnSync("python3", ["-c", DRIVER, "python3", join(dir, "opsx-connect/connect.py"), ...args], { env: { ...env, ANSWERS: JSON.stringify(answers) }, cwd: dir, encoding: "utf8", timeout: 60_000 });
    return { code: r.status, out: r.stdout + r.stderr };
  };
  const state = () => JSON.parse(readFileSync(join(dir, "world.json"), "utf8")) as Record<string, any>;
  const calls = () => readFileSync(join(dir, "calls"), "utf8").split("\n").filter(Boolean);
  return { dir, paste, run, state, calls, clear: () => writeFileSync(join(dir, "calls"), "") };
}
const CHANGES = /create-|update-|delete-|put-|deploy|associate-|attach-|add-|modify-|authorize-|send-command|start-session/;
const YES: Array<[string, string]> = [["(Enter = none)", "2,3"], ["the strictest)", "lab"], ["Read costs too", "n"], ["start, stop or restart it?", "y"], ["configuration files later", "y"], ["Continue?", "y"], ["Allow TCP 8089 to splunk-01", "y"], ["Allow TCP 8089 to splunk-02", "y"]];

describe("the one command", () => {
  it("is one line that fits in what CloudShell takes", () => {
    const c = command({ principal: `arn:aws:iam::${ACCOUNT}:role/${"a-long-role-name-".repeat(3)}`, known: Array(5).fill(ACCOUNT) as string[] });
    expect(c).not.toContain("\n");
    expect(c.split("'")).toHaveLength(7); // three quoted parts, nothing that ends them early
    expect(c.length).toBeLessThan(kit.COMMAND_LIMIT);
    console.info(`The connection command: ${c.length} of ${kit.COMMAND_LIMIT} characters.`);
  });
  it("carries exactly the repository's script and agents, and no secret", () => {
    const w = world();
    const r = w.paste();
    expect(r.stdout).toContain("This is Azure Cloud Shell. OpsX can't connect that yet; nothing was changed.");
    expect(w.calls()).toEqual([]);
    const root = resolve(__dirname, "../../../deploy");
    const files = JSON.parse(execFileSync("python3", ["-Bc", "import json,sys;sys.path.insert(0,sys.argv[1]);import bundle;print(json.dumps(bundle.FILES))", join(root, "connect")], { encoding: "utf8" })) as Record<string, string>;
    expect(Object.keys(files).length).toBeGreaterThan(15);
    // Out of date? Run deploy/splunk-control/bundle.sh.
    for (const [a, b] of Object.entries(files)) expect(readFileSync(join(w.dir, "opsx-connect", a), "utf8"), a).toBe(readFileSync(join(root, b), "utf8"));
    const params = readFileSync(join(w.dir, "opsx-connect/params.json"), "utf8");
    expect(params).not.toContain(process.env.OPSX_MASTER_KEY);
    expect(params + command()).not.toMatch(/PRIVATE KEY-----(\\n|\n)[A-Za-z0-9+/]{20}/);
  });
  it("starts nothing when the paste was cut off or changed", () => {
    const w = world();
    const c = command();
    for (const bad of [c.slice(0, c.length - 500), c.slice(0, 30_000) + c.slice(30_040), c.replace(/(.{20000}.)./, "$1~")]) {
      const r = w.paste(bad);
      expect(r.stdout).not.toContain("Azure");
      expect(r.status === 0 && existsSync(join(w.dir, "opsx-connect/connect.py"))).toBe(false);
    }
  });
});

describe("the script in an AWS account", () => {
  it("connects the account and both Splunk servers from one run, and says everything first", () => {
    const w = world();
    w.paste();
    const r = w.run(YES);
    expect(r.code, r.out).toBe(0);
    const s = w.state();
    expect(s.stack).toEqual(expect.arrayContaining(["Cost=no", "Control=yes", "Change=yes", expect.stringMatching(/^Principal=arn:aws:iam::123456789012:role\/OpsX-Server-/)]));
    expect(s.tagged).toEqual([S1, S2]); // not the OpsX server, not "web"
    expect(s.instances[0].profile).toMatch(/^OpsX-Server-/); // OpsX had no role
    expect(s.instances[1].profile).toMatch(/^OpsX-Managed-/); // splunk-01 wasn't in Systems Manager
    expect(s.instances[2].profile).toBe("Own"); // splunk-02 was: its role is left alone
    expect(Object.keys(s.docs).sort()).toEqual(["OpsX-FileRead", "OpsX-Install-Files", "OpsX-Install-Recovery", "OpsX-Install-Splunk", "OpsX-Install-SplunkChange", "OpsX-RecoveryExport", "OpsX-SplunkConfig", "OpsX-SplunkConfigApply", "OpsX-SplunkControl"]);
    expect(s.linked).toEqual([S1, S2]);
    expect(s.rules["sg-splunk-01"]).toEqual([{ IpProtocol: "tcp", FromPort: 8089, ToPort: 8089, UserIdGroupPairs: [{ GroupId: "sg-opsx", Description: "OpsX reads Splunk" }] }]);
    const reports = (s.reports as string[]).map((x) => kit.readReport(x));
    expect(reports.every(Boolean)).toBe(true);
    expect(reports.at(-1)).toMatchObject({ session: SESSION, stage: "done", account: ACCOUNT, regions: ["eu-north-1"], cost: false, change: true, environment: "lab", servers: [{ id: S1, name: "splunk-01", state: "ready" }, { id: S2, state: "ready" }] });
    // Every change was announced before the question.
    const plan = r.out.slice(r.out.indexOf("This will create or update"), r.out.indexOf("OpsX's role:"));
    for (const x of ["instance metadata set to IMDSv2 only", "IAM roles OpsX may use", "the tag opsx-enroll=allowed on splunk-01, splunk-02", "Attach a role to splunk-01"]) expect(plan).toContain(x);
    w.clear();
    // Enter: no new token where OpsX holds the connection (splunk-01), a new one where it doesn't (splunk-02).
    const again = w.run([...YES, ["was linked before. Make a new Splunk token for OpsX? [y/N]", ""], ["no connection for it now. Make a new Splunk token for OpsX? [Y/n]", ""]]);
    expect(again.code, again.out).toBe(0);
    expect(w.calls().filter((c) => /create-document|update-document|create-role|associate-|authorize-/.test(c))).toEqual([]);
    expect(w.calls().filter((c) => c.includes("start-session"))).toEqual([expect.stringContaining(S2)]);
  });
  it("gets over an AWS that doesn't know the new role yet, and leaves a late server to OpsX", () => {
    const w = world({ failDeploy: true, online: [], splunk: [S2] });
    w.paste();
    const r = w.run([["(Enter = none)", "3"], ["the strictest)", "lab"], ["Read costs too", "n"], ["start, stop or restart it?", "n"], ["configuration files later", "n"], ["Continue?", "y"]]);
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain("trying again");
    expect(w.calls().filter((c) => c.startsWith("cloudformation delete-stack"))).toHaveLength(1);
    expect(w.state().stack).toContain("Change=no");
    expect(w.state().linked).toBeUndefined();
    expect(kit.readReport((w.state().reports as string[]).at(-1)!)).toMatchObject({ stage: "done", servers: [{ id: S2, state: "ready", detail: "not in Systems Manager yet" }] });
  });
  it("changes nothing before the yes", () => {
    const w = world();
    w.paste();
    const r = w.run([["(Enter = none)", "all"], ["the strictest)", ""], ["Read costs too", ""], ["start, stop or restart it?", ""], ["configuration files later", ""], ["Continue?", ""]]);
    expect(r.code).toBe(1);
    expect(r.out).toContain("Nothing was changed.");
    expect(w.calls().filter((c) => CHANGES.test(c))).toEqual([]);
  });
  it("connects an account without servers, and calls an unnamed environment production", () => {
    const w = world();
    w.paste();
    expect(w.run([["(Enter = none)", ""], ["the strictest)", ""], ["Read costs too", "n"], ["Continue?", "y"]]).code).toBe(0);
    const s = w.state();
    expect([s.docs, s.tagged, s.linked]).toEqual([{}, undefined, undefined]);
    expect(kit.readReport((s.reports as string[]).at(-1)!)).toMatchObject({ stage: "done", environment: "production", servers: [] });
  });
  it("never touches a document it didn't create, and tells OpsX why it stopped", () => {
    const w = world({ docs: { "OpsX-FileRead": { content: '{"someone":"else"}', tag: "other" } } });
    w.paste();
    const r = w.run(YES);
    expect(r.code).toBe(1);
    expect(w.state().docs["OpsX-FileRead"].content).toBe('{"someone":"else"}');
    expect(kit.readReport((w.state().reports as string[]).at(-1)!)).toMatchObject({ stage: "failed", message: expect.stringContaining("OpsX didn't create it") });
  });
  it("gives a line to paste when OpsX runs in another account", () => {
    const w = world();
    w.paste(command({ principal: "arn:aws:iam::222222222222:role/OpsX", host: null }));
    const r = w.run([["(Enter = none)", ""], ["the strictest)", "test"], ["Read costs too", "n"], ["Continue?", "y"]]);
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain("sts:AssumeRole");
    expect(link.readAnswer(/OPSXHOST1\.\S+/.exec(r.out)![0], SESSION)).toEqual({ kind: "aws", account: ACCOUNT, region: "eu-north-1" });
    expect(w.calls().some((c) => c.startsWith("iam put-role-policy"))).toBe(false);
  });
});

describe("the script on an AWS server", () => {
  it("says CloudShell is the better place, and changes nothing unless told to go on", () => {
    const py = `
import sys, json, pathlib
sys.path.insert(0, sys.argv[1])
import connect as c
c.os.geteuid = lambda: 0
c.ec2_identity = lambda: {"instance": "${S1}", "region": "eu-north-1", "account": "${ACCOUNT}"}
c.has_splunk = lambda: True
asked = []
c.ask = lambda q, default=False: asked.append(q) or False
try:
    c.connect_server()
except c.Stop as e:
    print("STOP", e, len(asked))
`;
    const w = world();
    w.paste();
    const r = spawnSync("python3", ["-Bc", py, join(w.dir, "opsx-connect")], { encoding: "utf8", env: { ...process.env, HOME: w.dir } });
    expect(r.stdout).toContain(`This is a server in AWS account ${ACCOUNT}`);
    expect(r.stdout).toMatch(/STOP Nothing was changed\. Open AWS CloudShell.* 1$/m);
  });
});

describe("what it would create", () => {
  it("--review writes documents OpsX recognises, within AWS's 64 KB, that accept two words and unpack to OpsX's files", () => {
    const w = world();
    w.paste();
    expect(w.run([], "--review").out).toContain("Nothing was changed");
    expect(w.calls()).toEqual([]);
    for (const d of Object.values(kit.SERVER_DOCS)) {
      const channel = readFileSync(join(w.dir, "opsx-review", `${d.channel}.json`), "utf8");
      expect(inspectDocument(d.channel, channel).ok, d.channel).toBe(true);
      const text = readFileSync(join(w.dir, "opsx-review", `${d.installer}.json`), "utf8");
      expect(Buffer.byteLength(text), d.installer).toBeLessThan(64 * 1024);
      const doc = JSON.parse(text) as { parameters: { commandLine: { allowedPattern: string } }; mainSteps: Array<{ inputs: { runCommand: string[] } }> };
      const re = new RegExp(doc.parameters.commandLine.allowedPattern);
      expect(["'check'", "'install'"].every((x) => re.test(x))).toBe(true);
      for (const bad of ["'install'; id", "install", "'remove'", "'install' 'x'", "$(id)"]) expect(re.test(bad), bad).toBe(false);
      const run = doc.mainSteps[0]!.inputs.runCommand.join("\n");
      expect(run.replace("{{ commandLine }}", "")).not.toContain("{{"); // SSM would read it as a parameter
      expect(execFileSync("bash", ["-n"], { input: run.replace("{{ commandLine }}", "'check'") }).length).toBe(0);
      const files = [...run.matchAll(/gzip -dc > "\$D\/(\S+)"\n([\s\S]*?)\nOPSXB64/g)];
      expect(files.length).toBeGreaterThanOrEqual(3);
      for (const [, f, b64] of files) expect(run).toContain(`echo '${createHash("sha256").update(gunzipSync(Buffer.from(b64!.replace(/\n/g, ""), "base64"))).digest("hex")}  ${f}' | sha256sum -c`);
    }
  });
  it("gives narrow roles: an external id, no wildcard action, no right to change a document, changes only when allowed", () => {
    const t = kit.iamTemplate() as { Resources: Record<string, { Condition?: string; Properties: { AssumeRolePolicyDocument: { Statement: Array<Record<string, any>> }; Policies: any[] } }> };
    for (const r of Object.values(t.Resources)) {
      const trust = r.Properties.AssumeRolePolicyDocument.Statement;
      expect(trust).toHaveLength(1);
      expect(trust[0]!.Principal).toEqual({ AWS: { Ref: "Principal" } });
      expect(trust[0]!.Condition.StringEquals["sts:ExternalId"]).toHaveLength(40);
      expect(JSON.stringify(r.Properties.Policies).replace(/\s/g, "").length).toBeLessThan(10_240); // AWS limit for inline role policies
      for (const p of r.Properties.Policies.map((x) => x["Fn::If"]?.[1] ?? x)) for (const s of p.PolicyDocument.Statement) for (const a of [s.Action].flat()) expect(a).toMatch(/^[a-z0-9-]+:[A-Za-z][A-Za-z0-9*]+$/);
    }
    const [base, control, change] = t.Resources.ServersRole!.Properties.Policies;
    expect(JSON.stringify(base)).toContain("ssm:resourceTag/opsx-enroll");
    expect(JSON.stringify([base, control, change])).not.toMatch(/AWS-RunShellScript|ssm:(Create|Update|Delete)/);
    expect(JSON.stringify(base)).not.toMatch(/SplunkControl|SplunkConfigApply|SplunkChange/);
    expect(control["Fn::If"][0]).toBe("Control");
    expect(JSON.stringify(control)).not.toMatch(/Install|ConfigApply/); // the control document and nothing else
    expect(change["Fn::If"][0]).toBe("Change");
    expect(JSON.stringify(change)).not.toContain("SplunkControl");
    expect(t.Resources.CostRole!.Condition).toBe("Cost");
  });
});

describe("what comes back", () => {
  it("reads only a real report, field by field", () => {
    const good = { v: 1, s: SESSION, stage: "done", account: ACCOUNT, regions: ["eu-north-1", "x; rm"], cost: true, change: "yes", env: "space", servers: [{ i: S1, r: "eu-north-1", n: "a", ip: "10.0.0.1", s: "ready", d: "" }, { i: "nope", r: "eu-north-1", s: "ready" }], msg: "m" };
    expect(kit.readReport(JSON.stringify(good))).toMatchObject({ regions: ["eu-north-1"], cost: true, change: false, environment: "production", servers: [{ id: S1 }] });
    for (const bad of ["x", "null", "{}", JSON.stringify({ ...good, stage: "hacked" }), JSON.stringify({ ...good, account: "1" })]) expect(kit.readReport(bad)).toBeNull();
  });
  it("reads a server's line only for its own session", () => {
    const body = { kind: "server", name: "web-01", os: "Ubuntu", ips: ["10.1.1.1", "$(id)"], port: 22, keys: ["SHA256:" + "A".repeat(43), "x"], ec2: null, splunk: "evil", hasSplunk: true, env: "lab", s: SESSION };
    const line = execFileSync("python3", ["-c", "import base64,gzip,sys;print('OPSXHOST1.'+base64.urlsafe_b64encode(gzip.compress(sys.stdin.buffer.read())).decode().rstrip('='))"], { input: JSON.stringify(body), encoding: "utf8" });
    expect(link.readAnswer(line, SESSION)).toEqual({ kind: "server", name: "web-01", os: "Ubuntu", ips: ["10.1.1.1"], port: 22, keys: ["SHA256:" + "A".repeat(43)], ec2: null, splunk: null, hasSplunk: true, control: false, environment: "lab" });
    expect(() => link.readAnswer(line, "22222222-2222-4222-8222-222222222222")).toThrow(/another connection/);
    expect(() => link.readAnswer(line.slice(0, 60), SESSION)).toThrow(/missing/);
    expect(() => link.readAnswer("hello", SESSION)).toThrow(/OPSXHOST1/);
  });
});
