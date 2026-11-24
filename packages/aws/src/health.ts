import type { StatusRow } from "./reads";

// EC2 instance health (Phase 2b). Two separate answers, as everywhere in OpsX:
//   condition: healthy · degraded · broken · not_running · unknown   (is it OK?)
//   evidence:  fresh · stale · never · denied · failed               (can we trust the answer?)
// Without fresh evidence the condition is unknown, never healthy. Every non-healthy answer carries its reasons.

export type Condition = "healthy" | "degraded" | "broken" | "not_running" | "unknown";
export type Evidence = "fresh" | "stale" | "never" | "denied" | "failed";

export const FRESH_MINUTES = 15;

export interface HealthInput {
  /** EC2 state from discovery (DescribeInstances). */
  state: string | null;
  /** Last status-check read for this instance (aws_resources.status). */
  status: Partial<StatusRow> | null;
  statusAt: Date | null;
  /** Coverage of the status-check read in the instance's Region. */
  coverage: { state: string; lastSuccess: Date | null } | null;
  /** CloudWatch alarms linked to this instance ("monitors" links). */
  alarms: { name: string; state: string | null }[];
  now: number;
}

export interface Health {
  condition: Condition;
  evidence: Evidence;
  reasons: string[];
  readAt: string | null;
}

const NOT_RUNNING = new Set(["stopped", "stopping", "shutting-down", "terminated"]);

export function evidenceOf(i: Pick<HealthInput, "statusAt" | "coverage" | "now">): Evidence {
  if (i.coverage?.state === "denied") return "denied";
  if (!i.statusAt) return i.coverage?.state === "failed" ? "failed" : "never";
  if (i.now - i.statusAt.getTime() > FRESH_MINUTES * 60_000) return i.coverage?.state === "failed" ? "failed" : "stale";
  return "fresh";
}

export function instanceHealth(i: HealthInput): Health {
  const evidence = evidenceOf(i);
  const readAt = i.statusAt?.toISOString() ?? null;
  if (evidence !== "fresh") {
    const why: Record<Exclude<Evidence, "fresh">, string> = {
      never: "Status checks haven't been read yet.",
      stale: `The last status-check read is older than ${FRESH_MINUTES} minutes.`,
      denied: "AWS denied the status-check read (ec2:DescribeInstanceStatus): health can't be known.",
      failed: "The status-check read is failing: health can't be known.",
    };
    return { condition: "unknown", evidence, reasons: [why[evidence]], readAt };
  }

  const state = i.status?.state ?? i.state;
  if (state && NOT_RUNNING.has(state))
    return { condition: "not_running", evidence, reasons: [`AWS reports the instance as ${state}.`], readAt };
  if (state === "pending") return { condition: "unknown", evidence, reasons: ["The instance is starting."], readAt };

  const reasons: string[] = [];
  let condition: Condition = "healthy";
  const checks = [
    ["System status check", i.status?.systemStatus],
    ["Instance status check", i.status?.instanceStatus],
    ["Attached EBS status check", i.status?.ebsStatus],
  ] as const;
  for (const [label, value] of checks) {
    if (value === "impaired") {
      condition = "broken";
      reasons.push(`${label} is impaired.`);
    }
  }
  if (
    condition !== "broken" &&
    checks.slice(0, 2).some(([, v]) => v === "insufficient-data" || v === "initializing" || v == null)
  ) {
    return {
      condition: "unknown",
      evidence,
      reasons: ["AWS hasn't finished its status checks for this instance yet."],
      readAt,
    };
  }
  for (const f of i.status?.failing ?? []) if (!reasons.some((r) => r.includes(f))) reasons.push(`Failing: ${f}.`);
  for (const e of i.status?.events ?? []) {
    if (condition === "healthy") condition = "degraded";
    reasons.push(
      `AWS scheduled event ${e.code ?? "event"}${e.notBefore ? ` from ${e.notBefore}` : ""}${e.description ? `: ${e.description}` : ""}.`,
    );
  }
  for (const a of i.alarms) {
    if (a.state === "ALARM") {
      if (condition === "healthy") condition = "degraded";
      reasons.push(`CloudWatch alarm “${a.name}” is in ALARM.`);
    }
  }
  if (condition === "healthy") reasons.push("Running; system and instance status checks pass.");
  return { condition, evidence, reasons, readAt };
}
