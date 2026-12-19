import { describe, expect, it } from "vitest";
import { compareSince, correlateIssues, type ChangeRow } from "./investigate";
import type { Link, Row } from "./topology";

// Fixture account and OpsX issue (test data only).
const ch = (
  type: string,
  id: string,
  kind: string,
  at: string,
  fields: string[] = [],
): ChangeRow => ({
  type,
  resource_id: id,
  name: id,
  kind,
  at,
  region: "eu-north-1",
  fields,
  before: { v: 1 },
  after: { v: 2 },
  row_id: null,
});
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
  name: id,
  state: null,
  tags: {},
  config,
  status: null,
  observed_at: "2026-11-11T08:00:00Z",
  ...extra,
});

describe("compareSince", () => {
  it("nets changes per resource: added, removed, modified with every field; created-then-deleted drops out", () => {
    const r = compareSince([
      ch("ec2_instance", "i-new", "created", "2026-11-10T01:00:00Z"),
      ch("ec2_instance", "i-new", "changed", "2026-11-10T02:00:00Z", ["tags"]),
      ch("ebs_volume", "vol-old", "deleted", "2026-11-10T03:00:00Z"),
      ch("security_group", "sg-1", "changed", "2026-11-10T04:00:00Z", [
        "ingress",
      ]),
      ch("security_group", "sg-1", "changed", "2026-11-10T05:00:00Z", [
        "egress",
      ]),
      ch("ec2_instance", "i-tmp", "created", "2026-11-10T06:00:00Z"),
      ch("ec2_instance", "i-tmp", "deleted", "2026-11-10T07:00:00Z"),
    ]);
    expect(r.added.map((x) => x.resource_id)).toEqual(["i-new"]);
    expect(r.removed.map((x) => x.resource_id)).toEqual(["vol-old"]);
    expect(r.modified[0]).toMatchObject({
      resource_id: "sg-1",
      changes: 2,
      allFields: ["ingress", "egress"],
    });
  });
});

describe("correlateIssues", () => {
  const rows = [
    row(
      "ec2_instance",
      "i-1",
      { privateIp: "10.0.1.5" },
      { status: { instanceStatus: "ok", systemStatus: "ok" } },
    ),
    row("ebs_volume", "vol-1"),
    row(
      "cloudwatch_alarm",
      "disk-full",
      {},
      {
        state: "ALARM",
        status: { since: "2026-11-11T07:50:00Z", reason: "95% > 90%" },
      },
    ),
    row(
      "health_event",
      "arn:e",
      { service: "EBS", start: "2026-11-11T07:30:00Z", scope: "PUBLIC" },
      { name: "AWS_EBS_DEGRADED", state: "open" },
    ),
  ];
  const links: Link[] = [
    {
      region: "eu-north-1",
      from_type: "ebs_volume",
      from_id: "vol-1",
      relation: "attached_to",
      to_type: "ec2_instance",
      to_id: "i-1",
      layer: "configured",
      evidence: { call: "x", field: "y" },
    },
    {
      region: "eu-north-1",
      from_type: "cloudwatch_alarm",
      from_id: "disk-full",
      relation: "monitors",
      to_type: "ec2_instance",
      to_id: "i-1",
      layer: "configured",
      evidence: { call: "x", field: "y" },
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
  const issue = {
    id: "is1",
    title: "Index late",
    condition: "broken",
    connection_id: "c1",
    customer: "Customer A",
    opened_at: "2026-11-11T08:00:00Z",
    closed_at: null,
  };
  it("collects AWS evidence on the instance and its volume near the issue start, with minutes from it", () => {
    const [x] = correlateIssues({
      issues: [issue],
      rows,
      links,
      opsx,
      changes: [
        ch("ebs_volume", "vol-1", "changed", "2026-11-11T07:40:00Z", ["size"]),
        ch("ebs_volume", "vol-1", "changed", "2026-11-11T02:00:00Z", ["tags"]),
      ],
      events: [
        {
          event_id: "e1",
          event_time: "2026-11-11T07:39:00Z",
          event_name: "ModifyVolume",
          actor: "admin",
          outcome: "success",
          resources: [{ name: "vol-1" }],
          region: "eu-north-1",
        },
      ],
    });
    expect(x!.instance.id).toBe("i-1");
    expect(x!.evidence.map((e) => [e.kind, e.minutesFromIssue])).toEqual([
      ["health", -30],
      ["api_call", -21],
      ["change", -20],
      ["alarm", -10],
    ]);
    expect(x!.verdict).toMatch(/doesn't claim a cause/);
  });
  it("says the cause is likely outside AWS when nothing is near, and skips issues not on an AWS instance", () => {
    const quiet = correlateIssues({
      issues: [issue, { ...issue, id: "is2", connection_id: "other" }],
      rows: rows.slice(0, 2),
      links: [],
      opsx,
      changes: [],
      events: [],
    });
    expect(quiet).toHaveLength(1);
    expect(quiet[0]!.evidence).toEqual([]);
    expect(quiet[0]!.verdict).toMatch(/not visible in AWS/);
  });
});
