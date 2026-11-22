import {
  DescribeInstanceStatusCommand,
  DescribeInstancesCommand,
  DescribeVolumesCommand,
  type Instance,
  type InstanceStatus,
  type Volume,
} from "@aws-sdk/client-ec2";
import {
  GetMetricDataCommand,
  type MetricDataQuery,
} from "@aws-sdk/client-cloudwatch";
import type { CloudWatchClient } from "@aws-sdk/client-cloudwatch";
import type { EC2Client } from "@aws-sdk/client-ec2";

// Ported from OpsX v2 `aws/reads.ts`. The clients come from the caller (with OpsX credentials and the ledger).
export interface AwsClients {
  ec2: EC2Client;
  cloudwatch: CloudWatchClient;
}

// Read-only AWS reads for Stage 4a: EC2 instances and their status, EBS volumes, CloudWatch CPU and network.
// Every list is bounded (pages × page size) so one large account can't stall the worker.
const MAX_PAGES = 10;

export interface InstanceRow {
  id: string;
  name: string | null;
  state: string | null;
  tags: Record<string, string>;
  config: {
    instanceType: string | null;
    zone: string | null;
    vpcId: string | null;
    subnetId: string | null;
    privateIp: string | null;
    hasPublicIp: boolean;
    imageId: string | null;
    platform: string | null;
    launchTime: string | null;
    monitoring: string | null;
    securityGroups: string[];
    volumes: Array<{ volumeId: string; device: string | null }>;
    stateReason: string | null;
  };
}

export interface VolumeRow {
  id: string;
  name: string | null;
  state: string | null;
  tags: Record<string, string>;
  config: {
    sizeGiB: number | null;
    volumeType: string | null;
    iops: number | null;
    throughput: number | null;
    encrypted: boolean | null;
    zone: string | null;
    createTime: string | null;
    attachments: Array<{
      instanceId: string;
      device: string | null;
      state: string | null;
    }>;
  };
}

export interface StatusRow {
  id: string;
  state: string | null;
  instanceStatus: string | null;
  systemStatus: string | null;
  ebsStatus: string | null;
  failing: string[];
  events: Array<{
    code: string | null;
    description: string | null;
    notBefore: string | null;
  }>;
}

const tagsOf = (t?: Array<{ Key?: string; Value?: string }>) =>
  Object.fromEntries(
    (t ?? []).filter((x) => x.Key).map((x) => [x.Key!, x.Value ?? ""]),
  );
const iso = (d?: Date) => (d ? d.toISOString() : null);

export function normalizeInstance(i: Instance): InstanceRow {
  const tags = tagsOf(i.Tags);
  return {
    id: i.InstanceId ?? "",
    name: tags.Name ?? null,
    state: i.State?.Name ?? null,
    tags,
    config: {
      instanceType: i.InstanceType ?? null,
      zone: i.Placement?.AvailabilityZone ?? null,
      vpcId: i.VpcId ?? null,
      subnetId: i.SubnetId ?? null,
      privateIp: i.PrivateIpAddress ?? null,
      // Only whether one exists: the public address itself isn't needed to judge health.
      hasPublicIp: !!i.PublicIpAddress,
      imageId: i.ImageId ?? null,
      platform: i.PlatformDetails ?? null,
      launchTime: iso(i.LaunchTime),
      monitoring: i.Monitoring?.State ?? null,
      securityGroups: (i.SecurityGroups ?? [])
        .map((g) => g.GroupId ?? "")
        .filter(Boolean),
      volumes: (i.BlockDeviceMappings ?? [])
        .filter((b) => b.Ebs?.VolumeId)
        .map((b) => ({
          volumeId: b.Ebs!.VolumeId!,
          device: b.DeviceName ?? null,
        })),
      stateReason: i.StateReason?.Message ?? null,
    },
  };
}

export function normalizeVolume(v: Volume): VolumeRow {
  const tags = tagsOf(v.Tags);
  return {
    id: v.VolumeId ?? "",
    name: tags.Name ?? null,
    state: v.State ?? null,
    tags,
    config: {
      sizeGiB: v.Size ?? null,
      volumeType: v.VolumeType ?? null,
      iops: v.Iops ?? null,
      throughput: v.Throughput ?? null,
      encrypted: v.Encrypted ?? null,
      zone: v.AvailabilityZone ?? null,
      createTime: iso(v.CreateTime),
      attachments: (v.Attachments ?? [])
        .filter((a) => a.InstanceId)
        .map((a) => ({
          instanceId: a.InstanceId!,
          device: a.Device ?? null,
          state: a.State ?? null,
        })),
    },
  };
}

export function normalizeStatus(s: InstanceStatus): StatusRow {
  const failing = [
    ...(s.SystemStatus?.Details ?? []),
    ...(s.InstanceStatus?.Details ?? []),
    ...(s.AttachedEbsStatus?.Details ?? []),
  ]
    .filter((d) => d.Status && d.Status !== "passed")
    .map((d) => `${d.Name ?? "check"}: ${d.Status}`);
  return {
    id: s.InstanceId ?? "",
    state: s.InstanceState?.Name ?? null,
    instanceStatus: s.InstanceStatus?.Status ?? null,
    systemStatus: s.SystemStatus?.Status ?? null,
    ebsStatus: s.AttachedEbsStatus?.Status ?? null,
    failing,
    events: (s.Events ?? []).map((e) => ({
      code: e.Code ?? null,
      description: e.Description ?? null,
      notBefore: iso(e.NotBefore),
    })),
  };
}

