import { one } from "../db";
import {
  readBlockedQueues,
  readDelay,
  readDrops,
  readLagBySource,
  readParsing,
  readThruput,
  SourceFilter,
} from "../connectors/blindspots";
import type { Check } from "../setup/doctor";
import { ConnectionTarget } from "./discovery";

// Data pipeline analysis: walk the path data takes into Splunk (sender → forwarder → received → queues →
// indexed with the right time) and name the first point where it breaks. Read-only. Conclusions are pure.

export interface PipelineFindings {
  source: string;
  // Events of this source indexed in the last 30 min (by index time), whatever their event time.
  indexedRecently: number | null;
  // Of those: stamped > 5 min in the future, or > 1 day old; median delay in minutes.
  wrongTime: { future: number; old: number; p50Minutes: number } | null;
  // Splunk's throughput metrics listed this source in the last 15 min (null = not listed, proves nothing).
  received: boolean | null;
  // The forwarder with the same host name, if Splunk knows one (null minutes = not seen in 24 h).
  forwarder: { name: string; minutesSince: number | null } | null;
  blockedQueues: string[] | null;
}

// The first broken point on the path, or null when the pipeline shows no cause.
export function concludePipeline(f: PipelineFindings): string | null {
  const n = f.indexedRecently ?? 0;
  if (n > 0 && f.wrongTime) {
    const { future, old, p50Minutes } = f.wrongTime;
    if (future >= n / 2)
      return `${f.source} is not silent: ${n} events were indexed in the last 30 min, but they are stamped in the future. A clock or time-zone setting on the sender is wrong — searches and detections by time miss them.`;
    if (old >= n / 2 || p50Minutes > 60)
      return `${f.source} is not silent: ${n} events were indexed in the last 30 min, but they are stamped about ${p50Minutes >= 120 ? `${Math.round(p50Minutes / 60)} h` : `${p50Minutes} min`} in the past. A backlog, a replay or a time-zone setting is wrong — searches and detections by time miss them.`;
  }
  if (f.blockedQueues?.length)
    return `Splunk's ${f.blockedQueues.join(", ")} queue${f.blockedQueues.length > 1 ? "s are" : " is"} blocked: data reaches Splunk but cannot be indexed. Check disk, indexing load and splunkd.log on that server.`;
  if (
    f.forwarder &&
    (f.forwarder.minutesSince === null || f.forwarder.minutesSince > 15)
  )
    return `Forwarder ${f.forwarder.name} has not connected to Splunk ${f.forwarder.minutesSince === null ? "in 24 h" : `for ${f.forwarder.minutesSince} min`}: the stop is on the sender side (the host, its forwarder, or the network to Splunk).`;
  if (f.received === true && n === 0)
    return `Splunk still receives data for ${f.source}, but nothing is indexed under it: check index routing (a wrong index or sourcetype) and parsing.`;
  return null;
}

const minutesSince = (d: string | Date | null | undefined) =>
  d
    ? Math.max(0, Math.round((Date.now() - new Date(d).getTime()) / 60_000))
    : null;

async function forwardersOf(connectionId: string) {
  const f = await one<{
    value: { forwarders?: Array<{ name: string; last: string }> };
    observed_at: Date;
  }>(
    "SELECT value, observed_at FROM discovered_facts WHERE connection_id = $1 AND kind = 'host_metrics'",
    [connectionId],
  );
  return f?.value.forwarders ?? null;
}

