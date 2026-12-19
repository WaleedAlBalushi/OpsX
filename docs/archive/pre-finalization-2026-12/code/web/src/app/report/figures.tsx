import { useId, type ReactNode } from "react";
import type { Tone } from "../status";
import type { Block } from "./model";

// Charts for paper: plain SVG with fixed ink colours, drawn from the same data as the screen's charts. Every state has
// its own shape or pattern as well as its colour, so a greyscale print still reads. A missing value is a dashed stub.

export const INK = { text: "#161e32", muted: "#4a556b", line: "#c9d0dc", grid: "#e3e7ee", brand: "#00737a" } as const;
export const TONE: Record<Tone, string> = { ok: "#1d7a4c", warn: "#a65f00", bad: "#b3261e", unk: "#5b6577", info: "#1f6d94" };
export const STATE_WORD: Record<Tone, string> = { ok: "Healthy", warn: "Degraded", bad: "Broken", unk: "Unknown", info: "Information" };

/** A state as a shape: dot, triangle, diamond, dashed ring, square. Always beside its word. */
export function Mark({ s, size = 9 }: { s: Tone; size?: number }) {
  const c = TONE[s];
  return (
    <svg width={size} height={size} viewBox="0 0 10 10" aria-hidden className="rd-mark">
      {s === "ok" && <circle cx="5" cy="5" r="4.2" fill={c} />}
      {s === "warn" && <path d="M5 0.8 9.6 9.2H0.4Z" fill={c} />}
      {s === "bad" && <path d="M5 0 10 5 5 10 0 5Z" fill={c} />}
      {s === "unk" && <circle cx="5" cy="5" r="3.9" fill="none" stroke={c} strokeWidth="1.4" strokeDasharray="2 1.3" />}
      {s === "info" && <rect x="1.2" y="1.2" width="7.6" height="7.6" rx="1.4" fill="none" stroke={c} strokeWidth="1.5" />}
    </svg>
  );
}

/** Fills that differ without colour: solid (ok, information), diagonal (bad), dots (warn). */
function Patterns({ id }: { id: string }) {
  return (
    <defs>
      <pattern id={`${id}-bad`} width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <rect width="4" height="4" fill={TONE.bad} />
        <rect width="1.2" height="4" fill="#fff" fillOpacity="0.55" />
      </pattern>
      <pattern id={`${id}-warn`} width="4" height="4" patternUnits="userSpaceOnUse">
        <rect width="4" height="4" fill={TONE.warn} />
        <circle cx="2" cy="2" r="0.9" fill="#fff" fillOpacity="0.7" />
      </pattern>
      {/* A stretch where nothing arrived: pale, so it reads as a hole and not as a tall bar. */}
      <pattern id={`${id}-gap`} width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <rect width="5" height="5" fill="#fbe9e7" />
        <rect width="1" height="5" fill="#d98a83" />
      </pattern>
    </defs>
  );
}
const fillOf = (id: string, s: Tone) => (s === "bad" || s === "warn" ? `url(#${id}-${s})` : s === "unk" ? "#fff" : TONE[s]);

export function Key({ items }: { items: Array<{ name: string; s: Tone; kind?: "box" | "line" | "dash"; fill?: string }> }) {
  // Its own ids: a pattern is lost when the first element with its id isn't drawn (the measuring copy, in print).
  const id = `k${useId().replace(/\W/g, "")}`;
  return (
    <div className="rd-key">
      {items.map((i) => (
        <span key={i.name}>
          <svg width="14" height="9" aria-hidden>
            {i.kind === "line" || i.kind === "dash" ? (
              <line x1="0" x2="14" y1="4.5" y2="4.5" stroke={TONE[i.s]} strokeWidth="2" strokeDasharray={i.kind === "dash" ? "3 2" : undefined} />
            ) : (
              <>
                <Patterns id={`${id}${i.s}`} />
                <rect x="0.5" y="0.5" width="13" height="8" fill={i.fill ?? fillOf(`${id}${i.s}`, i.s)} stroke={TONE[i.s]} strokeDasharray={i.s === "unk" ? "2 1.4" : undefined} />
              </>
            )}
          </svg>
          {i.name}
        </span>
      ))}
    </div>
  );
}

