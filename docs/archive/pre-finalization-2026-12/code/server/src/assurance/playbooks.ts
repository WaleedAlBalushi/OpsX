import { one } from "../db";
import {
  readHostTypeSpans,
  readLatest,
  readSavedSearches,
  readSchedulerRuns,
  readUsageBreakdown,
  searchSubject,
} from "../connectors/splunk-reads";
import { cronIntervalMinutes } from "./cron";
import { readParsing } from "../connectors/blindspots";
import { open } from "../security/secretbox";
import { Check, runDoctor } from "../setup/doctor";
import { splitLogtype, splitSource } from "./baseline";
import { dayStart } from "./checks";
import { itemConnectionId, loadSplunkTarget } from "./discovery";
import { viaOf } from "../execution/tunnel";
import { concludePipeline, dataPipeline, pipelineSteps } from "./pipeline";
import { serverOnDataPath } from "./situations";
import { explainUsage } from "./investigate";
import { readPatterns } from "../connectors/splunkd-log";
import { classify, explain, worthALook } from "./splunkd-patterns";

// Playbooks: read-only investigations OpsX runs by itself when an issue opens (and again on request).
// Each one narrows down where the problem is and ends with a plain conclusion. Nothing is changed anywhere.

// Each step: what an engineer would do (guide) and the read-only tool OpsX uses for it, in the order the
// investigation returns its results.
export const PLAYBOOKS = {
  source_silent: {
    code: "SOURCE_NOT_REPORTING",
    title: "Source Not Reporting",
    when: "A host, sourcetype or index check is Broken",
    description:
      "Guided investigation for a source that is no longer reporting within its expected freshness window.",
    steps: [
      {
        guide:
          "Confirm the last event time and how long the source has been silent.",
        tool: "SIEM search",
        target: "newest event per host and sourcetype",
      },
      {
        guide:
          "Check whether the rest of the index still arrives — one source, or the whole feed?",
        tool: "SIEM search",
        target: "other hosts and sourcetypes, last 15 min",
      },
      {
        guide: "Check that the SIEM itself is healthy.",
        tool: "SIEM REST read",
        target: "Splunk health report",
      },
      {
        guide: "Read what Splunk itself logged around the start.",
        tool: "Splunk's own log",
        target: "splunkd.log via _internal, ±30 min",
      },
    ],
  },
  ingestion_over: {
    code: "INGESTION_LIMIT",
    title: "Ingestion Capacity Warning",
    when: "The daily ingestion allowance is Degraded or Broken",
    description:
      "Find which sources make up today's volume, compared with the same time yesterday.",
    steps: [
      {
        guide:
          "Break today's usage down by sourcetype and host, against the same time yesterday.",
        tool: "Licence usage log",
        target: "license_usage.log by st and h",
      },
      {
        guide:
          "Check whether the last full hour is still above the even pace for the allowance.",
        tool: "Compare values",
        target: "MiB per hour vs allowance / 24",
      },
    ],
  },
  splunk_unhealthy: {
    code: "COMPONENT_OPERATIONAL_HEALTH",
    title: "Infrastructure Component Health",
    when: "Splunk's health report is red or yellow",
    description:
      "Find why the SIEM reports a problem: Splunk's own reasons, disk, CPU and memory.",
    steps: [
      {
        guide:
          "Read which features are red or yellow, with Splunk's own reasons.",
        tool: "SIEM REST read",
        target: "server/health/splunkd/details",
      },
      {
        guide: "Check free disk against Splunk's 5 GB search minimum.",
        tool: "_introspection",
        target: "Partitions",
      },
      {
        guide: "Check CPU and memory on the SIEM server.",
        tool: "_introspection",
        target: "Hostwide",
      },
      {
        guide: "Read what Splunk itself logged around the start.",
        tool: "Splunk's own log",
        target: "splunkd.log via _internal, ±30 min",
      },
    ],
  },
  data_pipeline: {
    code: "DATA_PIPELINE",
    title: "Data Pipeline Analysis",
    when: "Volume, data quality, a forwarder or an expected log type is not Healthy",
    description:
      "Find which source dropped, which source is late or has a wrong clock, or why a forwarder stopped — and where on the path into Splunk it breaks.",
    steps: [
      {
        guide: "Compare each host and log type with the same hour yesterday.",
        tool: "SIEM search",
        target: "tstats by host, sourcetype",
      },
      {
        guide: "Find the source that is late or stamped with the wrong time.",
        tool: "SIEM search",
        target: "_indextime vs _time by host, sourcetype",
      },
      {
        guide:
          "Check Splunk's parsing warnings, blocked queues and forwarder connections.",
        tool: "Splunk's own log",
        target: "splunkd.log, metrics.log",
      },
      {
        guide:
          "A missing log type: does the host still send others, is it missing on other hosts too, did a new log type appear (renamed)?",
        tool: "SIEM search",
        target: "tstats by host, sourcetype · last 24 h",
      },
    ],
  },
  search_not_running: {
    code: "SCHEDULED_SEARCH",
    title: "Scheduled Search Not Running",
    when: "An approved scheduled search, or the search scheduler, is not Healthy",
    description:
      "Find out why a scheduled search did not run as approved — disabled, changed, skipped or failing. Execution only: it does not judge whether the detection is correct.",
    steps: [
      {
        guide:
          "Check that the search still exists, is enabled and keeps its schedule.",
        tool: "SIEM REST read",
        target: "saved/searches",
      },
      {
        guide:
          "Read its recent runs: skipped (and why), late, or ended with an error.",
        tool: "Splunk's own log",
        target: "scheduler log + search messages (_internal)",
      },
      {
        guide:
          "Check whether the whole scheduler is behind, and whether Splunk is healthy.",
        tool: "SIEM REST read",
        target: "scheduler over 15 min, health report",
      },
    ],
  },
  cannot_read: {
    code: "EVIDENCE_UNREACHABLE",
    title: "OpsX Cannot Read the Evidence",
    when: "A check is Unknown because a connection failed",
    description:
      "Run the Connection Doctor and name the first failing step — a blind spot is not an outage.",
    steps: [
      {
        guide: "Resolve the server name.",
        tool: "Connection Doctor",
        target: "DNS",
      },
      {
        guide: "Open the network path to the REST port.",
        tool: "Connection Doctor",
        target: "TCP 8089",
      },
      {
        guide: "Check the certificate against the pinned fingerprint.",
        tool: "Connection Doctor",
        target: "TLS",
      },
      {
        guide: "Sign in with the OpsX token.",
        tool: "Connection Doctor",
        target: "login",
      },
      {
        guide: "Check the role's capabilities and searchable indexes.",
        tool: "Connection Doctor",
        target: "permission",
      },
      {
        guide: "Run a small test search.",
        tool: "Connection Doctor",
        target: "test query",
      },
    ],
  },
} as const;

