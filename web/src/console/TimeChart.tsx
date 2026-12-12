import { useBlock } from "../app/report/source";
import { useMemo, useRef, useState, useEffect } from "react";

// One time chart for the whole console: measured points only. A null is a gap, drawn hatched, never zero.
// `marker` shows when a problem started, so the change before and after it is obvious.

export interface Point {
  t: number;
  v: number | null;
}
export interface Series {
  name: string;
  points: Point[];
  tone?: "primary" | "ok" | "warn" | "bad" | "info";
  // A dashed line for a forecast or a comparison, never for measured data.
  dashed?: boolean;
}
export interface Limit {
  value: number;
  label: string;
  tone?: "warn" | "bad" | "muted";
}

const PAD = { l: 52, r: 14, t: 16, b: 26 };
const COLOR: Record<string, string> = {
  primary: "var(--primary)",
  ok: "var(--ok)",
  warn: "var(--warn)",
  bad: "var(--bad)",
  info: "var(--info)",
  muted: "var(--muted-fg)",
};

const stamp = (t: number, span: number) =>
  new Date(t).toLocaleString("en-GB", {
    ...(span > 36 * 3_600_000
      ? { day: "numeric", month: "short" }
      : { hour: "2-digit", minute: "2-digit" }),
  });
const nice = (n: number) =>
  Math.abs(n) >= 1000
    ? n.toLocaleString("en-US", { maximumFractionDigits: 0 })
    : String(Math.round(n * 100) / 100);

