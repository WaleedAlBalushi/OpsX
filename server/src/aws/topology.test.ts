import { describe, expect, it } from "vitest";
import { buildTopology, health, tierOf, type Link, type Row } from "./topology";

// Fixture network shaped like a small AWS account (test data only): one VPC, two AZs, public and private subnets.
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
  observed_at: "2026-11-10T10:00:00Z",
  ...extra,
});
const link = (
  from_type: string,
  from_id: string,
  relation: string,
  to_type: string,
  to_id: string,
  detail?: string,
): Link => ({
  region: "eu-north-1",
  from_type,
  from_id,
  relation,
  to_type,
  to_id,
  layer: "configured",
  evidence: { call: "test", field: "f", detail },
});

const rows: Row[] = [
  row("vpc", "vpc-1", { cidr: "10.0.0.0/16" }),
  row("subnet", "subnet-pub-a", {
    vpcId: "vpc-1",
    zone: "eu-north-1a",
    cidr: "10.0.1.0/24",
  }),
  row("subnet", "subnet-prv-a", {
    vpcId: "vpc-1",
    zone: "eu-north-1a",
    cidr: "10.0.11.0/24",
  }),
  row("subnet", "subnet-prv-b", {
    vpcId: "vpc-1",
    zone: "eu-north-1b",
    cidr: "10.0.12.0/24",
  }),
  row("subnet", "subnet-iso-b", {
    vpcId: "vpc-1",
    zone: "eu-north-1b",
    cidr: "10.0.21.0/24",
  }),
  row("route_table", "rtb-main", {
    vpcId: "vpc-1",
    main: true,
    subnets: [],
    routes: [
      {
        destination: "10.0.0.0/16",
        target: "local",
        targetType: "local",
        state: "active",
      },
    ],
  }),
  row("route_table", "rtb-pub", {
    vpcId: "vpc-1",
    main: false,
    subnets: ["subnet-pub-a"],
    routes: [
      {
        destination: "0.0.0.0/0",
        target: "igw-1",
        targetType: "internet_gateway",
        state: "active",
      },
    ],
  }),
  row("route_table", "rtb-prv", {
    vpcId: "vpc-1",
    main: false,
    subnets: ["subnet-prv-a", "subnet-prv-b"],
    routes: [
      {
        destination: "0.0.0.0/0",
        target: "nat-1",
        targetType: "nat_gateway",
        state: "active",
      },
    ],
  }),
  row("internet_gateway", "igw-1", { vpcs: ["vpc-1"] }, { state: "available" }),
  row(
    "nat_gateway",
    "nat-1",
    { vpcId: "vpc-1", subnetId: "subnet-pub-a", networkInterfaces: [] },
    { state: "available" },
  ),
  row(
    "ec2_instance",
    "i-web",
    {
      subnetId: "subnet-prv-a",
      vpcId: "vpc-1",
      securityGroups: ["sg-web"],
      hasPublicIp: false,
    },
    {
      state: "running",
      name: "web",
      status: { instanceStatus: "ok", systemStatus: "ok" },
    },
  ),
  row(
    "ec2_instance",
    "i-db",
    { subnetId: "subnet-prv-b", vpcId: "vpc-1", securityGroups: ["sg-db"] },
    {
      state: "running",
      status: { instanceStatus: "impaired", systemStatus: "ok" },
    },
  ),
  row(
    "ebs_volume",
    "vol-1",
    { attachments: [{ instanceId: "i-web" }], zone: "eu-north-1a" },
    { state: "in-use" },
  ),
  row(
    "ebs_volume",
    "vol-loose",
    { attachments: [], zone: "eu-north-1b" },
    { state: "available" },
  ),
  row("security_group", "sg-web", {
    vpcId: "vpc-1",
    ingress: [
      {
        protocol: "tcp",
        from: 443,
        to: 443,
        cidrs: ["0.0.0.0/0"],
        ipv6: [],
        groups: [],
      },
    ],
    egress: [],
  }),
  row("security_group", "sg-db", { vpcId: "vpc-1", ingress: [], egress: [] }),
  row(
    "load_balancer",
    "app/web/abc",
    {
      vpcId: "vpc-1",
      lbType: "application",
      scheme: "internet-facing",
      zones: [{ zone: "eu-north-1a", subnetId: "subnet-pub-a" }],
    },
    { state: "active" },
  ),
  row("target_group", "web-tg/def", { targetType: "instance" }),
  row(
    "rds_instance",
    "orders",
    {
      vpcId: "vpc-1",
      zone: "eu-north-1b",
      subnets: ["subnet-prv-b", "subnet-prv-a"],
      engine: "postgres",
    },
    { state: "available" },
  ),
  row("s3_bucket", "logs-bucket", { region: "eu-north-1" }),
  row("aws_other", "arn:aws:sns:eu-north-1:1:t", { resourceType: "sns:topic" }),
];
const links: Link[] = [
  link(
    "load_balancer",
    "app/web/abc",
    "forwards_to",
    "target_group",
    "web-tg/def",
    "HTTPS 443",
  ),
  link(
    "target_group",
    "web-tg/def",
    "targets",
    "ec2_instance",
    "i-web",
    "port 80",
  ),
  link(
    "security_group",
    "sg-db",
    "allows_from",
    "security_group",
    "sg-web",
    "tcp 5432-5432",
  ),
  link("ec2_instance", "i-web", "uses", "security_group", "sg-web"),
  link("ec2_instance", "i-db", "uses", "security_group", "sg-db"),
];

