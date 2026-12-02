import { execFileSync, spawnSync } from "node:child_process";
import { constants, publicEncrypt } from "node:crypto";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { inspectDocument } from "../execution/ssm-documents";

// Universal onboarding (ADR-0018). The script and the documents are really parsed and run here (with a fake `aws`),
// because they are what an administrator pastes into a real account.
process.env.OPSX_MASTER_KEY ??= Buffer.alloc(32, 7).toString("base64");

type Kit = typeof import("./aws-kit");
type Link = typeof import("./splunk-link");
type State = typeof import("./state");
let kit: Kit, link: Link, st: State, reg: typeof import("./registry");
beforeAll(async () => {
  kit = await import("./aws-kit");
  link = await import("./splunk-link");
  st = await import("./state");
  reg = await import("./registry");
});

const ACCOUNT = "123456789012";
const plan = () => ({ account: ACCOUNT, regions: ["eu-north-1"], principal: `arn:aws:iam::${ACCOUNT}:role/OpsX-EC2-Role`, cost: true, servers: ["files", "discover", "splunk_config_read"] as import("./aws-kit").ServerCapability[] });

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
  it("never claims a provider that isn't built", () => {
    const no = reg.ADAPTERS.filter((a) => !a.available).map((a) => a.id);
    expect(no).toEqual(expect.arrayContaining(["azure", "gcp", "sentinel", "splunk_cloud"]));
    for (const a of reg.ADAPTERS.filter((x) => !x.available)) expect(a.steps({ capabilities: [] })).toEqual([]);
  });
  it("leaves every sensitive capability unticked", () => {
    for (const a of reg.ADAPTERS) for (const c of a.capabilities) if (c.sensitive) expect(c.default, c.id).toBe(false);
  });
  it("has a unique key per step, for every combination", () => {
    for (const a of reg.ADAPTERS.filter((x) => x.available)) {
      const keys = a.steps({ capabilities: a.capabilities.map((c) => c.id) }).map((x) => x.key);
      expect(new Set(keys).size).toBe(keys.length);
      expect(a.steps({ capabilities: [a.capabilities[0]!.id] }).length).toBeLessThan(keys.length);
    }
  });
});

describe("what OpsX may do in AWS", () => {
  it("gives narrow roles: no wildcard action, an external id, OpsX's own role only", () => {
    const t = kit.iamTemplate(plan()) as { Resources: Record<string, { Properties: { AssumeRolePolicyDocument: { Statement: Array<Record<string, any>> }; Policies: Array<{ PolicyDocument: { Statement: Array<{ Action: string | string[]; Resource: unknown; Sid?: string; Condition?: unknown }> } }> } }> };
    for (const r of Object.values(t.Resources)) {
      const trust = r.Properties.AssumeRolePolicyDocument.Statement;
      expect(trust).toHaveLength(1);
      expect(trust[0]!.Principal).toEqual({ AWS: { Ref: "Principal" } });
      expect(trust[0]!.Condition.StringEquals["sts:ExternalId"]).toHaveLength(40);
      expect(JSON.stringify(r.Properties.Policies).replace(/\s/g, "").length).toBeLessThan(10_240); // AWS limit for inline role policies
      for (const p of r.Properties.Policies) for (const s of p.PolicyDocument.Statement) for (const a of [s.Action].flat()) expect(a).toMatch(/^[a-z0-9-]+:[A-Za-z][A-Za-z0-9*]+$/);
    }
    const servers = t.Resources.ServersRole!.Properties.Policies[0]!.PolicyDocument.Statement;
    const send = servers.filter((s) => s.Action === "ssm:SendCommand");
    expect(send).toHaveLength(2);
    expect(JSON.stringify(send)).toContain("ssm:resourceTag/opsx-enroll");
    expect(JSON.stringify(send)).not.toContain("AWS-RunShellScript");
    expect(JSON.stringify(servers)).not.toMatch(/ssm:(Create|Update|Delete)Document|"\*".*SendCommand/);
  });
  it("leaves out Splunk control unless it was asked for, and servers when not wanted", () => {
    expect([...kit.documentsFor(["files"]).keys()]).toEqual(["OpsX-FileRead", "OpsX-Install-Files"]);
    expect([...kit.documentsFor(plan().servers).keys()]).not.toContain("OpsX-SplunkControl");
    expect(kit.iamTemplate({ ...plan(), servers: [] })).not.toHaveProperty("Resources.ServersRole");
  });
  it("is the same on every run, so running it again updates instead of duplicating", () => {
    expect(kit.externalIdFor(ACCOUNT)).toBe(kit.externalIdFor(ACCOUNT));
    expect(kit.externalIdFor(ACCOUNT)).not.toBe(kit.externalIdFor("999999999999"));
    expect(kit.connectScript(plan())).toBe(kit.connectScript(plan()));
  });
  it("creates documents OpsX recognises, within AWS's 64 KB, that accept two words", () => {
    for (const [name, content] of kit.documentsFor(["files", "discover", "splunk_config_read", "splunk_control"])) {
      expect(Buffer.byteLength(content), name).toBeLessThan(64 * 1024);
      if (!name.startsWith("OpsX-Install-")) {
        expect(inspectDocument(name, content).ok, name).toBe(true);
        continue;
      }
      const re = new RegExp((JSON.parse(content) as { parameters: { commandLine: { allowedPattern: string } } }).parameters.commandLine.allowedPattern);
      expect(["'check'", "'install'"].every((x) => re.test(x))).toBe(true);
      for (const bad of ["'install'; id", "install", "'remove'", "'install' 'x'", "$(id)"]) expect(re.test(bad), bad).toBe(false);
    }
  });
});

