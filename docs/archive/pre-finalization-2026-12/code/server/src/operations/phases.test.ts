import { describe, expect, it } from "vitest";
import { ACTION, riskFor, tierPolicy, type Ec2Port } from "./catalog";
import { decide } from "./policy";
import { assess, clonePlan, readiness } from "./planning";
import { buildTemplate, diffTemplates, type Row } from "./templates";

const A = (id: string) => ACTION.get(id)!;
const T = { resource_type: "x", resource_id: "r-1", name: null, region: "eu-north-1", tags: {} };

describe("phase 2b actions", () => {
  it("resize only while stopped and to a different type", () => {
    const a = A("ec2.resize");
    expect(a.inputProblem({ instance_type: "t3.large" })).toBeNull();
    expect(a.inputProblem({ instance_type: "large" })).toMatch(/instance type/);
    expect(a.precondition({ state: "running", type: "t3.micro" }, { instance_type: "t3.large" })).toMatch(/stop it first/);
    expect(a.precondition({ state: "stopped", type: "t3.large" }, { instance_type: "t3.large" })).toMatch(/already/);
    expect(a.precondition({ state: "stopped", type: "t3.micro" }, { instance_type: "t3.large" })).toBeNull();
  });
  it("volumes only grow, one change at a time", () => {
    const a = A("ebs.modify");
    expect(a.inputProblem({})).toMatch(/at least one/);
    expect(a.precondition({ size_gib: 100, modification: null }, { size_gib: 50 })).toMatch(/only grow/);
    expect(a.precondition({ size_gib: 100, modification: "optimizing" }, { size_gib: 200 })).toMatch(/in progress/);
  });
  it("attach needs the same Availability Zone", () => {
    const a = A("ebs.attach");
    expect(a.inputProblem({ instance_id: "i-0123456789abcdef0", device: "/dev/sdf" })).toBeNull();
    expect(a.inputProblem({ instance_id: "i-0123456789abcdef0", device: "/dev/sda1" })).toMatch(/device/);
    expect(a.precondition({ state: "available", zone: "eu-north-1a", instance_state: "running", instance_zone: "eu-north-1b" }, {})).toMatch(/same Availability Zone/);
  });
  it("opening a port to the internet is critical: two approvers", () => {
    const a = A("sg.ingress_add");
    const world = { protocol: "tcp", from_port: 22, to_port: 22, cidr: "0.0.0.0/0" };
    expect(riskFor(a, {}, world)).toBe("critical");
    expect(riskFor(a, {}, { ...world, cidr: "10.0.0.0/8" })).toBe("medium");
    expect(a.plan({ ingress: [] }, world, T).warnings[0]).toMatch(/administration port/);
    const rule = { id: "r", effect: "allow" as const, roles: ["engineer"], actions: [], account_ref: null, region: null, customer_id: null, resource_type: null, environment: null, note: "n" };
    expect(decide([rule], { role: "engineer", action: a.id, account_ref: "a", region: "r", customer_id: null, resource_type: "security_group", environment: null, risk: "critical" })).toMatchObject({ decision: "approve", approvals: 2 });
    expect(a.inputProblem({ ...world, cidr: "999.0.0.0/8" })).toMatch(/range/);
    expect(a.inputProblem({ ...world, from_port: 30, to_port: 20 })).toMatch(/Ports/);
    expect(A("sg.ingress_remove").precondition({ ingress: [] }, world)).toMatch(/No rule matches/);
  });
});