// Building blocks playbooks may use. Read-only; anything that changes a system is locked until it has an
// approved change and a security design.
export const STEP_LIBRARY = [
  { name: "SIEM search", locked: false },
  { name: "SIEM REST read", locked: false },
  { name: "Licence usage log", locked: false },
  { name: "_introspection", locked: false },
  { name: "Connection Doctor", locked: false },
  { name: "Splunk's own log", locked: false },
  { name: "Compare values", locked: false },
  { name: "Dependency map", locked: false },
  { name: "AWS SSM read-only", locked: true },
  { name: "Port check from collector", locked: true },
  { name: "Restart a service", locked: true },
];
export type PlaybookId = keyof typeof PLAYBOOKS;

export interface Investigation {
  playbook: PlaybookId;
  title: string;
  steps: Check[];
  conclusion: string;
  // Suggested next checks for the engineer — what OpsX cannot see from Splunk.
  next: string[];
  ranAt: string;
  // Splunk's own log around the start (splunkd.log via _internal), when it could be read.
  log?: LogEvidence;
}

export interface LogEvidence {
  connectionId: string;
  connection: string;
  from: string;
  to: string;
  errorLines: number;
  top: Array<{
    id: string;
    level: string;
    component: string;
    area: string;
    harm: string;
    pattern: string;
    count: number;
  }>;
}

// Parts of Splunk that can explain data not arriving; used first for a silent source.
export const DATA_PATH = [
  "Receiving from forwarders",
  "HTTP Event Collector",
  "Indexing and buckets",
  "Disk space",
  "Timestamps",
  "Event breaking",
  "File monitoring",
  "Scripted and modular inputs",
  "Forwarding data out",
];

// Reads splunkd.log errors from 30 min before the issue opened to 30 min after: "how did it happen?"
async function logAroundStart(
  connectionId: string,
  openedAt: Date,
  dataPath: boolean,
): Promise<{ step: Check; log: LogEvidence | null }> {
  const conn = await loadSplunkTarget(connectionId);
  const from = new Date(openedAt.getTime() - 30 * 60_000);
  const to = new Date(Math.min(Date.now(), openedAt.getTime() + 30 * 60_000));
  const query = `${conn?.name ?? "?"} · index=_internal sourcetype=splunkd FATAL/CRIT/ERROR/WARN · ${from.toISOString().slice(11, 16)}–${to.toISOString().slice(11, 16)} UTC`;
  if (!conn)
    return {
      step: {
        name: "Splunk's own log",
        state: "skip",
        detail: "No connection to read it from.",
        query,
      },
      log: null,
    };
  const r = await readPatterns(
    conn.target,
    String(Math.floor(from.getTime() / 1000)),
    String(Math.ceil(to.getTime() / 1000)),
  );
  if (!r.ok)
    return {
      step: {
        name: "Splunk's own log",
        state: "skip",
        detail: `Could not read splunkd.log: ${r.detail}`,
        query,
      },
      log: null,
    };
  const errors = r.value
    .map((p) => ({ ...p, ...explain(p.component), class: classify(p, 1) }))
    .filter((p) => p.level !== "WARN" && worthALook(p.level, p.class));
  const ranked = dataPath
    ? [
        ...errors.filter((p) => DATA_PATH.includes(p.area)),
        ...errors.filter((p) => !DATA_PATH.includes(p.area)),
      ]
    : errors;
  const top = ranked.slice(0, 3);
  const lines = errors.reduce((n, p) => n + p.count, 0);
  return {
    step: {
      name: "Splunk's own log",
      query,
      state: top.length ? "warn" : "ok",
      detail: top.length
        ? `${lines} error line(s) around the start. ${top.map((p) => `${p.area} (${p.component}) ×${p.count}: ${p.pattern.slice(0, 140)}`).join(" · ")}`
        : "No errors in splunkd.log around the start — Splunk itself logged nothing wrong.",
    },
    log: {
      connectionId: conn.id,
      connection: conn.name,
      from: from.toISOString(),
      to: to.toISOString(),
      errorLines: lines,
      top: top.map((p) => ({
        id: p.id,
        level: p.level,
        component: p.component,
        area: p.area,
        harm: p.harm,
        pattern: p.pattern,
        count: p.count,
      })),
    },
  };
}

export function choosePlaybook(i: {
  kind: string | null;
  evidence: string;
  health: boolean;
  scheduler?: boolean;
}): PlaybookId | null {
  if (i.evidence === "integration_failed") return "cannot_read";
  if (i.kind === "scheduled_search" || i.scheduler) return "search_not_running";
  if (i.health) return "splunk_unhealthy";
  if (i.kind === "ingestion_allowance") return "ingestion_over";
  if (
    i.kind === "telemetry_volume" ||
    i.kind === "telemetry_quality" ||
    i.kind === "telemetry_forwarder" ||
    i.kind === "telemetry_logtype"
  )
    return "data_pipeline";
  if (i.kind?.startsWith("telemetry_")) return "source_silent";
  return null;
}

// --- Conclusions (pure, tested) --------------------------------------------------------------

const state = (splunk: string | null) =>
  splunk === "healthy"
    ? "is healthy"
    : splunk === "off-path"
      ? "has a health warning, with no effect on the data path shown"
      : "health is not known";

