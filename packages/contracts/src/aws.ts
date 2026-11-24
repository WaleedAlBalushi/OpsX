import { z } from "zod";

// AWS connection contracts (Phase 2a).

export const AWS_REGION = /^[a-z]{2}(-[a-z]+)+-\d$/;

export const CreateAwsConnectionBody = z.object({
  environmentId: z.uuid(),
  awsAccountId: z.string().regex(/^\d{12}$/, "A 12-digit AWS account ID."),
  roleName: z
    .string()
    .regex(/^[\w+=,.@-]{1,64}$/, "An IAM role name (letters, digits and +=,.@_-).")
    .default("OpsX-ReadOnly"),
  homeRegion: z.string().regex(AWS_REGION, "An AWS Region such as eu-north-1."),
  regionMode: z.enum(["list", "all"]),
  regions: z.array(z.string().regex(AWS_REGION)).max(40).default([]),
});
export type CreateAwsConnectionBody = z.infer<typeof CreateAwsConnectionBody>;

export const UpdateAwsConnectionBody = z.object({
  regionMode: z.enum(["list", "all"]).optional(),
  regions: z.array(z.string().regex(AWS_REGION)).max(40).optional(),
  budgetCallsPerDay: z.number().int().min(100).max(5_000_000).optional(),
  budgetUsdPerDay: z.number().min(0).max(1000).optional(),
  paused: z.boolean().optional(),
  billingEnabled: z.boolean().optional(),
  ceRequestsPerDay: z.number().int().min(0).max(100).optional(),
});

export type BillingPartState = "ok" | "denied" | "not_enabled" | "failed" | "cap";

/** Cost Intelligence for one connection. `aws` = AWS's own numbers; `opsx` = OpsX's comparisons, labelled. */
export interface CostOverview {
  connections: {
    id: string;
    tenant_id: string;
    environment_name: string;
    tenant_name: string;
    billing_enabled: boolean;
  }[];
  connectionId: string | null;
  billingEnabled: boolean;
  refreshedAt: string | null;
  parts: Record<string, { state: BillingPartState; error: string | null; requests: number }>;
  ce: { usedToday: number; cap: number };
  aws: {
    unit: string;
    mtd: number;
    daily: { day: string; amount: number; estimated: boolean }[];
    services: { service: string; mtd: number; prevSame: number }[];
    recordTypes: { key: string; amount: number }[];
    forecast: {
      from: string;
      to: string;
      amount: number | null;
      unit: string;
      low: number | null;
      high: number | null;
      readAt: string;
    } | null;
    budgets:
      | {
          name: string;
          timeUnit: string | null;
          limit: number | null;
          unit: string | null;
          actual: number | null;
          forecast: number | null;
        }[]
      | null;
  } | null;
  opsx: {
    prevSame: number;
    prevMonth: number;
    increases: { service: string; last7: number; prev7: number; change: number | null }[];
    window: Record<string, string>;
  } | null;
  own: {
    days: number;
    calls: number;
    usd: number;
    usdPerMonth: number | null;
    eventsPerMonth: number | null;
    withinTargets: boolean | null;
    targets: { usdPerMonth: number; eventsPerMonth: number };
    byService: { service: string; operation: string; calls: number; usd: number }[];
  };
}

export interface AwsDoctorStep {
  name: string;
  state: "ok" | "warn" | "fail" | "skip";
  detail: string;
  fix?: string;
}

export interface AwsDoctorReport {
  status: "ok" | "partial" | "failed";
  accountId: string | null;
  identity: string | null;
  baseIdentity: string | null;
  steps: AwsDoctorStep[];
  checkedAt: string;
}

export type CoverageState =
  "complete" | "partial" | "denied" | "not_enabled" | "not_supported" | "failed" | "budget_paused" | "never";

export interface AwsConnectionRow {
  id: string;
  tenant_id: string;
  tenant_name: string;
  environment_id: string;
  environment_name: string;
  aws_account_id: string;
  role_arn: string;
  external_id: string;
  home_region: string;
  region_mode: "list" | "all";
  regions: string[];
  enabled_regions: string[] | null;
  status: "pending" | "ok" | "partial" | "failed";
  paused: boolean;
  last_doctor: AwsDoctorReport | null;
  last_doctor_at: string | null;
  budget_calls_per_day: number;
  budget_usd_per_day: string;
  resources: number;
  last_success: string | null;
  calls_today: number;
  usd_today: string;
  billing_enabled: boolean;
  ce_requests_per_day: number;
  billing_refreshed_at: string | null;
}

export interface CoverageRow {
  region: string;
  collector: string;
  title: string;
  state: CoverageState;
  count: number | null;
  last_attempt: string | null;
  last_success: string | null;
  next_due: string | null;
  missing_action: string | null;
  denial_cause: string | null;
  error: string | null;
  note: string | null;
}

