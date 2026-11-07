import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { Maximize, Minus, Plus } from "lucide-react";
import { KIND_LABEL, NODE_H, NODE_W, type Evidence, type Point } from "./model";

// Topology canvas: the one drawing surface for fleet, architecture, relationships and impact. Zoom, pan, drag. A box
// shows its kind, its state as a word and an icon, and a border that says how OpsX knows about it.

export interface CanvasNode {
  key: string;
  name: string;
  sub?: string | null;
  kind: string;
  state: string | null;
  evidence: Evidence;
  mark?: "start" | "confirmed" | "possible" | "clear" | "dim";
  issues?: number;
}

export interface CanvasLink {
  key: string;
  from: string;
  to: string;
  label: string;
  evidence: Evidence;
  hot?: boolean;
  logical?: boolean; // Seen in the data, not a recorded path.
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

export function Canvas({
  nodes,
  links,
  positions,
  selected,
  onSelect,
  onMove,
  height = 560,
  label,
  center,
  fill,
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
}) {
  const box = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ x: 20, y: 20, k: 1 });
  const viewRef = useRef(view);
  viewRef.current = view;
  const [hover, setHover] = useState<string | null>(null);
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
    setView({
      k,
      x: (el.clientWidth - (maxX - minX) * k) / 2 - minX * k,
      y: (el.clientHeight - (maxY - minY) * k) / 2 - minY * k,
    });
  }, [positions]);

  // Fit when the set of boxes changes, never while someone is dragging one.
  const shape = useMemo(() => nodes.map((n) => n.key).join("|"), [nodes]);
  useEffect(fit, [shape]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const p = center ? positions.get(center) : null;
    const el = box.current;
    if (!p || !el) return;
    setView((v) => ({
      ...v,
      x: el.clientWidth / 2 - (p.x + NODE_W / 2) * v.k,
      y: el.clientHeight / 2 - (p.y + NODE_H / 2) * v.k,
    }));
  }, [center]); // eslint-disable-line react-hooks/exhaustive-deps

  const zoomAt = (factor: number, cx: number, cy: number) =>
    setView((v) => {
      const k = Math.min(2.5, Math.max(0.15, v.k * factor));
      const r = k / v.k;
      return { k, x: cx - (cx - v.x) * r, y: cy - (cy - v.y) * r };
    });
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      zoomAt(e.deltaY < 0 ? 1.12 : 0.89, e.clientX - r.left, e.clientY - r.top);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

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
  const keys = (e: ReactKeyboardEvent, key: string) => {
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
  return (
    <div
      ref={box}
      className="tp-canvas"
      style={fill ? undefined : { height }}
      data-fill={fill || undefined}
      onPointerDown={(e) => down(e)}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={() => (drag.current = null)}
    >
      <svg width="100%" height="100%" role="group" aria-label={label}>
        <defs>
          <marker id="tp-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0,0 L8,4 L0,8 z" className="tp-arrow" />
          </marker>
        </defs>
        <g transform={`translate(${view.x},${view.y}) scale(${view.k})`}>
          {links.map((l) => {
            const a = positions.get(l.from);
            const b = positions.get(l.to);
            if (!a || !b) return null;
            const { d, mid } = curve(a, b);
            const near =
              l.hot || l.from === selected || l.to === selected || l.from === hover || l.to === hover;
            return (
              <g key={l.key} className={`tp-link${near ? " hot" : ""}${l.evidence === "configured" ? " configured" : ""}${l.logical ? " logical" : ""}`}>
                <path d={d} markerEnd="url(#tp-arrow)">
                  <title>{l.label}</title>
                </path>
                {near && (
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
            return (
              <g
                key={n.key}
                transform={`translate(${p.x},${p.y})`}
                className={`tp-node ev-${n.evidence}${n.key === selected ? " on" : ""}${n.mark ? ` mark-${n.mark}` : ""}`}
                role="button"
                tabIndex={0}
                aria-pressed={n.key === selected}
                aria-label={`${KIND_LABEL[n.kind] ?? n.kind} ${n.name}, ${n.evidence === "configured" ? "recorded by a person, health unknown" : s.word}${n.issues ? `, ${n.issues} open issues` : ""}`}
                onPointerDown={(e) => down(e, n.key)}
                onPointerEnter={() => setHover(n.key)}
                onPointerLeave={() => setHover(null)}
                onKeyDown={(e) => keys(e, n.key)}
              >
                <title>{`${n.name}${n.sub ? ` · ${n.sub}` : ""}`}</title>
                <rect width={NODE_W} height={NODE_H} rx={7} />
                <text x={12} y={16} className="tp-kind">
                  {(KIND_LABEL[n.kind] ?? n.kind).toUpperCase()}
                </text>
                <text x={12} y={33} className="tp-name">
                  {clip(n.name, 23)}
                </text>
                <text x={12} y={48} className="tp-sub">
                  {clip(n.sub ?? "", 28)}
                </text>
                {showState && (
                  <g transform={`translate(${NODE_W - 16},15)`} className={`tp-state ${s.tone}`}>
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
      <div className="tp-zoom" onPointerDown={(e) => e.stopPropagation()}>
        <button type="button" className="btn btn-sm" aria-label="Zoom in" onClick={() => zoomAt(1.25, ...center0())}>
          <Plus size={14} aria-hidden="true" />
        </button>
        <button type="button" className="btn btn-sm" aria-label="Zoom out" onClick={() => zoomAt(0.8, ...center0())}>
          <Minus size={14} aria-hidden="true" />
        </button>
        <button type="button" className="btn btn-sm" aria-label="Fit to view" onClick={fit}>
          <Maximize size={14} aria-hidden="true" />
        </button>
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
      <span>✓ Healthy · ! Degraded · ✕ Broken · ? Unknown · – Not checked</span>
    </div>
    </details>
  );
}
