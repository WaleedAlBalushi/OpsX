import { describe, expect, it } from "vitest";
import { fromAudit, fromTrail } from "../activity/ingest";
import {
  ACTION,
  ACTIONS,
  riskFor,
  stateHash,
  tierActions,
  type Ec2Port,
  type InstanceLive,
} from "./catalog";
import { ALWAYS_APPROVE, decide, type PolicyContext, type PolicyRule, SELF_REFUSED, unavailable } from "./policy";
import { ownInstances } from "./store";
import { refused, runOperation, type Deps, type OpRow } from "./run";
import { SPLUNK_ACTION, type SplunkActionId } from "./splunk-control";
import { isMacroAction, MACRO_ACTION } from "../search-studio/splunk-macro";
import { CONFIG_ACTION, isConfigAction } from "../splunk-config/change";

const rule = (p: Partial<PolicyRule>): PolicyRule => ({
  id: "r",
  effect: "allow",
  roles: ["engineer"],
  actions: [],
  account_ref: null,
  region: null,
  customer_id: null,
  resource_type: null,
  environment: null,
  note: "n",
  ...p,
});
const ctx = (p: Partial<PolicyContext> = {}): PolicyContext => ({
  role: "engineer",
  action: "ec2.start",
  account_ref: "acc",
  region: "eu-north-1",
  customer_id: null,
  resource_type: "ec2_instance",
  environment: null,
  risk: "low",
  ...p,
});

describe("operation policy", () => {
  it("a rule for one resource covers that resource and nothing else", () => {
    const r = [rule({ effect: "approve", resource_id: "splunk-1", resource_type: "splunk_service" })];
    expect(decide(r, ctx({ resource_type: "splunk_service", resource_id: "splunk-1", action: "splunk.start" })).decision).toBe("approve");
    for (const other of ["splunk-2", undefined]) expect(decide(r, ctx({ resource_type: "splunk_service", resource_id: other, action: "splunk.start" })).decision).toBe("deny");
  });
  it("denies by default and for viewers", () => {
    expect(decide([], ctx()).decision).toBe("deny");
    expect(
      decide([rule({ roles: ["engineer"] })], ctx({ role: "viewer" })).decision,
    ).toBe("deny");
  });
  it("deny beats approve beats allow, scoped by action and environment", () => {
    const rules = [
      rule({ id: "a" }),
      rule({ id: "p", effect: "approve", environment: "production" }),
      rule({ id: "d", effect: "deny", actions: ["ec2.stop"] }),
    ];
    expect(decide(rules, ctx())).toMatchObject({
      decision: "allow",
      approvals: 0,
      rule: "a",
    });
    expect(decide(rules, ctx({ environment: "production" }))).toMatchObject({
      decision: "approve",
      approvals: 1,
      rule: "p",
    });
    expect(decide(rules, ctx({ action: "ec2.stop" }))).toMatchObject({
      decision: "deny",
      rule: "d",
    });
    expect(
      decide(rules, ctx({ region: "us-east-1", account_ref: "other" }))
        .decision,
    ).toBe("allow");
    expect(decide([rule({ account_ref: "x" })], ctx()).decision).toBe("deny");
  });
  it("tag changes always need an approver, even at low risk under an allow rule (Q7)", () => {
    const d = decide([rule({})], ctx({ action: "ec2.tags", risk: "low" }));
    expect(d).toMatchObject({ decision: "approve", approvals: 1 });
    expect(d.reason).toMatch(/Tag changes always need an approver/);
    // A deny still wins, and other low-risk actions keep their rule.
    expect(decide([rule({ effect: "deny", actions: ["ec2.tags"] })], ctx({ action: "ec2.tags" })).decision).toBe("deny");
    expect(decide([rule({})], ctx({ action: "ec2.start", risk: "low" })).decision).toBe("allow");
  });
  it("every always-approve action exists in the catalog (a rename can't drop the rule)", () => {
    // AWS actions are in the catalog; Splunk service actions (ADR-0011) in SPLUNK_ACTION; macro changes (ADR-0012) in MACRO_ACTION.
    for (const id of Object.keys(ALWAYS_APPROVE)) expect(ACTION.has(id) || SPLUNK_ACTION.has(id as SplunkActionId) || isMacroAction(id) || isConfigAction(id)).toBe(true);
    for (const id of MACRO_ACTION.keys()) expect(ALWAYS_APPROVE[id]).toBeTruthy();
    for (const id of CONFIG_ACTION.keys()) expect(ALWAYS_APPROVE[id]).toBeTruthy();
  });
  it("stop and reboot always need an approver too (Q8)", () => {
    for (const action of ["ec2.stop", "ec2.reboot"]) {
      const d = decide([rule({})], ctx({ action, risk: "medium" }));
      expect(d).toMatchObject({ decision: "approve", approvals: 1 });
      expect(d.reason).toMatch(/always needs an approver/);
    }
  });
  it("high risk needs one approver and critical two, whatever the rules say", () => {
    expect(decide([rule({})], ctx({ risk: "high" }))).toMatchObject({
      decision: "approve",
      approvals: 1,
    });
    expect(decide([rule({})], ctx({ risk: "critical" }))).toMatchObject({
      decision: "approve",
      approvals: 2,
    });
  });
});

