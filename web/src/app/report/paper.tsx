import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Tone } from "../status";
import { Bars, Lanes, Lines, Mark, MatrixMark, Share, STATE_WORD } from "./figures";
import { cellText, FINDING, isWide, paginate, splitColumns, type Block, type Cell, type Fragment, type Piece, type ReportDoc } from "./model";
import "./report.css";

// The paper (A4): real pages in the preview, the same pages on the printer. Content is measured once at the page's
// width, then placed (model.ts paginate): rows never split, table and matrix heads repeat, a matrix or table too wide
// for a page continues in further parts with its first column repeated. The browser only prints finished pages, so
// nothing depends on its print settings (no background graphics needed: every mark is drawn).

// CSS pixels at 96 dpi. The printable box inside the margins, without the running head and foot.
const SIZE = { p: { w: 794, h: 1123 }, l: { w: 1123, h: 794 } } as const;
const SIDE = 50;
const TOP = 74;
const FOOT = 58;
const MATRIX_LABEL = 190;
const MATRIX_COL = 25;
const TABLE_COLS = { p: 8, l: 11 };

// A long name may break anywhere; a word never does ("Unknow n").
const long = (s: string) => (/\S{25,}/.test(s) ? "rd-long" : undefined);
const C = ({ c }: { c: Cell | undefined }) => {
  if (c === undefined || c === "") return null;
  if (typeof c === "string") return <span className={long(c)}>{c}</span>;
  return (
    <>
      <span className={c.mono ? "rd-cell mono" : "rd-cell"}>
        {c.s && <Mark s={c.s} />}
        {c.t && <span className={long(c.t)}>{c.t}</span>}
      </span>
      {c.sub && <span className={`rd-sub ${long(c.sub) ?? ""}`}>{c.sub}</span>}
    </>
  );
};

type BlockPart = { block: Block; cols?: number[]; part?: [number, number] };
type Part = BlockPart | { heading: string; level: 1 | 2; note?: string };

/** The document as a flat list of parts, wide ones already split by columns. */
function partsOf(doc: ReportDoc, o: "p" | "l"): Part[] {
  const w = SIZE[o].w - 2 * SIDE;
  return doc.sections.flatMap((s): Part[] => [
    ...(s.title ? [{ heading: s.title, level: s.level ?? 1, note: s.note }] : []),
    ...s.blocks.flatMap((block): Part[] => {
      const cut = block.k === "matrix" ? splitColumns(block.cols.length + 1, Math.floor((w - MATRIX_LABEL) / MATRIX_COL) + 1) : block.k === "table" ? splitColumns(block.head.length, TABLE_COLS[o]) : null;
      return cut ? cut.map((cols, i) => ({ block, cols, ...(cut.length > 1 ? { part: [i + 1, cut.length] as [number, number] } : {}) })) : [{ block }];
    }),
  ]);
}

