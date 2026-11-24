import { describe, expect, it } from "vitest";
import { collectorsFor, lookupWrites, normalizeEvent, trailIntervalMin, trailWindow } from "./cloudtrail";
import { lambdaFunctions, loadBalancers, resourceExplorer } from "./collectors/services";
import type { CollectCtx } from "./collectors/types";

// Ported from OpsX v2 `aws/cloudtrail.test.ts` and the service-collector parts of `discovery.test.ts`, plus the new
// window, paging and interval rules.

const ev = (
  name: string,
  source: string,
  detail: Record<string, unknown> = {},
  resources: Array<{ ResourceType?: string; ResourceName?: string }> = [],
) => ({
  EventId: `id-${name}`,
  EventName: name,
  EventSource: source,
  EventTime: new Date("2026-11-10T10:00:00Z"),
  Resources: resources,
  CloudTrailEvent: JSON.stringify({
    awsRegion: "eu-north-1",
    userIdentity: { type: "AssumedRole", arn: "arn:aws:sts::1:assumed-role/Admin/alice" },
    sourceIPAddress: "198.51.100.20",
    userAgent: "aws-cli/2.0 secret-ua",
    requestParameters: { password: "should-never-be-kept" },
    ...detail,
  }),
});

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

describe("normalizeEvent", () => {
  it("keeps actor, action, resource, time, outcome and source IP; drops user agent and request parameters", () => {
    const n = normalizeEvent(
      ev("AuthorizeSecurityGroupIngress", "ec2.amazonaws.com", {}, [
        { ResourceType: "AWS::EC2::SecurityGroup", ResourceName: "sg-1" },
      ]),
      "eu-north-1",
    )!;
    expect(n).toMatchObject({
      eventName: "AuthorizeSecurityGroupIngress",
      actor: "arn:aws:sts::1:assumed-role/Admin/alice",
      actorType: "AssumedRole",
      sourceIp: "198.51.100.20",
      outcome: "success",
      resources: [{ type: "AWS::EC2::SecurityGroup", name: "sg-1" }],
    });
    const text = JSON.stringify(n);
    expect(text).not.toContain("secret-ua");
    expect(text).not.toContain("should-never-be-kept");
  });
  it("records a refused call as failed, with its error code", () => {
    const n = normalizeEvent(
      ev("DeleteVpc", "ec2.amazonaws.com", { errorCode: "UnauthorizedOperation" }),
      "eu-north-1",
    )!;
    expect(n.outcome).toBe("failed");
    expect(n.errorCode).toBe("UnauthorizedOperation");
  });
});

describe("collectorsFor", () => {
  const map = (name: string, source: string, resources: string[] = []) =>
    collectorsFor({
      eventName: name,
      eventSource: source,
      outcome: "success",
      resources: resources.map((r) => ({ type: null, name: r })),
    }).sort();
  it("re-reads exactly what the event touched", () => {
    expect(map("AuthorizeSecurityGroupIngress", "ec2.amazonaws.com")).toEqual(["ec2.security_groups"]);
    expect(map("ReplaceRoute", "ec2.amazonaws.com")).toEqual(["vpc.route_tables"]);
    expect(map("AttachVolume", "ec2.amazonaws.com")).toEqual(["ec2.instances", "ec2.volumes"]);
    expect(map("RunInstances", "ec2.amazonaws.com")).toEqual([
      "ec2.instances",
      "ec2.network_interfaces",
      "ec2.volumes",
    ]);
    expect(map("CreateVpcEndpoint", "ec2.amazonaws.com")).toEqual(["vpc.endpoints"]);
    expect(map("ModifyListener", "elasticloadbalancing.amazonaws.com")).toEqual(["elb.load_balancers"]);
    expect(map("CreateBucket", "s3.amazonaws.com")).toEqual(["s3.buckets"]);
  });
  it("uses the resource IDs for tags and other generic calls", () => {
    expect(map("CreateTags", "ec2.amazonaws.com", ["i-0abc", "subnet-1"])).toEqual(["ec2.instances", "vpc.subnets"]);
  });
  it("asks for nothing when the call failed or the service isn't modelled", () => {
    expect(
      collectorsFor({ eventName: "DeleteVpc", eventSource: "ec2.amazonaws.com", outcome: "failed", resources: [] }),
    ).toEqual([]);
    expect(map("CreateTopic", "sns.amazonaws.com")).toEqual([]);
  });
});

