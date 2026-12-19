import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { CircleCheck, CircleHelp, OctagonX, TriangleAlert } from "lucide-react";

// The console's building blocks. State always has an icon and a word, never colour alone.

// The one vocabulary for a monitored thing's state. Every page uses these words (live defect 23 Nov: the same
// Splunk read "Degraded", "Failing" and "Broken" on different pages). Pages never define their own state words.
export const STATE_WORD: Record<string, string> = {
  healthy: "Healthy",
  degraded: "Degraded",
  broken: "Broken",
  unknown: "Unknown",
};
// The same four states, said as reporting words for telemetry sources (silence and lateness checks).
export const SOURCE_WORD: Record<string, string> = {
  healthy: "Reporting",
  degraded: "Late or partial",
  broken: "Not reporting",
  unknown: "Can't evaluate",
};
// For places that only hold a tone (ok / warn / bad / unk).
export const TONE_WORD: Record<string, string> = {
  ok: "Healthy",
  warn: "Degraded",
  bad: "Broken",
  unk: "Unknown",
};
export const toneFor = (c: string | null | undefined) =>
  c === "healthy"
    ? "ok"
    : c === "degraded"
      ? "warn"
      : c === "broken"
        ? "bad"
        : "unk";

export function StateIcon({ state }: { state: string | null | undefined }) {
  const Icon =
    state === "healthy"
      ? CircleCheck
      : state === "degraded"
        ? TriangleAlert
        : state === "broken"
          ? OctagonX
          : CircleHelp;
  return <Icon size={15} aria-hidden="true" />;
}

export function Pill({
  state,
  label,
}: {
  state: string | null | undefined;
  label?: string;
}) {
  return (
    <span className={`cx-pill cx-${toneFor(state)}`}>
      <StateIcon state={state} />
      {label ?? (state ? (STATE_WORD[state] ?? state) : "Not configured")}
    </span>
  );
}

export function Panel({
  title,
  sub,
  actions,
  children,
  flush,
  className = "",
}: {
  title?: ReactNode;
  sub?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  flush?: boolean;
  className?: string;
}) {
  return (
    <section className={`cx-panel ${className}`}>
      {(title || actions) && (
        <header className="cx-panel-head">
          <div>
            {title && <h2>{title}</h2>}
            {sub && <p>{sub}</p>}
          </div>
          {actions && <div className="cx-actions">{actions}</div>}
        </header>
      )}
      <div className={flush ? "cx-flush" : "cx-body"}>{children}</div>
    </section>
  );
}

export function Metric({
  label,
  value,
  note,
  state,
  to,
}: {
  label: string;
  value: ReactNode;
  note?: ReactNode;
  state?: string | null;
  to?: string;
}) {
  const body = (
    <>
      <span className="cx-metric-label">{label}</span>
      <span className={`cx-metric-value cx-${toneFor(state)}`}>{value}</span>
      {note && <span className="cx-metric-note">{note}</span>}
    </>
  );
  return to ? (
    <Link to={to} className="cx-metric">
      {body}
    </Link>
  ) : (
    <div className="cx-metric">{body}</div>
  );
}

export function Heading({
  title,
  sub,
  state,
  actions,
}: {
  title: ReactNode;
  sub?: ReactNode;
  state?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="cx-heading">
      <div>
        {state}
        <h1>{title}</h1>
        {sub && <p>{sub}</p>}
      </div>
      {actions && <div className="cx-actions">{actions}</div>}
    </div>
  );
}

export const since = (iso: string | null | undefined, now = Date.now()) => {
  if (!iso) return "—";
  const m = Math.round((now - new Date(iso).getTime()) / 60_000);
  if (m < 1) return "now";
  if (m < 60) return `${m} min`;
  if (m < 1440) return `${Math.floor(m / 60)} h ${m % 60} min`;
  return `${Math.floor(m / 1440)} d ${Math.floor((m % 1440) / 60)} h`;
};

// "3 min ago", or "just now" under a minute.
export const sinceAgo = (iso: string | null | undefined, now = Date.now()) => {
  const s = since(iso, now);
  return s === "now" ? "just now" : s === "—" ? "—" : `${s} ago`;
};
