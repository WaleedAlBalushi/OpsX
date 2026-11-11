import {
  CloudTrailClient,
  LookupEventsCommand,
  type Event,
} from "@aws-sdk/client-cloudtrail";
import { query } from "../db";
import { classify, sdkConfig, type AwsAuth } from "./client";
import { collector } from "./collectors";
import { failureOf, GLOBAL } from "./discovery";

// A3 change detection: every 5 minutes, read the write (non read-only) management events of each Region and ask the
// collectors that own the touched resources for a targeted re-read. An accelerator only: AWS delivers events with a
// delay and may not record everything OpsX models, so the scheduled full reconciliation still runs and catches what
// this misses. Read-only (cloudtrail:LookupEvents), at most 2 requests per second per Region as AWS allows.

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

// Only the fields an investigation needs. User agent, request parameters and response elements are dropped.
export function normalizeEvent(e: Event, region: string): TrailEvent | null {
  if (!e.EventId || !e.EventName || !e.EventTime) return null;
  let detail: Record<string, any> = {};
  try {
    detail = e.CloudTrailEvent ? JSON.parse(e.CloudTrailEvent) : {};
  } catch {
    detail = {};
  }
  const who = detail.userIdentity ?? {};
  const actor: string | null =
    who.arn ??
    (who.type === "Root" ? "root account" : null) ??
    e.Username ??
    null;
  return {
    eventId: e.EventId,
    region: detail.awsRegion ?? region,
    eventTime: e.EventTime.toISOString(),
    eventName: e.EventName,
    eventSource: e.EventSource ?? detail.eventSource ?? "",
    actor: actor ? String(actor).slice(0, 300) : null,
    actorType: who.type ?? null,
    sourceIp:
      typeof detail.sourceIPAddress === "string"
        ? detail.sourceIPAddress.slice(0, 100)
        : null,
    outcome: detail.errorCode ? "failed" : "success",
    errorCode: detail.errorCode ? String(detail.errorCode).slice(0, 120) : null,
    resources: (e.Resources ?? [])
      .filter((r) => r.ResourceName)
      .slice(0, 50)
      .map((r) => ({
        type: r.ResourceType ?? null,
        name: String(r.ResourceName).slice(0, 300),
      })),
  };
}