// A stand-in for the AWS CLI: keeps documents as files, logs every call.
const FAKE_AWS = `#!/usr/bin/env bash
S="$FAKE_STATE"; echo "$*" >> "$S/calls"
arg() { local want=$1; shift; while [ $# -gt 0 ]; do [ "$1" = "$want" ] && { echo "$2"; return; }; shift; done; }
N=$(arg --name "$@")
case "$1 $2" in
  "sts get-caller-identity") cat "$S/account" ;;
  "ssm describe-document") [ -e "$S/doc-$N" ] ;;
  "ssm get-document") cat "$S/doc-$N" ;;
  "ssm create-document"|"ssm update-document") F=$(arg --content "$@"); cp "\${F#file://}" "$S/doc-$N"; [ "$2" = create-document ] && arg --tags "$@" | sed 's/.*Value=//' > "$S/tag-$N"; echo 2 ;;
  "ssm list-tags-for-resource") cat "$S/tag-$(arg --resource-id "$@")" 2>/dev/null ;;
  "ssm describe-instance-information") printf 'i-0aaaaaaaaaaaaaaaa\\n' ;;
  "ssm delete-document") rm -f "$S/doc-$N" "$S/tag-$N" ;;
  "ec2 describe-tags") echo web-01 ;;
  *) : ;;
esac
`;

function world(account = ACCOUNT) {
  const dir = mkdtempSync(join(tmpdir(), "opsx-kit-"));
  writeFileSync(join(dir, "aws"), FAKE_AWS);
  chmodSync(join(dir, "aws"), 0o755);
  writeFileSync(join(dir, "account"), account);
  writeFileSync(join(dir, "calls"), "");
  const run = (script: string, ...args: string[]) => {
    writeFileSync(join(dir, "s.sh"), script);
    const r = spawnSync("bash", [join(dir, "s.sh"), ...args], { cwd: dir, env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, FAKE_STATE: dir }, encoding: "utf8" });
    return { code: r.status, out: r.stdout + r.stderr };
  };
  const calls = () => readFileSync(join(dir, "calls"), "utf8").split("\n").filter(Boolean);
  return { dir, run, calls, clear: () => writeFileSync(join(dir, "calls"), "") };
}

