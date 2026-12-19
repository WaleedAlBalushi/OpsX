import { useEffect, useState } from "react";
import { NODE_H, NODE_W, type Point } from "./model";

/** ELK positions for a read-only map, with `fallback` until (or if) the layout isn't available. */
export function useElk(nodes: LayoutNode[], links: LayoutLink[], fallback: Map<string, Point>): { positions: Map<string, Point>; laidOut: boolean } {
  const [auto, setAuto] = useState<{ key: string; pos: Map<string, Point> } | null>(null);
  const key = `${nodes.map((n) => n.key).join("|")}#${links.map((l) => `${l.from}>${l.to}:${l.relation ?? ""}`).join("|")}`;
  useEffect(() => {
    let alive = true;
    elkLayout(nodes, links)
      .then((pos) => alive && setAuto({ key, pos }))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return auto && auto.key === key ? { positions: auto.pos, laidOut: true } : { positions: fallback, laidOut: false };
}

// Automatic layout for the topology maps with ELK's layered algorithm (elkjs, owner's OK 25 Nov): left to right in the
// direction data travels (sources → Splunk → indexes and searches), crossings minimised, boxes never overlap. Loaded
// on demand, so only the map pages pay for it. Only links OpsX recorded or observed are given to it: layout never
// invents a dependency, it only places what exists. Positions a person saved still win (useDraft).

export interface LayoutNode {
  key: string;
}
export interface LayoutLink {
  from: string;
  to: string;
  relation?: string;
}
// Links that point "up" to what they depend on (a search runs on Splunk, OpsX observes it). For placement only they
// are reversed, so consumers sit to the right of Splunk and sources stay on the left. Drawing keeps the real direction.
const UPSTREAM = new Set(["runs_on", "observed_by"]);

export async function elkLayout(nodes: LayoutNode[], links: LayoutLink[]): Promise<Map<string, Point>> {
  if (!nodes.length) return new Map();
  const { default: ELK } = await import("elkjs/lib/elk.bundled.js");
  const elk = new ELK();
  const ids = new Set(nodes.map((n) => n.key));
  const seen = new Set<string>();
  const edges = links
    .filter((l) => ids.has(l.from) && ids.has(l.to) && l.from !== l.to)
    .filter((l) => {
      const k = `${l.from}>${l.to}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .map((l, i) => (UPSTREAM.has(l.relation ?? "") ? { id: `e${i}`, sources: [l.to], targets: [l.from] } : { id: `e${i}`, sources: [l.from], targets: [l.to] }));
  const out = await elk.layout({
    id: "root",
    layoutOptions: {
      "elk.algorithm": "layered",
      "elk.direction": "RIGHT",
      "elk.layered.spacing.nodeNodeBetweenLayers": "80",
      "elk.spacing.nodeNode": "24",
      "elk.spacing.componentComponent": "48",
      "elk.layered.crossingMinimization.strategy": "LAYER_SWEEP",
      "elk.layered.nodePlacement.strategy": "BRANDES_KOEPF",
      "elk.separateConnectedComponents": "true",
    },
    children: nodes.map((n) => ({ id: n.key, width: NODE_W, height: NODE_H })),
    edges,
  });
  return new Map((out.children ?? []).map((c) => [c.id, { x: Math.round(c.x ?? 0), y: Math.round(c.y ?? 0) }]));
}
