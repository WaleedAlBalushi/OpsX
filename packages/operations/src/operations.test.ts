import { policyDocument } from "@opsx/aws";
import { describe, expect, it } from "vitest";
import { ACTION, ACTIONS, tierActions } from "./catalog";
import { decide, environmentOf, MATRIX, type PolicyContext, type PolicyRule } from "./policy";
import { refused, runOperation, type Deps, type OpRow } from "./run";
import { demoInstanceTemplate, operatorPolicy, operatorTemplate } from "./templates";
import { stateHash, type Ec2Port, type InstanceLive } from "./types";

// Ported from OpsX v2 `operations/operations.test.ts`, plus the D9 matrix, the environment rule (owner decision 4)
// and the Operator role templates.

const rule = (p: Partial<PolicyRule>): PolicyRule => ({
  id: "r",
  effect: "allow",
  roles: ["engineer"],
  actions: [],
  connectionId: null,
  region: null,
  resourceType: null,
  environment: null,
  note: "n",
  ...p,
});
const ctx = (p: Partial<PolicyContext> = {}): PolicyContext => ({
  roles: ["engineer"],
  action: "ec2.start",
  connectionId: "conn",
  region: "eu-north-1",
  resourceType: "ec2_instance",
  environment: "non_production",
  risk: "low",
  ...p,
});