describe("operation catalog", () => {
  it("only uses known, narrow EC2 write actions", () => {
    expect(tierActions("routine")).toEqual([
      "ec2:CreateImage",
      "ec2:CreateSnapshot",
      "ec2:CreateTags",
      "ec2:RebootInstances",
      "ec2:StartInstances",
      "ec2:StopInstances",
    ]);
    // Only the build tier may delete, and only restore-test volumes (checked in the policy test below).
    for (const a of ACTIONS.filter((x) => x.tier !== "build"))
      expect(a.iam.every((x) => !/\*|Delete|Terminate|iam:/.test(x))).toBe(true);
    expect(ACTIONS.flatMap((a) => a.iam).filter((x) => /Delete|Terminate/.test(x))).toEqual(["ec2:DeleteVolume"]);
  });
  it("raises risk one level on production resources", () => {
    const stop = ACTION.get("ec2.stop")!;
    expect(riskFor(stop, {})).toBe("medium");
    expect(riskFor(stop, { Environment: "Production" })).toBe("high");
  });
  it("validates tag input", () => {
    const t = ACTION.get("ec2.tags")!;
    expect(
      t.inputProblem({ tags: [{ key: "Owner", value: "soc" }] }),
    ).toBeNull();
    expect(t.inputProblem({ tags: [] })).toMatch(/1 to 10/);
    expect(t.inputProblem({ tags: [{ key: "aws:x", value: "1" }] })).toMatch(
      /reserved/,
    );
    expect(
      t.inputProblem({
        tags: [
          { key: "a", value: "1" },
          { key: "a", value: "2" },
        ],
      }),
    ).toMatch(/twice/);
    expect(
      t.inputProblem({ tags: [{ key: "a", value: "1" }], extra: 1 }),
    ).toMatch(/Only tags/);
    expect(ACTION.get("ec2.start")!.inputProblem({ force: true })).toMatch(
      /no input/,
    );
  });
});

// A fake EC2 that changes state when told to, after `lag` reads.
function fakeEc2(
  start: InstanceLive,
  opts: { fail?: unknown; failTimes?: number; lag?: number } = {},
) {
  const calls: string[] = [];
  let inst = { ...start, tags: { ...start.tags } };
  let pending: InstanceLive | null = null;
  let reads = 0;
  let failures = 0;
  const act = (name: string, next: InstanceLive) => {
    calls.push(name);
    if (opts.fail && failures < (opts.failTimes ?? Infinity)) {
      failures++;
      throw opts.fail;
    }
    pending = next;
    reads = 0;
  };
  const port: Ec2Port = {
    instance: async () => {
      if (pending && ++reads > (opts.lag ?? 0)) {
        inst = pending;
        pending = null;
      }
      return inst;
    },
    instanceStatusOk: async () => true,
    volume: async () => null,
    snapshotByTag: async () => null,
    snapshot: async () => null,
    start: async () => act("start", { ...inst, state: "running" }),
    stop: async () => act("stop", { ...inst, state: "stopped" }),
    reboot: async () => act("reboot", { ...inst }),
    createTags: async (_id, tags) =>
      act("tags", { ...inst, tags: { ...inst.tags, ...tags } }),
    createSnapshot: async () => "snap-1",
  };
  return { port, calls };
}

const op = (
  action: string,
  live: Record<string, unknown>,
  input = {},
): OpRow => ({
  id: "op-1",
  number: 7,
  action,
  input,
  state_hash: stateHash(live),
  resource_type: "ec2_instance",
  resource_id: "i-1",
  resource_name: "splunk-01",
  region: "eu-north-1",
  result: {},
  started_at: null,
});

