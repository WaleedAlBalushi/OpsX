import { CloudWatchClient, DescribeAlarmsCommand } from "@aws-sdk/client-cloudwatch";
import { describe, expect, it } from "vitest";
import { instrument } from "./client";
import { COLLECTORS } from "./collectors";
import { instances, rulesOf, securityGroups } from "./collectors/ec2";
import { healthEvents } from "./collectors/monitoring";
import { routeTarget, subnets, vpn } from "./collectors/network";
import type { CollectCtx } from "./collectors/types";
import { bounded, diff, failureOf, hashOf, missingAction, prepareRows, stable } from "./engine";
import { Ledger, overBudget, priceOf } from "./ledger";
import { FORBIDDEN, policyDocument, policyLines } from "./policy";
import { backoffMinutes, classifyRegion as classify, intervalFor, isWorkload, nextDue } from "./regions";
import { principalPattern, roleTemplate, trustPolicy } from "./templates";

// Ported from OpsX v2 `aws/discovery.test.ts` (the parts for the Phase 2a collectors), plus the new ledger, Region
// class and template rules.

// Fake AWS for collectors: each command answers by its class name.
function ctx(answers: Record<string, (input: any) => unknown>): CollectCtx {
  return {
    region: "eu-north-1",
    apiRegion: "eu-north-1",
    awsAccountId: "123456789012",
    client: () =>
      ({
        send: async (cmd: { constructor: { name: string }; input: unknown }) => {
          const f = answers[cmd.constructor.name];
          if (!f) throw Object.assign(new Error(`not mocked: ${cmd.constructor.name}`), { name: "NotMocked" });
          return f(cmd.input);
        },
        destroy: () => undefined,
      }) as never,
  };
}

describe("registry", () => {
  it("has unique ids and types, and only read-only actions", () => {
    const ids = COLLECTORS.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    const types = COLLECTORS.flatMap((c) => c.types);
    expect(new Set(types).size).toBe(types.length);
    for (const c of COLLECTORS)
      for (const a of c.actions) {
        expect(a).toMatch(/^[a-z0-9-]+:(Describe|List|Get)[A-Za-z]+$/);
        expect(FORBIDDEN.some((f) => f.test(a))).toBe(false);
      }
  });
});

describe("policy", () => {
  it("contains exactly the actions of the collectors switched on, region-limited", () => {
    const all = policyDocument([], ["eu-north-1"]);
    const regional = all.Statement[0]!;
    expect(regional.Condition).toEqual({ StringEquals: { "aws:RequestedRegion": ["eu-north-1"] } });
    expect(regional.Action).toContain("ec2:DescribeVpcs");
    expect(JSON.stringify(all)).not.toContain('*"]');
    const off = policyDocument(["vpc.vpcs"], null);
    expect(off.Statement[0]!.Action).not.toContain("ec2:DescribeVpcs");
    expect(off.Statement[0]).not.toHaveProperty("Condition");
    const global = off.Statement.find((s) => s.Sid === "OpsXReadOnlyGlobal")!;
    expect(global.Action).toContain("ec2:DescribeRegions");
    expect(global.Action).toContain("health:DescribeEvents");
  });
  it("says which collector needs each action", () => {
    expect(policyLines([]).find((x) => x.action === "ec2:DescribeSecurityGroups")!.usedBy).toEqual(["Security groups"]);
  });
});

