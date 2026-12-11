// Shared exports (final improvements part 2): every export carries what it was taken from (customer scope, filters,
// when, and what each state means), so a file or a printout still reads correctly when it leaves OpsX.

export interface ExportMeta {
  title: string;
  /** "Cedar" or "All customers". */
  scope: string;
  /** Human words for the active filters ("Index: wineventlog · Hosts: missing only"), or "none". */
  filters?: string;
  /** What each state or column means, one line each. */
  legend?: string[];
}

const stamp = () => new Date().toISOString().replace(/\.\d+Z$/, "Z");
export const cell = (v: unknown) => {
  const s = v === null || v === undefined ? "" : String(v);
  // Quote everything that needs it; a leading = + - @ is neutralised so a spreadsheet never runs it as a formula.
  const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};
export const fileName = (title: string, ext: string) =>
  `opsx-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60)}-${new Date().toISOString().slice(0, 10)}.${ext}`;

function save(blob: Blob, name: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/** CSV with a short header block (# lines) saying what, for whom, filtered how, and when. */
export function downloadCsv(meta: ExportMeta, head: string[], rows: unknown[][]) {
  const lines = [
    `# ${meta.title}`,
    `# Scope: ${meta.scope}`,
    `# Filters: ${meta.filters || "none"}`,
    `# Exported: ${stamp()} (UTC)`,
    ...(meta.legend ?? []).map((l) => `# ${l}`),
    head.map(cell).join(","),
    ...rows.map((r) => r.map(cell).join(",")),
  ];
  save(new Blob([lines.join("\r\n")], { type: "text/csv;charset=utf-8" }), fileName(`${meta.title} ${meta.scope}`, "csv"));
}

/**
 * Print (or save as PDF) one part of a page: everything else is hidden for the print, the part gets a header with the
 * same meta as the CSV. Uses the browser's own print dialog; nothing leaves the browser.
 */
export function printPart(el: HTMLElement | null, meta: ExportMeta) {
  if (!el) return;
  const head = document.createElement("div");
  head.className = "ox-print-head";
  const h = document.createElement("h1");
  h.textContent = meta.title;
  const p = document.createElement("p");
  p.textContent = `Scope: ${meta.scope} · Filters: ${meta.filters || "none"} · Printed ${stamp()} (UTC)`;
  head.append(h, p);
  for (const l of meta.legend ?? []) {
    const q = document.createElement("p");
    q.textContent = l;
    head.append(q);
  }
  el.prepend(head);
  el.setAttribute("data-print-target", "");
  document.body.classList.add("ox-printing");
  const done = () => {
    head.remove();
    el.removeAttribute("data-print-target");
    document.body.classList.remove("ox-printing");
    window.removeEventListener("afterprint", done);
  };
  window.addEventListener("afterprint", done);
  window.print();
  // Some browsers never fire afterprint when the dialog is cancelled quickly.
  setTimeout(done, 60_000);
}

/** Save a canvas the caller drew as PNG. */
export function downloadCanvas(canvas: HTMLCanvasElement, meta: ExportMeta) {
  canvas.toBlob((b) => b && save(b, fileName(`${meta.title} ${meta.scope}`, "png")), "image/png");
}