describe("polling", () => {
  const now = new Date("2026-11-22T12:00:00Z");
  it("reads the last hour first, then from the cursor with 15 minutes of overlap, never more than 24 h back", () => {
    expect(trailWindow(null, now).start.toISOString()).toBe("2026-11-22T10:45:00.000Z");
    expect(trailWindow(new Date("2026-11-22T11:55:00Z"), now).start.toISOString()).toBe("2026-11-22T11:40:00.000Z");
    expect(trailWindow(new Date("2026-11-19T00:00:00Z"), now).start.toISOString()).toBe("2026-11-21T12:00:00.000Z");
  });
  it("asks only for write events, skips its own LookupEvents, and says when the page limit stopped it", async () => {
    const inputs: any[] = [];
    const r = await lookupWrites(
      ctx({
        LookupEventsCommand: (input) => {
          inputs.push(input);
          return { Events: [ev("RunInstances", "ec2.amazonaws.com"), ev("LookupEvents", "cloudtrail.amazonaws.com")] };
        },
      }),
      new Date(now.getTime() - 3_600_000),
      now,
    );
    expect(inputs[0].LookupAttributes).toEqual([{ AttributeKey: "ReadOnly", AttributeValue: "false" }]);
    expect(r.complete).toBe(true);
    expect(r.events.map((e) => e.eventName)).toEqual(["RunInstances"]);
  });
  it("polls empty Regions every 30 minutes, quiet every 15, active every 5", () => {
    expect(["active", "quiet", "empty", "unknown"].map((a) => trailIntervalMin(a as never))).toEqual([5, 15, 30, 5]);
  });
});

describe("service collectors (ported)", () => {
  it("Lambda: keeps environment variable names, never their values", async () => {
    const r = await lambdaFunctions.collect(
      ctx({
        ListFunctionsCommand: () => ({
          Functions: [{ FunctionName: "f", Environment: { Variables: { DB_PASSWORD: "hunter2" } } }],
        }),
      }),
    );
    expect(JSON.stringify(r)).not.toContain("hunter2");
    expect(r.rows[0]!.config.envVarNames).toEqual(["DB_PASSWORD"]);
  });
  it("load balancers: listener → target group → instance, target health as status", async () => {
    const lb = "arn:aws:elasticloadbalancing:eu-north-1:1:loadbalancer/app/web/abc";
    const tg = "arn:aws:elasticloadbalancing:eu-north-1:1:targetgroup/web-tg/def";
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
              AvailabilityZones: [{ ZoneName: "eu-north-1a", SubnetId: "subnet-1" }],
            },
          ],
        }),
        DescribeTargetGroupsCommand: () => ({
          TargetGroups: [{ TargetGroupArn: tg, TargetGroupName: "web-tg", TargetType: "instance" }],
        }),
        DescribeTagsCommand: () => ({ TagDescriptions: [] }),
        DescribeListenersCommand: () => ({
          Listeners: [{ Port: 443, Protocol: "HTTPS", DefaultActions: [{ Type: "forward", TargetGroupArn: tg }] }],
        }),
        DescribeTargetHealthCommand: () => ({
          TargetHealthDescriptions: [{ Target: { Id: "i-1", Port: 80 }, TargetHealth: { State: "healthy" } }],
        }),
      }),
    );
    const rel = r.links.map((l) => `${l.fromType}:${l.relation}:${l.toType}:${l.toId}`);
    expect(rel).toContain("load_balancer:forwards_to:target_group:web-tg/def");
    expect(rel).toContain("target_group:targets:ec2_instance:i-1");
    expect(r.rows.find((x) => x.type === "target_group")!.status).toEqual({
      targets: [{ id: "i-1", state: "healthy", reason: null }],
    });
  });
  it("Resource Explorer: no index is 'not enabled', not an empty account", async () => {
    await expect(resourceExplorer.collect(ctx({ ListIndexesCommand: () => ({ Indexes: [] }) }))).rejects.toThrow(
      /no index/,
    );
  });
});
