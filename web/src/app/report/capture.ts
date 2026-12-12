import type { Tone } from "../status";
import { STATE_WORD } from "./figures";
import { tidy, worstOf, type Block, type Cell, type ReportDoc, type Section, type Stat } from "./model";
import { asDataUrl, inLight, toPng, toSvg } from "./snapshot";
import { blockOf, pageFacts, ROWS_MAX, withAllTabs, withWholeTables, type ReportFacts } from "./source";

// Read a page into a report document: its answer, its sections, figures, tables, lists and facts as text, its charts and
// matrices as their data (source.ts), and only diagrams as pictures. Controls, navigation and buttons are never read;
// what they are set to becomes "Applied filters". Because it reads what the engineer is looking at, a report can't show
// more than that account was given.

const CONTROL =
  '[data-slot="sheet-title"], [role="separator"], button[data-slot="button"], a[data-slot="button"], .btn, nav, [role="tablist"], [role="menu"], [role="tooltip"], input, select, textarea, form, datalist, label:has(input, select), script, style, .sr-only, [data-no-report], .no-print, [hidden], [aria-busy="true"], .ox-print-head, legend, [role="group"]:has(> [aria-pressed])';
const STRUCTURE = 'table, ul, ol, dl, h1, h2, h3, h4, pre, details, figure, [data-slot="card"], [data-slot="card-title"], [data-slot="card-description"], [data-r], [data-figure], canvas';

// "Details →", "Why? →": a way to another page, not evidence.
const more = (el: Element) => el.tagName === "BUTTON" && el.hasAttribute("aria-expanded") && !el.hasAttribute("aria-haspopup") && (el.textContent ?? "").trim().length < 26 && !el.querySelector("div, p, [data-badge]");
const goes = (el: Element) => {
  if (el.tagName !== "A" && el.tagName !== "BUTTON") return false;
  const t = (el.textContent ?? "").trim();
  return more(el) || (t.length < 44 && (/[→›]$/.test(t) || /^(details|open|why\?|see all|show|hide|more|less|change|edit|manage|set up)(\s|$)/i.test(t)));
};
// "click to list only these" means nothing on paper; a separator with nothing on one side goes too.
const squash = (s: string) => s.replace(/\s*[·,]?\s*\b(click|select a row|select one) (to|for) [^·.]*/gi, "").replace(/\s+/g, " ").replace(/(\s·)+(?=\s·\s|$)/g, "").replace(/^\s*·\s/, "").trim();
const cls = (el: Element) => el.getAttribute("class") ?? "";
const shown = (el: Element) => {
  const s = getComputedStyle(el);
  return s.display !== "none" && s.visibility !== "hidden";
};

const PIP: Record<string, Tone> = { broken: "bad", degraded: "warn", unknown: "unk", healthy: "ok", recovering: "ok" };
const WORD: Record<string, Tone> = { ok: "ok", warn: "warn", bad: "bad", unknown: "unk", unk: "unk", info: "info", healthy: "ok", degraded: "warn", broken: "bad" };
function ownTone(el: Element): Tone | undefined {
  const pip = el.getAttribute("data-s");
  if (pip && cls(el).includes("ox-pip")) return PIP[pip];
  const m = /(?:^|\s)(?:text-status-|tone-|badge-|st-)(ok|warn|bad|unknown|unk|info|healthy|degraded|broken)\b/.exec(cls(el));
  return m ? WORD[m[1]!] : undefined;
}
/** The state an element shows: its own, or the worst of the states inside it. */
export const toneIn = (el: Element): Tone | undefined =>
  ownTone(el) ?? worstOf([...el.querySelectorAll('.ox-pip, [class*="text-status-"], [class*="tone-"], [class*="badge-"]')].map(ownTone));

/** The pieces of text inside an element, one per visual block ("name", "host · index"), in reading order. */
export function chunks(el: Element): string[] {
  const out: string[] = [];
  let cur = "";
  const cut = () => {
    if (squash(cur)) out.push(squash(cur));
    cur = "";
  };
  const go = (n: Node) => {
    if (n.nodeType === Node.TEXT_NODE) {
      cur += n.textContent ?? "";
      return;
    }
    if (!(n instanceof Element) || n.matches(CONTROL) || goes(n) || n instanceof SVGElement || n.getAttribute("aria-hidden") === "true") return;
    const full = n.getAttribute("data-full");
    if (full) {
      cur += full;
      return;
    }
    const d = getComputedStyle(n).display;
    if (d === "none") return;
    const block = d !== "inline" && d !== "contents";
    if (block) cut();
    if (n.getAttribute("role") === "img" && !n.textContent?.trim()) cur += ` ${n.getAttribute("aria-label") ?? ""} `;
    n.childNodes.forEach(go);
    if (block) cut();
  };
  el.childNodes.forEach(go);
  cut();
  return out.map((s) => s.replace(/^• /, "")).filter((s) => s && s !== "·" && s !== "|" && s !== "•");
}
const line = (el: Element) => chunks(el).join(" · ");

