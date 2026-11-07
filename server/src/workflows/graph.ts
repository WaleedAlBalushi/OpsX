import { refsIn } from "./expressions";
import { nodeType } from "./registry";
import type { Definition, WfEdge, WfNode } from "./types";

// Validates a workflow definition before it is saved as a version or run. Errors name the node they belong to.
export interface Problem {
  node?: string;
  message: string;
}

const MAX_NODES = 200;
const ID = /^[A-Za-z][\w-]{0,39}$/;

export function emptyDefinition(): Definition {
  return {
    schema: 1,
    params: [],
    targets: { mode: "none" },
    nodes: [],
    edges: [],
    layout: {},
  };
}

// Accepts unknown JSON and returns a Definition with known fields only (anything extra is dropped).
export function normalize(raw: unknown): Definition {
  const d = (raw ?? {}) as Partial<Definition>;
  return {
    schema: 1,
    params: Array.isArray(d.params) ? d.params.slice(0, 50) : [],
    targets:
      d.targets && typeof d.targets === "object" ? d.targets : { mode: "none" },
    nodes: Array.isArray(d.nodes)
      ? (d.nodes as WfNode[]).slice(0, MAX_NODES + 1)
      : [],
    edges: Array.isArray(d.edges)
      ? (d.edges as WfEdge[]).slice(0, MAX_NODES * 4)
      : [],
    layout: d.layout && typeof d.layout === "object" ? d.layout : {},
  };
}

export function validate(d: Definition): Problem[] {
  const p: Problem[] = [];
  if (d.nodes.length > MAX_NODES)
    p.push({ message: `At most ${MAX_NODES} nodes.` });
  const ids = new Set<string>();
  for (const n of d.nodes) {
    if (!ID.test(n.id ?? ""))
      p.push({
        node: n.id,
        message:
          "Node IDs start with a letter and use letters, digits, - or _.",
      });
    if (ids.has(n.id)) p.push({ node: n.id, message: "Duplicate node ID." });
    ids.add(n.id);
    const t = nodeType(n.type);
    if (!t) {
      p.push({ node: n.id, message: `Unknown node type ${n.type}.` });
      continue;
    }
    const cfg = n.config ?? {};
    for (const f of t.fields)
      if (
        f.required &&
        (cfg[f.key] === undefined || cfg[f.key] === "" || cfg[f.key] === null)
      )
        p.push({ node: n.id, message: `${f.label} is required.` });
    for (const e of t.validate?.(cfg) ?? []) p.push({ node: n.id, message: e });
    for (const v of Object.values(cfg))
      for (const r of refsIn(v)) {
        const m = /^nodes\.([\w-]+)/.exec(r);
        if (m && !d.nodes.some((x) => x.id === m[1]))
          p.push({ node: n.id, message: `References unknown node "${m[1]}".` });
        if (
          /^params\./.test(r) &&
          !d.params.some((x) => x.name === r.split(".")[1])
        )
          p.push({
            node: n.id,
            message: `References unknown parameter "${r.split(".")[1]}".`,
          });
      }
    if (n.retries !== undefined && (n.retries < 0 || n.retries > 3))
      p.push({ node: n.id, message: "Retries must be 0 to 3." });
    if (n.timeoutSec !== undefined && (n.timeoutSec < 1 || n.timeoutSec > 600))
      p.push({ node: n.id, message: "Timeout must be 1 to 600 s." });
  }
  const triggers = d.nodes.filter((n) => nodeType(n.type)?.class === "trigger");
  if (triggers.length !== 1)
    p.push({
      message: triggers.length
        ? "Use exactly one trigger."
        : "Add a trigger (Manual run).",
    });
  for (const e of d.edges) {
    if (!ids.has(e.from) || !ids.has(e.to))
      p.push({
        message: `A connection points to a missing node (${e.from} → ${e.to}).`,
      });
    const t = nodeType(d.nodes.find((n) => n.id === e.from)?.type ?? "");
    if (t && e.port && !(t.ports ?? ["out"]).includes(e.port))
      p.push({ node: e.from, message: `Unknown output "${e.port}".` });
    if (e.from === e.to)
      p.push({ node: e.from, message: "A node can't connect to itself." });
    if (
      nodeType(d.nodes.find((n) => n.id === e.to)?.type ?? "")?.class ===
      "trigger"
    )
      p.push({ node: e.to, message: "Nothing can connect into a trigger." });
  }
  if (order(d) === null)
    p.push({
      message:
        "The workflow has a loop. Phase 1 runs each node once; use a Loop node later (Phase 2).",
    });
  const params = new Set<string>();
  for (const x of d.params) {
    if (!/^[A-Za-z_]\w{0,39}$/.test(x.name ?? ""))
      p.push({ message: `Parameter name "${x.name}" isn't valid.` });
    if (params.has(x.name))
      p.push({ message: `Parameter "${x.name}" is defined twice.` });
    params.add(x.name);
  }
  return p;
}

// Topological order, or null if there is a cycle.
export function order(d: Definition): string[] | null {
  const indeg = new Map(d.nodes.map((n) => [n.id, 0]));
  for (const e of d.edges)
    if (indeg.has(e.to)) indeg.set(e.to, (indeg.get(e.to) ?? 0) + 1);
  const queue = [...indeg.entries()].filter(([, v]) => v === 0).map(([k]) => k);
  const out: string[] = [];
  while (queue.length) {
    const id = queue.shift()!;
    out.push(id);
    for (const e of d.edges.filter((x) => x.from === id)) {
      const v = (indeg.get(e.to) ?? 0) - 1;
      indeg.set(e.to, v);
      if (v === 0) queue.push(e.to);
    }
  }
  return out.length === d.nodes.length ? out : null;
}
