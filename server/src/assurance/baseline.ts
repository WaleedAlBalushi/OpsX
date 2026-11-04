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

// --- Reporting levels (how long a source may be silent) ---------------------------------------
// Three timing layers: the source's own rhythm says when it is Late (needs a check); its level, set by how
// sensitive the device is, says when it is Not reporting. The level is suggested from the log type and never lowered
// automatically; when the source's normal pauses would not fit it, a person decides an exception. Engineers change
// any level (reason required).

export const SILENCE_KINDS = [
  "telemetry_index",
  "telemetry_host",
  "telemetry_sourcetype",
] as const;
export const isSilenceKind = (kind: string) =>
  (SILENCE_KINDS as readonly string[]).includes(kind);

export const SENSITIVITY = {
  critical: { label: "Critical", maxMinutes: 10 },
  high: { label: "High", maxMinutes: 30 },
  standard: { label: "Standard", maxMinutes: 120 },
  low: { label: "Low", maxMinutes: 1440 },
  // Kept on screen as "Not watched (customer request)", never hidden and never counted as covered.
  not_watched: { label: "Not watched", maxMinutes: null },
} as const;
export type Sensitivity = keyof typeof SENSITIVITY;
const WATCHED: Sensitivity[] = ["critical", "high", "standard", "low"];
export const isSensitivity = (v: unknown): v is Sensitivity =>
  typeof v === "string" && v in SENSITIVITY;

// Log type → level. The most sensitive match wins; anything else is Standard.
const BY_TYPE: Array<[RegExp, Sensitivity, string]> = [
  [
    /^(pan:|cisco:(asa|ftd|firepower)|fortigate|fgt_|checkpoint|cp_log|juniper|sophos:(utm|xg)|pfsense|netscreen|paloalto|palo_alto|watchguard|sonicwall)/i,
    "critical",
    "firewall",
  ],
  [
    /crowdstrike|sentinelone|carbonblack|^cb:|defender|symantec:ep|trendmicro|mcafee:epo|sysmon/i,
    "critical",
    "endpoint security",
  ],
  [
    /bluecoat|zscaler|squid|websense|forcepoint|proxy/i,
    "critical",
    "web proxy",
  ],
  [/suricata|snort|zeek|^bro[:_]|^stream:/i, "critical", "network detection"],
  [
    /wineventlog|linux_secure|^syslog$|auditd|osquery|o365|ms:aad|azure:aad|okta|duo|vpn|cisco:esa|exchange/i,
    "high",
    "servers, identity, VPN or email",
  ],
  [/aws:config|inventory|:daily|batch|^csv$/i, "low", "batch or daily export"],
];

export function sensitivityForTypes(types: string[]): {
  level: Sensitivity;
  why: string;
} {
  let best: { level: Sensitivity; why: string } | null = null;
  for (const t of types)
    for (const [re, level, what] of BY_TYPE)
      if (
        re.test(t) &&
        (!best || WATCHED.indexOf(level) < WATCHED.indexOf(best.level))
      )
        best = { level, why: `${what} (${t})` };
  return best ?? { level: "standard", why: "other logs" };
}

// The level a source's pauses (with margin) would fit. Discovery (reportingProposal) uses it to name the exception a
// person may approve and to tell an outage from a rhythm; the proposed level itself is never lowered.
export function fitSensitivity(
  start: Sensitivity,
  maxGapSeconds: number | null,
): { level: Sensitivity; lowered: boolean } {
  if (start === "not_watched" || maxGapSeconds === null)
    return { level: start, lowered: false };
  for (const level of WATCHED.slice(WATCHED.indexOf(start)))
    if (SENSITIVITY[level].maxMinutes! * 60 >= maxGapSeconds * 1.5)
      return { level, lowered: level !== start };
  return { level: "low", lowered: start !== "low" };
}

// Late, needs check: twice the source's typical gap (95th percentile), at least 5 min. None when it would not come
// before the level's limit.
export function lateThresholdMinutes(
  typicalGapSeconds: number | null,
  maxMinutes: number | null,
): number | null {
  if (typicalGapSeconds === null || maxMinutes === null) return null;
  const late = Math.max(5, Math.ceil((typicalGapSeconds * 2) / 60));
  return late < maxMinutes ? late : null;
}

// Before 2026-11-03 discovery lowered a level to fit the source's pauses, and Approve all approved that. Such a learned
// level, below what the device's log type asks for and never decided by a person (no manual level, no exception
// decision), is proposed once more at the device's level so a person decides.
export function loweredWithoutDecision(
  approved:
    | { sensitivity: string | null; provenance: string; note: string | null }
    | undefined,
  level: Sensitivity | undefined,
): boolean {
  if (!approved || !level || approved.provenance !== "learned") return false;
  if ((approved.note ?? "").includes("Decision:")) return false;
  const was = WATCHED.indexOf(approved.sensitivity as Sensitivity);
  return (
    was >= 0 && WATCHED.indexOf(level) >= 0 && was > WATCHED.indexOf(level)
  );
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
  // The approved item predates reporting levels: propose a levelled version once, then people own it again.
  upgrade = false,
): Decision {
  const { approved, proposed, lastIgnored } = current;
  if (approved && !BASELINE_KINDS[kind].tracksChanges && !upgrade)
    return { action: "none" };
  if (approved && !upgrade && approved.value === value)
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
