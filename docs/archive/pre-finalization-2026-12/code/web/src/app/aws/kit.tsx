import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { rememberRow } from "../motion";
import { useBlock } from "../report/source";
import { Link } from "react-router-dom";
import { ChevronDown, Info } from "lucide-react";
import { cn } from "@/lib/utils";
import { ChartTip } from "../charts";
import type { Tone } from "../status";
import { Explain } from "../explain";

// The AWS workspace kit (Phase 5 rebuild, owner review 1 Dec): one set of parts every AWS page uses, so the pages look
// and read the same. A page shows a visual answer first (tile, bar, ring), then details on demand (Disclose, HowTo).
// Colours come from the theme tokens (dark and light). A missing value is drawn as a gap or "—", never as zero.

const TEXT: Record<Tone, string> = {
  ok: "text-status-ok",
  warn: "text-status-warn",
  bad: "text-status-bad",
  unk: "text-muted-foreground",
  info: "text-status-info",
};
const BG: Record<Tone, string> = {
  ok: "bg-status-ok",
  warn: "bg-status-warn",
  bad: "bg-status-bad",
  unk: "bg-status-unknown",
  info: "bg-status-info",
};

/** A figure with a visual: label, big value, one short foot line, and an optional chart slot. */
export function Tile({
  label,
  value,
  tone,
  foot,
  children,
  to,
  className,
}: {
  label: ReactNode;
  value: ReactNode;
  tone?: Tone;
  foot?: ReactNode;
  children?: ReactNode;
  to?: string;
  className?: string;
}) {
  const body = (
    <div data-r="stat" className={cn("flex h-full min-w-0 flex-col gap-2 rounded-xl border bg-card p-3 sm:p-4", to && "transition-colors hover:border-primary/50", className)}>
      <p data-r="label" className="text-sm text-muted-foreground">{label}</p>
      <p data-r="value" className={cn("font-heading text-[22px] leading-none font-medium tabular-nums sm:text-[26px]", tone ? TEXT[tone] : "text-foreground")}>{value}</p>
      {children && <div className="mt-1">{children}</div>}
      {foot && <p data-r="note" className="mt-auto pt-1 text-xs text-muted-foreground sm:text-sm"><Explain>{foot}</Explain></p>}
    </div>
  );
  return to ? (
    <Link to={to} className="block h-full rounded-xl focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
      {body}
    </Link>
  ) : (
    body
  );
}

