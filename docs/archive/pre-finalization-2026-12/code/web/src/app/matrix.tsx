import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Maximize2, Minimize2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { Tone } from "./status";
import { useBlock } from "./report/source";

// One matrix for every "rows × columns of states" view (final improvements part 2): the telemetry host × log type
// matrix, AWS coverage by Region × collector. Readable on purpose:
// - column names are angled 55°, full name on hover, never written vertically;
// - the header row and the first column stay in view while you scroll, inside a bounded box;
// - a row is one line of name plus one line of context, at a fixed height; long names truncate with the full name on
//   hover and in the inspector;
// - each state has a mark and a colour, and "not applicable" is a faint dot, never an empty hole that reads as missing;
// - groups (by operating system, by state…) get a header row each;
// - full screen for large matrices (Escape closes it).

export interface MatrixState {
  /** The state's words, used in titles, aria-labels and the legend. */
  word: string;
  /** One sentence: what this state means. */
  means: string;
  /** Square classes (background / border). */
  cls: string;
  mark?: ReactNode;
}
/** A state's look on paper, from its classes: which tone, and whether it is a judged result (filled) or not. */
const inkOf = (st: MatrixState): { s: Tone; soft: boolean } => {
  const m = /status-(ok|warn|bad|unknown|info)/.exec(st.cls);
  return { s: m ? (m[1] === "unknown" ? "unk" : (m[1] as Tone)) : "unk", soft: /bg-transparent|bg-muted/.test(st.cls) };
};

export interface MatrixRow {
  key: string;
  label: string;
  sub?: ReactNode;
  to?: string;
  /** Rows with a problem get a faint tint and a mark in the name column. */
  problem?: boolean;
  group?: string;
}
export interface MatrixCol {
  key: string;
  label: string;
}

