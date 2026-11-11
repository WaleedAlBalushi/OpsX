import { describe, expect, it } from "vitest";
import { COLLECTORS } from "./collectors";
import * as apps from "./collectors/apps";
import { routeTarget, vpn, subnets } from "./collectors/network";
import { instances, rulesOf, securityGroups } from "./collectors/ec2";
import {
  lambdaFunctions,
  loadBalancers,
  resourceExplorer,
} from "./collectors/services";
import type { CollectCtx } from "./collectors/types";
import {
  bounded,
  diff,
  failureOf,
  hashOf,
  missingAction,
  stable,
} from "./discovery";
import { scopeRegions } from "./inventory";
import { FORBIDDEN, policyDocument, policyLines } from "./policy";
import { isDue, pool } from "./scheduler";

// Fake AWS for collectors: each command answers by its class name.
function ctx(answers: Record<string, (input: any) => unknown>): CollectCtx {
  return {
    region: "eu-north-1",
    apiRegion: "eu-north-1",
    awsAccountId: "123456789012",
    client: () =>
      ({
        send: async (cmd: {
          constructor: { name: string };
          input: unknown;
        }) => {
          const f = answers[cmd.constructor.name];
          if (!f)
            throw Object.assign(
              new Error(`not mocked: ${cmd.constructor.name}`),
              { name: "NotMocked" },
            );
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
        // API Gateway's IAM actions are HTTP verbs: apigateway:GET is its only read action (no POST/PUT/PATCH/DELETE).
        if (a === "apigateway:GET") continue;
        expect(a).toMatch(/^[a-z0-9-]+:(Describe|List|Get)[A-Za-z]+$/);
        expect(FORBIDDEN.some((f) => f.test(a))).toBe(false);
      }
  });
});

describe("policy", () => {
  it("contains exactly the actions of the collectors switched on, region-limited", () => {
    const all = policyDocument([], ["eu-north-1"]);
    const regional = all.Statement[0]!;
    expect(regional.Condition).toEqual({
      StringEquals: { "aws:RequestedRegion": ["eu-north-1"] },
    });
    expect(regional.Action).toContain("ec2:DescribeVpcs");
    expect(JSON.stringify(all)).not.toContain('*"]');
    const off = policyDocument(["vpc.vpcs", "rds.databases"], null);
    expect(off.Statement[0]!.Action).not.toContain("ec2:DescribeVpcs");
    expect(off.Statement[0]!.Action).not.toContain("rds:DescribeDBInstances");
    expect(off.Statement[0]).not.toHaveProperty("Condition");
    const global = off.Statement.find((s) => s.Sid === "OpsXReadOnlyGlobal")!;
    expect(global.Action).toContain("s3:ListAllMyBuckets");
    expect(global.Action).toContain("ec2:DescribeRegions");
  });
  it("says which collector needs each action", () => {
    const l = policyLines([]).find(
      (x) => x.action === "ec2:DescribeSecurityGroups",
    )!;
    expect(l.usedBy).toEqual(["Security groups"]);
  });
});

describe("engine helpers", () => {
  it("hashes the same configuration the same, whatever the key order", () => {
    expect(stable({ b: 1, a: [2, { d: 1, c: 0 }] })).toBe(
      stable({ a: [2, { c: 0, d: 1 }], b: 1 }),
    );
    const r = {
      name: "x",
      state: "running",
      tags: { a: "1" },
      config: { k: 1 },
    };
    expect(hashOf(r)).toBe(hashOf({ ...r, config: { k: 1 } }));
    expect(hashOf(r)).not.toBe(hashOf({ ...r, state: "stopped" }));
  });
  it("keeps only the changed parts as before / after", () => {
    const d = diff(
      {
        name: "web",
        state: null,
        tags: {},
        config: { ingress: [{ from: 443 }], vpcId: "vpc-1" },
      },
      {
        name: "web",
        state: null,
        tags: {},
        config: { ingress: [{ from: 443 }, { from: 22 }], vpcId: "vpc-1" },
      },
    );
    expect(d.fields).toEqual(["config.ingress"]);
    expect(d.before).toEqual({ "config.ingress": [{ from: 443 }] });
    expect(d.after["config.ingress"]).toHaveLength(2);
  });
  it("bounds huge configurations", () => {
    const big = { rules: "x".repeat(300_000) };
    expect(bounded(big)).toEqual({ _truncated: true, keys: ["rules"] });
  });
  it("names the missing action, and never calls a denial an empty account", () => {
    expect(
      missingAction(
        "User: arn:aws:sts::1:assumed-role/R/i is not authorized to perform: ec2:DescribeVpcs because",
        ["x"],
      ),
    ).toBe("ec2:DescribeVpcs");
    const f = failureOf(
      Object.assign(
        new Error("You are not authorized to perform this operation."),
        { name: "UnauthorizedOperation" },
      ),
      securityGroups,
    );
    expect(f.state).toBe("denied");
    expect(f.missing).toBe("ec2:DescribeSecurityGroups");
    expect(
      failureOf(
        Object.assign(new Error("no index"), { name: "NotEnabled" }),
        resourceExplorer,
      ).state,
    ).toBe("not_enabled");
    expect(
      failureOf(
        Object.assign(new Error("socket hang up"), { name: "TimeoutError" }),
        securityGroups,
      ).state,
    ).toBe("failed");
  });
});

