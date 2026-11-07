// Meaning before raw information: what a Splunk health feature or an OpsX state means, in plain words.
// The raw Splunk name always stays visible next to it, so nothing is hidden.

const FEATURES: Array<[RegExp, string]> = [
  [/iowait/i, "Splunk reported a storage I/O performance warning"],
  [/disk ?space|partition|filesystem/i, "Splunk reported low disk space"],
  [/memory|swap/i, "Splunk reported a memory warning"],
  [/cpu|load average/i, "Splunk reported a CPU load warning"],
  [/tail ?reader|file monitor|batch ?reader/i, "Splunk reported a problem reading monitored files"],
  [/forwarder|data forwarding|tcp ?out/i, "Splunk reported a problem forwarding or receiving data"],
  [/index ?processor|indexing|buckets/i, "Splunk reported an indexing warning"],
  [/queue|pipeline|blocked/i, "Splunk reported that a data queue is filling up"],
  [/skipped searches|search scheduler|searches delayed|search lag/i, "Splunk reported that scheduled searches are being delayed or skipped"],
  [/real-?time reader|ingestion latency/i, "Splunk reported that data is arriving late"],
  [/cluster|replication|search factor/i, "Splunk reported an indexer cluster warning"],
  [/license|licen[cs]e/i, "Splunk reported a licence warning"],
  [/kv ?store/i, "Splunk reported a KV store warning"],
];

// The plain meaning of a Splunk health message, only when it names a feature OpsX knows. Otherwise null.
export function healthMeaningOf(text: string | null | undefined): string | null {
  if (!text) return null;
  const hit = FEATURES.find(([re]) => re.test(text));
  return hit ? hit[1] : null;
}

export function healthMeaning(feature: string): string {
  const hit = FEATURES.find(([re]) => re.test(feature));
  const last = feature.split(/›|>/).pop()!.trim();
  return hit ? hit[1] : `Splunk reported a ${last} health warning`;
}

// "red" is Splunk's own word for its worst colour. Shown as reported, never as OpsX's conclusion.
export const SPLUNK_COLOUR: Record<string, string> = {
  red: "Red (Splunk's most severe)",
  yellow: "Yellow (warning)",
  green: "Green",
};

export const TERMS: Record<string, string> = {
  healthy: "The latest check passed, with evidence less than 15 minutes old.",
  degraded: "Something is wrong but still partly working, for example a source is late or partly missing.",
  broken: "The expected condition failed, for example a source stopped sending.",
  unknown: "OpsX can't tell right now: the evidence is missing, too old, or the integration failed. Never counted as healthy.",
  evidence: "How OpsX knows: fresh means read in the last 15 minutes. Stale, empty or failed evidence makes the result Unknown.",
  blindspot: "Something important OpsX can't verify right now, with the reason and how to restore visibility.",
  eventDriven: "Logs that only appear when something happens. Silence alone isn't a failure.",
  allowance: "The daily volume this customer was approved for. A separate limit from the Splunk licence.",
  licence: "The volume this Splunk may index per day, read from Splunk itself.",
  recovery: "OpsX closes a problem only after several healthy checks in a row. It proves monitoring recovered, not that the cause is gone.",
  configured: "Recorded by a person. No integration watches it, so its health is unknown.",
};
