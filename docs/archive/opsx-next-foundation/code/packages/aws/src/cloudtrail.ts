import { CloudTrailClient, LookupEventsCommand, type Event } from "@aws-sdk/client-cloudtrail";
import { collector } from "./collectors";
import type { CollectCtx } from "./collectors/types";

// CloudTrail change detection (ported from OpsX v2 `aws/cloudtrail.ts`, pure parts unchanged): read the write
// management events of a Region and ask the collectors that own the touched resources for a targeted re-read.
// An accelerator only: AWS delivers events with a delay and may not record everything, so scheduled reads still run
// and catch what this misses. Read-only (cloudtrail:LookupEvents), under AWS's 2 requests per second per Region.

export const TRAIL_TASK = {
  id: "cloudtrail.events",
  title: "CloudTrail write events",
  actions: ["cloudtrail:LookupEvents"],
} as const;

export interface TrailEvent {
  eventId: string;
  region: string;
  eventTime: string;
  eventName: string;
  eventSource: string;
  actor: string | null;
  actorType: string | null;
  sourceIp: string | null;
  outcome: "success" | "failed";
  errorCode: string | null;
  resources: Array<{ type: string | null; name: string }>;
}

/** Only the fields an investigation needs. User agent, request parameters and response elements are dropped. */
export function normalizeEvent(e: Event, region: string): TrailEvent | null {
  if (!e.EventId || !e.EventName || !e.EventTime) return null;
  let detail: Record<string, any> = {};
  try {
    detail = e.CloudTrailEvent ? JSON.parse(e.CloudTrailEvent) : {};
  } catch {
    detail = {};
  }
  const who = detail.userIdentity ?? {};
  const actor: string | null = who.arn ?? (who.type === "Root" ? "root account" : null) ?? e.Username ?? null;
  return {
    eventId: e.EventId,
    region: detail.awsRegion ?? region,
    eventTime: e.EventTime.toISOString(),
    eventName: e.EventName,
    eventSource: e.EventSource ?? detail.eventSource ?? "",
    actor: actor ? String(actor).slice(0, 300) : null,
    actorType: who.type ?? null,
    sourceIp: typeof detail.sourceIPAddress === "string" ? detail.sourceIPAddress.slice(0, 100) : null,
    outcome: detail.errorCode ? "failed" : "success",
    errorCode: detail.errorCode ? String(detail.errorCode).slice(0, 120) : null,
    resources: (e.Resources ?? [])
      .filter((r) => r.ResourceName)
      .slice(0, 50)
      .map((r) => ({ type: r.ResourceType ?? null, name: String(r.ResourceName).slice(0, 300) })),
  };
}

// Which collectors own what an event touched: by service and action name, then by the resource IDs it names.
const BY_NAME: Array<[RegExp, RegExp, string[]]> = [
  [/^ec2\./, /SecurityGroup/, ["ec2.security_groups"]],
  [/^ec2\./, /NetworkAcl/, ["vpc.network_acls"]],
  [/^ec2\./, /Route|RouteTable/, ["vpc.route_tables"]],
  [/^ec2\./, /VpcEndpoint/, ["vpc.endpoints"]],
  [/^ec2\./, /VpcPeering/, ["vpc.peering"]],
  [/^ec2\./, /EgressOnlyInternetGateway|InternetGateway/, ["vpc.internet_gateways"]],
  [/^ec2\./, /NatGateway/, ["vpc.nat_gateways", "ec2.network_interfaces"]],
  [/^ec2\./, /TransitGateway/, ["vpc.transit_gateways"]],
  [/^ec2\./, /VpnConnection|VpnGateway|CustomerGateway/, ["vpc.vpn"]],
  [/^ec2\./, /Subnet/, ["vpc.subnets"]],
  [/^ec2\./, /^(Create|Delete|Modify|Associate|Disassociate)Vpc(Attribute|Cidr|Block)?$/, ["vpc.vpcs"]],
  [/^ec2\./, /NetworkInterface/, ["ec2.network_interfaces"]],
  [/^ec2\./, /Address/, ["ec2.elastic_ips"]],
  [/^ec2\./, /^(Run|Terminate)Instances$/, ["ec2.instances", "ec2.volumes", "ec2.network_interfaces"]],
  [/^ec2\./, /Instance/, ["ec2.instances"]],
  [/^ec2\./, /Volume/, ["ec2.volumes", "ec2.instances"]],
  [/^ec2\./, /Snapshot/, ["ec2.snapshots"]],
  [/^ec2\./, /Image/, ["ec2.images"]],
  [/^elasticloadbalancing\./, /./, ["elb.load_balancers"]],
  [/^autoscaling\./, /./, ["autoscaling.groups", "ec2.instances"]],
  [/^rds\./, /./, ["rds.databases"]],
  [/^lambda\./, /./, ["lambda.functions"]],
  [/^s3\./, /^(Create|Delete)Bucket$/, ["s3.buckets"]],
  [/^monitoring\./, /Alarm/, ["cloudwatch.alarms"]],
];
const BY_ID: Array<[RegExp, string]> = [
  [/^i-/, "ec2.instances"],
  [/^vol-/, "ec2.volumes"],
  [/^snap-/, "ec2.snapshots"],
  [/^ami-/, "ec2.images"],
  [/^sg-/, "ec2.security_groups"],
  [/^acl-/, "vpc.network_acls"],
  [/^rtb-/, "vpc.route_tables"],
  [/^subnet-/, "vpc.subnets"],
  [/^vpc-/, "vpc.vpcs"],
  [/^igw-|^eigw-/, "vpc.internet_gateways"],
  [/^nat-/, "vpc.nat_gateways"],
  [/^vpce-/, "vpc.endpoints"],
  [/^pcx-/, "vpc.peering"],
  [/^tgw-/, "vpc.transit_gateways"],
  [/^vpn-|^vgw-|^cgw-/, "vpc.vpn"],
  [/^eni-/, "ec2.network_interfaces"],
  [/^eipalloc-/, "ec2.elastic_ips"],
];

