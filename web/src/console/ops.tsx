import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import "./ops.css";

// Operations design system (redesign benchmark, docs/REDESIGN_PLAN.md §3). Three levels: a computed conclusion
// (Summary, Figures), investigation (Queue, charts, Timeline) and evidence on request (Fold). Every figure and phrase
// links to the evidence behind it. Charts draw only real points; missing data is shown as missing.

export type Tone = "ok" | "warn" | "bad" | "unk" | "info";

const isAnchor = (to: string) => to.startsWith("#");

function Go({
  to,
  onAnchor,
  className,
  children,
  title,
}: {
  to: string;
  onAnchor?: (id: string) => void;
  className?: string;
  children: ReactNode;
  title?: string;
}) {
  if (isAnchor(to))
    return (
      <a
        href={to}
        className={className}
        title={title}
        onClick={(e) => {
          e.preventDefault();
          onAnchor?.(to.slice(1));
        }}
      >
        {children}
      </a>
    );
  return (
    <Link to={to} className={className} title={title}>
      {children}
    </Link>
  );
}

export interface Phrase {
  text: string;
  link?: string;
  tone?: Tone;
}

// L1: one computed sentence; each linked phrase opens its evidence.
export function Summary({
  phrases,
  meta,
  onAnchor,
}: {
  phrases: Phrase[];
  meta?: ReactNode;
  onAnchor?: (id: string) => void;
}) {
  return (
    <header className="ox-summary">
      <p className="ox-summary-text">
        {phrases.map((p, i) =>
          p.link ? (
            <Go
              key={i}
              to={p.link}
              onAnchor={onAnchor}
              className={`ox-phrase t-${p.tone ?? "info"}`}
            >
              {p.text}
            </Go>
          ) : (
            <span key={i}>{p.text}</span>
          ),
        )}
      </p>
      {meta && <p className="ox-summary-meta">{meta}</p>}
    </header>
  );
}

export interface FigureItem {
  key: string;
  label: string;
  value: string;
  of?: string;
  sub: string;
  tone?: Tone;
  link: string;
}
export function Figures({
  items,
  onAnchor,
}: {
  items: FigureItem[];
  onAnchor?: (id: string) => void;
}) {
  return (
    <div className="ox-figures" role="list">
      {items.map((f) => (
        <Go
          key={f.key}
          to={f.link}
          onAnchor={onAnchor}
          className={`ox-figure t-${f.tone ?? "info"}`}
          title={`Open: ${f.label}`}
        >
          <span className="ox-figure-label">{f.label}</span>
          <span className="ox-figure-value">
            {f.value}
            {f.of && (
              <small> {/^[A-Z]{3}$/.test(f.of) ? f.of : `of ${f.of}`}</small>
            )}
          </span>
          <span className="ox-figure-sub">{f.sub}</span>
        </Go>
      ))}
    </div>
  );
}

export function Section({
  title,
  aside,
  id,
  children,
  className = "",
}: {
  title: ReactNode;
  aside?: ReactNode;
  id?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={`ox-section ${className}`}
      id={id}
      aria-label={typeof title === "string" ? title : undefined}
    >
      <div className="ox-section-head">
        <h2>{title}</h2>
        {aside && <div className="ox-section-aside">{aside}</div>}
      </div>
      {children}
    </section>
  );
}

export function Chip({
  to,
  children,
  detail,
}: {
  to?: string | null;
  children: ReactNode;
  detail?: string;
}) {
  const body = (
    <>
      <span className="ox-chip-name">{children}</span>
      {detail && <span className="ox-chip-detail">{detail}</span>}
    </>
  );
  return to ? (
    <Link to={to} className="ox-chip">
      {body}
    </Link>
  ) : (
    <span className="ox-chip">{body}</span>
  );
}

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

const CERTAINTY: Record<string, [string, string]> = {
  fact: ["AWS reports it", "Read directly from AWS."],
  configured: [
    "Configured exposure",
    "AWS configuration allows it; nothing proves it is exploited or even used.",
  ],
  potential: [
    "Potential",
    "Possible from the configuration, but a path to it isn't confirmed.",
  ],
  unknown: ["Unknown", "OpsX can't see this part; it is neither good nor bad."],
};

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

const TYPE_WORD: Record<string, string> = {
  ec2_instance: "instance",
  ebs_volume: "volume",
  security_group: "security group",
  cloudwatch_alarm: "alarm",
  check: "check",
  service: "service",
};

