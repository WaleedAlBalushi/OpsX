// Charts as plain SVG: bands, lines and bars with gaps for missing data, tooltips and arrow-key reading.
import { useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import type { Tone } from "./status";
import { useBlock } from "./report/source";

const inkOf = (t: Tone | "primary"): Tone => (t === "primary" ? "info" : t);

/** A chart tooltip anchored above a horizontal position (0–100%). Kept inside the chart's edges. */
export function ChartTip({ at, children }: { at: number; children: ReactNode }) {
  return (
    <div
      role="status"
      className="v3-fade pointer-events-none absolute bottom-full z-20 mb-1.5 w-max max-w-64 -translate-x-1/2 rounded-md border bg-popover px-2.5 py-1.5 text-xs text-popover-foreground shadow-md"
      style={{ left: `${Math.min(88, Math.max(12, at))}%` }}
    >
      {children}
    </div>
  );
}

/** Hover and arrow-key navigation over `count` evenly spaced slots. Returns the active slot and the handlers. */
export function useSlots(count: number) {
  const [i, setI] = useState<number | null>(null);
  const fromPointer = (e: PointerEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    setI(Math.min(count - 1, Math.max(0, Math.floor(((e.clientX - r.left) / r.width) * count))));
  };
  const keys = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      e.preventDefault();
      setI((v) => Math.min(count - 1, Math.max(0, (v ?? count - 1) + (e.key === "ArrowRight" ? 1 : -1))));
    } else if (e.key === "Escape") setI(null);
  };
  return {
    i,
    handlers: {
      tabIndex: 0,
      onPointerMove: fromPointer,
      onPointerDown: fromPointer,
      onPointerLeave: () => setI(null),
      onBlur: () => setI(null),
      onKeyDown: keys,
    },
  };
}

// V3 charts: small, dependency-free SVG charts that read the theme tokens, so dark and light both work.
// A missing value is drawn as a gap (never as zero), and every chart has a text label for screen readers.

const FILL: Record<Tone | "primary", string> = {
  ok: "var(--color-status-ok)",
  warn: "var(--color-status-warn)",
  bad: "var(--color-status-bad)",
  unk: "var(--color-status-unknown)",
  info: "var(--color-status-info)",
  primary: "var(--color-primary)",
};

/** Bars over time with an optional "normal" band. `value: null` is a gap with a hatched stub. */
export function BandBars({
  points,
  band,
  label,
  height = 150,
  axis,
  lines = [],
}: {
  points: Array<{ key: string; value: number | null; tone: Tone; tip: string }>;
  band?: { low: number; high: number; label: string };
  label: string;
  height?: number;
  axis?: [string, string];
  /** Limit lines (an allowance, an allowed silence), dashed and labelled at the right edge. */
  lines?: Array<{ value: number; label: string; tone: Tone }>;
}) {
  // HTML bars, not a stretched SVG (design language §6, bar chart against a limit): crisp at any width, rounded tops,
  // a dashed "normal" band, missing hours as dashed stubs labelled by the tip. Same props as before.
  const max = Math.max(1, band?.high ?? 0, ...lines.map((l) => l.value), ...points.map((p) => p.value ?? 0)) * 1.1;
  const pct = (v: number) => Math.min(100, (v / max) * 100);
  const w = 100 / Math.max(1, points.length);
  const { i: hot, handlers } = useSlots(points.length);
  const data = useBlock(() => ({ k: "bars", label, points: points.map((p) => ({ l: p.tip, v: p.value, s: p.tone })), lines: lines.map((l) => ({ v: l.value, label: l.label, s: l.tone })), band, axis }));
  return (
    <div ref={data} className="space-y-1.5">
      <div role="group" className="relative rounded-sm outline-offset-2" {...handlers} aria-label={`${label}. Use the arrow keys to read each bar.`}>
        {hot !== null && points[hot] && <ChartTip at={(hot + 0.5) * w}>{points[hot].tip}</ChartTip>}
        <div role="img" aria-label={label} className={cn("relative flex items-end border-b border-border", points.length > 60 ? "gap-px" : "gap-[3px]")} style={{ height }}>
          {band && (
            <div
              title={band.label}
              className="pointer-events-none absolute right-0 left-0 border-y border-dashed border-status-ok/50 bg-status-ok/8"
              style={{ bottom: `${pct(band.low)}%`, height: `${Math.max(1, pct(band.high) - pct(band.low))}%` }}
            />
          )}
          {lines.map((l) => (
            <div key={l.label} aria-hidden className="pointer-events-none absolute right-0 left-0 z-10 border-t border-dashed" style={{ bottom: `${pct(l.value)}%`, borderColor: FILL[l.tone] }}>
              <span className="absolute right-0 bottom-0.5 rounded-sm bg-card/90 px-1 text-[10.5px] leading-tight" style={{ color: FILL[l.tone] }}>{l.label}</span>
            </div>
          ))}
          {points.map((p, i) => (
            <div key={p.key} className="relative flex h-full min-w-px flex-1 items-end">
              {p.value === null ? (
                <span className="block h-1.5 w-full rounded-t-[2px] border border-b-0 border-dashed border-input" />
              ) : (
                <span
                  className={cn("ox-grow block w-full rounded-t-[3px] transition-opacity duration-(--dur-1)", hot !== null && hot !== i && "opacity-45")}
                  style={{ height: `${Math.max(1.5, pct(p.value))}%`, background: FILL[p.tone], animationDelay: `${Math.min(i, 40) * 12}ms` }}
                />
              )}
            </div>
          ))}
        </div>
      </div>
      {axis && (
        <div className="flex justify-between text-[11px] text-muted-foreground">
          <span>{axis[0]}</span>
          <span>{axis[1]}</span>
        </div>
      )}
    </div>
  );
}

