import { z } from "zod";
import { ROLES } from "./roles";

// Request bodies (validated in the API, reused by the web forms) and response shapes.

const email = z
  .email()
  .max(254)
  .transform((s) => s.toLowerCase());
const name = z.string().trim().min(1).max(120);
const password = z.string().min(12, "Password must be at least 12 characters.").max(200);
const code = z.string().regex(/^\d{6}$/, "Enter the 6-digit code.");

export const SetupBody = z.object({
  setupToken: z.string().min(16).max(200),
  organization: name,
  name,
  email,
  password,
});
export const LoginBody = z.object({ email, password: z.string().min(1).max(200) });
export const CodeBody = z.object({ code });
export const PasswordChangeBody = z.object({ current: z.string().min(1).max(200), next: password });

export const TENANT_SLUG = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;
export const CreateTenantBody = z.object({
  name,
  slug: z.string().regex(TENANT_SLUG, "Lower-case letters, digits and dashes (2–40)."),
});
export const UpdateTenantBody = z.object({ name: name.optional(), status: z.enum(["active", "suspended"]).optional() });

export const ENVIRONMENT_KINDS = ["aws_account", "azure_subscription", "onprem_site", "shared_platform"] as const;
export const ENVIRONMENT_KIND_LABEL: Record<(typeof ENVIRONMENT_KINDS)[number], string> = {
  aws_account: "AWS account",
  azure_subscription: "Azure subscription",
  onprem_site: "On-premises site",
  shared_platform: "Shared platform",
};
export const CLASSIFICATIONS = ["production", "non_production", "lab"] as const;
export const CreateEnvironmentBody = z.object({
  tenantId: z.uuid(),
  name,
  kind: z.enum(ENVIRONMENT_KINDS),
  classification: z.enum(CLASSIFICATIONS),
  externalRef: z.string().trim().max(200).optional(),
});

export const CreateUserBody = z.object({ name, email });
export const CreateBindingBody = z.object({
  userId: z.uuid(),
  role: z.enum(ROLES),
  tenantId: z.uuid().nullable(),
});

export type SetupBody = z.infer<typeof SetupBody>;
export type LoginBody = z.infer<typeof LoginBody>;
export type CreateTenantBody = z.infer<typeof CreateTenantBody>;
export type CreateEnvironmentBody = z.infer<typeof CreateEnvironmentBody>;
export type CreateUserBody = z.infer<typeof CreateUserBody>;
export type CreateBindingBody = z.infer<typeof CreateBindingBody>;
export type EnvironmentKind = (typeof ENVIRONMENT_KINDS)[number];
export type Classification = (typeof CLASSIFICATIONS)[number];

/** Where the user is in the sign-in flow. Only "full" reaches the product. */
export type Stage = "password_change" | "mfa_enroll" | "mfa_verify" | "full";

export interface Me {
  user: { id: string; name: string; email: string };
  organization: { id: string; name: string };
  stage: Stage;
  bindings: { role: (typeof ROLES)[number]; tenantId: string | null }[];
  tenants: { id: string; name: string; slug: string }[];
}

export interface TenantRow {
  id: string;
  name: string;
  slug: string;
  status: "active" | "suspended";
  created_at: string;
  environments: number;
}

export interface EnvironmentRow {
  id: string;
  tenant_id: string;
  tenant_name: string;
  name: string;
  kind: EnvironmentKind;
  classification: Classification;
  external_ref: string | null;
  connected: boolean;
  created_at: string;
}

export interface ActivityRow {
  id: string;
  seq: string;
  occurred_at: string;
  tenant_id: string | null;
  tenant_name: string | null;
  actor_type: "user" | "system" | "workflow";
  actor_label: string;
  action: string;
  target_type: string | null;
  target_id: string | null;
  outcome: "succeeded" | "failed" | "denied";
  detail: Record<string, unknown>;
}

export interface ChainStatus {
  chain: string;
  tenant_id: string | null;
  tenant_name: string | null;
  events: number;
  ok: boolean;
  bad_event: string | null;
  checked_at: string;
}

export interface VerificationRun {
  id: string;
  workflow_id: string;
  status: "running" | "completed" | "failed";
  requested_by: string | null;
  started_at: string;
  finished_at: string | null;
  chains: number;
  events_checked: number;
  broken_chains: number;
  /** Broken chains found, plus an `error` entry when the run itself failed. */
  result: { tenantId?: string | null; badEventId?: string | null; checked?: number; error?: string }[];
}

export interface HealthReport {
  status: "ok" | "degraded";
  checks: { name: string; ok: boolean; detail: string }[];
  version: string;
}

/** RFC 9457 problem details with an OpsX failure kind and a plain fix. */
export interface Problem {
  status: number;
  title: string;
  kind:
    "invalid" | "unauthorized" | "forbidden" | "not_found" | "conflict" | "rate_limited" | "unavailable" | "internal";
  detail?: string;
  stage?: Stage;
  issues?: { path: string; message: string }[];
}