// Finding → impact → evidence → action → verify, one row per root cause; every affected resource stays listed.
export function Queue({
  items,
  open,
  onToggle,
  empty,
}: {
  items: QueueItem[];
  open: string | null;
  onToggle: (id: string | null) => void;
  empty: ReactNode;
}) {
  if (!items.length) return <div className="ox-empty">{empty}</div>;
  return (
    <ol className="ox-queue">
      {items.map((q, n) => {
        const isOpen = open === q.id;
        const [cw, cwhy] = CERTAINTY[q.certainty] ?? [q.certainty, ""];
        return (
          <li
            key={q.id}
            id={`q-${q.id}`}
            className={`ox-q t-${q.tone}${isOpen ? " is-open" : ""}`}
          >
            <button
              type="button"
              className="ox-q-head"
              aria-expanded={isOpen}
              onClick={() => onToggle(isOpen ? null : q.id)}
            >
              <span className="ox-q-rank" aria-hidden="true">
                {n + 1}
              </span>
              <span className="ox-q-title">
                {q.title}
                <span className="ox-q-why">{q.why}</span>
              </span>
              <span className="ox-q-meta">
                {q.affected.length > 0 && (
                  <span>{q.affected.length} affected</span>
                )}
                <span className={`ox-cert c-${q.certainty}`}>{cw}</span>
              </span>
            </button>
            {isOpen && (
              <div className="ox-q-body">
                {q.affected.length > 0 && (
                  <div className="ox-q-block">
                    <h3>Affected</h3>
                    <div className="ox-chips">
                      {q.affected.map((a, i) => (
                        <Chip
                          key={`${a.row}${i}`}
                          to={a.row ? `/aws/resource/${a.row}` : null}
                          detail={a.detail}
                        >
                          {a.name}
                        </Chip>
                      ))}
                    </div>
                  </div>
                )}
                {q.causes.length > 0 && (
                  <div className="ox-q-block">
                    <h3>
                      {q.kind === "exposure"
                        ? "Caused by"
                        : q.kind === "visibility"
                          ? "Checks"
                          : "Details"}
                    </h3>
                    <div className="ox-chips">
                      {q.causes.map((c, i) => (
                        <Chip
                          key={`${c.name}${i}`}
                          to={c.row ? `/aws/resource/${c.row}` : null}
                          detail={c.detail}
                        >
                          {TYPE_WORD[c.type] &&
                          c.type !== "check" &&
                          c.type !== "service"
                            ? `${c.name}`
                            : c.name}
                        </Chip>
                      ))}
                    </div>
                  </div>
                )}
                <div className="ox-q-block ox-q-proof">
                  <h3>What this proves</h3>
                  <p>
                    <b>{cw}.</b> {cwhy}{" "}
                    <span className="ox-muted">Source: {q.source}.</span>
                  </p>
                  {q.limits && <p className="ox-muted">{q.limits}</p>}
                </div>
                <div className="ox-q-actions">
                  {q.action && (
                    <Link className="btn btn-primary btn-sm" to={q.action.link}>
                      {q.action.label}
                    </Link>
                  )}
                  <span className="ox-muted">Verified when: {q.verify}</span>
                </div>
                {q.evidence.length > 0 && (
                  <Fold label={`Evidence (${q.evidence.length})`}>
                    <ul className="ox-evidence">
                      {q.evidence.map((e, i) => (
                        <li key={i}>
                          <code>{e.source}</code> {e.detail}
                        </li>
                      ))}
                    </ul>
                  </Fold>
                )}
              </div>
            )}
          </li>
        );
      })}
    </ol>
  );
}

// ---- Charts (SVG, real points only) ----

const fmtMoney = (v: number, unit?: string | null) =>
  `${unit === "USD" || !unit ? "$" : ""}${v.toFixed(2)}${unit && unit !== "USD" ? ` ${unit}` : ""}`;

