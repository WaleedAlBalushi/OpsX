import { execFileSync, spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { inspectDocument } from "../execution/ssm-documents";

// The one connection command (ADR-0021), pasted for real and run in a real terminal against a stand-in for the AWS CLI
// (test/fixtures/fake-aws.py), because it is what an administrator runs in a real account.
process.env.OPSX_MASTER_KEY ??= Buffer.alloc(32, 7).toString("base64");

vi.setConfig({ testTimeout: 90_000, hookTimeout: 60_000 }); // each run starts a terminal and dozens of small processes

type Kit = typeof import("./aws-kit");
type Link = typeof import("./splunk-link");
let kit: Kit, link: Link;
const ACCOUNT = "123456789012";
const SESSION = "11111111-1111-4111-8111-111111111111";
const IAT = Math.floor(Date.now() / 1000);
const token = () => kit.enrollToken(SESSION, IAT);
let keys: import("./splunk-link").SessionKeys;
let command: (over?: Partial<import("./aws-kit").CommandInput>) => string;
beforeAll(async () => {
  kit = await import("./aws-kit");
  link = await import("./splunk-link");
  keys = link.newSessionKeys();
  command = (over = {}) => kit.offlineCommand({ session: SESSION, principal: null, host: { instance: "i-0aaaaaaaaaaaaaaaa", region: "eu-north-1" }, known: ["999999999999"], linked: [S1], publicPem: link.publicOf(keys.pem), sshPublic: link.sshPublicOf(keys.ssh), ...over }, IAT);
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
  // Two questions every path may ask: Enter takes their default (commands yes, managing EC2 no).
  const DEFAULTS: Array<[string, string]> = [["run read-only diagnostic commands", ""], ["manage EC2 here", ""]];
  const run = (answers: Array<[string, string]>, ...args: string[]) => {
    const f = join(dir, "opsx-connect/params.json");
    writeFileSync(f, JSON.stringify({ ...(JSON.parse(readFileSync(f, "utf8")) as object), poll: 0, wait: 2 })); // no waiting in tests
    const r = spawnSync("python3", ["-c", DRIVER, "python3", join(dir, "opsx-connect/connect.py"), ...args], { env: { ...env, ANSWERS: JSON.stringify([...answers, ...DEFAULTS.filter(([q]) => !answers.some(([a]) => a === q))]) }, cwd: dir, encoding: "utf8", timeout: 60_000 });
    return { code: r.status, out: r.stdout + r.stderr };
  };
  const state = () => JSON.parse(readFileSync(join(dir, "world.json"), "utf8")) as Record<string, any>;
  const calls = () => readFileSync(join(dir, "calls"), "utf8").split("\n").filter(Boolean);
  return { dir, paste, run, state, calls, clear: () => writeFileSync(join(dir, "calls"), "") };
}
const CHANGES = /create-|update-|delete-|put-|deploy|associate-|attach-|add-|modify-|authorize-|send-command|start-session/;
const YES: Array<[string, string]> = [["(Enter = none)", "2,3"], ["the strictest)", "lab"], ["Read costs too", "n"], ["start, stop or restart it?", "y"], ["configuration files later", "y"], ["Continue?", "y"], ["Allow TCP 8089 to splunk-01", "y"], ["Allow TCP 8089 to splunk-02", "y"]];

describe("the one command", () => {
  it("is two lines, each within what CloudShell takes, and only the second carries the enrollment code", () => {
    // The most OpsX ever puts in: 100 connected servers, each with two host keys (fingerprints don't compress).
    const fp = (s: string) => createHash("sha256").update(s).digest("base64").slice(0, 16);
    const servers = Array.from({ length: 100 }, (_, n): import("./aws-kit").KnownServer => [`i-0${String(n).padStart(16, "0")}`, [fp(`a${n}`), fp(`b${n}`)], "p", 15, fp(`k${n}`)]);
    const over = { principal: `arn:aws:iam::${ACCOUNT}:role/${"a-long-role-name-".repeat(3)}`, known: Array(5).fill(ACCOUNT) as string[], servers, envs: { [ACCOUNT]: "production" } };
    const [a, b] = kit.offlineParts({ session: SESSION, principal: null, host: null, known: [], linked: [S1], publicPem: link.publicOf(keys.pem), sshPublic: link.sshPublicOf(keys.ssh), ...over }, IAT);
    for (const p of [a, b]) {
      expect(p).not.toContain("\n");
      expect(p.length).toBeLessThan(kit.COMMAND_LIMIT);
    }
    expect(a.split("'")).toHaveLength(3); // one quoted part, nothing that ends it early
    expect(b.split("'")).toHaveLength(7);
    expect(a).not.toContain(kit.enrollToken(SESSION, IAT));
    console.info(`The offline command: ${a.length} + ${b.length} characters, each of ${kit.COMMAND_LIMIT} at most.`);
  });
  it("starts nothing when part 2 comes without part 1", () => {
    const w = world();
    const r = w.paste(command().split("\n")[1]);
    expect(r.stdout + r.stderr).toContain("paste part 1 first");
    expect(existsSync(join(w.dir, "opsx-connect/connect.py"))).toBe(false);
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
    for (const bad of [c.slice(0, c.length - 500), c.slice(0, 30_000) + c.slice(30_040), c.slice(0, 20001) + (c[20001] === "~" ? "!" : "~") + c.slice(20002)]) {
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
    expect(s.stack).toEqual(expect.arrayContaining(["Cost=no", "Control=yes", "Change=yes", "Commands=yes", expect.stringMatching(/^Principal=arn:aws:iam::123456789012:role\/OpsX-Server-/)]));
    expect(s.tagged).toEqual([S1, S2]); // not the OpsX server, not "web"
    expect(s.instances[0].profile).toMatch(/^OpsX-Server-/); // OpsX had no role
    expect(s.instances[1].profile).toMatch(/^OpsX-Managed-/); // splunk-01 wasn't in Systems Manager
    expect(s.instances[2].profile).toBe("Own"); // splunk-02 was: its role is left alone
    expect(Object.keys(s.docs).sort()).toEqual(["OpsX-Commands", "OpsX-FileRead", "OpsX-Install-Diagnostic", "OpsX-Install-Files", "OpsX-Install-Recovery", "OpsX-Install-Splunk", "OpsX-Install-SplunkChange", "OpsX-RecoveryExport", "OpsX-SplunkConfig", "OpsX-SplunkConfigApply", "OpsX-SplunkControl"]);
    expect(s.linked).toEqual([S1, S2]);
    expect(s.rules["sg-splunk-01"]).toEqual([{ IpProtocol: "tcp", FromPort: 8089, ToPort: 8089, UserIdGroupPairs: [{ GroupId: "sg-opsx", Description: "OpsX reads Splunk" }] }]);
    // Every report carries the command's enrollment code as a MAC; with another code OpsX doesn't read it.
    expect((s.reports as string[]).every((x) => kit.verified(x.slice(64), x.slice(0, 64), [token()]) !== null)).toBe(true);
    expect(kit.verified((s.reports as string[])[0]!.slice(64), (s.reports as string[])[0]!.slice(0, 64), [kit.enrollToken(SESSION, IAT - 1)])).toBeNull();
    const reports = (s.reports as string[]).map((x) => kit.readReport(x.slice(64)));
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
  it("gives OpsX a separate management role only after its own yes, and keeps it apart from reading", () => {
    const w = world();
    w.paste();
    const r = w.run([...YES, ["manage EC2 here", "y"]]);
    expect(r.code, r.out).toBe(0);
    expect(r.out.slice(r.out.indexOf("This will create or update"), r.out.indexOf("OpsX's role:"))).toContain("a separate role to start, stop and reboot instances, tag and snapshot");
    const s = w.state();
    expect(s.mstack).toEqual([expect.stringMatching(/^Principal=arn:aws:iam::123456789012:role\/OpsX-Server-/), "Regions=eu-north-1", "Modify=no"]);
    expect(JSON.parse(s.mtemplate)).toEqual(JSON.parse(JSON.stringify(kit.manageTemplate())));
    expect(kit.readReport((s.reports as string[]).at(-1)!.slice(64))).toMatchObject({ stage: "done", commands: true, manage: true });
    // Run again without it: the role that is there is kept, with the larger one an admin allowed meanwhile.
    writeFileSync(join(w.dir, "world.json"), JSON.stringify({ ...s, mtemplate: "{}", mstack: [s.mstack[0], "Regions=eu-north-1,us-east-1", "Modify=yes"] }));
    w.paste(command({ principal: `arn:aws:iam::${ACCOUNT}:role/OpsX-Server-${kit.instanceTag()}`, envs: { [ACCOUNT]: "lab" }, servers: [[S1, [], "l", 1 | 2 | 8 | 16, null], [S2, [], "l", 1 | 2 | 8 | 16, null]] }));
    const u = w.run([["Apply these changes?", "y"]]);
    expect(u.out).toContain("Management roles (stack OpsX-Manage-");
    expect(w.state().mstack).toEqual([s.mstack[0], "Regions=eu-north-1,us-east-1", "Modify=yes"]);
  });
  it("says no to diagnostic commands: no document, no right and no program for them", () => {
    const w = world();
    w.paste();
    expect(w.run([...YES, ["run read-only diagnostic commands", "n"]]).code).toBe(0);
    expect(w.state().stack).toContain("Commands=no");
    expect(Object.keys(w.state().docs).filter((d) => /Command|Diagnostic/.test(d))).toEqual([]);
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
    expect(kit.readReport((w.state().reports as string[]).at(-1)!.slice(64))).toMatchObject({ stage: "done", servers: [{ id: S2, state: "ready", detail: "not in Systems Manager yet" }] });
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
    expect(kit.readReport((s.reports as string[]).at(-1)!.slice(64))).toMatchObject({ stage: "done", environment: "production", servers: [] });
  });
  it("never touches a document it didn't create, and tells OpsX why it stopped", () => {
    const w = world({ docs: { "OpsX-FileRead": { content: '{"someone":"else"}', tag: "other" } } });
    w.paste();
    const r = w.run(YES);
    expect(r.code).toBe(1);
    expect(w.state().docs["OpsX-FileRead"].content).toBe('{"someone":"else"}');
    expect(kit.readReport((w.state().reports as string[]).at(-1)!.slice(64))).toMatchObject({ stage: "failed", message: expect.stringContaining("OpsX didn't create it") });
  });
  it("gives a line to paste when OpsX runs in another account", () => {
    const w = world();
    w.paste(command({ principal: "arn:aws:iam::222222222222:role/OpsX", host: null }));
    const r = w.run([["(Enter = none)", ""], ["the strictest)", "test"], ["Read costs too", "n"], ["Continue?", "y"]]);
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain("sts:AssumeRole");
    expect(link.readAnswer(/OPSXHOST1\.\S+/.exec(r.out)![0], SESSION, [token()])).toEqual({ kind: "aws", account: ACCOUNT, region: "eu-north-1" });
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

describe("running it again where OpsX is connected (update and repair)", () => {
  const principal = () => `arn:aws:iam::${ACCOUNT}:role/OpsX-Server-${kit.instanceTag()}`;
  // splunk-01: OpsX's Splunk connection works; splunk-02: it exists but fails. Both with service control.
  const again = (flags2 = 1 | 8) => command({ principal: principal(), envs: { [ACCOUNT]: "lab" }, servers: [[S1, [], "l", 1 | 2 | 8, null], [S2, [], "l", flags2, null]] });
  const connected = () => {
    const w = world();
    w.paste();
    expect(w.run(YES).code).toBe(0);
    w.paste(again());
    w.clear();
    return w;
  };
  const versions = (dir: string) => JSON.parse(execFileSync("python3", ["-Bc", "import json,sys;sys.path.insert(0,sys.argv[1]);import connect as c;print(json.dumps({n: c.installer_version(n) for n in c.BUNDLES}))", join(dir, "opsx-connect")], { encoding: "utf8" })) as Record<string, string>;
  const setWorld = (dir: string, over: Record<string, unknown>) => writeFileSync(join(dir, "world.json"), JSON.stringify({ ...(JSON.parse(readFileSync(join(dir, "world.json"), "utf8")) as object), ...over }));
  const quiet = (calls: string[]) => calls.filter((c) => CHANGES.test(c) && !c.startsWith("ssm put-parameter") && !(c.startsWith("ssm send-command") && c.includes("'check'")));

  it("in CloudShell: asks nothing answered before, shows only what differs, and keeps what works", () => {
    const w = connected();
    const r = w.run([["Apply these changes?", "y"]]);
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain("OpsX knows this account already (environment lab)");
    for (const q of ["(Enter = none)", "the strictest)", "Read costs too", "start, stop or restart it?", "configuration files later", "Make a new Splunk token"]) expect(r.out).not.toContain(q);
    expect(r.out).toMatch(/Up to date: IAM roles, OpsX's right to use its roles, SSM documents/);
    expect(r.out).toMatch(/splunk-02 .*: Splunk connection fails in OpsX → sign in once/);
    expect(r.out).not.toMatch(/splunk-01 .*: Splunk/);
    expect(r.out).toMatch(/not current → OpsX installs this version/);
    // Nothing was redeployed or re-created; only splunk-02 got its Splunk tools checked in and a sign-in.
    expect(quiet(w.calls())).toEqual([expect.stringMatching(new RegExp(`^ssm send-command --document-name OpsX-Install-Splunk --instance-ids ${S2} .*'install'`)), expect.stringMatching(new RegExp(`^ssm start-session .*--target ${S2}`))]);
    expect(w.calls().filter((c) => c.includes("start-session"))).toEqual([expect.stringContaining(S2)]);
    expect(kit.readReport((w.state().reports as string[]).at(-1)!.slice(64))).toMatchObject({ stage: "done", environment: "lab", control: true, change: true, servers: [{ id: S1, state: "ready" }, { id: S2, state: "ready" }] });
  });

  it("in CloudShell: when everything is current it changes nothing and asks nothing", () => {
    const w = connected();
    setWorld(w.dir, { have: versions(w.dir) });
    w.paste(again(1 | 2 | 8));
    w.clear();
    const r = w.run([]);
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain("Nothing needs changing");
    expect(r.out).not.toContain("Apply these changes?");
    expect(quiet(w.calls())).toEqual([]);
    expect(kit.readReport((w.state().reports as string[]).at(-1)!.slice(64))).toMatchObject({ stage: "done" });
  });

  it("in CloudShell: updates an older document of its own, nothing else; --change asks everything again", () => {
    const w = connected();
    const docs = w.state().docs as Record<string, { content: string; tag: string }>;
    setWorld(w.dir, { have: versions(w.dir), docs: { ...docs, "OpsX-FileRead": { ...docs["OpsX-FileRead"]!, content: '{"old":1}' } } });
    w.paste(again(1 | 2 | 8));
    w.clear();
    const r = w.run([["Apply these changes?", "y"]]);
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain("SSM documents in eu-north-1: OpsX-FileRead (newer version)");
    expect(quiet(w.calls())).toEqual([expect.stringMatching(/^ssm update-document --name OpsX-FileRead /), expect.stringMatching(/^ssm update-document-default-version --name OpsX-FileRead /)]);
    const c = w.run([["(Enter = none)", ""], ["the strictest)", ""], ["Read costs too", ""], ["Continue?", "n"]], "--change");
    expect(c.out).toContain("Which Linux servers may OpsX use?");
    expect(c.code).toBe(1);
  });

  // On a Linux server: the real decision code, with the installers, the Splunk sign-in and the disk replaced by stand-ins.
  const ON_SERVER = String.raw`
import json, pathlib, sys, tempfile
sys.path.insert(0, sys.argv[1])
import connect as c
case = sys.argv[2]
t = pathlib.Path(tempfile.mkdtemp())
c.INSTALLED = {n: {f: str(t / (n + f)) for f in files} for n, files in c.INSTALLED.items()}
for n, files in c.INSTALLED.items():
    for f, path in files.items():
        pathlib.Path(path).write_bytes(c.agent(c.BUNDLES[n][0][f]))
c.RECOVERY_CONF = str(t / "recovery.conf")
pathlib.Path(c.RECOVERY_CONF).write_text("SIGNING_KEY=\nSTORES=\n")
c.LINK_FILE = str(t / "link")
pathlib.Path(c.LINK_FILE).write_text("OPSXLINK1.old")
HELD = "HELDKEYFP0000000"
on_server = set() if case == "lost-key" else {HELD}
asked, installs = [], []
c.os.geteuid = lambda: 0
c.ec2_identity = lambda: None
c.has_splunk = lambda: True
c.host_keys = lambda: ["SHA256:" + "B" * 43]
c.authorized_fps = lambda user: on_server
c.ask = lambda q, default=False: asked.append(q) or True
c.ask_environment = lambda: asked.append("environment") or "lab"
def install(names, via_aws, key, control):
    installs.append([names, key, control])
    for n in names:
        for f, path in c.INSTALLED.get(n, {}).items():
            pathlib.Path(path).write_bytes(c.agent(c.BUNDLES[n][0][f]))
    if key:
        on_server.add(c.key_fp(c.P["ssh"].split()[1]))
    return True
c.install_local = install
c.sign_in = lambda: "OPSXLINK1.new"
c.run = lambda cmd: "port 22\n" if "sshd" in cmd[0] else "10.0.0.7"
flags = 1 | 4 | 8 | 16 | (0 if case == "splunk-fails" else 2)
c.P["servers"] = [] if case == "unknown" else [[None, ["B" * 16], "l", flags, HELD]]
if case == "outdated":
    with open(c.INSTALLED["OpsX-Install-Recovery"]["recover.py"], "ab") as f:
        f.write(b"# older\n")
try:
    c.connect_server()
except c.Stop as e:
    print("STOP", e)
print("ASKED " + json.dumps(asked))
print("INSTALLS " + json.dumps(installs))
`;
  const onServer = (w: ReturnType<typeof world>, which: string) => {
    const r = spawnSync("python3", ["-Bc", ON_SERVER, join(w.dir, "opsx-connect"), which], { encoding: "utf8", env: { ...process.env, HOME: w.dir } });
    const out = r.stdout + r.stderr;
    const line = /OPSXHOST1\.\S+/.exec(out)?.[0];
    return { out, asked: JSON.parse(/^ASKED (.*)$/m.exec(out)![1]!) as string[], installs: JSON.parse(/^INSTALLS (.*)$/m.exec(out)![1]!) as unknown[], answer: line ? (link.readAnswer(line, SESSION, [token()]) as import("./splunk-link").HostAnswer) : null };
  };

  it("on a server: everything current, it asks nothing, installs nothing and keeps OpsX's SSH key and Splunk token", () => {
    const w = world();
    w.paste();
    const r = onServer(w, "current");
    expect(r.out).toContain("OpsX knows this server already (environment lab, service control on)");
    expect(r.out).toContain("Nothing needs changing here.");
    expect([r.asked, r.installs]).toEqual([[], []]);
    expect(r.answer).toMatchObject({ update: true, sshKept: true, environment: "lab", control: true, splunk: null, hasSplunk: true });
  });
  it("on a server: an older agent is updated after one question, with the SSH keys left as they are", () => {
    const w = world();
    w.paste();
    const r = onServer(w, "outdated");
    expect(r.out).toContain("Discovery and backup agent: older files → this version");
    expect(r.out).toContain("Up to date: File reader, Splunk tools, Diagnostic commands, SSH access (OpsX's key stays), Splunk sign-in");
    expect(r.asked).toEqual(["Apply these changes?"]);
    expect(r.installs).toEqual([[["OpsX-Install-Recovery"], false, true]]);
    expect(r.out).toContain("Checked: everything is current.");
    expect(r.answer).toMatchObject({ update: true, sshKept: true });
  });
  it("on a server: a failing Splunk connection or a missing key is repaired, with this run's key everywhere", () => {
    const w = world();
    w.paste();
    for (const which of ["splunk-fails", "lost-key"]) {
      const r = onServer(w, which);
      expect(r.asked, which).toEqual(["Apply these changes?"]);
      expect(r.installs, which).toEqual([[["OpsX-Install-Recovery", "OpsX-Install-Files", "OpsX-Install-Splunk", "OpsX-Install-Diagnostic"], true, true]]);
      expect(r.out).toContain(which === "lost-key" ? "OpsX's key isn't on this server" : "OpsX's connection to it fails → sign in once");
      expect(r.answer, which).toMatchObject({ update: true, sshKept: false, splunk: which === "splunk-fails" ? "OPSXLINK1.new" : null });
    }
  });
  it("on a server OpsX doesn't know: the full set of questions, as before", () => {
    const w = world();
    w.paste();
    const r = onServer(w, "unknown");
    expect(r.asked).toEqual(["Continue?", "environment", expect.stringContaining("start, stop or restart"), expect.stringContaining("read-only diagnostic commands")]);
    expect(r.answer).toMatchObject({ update: false, sshKept: false });
  });
});

describe("backup storage on S3 in the same command (ADR-0016 amendment 4)", () => {
  const B = "opsx-backups-lab-2026";
  const RULES = [
    { ID: "opsx-exports-expire", Status: "Enabled", Filter: { Prefix: "exports/" }, Expiration: { Days: 1 } },
    { ID: "opsx-abort-unfinished-uploads", Status: "Enabled", Filter: { Prefix: "" }, AbortIncompleteMultipartUpload: { DaysAfterInitiation: 1 } },
    { ID: "opsx-old-versions", Status: "Enabled", Filter: { Prefix: "" }, NoncurrentVersionExpiration: { NoncurrentDays: 30 }, Expiration: { ExpiredObjectDeleteMarker: true } },
  ];
  const ASK = "Number (Enter = no backup storage now)";
  const report = (w: ReturnType<typeof world>) => kit.readReport((w.state().reports as string[]).at(-1)!.slice(64))!;

  it("lists the account's buckets, sets up the chosen one after the one yes, proves deletion protection, and tells OpsX", () => {
    const w = world({ buckets: { [B]: "eu-north-1", "someone-elses-logs": "us-east-1" } });
    w.paste();
    const r = w.run([...YES, [ASK, "1"]]);
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain(`1) ${B} (eu-north-1)`);
    const plan = r.out.slice(r.out.indexOf("This will create or update"), r.out.indexOf("Continue?"));
    expect(plan).toContain(`Backup storage in bucket ${B} (eu-north-1), stack OpsX-Backup-Storage (new): roles OpsXBackupWriter`);
    expect(plan).toContain(`Bucket ${B}: versioning on (a replaced or deleted backup object can be brought back for 30 days)`);
    expect(plan).toContain(`Bucket ${B}: lifecycle rules: older versions removed after 30 days`);
    const s = w.state();
    expect(s.bstack).toEqual(["Bucket=" + B, expect.stringMatching(/^Principal=arn:aws:iam::123456789012:role\/OpsX-Server-/), expect.stringMatching(/^PrincipalRoleName=OpsX-Server-/)]);
    expect(s.btemplate).toBe(readFileSync(resolve(__dirname, "../../../deploy/aws/backup-storage.yaml"), "utf8"));
    expect(s.lifecycle[B]).toEqual(RULES);
    expect(s.versioning[B]).toBe("Enabled");
    expect(s.objects).toEqual([`${B}/probe/connect-deletion-check.txt`]); // AWS refused to delete it
    expect(r.out).toContain("AWS refused to delete backup data with your own sign-in");
    expect(report(w)).toMatchObject({ stage: "done", storage: { bucket: B, region: "eu-north-1", ok: true } });
  });

  it("changes nothing before the yes, and Enter means no backup storage", () => {
    const w = world({ buckets: { [B]: "eu-north-1" } });
    w.paste();
    const no = w.run([...YES.filter(([q]) => q !== "Continue?"), [ASK, "1"], ["Continue?", "n"]]);
    expect(no.code).toBe(1);
    expect(w.calls().filter((c) => CHANGES.test(c))).toEqual([]);
    const none = w.run([...YES, [ASK, ""]]);
    expect(none.code, none.out).toBe(0);
    expect([w.state().bstack, w.state().lifecycle, report(w).storage]).toEqual([undefined, undefined, null]);
  });

  it("never replaces a bucket policy it didn't make, and keeps the bucket's own lifecycle rules", () => {
    const theirs = '{"Statement":[{"Sid":"TheirOwn"}]}';
    const w = world({ buckets: { [B]: "eu-north-1", b2: "eu-north-1" }, bpolicy: { [B]: theirs }, lifecycle: { b2: [{ ID: "keep-logs", Status: "Enabled", Filter: { Prefix: "logs/" }, Expiration: { Days: 30 } }] } });
    w.paste();
    const r = w.run([...YES, [ASK, "1"]]);
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain(`Backup storage skipped: bucket ${B} has a bucket policy OpsX didn't make`);
    expect([w.state().bpolicy[B], w.state().bstack]).toEqual([theirs, undefined]);
    expect(report(w).storage).toMatchObject({ bucket: B, ok: false });
    const other = w.run([...YES, ["Make a new Splunk token for OpsX? [y/N]", ""], ["Make a new Splunk token for OpsX? [Y/n]", ""], [ASK, "2"]], "--change");
    expect(other.code, other.out).toBe(0);
    expect(other.out).toContain("(its own 1 rule(s) kept)");
    expect(w.state().lifecycle.b2.map((x: { ID: string }) => x.ID)).toEqual(["keep-logs", "opsx-exports-expire", "opsx-abort-unfinished-uploads", "opsx-old-versions"]);
  });

  it("run again: doesn't ask for the bucket OpsX uses, changes nothing when it's current, and updates an older stack", () => {
    const w = world({ buckets: { [B]: "eu-north-1" } });
    w.paste();
    expect(w.run([...YES, [ASK, "1"]]).code).toBe(0);
    const principal = `arn:aws:iam::${ACCOUNT}:role/OpsX-Server-${kit.instanceTag()}`;
    w.paste(command({ principal, envs: { [ACCOUNT]: "lab" }, servers: [[S1, [], "l", 1 | 2 | 8, null], [S2, [], "l", 1 | 2 | 8, null]], storage: { bucket: B, region: "eu-north-1" } }));
    w.clear();
    const r = w.run([["Apply these changes?", "y"]]);
    expect(r.code, r.out).toBe(0);
    expect(r.out).not.toContain(ASK);
    expect(r.out).toContain(`backup storage in bucket ${B}`);
    expect(w.calls().filter((c) => /OpsX-Backup-Storage.*deploy|cloudformation deploy.*OpsX-Backup-Storage|s3api put-/.test(c))).toEqual([]);
    expect(report(w).storage).toMatchObject({ bucket: B, ok: true, detail: "unchanged" });
    writeFileSync(join(w.dir, "world.json"), JSON.stringify({ ...w.state(), btemplate: "old template" }));
    w.clear();
    const u = w.run([["Apply these changes?", "y"]]);
    expect(u.out).toContain("stack OpsX-Backup-Storage (update)");
    expect(w.calls().filter((c) => c.startsWith("cloudformation deploy --stack-name OpsX-Backup-Storage"))).toHaveLength(1);
  });

  it("a run that stopped after the stack and the rules resumes: nothing made twice, no question, the check and the report", () => {
    // As in the lab on 8 Dec: the stack and lifecycle rules were made, then the deletion check stopped the script.
    const w = world({ buckets: { [B]: "eu-north-1" } });
    w.paste();
    expect(w.run([...YES, [ASK, "1"]]).code).toBe(0);
    const s = w.state();
    writeFileSync(join(w.dir, "world.json"), JSON.stringify({ ...s, objects: [], lifecycle: { [B]: [{ ...RULES[1], Filter: {} }, RULES[0], RULES[2]] } })); // AWS's own shape
    const principal = `arn:aws:iam::${ACCOUNT}:role/OpsX-Server-${kit.instanceTag()}`;
    w.paste(command({ principal, envs: { [ACCOUNT]: "lab" }, servers: [[S1, [], "l", 1 | 2 | 8, null], [S2, [], "l", 1 | 2 | 8, null]] })); // OpsX hasn't registered it
    w.clear();
    const r = w.run([["Apply these changes?", "y"]]);
    expect(r.code, r.out).toBe(0);
    expect(r.out).not.toContain(ASK);
    expect(r.out).toContain(`backup storage in bucket ${B}`); // "Up to date"
    expect(w.calls().filter((c) => /cloudformation deploy --stack-name OpsX-Backup-Storage|put-bucket-lifecycle|delete-stack/.test(c))).toEqual([]);
    expect(w.calls().filter((c) => c.startsWith("s3api put-object"))).toHaveLength(1);
    expect(w.state().objects).toEqual([`${B}/probe/connect-deletion-check.txt`]);
    expect(report(w).storage).toMatchObject({ bucket: B, ok: true, detail: expect.stringContaining("AWS refused to delete") });
  });

  it("OpsX reads the bucket from the report only when it is well formed", () => {
    const base = { v: 1, s: SESSION, stage: "done", account: ACCOUNT, regions: ["eu-north-1"], servers: [], msg: "" };
    expect(kit.readReport(JSON.stringify({ ...base, storage: { b: B, r: "eu-north-1", s: "ok", d: "x" } }))!.storage).toEqual({ bucket: B, region: "eu-north-1", ok: true, detail: "x" });
    for (const bad of [{ b: "Bad_Name", r: "eu-north-1", s: "ok" }, { b: B, r: "mars", s: "ok" }, { b: B, r: "eu-north-1", s: "maybe" }, "x"])
      expect(kit.readReport(JSON.stringify({ ...base, storage: bad }))!.storage).toBeNull();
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
      const files = [...run.matchAll(/<<'OPSXB64' > "\$D\/(\S+)"\n([\s\S]*?)\nOPSXB64/g)];
      expect(files.length).toBeGreaterThanOrEqual(3);
      // Unpacked exactly as the document does it on the server (python3, bz2).
      const unpack = (b64: string) => execFileSync("python3", ["-c", "import base64,bz2,sys;sys.stdout.buffer.write(bz2.decompress(base64.b64decode(sys.stdin.read())))"], { input: b64 });
      for (const [, f, b64] of files) expect(run).toContain(`echo '${createHash("sha256").update(unpack(b64!)).digest("hex")}  ${f}' | sha256sum -c`);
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
    const [base, control, change, commands] = t.Resources.ServersRole!.Properties.Policies;
    expect(JSON.stringify(base)).toContain("ssm:resourceTag/opsx-enroll");
    expect(JSON.stringify([base, control, change, commands])).not.toMatch(/AWS-RunShellScript|ssm:(Create|Update|Delete)/);
    expect(JSON.stringify(base)).not.toMatch(/SplunkControl|SplunkConfigApply|SplunkChange/);
    expect(control["Fn::If"][0]).toBe("Control");
    expect(JSON.stringify(control)).not.toMatch(/Install|ConfigApply/); // the control document and nothing else
    expect(change["Fn::If"][0]).toBe("Change");
    expect(JSON.stringify(change)).not.toContain("SplunkControl");
    // Diagnostic commands: their own answer, and no right on anything but their document and its installer.
    expect(JSON.stringify(base)).not.toContain("OpsX-Commands");
    expect(commands["Fn::If"][0]).toBe("Commands");
    expect(JSON.stringify(commands)).toMatch(/document\/OpsX-Commands.*document\/OpsX-Install-Diagnostic/);
    expect(t.Resources.CostRole!.Condition).toBe("Cost");
  });
  it("makes management roles a person can trust: a real principal, this OpsX's id, given Regions, no wildcard service", () => {
    const t = kit.manageTemplate() as { Resources: Record<string, { Condition?: string; Properties: any }> };
    const r = t.Resources.RoutineRole!.Properties;
    expect(r.RoleName).toBe(`OpsX-Operator-Routine-${kit.instanceTag()}`);
    expect(r.AssumeRolePolicyDocument.Statement[0]).toMatchObject({ Principal: { AWS: { Ref: "Principal" } }, Condition: { StringEquals: { "sts:ExternalId": kit.externalId() } } });
    const actions = (r.Policies[0].PolicyDocument.Statement as Array<{ Action: string[]; Condition: unknown }>).flatMap((x) => x.Action);
    expect(actions).toEqual(expect.arrayContaining(["ec2:StartInstances", "ec2:StopInstances", "ec2:RebootInstances", "ec2:CreateTags", "ec2:CreateSnapshot"]));
    expect(actions.filter((x) => /\*|^iam:|Terminate/.test(x))).toEqual([]);
    for (const x of r.Policies[0].PolicyDocument.Statement) expect(x.Condition.StringEquals["aws:RequestedRegion"]).toEqual({ Ref: "Regions" });
    expect(t.Resources.ModifyRole!.Condition).toBe("Modify");
    const base = { account: ACCOUNT, principal: `arn:aws:iam::${ACCOUNT}:role/OpsX-Server-x`, regions: ["eu-north-1", "us-east-1"], modify: false };
    const c = kit.manageCommand(base);
    expect(c).not.toContain("\n"); // one line to paste
    expect(c.length).toBeLessThan(kit.COMMAND_LIMIT);
    expect(c).toContain("put-role-policy --role-name OpsX-Server-x");
    expect(kit.manageCommand({ ...base, principal: "arn:aws:iam::222222222222:role/OpsX" })).not.toContain("put-role-policy");
    // What used to reach the trust policy: words instead of a role.
    for (const bad of ["OpsX's own role (instance profile)", "arn:aws:iam::<OPSX_ACCOUNT>:role/<OPSX_ROLE>", "arn:aws:sts::123456789012:assumed-role/x/y", `${base.principal}; rm -rf /`]) expect(() => kit.manageCommand({ ...base, principal: bad }), bad).toThrow();
    expect(spawnSync("bash", ["-n"], { input: c, encoding: "utf8" }).stderr).toBe("");
  });
});

describe("what comes back", () => {
  it("reads only a real report, field by field", () => {
    const good = { v: 1, s: SESSION, stage: "done", account: ACCOUNT, regions: ["eu-north-1", "x; rm"], cost: true, change: "yes", env: "space", servers: [{ i: S1, r: "eu-north-1", n: "a", ip: "10.0.0.1", s: "ready", d: "" }, { i: "nope", r: "eu-north-1", s: "ready" }], msg: "m" };
    expect(kit.readReport(JSON.stringify(good))).toMatchObject({ regions: ["eu-north-1"], cost: true, change: false, environment: "production", servers: [{ id: S1 }] });
    for (const bad of ["x", "null", "{}", JSON.stringify({ ...good, stage: "hacked" }), JSON.stringify({ ...good, account: "1" })]) expect(kit.readReport(bad)).toBeNull();
  });
  it("reads a server's line only for its own session, signed with a code copied in the last hour", () => {
    const body = { kind: "server", name: "web-01", os: "Ubuntu", ips: ["10.1.1.1", "$(id)"], port: 22, keys: ["SHA256:" + "A".repeat(43), "x"], ec2: null, splunk: "evil", hasSplunk: true, env: "lab", s: SESSION };
    const raw = execFileSync("python3", ["-c", "import base64,gzip,sys;print(base64.urlsafe_b64encode(gzip.compress(sys.stdin.buffer.read())).decode().rstrip('='))"], { input: JSON.stringify(body), encoding: "utf8" }).trim();
    const line = `OPSXHOST1.${raw}.${kit.macOf(token(), raw)}`;
    expect(link.readAnswer(line, SESSION, [token()])).toEqual({ kind: "server", name: "web-01", os: "Ubuntu", ips: ["10.1.1.1"], port: 22, keys: ["SHA256:" + "A".repeat(43)], ec2: null, splunk: null, hasSplunk: true, control: false, commands: false, environment: "lab", update: false, sshKept: false });
    expect(() => link.readAnswer(line, SESSION, [kit.enrollToken(SESSION, IAT - 1)])).toThrow(/last hour/);
    expect(() => link.readAnswer(line, SESSION, [])).toThrow(/last hour/);
    expect(() => link.readAnswer(`OPSXHOST1.${raw}`, SESSION, [token()])).toThrow(/missing/);
    expect(() => link.readAnswer(line.replace(raw.slice(10, 14), "AAAA"), SESSION, [token()])).toThrow(/changed/);
    expect(() => link.readAnswer("hello", SESSION, [token()])).toThrow(/OPSXHOST1/);
    const other = "22222222-2222-4222-8222-222222222222";
    expect(() => link.readAnswer(`OPSXHOST1.${raw}.${kit.macOf(kit.enrollToken(other, IAT), raw)}`, other, [kit.enrollToken(other, IAT)])).toThrow(/another connection/);
  });
});

describe("the short command (ADR-0024)", () => {
  // A real release, signed with a throwaway key and served on this machine; only the address differs from GitHub.
  const root = mkdtempSync(join(tmpdir(), "opsx-release-"));
  let web: ChildProcess;
  let release: import("./aws-kit").Release;
  const input = () => ({ session: SESSION, principal: null, host: null, known: [], linked: [], publicPem: link.publicOf(keys.pem), sshPublic: link.sshPublicOf(keys.ssh) });
  beforeAll(async () => {
    const repo = join(root, "opsx-connect");
    mkdirSync(repo);
    execFileSync("git", ["init", "-q", repo]);
    execFileSync("git", ["-C", repo, "remote", "add", "origin", "https://github.com/example/opsx-connect.git"]);
    execFileSync("openssl", ["genrsa", "-out", join(root, "key.pem"), "3072"], { stdio: "ignore" });
    execFileSync("openssl", ["genrsa", "-out", join(root, "other.pem"), "3072"], { stdio: "ignore" });
    const publish = (key: string, out: string, into = repo) => execFileSync("python3", [resolve(__dirname, "../../../deploy/connect/publish.py"), into, key], { env: { ...process.env, OPSX_RELEASE_TS: out }, encoding: "utf8" });
    expect(publish(join(root, "key.pem"), join(root, "release.ts"))).toContain("signed and checked");
    const text = readFileSync(join(root, "release.ts"), "utf8");
    release = JSON.parse(text.slice(text.indexOf("= {") + 2, text.lastIndexOf("}") + 1)) as typeof release;
    expect(release.base).toBe("https://raw.githubusercontent.com/example/opsx-connect/main/");
    const file = join(repo, release.file);
    // Three bad copies next to the good one: a changed bundle, a changed signature, and one signed with another key.
    for (const d of ["tampered", "bad-sig", "other-key"]) mkdirSync(join(root, d, release.file, ".."), { recursive: true });
    const bin = readFileSync(file);
    bin[bin.length >> 1] ^= 1;
    writeFileSync(join(root, "tampered", release.file), bin);
    copyFileSync(`${file}.sig`, join(root, "tampered", `${release.file}.sig`));
    copyFileSync(file, join(root, "bad-sig", release.file));
    const sig = JSON.parse(readFileSync(`${file}.sig`, "utf8")) as { n: string; sig: string };
    writeFileSync(join(root, "bad-sig", `${release.file}.sig`), JSON.stringify({ ...sig, sig: sig.sig.replace(/^./, sig.sig[0] === "0" ? "1" : "0") }));
    const otherRepo = join(root, "other-key");
    execFileSync("git", ["init", "-q", otherRepo]);
    execFileSync("git", ["-C", otherRepo, "remote", "add", "origin", "https://github.com/example/opsx-connect.git"]);
    publish(join(root, "other.pem"), join(root, "other.ts"), otherRepo);
    web = spawn("python3", ["-u", "-m", "http.server", "--bind", "127.0.0.1", "0"], { cwd: root, stdio: ["ignore", "pipe", "ignore"] });
    const port = await new Promise<number>((ok) => web.stdout!.on("data", (d: Buffer) => { const m = /port (\d+)/.exec(d.toString()); if (m) ok(Number(m[1])); }));
    release = { ...release, base: `http://127.0.0.1:${port}/opsx-connect/` };
  }, 90_000); // two RSA keys and two releases
  afterAll(() => web?.kill());

  it("is short, holds no file, and needs nothing but Python", () => {
    const c = kit.shortCommand(input(), IAT, release)!;
    expect(c.length).toBeLessThan(3_000);
    expect(c).not.toContain("\n");
    expect(c.split("'")).toHaveLength(5);
    console.info(`The short command: ${c.length} characters.`);
    expect(kit.shortCommand(input(), IAT, { ...release, content: "0".repeat(64) })).toBeNull(); // published bundle isn't this OpsX's
  });
  it("runs the published bundle after checking its SHA-256 and signature", () => {
    const w = world();
    const r = w.paste(kit.shortCommand(input(), IAT, release)!);
    expect(r.stdout + r.stderr).toContain("This is Azure Cloud Shell. OpsX can't connect that yet; nothing was changed.");
    const root2 = resolve(__dirname, "../../../deploy");
    expect(readFileSync(join(w.dir, "opsx-connect/connect.py"), "utf8")).toBe(readFileSync(join(root2, "connect/connect.py"), "utf8"));
    expect(JSON.parse(readFileSync(join(w.dir, "opsx-connect/params.json"), "utf8"))).toMatchObject({ session: SESSION, token: token(), exp: IAT + 3600 });
    // It holds the enrollment code: this user only.
    expect(statSync(join(w.dir, "opsx-connect/params.json")).mode & 0o077).toBe(0);
    expect(statSync(join(w.dir, "opsx-connect")).mode & 0o077).toBe(0);
  });
  it("runs nothing from a changed bundle, a changed signature, another key, or after the hour", () => {
    const bad = (r: typeof release, iat = IAT) => {
      const w = world();
      const out = w.paste(kit.shortCommand(input(), iat, r)!);
      expect(existsSync(join(w.dir, "opsx-connect/connect.py"))).toBe(false);
      return out.stdout + out.stderr;
    };
    const at = (d: string) => ({ ...release, base: release.base.replace("opsx-connect/", `${d}/`) });
    for (const d of ["tampered", "bad-sig", "other-key"]) expect(bad(at(d)), d).toContain("not the signed bundle. Nothing was run.");
    expect(bad(release, IAT - 3601)).toContain("this command expired");
    // A command run after its hour changes nothing, but removing what OpsX made still works.
    const w = world();
    w.paste(command());
    const f = join(w.dir, "opsx-connect/params.json");
    writeFileSync(f, JSON.stringify({ ...(JSON.parse(readFileSync(f, "utf8")) as object), exp: IAT - 1, poll: 0 }));
    expect(w.run([]).out).toContain("This command expired; nothing was changed.");
    expect(w.calls()).toEqual([]);
    expect(w.run([["Remove OpsX's roles", "n"]], "--remove").out).toContain("Nothing was changed.");
  });
  it("puts the IAM template in the bundle, and the script fills in this OpsX's values exactly", () => {
    const w = world();
    w.paste();
    const py = "import json;g={'__file__':'connect.py','__name__':'t'};exec(open('connect.py').read(),g);print(json.dumps(g['template']()))";
    const got = execFileSync("python3", ["-c", py], { cwd: join(w.dir, "opsx-connect"), encoding: "utf8" });
    expect(JSON.parse(got)).toEqual(kit.iamTemplate());
  });
});
