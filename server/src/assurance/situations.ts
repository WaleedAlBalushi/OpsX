// Situations: which open issues share one probable root cause, which one is the cause, and what it harms.
// Pure — no I/O. Explicit rules only: two issues belong together when they started within 30 minutes of each
// other AND sit on the same path (the same Splunk, forwarder, host or index). The highest broken link on the path
// is the probable root cause; everything below it is an effect. Correlate.ts stores and notifies the result.

import { indexOfItem, splitLogtype, splitSource } from "./baseline";
import type { Condition } from "./checks";

export const WINDOW_MINUTES = 30;

// Top of the path first: a problem higher up explains the problems below it.
export const LEVELS = [
  "opsx",
  "access",
  "server",
  "forwarder",
  "source",
  "signal",
  "search",
  "allowance",
] as const;
export type Level = (typeof LEVELS)[number];
export const LEVEL_LABEL: Record<Level, string> = {
  opsx: "OpsX itself",
  access: "OpsX access to Splunk",
  server: "Splunk server",
  forwarder: "Forwarder",
  source: "Source",
  signal: "Volume or quality",
  search: "Scheduled search",
  allowance: "Licence allowance",
};
const rank = (l: Level) => LEVELS.indexOf(l);

export interface Member {
  id: string;
  title: string;
  condition: Condition;
  evidence: string;
  explanation: string;
  customerId: string | null;
  connectionId: string | null;
  // Baseline kind and subject; both null for a Splunk health issue.
  kind: string | null;
  subject: string | null;
  openedAt: Date;
  situationId: string | null;
  pinned: boolean;
  // Splunk health issue only: the features that are not green (from the health report).
  notGreen?: string[];
  // Reporting check only: Late (needs a check), not yet Not reporting.
  late?: boolean;
  // A Splunk server issue about its search scheduler (R2), not its health report.
  scheduler?: boolean;
  // An OpsX alarm on AWS facts (issue key "aws:…": status check, CloudWatch alarm, finding, unreadable check, budget).
  // It has no baseline kind either, but it is not a Splunk health report: its cause and impact are worded for AWS.
  aws?: boolean;
}

export interface Node extends Member {
  level: Level;
  index: string | null;
  host: string | null;
  forwarder: string | null;
}

const SOURCE_KINDS = [
  "telemetry_index",
  "telemetry_host",
  "telemetry_sourcetype",
  "telemetry_logtype",
];
const LOGTYPE = "telemetry_logtype";

export function nodeOf(m: Member): Node {
  const level: Level =
    m.evidence === "integration_failed"
      ? "access"
      : m.kind === null
        ? "server"
        : m.kind === "telemetry_forwarder"
          ? "forwarder"
          : SOURCE_KINDS.includes(m.kind)
            ? "source"
            : m.kind === "telemetry_volume" || m.kind === "telemetry_quality"
              ? "signal"
              : m.kind === "scheduled_search"
                ? "search"
                : "allowance";
  return {
    ...m,
    level,
    index: m.kind && m.subject ? indexOfItem(m.kind, m.subject) : null,
    host:
      m.kind === "telemetry_host" && m.subject
        ? splitSource(m.subject).value
        : m.kind === LOGTYPE && m.subject
          ? splitLogtype(m.subject).host
          : null,
    forwarder: m.kind === "telemetry_forwarder" ? m.subject : null,
  };
}

// Parts of Splunk's health report that sit on the data path (receive → parse → queue → index → disk). Only these
// explain a silent source. Seen live: IOWait went yellow, then red, while the hosts had simply stopped sending — a
// busy disk slows Splunk but does not stop data, so its colour alone never makes it the cause.
const DATA_PATH_FEATURE =
  /forward|input|reader|event collector|ingest|index processor|indexer|bucket|disk|queue|tcp|splunk-?2-?splunk/i;

export function serverOnDataPath(n: Pick<Member, "notGreen">): boolean {
  return (n.notGreen ?? []).some((f) => DATA_PATH_FEATURE.test(f));
}

// "fw01.corp.local" and "FW01" are the same machine.
const shortHost = (h: string) => h.toLowerCase().split(".")[0];

const OWN_SEARCH_CAUSE =
  /is disabled|no longer exists|no longer scheduled|runs less often|Last error:|ended with an error/;
