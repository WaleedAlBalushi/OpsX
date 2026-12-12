import type { ReactNode } from "react";

// The console's building blocks. State always has an icon and a word, never colour alone.

// The one vocabulary for a monitored thing's state. Every page uses these words (live defect 23 Nov: the same
// Splunk read "Degraded", "Failing" and "Broken" on different pages). Pages never define their own state words.
export const STATE_WORD: Record<string, string> = {
  healthy: "Healthy",
  degraded: "Degraded",
  broken: "Broken",
  unknown: "Unknown",
};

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