/** Tiles in a responsive row: 2 columns on a phone and at half screen, 4 on a wide screen. */
export function TileRow({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-2 gap-2.5 sm:gap-3 xl:grid-cols-4">{children}</div>;
}

/** A panel: title, optional one-line note and action, content. The one container every AWS page uses. */
export function Panel({ title, note, action, children, className, id }: { title: ReactNode; note?: ReactNode; action?: ReactNode; children: ReactNode; className?: string; id?: string }) {
  return (
    <section id={id} className={cn("min-w-0 rounded-[14px] border bg-sidebar p-5", className)}>
      <header className="mb-4 flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
        <div className="min-w-0">
          <h2 className="font-heading text-base font-medium text-foreground">{title}</h2>
          {note && <p className="mt-0.5 text-sm text-muted-foreground"><Explain>{note}</Explain></p>}
        </div>
        {action && <div className="shrink-0">{action}</div>}
      </header>
      {children}
    </section>
  );
}

/** A progress bar with an optional marker (for example a forecast), and an over-the-limit state. */
export function Gauge({ value, max, marker, tone, label }: { value: number | null; max: number | null; marker?: number | null; tone: Tone; label: string }) {
  if (value === null || !max) return <div className="h-2.5 rounded-full border border-dashed" aria-label={`${label}: not known`} />;
  const pct = Math.min(100, (value / max) * 100);
  const m = marker != null ? Math.min(100, (marker / max) * 100) : null;
  return (
    <div className="relative" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={value}>
      <div className="h-2.5 overflow-hidden rounded-full bg-muted">
        <div className={cn("h-full rounded-full", BG[tone])} style={{ width: `${pct}%` }} />
      </div>
      {m !== null && <span aria-hidden title="Forecast" className="absolute -top-1 h-[18px] w-0.5 rounded bg-foreground/80" style={{ left: `calc(${m}% - 1px)` }} />}
    </div>
  );
}

/** One stacked bar for parts of a whole; a part with `hatched` is drawn as unknown (dashed). */
export function Stack({ parts, label }: { parts: Array<{ name: string; value: number; tone: Tone; hatched?: boolean }>; label: string }) {
  const total = parts.reduce((m, p) => m + Math.max(0, p.value), 0);
  const data = useBlock(() => ({ k: "share", label, items: parts.map((p) => ({ name: p.name, value: Math.max(0, p.value), s: p.hatched ? "unk" : p.tone })) }));
  return (
    <div ref={data} className="space-y-1.5">
      <div role="img" aria-label={`${label}: ${parts.map((p) => `${p.name} ${p.value}`).join(", ")}`} className="flex h-2.5 overflow-hidden rounded-full bg-muted">
        {total > 0 &&
          parts.map((p) =>
            p.value > 0 ? (
              <span
                key={p.name}
                title={`${p.name}: ${p.value}`}
                className={cn("h-full", p.hatched ? "bg-[repeating-linear-gradient(135deg,var(--color-muted-foreground)_0_2px,transparent_2px_6px)] opacity-60" : BG[p.tone])}
                style={{ width: `${(p.value / total) * 100}%` }}
              />
            ) : null,
          )}
      </div>
      <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
        {parts.map((p) => (
          <span key={p.name} className="inline-flex items-center gap-1">
            <span className={cn("size-2 rounded-full", p.hatched ? "border border-dashed border-muted-foreground" : BG[p.tone])} aria-hidden />
            {p.name}
          </span>
        ))}
      </div>
    </div>
  );
}

/** A ring for one share (coverage, budget used). `null` draws an empty dashed ring. */
export function Ring({ parts, size = 72, children }: { parts: Array<{ value: number; tone: Tone }>; size?: number; children?: ReactNode }) {
  const total = parts.reduce((m, p) => m + p.value, 0);
  const r = 15.9155;
  let at = 0;
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg viewBox="0 0 36 36" className="size-full -rotate-90" aria-hidden>
        <circle cx="18" cy="18" r={r} fill="none" strokeWidth="3.5" className="stroke-muted" strokeDasharray={total ? undefined : "2 2"} />
        {total > 0 &&
          parts.map((p, i) => {
            const len = (p.value / total) * 100;
            const el = (
              <circle key={i} cx="18" cy="18" r={r} fill="none" strokeWidth="3.5" strokeDasharray={`${len} ${100 - len}`} strokeDashoffset={-at} style={{ stroke: `var(--color-status-${p.tone === "unk" ? "unknown" : p.tone})` }} />
            );
            at += len;
            return el;
          })}
      </svg>
      {children && <div className="absolute inset-0 flex items-center justify-center text-center">{children}</div>}
    </div>
  );
}

/**
 * Horizontal bars with labels and values; hover shows the full label, click selects (for drill-down). Values may be
 * negative (a decrease): drawn from the middle when any is negative.
 */
