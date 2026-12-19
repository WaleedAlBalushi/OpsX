import { query } from "../db";
import { indexOfItem, splitSource } from "./baseline";
import { Condition, overall } from "./checks";
import { STALE_MINUTES } from "./states";
import {
  Graph,
  NodeCheck,
  NodeKind,
  NodeState,
  Relation,
  TopologyLink,
  TopologyNode,
} from "./topology-model";

// Builds the one topology graph from what OpsX already holds: connections, discovery facts, approved checks, open
// issues and what people recorded. Nothing here reads Splunk. A resource that went silent stays on the graph through
// its approved check, because that is exactly when an engineer needs to see it.

const CHECKED = [
  "telemetry_index",
  "telemetry_host",
  "telemetry_logtype",
  "telemetry_sourcetype",
  "telemetry_forwarder",
  "ingestion_allowance",
  "scheduled_search",
];

const blank = (key: string, kind: NodeKind, name: string): TopologyNode => ({
  key,
  kind,
  name,
  evidence: "observed",
  state: null,
  sub: null,
  customerId: null,
  lastEvidence: null,
  checks: [],
  issues: [],
  facts: [],
  to: null,
  recordId: null,
});

const worst = (conditions: string[]): NodeState =>
  conditions.length ? (overall(conditions as Condition[]) as NodeState) : null;

const newest = (a: string | null, b: string | null) =>
  !a ? b : !b ? a : new Date(a) > new Date(b) ? a : b;

