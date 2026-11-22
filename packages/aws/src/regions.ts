// Region activity classes and adaptive intervals (docs/04-security-and-cost.md D10 C2, C3, C7).
// Most of OpsX's AWS calls used to go to Regions with nothing in them. A Region's class decides how often each
// collector reads it; a change seen there makes it active again at once.

export type Activity = "active" | "quiet" | "empty" | "unknown";

/** Resource types that mean "someone runs something here". Default-VPC plumbing (subnets, route tables, IGW,
 *  default security groups and NACLs) exists in every Region and doesn't count. */
export const WORKLOAD_TYPES = new Set([
  "ec2_instance",
  "ebs_volume",
  "ebs_snapshot",
  "ami",
  "network_interface",
  "elastic_ip",
  "nat_gateway",
  "vpc_endpoint",
  "vpc_peering",
  "transit_gateway",
  "tgw_attachment",
  "vpn_connection",
  "vpn_gateway",
  "customer_gateway",
  "cloudwatch_alarm",
  "load_balancer",
  "target_group",
  "autoscaling_group",
  "rds_instance",
  "rds_cluster",
  "lambda_function",
  "s3_bucket",
  "aws_other",
]);

export function isWorkload(type: string, config: Record<string, unknown> | null): boolean {
  if (type === "vpc") return config?.isDefault === false;
  return WORKLOAD_TYPES.has(type);
}

const DAY = 86_400_000;
export const QUIET_AFTER_DAYS = 7;

/**
 * active: workload present and something changed in the last 7 days (or any change in the last 24 h);
 * quiet: workload present, nothing changed for 7 days; empty: no workload and nothing changed for 7 days;
 * unknown: never fully read.
 */
export function classifyRegion(input: { workload: number | null; lastChangeAt: Date | null; now: number }): Activity {
  if (input.workload === null) return "unknown";
  const since = input.lastChangeAt ? input.now - input.lastChangeAt.getTime() : Infinity;
  if (since < DAY) return "active";
  if (input.workload === 0) return since < QUIET_AFTER_DAYS * DAY ? "quiet" : "empty";
  return since < QUIET_AFTER_DAYS * DAY ? "active" : "quiet";
}

export const EMPTY_INTERVAL_MIN = 720;
export const QUIET_MAX_MIN = 360;

/** Minutes between two reads of a collector in a Region of this class. */
export function intervalFor(baseMin: number, activity: Activity, scope: "regional" | "global"): number {
  if (scope === "global") return baseMin; // global collectors aren't per Region
  switch (activity) {
    case "active":
    case "unknown":
      return baseMin;
    case "quiet":
      return Math.min(baseMin * 4, QUIET_MAX_MIN);
    case "empty":
      return EMPTY_INTERVAL_MIN;
  }
}

/** Back-off after a failed read (C7): denied and not-enabled stop repeating, transient failures retry soon. */
export function backoffMinutes(state: string, consecutiveFailures: number): number {
  switch (state) {
    case "denied":
      return 24 * 60;
    case "not_enabled":
    case "not_supported":
      return 7 * 24 * 60;
    case "failed":
      return Math.min(5 * 2 ** Math.max(0, consecutiveFailures - 1), 240);
    default:
      return 0;
  }
}

/** When a collector is next due, or now when a refresh was asked for. */
export function nextDue(input: {
  lastAttempt: Date | null;
  intervalMin: number;
  backoffUntil: Date | null;
  now: number;
}): Date {
  if (!input.lastAttempt) return new Date(input.now);
  const regular = input.lastAttempt.getTime() + input.intervalMin * 60_000;
  const backoff = input.backoffUntil?.getTime() ?? 0;
  return new Date(Math.max(regular, backoff));
}
