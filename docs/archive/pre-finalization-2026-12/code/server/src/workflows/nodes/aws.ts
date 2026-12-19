import { DescribeInstanceStatusCommand } from "@aws-sdk/client-ec2";
import { classify, clientsFor, destroy } from "../../aws/client";
import { accounts, authOf } from "../../aws/inventory";
import {
  METRICS,
  normalizeStatus,
  readMetrics,
  type MetricKey,
} from "../../aws/reads";
import { query } from "../../db";
import type { NodeContext, NodeType } from "../types";

// AWS nodes (class 1, diagnostic). They reuse the AWS account connection (instance role or assumed role), read-only.

async function clientsForTarget(c: NodeContext) {
  if (c.target?.type !== "aws_instance")
    throw new Error("This node needs an AWS EC2 instance as its target.");
  const accountId = String(c.target.attrs.accountId ?? "");
  const region = String(c.target.attrs.region ?? "");
  const [a] = await accounts(accountId);
  if (!a)
    throw new Error(
      "The AWS account of this instance is no longer registered.",
    );
  return {
    clients: clientsFor(await authOf(a), region),
    instanceId: c.target.key,
    region,
  };
}

const metricOptions = METRICS.map((m) => ({
  value: m.key,
  label: `${m.name} (${m.stat})`,
}));

export const cloudwatchNode: NodeType = {
  type: "aws.cloudwatch",
  version: 1,
  title: "CloudWatch metric",
  category: "AWS",
  class: "diagnostic",
  description:
    "Reads an EC2 metric for the target instance from CloudWatch (5-min period): latest, max, min and average.",
  fields: [
    {
      key: "metric",
      label: "Metric",
      kind: "select",
      required: true,
      default: "cpu",
      options: metricOptions,
    },
    {
      key: "minutes",
      label: "Last minutes",
      kind: "number",
      default: 60,
      min: 10,
      max: 1440,
    },
  ],
  targets: ["aws_instance"],
  retrySafe: true,
  dryRun: (c) => ({
    output: {
      wouldRead: `cloudwatch:GetMetricData ${c.config.metric} for ${c.target?.key ?? "the instance"}, last ${c.config.minutes ?? 60} min`,
    },
  }),
  execute: async (c) => {
    const { clients, instanceId, region } = await clientsForTarget(c);
    try {
      const minutes = Math.min(
        1440,
        Math.max(10, Number(c.config.minutes) || 60),
      );
      const to = new Date();
      const metric = String(c.config.metric) as MetricKey;
      const pts = (
        await readMetrics(
          clients,
          [instanceId],
          new Date(to.getTime() - minutes * 60_000),
          to,
        )
      ).filter((p) => p.metric === metric);
      const values = pts.map((p) => p.value);
      const stat = (f: (v: number[]) => number) =>
        values.length ? Math.round(f(values) * 100) / 100 : null;
      return {
        output: {
          metric,
          points: pts.map((p) => ({ at: p.at, value: p.value })),
          count: values.length,
          latest: values.length ? values[values.length - 1] : null,
          max: stat((v) => Math.max(...v)),
          min: stat((v) => Math.min(...v)),
          avg: stat((v) => v.reduce((a, b) => a + b, 0) / v.length),
        },
        evidence: {
          source: `CloudWatch AWS/EC2 · ${region} · ${instanceId}`,
          points: values.length,
          note: values.length
            ? undefined
            : "No points in this window: not zero, just no data.",
        },
      };
    } catch (e) {
      const k = classify(e);
      throw new Error(`AWS ${k.kind}: ${k.code}`);
    } finally {
      destroy(clients);
    }
  },
};

export const statusNode: NodeType = {
  type: "aws.instance_status",
  version: 1,
  title: "EC2 status checks",
  category: "AWS",
  class: "diagnostic",
  description:
    "Reads the target instance's state and AWS status checks (instance, system, attached EBS) now.",
  fields: [],
  targets: ["aws_instance"],
  retrySafe: true,
  dryRun: (c) => ({
    output: {
      wouldRead: `ec2:DescribeInstanceStatus for ${c.target?.key ?? "the instance"}`,
    },
  }),
  execute: async (c) => {
    const { clients, instanceId, region } = await clientsForTarget(c);
    try {
      const out = await clients.ec2.send(
        new DescribeInstanceStatusCommand({
          InstanceIds: [instanceId],
          IncludeAllInstances: true,
        }),
      );
      const s = out.InstanceStatuses?.[0];
      if (!s) throw new Error("AWS returned no status for this instance.");
      const n = normalizeStatus(s);
      return {
        output: {
          ...n,
          passing: n.instanceStatus === "ok" && n.systemStatus === "ok",
        },
        evidence: {
          source: `ec2:DescribeInstanceStatus · ${region} · ${instanceId}`,
        },
      };
    } catch (e) {
      if (e instanceof Error && e.message.startsWith("AWS returned")) throw e;
      const k = classify(e);
      throw new Error(`AWS ${k.kind}: ${k.code}`);
    } finally {
      destroy(clients);
    }
  },
};

