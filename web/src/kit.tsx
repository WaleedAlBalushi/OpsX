import { useBlock } from "./app/report/source";
import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";

// Shared building blocks for the OpsX look (design canvas "OpsX Platform"): sections, KPI cards,
// segmented tabs, charts and step lists. Charts are plain HTML/SVG: bounded, labelled, gaps for missing data.

export type Tone = "ok" | "warn" | "bad" | "info" | "muted";
export const toneOf = (condition: string | null | undefined): Tone =>
  condition === "healthy" || condition === "ok"
    ? "ok"
    : condition === "degraded" || condition === "warn"
      ? "warn"
      : condition === "broken" || condition === "fail"
        ? "bad"
        : "muted";

// --- Page sections -------------------------------------------------------------------------------

export function Section({
  title,
  sub,
  actions,
  children,
  className = "",
  style,
}: {
  title?: ReactNode;
  sub?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
  className?: string;
  style?: React.CSSProperties;
}) {
  return (
    <section className={`card stack ${className}`} style={style}>
      {(title || actions) && (
        <div className="section-head">
          <div>
            {title && <h2>{title}</h2>}
            {sub && <p className="muted small">{sub}</p>}
          </div>
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}

export function KpiCard({
  label,
  value,
  note,
  tone,
  to,
}: {
  label: string;
  value: ReactNode;
  note?: ReactNode;
  tone?: Tone | "fg";
  to?: string;
}) {
  const body = (
    <>
      <span className="label">{label}</span>
      <span className={`value tone-${tone ?? "fg"}`}>{value}</span>
      {note && <span className="muted small">{note}</span>}
    </>
  );
  return to ? (
    <Link to={to} className="card kpi2">
      {body}
    </Link>
  ) : (
    <div className="card kpi2">{body}</div>
  );
}

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  label,
}: {
  options: Array<{ key: T; label: string; count?: number }>;
  value: T;
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <div className="seg" role="tablist" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.key}
          type="button"
          role="tab"
          aria-selected={o.key === value}
          className={o.key === value ? "active" : undefined}
          onClick={() => onChange(o.key)}
        >
          {o.label}
          {o.count !== undefined && <span className="count">{o.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function StateBadge({
  value,
  label,
}: {
  value: string | null | undefined;
  label?: string;
}) {
  const v = value ?? "unknown";
  const text =
    label ??
    (v === "none"
      ? "Not set"
      : v.charAt(0).toUpperCase() + v.slice(1).replace("_", " "));
  return (
    <span className={`pill tone-${v === "none" ? "muted" : toneOf(v)}`} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
      {/* The status shape of the design language (§5). */}
      {v !== "none" && (
        <span
          className="ox-pip"
          data-s={v === "broken" || v === "degraded" || v === "healthy" ? v : "unknown"}
          aria-hidden="true"
          style={{ transform: v === "broken" ? "rotate(45deg) scale(.8)" : "scale(.8)" }}
        />
      )}
      {text}
    </span>
  );
}

export function Progress({
  percent,
  tone = "info",
}: {
  percent: number;
  tone?: Tone;
}) {
  return (
    <span
      className="progress"
      role="img"
      aria-label={`${Math.round(percent)}%`}
    >
      <span
        className={`bg-${tone}`}
        style={{ width: `${Math.max(0, Math.min(100, percent))}%` }}
      />
    </span>
  );
}

// --- Reading a result: facts, a limit bar, what was checked ----------------------------------------

// The numbers behind a verdict, in one strip split by hairlines (never inside a sentence).
export function FactStrip({
  facts,
}: {
  facts: Array<{ label: string; value: ReactNode; note?: ReactNode }>;
}) {
  if (!facts.length) return null;
  return (
    <dl className="facts">
      {facts.map((f) => (
        <div key={f.label} data-r="stat">
          <dt data-r="label">{f.label}</dt>
          <dd>
            <span className="v" data-r="value">{f.value}</span>
            {f.note && <span className="note" data-r="note">{f.note}</span>}
          </dd>
        </div>
      ))}
    </dl>
  );
}

// The top of a page: its state, the answer in a few words, the numbers behind it and at most a few actions.
export function Verdict({
  state,
  stateLabel,
  meta = [],
  title,
  facts = [],
  children,
}: {
  state: string;
  stateLabel?: string;
  meta?: ReactNode[];
  title: ReactNode;
  facts?: Array<{ label: string; value: ReactNode; note?: ReactNode }>;
  children?: ReactNode;
}) {
  return (
    <section className="card stack verdict">
      <div className="meta">
        <StateBadge value={state} label={stateLabel} />
        {meta.filter(Boolean).map((m, i) => (
          <span key={i}>{m}</span>
        ))}
      </div>
      <h1>{title}</h1>
      <FactStrip facts={facts} />
      {children}
    </section>
  );
}

// A measured value against its limit: the fill is the value, the tick is the limit. Tone says which side of the
// limit it is on, so a volume above its minimum and a silence under its maximum are both calm.
export function LimitBar({
  value,
  limit,
  direction,
  scale,
  label,
  tone,
  compact,
}: {
  value: number;
  limit: number;
  direction: "max" | "min";
  scale?: number;
  label: string;
  tone?: Tone;
  compact?: boolean;
}) {
  const top = Math.max(scale ?? Math.max(value, limit) * 1.1, 1e-9);
  const pct = (v: number) => `${Math.max(0, Math.min(100, (v / top) * 100))}%`;
  const over = direction === "max" ? value > limit : value < limit;
  const t = tone ?? (over ? "bad" : "info");
  return (
    <span
      className={`limitbar${compact ? " compact" : ""}`}
      role="img"
      aria-label={`${label}; limit ${direction === "max" ? "at most" : "at least"} ${Math.round(limit)}`}
    >
      <span className="track">
        <span className={`fill bg-${t}`} style={{ width: pct(value) }} />
        <span
          className="tick"
          style={{ left: pct(limit) }}
          title={`limit: ${direction === "max" ? "at most" : "at least"} ${Math.round(limit)}`}
        />
      </span>
      {!compact && <span className="lb-label">{label}</span>}
    </span>
  );
}

// --- Bar chart -------------------------------------------------------------------------------------
// One bar per bucket. null = no data: drawn as a short grey stub, never as zero.

export interface BarPoint {
  label: string;
  value: number | null;
  tone?: Tone;
  // Extra line(s) for the hover card, e.g. "above the even pace" or "3 checks".
  tip?: string;
}

const fmtValue = (v: number) =>
  v > 0 && v < 0.01
    ? "< 0.01"
    : Math.abs(v) >= 100
      ? Math.round(v).toLocaleString("en-US")
      : String(Math.round(v * 100) / 100);

// Instant hover card for a chart: follows the pointer over bars and the arrow keys when focused.
function useHover(count: number) {
  const [active, setActive] = useState<number | null>(null);
  const props = {
    tabIndex: 0,
    onMouseLeave: () => setActive(null),
    onBlur: () => setActive(null),
    onFocus: () => setActive((a) => a ?? count - 1),
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key === "ArrowLeft")
        setActive((a) => Math.max(0, (a ?? count) - 1));
      else if (e.key === "ArrowRight")
        setActive((a) => Math.min(count - 1, (a ?? -1) + 1));
      else if (e.key === "Escape") setActive(null);
      else return;
      e.preventDefault();
    },
  };
  return { active, setActive, props };
}

function HoverCard({
  index,
  count,
  bottom,
  lines,
}: {
  index: number;
  count: number;
  bottom: string;
  lines: Array<string | undefined>;
}) {
  const at = (index + 0.5) / count;
  const align = at < 0.18 ? "left" : at > 0.82 ? "right" : "center";
  return (
    <span
      className={`hovercard ${align}`}
      style={{ left: `${at * 100}%`, bottom }}
      role="status"
    >
      {lines.filter(Boolean).map((l, i) => (
        <span key={i} className={i === 0 ? "h" : undefined}>
          {l}
        </span>
      ))}
    </span>
  );
}

// Long series are grouped into at most `maxBars` bars (the worst / highest value of each group is kept, so a
// spike or a breach is never averaged away). A group with no value at all stays a gap.
function group(points: BarPoint[], maxBars: number): BarPoint[] {
  if (points.length <= maxBars) return points;
  const size = Math.ceil(points.length / maxBars);
  const rank: Record<string, number> = {
    bad: 4,
    warn: 3,
    info: 2,
    ok: 1,
    muted: 0,
  };
  const out: BarPoint[] = [];
  for (let i = 0; i < points.length; i += size) {
    const g = points.slice(i, i + size);
    const vals = g.filter((p) => p.value !== null);
    const top = vals.reduce<BarPoint | null>(
      (a, p) => (!a || (p.value as number) > (a.value as number) ? p : a),
      null,
    );
    const tone = vals.reduce<Tone | undefined>(
      (t, p) =>
        (rank[p.tone ?? "info"] ?? 0) > (rank[t ?? "muted"] ?? 0)
          ? (p.tone ?? "info")
          : t,
      undefined,
    );
    out.push({
      label: `${g[0].label}–${g[g.length - 1].label}`,
      value: top ? top.value : null,
      tone,
      tip: `highest of ${g.length} points${top?.tip ? ` · ${top.tip}` : ""}`,
    });
  }
  return out;
}

export function Bars({
  points: raw,
  lines = [],
  band,
  max,
  height = 200,
  unit,
  axis,
  ariaLabel,
  maxBars = 96,
  onPick,
  picked,
}: {
  points: BarPoint[];
  lines?: Array<{ value: number; label: string; tone: Tone }>;
  // Shaded typical range, e.g. the normal band for a source.
  band?: { low: number; high: number; label: string };
  max?: number;
  height?: number;
  unit: string;
  axis?: string[];
  ariaLabel: string;
  maxBars?: number;
  // Click (or Enter) on a bar; only when every point has its own bar (not grouped).
  onPick?: (index: number) => void;
  picked?: number | null;
}) {
  const points = group(raw, maxBars);
  const pickable = !!onPick && points.length === raw.length;
  const hover = useHover(points.length);
  const top =
    max ??
    Math.max(
      1,
      ...points.map((p) => p.value ?? 0),
      ...lines.map((l) => l.value),
      band?.high ?? 0,
    ) * 1.15;
  const pct = (v: number) => `${Math.min(100, (v / top) * 100)}%`;
  const data = useBlock(() => ({ k: "bars", label: ariaLabel, unit, points: points.map((p) => ({ l: String(p.label), v: p.value, s: p.value === null ? "unk" : ((p.tone as "info") ?? "info") })), lines: lines.map((l) => ({ v: l.value, label: l.label, s: l.tone as "bad" })), band, axis }));
  return (
    <figure ref={data} className="chart" style={{ margin: 0 }}>
      <div
        className="bars"
        style={{ height }}
        role="img"
        aria-label={`${ariaLabel}. ${points.map((p) => `${p.label}: ${p.value === null ? "no data" : `${p.value} ${unit}`}`).join(", ")}. Use the arrow keys for each value.`}
        {...hover.props}
        onKeyDown={(e) => {
          if (pickable && e.key === "Enter" && hover.active !== null) {
            onPick!(hover.active);
            e.preventDefault();
          } else hover.props.onKeyDown(e);
        }}
      >
        <span className="ymax">
          {Math.round(top * 10) / 10} {unit}
        </span>
        {band && (
          <span
            className="band"
            style={{
              bottom: pct(band.low),
              height: `calc(${pct(band.high)} - ${pct(band.low)})`,
            }}
            title={band.label}
          />
        )}
        {lines.map((l) => (
          <span
            key={l.label}
            className={`hline line-${l.tone}`}
            style={{ bottom: pct(l.value) }}
          >
            <span>{l.label}</span>
          </span>
        ))}
        {points.map((p, i) => (
          <span
            key={i}
            className={`${p.value === null ? "bar gap" : `bar bg-${p.tone ?? "info"}`}${hover.active === i ? " on" : ""}${pickable && picked === i ? " picked" : ""}${pickable ? " pick" : ""}`}
            style={{
              height:
                p.value === null ? "8%" : p.value === 0 ? "1px" : pct(p.value),
            }}
            onMouseEnter={() => hover.setActive(i)}
            onClick={pickable ? () => onPick!(i) : undefined}
          />
        ))}
        {hover.active !== null && points[hover.active] && (
          <HoverCard
            index={hover.active}
            count={points.length}
            bottom={`calc(${points[hover.active].value === null ? "8%" : pct(points[hover.active].value ?? 0)} + 8px)`}
            lines={[
              points[hover.active].label,
              points[hover.active].value === null
                ? "no data — a gap, not zero"
                : `${fmtValue(points[hover.active].value!)} ${unit}`,
              points[hover.active].tip,
            ]}
          />
        )}
      </div>
      {axis && (
        <figcaption className="axis">
          {axis.map((a, i) => (
            <span key={i}>{a}</span>
          ))}
        </figcaption>
      )}
    </figure>
  );
}

// Share of items per state as one stacked bar with a legend.
export function Distribution({
  parts,
}: {
  parts: Array<{ label: string; n: number; tone: Tone }>;
}) {
  const total = parts.reduce((n, p) => n + p.n, 0) || 1;
  return (
    <div className="stack" style={{ gap: 8 }}>
      <div
        className="dist"
        role="img"
        aria-label={parts.map((p) => `${p.n} ${p.label}`).join(", ")}
      >
        {parts
          .filter((p) => p.n > 0)
          .map((p) => (
            <span
              key={p.label}
              className={`bg-${p.tone}`}
              style={{ width: `${(p.n / total) * 100}%` }}
            />
          ))}
      </div>
      <div className="legend">
        {parts.map((p) => (
          <span key={p.label}>
            <span className={`dot bg-${p.tone}`} />
            {p.label} <strong>{p.n}</strong>
          </span>
        ))}
      </div>
    </div>
  );
}

// --- Steps and timelines -------------------------------------------------------------------------

export function KeyValues({ rows }: { rows: Array<[ReactNode, ReactNode]> }) {
  return (
    <dl className="kv">
      {rows.map(([k, v], i) => (
        <div key={i}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

