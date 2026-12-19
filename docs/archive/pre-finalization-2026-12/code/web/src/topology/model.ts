import { api } from "../api";

// Client side of the one topology model. Owner APIs: GET /api/topology/fleet, /topology/customers/:id and
// /topology/customers/:id/impact. Pages never build their own resource lists.

export type Evidence = "monitored" | "observed" | "configured";

export interface TopoCheck {
  kind: string;
  subject: string;
  condition: string;
  actual: string | null;
  evaluatedAt: string | null;
  itemId: string;
}

export interface TopoNode {
  key: string;
  kind: string;
  name: string;
  evidence: Evidence;
  state: string | null;
  sub: string | null;
  customerId: string | null;
  lastEvidence: string | null;
  checks: TopoCheck[];
  issues: Array<{ id: string; title: string; condition: string }>;
  facts: Array<[string, string]>;
  to: string | null;
  recordId: string | null;
  site?: string | null;
  address?: string | null;
  note?: string | null;
}

export interface TopoLink {
  key: string;
  from: string;
  to: string;
  relation: string;
  evidence: Evidence;
  note: string | null;
  recordId: string | null;
}

export interface Graph {
  nodes: TopoNode[];
  links: TopoLink[];
  layout: Array<{ node_key: string; x: number; y: number }>;
}

export interface Vocabulary {
  kinds: string[];
  relations: Array<{ key: string; label: string }>;
  labels: Record<string, string>;
}

export interface ImpactEntry {
  key: string;
  class: "confirmed" | "possible" | "clear";
  via: string[];
}

export const loadVocabulary = () =>
  api.get<Vocabulary>("/topology/vocabulary");

export const KIND_LABEL: Record<string, string> = {
  opsx: "OpsX",
  customer: "Customer",
  splunk: "Splunk",
  index: "Index",
  host: "Host",
  logtype: "Log type",
  search: "Search",
  group: "Group",
  site: "Site",
  firewall: "Firewall",
  device: "Device",
  forwarder: "Forwarder",
  collector: "Collector",
  vpn: "VPN",
  network: "Network",
  server: "Server",
  ec2_instance: "EC2 instance",
  ebs_volume: "EBS volume",
  vpc: "VPC",
  aws_region: "AWS Region",
  other: "Other",
};

export const EVIDENCE_LABEL: Record<Evidence, { word: string; means: string }> =
  {
    monitored: {
      word: "Monitored",
      means: "A check gives live evidence for this resource.",
    },
    observed: {
      word: "Observed",
      means: "Discovery has seen this resource. No approved check watches it.",
    },
    configured: {
      word: "Configured",
      means:
        "A person recorded this. No integration watches it, so its health is unknown.",
    },
  };

export const relationLabel = (v: Vocabulary | null, relation: string) =>
  v?.labels[relation] ?? relation.replace("_", " ");

export const NODE_W = 184;
export const NODE_H = 58;
const COL_W = 240;
const ROW_H = 80;

// Left to right in the direction data travels. Hosting resources sit under Splunk.
const COLUMN: Record<string, number> = {
  // Telemetry flow reads left to right too: sources, index, Splunk.
  site: 0,
  device: 0,
  firewall: 1,
  host: 1,
  group: 1,
  forwarder: 2,
  collector: 2,
  vpn: 3,
  network: 3,
  splunk: 4,
  server: 4,
  ec2_instance: 4,
  ebs_volume: 4,
  vpc: 4,
  aws_region: 4,
  opsx: 4,
  other: 3,
  index: 5,
  logtype: 6,
  search: 6,
};
const FLEET_COLUMN: Record<string, number> = {
  customer: 0,
  splunk: 1,
  index: 2,
  opsx: 3,
};

const ROW_ORDER: Record<string, number> = { opsx: -1, splunk: 0 };

export interface Point {
  x: number;
  y: number;
}

// First position for anything with no saved place. Each column is centred, so a small environment reads as a line.
const FLOW_COLUMN: Record<string, number> = { group: 0, host: 0, forwarder: 1, index: 2, splunk: 3 };

export function autoLayout(
  nodes: Array<Pick<TopoNode, "key" | "kind">>,
  fleet = false,
  flow = false,
): Map<string, Point> {
  const columns = new Map<number, Array<Pick<TopoNode, "key" | "kind">>>();
  for (const n of nodes) {
    const col = flow ? (FLOW_COLUMN[n.kind] ?? 1) : fleet ? (FLEET_COLUMN[n.kind] ?? 1) : (COLUMN[n.kind] ?? 3);
    columns.set(col, [...(columns.get(col) ?? []), n]);
  }
  // Empty columns take no space, so a simple environment isn't stretched across the canvas.
  const used = [...columns.keys()].sort((a, b) => a - b);
  const tallest = Math.max(1, ...[...columns.values()].map((c) => c.length));
  const out = new Map<string, Point>();
  for (const [col, list] of columns) {
    const sorted = [...list].sort(
      (a, b) => (ROW_ORDER[a.kind] ?? 1) - (ROW_ORDER[b.kind] ?? 1),
    );
    const top = ((tallest - sorted.length) * ROW_H) / 2;
    sorted.forEach((n, i) =>
      out.set(n.key, { x: used.indexOf(col) * COL_W, y: top + i * ROW_H }),
    );
  }
  return out;
}

