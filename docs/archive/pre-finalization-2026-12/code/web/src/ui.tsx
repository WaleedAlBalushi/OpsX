import { useWholeTable } from "./app/report/source";
import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { ApiError } from "./api";

export function PageHead({
  title,
  sub,
  actions,
}: {
  title: string;
  sub?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="page-head">
      <div>
        <h1>{title}</h1>
        {sub && (
          <p className="muted" style={{ marginTop: 4 }}>
            {sub}
          </p>
        )}
      </div>
      {actions && (
        <div className="row" style={{ gap: 8 }}>
          {actions}
        </div>
      )}
    </div>
  );
}

export function Empty({
  icon,
  title,
  children,
  action,
}: {
  icon: ReactNode;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="empty">
      <div className="icon" aria-hidden="true">
        {icon}
      </div>
      <h2>{title}</h2>
      {children && (
        <p className="muted small" style={{ maxWidth: 520 }}>
          {children}
        </p>
      )}
      {action}
    </div>
  );
}

const TONE: Record<string, string> = {
  ok: "b-ok",
  live: "b-ok",
  healthy: "b-ok",
  partial: "b-warn",
  warn: "b-warn",
  degraded: "b-warn",
  changed: "b-warn",
  onboarding: "b-info",
  failed: "b-bad",
  fail: "b-bad",
  broken: "b-bad",
  disabled: "b-bad",
  shadow: "b-shadow",
  paused: "b-unknown",
  skip: "b-unknown",
  not_tested: "b-unknown",
  unknown: "b-unknown",
};
const LABEL: Record<string, string> = {
  not_tested: "Not tested",
  partial: "Partly checked",
  skip: "Not run",
  ok: "OK",
  fail: "Failed",
  warn: "Warning",
};

export function Badge({ value }: { value: string }) {
  return (
    <span className={`badge ${TONE[value.toLowerCase()] ?? "b-unknown"}`}>
      {LABEL[value] ??
        value.charAt(0).toUpperCase() + value.slice(1).replace("_", " ")}
    </span>
  );
}

export function ErrorNote({ error }: { error: unknown }) {
  if (!error) return null;
  const message =
    error instanceof ApiError || error instanceof Error
      ? error.message
      : "Something went wrong.";
  return (
    <div className="alert alert-bad" role="alert">
      {message}
    </div>
  );
}

// Loads data with loading / error / empty states handled the same way everywhere.
export function useLoad<T>(load: () => Promise<T>, deps: unknown[] = []) {
  useWholeTable(); // While a report reads the page, lists under this component show every row (app/report/source.ts).
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    setError(null);
    load()
      .then((d) => alive && setData(d))
      .catch((e) => alive && setError(e));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  return {
    data,
    error,
    loading: data === null && !error,
    reload: () => setTick((t) => t + 1),
  };
}

export function Loading() {
  return (
    <div className="ds-skeleton" role="status" aria-label="Loading">
      <i />
      <i />
      <i />
    </div>
  );
}

export function Kpi({
  label,
  value,
  note,
  to,
}: {
  label: string;
  value: ReactNode;
  note?: string;
  to?: string;
}) {
  const body = (
    <div className="card kpi">
      <span className="muted small">{label}</span>
      <span className="value">{value}</span>
      {note && <span className="muted small">{note}</span>}
    </div>
  );
  return to ? (
    <Link to={to} style={{ textDecoration: "none" }}>
      {body}
    </Link>
  ) : (
    body
  );
}