describe("scheduler", () => {
  it("runs a collector when never tried, when due, or when asked", () => {
    const now = Date.now();
    expect(isDue(null, 15, now, false)).toBe(true);
    expect(isDue(new Date(now - 5 * 60_000), 15, now, false)).toBe(false);
    expect(isDue(new Date(now - 15 * 60_000), 15, now, false)).toBe(true);
    expect(isDue(new Date(now - 60_000), 15, now, true)).toBe(true);
  });
  it("never runs more tasks at once than the limit", async () => {
    let active = 0;
    let peak = 0;
    await pool([1, 2, 3, 4, 5, 6, 7], 3, async () => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 5));
      active--;
    });
    expect(peak).toBe(3);
  });
  it("reads all enabled Regions minus excluded ones, or the given list", () => {
    expect(
      scopeRegions({
        region_mode: "all",
        regions: ["eu-north-1"],
        excluded_regions: ["us-east-1"],
        enabled_regions: ["eu-north-1", "us-east-1", "eu-west-1"],
      }),
    ).toEqual(["eu-north-1", "eu-west-1"]);
    expect(
      scopeRegions({
        region_mode: "all",
        regions: ["eu-north-1"],
        excluded_regions: [],
        enabled_regions: null,
      }),
    ).toEqual(["eu-north-1"]);
    expect(
      scopeRegions({
        region_mode: "list",
        regions: ["eu-north-1"],
        excluded_regions: [],
        enabled_regions: ["a", "b"],
      }),
    ).toEqual(["eu-north-1"]);
  });
});

describe("collectors", () => {
  it("routes: names the target type and skips local routes", () => {
    expect(routeTarget({ GatewayId: "local" })).toBeNull();
    expect(routeTarget({ GatewayId: "igw-1" })).toEqual([
      "internet_gateway",
      "igw-1",
    ]);
    expect(routeTarget({ NatGatewayId: "nat-1" })).toEqual([
      "nat_gateway",
      "nat-1",
    ]);
    expect(routeTarget({ TransitGatewayId: "tgw-1" })).toEqual([
      "transit_gateway",
      "tgw-1",
    ]);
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
    expect(
      r.links.every((l) => l.evidence.call === "ec2:DescribeInstances"),
    ).toBe(true);
  });
  it("subnets: free IPs are status, not configuration", async () => {
    const r = await subnets.collect(
      ctx({
        DescribeSubnetsCommand: () => ({
          Subnets: [
            {
              SubnetId: "subnet-1",
              VpcId: "vpc-1",
              AvailableIpAddressCount: 250,
            },
          ],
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
              CustomerGatewayConfiguration:
                "<pre_shared_key>SECRET</pre_shared_key>",
            },
          ],
        }),
        DescribeVpnGatewaysCommand: () => ({
          VpnGateways: [
            {
              VpnGatewayId: "vgw-1",
              State: "available",
              VpcAttachments: [{ VpcId: "vpc-1", State: "attached" }],
            },
          ],
        }),
        DescribeCustomerGatewaysCommand: () => ({
          CustomerGateways: [
            {
              CustomerGatewayId: "cgw-1",
              IpAddress: "198.51.100.7",
              BgpAsn: "65000",
            },
          ],
        }),
      }),
    );
    const text = JSON.stringify(r);
    expect(text).not.toContain("SECRET");
    expect(text).not.toContain("198.51.100.7");
    expect(r.links.map((l) => `${l.fromId}>${l.toId}`)).toContain(
      "vgw-1>vpc-1",
    );
  });
  it("Lambda: keeps environment variable names, never their values", async () => {
    const r = await lambdaFunctions.collect(
      ctx({
        ListFunctionsCommand: () => ({
          Functions: [
            {
              FunctionName: "f",
              Environment: { Variables: { DB_PASSWORD: "hunter2" } },
            },
          ],
        }),
      }),
    );
    expect(JSON.stringify(r)).not.toContain("hunter2");
    expect(r.rows[0]!.config.envVarNames).toEqual(["DB_PASSWORD"]);
  });
  it("load balancers: listener → target group → instance, target health as status", async () => {
    const lb =
      "arn:aws:elasticloadbalancing:eu-north-1:1:loadbalancer/app/web/abc";
    const tg =
      "arn:aws:elasticloadbalancing:eu-north-1:1:targetgroup/web-tg/def";
    const r = await loadBalancers.collect(
      ctx({
        DescribeLoadBalancersCommand: () => ({
          LoadBalancers: [
            {
              LoadBalancerArn: lb,
              LoadBalancerName: "web",
              Type: "application",
              Scheme: "internet-facing",
              VpcId: "vpc-1",
              AvailabilityZones: [
                { ZoneName: "eu-north-1a", SubnetId: "subnet-1" },
              ],
            },
          ],
        }),
        DescribeTargetGroupsCommand: () => ({
          TargetGroups: [
            {
              TargetGroupArn: tg,
              TargetGroupName: "web-tg",
              TargetType: "instance",
            },
          ],
        }),
        DescribeTagsCommand: () => ({ TagDescriptions: [] }),
        DescribeListenersCommand: () => ({
          Listeners: [
            {
              Port: 443,
              Protocol: "HTTPS",
              DefaultActions: [{ Type: "forward", TargetGroupArn: tg }],
            },
          ],
        }),
        DescribeTargetHealthCommand: () => ({
          TargetHealthDescriptions: [
            {
              Target: { Id: "i-1", Port: 80 },
              TargetHealth: { State: "healthy" },
            },
          ],
        }),
      }),
    );
    const rel = r.links.map(
      (l) => `${l.fromType}:${l.relation}:${l.toType}:${l.toId}`,
    );
    expect(rel).toContain("load_balancer:forwards_to:target_group:web-tg/def");
    expect(rel).toContain("target_group:targets:ec2_instance:i-1");
    expect(r.rows.find((x) => x.type === "target_group")!.status).toEqual({
      targets: [{ id: "i-1", state: "healthy", reason: null }],
    });
  });
  it("Resource Explorer: no index is 'not enabled', not an empty account", async () => {
    await expect(
      resourceExplorer.collect(
        ctx({ ListIndexesCommand: () => ({ Indexes: [] }) }),
      ),
    ).rejects.toThrow(/no index/);
  });
});