// The pipeline hops for one source (or a whole index) — the steps and the findings behind the conclusion.
export async function pipelineSteps(
  conn: ConnectionTarget,
  index: string,
  filter: SourceFilter | null,
  source: string,
): Promise<{ steps: Check[]; findings: PipelineFindings }> {
  const steps: Check[] = [];
  const findings: PipelineFindings = {
    source,
    indexedRecently: null,
    wrongTime: null,
    received: null,
    forwarder: null,
    blockedQueues: null,
  };
  const d = await readDelay(conn.target, index, 30, filter);
  if (d.ok) {
    const v = d.value;
    findings.indexedRecently = v.count;
    if (v.count)
      findings.wrongTime = {
        future: v.future,
        old: v.old,
        p50Minutes: Math.round((v.p50Seconds ?? 0) / 60),
      };
    steps.push({
      name: "Still indexed, but with the wrong time?",
      query: `${conn.name} · ${source} · _index_earliest=-30m · event time vs index time`,
      state: !v.count
        ? "ok"
        : v.future + v.old >= v.count / 2 || (v.p50Seconds ?? 0) > 3600
          ? "fail"
          : "ok",
      detail: !v.count
        ? "Nothing indexed in the last 30 min — the data really stopped (not a timestamp problem)."
        : `${v.count} event(s) indexed in the last 30 min; median delay ${Math.round((v.p50Seconds ?? 0) / 60)} min, ${v.future} stamped in the future, ${v.old} more than a day old.`,
    });
  } else
    steps.push({
      name: "Still indexed, but with the wrong time?",
      state: "skip",
      detail: `Not read: ${d.detail}`,
    });

  // Throughput metrics are per host or per log type: not asked for a host + log type pair.
  if (!filter?.and && (filter || index)) {
    const kind = filter ? filter.field : "index";
    const r = await readThruput(
      conn.target,
      kind,
      filter ? filter.value : index,
    );
    // Under 1 KB in 15 min is leftovers from before it stopped, or nothing: no proof either way (seen live: "Yes: 0 KB").
    const kb = r.ok && r.value ? r.value.kb : null;
    findings.received = kb === null ? null : kb >= 1 ? true : null;
    steps.push({
      name: "Did Splunk receive it?",
      query: `${conn.name} · metrics.log per_${kind}_thruput · last 15 min`,
      state: kb !== null && kb >= 1 ? "ok" : "skip",
      detail: !r.ok
        ? `Not read: ${r.detail}`
        : kb !== null && kb >= 1
          ? `Yes: ${Math.round(kb)} KB received in the last 15 min.`
          : kb !== null
            ? "Under 1 KB in the last 15 min — leftovers from before it stopped, or nothing; this proves nothing either way."
            : "Not in Splunk's throughput metrics (Splunk lists only its busiest sources), so this proves nothing either way.",
    });
  }

  const fw = await forwardersOf(conn.id);
  if (filter?.field === "host" && fw) {
    const mine = fw.find(
      (x) => x.name.toLowerCase() === filter.value.toLowerCase(),
    );
    if (mine)
      findings.forwarder = {
        name: mine.name,
        minutesSince: minutesSince(mine.last),
      };
    steps.push({
      name: "Is its forwarder connected?",
      query: `${conn.name} · metrics.log tcpin_connections · last 24 h`,
      state: !mine
        ? "skip"
        : (findings.forwarder!.minutesSince ?? 9999) > 15
          ? "fail"
          : "ok",
      detail: !mine
        ? "No forwarder with this host name connects to Splunk (it may send through HEC or another forwarder)."
        : `Forwarder ${mine.name} last connected ${findings.forwarder!.minutesSince} min ago.`,
    });
  }

  const q = await readBlockedQueues(conn.target);
  findings.blockedQueues = q.ok
    ? q.value.filter((x) => x.blocked > 0).map((x) => x.name)
    : null;
  steps.push({
    name: "Is a Splunk queue blocked?",
    query: `${conn.name} · metrics.log group=queue blocked=true · last 15 min`,
    state: !q.ok ? "skip" : findings.blockedQueues!.length ? "fail" : "ok",
    detail: !q.ok
      ? `Not read: ${q.detail}`
      : findings.blockedQueues!.length
        ? `Blocked: ${q.value.map((x) => `${x.name} (${x.blocked}×)`).join(", ")}.`
        : "No queue reported blocked.",
  });
  return { steps, findings };
}

// --- Data Pipeline Analysis playbook: volume drop, data quality, forwarder lost ----------------------

