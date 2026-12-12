import { type ReactNode } from "react";
import { Link } from "react-router-dom";
import "./ops.css";

// Operations design system. Three levels: a computed conclusion
// (Summary, Figures), investigation (Queue, charts, Timeline) and evidence on request (Fold). Every figure and phrase
// links to the evidence behind it. Charts draw only real points; missing data is shown as missing.

export type Tone = "ok" | "warn" | "bad" | "unk" | "info";

// L3: raw evidence, folded until asked for.
export function Fold({
  label,
  children,
  open,
}: {
  label: ReactNode;
  children: ReactNode;
  open?: boolean;
}) {
  return (
    <details className="ox-fold" open={open}>
      <summary>{label}</summary>
      <div className="ox-fold-body">{children}</div>
    </details>
  );
}

export interface QueueRef {
  row: string;
  name: string;
  type: string;
  detail?: string;
}
export interface QueueItem {
  id: string;
  tone: "bad" | "warn" | "unk";
  kind: string;
  title: string;
  why: string;
  certainty: string;
  source: string;
  affected: QueueRef[];
  causes: QueueRef[];
  evidence: Array<{ source: string; detail: string }>;
  limits?: string;
  action?: { label: string; link: string };
  verify: string;
}

// ---- Charts (SVG, real points only) ----

const fmtMoney = (v: number, unit?: string | null) =>
  `${unit === "USD" || !unit ? "$" : ""}${v.toFixed(2)}${unit && unit !== "USD" ? ` ${unit}` : ""}`;

const ago = (iso: string) => {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  return m < 60 ? `${m} min ago` : m < 2880 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
};

