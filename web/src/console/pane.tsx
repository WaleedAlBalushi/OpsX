import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { ChevronRight } from "lucide-react";
import { Pill, StateIcon, toneFor } from "./ui";
import { Skeleton } from "./ds";
import { ErrorNote } from "../ui";

// The modernized OpsX panel system (docs/UI_MODERNIZATION_PLAN.md §3), first used by the Overview.
//  - Pane: Grafana-style panel. Header = title + quiet meta (window · bucket · unit) + one link; footer = Source line.
//  - Stat: a KPI that is also the way in to its evidence. Value, state, one context line, optional measured spark.
//  - StatusHistory: one row per resource, one column per time bucket, colour = worst condition, hatched = no evidence.
// Missing is never zero, never healthy. Every colour has a word next to it (legend, pill, title).

export function Pane({
  title,
  meta,
  link,
  source,
  span = 12,
  children,
  className = "",
  loading,
  error,
  empty,
  stale,
}: {
  title: ReactNode;
  // Window, bucket size, unit: what the reader needs to read the numbers right.
  meta?: ReactNode;
  link?: { to: string; label: string };
  // Where the data comes from (shown at the bottom, small).
  source?: ReactNode;
  // Columns of the 12-column grid.
  span?: 3 | 4 | 5 | 6 | 7 | 8 | 12;
  children?: ReactNode;
  className?: string;
  // The same four states on every panel. Error wins, then loading, then empty; stale keeps the content and says so.
  loading?: boolean;
  error?: unknown;
  empty?: { title: string; why: ReactNode; action?: ReactNode } | null;
  stale?: ReactNode;
}) {
  return (
    <section className={`op-pane op-span-${span} ${className}`}>
      <header className="op-pane-head">
        <div>
          <h2>{title}</h2>
          {meta && <p className="op-meta">{meta}</p>}
        </div>
        {link && (
          <Link className="op-link" to={link.to}>
            {link.label}
            <ChevronRight size={14} aria-hidden="true" />
          </Link>
        )}
      </header>
      <div className="op-pane-body">
        {stale && !error && !loading && (
          <p className="op-stale" role="status">
            {stale}
          </p>
        )}
        {error ? (
          <ErrorNote error={error} />
        ) : loading ? (
          <Skeleton rows={3} />
        ) : empty ? (
          <NoData title={empty.title} why={empty.why} action={empty.action} />
        ) : (
          children
        )}
      </div>
      {source && <footer className="op-source">Source: {source}</footer>}
    </section>
  );
}

// "No data" that says why, when OpsX knows it.
export function NoData({
  title,
  why,
  action,
}: {
  title: string;
  why: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="op-nodata">
      <strong>{title}</strong>
      <span>{why}</span>
      {action}
    </div>
  );
}

export function Stat({
  label,
  state,
  stateLabel,
  value,
  unit,
  context,
  to,
  spark,
}: {
  label: string;
  // healthy | degraded | broken | unknown; null = not configured.
  state: string | null;
  stateLabel?: string;
  value: ReactNode;
  unit?: ReactNode;
  context: ReactNode;
  to: string;
  spark?: ReactNode;
}) {
  return (
    <Link className={`op-stat op-${toneFor(state)}`} to={to}>
      <span className="op-stat-top">
        <span className="op-stat-label">{label}</span>
        <Pill state={state} label={stateLabel} />
      </span>
      <span className="op-stat-value">
        {value}
        {unit && <small>{unit}</small>}
      </span>
      <span className="op-stat-context">{context}</span>
      {spark && <span className="op-stat-spark">{spark}</span>}
    </Link>
  );
}

// Counts per time bucket as small bars, from measured values only (a missing bucket is no bar, not a zero bar).
export function Spark({
  values,
  label,
  tone = "info",
}: {
  values: Array<number | null>;
  label: string;
  tone?: "info" | "warn" | "bad";
}) {
  const max = Math.max(1, ...values.map((v) => v ?? 0));
  const w = 100 / Math.max(1, values.length);
  return (
    <svg
      className={`op-spark t-${tone}`}
      viewBox="0 0 100 24"
      preserveAspectRatio="none"
      role="img"
      aria-label={label}
    >
      {/* Baseline only where a bucket was measured: zero is a line, an unmeasured bucket is nothing. */}
      {values.map((v, i) =>
        v === null ? null : (
          <line
            key={`b${i}`}
            className="op-spark-base"
            x1={i * w}
            x2={(i + 1) * w}
            y1={23.5}
            y2={23.5}
          />
        ),
      )}
      {values.map((v, i) =>
        !v ? null : (
          <rect
            key={i}
            x={i * w + w * 0.15}
            width={w * 0.7}
            y={24 - (v / max) * 22}
            height={(v / max) * 22}
            rx={0.5}
          />
        ),
      )}
    </svg>
  );
}