describe("phase 3 actions", () => {
  it("restore test: success means the test volume was created and cleaned up", async () => {
    const a = A("snapshot.restore_test");
    expect(a.precondition({ state: "pending" }, { zone: "eu-north-1a" })).toMatch(/completed/);
    const gonePort = { volume: async () => null } as unknown as Ec2Port;
    expect(await a.verify(gonePort, T, {}, { test_volume: "vol-1", available_after_s: 40 }, 0)).toMatchObject({ done: true, ok: true });
  });
  it("sharing an encrypted image warns about KMS", () => {
    expect(A("ami.share").plan({ state: "available", encrypted: true }, { account_id: "123456789012" }, T).warnings.join(" ")).toMatch(/customer-managed KMS key/);
  });
  it("a change set with no changes is a success, not a failure", async () => {
    const port = { changeSet: async () => ({ status: "FAILED", execStatus: "UNAVAILABLE", reason: "The submitted information didn't contain changes.", changes: [] }) } as unknown as Ec2Port;
    expect(await A("cfn.change_set").verify(port, T, {}, { change_set: "opsx-1" }, 0)).toMatchObject({ done: true, ok: true });
  });
  it("failover deployments are critical", () => {
    expect(riskFor(A("cfn.execute"), {}, { purpose: "failover" })).toBe("critical");
    expect(riskFor(A("cfn.execute"), {}, { purpose: "deploy" })).toBe("high");
  });
  it("the build role may delete only restore-test volumes and use only opsx-* stacks", () => {
    const p = tierPolicy("build", ["eu-north-1"], "123456789012");
    const del = p.Statement.find((s) => s.Sid === "OpsXDeleteOnlyRestoreTests")!;
    expect(del.Condition).toMatchObject({ StringEquals: { "aws:ResourceTag/opsx:restore-test": "true", "aws:RequestedRegion": ["eu-north-1"] } });
    expect(p.Statement.find((s) => s.Sid === "OpsXStacks")!.Resource).toBe("arn:aws:cloudformation:*:123456789012:stack/opsx-*/*");
    expect(JSON.stringify(p.Statement.find((s) => s.Sid === "OpsXbuild"))).not.toMatch(/Delete/);
  });
});

const rows: Row[] = [
  { type: "vpc", resource_id: "vpc-1", name: "lab", state: "available", tags: { Name: "lab" }, config: { cidr: "10.0.0.0/16" } },
  { type: "subnet", resource_id: "subnet-a", name: "pub", state: "available", tags: {}, config: { vpcId: "vpc-1", cidr: "10.0.1.0/24", zone: "eu-north-1a", mapPublicIpOnLaunch: true } },
  { type: "subnet", resource_id: "subnet-b", name: "priv", state: "available", tags: {}, config: { vpcId: "vpc-1", cidr: "10.0.2.0/24", zone: "eu-north-1b" } },
  { type: "internet_gateway", resource_id: "igw-1", name: null, state: "available", tags: {}, config: { vpcs: ["vpc-1"] } },
  { type: "route_table", resource_id: "rtb-1", name: "public", state: null, tags: {}, config: { vpcId: "vpc-1", main: false, subnets: ["subnet-a"], routes: [{ destination: "10.0.0.0/16", targetType: "local", target: "local" }, { destination: "0.0.0.0/0", targetType: "internet_gateway", target: "igw-1" }] } },
  { type: "route_table", resource_id: "rtb-main", name: null, state: null, tags: {}, config: { vpcId: "vpc-1", main: true, subnets: [], routes: [{ destination: "0.0.0.0/0", targetType: "nat_gateway", target: "nat-1" }] } },
  { type: "security_group", resource_id: "sg-1", name: "splunk", state: null, tags: {}, config: { vpcId: "vpc-1", description: "splunk", ingress: [{ protocol: "tcp", from: 8089, to: 8089, cidrs: ["10.0.0.0/16"], ipv6: [], prefixLists: [], groups: [{ id: "sg-1" }] }], egress: [{ protocol: "all", from: null, to: null, cidrs: ["0.0.0.0/0"], ipv6: [], prefixLists: [], groups: [] }] } },
  { type: "ec2_instance", resource_id: "i-1", name: "splunk-01", state: "running", tags: { Name: "splunk-01", "aws:cloudformation:stack-name": "x" }, config: { vpcId: "vpc-1", subnetId: "subnet-b", imageId: "ami-1", instanceType: "t3.large", securityGroups: [{ id: "sg-1" }], iamProfile: "arn:aws:iam::1:instance-profile/x" } },
  { type: "nat_gateway", resource_id: "nat-1", name: null, state: "available", tags: {}, config: { vpcId: "vpc-1" } },
  { type: "vpc", resource_id: "vpc-other", name: null, state: null, tags: {}, config: {} },
];