// Late by the same amount every time (median close to the 95th percentile, at least 30 min): a clock or
// time-zone offset, not a slow or batched delivery.
export function constantOffset(x: {
  p50Seconds: number | null;
  p95Seconds: number | null;
}): boolean {
  const p50 = x.p50Seconds ?? 0;
  const p95 = x.p95Seconds ?? 0;
  return p95 >= 1800 && p50 >= 0.8 * p95;
}
const offsetText = (s: number) =>
  s >= 5400 ? `${Math.round(s / 3600)} h` : `${Math.round(s / 60)} min`;

export async function dataPipeline(
  kind: string,
  subject: string,
  conn: ConnectionTarget,
): Promise<{ steps: Check[]; conclusion: string }> {
  if (kind === "telemetry_volume") {
    const r = await readDrops(conn.target, subject);
    const drops = r.ok
      ? r.value.filter((x) => x.before > x.now).slice(0, 3)
      : [];
    const p = await pipelineSteps(conn, subject, null, subject);
    const steps: Check[] = [
      {
        name: "Which sources dropped?",
        query: `${conn.name} · | tstats count where index="${subject}" by host sourcetype · last full hour vs same hour yesterday`,
        state: !r.ok ? "skip" : drops.length ? "warn" : "ok",
        detail: !r.ok
          ? `Not read: ${r.detail}`
          : drops.length
            ? drops
                .map(
                  (x) =>
                    `${x.host} / ${x.sourcetype}: ${x.before.toLocaleString("en-US")} → ${x.now.toLocaleString("en-US")}`,
                )
                .join(" · ")
            : "No single host or log type sends less than at the same hour yesterday.",
      },
      ...p.steps.filter((s) => s.name === "Is a Splunk queue blocked?"),
    ];
    const pipe = concludePipeline({
      ...p.findings,
      wrongTime: null,
      received: null,
    });
    const top = drops[0];
    const total = r.ok ? r.value.reduce((n, x) => n + x.before - x.now, 0) : 0;
    return {
      steps,
      conclusion:
        pipe ??
        (top
          ? `${subject} sends less than normal, mostly ${top.host} (${top.sourcetype}): ${top.now.toLocaleString("en-US")} events in the last hour against ${top.before.toLocaleString("en-US")} at the same hour yesterday${total > 0 && top.before - top.now < total * 0.6 ? `; others dropped too` : ""}. Check that sender first.`
          : `${subject} sends less than normal, but no single source explains it against yesterday. Look at the whole data path into Splunk.`),
    };
  }
  if (kind === "telemetry_quality") {
    const lag = await readLagBySource(conn.target, subject);
    const parsing = await readParsing(conn.target);
    const worst = lag.ok ? lag.value[0] : undefined;
    const parse = parsing.ok
      ? [...parsing.value.entries()]
          .sort(
            (a, b) =>
              b[1].timestamp + b[1].breaking - (a[1].timestamp + a[1].breaking),
          )
          .slice(0, 3)
      : [];
    const steps: Check[] = [
      {
        name: "Which source is late or has a wrong clock?",
        query: `${conn.name} · index="${subject}" _index_earliest=-60m · delay by host and sourcetype`,
        state: !lag.ok
          ? "skip"
          : worst &&
              (worst.future || worst.old || (worst.p95Seconds ?? 0) > 900)
            ? "warn"
            : "ok",
        detail: !lag.ok
          ? `Not read: ${lag.detail}`
          : lag.value.length
            ? lag.value
                .slice(0, 3)
                .map(
                  (x) =>
                    `${x.host} / ${x.sourcetype}: 95% within ${Math.round((x.p95Seconds ?? 0) / 60)} min${x.future ? `, ${x.future} in the future` : ""}${x.old ? `, ${x.old} > 1 day old` : ""}`,
                )
                .join(" · ")
            : "Nothing indexed in the last 60 min.",
      },
      {
        name: "Parsing warnings by log type",
        query: `${conn.name} · splunkd.log DateParserVerbose / LineBreakingProcessor / AggregatorMiningProcessor · last 60 min`,
        state: !parsing.ok ? "skip" : parse.length ? "warn" : "ok",
        detail: !parsing.ok
          ? `Not read: ${parsing.detail}`
          : parse.length
            ? parse
                .map(
                  ([st, v]) =>
                    `${st}: ${v.timestamp} timestamp, ${v.breaking} event breaking`,
                )
                .join(" · ")
            : "No parsing warnings.",
      },
    ];
    const conclusion = !worst
      ? `Nothing from ${subject} was indexed in the last hour; see the "keeps arriving" check.`
      : worst.future
        ? `${worst.host} (${worst.sourcetype}) sends events stamped in the future: its clock or time-zone setting is wrong. Searches and detections by time miss them.`
        : worst.old
          ? `${worst.host} (${worst.sourcetype}) sends events more than a day old: a backlog, a replay or a time-zone setting. Searches by time miss them.`
          : constantOffset(worst)
            ? `${worst.host} (${worst.sourcetype}) is stamped a constant ${offsetText(worst.p50Seconds ?? 0)} behind: almost every event has the same delay, which points to a clock or time-zone setting on the sender (for example UTC vs UTC+3), not to slow delivery. Searches and detections by time miss them.`
            : parse.length
              ? `Splunk cannot parse ${parse[0][0]} cleanly (${parse[0][1].timestamp} timestamp, ${parse[0][1].breaking} event-breaking warnings): check its sourcetype settings (TIME_FORMAT, LINE_BREAKER).`
              : `${worst.host} (${worst.sourcetype}) is the latest: 95% of its events arrive within ${Math.round((worst.p95Seconds ?? 0) / 60)} min. Check that sender's batching, forwarder queue or network.`;
    return { steps, conclusion };
  }
  // Forwarder lost.
  const fw = (await forwardersOf(conn.id)) ?? [];
  const mine = fw.find((x) => x.name.toLowerCase() === subject.toLowerCase());
  const others = fw.filter((x) => x !== mine);
  const othersUp = others.filter((x) => (minutesSince(x.last) ?? 9999) <= 15);
  const q = await readBlockedQueues(conn.target);
  const blocked = q.ok
    ? q.value.filter((x) => x.blocked > 0).map((x) => x.name)
    : [];
  const steps: Check[] = [
    {
      name: `When did ${subject} last connect?`,
      query: `${conn.name} · metrics.log tcpin_connections · last 24 h`,
      state: "fail",
      detail: mine
        ? `Last connection ${minutesSince(mine.last)} min ago.`
        : "Not connected in the last 24 h.",
    },
    {
      name: "Are the other forwarders connected?",
      query: `${conn.name} · same metrics, last 15 min`,
      state: !others.length ? "skip" : othersUp.length ? "ok" : "fail",
      detail: others.length
        ? `${othersUp.length} of ${others.length} other forwarder(s) connected in the last 15 min.`
        : "No other forwarder sends to this Splunk.",
    },
    {
      name: "Is a Splunk queue blocked?",
      query: `${conn.name} · metrics.log group=queue blocked=true · last 15 min`,
      state: !q.ok ? "skip" : blocked.length ? "fail" : "ok",
      detail: !q.ok
        ? `Not read: ${q.detail}`
        : blocked.length
          ? `Blocked: ${blocked.join(", ")}.`
          : "No queue reported blocked.",
    },
  ];
  return {
    steps,
    conclusion: blocked.length
      ? `Splunk's ${blocked.join(", ")} queue is blocked, which can stop forwarders from sending. Fix Splunk first.`
      : others.length && !othersUp.length
        ? `No forwarder is connected to ${conn.name}: look at Splunk's receiving port (usually 9997), its certificate or the network — not at one host.`
        : `Only ${subject} stopped connecting while ${othersUp.length} other forwarder(s) still send: look at that host (forwarder service, its outputs settings, the network to Splunk).`,
  };
}