// What OpsX discovered in AWS (its stored inventory, not a new AWS call): filter by type, Region, tag or name.
export const resourcesNode: NodeType = {
  type: "aws.resources",
  version: 1,
  title: "AWS resources",
  category: "AWS",
  class: "internal",
  description:
    "Lists AWS resources OpsX discovered (type, Region, tag, name), with when each was last read. No AWS call: it uses OpsX's inventory.",
  fields: [
    {
      key: "type",
      label: "Type (e.g. ec2_instance)",
      kind: "text",
      expressions: true,
      help: "Empty: any type.",
    },
    { key: "region", label: "Region", kind: "text", expressions: true },
    { key: "tagKey", label: "Tag key", kind: "text", expressions: true },
    { key: "tagValue", label: "Tag value", kind: "text", expressions: true },
    {
      key: "name",
      label: "Name or ID contains",
      kind: "text",
      expressions: true,
    },
    {
      key: "limit",
      label: "At most",
      kind: "number",
      default: 100,
      min: 1,
      max: 500,
    },
  ],
  retrySafe: true,
  dryRun: (c) => ({
    output: {
      note: `Reads OpsX's AWS inventory${c.config.type ? ` of type ${c.config.type}` : ""}.`,
    },
  }),
  execute: async (c) => {
    const str = (k: string) =>
      typeof c.config[k] === "string" && c.config[k]
        ? String(c.config[k]).slice(0, 128)
        : null;
    const limit = Math.min(500, Math.max(1, Number(c.config.limit) || 100));
    const like = str("name")
      ? `%${str("name")!.replace(/[%_\\]/g, (m) => `\\${m}`)}%`
      : null;
    const rows = await query<{
      id: string;
      type: string;
      resource_id: string;
      name: string | null;
      region: string;
      state: string | null;
      tags: Record<string, string>;
      observed_at: string;
      account: string;
    }>(
      `SELECT r.id, r.type, r.resource_id, r.name, r.region, r.state, r.tags, r.observed_at, k.name AS account
       FROM aws_resources r JOIN aws_accounts a ON a.id = r.account_id JOIN connections k ON k.id = a.connection_id
       WHERE r.gone_at IS NULL AND ($1::text IS NULL OR r.type = $1) AND ($2::text IS NULL OR r.region = $2)
         AND ($3::text IS NULL OR r.tags ->> $3 = COALESCE($4, r.tags ->> $3)) AND ($5::text IS NULL OR r.resource_id ILIKE $5 OR r.name ILIKE $5)
       ORDER BY r.type, lower(COALESCE(r.name, r.resource_id)) LIMIT $6`,
      [str("type"), str("region"), str("tagKey"), str("tagValue"), like, limit],
    );
    return {
      output: {
        count: rows.length,
        resources: rows,
        truncated: rows.length === limit,
      },
      evidence: {
        source: "OpsX AWS inventory (last discovery reads)",
        oldestRead: rows.map((r) => r.observed_at).sort()[0] ?? null,
        note: rows.length
          ? undefined
          : "No match in what OpsX read. A type OpsX couldn't read isn't empty: check coverage.",
      },
    };
  },
};

// What changed in AWS: configuration differences OpsX saw between reads, and CloudTrail write events.
export const changesNode: NodeType = {
  type: "aws.changes",
  version: 1,
  title: "AWS changes",
  category: "AWS",
  class: "internal",
  description:
    "Configuration changes OpsX observed and CloudTrail write events in a window, optionally for one resource (its ID). No AWS call.",
  fields: [
    {
      key: "hours",
      label: "Last hours",
      kind: "number",
      default: 24,
      min: 1,
      max: 2160,
    },
    {
      key: "resourceId",
      label: "Resource ID (optional)",
      kind: "text",
      expressions: true,
      help: "For example an instance ID from an earlier step.",
    },
  ],
  targets: ["aws_instance"],
  retrySafe: true,
  dryRun: (c) => ({
    output: {
      note: `Reads OpsX's AWS change history for the last ${c.config.hours ?? 24} h.`,
    },
  }),
  execute: async (c) => {
    const hours = Math.min(2160, Math.max(1, Number(c.config.hours) || 24));
    const rid =
      (typeof c.config.resourceId === "string" && c.config.resourceId
        ? c.config.resourceId.slice(0, 256)
        : null) ?? (c.target?.type === "aws_instance" ? c.target.key : null);
    const changes = await query(
      `SELECT type, resource_id, name, kind, at, region, fields FROM aws_resource_changes
       WHERE at > NOW() - make_interval(hours => $1) AND ($2::text IS NULL OR resource_id = $2) ORDER BY at DESC LIMIT 200`,
      [hours, rid],
    );
    const events = await query(
      `SELECT event_time, event_name, event_source, actor, outcome, error_code, region FROM aws_cloudtrail_events
       WHERE event_time > NOW() - make_interval(hours => $1)
         AND ($2::text IS NULL OR resources @> jsonb_build_array(jsonb_build_object('name', $2::text))) ORDER BY event_time DESC LIMIT 200`,
      [hours, rid],
    );
    return {
      output: { changes, events, count: changes.length + events.length },
      evidence: {
        source:
          "OpsX AWS change history (configuration differences between reads) and CloudTrail events (cloudtrail:LookupEvents)",
        window: `${hours} h`,
        resource: rid,
      },
    };
  },
};

export const AWS_NODES = [
  cloudwatchNode,
  statusNode,
  resourcesNode,
  changesNode,
];