export function concludeSilent(input: {
  source: string;
  index: string;
  wholeIndex: boolean;
  freshOthers: number;
  totalOthers: number;
  splunk: string | null;
  // A Splunk problem explains a silence only when it is on the data path (the same rule situations use): a red
  // IOWait slows Splunk but does not stop data arriving.
  splunkOnPath?: boolean;
}): string {
  const { source, index, freshOthers, totalOthers } = input;
  const unhealthy = input.splunk === "broken" || input.splunk === "degraded";
  if (unhealthy && input.splunkOnPath)
    return `Splunk itself reports a problem on the data path (${input.splunk}). Check the Splunk health issue first — it can stop data from being indexed.`;
  // An off-path Splunk problem is not the cause; it is named but not blamed.
  const splunk = unhealthy ? "off-path" : input.splunk;
  if (input.wholeIndex || freshOthers === 0)
    return `The whole feed into ${index} stopped${totalOthers ? ` (none of ${totalOthers} sources sent data in 15 min)` : ""} while Splunk ${state(splunk)}. Look at the data path into Splunk (HEC, forwarder, network, the sender or simulator), not at one host.`;
  return `Only ${source} stopped: ${freshOthers} of ${totalOthers} other sources in ${index} still send, and Splunk ${state(splunk)}. Look at that sender: the host, its agent or forwarder, or the simulator for this source.`;
}

export function concludeHealth(input: {
  notGreen: Array<{ name: string; health: string; reasons: string[] }>;
  lowDisk: Array<{ host: string; mount: string; availableMb: number }>;
  busy: string[];
}): string {
  const parts: string[] = [];
  if (input.lowDisk.length)
    parts.push(
      `Disk is the likely cause: ${input.lowDisk.map((d) => `${(d.availableMb / 1024).toFixed(1)} GB free on ${d.mount} (${d.host})`).join(", ")} — Splunk stops searches below 5 GB free by default.`,
    );
  if (input.busy.length) parts.push(`Under load: ${input.busy.join(", ")}.`);
  if (input.notGreen.length)
    parts.push(
      `Splunk names: ${input.notGreen.map((f) => `${f.name} (${f.health})${f.reasons[0] ? ` — ${f.reasons[0]}` : ""}`).join("; ")}.`,
    );
  return parts.length
    ? parts.join(" ")
    : "Splunk reported a problem, but it is green again and disk, CPU and memory look normal.";
}

// What the engineer should check next — the parts OpsX cannot see from Splunk. Pure.
export function nextChecks(id: PlaybookId, conclusion: string): string[] {
  if (id === "cannot_read")
    return [
      "Apply the fix named for the failing Connection Doctor step, then run the Doctor again.",
      "Check the security group / firewall for port 8089 from the OpsX server.",
      "Check that the OpsX token and role still exist on the Splunk server.",
    ];
  if (id === "data_pipeline")
    return conclusion.includes("clock") || conclusion.includes("time-zone")
      ? [
          "Check the sender's clock and time zone (NTP, TZ in props.conf for that sourcetype).",
          "For a replay or backlog, confirm it is expected and how long it lasts.",
          "Confirm new events arrive with the right time.",
        ]
      : conclusion.includes("parse")
        ? [
            "Review the sourcetype's TIME_FORMAT, TIME_PREFIX and LINE_BREAKER settings.",
            "Open Infrastructure → Splunk logs for the full parsing warnings.",
            "Confirm the warnings stop after the fix.",
          ]
        : conclusion.includes("orwarder") ||
            conclusion.includes("receiving port")
          ? [
              "Is the forwarder service running on that host?",
              "Can the host reach Splunk's receiving port (usually 9997)?",
              "Did its outputs or certificate change recently?",
            ]
          : [
              "Is the sender that dropped running and sending everything?",
              "Was an input, filter or route changed recently?",
              "Confirm the volume returns to normal at the next full hour.",
            ];
  if (id === "ingestion_over")
    return [
      "Is the largest source sending duplicates or a new kind of data?",
      "Was a new host or input added today?",
      "Should the allowance change? Request a change with the evidence.",
    ];
  if (id === "splunk_unhealthy")
    return conclusion.startsWith("Disk")
      ? [
          "Free space on the Splunk server (old logs, dispatch, swap files) or grow the disk.",
          "Check index retention and size limits.",
          "Confirm searches run again after the fix.",
        ]
      : [
          "Open Splunk's health report on the server for the full reason.",
          "Open Infrastructure → Splunk logs for the full splunkd.log lines around the time it turned red or yellow.",
          "Confirm the feature is green again after the fix.",
        ];
  return conclusion.startsWith("Only")
    ? [
        "Is the sender running (host, agent, forwarder or simulator for this source)?",
        "Was its configuration or input changed recently?",
        "Can it reach Splunk (receiving port or HEC)?",
      ]
    : conclusion.startsWith("The whole feed")
      ? [
          "Is the replay / forwarder / HEC sender for this customer running?",
          "Is the Splunk input (receiving port or HEC token) enabled?",
          "Is the network path from the senders to Splunk open?",
        ]
      : [
          "Check the Splunk health issue first.",
          "Then confirm data arrives again.",
        ];
}

// --- Runners ---------------------------------------------------------------------------------

interface IssueRow {
  id: string;
  key?: string;
  opened_at: Date;
  condition: string;
  evidence: string;
  connection_id: string | null;
  customer_id: string | null;
  kind: string | null;
  subject: string | null;
  value: number | null;
  timezone: string | null;
}

const ago = (d: Date | string | null) =>
  d
    ? `${Math.max(0, Math.round((Date.now() - new Date(d).getTime()) / 60_000))} min ago`
    : "never";

async function ownConnectionId(
  customerId: string,
  index: string,
): Promise<string | null> {
  const row = await one<{ id: string }>(
    `SELECT f.connection_id AS id FROM discovered_facts f JOIN connections k ON k.id = f.connection_id
     WHERE f.kind IN ('index_activity', 'index_config') AND f.subject = $1 AND k.customer_id = $2
     ORDER BY f.observed_at DESC LIMIT 1`,
    [index, customerId],
  );
  return row?.id ?? null;
}

