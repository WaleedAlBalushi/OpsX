import { describe, expect, it } from "vitest";
import { decide, type PolicyRule } from "./policy";
import {
  changeProblem,
  confirmProblem,
  isCloud,
  parseLogs,
  parseStatus,
  pinnedTarget,
  planOf,
  preconditionOf,
  requestFor,
  runSplunkOperation,
  serviceHash,
  SPLUNK_ACTION,
  SPLUNK_RESOURCE,
  splunkRisk,
  timeoutOutcome,
  verdictOf,
  verifySplunkOperation,
  type Control,
  type ControlFacts,
  type RestStatus,
  type ServiceStatus,
  type SplunkDeps,
  type SplunkOpRow,
} from "./splunk-control";
import { ExecError, type ExecResult } from "../execution/adapters";
import { commandLine, tokenize } from "../execution/commands";

const start = SPLUNK_ACTION.get("splunk.start")!;
const restart = SPLUNK_ACTION.get("splunk.restart")!;
const stop = SPLUNK_ACTION.get("splunk.stop")!;
const svc = (p: Partial<ServiceStatus>): ServiceStatus => ({ state: "running", mode: "docker", since: "2026-11-28T08:00:00Z", pid: "100", version: "9.4.1", detail: "", ...p });
const facts = (p: Partial<ControlFacts> = {}): ControlFacts => ({ server: "splunk-02", splunk: "Splunk-02 – Cedar", environment: "lab", customer: "Cedar", self: false, cloud: false, ...p });
const restOk: RestStatus = { ok: true, health: "green", version: "9.4.1", startedAt: null, detail: "answers" };
const restDown: RestStatus = { ok: false, health: null, version: null, startedAt: null, detail: "network: refused" };

describe("Splunk control: the wrapper's answers", () => {
  it("reads the status lines, and refuses output that isn't the wrapper's", () => {
    const s = parseStatus("opsx_splunkctl=1\nmode=docker\nstate=running\nsince=2026-11-28T10:00:00Z\npid=4242\nversion=9.4.1\ndetail=container opsx-splunk is running\n");
    expect(s).toEqual({ state: "running", mode: "docker", since: "2026-11-28T10:00:00Z", pid: "4242", version: "9.4.1", detail: "container opsx-splunk is running" });
    expect(parseStatus("Linux\n")).toBeNull();
    expect(parseStatus("state=running\n")).toBeNull(); // no marker: not the wrapper
    expect(parseStatus("opsx_splunkctl=1\nstate=weird\n")!.state).toBe("unknown");
  });
  it("splits log lines and keeps splunkd's level", () => {
    const l = parseLogs("11-28-2026 10:00:01 INFO  ServerConfig - ok\n\n11-28-2026 10:00:02 WARN  X - slow\n11-28-2026 10:00:03 ERROR TcpOutputProc - down\n");
    expect(l.map((x) => x.level)).toEqual(["info", "warn", "error"]);
    expect(l[2]!.n).toBe(3);
  });
  it("only ever sends one fixed word (plus a bounded line count), safe for the shell-free tokenizer", () => {
    for (const v of ["status", "start", "stop", "restart"] as const) expect(requestFor(v)).toEqual([v]);
    expect(requestFor("logs", 200)).toEqual(["logs", "200"]);
    expect(() => requestFor("logs", 0)).toThrow();
    expect(() => requestFor("logs", 501)).toThrow();
    expect(commandLine(requestFor("logs", 5))).toBe("'logs' '5'");
    // The quoted line matches the SSM document's allowedPattern.
    const pattern = /^'(status|start|stop|restart)'$|^'logs' '[0-9]{1,3}'$|^'uname' '-s'$/;
    for (const v of ["status", "start", "stop", "restart"] as const) expect(pattern.test(commandLine(requestFor(v)))).toBe(true);
    expect(pattern.test(commandLine(requestFor("logs", 500)))).toBe(true);
    expect(pattern.test("'status'; reboot")).toBe(false);
    expect("argv" in tokenize(requestFor("restart").join(" "))).toBe(true);
  });
});