export function cellOf(el: Element): Cell {
  const all = chunks(el);
  // "7" over "AWS conditions" is one reading: "7 AWS conditions".
  const [t = "", ...rest] = /^[\d.,]+%?$/.test(all[0] ?? "") && all[1] ? [`${all[0]} ${all[1]}`, ...all.slice(2)] : all;
  const s = toneIn(el);
  const badge = rest.length ? el.querySelector("[data-badge]")?.textContent?.trim() : undefined;
  if (badge && badge === t) return { t: rest[0]!, sub: [badge, ...rest.slice(1)].join(" · "), ...(s ? { s } : {}) };
  const mono = /font-mono|\bmono\b/.test(cls(el)) || [...el.querySelectorAll(".font-mono, .mono, code")].some((x) => !!t && squash(x.textContent ?? "").startsWith(t));
  if (!rest.length && !s && !mono) return t;
  return { t: t || (s ? "" : "—"), ...(rest.length ? { sub: rest.join(" · ") } : {}), ...(s ? { s } : {}), ...(mono ? { mono } : {}) };
}

function tableOf(t: HTMLTableElement): Block[] {
  const headRow = t.tHead?.rows[t.tHead.rows.length - 1];
  const bodyRows = [...t.tBodies].flatMap((b) => [...b.rows]).filter(shown);
  const head = headRow ? [...headRow.cells].map((c) => line(c) || c.getAttribute("aria-label") || "") : [];
  const groups: Cell[][] = [];
  for (const r of bodyRows) {
    const cells = [...r.cells].map(cellOf);
    // A row that only opens a group ("Ubuntu 24.04") keeps its place as a one-cell row.
    groups.push(cells);
  }
  // Columns that only hold a button or an icon on the screen say nothing on paper.
  const width = Math.max(head.length, ...groups.map((r) => r.length));
  const keep = Array.from({ length: width }, (_, i) => i).filter((i) => groups.some((r) => r.length > 1 && r[i] !== undefined && cellHas(r[i]!)));
  if (!groups.length || !keep.length) return groups.length ? [{ k: "list", items: groups.map((r) => r[0] ?? "") }] : [];
  const rows = groups.map((r) => (r.length === 1 ? [r[0]!] : keep.map((i) => r[i] ?? "")));
  return [{ k: "table", head: keep.map((i) => head[i] ?? ""), rows: rows.slice(0, ROWS_MAX), ...(rows.length > ROWS_MAX ? { note: `The first ${ROWS_MAX} of ${rows.length} rows. Filter the page for the rest.` } : {}) }];
}
const cellHas = (c: Cell) => (typeof c === "string" ? !!c : !!c.t || !!c.s);

function statOf(el: Element): Stat | null {
  const part = (p: string) => [...el.querySelectorAll(`[data-r="${p}"]`)].map(line).filter(Boolean).join(" ");
  const value = el.querySelector('[data-r="value"]');
  const label = part("label");
  if (!label) return null;
  const unit = part("unit");
  const state = part("state");
  const note = [state, part("note")].filter(Boolean).join(" · ");
  const s = (value ? toneIn(value) : undefined) ?? toneIn(el.querySelector('[data-r="tone"]') ?? document.createElement("i"));
  return { label, value: [value ? line(value) : "", unit].filter(Boolean).join(" ") || "—", ...(note ? { note } : {}), ...(s ? { s } : {}) };
}

function factsOf(dl: Element): Block[] {
  const items: Array<{ label: string; value: Cell }> = [];
  dl.querySelectorAll("dt").forEach((dt) => {
    let dd = dt.nextElementSibling;
    if (!dd || dd.tagName !== "DD") dd = dt.parentElement?.querySelector("dd") ?? null;
    if (dd) items.push({ label: line(dt), value: cellOf(dd) });
  });
  return [{ k: "facts", items: items.filter((i) => i.label) }];
}

class Reader {
  sections: Section[] = [{ title: "", blocks: [] }];
  head: { title: string; sub: string; s?: Tone; identity: string } | null = null;
  images = 0;

