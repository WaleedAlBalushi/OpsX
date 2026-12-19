import { z } from "zod";

// Operations Studio (Phase 3): request schemas and response types shared by the API and the web app.

const AWS_REGION = /^[a-z]{2}(-gov)?-[a-z]+-\d$/;
const ACTION_ID = /^[a-z0-9]+\.[a-z_]+$/;

export const PreviewOperationBody = z.object({
  connectionId: z.uuid(),
  region: z.string().regex(AWS_REGION),
  resourceType: z.string().regex(/^[a-z0-9_]{2,60}$/),
  resourceId: z.string().regex(/^[\w.:/-]{1,255}$/),
  action: z.string().regex(ACTION_ID),
  input: z.record(z.string(), z.unknown()).default({}),
});
export type PreviewOperationBody = z.infer<typeof PreviewOperationBody>;

export const CreateOperationBody = z.object({
  previewId: z.uuid(),
  /** The same key twice returns the first request (a double click never makes two changes). */
  idempotencyKey: z.string().regex(/^[\w-]{8,100}$/),
});

export const DecideOperationBody = z.object({ note: z.string().max(500).optional() });

export const OperationPolicyBody = z.object({
  tenantId: z.uuid(),
  effect: z.enum(["allow", "approve", "deny"]),
  roles: z
    .array(z.enum(["engineer"]))
    .min(1)
    .default(["engineer"]),
  actions: z.array(z.string().regex(ACTION_ID)).max(20).default([]),
  connectionId: z.uuid().nullable().default(null),
  region: z.string().regex(AWS_REGION).nullable().default(null),
  resourceType: z
    .string()
    .regex(/^[a-z0-9_]{2,60}$/)
    .nullable()
    .default(null),
  environment: z.enum(["production", "non_production"]).nullable().default(null),
  note: z.string().min(1).max(300),
});

export const KillSwitchBody = z.object({ paused: z.boolean(), reason: z.string().max(500).optional() });

export const OperatorTiersBody = z.object({ tiers: z.array(z.enum(["routine", "modify"])).max(2) });

export type OperationStatus =
  | "awaiting_approval"
  | "ready"
  | "paused"
  | "executing"
  | "verifying"
  | "succeeded"
  | "failed"
  | "unknown"
  | "rejected"
  | "expired"
  | "cancelled";

export const OPEN_STATUSES: readonly OperationStatus[] = [
  "awaiting_approval",
  "ready",
  "paused",
  "executing",
  "verifying",
];

export interface PlanView {
  changes: { field: string; from: unknown; to: unknown }[];
  warnings: string[];
  cost: string;
}

export interface DecisionView {
  decision: "deny" | "allow" | "approve";
  approvals: 0 | 1 | 2;
  securityAdmin: boolean;
  rule: string | null;
  reason: string;
}

export interface CatalogAction {
  id: string;
  label: string;
  resourceTypes: string[];
  tier: "routine" | "modify";
  risk: "low" | "medium" | "high" | "critical";
  fields: {
    key: string;
    label: string;
    type: string;
    options?: string[];
    required?: boolean;
    placeholder?: string;
    help?: string;
  }[];
  retrySafe: boolean;
}

export interface OperationPreview {
  id: string;
  expiresAt: string;
  action: string;
  label: string;
  target: { connectionId: string; region: string; resourceType: string; resourceId: string; name: string | null };
  live: Record<string, unknown>;
  plan: PlanView;
  risk: CatalogAction["risk"];
  environment: "production" | "non_production";
  environmentReason: string;
  decision: DecisionView;
  /** The Operator role for this tier isn't deployed / enabled on the connection: the request would be refused. */
  operatorMissing: boolean;
}

export interface OperationRow {
  id: string;
  number: number;
  tenant_id: string;
  tenant_name: string;
  connection_id: string;
  environment_name: string;
  region: string;
  resource_type: string;
  resource_id: string;
  resource_name: string | null;
  action: string;
  tier: string;
  risk: string;
  environment: string;
  status: OperationStatus;
  approvals_required: number;
  approvals: number;
  requested_by: string;
  requested_by_name: string;
  created_at: string;
  updated_at: string;
  finished_at: string | null;
  error: string | null;
}

export interface OperationDetail extends OperationRow {
  input: Record<string, unknown>;
  plan: PlanView;
  decision: DecisionView;
  environment_reason: string;
  security_admin_required: boolean;
  before_state: Record<string, unknown> | null;
  after_state: Record<string, unknown> | null;
  result: Record<string, unknown>;
  expires_at: string;
  approved_at: string | null;
  sent_at: string | null;
  decisions: {
    user_id: string;
    name: string;
    decision: "approve" | "reject";
    note: string | null;
    decided_at: string;
  }[];
  steps: { at: string; name: string; detail: string | null }[];
  /** CloudTrail events whose actor session is this operation's (opsx-op-<number>). */
  cloudtrail: { event_time: string; event_name: string; outcome: string; error_code: string | null; region: string }[];
  can: { approve: boolean; cancel: boolean };
}

export interface OperationPolicyRow {
  id: string;
  tenant_id: string;
  tenant_name: string;
  effect: "allow" | "approve" | "deny";
  roles: string[];
  actions: string[];
  connection_id: string | null;
  region: string | null;
  resource_type: string | null;
  environment: "production" | "non_production" | null;
  note: string;
  created_at: string;
}

export interface OperatorCheckRow {
  tier: "routine" | "modify";
  ok: boolean;
  arn: string;
  error: string | null;
}

/** What the customer's administrator deploys so OpsX can make approved changes, and the last check of it. */
export interface OperatorSetup {
  tiers: {
    tier: "routine" | "modify";
    label: string;
    roleName: string;
    roleArn: string;
    enabled: boolean;
    permissionsPolicy: unknown;
  }[];
  cloudFormation: unknown | null;
  demoInstance: unknown;
  check: OperatorCheckRow[] | null;
  checkedAt: string | null;
  note: string | null;
}

export interface KillSwitchState {
  paused: boolean;
  pausedAt: string | null;
  pausedBy: string | null;
  reason: string | null;
}
