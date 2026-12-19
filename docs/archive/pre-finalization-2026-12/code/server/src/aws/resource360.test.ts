import { describe, expect, it } from "vitest";
import { alarmRow } from "./collectors/monitoring";
import {
  buildResource360,
  dependencyOf,
  splunkHostOf,
  type OpsxContext,
} from "./resource360";
import type { Link, Row } from "./topology";

// Fixture account (test data only): one instance in a subnet, a volume, a security group, an alarm, a load balancer
// that targets the instance, and an OpsX Splunk connection pointing at the instance's private IP.
let n = 0;
const row = (
  type: string,
  id: string,
  config: Record<string, unknown> = {},
  extra: Partial<Row> = {},
): Row => ({
  id: `row-${++n}`,
  region: "eu-north-1",
  type,
  resource_id: id,
  name: null,
  state: null,
  tags: {},
  config,
  status: null,
  observed_at: "2026-11-11T08:00:00Z",
  ...extra,
});
const link = (
  from_type: string,
  from_id: string,
  relation: string,
  to_type: string,
  to_id: string,
): Link => ({
  region: "eu-north-1",
  from_type,
  from_id,
  relation,
  to_type,
  to_id,
  layer: "configured",
  evidence: { call: "test", field: "f" },
});
const inst = row(
  "ec2_instance",
  "i-1",
  {
    vpcId: "vpc-1",
    subnetId: "subnet-1",
    zone: "eu-north-1a",
    privateIp: "10.0.1.5",
    securityGroups: ["sg-1"],
    volumes: [{ volumeId: "vol-1", device: "/dev/xvda" }],
    iamProfile: "arn:aws:iam::1:instance-profile/opsx",
  },
  { name: "splunk-a", state: "running" },
);
const rows: Row[] = [
  inst,
  row("vpc", "vpc-1", { cidr: "10.0.0.0/16" }),
  row("subnet", "subnet-1", {
    vpcId: "vpc-1",
    zone: "eu-north-1a",
    cidr: "10.0.1.0/24",
  }),
  row("route_table", "rtb-1", {
    vpcId: "vpc-1",
    main: true,
    routes: [
      {
        destination: "0.0.0.0/0",
        target: "igw-1",
        targetType: "internet_gateway",
        state: "active",
      },
    ],
  }),
  row("security_group", "sg-1", {
    vpcId: "vpc-1",
    ingress: [
      {
        protocol: "tcp",
        from: 8089,
        to: 8089,
        cidrs: ["10.0.0.0/16"],
        ipv6: [],
        groups: [],
      },
    ],
    egress: [],
  }),
  row(
    "ebs_volume",
    "vol-1",
    {
      attachments: [{ instanceId: "i-1", device: "/dev/xvda" }],
      sizeGiB: 50,
      volumeType: "gp3",
      encrypted: false,
    },
    { state: "in-use" },
  ),
  row("load_balancer", "app/web/1", { vpcId: "vpc-1" }, { state: "active" }),
  row("target_group", "web-tg/1", {}),
  row(
    "iam_role",
    "opsx",
    {
      instanceProfiles: ["arn:aws:iam::1:instance-profile/opsx"],
      attached: [{ name: "ReadOnly" }],
      trustedPrincipals: ["ec2.amazonaws.com"],
    },
    { region: "global" },
  ),
];
const alarm = alarmRow({
  AlarmName: "cpu-high",
  StateValue: "ALARM",
  Namespace: "AWS/EC2",
  MetricName: "CPUUtilization",
  Dimensions: [{ Name: "InstanceId", Value: "i-1" }],
  Threshold: 90,
})!;
rows.push(
  row("cloudwatch_alarm", "cpu-high", alarm.row.config, {
    state: "ALARM",
    status: alarm.row.status ?? null,
  }),
);
const links: Link[] = [
  link("ec2_instance", "i-1", "in_subnet", "subnet", "subnet-1"),
  link("ec2_instance", "i-1", "uses", "security_group", "sg-1"),
  link("ebs_volume", "vol-1", "attached_to", "ec2_instance", "i-1"),
  link("load_balancer", "app/web/1", "forwards_to", "target_group", "web-tg/1"),
  link("target_group", "web-tg/1", "targets", "ec2_instance", "i-1"),
  ...alarm.links.map((l) =>
    link(l.fromType, l.fromId, l.relation, l.toType, l.toId),
  ),
];
const ctx: OpsxContext = {
  connections: [
    {
      id: "c1",
      name: "Splunk A",
      kind: "splunk",
      host: "10.0.1.5",
      customer_id: "cu1",
      customer: "Customer A",
      status: "ok",
    },
  ],
  accountCustomers: [],
  issues: [
    {
      id: "is1",
      title: "Index late",
      condition: "critical",
      connection_id: "c1",
      customer_id: "cu1",
      opened_at: "2026-11-11T07:00:00Z",
    },
  ],
};