describe("the CloudShell script, really run", () => {
  const changes = (c: string[]) => c.filter((x) => /create-|update-|delete-|put-|deploy/.test(x));
  it("creates everything once, and a second run changes nothing but re-applies the stack", () => {
    const w = world();
    const s = kit.connectScript(plan());
    const a = w.run(s, "--yes");
    expect(a.out).toContain("Done. Go back to OpsX");
    expect(a.code).toBe(0);
    expect(w.calls().filter((c) => c.startsWith("ssm create-document"))).toHaveLength(6); // 3 channels and their 3 installers
    expect(w.calls().some((c) => c.startsWith("cloudformation deploy") && c.includes("CAPABILITY_NAMED_IAM"))).toBe(true);
    // Which servers OpsX may reach is a person's answer, server by server: --yes never gives it.
    expect(w.calls().some((c) => c.includes("create-tags"))).toBe(false);
    expect(a.out).toContain("--yes never allows servers");
    w.clear();
    const b = w.run(s, "--yes");
    expect(b.code).toBe(0);
    expect(w.calls().filter((c) => /ssm (create|update)-document/.test(c))).toEqual([]);
    expect(b.out).toContain("is already right");
  });
  it("allows a server only after a yes typed for it", () => {
    for (const [answers, allowed] of [["y\ny\n", true], ["y\nn\n", false]] as const) {
      const w = world();
      writeFileSync(join(w.dir, "c.sh"), kit.connectScript(plan()));
      const env = { ...process.env, PATH: `${w.dir}:${process.env.PATH}`, FAKE_STATE: w.dir, ANSWERS: answers };
      // A real terminal: the script reads its answers from /dev/tty.
      const r = spawnSync("python3", ["-c", "import os,pty,sys\npid,fd=pty.fork()\nif pid==0: os.execvp('bash',['bash','c.sh'])\nos.write(fd,os.environ['ANSWERS'].encode())\ntry:\n  while os.read(fd,4096): pass\nexcept OSError: pass\nsys.exit(os.waitstatus_to_exitcode(os.waitpid(pid,0)[1]))"], { cwd: w.dir, env, encoding: "utf8" });
      expect(r.status, r.stderr).toBe(0);
      expect(w.calls().some((c) => c.includes("create-tags") && c.includes("Key=opsx-enroll,Value=allowed"))).toBe(allowed);
    }
  });
  it("puts back only a document that went missing", () => {
    const w = world();
    const s = kit.connectScript(plan());
    w.run(s, "--yes");
    execFileSync("rm", [join(w.dir, "doc-OpsX-FileRead")]);
    w.clear();
    w.run(s, "--yes");
    expect(w.calls().filter((c) => c.startsWith("ssm create-document"))).toHaveLength(1);
  });
  it("never touches a document of the same name that OpsX didn't create", () => {
    const w = world();
    writeFileSync(join(w.dir, "doc-OpsX-FileRead"), '{"someone":"else"}');
    const r = w.run(kit.connectScript(plan()), "--yes");
    expect(r.code).toBe(1);
    expect(r.out).toContain("OpsX didn't create it");
    expect(readFileSync(join(w.dir, "doc-OpsX-FileRead"), "utf8")).toBe('{"someone":"else"}');
  });
  it("changes nothing in another account, without a yes, or with --review", () => {
    const wrong = world("999999999999");
    const r = wrong.run(kit.connectScript(plan()), "--yes");
    expect(r.code).toBe(1);
    expect(changes(wrong.calls())).toEqual([]);
    const review = world();
    expect(review.run(kit.connectScript(plan()), "--review").out).toContain("Nothing was changed");
    expect(review.calls()).toEqual([]);
    expect(JSON.parse(readFileSync(join(review.dir, "opsx-review/opsx-iam.json"), "utf8"))).toEqual(kit.iamTemplate(plan()));
  });
  it("--remove deletes only what OpsX created", () => {
    const w = world();
    const s = kit.connectScript(plan());
    w.run(s, "--yes");
    writeFileSync(join(w.dir, "tag-OpsX-FileRead"), "someone-else\n");
    w.clear();
    expect(w.run(s, "--remove", "--yes").code).toBe(0);
    const del = w.calls().filter((c) => c.startsWith("ssm delete-document"));
    expect(del.some((c) => c.includes("OpsX-FileRead"))).toBe(false);
    expect(del.length).toBeGreaterThan(0);
    expect(w.calls().some((c) => c.startsWith("cloudformation delete-stack"))).toBe(true);
  });
  it("refuses input that could end up in the script", () => {
    expect(() => kit.connectScript({ ...plan(), account: "1; rm" })).toThrow();
    expect(() => kit.connectScript({ ...plan(), regions: ["eu-north-1$(id)"] })).toThrow();
    expect(() => kit.connectScript({ ...plan(), principal: 'arn:aws:iam::123456789012:role/x"; id' })).toThrow();
  });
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
    const k = link.newLinkKey();
    const line = answer(k.publicPem, good);
    expect(link.readLink(`  ${line}\n`, k.privatePem, id).token).toHaveLength(700);
    expect(line).not.toContain("tttt");
    expect(() => link.readLink(line, link.newLinkKey().privatePem, id)).toThrow(/another enrollment/);
    expect(() => link.readLink(line, k.privatePem, "22222222-2222-4222-8222-222222222222")).toThrow(/another enrollment/);
    expect(() => link.readLink(line.slice(0, -40), k.privatePem, id)).toThrow();
    expect(() => link.readLink("hello", k.privatePem, id)).toThrow(/OPSXLINK1/);
    expect(() => link.readLink(answer(k.publicPem, { ...good, fingerprint: "nope" }), k.privatePem, id)).toThrow(/fingerprint/);
  }, 30_000);
  it("is a script Python accepts, and it never prints the password or the token", () => {
    const k = link.newLinkKey();
    const c = link.linkCommand(k.publicPem, id);
    const py = c.split("<<'OPSX_LINK_EOF'\n")[1]!.split("\nOPSX_LINK_EOF")[0]!;
    execFileSync("python3", ["-c", "import ast,sys; ast.parse(sys.stdin.read())"], { input: py });
    expect(py).not.toMatch(/print\([^)]*\b(pw|tok|auth)\b/);
    expect(c).not.toContain("PRIVATE KEY");
    expect(() => link.linkCommand(k.publicPem, "x; id")).toThrow();
  }, 30_000);
});