  get here() {
    return this.sections[this.sections.length - 1]!;
  }
  push(...b: Block[]) {
    const last = this.here.blocks[this.here.blocks.length - 1];
    if (b[0]?.k === "stats" && last?.k === "stats") last.items.push(...b[0].items);
    // Cards drawn one by one (a customer each) give one row each: together they are one table.
    else if (b[0]?.k === "table" && last?.k === "table" && last.head.length && last.head.join() === b[0].head.join()) last.rows.push(...b[0].rows);
    else this.here.blocks.push(...b);
  }
  open(title: string, level: 1 | 2, el: Element) {
    this.sections.push({ title, level, blocks: [], ...(el.closest("[data-internal]") ? { internal: true } : {}) });
  }
  picture(el: Element, alt: string) {
    const s = this.images < 6 ? toSvg(el) : null;
    if (!s) return this.push({ k: "text", text: `${alt || "Diagram"}: too large for this report. Open the page to see it.` });
    this.images++;
    this.push({ k: "image", alt, ...s });
  }

  read(el: Element) {
    if (el.matches(CONTROL) || goes(el) || !shown(el)) return;
    const section = el.getAttribute("data-section");
    if (section) this.open(section, 1, el);
    const own = blockOf(el);
    if (own) {
      const b = own();
      if (b) this.push(...(Array.isArray(b) ? b : [b]).map((x) => (el.closest("[data-internal]") ? { ...x, internal: true } : x)));
      return;
    }
    const r = el.getAttribute("data-r");
    if (r === "head") {
      const at = (p: string) => line(el.querySelector(`[data-r="${p}"]`) ?? document.createElement("i"));
      this.head = { title: at("title"), sub: at("sub"), identity: at("identity"), s: toneIn(el.querySelector('[data-r="tone"]') ?? document.createElement("i")) };
      return;
    }
    if (r === "stat") {
      const s = statOf(el);
      if (s) this.push({ k: "stats", items: [s] });
      return;
    }
    if (el.hasAttribute("data-figure")) return this.picture(el, el.getAttribute("data-figure") || el.getAttribute("aria-label") || "");
    const tag = el.tagName;
    if (/^H[1-4]$/.test(tag) || el.getAttribute("data-slot") === "card-title") return this.open(line(el), tag === "H3" || tag === "H4" ? 2 : 1, el);
    if (el.getAttribute("data-slot") === "card-description") {
      const t = line(el);
      if (t && !this.here.blocks.length && !this.here.note) this.here.note = t;
      else if (t) this.push({ k: "text", text: t });
      return;
    }
    if (tag === "SUMMARY") return this.open(line(el), 2, el);
    if (tag === "TABLE") return this.push(...tableOf(el as HTMLTableElement));
    if (tag === "DL" && !el.querySelector("[data-r]")) return this.push(...factsOf(el));
    if (tag === "PRE") return this.push({ k: "code", text: el.textContent ?? "" });
    if (el instanceof SVGElement || el.getAttribute("role") === "img" || tag === "CANVAS") {
      const b = el.getBoundingClientRect();
      const alt = el.getAttribute("aria-label") ?? "";
      if (b.width >= 240 && b.height >= 70) this.picture(el, alt);
      else if (alt) this.push({ k: "text", text: alt });
      return;
    }
    if (tag === "UL" || tag === "OL") {
      const li = [...el.children].filter((x) => x.tagName === "LI" && shown(x));
      if (li.every((x) => this.plain(x))) return this.push({ k: "list", items: li.map(cellOf).filter(cellHas) });
      li.forEach((x) => this.read(x));
      return;
    }
    if (!el.querySelector(STRUCTURE) && !this.drawn(el)) {
      // Rows drawn as repeated boxes are a list; anything else is one line of text.
      const kids = [...el.children].filter((x) => shown(x) && !x.matches(CONTROL));
      const alike = kids.length >= 3 && kids.every((x) => x.tagName === kids[0]!.tagName) && kids.filter((x) => chunks(x).length >= 2).length >= kids.length - 1;
      if (alike) return this.push({ k: "list", items: kids.map(cellOf).filter(cellHas) });
      const t = line(el);
      const s = toneIn(el);
      if (t) this.push({ k: "text", text: t, ...(s && t.length < 200 ? { s } : {}) });
      return;
    }
    // Rows drawn as boxes that each hold a little structure (a detail to open) are still one list.
    const boxes = [...el.children].filter((x) => shown(x) && !x.matches(CONTROL));
    if (boxes.length >= 3 && boxes.every((x) => cls(x) === cls(boxes[0]!) && x.tagName === "DIV" && this.plain(x) && chunks(x).length >= 2)) return this.push({ k: "list", items: boxes.map(cellOf).filter(cellHas) });
    for (const n of el.childNodes) {
      if (n instanceof Element) this.read(n);
      else if (squash(n.textContent ?? "")) this.push({ k: "text", text: squash(n.textContent ?? "") });
    }
  }
  /** One row of words: nothing in it needs its own place on paper. */
  plain(el: Element): boolean {
    return !el.querySelector('table, canvas, pre, code, [data-figure], [data-r], [data-section], [data-slot="card"], li li') && (el.textContent ?? "").length < 500 && !this.drawn(el);
  }
  /** Holds something with its own data or a real picture, so it can't be flattened to text. */
  drawn(el: Element): boolean {
    for (const x of el.querySelectorAll("*")) {
      if (blockOf(x)) return true;
      if (x.getAttribute("role") === "img" || x.tagName === "svg") {
        const b = x.getBoundingClientRect();
        if (b.width >= 240 && b.height >= 70) return true;
      }
    }
    return false;
  }
}