// Which collectors own what an event touched: by service and action name, then by the resource IDs it names.
const BY_NAME: Array<[RegExp, RegExp, string[]]> = [
  [/^ec2\./, /SecurityGroup/, ["ec2.security_groups"]],
  [/^ec2\./, /NetworkAcl/, ["vpc.network_acls"]],
  [/^ec2\./, /Route|RouteTable/, ["vpc.route_tables"]],
  [/^ec2\./, /VpcEndpoint/, ["vpc.endpoints"]],
  [/^ec2\./, /VpcPeering/, ["vpc.peering"]],
  [
    /^ec2\./,
    /EgressOnlyInternetGateway|InternetGateway/,
    ["vpc.internet_gateways"],
  ],
  [/^ec2\./, /NatGateway/, ["vpc.nat_gateways", "ec2.network_interfaces"]],
  [/^ec2\./, /TransitGateway/, ["vpc.transit_gateways"]],
  [/^ec2\./, /VpnConnection|VpnGateway|CustomerGateway/, ["vpc.vpn"]],
  [/^ec2\./, /Subnet/, ["vpc.subnets"]],
  [
    /^ec2\./,
    /^(Create|Delete|Modify|Associate|Disassociate)Vpc(Attribute|Cidr|Block)?$/,
    ["vpc.vpcs"],
  ],
  [/^ec2\./, /NetworkInterface/, ["ec2.network_interfaces"]],
  [/^ec2\./, /Address/, ["ec2.elastic_ips"]],
  [
    /^ec2\./,
    /^(Run|Terminate)Instances$/,
    ["ec2.instances", "ec2.volumes", "ec2.network_interfaces"],
  ],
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

export function collectorsFor(
  e: Pick<TrailEvent, "eventSource" | "eventName" | "resources" | "outcome">,
): string[] {
  if (e.outcome === "failed") return []; // nothing changed
  const out = new Set<string>();
  for (const [src, name, cols] of BY_NAME)
    if (src.test(e.eventSource) && name.test(e.eventName))
      cols.forEach((c) => out.add(c));
  // Tags (CreateTags / DeleteTags) and anything else naming resource IDs.
  for (const r of e.resources)
    for (const [re, col] of BY_ID)
      if (re.test(r.name.split("/").pop() ?? r.name)) out.add(col);
  return [...out].filter((c) => collector(c));
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const MAX_PAGES = 10; // 500 events per Region per poll; the rest waits for the next poll (or the reconcile)

export async function pollCloudTrail(
  account: { id: string; auth: AwsAuth; off: string[] },
  region: string,
  client?: { send(cmd: LookupEventsCommand): Promise<{ Events?: Event[]; NextToken?: string }>; destroy(): void },
): Promise<{ events: number; refreshes: number }> {
  const started = Date.now();
  const cur = (
    await query<{ checked_to: Date }>(
      "SELECT checked_to FROM aws_trail_cursor WHERE account_id = $1 AND region = $2",
      [account.id, region],
    )
  )[0];
  const end = new Date();
  // First poll: the last hour. Afterwards from the cursor, with 15 minutes of overlap for late delivery (deduplicated).
  const start = new Date(
    Math.max(
      end.getTime() - 24 * 3_600_000,
      (cur?.checked_to ?? new Date(end.getTime() - 3_600_000)).getTime() -
        15 * 60_000,
    ),
  );
  // `client` lets tests supply a fake; normally a real CloudTrail client.
  const ct = client ?? new CloudTrailClient(sdkConfig(account.auth, region));
  let events: TrailEvent[] = [];
  let complete = true;
  try {
    let token: string | undefined;
    for (let page = 0; page < MAX_PAGES; page++) {
      if (page) await sleep(600); // under 2 requests per second
      const o = await ct.send(
        new LookupEventsCommand({
          StartTime: start,
          EndTime: end,
          MaxResults: 50,
          NextToken: token,
          LookupAttributes: [
            { AttributeKey: "ReadOnly", AttributeValue: "false" },
          ],
        }),
      );
      for (const e of o.Events ?? []) {
        const n = normalizeEvent(e, region);
        if (n) events.push(n);
      }
      token = o.NextToken;
      if (!token) break;
      if (page === MAX_PAGES - 1) complete = false;
    }
  } catch (e) {
    const f = failureOf(e, {
      id: "cloudtrail.events",
      actions: ["cloudtrail:LookupEvents"],
    } as never);
    await cov(
      account.id,
      region,
      f.state,
      null,
      Date.now() - started,
      f.error,
      f.missing,
      f.note,
      false,
    );
    throw e;
  } finally {
    ct.destroy();
  }
  events = events.filter(
    (e) =>
      e.eventSource !== "cloudtrail.amazonaws.com" ||
      !/^LookupEvents$/.test(e.eventName),
  );
  let refreshes = 0;
  for (const e of events) {
    const cols = collectorsFor(e).filter((c) => !account.off.includes(c));
    const inserted = await query(
      `INSERT INTO aws_cloudtrail_events (account_id, event_id, region, event_time, event_name, event_source, actor, actor_type, source_ip, outcome, error_code, resources, refreshed)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) ON CONFLICT (account_id, event_id) DO NOTHING RETURNING event_id`,
      [
        account.id,
        e.eventId,
        e.region,
        e.eventTime,
        e.eventName,
        e.eventSource,
        e.actor,
        e.actorType,
        e.sourceIp,
        e.outcome,
        e.errorCode,
        JSON.stringify(e.resources),
        cols,
      ],
    );
    if (!inserted.length) continue; // already seen in an earlier poll
    for (const c of cols) {
      const col = collector(c)!;
      const reg = col.scope === "global" ? GLOBAL : region;
      // One open request per collector and Region is enough.
      const r = await query(
        `INSERT INTO aws_refresh_requests (account_id, region, collector, reason)
         SELECT $1, $2, $3, $4 WHERE NOT EXISTS (SELECT 1 FROM aws_refresh_requests WHERE account_id = $1 AND region = $2 AND collector = $3 AND done_at IS NULL)
         RETURNING id`,
        [account.id, reg, c, `cloudtrail:${e.eventName}`],
      );
      refreshes += r.length;
    }
  }
  // The cursor only moves when the window was read to its end.
  if (complete)
    await query(
      `INSERT INTO aws_trail_cursor (account_id, region, checked_to) VALUES ($1, $2, $3)
       ON CONFLICT (account_id, region) DO UPDATE SET checked_to = EXCLUDED.checked_to`,
      [account.id, region, end],
    );
  await cov(
    account.id,
    region,
    complete ? "complete" : "partial",
    events.length,
    Date.now() - started,
    null,
    null,
    complete
      ? "Write events read up to now. CloudTrail delivers events with a delay (usually minutes); the scheduled re-read catches anything missed."
      : "More than 500 write events in the window: the rest is read on the next poll.",
    true,
  );
  return { events: events.length, refreshes };
}

async function cov(
  accountId: string,
  region: string,
  state: string,
  count: number | null,
  ms: number,
  error: string | null,
  missing: string | null,
  note: string | null,
  ok: boolean,
) {
  await query(
    `INSERT INTO aws_coverage (account_id, region, collector, state, count, last_attempt, last_success, duration_ms, error, missing_action, note)
     VALUES ($1, $2, 'cloudtrail.events', $3, $4, NOW(), CASE WHEN $5 THEN NOW() END, $6, $7, $8, $9)
     ON CONFLICT (account_id, region, collector) DO UPDATE SET state = EXCLUDED.state, count = COALESCE(EXCLUDED.count, aws_coverage.count),
       last_attempt = NOW(), last_success = COALESCE(EXCLUDED.last_success, aws_coverage.last_success), duration_ms = EXCLUDED.duration_ms,
       error = EXCLUDED.error, missing_action = EXCLUDED.missing_action, note = EXCLUDED.note`,
    [accountId, region, state, count, ok, ms, error, missing, note],
  );
}

export { classify };
