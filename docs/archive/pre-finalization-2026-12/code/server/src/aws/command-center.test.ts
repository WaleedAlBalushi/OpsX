import { describe, expect, it } from "vitest";
import {
  buildCommandCenter,
  pathOf,
  portLabel,
  type CCInput,
  type CRow,
} from "./command-center";

const sg = (id: string, name: string, ingress: unknown[]): CRow => ({
  id: `row-${id}`,
  type: "security_group",
  resource_id: id,
  name,
  region: "eu-north-1",
  state: null,
  config: { ingress },
  status: null,
});
const inst = (
  id: string,
  name: string,
  sgs: string[],
  status: Record<string, string> | null = {
    instanceStatus: "ok",
    systemStatus: "ok",
  },
): CRow => ({
  id: `row-${id}`,
  type: "ec2_instance",
  resource_id: id,
  name,
  region: "eu-north-1",
  state: "running",
  config: { securityGroups: sgs, hasPublicIp: true },
  status,
});
const vol = (id: string, on: string): CRow => ({
  id: `row-${id}`,
  type: "ebs_volume",
  resource_id: id,
  name: null,
  region: "eu-north-1",
  state: "in-use",
  config: { sizeGiB: 100, attachments: [{ instanceId: on }] },
  status: null,
});
const ssh = {
  protocol: "tcp",
  from: 22,
  to: 22,
  cidrs: ["0.0.0.0/0"],
  ipv6: [],
};
const internal = {
  protocol: "tcp",
  from: 8089,
  to: 8089,
  cidrs: ["10.0.0.0/16"],
  ipv6: [],
};

const base = (over: Partial<CCInput> = {}): CCInput => ({
  rows: [
    sg("sg-1", "splunk-sg", [ssh, internal]),
    sg("sg-2", "server-sg", [ssh]),
    inst("i-1", "splunk-01", ["sg-1"]),
    inst("i-2", "splunk-02", ["sg-1"]),
    inst("i-3", "server", ["sg-2"]),
    vol("vol-1", "i-1"),
    vol("vol-2", "i-2"),
    vol("vol-3", "i-3"),
  ],
  indicators: [],
  coverage: {
    readable: 40,
    total: 46,
    denied: [
      {
        collector: "guardduty.findings",
        title: "GuardDuty findings (not archived)",
        category: "security",
        state: "denied",
        missing: "guardduty:ListDetectors",
        error: "AccessDenied",
      },
    ],
    failed: [],
  },
  snapshotsReadable: true,
  lastSnapshot: {},
  restoreVerified: [],
  alarms: [],
  findingsHigh: 0,
  budgets: [],
  increases: [],
  costUnit: "USD",
  ...over,
});