describe("engine helpers", () => {
  it("hashes the same configuration the same, whatever the key order", () => {
    expect(stable({ b: 1, a: [2, { d: 1, c: 0 }] })).toBe(stable({ a: [2, { c: 0, d: 1 }], b: 1 }));
    const r = { name: "x", state: "running", tags: { a: "1" }, config: { k: 1 } };
    expect(hashOf(r)).toBe(hashOf({ ...r, config: { k: 1 } }));
    expect(hashOf(r)).not.toBe(hashOf({ ...r, state: "stopped" }));
  });
  it("keeps only the changed parts as before / after", () => {
    const d = diff(
      { name: "web", state: null, tags: {}, config: { ingress: [{ from: 443 }], vpcId: "vpc-1" } },
      { name: "web", state: null, tags: {}, config: { ingress: [{ from: 443 }, { from: 22 }], vpcId: "vpc-1" } },
    );
    expect(d.fields).toEqual(["config.ingress"]);
    expect(d.before).toEqual({ "config.ingress": [{ from: 443 }] });
    expect(d.after["config.ingress"]).toHaveLength(2);
  });
  it("bounds huge configurations", () => {
    expect(bounded({ rules: "x".repeat(300_000) })).toEqual({ _truncated: true, keys: ["rules"] });
  });
  it("names the missing action and its cause, and never calls a denial an empty account", () => {
    expect(
      missingAction("User: arn:aws:sts::1:assumed-role/R/i is not authorized to perform: ec2:DescribeVpcs because", [
        "x",
      ]),
    ).toBe("ec2:DescribeVpcs");
    const f = failureOf(
      Object.assign(
        new Error(
          "You are not authorized to perform this operation. ... because no identity-based policy allows the ec2:DescribeSecurityGroups action",
        ),
        {
          name: "UnauthorizedOperation",
        },
      ),
      securityGroups,
    );
    expect(f.state).toBe("denied");
    expect(f.missing).toBe("ec2:DescribeSecurityGroups");
    expect(f.cause).toBe("missing_allow");
    expect(failureOf(Object.assign(new Error("no plan"), { name: "NotEnabled" }), healthEvents).state).toBe(
      "not_enabled",
    );
    expect(failureOf(Object.assign(new Error("socket hang up"), { name: "TimeoutError" }), securityGroups).state).toBe(
      "failed",
    );
  });
  it("places global rows in their own Region and hashes the bounded config", () => {
    const rows = prepareRows(healthEvents, "global", [
      { type: "health_event", id: "arn:1", name: "x", state: "open", tags: {}, config: {}, region: "eu-north-1" },
      { type: "health_event", id: "arn:2", name: "y", state: "open", tags: {}, config: {} },
    ]);
    expect(rows.map((r) => r.region)).toEqual(["eu-north-1", "global"]);
    expect(rows[0]!.has_status).toBe(false);
  });
});

describe("collectors", () => {
  it("routes: names the target type and skips local routes", () => {
    expect(routeTarget({ GatewayId: "local" })).toBeNull();
    expect(routeTarget({ GatewayId: "igw-1" })).toEqual(["internet_gateway", "igw-1"]);
    expect(routeTarget({ NatGatewayId: "nat-1" })).toEqual(["nat_gateway", "nat-1"]);
    expect(routeTarget({ TransitGatewayId: "tgw-1" })).toEqual(["transit_gateway", "tgw-1"]);
  });
  it("security group rules keep what is allowed and from where", () => {
    const r = rulesOf([
      {
        IpProtocol: "tcp",
        FromPort: 443,
        ToPort: 443,
        IpRanges: [{ CidrIp: "0.0.0.0/0" }],
        UserIdGroupPairs: [{ GroupId: "sg-2" }],
      },
    ]);
    expect(r[0]).toMatchObject({
      protocol: "tcp",
      from: 443,
      to: 443,
      cidrs: ["0.0.0.0/0"],
      groups: [{ id: "sg-2", account: null }],
    });
  });
  it("instances: links to subnet, VPC and security groups, each with its evidence; no public address", async () => {
    const r = await instances.collect(
      ctx({
        DescribeInstancesCommand: () => ({
          Reservations: [
            {
              Instances: [
                {
                  InstanceId: "i-1",
                  SubnetId: "subnet-1",
                  VpcId: "vpc-1",
                  PublicIpAddress: "203.0.113.9",
                  SecurityGroups: [{ GroupId: "sg-1" }],
                  State: { Name: "running" },
                },
              ],
            },
          ],
        }),
      }),
    );
    expect(r.complete).toBe(true);
    expect(JSON.stringify(r.rows)).not.toContain("203.0.113.9");
    expect(r.rows[0]!.config.hasPublicIp).toBe(true);
    expect(r.links.map((l) => `${l.relation}:${l.toId}`).sort()).toEqual([
      "in_subnet:subnet-1",
      "in_vpc:vpc-1",
      "uses:sg-1",
    ]);
    expect(r.links.every((l) => l.evidence.call === "ec2:DescribeInstances")).toBe(true);
  });
  it("subnets: free IPs are status, not configuration", async () => {
    const r = await subnets.collect(
      ctx({
        DescribeSubnetsCommand: () => ({
          Subnets: [{ SubnetId: "subnet-1", VpcId: "vpc-1", AvailableIpAddressCount: 250 }],
        }),
      }),
    );
    expect(r.rows[0]!.config).not.toHaveProperty("availableIps");
    expect(r.rows[0]!.status).toEqual({ availableIps: 250 });
  });
  it("VPN: never stores the customer gateway configuration (it contains pre-shared keys)", async () => {
    const r = await vpn.collect(
      ctx({
        DescribeVpnConnectionsCommand: () => ({
          VpnConnections: [
            {
              VpnConnectionId: "vpn-1",
              State: "available",
              VpnGatewayId: "vgw-1",
              CustomerGatewayId: "cgw-1",
              CustomerGatewayConfiguration: "<pre_shared_key>SECRET</pre_shared_key>",
            },
          ],
        }),
        DescribeVpnGatewaysCommand: () => ({
          VpnGateways: [
            { VpnGatewayId: "vgw-1", State: "available", VpcAttachments: [{ VpcId: "vpc-1", State: "attached" }] },
          ],
        }),
        DescribeCustomerGatewaysCommand: () => ({
          CustomerGateways: [{ CustomerGatewayId: "cgw-1", IpAddress: "198.51.100.7", BgpAsn: "65000" }],
        }),
      }),
    );
    const text = JSON.stringify(r);
    expect(text).not.toContain("SECRET");
    expect(text).not.toContain("198.51.100.7");
    expect(r.links.map((l) => `${l.fromId}>${l.toId}`)).toContain("vgw-1>vpc-1");
  });
});