const short = (v: number) => (v >= 1e9 ? `${+(v / 1e9).toFixed(1)}B` : v >= 1e6 ? `${+(v / 1e6).toFixed(1)}M` : v >= 1e4 ? `${+(v / 1e3).toFixed(1)}k` : v.toLocaleString("en-GB", { maximumFractionDigits: v < 10 ? 2 : 0 }));
const niceMax = (v: number) => {
  const p = 10 ** Math.floor(Math.log10(Math.max(v, 1e-9)));
  return ([1, 1.5, 2, 3, 4, 5, 7.5, 10].find((m) => m * p >= v) ?? 10) * p;
};
const L = 46; // room for the value axis

function Axes({ w, h, max, unit, children }: { w: number; h: number; max: number; unit?: string; children: ReactNode }) {
  return (
    <>
      {[0, 0.25, 0.5, 0.75, 1].map((f) => (
        <g key={f}>
          <line x1={L} x2={w} y1={h - f * h + 10} y2={h - f * h + 10} stroke={f ? INK.grid : INK.line} strokeWidth="1" />
          {f !== 0.25 && f !== 0.75 && <text x={L - 6} y={h - f * h + 13} textAnchor="end" fontSize="9" fill={INK.muted}>{short(max * f)}</text>}
        </g>
      ))}
      {unit && <text x={L + 4} y={8} fontSize="8.5" fill={INK.muted}>{unit}</text>}
      {children}
    </>
  );
}

export function Bars({ b, w, id }: { b: Extract<Block, { k: "bars" }>; w: number; id: string }) {
  const h = 132;
  const max = niceMax(Math.max(b.band?.high ?? 0, ...(b.lines ?? []).map((l) => l.v), ...b.points.map((p) => p.v ?? 0)) || 1);
  const step = (w - L) / Math.max(1, b.points.length);
  const bar = Math.max(1, Math.min(26, step * 0.78));
  const y = (v: number) => 10 + h - (v / max) * h;
  const tones = [...new Set(b.points.map((p) => (p.v === null ? "unk" : p.s)))];
  const legend = b.legend ?? tones.map((s) => ({ name: { ok: "Healthy", info: "Measured", warn: "Needs attention", bad: "Problem", unk: "Not measured (not zero)" }[s], s }));
  return (
    <figure className="rd-fig">
      <figcaption>{b.label}</figcaption>
      <svg width={w} height={h + 14} viewBox={`0 0 ${w} ${h + 14}`} role="img" aria-label={b.label}>
        <Patterns id={id} />
        <Axes w={w} h={h} max={max} unit={b.unit}>
          {b.band && <rect x={L} width={w - L} y={y(b.band.high)} height={Math.max(1, y(b.band.low) - y(b.band.high))} fill={TONE.ok} fillOpacity="0.08" stroke={TONE.ok} strokeDasharray="3 3" strokeOpacity="0.6" />}
          {b.points.map((p, i) => {
            const x = L + i * step + (step - bar) / 2;
            return p.v === null ? (
              <rect key={i} x={x} y={10 + h - 6} width={bar} height={6} fill="#fff" stroke={TONE.unk} strokeWidth="0.8" strokeDasharray="2 1.5" />
            ) : p.s === "bad" && p.v === 0 ? (
              // Nothing arrived: the gap itself is the evidence, so it is drawn, not left white.
              <rect key={i} x={L + i * step} y={10} width={step} height={h} fill={`url(#${id}-gap)`} />
            ) : (
              <rect key={i} x={x} y={y(p.v)} width={bar} height={Math.max(0.8, 10 + h - y(p.v))} fill={fillOf(id, p.s)} stroke={p.s === "unk" ? TONE.unk : undefined} strokeDasharray={p.s === "unk" ? "2 1.5" : undefined} />
            );
          })}
          {(b.lines ?? []).map((l) => (
            <g key={l.label}>
              <line x1={L} x2={w} y1={y(l.v)} y2={y(l.v)} stroke={TONE[l.s]} strokeWidth="1.2" strokeDasharray="5 3" />
              <text x={w - 2} y={y(l.v) - 3} textAnchor="end" fontSize="9" fill={TONE[l.s]} stroke="#fff" strokeWidth="2.5" paintOrder="stroke">{l.label}</text>
            </g>
          ))}
        </Axes>
      </svg>
      {b.axis && b.axis.length > 0 && <div className="rd-axis" style={{ marginLeft: L }}>{b.axis.map((a, i) => <span key={i}>{a}</span>)}</div>}
      <Key items={[...legend, ...(b.band ? [{ name: b.band.label, s: "ok" as Tone, kind: "dash" as const }] : [])]} />
    </figure>
  );
}

