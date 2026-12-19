import { describe, expect, it } from "vitest";
import {
  affectedBy,
  networkAccess,
  ruleDelta,
  securityChanges,
} from "./security-changes";
import type { Link, Row } from "./topology";

// Fixture account (test data only).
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
const rule = (from: number, cidrs: string[]) => ({
  protocol: "tcp",
  from,
  to: from,
  cidrs,
  ipv6: [],
  groups: [],
});
const rows: Row[] = [
  row(
    "ec2_instance",
    "i-1",
    { privateIp: "10.0.1.5", subnetId: "subnet-1", iamProfile: "arn:p/opsx" },
    { name: "splunk-a" },
  ),
  row("security_group", "sg-1", {
    ingress: [rule(8089, ["0.0.0.0/0"])],
    egress: [],
  }),
  row("security_group", "sg-unused", { ingress: [], egress: [] }),
  row("network_acl", "acl-1", { subnets: ["subnet-1"] }),
  row(
    "iam_role",
    "opsx",
    { instanceProfiles: ["arn:p/opsx"] },
    { region: "global" },
  ),
];
const links: Link[] = [
  {
    region: "eu-north-1",
    from_type: "ec2_instance",
    from_id: "i-1",
    relation: "uses",
    to_type: "security_group",
    to_id: "sg-1",
    layer: "configured",
    evidence: { call: "ec2:DescribeInstances", field: "SecurityGroups[]" },
  },
];
const opsx = {
  connections: [
    {
      id: "c1",
      name: "Splunk A",
      kind: "splunk",
      host: "10.0.1.5",
      customer_id: null,
      customer: null,
      status: "ok",
    },
  ],
  accountCustomers: [],
  issues: [],
};

describe("security changes", () => {
  it("describes rule changes and flags a rule newly open to the internet", () => {
    const d = ruleDelta(
      { ingress: [rule(8089, ["10.0.0.0/16"])] },
      { ingress: [rule(8089, ["0.0.0.0/0"])] },
    );
    expect(d.map((x) => x.text)).toEqual([
      "Inbound rule added: TCP 8089 from 0.0.0.0/0",
      "Inbound rule removed: TCP 8089 from 10.0.0.0/16",
    ]);
    expect(d[0]!.risk).toBe(true);
  });
  it("finds what a control applies to: group members, subnets of a NACL, instances of a role", () => {
    expect(
      affectedBy("security_group", "sg-1", rows, links).map((a) => a.id),
    ).toEqual(["i-1"]);
    expect(
      affectedBy("network_acl", "acl-1", rows, links).map((a) => a.id),
    ).toEqual(["i-1"]);
    expect(
      affectedBy("iam_role", "opsx", rows, links).map((a) => a.id),
    ).toEqual(["i-1"]);
  });
  it("reaches the OpsX Splunk connection through the affected instance; keeps CloudTrail and diffs apart", () => {
    const out = securityChanges({
      changes: [
        {
          id: "1",
          type: "security_group",
          resource_id: "sg-1",
          name: null,
          kind: "changed",
          at: "2026-11-11T08:00:00Z",
          region: "eu-north-1",
          fields: ["ingress"],
          before: { ingress: [] },
          after: { ingress: [rule(8089, ["0.0.0.0/0"])] },
          row_id: "row-2",
        },
      ],
      events: [
        {
          event_id: "e1",
          event_time: "2026-11-11T07:59:00Z",
          event_name: "AuthorizeSecurityGroupIngress",
          event_source: "ec2.amazonaws.com",
          actor: "admin",
          outcome: "success",
          error_code: null,
          resources: [{ name: "sg-1" }],
          region: "eu-north-1",
        },
        {
          event_id: "e2",
          event_time: "2026-11-11T07:00:00Z",
          event_name: "RunInstances",
          event_source: "ec2.amazonaws.com",
          actor: "admin",
          outcome: "success",
          error_code: null,
          resources: [],
          region: "eu-north-1",
        },
      ],
      rows,
      links,
      opsx,
    });
    expect(out.map((x) => x.source)).toEqual(["opsx_diff", "cloudtrail"]);
    expect(out[0]!.risk).toBe(true);
    expect(out[0]!.reaches[0]).toMatchObject({
      name: "Splunk A",
      through: "splunk-a",
    });
    expect(out[1]!.affected.map((a) => a.id)).toEqual(["i-1"]);
  });
  it("lists security groups with open rules first and marks unused ones", () => {
    const na = networkAccess(rows, links);
    expect(na[0]).toMatchObject({ id: "sg-1", open: ["TCP 8089"] });
    expect(na.find((g) => g.id === "sg-unused")!.unused).toBe(true);
  });
});
