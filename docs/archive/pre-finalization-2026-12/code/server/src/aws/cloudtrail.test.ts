import { describe, expect, it } from "vitest";
import { collectorsFor, normalizeEvent } from "./cloudtrail";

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
    userIdentity: {
      type: "AssumedRole",
      arn: "arn:aws:sts::1:assumed-role/Admin/alice",
    },
    sourceIPAddress: "198.51.100.20",
    userAgent: "aws-cli/2.0 secret-ua",
    requestParameters: { password: "should-never-be-kept" },
    ...detail,
  }),
});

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
      ev("DeleteVpc", "ec2.amazonaws.com", {
        errorCode: "UnauthorizedOperation",
      }),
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
    expect(map("AuthorizeSecurityGroupIngress", "ec2.amazonaws.com")).toEqual([
      "ec2.security_groups",
    ]);
    expect(map("ReplaceRoute", "ec2.amazonaws.com")).toEqual([
      "vpc.route_tables",
    ]);
    expect(map("AttachVolume", "ec2.amazonaws.com")).toEqual([
      "ec2.instances",
      "ec2.volumes",
    ]);
    expect(map("RunInstances", "ec2.amazonaws.com")).toEqual([
      "ec2.instances",
      "ec2.network_interfaces",
      "ec2.volumes",
    ]);
    expect(map("CreateVpcEndpoint", "ec2.amazonaws.com")).toEqual([
      "vpc.endpoints",
    ]);
    expect(map("ModifyListener", "elasticloadbalancing.amazonaws.com")).toEqual(
      ["elb.load_balancers"],
    );
    expect(map("CreateBucket", "s3.amazonaws.com")).toEqual(["s3.buckets"]);
  });
  it("uses the resource IDs for tags and other generic calls", () => {
    expect(
      map("CreateTags", "ec2.amazonaws.com", ["i-0abc", "subnet-1"]),
    ).toEqual(["ec2.instances", "vpc.subnets"]);
  });
  it("asks for nothing when the call failed or the service isn't modelled", () => {
    expect(
      collectorsFor({
        eventName: "DeleteVpc",
        eventSource: "ec2.amazonaws.com",
        outcome: "failed",
        resources: [],
      }),
    ).toEqual([]);
    expect(map("CreateTopic", "sns.amazonaws.com")).toEqual([]);
  });
});