export function TimeChart({
  series,
  limits = [],
  marker,
  unit = "",
  height = 180,
  label,
  floor = 0,
  W: drawWidth = 900,
}: {
  series: Series[];
  limits?: Limit[];
  marker?: { t: number; label: string } | null;
  unit?: string;
  height?: number;
  label: string;
  floor?: number | null;
  W?: number; // Drawing width. Use a smaller one in a drawer, so the labels stay readable.
}) {
  const data = useBlock(() => {
    const tone = (t?: string) => (["ok", "warn", "bad"].includes(t ?? "") ? (t as "ok") : t === "muted" ? "unk" : "info");
    return { k: "lines", label, unit, series: series.map((x) => ({ name: x.name, s: tone(x.tone), dash: x.dashed, pts: x.points.map((p) => [p.t, p.v] as [number, number | null]) })), limits: limits.map((l) => ({ v: l.value, label: l.label, s: tone(l.tone) })), marker: marker ?? undefined };
  });
  const svg = useRef<SVGSVGElement>(null);
  // Part 2: drawn at the width it is shown at, so the chart keeps its height on a wide screen (a fixed 900-wide
  // drawing scaled up to 1600 px made every chart almost twice as tall) and its labels keep their size.
  const [fig, setFig] = useState<HTMLElement | null>(null);
  const [W, setW] = useState(drawWidth);
  useEffect(() => {
    if (!fig) return;
    const ro = new ResizeObserver(([e]) => e && setW(Math.max(280, Math.round(e.contentRect.width))));
    ro.observe(fig);
    return () => ro.disconnect();
  }, [fig]);
  const [hover, setHover] = useState<number | null>(null);
  const all = series.flatMap((s) => s.points);
  const { x0, x1, y0, y1 } = useMemo(() => {
    const ts = all.map((p) => p.t);
    const vs = all.flatMap((p) => (p.v === null ? [] : [p.v]));
    const top = Math.max(...vs, ...limits.map((l) => l.value), 0);
    const bottom = floor ?? Math.min(...vs);
    return {
      x0: Math.min(...ts),
      x1: Math.max(...ts),
      y0: bottom,
      y1: top === bottom ? top + 1 : top * 1.08,
    };
  }, [all, limits, floor]);
  if (!all.length || !all.some((p) => p.v !== null))
    return (
      <div className="cx-nochart" style={{ height }}>
        No measurements in this period
      </div>
    );
  const iw = W - PAD.l - PAD.r;
  const ih = height - PAD.t - PAD.b;
  const sx = (t: number) => PAD.l + ((t - x0) / Math.max(1, x1 - x0)) * iw;
  const sy = (v: number) => PAD.t + ih - ((v - y0) / (y1 - y0)) * ih;
  const span = x1 - x0;
  const segments = (pts: Point[]) => {
    const out: Point[][] = [];
    let cur: Point[] = [];
    for (const p of pts) {
      if (p.v === null) {
        if (cur.length) out.push(cur);
        cur = [];
      } else cur.push(p);
    }
    if (cur.length) out.push(cur);
    return out;
  };
  const line = (pts: Point[]) =>
    pts
      .map((p, i) => `${i ? "L" : "M"}${sx(p.t)},${sy(p.v as number)}`)
      .join(" ");
  const gaps = series[0].points.flatMap((p, i, a) =>
    p.v === null
      ? [
          {
            x: sx(a[Math.max(0, i - 1)].t),
            w: Math.max(
              3,
              sx(a[Math.min(a.length - 1, i + 1)].t) -
                sx(a[Math.max(0, i - 1)].t),
            ),
          },
        ]
      : [],
  );
  const onMove = (e: React.MouseEvent) => {
    const r = svg.current?.getBoundingClientRect();
    if (!r) return;
    const x = ((e.clientX - r.left) / r.width) * W;
    setHover(x0 + ((x - PAD.l) / iw) * (x1 - x0));
  };
  const near =
    hover === null
      ? null
      : series.map((s) => ({
          name: s.name,
          point: s.points.reduce((a, b) =>
            Math.abs(b.t - hover) < Math.abs(a.t - hover) ? b : a,
          ),
        }));
  const hoverAt = near?.[0].point.t ?? null;
  return (
    <figure className="cx-chart" ref={(el) => { setFig(el); data(el); }}>
      <svg
        ref={svg}
        viewBox={`0 0 ${W} ${height}`}
        role="img"
        aria-label={label}
        onMouseMove={onMove}
        onMouseLeave={() => setHover(null)}
      >
        <defs>
          <pattern
            id="cx-hatch"
            width="6"
            height="6"
            patternUnits="userSpaceOnUse"
            patternTransform="rotate(45)"
          >
            <rect width="2" height="6" fill="var(--border-strong)" />
          </pattern>
        </defs>
        {[0, 0.25, 0.5, 0.75, 1].map((f) => {
          const v = y0 + (y1 - y0) * f;
          return (
            <g key={f}>
              <line
                x1={PAD.l}
                x2={W - PAD.r}
                y1={sy(v)}
                y2={sy(v)}
                className="cx-grid"
              />
              <text
                x={PAD.l - 8}
                y={sy(v) + 4}
                textAnchor="end"
                className="cx-tick"
              >
                {nice(v)}
              </text>
            </g>
          );
        })}
        {[0, 0.5, 1].map((f) => (
          <text
            key={f}
            x={PAD.l + iw * f}
            y={height - 7}
            textAnchor={f === 0 ? "start" : f === 1 ? "end" : "middle"}
            className="cx-tick"
          >
            {stamp(x0 + span * f, span)}
          </text>
        ))}
        {gaps.map((g, i) => (
          <rect
            key={i}
            x={g.x}
            y={PAD.t}
            width={g.w}
            height={ih}
            fill="url(#cx-hatch)"
          />
        ))}
        {limits.map((l) => (
          <g key={l.label}>
            <line
              x1={PAD.l}
              x2={W - PAD.r}
              y1={sy(l.value)}
              y2={sy(l.value)}
              stroke={COLOR[l.tone ?? "warn"]}
              strokeDasharray="6 4"
            />
            <text
              x={W - PAD.r}
              y={sy(l.value) - 5}
              textAnchor="end"
              className="cx-limit"
              fill={COLOR[l.tone ?? "warn"]}
            >
              {l.label}
            </text>
          </g>
        ))}
        {series.map((s) =>
          segments(s.points).map((seg, i) => {
            const c = COLOR[s.tone ?? "primary"];
            return (
              <g key={`${s.name}${i}`}>
                {!s.dashed && seg.length > 1 && (
                  <path
                    d={`${line(seg)} L${sx(seg[seg.length - 1].t)},${sy(y0)} L${sx(seg[0].t)},${sy(y0)} Z`}
                    fill={c}
                    opacity={0.12}
                  />
                )}
                <path
                  d={line(seg)}
                  fill="none"
                  stroke={c}
                  strokeWidth={2}
                  strokeDasharray={s.dashed ? "5 5" : undefined}
                />
                {seg.length === 1 && (
                  <circle
                    cx={sx(seg[0].t)}
                    cy={sy(seg[0].v as number)}
                    r={3}
                    fill={c}
                  />
                )}
              </g>
            );
          }),
        )}
        {marker && marker.t >= x0 && marker.t <= x1 && (
          <g>
            <line
              x1={sx(marker.t)}
              x2={sx(marker.t)}
              y1={PAD.t}
              y2={PAD.t + ih}
              stroke="var(--bad)"
              strokeWidth={2}
            />
            <text
              x={sx(marker.t) + (sx(marker.t) > W * 0.7 ? -6 : 6)}
              y={PAD.t + 10}
              textAnchor={sx(marker.t) > W * 0.7 ? "end" : "start"}
              className="cx-limit"
              fill="var(--bad)"
            >
              {marker.label}
            </text>
          </g>
        )}
        {hoverAt !== null && (
          <line
            x1={sx(hoverAt)}
            x2={sx(hoverAt)}
            y1={PAD.t}
            y2={PAD.t + ih}
            className="cx-cursor"
          />
        )}
      </svg>
      {near && hoverAt !== null && (
        <figcaption className="cx-tip">
          <span className="mono">
            {new Date(hoverAt).toLocaleString("en-GB", {
              day: "numeric",
              month: "short",
              hour: "2-digit",
              minute: "2-digit",
            })}
          </span>
          {near.map((n) => (
            <span key={n.name}>
              {n.name}:{" "}
              <strong className="mono">
                {n.point.v === null ? "no data" : `${nice(n.point.v)} ${unit}`}
              </strong>
            </span>
          ))}
        </figcaption>
      )}
    </figure>
  );
}