describe("tiers", () => {
  it("decides public / private / isolated from the route table, with the evidence", () => {
    expect(tierOf(rows[6]!)).toMatchObject({ tier: "public" });
    expect(tierOf(rows[6]!).why).toContain("igw-1");
    expect(tierOf(rows[7]!)).toMatchObject({ tier: "private" });
    expect(tierOf(rows[5]!)).toMatchObject({ tier: "isolated" });
    expect(tierOf(null).tier).toBe("unknown");
  });
});

describe("health words", () => {
  it("uses AWS's own state and checks, never more", () => {
    expect(health(rows[10]!)).toEqual({
      tone: "ok",
      word: "Running · checks passed",
    });
    expect(health(rows[11]!).tone).toBe("bad");
    expect(health({ ...rows[10]!, status: null }).word).toContain("not read");
  });
});

describe("buildTopology", () => {
  const t = buildTopology(rows, links);
  const r = t.regions[0]!;
  const vpc = r.vpcs[0]!;
  const subnet = (id: string) =>
    vpc.zones.flatMap((z) => z.subnets).find((s) => s.id === id)!;

  it("arranges VPC → AZ → subnet, public first, and uses the main route table for unassociated subnets", () => {
    expect(vpc.zones.map((z) => z.zone)).toEqual([
      "eu-north-1a",
      "eu-north-1b",
    ]);
    expect(vpc.zones[0]!.subnets.map((s) => s.tier)).toEqual([
      "public",
      "private",
    ]);
    expect(subnet("subnet-iso-b").tier).toBe("isolated");
    expect(subnet("subnet-iso-b").routeTable?.id).toBe("rtb-main");
  });
  it("places resources where AWS says they are; volumes inside their instance", () => {
    expect(subnet("subnet-prv-a").nodes.map((x) => x.id)).toEqual(["i-web"]);
    expect(subnet("subnet-prv-a").nodes[0]!.children.map((c) => c.id)).toEqual([
      "vol-1",
    ]);
    expect(subnet("subnet-pub-a").nodes.map((x) => x.id)).toEqual(["nat-1"]);
    expect(vpc.edge.map((x) => x.id)).toEqual(["igw-1"]);
    expect(vpc.lbs.map((x) => x.id)).toEqual(["app/web/abc"]);
  });
  it("marks a database placed by its AZ as such", () => {
    const db = subnet("subnet-prv-b").nodes.find((x) => x.id === "orders")!;
    expect(db.placed).toMatch(/Availability Zone/);
  });
  it("keeps loose volumes, buckets and other services outside the VPC", () => {
    expect(r.services.map((x) => x.id).sort()).toEqual([
      "logs-bucket",
      "vol-loose",
    ]);
    expect(r.other.count).toBe(1);
  });
  it("draws configured routes, load balancing and security, and inferred pairs as suggestions", () => {
    const e = (kind: string) =>
      t.edges.filter((x) => x.kind === kind).map((x) => `${x.from}>${x.to}`);
    expect(e("route")).toContain("subnet:subnet-pub-a>internet_gateway:igw-1");
    expect(e("route")).toContain("subnet:subnet-prv-a>nat_gateway:nat-1");
    expect(e("route")).toContain("internet:eu-north-1>internet_gateway:igw-1");
    expect(e("lb")).toEqual(["load_balancer:app/web/abc>ec2_instance:i-web"]);
    expect(e("security").sort()).toEqual([
      "internet:eu-north-1>security_group:sg-web",
      "security_group:sg-web>security_group:sg-db",
    ]);
    const inf = t.edges.find((x) => x.kind === "inferred")!;
    expect(inf.layer).toBe("inferred");
    expect(`${inf.from}>${inf.to}`).toBe(
      "ec2_instance:i-web>ec2_instance:i-db",
    );
    expect(inf.evidence[0]!.detail).toMatch(/Not proof/);
  });
  it("flags a security group open to the internet, citing the rule", () => {
    const sg = vpc.securityGroups.find((g) => g.id === "sg-web")!;
    expect(sg.badges[0]).toContain("TCP 443");
    expect(sg.tone).toBe("warn");
  });
  it("never keeps an edge to something that isn't drawn", () => {
    const t2 = buildTopology(rows, [
      ...links,
      link("target_group", "web-tg/def", "targets", "ec2_instance", "i-gone"),
    ]);
    expect(t2.edges.some((x) => x.to === "ec2_instance:i-gone")).toBe(false);
  });
});