async function fact<T>(connectionId: string, kind: string) {
  return one<{ value: T; observed_at: Date }>(
    "SELECT value, observed_at FROM discovered_facts WHERE connection_id = $1 AND kind = $2",
    [connectionId, kind],
  );
}

async function cannotRead(
  i: IssueRow,
): Promise<Pick<Investigation, "steps" | "conclusion">> {
  const connectionId =
    i.connection_id ??
    (i.customer_id && i.subject
      ? await itemConnectionId(i.customer_id, i.kind ?? "", i.subject)
      : null);
  if (!connectionId)
    return {
      steps: [
        {
          name: "Find the connection",
          state: "fail",
          detail: "No connection of this customer reports this index.",
        },
      ],
      conclusion:
        "OpsX does not know which connection to read. Run discovery on the customer's Splunk.",
    };
  const c = await one<{
    name: string;
    host: string;
    port: number;
    use_tls: boolean;
    kind: string;
    username: string | null;
    tls_fingerprint: string | null;
    settings: Record<string, unknown> | null;
    ciphertext: string | null;
  }>(
    `SELECT k.name, k.host, k.port, k.use_tls, k.kind, k.username, k.tls_fingerprint, k.settings, s.ciphertext
     FROM connections k LEFT JOIN secrets s ON s.id = k.secret_id WHERE k.id = $1`,
    [connectionId],
  );
  if (!c) return { steps: [], conclusion: "The connection was removed." };
  const steps = await runDoctor({
    host: c.host,
    port: c.port,
    useTls: c.use_tls,
    kind: c.kind,
    username: c.username,
    secret: c.ciphertext ? open(c.ciphertext) : null,
    tlsFingerprint: c.tls_fingerprint,
    via: viaOf(c.settings, c.port),
  });
  const failed = steps.find((s) => s.state === "fail");
  return {
    steps,
    conclusion: failed
      ? `${c.name}: "${failed.name}" fails — ${failed.detail}${failed.fix ? ` Fix: ${failed.fix}` : ""} This is a problem reaching the evidence, not proof that the customer's service is down.`
      : `All Connection Doctor steps pass on ${c.name} now. The failure was temporary; the next check should recover.`,
  };
}

async function sourceSilent(
  i: IssueRow,
): Promise<Pick<Investigation, "steps" | "conclusion">> {
  const wholeIndex = i.kind === "telemetry_index";
  const { index, value } = wholeIndex
    ? { index: i.subject!, value: "" }
    : splitSource(i.subject!);
  const field = i.kind === "telemetry_host" ? "host" : "sourcetype";
  const source = wholeIndex ? index : `${field} ${value}`;
  const connectionId = await ownConnectionId(i.customer_id!, index);
  const conn = connectionId ? await loadSplunkTarget(connectionId) : null;
  if (!conn)
    return {
      steps: [
        {
          name: "Find the connection",
          state: "fail",
          detail: "No connection of this customer reports this index.",
        },
      ],
      conclusion: "Run discovery on the customer's Splunk.",
    };
  const r = await readLatest(conn.target, index);
  if (!r.ok)
    return {
      steps: [
        {
          name: "Search the customer's Splunk",
          state: "fail",
          detail: `${r.kind.replace("_", " ")}: ${r.detail}`,
        },
      ],
      conclusion: `OpsX cannot search ${conn.name} right now, so it cannot tell where the data stopped.`,
    };
  const freshAfter = Date.now() - 15 * 60_000;
  const mine = wholeIndex ? r.value : r.value.filter((l) => l[field] === value);
  const others = wholeIndex
    ? r.value
    : r.value.filter((l) => l[field] !== value);
  const last = mine.length
    ? new Date(Math.max(...mine.map((l) => l.last.getTime())))
    : null;
  const freshOthers = others.filter(
    (l) => l.last.getTime() >= freshAfter,
  ).length;
  const health = await fact<{
    condition: string;
    explanation: string;
    notGreen?: Array<{ name: string }>;
  }>(conn.id, "health_report");
  const splunk = health?.value.condition ?? null;
  const splunkOnPath = serverOnDataPath({
    notGreen: (health?.value.notGreen ?? []).map((f) => f.name),
  });
  const steps: Check[] = [
    {
      name: `When did ${source} last send?`,
      query: `${conn.name} · | tstats max(_time) where index="${index}" by host sourcetype · last 24 h`,
      state: last ? "warn" : "fail",
      detail: last
        ? `Last event ${ago(last)} (${last.toISOString()}).`
        : "No events in the last 24 h.",
    },
    wholeIndex
      ? {
          name: "Is any source in the index still sending?",
          query: `${conn.name} · same search, newest event per host/sourcetype vs the last 15 min`,
          state: freshOthers ? "ok" : "fail",
          detail: `${freshOthers} of ${others.length} host/sourcetype pairs sent data in the last 15 min.`,
        }
      : {
          name: `Is the rest of ${index} still arriving?`,
          query: `${conn.name} · same search, the other hosts/sourcetypes in ${index} vs the last 15 min`,
          state: freshOthers ? "ok" : "fail",
          detail: `${freshOthers} of ${others.length} other host/sourcetype pairs sent data in the last 15 min.`,
        },
    {
      name: `Is ${conn.name} healthy?`,
      query: `${conn.name} · GET /services/server/health/splunkd/details`,
      state:
        splunk === "healthy"
          ? "ok"
          : splunk === "broken"
            ? "fail"
            : splunk
              ? "warn"
              : "skip",
      detail: health
        ? `${health.value.explanation} (read ${ago(health.observed_at)})${splunk !== "healthy" && !splunkOnPath ? " Not on the data path. No effect on data arriving has been shown." : ""}`
        : "Health report not read yet.",
      ...(splunk && splunk !== "healthy" && !splunkOnPath
        ? { offPath: true }
        : {}),
    },
  ];
  // Walk the pipeline: still indexed with a wrong time? received? forwarder? queues? First break wins.
  const pipe = await pipelineSteps(
    conn,
    index,
    wholeIndex ? null : { field, value },
    source,
  );
  return {
    steps: [steps[0], ...pipe.steps, ...steps.slice(1)],
    conclusion:
      concludePipeline(pipe.findings) ??
      concludeSilent({
        source,
        index,
        wholeIndex,
        freshOthers,
        totalOthers: others.length,
        splunk,
        splunkOnPath,
      }),
  };
}