describe("Resource 360", () => {
  const x = buildResource360(inst, rows, links, { opsx: ctx });
  it("places the instance from AWS reads: VPC, subnet tier from the route table, groups with rules, volumes, role", () => {
    const net = x.network as any;
    expect(net.vpc.cidr).toBe("10.0.0.0/16");
    expect(net.tier.tier).toBe("public");
    expect(net.securityGroups[0].ingress[0].from).toBe(8089);
    expect((x.storage as any).volumes[0]).toMatchObject({
      id: "vol-1",
      sizeGiB: 50,
      device: "/dev/xvda",
      encrypted: false,
    });
    expect((x.iam as any).role.attached[0].name).toBe("ReadOnly");
  });
  it("links alarms by their dimensions and never claims memory or disk", () => {
    expect(x.monitoring.alarms.map((a) => a.id)).toEqual(["cpu-high"]);
    expect(x.monitoring.metrics?.notMeasured.kind).toBe("unknown");
  });
  it("finds the OpsX Splunk connection by private IP and its open issues", () => {
    expect(x.opsx?.connections[0]?.connection.name).toBe("Splunk A");
    expect(x.opsx?.connections[0]?.matched).toMatch(/private IP/);
    expect(x.opsx?.issues.map((i) => i.id)).toEqual(["is1"]);
  });
  it("blast radius follows dependencies: the load balancer depends on the instance; the instance on its volume", () => {
    expect(x.relations.impacted.map((i) => i.id).sort()).toEqual([
      "app/web/1",
      "web-tg/1",
    ]);
    expect(x.relations.dependsOn.map((i) => i.id).sort()).toEqual([
      "sg-1",
      "subnet-1",
      "vol-1",
    ]);
    const vol = buildResource360(
      rows.find((r) => r.resource_id === "vol-1")!,
      rows,
      links,
      { opsx: ctx },
    );
    expect(vol.relations.impacted.map((i) => i.id)).toContain("i-1");
    // Through the instance, the volume reaches the OpsX connection and its customer.
    expect(vol.opsx?.connections[0]?.through).toBe("splunk-a");
  });
  it("marks unread parts as unknown with the permission needed, and fills nothing in", () => {
    const only = [inst];
    const u = buildResource360(inst, only, [], {
      unread: (_r, c) => (c === "ec2.instances" ? null : "no permission"),
    });
    const net = u.network as any;
    expect(net.vpc.cidr).toBeNull();
    expect(net.vpc.source).toMatchObject({
      kind: "unknown",
      needs: "ec2:DescribeVpcs",
    });
    expect(net.securityGroups[0].ingress).toBeNull();
    expect((u.storage as any).volumes[0].missing.needs).toBe(
      "ec2:DescribeVolumes",
    );
    expect(u.gaps.length).toBeGreaterThan(3);
  });
  it("dependency direction per relation", () => {
    expect(
      dependencyOf(link("ebs_volume", "v", "attached_to", "ec2_instance", "i"))
        ?.dependent.id,
    ).toBe("i");
    expect(
      dependencyOf(link("ec2_instance", "i", "in_vpc", "vpc", "v")),
    ).toBeNull();
  });
});

describe("AWS Health collector", () => {
  const ctx = (send: (c: unknown) => Promise<unknown>) =>
    ({
      region: "global",
      apiRegion: "eu-north-1",
      awsAccountId: "1",
      client: () => ({ send, destroy() {} }),
    }) as never;
  it("says Not enabled (never 'no events') when the support plan doesn't include the Health API", async () => {
    const { healthEvents } = await import("./collectors/monitoring");
    const err = Object.assign(new Error("needs support"), {
      name: "SubscriptionRequiredException",
    });
    await expect(
      healthEvents.collect(ctx(() => Promise.reject(err))),
    ).rejects.toMatchObject({ name: "NotEnabled" });
  });
  it("stores events by Region with their scope; global events stay global", async () => {
    const { healthEvents } = await import("./collectors/monitoring");
    const r = await healthEvents.collect(
      ctx(async () => ({
        events: [
          {
            arn: "arn:e1",
            service: "EC2",
            eventTypeCode: "AWS_EC2_OPERATIONAL_ISSUE",
            region: "eu-north-1",
            statusCode: "open",
            eventScopeCode: "PUBLIC",
          },
          {
            arn: "arn:e2",
            service: "IAM",
            eventTypeCode: "AWS_IAM_OPERATIONAL_ISSUE",
            region: "global",
            statusCode: "closed",
            eventScopeCode: "PUBLIC",
          },
        ],
      })),
    );
    expect(r.rows.map((x) => [x.region, x.state, x.config.scope])).toEqual([
      ["eu-north-1", "open", "PUBLIC"],
      ["global", "closed", "PUBLIC"],
    ]);
  });
});

describe("memory and disk from Splunk's own host readings", () => {
  const conn = { id: "k1", kind: "splunk" };
  const host = (name: string) => ({
    host: name,
    time: "2026-11-11T08:00:00Z",
    cpuPercent: 12,
    memUsedMb: 6000,
    memTotalMb: 8000,
    load1m: 0.4,
    partitions: [
      { mount: "/opt/splunk", capacityMb: 100_000, availableMb: 25_000 },
    ],
  });
  const ctx = (hosts: ReturnType<typeof host>[]): OpsxContext => ({
    connections: [],
    accountCustomers: [],
    issues: [],
    hostMetrics: { k1: { observedAt: "2026-11-11T08:00:00Z", hosts } },
  });
  it("uses the only host a Splunk reports", () => {
    expect(splunkHostOf(inst, conn, ctx([host("anything")]))?.rule).toBe(
      "the only host this Splunk reports",
    );
  });
  it("among several hosts, picks the one named like the instance's default EC2 hostname", () => {
    const r = splunkHostOf(
      inst,
      conn,
      ctx([
        host("ip-10-0-1-5.eu-north-1.compute.internal"),
        host("ip-10-0-9-9"),
      ]),
    );
    expect(r?.host.host).toBe("ip-10-0-1-5.eu-north-1.compute.internal");
  });
  it("shows nothing when it can't tell which host is this instance, or for a non-Splunk connection", () => {
    expect(splunkHostOf(inst, conn, ctx([host("a"), host("b")]))).toBeNull();
    expect(
      splunkHostOf(inst, { id: "k1", kind: "ssh" }, ctx([host("a")])),
    ).toBeNull();
  });
});