describe("environment from tags", () => {
  it("no tag or an unknown value is production; known non-production values aren't", () => {
    expect(environmentOf({}).cls).toBe("production");
    expect(environmentOf({ Environment: "Lab" })).toMatchObject({ cls: "non_production", value: "lab" });
    expect(environmentOf({ environment: "staging" }).cls).toBe("non_production");
    expect(environmentOf({ Environment: "prod" }).cls).toBe("production");
    expect(environmentOf({ Environment: "blue" })).toMatchObject({
      cls: "production",
      reason: expect.stringMatching(/isn't a known/),
    });
    expect(environmentOf({ Env: "dev" }).cls).toBe("production"); // only the Environment key counts
  });
});

describe("operation policy", () => {
  it("denies by default, and to anyone without an Engineer binding (admin ≠ operator)", () => {
    expect(decide([], ctx()).decision).toBe("deny");
    expect(decide([rule({ roles: ["engineer", "platform_admin"] })], ctx({ roles: ["platform_admin"] }))).toMatchObject(
      {
        decision: "deny",
        reason: expect.stringMatching(/Only Engineers/),
      },
    );
    expect(decide([rule({})], ctx({ roles: ["viewer"] })).decision).toBe("deny");
  });

  it("deny beats approve beats allow, scoped by action, connection and environment", () => {
    const rules = [
      rule({ id: "a" }),
      rule({ id: "p", effect: "approve", environment: "non_production", actions: ["ec2.reboot"] }),
      rule({ id: "d", effect: "deny", actions: ["ec2.stop"], connectionId: "conn" }),
    ];
    expect(decide(rules, ctx())).toMatchObject({ decision: "allow", approvals: 0, rule: "a" });
    expect(decide(rules, ctx({ action: "ec2.reboot", risk: "medium" }))).toMatchObject({
      decision: "approve",
      approvals: 1,
      rule: "p",
    });
    expect(decide(rules, ctx({ action: "ec2.stop" }))).toMatchObject({ decision: "deny", rule: "d" });
    expect(decide(rules, ctx({ action: "ec2.stop", connectionId: "other" })).decision).toBe("allow");
    expect(decide([rule({ region: "us-east-1" })], ctx()).decision).toBe("deny");
  });

  it("the D9 matrix is a floor: production medium needs one approver, whatever the rules say", () => {
    expect(decide([rule({})], ctx({ risk: "medium" }))).toMatchObject({ decision: "allow", approvals: 0 });
    expect(decide([rule({})], ctx({ risk: "medium", environment: "production" }))).toMatchObject({
      decision: "approve",
      approvals: 1,
    });
    expect(decide([rule({})], ctx({ risk: "low", environment: "production" }))).toMatchObject({
      decision: "allow",
      approvals: 0,
    });
    expect(decide([rule({})], ctx({ risk: "high", environment: "production" })).approvals).toBe(2);
    expect(decide([rule({})], ctx({ risk: "critical", environment: "production" }))).toMatchObject({
      approvals: 2,
      securityAdmin: true,
    });
    // Every cell, against D9 §2.
    expect(MATRIX).toEqual({
      low: { non_production: 0, production: 0 },
      medium: { non_production: 0, production: 1 },
      high: { non_production: 1, production: 2 },
      critical: { non_production: 2, production: 2 },
    });
  });
});

describe("operation catalog", () => {
  it("only uses known, narrow EC2 write actions; nothing deletes", () => {
    expect(tierActions("routine")).toEqual([
      "ec2:CreateImage",
      "ec2:CreateSnapshot",
      "ec2:CreateTags",
      "ec2:RebootInstances",
      "ec2:StartInstances",
      "ec2:StopInstances",
    ]);
    expect(tierActions("modify")).toEqual(["ec2:ModifyInstanceAttribute"]);
    for (const a of ACTIONS) expect(a.iam.every((x) => !/\*|Delete|Terminate|iam:|Run/.test(x))).toBe(true);
  });

  it("every read an action does is in the read-only policy", () => {
    const allowed = new Set(
      (policyDocument([], null).Statement as Array<{ Action: string[] }>).flatMap((s) => s.Action),
    );
    for (const a of [
      "ec2:DescribeInstances",
      "ec2:DescribeInstanceStatus",
      "ec2:DescribeVolumes",
      "ec2:DescribeSnapshots",
      "ec2:DescribeImages",
    ])
      expect(allowed.has(a), a).toBe(true);
  });

  it("validates input", () => {
    const t = ACTION.get("ec2.tags")!;
    expect(t.inputProblem({ tags: [{ key: "Owner", value: "soc" }] })).toBeNull();
    expect(t.inputProblem({ tags: [] })).toMatch(/1 to 10/);
    expect(t.inputProblem({ tags: [{ key: "aws:x", value: "1" }] })).toMatch(/reserved/);
    expect(t.inputProblem({ tags: [{ key: "opsx:test", value: "1" }] })).toMatch(/only by OpsX/);
    expect(
      t.inputProblem({
        tags: [
          { key: "a", value: "1" },
          { key: "a", value: "2" },
        ],
      }),
    ).toMatch(/twice/);
    expect(t.inputProblem({ tags: [{ key: "a", value: "1" }], extra: 1 })).toMatch(/Only tags/);
    expect(ACTION.get("ec2.start")!.inputProblem({ force: true })).toMatch(/no input/);
    expect(ACTION.get("ec2.resize")!.inputProblem({ instance_type: "t3.small" })).toBeNull();
    expect(ACTION.get("ec2.resize")!.inputProblem({ instance_type: "t3.small; rm" })).toMatch(/instance type/);
  });

  it("resize needs a stopped instance and a different type", () => {
    const r = ACTION.get("ec2.resize")!;
    expect(r.precondition({ state: "running", type: "t3.micro" }, { instance_type: "t3.small" })).toMatch(
      /stop it first/,
    );
    expect(r.precondition({ state: "stopped", type: "t3.small" }, { instance_type: "t3.small" })).toMatch(/already/);
    expect(r.precondition({ state: "stopped", type: "t3.micro" }, { instance_type: "t3.small" })).toBeNull();
  });
});

// A fake EC2 that changes state when told to, after `lag` reads.
function fakeEc2(start: InstanceLive, opts: { fail?: unknown; failTimes?: number; lag?: number } = {}) {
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
  const port = {
    region: "eu-north-1",
    instance: async () => {
      if (pending && ++reads > (opts.lag ?? 0)) {
        inst = pending;
        pending = null;
      }
      return inst;
    },
    instanceStatusOk: async () => true,
    start: async () => act("start", { ...inst, state: "running" }),
    stop: async () => act("stop", { ...inst, state: "stopped" }),
    reboot: async () => act("reboot", { ...inst }),
    modifyInstanceType: async (_id: string, type: string) => act("resize", { ...inst, type }),
    createTags: async (_id: string, tags: Record<string, string>) =>
      act("tags", { ...inst, tags: { ...inst.tags, ...tags } }),
  } as unknown as Ec2Port;
  return { port, calls };
}

const op = (action: string, live: Record<string, unknown>, input = {}): OpRow => ({
  key: "opsx-op-7",
  action,
  input,
  stateHash: stateHash(live),
  target: { resourceType: "ec2_instance", resourceId: "i-1", name: "web-01", region: "eu-north-1" },
});

function deps(port: Ec2Port, extra: Partial<Deps> = {}) {
  let t = 0;
  const steps: string[] = [];
  const d: Deps = {
    port,
    paused: async () => false,
    step: async (s) => void steps.push(s),
    sleep: async (ms) => void (t += ms),
    now: () => t,
    ...extra,
  };
  return { d, steps };
}

const stopped: InstanceLive = { state: "stopped", type: "t3.micro", tags: { Environment: "lab" } };
const awsErr = (name: string, status?: number) =>
  Object.assign(new Error(name), { name, $metadata: status ? { httpStatusCode: status } : {} });

describe("running an operation", () => {
  it("succeeds only when the read-back shows the new state", async () => {
    const { port, calls } = fakeEc2(stopped, { lag: 2 });
    const { d, steps } = deps(port);
    const o = await runOperation(op("ec2.start", { ...stopped }), d);
    expect(o).toMatchObject({ status: "succeeded", after: { state: "running" }, before: { state: "stopped" } });
    expect(calls).toEqual(["start"]);
    expect(steps).toEqual(["prechecked", "sent"]);
  });

  it("stop → resize → start, each verified by its read-back", async () => {
    const running = { ...stopped, state: "running" };
    const { port, calls } = fakeEc2(running);
    const { d } = deps(port);
    expect((await runOperation(op("ec2.stop", { ...running }), d)).status).toBe("succeeded");
    expect(await runOperation(op("ec2.resize", { ...stopped }, { instance_type: "t3.small" }), d)).toMatchObject({
      status: "succeeded",
      after: { type: "t3.small", state: "stopped" },
    });
    expect((await runOperation(op("ec2.start", { ...stopped, type: "t3.small" }), d)).status).toBe("succeeded");
    expect(calls).toEqual(["stop", "resize", "start"]);
  });

  it("refuses when the resource changed after the preview (drift), without calling AWS", async () => {
    const { port, calls } = fakeEc2(stopped);
    const o = await runOperation(op("ec2.start", { ...stopped, type: "t3.large" }), deps(port).d);
    expect(o).toMatchObject({ status: "failed", error: expect.stringMatching(/changed after the preview/) });
    expect(calls).toEqual([]);
  });

  it("sends nothing while the kill switch is on", async () => {
    const { port, calls } = fakeEc2(stopped);
    expect(await runOperation(op("ec2.start", { ...stopped }), deps(port, { paused: async () => true }).d)).toEqual({
      status: "paused",
    });
    expect(calls).toEqual([]);
  });

  it("a 4xx from AWS is a failure (nothing happened)", async () => {
    const { port } = fakeEc2(stopped, { fail: awsErr("UnauthorizedOperation", 403) });
    const o = await runOperation(op("ec2.start", { ...stopped }), deps(port).d);
    expect(o).toMatchObject({ status: "failed", error: expect.stringMatching(/Operator role doesn't allow/) });
    expect(refused(awsErr("x", 400))).toBe(true);
    expect(refused(awsErr("x", 503))).toBe(false);
  });

  it("no clear answer: a safe action is sent once more, a reboot never", async () => {
    const start = fakeEc2(stopped, { fail: awsErr("TimeoutError"), failTimes: 1 });
    expect((await runOperation(op("ec2.start", { ...stopped }), deps(start.port).d)).status).toBe("succeeded");
    expect(start.calls).toEqual(["start", "start"]);

    const running: InstanceLive = { ...stopped, state: "running" };
    const reboot = fakeEc2(running, { fail: awsErr("TimeoutError"), failTimes: 1 });
    const o = await runOperation(op("ec2.reboot", { ...running }), deps(reboot.port).d);
    expect(o).toMatchObject({ status: "unknown", error: expect.stringMatching(/AWS may have acted/) });
    expect(reboot.calls).toEqual(["reboot"]);
  });

  it("no credentials for the Operator role means nothing was sent: failed, not unknown", async () => {
    const { port, calls } = fakeEc2(stopped, { fail: awsErr("CredentialsProviderError") });
    const o = await runOperation(op("ec2.start", { ...stopped }), deps(port).d);
    expect(o).toMatchObject({ status: "failed", error: expect.stringMatching(/^Nothing was sent/) });
    expect(calls).toEqual(["start"]); // the fake records the attempt; AWS never received it
  });

  it("the expected state never seen in time is unknown, not success", async () => {
    const { port } = fakeEc2(stopped, { lag: 10_000 });
    const o = await runOperation(op("ec2.start", { ...stopped }), deps(port).d);
    expect(o).toMatchObject({ status: "unknown", error: expect.stringMatching(/wasn't seen within 10 min/) });
  });

  it("a snapshot retry reuses the snapshot this operation already made", async () => {
    const made: string[] = [];
    const port = {
      snapshotByTag: async () => ({ id: "snap-old", state: "pending", progress: "10%" }),
      createSnapshot: async () => {
        made.push("new");
        return "snap-new";
      },
    } as unknown as Ec2Port;
    const r = await ACTION.get("ebs.snapshot")!.execute(
      port,
      { resourceType: "ebs_volume", resourceId: "vol-1", name: null, region: "x" },
      {},
      "opsx-op-1",
    );
    expect(r).toEqual({ snapshot_id: "snap-old", reused: true });
    expect(made).toEqual([]);
  });
});

describe("Operator role templates", () => {
  it("allow only the tier's actions in the connection's Regions, and always deny touching OpsX roles or CloudTrail", () => {
    const p = operatorPolicy("modify", ["eu-north-1"]);
    expect(p.Statement[0]).toMatchObject({
      Effect: "Allow",
      Action: ["ec2:ModifyInstanceAttribute"],
      Condition: { StringEquals: { "aws:RequestedRegion": ["eu-north-1"] } },
    });
    expect(p.Statement.slice(1)).toEqual([
      expect.objectContaining({
        Effect: "Deny",
        Action: "iam:*",
        Resource: ["arn:aws:iam::*:role/OpsX-*", "arn:aws:iam::*:policy/OpsX-*"],
      }),
      expect.objectContaining({
        Effect: "Deny",
        Action: ["cloudtrail:StopLogging", "cloudtrail:DeleteTrail", "cloudtrail:UpdateTrail"],
      }),
    ]);
  });

  it("trust only OpsX's base identity with the external ID, one role per chosen tier", () => {
    const t = operatorTemplate({
      callerArn: "arn:aws:sts::111122223333:assumed-role/AWSReservedSSO_Admin_abc/me",
      externalId: "x".repeat(48),
      regions: ["eu-north-1"],
      tiers: ["routine", "modify"],
    });
    expect(Object.keys(t.Resources)).toEqual(["OpsXOperatorRoutine", "OpsXOperatorModify"]);
    const role = t.Resources.OpsXOperatorRoutine as {
      Properties: { RoleName: string; AssumeRolePolicyDocument: { Statement: Array<{ Condition: unknown }> } };
    };
    expect(role.Properties.RoleName).toBe("OpsX-Operator-Routine");
    expect(role.Properties.AssumeRolePolicyDocument.Statement[0]!.Condition).toEqual({
      StringEquals: { "sts:ExternalId": "x".repeat(48) },
      ArnLike: { "aws:PrincipalArn": "arn:aws:iam::111122223333:role/*AWSReservedSSO_Admin_abc" },
    });
  });

  it("the demo instance is a tagged lab t3.micro", () => {
    const i = demoInstanceTemplate().Resources.OpsXDemoInstance.Properties;
    expect(i.InstanceType).toBe("t3.micro");
    expect(i.Tags).toEqual(
      expect.arrayContaining([
        { Key: "Environment", Value: "lab" },
        { Key: "opsx:test", Value: "true" },
      ]),
    );
    expect(environmentOf(Object.fromEntries(i.Tags.map((t) => [t.Key, t.Value]))).cls).toBe("non_production");
  });
});
