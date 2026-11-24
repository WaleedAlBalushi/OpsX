// Baseline kinds and the rules that turn discovered facts into proposals. Pure — no database.

export type Area = "service" | "telemetry" | "infrastructure";
export type BaselineKind =
  | "ingestion_allowance"
  | "telemetry_index"
  | "telemetry_host"
  | "telemetry_sourcetype"
  | "telemetry_logtype"
  | "telemetry_volume"
  | "telemetry_quality"
  | "telemetry_forwarder"
  | "scheduled_search"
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
    // a forwarder's host name, or "app/name" for a scheduled search.
    subject: "index" | "source" | "forwarder" | "search";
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
  // One host + log type (subject "index/host|sourcetype"): a host can keep reporting while an expected log type
  // (traffic, threat) has stopped. Proposed only for log types with a reliable pattern (steady or regular).
  telemetry_logtype: {
    area: "telemetry",
    label: "Expected log type",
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
  // R2: a scheduled saved search runs on time and without errors. Execution only — never proof that the detection
  // inside it is correct. The value is how often it must run (minutes, from its cron schedule).
  scheduled_search: {
    area: "service",
    label: "Scheduled search runs",
    unit: "min between runs",
    evaluated: true,
    // A changed schedule is proposed as a change; the approved interval stays until a person decides.
    tracksChanges: true,
    subject: "search",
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
  if (!k || k.subject === "forwarder" || k.subject === "search") return null;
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
  "telemetry_logtype",
] as const;
export const isSilenceKind = (kind: string) => (SILENCE_KINDS as readonly string[]).includes(kind);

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
export const isSensitivity = (v: unknown): v is Sensitivity => typeof v === "string" && v in SENSITIVITY;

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
  [/bluecoat|zscaler|squid|websense|forcepoint|proxy/i, "critical", "web proxy"],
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
      if (re.test(t) && (!best || WATCHED.indexOf(level) < WATCHED.indexOf(best.level)))
        best = { level, why: `${what} (${t})` };
  return best ?? { level: "standard", why: "other logs" };
}

// The level a source's pauses (with margin) would fit. Discovery (reportingProposal) uses it to name the exception a
// person may approve and to tell an outage from a rhythm; the proposed level itself is never lowered.
export function fitSensitivity(
  start: Sensitivity,
  maxGapSeconds: number | null,
): { level: Sensitivity; lowered: boolean } {
  if (start === "not_watched" || maxGapSeconds === null) return { level: start, lowered: false };
  for (const level of WATCHED.slice(WATCHED.indexOf(start)))
    if (SENSITIVITY[level].maxMinutes! * 60 >= maxGapSeconds * 1.5) return { level, lowered: level !== start };
  return { level: "low", lowered: start !== "low" };
}

// Late, needs check: twice the source's typical gap (95th percentile), at least 5 min. None when it would not come
// before the level's limit.
export function lateThresholdMinutes(typicalGapSeconds: number | null, maxMinutes: number | null): number | null {
  if (typicalGapSeconds === null || maxMinutes === null) return null;
  const late = Math.max(5, Math.ceil((typicalGapSeconds * 2) / 60));
  return late < maxMinutes ? late : null;
}

// Before 2026-11-03 discovery lowered a level to fit the source's pauses, and Approve all approved that. Such a learned
// level, below what the device's log type asks for and never decided by a person (no manual level, no exception
// decision), is proposed once more at the device's level so a person decides.
export function loweredWithoutDecision(
  approved: { sensitivity: string | null; provenance: string; note: string | null } | undefined,
  level: Sensitivity | undefined,
): boolean {
  if (!approved || !level || approved.provenance !== "learned") return false;
  if ((approved.note ?? "").includes("Decision:")) return false;
  const was = WATCHED.indexOf(approved.sensitivity as Sensitivity);
  return was >= 0 && WATCHED.indexOf(level) >= 0 && was > WATCHED.indexOf(level);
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
  if (approved && !BASELINE_KINDS[kind].tracksChanges && !upgrade) return { action: "none" };
  if (approved && !upgrade && approved.value === value)
    return proposed ? { action: "withdraw", id: proposed.id } : { action: "none" };
  if (proposed) return proposed.value === value ? { action: "none" } : { action: "update", id: proposed.id };
  if (lastIgnored && lastIgnored.value === value) return { action: "none" };
  return {
    action: "create",
    version: (approved?.version ?? 0) + 1,
    isChange: !!approved,
  };
}