// The role can read only instances and volumes (the network reads are refused): the confirmed chain is still drawn.
describe("buildTopology without the network reads", () => {
  const only: Row[] = [
    row(
      "ec2_instance",
      "i-splunk-2",
      { vpcId: "vpc-9", subnetId: "subnet-9", zone: "eu-north-1b" },
      { name: "opsx-splunk-02", state: "running" },
    ),
    row(
      "ec2_instance",
      "i-splunk-1",
      { vpcId: "vpc-9", subnetId: "subnet-9", zone: "eu-north-1b" },
      { name: "opsx-splunk-01", state: "running" },
    ),
    row(
      "ebs_volume",
      "vol-root-2",
      { attachments: [{ instanceId: "i-splunk-2" }], zone: "eu-north-1b" },
      { state: "in-use" },
    ),
    row(
      "ebs_volume",
      "vol-data-2",
      { attachments: [{ instanceId: "i-splunk-2" }], zone: "eu-north-1b" },
      { state: "in-use" },
    ),
    row(
      "ebs_volume",
      "vol-orphan",
      { attachments: [{ instanceId: "i-not-read" }] },
      { state: "in-use" },
    ),
  ];
  const unread = (_r: string, c: string) =>
    c === "ec2.instances" || c === "ec2.volumes"
      ? null
      : `no permission (ec2:Describe…)`;
  const t = buildTopology(only, [], unread);
  const r = t.regions[0]!;
  const vpc = r.vpcs[0]!;
  const sn = vpc.zones[0]!.subnets[0]!;

  it("draws VPC → AZ → subnet → instance → volumes from ec2:DescribeInstances alone", () => {
    expect(vpc.id).toBe("vpc-9");
    expect(vpc.zones.map((z) => z.zone)).toEqual(["eu-north-1b"]);
    expect(sn.id).toBe("subnet-9");
    expect(sn.nodes.map((x) => x.id).sort()).toEqual([
      "i-splunk-1",
      "i-splunk-2",
    ]);
    expect(
      sn.nodes
        .find((x) => x.id === "i-splunk-2")!
        .children.map((c) => c.id)
        .sort(),
    ).toEqual(["vol-data-2", "vol-root-2"]);
  });
  it("marks the VPC and subnet as not read, with the missing action, and invents nothing", () => {
    expect(vpc.row).toBe("");
    expect(vpc.missing).toMatch(
      /no permission.*ec2:DescribeVpcs.*ec2:DescribeInstances/,
    );
    expect(vpc.cidr).toBeNull();
    expect(sn.missing).toMatch(/ec2:DescribeSubnets/);
    expect(sn.tier).toBe("unknown");
    expect(sn.cidr).toBeNull();
    expect(t.edges).toEqual([]);
    expect(r.internet).toBe(false);
    expect(t.counts.vpc).toBeUndefined();
  });
  it("never calls an attached volume 'not attached', and never drops an instance", () => {
    expect(r.services.map((x) => x.id)).toEqual(["vol-orphan"]);
    expect(r.services[0]!.placed).toBeUndefined();
    expect(r.services[0]!.missing).toMatch(/Attached to i-not-read/);
    const loose = buildTopology([row("ec2_instance", "i-classic", {})], []);
    expect(loose.regions[0]!.services.map((x) => x.id)).toEqual(["i-classic"]);
  });
  it("says public or private is unknown when the subnet is read but its route table isn't", () => {
    const t2 = buildTopology(
      [
        row("vpc", "vpc-9", {}),
        row("subnet", "subnet-9", {
          vpcId: "vpc-9",
          zone: "eu-north-1b",
          cidr: "10.9.0.0/24",
        }),
      ],
      [],
      unread,
    );
    const s = t2.regions[0]!.vpcs[0]!.zones[0]!.subnets[0]!;
    expect(s.tier).toBe("unknown");
    expect(s.missing).toMatch(/Route tables not read: no permission/);
  });
});