const ownSearchCause = (n: Node) =>
  n.level === "search" && OWN_SEARCH_CAUSE.test(n.explanation);

// How two issues are linked, or null when nothing OpsX holds links them. The label says how OpsX knows.
export function linkBetween(a: Node, b: Node): string | null {
  const together =
    Math.abs(a.openedAt.getTime() - b.openedAt.getTime()) <=
    WINDOW_MINUTES * 60_000;
  if (a.level === "access" || b.level === "access") {
    if (a.level !== b.level) return null;
    // Open "cannot read" alarms of one Splunk are one current problem, whenever each first opened.
    if (a.connectionId && a.connectionId === b.connectionId)
      return "same Splunk, OpsX cannot read it";
    return together ? "several Splunks unreadable at the same time" : null;
  }
  if (!together) return null;
  if (!a.connectionId || a.connectionId !== b.connectionId) return null;
  const [up, down] = rank(a.level) <= rank(b.level) ? [a, b] : [b, a];
  // Scheduled searches (R2) link only to each other and to the same Splunk's scheduler: a search not running does
  // not stop data, and missing data is not why a search is skipped.
  // A search with its own clear cause (disabled, deleted, unscheduled, slower schedule, its own error) is not
  // explained by anything shared; only skipped or silently stopped searches can share the scheduler as a cause.
  if (up.level === "search" || down.level === "search") {
    if (ownSearchCause(up) || ownSearchCause(down)) return null;
    if (up.level === "search")
      return "skipped or stopped together on the same Splunk";
    return up.level === "server" && up.scheduler
      ? "same search scheduler"
      : null;
  }
  if (up.scheduler || down.scheduler)
    return up.level === "server" && down.level === "server"
      ? "on this Splunk server"
      : null;
  if (up.level === "allowance" || down.level === "allowance") return null;
  if (up.level === "server") {
    if (down.level === "server") return "on this Splunk server";
    return serverOnDataPath(up) ? "on this Splunk server" : null;
  }
  if (up.level === "forwarder") {
    if (down.level === "forwarder") return "forwarders lost together";
    if (
      down.host &&
      up.forwarder &&
      shortHost(down.host) === shortHost(up.forwarder)
    )
      return "same host";
    return down.level === "source" || down.kind === "telemetry_volume"
      ? "same Splunk, same time"
      : null;
  }
  if (up.level === "source") {
    if (down.level === "source")
      return up.index && up.index === down.index
        ? "same index"
        : "stopped together on the same Splunk";
    return down.kind === "telemetry_volume" && up.index === down.index
      ? "same index"
      : null;
  }
  // Both volume or quality.
  if (up.index && up.index === down.index) return "same index";
  return up.kind === "telemetry_quality" && down.kind === "telemetry_quality"
    ? "same Splunk, same time"
    : null;
}

// The highest link on the path; on the same level the broader one (a whole index before one of its hosts), then
// the one that started first.
export function rootOf(nodes: Node[]): Node {
  // The connection's own health check, then a whole index, then single sources.
  const broad = (n: Node) =>
    n.kind === null ? 0 : n.kind === "telemetry_index" ? 1 : 2;
  return [...nodes].sort(
    (a, b) =>
      rank(a.level) - rank(b.level) ||
      broad(a) - broad(b) ||
      a.openedAt.getTime() - b.openedAt.getTime() ||
      a.id.localeCompare(b.id),
  )[0];
}

// Where each open issue belongs, worked out again every cycle from the current alarms: an alarm can change while it
// is open (a silent source becomes "cannot read" when OpsX loses access), so yesterday's grouping is not trusted.
// Linked issues form one group (chains of links count). Ids stay stable: each group keeps the existing situation
// that holds most of its issues (the older one on a tie); a situation whose issues all moved into another group
// is recorded as merged into it, never as resolved. A person's split or merge (pinned issues) is never undone:
// pinned issues stay in their situation and two situations a person kept apart are never joined.
export interface Placement {
  // issue id → situation id, or "new:<n>" for a situation to create
  place: Map<string, string>;
  merges: Array<{ from: string; into: string }>;
}