// --- Expected log types (host + sourcetype) ------------------------------------------------------
// A host can keep reporting while one of its log types has stopped (traffic and threat logs gone, system logs still
// arriving). Discovery learns each pair's pattern from 14 days of hourly counts; only a reliable pattern gets an
// absence limit, and only a person approves it. Event-driven log types (threat events, failed logins) are never
// judged by silence: no threats for days is not a failure.

// "index/host|sourcetype". Host and sourcetype values with "|" are not watched as pairs.
export function logtypeSubject(index: string, host: string, sourcetype: string) {
  return `${index}/${host}|${sourcetype}`;
}
export function splitLogtype(subject: string): {
  index: string;
  host: string;
  sourcetype: string;
} {
  const { index, value } = splitSource(subject);
  const bar = value.indexOf("|");
  return bar === -1
    ? { index, host: value, sourcetype: "" }
    : { index, host: value.slice(0, bar), sourcetype: value.slice(bar + 1) };
}

export type LogRole = "security" | "health";
// Health logs say the device is alive (system, status, heartbeat, metrics); everything else is treated as security
// data until a person says otherwise.
const HEALTH_TYPE =
  /system|heartbeat|status|health|:hc$|stats|metrics|perfmon|:config|inventory|:usage|^splunkd|_internal|wineventlog:application/i;
export function roleForType(sourcetype: string): LogRole {
  return HEALTH_TYPE.test(sourcetype) && !/security|secure|auth/i.test(sourcetype) ? "health" : "security";
}

export type LogPattern = "steady" | "regular" | "mostly_steady" | "event_driven" | "learning";
export interface PairHistory {
  // Hourly buckets from the pair's first to its last hour with events (at most 14 days).
  hoursObserved: number;
  activeHours: number;
  daysObserved: number;
  activeDays: number;
  // Gaps between hours with events, in seconds (3600 = consecutive hours).
  maxGapSeconds: number | null;
  // The median gap: for a real batch most gaps are the same length; random events have short and long gaps mixed.
  medianGapSeconds: number | null;
  gaps: number;
}
export const LEARN_DAYS = 7;
const MOSTLY_STEADY_MAX_MINUTES = 96 * 60;

// What a pair's 14 days of history allow OpsX to propose.
// steady: events in at least 95% of hours → watched like any source (level limit, Late from its own rhythm).
// regular: a batch that repeats — events on at least 85% of days, a median gap of at least 2 h and the longest gap
//   no more than 1.5 × the median (+1 h for hourly counts). Random events (threats, failed logins) mix short and long
//   gaps and fail this test. Not reporting after 1.5 × the longest gap plus one hour, at most 24 h.
// mostly_steady: events in at least 30% of hours and on at least 70% of days, with pauses of its own (quiet nights,
//   weekends, a small source). Customers differ, so its limit comes from its own longest pause: that pause
//   plus a quarter of it (at least 1 h), at most 96 h. Stored as a regular item: a limit from the source's rhythm.
// event_driven: anything else → never an absence limit; silence proves nothing.
// learning: fewer than 7 days seen → no proposal yet (Unknown, not a guess).
export function classifyPair(h: PairHistory): {
  pattern: LogPattern;
  limitMinutes: number | null;
  lateMinutes: number | null;
  why: string;
} {
  const pct = (a: number, b: number) => Math.round((a / Math.max(1, b)) * 100);
  if (h.hoursObserved < LEARN_DAYS * 24)
    return {
      pattern: "learning",
      limitMinutes: null,
      lateMinutes: null,
      why: `seen for ${Math.floor(h.hoursObserved / 24)} of the ${LEARN_DAYS} days needed`,
    };
  if (h.activeHours >= 0.95 * h.hoursObserved)
    return {
      pattern: "steady",
      limitMinutes: null,
      lateMinutes: null,
      why: `events in ${pct(h.activeHours, h.hoursObserved)}% of hours over ${h.daysObserved} days`,
    };
  const median = h.medianGapSeconds;
  const max = h.maxGapSeconds;
  if (
    median !== null &&
    max !== null &&
    h.gaps >= 3 &&
    median >= 2 * 3600 &&
    max <= 1.5 * median + 3600 &&
    h.activeDays >= Math.ceil(0.85 * h.daysObserved)
  ) {
    const limit = Math.ceil((1.5 * max + 3600) / 3600) * 60;
    if (limit <= 1440) {
      const late = Math.ceil((max + 3600) / 60);
      return {
        pattern: "regular",
        limitMinutes: limit,
        lateMinutes: late < limit ? late : null,
        why: `a batch about every ${Math.round(median / 3600)} h on ${h.activeDays} of ${h.daysObserved} days`,
      };
    }
  }
  if (max !== null && h.activeHours >= 0.3 * h.hoursObserved && h.activeDays >= Math.ceil(0.7 * h.daysObserved)) {
    const limit = Math.ceil((max + Math.max(3600, 0.25 * max)) / 3600) * 60;
    if (limit <= MOSTLY_STEADY_MAX_MINUTES)
      return {
        pattern: "mostly_steady",
        limitMinutes: limit,
        lateMinutes: null,
        why: `events in ${pct(h.activeHours, h.hoursObserved)}% of hours on ${h.activeDays} of ${h.daysObserved} days, longest pause ${Math.round(max / 3600)} h`,
      };
  }
  return {
    pattern: "event_driven",
    limitMinutes: null,
    lateMinutes: null,
    why: `events in ${pct(h.activeHours, h.hoursObserved)}% of hours, on ${h.activeDays} of ${h.daysObserved} days, with gaps of uneven length`,
  };
}