describe("Stage C collectors (apps.ts)", () => {
  it("ECS services link to their cluster, subnets, security groups and target groups", async () => {
    const r = await apps.ecs.collect(
      ctx({
        ListClustersCommand: () => ({
          clusterArns: ["arn:aws:ecs:eu-north-1:1:cluster/web"],
        }),
        DescribeClustersCommand: () => ({
          clusters: [
            {
              clusterArn: "arn:aws:ecs:eu-north-1:1:cluster/web",
              clusterName: "web",
              status: "ACTIVE",
              runningTasksCount: 2,
              tags: [{ key: "Customer", value: "aster" }],
            },
          ],
        }),
        ListServicesCommand: () => ({
          serviceArns: ["arn:aws:ecs:eu-north-1:1:service/web/api"],
        }),
        DescribeServicesCommand: () => ({
          services: [
            {
              serviceArn: "arn:aws:ecs:eu-north-1:1:service/web/api",
              serviceName: "api",
              status: "ACTIVE",
              desiredCount: 2,
              runningCount: 1,
              networkConfiguration: {
                awsvpcConfiguration: {
                  subnets: ["subnet-1"],
                  securityGroups: ["sg-1"],
                },
              },
              loadBalancers: [
                {
                  targetGroupArn:
                    "arn:aws:elasticloadbalancing:eu-north-1:1:targetgroup/api-tg/abc",
                },
              ],
            },
          ],
        }),
      }),
    );
    expect(r.rows.map((x) => `${x.type}:${x.id}`)).toEqual([
      "ecs_cluster:web",
      "ecs_service:web/api",
    ]);
    expect(r.rows[0]!.tags).toEqual({ Customer: "aster" });
    expect(
      r.links.map((l) => `${l.fromType}>${l.relation}>${l.toType}:${l.toId}`),
    ).toEqual([
      "ecs_service>member_of>ecs_cluster:web",
      "ecs_service>in_subnet>subnet:subnet-1",
      "ecs_service>uses>security_group:sg-1",
      "target_group>targets>ecs_service:web/api",
    ]);
    expect(r.complete).toBe(true);
  });

  it("a CloudFront origin naming a bucket is an inferred link; other origins aren't linked", async () => {
    const r = await apps.cloudfront.collect(
      ctx({
        ListDistributionsCommand: () => ({
          DistributionList: {
            IsTruncated: false,
            Items: [
              {
                Id: "E1",
                DomainName: "d1.cloudfront.net",
                Status: "Deployed",
                Enabled: true,
                Origins: {
                  Quantity: 2,
                  Items: [
                    {
                      Id: "a",
                      DomainName: "site-assets.s3.eu-north-1.amazonaws.com",
                    },
                    { Id: "b", DomainName: "api.example.com" },
                  ],
                },
              },
            ],
          },
        }),
      }),
    );
    expect(r.rows[0]!.config.origins).toEqual([
      "site-assets.s3.eu-north-1.amazonaws.com",
      "api.example.com",
    ]);
    expect(r.links).toHaveLength(1);
    expect(r.links[0]).toMatchObject({
      toType: "s3_bucket",
      toId: "site-assets",
      layer: "inferred",
    });
  });

  it("Route 53 stops at the page limit and says the listing is incomplete", async () => {
    let n = 0;
    const r = await apps.route53.collect(
      ctx({
        ListHostedZonesCommand: () => ({
          HostedZones: [
            {
              Id: `/hostedzone/Z${n++}`,
              Name: "example.com.",
              Config: { PrivateZone: false },
            },
          ],
          IsTruncated: true,
          NextMarker: "more",
        }),
      }),
    );
    expect(r.rows[0]!.id).toBe("Z0");
    expect(r.complete).toBe(false);
  });
});
