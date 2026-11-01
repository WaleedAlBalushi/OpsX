// Baseline kinds and the rules that turn discovered facts into proposals. Pure — no database.

export type Area = "service" | "telemetry" | "infrastructure";
export type BaselineKind =
  | "ingestion_allowance"
  | "telemetry_index"
  | "telemetry_host"
  | "telemetry_sourcetype"
  | "telemetry_volume"
  | "telemetry_quality"
  | "telemetry_forwarder"
  | "index_retention";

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
    // Subject format: an index name, "index/value" for a host or sourcetype in that index,
    // or a forwarder's host name.
    subject: "index" | "source" | "forwarder";
  }
> = {
  ingestion_allowance: {
    area: "service",
    label: "Daily ingestion allowance",
    unit: "MiB/day",
    evaluated: true,
    tracksChanges: true,
    subject: "index",
  },
  telemetry_index: {
    area: "telemetry",
    label: "Data keeps arriving",
    unit: "min of silence allowed",
    evaluated: true,
    // The threshold is learned from traffic, not configured, so it is proposed once and then owned by people.
    tracksChanges: false,
    subject: "index",
  },
  telemetry_host: {
    area: "telemetry",
    label: "Host keeps sending",
    unit: "min of silence allowed",
    evaluated: true,
    tracksChanges: false,
    subject: "source",
  },
  telemetry_sourcetype: {
    area: "telemetry",
    label: "Sourcetype keeps arriving",
    unit: "min of silence allowed",
    evaluated: true,
    tracksChanges: false,
    subject: "source",
  },
  // Blind spots: data that still arrives, but too little, too late, with the wrong time or badly parsed.
  telemetry_volume: {
    area: "telemetry",
    label: "Volume within normal",
    unit: "% of normal (minimum)",
    evaluated: true,
    tracksChanges: false,
    subject: "index",
  },
  telemetry_quality: {
    area: "telemetry",
    label: "On time and well-formed",
    unit: "min indexing delay allowed",
    evaluated: true,
    tracksChanges: false,
    subject: "index",
  },
  telemetry_forwarder: {
    area: "telemetry",
    label: "Forwarder connected",
    unit: "min without connection allowed",
    evaluated: true,
    tracksChanges: false,
    subject: "forwarder",
  },
  index_retention: {
    area: "service",
    label: "Configured retention",
    unit: "days",
    evaluated: false,
    tracksChanges: true,
    subject: "index",
  },
};

// "index/value": index names cannot contain "/", so the first "/" separates them.
export function splitSource(subject: string): { index: string; value: string } {
  const at = subject.indexOf("/");
  return { index: subject.slice(0, at), value: subject.slice(at + 1) };
}

// The index a check is about (null for a forwarder check, which is about a whole Splunk server).
export function indexOfItem(kind: string, subject: string): string | null {
  const k = BASELINE_KINDS[kind as BaselineKind];
  if (!k || k.subject === "forwarder") return null;
  return k.subject === "source" ? splitSource(subject).index : subject;
}

// Indexing delay allowed: 3× the 95th percentile seen in 24 h, between 5 and 60 min.
export function delayThresholdMinutes(p95Seconds: number | null): number {
  if (p95Seconds === null) return 15;
  return Math.min(60, Math.max(5, Math.ceil((p95Seconds * 3) / 60)));
}

export function isBaselineKind(v: unknown): v is BaselineKind {
  return typeof v === "string" && v in BASELINE_KINDS;
}

// Silence allowed before data counts as stopped: 3× the largest gap seen in 24 h, between 15 min and 24 h.
// No gap means data was seen in a single minute, so only "something every day" can be proposed.
export function silenceThresholdMinutes(maxGapSeconds: number | null): number {
  if (maxGapSeconds === null) return 1440;
  return Math.min(1440, Math.max(15, Math.ceil(maxGapSeconds / 60) * 3));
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
