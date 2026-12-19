// Run with: npm test (the server's vitest with globals, as in src/facts.test.ts).
import {
  layoutTopology,
  type TNode,
  type TopologyData,
  type TSubnet,
  type TVpc,
} from "./awsLayout";

declare const test: (name: string, fn: () => void) => void;
declare const expect: (v: unknown) => {
  toBe: (x: unknown) => void;
  toMatch: (x: RegExp) => void;
};

// The lab's case, shaped like the topology API's answer when only instances and volumes were readable: the VPC and
// subnet are named by ec2:DescribeInstances but weren't read themselves (no database row, marked missing).
const node = (type: string, id: string, extra: Partial<TNode> = {}): TNode => ({
  key: `${type}:${id}`,
  row: `row-${id}`,
  type,
  id,
  name: id,
  state: null,
  tone: "unk",
  health: "",
  badges: [],
  children: [],
  ...extra,
});

test("unread network: instances are laid out inside not-read VPC and subnet boxes", () => {
  const volume = node("ebs_volume", "vol-1", {
    subtype: "100 GiB · gp3 · /dev/xvda",
  });
  const instance = node("ec2_instance", "i-1", { children: [volume] });
  const subnet: TSubnet = {
    ...node("subnet", "subnet-9", {
      row: "",
      missing:
        "Subnet details not read: no permission. Needs ec2:DescribeSubnets.",
    }),
    cidr: null,
    zone: "eu-north-1b",
    tier: "unknown",
    tierWhy:
      "No route table read for this subnet: public or private is unknown.",
    routeTable: null,
    nacl: null,
    nodes: [instance],
  };
  const vpc: TVpc = {
    ...node("vpc", "vpc-9", {
      row: "",
      missing: "VPC details not read: no permission. Needs ec2:DescribeVpcs.",
    }),
    cidr: null,
    isDefault: false,
    zones: [{ zone: "eu-north-1b", subnets: [subnet] }],
    edge: [],
    lbs: [],
    attached: [],
    securityGroups: [],
  };
  const data: TopologyData = {
    regions: [
      {
        region: "eu-north-1",
        vpcs: [vpc],
        connectivity: [],
        services: [],
        internet: false,
        other: { count: 0, types: [] },
      },
    ],
    edges: [],
    counts: { ec2_instance: 1, ebs_volume: 1 },
    regionsInScope: ["eu-north-1"],
    freshness: [],
    collectorAlive: true,
    measured: { available: false, why: "" },
    layouts: {},
  };
  const l = layoutTopology(data, {
    view: "architecture",
    collapsed: new Set(),
    accountLabel: "Lab",
  });
  const by = (id: string) => l.nodes.find((n) => n.id === id);
  expect(by("subnet:subnet-9")?.group).toBe("subnet-unknown");
  expect(by("ec2_instance:i-1")?.parent).toBe("subnet:subnet-9");
  expect(l.nodes.find((n) => n.group === "vpc")?.node?.missing ?? "").toMatch(
    /ec2:DescribeVpcs/,
  );
  expect(l.nodes.some((n) => n.kind === "internet")).toBe(false);
});