describe("Splunk control: what may be requested", () => {
  it("only acts on a known state that the action applies to", () => {
    expect(preconditionOf(start, svc({ state: "stopped" }), facts())).toBeNull();
    expect(preconditionOf(start, svc({ state: "running" }), facts())).toMatch(/already running/);
    expect(preconditionOf(stop, svc({ state: "stopped" }), facts())).toMatch(/already stopped/);
    expect(preconditionOf(restart, svc({ state: "stopped" }), facts())).toMatch(/start it instead/);
    expect(preconditionOf(restart, svc({ state: "unknown", detail: "docker: no such container" }), facts())).toMatch(/unknown/);
    expect(preconditionOf(restart, null, facts())).toMatch(/couldn't read/);
  });
  it("never stops or restarts the machine OpsX runs on, and never touches Splunk Cloud", () => {
    expect(preconditionOf(stop, svc({}), facts({ self: true }))).toMatch(/OpsX itself runs on/);
    expect(preconditionOf(restart, svc({}), facts({ self: true }))).toMatch(/OpsX itself runs on/);
    expect(preconditionOf(start, svc({ state: "stopped" }), facts({ self: true }))).toBeNull();
    expect(preconditionOf(start, svc({ state: "stopped" }), facts({ cloud: true }))).toMatch(/Splunk Cloud/);
    expect(isCloud("acme.splunkcloud.com")).toBe(true);
    expect(isCloud("10.0.1.12")).toBe(false);
  });
  it("raises risk in production: restart and stop become critical (two approvers with MFA)", () => {
    expect(splunkRisk(start, "lab")).toBe("medium");
    expect(splunkRisk(restart, "lab")).toBe("high");
    expect(splunkRisk(stop, "production")).toBe("critical");
    expect(splunkRisk(start, "production")).toBe("high");
  });
  it("policy: default deny; stop and restart always need an approver; production needs two", () => {
    const allow: PolicyRule = { id: "p", effect: "allow", roles: ["engineer"], actions: ["splunk.start", "splunk.restart", "splunk.stop"], account_ref: null, region: null, customer_id: null, resource_type: SPLUNK_RESOURCE, environment: null, note: "lab Splunk" };
    const ctx = (action: string, env: string, risk: ReturnType<typeof splunkRisk>) => ({ role: "engineer", action, account_ref: "", region: "", customer_id: null, resource_type: SPLUNK_RESOURCE, environment: env, risk });
    expect(decide([], ctx("splunk.start", "lab", "medium")).decision).toBe("deny");
    expect(decide([allow], ctx("splunk.start", "lab", "medium"))).toMatchObject({ decision: "allow", approvals: 0 });
    expect(decide([allow], ctx("splunk.restart", "lab", "high"))).toMatchObject({ decision: "approve", approvals: 1 });
    expect(decide([allow], ctx("splunk.stop", "lab", "high")).reason).toMatch(/approver/);
    expect(decide([allow], ctx("splunk.stop", "production", "critical"))).toMatchObject({ decision: "approve", approvals: 2 });
    expect(decide([allow], { ...ctx("splunk.start", "lab", "medium"), role: "viewer" }).decision).toBe("deny");
  });
  it("production stop/restart needs an approved change request; stop/restart need the server's name typed", () => {
    expect(changeProblem(restart, "lab", null)).toBeNull();
    expect(changeProblem(start, "production", null)).toBeNull();
    expect(changeProblem(restart, "production", null)).toMatch(/link the approved change/);
    expect(changeProblem(stop, "production", { status: "requested" })).toMatch(/must be approved/);
    expect(changeProblem(stop, "production", { status: "approved" })).toBeNull();
    expect(confirmProblem(stop, "splunk-02", "splunk-01")).toMatch(/Type the server's name/);
    expect(confirmProblem(stop, "splunk-02", " Splunk-02 ")).toBeNull();
    expect(confirmProblem(start, "splunk-02", undefined)).toBeNull();
  });
  it("the plan says what monitoring will show while Splunk is down", () => {
    const p = planOf(stop, svc({}), facts({ customer: null }));
    expect(p.changes).toEqual([{ field: "Splunk service", from: "running", to: "stopped" }]);
    expect(p.warnings.join(" ")).toMatch(/shared Splunk/);
    expect(p.warnings.join(" ")).toMatch(/Unknown \(not Healthy\)/);
  });
});

describe("Splunk control: success is observed, never assumed", () => {
  const sent = Date.parse("2026-11-28T10:00:00Z");
  it("start needs the service running AND Splunk's REST answering", () => {
    expect(verdictOf(start, null, svc({}), restDown, sent)).toMatchObject({ done: false });
    expect(verdictOf(start, null, svc({}), restOk, sent)).toMatchObject({ done: true, ok: true });
    expect(verdictOf(start, null, svc({ state: "starting" }), restOk, sent).done).toBe(false);
  });
  it("restart needs evidence it really restarted (new start time or new PID)", () => {
    const before = svc({ since: "2026-11-27T09:00:00Z", pid: "100" });
    expect(verdictOf(restart, before, svc({ since: "2026-11-27T09:00:00Z", pid: "100" }), restOk, sent).done).toBe(false);
    expect(verdictOf(restart, before, svc({ since: "2026-11-28T10:01:30Z", pid: "100" }), restOk, sent)).toMatchObject({ done: true, ok: true });
    expect(verdictOf(restart, before, svc({ since: null, pid: "200" }), restOk, sent)).toMatchObject({ done: true, ok: true });
  });
  it("stop needs the service stopped", () => {
    expect(verdictOf(stop, null, svc({ state: "stopped" }), null, sent)).toMatchObject({ done: true, ok: true });
    expect(verdictOf(stop, null, svc({}), null, sent).done).toBe(false);
  });
  it("a wait that ends: failed when it clearly didn't happen, unknown when OpsX can't tell", () => {
    expect(timeoutOutcome(start, svc({ state: "stopped" }), undefined, 5).status).toBe("failed");
    expect(timeoutOutcome(stop, svc({ state: "running" }), undefined, 4).status).toBe("failed");
    expect(timeoutOutcome(restart, svc({}), "REST doesn't answer", 6)).toMatchObject({ status: "unknown" });
    expect(timeoutOutcome(restart, null, undefined, 6).status).toBe("unknown");
  });
});

// ---- The whole operation with fakes: no database, no server ----

const control: Control = {
  splunkId: "s1", splunkName: "Splunk-02 – Cedar", splunkHost: "10.0.1.12", customerId: "c1", customer: "Cedar",
  serverId: "srv1", serverName: "splunk-02", address: null, instanceId: "i-0abc1234", os: "linux",
  connectionId: "k1", connectionName: "ssm-splunk-control", connectionKind: "aws_ssm", document: "OpsX-SplunkControl",
  environment: "lab", enabled: true, lastStatus: null, lastStatusAt: null,
};
const exec = (p: Partial<ExecResult>): ExecResult => ({ exitCode: 0, stdout: "result=sent\ndetail=ok", stderr: "", truncated: false, durationMs: 10, identity: "cmd-1", ...p });

function fake(states: Array<ServiceStatus | null>, opts: { rest?: RestStatus[]; wrapper?: SplunkDeps["wrapper"]; paused?: boolean } = {}) {
  let clock = Date.parse("2026-11-28T10:00:00Z");
  const steps: string[] = [];
  const sent: string[][] = [];
  let i = 0;
  let r = 0;
  const d: SplunkDeps = {
    paused: async () => !!opts.paused,
    status: async (s) => void steps.push(`status:${s}`),
    step: async (n) => void steps.push(n),
    sleep: async (ms) => void (clock += ms),
    now: () => clock,
    control: async () => control,
    facts: async () => facts(),
    saveStatus: async () => undefined,
    service: async () => {
      const s = states[Math.min(i++, states.length - 1)] ?? null;
      return s ? { status: s, error: null } : { status: null, error: "SSM: no answer" };
    },
    rest: async () => opts.rest?.[Math.min(r++, opts.rest.length - 1)] ?? restOk,
    wrapper: opts.wrapper ?? (async (_c, argv) => (sent.push(argv), exec({}))),
  };
  return { d, steps, sent };
}
const op = (action: string, s: ServiceStatus): SplunkOpRow => ({ id: "o1", number: 7, action, input: pinnedTarget(control), state_hash: serviceHash(s), resource_id: "s1", result: {}, started_at: null });

describe("Splunk control: one operation end to end (fakes)", () => {
  it("restart: prechecks, sends one word, waits for the new start time and REST, then succeeds", async () => {
    const before = svc({ since: "2026-11-27T09:00:00Z", pid: "100" });
    const f = fake([before, svc({ state: "starting", pid: "" }), svc({ since: "2026-11-28T10:00:40Z", pid: "300" })], { rest: [restDown, restOk] });
    const o = await runSplunkOperation(op("splunk.restart", before), f.d);
    expect(o.status).toBe("succeeded");
    expect(f.sent).toEqual([["restart"]]);
    expect(f.steps.slice(0, 4)).toEqual(["prechecked", "status:executing", "sent", "status:verifying"]);
  });
  it("refuses to run on a target other than the one approved (set-up moved after the request)", async () => {
    const s = svc({});
    const f = fake([s]);
    const o = await runSplunkOperation({ ...op("splunk.stop", s), input: { ...pinnedTarget(control), server_id: "another-server" } }, f.d);
    expect(o.status).toBe("failed");
    expect(o.error).toMatch(/set-up changed/);
    expect(f.sent).toEqual([]);
  });
  it("refuses to act when the state changed since the preview", async () => {
    const previewed = svc({ state: "running" });
    const f = fake([svc({ state: "stopped" })]);
    const o = await runSplunkOperation(op("splunk.restart", previewed), f.d);
    expect(o).toMatchObject({ status: "failed" });
    expect(o.error).toMatch(/changed after the preview/);
    expect(f.sent).toEqual([]);
  });
  it("waits in the queue while operations are paused", async () => {
    const s = svc({});
    const f = fake([s], { paused: true });
    expect((await runSplunkOperation(op("splunk.stop", s), f.d)).status).toBe("queued");
    expect(f.sent).toEqual([]);
  });
  it("a connection failure before sending is failed; no answer after sending is unknown", async () => {
    const s = svc({});
    const a = fake([s], { wrapper: async () => { throw new ExecError("auth", "SSM SendCommand: AccessDenied"); } });
    expect((await runSplunkOperation(op("splunk.stop", s), a.d)).status).toBe("failed");
    const b = fake([s], { wrapper: async () => { throw new ExecError("timeout", "No result after 420 s"); } });
    const ob = await runSplunkOperation(op("splunk.stop", s), b.d);
    expect(ob.status).toBe("unknown");
    expect(ob.error).toMatch(/may have happened/);
  });
  it("a refused or failed wrapper command is failed, with its reason", async () => {
    const s = svc({});
    const f = fake([s], { wrapper: async () => exec({ exitCode: 1, stdout: "result=failed\ndetail=exit 125: Error response from daemon" }) });
    const o = await runSplunkOperation(op("splunk.stop", s), f.d);
    expect(o.status).toBe("failed");
    expect(o.error).toMatch(/Error response from daemon/);
  });
  it("start that never comes up is failed; a running service whose REST never answers is unknown", async () => {
    const stopped = svc({ state: "stopped", pid: "" });
    const a = fake([stopped, stopped]);
    const oa = await runSplunkOperation(op("splunk.start", stopped), a.d);
    expect(oa.status).toBe("failed");
    expect(oa.error).toMatch(/didn't come back up/);
    const b = fake([stopped, svc({})], { rest: [restDown] });
    expect((await runSplunkOperation(op("splunk.start", stopped), b.d)).status).toBe("unknown");
  });
  it("resume after an operator restart only reads back (never sends again)", async () => {
    const f = fake([svc({ state: "stopped", pid: "" })]);
    const o = await verifySplunkOperation({ ...op("splunk.stop", svc({})), result: { sent_at: "2026-11-28T10:00:00Z" } }, f.d, { sent_at: "2026-11-28T10:00:00Z" }, Date.parse("2026-11-28T10:00:00Z"));
    expect(o.status).toBe("succeeded");
    expect(f.sent).toEqual([]);
  });
});