describe("ledger", () => {
  it("prices GetMetricData per metric and leaves control-plane reads at $0", () => {
    expect(priceOf("CloudWatch", "GetMetricData", 4000)).toBeCloseTo(0.04, 10);
    expect(priceOf("EC2", "DescribeInstances", 1)).toBe(0);
    expect(priceOf("CostExplorer", "GetCostAndUsage", 1)).toBeCloseTo(0.01, 10);
  });
  it("aggregates calls, units and errors per Region × service × operation, then drains", () => {
    const l = new Ledger();
    l.record({ region: "eu-north-1", service: "CloudWatch", operation: "GetMetricData", units: 40, error: false });
    l.record({ region: "eu-north-1", service: "CloudWatch", operation: "GetMetricData", units: 40, error: true });
    l.record({ region: "eu-west-1", service: "EC2", operation: "DescribeVpcs", units: 1, error: false });
    expect(l.calls).toBe(3);
    const lines = l.drain();
    expect(lines).toHaveLength(2);
    expect(lines.find((x) => x.service === "CloudWatch")).toMatchObject({ calls: 2, units: 80, errors: 1 });
    expect(l.drain()).toEqual([]);
  });
  it("pauses on either daily budget", () => {
    expect(overBudget({ calls: 10, usd: 0.1 }, { callsPerDay: 100, usdPerDay: 1 })).toBeNull();
    expect(overBudget({ calls: 100, usd: 0 }, { callsPerDay: 100, usdPerDay: 1 })).toMatch(/call budget/);
    expect(overBudget({ calls: 1, usd: 1.5 }, { callsPerDay: 100, usdPerDay: 1 })).toMatch(/cost budget/);
  });
  it("the client middleware records every attempt, failed ones too, with the operation name", async () => {
    const ledger = new Ledger();
    const cw = instrument(
      new CloudWatchClient({
        region: "eu-north-1",
        maxAttempts: 1,
        credentials: { accessKeyId: "AKIDTEST", secretAccessKey: "test" },
        requestHandler: {
          handle: async () => Promise.reject(Object.assign(new Error("offline"), { name: "NetworkingError" })),
        },
      }),
      ledger,
      "eu-north-1",
    );
    await expect(cw.send(new DescribeAlarmsCommand({ MaxRecords: 1 }))).rejects.toThrow();
    cw.destroy();
    expect(ledger.drain()).toEqual([
      {
        region: "eu-north-1",
        service: "CloudWatch",
        operation: "DescribeAlarms",
        calls: 1,
        units: 1,
        errors: 1,
        estUsd: 0,
      },
    ]);
  });
});