async function ingestionOver(
  i: IssueRow,
): Promise<Pick<Investigation, "steps" | "conclusion">> {
  const connectionId = await ownConnectionId(i.customer_id!, i.subject!);
  const conn = connectionId ? await loadSplunkTarget(connectionId) : null;
  if (!conn)
    return {
      steps: [],
      conclusion:
        "No connection of this customer has this index. Run discovery.",
    };
  const now = new Date();
  const tz = i.timezone ?? "UTC";
  const { start } = dayStart(now, tz);
  const b = await readUsageBreakdown(conn.target, i.subject!, start, now);
  if (!b.ok)
    return {
      steps: [
        {
          name: "Read the licence usage log",
          state: "fail",
          detail: `${b.kind.replace("_", " ")}: ${b.detail}`,
        },
      ],
      conclusion: `OpsX cannot read the licence usage log on ${conn.name} right now.`,
    };
  const why = explainUsage(b.value.rows, b.value.hours);
  const pace = (i.value ?? 0) / 24;
  const full = why.hours.filter(
    (h) => new Date(h.start).getTime() + 3_600_000 <= now.getTime(),
  );
  const lastHour = full[full.length - 1];
  const above = lastHour ? lastHour.mib > pace : null;
  return {
    steps: [
      {
        name: "What makes up today's usage?",
        query: `${conn.name} · index=_internal source=*license_usage.log* type=Usage idx="${i.subject}" · by sourcetype and host, today vs same time yesterday`,
        state: "warn",
        detail: why.summary,
      },
      {
        name: "Is the last full hour above the even pace?",
        query: `${conn.name} · licence usage log · bin _time span=1h`,
        state: above === null ? "skip" : above ? "warn" : "ok",
        detail: lastHour
          ? `${lastHour.mib} MiB in the hour from ${lastHour.start}; even pace for ${i.value} MiB/day is ${pace >= 0.1 ? Math.round(pace * 100) / 100 : Number(pace.toPrecision(2))} MiB/h.`
          : "No full hour yet today.",
      },
    ],
    conclusion:
      `${why.summary} ` +
      (above === null
        ? ""
        : above
          ? "Usage is still running above the pace the allowance allows."
          : "The last full hour is back under the even pace; today's total is still what counts against the allowance."),
  };
}

async function splunkUnhealthy(
  i: IssueRow,
): Promise<Pick<Investigation, "steps" | "conclusion">> {
  const health = await fact<{
    explanation: string;
    notGreen?: Array<{ name: string; health: string; reasons: string[] }>;
  }>(i.connection_id!, "health_report");
  const metrics = await fact<{
    hosts: Array<{
      host: string;
      cpuPercent: number | null;
      memUsedMb: number | null;
      memTotalMb: number | null;
      partitions: Array<{
        mount: string;
        availableMb: number | null;
        capacityMb: number | null;
      }>;
    }>;
    error?: string;
  }>(i.connection_id!, "host_metrics");
  const notGreen = health?.value.notGreen ?? [];
  const hosts = metrics?.value.hosts ?? [];
  const lowDisk = hosts.flatMap((h) =>
    h.partitions
      .filter((p) => p.availableMb !== null && p.availableMb < 6000)
      .map((p) => ({
        host: h.host,
        mount: p.mount,
        availableMb: p.availableMb!,
      })),
  );
  const busy = hosts.flatMap((h) => [
    ...(h.cpuPercent !== null && h.cpuPercent >= 90
      ? [`${h.host} CPU ${h.cpuPercent}%`]
      : []),
    ...(h.memUsedMb !== null &&
    h.memTotalMb &&
    h.memUsedMb / h.memTotalMb >= 0.9
      ? [`${h.host} memory ${Math.round((h.memUsedMb / h.memTotalMb) * 100)}%`]
      : []),
  ]);
  return {
    steps: [
      {
        name: "What Splunk reports",
        query: "GET /services/server/health/splunkd/details",
        state: notGreen.some((f) => f.health === "red")
          ? "fail"
          : notGreen.length
            ? "warn"
            : "ok",
        detail: health
          ? health.value.explanation
          : "Health report not read yet.",
      },
      {
        name: "Disk",
        query: "index=_introspection component=Partitions · last 30 min",
        state: !hosts.length ? "skip" : lowDisk.length ? "fail" : "ok",
        detail: hosts.length
          ? hosts
              .flatMap((h) =>
                h.partitions.map(
                  (p) =>
                    `${h.host} ${p.mount}: ${p.availableMb === null ? "?" : (p.availableMb / 1024).toFixed(1)} GB free`,
                ),
              )
              .join(" · ") || "No partitions reported."
          : (metrics?.value.error ?? "Not read yet."),
      },
      {
        name: "CPU and memory",
        query: "index=_introspection component=Hostwide · last 30 min",
        state: !hosts.length ? "skip" : busy.length ? "warn" : "ok",
        detail: hosts.length
          ? hosts
              .map(
                (h) =>
                  `${h.host}: CPU ${h.cpuPercent ?? "?"}%, memory ${h.memUsedMb !== null && h.memTotalMb ? Math.round((h.memUsedMb / h.memTotalMb) * 100) : "?"}%`,
              )
              .join(" · ")
          : "Not read yet.",
      },
    ],
    conclusion: concludeHealth({ notGreen, lowDisk, busy }),
  };
}