const DASH = ["", "6 3", "2 2", "8 3 2 3", "1 3"];
export function Lines({ b, w, timeZone }: { b: Extract<Block, { k: "lines" }>; w: number; timeZone: string }) {
  const h = 140;
  const all = b.series.flatMap((s) => s.pts);
  const t0 = Math.min(...all.map(([t]) => t));
  const t1 = Math.max(...all.map(([t]) => t));
  const max = niceMax(Math.max(...all.map(([, v]) => v ?? 0), ...(b.limits ?? []).map((l) => l.v)) || 1);
  const x = (t: number) => (t1 === t0 ? (L + w) / 2 : L + ((t - t0) / (t1 - t0)) * (w - L));
  const y = (v: number) => 10 + h - (v / max) * h;
  const at = (t: number) => new Intl.DateTimeFormat("en-GB", { timeZone, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(t);
  const tones = new Map<string, number>();
  return (
    <figure className="rd-fig">
      <figcaption>{b.label}</figcaption>
      <svg width={w} height={h + 14} viewBox={`0 0 ${w} ${h + 14}`} role="img" aria-label={b.label}>
        <Axes w={w} h={h} max={max} unit={b.unit}>
          {(b.limits ?? []).map((l) => (
            <g key={l.label}>
              <line x1={L} x2={w} y1={y(l.v)} y2={y(l.v)} stroke={TONE[l.s]} strokeWidth="1.2" strokeDasharray="5 3" />
              <text x={w - 2} y={y(l.v) - 3} textAnchor="end" fontSize="9" fill={TONE[l.s]} stroke="#fff" strokeWidth="2.5" paintOrder="stroke">{l.label}</text>
            </g>
          ))}
          {b.series.map((s, i) => {
            let d = "";
            let pen = false;
            const alone: Array<[number, number]> = [];
            s.pts.forEach(([t, v], j) => {
              if (v === null) {
                pen = false;
                return;
              }
              // One measurement between two gaps has no line to either side: a dot, or it would vanish.
              if (!pen && (s.pts[j + 1]?.[1] ?? null) === null) alone.push([t, v]);
              d += `${pen ? "L" : "M"}${x(t).toFixed(1)},${y(v).toFixed(1)}`;
              pen = true;
            });
            return (
              <g key={s.name}>
                <path d={d} fill="none" stroke={TONE[s.s]} strokeWidth="1.5" strokeDasharray={s.dash ? "4 3" : DASH[i % DASH.length]} strokeLinejoin="round" />
                {alone.map(([t, v]) => <circle key={t} cx={x(t)} cy={y(v)} r="1.8" fill={TONE[s.s]} />)}
              </g>
            );
          })}
          {b.marker && b.marker.t >= t0 && b.marker.t <= t1 && (
            <g>
              <line x1={x(b.marker.t)} x2={x(b.marker.t)} y1="10" y2={h + 10} stroke={TONE.bad} strokeWidth="1.2" />
              <text x={x(b.marker.t) + (x(b.marker.t) > w * 0.7 ? -4 : 4)} y={19} textAnchor={x(b.marker.t) > w * 0.7 ? "end" : "start"} fontSize="9" fill={TONE.bad} stroke="#fff" strokeWidth="2.5" paintOrder="stroke">{b.marker.label} · {at(b.marker.t)}</text>
            </g>
          )}
        </Axes>
      </svg>
      <div className="rd-axis" style={{ marginLeft: L }}>{[0, 0.5, 1].map((f) => <span key={f}>{at(t0 + (t1 - t0) * f)}</span>)}</div>
      <div className="rd-key">
        {b.series.map((s, i) => {
          tones.set(s.s, (tones.get(s.s) ?? 0) + 1);
          return (
            <span key={s.name}>
              <svg width="22" height="9" aria-hidden><line x1="0" x2="22" y1="4.5" y2="4.5" stroke={TONE[s.s]} strokeWidth="2" strokeDasharray={s.dash ? "4 3" : DASH[i % DASH.length]} /></svg>
              {s.name}
            </span>
          );
        })}
      </div>
    </figure>
  );
}

// Hours that went well are pale: the eye, and a greyscale print, go to the others.
const CALM = "#a9d2bd";
/** States over time, one lane per check: the pattern and the key tell them apart without colour. */
export function Lanes({ b, w, id, timeZone }: { b: Extract<Block, { k: "lanes" }>; w: number; id: string; timeZone: string }) {
  const label = 190;
  const cw = (w - label) / Math.max(1, b.times.length);
  const at = (iso: string) => new Intl.DateTimeFormat("en-GB", { timeZone, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
  const used = [...new Set(b.rows.flatMap((r) => r.cells.filter((c): c is Tone => !!c)))];
  const n = b.times.length;
  return (
    <figure className="rd-fig">
      <figcaption>{b.label}</figcaption>
      <svg width={w} height={b.rows.length * 18 + 2} role="img" aria-label={b.label}>
        <Patterns id={id} />
        {b.rows.map((r, y) => (
          <g key={y}>
            <text x="0" y={y * 18 + 12} fontSize="10" fill={INK.text}>{r.label.length > 34 ? `${r.label.slice(0, 33)}…` : r.label}</text>
            {r.cells.map((c, i) => (
              <rect key={i} x={label + i * cw + 0.4} y={y * 18 + 2} width={Math.max(0.8, cw - 0.8)} height="13" fill={c ? (c === "ok" ? CALM : fillOf(id, c)) : "#eef0f4"} stroke={c === "unk" ? TONE.unk : "none"} strokeWidth="0.7" strokeDasharray="2 1.4" />
            ))}
          </g>
        ))}
      </svg>
      {n > 1 && <div className="rd-axis" style={{ marginLeft: label }}>{[0, Math.floor(n / 2), n - 1].map((i) => <span key={i}>{at(b.times[i]!)}</span>)}</div>}
      <Key items={[...(b.legend ?? []).filter((l) => used.includes(l.s)).map((l) => (l.s === "ok" ? { ...l, fill: CALM } : l)), ...(b.rows.some((r) => r.cells.includes(null)) ? [{ name: b.na ?? "No check result", s: "unk" as const, fill: "#eef0f4" }] : [])]} />
    </figure>
  );
}

export function Share({ b, w, id }: { b: Extract<Block, { k: "share" }>; w: number; id: string }) {
  const total = b.items.reduce((n, p) => n + p.value, 0);
  let x = 0;
  return (
    <figure className="rd-fig">
      <figcaption>{b.label}</figcaption>
      <svg width={w} height="16" role="img" aria-label={b.label}>
        <Patterns id={id} />
        <rect x="0.5" y="0.5" width={w - 1} height="15" fill="#fff" stroke={INK.line} />
        {total > 0 && b.items.map((p) => {
          const pw = (p.value / total) * (w - 1);
          const at = x;
          x += pw;
          return p.value > 0 ? <rect key={p.name} x={at + 0.5} y="0.5" width={pw} height="15" fill={fillOf(id, p.s)} stroke={p.s === "unk" ? TONE.unk : "#fff"} strokeDasharray={p.s === "unk" ? "2 1.5" : undefined} /> : null;
        })}
      </svg>
      <Key items={b.items.map((p) => ({ name: `${p.name} · ${p.text ?? p.value.toLocaleString("en-GB")}`, s: p.s }))} />
    </figure>
  );
}

/** One matrix cell: the state's letter or sign in its own box, outlined when it isn't a judged result. */
export function MatrixMark({ mark, s, soft }: { mark: string; s: Tone; soft?: boolean }) {
  const c = TONE[s];
  const sign = { "✓": "M3.6 8.4 6.8 11.4 12.4 5", "✕": "M4.6 4.6 11.4 11.4M11.4 4.6 4.6 11.4" }[mark];
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden>
      {s === "unk" && !soft ? <rect x="0.8" y="0.8" width="14.4" height="14.4" rx="2" fill="#e6e9ef" stroke={c} strokeDasharray="2.5 1.6" /> : <rect x="0.8" y="0.8" width="14.4" height="14.4" rx="2" fill={soft ? "#fff" : c} stroke={c} strokeWidth={soft ? 1 : 1.2} strokeDasharray={soft && s === "info" ? "2.5 1.6" : undefined} />}
      {sign ? <path d={sign} fill="none" stroke={soft ? c : "#fff"} strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" /> : mark ? <text x="8" y="11.6" textAnchor="middle" fontSize="10" fontWeight="700" fill={soft || s === "unk" ? INK.text : "#fff"}>{mark}</text> : null}
    </svg>
  );
}
