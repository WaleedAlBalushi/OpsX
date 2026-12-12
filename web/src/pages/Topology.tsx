import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api } from "../api";
import { usePortfolio } from "../portfolio";
import { useScope } from "../scope";
import { customerParam } from "../scope-url";
import { type CanvasLink, type CanvasNode } from "../topology/Canvas";
import { elkLayout } from "../topology/elk";

import {
  hopState,
  LOGICAL,
  autoLayout,
  placed,
  relationLabel,
  type Graph,
  type ImpactEntry,
  type Point,
  type TopoLink,
  type TopoNode,
  type Vocabulary,
} from "../topology/model";

// Topology & Dependencies: how monitored environments are built and connected. All views use the one graph from
// /api/topology, so the workspace, customer views and investigations can never disagree.

export const toCanvas = (n: TopoNode, mark?: CanvasNode["mark"]): CanvasNode => ({
  key: n.key,
  name: n.name,
  sub: n.sub,
  kind: n.kind,
  state: n.state,
  evidence: n.evidence,
  issues: n.issues.length,
  mark,
  to: n.to,
  facts: n.facts,
  lastEvidence: n.lastEvidence,
  checks: n.checks.length,
});

// The customer a view is about: the link, then the global scope, then the only customer there is.
export function useCustomer(): [string | null, (id: string) => void] {
  const [params, setParams] = useSearchParams();
  const { scope } = useScope();
  const { rows } = usePortfolio();
  const id =
    customerParam(params) ?? scope ?? (rows?.length === 1 ? rows[0]!.id : null);
  const set = (next: string) => {
    params.set("customer", next);
    params.delete("node");
    params.delete("issue");
    setParams(params, { replace: true });
  };
  return [id, set];
}

// `nodes` (optional) lets a source → Splunk hop carry its delivery state, taken from the source's own checks.
export function linkLabels(links: TopoLink[], v: Vocabulary | null, nodes?: TopoNode[]): CanvasLink[] {
  const byKey = new Map((nodes ?? []).map((n) => [n.key, n]));
  return links.map((l) => ({
    key: l.key,
    from: l.from,
    to: l.to,
    label: l.relation === "received_by" ? "logs arrive in" : l.relation === "stored_on" ? "stored on" : relationLabel(v, l.relation),
    evidence: l.evidence,
    logical: LOGICAL.has(l.relation),
    state: hopState(l.relation, byKey.get(l.from)) ?? undefined,
    note: l.note,
  }));
}

export function useDraft(
  view: string,
  nodes: Array<Pick<TopoNode, "key" | "kind">>,
  graph: Graph | null,
  fleet: boolean,
  reload: () => void,
  // With links, boxes nobody placed get ELK's automatic layout (topology/elk.ts); without, the simple columns.
  links?: Array<{ from: string; to: string; relation?: string }>,
) {
  const [moved, setMoved] = useState<Map<string, Point>>(new Map());
  const [err, setErr] = useState<unknown>(null);
  const [auto, setAuto] = useState<Map<string, Point> | null>(null);
  useEffect(() => setMoved(new Map()), [view]);
  const shapeKey = `${nodes.map((n) => n.key).join("|")}#${(links ?? []).map((l) => `${l.from}>${l.to}:${l.relation ?? ""}`).join("|")}`;
  useEffect(() => {
    if (!links) return;
    let alive = true;
    elkLayout(nodes, links)
      .then((p) => alive && setAuto(p))
      .catch(() => alive && setAuto(null)); // the simple columns stay
    return () => {
      alive = false;
    };
  }, [shapeKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const positions = useMemo(() => {
    const pos = placed(nodes, graph?.layout ?? [], fleet);
    const saved = new Set((graph?.layout ?? []).map((l) => l.node_key));
    if (auto) for (const [k, p] of auto) if (pos.has(k) && !saved.has(k)) pos.set(k, p);
    for (const [k, p] of moved) if (pos.has(k)) pos.set(k, p);
    return pos;
  }, [nodes, graph, moved, fleet, auto]);
  const move = (key: string, p: Point) =>
    setMoved((m) => new Map(m).set(key, p));
  const save = async () => {
    setErr(null);
    try {
      await api.put(`/topology/layout/${view}`, {
        positions: [...moved].map(([key, p]) => ({ key, ...p })),
      });
      setMoved(new Map());
      reload();
    } catch (e) {
      setErr(e);
    }
  };
  const reset = async () => {
    if (!window.confirm("Forget the saved positions in this diagram?")) return;
    setErr(null);
    try {
      await api.del(`/topology/layout/${view}`);
      setMoved(new Map());
      reload();
    } catch (e) {
      setErr(e);
    }
  };
  return { positions, move, save, reset, dirty: moved.size > 0, err, laidOut: !!auto };
}

export const CLASS_WORD = {
  confirmed: "Confirmed problem",
  possible: "May be affected",
  clear: "Evidence says fine",
} as const;

// Hosts and log types can run to thousands, so unless they have a confirmed problem they fold into one count per class.
export function impactDrawing(graph: Graph, start: string, entries: ImpactEntry[]) {
  const nodes = new Map(graph.nodes.map((n) => [n.key, n]));
  const source = (e: ImpactEntry) => ["host", "logtype"].includes(nodes.get(e.key)?.kind ?? "");
  const drawn = entries.filter((e) => !source(e) || e.class === "confirmed").slice(0, 60);
  const folded = entries.filter((e) => !drawn.includes(e));
  const cls = new Map(drawn.map((e) => [e.key, e.class]));
  const items: CanvasNode[] = [];
  const startNode = nodes.get(start);
  if (startNode) items.push(toCanvas(startNode, "start"));
  for (const e of drawn) {
    const n = nodes.get(e.key);
    if (n) items.push(toCanvas(n, cls.get(e.key)));
  }
  const links: CanvasLink[] = [];
  for (const c of ["possible", "clear"] as const) {
    const count = folded.filter((e) => e.class === c).length;
    if (!count) continue;
    const key = `fold:${c}`;
    items.push({
      key,
      name: `${count} source${count === 1 ? "" : "s"}`,
      sub: CLASS_WORD[c],
      kind: "group",
      state: c === "clear" ? "healthy" : "unknown",
      evidence: "observed",
      mark: c,
    });
    links.push({ key, from: key, to: start, label: "behind this", evidence: "observed" });
  }
  const here = new Set(items.map((i) => i.key));
  for (const l of graph.links)
    if (here.has(l.from) && here.has(l.to) && l.relation !== "observed_by")
      links.push({ key: l.key, from: l.from, to: l.to, label: l.relation.replace("_", " "), evidence: l.evidence, hot: true });
  const positions = autoLayout(items);
  return { items, links, positions, folded };
}

