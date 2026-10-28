// Lab scenarios: a person causes a known failure on the lab by hand; OpsX proves whether it caught it.
// Proof = a matching issue OPENED after the run started (a state change), within the time the checks allow.

export interface Scenario {
  title: string;
  how: string;
  proves: string;
  expects: {
    kinds?: string[]; // baseline kinds; omitted = any
    health?: boolean; // Splunk health issue
    evidence?: string[];
    conditions: string[];
  };
  // Conditions that must NOT appear during the run (e.g. a connection failure must never look like an outage).
  mustNot?: string[];
  withinMinutes: number;
}

export const SCENARIOS: Record<string, Scenario> = {
  one_source_silent: {
    title: "One source stops sending",
    how: "On the lab, stop data for one host only (for example pause that host in the replay). Leave everything else running.",
    proves:
      "OpsX names the exact host or sourcetype that went quiet, and the investigation says only that source stopped.",
    expects: {
      kinds: ["telemetry_host", "telemetry_sourcetype"],
      conditions: ["broken"],
    },
    withinMinutes: 60,
  },
  whole_feed_silent: {
    title: "The whole feed stops",
    how: "Stop the replay / simulator for the customer completely. Splunk keeps running.",
    proves:
      "OpsX reports the index as silent and the investigation points at the data path, not at Splunk.",
    expects: { kinds: ["telemetry_index"], conditions: ["broken"] },
    withinMinutes: 30,
  },
  ingestion_over: {
    title: "Ingestion goes over the allowance",
    how: "Send a burst of data into the customer index until it passes 80 % of the daily allowance. Usage resets only at the customer's midnight, so start this early in the customer's day.",
    proves:
      "OpsX turns the allowance Degraded / Broken and names the sources that caused it.",
    expects: {
      kinds: ["ingestion_allowance"],
      conditions: ["degraded", "broken"],
    },
    withinMinutes: 15,
  },
  splunk_unreachable: {
    title: "OpsX loses access to the customer's Splunk",
    how: "Block port 8089 from the OpsX server (security group) or stop splunkd on the customer's Splunk. Undo it afterwards.",
    proves:
      "A connection failure is reported as Unknown with the failing step — never as a customer outage (no Broken).",
    expects: { evidence: ["integration_failed"], conditions: ["unknown"] },
    mustNot: ["broken"],
    withinMinutes: 15,
  },
  splunk_disk_low: {
    title: "Splunk runs low on disk",
    how: "Lab only: on the Splunk server create a temporary file until about 5–6 GB is free, then delete it.",
    proves:
      "Splunk's health report turns red or yellow and the investigation names disk as the likely cause.",
    expects: { health: true, conditions: ["degraded", "broken"] },
    withinMinutes: 20,
  },
};

export interface RunIssue {
  id: string;
  title: string;
  condition: string;
  evidence: string;
  kind: string | null;
  health: boolean;
  opened_at: Date;
}

export type Judgement =
  | {
      state: "detected";
      minutes: number;
      issue: { id: string; title: string };
      violations: string[];
    }
  | { state: "waiting" | "missed" | "already_open"; violations: string[] };

export function judgeRun(
  s: Scenario,
  run: { started_at: Date; finished_at: Date | null },
  issues: RunIssue[],
  now: Date,
): Judgement {
  const e = s.expects;
  const matches = (i: RunIssue) =>
    e.conditions.includes(i.condition) &&
    (!e.kinds || (i.kind !== null && e.kinds.includes(i.kind))) &&
    (!e.health || i.health) &&
    (!e.evidence || e.evidence.includes(i.evidence));
  const start = run.started_at.getTime();
  const end = (run.finished_at ?? now).getTime();
  const during = issues.filter(
    (i) => i.opened_at.getTime() >= start && i.opened_at.getTime() <= end,
  );
  const violations = during
    .filter((i) => s.mustNot?.includes(i.condition))
    .map((i) => `${i.condition}: ${i.title}`);
  const hit = during
    .filter(matches)
    .sort((a, b) => a.opened_at.getTime() - b.opened_at.getTime())[0];
  if (hit)
    return {
      state: "detected",
      minutes: Math.round((hit.opened_at.getTime() - start) / 60_000),
      issue: { id: hit.id, title: hit.title },
      violations,
    };
  if (issues.some((i) => matches(i) && i.opened_at.getTime() < start))
    return { state: "already_open", violations };
  const waiting =
    !run.finished_at && now.getTime() - start < s.withinMinutes * 60_000;
  return { state: waiting ? "waiting" : "missed", violations };
}
