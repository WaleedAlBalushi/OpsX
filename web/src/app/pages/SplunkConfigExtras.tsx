import { useEffect, useMemo, useState } from "react";
import { BookOpen, ClipboardCheck, ScrollText } from "lucide-react";
import { api } from "../../api";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { ErrorBlock } from "../page";
import { agoText } from "../status";
import { logFilterFor, logTokens } from "../conf-text";
import { Explain } from "../explain";

// Phase 4 additions to the explorers: what a setting means (from the server's own Splunk spec file), the Splunk
// service as Splunk Control last read it, related splunkd.log lines, and Save as evidence to an investigation.

const enc = encodeURIComponent;

// ---- What a setting means ----------------------------------------------------------------------------------------

interface SpecEntry { stanza: string | null; key: string; type: string; text: string; default: string | null }
interface Explained { entries: SpecEntry[]; source: string | null; note: string | null }
const explainCache = new Map<string, Explained>();

function useExplain(base: string, conf: string | null, key: string | null, stanza: string | null, enabled = true) {
  const id = conf && key ? `${base}|${conf}|${key}|${stanza ?? ""}` : null;
  const [v, setV] = useState<Explained | null>(id ? (explainCache.get(id) ?? null) : null);
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setErr(null);
    if (!id || !enabled) return setV(null);
    const hit = explainCache.get(id);
    if (hit) return setV(hit);
    let alive = true;
    setBusy(true);
    setV(null);
    api
      .get<Explained>(`${base}/explain?conf=${enc(conf!)}&key=${enc(key!)}${stanza ? `&stanza=${enc(stanza)}` : ""}`)
      .then((r) => {
        explainCache.set(id, r);
        if (alive) setV(r);
      })
      .catch((e) => alive && setErr(e))
      .finally(() => alive && setBusy(false));
    return () => {
      alive = false;
    };
  }, [id, enabled]); // eslint-disable-line react-hooks/exhaustive-deps
  return { v, err, busy };
}

function EntryText({ e }: { e: SpecEntry }) {
  return (
    <div className="flex flex-col gap-1">
      <p className="font-mono text-xs">
        {e.key} = <span className="text-muted-foreground">{e.type}</span>
        {e.stanza && <span className="text-muted-foreground"> · in [{e.stanza}]</span>}
      </p>
      <p className="text-xs whitespace-pre-line">{e.text || "(no description in the spec)"}</p>
      {e.default && <p className="text-xs text-muted-foreground">Default: <span className="font-mono">{e.default}</span></p>}
    </div>
  );
}