export interface HistoryRow {
  id: string;
  name: string;
  to: string;
  // ISO bucket start → healthy | unknown | degraded | broken. Missing key = no result in that bucket.
  cells: Record<string, string>;
  note?: string;
}

const WORD: Record<string, string> = {
  healthy: "Healthy",
  unknown: "Unknown",
  degraded: "Degraded",
  broken: "Broken",
};

// State over time. Each cell is a bucket; its title gives the exact period and state. Buckets when OpsX wasn't checking
// (`paused`) are marked as such, so a gap in OpsX isn't read as a gap in the customer.
export function StatusHistory({
  rows,
  buckets,
  minutes,
  paused,
}: {
  rows: HistoryRow[];
  buckets: string[];
  minutes: number;
  paused: (bucket: string) => boolean;
}) {
  const fmt = (iso: string) =>
    new Date(iso).toLocaleString("en-GB", {
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
  const ticks = [0, Math.floor(buckets.length / 2), buckets.length - 1].filter(
    (i, n, a) => a.indexOf(i) === n,
  );
  return (
    <div
      className="op-history"
      role="table"
      aria-label="Condition per customer over time"
    >
      {rows.map((r) => (
        <div className="op-history-row" role="row" key={r.id}>
          <Link
            className="op-history-name"
            role="rowheader"
            to={r.to}
            title={r.note}
          >
            {r.name}
          </Link>
          <div
            className="op-history-cells"
            role="cell"
            style={{ gridTemplateColumns: `repeat(${buckets.length}, 1fr)` }}
          >
            {buckets.map((b) => {
              const c = r.cells[b];
              const off = !c && paused(b);
              return (
                <span
                  key={b}
                  className={`op-cell ${c ? `op-${toneFor(c)}` : off ? "op-paused" : "op-none"}`}
                  title={`${fmt(b)} + ${minutes} min · ${c ? WORD[c] : off ? "OpsX wasn't checking" : "No evidence recorded"}`}
                />
              );
            })}
          </div>
        </div>
      ))}
      <div className="op-history-axis" aria-hidden="true">
        <span />
        <div>
          {ticks.map((i) => (
            <span
              key={i}
              style={{
                left: `${(i / Math.max(1, buckets.length - 1)) * 100}%`,
              }}
            >
              {i === buckets.length - 1 ? "now" : fmt(buckets[i]!)}
            </span>
          ))}
        </div>
      </div>
      <ul className="op-legend">
        {(["healthy", "degraded", "broken", "unknown"] as const).map((s) => (
          <li key={s}>
            <span className={`op-cell op-${toneFor(s)}`} />
            <StateIcon state={s} /> {WORD[s]}
          </li>
        ))}
        <li>
          <span className="op-cell op-none" /> No evidence recorded
        </li>
        <li>
          <span className="op-cell op-paused" /> OpsX wasn't checking
        </li>
      </ul>
    </div>
  );
}

// A numbered section of a long form, and the bar that keeps its actions in reach.
export function FormSection({
  title,
  hint,
  id,
  children,
}: {
  title: ReactNode;
  hint?: ReactNode;
  id?: string;
  children: ReactNode;
}) {
  return (
    <section className="op-form-section" id={id}>
      <header>
        <h2>{title}</h2>
        {hint && <p className="op-meta">{hint}</p>}
      </header>
      {children}
    </section>
  );
}

export function ActionBar({
  children,
  note,
}: {
  children: ReactNode;
  note?: ReactNode;
}) {
  return (
    <div className="op-actionbar">
      {note && <span className="op-meta">{note}</span>}
      <span className="op-actionbar-buttons">{children}</span>
    </div>
  );
}