// Daily spend this month (bars), last month's same days (ghost), with the budget's straight-line pace stated in text.
export function SpendBars({
  days,
  unit,
  height = 120,
}: {
  days: Array<{ day: string; amount: number; estimated?: boolean }>;
  unit: string | null;
  height?: number;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const now = new Date();
  const ym = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
  const prev = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1),
  );
  const pym = `${prev.getUTCFullYear()}-${String(prev.getUTCMonth() + 1).padStart(2, "0")}`;
  const dim = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0),
  ).getUTCDate();
  const cur = new Map(
    days
      .filter((d) => d.day.startsWith(ym))
      .map((d) => [Number(d.day.slice(8)), d]),
  );
  const old = new Map(
    days
      .filter((d) => d.day.startsWith(pym))
      .map((d) => [Number(d.day.slice(8)), d]),
  );
  const top =
    Math.max(0.01, ...[...cur.values(), ...old.values()].map((d) => d.amount)) *
    1.15;
  const W = 600;
  const bw = W / dim;
  if (!cur.size)
    return <p className="ox-muted">No daily cost read for this month yet.</p>;
  const h = hover !== null ? cur.get(hover) : null;
  return (
    <figure className="ox-chart">
      <svg
        viewBox={`0 0 ${W} ${height}`}
        preserveAspectRatio="none"
        role="img"
        aria-label={`Daily spend this month, ${cur.size} days read`}
        onMouseLeave={() => setHover(null)}
      >
        {Array.from({ length: dim }, (_, i) => i + 1).map((d) => {
          const c = cur.get(d);
          const o = old.get(d);
          const x = (d - 1) * bw;
          return (
            <g key={d} onMouseEnter={() => setHover(d)}>
              <rect x={x} y={0} width={bw} height={height} fill="transparent" />
              {o && (
                <rect
                  className="ox-bar-ghost"
                  x={x + bw * 0.15}
                  y={height - (o.amount / top) * height}
                  width={bw * 0.7}
                  height={(o.amount / top) * height}
                />
              )}
              {c && (
                <rect
                  className={`ox-bar${c.estimated ? " is-est" : ""}${hover === d ? " is-hover" : ""}`}
                  x={x + bw * 0.25}
                  y={height - (c.amount / top) * height}
                  width={bw * 0.5}
                  height={Math.max(1, (c.amount / top) * height)}
                />
              )}
            </g>
          );
        })}
      </svg>
      <figcaption className="ox-chart-cap">
        {h ? (
          <span>
            {h.day}: <b>{fmtMoney(h.amount, unit)}</b>
            {h.estimated ? " (estimated by AWS)" : ""}
            {old.get(hover!)
              ? ` · same day last month ${fmtMoney(old.get(hover!)!.amount, unit)}`
              : ""}
          </span>
        ) : (
          <span>
            <i className="ox-key ox-key-bar" /> this month, per day ·{" "}
            <i className="ox-key ox-key-ghost" /> last month · {dim - cur.size}{" "}
            days to go
          </span>
        )}
      </figcaption>
    </figure>
  );
}

export function Meter({
  value,
  max,
  marker,
  label,
}: {
  value: number;
  max: number;
  marker?: { value: number; label: string } | null;
  label: string;
}) {
  const pct = Math.min(100, (100 * value) / max);
  const mk = marker ? Math.min(100, (100 * marker.value) / max) : null;
  return (
    <div
      className="ox-meter"
      role="meter"
      aria-label={label}
      aria-valuenow={value}
      aria-valuemin={0}
      aria-valuemax={max}
    >
      <span
        className={`ox-meter-fill${pct >= 100 ? " t-bad" : pct >= 80 ? " t-warn" : ""}`}
        style={{ width: `${pct}%` }}
      />
      {mk !== null && (
        <span
          className="ox-meter-mark"
          style={{ left: `${mk}%` }}
          title={marker!.label}
        />
      )}
    </div>
  );
}

// A stacked horizontal breakdown (biggest contributors).
export function Breakdown({
  parts,
  unit,
}: {
  parts: Array<{ label: string; value: number }>;
  unit: string | null;
}) {
  const total = parts.reduce((a, b) => a + b.value, 0) || 1;
  return (
    <div className="ox-breakdown">
      <div className="ox-breakdown-bar" aria-hidden="true">
        {parts.map((p, i) => (
          <span
            key={p.label}
            className={`ox-seg s${i % 5}`}
            style={{ width: `${(100 * p.value) / total}%` }}
          />
        ))}
      </div>
      <ul className="ox-breakdown-list">
        {parts.map((p, i) => (
          <li key={p.label}>
            <i className={`ox-dot s${i % 5}`} aria-hidden="true" />
            <span className="ox-breakdown-name">{p.label}</span>
            <span className="ox-num">{fmtMoney(p.value, unit)}</span>
            <span className="ox-muted ox-num">
              {Math.round((100 * p.value) / total)}%
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// Small line chart for a metric over a window; gaps (missing points) break the line.
export function Spark({
  points,
  height = 36,
  max,
  label,
}: {
  points: Array<{ t: number; v: number | null }>;
  height?: number;
  max?: number;
  label: string;
}) {
  if (points.filter((p) => p.v !== null).length < 2)
    return <span className="ox-muted">not enough points</span>;
  const W = 240;
  const t0 = points[0]!.t;
  const t1 = points.at(-1)!.t || t0 + 1;
  const top = (max ?? Math.max(...points.map((p) => p.v ?? 0)) * 1.1) || 1;
  let d = "";
  let pen = false;
  for (const p of points) {
    if (p.v === null) {
      pen = false;
      continue;
    }
    const x = ((p.t - t0) / (t1 - t0 || 1)) * W;
    const y = height - (p.v / top) * (height - 2) - 1;
    d += `${pen ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`;
    pen = true;
  }
  return (
    <svg
      className="ox-spark"
      viewBox={`0 0 ${W} ${height}`}
      preserveAspectRatio="none"
      role="img"
      aria-label={label}
    >
      <path d={d} />
    </svg>
  );
}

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

export { fmtMoney };
