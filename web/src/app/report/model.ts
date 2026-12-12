import { cell as csvCell } from "../export";
import type { Tone } from "../status";

// A report document (final improvements part 6): text, figures, tables and chart data, never page markup. The preview,
// the printed pages, the CSV, the stored copy and the server's cleaning (server/src/assurance/report-clean.ts) all use
// this one shape, so what is printed is what was recorded.

export type Cell = string | { t: string; s?: Tone; sub?: string; mono?: boolean };
export interface Stat { label: string; value: string; note?: string; s?: Tone }
export interface MatrixRowData { label: string; sub?: string; group?: string; cells: Array<string | null> }
export type Block = { internal?: boolean } & (
  | { k: "text"; text: string; s?: Tone }
  | { k: "stats"; items: Stat[] }
  | { k: "facts"; items: Array<{ label: string; value: Cell }> }
  | { k: "table"; head: string[]; rows: Cell[][]; note?: string }
  | { k: "list"; items: Cell[] }
  | { k: "matrix"; rowHead: string; cols: string[]; rows: MatrixRowData[]; states: Record<string, { word: string; means: string; mark: string; s: Tone; soft?: boolean }>; na: string }
  | { k: "bars"; label: string; unit?: string; points: Array<{ l: string; v: number | null; s: Tone }>; lines?: Array<{ v: number; label: string; s: Tone }>; band?: { low: number; high: number; label: string }; axis?: string[]; legend?: Array<{ name: string; s: Tone }> }
  | { k: "lines"; label: string; unit: string; series: Array<{ name: string; s: Tone; dash?: boolean; pts: Array<[number, number | null]> }>; limits?: Array<{ v: number; label: string; s: Tone }>; marker?: { t: number; label: string } }
  | { k: "lanes"; label: string; times: string[]; rows: Array<{ label: string; cells: Array<Tone | null> }>; legend?: Array<{ name: string; s: Tone }>; /** What an empty cell means. */ na?: string }
  | { k: "share"; label: string; items: Array<{ name: string; value: number; s: Tone; text?: string }> }
  | { k: "finding"; status: "confirmed" | "suspected" | "unknown"; text: string; basis?: string }
  | { k: "image"; alt: string; src: string; w: number; h: number }
  | { k: "code"; text: string }
);
export interface Section { title: string; level?: 1 | 2; note?: string; internal?: boolean; blocks: Block[] }
export interface ReportDoc {
  title: string;
  /** What kind of document: "Delivery proof", "Problem report", "Telemetry matrix". */
  kind: string;
  customer?: string | null;
  resource?: string | null;
  period?: string | null;
  timeZone: string;
  filters: string[];
  summary?: { text: string; s?: Tone; sub?: string } | null;
  sections: Section[];
  /** Verification lines: a fingerprint, a signature, a recovery proof. */
  proof?: string[];
  audience?: "internal" | "customer";
  generatedAt?: string;
  generatedBy?: string | null;
  page?: string | null;
}

const WORSE: Tone[] = ["info", "ok", "unk", "warn", "bad"];
/** Several states in one row: the worst one speaks for it. A good first word must never hide a failure beside it. */
export const worstOf = (tones: Array<Tone | undefined>): Tone | undefined => tones.reduce<Tone | undefined>((a, b) => (b && (!a || WORSE.indexOf(b) > WORSE.indexOf(a)) ? b : a), undefined);

export const cellText = (c: Cell) => (typeof c === "string" ? c : c.sub ? `${c.t} (${c.sub})` : c.t);
const clean = (s: string) => s.replace(/\s+/g, " ").trim();

/**
 * The words of a link or button that only leads somewhere ("Details →", "Open the report", "Show all 52"). Exact interface
 * phrases only: a problem called "Open SSH port to the internet" is evidence and must stay.
 */
export const isWay = (text: string) => {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length < 44 && (/[→›]$/.test(t) || /^(details|open|why\?|show|hide|more|less|change|edit|manage|set up)$/i.test(t) || /^(open (it|in|the|this|its)|show (all|fewer|more|the (top|first|eight)|ten)|see all|change how)\b/i.test(t));
};
/** One line of text. "click to list only these" means nothing on paper; a separator with nothing beside it goes too. */
export const squash = (s: string) => s.replace(/\s*[·,]?\s*\b(click|select) to (list|clear|edit|sort|reverse)\b[^·.]*/gi, "").replace(/\s+/g, " ").replace(/(\s·)+(?=\s·\s|$)/g, "").replace(/^\s*·\s/, "").trim();