// --- Scheduled searches (R2) ------------------------------------------------------------------------
// Late: the run started more than 5 min after its scheduled time, or more than half its interval for searches that
// run more often than every 10 min (agreed 2026-11-04). In seconds.
export function searchLateSeconds(intervalMinutes: number): number {
  return intervalMinutes < 10 ? Math.max(30, intervalMinutes * 30) : 300;
}

// --- Reporting proposal (ported from main assurance/discovery.ts, 0d33fee) ---

const gapText = (s: number | null) =>
  s === null ? "unknown" : s < 60 ? `${Math.round(s)} s` : `${Math.ceil(s / 60)} min`;

export function reportingProposal(input: {
  types: string[];
  maxGapSeconds: number | null;
  pauseSeconds?: number | null;
  gaps?: number | null;
  typicalGapSeconds: number | null;
}): {
  sensitivity: Sensitivity;
  value: number;
  lateMinutes: number | null;
  exceptionLevel: Sensitivity | null;
  note: string;
} {
  const suggested = sensitivityForTypes(input.types);
  const label = SENSITIVITY[suggested.level].label;
  const repeated = (input.gaps ?? 0) >= 3 && input.pauseSeconds != null;
  const pause = repeated ? input.pauseSeconds! : input.maxGapSeconds;
  const fit = fitSensitivity(suggested.level, pause);
  const outage = repeated && !fit.lowered && fitSensitivity(suggested.level, input.maxGapSeconds).lowered;
  const max = SENSITIVITY[suggested.level].maxMinutes!;
  const late = lateThresholdMinutes(input.typicalGapSeconds, max);
  const note =
    `Level ${label} for ${suggested.why}: Not reporting after ${max} min of silence. ` +
    (fit.lowered
      ? `Exception needed: its ${repeated ? "normal pauses (seen at least 3 times in 24 h)" : "longest silence (too few events to tell a rhythm from an outage)"} reach ${gapText(pause)}, longer than ${label} allows, so it would raise alarms during normal pauses. ` +
        `Keep ${label} and check the device, or approve an exception to ${SENSITIVITY[fit.level].label} with a reason. `
      : "") +
    (outage
      ? `Its longest silence (${gapText(input.maxGapSeconds)}) happened only once or twice in 24 h: an outage, not its rhythm. `
      : "") +
    (late
      ? `Usually sends every ${gapText(input.typicalGapSeconds)} → Late (needs a check) after ${late} min.`
      : "No earlier Late warning: its usual rhythm is too slow for one.");
  return {
    sensitivity: suggested.level,
    value: max,
    lateMinutes: late,
    exceptionLevel: fit.lowered ? fit.level : null,
    note,
  };
}