export function BarList({
  items,
  selected,
  onSelect,
  label,
  empty = "Nothing to show.",
}: {
  items: Array<{ key: string; label: string; value: number; text: string; tone?: Tone; sub?: string }>;
  selected?: string | null;
  onSelect?: (key: string | null) => void;
  label: string;
  empty?: string;
}) {
  const data = useBlock(() => ({ k: "table", head: [label, "Value"], rows: items.map((i) => [i.sub ? { t: i.label, sub: i.sub } : i.label, i.text]) }));
  if (!items.length) return <p className="text-sm text-muted-foreground">{empty}</p>;
  const diverging = items.some((i) => i.value < 0);
  const max = Math.max(0.0001, ...items.map((i) => Math.abs(i.value)));
  return (
    <ul ref={data} aria-label={label} className="space-y-1">
      {items.map((i) => {
        const w = (Math.abs(i.value) / max) * (diverging ? 50 : 100);
        const active = selected === i.key;
        const bar = (
          <span className="relative block h-2 rounded-full bg-muted/60">
            <span
              className={cn("absolute inset-y-0 rounded-full", BG[i.tone ?? "info"])}
              style={diverging ? (i.value >= 0 ? { left: "50%", width: `${w}%` } : { right: "50%", width: `${w}%` }) : { left: 0, width: `${w}%` }}
            />
            {diverging && <span aria-hidden className="absolute inset-y-[-3px] left-1/2 w-px bg-border" />}
          </span>
        );
        const row = (
          <>
            <span className="min-w-0">
              <span className="block truncate text-sm text-foreground" title={i.label}>{i.label}</span>
              {i.sub && <span className="block truncate text-xs text-muted-foreground">{i.sub}</span>}
            </span>
            {bar}
            <span className="text-right text-sm tabular-nums">{i.text}</span>
          </>
        );
        const cls = "grid w-full grid-cols-[minmax(0,1.2fr)_minmax(60px,1fr)_auto] items-center gap-3 rounded-lg px-2 py-1.5 text-left";
        return (
          <li key={i.key}>
            {onSelect ? (
              <button type="button" aria-pressed={active} onClick={() => onSelect(active ? null : i.key)} className={cn(cls, "transition-colors hover:bg-accent/60", active && "bg-accent")}>
                {row}
              </button>
            ) : (
              <div className={cls}>{row}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Vertical bars over periods (months, days). Click selects a period; a null value is a dashed stub, never zero. */
export function Columns({
  points,
  selected,
  onSelect,
  height = 160,
  label,
  format,
}: {
  // `tick` is the short axis text (e.g. "Dec"); `label` stays the full name for the tip and screen readers.
  points: Array<{ key: string; label: string; tick?: string; value: number | null; overlay?: number | null; estimated?: boolean }>;
  selected?: string | null;
  onSelect?: (key: string) => void;
  height?: number;
  label: string;
  format: (v: number) => string;
}) {
  const [hot, setHot] = useState<number | null>(null);
  const max = Math.max(0.0001, ...points.map((p) => p.value ?? 0)) * 1.08;
  const w = 100 / Math.max(1, points.length);
  const h = hot === null ? null : points[hot];
  const data = useBlock(() => ({
    k: "bars",
    label,
    points: points.map((p) => ({ l: `${p.label}: ${p.value === null ? "not read" : format(p.value)}${p.estimated ? " (AWS estimate)" : ""}`, v: p.value, s: p.value === null ? "unk" : p.estimated ? "warn" : "info" })),
    axis: points.length ? [points[0]!.tick ?? points[0]!.label, points[points.length - 1]!.tick ?? points[points.length - 1]!.label] : undefined,
    legend: [{ name: "As AWS reported it", s: "info" }, ...(points.some((p) => p.estimated) ? [{ name: "AWS's own estimate, not final", s: "warn" as const }] : []), ...(points.some((p) => p.value === null) ? [{ name: "Not read (not zero)", s: "unk" as const }] : [])],
  }));
  return (
    <div ref={data} className="space-y-1.5">
      <div className="relative" role="group" aria-label={label}>
        {h && (
          <ChartTip at={(hot! + 0.5) * w}>
            <div className="font-medium text-foreground">{h.label}</div>
            <div className="tabular-nums">{h.value === null ? "Not read" : format(h.value)}{h.estimated ? " (AWS estimate)" : ""}</div>
            {h.overlay ? <div className="tabular-nums text-muted-foreground">{format(h.overlay)} covered by credits</div> : null}
          </ChartTip>
        )}
        <div className="flex items-end gap-1 border-b" style={{ height }}>
          {points.map((p, i) => (
            <button
              key={p.key}
              type="button"
              aria-label={`${p.label}: ${p.value === null ? "not read" : format(p.value)}`}
              aria-pressed={selected === p.key}
              onPointerEnter={() => setHot(i)}
              onPointerLeave={() => setHot(null)}
              onFocus={() => setHot(i)}
              onBlur={() => setHot(null)}
              onClick={() => onSelect?.(p.key)}
              className={cn("group relative flex h-full flex-1 items-end rounded-t-[3px] focus-visible:outline-2 focus-visible:outline-ring", !onSelect && "cursor-default")}
            >
              {p.value === null ? (
                <span className="block h-[25%] w-full rounded-t-[3px] border border-b-0 border-dashed border-input" />
              ) : (
                <span
                  className={cn(
                    "relative block w-full overflow-hidden rounded-t-[3px] transition-opacity",
                    p.estimated ? "border border-b-0 border-status-info bg-status-info/35" : "bg-status-info",
                    selected && selected !== p.key && "opacity-45",
                    hot !== null && hot !== i && "opacity-60",
                  )}
                  style={{ height: `${Math.max(1.5, (Math.max(0, p.value) / max) * 100)}%` }}
                >
                  {p.overlay ? <span className="absolute inset-x-0 bottom-0 bg-foreground/30" style={{ height: `${Math.min(100, (p.overlay / Math.max(p.value, 0.0001)) * 100)}%` }} /> : null}
                </span>
              )}
            </button>
          ))}
        </div>
        <div className="mt-1 flex gap-1 text-[11px] text-muted-foreground">
          {points.map((p, i) => (
            <span key={p.key} className="min-w-0 flex-1 whitespace-nowrap text-center">{i % Math.ceil(points.length / 7) === 0 || i === points.length - 1 ? (p.tick ?? p.label) : ""}</span>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Details on demand: a quiet row that opens in place. */
export function Disclose({ title, children, open, className }: { title: ReactNode; children: ReactNode; open?: boolean; className?: string }) {
  return (
    <details open={open || undefined} className={cn("group rounded-xl border bg-card", className)}>
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm font-medium select-none [&::-webkit-details-marker]:hidden">
        <span className="min-w-0">{title}</span>
        <ChevronDown className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" aria-hidden />
      </summary>
      <div className="border-t px-4 py-3 text-sm">{children}</div>
    </details>
  );
}

/** "How this is worked out": definitions and sources, closed by default. */
export function HowTo({ children, title = "How these figures are worked out" }: { children: ReactNode; title?: string }) {
  return (
    <details className="group text-sm">
      <summary className="inline-flex cursor-pointer list-none items-center gap-1.5 text-muted-foreground select-none hover:text-foreground [&::-webkit-details-marker]:hidden">
        <Info className="size-4" aria-hidden />
        {title}
      </summary>
      <div className="mt-2 space-y-1.5 rounded-xl border bg-card px-4 py-3 text-muted-foreground">{children}</div>
    </details>
  );
}

/** Severity as a short coloured word. */
export function Sev({ level }: { level: "high" | "medium" | "low" | "info" | string }) {
  const tone: Tone = level === "high" || level === "critical" ? "bad" : level === "medium" ? "warn" : level === "low" ? "info" : "unk";
  return (
    <span className={cn("inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium", TEXT[tone])}>
      <span className={cn("size-1.5 rounded-full", BG[tone])} aria-hidden />
      {level[0]!.toUpperCase() + level.slice(1)}
    </span>
  );
}

/** A segmented switch whose options are links (the choice lives in the address). */
export function Switch({ options, label }: { options: Array<{ label: string; to: string; active: boolean; count?: number | string }>; label: string }) {
  const row = useRef<HTMLElement>(null);
  const on = options.find((o) => o.active)?.to;
  useLayoutEffect(() => {
    if (row.current) rememberRow(row.current, label);
  }, [on, label]);
  return (
    <nav ref={row} aria-label={label} data-tabs={label} className="ox-segs v3-noscrollbar">
      {options.map((o) => (
        <Link key={o.to} to={o.to} aria-current={o.active ? "page" : undefined} className="ox-seg">
          {o.label}
          {o.count !== undefined && <span className="ml-1.5 tabular-nums text-muted-foreground">{o.count}</span>}
        </Link>
      ))}
    </nav>
  );
}
