// One check result, read for a SOC engineer: a short verdict, the numbers behind it, and one limit bar.
// Built from the check's stored numbers (`detail`), never by cutting up its explanation sentence, so every page
// says the same thing the same way. Pure — no I/O.

export interface Fact {
  label: string;
  value: string;
  note?: string;
}
// A measured value against a limit. "max": the value must stay under it (silence, delay, usage);
// "min": it must stay above it (volume).
export interface Limit {
  value: number;
  limit: number;
  direction: "max" | "min";
  unit: string;
  // Where the bar ends; defaults to the larger of the value and the limit, with room.
  scale?: number;
  label: string;
}
export interface Reading {
  verdict: string;
  facts: Fact[];
  limit?: Limit;
}

type Detail = Record<string, unknown> | null | undefined;
export interface ResultLike {
  kind: string | null;
  condition: string | null;
  evidence?: string | null;
  detail?: Detail;
  // The approved value: minutes, MiB, or % of normal, by kind.
  value?: number | null;
  late_minutes?: number | null;
  explanation?: string | null;
}

const n = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;
export const count = (v: number) => Math.round(v).toLocaleString("en-US");
export const mib = (v: number) => `${v < 10 ? v.toFixed(2) : v.toFixed(1)} MiB`;
// 45 min · 2 h 5 min · 3 d
export function duration(min: number): string {
  const m = Math.round(min);
  if (m < 60) return `${m} min`;
  if (m < 1440) {
    const h = Math.floor(m / 60);
    return m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
  }
  const d = Math.round(m / 1440);
  return `${d} d`;
}

// The first sentence of an explanation, for results this file has no numbers for.
export const firstSentence = (s: string | null | undefined) =>
  (s ?? "").split(/(?<=[.!?])\s/)[0] ?? "";

// Verdicts for results OpsX cannot judge: say why, never "OK" and never "down".
function unknownVerdict(r: ResultLike): string | null {
  if (r.condition !== "unknown" && r.condition !== null) return null;
  switch (r.evidence) {
    case "integration_failed":
      return "OpsX cannot read the Splunk";
    case "stale":
      return "Result is out of date";
    case "never_observed":
      return "Still learning what is normal";
    case "not_configured":
      return "Not configured yet";
    case "empty":
      return "Nothing to measure yet";
    default:
      return r.condition === null ? "Not checked yet" : "Cannot tell now";
  }
}

