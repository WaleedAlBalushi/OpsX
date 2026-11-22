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
});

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
  | "complete"
  | "partial"
  | "denied"
  | "not_enabled"
  | "not_supported"
  | "failed"
  | "budget_paused"
  | "never";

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

export interface AwsSetupKit {
  baseIdentity: string | null;
  roleArn: string;
  externalId: string;
  trustPolicy: unknown | null;
  permissionsPolicy: unknown;
  cloudFormation: unknown | null;
  note: string | null;
}