export const placed = (
  nodes: Array<Pick<TopoNode, "key" | "kind">>,
  layout: Graph["layout"],
  fleet = false,
) => {
  const pos = autoLayout(nodes, fleet);
  for (const l of layout)
    if (pos.has(l.node_key)) pos.set(l.node_key, { x: l.x, y: l.y });
  return pos;
};

export const matches = (n: TopoNode, term: string) => {
  const t = term.trim().toLowerCase();
  return (
    !t ||
    n.name.toLowerCase().includes(t) ||
    (n.sub ?? "").toLowerCase().includes(t) ||
    (KIND_LABEL[n.kind] ?? n.kind).toLowerCase().includes(t)
  );
};

export interface View {
  nodes: TopoNode[];
  links: TopoLink[];
}

const PROBLEM = new Set(["broken", "degraded"]);
export const inTrouble = (n: TopoNode) =>
  PROBLEM.has(n.state ?? "") || n.issues.length > 0;

/**
 * A folded group's state is the worst of its members: Broken, then Degraded, then Unknown. Healthy only when every
 * member has a Healthy result; a member with no result at all makes it "not checked" (null), never Healthy.
 */
export function worstState(members: Array<Pick<TopoNode, "state">>): string | null {
  const s = members.map((m) => m.state);
  if (!s.length) return null;
  for (const w of ["broken", "degraded", "unknown"]) if (s.includes(w)) return w;
  return s.every((x) => x === "healthy") ? "healthy" : null;
}

/**
 * Delivery state of a source → index/Splunk hop. Only measured where the source's own checks measure it (silence and
 * log-type checks: is its data arriving in Splunk?), so it is derived from the sending node's state and only for
 * reports_to / received_by links from a host or a folded host group. Every other link has no delivery state.
 */
export type HopState = "arriving" | "late" | "stopped" | "unknown";
export function hopState(relation: string, from: Pick<TopoNode, "kind" | "state"> | undefined): HopState | null {
  if (!from || (relation !== "reports_to" && relation !== "received_by")) return null;
  if (from.kind !== "host" && from.kind !== "group") return null;
  if (from.state === "broken") return "stopped";
  if (from.state === "degraded") return "late";
  if (from.state === "healthy") return "arriving";
  return "unknown";
}
export const HOP_WORD: Record<HopState, string> = {
  arriving: "Arriving: the source's checks pass",
  late: "Late or partial: a source check is degraded",
  stopped: "Not arriving: a source check is broken",
  unknown: "Can't be verified: no current check result",
};

const SHOWN_HOSTS = 8;
export const EXPAND_MAX = 80;

const groupNode = (
  key: string,
  name: string,
  sub: string,
  members: TopoNode[],
  customerId: string | null,
): TopoNode => {
  const bad = members.filter(inTrouble).length;
  const unknown = members.filter((m) => m.state === "unknown").length;
  return {
    key,
    kind: "group",
    name,
    sub,
    evidence: members.some((m) => m.evidence === "monitored")
      ? "monitored"
      : "observed",
    // Worst member wins: a group holding a broken host is never drawn Healthy (it used to be, when no member was
    // Unknown, because only Unknown was looked at).
    state: worstState(members),
    customerId,
    lastEvidence: null,
    checks: [],
    issues: [],
    facts: [
      ["Members", String(members.length)],
      ["With a problem", String(bad)],
      ["Cannot be evaluated", String(unknown)],
    ],
    to: "/telemetry",
    recordId: null,
  };
};

