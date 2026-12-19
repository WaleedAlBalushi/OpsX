import { z } from "zod";

// Backup & Recovery (Phase 4): request schemas and response types. Backed up, integrity-checked, restore-tested and
// verified are separate facts in every type below.

export const CreateDestinationBody = z.discriminatedUnion("kind", [
  z.object({
    tenantId: z.uuid(),
    name: z.string().min(1).max(80),
    kind: z.literal("folder"),
    folder: z.string().regex(/^[A-Za-z0-9._-]{1,80}$/, "One folder name: letters, digits, . _ -"),
  }),
  z.object({
    tenantId: z.uuid(),
    name: z.string().min(1).max(80),
    kind: z.literal("s3"),
    bucket: z.string().regex(/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/, "An S3 bucket name"),
    prefix: z
      .string()
      .regex(/^[\w./-]{0,200}$/)
      .default(""),
    region: z.string().regex(/^[a-z]{2}(-gov)?-[a-z]+-\d$/),
  }),
]);

export const CreateWorkloadBody = z.object({
  tenantId: z.uuid(),
  connectionId: z.uuid().nullable().default(null),
  region: z
    .string()
    .regex(/^[a-z]{2}(-gov)?-[a-z]+-\d$/)
    .nullable()
    .default(null),
  resourceId: z
    .string()
    .regex(/^[\w.:/-]{1,255}$/)
    .nullable()
    .default(null),
  name: z.string().min(1).max(120),
  adapter: z.enum(["files", "splunk-enterprise"]),
  paths: z
    .array(z.string().regex(/^\/[\w.@:+/-]{0,500}$/, "Absolute paths only"))
    .max(50)
    .default([]),
});

export const CopyBody = z.object({ destinationId: z.uuid() });

export interface IntegrityProblem {
  path: string | null;
  object: string | null;
  issue: "signature" | "missing" | "changed" | "corrupted" | "file_changed";
  detail: string;
}
export interface IntegrityReport {
  ok: boolean;
  checkedChunks: number;
  checkedBytes: number;
  problems: IntegrityProblem[];
  store: string;
  depth: "full" | "stored";
}

export interface RecoveryPointRow {
  id: string;
  tenant_id: string;
  tenant_name: string;
  workload_id: string | null;
  workload_name: string | null;
  label: string;
  status: "running" | "complete" | "incomplete" | "failed";
  provenance: "real" | "lab" | "fixture";
  store: string;
  files: number | null;
  bytes: string | null;
  error: string | null;
  created_by: string;
  created_at: string;
  completed_at: string | null;
  integrity_at: string | null;
  integrity_ok: boolean | null;
  restore_tested_at: string | null;
  verified_at: string | null;
  copies_verified: number;
}

export interface RecoveryPointDetail extends RecoveryPointRow {
  application: { adapter: string; version: string | null; role: string | null } | null;
  source: { kind: string; ref: string; host: string | null } | null;
  consistency: { method: string; capturedAt: string } | null;
  signature: { kid: string; alg: string } | null;
  inventory: { path: string; kind: string; bytes: number; sha256: string; chunks: number }[];
  integrity: IntegrityReport | null;
  copies: CopyRow[];
}

export interface DestinationView {
  id: string;
  tenant_id: string;
  tenant_name: string;
  name: string;
  kind: "folder" | "s3";
  config: { folder?: string; bucket?: string; prefix?: string; region?: string };
  created_at: string;
}

export interface WorkloadView {
  id: string;
  tenant_id: string;
  tenant_name: string;
  name: string;
  adapter: "files" | "splunk-enterprise";
  connection_id: string | null;
  region: string | null;
  resource_id: string | null;
  paths: string[];
  last_backup_at: string | null;
}

export interface CopyRow {
  id: string;
  recovery_point_id: string;
  destination_id: string;
  destination_name: string;
  status: "copying" | "verified" | "failed";
  error: string | null;
  created_at: string;
  finished_at: string | null;
}

export interface BackupOverview {
  recoveryPoints: RecoveryPointRow[];
  destinations: DestinationView[];
  workloads: WorkloadView[];
}