/** Right panel: the setting on the selected line, explained by this Splunk's own .spec file. */
export function SettingMeaning({ base, conf, keyName, stanza }: { base: string; conf: string; keyName: string; stanza: string | null }) {
  const { v, err, busy } = useExplain(base, conf, keyName, stanza);
  return (
    <section className="flex flex-col gap-1.5">
      <h3 className="flex items-center gap-1 text-xs font-medium text-muted-foreground">
        <BookOpen className="size-3" aria-hidden /> What {keyName} means
      </h3>
      {busy && <p className="text-xs text-muted-foreground">Reading {conf}.conf.spec on the server… (first time per file)</p>}
      <ErrorBlock error={err} what="the explanation" />
      {v?.entries.map((e, i) => <EntryText key={i} e={e} />)}
      {v && !v.entries.length && <p className="text-xs text-muted-foreground">{v.note}</p>}
      {v?.source && v.entries.length > 0 && <p className="text-[11px] text-muted-foreground">From {v.source} on this server (Splunk's own documentation for its version).</p>}
    </section>
  );
}

/** Effective view: a setting's key with its meaning on demand. */
export function KeyWithMeaning({ base, conf, keyName, stanza }: { base: string; conf: string; keyName: string; stanza: string }) {
  const [open, setOpen] = useState(false);
  const { v, err, busy } = useExplain(base, conf, keyName, stanza, open);
  return (
    <span className="flex flex-col gap-1">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} title="What this setting means (from Splunk's spec file)" className="text-left font-mono text-[color:var(--info)] hover:underline">
        {keyName}
      </button>
      {open && (
        <span className="rounded-md border bg-sidebar p-2 font-sans">
          {busy && <span className="text-xs text-muted-foreground">Reading the spec…</span>}
          <ErrorBlock error={err} what="the explanation" />
          {v?.entries[0] && <EntryText e={v.entries[0]} />}
          {v && !v.entries.length && <span className="text-xs text-muted-foreground">{v.note}</span>}
        </span>
      )}
    </span>
  );
}

// ---- Service state ------------------------------------------------------------------------------------------------

export interface ServiceInfo { controlled: boolean; state?: string | null; pid?: string | null; since?: string | null; mode?: string | null; readAt?: string | null }

/** The Splunk service as last read (Splunk Control) and what its REST interface says now. Never a guessed state. */
export function ServiceStrip({ service, version, health, startedAt, restOk, splunkId }: { service?: ServiceInfo; version: string | null; health: string | null; startedAt: string | null; restOk: boolean; splunkId: string }) {
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-1 rounded-lg border bg-card px-3 py-2 text-xs">
      <span className="font-semibold">Splunk service</span>
      {service?.controlled ? (
        <>
          <span>
            {service.state ?? "unknown"}
            {service.pid ? ` · pid ${service.pid}` : ""}
            {service.mode ? ` · ${service.mode}` : ""}
          </span>
          {service.since && <span className="text-muted-foreground">up since {new Date(service.since).toLocaleString()}</span>}
          <span className="text-muted-foreground">read by Splunk Control {agoText(service.readAt) ?? "never"}</span>
        </>
      ) : (
        <span className="text-muted-foreground">
          process not watched: Splunk Control isn't set up for this Splunk (<a className="text-primary hover:underline" href={`/infrastructure/${splunkId}?tab=control`}>set up</a>)
        </span>
      )}
      <span className={restOk ? "" : "text-status-warn"}>
        REST {restOk ? "answers" : "doesn't answer"}
        {version ? ` · Splunk ${version}` : ""}
        {health ? ` · health ${health}` : ""}
      </span>
      {startedAt && <span className="text-muted-foreground">last start {new Date(startedAt).toLocaleString()}</span>}
    </div>
  );
}

// ---- Related log lines ---------------------------------------------------------------------------------------------

const LOG = "var/log/splunk/splunkd.log";
interface Win { text: string; offset: number; end: number; size: number; mtime: number }

/**
 * Recent splunkd.log lines from the components that act on this .conf (read on request). Under the viewer, and in an
 * investigation's Related panel. With `evidenceUrl`, the lines can be saved as a log excerpt: OpsX reads and filters
 * them again on the server (IA restructure S4).
 */
