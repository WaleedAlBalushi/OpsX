import { useId } from "react";
import { formatTime } from "@/lib/format";

// A small, honest line chart: bounded, labelled, and broken where data is missing (no line drawn across a gap,
// no invented points). Points further apart than `gapMs` start a new segment.

interface Props {
  label: string;
  unit: string;
  points: { at: string; value: number }[];
  /** Time window shown (ms). */
  windowMs: number;
  gapMs: number;
  /** Fixed top of the scale (e.g. 100 for %), else the data maximum. */
  max?: number;
  format?: (v: number) => string;
}

const W = 600;
const H = 120;
const PAD = 4;

export function TimeSeries({ label, unit, points, windowMs, gapMs, max, format = (v) => v.toFixed(1) }: Props) {
  const id = useId();
  const end = Date.now();
  const start = end - windowMs;
  const pts = points.map((p) => ({ t: new Date(p.at).getTime(), v: p.value })).filter((p) => p.t >= start);
  const top = max ?? Math.max(1, ...pts.map((p) => p.v)) * 1.1;
  const x = (t: number) => PAD + ((t - start) / windowMs) * (W - 2 * PAD);
  const y = (v: number) => H - PAD - (Math.min(v, top) / top) * (H - 2 * PAD);
  // Split into runs of points with no gap between them; each run is one line, a lone point is a dot.
  const runs: { t: number; v: number }[][] = [];
  for (const [i, p] of pts.entries()) {
    if (i === 0 || p.t - pts[i - 1]!.t > gapMs) runs.push([]);
    runs.at(-1)!.push(p);
  }
  const path = (run: { t: number; v: number }[]) =>
    run.map((p, i) => `${i ? "L" : "M"}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join(" ");
  const latest = pts.at(-1);

  return (
    <figure className="space-y-1.5">
      <figcaption className="flex items-baseline justify-between gap-2 text-sm">
        <span className="font-medium">{label}</span>
        <span className="text-xs text-muted-foreground tabular-nums">
          {latest ? `latest ${format(latest.v)} ${unit} · ${formatTime(new Date(latest.t))}` : "no data in this window"}
        </span>
      </figcaption>
      {pts.length === 0 ? (
        <div className="flex h-[120px] items-center justify-center rounded-md border border-dashed text-xs text-muted-foreground">
          No points read: a gap, not zero.
        </div>
      ) : (
        <svg
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
          className="h-[120px] w-full rounded-md border bg-muted/30"
          role="img"
          aria-labelledby={id}
        >
          <title id={id}>
            {label}: {pts.length} points over the window, latest {latest ? format(latest.v) : "none"} {unit}, scale 0 to{" "}
            {format(top)} {unit}
          </title>
          <line x1={PAD} x2={W - PAD} y1={y(top / 2)} y2={y(top / 2)} className="stroke-border" strokeDasharray="3 3" />
          {runs.map((run, i) =>
            run.length > 1 ? (
              <path
                key={i}
                d={path(run)}
                fill="none"
                className="stroke-chart-2"
                strokeWidth={1.75}
                vectorEffect="non-scaling-stroke"
              />
            ) : (
              <circle key={i} cx={x(run[0]!.t)} cy={y(run[0]!.v)} r={3} className="fill-chart-2" />
            ),
          )}
        </svg>
      )}
      <div className="flex justify-between text-[11px] text-muted-foreground tabular-nums">
        <span>{formatTime(new Date(start))}</span>
        <span>
          0–{format(top)} {unit}
        </span>
        <span>now</span>
      </div>
    </figure>
  );
}