/** What the page's filters are set to, in words: selects not on their first choice, searches, pressed choices. */
export function filtersOf(root: ParentNode): string[] {
  const out: string[] = [];
  const name = (el: Element) => squash(el.getAttribute("aria-label") ?? el.closest("label")?.childNodes[0]?.textContent ?? "").replace(/^Filter |^Show /, "");
  root.querySelectorAll("select").forEach((s) => {
    if (s.selectedIndex > 0 && !s.closest("form")) out.push(`${name(s) || "Filter"}: ${squash(s.selectedOptions[0]?.textContent ?? "")}`);
  });
  root.querySelectorAll<HTMLInputElement>('input[type="search"], input[type="date"], input[type="datetime-local"]').forEach((i) => {
    if (i.value.trim() && !i.closest("form")) out.push(`${i.type === "search" ? "Search" : name(i) || "Date"}: ${i.value.trim()}`);
  });
  root.querySelectorAll('[role="group"][aria-label]').forEach((g) => {
    if (/layout|view|source type|quick windows/i.test(g.getAttribute("aria-label")!) || g.closest("form")) return;
    const all = [...g.querySelectorAll("[aria-pressed]")];
    const on = all.filter((b) => b.getAttribute("aria-pressed") === "true");
    if (!on.length || on.some((b) => b.querySelector("svg") && !line(b))) return;
    const t = on.map((b) => line(b).replace(/[\s·]*\(?\d+\)?$/, "")).join(", "); // without the count beside it
    if (t && !/^(all|cards|table)\b/i.test(t)) out.push(`${name(g)}: ${t}`);
  });
  return [...new Set(out)];
}

export interface Captured { doc: ReportDoc; facts: ReportFacts }

/** Read `root` (the page, or one panel) into a document. One task: the page never shows the reading. */
export async function capture(root: Element, base: { title: string; kind: string; customer: string | null; period: ((timeZone: string) => string) | null; filters?: string[]; own?: ReportFacts; alone?: boolean }): Promise<Captured> {
  const f = base.alone ? { ...base.own } : { ...pageFacts(), ...base.own };
  const reader = new Reader();
  if (!f.whole) await withAllTabs(root, () => withWholeTables(() => inLight(() => [...(root.matches("main") ? root.children : [root])].forEach((x) => reader.read(x)))));
  // A very large map as vectors would be over what a report may weigh: it goes in as a sharp picture instead.
  for (const s of reader.sections) for (const b of s.blocks) if (b.k === "image" && b.src.length > 350_000) b.src = await asDataUrl(await toPng(b.src, b.w, b.h, 1.6));
  // All pictures together stay under what one report may weigh; the tables under a diagram hold the same facts.
  let weight = 0;
  for (const s of reader.sections)
    s.blocks = s.blocks.map((b): Block => {
      if (b.k !== "image") return b;
      weight += b.src.length;
      return weight < 600_000 ? b : { k: "text", text: `${b.alt}: left out, this report's pictures are too large. Filter the page for a smaller one.` };
    });
  const [before, after] = await Promise.all([f.before?.() ?? [], f.after?.() ?? []]);
  const h = reader.head;
  const intro = reader.sections[0]!;
  if (!intro.title) intro.title = "Overview";
  const sections = tidy([...before, ...reader.sections, ...after]);
  if (!sections.length) sections.push({ title: "Overview", blocks: [{ k: "text", text: "This page had nothing to report when it was read." }] });
  const who = f.customer !== undefined ? f.customer : base.customer;
  // A page whose only heading is the customer's name answers with the customer's state.
  if (h && h.s && h.title && (h.title === who || h.title === f.resource)) h.title = `${h.title}: ${STATE_WORD[h.s].toLowerCase()}`;
  const timeZone = f.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const doc: ReportDoc = {
    title: f.title ?? base.title,
    kind: f.kind ?? base.kind,
    customer: f.customer !== undefined ? f.customer : base.customer,
    resource: f.resource ?? h?.identity ?? null,
    period: f.period ?? base.period?.(timeZone) ?? null,
    timeZone,
    filters: [...(base.filters ?? []), ...(f.filters ?? filtersOf(root))],
    summary: f.summary !== undefined ? f.summary : h ? { text: h.title, sub: h.sub || undefined, s: h.s } : null,
    sections,
    proof: f.proof,
  };
  return { doc, facts: f };
}