/** Lines over time with optional limit lines. Gaps where a point is null. */
export function LineChart({
  series,
  limits = [],
  label,
  unit,
  height = 170,
  marker,
}: {
  series: Array<{ name: string; tone: Tone | "primary"; dashed?: boolean; points: Array<{ t: number; v: number | null }> }>;
  limits?: Array<{ value: number; label: string; tone: Tone }>;
  label: string;
  unit: string;
  height?: number;
  /** One moment on the time axis (e.g. when data stopped), drawn as a labelled vertical line. */
  marker?: { t: number; label: string };
}) {
  const all = series.flatMap((s) => s.points);
  const ts = all.map((p) => p.t);
  const t0 = Math.min(...ts);
  const t1 = Math.max(...ts);
  const vmax = Math.max(1, ...all.map((p) => p.v ?? 0), ...limits.map((l) => l.value)) * 1.15;
  const x = (t: number) => (t1 === t0 ? 50 : ((t - t0) / (t1 - t0)) * 100);
  const y = (v: number) => height - (v / vmax) * height;
  const path = (pts: Array<{ t: number; v: number | null }>) => {
    let d = "";
    let pen = false;
    for (const p of pts) {
      if (p.v === null) {
        pen = false;
        continue;
      }
      d += `${pen ? "L" : "M"}${x(p.t).toFixed(2)},${y(p.v).toFixed(2)} `;
      pen = true;
    }
    return d.trim();
  };
  // Crosshair: the nearest measured time under the pointer (or chosen with the arrow keys), every series at it.
  const times = [...new Set(all.filter((p) => p.v !== null).map((p) => p.t))].sort((a, b) => a - b);
  const [at, setAt] = useState<number | null>(null);
  const data = useBlock(() => ({ k: "lines", label, unit, series: series.map((s) => ({ name: s.name, s: inkOf(s.tone), dash: s.dashed, pts: s.points.map((p) => [p.t, p.v] as [number, number | null]) })), limits: limits.map((l) => ({ v: l.value, label: l.label, s: l.tone })), marker }));
  if (!all.length || !all.some((p) => p.v !== null))
    return <p className="text-sm text-muted-foreground">Nothing measured in this period yet.</p>;
  const fmt = (t: number) => new Date(t).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const nearest = (t: number) => times.reduce((best, x, i) => (Math.abs(x - t) < Math.abs(times[best]! - t) ? i : best), 0);
  const hoverT = at === null ? null : (times[at] ?? null);
  const valueAt = (s: (typeof series)[number], t: number) => {
    const p = s.points.reduce<{ t: number; v: number | null } | null>((b, q) => (q.v !== null && (!b || Math.abs(q.t - t) < Math.abs(b.t - t)) ? q : b), null);
    // Only a point close to the crosshair counts; a series without data there shows a dash, not a borrowed value.
    return p && Math.abs(p.t - t) <= (t1 - t0) / Math.max(8, times.length) ? p.v : null;
  };
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    setAt(nearest(t0 + ((e.clientX - r.left) / r.width) * (t1 - t0)));
  };
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return e.key === "Escape" && setAt(null);
    e.preventDefault();
    setAt((v) => Math.min(times.length - 1, Math.max(0, (v ?? times.length - 1) + (e.key === "ArrowRight" ? 1 : -1))));
  };
  return (
    <div ref={data} className="space-y-1.5">
      <div
        role="group"
        tabIndex={0}
        aria-label={`${label}. Use the arrow keys to read each point.`}
        className="relative rounded-sm outline-offset-2"
        onPointerMove={onMove}
        onPointerDown={onMove}
        onPointerLeave={() => setAt(null)}
        onBlur={() => setAt(null)}
        onKeyDown={onKey}
      >
        {hoverT !== null && (
          <ChartTip at={x(hoverT)}>
            <div className="mb-1 font-medium text-foreground">{fmt(hoverT)}</div>
            {series.map((s) => {
              const v = valueAt(s, hoverT);
              return (
                <div key={s.name} className="flex items-center justify-between gap-3">
                  <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                    <span className="h-0.5 w-3" style={{ background: FILL[s.tone] }} aria-hidden />
                    {s.name}
                  </span>
                  <span className="tabular-nums">{v === null ? "—" : `${Math.round(v * 10) / 10} ${unit}`}</span>
                </div>
              );
            })}
          </ChartTip>
        )}
        <svg key={Math.round((t1 - t0) / 1_800_000)} viewBox={`0 0 100 ${height}`} preserveAspectRatio="none" className="v3-fade w-full overflow-visible" style={{ height }} role="img" aria-label={label}>
          {[0.25, 0.5, 0.75].map((f) => (
            <line key={f} x1="0" x2="100" y1={height * f} y2={height * f} stroke="var(--color-border)" strokeWidth="0.5" vectorEffect="non-scaling-stroke" />
          ))}
          {limits.map((l) => (
            <line key={l.label} x1="0" x2="100" y1={y(l.value)} y2={y(l.value)} stroke={FILL[l.tone]} strokeDasharray="2 1.5" strokeWidth="1" vectorEffect="non-scaling-stroke" />
          ))}
          {series.map((s) => (
            <path key={s.name} d={path(s.points)} fill="none" stroke={FILL[s.tone]} strokeWidth="1.8" strokeDasharray={s.dashed ? "3 2" : undefined} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
          ))}
          {marker && marker.t >= t0 && marker.t <= t1 && (
            <line x1={x(marker.t)} x2={x(marker.t)} y1="0" y2={height} stroke="var(--color-status-bad)" strokeWidth="1.2" vectorEffect="non-scaling-stroke" />
          )}
          {hoverT !== null && (
            <line x1={x(hoverT)} x2={x(hoverT)} y1="0" y2={height} stroke="var(--color-muted-foreground)" strokeWidth="1" strokeDasharray="2 2" vectorEffect="non-scaling-stroke" />
          )}
        </svg>
        {marker && marker.t >= t0 && marker.t <= t1 && (
          <span
            aria-hidden
            className="pointer-events-none absolute top-0 rounded-sm bg-status-bad/12 px-1 text-[10.5px] font-medium text-status-bad"
            style={x(marker.t) > 70 ? { right: `${100 - x(marker.t)}%`, marginRight: 4 } : { left: `${x(marker.t)}%`, marginLeft: 4 }}
          >
            {marker.label} · {fmt(marker.t)}
          </span>
        )}
        {hoverT !== null &&
          series.map((s) => {
            const v = valueAt(s, hoverT);
            return v === null ? null : (
              <span
                key={s.name}
                aria-hidden
                className="pointer-events-none absolute size-2 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-card"
                style={{ left: `${x(hoverT)}%`, top: y(v), background: FILL[s.tone] }}
              />
            );
          })}
        <span className="absolute top-0 left-0 text-[11px] text-muted-foreground">{Math.round(vmax)} {unit}</span>
      </div>
      <div className="flex justify-between text-[11px] text-muted-foreground">
        <span>{fmt(t0)}</span>
        <span>{fmt(t1)}</span>
      </div>
      <Legend
        items={[
          ...series.map((s) => ({ name: s.name, tone: s.tone, kind: (s.dashed ? "dash" : "line") as "dash" | "line" })),
          ...limits.map((l) => ({ name: l.label, tone: l.tone, kind: "limit" as const })),
        ]}
      />
    </div>
  );
}