// One customer's architecture, readable at any size. Hosts fold into one box per index unless they have a problem or a
// person linked them, so a customer with thousands of hosts still draws. Log types live in Relationships. Here a host
// points at its Splunk, not across it to the index, so the drawing follows the path data takes.
export function architectureView(graph: Graph, expanded: boolean): View {
  const hide = new Set(["customer", "logtype"]);
  const recorded = new Set(
    graph.links
      .filter((l) => l.evidence === "configured")
      .flatMap((l) => [l.from, l.to]),
  );
  const hostIndex = new Map<string, string>();
  for (const l of graph.links)
    if (l.relation === "reports_to" && !hostIndex.has(l.from))
      hostIndex.set(l.from, l.to);
  const stores = new Map(
    graph.links.filter((l) => l.relation === "stores").map((l) => [l.to, l.from]),
  );
  const hosts = graph.nodes.filter((n) => n.kind === "host");
  const forwarders = graph.nodes.filter(
    (n) => n.kind === "forwarder" && !n.recordId,
  );
  const shown = new Set<string>();
  if (expanded && hosts.length <= EXPAND_MAX)
    hosts.forEach((h) => shown.add(h.key));
  hosts
    .filter((h) => recorded.has(h.key))
    .forEach((h) => shown.add(h.key));
  [...hosts]
    .filter(inTrouble)
    .sort((a, b) => Number(b.state === "broken") - Number(a.state === "broken"))
    .slice(0, SHOWN_HOSTS)
    .forEach((h) => shown.add(h.key));
  forwarders
    .filter((f) => recorded.has(f.key) || inTrouble(f))
    .forEach((f) => shown.add(f.key));

  const groups = new Map<string, { index: string; members: TopoNode[] }>();
  for (const h of hosts) {
    if (shown.has(h.key)) continue;
    const index = hostIndex.get(h.key);
    if (!index) continue;
    const key = `group:${index}`;
    groups.set(key, {
      index,
      members: [...(groups.get(key)?.members ?? []), h],
    });
  }
  const nodes: TopoNode[] = graph.nodes.filter(
    (n) =>
      !hide.has(n.kind) &&
      (n.kind !== "host" || shown.has(n.key)) &&
      (n.kind !== "forwarder" || n.recordId || shown.has(n.key)),
  );
  const links: TopoLink[] = [];
  const seen = new Set<string>();
  const add = (l: TopoLink) => {
    if (seen.has(l.key)) return;
    seen.add(l.key);
    links.push(l);
  };
  const byIndex = new Map(graph.nodes.map((n) => [n.key, n]));
  for (const [key, g] of groups) {
    const index = byIndex.get(g.index);
    nodes.push(
      groupNode(
        key,
        `${g.members.length} host${g.members.length === 1 ? "" : "s"}`,
        `reporting to ${index?.name ?? "an index"}`,
        g.members,
        index?.customerId ?? null,
      ),
    );
    const splunk = stores.get(g.index);
    if (splunk)
      add({
        key: `${key}>${splunk}`,
        from: key,
        to: splunk,
        relation: "received_by",
        evidence: "observed",
        note: null,
        recordId: null,
      });
  }
  const restFw = forwarders.filter((f) => !shown.has(f.key));
  if (restFw.length) {
    const splunk = graph.links.find(
      (l) => l.from === restFw[0]!.key && l.relation === "sends_to",
    )?.to;
    const key = `group:forwarders:${splunk ?? "all"}`;
    nodes.push(
      groupNode(
        key,
        `${restFw.length} forwarder${restFw.length === 1 ? "" : "s"}`,
        "connected to Splunk",
        restFw,
        restFw[0]!.customerId,
      ),
    );
    if (splunk)
      add({
        key: `${key}>${splunk}`,
        from: key,
        to: splunk,
        relation: "received_by",
        evidence: "observed",
        note: null,
        recordId: null,
      });
  }
  const here = new Set(nodes.map((n) => n.key));
  for (const l of graph.links) {
    if (l.relation === "reports_to" && here.has(l.from)) {
      const splunk = stores.get(l.to);
      if (splunk)
        add({
          ...l,
          key: `${l.from}>${splunk}`,
          to: splunk,
          relation: "received_by",
        });
      continue;
    }
    if (here.has(l.from) && here.has(l.to)) add(l);
  }
  return { nodes, links };
}

export const LOGICAL = new Set(["received_by", "reports_to", "stored_in", "sends", "stores", "stored_on"]);

// Telemetry flow: which sources' logs are stored where. A logical view of the data, not a network path. Hosts fold into
// one box per index until the engineer opens that index.
export function flowView(graph: Graph, open: Set<string>): View {
  const keep = new Set(["splunk", "index", "forwarder"]);
  const hostIndex = new Map<string, string[]>();
  for (const l of graph.links)
    if (l.relation === "reports_to") hostIndex.set(l.from, [...(hostIndex.get(l.from) ?? []), l.to]);
  const nodes: TopoNode[] = graph.nodes.filter((n) => keep.has(n.kind));
  const links: TopoLink[] = graph.links
    .filter((l) => (l.relation === "stores" || (l.relation === "sends_to" && l.evidence === "observed")) && nodes.some((n) => n.key === l.from) && nodes.some((n) => n.key === l.to))
    .map((l) => (l.relation === "stores" ? { ...l, key: `${l.to}>${l.from}`, from: l.to, to: l.from, relation: "stored_on" } : l));
  const byIndex = new Map<string, TopoNode[]>();
  for (const h of graph.nodes.filter((n) => n.kind === "host"))
    for (const ix of hostIndex.get(h.key) ?? []) byIndex.set(ix, [...(byIndex.get(ix) ?? []), h]);
  for (const [ix, hosts] of byIndex) {
    if (open.has(ix) && hosts.length <= EXPAND_MAX) {
      for (const h of hosts) {
        if (!nodes.includes(h)) nodes.push(h);
        links.push({ key: `${h.key}>${ix}`, from: h.key, to: ix, relation: "reports_to", evidence: h.evidence, note: null, recordId: null });
      }
      continue;
    }
    const key = `group:${ix}`;
    const index = graph.nodes.find((n) => n.key === ix);
    nodes.push(groupNode(key, `${hosts.length} host${hosts.length === 1 ? "" : "s"}`, `logs stored in ${index?.name ?? "an index"}`, hosts, index?.customerId ?? null));
    links.push({ key: `${key}>${ix}`, from: key, to: ix, relation: "reports_to", evidence: "observed", note: null, recordId: null });
  }
  return { nodes, links };
}