export function RelatedLogs({ base, conf, fileName, evidenceUrl, situation }: { base: string; conf: string | null; fileName: string; evidenceUrl?: string; situation?: string | null }) {
  const [open, setOpen] = useState(true);
  const [w, setW] = useState<Win | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const read = async () => {
    setBusy(true);
    setErr(null);
    try {
      setW(await api.get<Win>(`${base}/file?path=${enc(LOG)}&from=end`));
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };
  const lines = useMemo(() => {
    if (!w) return [];
    const f = logFilterFor(conf, fileName);
    return w.text.split("\n").filter((l) => l && f(l)).slice(-80);
  }, [w, conf, fileName]);
  return (
    <div className="shrink-0 border-t bg-sidebar">
      <div className="flex flex-wrap items-center gap-2 px-3 py-1 text-xs">
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="inline-flex items-center gap-1 font-medium hover:text-foreground">
          <ScrollText className="size-3.5" aria-hidden /> Related log lines
        </button>
        <span className="text-muted-foreground">
          {w ? `${lines.length} line${lines.length === 1 ? "" : "s"} about ${conf ? `${conf}.conf` : fileName} in the last ${Math.round((w.end - w.offset) / 1024)} KB of splunkd.log` : "splunkd.log lines from the components that use this file"}
        </span>
        <Button size="sm" variant="ghost" className="ml-auto h-6 px-2 text-xs" disabled={busy} onClick={() => void read()}>
          {busy ? "Reading…" : w ? "Read again" : "Read splunkd.log"}
        </Button>
        {evidenceUrl && w && lines.length > 0 && (
          <EvidenceButton compact url={evidenceUrl} label={`these splunkd.log lines${conf ? ` about ${conf}.conf` : ""}`} body={{ log: { file: "splunkd.log", ...(conf ? { conf } : {}) } }} situation={situation} />
        )}
      </div>
      {open && (
        <div className="max-h-48 overflow-auto px-3 pb-2 font-mono text-[11.5px] leading-[1.5]">
          <ErrorBlock error={err} what="splunkd.log" />
          {w && lines.length === 0 && <p className="font-sans text-xs text-muted-foreground">No recent line from these components. That's not proof nothing is wrong; older lines are further back in the log.</p>}
          {evidenceUrl && w && lines.length > 0 && <p className="pb-1 font-sans text-[11px] text-muted-foreground">Saving keeps the matching lines as OpsX reads them again on the server, which may include lines written since.</p>}
          {lines.map((l, i) => (
            <div key={i} className="whitespace-pre-wrap">
              {logTokens(l).map((t, j) => (
                <span key={j} className={cn(t.k === "time" && "text-muted-foreground", t.k === "level-error" && "font-semibold text-status-bad", t.k === "level-warn" && "font-semibold text-status-warn")}>{t.s}</span>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ---- Save as evidence -----------------------------------------------------------------------------------------------

interface Sit { id: string; title: string; customer_name: string | null; opened_at: string }

function useOpenSituations(open: boolean) {
  const [list, setList] = useState<Sit[] | null>(null);
  const [err, setErr] = useState<unknown>(null);
  useEffect(() => {
    if (!open || list) return;
    api
      .get<{ situations: Sit[] }>("/situations")
      .then((r) => setList(r.situations))
      .catch(setErr);
  }, [open, list]);
  return { list, err };
}

/**
 * Attach what is on screen to an investigation. OpsX re-reads it on the server (the browser's copy is never stored),
 * with the file's hash and change time. `body` is the request (path + lines, or an effective view).
 */
export function EvidenceButton({ url, body, label, situation, compact = false }: { url: string; body: Record<string, unknown>; label: string; situation?: string | null; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const { list, err: listErr } = useOpenSituations(open);
  const [sid, setSid] = useState(situation ?? "");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const [done, setDone] = useState<{ id: string; title: string } | null>(null);
  useEffect(() => {
    if (!sid && list?.length) setSid(list[0].id);
  }, [list, sid]);
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = await api.post<{ situation: { id: string; title: string } }>(url, { ...body, situationId: sid, note: note.trim() || undefined });
      setDone(r.situation);
      setOpen(false);
      setNote("");
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <span className="relative inline-flex">
      <Button size="sm" variant="outline" className={cn("gap-1", compact && "h-7 px-2 text-xs")} onClick={() => { setOpen((o) => !o); setDone(null); }} aria-expanded={open}>
        <ClipboardCheck className="size-3.5" aria-hidden /> {done ? "Saved" : "Save as evidence"}
      </Button>
      {open && (
        <div className="absolute top-full right-0 z-40 mt-1 flex w-80 flex-col gap-2 rounded-lg border bg-card p-3 text-xs shadow-lg">
          <p className="font-medium">Save {label} to an investigation</p>
          <p className="text-muted-foreground"><Explain>{"OpsX reads it again on the server and keeps that copy, with the file's hash and change time. It can't be changed afterwards."}</Explain></p>
          <ErrorBlock error={listErr} what="investigations" />
          {list && list.length === 0 && <p className="text-status-warn">No open investigation to attach it to.</p>}
          {list && list.length > 0 && (
            <select className="h-8 rounded-md border bg-transparent px-2" value={sid} onChange={(e) => setSid(e.target.value)} aria-label="Investigation">
              {list.map((s) => <option key={s.id} value={s.id}>{s.title}{s.customer_name ? ` · ${s.customer_name}` : ""}</option>)}
            </select>
          )}
          <input value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} placeholder="Why this matters (optional)" className="h-8 rounded-md border bg-transparent px-2" />
          <div className="flex gap-2">
            <Button size="sm" disabled={busy || !sid} onClick={() => void save()}>{busy ? "Saving…" : "Save"}</Button>
            <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
          </div>
          <ErrorBlock error={err} what="the evidence" />
        </div>
      )}
      {done && !open && <a className="ml-2 self-center text-xs text-primary hover:underline" href={`/issues/situations/${done.id}?tab=evidence`}>open the investigation</a>}
    </span>
  );
}