export function StateMatrix({
  rows,
  cols,
  cellAt,
  states,
  rowHead,
  sel,
  onCell,
  onCol,
  onRow,
  label,
  notApplicable = "doesn't apply",
  toolbar,
}: {
  rows: MatrixRow[];
  cols: MatrixCol[];
  /** The state key of a cell, or null when it doesn't apply (the host doesn't send that log type). */
  cellAt: (row: string, col: string) => string | null;
  states: Record<string, MatrixState>;
  rowHead: string;
  sel?: { row?: string | null; col?: string | null };
  onCell?: (row: string, col: string) => void;
  onCol?: (col: string) => void;
  onRow?: (row: string) => void;
  label: string;
  notApplicable?: string;
  /** Controls drawn above the matrix inside its box (they stay with it in full screen). */
  toolbar?: ReactNode;
}) {
  const [full, setFull] = useState(false);
  useEffect(() => {
    if (!full) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setFull(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [full]);
  const data = useBlock((el) => {
    const subs = [...el.querySelectorAll("[data-sub]")].map((x) => x.textContent ?? "");
    const has = rows.map((r) => !!r.sub);
    return {
      k: "matrix",
      rowHead,
      cols: cols.map((c) => c.label),
      rows: rows.map((r, i) => ({ label: r.label, ...(has[i] ? { sub: subs[has.slice(0, i).filter(Boolean).length] } : {}), ...(r.group !== undefined ? { group: r.group } : {}), cells: cols.map((c) => cellAt(r.key, c.key)) })),
      states: Object.fromEntries(Object.entries(states).map(([k, st]) => [k, { word: st.word, means: st.means, mark: typeof st.mark === "string" ? st.mark : "", ...inkOf(st) }])),
      na: notApplicable,
    };
  });
  let lastGroup: string | undefined;
  const longest = Math.min(26, Math.max(8, ...cols.map((c) => c.label.length)));
  // Header height follows the longest (clipped) column name at 55°: about 0.82 × its width plus the base.
  const headH = Math.round(longest * 6.6 * 0.82 + 22);
  return (
    <div ref={data} className={cn("flex min-w-0 flex-col gap-2", full && "fixed inset-0 z-50 bg-background p-4 sm:p-6")} role={full ? "dialog" : undefined} aria-modal={full || undefined} aria-label={full ? label : undefined}>
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">{toolbar}</div>
        <Button size="sm" variant="ghost" onClick={() => setFull(!full)} aria-pressed={full} className="no-print">
          {full ? <Minimize2 /> : <Maximize2 />} {full ? "Exit full screen" : "Full screen"}
        </Button>
      </div>
      <div className={cn("ox-matrix isolate overflow-auto rounded-xl border bg-card", full ? "min-h-0 flex-1" : "max-h-[68vh]")}>
        <table className="border-separate border-spacing-0 text-xs" aria-label={label}>
          <thead>
            <tr>
              <th scope="col" style={{ height: headH, zIndex: 40 + cols.length }} className="sticky top-0 left-0 w-64 min-w-64 border-r border-b bg-card px-3 pb-2 text-left align-bottom text-[11px] font-medium text-muted-foreground">
                {rowHead}
              </th>
              {cols.map((c, i) => (
                // Earlier columns stack above later ones: an angled name runs up and to the right over its neighbours.
                <th key={c.key} scope="col" style={{ height: headH, width: 36, minWidth: 36, maxWidth: 36, zIndex: 20 + cols.length - i }} className={cn("sticky top-0 border-b bg-card p-0 align-bottom", sel?.col === c.key && "bg-primary/10")}>
                  {/* Absolutely placed, so the angled name never widens its column. */}
                  <button
                    type="button"
                    title={`${c.label}: show it across every row`}
                    onClick={() => onCol?.(c.key)}
                    className={cn(
                      "ox-matrix-col absolute bottom-2 left-1/2 block origin-bottom-left -rotate-[55deg] truncate text-left font-normal whitespace-nowrap text-muted-foreground hover:text-foreground focus-visible:text-foreground focus-visible:outline-none",
                      sel?.col === c.key && "font-medium text-primary",
                    )}
                    style={{ width: longest * 6.6 }}
                  >
                    {c.label}
                  </button>
                </th>
              ))}
              {/* Room for the last angled names. */}
              <th aria-hidden className="sticky top-0 z-20 border-b bg-card" style={{ minWidth: Math.round(longest * 4.4) }} />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const head =
                r.group !== undefined && r.group !== lastGroup ? (
                  <tr key={`g:${r.group}`}>
                    <th colSpan={cols.length + 2} scope="colgroup" className="sticky left-0 z-10 border-b bg-muted/60 px-3 py-1.5 text-left text-[11px] font-medium text-muted-foreground">
                      {r.group}
                    </th>
                  </tr>
                ) : null;
              lastGroup = r.group;
              return [
                head,
                <tr key={r.key} className={cn("group/row h-10", sel?.row === r.key && "[&>td]:bg-primary/5")}>
                  <th scope="row" className={cn("sticky left-0 z-10 w-64 max-w-64 min-w-64 border-r border-b bg-card px-3 text-left font-normal", r.problem && "shadow-[inset_2px_0_0_var(--color-status-bad)]")}>
                    <span className="flex min-w-0 flex-col">
                      {r.to ? (
                        <Link to={r.to} className="truncate text-[13px] text-foreground hover:underline" title={r.label}>{r.label}</Link>
                      ) : onRow ? (
                        <button type="button" onClick={() => onRow(r.key)} className="truncate text-left text-[13px] text-foreground hover:underline" title={r.label}>{r.label}</button>
                      ) : (
                        <span className="truncate text-[13px] text-foreground" title={r.label}>{r.label}</span>
                      )}
                      {r.sub && <span data-sub className="truncate text-[11px] text-muted-foreground">{r.sub}</span>}
                    </span>
                  </th>
                  {cols.map((c) => {
                    const k = cellAt(r.key, c.key);
                    const st = k ? states[k] : null;
                    const on = sel?.row === r.key && sel?.col === c.key;
                    return (
                      <td key={c.key} className={cn("border-b p-0 text-center", sel?.col === c.key && "bg-primary/5")}>
                        {st ? (
                          <button
                            type="button"
                            onClick={() => onCell?.(r.key, c.key)}
                            title={`${r.label} · ${c.label}: ${st.word}`}
                            aria-label={`${r.label}, ${c.label}: ${st.word}`}
                            aria-pressed={on}
                            className={cn(
                              "mx-auto grid size-[22px] place-items-center rounded-[5px] text-[11px] leading-none font-semibold transition-transform duration-(--dur-1) hover:scale-110 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                              st.cls,
                              on && "ring-2 ring-primary ring-offset-1 ring-offset-card",
                            )}
                          >
                            {st.mark}
                          </button>
                        ) : (
                          <span className="mx-auto block size-1 rounded-full bg-muted-foreground/25" title={`${r.label} · ${c.label}: ${notApplicable}`} aria-label={`${r.label}, ${c.label}: ${notApplicable}`} />
                        )}
                      </td>
                    );
                  })}
                  <td className="border-b" />
                </tr>,
              ];
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** The legend under a matrix: every state with its mark, plus "doesn't apply". Hover a state for what it means. */
export function MatrixLegend({ states, order, notApplicable = "Doesn't apply", extra }: { states: Record<string, MatrixState>; order: string[]; notApplicable?: string; extra?: ReactNode }) {
  return (
    <ul data-no-report aria-label="What each square means" className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-muted-foreground">
      {order.map((k) => (
        <li key={k} className="inline-flex items-center gap-1.5" title={states[k]!.means}>
          <span aria-hidden className={cn("grid size-4 place-items-center rounded-[4px] text-[9px] font-semibold", states[k]!.cls)}>{states[k]!.mark}</span>
          {states[k]!.word}
        </li>
      ))}
      {extra}
      <li className="inline-flex items-center gap-1.5">
        <span aria-hidden className="grid size-4 place-items-center"><span className="size-1 rounded-full bg-muted-foreground/40" /></span>
        {notApplicable}
      </li>
    </ul>
  );
}

/** A PNG of a matrix, drawn on a canvas (no screenshot library): title, meta, angled column names, squares, legend. */
export function drawMatrix({
  title,
  meta,
  rows,
  cols,
  cellAt,
  colors,
  words,
}: {
  title: string;
  meta: string;
  rows: Array<{ label: string; key: string }>;
  cols: Array<{ label: string; key: string }>;
  cellAt: (row: string, col: string) => string | null;
  colors: Record<string, string>;
  words: Record<string, string>;
}): HTMLCanvasElement {
  const cs = 18;
  const gap = 4;
  const left = 260;
  const head = 150;
  const top = 64;
  const w = left + cols.length * (cs + gap) + 140;
  const legendH = 24 + Math.ceil(Object.keys(words).length / 4) * 18;
  const h = top + head + rows.length * (cs + gap) + legendH + 24;
  const c = document.createElement("canvas");
  const dpr = 2;
  c.width = w * dpr;
  c.height = h * dpr;
  const g = c.getContext("2d")!;
  g.scale(dpr, dpr);
  g.fillStyle = "#ffffff";
  g.fillRect(0, 0, w, h);
  g.fillStyle = "#111827";
  g.font = "600 15px system-ui, sans-serif";
  g.fillText(title, 16, 26);
  g.font = "11px system-ui, sans-serif";
  g.fillStyle = "#4b5563";
  g.fillText(meta, 16, 46);
  const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
  cols.forEach((col, i) => {
    g.save();
    g.translate(left + i * (cs + gap) + cs / 2, top + head - 6);
    g.rotate(-0.7);
    g.fillStyle = "#374151";
    g.fillText(clip(col.label, 28), 0, 0);
    g.restore();
  });
  rows.forEach((r, j) => {
    const y = top + head + j * (cs + gap);
    g.fillStyle = "#111827";
    g.fillText(clip(r.label, 40), 16, y + cs - 5);
    cols.forEach((col, i) => {
      const x = left + i * (cs + gap);
      const k = cellAt(r.key, col.key);
      if (!k) {
        g.fillStyle = "#d1d5db";
        g.beginPath();
        g.arc(x + cs / 2, y + cs / 2, 1.5, 0, Math.PI * 2);
        g.fill();
        return;
      }
      g.fillStyle = colors[k] ?? "#9ca3af";
      g.fillRect(x, y, cs, cs);
    });
  });
  let lx = 16;
  let ly = top + head + rows.length * (cs + gap) + 20;
  Object.entries(words).forEach(([k, word], i) => {
    if (i && i % 4 === 0) {
      lx = 16;
      ly += 18;
    }
    g.fillStyle = colors[k] ?? "#9ca3af";
    g.fillRect(lx, ly - 10, 12, 12);
    g.fillStyle = "#374151";
    g.fillText(word, lx + 18, ly);
    lx += 200;
  });
  return c;
}
