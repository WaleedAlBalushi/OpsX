// Baseline kinds and the rules that turn discovered facts into proposals. Pure — no database.

export type Area = "service" | "telemetry" | "infrastructure";
export type BaselineKind =
  "ingestion_allowance" | "telemetry_index" | "index_retention";

export const BASELINE_KINDS: Record<
  BaselineKind,
  {
    area: Area;
    label: string;
    unit: string;
    // Checked against evidence on a schedule (otherwise only change detection).
    evaluated: boolean;
    // A later discovery that finds a different value proposes a change.
    tracksChanges: boolean;
  }
> = {
  ingestion_allowance: {
    area: "service",
    label: "Daily ingestion allowance",
    unit: "MiB/day (UTC)",
    evaluated: true,
    tracksChanges: true,
  },
  telemetry_index: {
    area: "telemetry",
    label: "Data keeps arriving",
    unit: "min of silence allowed",
    evaluated: true,
    // The threshold is learned from traffic, not configured, so it is proposed once and then owned by people.
    tracksChanges: false,
  },
  index_retention: {
    area: "service",
    label: "Configured retention",
    unit: "days",
    evaluated: false,
    tracksChanges: true,
  },
};

export function isBaselineKind(v: unknown): v is BaselineKind {
  return typeof v === "string" && v in BASELINE_KINDS;
}

// Silence allowed before data counts as stopped: 3× the largest gap seen in 24 h, never under 15 min.
export function silenceThresholdMinutes(maxGapSeconds: number | null): number {
  const gapMinutes = Math.ceil((maxGapSeconds ?? 60) / 60);
  return Math.max(15, gapMinutes * 3);
}

export type Decision =
  | { action: "none" }
  | { action: "create"; version: number; isChange: boolean }
  | { action: "update"; id: string }
  | { action: "withdraw"; id: string };

// What to do with a newly discovered value, given the current approved / proposed / last ignored item.
export function decide(
  kind: BaselineKind,
  value: number,
  current: {
    approved?: { value: number; version: number };
    proposed?: { id: string; value: number };
    lastIgnored?: { value: number };
  },
): Decision {
  const { approved, proposed, lastIgnored } = current;
  if (approved && !BASELINE_KINDS[kind].tracksChanges)
    return { action: "none" };
  if (approved && approved.value === value)
    return proposed
      ? { action: "withdraw", id: proposed.id }
      : { action: "none" };
  if (proposed)
    return proposed.value === value
      ? { action: "none" }
      : { action: "update", id: proposed.id };
  if (lastIgnored && lastIgnored.value === value) return { action: "none" };
  return {
    action: "create",
    version: (approved?.version ?? 0) + 1,
    isChange: !!approved,
  };
}
