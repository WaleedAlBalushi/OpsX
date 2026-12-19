// Lab scenarios: a person causes a known failure on the lab by hand; OpsX proves whether it caught it.
// Proof = a matching issue OPENED after the run started (a state change), within the time the checks allow.

export interface Scenario {
  title: string;
  how: string;
  proves: string;
  expects: {
    kinds?: string[]; // baseline kinds; omitted = any
    health?: boolean; // Splunk health issue
    scheduler?: boolean; // the search scheduler issue of a Splunk (R2)
    evidence?: string[];
    conditions: string[];
  };
  // Conditions that must NOT appear during the run (e.g. a connection failure must never look like an outage).
  mustNot?: string[];
  // Passes when NO matching issue opens during the run (a quiet log type must not raise a false alarm).
  quiet?: boolean;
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
  volume_drop: {
    title: "A source sends much less than usual",
    how: "Keep the replay running but cut one host or log type to a fraction (for example send only every 4th event, or pause one of several senders). Run it across a full hour.",
    proves:
      "OpsX reports the volume below normal for that hour and the investigation names the host or log type that dropped.",
    expects: {
      kinds: ["telemetry_volume"],
      conditions: ["degraded", "broken"],
    },
    withinMinutes: 75,
  },
  wrong_time: {
    title: "Events arrive with the wrong time",
    how: "Send events for the customer index stamped hours in the past or in the future (for example a replay with the wrong time zone, or HEC events with a shifted time field).",
    proves:
      "OpsX reports the data quality problem and the investigation names the source with the wrong clock — not an outage.",
    expects: {
      kinds: ["telemetry_quality"],
      conditions: ["degraded", "broken"],
    },
    withinMinutes: 20,
  },
  forwarder_lost: {
    title: "A forwarder stops connecting",
    how: "Stop the Universal Forwarder service on one lab host (or block its port 9997). Start it again afterwards.",
    proves:
      "OpsX reports that forwarder lost and says whether only it or all forwarders stopped.",
    expects: { kinds: ["telemetry_forwarder"], conditions: ["broken"] },
    withinMinutes: 25,
  },
  // Expected log types (R1). Run on real lab hosts whose log types are approved on the Baseline tab; OpsX itself
  // never generates data.
  log_type_missing: {
    title: "One log type stops, the host keeps sending",
    how: "Pick a lab host with two or more approved security log types. In the lab simulator, stop only one of its log types; the host keeps sending the others. Resume it after OpsX reports it.",
    proves:
      "OpsX reports Partial reporting (Degraded) for that log type while the host still reports — not a silent host.",
    expects: {
      kinds: ["telemetry_logtype"],
      conditions: ["degraded"],
    },
    withinMinutes: 20,
  },
  security_logs_lost: {
    title: "Every security log type stops, health logs continue",
    how: "In the lab simulator, stop every approved security log type of one host while its health log (system, status, heartbeat) keeps arriving. Resume them afterwards.",
    proves:
      "OpsX reports the host's security visibility as Broken even though the host is still technically reporting.",
    expects: { kinds: ["telemetry_logtype"], conditions: ["broken"] },
    withinMinutes: 20,
  },
  event_driven_quiet: {
    title: "An event-driven log type stays quiet",
    how: "Pick a log type that Sources lists as event-driven (for example threat events). Stop it in the lab simulator for 30 min. Its silence proves nothing, so OpsX must stay quiet. Resume it afterwards.",
    proves:
      "OpsX raises no alarm: an event-driven log type is never judged by silence.",
    expects: {
      kinds: ["telemetry_logtype"],
      conditions: ["degraded", "broken"],
    },
    quiet: true,
    withinMinutes: 30,
  },
  shared_log_type: {
    title: "Several hosts lose the same log type",
    how: "In the lab simulator, stop the same approved log type on two or three hosts within a few minutes. Resume them afterwards.",
    proves:
      "OpsX groups the alarms into one situation with a probable shared problem, without claiming where it is.",
    expects: {
      kinds: ["telemetry_logtype"],
      conditions: ["degraded", "broken"],
    },
    withinMinutes: 20,
  },
  // Scheduled searches (R2): execution only, never detection quality. Run on the lab Splunk's real searches.
  search_skipped: {
    title: "The search scheduler skips searches",
    how: "Lab only: on the lab Splunk, make more searches due at once than the scheduler allows (for example lower the concurrent search limit in limits.conf, or schedule several long searches every minute). Undo it afterwards.",
    proves:
      "OpsX reports the scheduler falling behind, names Splunk's skip reason, and groups the skipped approved searches with it.",
    expects: { scheduler: true, conditions: ["degraded", "broken"] },
    withinMinutes: 20,
  },
  search_disabled: {
    title: "An approved scheduled search is disabled",
    how: "On the lab Splunk, disable one scheduled search that is approved in OpsX (Settings → Searches, reports and alerts → Disable). Enable it again afterwards.",
    proves:
      "Disabling an approved search is an alarm (Broken), not a quiet configuration change; recovery is verified after it is enabled again.",
    expects: { kinds: ["scheduled_search"], conditions: ["broken"] },
    withinMinutes: 15,
  },
  search_failing: {
    title: "An approved scheduled search fails when it runs",
    how: "On the lab Splunk, change one approved search so it errors at run time (for example make it read a lookup that does not exist). Restore it afterwards.",
    proves:
      "OpsX sees the failure even though Splunk's scheduler logs the run as a success, and quotes Splunk's own error.",
    expects: {
      kinds: ["scheduled_search"],
      conditions: ["degraded", "broken"],
    },
    withinMinutes: 20,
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
  scheduler?: boolean;
  subject?: string | null;
  explanation?: string | null;
  opened_at: Date;
  closed_at?: Date | null;
  playbook?: string | null;
  conclusion?: string | null;
  situation_id?: string | null;
  is_root?: boolean | null;
  root_level?: string | null;
}

export type Reaction = { text: string; state: "ok" | "fail" | "pending" };

const indexOf = (subject: string | null | undefined) =>
  subject
    ? subject.slice(
        0,
        subject.indexOf("/") === -1 ? undefined : subject.indexOf("/"),
      )
    : null;
const hostOf = (i: RunIssue) => {
  if (!i.subject) return null;
  const v = i.subject.slice(i.subject.indexOf("/") + 1);
  return i.kind === "telemetry_host"
    ? v
    : i.kind === "telemetry_logtype"
      ? v.slice(0, v.indexOf("|"))
      : null;
};
// One source stopped: every telemetry alarm in the run is that host's own (same host, or a log type of its index
// in the same situation), never another host, another index or a whole index.
export function noiseFree(hit: RunIssue, telemetry: RunIssue[]): boolean {
  const host = hit.kind === "telemetry_host" ? hostOf(hit) : null;
  const index = indexOf(hit.subject);
  return telemetry.every((i) => {
    if (i.id === hit.id) return true;
    if (i.kind === "telemetry_host" || i.kind === "telemetry_logtype")
      return !!host && hostOf(i) === host;
    if (i.kind === "telemetry_sourcetype")
      return (
        indexOf(i.subject) === index &&
        !!i.situation_id &&
        i.situation_id === hit.situation_id
      );
    return false;
  });
}

// "OpsX should react like this" — each line checked against what actually happened during the run.
export function reactions(
  id: string,
  j: Judgement,
  during: RunIssue[],
): Reaction[] {
  const hit =
    j.state === "detected"
      ? (during.find((i) => i.id === j.issue.id) ?? null)
      : null;
  const pend = (ok: boolean | null): Reaction["state"] =>
    ok === null ? "pending" : ok ? "ok" : "fail";
  const detected =
    j.state === "detected" ? true : j.state === "missed" ? false : null;
  const ran = (pb: string) =>
    hit ? hit.playbook === pb : detected === false ? false : null;
  const recovered = hit ? (hit.closed_at ? true : null) : null;
  const telemetry = during.filter((i) => i.kind?.startsWith("telemetry_"));
  // Situations (M2): the alarms of one failure end up in one situation, with the right probable root cause.
  // Pending until the worker has placed every alarm of the run.
  const oneSituation = (list: RunIssue[]) =>
    !list.length || list.some((i) => !i.situation_id)
      ? null
      : new Set(list.map((i) => i.situation_id)).size === 1;
  const isRoot = hit ? (hit.situation_id ? !!hit.is_root : null) : null;
  switch (id) {
    case "one_source_silent":
      return [
        { text: "An issue opens for that source", state: pend(detected) },
        {
          // Noise = alarms the stopped host does not explain: another host, another index, or a whole index. Its own
          // log types (a sourcetype only it sends, its host + log type checks) stop with it and are not noise.
          text: "No noise: only that host's own checks raise alarms",
          state: pend(hit ? noiseFree(hit, telemetry) : null),
        },
        {
          text: 'Playbook "Source Not Reporting" runs and says only that source stopped',
          state: pend(
            hit
              ? hit.playbook === "source_silent" &&
                  !!hit.conclusion?.startsWith("Only")
              : ran("source_silent"),
          ),
        },
        {
          text: "Resume → recovery verified with fresh evidence",
          state: pend(recovered),
        },
      ];
    case "whole_feed_silent":
      return [
        { text: "The index is reported silent", state: pend(detected) },
        {
          text: "All the silent sources form one situation, not one alarm each",
          state: pend(
            hit
              ? oneSituation(telemetry.filter((i) => i.condition === "broken"))
              : null,
          ),
        },
        {
          text: "The investigation points at the data path, not one host",
          state: pend(
            hit ? !!hit.conclusion?.startsWith("The whole feed") : null,
          ),
        },
        {
          text: "Resume → recovery verified with fresh evidence",
          state: pend(recovered),
        },
      ];
    case "ingestion_over":
      return [
        {
          text: "The allowance turns Degraded / Broken",
          state: pend(detected),
        },
        {
          text: "The investigation names the largest source",
          state: pend(hit ? !!hit.conclusion?.includes("Largest") : null),
        },
        {
          text: "No customer outage raised (no source Broken)",
          state: pend(
            hit ? !telemetry.some((i) => i.condition === "broken") : null,
          ),
        },
      ];
    case "splunk_unreachable":
      return [
        {
          text: "Checks turn Unknown with the failing step named",
          state: pend(detected),
        },
        {
          text: "Never reported as an outage (no Broken)",
          state: pend(j.violations.length ? false : hit ? true : null),
        },
        {
          text: "One situation: OpsX cannot read this Splunk (not one alarm per check)",
          state: pend(
            hit
              ? oneSituation(
                  during.filter((i) => i.evidence === "integration_failed"),
                )
              : null,
          ),
        },
        {
          text: 'Playbook "OpsX Cannot Read the Evidence" runs the Doctor',
          state: pend(ran("cannot_read")),
        },
        { text: "Restore → recovery verified", state: pend(recovered) },
      ];
    case "volume_drop":
      return [
        {
          text: "Volume reported below normal for that hour",
          state: pend(detected),
        },
        {
          text: 'Playbook "Data Pipeline Analysis" names the source that dropped',
          state: pend(
            hit
              ? hit.playbook === "data_pipeline" &&
                  !!hit.conclusion?.includes("mostly")
              : ran("data_pipeline"),
          ),
        },
        {
          text: "Restore → recovery verified at the next full hours",
          state: pend(recovered),
        },
      ];
    case "wrong_time":
      return [
        { text: "Data quality turns Degraded", state: pend(detected) },
        {
          text: "The investigation names the source with the wrong clock",
          state: pend(
            hit
              ? !!hit.conclusion?.match(/future|day old|in the past/)
              : ran("data_pipeline"),
          ),
        },
        {
          text: 'Any "stopped" alarm is explained as mis-timed, not silent',
          state: pend(
            hit
              ? telemetry
                  .filter(
                    (i) =>
                      i.condition === "broken" &&
                      i.playbook === "source_silent",
                  )
                  .every((i) => !!i.conclusion?.includes("is not silent"))
              : null,
          ),
        },
        { text: "Fix the time → recovery verified", state: pend(recovered) },
      ];
    case "forwarder_lost":
      return [
        { text: "The forwarder is reported lost", state: pend(detected) },
        {
          text: "The forwarder is the situation's probable root cause; silent sources are its effects",
          state: pend(isRoot),
        },
        {
          text: "The investigation says whether only it or all forwarders stopped",
          state: pend(
            hit
              ? !!hit.conclusion?.match(/Only|No forwarder/)
              : ran("data_pipeline"),
          ),
        },
        { text: "Start it again → recovery verified", state: pend(recovered) },
      ];
    case "log_type_missing":
      return [
        {
          text: "An issue opens: Degraded · Partial reporting",
          state: pend(
            hit ? !!hit.explanation?.startsWith("Partial reporting") : detected,
          ),
        },
        {
          // Only this feature's checks: an unrelated alarm during the run (Splunk health, data quality) is not noise here.
          text: "The host is not reported silent or Broken",
          state: pend(
            hit
              ? !telemetry.some(
                  (i) =>
                    (i.kind === "telemetry_logtype" ||
                      i.kind === "telemetry_host") &&
                    i.condition === "broken",
                )
              : null,
          ),
        },
        {
          text: 'Playbook "Data Pipeline Analysis" says the host still sends its other log types',
          state: pend(
            hit
              ? hit.playbook === "data_pipeline" &&
                  !!hit.conclusion?.match(/limited to|still sends/)
              : ran("data_pipeline"),
          ),
        },
        { text: "Resume → recovery verified", state: pend(recovered) },
      ];
    case "security_logs_lost": {
      const lt = telemetry.filter((i) => i.kind === "telemetry_logtype");
      return [
        {
          text: "Security visibility is Broken while health logs still arrive",
          state: pend(
            hit
              ? !!hit.explanation?.startsWith("Security visibility lost")
              : detected,
          ),
        },
        {
          text: "The host check stays Healthy (the host is still reporting)",
          state: pend(
            hit
              ? !telemetry.some(
                  (i) =>
                    i.kind === "telemetry_host" && i.condition === "broken",
                )
              : null,
          ),
        },
        {
          text: "The missing log types form one situation",
          state: pend(hit ? oneSituation(lt) : null),
        },
        {
          text: "Resume → recovery verified",
          state: pend(
            hit ? (lt.every((i) => i.closed_at) ? true : null) : null,
          ),
        },
      ];
    }
    case "event_driven_quiet":
      return [
        {
          text: "No alarm for the quiet event-driven log type",
          state: pend(
            j.state === "held" ? true : j.state === "missed" ? false : null,
          ),
        },
        {
          text: "No other expected log type raises an alarm",
          state: pend(
            j.state === "held"
              ? !telemetry.some((i) => i.kind === "telemetry_logtype")
              : j.state === "missed"
                ? false
                : null,
          ),
        },
      ];
    case "shared_log_type": {
      const lt = telemetry.filter((i) => i.kind === "telemetry_logtype");
      return [
        {
          text: "An alarm opens for each host that lost the log type",
          state: pend(hit ? (lt.length >= 2 ? true : null) : detected),
        },
        {
          text: "They form one situation",
          state: pend(hit && lt.length >= 2 ? oneSituation(lt) : null),
        },
        {
          text: "The investigation says a shared problem is likely, without claiming where",
          state: pend(
            hit && lt.length >= 2
              ? lt.some(
                  (i) => !!i.conclusion?.includes("shared problem is likely"),
                )
              : null,
          ),
        },
        {
          text: "Resume → recovery verified for every host",
          state: pend(
            hit && lt.length >= 2
              ? lt.every((i) => i.closed_at)
                ? true
                : null
              : null,
          ),
        },
      ];
    }
    case "search_skipped": {
      const searches = during.filter((i) => i.kind === "scheduled_search");
      return [
        {
          text: "The scheduler is reported Degraded / Broken",
          state: pend(detected),
        },
        {
          text: "The investigation names Splunk's own skip reason",
          state: pend(
            hit
              ? !!hit.conclusion?.includes("Splunk says")
              : ran("search_not_running"),
          ),
        },
        {
          text: "Skipped approved searches join the scheduler's situation",
          state: pend(
            hit
              ? searches.length
                ? oneSituation([hit, ...searches])
                : true
              : null,
          ),
        },
        { text: "Undo → recovery verified", state: pend(recovered) },
      ];
    }
    case "search_disabled":
      return [
        {
          text: "Broken: the approved search is disabled",
          state: pend(
            hit ? !!hit.explanation?.includes("is disabled") : detected,
          ),
        },
        {
          text: 'Playbook "Scheduled Search Not Running" says to re-enable it or approve its removal',
          state: pend(
            hit
              ? !!hit.conclusion?.includes("was disabled")
              : ran("search_not_running"),
          ),
        },
        { text: "Enable it → recovery verified", state: pend(recovered) },
      ];
    case "search_failing":
      return [
        { text: "The failing search is reported", state: pend(detected) },
        {
          text: "OpsX quotes Splunk's own error (the scheduler alone says success)",
          state: pend(hit ? !!hit.explanation?.match(/error/i) : null),
        },
        {
          text: "Not mistaken for a disabled or deleted search",
          state: pend(
            hit ? !hit.explanation?.match(/disabled|no longer exists/) : null,
          ),
        },
        { text: "Restore it → recovery verified", state: pend(recovered) },
      ];
    case "splunk_disk_low":
      return [
        {
          text: "Splunk's health report turns yellow or red",
          state: pend(detected),
        },
        {
          text: "The Splunk server is the situation's probable root cause",
          state: pend(isRoot),
        },
        {
          text: "The investigation names disk as the likely cause",
          state: pend(hit ? !!hit.conclusion?.startsWith("Disk") : null),
        },
        { text: "Free the space → recovery verified", state: pend(recovered) },
      ];
    default:
      return [];
  }
}

export type Judgement =
  | {
      state: "detected";
      minutes: number;
      issue: { id: string; title: string };
      violations: string[];
    }
  | {
      // held: a quiet scenario passed — no matching alarm during the whole run.
      state: "waiting" | "missed" | "already_open" | "held";
      violations: string[];
    };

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
    (!e.scheduler || !!i.scheduler) &&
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
  if (s.quiet) {
    if (hit)
      return {
        state: "missed",
        violations: [...violations, `false alarm: ${hit.title}`],
      };
    const done =
      !!run.finished_at || now.getTime() - start >= s.withinMinutes * 60_000;
    return { state: done ? "held" : "waiting", violations };
  }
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