export function collectorsFor(e: Pick<TrailEvent, "eventSource" | "eventName" | "resources" | "outcome">): string[] {
  if (e.outcome === "failed") return []; // nothing changed
  const out = new Set<string>();
  for (const [src, name, cols] of BY_NAME)
    if (src.test(e.eventSource) && name.test(e.eventName)) cols.forEach((c) => out.add(c));
  // Tags (CreateTags / DeleteTags) and anything else naming resource IDs.
  for (const r of e.resources)
    for (const [re, col] of BY_ID) if (re.test(r.name.split("/").pop() ?? r.name)) out.add(col);
  return [...out].filter((c) => collector(c));
}

export const TRAIL_MAX_PAGES = 10; // 500 events per Region per poll; the rest waits for the next poll
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * The read window: the last hour on the first poll; afterwards from the cursor with 15 minutes of overlap for late
 * delivery (events are deduplicated by ID), never more than 24 hours back.
 */
export function trailWindow(cursor: Date | null, now: Date): { start: Date; end: Date } {
  const from = (cursor ?? new Date(now.getTime() - 3_600_000)).getTime() - 15 * 60_000;
  return { start: new Date(Math.max(now.getTime() - 24 * 3_600_000, from)), end: now };
}

/** Write events of one Region in the window. `complete` false when the page limit stopped the read. */
export async function lookupWrites(
  ctx: CollectCtx,
  start: Date,
  end: Date,
): Promise<{ events: TrailEvent[]; complete: boolean }> {
  const ct = ctx.client(CloudTrailClient);
  const events: TrailEvent[] = [];
  let token: string | undefined;
  for (let page = 0; page < TRAIL_MAX_PAGES; page++) {
    if (page) await sleep(600); // under 2 requests per second
    const o = await ct.send(
      new LookupEventsCommand({
        StartTime: start,
        EndTime: end,
        MaxResults: 50,
        NextToken: token,
        LookupAttributes: [{ AttributeKey: "ReadOnly", AttributeValue: "false" }],
      }),
    );
    for (const e of o.Events ?? []) {
      const n = normalizeEvent(e, ctx.region);
      if (n && !(n.eventSource === "cloudtrail.amazonaws.com" && n.eventName === "LookupEvents")) events.push(n);
    }
    token = o.NextToken;
    if (!token) return { events, complete: true };
  }
  return { events, complete: false };
}

/** Poll interval by Region class (D10 C2): changes in empty Regions are still seen within ~30 minutes. */
export function trailIntervalMin(activity: "active" | "quiet" | "empty" | "unknown"): number {
  return activity === "empty" ? 30 : activity === "quiet" ? 15 : 5;
}