async function dataPipelineFor(
  i: IssueRow,
): Promise<Pick<Investigation, "steps" | "conclusion">> {
  const connId =
    i.customer_id && i.subject
      ? await itemConnectionId(i.customer_id, i.kind ?? "", i.subject)
      : null;
  const conn = connId ? await loadSplunkTarget(connId) : null;
  if (!conn)
    return {
      steps: [
        {
          name: "Find the connection",
          state: "fail",
          detail: "No Splunk connection of this customer serves this check.",
        },
      ],
      conclusion: "Run discovery on the customer's Splunk.",
    };
  if (i.kind === "telemetry_logtype") return logTypeMissing(i, conn);
  return dataPipeline(i.kind ?? "", i.subject ?? "", conn);
}

// A scheduled search (or the whole scheduler) is not running as approved. Read-only; says what OpsX saw and never
// judges the detection logic.
async function searchNotRunning(
  i: IssueRow,
): Promise<Pick<Investigation, "steps" | "conclusion">> {
  const connId =
    i.connection_id ??
    (i.customer_id && i.subject
      ? await itemConnectionId(i.customer_id, i.kind ?? "", i.subject)
      : null);
  const conn = connId ? await loadSplunkTarget(connId) : null;
  if (!conn)
    return {
      steps: [
        {
          name: "Find the connection",
          state: "fail",
          detail: "No Splunk connection serves this check.",
        },
      ],
      conclusion: "Run discovery on the customer's Splunk.",
    };
  const health = await fact<{ condition: string; explanation: string }>(
    conn.id,
    "health_report",
  );
  const sched = await fact<{ condition: string; explanation: string }>(
    conn.id,
    "scheduler_health",
  );
  const healthStep: Check = {
    name: `Is ${conn.name} healthy?`,
    query: `${conn.name} · GET /services/server/health/splunkd/details`,
    state: !health
      ? "skip"
      : health.value.condition === "healthy"
        ? "ok"
        : "warn",
    detail: health
      ? `${health.value.explanation} (read ${ago(health.observed_at)})`
      : "Health report not read yet.",
  };
  // The whole scheduler.
  if (!i.subject) {
    const runs = await readSchedulerRuns(conn.target, 15);
    const worst = runs.ok
      ? runs.value
          .filter((x) => x.skipped || x.errored)
          .sort((a, b) => b.skipped + b.errored - (a.skipped + a.errored))
          .slice(0, 5)
      : [];
    const reasons = runs.ok
      ? [
          ...new Set(
            runs.value
              .filter((x) => x.skipped && x.reason)
              .map((x) => x.reason!),
          ),
        ]
      : [];
    return {
      steps: [
        {
          name: "Why were runs skipped?",
          query: `${conn.name} · index=_internal sourcetype=scheduler status=skipped · last 15 min`,
          state: !runs.ok ? "skip" : reasons.length ? "warn" : "ok",
          detail: !runs.ok
            ? `Not read: ${runs.detail}`
            : reasons.length
              ? `Splunk's reason: ${reasons.slice(0, 2).join(" · ")}`
              : "No run was skipped in the last 15 min.",
        },
        {
          name: "Which searches are affected?",
          query: `${conn.name} · same search, by app and search name`,
          state: worst.length ? "warn" : "ok",
          detail: worst.length
            ? worst
                .map(
                  (x) =>
                    `${x.name} (${x.skipped} skipped, ${x.errored} errors of ${x.runs})`,
                )
                .join("; ")
            : "No search was skipped or failed.",
        },
        healthStep,
      ],
      conclusion:
        (sched ? `${sched.value.explanation} ` : "") +
        (reasons.length
          ? `Splunk says: ${reasons[0]} Too many searches are due at once, or some run too long — spread the schedules or reduce long searches.`
          : "No skip reason recorded."),
    };
  }
  // One search.
  const at = i.subject.indexOf("/");
  const app = i.subject.slice(0, at);
  const name = i.subject.slice(at + 1);
  const saved = await readSavedSearches(conn.target);
  const s = saved.ok
    ? saved.value.find((x) => x.app === app && x.name === name)
    : undefined;
  const runs = await readSchedulerRuns(conn.target, 1440);
  const r = runs.ok
    ? runs.value.find((x) => searchSubject(x.app, x.name) === i.subject)
    : undefined;
  const nowInterval = cronIntervalMinutes(s?.cron);
  const changedRecently =
    s?.updated && Date.now() - s.updated.getTime() < 86_400_000;
  const steps: Check[] = [
    {
      name: "Is it enabled and scheduled?",
      query: `${conn.name} · GET /servicesNS/-/-/saved/searches`,
      state: !saved.ok
        ? "skip"
        : !s || s.disabled || !s.scheduled
          ? "fail"
          : "ok",
      detail: !saved.ok
        ? `Not read: ${saved.detail}`
        : !s
          ? "It does not exist any more, or this account can no longer read it."
          : s.disabled
            ? `Disabled. Owner ${s.owner ?? "?"}, app ${s.app}.`
            : !s.scheduled
              ? "Enabled but no longer scheduled."
              : `Enabled and scheduled (cron ${s.cron ?? "?"}${nowInterval ? `, every ${nowInterval} min` : ""}).`,
    },
    {
      name: "Was it changed recently?",
      query: `${conn.name} · saved search "updated" time`,
      state: !s?.updated ? "skip" : changedRecently ? "warn" : "ok",
      detail: s?.updated
        ? `Last changed ${s.updated.toISOString().slice(0, 16).replace("T", " ")} UTC${changedRecently ? " — within the last 24 h" : ""}.`
        : "Change time not available.",
    },
    {
      name: "How did its runs go in the last 24 h?",
      query: `${conn.name} · index=_internal sourcetype=scheduler + splunk_search_messages log_level=ERROR, joined by sid`,
      state: !runs.ok
        ? "skip"
        : !r || !r.runs
          ? "fail"
          : r.skipped || r.errored
            ? "warn"
            : "ok",
      detail: !runs.ok
        ? `Not read: ${runs.detail}`
        : !r || !r.runs
          ? "The scheduler logged no run of it in 24 h."
          : `${r.runs} run(s): ${r.skipped} skipped, ${r.errored} ended with an error.` +
            (r.error ? ` Last error: ${r.error}` : "") +
            (r.reason ? ` Skip reason: ${r.reason}` : ""),
    },
    {
      name: "Is the whole scheduler behind?",
      query: `${conn.name} · scheduler, last 15 min`,
      state: !sched
        ? "skip"
        : sched.value.condition === "healthy"
          ? "ok"
          : "warn",
      detail: sched ? sched.value.explanation : "Not read yet.",
    },
    healthStep,
  ];
  const conclusion = !saved.ok
    ? `OpsX cannot read the saved searches on ${conn.name} right now.`
    : !s
      ? `"${name}" no longer exists on ${conn.name} (or this account cannot read it). Restore it, or remove it from the approved checks with a reason.`
      : s.disabled
        ? `"${name}" was disabled${s.updated ? ` (last changed ${s.updated.toISOString().slice(0, 16).replace("T", " ")} UTC)` : ""}. It no longer runs: re-enable it, or approve its removal with a reason.`
        : !s.scheduled
          ? `"${name}" is no longer scheduled: schedule it again, or approve the change with a reason.`
          : r?.error &&
              (!r.lastOk ||
                (r.lastRun && r.lastRun.getTime() > r.lastOk.getTime()))
            ? `The latest runs of "${name}" end with an error: ${r.error} It runs but cannot complete — fix the search (lookup, macro, permission).` +
              (changedRecently && s.updated
                ? ` It was changed at ${s.updated.toISOString().slice(11, 16)} UTC — check that change first.`
                : "")
            : r?.skipped
              ? `Runs of "${name}" were skipped: ${r.reason ?? "no reason recorded"}. ${sched && sched.value.condition !== "healthy" ? "The whole scheduler is behind — " : ""}too many searches due at once, or long-running ones.`
              : nowInterval && i.value && nowInterval > i.value
                ? `"${name}" now runs every ${nowInterval} min instead of every ${i.value} min. Approve the new schedule with a reason, or restore it.`
                : `"${name}" runs again or the problem is not visible in the last 24 h. Execution only — this does not check the detection logic.`;
  return { steps, conclusion };
}