describe("Command Center", () => {
  it("one item per root cause, every affected resource and cause still listed", () => {
    const cc = buildCommandCenter(base());
    const exposure = cc.queue.filter((q) => q.kind === "exposure");
    expect(exposure).toHaveLength(1);
    expect(exposure[0]!.title).toBe(
      "SSH (22) open to the internet on 3 instances",
    );
    expect(exposure[0]!.affected.map((a) => a.name)).toEqual([
      "splunk-01",
      "splunk-02",
      "server",
    ]);
    expect(exposure[0]!.causes.map((c) => c.name)).toEqual([
      "splunk-sg",
      "server-sg",
    ]);
    expect(exposure[0]!.evidence).toHaveLength(2);
    expect(exposure[0]!.limits).toMatch(/doesn't prove a service listens/);
  });

  it("missing snapshots are a fact; unreadable snapshots are not reported as missing", () => {
    expect(
      buildCommandCenter(base()).queue.find((q) => q.id === "backup-none")!
        .affected,
    ).toHaveLength(3);
    const blind = buildCommandCenter(base({ snapshotsReadable: false }));
    expect(blind.queue.some((q) => q.kind === "backup")).toBe(false);
    expect(blind.backup.readable).toBe(false);
  });

  it("a denial is unknown visibility, never a clean result, and its cause isn't guessed", () => {
    const q = buildCommandCenter(base()).queue.find(
      (x) => x.id === "visibility-denied",
    )!;
    expect(q.certainty).toBe("unknown");
    expect(q.why).toMatch(/unknown, not safe/);
    expect(q.limits).toMatch(
      /IAM policy, a permission boundary or an Organizations SCP/,
    );
  });

  it("orders by urgency and writes a plain summary that links to the items", () => {
    const cc = buildCommandCenter(base());
    expect(cc.queue.map((q) => q.kind)).toEqual([
      "exposure",
      "backup",
      "visibility",
    ]);
    const text = cc.summary.map((p) => p.text).join("");
    expect(text).toBe(
      "3 instances are running, all passing status checks. Needs attention: SSH (22) open to the internet on 3 instances; 3 attached volumes have no snapshot and 1 check denied by AWS: visibility unknown.",
    );
    expect(cc.summary.find((p) => p.text.startsWith("SSH"))!.link).toBe(
      "#q-exposure:SSH (22)",
    );
  });

  it("failing status checks lead, and nothing-to-report is said plainly", () => {
    const cc = buildCommandCenter(
      base({
        rows: [
          inst("i-9", "web", [], {
            instanceStatus: "impaired",
            systemStatus: "ok",
          }),
        ],
        coverage: { readable: 1, total: 1, denied: [], failed: [] },
      }),
    );
    expect(cc.queue[0]!.id).toBe("health-status");
    expect(cc.summary[0]!.text).toBe(
      "1 of 1 running instances is failing status checks.",
    );
    const calm = buildCommandCenter(
      base({
        rows: [inst("i-8", "web", [])],
        coverage: { readable: 1, total: 1, denied: [], failed: [] },
      }),
    );
    expect(calm.summary.map((p) => p.text).join("")).toBe(
      "1 instance is running, all passing status checks. Nothing needs attention in what OpsX can see.",
    );
  });

  it("backed up but untested is its own, lower-priority answer", () => {
    const cc = buildCommandCenter(
      base({
        lastSnapshot: {
          "vol-1": "2026-11-17T00:00:00Z",
          "vol-2": "2026-11-17T00:00:00Z",
          "vol-3": "2026-11-17T00:00:00Z",
        },
        restoreVerified: ["vol-1"],
      }),
    );
    expect(cc.backup).toMatchObject({
      volumes: 3,
      none: 0,
      untested: 2,
      verified: 1,
    });
    expect(cc.queue.find((q) => q.id === "backup-untested")!.tone).toBe("unk");
  });

  it("names ports in plain words", () => {
    expect(portLabel({ protocol: "tcp", from: 22, to: 22 })).toBe("SSH (22)");
    expect(portLabel({ protocol: "all", from: null, to: null })).toBe(
      "all traffic",
    );
    expect(portLabel({ protocol: "tcp", from: 1000, to: 2000 })).toBe(
      "TCP 1000–2000",
    );
  });

  it("draws the path only from AWS relationships and offers one preview per open rule", () => {
    const rows: CRow[] = [
      ...base().rows.map((r) => (r.type === "ec2_instance" ? { ...r, config: { ...r.config, subnetId: "subnet-a" } } : r)),
      { id: "row-subnet-a", type: "subnet", resource_id: "subnet-a", name: "a", region: "eu-north-1", state: null, config: { vpcId: "vpc-1", zone: "eu-north-1a" }, status: null },
      { id: "row-rt", type: "route_table", resource_id: "rtb-1", name: null, region: "eu-north-1", state: null, config: { vpcId: "vpc-1", main: true, subnets: [], routes: [{ destination: "0.0.0.0/0", targetType: "internet_gateway", target: "igw-1" }] }, status: null },
      { id: "row-igw", type: "internet_gateway", resource_id: "igw-1", name: null, region: "eu-north-1", state: null, config: { vpcs: ["vpc-1"] }, status: null },
    ];
    const q = buildCommandCenter(base({ rows })).queue.find((x) => x.kind === "exposure")!;
    expect(q.path!.gateways.map((g) => g.row)).toEqual(["row-igw"]);
    expect(q.path!.subnets[0]).toMatchObject({ routed: true, route: "0.0.0.0/0 → igw-1" });
    expect(q.path!.instances).toHaveLength(3);
    expect(q.next!.map((n) => [n.action, n.row, n.input])).toEqual([
      ["sg.ingress_remove", "row-sg-1", { protocol: "tcp", from_port: 22, to_port: 22, cidr: "0.0.0.0/0" }],
      ["sg.ingress_remove", "row-sg-2", { protocol: "tcp", from_port: 22, to_port: 22, cidr: "0.0.0.0/0" }],
    ]);
    const unrouted = pathOf([rows.find((r) => r.type === "ec2_instance")!], [], rows.filter((r) => r.type !== "route_table"), () => "");
    expect(unrouted.subnets[0]!.routed).toBe(false);
    expect(unrouted.gateways).toEqual([]);
  });

  it("names an SCP denial instead of asking for IAM", () => {
    const q = buildCommandCenter(base({ coverage: { readable: 40, total: 46, failed: [], denied: [{ collector: "guardduty.findings", title: "GuardDuty findings", category: "security", state: "denied", missing: "guardduty:ListDetectors", error: "x", cause: { cause: "scp", label: "Blocked by an AWS Organizations SCP", fix: "", iamFixes: false } }] } })).queue.find((x) => x.id === "visibility-denied")!;
    expect(q.causes[0]!.detail).toBe("Blocked by an AWS Organizations SCP");
    expect(q.limits).toMatch(/adding IAM permissions won't help/);
  });
});