export function readResult(r: ResultLike): Reading {
  const d = r.detail ?? {};
  const bad = r.condition === "degraded" || r.condition === "broken";
  const unknown = unknownVerdict(r);
  const fallback = (): Reading => ({
    verdict: unknown ?? firstSentence(r.explanation),
    facts: [],
  });

  switch (r.kind) {
    case "telemetry_volume": {
      const c = n(d.count);
      const normal = n(d.normal);
      const percent = n(d.percent);
      const days = n(d.days);
      const min = r.value ?? 50;
      if (c === null) return fallback();
      if (normal === null)
        return {
          verdict: unknown ?? "Still learning what is normal",
          facts: [
            { label: "This hour", value: count(c), note: "events" },
            {
              label: "History",
              value: `${days ?? 0} of 3 days`,
              note: "needed to learn the normal",
            },
          ],
        };
      const facts: Fact[] = [
        { label: "This hour", value: count(c), note: "events" },
        {
          label: "Normal",
          value: count(normal),
          note: `median of ${days ?? "?"} days`,
        },
        {
          label: "Allowed",
          value: `≥ ${count((normal * min) / 100)}`,
          note: `${min}% of normal`,
        },
      ];
      if (percent === null)
        return {
          verdict: "Too quiet to judge a drop",
          facts: facts.slice(0, 2),
        };
      return {
        verdict:
          unknown ??
          (bad
            ? `Down ${100 - percent}% from normal`
            : percent > 150
              ? `${percent}% of normal (busier)`
              : "Volume within normal"),
        facts,
        limit: {
          value: c,
          limit: (normal * min) / 100,
          direction: "min",
          unit: "events",
          scale: Math.max(c, normal) * 1.1,
          label: `${count(c)} of normal ${count(normal)}`,
        },
      };
    }

    case "telemetry_index":
    case "telemetry_host":
    case "telemetry_sourcetype": {
      const silent = n(d.silentMinutes);
      const max = r.value ?? null;
      const late = n(d.lateMinutes) ?? r.late_minutes ?? null;
      if (silent === null || max === null) return fallback();
      const facts: Fact[] = [
        {
          label: "Last event",
          value: silent === 0 ? "now" : `${duration(silent)} ago`,
        },
        ...(late !== null
          ? [{ label: "Late after", value: duration(late) }]
          : []),
        { label: "Not reporting after", value: duration(max) },
      ];
      return {
        verdict:
          unknown ??
          (d.noEventsIn24h
            ? "No events in 24 h"
            : r.condition === "broken"
              ? `Not reporting for ${duration(silent)}`
              : r.condition === "degraded"
                ? `Late: silent for ${duration(silent)}`
                : "Reporting"),
        facts,
        limit: {
          value: Math.min(silent, max * 2),
          limit: max,
          direction: "max",
          unit: "min",
          scale: Math.max(silent, max) * 1.1,
          label: `silent ${duration(silent)} of ${duration(max)} allowed`,
        },
      };
    }

    // One host + log type: how much of the host's security data still arrives.
    case "telemetry_logtype": {
      const silent = n(d.silentMinutes);
      const max = r.value ?? null;
      const late = n(d.lateMinutes) ?? r.late_minutes ?? null;
      if (silent === null || max === null) return fallback();
      const missing = Array.isArray(d.missing)
        ? (d.missing as Array<{ sourcetype: string }>).map((m) => m.sourcetype)
        : [];
      const arriving = Array.isArray(d.arriving)
        ? (d.arriving as string[])
        : [];
      const facts: Fact[] = [
        {
          label: "Last event",
          value: d.noEventsIn24h
            ? "none in 24 h"
            : silent === 0
              ? "now"
              : `${duration(silent)} ago`,
        },
        ...(late !== null
          ? [{ label: "Late after", value: duration(late) }]
          : []),
        { label: "Not reporting after", value: duration(max) },
        ...(bad && !d.late
          ? [
              {
                label: "Still arriving",
                value: arriving.length ? arriving.join(", ") : "nothing",
                note: "from this host",
              },
            ]
          : []),
      ];
      const lost = missing.length
        ? missing.join(", ")
        : String(d.logType ?? "");
      return {
        verdict:
          unknown ??
          (d.late
            ? `Late: silent for ${duration(silent)}`
            : r.condition === "broken"
              ? d.hostSending === false
                ? "Host sends nothing"
                : "Security visibility lost"
              : r.condition === "degraded"
                ? `Partial reporting: ${lost} missing`
                : "Arriving"),
        facts,
        limit: {
          value: Math.min(silent, max * 2),
          limit: max,
          direction: "max",
          unit: "min",
          scale: Math.max(silent, max) * 1.1,
          label: `silent ${duration(silent)} of ${duration(max)} allowed`,
        },
      };
    }

    // A scheduled search (R2): did it run as approved? Execution only.
    case "scheduled_search": {
      const interval = r.value ?? null;
      const state = String(d.searchState ?? "");
      const lastOk = typeof d.lastOk === "string" ? Date.parse(d.lastOk) : null;
      const since = lastOk ? Math.max(0, (Date.now() - lastOk) / 60_000) : null;
      if (interval === null || !state) return fallback();
      const runs = n(d.runs) ?? 0;
      const problems = (n(d.skipped) ?? 0) + (n(d.late) ?? 0) + (n(d.errored) ?? 0);
      const verdict =
        unknown ??
        (state === "disabled"
          ? "Disabled — no longer runs"
          : state === "deleted"
            ? "No longer exists"
            : state === "unscheduled"
              ? "No longer scheduled"
              : state === "not running"
                ? since === null
                  ? "No successful run in the window"
                  : `No successful run for ${duration(since)}`
                : state === "slower"
                  ? "Runs less often than approved"
                  : state === "problems"
                    ? `${problems} of ${runs} runs with a problem`
                    : "Ran on time");
      return {
        verdict,
        facts: [
          { label: "Runs every", value: duration(interval), note: "approved" },
          {
            label: "Last successful run",
            value: since === null ? "none" : `${duration(since)} ago`,
          },
          {
            label: "Recent runs",
            value: `${runs}`,
            note: `${n(d.skipped) ?? 0} skipped · ${n(d.late) ?? 0} late · ${n(d.errored) ?? 0} errors`,
          },
        ],
        limit:
          since === null
            ? undefined
            : {
                value: Math.min(since, interval * 4),
                limit: interval * 2,
                direction: "max",
                unit: "min",
                scale: Math.max(since, interval * 2) * 1.1,
                label: `last success ${duration(since)} ago · Broken after ${duration(interval * 2)}`,
              },
      };
    }

    case "ingestion_allowance":
    case "customer_allowance": {
      const used = n(d.usedMib);
      const allowed = n(d.approvedMib) ?? r.value ?? null;
      const percent = n(d.percent);
      if (used === null || allowed === null) return fallback();
      return {
        verdict:
          unknown ??
          (used >= allowed
            ? `Over the allowance by ${mib(used - allowed)}`
            : `${Math.floor(percent ?? (used / allowed) * 100)}% of today's allowance`),
        facts: [
          { label: "Used today", value: mib(used) },
          { label: "Allowance", value: `${mib(allowed)}`, note: "per day" },
          ...(typeof d.day === "string"
            ? [{ label: "Customer day", value: d.day }]
            : []),
        ],
        limit: {
          value: used,
          limit: allowed,
          direction: "max",
          unit: "MiB",
          scale: Math.max(used, allowed) * 1.1,
          label: `${mib(used)} of ${mib(allowed)}`,
        },
      };
    }

    case "telemetry_quality": {
      const p95 = n(d.p95Minutes);
      const p50 = n(d.p50Minutes);
      const allowed = r.value ?? null;
      const future = n(d.future) ?? 0;
      const old = n(d.old) ?? 0;
      const parsing = d.parsing as {
        timestamp: number;
        breaking: number;
      } | null;
      const warnings = parsing ? parsing.timestamp + parsing.breaking : 0;
      if (p95 === null || allowed === null) return fallback();
      const problem =
        p95 > allowed
          ? `Arrives up to ${duration(p95)} late`
          : future
            ? `${count(future)} events dated in the future`
            : old
              ? `${count(old)} events over a day old`
              : warnings
                ? `${count(warnings)} parsing warnings`
                : null;
      return {
        verdict:
          unknown ??
          (bad && problem ? problem : "Indexed on time, timestamps right"),
        facts: [
          { label: "Typical delay", value: duration(p50 ?? 0) },
          { label: "95% within", value: duration(p95) },
          { label: "Allowed", value: duration(allowed) },
          ...(future || old
            ? [
                {
                  label: "Wrong time",
                  value: count(future + old),
                  note: `${count(future)} future · ${count(old)} old`,
                },
              ]
            : []),
        ],
        limit: {
          value: p95,
          limit: allowed,
          direction: "max",
          unit: "min",
          scale: Math.max(p95, allowed) * 1.1,
          label: `95% within ${duration(p95)} of ${duration(allowed)} allowed`,
        },
      };
    }

    case "telemetry_forwarder": {
      const since = n(d.minutesSince);
      const max = r.value ?? null;
      if (since === null || max === null) return fallback();
      return {
        verdict:
          unknown ??
          (bad
            ? since >= 1440
              ? "Not connected in 24 h"
              : `Disconnected for ${duration(since)}`
            : "Connected"),
        facts: [
          { label: "Last connected", value: `${duration(since)} ago` },
          { label: "Allowed gap", value: duration(max) },
        ],
        limit: {
          value: Math.min(since, max * 2),
          limit: max,
          direction: "max",
          unit: "min",
          scale: Math.max(since, max) * 1.1,
          label: `${duration(since)} of ${duration(max)} allowed`,
        },
      };
    }

    default: {
      // Splunk's own health report (no baseline kind).
      const notGreen = Array.isArray(d.notGreen)
        ? (d.notGreen as Array<{ name?: string; health?: string } | string>)
        : null;
      if (notGreen && notGreen.length) {
        const names = notGreen.map((f) =>
          typeof f === "string" ? f : (f.name ?? "?"),
        );
        return {
          verdict:
            unknown ??
            `Splunk reports ${names.length} part${names.length > 1 ? "s" : ""} not green`,
          facts: [{ label: "Not green", value: names.slice(0, 3).join(", ") }],
        };
      }
      return fallback();
    }
  }
}

// Parts of Splunk's health report on the data path (receive → parse → queue → index → disk): only these can stop data
// arriving. Same rule as server/src/assurance/situations.ts (DATA_PATH_FEATURE); keep the two in step.
const DATA_PATH_FEATURE =
  /forward|input|reader|event collector|ingest|index processor|indexer|bucket|disk|queue|tcp|splunk-?2-?splunk/i;
export const onDataPath = (feature: string) => DATA_PATH_FEATURE.test(feature);

// One Splunk server's health in a few words.
export function siemVerdict(
  condition: string,
  notGreen: Array<{ name: string; health: string }> | undefined,
): string {
  if (condition === "unknown") return "OpsX cannot read its health now";
  const bad = notGreen ?? [];
  if (!bad.length) return "All features green";
  const path = bad.filter((f) => onDataPath(f.name));
  const short = (f: { name: string; health: string }) =>
    `${f.name.split("›").pop()!.trim()} ${f.health}`;
  return path.length
    ? `On the data path: ${path.map(short).join(", ")}`
    : `${bad.map(short).join(", ")} · not on the data path, no effect on data shown`;
}
