import { useBlock } from "../app/report/source";
import { diagram } from "../app/report/snapshot";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { Link, useNavigate } from "react-router-dom";
import { Maximize, Minus, Plus } from "lucide-react";
import { EVIDENCE_LABEL, HOP_WORD, KIND_LABEL, NODE_H, NODE_W, type Evidence, type HopState, type Point } from "./model";

// How OpsX knows a link exists, in words for the hover card. A link never carries a health of its own; a source → Splunk
// hop carries a delivery state only because the source's silence check measures it.
const LINK_EVIDENCE: Record<Evidence, string> = {
  monitored: "checked",
  observed: "seen in data",
  configured: "recorded by a person",
};

// Topology canvas: the one drawing surface for fleet, architecture, relationships and impact. Zoom, pan, drag. A box
// shows its kind, its state as a word and an icon, and a border that says how OpsX knows about it.
// Hover (or keyboard focus) a box: a card with its health and evidence, and the path data takes through it stays lit
// (everything upstream and downstream along recorded or observed links); the rest fades. Double-click, or "Open" on
// the card, goes to the resource's own page. Links never get a health colour: OpsX doesn't measure a link's health.

export interface CanvasNode {
  key: string;
  name: string;
  sub?: string | null;
  kind: string;
  state: string | null;
  evidence: Evidence;
  mark?: "start" | "confirmed" | "possible" | "clear" | "dim";
  issues?: number;
  /** The resource's own page (Resource 360°, Splunk environment, customer), when it has one. */
  to?: string | null;
  facts?: Array<[string, string]>;
  lastEvidence?: string | null;
  checks?: number;
}

export interface CanvasLink {
  key: string;
  from: string;
  to: string;
  label: string;
  evidence: Evidence;
  hot?: boolean;
  logical?: boolean; // Seen in the data, not a recorded path.
  /** Delivery state of a source → Splunk hop, only where a check measures it (model.ts hopState). */
  state?: HopState;
  /** A person's note on a recorded link. */
  note?: string | null;
}

const STATE: Record<string, { icon: string; word: string; tone: string }> = {
  healthy: { icon: "✓", word: "Healthy", tone: "ok" },
  degraded: { icon: "!", word: "Degraded", tone: "warn" },
  broken: { icon: "✕", word: "Broken", tone: "bad" },
  unknown: { icon: "?", word: "Unknown", tone: "muted" },
};
const NOT_CHECKED = { icon: "–", word: "Not checked", tone: "muted" };

const clip = (s: string, n: number) =>
  s.length > n ? `${s.slice(0, n - 1)}…` : s;

const since = (iso: string | null | undefined) => {
  if (!iso) return null;
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  return min < 1 ? "just now" : min < 120 ? `${min} min ago` : min < 2880 ? `${Math.round(min / 60)} h ago` : `${Math.round(min / 1440)} days ago`;
};

function curve(a: Point, b: Point) {
  const leftToRight = b.x >= a.x + NODE_W;
  const rightToLeft = b.x + NODE_W <= a.x;
  if (!leftToRight && !rightToLeft) {
    const down = b.y >= a.y;
    const x1 = a.x + NODE_W / 2;
    const x2 = b.x + NODE_W / 2;
    const y1 = down ? a.y + NODE_H : a.y;
    const y2 = down ? b.y : b.y + NODE_H;
    const my = (y1 + y2) / 2;
    return {
      d: `M${x1},${y1} C${x1},${my} ${x2},${my} ${x2},${y2}`,
      mid: { x: (x1 + x2) / 2, y: my },
    };
  }
  const x1 = leftToRight ? a.x + NODE_W : a.x;
  const x2 = leftToRight ? b.x : b.x + NODE_W;
  const y1 = a.y + NODE_H / 2;
  const y2 = b.y + NODE_H / 2;
  const mx = (x1 + x2) / 2;
  return {
    d: `M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`,
    mid: { x: mx, y: (y1 + y2) / 2 },
  };
}

// Everything reachable from `start` following link direction (down) and against it (up).
function reach(start: string, links: CanvasLink[]) {
  const walk = (next: (l: CanvasLink) => [string, string]) => {
    const seen = new Set([start]);
    const queue = [start];
    while (queue.length) {
      const at = queue.shift()!;
      for (const l of links) {
        const [a, b] = next(l);
        if (a === at && !seen.has(b)) {
          seen.add(b);
          queue.push(b);
        }
      }
    }
    return seen;
  };
  return { down: walk((l) => [l.from, l.to]), up: walk((l) => [l.to, l.from]) };
}

