import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal, flushSync } from "react-dom";
import { useLocation } from "react-router-dom";
import { FileDown, FileSpreadsheet, FileText, ImageDown, Printer, Send, ShieldCheck, X } from "lucide-react";
import { api } from "../../api";
import { useAuth } from "../../auth";
import { useScope } from "../../scope";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { fileName, save } from "../export";
import { headerControls, locate, workspaceCustomer } from "../nav";
import { ErrorBlock, LoadingBlock } from "../page";
import { canSend, sendToManager } from "../send-to-manager";
import { capture } from "./capture";
import { docCsv, type ReportDoc } from "./model";
import { Paper } from "./paper";
import type { ReportFacts } from "./source";
import { inLight, toPng, toSvg } from "./snapshot";

// "Report": one action on every page with evidence. It reads the page (capture.ts), shows the finished A4 pages, and
// gives them as PDF (through the browser's print dialog), PNG, CSV or to a manager. The server cleans every copy; a
// report that leaves this screen is first recorded and signed, so paper and record are the same document. No new page:
// this is a full-screen preview over the page you are on, and Reports lists what was made.

interface Request { root?: Element | null; own?: ReportFacts; /** A panel over a page: the page's own facts don't describe it. */ alone?: boolean; stored?: string }
const OPEN = "opsx:report";
/** Open the preview: for the whole page, for one part of it, or for a stored report. */
export const openReport = (r: Request = {}) => window.dispatchEvent(new CustomEvent<Request>(OPEN, { detail: r }));

/** The same button wherever one part of a page is its own document (a proof, a side panel). */
export function ReportButton({ target, own, label = "Report", className, variant = "outline" }: { target?: RefObject<HTMLElement | null> | "panel"; own?: ReportFacts; label?: string; className?: string; variant?: "outline" | "ghost" | "default" }) {
  return (
    <Button
      type="button"
      size="sm"
      variant={variant}
      className={className}
      title="Make a report from this: PDF, PNG, CSV or to a manager"
      onClick={(e) => openReport({ root: target === "panel" ? e.currentTarget.closest('[data-slot="sheet-content"], [data-report-part]') : target?.current, own, alone: target === "panel" })}
    >
      <FileText /> {label}
    </Button>
  );
}

// Pages that hold only forms or settings have nothing to report.
const NOTHING = /^\/(connect|account|login|setup)(\/|$)/;
export const canReport = (path: string, search = "") => !NOTHING.test(path) && !(path === "/reports" && !search.includes("report=")) && !(locate(path)?.workspace.bottom && !path.startsWith("/workflows/activity"));

export function PageReport(): ReactNode {
  const { pathname, search } = useLocation();
  if (!canReport(pathname, search)) return null;
  return (
    <Button type="button" size="sm" variant="outline" className="h-8" title="Make a report from this page (Ctrl P)" onClick={() => openReport()}>
      <FileText /> <span className="hidden sm:inline">Report</span>
    </Button>
  );
}

interface Issued { id: string; ref: string; fingerprint: string }
interface Cleaned { doc: ReportDoc; removed: number; masked: number }

/** Mounted once by the shell. */
export function ReportHost() {
  const [req, setReq] = useState<Request | null>(null);
  const { pathname } = useLocation();
  useEffect(() => {
    const on = (e: Event) => setReq((e as CustomEvent<Request>).detail);
    // Ctrl+P on a page makes its document instead of printing the screen.
    const key = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.key.toLowerCase() !== "p" || !canReport(location.pathname, location.search)) return;
      e.preventDefault();
      setReq((r) => r ?? {});
    };
    window.addEventListener(OPEN, on);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener(OPEN, on);
      window.removeEventListener("keydown", key);
    };
  }, []);
  useEffect(() => setReq(null), [pathname]);
  return req ? createPortal(<Generate req={req} onClose={() => setReq(null)} />, document.body) : null;
}