/** Drop what a document doesn't need: empty blocks, a sub-heading with nothing under it, the same line twice in a row. */
export function tidy(sections: Section[]): Section[] {
  const full = sections
    .map((s) => ({ ...s, title: clean(s.title), blocks: s.blocks.filter(hasContent).filter((b, i, l) => i === 0 || b.k !== "text" || JSON.stringify(b) !== JSON.stringify(l[i - 1])) }));
  return full.filter((s, i) => {
    if (s.blocks.length) return true;
    // A heading stays when its own sub-sections follow it.
    for (const n of full.slice(i + 1)) {
      if ((n.level ?? 1) <= (s.level ?? 1)) return false;
      if (n.blocks.length) return true;
    }
    return false;
  });
}
function hasContent(b: Block): boolean {
  if (b.k === "text" || b.k === "code" || b.k === "finding") return !!b.text.trim();
  if (b.k === "bars") return b.points.length > 0;
  if (b.k === "lines") return b.series.some((s) => s.pts.some(([, v]) => v !== null));
  if (b.k === "table" || b.k === "matrix" || b.k === "lanes") return b.rows.length > 0;
  if (b.k === "image") return !!b.src;
  return b.items.length > 0;
}

/** Wide content decides the paper: more than 7 table columns or 19 matrix columns, or a very wide diagram. */
export const isWide = (doc: ReportDoc) =>
  doc.sections.some((s) => s.blocks.some((b) => (b.k === "table" && b.head.length > 7) || (b.k === "matrix" && b.cols.length > 19) || (b.k === "image" && b.w > 900 && b.w / b.h > 1.5)));

/** Columns that don't fit go to further parts; the first column (what the row is) repeats in each. */
export function splitColumns(count: number, perPart: number): number[][] {
  if (count <= perPart) return [Array.from({ length: count }, (_, i) => i)];
  const rest = Array.from({ length: count - 1 }, (_, i) => i + 1);
  const size = perPart - 1;
  const parts = Math.ceil(rest.length / size);
  // Even parts: 14 columns read better as 7 + 7 than 11 + 3.
  const each = Math.ceil(rest.length / parts);
  return Array.from({ length: parts }, (_, p) => [0, ...rest.slice(p * each, (p + 1) * each)]);
}

// ---- Pages ------------------------------------------------------------------------------------------------------

/** A measured piece of the document: its repeated head, its rows, and whatever else its box takes (spacing, notes). */
export interface Piece { head: number; rows: number[]; rest: number; /** After the last row only: a legend, a note. */ tail?: number; keepWithNext?: boolean; /** A picture may shrink to this height rather than leave half a page empty. */ min?: number }
/** Rows `from`..`to` (not included) of piece `i` on a page. A piece without rows is whole: from = to = 0. */
export interface Fragment { i: number; from: number; to: number; more: boolean; /** The height a shrunk picture gets. */ fit?: number }

/**
 * Put measured pieces on pages of `height` (the first page has less: the letterhead). Rows never split, a head repeats
 * on every page its rows reach, a heading never stays alone at the foot of a page, and no page is left blank.
 */