/** Today's use against the allowance (and the Splunk licence when known): used, estimate to midnight, limits. */
export function Runway({
  used,
  estimate,
  allowance,
  licence,
  format,
  legend = true,
}: {
  used: number | null;
  estimate: number | null;
  allowance: number;
  licence: number | null;
  format: (v: number | null) => string;
  legend?: boolean;
}) {
  const max = Math.max(allowance, licence ?? 0, estimate ?? 0, used ?? 0) * 1.08 || 1;
  const pct = (v: number) => `${(v / max) * 100}%`;
  const data = useBlock(() => ({ k: "facts", items: [{ label: "Used today", value: { t: format(used), ...(used !== null && used > allowance ? { s: "warn" as const } : {}) } }, { label: "Estimate to midnight", value: format(estimate) }, { label: "Allowance", value: format(allowance) }, ...(licence !== null ? [{ label: "Splunk licence", value: format(licence) }] : [])] }));
  return (
    <div ref={data} className="space-y-1">
      <div className="relative h-3 w-full overflow-hidden rounded-full bg-muted" role="img" aria-label={`Used ${format(used)}, estimate ${format(estimate)}, allowance ${format(allowance)}`}>
        {estimate !== null && <div className="v3-grow-x absolute inset-y-0 left-0 bg-status-info/30" style={{ width: pct(estimate) }} />}
        {used !== null && <div className={cn("v3-grow-x absolute inset-y-0 left-0", used > allowance ? "bg-status-warn" : "bg-status-info")} style={{ width: pct(used) }} />}
        <div className="absolute inset-y-0 w-0.5 bg-status-bad" style={{ left: pct(allowance) }} title={`Allowance ${format(allowance)}`} />
        {licence !== null && <div className="absolute inset-y-0 w-0.5 bg-foreground/60" style={{ left: pct(licence) }} title={`Splunk licence ${format(licence)}`} />}
      </div>
      {legend && (
        <div className="flex flex-wrap gap-3 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1"><span className="size-2 rounded-sm bg-status-info" />Used</span>
          <span className="inline-flex items-center gap-1"><span className="size-2 rounded-sm bg-status-info/30" />Estimate to midnight</span>
          <span className="inline-flex items-center gap-1"><span className="h-2 w-0.5 bg-status-bad" />Allowance</span>
          {licence !== null && <span className="inline-flex items-center gap-1"><span className="h-2 w-0.5 bg-foreground/60" />Splunk licence</span>}
        </div>
      )}
    </div>
  );
}

export function Legend({ items }: { items: Array<{ name: string; tone: Tone | "primary"; kind?: "box" | "line" | "dash" | "limit" }> }) {
  return (
    <div data-no-report className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
      {items.map((i) => (
        <span key={i.name} className="inline-flex items-center gap-1.5">
          <span
            aria-hidden
            className={cn(i.kind === "box" || !i.kind ? "size-2.5 rounded-sm" : "h-0.5 w-3.5", i.kind === "dash" || i.kind === "limit" ? "opacity-80" : "")}
            style={{
              background: i.kind === "dash" || i.kind === "limit" ? `repeating-linear-gradient(90deg, ${FILL[i.tone]} 0 3px, transparent 3px 5px)` : FILL[i.tone],
            }}
          />
          {i.name}
        </span>
      ))}
    </div>
  );
}
