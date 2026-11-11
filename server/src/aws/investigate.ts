import { dependencyOf, type OpsxContext } from "./resource360";
import type { Link, Row } from "./topology";

// AWS digital twin uses (plan §14 priority 6): what's different since a time, and the AWS evidence near an OpsX issue.
// Pure. Changes and events are AWS facts; correlation is time and relationship proximity only — "near this time",
// with both times shown, never "the cause".

export interface ChangeRow {
  type: string;
  resource_id: string;
  name: string | null;
  kind: string;
  at: string;
  region: string;
  fields: string[] | null;
  before: unknown;
  after: unknown;
  row_id: string | null;
}

// Net effect of the changes OpsX observed after a time: added, removed, or modified (with every field that changed).
// OpsX's history starts at its first read of each collector (a silent baseline), so earlier differences aren't known.
export function compareSince(changes: ChangeRow[]) {
  const by = new Map<string, ChangeRow[]>();
  for (const c of [...changes].sort((a, b) => a.at.localeCompare(b.at))) {
    const k = `${c.region}|${c.type}|${c.resource_id}`;
    by.set(k, [...(by.get(k) ?? []), c]);
  }
  const added: Array<ChangeRow & { changes: number }> = [];
  const removed: Array<ChangeRow & { changes: number }> = [];
  const modified: Array<
    ChangeRow & {
      changes: number;
      allFields: string[];
      first: unknown;
      last: unknown;
    }
  > = [];
  for (const list of by.values()) {
    const first = list[0]!;
    const last = list.at(-1)!;
    if (first.kind === "created" && last.kind === "deleted") continue; // came and went inside the window
    if (first.kind === "created") added.push({ ...last, changes: list.length });
    else if (last.kind === "deleted")
      removed.push({ ...last, changes: list.length });
    else
      modified.push({
        ...last,
        changes: list.length,
        allFields: [...new Set(list.flatMap((c) => c.fields ?? []))],
        first: first.before,
        last: last.after,
      });
  }
  return { added, removed, modified };
}

export interface Evidence {
  at: string;
  kind: "change" | "api_call" | "alarm" | "status" | "health";
  title: string;
  detail: string;
  source: string;
  resource: {
    row: string | null;
    type: string;
    id: string;
    name: string;
  } | null;
  minutesFromIssue: number | null;
}