export interface RegionRow {
  region: string;
  activity: "active" | "quiet" | "empty" | "unknown";
  workload_count: number | null;
  last_change_at: string | null;
}

export interface LedgerRow {
  day: string;
  service: string;
  operation: string;
  calls: number;
  units: number;
  errors: number;
  est_usd: string;
}

/** Human names for the resource types the collectors read. Unlisted types fall back to their key. */
export const AWS_TYPE_LABEL: Record<string, string> = {
  ec2_instance: "EC2 instance",
  ebs_volume: "EBS volume",
  ebs_snapshot: "EBS snapshot",
  ami: "Machine image (AMI)",
  network_interface: "Network interface",
  elastic_ip: "Elastic IP",
  security_group: "Security group",
  network_acl: "Network ACL",
  vpc: "VPC",
  subnet: "Subnet",
  route_table: "Route table",
  internet_gateway: "Internet gateway",
  egress_only_igw: "Egress-only internet gateway",
  nat_gateway: "NAT gateway",
  vpc_endpoint: "VPC endpoint",
  vpc_peering: "VPC peering",
  transit_gateway: "Transit gateway",
  tgw_attachment: "Transit gateway attachment",
  vpn_connection: "VPN connection",
  vpn_gateway: "VPN gateway",
  customer_gateway: "Customer gateway",
  cloudwatch_alarm: "CloudWatch alarm",
  health_event: "AWS Health event",
  load_balancer: "Load balancer",
  target_group: "Target group",
  autoscaling_group: "Auto Scaling group",
  rds_instance: "RDS instance",
  rds_cluster: "RDS cluster",
  lambda_function: "Lambda function",
  s3_bucket: "S3 bucket",
  aws_other: "Other (seen, not modelled)",
};

export type Condition = "healthy" | "degraded" | "broken" | "not_running" | "unknown";
export type EvidenceQuality = "fresh" | "stale" | "never" | "denied" | "failed";

export interface InstanceHealth {
  condition: Condition;
  evidence: EvidenceQuality;
  reasons: string[];
  readAt: string | null;
}

export interface ResourceListRow {
  connection_id: string;
  tenant_id: string;
  tenant_name: string;
  environment_name: string;
  aws_account_id: string;
  region: string;
  type: string;
  resource_id: string;
  name: string | null;
  state: string | null;
  category: string;
  observed_at: string;
  status_at: string | null;
}

export interface ResourceList {
  items: ResourceListRow[];
  total: number;
  facets: {
    types: { key: string; n: number }[];
    regions: { key: string; n: number }[];
    categories: { key: string; n: number }[];
  };
  oldestRead: string | null;
}

export interface ResourceLink {
  direction: "out" | "in";
  relation: string;
  type: string;
  id: string;
  name: string | null;
  known: boolean;
  layer: "configured" | "inferred";
  evidence: { call: string; field: string; detail?: string };
}

export interface MetricSeries {
  metric: "cpu" | "net_in" | "net_out" | "status_failed";
  points: { at: string; value: number }[];
}

export interface ResourceDetail {
  resource: ResourceListRow & {
    arn: string | null;
    tags: Record<string, string>;
    config: Record<string, unknown>;
    status: Record<string, unknown> | null;
    collector: string;
    service: string;
    gone_at: string | null;
    source_time: string | null;
  };
  coverage: { state: CoverageState; last_success: string | null; note: string | null } | null;
  links: ResourceLink[];
  changes: { kind: string; fields: string[]; before: unknown; after: unknown; detected_at: string }[];
  health: InstanceHealth | null;
  metrics: MetricSeries[];
  alarms: { name: string; state: string | null }[];
  /** CloudTrail write calls that name this resource: API calls, not proof of the resulting change. */
  apiCalls: {
    event_time: string;
    event_name: string;
    actor: string | null;
    outcome: "success" | "failed";
    error_code: string | null;
  }[];
}

export interface MonitoringRow {
  connection_id: string;
  tenant_name: string;
  environment_name: string;
  region: string;
  resource_id: string;
  name: string | null;
  instance_type: string | null;
  health: InstanceHealth;
}

export interface MonitoringSummary {
  instances: MonitoringRow[];
  alarms: {
    connection_id: string;
    region: string;
    name: string;
    state: string | null;
    since: string | null;
    reason: string | null;
  }[];
  counts: Record<Condition, number>;
  connections: number;
}

export interface AwsSetupKit {
  baseIdentity: string | null;
  roleArn: string;
  externalId: string;
  trustPolicy: unknown | null;
  permissionsPolicy: unknown;
  cloudFormation: unknown | null;
  note: string | null;
}