function Generate({ req, onClose }: { req: Request; onClose: () => void }) {
  const role = useAuth().me?.user.role;
  const { pathname, search } = useLocation();
  const { scope, customer, hours } = useScope();
  const inWorkspace = workspaceCustomer(pathname);
  const customerId = req.own?.customerId ?? inWorkspace ?? scope ?? null;
  const [read, setRead] = useState<{ doc: ReportDoc; customerId: string | null } | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [audience, setAudience] = useState<"internal" | "customer">("internal");
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");
  const [off, setOff] = useState<Set<string>>(new Set());
  const [clean, setClean] = useState<Cleaned | null>(null);
  const [issued, setIssued] = useState<Issued | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [pages, setPages] = useState(0);
  const [done, setDone] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const desk = useRef<HTMLDivElement>(null);

  // Read the page once, or open a stored report.
  useEffect(() => {
    let alive = true;
    const run = async () => {
      if (req.stored) {
        const s = await api.get<Issued & { doc: ReportDoc; customerId: string | null; intact: boolean; signatureValid: boolean }>(`/reports/documents/${req.stored}`);
        if (!alive) return;
        setAudience(s.doc.audience ?? "internal");
        setTitle(s.doc.title);
        setIssued({ id: s.id, ref: s.ref, fingerprint: s.fingerprint });
        setClean({ doc: { ...s.doc, proof: [...(s.doc.proof ?? []), s.intact && s.signatureValid ? "Checked when opened: the content matches its fingerprint and its signature is valid." : "WARNING: the content does not match its fingerprint or signature. Do not use this copy."] }, removed: 0, masked: 0 });
        return;
      }
      const main = document.getElementById("main");
      if (!main) return;
      const crumbs = [...document.querySelectorAll('nav[data-slot="breadcrumb"] li:not([aria-hidden]):not([data-slot="breadcrumb-separator"])')].map((x) => x.textContent?.trim() ?? "").filter(Boolean);
      const last = crumbs[crumbs.length - 1] ?? "OpsX";
      const before = crumbs[crumbs.length - 2];
      const now = new Date();
      const day = (d: Date, timeZone: string) => d.toLocaleString("en-GB", { timeZone, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
      const name = customer?.name ?? null;
      const c = await capture(req.root ?? main, {
        // "Telemetry: History" says what it is in a list of reports; "History" alone doesn't.
        title: last === name ? `${last}: overview` : before && before !== name && before !== last ? `${before}: ${last}` : last,
        kind: inWorkspace ? "Customer report" : (locate(pathname)?.workspace.label ?? "Report"),
        customer: name,
        period: headerControls(pathname).time ? (tz: string) => `Last ${hours === 168 ? "7 days" : `${hours} hours`}: ${day(new Date(now.getTime() - hours * 3_600_000), tz)} to ${day(now, tz)}` : null,
        own: req.own,
        alone: req.alone,
      });
      if (!alive) return;
      setTitle(c.doc.title);
      setRead({ doc: c.doc, customerId: c.facts.customerId ?? customerId });
    };
    run().catch((e: unknown) => alive && setError(e));
    return () => {
      alive = false;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Choose by main section; a panel's report has one, so there each part is its own choice.
  const flat = (read?.doc.sections ?? []).filter((s) => (s.level ?? 1) === 1).length < 2;
  const names = useMemo(() => [...new Set((read?.doc.sections ?? []).filter((s) => flat || (s.level ?? 1) === 1).map((s) => s.title))], [read, flat]);
  const draft = useMemo<ReportDoc | null>(() => {
    if (!read) return null;
    let on = true;
    const sections = read.doc.sections.filter((s) => {
      if (flat || (s.level ?? 1) === 1) on = !off.has(s.title);
      return on;
    });
    return { ...read.doc, title: title.trim() || read.doc.title, audience, sections: note.trim() ? [{ title: audience === "customer" ? "Summary from the SOC" : "Note from the engineer", blocks: [{ k: "text", text: note.trim() }] }, ...sections] : sections };
  }, [read, off, title, note, audience, flat]);
  // Every change goes through the server's cleaning before it is shown, so the preview is what will be recorded.
  useEffect(() => {
    if (!draft || req.stored) return;
    setIssued(null);
    setDone(null);
    const ctl = { alive: true };
    const t = window.setTimeout(() => {
      api
        .post<Cleaned>("/reports/documents/preview", { audience, customerId: read?.customerId, page: pathname + search, doc: draft })
        .then((r) => {
          if (!ctl.alive) return;
          setError(null);
          setClean(r);
        })
        .catch((e: unknown) => ctl.alive && setError(e));
    }, clean ? 350 : 0);
    return () => {
      ctl.alive = false;
      window.clearTimeout(t);
    };
  }, [draft]); // eslint-disable-line react-hooks/exhaustive-deps

  // The app behind is out of reach while the preview is open; Escape closes it and focus returns.
  useLayoutEffect(() => {
    const root = document.getElementById("root");
    const back = document.activeElement as HTMLElement | null;
    root?.setAttribute("inert", "");
    box.current?.focus({ preventScroll: true });
    // First in line for Escape, so a panel under the preview stays open.
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopImmediatePropagation();
      onClose();
    };
    window.addEventListener("keydown", key, true);
    return () => {
      root?.removeAttribute("inert");
      window.removeEventListener("keydown", key, true);
      back?.focus?.({ preventScroll: true });
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // The sheets fit the desk's width; print ignores it.
  const [zoom, setZoom] = useState(1);
  useLayoutEffect(() => {
    const el = desk.current;
    if (!el) return;
    const fit = () => {
      const w = el.querySelector<HTMLElement>(".ox-sheet")?.offsetWidth ?? 794;
      setZoom(Math.min(1, Math.max(0.3, (el.clientWidth - 48) / w)));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [pages, clean]);

  /** Record and sign what is on the screen, once; the pages then carry its number. */
  const issue = async (): Promise<{ it: Issued; doc: ReportDoc }> => {
    if (issued && clean) return { it: issued, doc: clean.doc };
    const r = await api.post<Issued & Cleaned>("/reports/documents", { audience, customerId: read?.customerId, page: pathname + search, doc: draft });
    const it = { id: r.id, ref: r.ref, fingerprint: r.fingerprint };
    flushSync(() => {
      setIssued(it);
      setClean({ doc: r.doc, removed: r.removed, masked: r.masked });
    });
    await document.fonts.ready;
    await new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)));
    return { it, doc: r.doc };
  };
  const act = (what: string, fn: (x: { it: Issued; doc: ReportDoc }) => Promise<string | null> | string | null) => async () => {
    setBusy(what);
    setError(null);
    try {
      setDone(await fn(await issue()));
    } catch (e) {
      setError(e);
    } finally {
      setBusy(null);
    }
  };
  const name = (d: ReportDoc, it: Issued) => `${it.ref} ${d.title} ${d.customer ?? ""}`;
  const pdf = act("pdf", ({ it, doc }) => {
    // The browser names the file after the document title.
    const old = document.title;
    document.title = fileName(name(doc, it), "").replace(/\.$/, "");
    window.print();
    document.title = old;
    return `${it.ref} is recorded in Reports`;
  });
  const png = act("png", async ({ it, doc }) => {
    const sheets = [...(desk.current?.querySelectorAll<HTMLElement>(".ox-sheet") ?? [])];
    const z = desk.current?.querySelector<HTMLElement>(".ox-doc");
    const top = desk.current?.getBoundingClientRect().top ?? 0;
    // The page you are looking at: the first whose middle is below the top of the desk.
    const n = Math.max(0, sheets.findIndex((s) => { const r = s.getBoundingClientRect(); return r.top + r.height / 2 > top; }));
    const was = z?.style.zoom ?? "";
    if (z) z.style.zoom = "1";
    const shot = sheets[n] ? inLight(() => toSvg(sheets[n]!)) : null;
    if (z) z.style.zoom = was;
    if (!shot) throw new Error("This page is too complex for a PNG. Use PDF.");
    save(await toPng(shot.src, shot.w, shot.h), fileName(`${name(doc, it)} page ${n + 1}`, "png"));
    return `Page ${n + 1} saved as PNG`;
  });
  const csv = act("csv", ({ it, doc }) => {
    save(new Blob([docCsv(doc, it.ref)], { type: "text/csv;charset=utf-8" }), fileName(name(doc, it), "csv"));
    return "CSV saved with the same data and filters";
  });
  const signed = act("signed", async ({ it, doc }) => {
    const r = await api.get<{ signed: { payload: string; signature: string; publicKey: string } }>(`/reports/documents/${it.id}`);
    const bundle = {
      report: it.ref, payload: r.signed.payload, sha256: it.fingerprint, signature: r.signed.signature, signatureAlgorithm: "Ed25519", publicKey: r.signed.publicKey,
      howToVerify: ["Save `payload` exactly (no newline at the end) as payload.json, `publicKey` as opsx-proof.pem, and the base64-decoded `signature` as proof.sig. Then, with OpenSSL 3:", "openssl pkeyutl -verify -pubin -inkey opsx-proof.pem -rawin -in payload.json -sigfile proof.sig"],
    };
    save(new Blob([JSON.stringify(bundle, null, 2)], { type: "application/json" }), fileName(`${name(doc, it)} signed`, "json"));
    return "Signed file saved. It verifies with OpenSSL, without OpsX";
  });
  const send = act("send", ({ it, doc }) => {
    onClose();
    sendToManager({ kind: "report", reportId: it.id, title: doc.title });
    return null;
  });

  const noCustomer = !read?.customerId && !req.stored;
  const ready = !!clean && pages > 0 && !busy;
  const choice = (k: "internal" | "customer", label: string) => (
    <button type="button" aria-pressed={audience === k} disabled={k === "customer" && noCustomer} onClick={() => setAudience(k)} className="ox-seg h-full flex-1 justify-center disabled:opacity-45">{label}</button>
  );
  return (
    <div ref={box} role="dialog" aria-modal="true" aria-label="Report preview" tabIndex={-1} className="ox-report pointer-events-auto fixed inset-0 z-[1000] flex flex-col bg-background outline-none lg:flex-row">
      <aside className="v3 flex shrink-0 flex-col gap-4 overflow-y-auto border-b bg-sidebar p-4 max-lg:max-h-[46vh] lg:w-80 lg:border-r lg:border-b-0">
        <div className="flex items-center justify-between">
          <h2 className="font-heading text-base font-medium text-foreground">{req.stored ? (issued?.ref ?? "Report") : "Generate report"}</h2>
          <Button size="icon-sm" variant="ghost" aria-label="Close the report" onClick={onClose}><X /></Button>
        </div>
        {!req.stored && read && (
          <>
            <label className="flex flex-col gap-1.5 text-sm">
              <span className="text-muted-foreground">Title</span>
              <Input value={title} maxLength={160} onChange={(e) => setTitle(e.target.value)} />
            </label>
            <div className="flex flex-col gap-1.5 text-sm">
              <span className="text-muted-foreground">For</span>
              <div role="group" aria-label="Audience" className="ox-segs h-8">{choice("internal", "Engineers")}{choice("customer", "Customer")}</div>
              <p className="text-xs text-muted-foreground" aria-live="polite">
                {noCustomer
                  ? "A customer copy needs one customer. Open this inside that customer, or choose it in the header."
                  : audience === "internal"
                    ? "Everything on the page, with technical detail. Secrets are hidden."
                    : clean
                      ? `Searches, staff names, OpsX's own servers, AWS identifiers and addresses are taken out. ${clean.removed} part${clean.removed === 1 ? "" : "s"} left out, ${clean.masked} detail${clean.masked === 1 ? "" : "s"} replaced. Read it before you send it.`
                      : "Cleaning…"}
              </p>
            </div>
            {names.length > 1 && (
              <fieldset className="m-0 flex min-w-0 flex-col gap-1.5 border-0 p-0 text-sm">
                <legend className="mb-1.5 p-0 text-muted-foreground">Include</legend>
                {names.map((n) => (
                  <label key={n} className="min-w-0">
                    <input type="checkbox" checked={!off.has(n)} onChange={() => setOff((s) => { const x = new Set(s); if (!x.delete(n)) x.add(n); return x; })} />
                    <span className="min-w-0 truncate" title={n}>{n}</span>
                  </label>
                ))}
              </fieldset>
            )}
            <label className="flex flex-col gap-1.5 text-sm">
              <span className="text-muted-foreground">{audience === "customer" ? "Message to the customer (optional)" : "Your note (optional)"}</span>
              <textarea value={note} maxLength={2000} rows={3} onChange={(e) => setNote(e.target.value)} className="rounded-md border bg-transparent px-3 py-2 text-sm" />
            </label>
          </>
        )}
        <div className="mt-auto flex flex-col gap-2 border-t pt-4">
          <ErrorBlock error={error} what="this report" />
          <Button disabled={!ready} onClick={pdf}><Printer /> {busy === "pdf" ? "Recording…" : "Print or save as PDF"}</Button>
          <div className="grid grid-cols-2 gap-2">
            <Button size="sm" variant="outline" disabled={!ready} onClick={png}><ImageDown /> PNG</Button>
            <Button size="sm" variant="outline" disabled={!ready} onClick={csv}><FileSpreadsheet /> CSV</Button>
            <Button size="sm" variant="outline" disabled={!ready} onClick={signed} title="The report's data with its signature, for a customer or auditor to verify"><ShieldCheck /> Signed file</Button>
            {canSend(role) && <Button size="sm" variant="outline" disabled={!ready} onClick={send}><Send /> To manager</Button>}
          </div>
          <p role="status" className={cn("flex min-h-4 items-center gap-1.5 text-xs text-muted-foreground", done && "ox-done text-foreground")}>
            {done ? <><FileDown className="size-3.5 text-status-ok" /> {done}</> : pages ? `${pages} page${pages === 1 ? "" : "s"}, A4. Recorded and signed when you export it.` : ""}
          </p>
        </div>
      </aside>
      <div ref={desk} className="ox-desk min-h-0 flex-1 overflow-auto bg-muted/60 p-6">
        {clean ? (
          <div className="v3-fade" style={{ zoom }}><Paper doc={clean.doc} reference={issued?.ref ?? null} fingerprint={issued?.fingerprint ?? null} onReady={setPages} /></div>
        ) : error ? null : (
          <div className="v3 mx-auto max-w-[794px]"><LoadingBlock rows={10} /></div>
        )}
      </div>
    </div>
  );
}