export async function listInstances(
  c: AwsClients,
): Promise<{ rows: InstanceRow[]; complete: boolean }> {
  const rows: InstanceRow[] = [];
  let token: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const out = await c.ec2.send(
      new DescribeInstancesCommand({ MaxResults: 100, NextToken: token }),
    );
    for (const r of out.Reservations ?? [])
      for (const i of r.Instances ?? [])
        if (i.InstanceId) rows.push(normalizeInstance(i));
    token = out.NextToken;
    if (!token) return { rows, complete: true };
  }
  return { rows, complete: false };
}

export async function listVolumes(
  c: AwsClients,
): Promise<{ rows: VolumeRow[]; complete: boolean }> {
  const rows: VolumeRow[] = [];
  let token: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const out = await c.ec2.send(
      new DescribeVolumesCommand({ MaxResults: 500, NextToken: token }),
    );
    for (const v of out.Volumes ?? [])
      if (v.VolumeId) rows.push(normalizeVolume(v));
    token = out.NextToken;
    if (!token) return { rows, complete: true };
  }
  return { rows, complete: false };
}

export async function listStatus(c: AwsClients): Promise<StatusRow[]> {
  const rows: StatusRow[] = [];
  let token: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const out = await c.ec2.send(
      new DescribeInstanceStatusCommand({
        IncludeAllInstances: true,
        MaxResults: 1000,
        NextToken: token,
      }),
    );
    for (const s of out.InstanceStatuses ?? [])
      if (s.InstanceId) rows.push(normalizeStatus(s));
    token = out.NextToken;
    if (!token) break;
  }
  return rows;
}

// CloudWatch EC2 metrics OpsX reads without an agent. Memory and filesystem need the CloudWatch Agent (not 4a).
export const METRICS = [
  { key: "cpu", name: "CPUUtilization", stat: "Average", unit: "%" },
  { key: "net_in", name: "NetworkIn", stat: "Sum", unit: "bytes" },
  { key: "net_out", name: "NetworkOut", stat: "Sum", unit: "bytes" },
  {
    key: "status_failed",
    name: "StatusCheckFailed",
    stat: "Maximum",
    unit: "count",
  },
] as const;
export type MetricKey = (typeof METRICS)[number]["key"];
const PERIOD = 300; // basic monitoring publishes EC2 metrics every 5 minutes

export interface MetricPoint {
  instanceId: string;
  metric: MetricKey;
  at: string;
  value: number;
}

// The query id encodes metric and instance, so results map back without guessing.
export const queryId = (metric: MetricKey, index: number) =>
  `${metric}_${index}`;

export function metricQueries(instanceIds: string[]): MetricDataQuery[] {
  return instanceIds.flatMap((id, i) =>
    METRICS.map((m) => ({
      Id: queryId(m.key, i),
      MetricStat: {
        Metric: {
          Namespace: "AWS/EC2",
          MetricName: m.name,
          Dimensions: [{ Name: "InstanceId", Value: id }],
        },
        Period: PERIOD,
        Stat: m.stat,
      },
      ReturnData: true,
    })),
  );
}

export function pointsFrom(
  instanceIds: string[],
  results: Array<{ Id?: string; Timestamps?: Date[]; Values?: number[] }>,
): MetricPoint[] {
  const out: MetricPoint[] = [];
  for (const r of results) {
    const m = /^(.+)_(\d+)$/.exec(r.Id ?? "");
    if (!m) continue;
    const metric = m[1] as MetricKey;
    const id = instanceIds[Number(m[2])];
    if (!id || !METRICS.some((x) => x.key === metric)) continue;
    (r.Timestamps ?? []).forEach((t, i) => {
      const v = r.Values?.[i];
      if (typeof v === "number" && Number.isFinite(v))
        out.push({ instanceId: id, metric, at: t.toISOString(), value: v });
    });
  }
  return out;
}

// One GetMetricData call per batch of instances (CloudWatch allows 500 queries per call; 4 metrics each).
export async function readMetrics(
  c: AwsClients,
  instanceIds: string[],
  from: Date,
  to: Date,
): Promise<MetricPoint[]> {
  const out: MetricPoint[] = [];
  const perCall = 100;
  for (let i = 0; i < instanceIds.length; i += perCall) {
    const ids = instanceIds.slice(i, i + perCall);
    let token: string | undefined;
    for (let page = 0; page < MAX_PAGES; page++) {
      const r = await c.cloudwatch.send(
        new GetMetricDataCommand({
          MetricDataQueries: metricQueries(ids),
          StartTime: from,
          EndTime: to,
          ScanBy: "TimestampAscending",
          NextToken: token,
        }),
      );
      out.push(...pointsFrom(ids, r.MetricDataResults ?? []));
      token = r.NextToken;
      if (!token) break;
    }
  }
  return out;
}