// An expected log type is missing while the host may still report. The steps gather evidence for and against a
// shared cause; none of them decides whether the device or Splunk is at fault.
async function logTypeMissing(
  i: IssueRow,
  conn: NonNullable<Awaited<ReturnType<typeof loadSplunkTarget>>>,
): Promise<Pick<Investigation, "steps" | "conclusion">> {
  const { index, host, sourcetype } = splitLogtype(i.subject!);
  const limit = i.value ?? 30;
  // Another host counts as also missing this log type once it is past this pair's Late point (it stopped around the
  // same time), not only once it is past the full limit.
  const lateRow = await one<{ late: number | null }>(
    `SELECT b.late_minutes::float8 AS late FROM issues x JOIN baseline_items b ON b.id = x.baseline_item_id
     WHERE x.id = $1`,
    [i.id],
  );
  const sameTypeAfter = Math.min(limit, lateRow?.late ?? limit);
  const what = `${sourcetype} from ${host}`;
  const r = await readLatest(conn.target, index);
  if (!r.ok)
    return {
      steps: [
        {
          name: "Search the customer's Splunk",
          state: "fail",
          detail: `${r.kind.replace("_", " ")}: ${r.detail}`,
        },
      ],
      conclusion: `OpsX cannot search ${conn.name} right now, so it cannot tell whether ${what} arrives.`,
    };
  const now = Date.now();
  const fresh = (d: Date) => now - d.getTime() <= limit * 60_000;
  const mine = r.value.find(
    (l) => l.host === host && l.sourcetype === sourcetype,
  );
  const stoppedAt = mine?.last ?? null;
  const hostTypes = r.value.filter(
    (l) => l.host === host && l.sourcetype !== sourcetype,
  );
  const stillSent = hostTypes.filter((l) => fresh(l.last));
  const sameType = r.value.filter(
    (l) => l.sourcetype === sourcetype && l.host !== host,
  );
  const recent = (d: Date) => now - d.getTime() <= sameTypeAfter * 60_000;
  const sameMissing = sameType.filter((l) => !recent(l.last));
  const sameFresh = sameType.filter((l) => recent(l.last));
  const steps: Check[] = [
    {
      name: `When did ${what} last arrive?`,
      query: `${conn.name} · | tstats max(_time) where index="${index}" by host sourcetype · last 24 h`,
      state: stoppedAt ? "warn" : "fail",
      detail: stoppedAt
        ? `Last event ${ago(stoppedAt)} (${stoppedAt.toISOString()}); allowed ${limit} min.`
        : "No events of this log type from this host in the last 24 h.",
    },
    {
      name: `Is ${host} still sending other log types?`,
      query: `${conn.name} · same search, host="${host}"`,
      state: stillSent.length ? "ok" : "fail",
      detail: stillSent.length
        ? `Yes: ${stillSent.map((l) => `${l.sourcetype} (${ago(l.last)})`).join(", ")}.`
        : `No other log type from ${host} within ${limit} min — the whole host may have stopped.`,
    },
    {
      name: `Is ${sourcetype} missing on other hosts too?`,
      query: `${conn.name} · same search, sourcetype="${sourcetype}", other hosts`,
      state: !sameType.length ? "skip" : sameMissing.length ? "warn" : "ok",
      detail: !sameType.length
        ? `No other host in ${index} sends ${sourcetype}, so this cannot be compared.`
        : sameMissing.length
          ? `Also missing on ${sameMissing.map((l) => l.host).join(", ")}${sameFresh.length ? `; still arriving from ${sameFresh.length} other host(s)` : ""}. Several hosts losing one log type suggests a shared problem — not proof of where.`
          : `Still arriving from ${sameFresh.length} other host(s): the loss is limited to ${host}.`,
    },
  ];
  // A log type that first appeared on this host after the loss may be the same data under a new name.
  const spans = await readHostTypeSpans(conn.target, index, host);
  if (spans.ok) {
    const since = stoppedAt
      ? stoppedAt.getTime() - 10 * 60_000
      : now - 24 * 3_600_000;
    const appeared = spans.value.filter(
      (x) =>
        x.sourcetype !== sourcetype &&
        x.first.getTime() >= since &&
        x.first.getTime() > now - 23.5 * 3_600_000,
    );
    steps.push({
      name: `Did a new log type appear on ${host}?`,
      query: `${conn.name} · | tstats min(_time) max(_time) where index="${index}" host="${host}" by sourcetype · last 24 h`,
      state: appeared.length ? "warn" : "ok",
      detail: appeared.length
        ? `${appeared.map((x) => `${x.sourcetype} (first seen ${x.first.toISOString().slice(11, 16)} UTC)`).join(", ")} appeared around the time ${sourcetype} stopped — possibly the same data under a new name (an add-on update or a parsing change).`
        : `No new log type on ${host} since ${sourcetype} stopped.`,
    });
  } else
    steps.push({
      name: `Did a new log type appear on ${host}?`,
      state: "skip",
      detail: `Not read: ${spans.detail}`,
    });
  const parsing = await readParsing(conn.target);
  const warn = parsing.ok ? parsing.value.get(sourcetype) : undefined;
  steps.push({
    name: `Parsing warnings for ${sourcetype}?`,
    query: `${conn.name} · index=_internal DateParserVerbose / LineBreakingProcessor · last 60 min`,
    state: !parsing.ok
      ? "skip"
      : warn && warn.timestamp + warn.breaking > 0
        ? "warn"
        : "ok",
    detail: !parsing.ok
      ? `Not read: ${parsing.detail}`
      : warn && warn.timestamp + warn.breaking > 0
        ? `${warn.timestamp} timestamp and ${warn.breaking} line-breaking warning(s) in the last hour.`
        : "No parsing warnings for this log type in the last hour.",
  });
  // The pipeline hops for this host + log type (wrong time, forwarder, queues). Splunk's throughput metrics are per
  // host or per log type only, so they are not asked here.
  const pipe = await pipelineSteps(
    conn,
    index,
    {
      field: "host",
      value: host,
      and: { field: "sourcetype", value: sourcetype },
    },
    what,
  );
  steps.push(...pipe.steps);
  const lead = concludePipeline(pipe.findings);
  const scope = !stillSent.length
    ? `${host} sends nothing at all now, so this is more than one log type.`
    : sameMissing.length
      ? `${sourcetype} is also missing on ${sameMissing.length} other host(s): a shared problem is likely, but OpsX cannot see where (device settings, a collector or filter, or a parsing change).`
      : sameFresh.length
        ? `Other hosts still send ${sourcetype}, so the loss is limited to ${host}: check which log types ${host} is set to send.`
        : `${host} still sends ${stillSent.map((l) => l.sourcetype).join(", ")}; check which log types it is set to send.`;
  const renamed = steps.find(
    (x) => x.name.startsWith("Did a new log type") && x.state === "warn",
  );
  return {
    steps,
    conclusion:
      (lead ? `${lead} ` : "") +
      `${what} is missing${stoppedAt ? ` since ${stoppedAt.toISOString().slice(11, 16)} UTC` : " (no events in 24 h)"}. ${scope}` +
      (renamed
        ? ` A new log type appeared at the same time — check whether ${sourcetype} was renamed.`
        : ""),
  };
}

