import type { Condition } from "./checks";
// Monitoring states: the one place that says what state a monitored thing is in. Pure, tested.
// Discovery alone never makes something expected: a person decides. Unknown is never counted as healthy.

export const STALE_MINUTES = 15;

export type MonitoringState =
  | "undecided" // Discovered, nobody decided whether to monitor it.
  | "proposed" // Proposed by OpsX, waiting for approval.
  | "no_check" // Approved, but no working check result.
  | "not_reporting" // Configured, and not reporting correctly.
  | "cannot_evaluate" // Evidence is missing, stale or unavailable.
  | "reporting"; // Reporting correctly with fresh evidence.

export const STATE_ORDER: MonitoringState[] = [
  "not_reporting",
  "cannot_evaluate",
  "no_check",
  "proposed",
  "undecided",
  "reporting",
];

export function monitoringState(
  item: {
    status: string;
    condition: string | null;
    evaluatedAt: Date | string | null;
  },
  now = new Date(),
): MonitoringState {
  if (item.status === "proposed") return "proposed";
  if (!item.condition || !item.evaluatedAt) return "no_check";
  const age = now.getTime() - new Date(item.evaluatedAt).getTime();
  if (age > STALE_MINUTES * 60_000 || item.condition === "unknown") return "cannot_evaluate";
  return item.condition === "healthy" ? "reporting" : "not_reporting";
}

// --- Server resources (ported from main assurance/console.controller.ts, 0d33fee) ---

const DISK_FLOOR_MB = 5120 * 1.2; // Splunk's default minimum free space, plus 20%.

export interface Host {
  cpuPercent?: number | null;
  memUsedMb?: number | null;
  memTotalMb?: number | null;
  partitions?: Array<{ mount: string; availableMb?: number | null; capacityMb?: number | null }>;
}

// The numbers an environment card shows: the busiest host's CPU and memory, and its fullest partition.
export function resourcesOf(hosts: Host[] | null) {
  if (!hosts?.length) return null;
  const pct = (a?: number | null, b?: number | null) => (a != null && b ? Math.round((a / b) * 1000) / 10 : null);
  const parts = hosts.flatMap((h) =>
    (h.partitions ?? []).map((p) => ({
      mount: p.mount,
      freeMb: p.availableMb ?? null,
      usedPercent: pct(
        p.capacityMb != null && p.availableMb != null ? p.capacityMb - p.availableMb : null,
        p.capacityMb,
      ),
    })),
  );
  const fullest = [...parts].sort((a, b) => (b.usedPercent ?? -1) - (a.usedPercent ?? -1))[0] ?? null;
  const cpu = hosts.map((h) => h.cpuPercent).filter((v): v is number => v != null);
  const mem = hosts.map((h) => pct(h.memUsedMb, h.memTotalMb)).filter((v): v is number => v != null);
  return {
    cpuPercent: cpu.length ? Math.max(...cpu) : null,
    memPercent: mem.length ? Math.max(...mem) : null,
    disk: fullest,
  };
}

// Server resources as Splunk records them. Unknown without a fresh reading, never Healthy.
export function infrastructureCondition(
  hosts: Host[] | null | undefined,
  fresh: boolean,
): { condition: Condition; note: string } {
  if (!fresh || !hosts?.length) return { condition: "unknown", note: "No fresh server reading" };
  const problems: string[] = [];
  let worst: Condition = "healthy";
  for (const h of hosts) {
    const mem = h.memUsedMb && h.memTotalMb ? (h.memUsedMb / h.memTotalMb) * 100 : null;
    if ((h.cpuPercent ?? 0) >= 90) {
      problems.push(`CPU ${Math.round(h.cpuPercent ?? 0)}%`);
      worst = worst === "broken" ? worst : "degraded";
    }
    if ((mem ?? 0) >= 90) {
      problems.push(`Memory ${Math.round(mem ?? 0)}%`);
      worst = worst === "broken" ? worst : "degraded";
    }
    for (const d of h.partitions ?? [])
      if (d.availableMb != null && d.availableMb < DISK_FLOOR_MB) {
        problems.push(`Disk ${d.mount} low`);
        worst = "broken";
      }
  }
  return {
    condition: worst,
    note: problems.join(" · ") || "CPU, memory and disk within limits",
  };
}