export async function buildGraph(opts: {
  customerId?: string;
  detail: boolean;
}): Promise<Graph> {
  const { customerId, detail } = opts;
  const scope = customerId ?? null;
  const customers = await query<{ id: string; name: string; status: string }>(
    "SELECT id, name, status::text AS status FROM customers WHERE $1::uuid IS NULL OR id = $1 ORDER BY lower(name)",
    [scope],
  );
  const connections = await query<{
    id: string;
    name: string;
    host: string;
    status: string;
    customer_id: string | null;
    health: string | null;
    explanation: string | null;
    observed_at: string | null;
  }>(
    `SELECT k.id, k.name, k.host, k.status::text AS status, k.customer_id,
       CASE WHEN f.observed_at < NOW() - make_interval(mins => $2) THEN 'unknown' ELSE f.value->>'condition' END AS health,
       f.value->>'explanation' AS explanation, f.observed_at
     FROM connections k LEFT JOIN discovered_facts f ON f.connection_id = k.id AND f.kind = 'health_report'
     WHERE k.kind = 'splunk' AND ($1::uuid IS NULL OR k.customer_id = $1) ORDER BY lower(k.name)`,
    [scope, STALE_MINUTES],
  );
  const ids = connections.map((k) => k.id);
  const owner = new Map(connections.map((k) => [k.id, k.customer_id]));
  const facts = await query<{
    connection_id: string;
    kind: string;
    subject: string;
    events: number | null;
    role: string | null;
    pattern: string | null;
    observed_at: string;
  }>(
    `SELECT connection_id, kind, subject, (value->>'events24h')::float8 AS events, value->>'role' AS role,
       value->>'pattern' AS pattern, observed_at
     FROM discovered_facts WHERE connection_id = ANY($1)
       AND kind = ANY($2)`,
    [
      ids,
      detail
        ? ["index_activity", "host_activity", "logtype_pattern", "forwarder"]
        : ["index_activity"],
    ],
  );
  const checks = await query<{
    id: string;
    customer_id: string;
    kind: string;
    subject: string;
    condition: string;
    actual: string | null;
    evaluated_at: string | null;
  }>(
    `SELECT b.id, b.customer_id, b.kind, b.subject,
       CASE WHEN r.evaluated_at IS NULL OR r.evaluated_at < NOW() - make_interval(mins => $2) THEN 'unknown'
            ELSE r.condition::text END AS condition,
       r.actual, r.evaluated_at
     FROM baseline_items b LEFT JOIN LATERAL (SELECT condition, actual, evaluated_at FROM assurance_results
       WHERE baseline_item_id = b.id ORDER BY evaluated_at DESC LIMIT 1) r ON true
     WHERE b.status = 'approved' AND b.kind = ANY($3) AND ($1::uuid IS NULL OR b.customer_id = $1)`,
    [scope, STALE_MINUTES, CHECKED],
  );
  const issues = await query<{
    id: string;
    title: string;
    condition: string;
    customer_id: string | null;
    connection_id: string | null;
    kind: string | null;
    subject: string | null;
  }>(
    `SELECT i.id, i.title, i.condition::text AS condition, i.customer_id, i.connection_id, b.kind, b.subject
     FROM issues i LEFT JOIN baseline_items b ON b.id = i.baseline_item_id
     WHERE i.closed_at IS NULL AND ($1::uuid IS NULL OR i.customer_id = $1)`,
    [scope],
  );
  const recorded = await query<{
    id: string;
    customer_id: string | null;
    kind: NodeKind;
    name: string;
    site: string | null;
    address: string | null;
    note: string | null;
  }>(
    `SELECT id, customer_id, kind, name, site, address, note FROM topology_nodes
     WHERE $1::uuid IS NULL OR customer_id = $1 OR customer_id IS NULL OR
       EXISTS (SELECT 1 FROM topology_links l WHERE l.customer_id = $1 AND ('m:' || topology_nodes.id) IN (l.from_key, l.to_key))
     ORDER BY lower(name)`,
    [scope],
  );
  const manualLinks = await query<{
    id: string;
    from_key: string;
    to_key: string;
    relation: Relation;
    note: string | null;
  }>(
    `SELECT id, from_key, to_key, relation, note FROM topology_links
     WHERE $1::uuid IS NULL OR customer_id = $1 OR customer_id IS NULL ORDER BY created_at`,
    [scope],
  );

  const nodes = new Map<string, TopologyNode>();
  const links: TopologyLink[] = [];
  const linked = new Set<string>();
  const put = (n: TopologyNode) => {
    nodes.set(n.key, n);
    return n;
  };
  const link = (
    from: string,
    to: string,
    relation: Relation,
    evidence: TopologyLink["evidence"] = "observed",
  ) => {
    const key = `${from}|${relation}|${to}`;
    if (linked.has(key)) return;
    linked.add(key);
    links.push({ key, from, to, relation, evidence, note: null, recordId: null });
  };

  put({
    ...blank("opsx", "opsx", "OpsX"),
    sub: "Observer · reads only",
    facts: [
      ["In the data path?", "No. If OpsX stops, data still flows"],
      ["Changes anything?", "No"],
    ],
  });
  for (const c of customers) {
    const own = checks.filter((x) => x.customer_id === c.id);
    const n = put({
      ...blank(`customer:${c.id}`, "customer", c.name),
      customerId: c.id,
      sub: c.status,
      state: worst(own.map((x) => x.condition)),
      evidence: own.length ? "monitored" : "observed",
      to: `/customers/${c.id}`,
      facts: [["Status", c.status]],
    });
    n.issues = issues
      .filter((i) => i.customer_id === c.id)
      .map(({ id, title, condition }) => ({ id, title, condition }));
  }
  for (const k of connections) {
    put({
      ...blank(`splunk:${k.id}`, "splunk", k.name),
      customerId: k.customer_id,
      sub: k.host,
      state: (k.health ?? "unknown") as NodeState,
      evidence: k.health ? "monitored" : "observed",
      lastEvidence: k.observed_at,
      to: `/infrastructure/${k.id}`,
      facts: [
        ["Address", k.host],
        ["Connection Doctor", k.status === "ok" ? "passed" : k.status],
        ["Health report", k.explanation ?? "Not read yet"],
      ],
    });
    link(`splunk:${k.id}`, "opsx", "observed_by");
    if (k.customer_id) link(`customer:${k.customer_id}`, `splunk:${k.id}`, "owns");
  }

  // Checks don't store a connection. The one reporting the check's index holds it, otherwise the customer's first Splunk,
  // so a resource that went fully silent stays on the graph.
  const indexHome = new Map(
    facts
      .filter((f) => f.kind === "index_activity")
      .map((f) => [`${owner.get(f.connection_id)}/${f.subject}`, f.connection_id]),
  );
  const connectionFor = (c: (typeof checks)[number]) => {
    const index = indexOfItem(c.kind, c.subject);
    return (
      (index && indexHome.get(`${c.customer_id}/${index}`)) ||
      connections.find((k) => k.customer_id === c.customer_id)?.id ||
      null
    );
  };
  const indexKey = (conn: string, name: string) => `index:${conn}:${name}`;
  // A telemetry node opens its Source detail page when OpsX knows the customer; otherwise the Sources list.
  const sourceTo = (conn: string, type: "host" | "index" | "sourcetype", name: string, tab?: string) => {
    const c = owner.get(conn);
    return c ? `/telemetry/source/${c}/${type}/${encodeURIComponent(name)}${tab ? `?tab=${tab}` : ""}` : "/telemetry";
  };
  const ensureIndex = (conn: string, name: string) =>
    nodes.get(indexKey(conn, name)) ??
    put({
      ...blank(indexKey(conn, name), "index", name),
      customerId: owner.get(conn) ?? null,
      to: sourceTo(conn, "index", name),
    });
  const ensureHost = (conn: string, name: string) =>
    nodes.get(`host:${conn}:${name}`) ??
    put({
      ...blank(`host:${conn}:${name}`, "host", name),
      customerId: owner.get(conn) ?? null,
      to: sourceTo(conn, "host", name),
    });
  const ensureLogType = (conn: string, subject: string) => {
    const key = `logtype:${conn}:${subject}`;
    const found = nodes.get(key);
    if (found) return found;
    const { index, value } = splitSource(subject);
    const [host, name] = value.split("|");
    const n = put({
      ...blank(key, "logtype", name ?? value),
      customerId: owner.get(conn) ?? null,
      sub: host ?? null,
      to: host ? sourceTo(conn, "host", host, "logtypes") : "/telemetry",
    });
    if (host) {
      ensureHost(conn, host);
      ensureIndex(conn, index);
      link(`host:${conn}:${host}`, key, "sends");
      link(key, indexKey(conn, index), "stored_in");
    }
    return n;
  };

  for (const f of facts) {
    const conn = f.connection_id;
    const touch = (n: TopologyNode) => {
      n.lastEvidence = newest(n.lastEvidence, f.observed_at);
    };
    if (f.kind === "index_activity" && (f.events ?? 0) > 0) {
      const n = ensureIndex(conn, f.subject);
      touch(n);
      n.facts.push(["Events · 24 h", Math.round(f.events!).toLocaleString("en-US")]);
      link(`splunk:${conn}`, n.key, "stores");
    } else if (f.kind === "host_activity" && (f.events ?? 0) > 0) {
      const { index, value } = splitSource(f.subject);
      const n = ensureHost(conn, value);
      touch(n);
      n.facts.push([`Events · 24 h · ${index}`, Math.round(f.events!).toLocaleString("en-US")]);
      ensureIndex(conn, index);
      link(n.key, indexKey(conn, index), "reports_to");
      link(`splunk:${conn}`, indexKey(conn, index), "stores");
    } else if (f.kind === "logtype_pattern") {
      const n = ensureLogType(conn, f.subject);
      touch(n);
      n.facts.push(
        ["Role", f.role ?? "—"],
        ["Pattern", (f.pattern ?? "not learned").replace("_", " ")],
      );
    } else if (f.kind === "forwarder" && detail) {
      const n = put({
        ...blank(`forwarder:${conn}:${f.subject}`, "forwarder", f.subject),
        customerId: owner.get(conn) ?? null,
        to: sourceTo(conn, "host", f.subject),
      });
      touch(n);
      link(n.key, `splunk:${conn}`, "sends_to");
    }
  }

  // Approved checks: the state, and the resource itself if it has fallen out of recent discovery.
  for (const c of checks) {
    const conn = connectionFor(c);
    if (!conn) continue;
    const check: NodeCheck = {
      kind: c.kind,
      subject: c.subject,
      condition: c.condition,
      actual: c.actual,
      evaluatedAt: c.evaluated_at,
      itemId: c.id,
    };
    let n: TopologyNode | null = null;
    if (c.kind === "telemetry_index" || c.kind === "ingestion_allowance") {
      n = ensureIndex(conn, c.subject);
      link(`splunk:${conn}`, n.key, "stores");
    } else if (!detail) {
      continue;
    } else if (c.kind === "telemetry_host") {
      const { index, value } = splitSource(c.subject);
      n = ensureHost(conn, value);
      ensureIndex(conn, index);
      link(n.key, indexKey(conn, index), "reports_to");
      link(`splunk:${conn}`, indexKey(conn, index), "stores");
    } else if (c.kind === "telemetry_logtype") {
      n = ensureLogType(conn, c.subject);
    } else if (c.kind === "telemetry_sourcetype") {
      n = ensureIndex(conn, splitSource(c.subject).index);
    } else if (c.kind === "telemetry_forwarder") {
      const key = `forwarder:${conn}:${c.subject}`;
      n = nodes.get(key) ?? put({
        ...blank(key, "forwarder", c.subject),
        customerId: owner.get(conn) ?? null,
        to: sourceTo(conn, "host", c.subject),
      });
      link(key, `splunk:${conn}`, "sends_to");
    } else if (c.kind === "scheduled_search") {
      n = put({
        ...blank(`search:${conn}:${c.subject}`, "search", c.subject),
        customerId: owner.get(conn) ?? null,
        to: "/splunk/searches",
      });
      link(n.key, `splunk:${conn}`, "runs_on");
    }
    if (!n) continue;
    n.checks.push(check);
    n.evidence = "monitored";
    n.lastEvidence = newest(n.lastEvidence, c.evaluated_at);
  }

  // A node's state is its own checks. A host that lost a log type, or an index with a failing log type, is not shown
  // as fine: it is at least Degraded while it still reports.
  const carried = new Map<string, boolean>();
  for (const l of links)
    if (l.relation === "sends") {
      const t = nodes.get(l.to);
      if (t?.checks.some((c) => c.condition === "broken" || c.condition === "degraded"))
        carried.set(l.from, true);
    }
  for (const n of nodes.values()) {
    if (n.kind === "customer" || n.kind === "splunk" || n.kind === "opsx") continue;
    const main = n.checks.map((c) => c.condition);
    n.state = worst(main);
    if (carried.get(n.key) && (n.state === "healthy" || n.state === null))
      n.state = "degraded";
  }

  const placeIssue = (i: (typeof issues)[number]) => {
    const short = { id: i.id, title: i.title, condition: i.condition };
    if (i.kind && i.subject) {
      for (const n of nodes.values())
        if (n.checks.some((c) => c.kind === i.kind && c.subject === i.subject))
          return n.issues.push(short);
    }
    if (i.connection_id) nodes.get(`splunk:${i.connection_id}`)?.issues.push(short);
    return 0;
  };
  issues.forEach(placeIssue);

  // A shared component appears for a customer only when a link ties it to something in this view.
  const inView = (id: string) => {
    if (!scope) return true;
    const key = `m:${id}`;
    return manualLinks.some(
      (l) =>
        (l.from_key === key && nodes.has(l.to_key)) ||
        (l.to_key === key && nodes.has(l.from_key)),
    );
  };
  for (const r of recorded) {
    if (!r.customer_id && !inView(r.id)) continue;
    const key = `m:${r.id}`;
    put({
      ...blank(key, r.kind, r.name),
      evidence: "configured",
      customerId: r.customer_id,
      sub: r.site ?? r.address,
      recordId: r.id,
      site: r.site,
      address: r.address,
      note: r.note,
      facts: [
        ["Site", r.site ?? "—"],
        ["Address", r.address ?? "—"],
        ["Health", "Unknown. A person recorded this, no integration watches it"],
      ],
    });
  }
  for (const l of manualLinks) {
    if (!nodes.has(l.from_key) || !nodes.has(l.to_key)) continue;
    links.push({
      key: `r:${l.id}`,
      from: l.from_key,
      to: l.to_key,
      relation: l.relation,
      evidence: "configured",
      note: l.note,
      recordId: l.id,
    });
  }
  return { nodes: [...nodes.values()], links };
}
