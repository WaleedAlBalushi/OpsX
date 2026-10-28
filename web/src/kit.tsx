import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Link, NavLink } from "react-router-dom";
import { Check, Circle, Minus, X } from "lucide-react";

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

// --- Top bar: each page puts its breadcrumb and area tabs into the shell's top bar --------------

export function Topbar({
  crumbs,
  tabs,
}: {
  crumbs: string[];
  tabs?: Array<{ label: string; to: string; end?: boolean }>;
}) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useEffect(() => setSlot(document.getElementById("topbar-slot")), []);
  if (!slot) return null;
  return createPortal(
    <>
      <nav aria-label="Breadcrumb" className="crumbs">
        {crumbs.map((c, i) => (
          <span key={i}>
            {i > 0 && <span aria-hidden="true"> / </span>}
            <span className={i === crumbs.length - 1 ? "here" : undefined}>
              {c}
            </span>
          </span>
        ))}
      </nav>
      {tabs && (
        <div className="seg" role="tablist" aria-label="Area pages">
          {tabs.map((t) => (
            <NavLink key={t.to} to={t.to} end={t.end ?? true} role="tab">
              {t.label}
            </NavLink>
          ))}
        </div>
      )}
    </>,
    slot,
  );
}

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
    <span className={`pill tone-${v === "none" ? "muted" : toneOf(v)}`}>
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

// --- Bar chart -------------------------------------------------------------------------------------
// One bar per bucket. null = no data: drawn as a short grey stub, never as zero.

export interface BarPoint {
  label: string;
  value: number | null;
  tone?: Tone;
}

export function Bars({
  points,
  lines = [],
  max,
  height = 200,
  unit,
  axis,
  ariaLabel,
}: {
  points: BarPoint[];
  lines?: Array<{ value: number; label: string; tone: Tone }>;
  max?: number;
  height?: number;
  unit: string;
  axis?: string[];
  ariaLabel: string;
}) {
  const top =
    max ??
    Math.max(
      1,
      ...points.map((p) => p.value ?? 0),
      ...lines.map((l) => l.value),
    ) * 1.15;
  const pct = (v: number) => `${Math.min(100, (v / top) * 100)}%`;
  return (
    <figure className="chart" style={{ margin: 0 }}>
      <div
        className="bars"
        style={{ height }}
        role="img"
        aria-label={`${ariaLabel}. ${points.map((p) => `${p.label}: ${p.value === null ? "no data" : `${p.value} ${unit}`}`).join(", ")}`}
      >
        <span className="ymax">
          {Math.round(top * 10) / 10} {unit}
        </span>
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
            className={
              p.value === null ? "bar gap" : `bar bg-${p.tone ?? "info"}`
            }
            style={{
              height:
                p.value === null ? "8%" : p.value === 0 ? "1px" : pct(p.value),
            }}
            title={`${p.label} · ${p.value === null ? "no data" : `${p.value} ${unit}`}`}
          />
        ))}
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

const STEP_ICON = {
  ok: <Check size={13} />,
  warn: <Minus size={13} />,
  fail: <X size={13} />,
  skip: <Circle size={11} />,
};

export function Steps({
  steps,
}: {
  steps: Array<{
    name: string;
    state: "ok" | "warn" | "fail" | "skip";
    detail: string;
    fix?: string;
  }>;
}) {
  return (
    <ol className="numsteps">
      {steps.map((s, i) => (
        <li key={i}>
          <span className={`n tone-${toneOf(s.state)}`} aria-label={s.state}>
            {STEP_ICON[s.state]}
          </span>
          <span className="stack" style={{ gap: 2 }}>
            <strong>{s.name}</strong>
            <span className="small muted">{s.detail}</span>
            {s.fix && s.state !== "ok" && (
              <span className="small">Fix: {s.fix}</span>
            )}
          </span>
        </li>
      ))}
    </ol>
  );
}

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

export const timeLabel = (iso: string, timeZone?: string) =>
  new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));
export const dayLabel = (iso: string) =>
  new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" }).format(
    new Date(iso),
  );
