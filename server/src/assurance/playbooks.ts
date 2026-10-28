import { one } from "../db";
import { readLatest, readUsageBreakdown } from "../connectors/splunk-reads";
import { open } from "../security/secretbox";
import { Check, runDoctor } from "../setup/doctor";
import { splitSource } from "./baseline";
import { dayStart } from "./checks";
import { loadSplunkTarget } from "./discovery";
import { explainUsage } from "./investigate";

// Playbooks: read-only investigations OpsX runs by itself when an issue opens (and again on request).
// Each one narrows down where the problem is and ends with a plain conclusion. Nothing is changed anywhere.

export const PLAYBOOKS = {
  cannot_read: {
    title: "OpsX cannot read the evidence",
    when: "A check is Unknown because a connection failed",
    steps: [
      "Run the Connection Doctor again: DNS, network, TLS, login, permission, test search",
      "Name the first failing step and its fix",
    ],
  },
  source_silent: {
    title: "A source stopped sending",
    when: "A host, sourcetype or index check is Broken",
    steps: [
      "When did this source last send?",
      "Is the rest of the index still arriving? (one source vs the whole feed)",
      "Is the customer's Splunk healthy?",
    ],
  },
  ingestion_over: {
    title: "Ingestion over the allowance",
    when: "The daily ingestion allowance is Degraded or Broken",
    steps: [
      "What makes up today's usage (by sourcetype and host, vs the same time yesterday)?",
      "Is the last full hour still above the even pace for the allowance?",
    ],
  },
  splunk_unhealthy: {
    title: "Splunk reports a problem",
    when: "Splunk's health report is red or yellow",
    steps: [
      "Which features are red or yellow, and Splunk's own reasons",
      "Disk: free space vs Splunk's 5 GB search minimum",
      "CPU and memory",
    ],
  },
} as const;
export type PlaybookId = keyof typeof PLAYBOOKS;

export interface Investigation {
  playbook: PlaybookId;
  title: string;
  steps: Check[];
  conclusion: string;
  ranAt: string;
}

export function choosePlaybook(i: {
  kind: string | null;
  evidence: string;
  health: boolean;
}): PlaybookId | null {
  if (i.evidence === "integration_failed") return "cannot_read";
  if (i.health) return "splunk_unhealthy";
  if (i.kind === "ingestion_allowance") return "ingestion_over";
  if (i.kind?.startsWith("telemetry_")) return "source_silent";
  return null;
}

// --- Conclusions (pure, tested) --------------------------------------------------------------

export function concludeSilent(input: {
  source: string;
  index: string;
  wholeIndex: boolean;
  freshOthers: number;
  totalOthers: number;
  splunk: string | null;
}): string {
  const { source, index, freshOthers, totalOthers, splunk } = input;
  if (splunk === "broken" || splunk === "degraded")
    return `Splunk itself reports problems (${splunk}). Check the Splunk health issue first — it can stop data from being indexed.`;
  if (input.wholeIndex || freshOthers === 0)
    return `The whole feed into ${index} stopped${totalOthers ? ` (none of ${totalOthers} sources sent data in 15 min)` : ""} while Splunk ${splunk === "healthy" ? "is healthy" : "health is not known"}. Look at the data path into Splunk (HEC, forwarder, network, the sender or simulator), not at one host.`;
  return `Only ${source} stopped: ${freshOthers} of ${totalOthers} other sources in ${index} still send, and Splunk ${splunk === "healthy" ? "is healthy" : "health is not known"}. Look at that sender: the host, its agent or forwarder, or the simulator for this source.`;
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

// --- Runners ---------------------------------------------------------------------------------

interface IssueRow {
  id: string;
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
      ? await ownConnectionId(
          i.customer_id,
          i.kind?.startsWith("telemetry_") && i.kind !== "telemetry_index"
            ? splitSource(i.subject).index
            : i.subject,
        )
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
    ciphertext: string | null;
  }>(
    `SELECT k.name, k.host, k.port, k.use_tls, k.kind, k.username, k.tls_fingerprint, s.ciphertext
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
  const health = await fact<{ condition: string; explanation: string }>(
    conn.id,
    "health_report",
  );
  const splunk = health?.value.condition ?? null;
  const steps: Check[] = [
    {
      name: `When did ${source} last send?`,
      state: last ? "warn" : "fail",
      detail: last
        ? `Last event ${ago(last)} (${last.toISOString()}).`
        : "No events in the last 24 h.",
    },
    wholeIndex
      ? {
          name: "Is any source in the index still sending?",
          state: freshOthers ? "ok" : "fail",
          detail: `${freshOthers} of ${others.length} host/sourcetype pairs sent data in the last 15 min.`,
        }
      : {
          name: `Is the rest of ${index} still arriving?`,
          state: freshOthers ? "ok" : "fail",
          detail: `${freshOthers} of ${others.length} other host/sourcetype pairs sent data in the last 15 min.`,
        },
    {
      name: `Is ${conn.name} healthy?`,
      state:
        splunk === "healthy"
          ? "ok"
          : splunk === "broken"
            ? "fail"
            : splunk
              ? "warn"
              : "skip",
      detail: health
        ? `${health.value.explanation} (read ${ago(health.observed_at)})`
        : "Health report not read yet.",
    },
  ];
  return {
    steps,
    conclusion: concludeSilent({
      source,
      index,
      wholeIndex,
      freshOthers,
      totalOthers: others.length,
      splunk,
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
        state: "warn",
        detail: why.summary,
      },
      {
        name: "Is the last full hour above the even pace?",
        state: above === null ? "skip" : above ? "warn" : "ok",
        detail: lastHour
          ? `${lastHour.mib} MiB in the hour from ${lastHour.start}; even pace for ${i.value} MiB/day is ${Math.round(pace * 100) / 100} MiB/h.`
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

export async function runPlaybook(
  issueId: string,
): Promise<Investigation | null> {
  const i = await one<IssueRow>(
    `SELECT i.id, i.condition, i.evidence, i.connection_id, i.customer_id, b.kind, b.subject,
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
            : await splunkUnhealthy(i);
  } catch (e) {
    out = {
      steps: [],
      conclusion: `The investigation could not run: ${(e as Error).message}`,
    };
  }
  const investigation: Investigation = {
    playbook: id,
    title: PLAYBOOKS[id].title,
    ...out,
    ranAt: new Date().toISOString(),
  };
  await one("UPDATE issues SET investigation = $2 WHERE id = $1 RETURNING id", [
    issueId,
    JSON.stringify(investigation),
  ]);
  return investigation;
}