export function placeIssues(nodes: Node[]): Placement {
  const parent = new Map(nodes.map((n) => [n.id, n.id]));
  const find = (id: string): string => {
    while (parent.get(id) !== id) id = parent.get(id)!;
    return id;
  };
  // The pinned situation a group is tied to, if any (at most one).
  const pinnedOf = new Map<string, string | null>(
    nodes.map((n) => [n.id, n.pinned ? n.situationId : null]),
  );
  const ordered = [...nodes].sort(
    (a, b) =>
      a.openedAt.getTime() - b.openedAt.getTime() || a.id.localeCompare(b.id),
  );
  // A person's grouping first: pinned issues of one situation stay together even when no rule links them.
  const firstPinned = new Map<string, string>();
  for (const n of ordered)
    if (n.pinned && n.situationId) {
      const head = firstPinned.get(n.situationId);
      if (head) parent.set(n.id, head);
      else firstPinned.set(n.situationId, n.id);
    }
  for (let i = 0; i < ordered.length; i++)
    for (let j = i + 1; j < ordered.length; j++) {
      const [x, y] = [ordered[i], ordered[j]];
      if (!linkBetween(x, y)) continue;
      const [rx, ry] = [find(x.id), find(y.id)];
      if (rx === ry) continue;
      const [px, py] = [pinnedOf.get(rx) ?? null, pinnedOf.get(ry) ?? null];
      if (px && py && px !== py) continue;
      parent.set(ry, rx);
      pinnedOf.set(rx, px ?? py);
    }
  const groups = new Map<string, Node[]>();
  for (const n of ordered) {
    const r = find(n.id);
    groups.set(r, [...(groups.get(r) ?? []), n]);
  }
  // Give each group an id: its pinned situation, else the existing situation holding most of its issues.
  const started = new Map<string, number>();
  for (const n of nodes)
    if (n.situationId)
      started.set(
        n.situationId,
        Math.min(started.get(n.situationId) ?? Infinity, n.openedAt.getTime()),
      );
  const claims: Array<{ root: string; id: string; count: number }> = [];
  for (const [root, g] of groups) {
    const counts = new Map<string, number>();
    for (const n of g)
      if (n.situationId)
        counts.set(n.situationId, (counts.get(n.situationId) ?? 0) + 1);
    const pinned = pinnedOf.get(root);
    for (const [id, count] of counts)
      claims.push({ root, id, count: id === pinned ? Infinity : count });
  }
  claims.sort(
    (a, b) =>
      b.count - a.count ||
      (started.get(a.id) ?? 0) - (started.get(b.id) ?? 0) ||
      a.id.localeCompare(b.id),
  );
  const idOf = new Map<string, string>();
  const used = new Set<string>();
  for (const c of claims)
    if (!idOf.has(c.root) && !used.has(c.id)) {
      idOf.set(c.root, c.id);
      used.add(c.id);
    }
  let created = 0;
  const place = new Map<string, string>();
  for (const [root, g] of groups) {
    if (!idOf.has(root)) idOf.set(root, `new:${created++}`);
    for (const n of g) place.set(n.id, idOf.get(root)!);
  }
  // A situation that lost its id and whose issues went to other groups was merged into the one holding most of them.
  const merges: Placement["merges"] = [];
  const before = new Set(
    nodes.map((n) => n.situationId).filter(Boolean) as string[],
  );
  for (const id of before) {
    if (used.has(id)) continue;
    const to = new Map<string, number>();
    for (const n of nodes)
      if (n.situationId === id) {
        const t = place.get(n.id)!;
        to.set(t, (to.get(t) ?? 0) + 1);
      }
    const into = [...to.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
    if (into) merges.push({ from: id, into });
  }
  return { place, merges };
}

// --- What the situation says --------------------------------------------------------------------

export interface PathItem {
  id: string;
  kind: string;
  subject: string;
  // Allowed silence (minutes) for silence checks; other limits for the rest.
  threshold: number;
  condition: string | null;
  silentMinutes: number | null;
}

export interface Analysis {
  level: Level;
  title: string;
  summary: string;
  rootIssueId: string;
  chain: Array<{
    issueId: string;
    title: string;
    level: Level;
    levelLabel: string;
    condition: string;
    openedAt: string;
    explanation: string;
    link: string | null;
  }>;
  potential: {
    total: number;
    top: Array<{ itemId: string; what: string; note: string }>;
    why: string;
  };
  impact: string[];
  ruledOut: Array<{ name: string; detail: string }>;
  changes: Array<{ title: string; when: string; note: string }>;
  // A probable cause is a hypothesis: the evidence for it, and what OpsX cannot see. It becomes confirmed only when
  // an engineer records the cause after verified recovery.
  cause: string;
  evidence: string[];
  unknown: string[];
  // R3: past verified situations with a confirmed cause that look like this one (filled in by correlate.ts).
  seenBefore?: { matches: import("./known").KnownMatch[]; repeats: number };
}

const WORST: Condition[] = ["broken", "degraded", "unknown", "healthy"];
export const worstOf = (cs: string[]): Condition =>
  WORST.find((c) => cs.includes(c)) ?? "unknown";

const hhmm = (d: Date) => `${d.toISOString().slice(11, 16)} UTC`;
const plural = (n: number, one: string, many = `${one}s`) =>
  `${n} ${n === 1 ? one : many}`;

function titleOf(
  level: Level,
  root: Node,
  members: Node[],
  names: string[],
): string {
  if (level === "opsx")
    return `OpsX cannot read ${names.length} Splunk servers`;
  if (members.length === 1) return root.title;
  if (level === "access")
    return `OpsX cannot read ${names[0] ?? "the Splunk server"}`;
  if (level === "server")
    return `${root.title} · ${plural(members.length - 1, "related alarm")}`;
  if (level === "search")
    return `${plural(members.length, "scheduled search", "scheduled searches")} not running as approved`;
  if (level === "forwarder")
    return `Forwarder ${root.forwarder} lost · ${plural(members.length - 1, "related alarm")}`;
  if (level === "source") {
    const lt = logTypesOf(members);
    if (lt)
      return lt.hosts.length === 1
        ? `${lt.hosts[0]}: ${plural(lt.types.length, "log type")} missing`
        : lt.types.length === 1
          ? `${lt.types[0]} missing on ${plural(lt.hosts.length, "host")}`
          : `${plural(lt.types.length, "log type")} missing on ${plural(lt.hosts.length, "host")}`;
    const solo = hostWithItsTypes(members);
    if (solo)
      return `${solo} stopped sending · ${plural(members.length - 1, "log type")} with it`;
    return `${plural(members.length, "source")} stopped together`;
  }
  return `${root.title} · ${plural(members.length - 1, "related alarm")}`;
}

// One silent host and only log-type alarms of its index with it (sourcetype or host + log type checks): a log type
// that goes silent together with one host was sent by it — the host stopped, not a shared path.
function hostWithItsTypes(members: Node[]): string | null {
  const hosts = members.filter((m) => m.kind === "telemetry_host");
  if (hosts.length !== 1 || members.length < 2) return null;
  const h = hosts[0];
  const ok = members.every(
    (m) =>
      m === h ||
      (m.index === h.index &&
        (m.kind === "telemetry_sourcetype" ||
          (m.kind === LOGTYPE && m.host === h.host))),
  );
  return ok ? h.host : null;
}

// A situation about missing log types: expected-log-type alarms, and the index-wide check of the same log type
// (which goes silent too when every host loses it). Which hosts, which log types.
function logTypesOf(
  members: Node[],
): { hosts: string[]; types: string[] } | null {
  const pairs = members
    .filter((m) => m.kind === LOGTYPE && m.subject)
    .map((m) => splitLogtype(m.subject!));
  if (!pairs.length) return null;
  const types = new Set(pairs.map((x) => x.sourcetype));
  const fits = members.every(
    (m) =>
      (m.kind === LOGTYPE && m.subject) ||
      (m.kind === "telemetry_sourcetype" &&
        m.subject &&
        types.has(splitSource(m.subject).value)),
  );
  if (!fits) return null;
  return {
    hosts: [...new Set(pairs.map((x) => x.host))].sort(),
    types: [...types].sort(),
  };
}

// Same-path checks with no alarm yet: the ones that the root cause can reach next.
function potentialOf(
  level: Level,
  root: Node,
  members: Node[],
  items: PathItem[],
): Analysis["potential"] {
  const indexes = new Set(members.map((m) => m.index).filter(Boolean));
  const telemetry = items.filter((i) => i.kind.startsWith("telemetry_"));
  // An AWS alarm reaches no Splunk source by any link OpsX holds: listing "every source this Splunk indexes" would
  // invent a dependency.
  const pick = root.scheduler || root.aws
    ? { list: [], why: "" }
    : level === "server"
      ? {
          list: telemetry,
          why: "Every source this Splunk server indexes depends on it.",
        }
      : level === "forwarder"
        ? {
            list: telemetry.filter(
              (i) =>
                (i.kind === "telemetry_host" &&
                  shortHost(splitSource(i.subject).value) ===
                    shortHost(root.forwarder ?? "")) ||
                indexes.has(indexOfItem(i.kind, i.subject)),
            ),
            why: "Sources on the same host or in the same index as the lost forwarder's data.",
          }
        : level === "source" || level === "signal"
          ? {
              list: telemetry.filter((i) =>
                indexes.has(indexOfItem(i.kind, i.subject)),
              ),
              why: "Other sources in the same index.",
            }
          : { list: [], why: "" };
  // Closest to its own silence limit first; checks without a silence reading after.
  const closeness = (i: PathItem) =>
    i.silentMinutes !== null && i.threshold > 0
      ? i.silentMinutes / i.threshold
      : -1;
  const sorted = [...pick.list].sort((a, b) => closeness(b) - closeness(a));
  return {
    total: sorted.length,
    why: pick.why,
    top: sorted.slice(0, 5).map((i) => ({
      itemId: i.id,
      what: i.subject,
      note:
        i.silentMinutes !== null
          ? `last event ${Math.round(i.silentMinutes)} min ago · alarm at ${i.threshold} min`
          : `latest check ${i.condition ?? "not run yet"}`,
    })),
  };
}

function impactOf(
  level: Level,
  members: Node[],
  now: Date,
  names: string[],
): string[] {
  const out: string[] = [];
  if (level === "opsx" || level === "access") {
    out.push(
      `OpsX cannot read ${level === "opsx" ? names.join(", ") : (names[0] ?? "the Splunk server")}: ${plural(members.length, "check")} cannot be verified. Their state is Unknown, not assumed healthy.`,
    );
    return out;
  }
  const blind = members.filter(
    (m) =>
      m.level === "source" && m.condition === "broken" && m.kind !== LOGTYPE,
  );
  // A missing log type is lost security visibility, not a silent source: said per host, as measured.
  // One line per host: every missing log type of a host says the same about that host.
  const seen = new Set<string>();
  for (const m of members.filter((x) => x.kind === LOGTYPE && !x.late)) {
    if (!m.host || seen.has(m.host)) continue;
    seen.add(m.host);
    out.push(m.explanation);
  }
  if (blind.length) {
    const since = new Date(Math.min(...blind.map((m) => m.openedAt.getTime())));
    out.push(
      `${plural(blind.length, "source")} blind for ${Math.max(0, Math.round((now.getTime() - since.getTime()) / 60_000))} min (alarm since ${hhmm(since)}). Detections that rely on them receive no data while this lasts.`,
    );
  }
  for (const m of members.filter(
    (x) =>
      x.level === "signal" || x.level === "server" || x.level === "forwarder",
  ))
    out.push(`${m.title}: ${m.explanation}`);
  return out.slice(0, 5);
}

// Investigation steps that measure the problem's scope (which sources, since when) rather than test a cause:
// healthy or not, they rule nothing out.
const SCOPE_STEP =
  /still sending|still arriving|last send|last connect|which sources?|find the connection|search the customer|what makes up|even pace|read the licence|what splunk reports/i;

// Investigation steps that test where a missing log type was lost (not only measure it).
const CAUSE_STEP =
  /missing on other hosts|new log type|parsing warnings|wrong time|forwarder connected|queue blocked/i;

// The probable cause in words, what supports it, and what OpsX cannot see from Splunk.
export function explainCause(input: {
  level: Level;
  root: Node;
  members: Node[];
  connectionNames: string[];
  splunkHealth: string | null;
  ruledOut: string[];
  // What the investigation found that may support or reject a shared cause (problem or look steps).
  findings?: string[];
}): { cause: string; evidence: string[]; unknown: string[] } {
  const { level, root, members, connectionNames } = input;
  const splunk = connectionNames[0] ?? "the Splunk server";
  const times = members.map((m) => m.openedAt.getTime());
  const spread = Math.round((Math.max(...times) - Math.min(...times)) / 60_000);
  const health =
    input.splunkHealth === "healthy"
      ? [`${splunk} reports itself healthy (its own health report).`]
      : input.splunkHealth
        ? [
            `${splunk}'s health report is ${input.splunkHealth}, but not on the data path.`,
          ]
        : [];
  const ruled = input.ruledOut.length
    ? [`Checked, nothing found: ${input.ruledOut.join(" · ")}.`]
    : [];
  const others = members.length - 1;
  switch (level) {
    case "opsx":
      return {
        cause:
          "a problem on OpsX's side (its network, DNS or outbound access), not at each customer",
        evidence: [
          `${connectionNames.length} Splunk servers became unreadable within ${WINDOW_MINUTES} min of each other.`,
        ],
        unknown: [
          "Whether data still arrives in those Splunk servers.",
          "OpsX's own network path to them.",
        ],
      };
    case "access":
      return {
        cause: `OpsX cannot read ${splunk}`,
        evidence: [root.explanation],
        unknown: [
          "Whether the customer's data still arrives in Splunk — OpsX cannot see it now. This is not an outage at the customer.",
          "Whether it is the network, the OpsX token or Splunk itself.",
        ],
      };
    case "search": {
      const many = members.length > 1;
      return {
        cause: many
          ? `${plural(members.length, "scheduled search", "scheduled searches")} on ${splunk} stopped running as approved at the same time — a shared cause is likely (the scheduler, Splunk's load, or a shared lookup, macro or permission), not proven`
          : `the search itself — disabled, changed or failing (${root.title})`,
        evidence: [
          ...(many
            ? [
                `${plural(members.length, "search", "searches")} went wrong within ${spread} min of each other.`,
              ]
            : []),
          ...members.slice(0, 3).map((m) => m.explanation),
          ...health,
        ],
        unknown: [
          "Whether the detection logic is correct — OpsX checks execution only.",
          "Private searches of other users (not visible to a read-only account).",
        ],
      };
    }
    case "server":
      // R17 (25 Nov): an AWS budget was explained as "a health warning reported by the Splunk server".
      if (root.aws)
        return {
          cause: "a condition AWS reports on the account (a budget, an alarm, a status check or a finding), not a Splunk or data-path problem",
          evidence: [root.explanation],
          unknown: [
            "What changed in AWS to cause it: the AWS pages show the resources, their recent changes and the cost.",
            "Whether any customer's monitoring is affected. Nothing links this alarm to a Splunk server or a source.",
          ],
        };
      if (root.scheduler)
        return {
          cause: `the search scheduler on ${splunk} is overloaded or stopped`,
          evidence: [
            root.explanation,
            ...(others
              ? [
                  `${plural(others, "approved search", "approved searches")} went wrong within ${WINDOW_MINUTES} min of it.`,
                ]
              : []),
          ],
          unknown: [
            "Which search used the capacity (long-running or too many searches at once).",
            "Whether the detections were correct — OpsX checks execution only.",
          ],
        };
      if (root.kind === null && !serverOnDataPath(root))
        return {
          cause: `a health warning reported by ${splunk}${root.notGreen?.length ? ` (${root.notGreen.slice(0, 2).join(", ")})` : ""}, with no effect on data arriving shown`,
          evidence: [root.explanation],
          unknown: [
            "Whether it slows searches or indexing (Splunk's own health report only gives its colour).",
            "Whether it affects data arriving. Current evidence doesn't show an effect, which isn't proof there is none.",
          ],
        };
      return {
        cause: `a problem inside ${splunk} on the data path`,
        evidence: [
          root.explanation,
          ...(others
            ? [
                `${plural(others, "source")} stopped within ${WINDOW_MINUTES} min of it.`,
              ]
            : []),
        ],
        unknown: [
          "Whether the sources are still sending (their data may be waiting in forwarders).",
        ],
      };
    case "forwarder":
      return {
        cause: `forwarder ${root.forwarder} lost its connection to ${splunk}`,
        evidence: [
          root.explanation,
          ...(others
            ? [`${plural(others, "source")} stopped within ${spread} min.`]
            : []),
          ...health,
        ],
        unknown: [
          "The forwarder's service and host (not visible from Splunk).",
          "The network between the forwarder and Splunk.",
        ],
      };
    case "source": {
      const lt = logTypesOf(members);
      if (lt) {
        // Several hosts losing the same log type suggests a shared problem, but is not proof of where it is.
        const unknown = [
          "The devices' logging settings (which log types they send).",
          "A filter or routing rule on the way to Splunk (collector, forwarder, props or transforms).",
          "Whether the log type was renamed (an add-on update or a parsing change).",
          ...(lt.hosts.length > 1
            ? [
                "Whether the hosts share a collector, a policy or an add-on version.",
              ]
            : []),
        ];
        const found = (input.findings ?? []).slice(0, 4);
        // The root's investigation ran when only its own host had stopped; with several hosts in the situation, its
        // "other hosts still send it" is out of date and is not repeated as ruled out.
        const ruledNow =
          lt.hosts.length > 1
            ? input.ruledOut.filter((r) => !/missing on other hosts/i.test(r))
            : input.ruledOut;
        const ruledLine = ruledNow.length
          ? [`Checked, nothing found: ${ruledNow.join(" · ")}.`]
          : [];
        return {
          // The cause stays one readable line: the first log types and how many more (the full list is in the evidence).
          cause:
            lt.hosts.length === 1
              ? `${lt.hosts[0]} stopped sending ${someOf(lt.types)} while it still reports — why is not known yet`
              : `${someOf(lt.types)} stopped on ${plural(lt.hosts.length, "host")} at the same time — a shared problem is likely, where is not known yet`,
          evidence: [
            lt.hosts.length === 1
              ? members.length === 1
                ? `${lt.types[0]} stopped (alarm since ${hhmm(root.openedAt)}); the host still sends other log types.`
                : `${plural(members.length, "log type")} stopped within ${spread} min; the host still sends other log types.`
              : `${plural(lt.hosts.length, "host")} lost ${lt.types.join(", ")} within ${spread} min of each other; they still send other log types.`,
            ...found,
            ...health,
            ...ruledLine,
          ],
          unknown,
        };
      }
      const solo = hostWithItsTypes(members);
      if (solo)
        return {
          cause: `${solo} stopped sending — its log types stopped with it (the device, its logging agent or its log settings)`,
          evidence: [
            root.explanation,
            `${plural(members.length - 1, "log-type alarm")} on the same index stopped at the same time; no other host stopped.`,
            ...health,
            ...ruled,
          ],
          unknown: [
            "The device and its logging agent (not visible from Splunk).",
          ],
        };
      return members.length > 1
        ? {
            cause:
              "a shared path before Splunk — the network, a collector or a forwarder",
            evidence: [
              `${plural(members.length, "source")} stopped within ${spread} min of each other.`,
              ...health,
              ...ruled,
            ],
            unknown: [
              "The network between the sources and Splunk.",
              "The collector or forwarder in between (no forwarder alarm, but not every path has a forwarder check).",
              "The source devices themselves.",
            ],
          }
        : {
            cause:
              "the source itself stopped sending — the device, its logging agent or its log settings",
            evidence: [root.explanation, ...health, ...ruled],
            unknown: [
              "The device and its logging agent (not visible from Splunk).",
            ],
          };
    }
    case "signal":
      return {
        cause:
          root.kind === "telemetry_volume"
            ? `less data than normal from ${root.index}`
            : `data from ${root.index} arrives late, with wrong timestamps or badly parsed`,
        evidence: [root.explanation, ...health],
        unknown: [
          "Whether the change is expected (a quiet period, a source removed or reconfigured).",
        ],
      };
    default:
      return {
        cause: `more data than the allowance for ${root.index}`,
        evidence: [root.explanation],
        unknown: [
          "Whether the growth is expected (a new source, a noisy log type).",
        ],
      };
  }
}

export function analyse(input: {
  members: Node[];
  now: Date;
  // Names of the Splunk connections involved.
  connectionNames: string[];
  items: PathItem[];
  rootSteps: Array<{ name: string; state: string; detail: string }>;
  changes: Analysis["changes"];
  // The Splunk server's own health report right now (healthy / degraded / broken), null when not read.
  splunkHealth?: string | null;
}): Analysis {
  const { members, now, connectionNames, items, rootSteps, changes } = input;
  const root = rootOf(members);
  const accessConns = new Set(
    members.filter((m) => m.level === "access").map((m) => m.connectionId),
  );
  const level: Level =
    root.level === "access" && accessConns.size > 1 ? "opsx" : root.level;
  // Each effect is linked to the root when OpsX can say how; otherwise to the member it is linked to.
  const chain = [
    root,
    ...members
      .filter((m) => m.id !== root.id)
      .sort((a, b) => a.openedAt.getTime() - b.openedAt.getTime()),
  ].map((m) => {
    let link: string | null = null;
    if (m.id !== root.id) {
      link = linkBetween(root, m);
      if (!link)
        for (const o of members) {
          const l = o.id !== m.id ? linkBetween(o, m) : null;
          if (l) {
            link = `${l} (via ${o.title})`;
            break;
          }
        }
    }
    return {
      issueId: m.id,
      title: m.title,
      level: m.level,
      levelLabel: LEVEL_LABEL[m.level],
      condition: m.condition,
      openedAt: m.openedAt.toISOString(),
      explanation: m.explanation,
      link,
    };
  });
  const effects = members.length - 1;
  const several = (logTypesOf(members)?.hosts.length ?? 0) > 1;
  const ruledOut = rootSteps
    .filter((st) => st.state === "ok" && !SCOPE_STEP.test(st.name))
    // Out of date once several hosts are in the situation (see explainCause).
    .filter((st) => !several || !/missing on other hosts/i.test(st.name))
    .slice(0, 6)
    .map((st) => ({ name: st.name, detail: st.detail.slice(0, 200) }));
  const { cause, evidence, unknown } = explainCause({
    level,
    root,
    members,
    connectionNames,
    splunkHealth: input.splunkHealth ?? null,
    ruledOut: ruledOut.map((r) => r.name),
    findings: rootSteps
      .filter(
        (st) =>
          (st.state === "fail" || st.state === "warn") &&
          CAUSE_STEP.test(st.name),
      )
      .map((st) => `${st.name}: ${st.detail.slice(0, 200)}`),
  });
  const summary =
    `Probable cause (not confirmed): ${cause}.` +
    (level === "opsx" || level === "access"
      ? ""
      : ` First alarm: ${root.title}, ${hhmm(root.openedAt)}.`) +
    (effects ? ` ${plural(effects, "related alarm")} on the same path.` : "");
  return {
    level,
    title: titleOf(level, root, members, connectionNames),
    summary,
    rootIssueId: root.id,
    chain,
    potential: potentialOf(level, root, members, items),
    impact: impactOf(level, members, now, connectionNames),
    ruledOut,
    changes,
    cause,
    evidence,
    unknown,
  };
}

// --- Slack -----------------------------------------------------------------------------------

export type SituationEvent = "opened" | "worse";

// Tell Slack once when a situation opens, again only when it gets worse (Broken, or a cause higher up), and when
// it is resolved (correlate.ts, at closing).
// Every member is a reporting (silence) check that is only Late, not yet Not reporting.
export const isLateOnly = (members: Node[]) =>
  members.length > 0 &&
  members.every(
    (m) =>
      m.condition === "degraded" &&
      !!m.kind &&
      SOURCE_KINDS.includes(m.kind) &&
      m.level === "source" &&
      // A missing log type is Degraded too (partial reporting): only its Late state stays off Slack.
      (m.kind !== LOGTYPE || m.late === true),
  );

export function eventFor(s: {
  notifiedAt: Date | null;
  notifiedLevel: string | null;
  notifiedCondition: string | null;
  level: Level;
  condition: string;
  // Only sources that are Late (needs a check): shown on screen, Slack hears only when they stop reporting.
  lateOnly?: boolean;
}): SituationEvent | null {
  if (s.lateOnly) return null;
  if (!s.notifiedAt) return "opened";
  const higher =
    s.notifiedLevel !== null &&
    LEVELS.includes(s.notifiedLevel as Level) &&
    rank(s.level) < rank(s.notifiedLevel as Level);
  const broke = s.condition === "broken" && s.notifiedCondition !== "broken";
  return higher || broke ? "worse" : null;
}

/** "a, b, c and 19 more": a list kept to one readable line. Up to `n` items are named; three or fewer are all named. */
export function someOf(items: string[], n = 3): string {
  if (items.length <= n) return items.join(", ");
  return `${items.slice(0, n).join(", ")} and ${items.length - n} more`;
}