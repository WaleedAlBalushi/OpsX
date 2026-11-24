import { cn } from "@/lib/utils";
import type { Tone } from "./status";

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
}: {
  points: Array<{ key: string; value: number | null; tone: Tone; tip: string }>;
  band?: { low: number; high: number; label: string };
  label: string;
  height?: number;
  axis?: [string, string];
}) {
  const max = Math.max(1, band?.high ?? 0, ...points.map((p) => p.value ?? 0)) * 1.1;
  const w = 100 / Math.max(1, points.length);
  const y = (v: number) => height - (v / max) * height;
  return (
    <div className="space-y-1">
      <svg viewBox={`0 0 100 ${height}`} preserveAspectRatio="none" className="w-full overflow-visible" style={{ height }} role="img" aria-label={label}>
        <defs>
          <pattern id="v3-gap" width="3" height="3" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <line x1="0" y1="0" x2="0" y2="3" stroke="var(--color-border)" strokeWidth="1" />
          </pattern>
        </defs>
        {band && (
          <rect x="0" width="100" y={y(band.high)} height={Math.max(0.5, y(band.low) - y(band.high))} fill="var(--color-status-ok)" opacity="0.08">
            <title>{band.label}</title>
          </rect>
        )}
        {points.map((p, i) => (
          <g key={p.key}>
            <title>{p.tip}</title>
            {p.value === null ? (
              <rect x={i * w + w * 0.15} width={w * 0.7} y={height - 6} height={6} fill="url(#v3-gap)" />
            ) : (
              <rect x={i * w + w * 0.15} width={w * 0.7} y={y(p.value)} height={Math.max(0.5, height - y(p.value))} rx="0.4" fill={FILL[p.tone]} />
            )}
          </g>
        ))}
      </svg>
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
}: {
  series: Array<{ name: string; tone: Tone | "primary"; dashed?: boolean; points: Array<{ t: number; v: number | null }> }>;
  limits?: Array<{ value: number; label: string; tone: Tone }>;
  label: string;
  unit: string;
  height?: number;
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
  if (!all.length || !all.some((p) => p.v !== null))
    return <p className="text-sm text-muted-foreground">Nothing measured in this period yet.</p>;
  const fmt = (t: number) => new Date(t).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  return (
    <div className="space-y-1.5">
      <div className="relative">
        <svg viewBox={`0 0 100 ${height}`} preserveAspectRatio="none" className="w-full overflow-visible" style={{ height }} role="img" aria-label={label}>
          {[0.25, 0.5, 0.75].map((f) => (
            <line key={f} x1="0" x2="100" y1={height * f} y2={height * f} stroke="var(--color-border)" strokeWidth="0.5" vectorEffect="non-scaling-stroke" />
          ))}
          {limits.map((l) => (
            <line key={l.label} x1="0" x2="100" y1={y(l.value)} y2={y(l.value)} stroke={FILL[l.tone]} strokeDasharray="2 1.5" strokeWidth="1" vectorEffect="non-scaling-stroke" />
          ))}
          {series.map((s) => (
            <path key={s.name} d={path(s.points)} fill="none" stroke={FILL[s.tone]} strokeWidth="1.8" strokeDasharray={s.dashed ? "3 2" : undefined} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
          ))}
        </svg>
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
  return (
    <div className="space-y-1">
      <div className="relative h-3 w-full overflow-hidden rounded-full bg-muted" role="img" aria-label={`Used ${format(used)}, estimate ${format(estimate)}, allowance ${format(allowance)}`}>
        {estimate !== null && <div className="absolute inset-y-0 left-0 bg-status-info/30" style={{ width: pct(estimate) }} />}
        {used !== null && <div className={cn("absolute inset-y-0 left-0", used > allowance ? "bg-status-warn" : "bg-status-info")} style={{ width: pct(used) }} />}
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
    <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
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
