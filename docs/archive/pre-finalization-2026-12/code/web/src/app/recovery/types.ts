import type { Tone } from "../status";
import type { JobRow } from "../pages/RecoveryExport";

// Recovery & Portability: the shapes /api/recovery/workspace and /api/recovery/storage/breakdown return.

export type State = "saving" | "failed" | "gaps" | "checking" | "stale" | "saved" | "scheduled" | "not_saved";
export interface Item {
  serverId: string; key: string; name: string; category: string; size: number | null; custom: boolean; method: string; consistent: boolean; notes: string[]; contains: string[];
  status: { state: State; label: string; why: string }; lastAt: string | null; lastGoodAt: string | null; nextRunAt: string | null; storedBytes: number | null;
  packageId: string | null; missing: Array<{ name: string; detail: string }>; schedules: string[];
  job: { id: string; state: string; progress: Record<string, unknown> | null; error: string | null; at: string } | null;
}
export interface Server { id: string; name: string; group: string; customer: string | null; environment: string | null; os: string | null; arch: string | null; provider: string | null;
  agentVersion: string | null; discoveredAt: string | null; discovery: string; problems: string[]; ready: boolean }
export interface Other { serverId: string; name: string; kind: string; state: "excluded" | "needs_method" | "unknown"; why: string }
export interface Sel { all?: boolean; groups?: string[]; servers?: string[]; targets?: Array<{ serverId: string; key: string }>; exclude?: Array<{ serverId: string; key: string }>; opsx?: boolean }
export interface Schedule { id: string; name: string; selection: Sel; schedule: { kind: string; everyHours?: number; times?: string[]; weekdays?: number[]; monthDays?: number[]; tz: string };
  backupType: string; keepLast: number; includeSecrets: boolean; state: string; nextRunAt: string | null; lastRunAt: string | null; lastState: string | null; covers: number;
  skipped: Array<{ serverName: string; key: string | null; why: string }> }
export interface Workspace {
  setup: { storage: { bucket: string; region: string; tested: boolean; state: string } | null; primaryKey: boolean; breakGlassKey: boolean; ready: boolean };
  categories: Array<{ id: string; label: string }>; groups: Array<{ id: string; label: string }>; servers: Server[]; items: Item[]; other: Other[];
  notConnected: Array<{ id: string; name: string }>; schedules: Schedule[]; storage: { s3Bytes: number; estimatedMonthlyCost: number; unmeasuredRepositories: number };
  activity: JobRow[];
}
export interface Breakdown {
  total: { s3Bytes: number; estimatedMonthlyCost: number; priceGbMonth: number; repositories: number; unmeasured: number; oldestMeasurement: string | null; lastGoodAt: string | null; backups: number };
  owners: Array<{ id: string; label: string; s3Bytes: number; repositories: number; unmeasured: number; backups: number; originalBytes: number; lastGoodAt: string | null; servers: number; estimatedMonthlyCost: number }>;
  repositories: Array<{ id: string; serverId: string | null; server: string; appKey: string; owner: { id: string; label: string }; s3Bytes: number | null; s3Objects: number | null; resticBytes: number | null;
    originalBytes: number | null; backups: number; lastGoodAt: string | null; firstAt: string | null; measuredAt: string | null; measureError: string | null; retired: boolean }>;
  growth: Array<{ day: string; owner: string; bytes: number }>;
  retention: { policies: Array<{ name: string; keepLast: number; state: string }>; olderVersionsDays: number; orphansAfterDays: number };
}

export const TONE: Record<State, Tone> = { saving: "info", failed: "bad", gaps: "warn", checking: "info", stale: "warn", saved: "ok", scheduled: "unk", not_saved: "unk" };
/** The four words the owner asked to tell apart, plus the in-between states. */
export const WORD: Record<State, string> = { saved: "Saved", checking: "Saved, being checked", saving: "Saving", gaps: "Incomplete", failed: "Failed", stale: "Out of date", scheduled: "Missing (scheduled)", not_saved: "Missing" };
export const OPSX = "opsx";
export const good = (s: State) => s === "saved" || s === "checking";
export const attention = (s: State) => s === "failed" || s === "gaps" || s === "stale";
export const money = (n: number) => `$${n < 10 ? n.toFixed(2) : Math.round(n).toLocaleString("en-US")}`;
/** Customers by name, then shared infrastructure, then OpsX's own (internal) last: works for any number of customers. */
export const groupRank = (id: string) => (id.startsWith("customer:") ? 0 : id === "shared" ? 1 : id === "unassigned" ? 2 : 3);
export const byGroup = <T extends { id: string; label: string }>(a: T, b: T) => groupRank(a.id) - groupRank(b.id) || a.label.localeCompare(b.label);
/** What kind of thing an item key names: Splunk, a database, a container project, folders, system settings, OpsX. */
export const kindOfKey = (key: string): string => {
  const p = key.split(":")[0]!;
  return p === "compose" ? "Container project" : p === "container" ? "Container" : p === "dir" ? "Folder" : p === "system" ? "System settings" : p === "opsx" ? "OpsX" : p === "splunk" ? "Splunk" : p === "postgresql" || p === "mysql" || p === "mongodb" ? "Database" : p.charAt(0).toUpperCase() + p.slice(1);
};