export interface TimelineItem {
  at: string;
  title: ReactNode;
  meta?: ReactNode;
  tone?: Tone;
  to?: string | null;
}
export function Timeline({
  items,
  empty,
}: {
  items: TimelineItem[];
  empty: ReactNode;
}) {
  if (!items.length) return <div className="ox-empty">{empty}</div>;
  return (
    <ol className="ox-timeline">
      {items.map((x, i) => (
        <li key={i} className={`t-${x.tone ?? "info"}`}>
          <time dateTime={x.at} title={new Date(x.at).toLocaleString()}>
            {new Date(x.at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", hour12: false })}
            <small>{ago(x.at)}</small>
          </time>
          <div>
            <div className="ox-timeline-title">
              {x.to ? <Link to={x.to}>{x.title}</Link> : x.title}
            </div>
            {x.meta && <div className="ox-timeline-meta">{x.meta}</div>}
          </div>
        </li>
      ))}
    </ol>
  );
}

export function StateText({
  tone,
  children,
}: {
  tone: Tone;
  children: ReactNode;
}) {
  return (
    <span className={`ox-state t-${tone}`}>
      <i aria-hidden="true" />
      {children}
    </span>
  );
}

export { fmtMoney }

// ---- Diagrams (AWS relationships only; dashed = an OpsX link, not an AWS relationship) ----

const clip = (t: string, n = 24) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);

export interface PathData {
  gateways: Array<{ row: string; name: string }>;
  subnets: Array<{ row: string; name: string; zone: string | null; routed: boolean; route: string | null }>;
  groups: Array<{ row: string; name: string; ports: string }>;
  instances: Array<{ row: string; name: string; subnet: string | null; groups: string[]; publicIp: boolean }>;
}

// Internet → gateway → routed subnet → security group → instance. Collapses when there are many instances.
export function PathDiagram({ path, max = 7 }: { path: PathData; max?: number }) {
  const shown = path.instances.slice(0, max);
  const more = path.instances.length - shown.length;
  const cols = [
    [{ id: "internet", label: "Internet", sub: "0.0.0.0/0", kind: "danger", row: null as string | null }],
    path.gateways.length ? path.gateways.map((g) => ({ id: g.row, label: "Internet gateway", sub: g.name, kind: "node", row: g.row })) : [{ id: "nogw", label: "No gateway read", sub: "route unknown", kind: "muted", row: null }],
    path.subnets.map((s) => ({ id: s.row, label: /^subnet-/.test(s.name) ? `Subnet ${s.zone ?? ""}`.trim() : s.name, sub: s.routed ? `routed · ${s.zone ?? ""}` : "not routed to the internet", kind: s.routed ? "node" : "muted", row: s.row })),
    path.groups.map((g) => ({ id: g.row, label: g.name, sub: g.ports, kind: "gate", row: g.row })),
    [...shown.map((i) => ({ id: i.row, label: i.name, sub: i.publicIp ? "public address" : "no public address read", kind: "target", row: i.row })), ...(more > 0 ? [{ id: "more", label: `+${more} more`, sub: "listed in the investigation", kind: "muted", row: null }] : [])],
  ];
  const W = 780, NW = 140, NH = 46, GAP = 14;
  const rows = Math.max(...cols.map((c) => c.length));
  const H = rows * (NH + GAP) + GAP;
  const xs = [0, 160, 320, 480, 640];
  const pos = new Map<string, { x: number; y: number }>();
  cols.forEach((c, ci) => c.forEach((n, i) => pos.set(n.id, { x: xs[ci]!, y: (H - c.length * (NH + GAP) + GAP) / 2 + i * (NH + GAP) })));
  const edge = (a: string, b: string, cls = "") => {
    const p = pos.get(a), q = pos.get(b);
    if (!p || !q) return null;
    const x1 = p.x + (a === "internet" ? 110 : NW), y1 = p.y + NH / 2, x2 = q.x, y2 = q.y + NH / 2, mx = (x1 + x2) / 2;
    return <path key={`${a}-${b}`} className={`ox-edge ${cls}`} d={`M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2 - 4},${y2}`} markerEnd="url(#ox-arrow)" />;
  };
  const edges = [
    ...path.gateways.map((g) => edge("internet", g.row, "is-hot")),
    ...path.subnets.map((s) => (path.gateways[0] && s.routed ? edge(path.gateways[0].row, s.row, "is-hot") : null)),
    ...shown.flatMap((i) => i.groups.map((g) => (i.subnet ? edge(i.subnet, g, "is-hot") : null))),
    ...shown.flatMap((i) => i.groups.map((g) => edge(g, i.row, "is-hot"))),
  ];
  return (
    <svg className="ox-path" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Path from the internet to ${path.instances.length} instances`}>
      <defs>
        <marker id="ox-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto">
          <path d="M0,0L10,5L0,10z" className="ox-arrowhead" />
        </marker>
      </defs>
      {edges}
      {cols.flat().map((n) => {
        const p = pos.get(n.id)!;
        const w = n.id === "internet" ? 110 : NW;
        const body = (
          <g className={`ox-node k-${n.kind}`}>
            <title>{`${n.label} — ${n.sub}`}</title>
            <rect x={p.x} y={p.y} width={w} height={NH} rx={n.kind === "danger" || n.kind === "gate" ? NH / 2 : 10} />
            <text x={p.x + w / 2} y={p.y + 20} textAnchor="middle" className="ox-node-label">
              {clip(n.label, 18)}
            </text>
            <text x={p.x + w / 2} y={p.y + 37} textAnchor="middle" className="ox-node-sub">
              {clip(n.sub, 22)}
            </text>
          </g>
        );
        return n.row ? (
          <Link key={n.id} to={`/aws/resource/${n.row}`}>
            {body}
          </Link>
        ) : (
          <g key={n.id}>{body}</g>
        );
      })}
    </svg>
  );
}

export interface CanvasNode {
  id: string;
  label: string;
  sub?: string;
  tone?: "bad" | "warn" | "ok" | "opsx" | "muted";
}
// A resource in the middle, what it depends on (left) and what is attached to it (right). Click selects.
export function RelationCanvas({ center, left, right, selected, onSelect }: { center: CanvasNode; left: CanvasNode[]; right: CanvasNode[]; selected: string; onSelect: (id: string) => void }) {
  const NH = 52, GAP = 14, W = 820, NW = 210, CW = 230;
  const n = Math.max(left.length, right.length, 3);
  const H = n * (NH + GAP) + GAP;
  const ys = (list: CanvasNode[]) => list.map((_, i) => (H - list.length * (NH + GAP) + GAP) / 2 + i * (NH + GAP));
  const ly = ys(left), ry = ys(right);
  const cx = (W - CW) / 2, cy = (H - 76) / 2;
  const node = (x: number, y: number, w: number, h: number, nd: CanvasNode, big = false) => (
    <g
      key={nd.id}
      className={`ox-cnode t-${nd.tone ?? "muted"}${selected === nd.id ? " is-sel" : ""}${big ? " is-center" : ""}`}
      role="button"
      tabIndex={0}
      aria-pressed={selected === nd.id}
      aria-label={`${nd.label}${nd.sub ? `, ${nd.sub}` : ""}`}
      onClick={() => onSelect(nd.id)}
      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), onSelect(nd.id))}
    >
      <title>{`${nd.label}${nd.sub ? ` — ${nd.sub}` : ""}`}</title>
      <rect x={x} y={y} width={w} height={h} rx={12} />
      <text x={x + w / 2} y={y + (big ? 32 : 22)} textAnchor="middle" className="ox-node-label">
        {clip(nd.label, big ? 26 : 24)}
      </text>
      {nd.sub && (
        <text x={x + w / 2} y={y + (big ? 52 : 40)} textAnchor="middle" className="ox-node-sub">
          {clip(nd.sub, 30)}
        </text>
      )}
    </g>
  );
  return (
    <svg className="ox-canvas" viewBox={`0 0 ${W} ${H}`} role="group" aria-label="Relationships of this resource">
      {left.map((nd, i) => (
        <path key={`l${nd.id}`} className={`ox-cedge t-${nd.tone ?? "muted"}`} d={`M${NW},${ly[i]! + NH / 2} C${NW + 80},${ly[i]! + NH / 2} ${cx - 80},${cy + 38} ${cx},${cy + 38}`} />
      ))}
      {right.map((nd, i) => (
        <path key={`r${nd.id}`} className={`ox-cedge t-${nd.tone ?? "muted"}${nd.tone === "opsx" ? " is-opsx" : ""}`} d={`M${cx + CW},${cy + 38} C${cx + CW + 80},${cy + 38} ${W - NW - 80},${ry[i]! + NH / 2} ${W - NW},${ry[i]! + NH / 2}`} />
      ))}
      {left.map((nd, i) => node(0, ly[i]!, NW, NH, nd))}
      {right.map((nd, i) => node(W - NW, ry[i]!, NW, NH, nd))}
      {node(cx, cy, CW, 76, center, true)}
    </svg>
  );
}
