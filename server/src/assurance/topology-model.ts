// The one topology model: typed nodes and links, and how a failure could spread. Pure, tested.
// Used by the Topology workspace, customer views and investigations, so there is only one set of diagrams.

export const RECORDED_KINDS = [
  "site",
  "firewall",
  "device",
  "forwarder",
  "collector",
  "vpn",
  "network",
  "server",
  "ec2_instance",
  "ebs_volume",
  "vpc",
  "aws_region",
  "other",
] as const;

export type NodeKind =
  | "opsx"
  | "customer"
  | "splunk"
  | "index"
  | "host"
  | "logtype"
  | "search"
  | (typeof RECORDED_KINDS)[number];

// How a relationship carries a failure.
// flow: data moves from → to. A failed stage puts the data passing through it at risk, upstream and downstream.
// depends: from needs to. If to fails, from may fail; never the other way round.
// none: the link says nothing about impact.
export const RELATIONS = {
  sends: { label: "sends", carries: "flow" },
  sends_to: { label: "sends to", carries: "flow" },
  reports_to: { label: "reports to", carries: "flow" },
  stored_in: { label: "stored in", carries: "flow" },
  stores: { label: "stores", carries: "flow" },
  runs_on: { label: "runs on", carries: "depends" },
  uses: { label: "uses", carries: "depends" },
  depends_on: { label: "depends on", carries: "depends" },
  located_in: { label: "located in", carries: "none" },
  reads: { label: "reads", carries: "depends" },
  owns: { label: "owns", carries: "none" },
  observed_by: { label: "observed by", carries: "none" },
} as const;

export type Relation = keyof typeof RELATIONS;

// Links a person may add. The rest come only from discovery.
export const RECORDED_RELATIONS = [
  "sends_to",
  "runs_on",
  "uses",
  "depends_on",
  "located_in",
] as const satisfies readonly Relation[];

// Monitored: a current check. Observed: seen by discovery, no check. Configured: a person recorded it.
export type Evidence = "monitored" | "observed" | "configured";

export type NodeState = "healthy" | "degraded" | "broken" | "unknown" | null;

export interface NodeCheck {
  kind: string;
  subject: string;
  condition: string;
  actual: string | null;
  evaluatedAt: string | null;
  itemId: string;
}

export interface TopologyNode {
  key: string;
  kind: NodeKind;
  name: string;
  evidence: Evidence;
  state: NodeState;
  sub: string | null;
  customerId: string | null;
  lastEvidence: string | null;
  checks: NodeCheck[];
  issues: Array<{ id: string; title: string; condition: string }>;
  facts: Array<[string, string]>;
  to: string | null; // Where the real page for this resource lives.
  recordId: string | null;
  site?: string | null;
  address?: string | null;
  note?: string | null;
}

export interface TopologyLink {
  key: string;
  from: string;
  to: string;
  relation: Relation;
  evidence: Evidence;
  note: string | null;
  recordId: string | null;
}

export interface Graph {
  nodes: TopologyNode[];
  links: TopologyLink[];
}

const BAD = new Set(["broken", "degraded"]);

export function hasProblem(n: Pick<TopologyNode, "state" | "issues">): boolean {
  return BAD.has(n.state ?? "") || n.issues.length > 0;
}

export type ImpactClass = "confirmed" | "possible" | "clear";

export interface ImpactEntry {
  key: string;
  class: ImpactClass;
  via: string[]; // Path of node keys from the start to this node.
}

// What a failure of `start` could reach, through the links that really carry impact. A reached node is:
// confirmed: its own evidence shows a problem. possible: no current evidence either way. clear: its own fresh check
// is healthy. None of these says the start caused anything: the page keeps that a hypothesis.
export function impactOf(graph: Graph, start: string): ImpactEntry[] {
  const nodes = new Map(graph.nodes.map((n) => [n.key, n]));
  if (!nodes.has(start)) return [];
  const carrying = (kind: "flow" | "depends") =>
    graph.links.filter((l) => RELATIONS[l.relation]?.carries === kind);
  const walk = (
    seeds: Map<string, string[]>,
    next: (key: string) => string[],
  ) => {
    const seen = new Map(seeds);
    const queue = [...seeds.keys()];
    for (let i = 0; i < queue.length; i++) {
      const key = queue[i]!;
      for (const n of next(key)) {
        if (seen.has(n)) continue;
        seen.set(n, [...seen.get(key)!, n]);
        queue.push(n);
      }
    }
    return seen;
  };
  const adjacency = (kind: "flow" | "depends", reverse: boolean) => {
    const map = new Map<string, string[]>();
    for (const l of carrying(kind)) {
      const [a, b] = reverse ? [l.to, l.from] : [l.from, l.to];
      map.set(a, [...(map.get(a) ?? []), b]);
    }
    return (key: string) => map.get(key) ?? [];
  };
  // First: everything that needs the start. Then the data passing through any of those, each way on its own, so a
  // failure never hops up one branch and down a neighbour.
  const dependents = walk(
    new Map([[start, [start]]]),
    adjacency("depends", true),
  );
  const reached = new Map(dependents);
  for (const reverse of [false, true]) {
    for (const [key, path] of walk(dependents, adjacency("flow", reverse)))
      if (!reached.has(key)) reached.set(key, path);
  }
  reached.delete(start);
  return [...reached].map(([key, via]) => {
    const n = nodes.get(key)!;
    const cls: ImpactClass = hasProblem(n)
      ? "confirmed"
      : n.state === "healthy"
        ? "clear"
        : "possible";
    return { key, class: cls, via };
  });
}

// Where an issue sits on the graph: the resource whose check raised it, otherwise its Splunk.
export function nodeForIssue(
  graph: Graph,
  issue: { id: string; connectionId?: string | null },
): string | null {
  const direct = graph.nodes.find(
    (n) => n.kind !== "customer" && n.issues.some((i) => i.id === issue.id),
  );
  if (direct) return direct.key;
  return issue.connectionId ? `splunk:${issue.connectionId}` : null;
}
