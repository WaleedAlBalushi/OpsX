import type { ReactNode } from "react";
import { CircleCheck, CircleHelp, OctagonX, TriangleAlert } from "lucide-react";

// Dashboard building blocks (design "Signal Deck", 2026-11-07). Built on the OpsX colour and font tokens only.
// Every visual shows measured values; estimates are drawn dashed and say so. Missing values are gaps, never zero.

export type DeckTone = "ok" | "warn" | "bad" | "unk" | "info";

const ICON = {
  ok: CircleCheck,
  warn: TriangleAlert,
  bad: OctagonX,
  unk: CircleHelp,
  info: CircleHelp,
};

// Size of data, from MiB. Split so the number and the unit can be styled apart.
export function sizeParts(mib: number | null | undefined): [string, string] {
  if (mib === null || mib === undefined) return ["—", ""];
  if (mib >= 1024 * 1024) return [(mib / 1024 / 1024).toFixed(2), "TiB"];
  if (mib >= 1024) return [(mib / 1024).toFixed(mib >= 10240 ? 1 : 2), "GiB"];
  if (mib > 0 && mib < 1) return [String(Math.max(1, Math.round(mib * 1024))), "KiB"];
  return [mib < 10 ? mib.toFixed(1).replace(/\.0$/, "") : String(Math.round(mib)), "MiB"];
}
export const size = (mib: number | null | undefined) =>
  sizeParts(mib).join(" ").trim();
// The same from bytes (Splunk's licenser answers in bytes), so a small value never shows as "0.0 GiB".
export const sizeOfBytes = (b: number | null | undefined) =>
  size(b === null || b === undefined ? b : b / 1024 / 1024);
// Share of a licence, with a decimal below 10% so a small use isn't rounded to 0%.
export const licencePercent = (used: number, quota: number) => {
  const p = (used / quota) * 100;
  return p > 0 && p < 0.1 ? "<0.1%" : `${p < 10 ? p.toFixed(1).replace(/\.0$/, "") : Math.round(p)}%`;
};

// What each state means, shown on hover of every tag: the first level is the word, this is the next.
const MEANS: Record<DeckTone, string> = {
  ok: "Healthy: fresh evidence shows it works as expected.",
  warn: "Degraded or at risk: part of it is late, partial or near a limit. No full failure.",
  bad: "Broken: evidence shows it is failing now.",
  unk: "Unknown or not checked: OpsX has no current evidence, so it can't say. Never counted as healthy.",
  info: "Information: a state without a verdict, such as recovering, proposed or an estimate.",
};

export function Tag({
  tone,
  children,
}: {
  tone: DeckTone;
  children: ReactNode;
}) {
  const Icon = ICON[tone];
  // The same status shapes as everywhere (docs/frontend/design-language.md); info keeps its icon.
  const shape = tone === "ok" ? "healthy" : tone === "warn" ? "degraded" : tone === "bad" ? "broken" : tone === "unk" ? "unknown" : null;
  return (
    <span className={`dk-tag t-${tone}`} title={MEANS[tone]}>
      {shape ? <span className="ox-pip" data-s={shape} aria-hidden="true" style={{ transform: shape === "broken" ? "rotate(45deg) scale(.85)" : "scale(.85)" }} /> : <Icon size={13} aria-hidden="true" />}
      {children}
    </span>
  );
}

// One card. `tone` tints it only when it is the thing to look at (warn/bad).
export function Card({
  title,
  label,
  tag,
  action,
  tone,
  wide,
  children,
  className = "",
}: {
  title?: ReactNode;
  label?: ReactNode;
  tag?: ReactNode;
  action?: ReactNode;
  tone?: DeckTone;
  wide?: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={`dk-card${tone === "warn" || tone === "bad" ? ` t-${tone}` : ""}${wide ? " dk-wide" : ""} ${className}`}
    >
      {(title || label || tag || action) && (
        <header className="dk-head">
          {title ? <h2>{title}</h2> : <span className="dk-label">{label}</span>}
          <span className="dk-head-end">
            {tag}
            {action}
          </span>
        </header>
      )}
      {children}
    </section>
  );
}

// The time an estimate passes the allowance, on the same straight line DayCurve draws. Null if it doesn't.
export function crossingTime(
  used: number | null,
  estimate: number | null,
  allowance: number,
  elapsed: number | string,
): string | null {
  const hoursElapsed = Number(elapsed); // Postgres numeric arrives as a string.
  if (
    used === null ||
    estimate === null ||
    estimate <= allowance ||
    used >= allowance
  )
    return null;
  const hr =
    hoursElapsed +
    ((allowance - used) / (estimate - used)) * (24 - hoursElapsed);
  return `${String(Math.floor(hr)).padStart(2, "0")}:${String(Math.floor((hr % 1) * 60)).padStart(2, "0")}`;
}