describe("templates", () => {
  const t = buildTemplate("vpc-1", rows, "eu-north-1");
  const R = t.body.Resources as Record<string, any>;
  it("recreates the VPC's network, groups and instances, nothing else", () => {
    const types = Object.values(R).map((r) => r.Type);
    expect(types.filter((x) => x === "AWS::EC2::Subnet")).toHaveLength(2);
    expect(types).toContain("AWS::EC2::InternetGateway");
    expect(types).toContain("AWS::EC2::Instance");
    expect(JSON.stringify(R)).not.toContain("vpc-other");
    expect(JSON.stringify(R)).not.toContain("aws:cloudformation");
  });
  it("maps zones by position and makes image and type parameters", () => {
    const sub = Object.values(R).find((r) => r.Type === "AWS::EC2::Subnet" && r.Properties.CidrBlock === "10.0.2.0/24");
    expect(sub.Properties.AvailabilityZone).toEqual({ "Fn::Select": [1, { "Fn::GetAZs": "" }] });
    expect(t.parameters.AmiInstancesplunk01!.default).toBe("ami-1");
  });
  it("puts self-referencing rules in their own resource, and lists what it can't do", () => {
    expect(Object.values(R).some((r) => r.Type === "AWS::EC2::SecurityGroupIngress")).toBe(true);
    const why = t.manual.map((m) => `${m.resource}: ${m.why}`).join("\n");
    expect(why).toMatch(/nat_gateway/);
    expect(why).toMatch(/route 0.0.0.0\/0.*nat_gateway/);
    expect(why).toMatch(/IAM instance profile/);
  });
  it("subnets without their own table get the main table's copy", () => {
    expect(Object.keys(R).some((k) => k.startsWith("MainRoutes") && k.endsWith("Subnetpriv"))).toBe(true);
  });
  it("diffs versions per resource", () => {
    const b = { Resources: { ...R, Extra: { Type: "AWS::EC2::VPC" } } };
    expect(diffTemplates(t.body, b)).toEqual([{ logical: "Extra", change: "added" }]);
  });
});

describe("planning", () => {
  it("clone plan: image → copy → share → deploy, then checks and manual items", () => {
    const s = clonePlan({ instances: [{ id: "i-1", name: "splunk-01", logical: "Instancesplunk01" }], sourceAccount: "111111111111", sourceRegion: "eu-north-1", targetAccount: "222222222222", targetRegion: "eu-west-1", stackName: "opsx-lab", manual: [{ resource: "nat", why: "x" }] });
    expect(s.filter((x) => x.kind === "operation").map((x) => x.action)).toEqual(["ec2.create_image", "ami.copy_region", "ami.share", "cfn.change_set", "cfn.execute"]);
    expect(s.find((x) => x.action === "ami.share")!.target!.from_step).toBe(2);
    expect(s.at(-1)!.kind).toBe("manual");
  });
  it("readiness: unknown is never green, copies older than the RPO fail, untested plans warn", () => {
    const base = { plan: { rpo_minutes: 60, rto_minutes: 120, region: "eu-north-1", dr_region: "eu-west-1", volumes: ["vol-1"], instances: [], has_template: true }, volumeCopies: {}, instanceImages: {}, connection: "ok" as const, drills: [], now: Date.parse("2026-11-16T12:00:00Z") };
    expect(readiness({ ...base, drInScope: false }).state).toBe("unknown");
    expect(readiness({ ...base, drInScope: true, volumeCopies: { "vol-1": "2026-11-16T09:00:00Z" } }).state).toBe("fail");
    const fresh = readiness({ ...base, drInScope: true, volumeCopies: { "vol-1": "2026-11-16T11:30:00Z" } });
    expect(fresh.state).toBe("warn");
    expect(fresh.checks.at(-1)!.detail).toMatch(/Never tested/);
    const drilled = readiness({ ...base, drInScope: true, volumeCopies: { "vol-1": "2026-11-16T11:30:00Z" }, drills: [{ kind: "drill", result: "succeeded", started_at: "2026-11-10T10:00:00Z", finished_at: "2026-11-10T11:00:00Z", data_point: "2026-11-10T09:30:00Z" }] });
    expect(drilled.state).toBe("ok");
  });
  it("portability never promises one-click moves to another provider", () => {
    const r = assess(rows.slice(0, 8), "azure");
    expect(r.some((x) => x.automation === "automated")).toBe(false);
    expect(assess(rows.slice(0, 8), "aws_region").find((x) => x.type === "ec2_instance")!.automation).toBe("automated");
  });
});