// For each OpsX issue on a Splunk / server connection that points at an EC2 instance, the AWS evidence on that
// instance and what it depends on (volumes, subnet, security groups, …) from 2 hours before the issue to 15 minutes
// after, plus the instance's current status and alarms and AWS Health events in its Region.
export function correlateIssues(input: {
  issues: Array<{
    id: string;
    title: string;
    condition: string;
    connection_id: string | null;
    customer: string | null;
    opened_at: string;
    closed_at: string | null;
  }>;
  rows: Row[];
  links: Link[];
  opsx: OpsxContext;
  changes: ChangeRow[];
  events: Array<{
    event_id: string;
    event_time: string;
    event_name: string;
    actor: string | null;
    outcome: string;
    resources: Array<{ name: string }>;
    region: string;
  }>;
  before?: number; // minutes
  after?: number;
}) {
  const before = (input.before ?? 120) * 60_000;
  const after = (input.after ?? 15) * 60_000;
  const find = (t: string, id: string) =>
    input.rows.find((r) => r.type === t && r.resource_id === id);
  const ref = (t: string, id: string) => {
    const r = find(t, id);
    return { row: r?.id || null, type: t, id, name: r?.name || id };
  };
  const out = [];
  for (const issue of input.issues) {
    const conn = input.opsx.connections.find(
      (c) => c.id === issue.connection_id,
    );
    if (!conn) continue;
    const host = conn.host.trim().toLowerCase();
    const inst = input.rows.find(
      (r) =>
        r.type === "ec2_instance" &&
        (r.config.privateIp === host ||
          r.resource_id === host ||
          input.rows.some(
            (e) =>
              e.type === "network_interface" &&
              e.config.attachedInstance === r.resource_id &&
              e.config.privateIp === host,
          )),
    );
    if (!inst) continue;
    // The instance and everything it depends on (2 steps), from AWS relationships.
    const scope = new Map<string, { type: string; id: string }>([
      [
        `ec2_instance:${inst.resource_id}`,
        { type: "ec2_instance", id: inst.resource_id },
      ],
    ]);
    for (let step = 0; step < 2; step++)
      for (const l of input.links) {
        const d = dependencyOf(l);
        if (d && scope.has(`${d.dependent.type}:${d.dependent.id}`))
          scope.set(`${d.dependency.type}:${d.dependency.id}`, d.dependency);
      }
    const t0 = Date.parse(issue.opened_at);
    const near = (iso: string) => {
      const t = Date.parse(iso);
      return t >= t0 - before && t <= t0 + after;
    };
    const mins = (iso: string) => Math.round((Date.parse(iso) - t0) / 60_000);
    const ev: Evidence[] = [];
    for (const c of input.changes)
      if (scope.has(`${c.type}:${c.resource_id}`) && near(c.at))
        ev.push({
          at: c.at,
          kind: "change",
          title: `${c.name || c.resource_id} ${c.kind}`,
          detail: (c.fields ?? []).slice(0, 6).join(", "),
          source: "OpsX saw the configuration differ between two AWS reads",
          resource: ref(c.type, c.resource_id),
          minutesFromIssue: mins(c.at),
        });
    for (const e of input.events) {
      const target = [...scope.values()].find((x) =>
        e.resources.some((r) => x.id === r.name || r.name.endsWith(`/${x.id}`)),
      );
      if (target && near(e.event_time))
        ev.push({
          at: e.event_time,
          kind: "api_call",
          title: `${e.event_name}${e.outcome === "failed" ? " (refused)" : ""}`,
          detail: `by ${e.actor ?? "unknown"}`,
          source: "CloudTrail (cloudtrail:LookupEvents)",
          resource: ref(target.type, target.id),
          minutesFromIssue: mins(e.event_time),
        });
    }
    for (const l of input.links.filter(
      (x) => x.relation === "monitors" && scope.has(`${x.to_type}:${x.to_id}`),
    )) {
      const a = find("cloudwatch_alarm", l.from_id);
      if (a && a.state === "ALARM")
        ev.push({
          at: a.status?.since ?? a.observed_at,
          kind: "alarm",
          title: `Alarm ${a.name} in ALARM`,
          detail: a.status?.reason ?? "",
          source: "CloudWatch (cloudwatch:DescribeAlarms)",
          resource: ref("cloudwatch_alarm", a.resource_id),
          minutesFromIssue: a.status?.since ? mins(a.status.since) : null,
        });
    }
    const st = inst.status as {
      instanceStatus?: string;
      systemStatus?: string;
    } | null;
    if (
      st &&
      (st.instanceStatus === "impaired" || st.systemStatus === "impaired")
    )
      ev.push({
        at: inst.observed_at,
        kind: "status",
        title: "EC2 status check failing now",
        detail: `instance ${st.instanceStatus} · system ${st.systemStatus}`,
        source: "EC2 (ec2:DescribeInstanceStatus)",
        resource: ref("ec2_instance", inst.resource_id),
        minutesFromIssue: null,
      });
    for (const h of input.rows.filter(
      (r) =>
        r.type === "health_event" &&
        (r.region === inst.region || r.region === "global"),
    )) {
      const start = h.config.start ? Date.parse(h.config.start) : NaN;
      const end = h.config.end ? Date.parse(h.config.end) : Infinity;
      if (Number.isFinite(start) && start <= t0 + after && end >= t0 - before)
        ev.push({
          at: h.config.start,
          kind: "health",
          title: `AWS Health: ${h.config.service ?? ""} ${h.name}`,
          detail: `${h.state ?? ""} · ${h.config.scope === "ACCOUNT_SPECIFIC" ? "about this account" : "AWS service event"}`,
          source: "AWS Health (health:DescribeEvents)",
          resource: null,
          minutesFromIssue: mins(h.config.start),
        });
    }
    ev.sort((a, b) => a.at.localeCompare(b.at));
    out.push({
      issue: {
        id: issue.id,
        title: issue.title,
        condition: issue.condition,
        customer: issue.customer,
        openedAt: issue.opened_at,
        closedAt: issue.closed_at,
      },
      connection: { id: conn.id, name: conn.name, kind: conn.kind },
      instance: {
        row: inst.id,
        id: inst.resource_id,
        name: inst.name || inst.resource_id,
        region: inst.region,
      },
      matched: `OpsX connection host ${conn.host} = ${inst.config.privateIp === host ? "the instance's private IP" : "the instance"} (ec2:DescribeInstances)`,
      scope: scope.size,
      evidence: ev,
      verdict: ev.length
        ? `${ev.length} AWS item(s) on this instance or what it depends on, near the time the issue opened. Time proximity only: OpsX doesn't claim a cause.`
        : "Nothing in the AWS reads (changes, API calls, alarms, status checks, AWS Health) on this instance or what it depends on near the time the issue opened. The cause is likely not visible in AWS configuration: look at Splunk, the data or the network outside AWS.",
    });
  }
  return out;
}