export async function runPlaybook(
  issueId: string,
  persist = true,
): Promise<Investigation | null> {
  const i = await one<IssueRow>(
    `SELECT i.id, i.key, i.opened_at, i.condition, i.evidence, i.connection_id, i.customer_id, b.kind, b.subject,
       b.expected_value::float8 AS value, c.timezone
     FROM issues i LEFT JOIN baseline_items b ON b.id = i.baseline_item_id LEFT JOIN customers c ON c.id = i.customer_id
     WHERE i.id = $1`,
    [issueId],
  );
  if (!i) return null;
  const id = choosePlaybook({
    kind: i.kind,
    evidence: i.evidence,
    health: !i.kind && !!i.connection_id,
    scheduler: !!i.key?.startsWith("scheduler:"),
  });
  if (!id) return null;
  let out: Pick<Investigation, "steps" | "conclusion">;
  try {
    out =
      id === "cannot_read"
        ? await cannotRead(i)
        : id === "source_silent"
          ? await sourceSilent(i)
          : id === "ingestion_over"
            ? await ingestionOver(i)
            : id === "data_pipeline"
              ? await dataPipelineFor(i)
              : id === "search_not_running"
                ? await searchNotRunning(i)
                : await splunkUnhealthy(i);
  } catch (e) {
    out = {
      steps: [],
      conclusion: `The investigation could not run: ${(e as Error).message}`,
    };
  }
  // Same idea for every playbook that has a Splunk to read: what did Splunk itself log when it started?
  let log: LogEvidence | null = null;
  if (
    id === "splunk_unhealthy" ||
    id === "source_silent" ||
    id === "data_pipeline"
  ) {
    const connId =
      i.connection_id ??
      (i.customer_id && i.subject
        ? await itemConnectionId(i.customer_id, i.kind ?? "", i.subject)
        : null);
    if (connId) {
      try {
        const r = await logAroundStart(
          connId,
          new Date(i.opened_at),
          id !== "splunk_unhealthy",
        );
        out.steps.push(r.step);
        log = r.log;
        if (log?.top.length)
          out.conclusion += ` Splunk's own log around the start: ${log.errorLines} error line(s), mostly ${log.top[0].area} (${log.top[0].component}).`;
      } catch (e) {
        out.steps.push({
          name: "Splunk's own log",
          state: "skip",
          detail: `Not read: ${(e as Error).message}`,
        });
      }
    }
  }
  const investigation: Investigation = {
    playbook: id,
    title: PLAYBOOKS[id].title,
    ...out,
    ...(log ? { log } : {}),
    next: nextChecks(id, out.conclusion),
    ranAt: new Date().toISOString(),
  };
  if (persist)
    await one(
      "UPDATE issues SET investigation = $2 WHERE id = $1 RETURNING id",
      [issueId, JSON.stringify(investigation)],
    );
  return investigation;
}
