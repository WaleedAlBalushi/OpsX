import { DescribeInstanceStatusCommand } from "@aws-sdk/client-ec2";
import { classify, clientsFor, destroy } from "../../aws/client";
import { accounts, authOf } from "../../aws/inventory";
import {
  METRICS,
  normalizeStatus,
  readMetrics,
  type MetricKey,
} from "../../aws/reads";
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

export const AWS_NODES = [cloudwatchNode, statusNode];