export function paginate(pieces: Piece[], height: number, first: number): Fragment[][] {
  const pages: Fragment[][] = [[]];
  let left = first;
  const next = () => {
    pages.push([]);
    left = height;
  };
  const page = () => pages[pages.length - 1]!;
  // The least a piece needs to start on a page: all of it when whole, its head and two rows when it has rows.
  const least = (p: Piece): number => p.min ? Math.min(p.min, p.rest) : p.rest + p.head + (p.rows.length ? p.rows.slice(0, 2).reduce((a, b) => a + b, 0) : (p.tail ?? 0));
  for (let i = 0; i < pieces.length; i++) {
    const p = pieces[i]!;
    let need = least(p);
    if (p.keepWithNext) for (let j = i + 1; j < pieces.length; j++) {
      need += least(pieces[j]!);
      if (!pieces[j]!.keepWithNext) break;
    }
    // A first page with only its letterhead is a page too: a heading moves on from it with what it heads.
    if (need > left && (page().length || pages.length === 1) && left < height) next();
    if (!p.rows.length) {
      const fit = p.min && p.rest > left ? left : undefined;
      page().push({ i, from: 0, to: 0, more: false, ...(fit ? { fit } : {}) });
      left -= fit ?? p.rest + p.head + (p.tail ?? 0);
      continue;
    }
    let from = 0;
    while (from < p.rows.length) {
      let room = left - p.rest - p.head;
      let to = from;
      while (to < p.rows.length && p.rows[to]! <= room) room -= p.rows[to++]!;
      // A row taller than a page still goes on one (clipping it would lose evidence; the page grows in the preview).
      if (to === from && (left >= height || !page().length)) to = from + 1;
      if (to === from) {
        next();
        continue;
      }
      // The legend needs its place under the last row: without it, the last row moves on with it.
      if (to === p.rows.length && (p.tail ?? 0) > room && to - from > 1) to--;
      page().push({ i, from, to, more: to < p.rows.length });
      left = room - (to === p.rows.length ? (p.tail ?? 0) : 0);
      from = to;
      if (from < p.rows.length) next();
    }
  }
  return pages.filter((x, i) => i === 0 || x.length);
}

// ---- CSV --------------------------------------------------------------------------------------------------------

/** Every table, figure and chart of the document as CSV rows, under the same header lines as every OpsX CSV. */
export function docCsv(doc: ReportDoc, ref: string | null): string {
  const out: string[] = [
    `# ${doc.title}`,
    `# Customer: ${doc.customer ?? "All customers"}${doc.resource ? ` | Resource: ${doc.resource}` : ""}`,
    `# Period: ${doc.period ?? "as measured"} | Times: ${doc.timeZone}`,
    `# Filters: ${doc.filters.join("; ") || "none"}`,
    `# Report: ${ref ?? "draft"} | Generated: ${doc.generatedAt ?? new Date().toISOString()} (UTC)`,
  ].map((l) => l.replace(/[\r\n]+/g, " "));
  const row = (...v: unknown[]) => out.push(v.map(csvCell).join(","));
  for (const s of doc.sections)
    for (const b of s.blocks) {
      if (["text", "code", "image"].includes(b.k)) continue;
      out.push("", `# ${s.title}`.replace(/[\r\n]+/g, " "));
      if (b.k === "table") {
        row(...b.head);
        b.rows.forEach((r) => row(...r.map(cellText)));
      } else if (b.k === "matrix") {
        row(b.rowHead, ...b.cols);
        b.rows.forEach((r) => row(r.label, ...r.cells.map((c) => (c ? (b.states[c]?.word ?? c) : b.na))));
      } else if (b.k === "stats") {
        row("Measure", "Value", "Note");
        b.items.forEach((x) => row(x.label, x.value, x.note ?? ""));
      } else if (b.k === "facts") b.items.forEach((x) => row(x.label, cellText(x.value)));
      else if (b.k === "list") b.items.forEach((x) => row(...(typeof x === "string" ? [x] : [x.t, x.sub ?? ""])));
      else if (b.k === "finding") row(FINDING[b.status], b.text, b.basis ?? "");
      else if (b.k === "bars") {
        row("Period", b.unit ? `Value (${b.unit})` : "Value");
        b.points.forEach((p) => row(p.l, p.v ?? "not measured"));
      } else if (b.k === "lines") {
        row("Time (UTC)", "Series", `Value (${b.unit})`);
        b.series.forEach((x) => x.pts.forEach(([t, v]) => row(new Date(t).toISOString(), x.name, v ?? "not measured")));
      } else if (b.k === "lanes") {
        row("Time (UTC)", ...b.rows.map((r) => r.label));
        b.times.forEach((t, i) => row(t, ...b.rows.map((r) => (r.cells[i] ? (b.legend?.find((l) => l.s === r.cells[i])?.name ?? r.cells[i]) : "no check result"))));
      } else if (b.k === "share") b.items.forEach((x) => row(x.name, x.text ?? x.value));
    }
  return out.join("\r\n");
}

export const FINDING = { confirmed: "Confirmed", suspected: "Suspected, not confirmed", unknown: "Not available" } as const;