function deps(port: Ec2Port, extra: Partial<Deps> = {}) {
  let t = 0;
  const statuses: string[] = [];
  const d: Deps = {
    port,
    tags: {},
    paused: async () => false,
    status: async (s) => void statuses.push(s),
    step: async () => undefined,
    sleep: async (ms) => void (t += ms),
    now: () => t,
    ...extra,
  };
  return { d, statuses };
}

const stopped: InstanceLive = { state: "stopped", type: "t3.micro", tags: {} };
const awsErr = (name: string, status?: number) =>
  Object.assign(new Error(name), {
    name,
    $metadata: status ? { httpStatusCode: status } : {},
  });

describe("running an operation", () => {
  it("succeeds only when the read-back shows the new state", async () => {
    const { port, calls } = fakeEc2(stopped, { lag: 2 });
    const { d, statuses } = deps(port);
    const o = await runOperation(op("ec2.start", { ...stopped }), d);
    expect(o).toMatchObject({
      status: "succeeded",
      after: { state: "running" },
      before: { state: "stopped" },
    });
    expect(calls).toEqual(["start"]);
    expect(statuses).toEqual(["executing", "verifying"]);
  });

  it("refuses when the resource changed after the preview", async () => {
    const { port, calls } = fakeEc2(stopped);
    const { d } = deps(port);
    const o = await runOperation(
      op("ec2.start", { ...stopped, type: "t3.large" }),
      d,
    );
    expect(o.status).toBe("failed");
    expect(o.error).toMatch(/changed after the preview/);
    expect(calls).toEqual([]);
  });

  it("waits in the queue when operations are paused, without calling AWS", async () => {
    const { port, calls } = fakeEc2(stopped);
    const { d } = deps(port, { paused: async () => true });
    expect(
      (await runOperation(op("ec2.start", { ...stopped }), d)).status,
    ).toBe("queued");
    expect(calls).toEqual([]);
  });

  it("a 4xx from AWS is a failure (nothing happened)", async () => {
    const { port } = fakeEc2(stopped, {
      fail: awsErr("UnauthorizedOperation", 403),
    });
    const { d } = deps(port);
    const o = await runOperation(op("ec2.start", { ...stopped }), d);
    expect(o.status).toBe("failed");
    expect(o.error).toMatch(/change role doesn't allow/);
    expect(refused(awsErr("x", 400))).toBe(true);
    expect(refused(awsErr("x", 503))).toBe(false);
  });

  it("no clear answer: a safe action is sent once more, a reboot never", async () => {
    const start = fakeEc2(stopped, {
      fail: awsErr("TimeoutError"),
      failTimes: 1,
    });
    expect(
      (await runOperation(op("ec2.start", { ...stopped }), deps(start.port).d))
        .status,
    ).toBe("succeeded");
    expect(start.calls).toEqual(["start", "start"]);

    const running: InstanceLive = { ...stopped, state: "running" };
    const reboot = fakeEc2(running, {
      fail: awsErr("TimeoutError"),
      failTimes: 1,
    });
    const o = await runOperation(
      op("ec2.reboot", { ...running }),
      deps(reboot.port).d,
    );
    expect(o.status).toBe("unknown");
    expect(reboot.calls).toEqual(["reboot"]);
  });

  it("the expected state never seen in time is unknown, not success", async () => {
    const { port } = fakeEc2(stopped, { lag: 10_000 });
    const o = await runOperation(op("ec2.start", { ...stopped }), deps(port).d);
    expect(o.status).toBe("unknown");
    expect(o.error).toMatch(/wasn't seen within 10 min/);
  });

  it("a snapshot retry reuses the snapshot this operation already made", async () => {
    const snap = ACTION.get("ebs.snapshot")!;
    const made: string[] = [];
    const port = {
      snapshotByTag: async () => ({
        id: "snap-old",
        state: "pending",
        progress: "10%",
      }),
      createSnapshot: async () => {
        made.push("new");
        return "snap-new";
      },
    } as unknown as Ec2Port;
    const r = await snap.execute(
      port,
      {
        resource_type: "ebs_volume",
        resource_id: "vol-1",
        name: null,
        region: "x",
        tags: {},
      },
      {},
      "op-1",
    );
    expect(r).toEqual({ snapshot_id: "snap-old", reused: true });
    expect(made).toEqual([]);
  });
});

describe("operations in the Activity Log", () => {
  it("links a CloudTrail call to the OpsX operation that made it", () => {
    const base = {
      account_id: "acc",
      account: "123456789012",
      event_id: "e",
      region: "eu-north-1",
      event_time: new Date(),
      event_name: "StartInstances",
      event_source: "ec2.amazonaws.com",
      source_ip: null,
      outcome: "success" as const,
      error_code: null,
      resources: [],
      refreshed: [],
      actor_type: "AssumedRole",
    };
    const owner = { customer_id: null, customer: null };
    expect(
      fromTrail(
        {
          ...base,
          actor:
            "arn:aws:sts::123456789012:assumed-role/OpsX-Operator-Routine/opsx-op-42",
        },
        owner,
      ).evidence.operation,
    ).toBe(42);
    expect(
      fromTrail(
        { ...base, actor: "arn:aws:iam::123456789012:user/alice" },
        owner,
      ).evidence.operation,
    ).toBeNull();
  });
  it("records an operation result with its resource, before and after", () => {
    const e = fromAudit({
      id: "9",
      at: new Date(),
      actor_user_id: null,
      actor_label: "system:operator",
      action: "operation.succeeded",
      target_type: "operation",
      target_id: "op-1",
      ip: null,
      customer: null,
      detail: {
        account: "123456789012",
        account_ref: "acc",
        region: "eu-north-1",
        type: "ec2_instance",
        resource_id: "i-1",
        name: "splunk-01",
        before: { state: "stopped" },
        after: { state: "running" },
      },
    });
    expect(e).toMatchObject({
      category: "operation",
      result: "succeeded",
      aws_account: "123456789012",
      region: "eu-north-1",
      resources: [{ id: "i-1", name: "splunk-01" }],
      before: { state: "stopped" },
      after: { state: "running" },
      approval_ref: "op-1",
    });
  });
});

describe("why an action isn't available now", () => {
  const stop = ACTION.get("ec2.stop")!, start = ACTION.get("ec2.start")!, tags = ACTION.get("ec2.tags")!;
  const can = { self: false, paused: false, connection: "ready" as const, policy: { decision: "approve", reason: "needs an approver" }, state: "running" };
  it("follows the instance's state", () => {
    expect(unavailable(stop, can)).toBeNull();
    expect(unavailable(start, can)).toBe("It is running; this needs it stopped.");
    expect(unavailable(start, { ...can, state: "stopped" })).toBeNull();
    expect(unavailable(ACTION.get("ec2.resize")!, can)).toMatch(/needs it stopped/);
    for (const state of ["pending", "stopping", "terminated"]) for (const a of [stop, start, ACTION.get("ec2.reboot")!]) expect(unavailable(a, { ...can, state })).toMatch(/needs it/);
  });
  it("doesn't guess when the state isn't known: the preview decides", () => {
    expect(unavailable(start, { ...can, state: null })).toBeNull();
  });
  it("never offers to stop OpsX's own server, whatever else is true", () => {
    for (const id of SELF_REFUSED) expect(unavailable(ACTION.get(id)!, { ...can, self: true, paused: true })).toMatch(/OpsX itself runs on/);
    expect(unavailable(start, { ...can, self: true, state: "stopped" })).toBeNull();
    expect(unavailable(tags, { ...can, self: true })).toBeNull();
  });
  it("names what is missing before the state", () => {
    expect(unavailable(start, { ...can, paused: true })).toMatch(/paused/);
    expect(unavailable(start, { ...can, connection: "missing" })).toMatch(/only read this account/);
    expect(unavailable(start, { ...can, connection: "disabled" })).toMatch(/switched off/);
    expect(unavailable(start, { ...can, policy: { decision: "deny", reason: "No policy allows this." } })).toBe("No policy allows this.");
  });
  it("knows OpsX's own instance from its session or from what opsxctl noted", () => {
    expect(ownInstances("arn:aws:sts::123456789012:assumed-role/OpsX/i-0abc", undefined)).toEqual(["i-0abc"]);
    expect(ownInstances("arn:aws:sts::123456789012:assumed-role/OpsXRead/opsx", "i-0abc")).toEqual(["i-0abc"]);
    expect(ownInstances(null, "")).toEqual([]);
  });
});