describe("Region activity classes", () => {
  const now = Date.UTC(2026, 10, 22);
  const daysAgo = (d: number) => new Date(now - d * 86_400_000);
  it("default-VPC plumbing isn't workload; a non-default VPC is", () => {
    expect(isWorkload("subnet", {})).toBe(false);
    expect(isWorkload("vpc", { isDefault: true })).toBe(false);
    expect(isWorkload("vpc", { isDefault: false })).toBe(true);
    expect(isWorkload("ec2_instance", {})).toBe(true);
  });
  it("classifies by workload and recent change", () => {
    expect(classify({ workload: null, lastChangeAt: null, now })).toBe("unknown");
    expect(classify({ workload: 0, lastChangeAt: null, now })).toBe("empty");
    expect(classify({ workload: 0, lastChangeAt: daysAgo(0.5), now })).toBe("active");
    expect(classify({ workload: 3, lastChangeAt: daysAgo(2), now })).toBe("active");
    expect(classify({ workload: 3, lastChangeAt: daysAgo(30), now })).toBe("quiet");
    expect(classify({ workload: 3, lastChangeAt: null, now })).toBe("quiet");
  });
  it("reads empty Regions rarely and quiet ones less often, never globals by class", () => {
    expect(intervalFor(15, "active", "regional")).toBe(15);
    expect(intervalFor(15, "quiet", "regional")).toBe(60);
    expect(intervalFor(120, "quiet", "regional")).toBe(360);
    expect(intervalFor(5, "empty", "regional")).toBe(720);
    expect(intervalFor(15, "empty", "global")).toBe(15);
  });
  it("stops repeating denied and not-enabled reads; retries transient failures with growing gaps", () => {
    expect(backoffMinutes("denied", 1)).toBe(1440);
    expect(backoffMinutes("not_enabled", 1)).toBe(10080);
    expect([1, 2, 3, 10].map((n) => backoffMinutes("failed", n))).toEqual([5, 10, 20, 240]);
    const last = daysAgo(0);
    expect(nextDue({ lastAttempt: null, intervalMin: 15, backoffUntil: null, now }).getTime()).toBe(now);
    expect(
      nextDue({ lastAttempt: last, intervalMin: 15, backoffUntil: new Date(now + 3_600_000), now }).getTime(),
    ).toBe(now + 3_600_000);
  });
});

describe("setup templates", () => {
  const sso = "arn:aws:sts::251783195338:assumed-role/AWSReservedSSO_AdministratorAccess_abc123/waleed";
  it("turns an SSO session into a role pattern under any path", () => {
    expect(principalPattern(sso)).toEqual({
      account: "251783195338",
      arnPattern: "arn:aws:iam::251783195338:role/*AWSReservedSSO_AdministratorAccess_abc123",
    });
    expect(principalPattern("not-an-arn")).toBeNull();
  });
  it("trusts only that identity, and only with the connection's external ID", () => {
    const t = trustPolicy(sso, "x".repeat(40));
    const s = t.Statement[0]!;
    expect(s.Action).toBe("sts:AssumeRole");
    expect(s.Condition.StringEquals["sts:ExternalId"]).toBe("x".repeat(40));
    expect(s.Condition.ArnLike["aws:PrincipalArn"]).toContain("AWSReservedSSO_AdministratorAccess_abc123");
  });
  it("the role template carries the generated read-only policy and nothing writable", () => {
    const tpl = JSON.stringify(roleTemplate({ callerArn: sso, externalId: "y".repeat(40), regions: ["eu-north-1"] }));
    expect(tpl).toContain("ec2:DescribeInstances");
    expect(tpl).not.toMatch(/"(ec2|iam|s3):(Create|Delete|Put|Modify|Run|Terminate)/);
  });
});
