import { CloudWatchClient } from "@aws-sdk/client-cloudwatch";
import { EC2Client } from "@aws-sdk/client-ec2";
import type { CollectCtx } from "./collectors/types";
import { listStatus, readMetrics, type MetricPoint, type StatusRow } from "./reads";

// Monitoring reads (Phase 2b, D10 C4). Not inventory collectors: they run per Region only where instances exist,
// and appear in coverage and the ledger like collectors. Status checks cost nothing per call and run every 5 minutes;
// GetMetricData is billed per metric, so it runs every 15 minutes, asking for the last 3 five-minute points (same
// price as one), or every 5 minutes for instances tagged opsx:monitoring=critical.

export interface MonitorTask {
  id: "monitor.status" | "monitor.metrics";
  title: string;
  intervalMin: number;
  actions: string[];
}

export const MONITOR_TASKS: MonitorTask[] = [
  { id: "monitor.status", title: "EC2 status checks", intervalMin: 5, actions: ["ec2:DescribeInstanceStatus"] },
  { id: "monitor.metrics", title: "EC2 CloudWatch metrics", intervalMin: 15, actions: ["cloudwatch:GetMetricData"] },
];

export const monitorTask = (id: string) => MONITOR_TASKS.find((t) => t.id === id);

export const CRITICAL_TAG = "opsx:monitoring";
export const CRITICAL_INTERVAL_MIN = 5;
/** How far back each metrics read looks (covers the 15-minute gap plus CloudWatch's publishing delay). */
export const METRIC_WINDOW_MIN = 20;

export function isCritical(tags: Record<string, string> | null | undefined): boolean {
  return (tags?.[CRITICAL_TAG] ?? "").toLowerCase() === "critical";
}

export async function readStatusChecks(ctx: CollectCtx): Promise<StatusRow[]> {
  return listStatus({ ec2: ctx.client(EC2Client), cloudwatch: ctx.client(CloudWatchClient) });
}

export async function readInstanceMetrics(
  ctx: CollectCtx,
  instanceIds: string[],
  now = new Date(),
): Promise<MetricPoint[]> {
  if (!instanceIds.length) return [];
  const from = new Date(now.getTime() - METRIC_WINDOW_MIN * 60_000);
  return readMetrics({ ec2: ctx.client(EC2Client), cloudwatch: ctx.client(CloudWatchClient) }, instanceIds, from, now);
}