export function Canvas({
  nodes,
  links,
  positions,
  selected,
  onSelect,
  onMove,
  height = 440,
  label,
  center,
  fill,
  wheelZoom = true,
  fitKey,
}: {
  nodes: CanvasNode[];
  links: CanvasLink[];
  positions: Map<string, Point>;
  selected: string | null;
  onSelect: (key: string | null) => void;
  onMove?: (key: string, p: Point) => void;
  height?: number;
  label: string;
  center?: string | null; // Bring this box into view.
  fill?: boolean; // Take all the height the workspace gives it.
  /** False inside a scrolling panel: the wheel scrolls the panel; zoom stays on the buttons and the +/− keys. */
  wheelZoom?: boolean;
  /** Changes when the positions are replaced wholesale (the automatic layout arrived): fit again. */
  fitKey?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();
  const [view, setView] = useState({ x: 20, y: 20, k: 1 });
  const viewRef = useRef(view);
  viewRef.current = view;
  // Smooth only for jumps the user asked for (buttons, fit, find); wheel and drag follow the hand directly.
  const [gliding, setGliding] = useState(false);
  const glide = useRef<number | undefined>(undefined);
  const jump = (next: (v: typeof view) => typeof view) => {
    setGliding(true);
    window.clearTimeout(glide.current);
    glide.current = window.setTimeout(() => setGliding(false), 320);
    setView(next);
  };
  const [hover, setHover] = useState<string | null>(null);
  const leave = useRef<number | undefined>(undefined);
  const enter = (key: string) => {
    window.clearTimeout(leave.current);
    setHover(key);
  };
  // A short grace period, so the pointer can travel from the box onto its card.
  const exit = () => {
    window.clearTimeout(leave.current);
    leave.current = window.setTimeout(() => setHover(null), 160);
  };
  useEffect(() => () => {
    window.clearTimeout(leave.current);
    window.clearTimeout(glide.current);
  }, []);
  const drag = useRef<
    | {
        mode: "pan" | "node";
        key?: string;
        sx: number;
        sy: number;
        ox: number;
        oy: number;
        moved: boolean;
      }
    | null
  >(null);

  // Fill mode: exactly the room left on screen below the map's top (was a fixed guess, so the map ran past the bottom
  // edge and fit centred the drawing out of sight). At least 420 px; re-measured on resize.
  const [fillH, setFillH] = useState<number | null>(null);
  useEffect(() => {
    if (!fill) return;
    const measure = () => {
      const el = box.current;
      if (!el) return;
      const top = el.getBoundingClientRect().top + window.scrollY;
      setFillH(Math.max(420, Math.round(window.innerHeight - top - 16)));
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [fill]);

  const fit = useCallback(() => {
    const el = box.current;
    if (!el || !positions.size) return;
    const pts = [...positions.values()];
    const minX = Math.min(...pts.map((p) => p.x));
    const minY = Math.min(...pts.map((p) => p.y));
    const maxX = Math.max(...pts.map((p) => p.x)) + NODE_W;
    const maxY = Math.max(...pts.map((p) => p.y)) + NODE_H;
    const pad = 24;
    const k = Math.min(
      1.1,
      (el.clientWidth - pad * 2) / (maxX - minX || 1),
      (el.clientHeight - pad * 2) / (maxY - minY || 1),
    );
    return {
      k,
      x: (el.clientWidth - (maxX - minX) * k) / 2 - minX * k,
      y: (el.clientHeight - (maxY - minY) * k) / 2 - minY * k,
    };
  }, [positions]);

  // Fit when the set of boxes changes, never while someone is dragging one.
  const shape = useMemo(() => nodes.map((n) => n.key).join("|"), [nodes]);
  useEffect(() => {
    const v = fit();
    if (v) setView(v);
  }, [shape, fitKey, fillH]); // eslint-disable-line react-hooks/exhaustive-deps
  const refit = () => {
    const v = fit();
    if (v) jump(() => v);
  };

  useEffect(() => {
    const p = center ? positions.get(center) : null;
    const el = box.current;
    if (!p || !el) return;
    jump((v) => ({
      ...v,
      x: el.clientWidth / 2 - (p.x + NODE_W / 2) * v.k,
      y: el.clientHeight / 2 - (p.y + NODE_H / 2) * v.k,
    }));
  }, [center]); // eslint-disable-line react-hooks/exhaustive-deps

  const zoomBy = (factor: number, cx: number, cy: number) => (v: typeof view) => {
    const k = Math.min(2.5, Math.max(0.15, v.k * factor));
    const r = k / v.k;
    return { k, x: cx - (cx - v.x) * r, y: cy - (cy - v.y) * r };
  };
  useEffect(() => {
    const el = box.current;
    if (!el || !wheelZoom) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      setView(zoomBy(e.deltaY < 0 ? 1.12 : 0.89, e.clientX - r.left, e.clientY - r.top));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const down = (e: ReactPointerEvent, key?: string) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const p = key ? positions.get(key) : null;
    drag.current = {
      mode: key ? "node" : "pan",
      key,
      sx: e.clientX,
      sy: e.clientY,
      ox: p ? p.x : view.x,
      oy: p ? p.y : view.y,
      moved: false,
    };
    box.current?.setPointerCapture(e.pointerId);
  };
  const move = (e: ReactPointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.sx;
    const dy = e.clientY - d.sy;
    if (Math.abs(dx) + Math.abs(dy) > 4) d.moved = true;
    if (!d.moved) return;
    setHover(null);
    if (d.mode === "pan") setView((v) => ({ ...v, x: d.ox + dx, y: d.oy + dy }));
    else if (onMove && d.key)
      onMove(d.key, {
        x: Math.round(d.ox + dx / viewRef.current.k),
        y: Math.round(d.oy + dy / viewRef.current.k),
      });
  };
  const up = () => {
    const d = drag.current;
    drag.current = null;
    if (!d || d.moved) return;
    onSelect(d.mode === "node" && d.key ? (d.key === selected ? null : d.key) : null);
  };
  const byKey = useMemo(() => new Map(nodes.map((n) => [n.key, n])), [nodes]);
  const open = (key: string) => {
    const to = byKey.get(key)?.to;
    if (to) navigate(to);
  };
  const keys = (e: ReactKeyboardEvent, key: string) => {
    if (e.key === "Enter" && e.shiftKey) {
      e.preventDefault();
      open(key);
      return;
    }
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onSelect(key === selected ? null : key);
    }
    const step = { ArrowLeft: [-10, 0], ArrowRight: [10, 0], ArrowUp: [0, -10], ArrowDown: [0, 10] }[e.key];
    const p = positions.get(key);
    if (step && onMove && p && key === selected) {
      e.preventDefault();
      onMove(key, { x: p.x + step[0]!, y: p.y + step[1]! });
    }
  };

  const center0 = () => [
    (box.current?.clientWidth ?? 800) / 2,
    (box.current?.clientHeight ?? height) / 2,
  ] as const;
  // Zoom keys anywhere inside the diagram (a box or a zoom button has focus).
  const zoomKeys = (e: ReactKeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "+" || e.key === "=") jump(zoomBy(1.25, ...center0()));
    else if (e.key === "-") jump(zoomBy(0.8, ...center0()));
    else if (e.key === "0") refit();
    else return;
    e.preventDefault();
  };

  // The lit path: what the hovered (else selected) box sends to and receives from.
  const focus = hover ?? selected;
  const path = useMemo(() => {
    if (!focus || !byKey.has(focus)) return null;
    const { down: dn, up: upward } = reach(focus, links);
    const nodesOn = new Set([...dn, ...upward]);
    const linksOn = new Set(
      links.filter((l) => (dn.has(l.from) && dn.has(l.to)) || (upward.has(l.from) && upward.has(l.to))).map((l) => l.key),
    );
    return { nodesOn, linksOn };
  }, [focus, links, byKey]);
  const lit = path && path.nodesOn.size > 1 ? path : null;

  const hovered = hover ? byKey.get(hover) : null;
  const hp = hover ? positions.get(hover) : null;
  const card = (() => {
    if (!hovered || !hp || !box.current) return null;
    const w = box.current.clientWidth;
    const h = box.current.clientHeight;
    const right = view.x + (hp.x + NODE_W) * view.k + 10;
    const left = view.x + hp.x * view.k - 10;
    const flip = right + 260 > w;
    // Kept inside the part of the diagram that is on screen (the canvas can run past the window's bottom edge or be
    // scrolled up past its top). The card is at most about 330 px tall and scrolls inside when there is less room.
    const r = box.current.getBoundingClientRect();
    const top = Math.max(8, 8 - r.top);
    const bottom = Math.min(h, window.innerHeight - r.top) - 8;
    return { x: flip ? Math.max(8, left - 260) : right, y: Math.max(top, Math.min(view.y + hp.y * view.k, bottom - 330)) };
  })();

  // A report gets the whole diagram, not the part on the screen, and what it says as tables.
  const svg = useRef<SVGSVGElement>(null);
  const report = useBlock(() => {
    const g = svg.current?.querySelector<SVGGElement>(".tp-view");
    const pics = svg.current && g ? diagram(svg.current, g) : [];
    const shown = nodes.filter((n) => positions.has(n.key));
    const known = (e: string) => ({ monitored: "Monitored by a check", observed: "Seen, no check", configured: "Recorded by a person" })[e] ?? e;
    return [
      ...pics.map((p, i) => ({ k: "image" as const, alt: `${label}${pics.length > 1 ? `, part ${i + 1} of ${pics.length}` : ""}`, ...p })),
      {
        k: "table" as const,
        head: ["Resource", "Kind", "State", "How OpsX knows it", "Open alarms"],
        rows: shown.map((n) => {
          const s = n.evidence === "configured" || !n.state ? NOT_CHECKED : (STATE[n.state] ?? NOT_CHECKED);
          return [{ t: n.name, ...(n.sub ? { sub: n.sub } : {}) }, KIND_LABEL[n.kind] ?? n.kind, { t: n.evidence === "configured" ? "Health unknown" : s.word, s: ({ ok: "ok", warn: "warn", bad: "bad" } as Record<string, "ok" | "warn" | "bad">)[s.tone] ?? ("unk" as const) }, known(n.evidence), n.issues ? String(n.issues) : "0"];
        }),
      },
      {
        k: "table" as const,
        head: ["From", "Relationship", "To", "Evidence", "Data"],
        rows: links.filter((l) => positions.has(l.from) && positions.has(l.to)).map((l) => [byKey.get(l.from)?.name ?? l.from, l.label, byKey.get(l.to)?.name ?? l.to, `${LINK_EVIDENCE[l.evidence]}${l.logical ? ", not a recorded network path" : ""}`, l.state ? (HOP_WORD[l.state] ?? "") : "Not judged"]),
      },
    ];
  });

  return (
    <div ref={report} className="contents">
    <div
      ref={box}
      className="tp-canvas"
      style={fill ? (fillH ? { height: fillH } : undefined) : { height }}
      data-fill={fill || undefined}
      data-lit={lit ? "" : undefined}
      onPointerDown={(e) => down(e)}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={() => (drag.current = null)}
      onKeyDown={zoomKeys}
    >
      <svg ref={svg} width="100%" height="100%" role="group" aria-label={`${label}. Plus and minus zoom, 0 fits; Enter selects a box, Shift+Enter opens it.`}>
        <defs>
          <marker id="tp-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0,0 L8,4 L0,8 z" className="tp-arrow" />
          </marker>
        </defs>
        <g
          className={gliding ? "tp-view glide" : "tp-view"}
          style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` }}
        >
          {links.map((l) => {
            const a = positions.get(l.from);
            const b = positions.get(l.to);
            if (!a || !b) return null;
            const { d, mid } = curve(a, b);
            const onPath = !!lit?.linksOn.has(l.key);
            const near = l.hot || onPath || l.from === selected || l.to === selected;
            const named = l.from === focus || l.to === focus || (l.hot && !lit);
            return (
              <g
                key={l.key}
                className={`tp-link${near ? " hot" : ""}${onPath ? " flow" : ""}${lit && !onPath ? " faded" : ""}${l.evidence === "configured" ? " configured" : ""}${l.logical ? " logical" : ""}${l.state ? ` st-${l.state}` : ""}`}
              >
                <path d={d} markerEnd="url(#tp-arrow)">
                  <title>
                    {`${byKey.get(l.from)?.name ?? l.from} ${l.label} ${byKey.get(l.to)?.name ?? l.to} · ${LINK_EVIDENCE[l.evidence]}${l.logical ? ", logical (not a recorded network path)" : ""}${l.state ? ` · ${HOP_WORD[l.state]}` : ""}`}
                  </title>
                </path>
                {/* Data moving along the line only where a check proves it arrives (final improvements part 1): late
                    data moves slower and amber; a stopped or unverified hop never moves. */}
                {(l.state === "arriving" || l.state === "late") && <path d={d} className="tp-flow" aria-hidden />}
                {named && (
                  <text x={mid.x} y={mid.y - 5} textAnchor="middle">
                    {l.label}
                  </text>
                )}
              </g>
            );
          })}
          {nodes.map((n) => {
            const p = positions.get(n.key);
            if (!p) return null;
            const s = n.state ? (STATE[n.state] ?? NOT_CHECKED) : NOT_CHECKED;
            const showState = n.evidence !== "configured" && n.kind !== "opsx";
            const faded = lit && !lit.nodesOn.has(n.key);
            return (
              <g
                key={n.key}
                transform={`translate(${p.x},${p.y})`}
                className={`tp-node ev-${n.evidence}${n.key === selected ? " on" : ""}${n.key === hover ? " hover" : ""}${faded ? " faded" : ""}${n.mark ? ` mark-${n.mark}` : ""}`}
                role="button"
                tabIndex={0}
                aria-pressed={n.key === selected}
                aria-label={`${KIND_LABEL[n.kind] ?? n.kind} ${n.name}, ${n.evidence === "configured" ? "recorded by a person, health unknown" : s.word}${n.issues ? `, ${n.issues} open alarm${n.issues === 1 ? "" : "s"}` : ""}`}
                onPointerDown={(e) => down(e, n.key)}
                onPointerEnter={() => !drag.current && enter(n.key)}
                onPointerLeave={exit}
                onFocus={() => enter(n.key)}
                onBlur={exit}
                onDoubleClick={() => open(n.key)}
                onKeyDown={(e) => keys(e, n.key)}
              >
                <rect width={NODE_W} height={NODE_H} rx={7} />
                <text x={12} y={16} className="tp-kind">
                  {KIND_LABEL[n.kind] ?? n.kind}
                </text>
                <text x={12} y={33} className="tp-name">
                  {clip(n.name, 23)}
                </text>
                <text x={12} y={48} className="tp-sub">
                  {clip(n.sub ?? "", 28)}
                </text>
                {showState && (
                  <g transform={`translate(${NODE_W - 16},15)`} className={`tp-state ${s.tone}`}>
                    {/* A broken resource draws the eye once when it appears; reduced motion keeps it still. */}
                    {s.tone === "bad" && <circle r={8} className="tp-pulse" />}
                    <circle r={8} />
                    <text textAnchor="middle" y={3.5}>
                      {s.icon}
                    </text>
                  </g>
                )}
                {!!n.issues && (
                  <text x={NODE_W - 10} y={48} textAnchor="end" className="tp-issues">
                    {n.issues} open
                  </text>
                )}
              </g>
            );
          })}
        </g>
      </svg>
      {hovered && card && (
        <div
          className="tp-card"
          role="tooltip"
          style={{ left: card.x, top: card.y }}
          onPointerDown={(e) => e.stopPropagation()}
          onPointerEnter={() => enter(hovered.key)}
          onPointerLeave={exit}
        >
          <div className="tp-card-kind">{KIND_LABEL[hovered.kind] ?? hovered.kind}</div>
          <div className="tp-card-name">{hovered.name}</div>
          {hovered.sub && <div className="tp-card-sub">{hovered.sub}</div>}
          <div className="tp-card-row">
            {hovered.evidence === "configured" || hovered.kind === "opsx" ? (
              <span className="tp-card-state muted">Health unknown</span>
            ) : (
              <span className={`tp-card-state ${(hovered.state ? (STATE[hovered.state] ?? NOT_CHECKED) : NOT_CHECKED).tone}`}>
                {(hovered.state ? (STATE[hovered.state] ?? NOT_CHECKED) : NOT_CHECKED).icon}{" "}
                {(hovered.state ? (STATE[hovered.state] ?? NOT_CHECKED) : NOT_CHECKED).word}
              </span>
            )}
            <span title={EVIDENCE_LABEL[hovered.evidence].means}>{EVIDENCE_LABEL[hovered.evidence].word}</span>
          </div>
          <dl className="tp-card-facts">
            {[
              ...(hovered.checks !== undefined ? [["Checks", String(hovered.checks || "none")]] : []),
              ["Open problems", String(hovered.issues ?? 0)],
              ...(since(hovered.lastEvidence) ? [["Last evidence", since(hovered.lastEvidence)!]] : []),
              ...(hovered.facts ?? []).slice(0, 3),
            ].map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd title={v}>{clip(v ?? "", 32)}</dd>
              </div>
            ))}
          </dl>
          {(() => {
            // Its direct connections and how OpsX knows each one (at most 4; the rest stay on the diagram).
            const mine = links.filter((l) => l.from === hovered.key || l.to === hovered.key);
            if (!mine.length) return <div className="tp-card-path">No recorded or observed connection</div>;
            return (
              <ul className="tp-card-links" aria-label="Connections">
                {mine.slice(0, 4).map((l) => {
                  const out = l.from === hovered.key;
                  const other = byKey.get(out ? l.to : l.from)?.name ?? (out ? l.to : l.from);
                  return (
                    <li key={l.key} title={l.note ?? undefined}>
                      <span>{clip(`${out ? "→" : "←"} ${out ? l.label : `from`} ${other}`, 30)}</span>
                      <span>{l.state ? HOP_WORD[l.state].split(":")[0] : LINK_EVIDENCE[l.evidence]}</span>
                    </li>
                  );
                })}
                {mine.length > 4 && <li><span>{mine.length - 4} more on the diagram</span><span /></li>}
              </ul>
            );
          })()}
          {lit && (
            <div className="tp-card-path">
              Path: {lit.nodesOn.size - 1} connected resource{lit.nodesOn.size === 2 ? "" : "s"} lit
            </div>
          )}
          {hovered.to ? (
            <Link className="tp-card-open" to={hovered.to}>
              Open details →
            </Link>
          ) : (
            <div className="tp-card-path">Click to select</div>
          )}
        </div>
      )}
      <div className="tp-zoom" onPointerDown={(e) => e.stopPropagation()}>
        <button type="button" className="btn btn-sm" aria-label="Zoom in (+)" title="Zoom in (+)" onClick={() => jump(zoomBy(1.25, ...center0()))}>
          <Plus size={14} aria-hidden="true" />
        </button>
        <button type="button" className="btn btn-sm" aria-label="Zoom out (−)" title="Zoom out (−)" onClick={() => jump(zoomBy(0.8, ...center0()))}>
          <Minus size={14} aria-hidden="true" />
        </button>
        <button type="button" className="btn btn-sm" aria-label="Fit to screen (0)" title="Fit to screen (0)" onClick={refit}>
          <Maximize size={14} aria-hidden="true" />
        </button>
        <span className="tp-zoom-k" aria-live="polite">{Math.round(view.k * 100)}%</span>
      </div>
    </div>
    </div>
  );
}

export function CanvasLegend() {
  return (
    <details className="tp-key">
      <summary>Legend</summary>
    <div className="tp-legend small muted">
      <span><i className="tp-swatch monitored" /> Monitored · live check</span>
      <span><i className="tp-swatch observed" /> Observed · seen, no check</span>
      <span><i className="tp-swatch configured" /> Configured · recorded by a person, health unknown</span>
      <span>··· Logical: logs arrive here, the path isn't recorded</span>
      <span><i className="tp-swatch-line arriving" /> Arriving (moving: checks prove data arrives) · <i className="tp-swatch-line late" /> Late or partial (slower) · <i className="tp-swatch-line stopped" /> Not arriving · <i className="tp-swatch-line unknown" /> Can't be verified (source → Splunk only, from the source's checks)</span>
      <span>✓ Healthy · ! Degraded · ✕ Broken · ? Unknown · – Not checked</span>
      <span>Hover a box: its connections and how OpsX knows each one; its upstream and downstream path stays lit. Click selects, double-click opens. Other links show a relationship, never a health, and never move: only a measured delivery does.</span>
    </div>
    </details>
  );
}
