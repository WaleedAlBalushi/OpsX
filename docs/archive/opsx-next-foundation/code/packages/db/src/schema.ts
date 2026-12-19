import { bigint, boolean, integer, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

// Typed view of migrations/*.sql for queries. The SQL files are the source of truth (RLS, triggers and
// functions live there); a schema test compares the two.

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

export const organizations = pgTable("organizations", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const tenants = pgTable("tenants", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull(),
  slug: text("slug").notNull(),
  name: text("name").notNull(),
  status: text("status", { enum: ["active", "suspended"] })
    .notNull()
    .default("active"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull(),
  email: text("email").notNull(),
  name: text("name").notNull(),
  passwordHash: text("password_hash").notNull(),
  mustChangePassword: boolean("must_change_password").notNull().default(false),
  totpSecretSealed: text("totp_secret_sealed"),
  totpEnrolledAt: ts("totp_enrolled_at"),
  totpLastStep: bigint("totp_last_step", { mode: "number" }).notNull().default(0),
  status: text("status", { enum: ["active", "disabled"] })
    .notNull()
    .default("active"),
  failedLogins: integer("failed_logins").notNull().default(0),
  lockedUntil: ts("locked_until"),
  lastLoginAt: ts("last_login_at"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const roleBindings = pgTable("role_bindings", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull(),
  userId: uuid("user_id").notNull(),
  role: text("role", {
    enum: ["viewer", "engineer", "approver", "security_admin", "tenant_admin", "platform_admin"],
  }).notNull(),
  tenantId: uuid("tenant_id"),
  createdBy: uuid("created_by"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const sessions = pgTable("sessions", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull(),
  userId: uuid("user_id").notNull(),
  tokenHash: text("token_hash").notNull(),
  mfaPassed: boolean("mfa_passed").notNull().default(false),
  createdAt: ts("created_at").notNull().defaultNow(),
  lastSeenAt: ts("last_seen_at").notNull().defaultNow(),
  expiresAt: ts("expires_at").notNull(),
  ip: text("ip"),
  userAgent: text("user_agent"),
});

export const environments = pgTable("environments", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull(),
  tenantId: uuid("tenant_id").notNull(),
  name: text("name").notNull(),
  kind: text("kind", { enum: ["aws_account", "azure_subscription", "onprem_site", "shared_platform"] }).notNull(),
  classification: text("classification", { enum: ["production", "non_production", "lab"] }).notNull(),
  externalRef: text("external_ref"),
  createdBy: uuid("created_by"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const chainHeads = pgTable("chain_heads", {
  orgId: uuid("org_id").notNull(),
  tenantId: uuid("tenant_id"),
  seq: bigint("seq", { mode: "number" }).notNull().default(0),
  head: text("head"),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export const activityEvents = pgTable("activity_events", {
  id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  orgId: uuid("org_id").notNull(),
  tenantId: uuid("tenant_id"),
  seq: bigint("seq", { mode: "number" }).notNull(),
  occurredAt: ts("occurred_at").notNull(),
  actorType: text("actor_type", { enum: ["user", "system", "workflow"] }).notNull(),
  actorId: uuid("actor_id"),
  actorLabel: text("actor_label").notNull(),
  action: text("action").notNull(),
  targetType: text("target_type"),
  targetId: text("target_id"),
  outcome: text("outcome", { enum: ["succeeded", "failed", "denied"] }).notNull(),
  detail: jsonb("detail").$type<Record<string, unknown>>().notNull(),
  prevHash: text("prev_hash"),
  hash: text("hash").notNull(),
});

export const verificationRuns = pgTable("verification_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull(),
  workflowId: text("workflow_id").notNull(),
  status: text("status", { enum: ["running", "completed", "failed"] })
    .notNull()
    .default("running"),
  requestedBy: uuid("requested_by"),
  startedAt: ts("started_at").notNull().defaultNow(),
  finishedAt: ts("finished_at"),
  chains: integer("chains").notNull().default(0),
  eventsChecked: bigint("events_checked", { mode: "number" }).notNull().default(0),
  brokenChains: integer("broken_chains").notNull().default(0),
  result: jsonb("result").$type<unknown[]>().notNull(),
});

export const workerHeartbeats = pgTable("worker_heartbeats", {
  workerId: text("worker_id").primaryKey(),
  taskQueue: text("task_queue").notNull(),
  version: text("version").notNull(),
  lastBeat: ts("last_beat").notNull().defaultNow(),
});

/** Tables that hold org or tenant data: each must have RLS enabled and forced (checked by a test). */
export const TENANCY_TABLES = [
  "organizations",
  "tenants",
  "users",
  "role_bindings",
  "sessions",
  "environments",
  "chain_heads",
  "activity_events",
  "verification_runs",
  "aws_connections",
  "aws_resources",
  "aws_resource_links",
  "aws_resource_changes",
  "aws_coverage",
  "aws_regions",
  "api_call_ledger",
  "aws_metrics",
  "aws_cloudtrail_events",
  "aws_trail_cursor",
  "aws_cost_points",
  "aws_billing_data",
  "operation_policies",
  "operation_previews",
  "operations",
  "operation_approvals",
  "operation_steps",
  "resource_locks",
  "signing_keys",
  "backup_destinations",
  "workloads",
  "recovery_points",
  "backup_copies",
] as const;

/** Tables with no org or tenant data, deliberately without RLS. */
export const PLATFORM_TABLES = ["schema_migrations", "worker_heartbeats"] as const;