function BlockView({ p, w, id, from = 0, to = Infinity, tz, more, shrink = 0 }: { p: BlockPart; w: number; id: string; from?: number; to?: number; tz: string; more?: boolean; shrink?: number }) {
  const b = p.block;
  const part = p.part && <p className="rd-part">{`Columns, part ${p.part[0]} of ${p.part[1]}`}</p>;
  switch (b.k) {
    case "text":
      return <p className="rd-text">{b.s && <Mark s={b.s} />}{b.text}</p>;
    case "code":
      return <pre className="rd-code">{b.text}</pre>;
    case "finding":
      return (
        <div className="rd-finding" data-status={b.status}>
          <span className="rd-tag">{FINDING[b.status]}</span>
          <div>
            <p>{b.text}</p>
            {b.basis && <p className="rd-sub">{b.basis}</p>}
          </div>
        </div>
      );
    case "stats": {
      const per = Math.min(b.items.length, w > 800 ? 6 : 4);
      return (
        <dl className="rd-stats" style={{ gridTemplateColumns: `repeat(${b.items.length <= per ? b.items.length : b.items.length % per === 1 ? per - 1 : per}, minmax(0, 1fr))` }}>
          {b.items.map((s, i) => (
            <div key={i}>
              <dt>{s.label}</dt>
              <dd>{s.s && s.s !== "info" && <Mark s={s.s} size={10} />}{s.value}</dd>
              {s.note && <dd className="rd-sub">{s.note}</dd>}
            </div>
          ))}
        </dl>
      );
    }
    case "facts":
      return (
        <table className="rd-facts"><tbody>
          {b.items.slice(from, to).map((x, i) => <tr key={i} data-row><th scope="row">{x.label}</th><td><C c={x.value} /></td></tr>)}
        </tbody></table>
      );
    case "list":
      return (
        <table className="rd-list"><tbody>
          {b.items.slice(from, to).map((x, i) => <tr key={i} data-row><td><C c={x} /></td></tr>)}
        </tbody></table>
      );
    case "table": {
      const cols = p.cols ?? b.head.map((_, i) => i);
      const num = cols.map((c) => b.rows.length > 0 && b.rows.every((r) => r.length === 1 || /^[\d.,\s%+−-]*$/.test(cellText(r[c] ?? "").replace(/\s*(KB|MB|GB|TB|MiB|GiB|KiB|TiB|min|s|h|ms|\$|€|USD)\b/g, ""))));
      return (
        <div>
          {part}
          <table className="rd-table">
            {b.head.some(Boolean) && <thead data-head><tr>{cols.map((c, i) => <th key={c} className={num[i] ? "num" : undefined}>{b.head[c]}</th>)}</tr></thead>}
            <tbody>
              {b.rows.slice(from, to).map((r, i) =>
                r.length === 1 ? <tr key={i} data-row className="rd-group"><td colSpan={cols.length}><C c={r[0]} /></td></tr> : <tr key={i} data-row>{cols.map((c, j) => <td key={c} className={num[j] ? "num" : undefined}><C c={r[c]} /></td>)}</tr>,
              )}
            </tbody>
          </table>
          {b.note && !more && <p className="rd-sub" data-tail>{b.note}</p>}
        </div>
      );
    }
    case "matrix": {
      const cols = (p.cols ?? [0, ...b.cols.map((_, i) => i + 1)]).slice(1).map((c) => c - 1);
      const deep = Math.min(150, Math.max(...cols.map((c) => b.cols[c]!.length)) * 5 + 12);
      // The name column takes what the marks leave, so long host names stay whole.
      const label = Math.min(330, Math.max(MATRIX_LABEL, w - cols.length * MATRIX_COL));
      const used = new Set(b.rows.flatMap((r) => r.cells.filter((x): x is string => !!x)));
      return (
        <div>
          {part}
          <table className="rd-matrix" style={{ width: label + cols.length * MATRIX_COL }}>
            <thead data-head>
              <tr style={{ height: deep }}>
                <th style={{ width: label }}>{b.rowHead}</th>
                {cols.map((c) => <th key={c} style={{ width: MATRIX_COL }}><span style={{ maxHeight: deep - 6 }}>{b.cols[c]}</span></th>)}
              </tr>
            </thead>
            <tbody>
              {b.rows.slice(from, to).map((r, i) => {
                const g = r.group !== undefined && r.group !== b.rows[from + i - 1]?.group;
                return (
                  <tr key={i} data-row>
                    <th scope="row">{g && <span className="rd-mgroup">{r.group}</span>}{r.label}{r.sub && <span className="rd-sub">{r.sub}</span>}</th>
                    {cols.map((c) => {
                      const k = r.cells[c];
                      const st = k ? b.states[k] : null;
                      return <td key={c}>{st ? <MatrixMark mark={st.mark} s={st.s} soft={st.soft} /> : <i>·</i>}</td>;
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!more && (
            <div className="rd-key rd-mkey" data-tail>
              {Object.entries(b.states).filter(([k]) => used.has(k)).map(([k, st]) => <span key={k}><MatrixMark mark={st.mark} s={st.s} soft={st.soft} /><b>{st.word}</b> {st.means}</span>)}
              <span><i>·</i><b>Blank</b> {b.na}</span>
            </div>
          )}
        </div>
      );
    }
    case "bars":
      return <Bars b={b} w={w} id={id} />;
    case "lines":
      return <Lines b={b} w={w} timeZone={tz} />;
    case "lanes":
      return <Lanes b={b} w={w} id={id} timeZone={tz} />;
    case "share":
      return <Share b={b} w={w} id={id} />;
    case "image": {
      const full = Math.min(1, w / b.w, (w > 800 ? 560 : 870) / b.h);
      const scale = Math.max(0.1, full - shrink / b.h);
      return (
        <figure className="rd-fig">
          {b.alt && <figcaption>{b.alt}</figcaption>}
          <img src={b.src} alt={b.alt} width={Math.round(b.w * scale)} height={Math.round(b.h * scale)} />
        </figure>
      );
    }
  }
}

const PartView = ({ p, ...x }: { p: Part; w: number; id: string; from?: number; to?: number; tz: string; more?: boolean; shrink?: number }) =>
  "heading" in p ? (
    <div className="rd-h">
      {p.level === 2 ? <h3>{p.heading}</h3> : <h2>{p.heading}</h2>}
      {p.note && <p className="rd-sub">{p.note}</p>}
    </div>
  ) : (
    <BlockView p={p} {...x} />
  );

export const stampOf = (iso: string, timeZone: string) => new Intl.DateTimeFormat("en-GB", { timeZone, day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));

function Letterhead({ doc, reference }: { doc: ReportDoc; reference: string | null }) {
  const at = doc.generatedAt ?? new Date().toISOString();
  const meta: Array<[string, ReactNode]> = [
    ["Customer", doc.customer ?? "All customers (internal)"],
    ...(doc.resource ? [["Resource", doc.resource] as [string, ReactNode]] : []),
    ["Reporting period", doc.period ?? "As measured when generated"],
    ["Time zone", doc.timeZone],
    ["Generated", `${stampOf(at, doc.timeZone)}${doc.generatedBy ? ` by ${doc.generatedBy}` : ""}`],
    ["Report", reference ?? "Draft, not recorded yet"],
  ];
  return (
    <header className="rd-letter">
      <div className="rd-brand">
        <svg width="26" height="26" viewBox="0 0 26 26" aria-hidden><rect width="26" height="26" rx="6" fill="#00737a" /><text x="13" y="18" textAnchor="middle" fontSize="13" fontWeight="600" fill="#fff">Ox</text></svg>
        <span><b>OpsX</b> SOC Engineering Operational Assurance</span>
        <span className="rd-aud">{doc.audience === "customer" ? "Customer report" : "Internal engineering report"}</span>
      </div>
      <p className="rd-kind">{doc.kind}</p>
      <h1>{doc.title}</h1>
      <dl className="rd-meta">
        {meta.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
        <div className="wide"><dt>Applied filters</dt><dd>{doc.filters.length ? doc.filters.join(" · ") : "None"}</dd></div>
      </dl>
      {doc.summary?.text && (
        <div className="rd-summary" data-s={doc.summary.s ?? "info"}>
          {doc.summary.s && <Mark s={doc.summary.s} size={14} />}
          <div>
            <p>{doc.summary.text}</p>
            {doc.summary.sub && <p className="rd-sub">{doc.summary.sub}</p>}
          </div>
        </div>
      )}
    </header>
  );
}

function Closing({ doc, reference, print }: { doc: ReportDoc; reference: string | null; print?: string | null }) {
  const tones: Tone[] = ["ok", "warn", "bad", "unk"];
  return (
    <div className="rd-closing">
      <h2>How to read this document</h2>
      <div className="rd-key">{tones.map((s) => <span key={s}><Mark s={s} /> {STATE_WORD[s]}</span>)}</div>
      <p>No data is never reported as healthy: what OpsX could not read is Unknown. A cause is suspected until an engineer confirms it.</p>
      {(doc.proof ?? []).map((x) => <p key={x} className="rd-hash">{x}</p>)}
      {reference && print && <p className="rd-hash">{`This report is recorded in OpsX as ${reference}. SHA-256 of its content: ${print}. Signed with the OpsX Ed25519 key.`}</p>}
    </div>
  );
}


export interface PaperProps {
  doc: ReportDoc;
  reference: string | null;
  fingerprint?: string | null;
  /** Called when the pages are laid out. */
  onReady?: (pages: number) => void;
}

/** The finished pages. Measures off-screen first; `zoom` is the caller's (the preview fits the window, print is 1). */
export function Paper({ doc, reference, fingerprint, onReady }: PaperProps) {
  const o = isWide(doc) ? "l" : "p";
  const w = SIZE[o].w - 2 * SIDE;
  const room = SIZE[o].h - TOP - FOOT;
  const parts = useMemo(() => partsOf(doc, o), [doc, o]);
  const measure = useRef<HTMLDivElement>(null);
  // The pages keep the parts they were measured from: a shorter document (a section left out, a customer copy) renders
  // once before it is measured again, and old page numbers must never point into new content.
  const [plan, setPlan] = useState<{ parts: Part[]; pages: Fragment[][]; heights: number[]; widths: Array<number[] | null> } | null>(null);
  // Web fonts change every height: measure again once they are in.
  const [fonts, setFonts] = useState(0);
  useLayoutEffect(() => {
    let alive = true;
    void document.fonts?.ready.then(() => alive && setFonts(1));
    return () => {
      alive = false;
    };
  }, []);
  useLayoutEffect(() => {
    const box = measure.current;
    if (!box) return;
    const kids = [...box.children];
    // The preview may be zoomed out: measured sizes come back scaled, and the paper is always 1:1.
    const z = box.getBoundingClientRect().width / w || 1;
    const heightOf = (el: Element) => el.getBoundingClientRect().height / z;
    const first = heightOf(kids[0]!);
    const pieces: Piece[] = kids.slice(1).map((el) => {
      const rows = [...el.querySelectorAll("[data-row]")].map(heightOf);
      const tail = rows.length ? [...el.querySelectorAll("[data-tail]")].map((x) => heightOf(x) + parseFloat(getComputedStyle(x).marginTop)).reduce((a, b) => a + b, 0) : 0;
      const head = rows.length ? [...el.querySelectorAll("[data-head]")].map(heightOf).reduce((a, b) => a + b, 0) : 0;
      return { head, rows, tail, rest: heightOf(el) - head - tail - rows.reduce((a, b) => a + b, 0), keepWithNext: el.hasAttribute("data-keep"), ...(el.querySelector("img") ? { min: Math.max(260, heightOf(el) * 0.7) } : {}) };
    });
    // The first page has the letterhead instead of the running head (TOP), so it starts higher.
    const p = paginate(pieces, room, room + TOP - 34 - first);
    setPlan({
      parts,
      pages: p,
      heights: pieces.map((x) => x.rest),
      widths: kids.slice(1).map((el) => {
        const r = el.querySelector("[data-head] tr, table.rd-facts tr");
        return r ? [...r.children].map((c) => c.getBoundingClientRect().width / z) : null;
      }),
    });
    onReady?.(p.length);
  }, [parts, room, reference, fingerprint, fonts]); // eslint-disable-line react-hooks/exhaustive-deps
  const drawn = plan?.parts ?? [];
  const pages = plan?.pages ?? [];
  const last = drawn.length;
  const render = (f: Fragment) =>
    f.i === last ? <Closing doc={doc} reference={reference} print={fingerprint} /> : <PartView p={drawn[f.i]!} w={w} id={`f${f.i}`} tz={doc.timeZone} from={f.from} to={f.to || Infinity} more={f.more} shrink={f.fit ? (plan?.heights[f.i] ?? f.fit) - f.fit : 0} />;
  return (
    <div className="ox-doc" data-o={o}>
      <div ref={measure} className="rd-measure" style={{ width: w }} aria-hidden>
        <div className="rd-unit"><Letterhead doc={doc} reference={reference} /></div>
        {parts.map((p, i) => <div key={i} className="rd-unit" data-keep={"heading" in p ? "" : undefined}><PartView p={p} w={w} id={`m${i}`} tz={doc.timeZone} /></div>)}
        <div className="rd-unit"><Closing doc={doc} reference={reference} print={fingerprint} /></div>
      </div>
      {pages.map((page, n) => (
        <section key={n} className="ox-sheet" style={{ width: SIZE[o].w, height: SIZE[o].h, paddingInline: SIDE }} aria-label={`Page ${n + 1} of ${pages.length}`}>
          {n === 0 ? (
            <div className="rd-unit" style={{ paddingTop: 34 }}><Letterhead doc={doc} reference={reference} /></div>
          ) : (
            <div className="rd-run" style={{ height: TOP }}><b>{doc.title}</b><span>{[doc.customer ?? "All customers", doc.resource].filter(Boolean).join(" · ")}</span></div>
          )}
          {page.map((f) => (
            <div key={`${f.i}-${f.from}`} className="rd-unit">
              <Fixed widths={plan?.widths[f.i] ?? null}>{render(f)}</Fixed>
            </div>
          ))}
          <footer className="rd-foot" style={{ height: FOOT, insetInline: SIDE }}>
            <span>{`OpsX · ${reference ?? "Draft"} · ${doc.audience === "customer" ? `Prepared for ${doc.customer}` : "Internal, not for customers"}`}</span>
            <span>{`Page ${n + 1} of ${pages.length}`}</span>
          </footer>
        </section>
      ))}
    </div>
  );
}

/** A table that continues on the next page keeps the column widths it was measured with. */
function Fixed({ widths, children }: { widths: number[] | null; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const t = ref.current?.querySelector("table");
    const row = t?.querySelector("tr");
    if (!t || !row || !widths || t.classList.contains("rd-matrix") || row.children.length !== widths.length) return;
    t.style.tableLayout = "fixed";
    [...row.children].forEach((c, i) => ((c as HTMLElement).style.width = `${widths[i]}px`));
  }, [widths, children]);
  return <div ref={ref}>{children}</div>;
}
