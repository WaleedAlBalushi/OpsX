import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { CircleCheck, CircleX, History, Send, X } from "lucide-react";
import { api, type ChangeEvent } from "../api";
import { useAuth } from "../auth";
import { useScope } from "../scope";
import { useLoad } from "../ui";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import { ErrorBlock, LoadingBlock } from "./page";
import { StatusBadge, type Tone } from "./status";

// "Send to manager" (final improvements part 1, owner 11 Dec): from wherever the engineer works, send a change to a
// SOC lead or admin, either done (with its recorded result) or proposed (before doing it, with the evidence OpsX
// collects). One host sheet is mounted by the shell; every button, the "change recorded" note after any change and the
// header's button open it through one event, so each page needs one line, not its own form. Sending informs; it never
// approves or runs anything (POST /api/change-history/share).

export interface ShareTarget {
  kind: "done" | "proposed" | "report";
  /** A generated report (report/generate.tsx): the manager opens it from Reports. */
  reportId?: string;
  /** A recorded change: the audit entry the API returned (X-OpsX-Change), or an activity log row. */
  auditId?: string;
  activityId?: string;
  title?: string;
  customerId?: string | null;
  /** What the page knows about a proposed action: the resource, its current state, what it would change. */
  context?: {
    action?: string;
    resource?: { type?: string; id: string; name?: string };
    status?: string;
    affects?: string | string[];
    current?: unknown;
    proposed?: unknown;
    details?: unknown;
  };
}

const OPEN = "opsx:send-to-manager";
export function sendToManager(t: ShareTarget) {
  window.dispatchEvent(new CustomEvent<ShareTarget>(OPEN, { detail: t }));
}
export const canSend = (role: string | undefined) => role === "engineer" || role === "soc_lead" || role === "admin";

/** The one button pages place next to an action (a restart, a schedule, a setting). */
export function SendToManagerButton({ target, label = "Send to manager", size = "sm", variant = "outline", className }: { target: ShareTarget | (() => ShareTarget); label?: string; size?: "sm" | "default" | "icon"; variant?: "outline" | "ghost" | "secondary"; className?: string }) {
  const role = useAuth().me?.user.role;
  if (!canSend(role)) return null;
  return (
    <Button type="button" size={size} variant={variant} className={className} onClick={() => sendToManager(typeof target === "function" ? target() : target)} title="Send this to a SOC lead or admin with its evidence">
      <Send /> {size !== "icon" && label}
    </Button>
  );
}

interface Evidence {
  title: string;
  kind: "done" | "proposed" | "report";
  report?: { id: string; ref: string; audience: string };
  action: string | null;
  result: string | null;
  when: string | null;
  actor: string | null;
  customer: string | null;
  resources: Array<{ type: string | null; id: string; name: string | null }>;
  before: unknown;
  requested: unknown;
  after: unknown;
  context: { page: string | null; status: unknown; affects: unknown; details: unknown } | null;
  open_problems: Array<{ title: string; condition: string; since: string }>;
  recent_changes: Array<{ action: string; result: string; actor: string | null; at: string }>;
}
interface Manager {
  id: string;
  name: string;
  role: string;
  email: boolean;
}
export const RESULT_TONE: Record<string, Tone> = { succeeded: "ok", failed: "bad", partial: "warn", cancelled: "unk", pending: "info", unknown: "unk" };
export const human = (a: string) => {
  const s = a.replace(/:/g, " · ").replace(/[._]/g, " ").replace(/\s+/g, " ").trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
};

/** Mounted once by the shell: the sheet, and the short note after every recorded change. */
export function SendToManagerHost() {
  const [target, setTarget] = useState<ShareTarget | null>(null);
  const [n, setN] = useState(0);
  useEffect(() => {
    const on = (e: Event) => {
      setTarget((e as CustomEvent<ShareTarget>).detail);
      setN((x) => x + 1);
    };
    window.addEventListener(OPEN, on);
    return () => window.removeEventListener(OPEN, on);
  }, []);
  return (
    <>
      <Sheet open={!!target} onOpenChange={(o) => !o && setTarget(null)} modal={false}>
        <SheetContent className="v3 w-full overflow-y-auto sm:max-w-xl">{target && <ShareForm key={n} target={target} onClose={() => setTarget(null)} />}</SheetContent>
      </Sheet>
      <ChangeNote />
    </>
  );
}

export function Values({ label, value }: { label: string; value: unknown }) {
  if (value === null || value === undefined || (typeof value === "object" && !Array.isArray(value) && !Object.keys(value as object).length)) return null;
  const entries = typeof value === "object" && !Array.isArray(value) ? Object.entries(value as Record<string, unknown>) : [["", value] as const];
  return (
    <div className="min-w-0">
      <p className="mb-1 text-xs font-medium text-muted-foreground">{label}</p>
      <dl className="grid grid-cols-[minmax(0,auto)_minmax(0,1fr)] gap-x-3 gap-y-0.5 rounded-md border bg-card px-3 py-2 font-mono text-xs">
        {entries.slice(0, 16).map(([k, v]) => (
          <div key={String(k)} className="contents">
            <dt className="truncate text-muted-foreground">{k}</dt>
            <dd className="[overflow-wrap:anywhere]">{typeof v === "object" ? JSON.stringify(v) : String(v)}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export function EvidenceView({ e, compact }: { e: Evidence; compact?: boolean }) {
  return (
    <div className="flex flex-col gap-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge tone={e.kind !== "done" ? "info" : (RESULT_TONE[e.result ?? ""] ?? "unk")} label={e.kind === "report" ? `Report ${e.report?.ref ?? ""}` : e.kind === "proposed" ? "Proposed, not done" : (e.result ?? "unknown")} />
        <span className="font-medium text-foreground">{e.title}</span>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-[13px]">
        {e.action && (<><dt className="text-muted-foreground">Action</dt><dd className="font-mono text-xs [overflow-wrap:anywhere]">{e.action}</dd></>)}
        {e.when && (<><dt className="text-muted-foreground">{e.kind === "report" ? "Generated" : "When"}</dt><dd>{new Date(e.when).toLocaleString()}</dd></>)}
        <dt className="text-muted-foreground">By</dt><dd>{e.actor ?? "—"}</dd>
        <dt className="text-muted-foreground">Customer</dt><dd>{e.customer ?? "Shared or none"}</dd>
        {e.resources.length > 0 && (<><dt className="text-muted-foreground">Resources</dt><dd className="font-mono text-xs [overflow-wrap:anywhere]">{e.resources.map((r) => r.name ?? r.id).join(", ")}</dd></>)}
        {e.context?.page && (<><dt className="text-muted-foreground">From</dt><dd className="font-mono text-xs">{e.context.page}</dd></>)}
      </dl>
      {!compact && (
        <div className="grid gap-3 md:grid-cols-2">
          <Values label="Before" value={e.before} />
          <Values label={e.kind === "proposed" ? "Proposed" : "Requested"} value={e.requested} />
          <Values label="After" value={e.after} />
        </div>
      )}
      {e.report && <p><Link to={`/reports?doc=${e.report.id}`} className="text-primary hover:underline">Open the report</Link> <span className="text-muted-foreground">· {e.report.audience === "customer" ? "customer copy" : "internal"}</span></p>}
      {e.open_problems.length > 0 && (
        <div>
          <p className="mb-1 text-xs font-medium text-muted-foreground">Open problems for {e.customer ?? "this customer"} now</p>
          <ul className="space-y-0.5 text-[13px]">
            {e.open_problems.map((p) => <li key={p.title + p.since} className="flex gap-2"><StatusBadge condition={p.condition} />{p.title}</li>)}
          </ul>
        </div>
      )}
      {e.recent_changes.length > 0 && (
        <div>
          <p className="mb-1 text-xs font-medium text-muted-foreground">Recent changes on the same resources</p>
          <ul className="space-y-0.5 font-mono text-xs">
            {e.recent_changes.map((c) => <li key={c.at + c.action}>{c.at.slice(0, 16)} · {human(c.action)} · {c.result} · {c.actor ?? "—"}</li>)}
          </ul>
        </div>
      )}
    </div>
  );
}

function ShareForm({ target, onClose }: { target: ShareTarget; onClose: () => void }) {
  const { pathname, search } = useLocation();
  const { scope } = useScope();
  const page = `${pathname}${search}`.slice(0, 300);
  const body = { auditId: target.auditId, activityId: target.activityId, reportId: target.reportId, kind: target.kind, title: target.title, customerId: target.customerId ?? scope ?? undefined, context: target.context, page };
  const ev = useLoad(() => api.post<Evidence>("/change-history/evidence/preview", body), []);
  const managers = useLoad(() => api.get<Manager[]>("/change-history/managers"), []);
  const [to, setTo] = useState("");
  const [reason, setReason] = useState("");
  const [email, setEmail] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [sent, setSent] = useState<{ delivery: Array<{ channel: string; ok: boolean; detail: string }> } | null>(null);
  useEffect(() => {
    if (!to && managers.data?.length) setTo(managers.data[0]!.id);
  }, [managers.data, to]);
  const proposed = (ev.data?.kind ?? target.kind) === "proposed";
  const pick = managers.data?.find((m) => m.id === to);
  const ok = !!to && !busy && (!proposed || reason.trim().length >= 5);
  const send = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      setSent(await api.post("/change-history/share", { ...body, to, reason: reason.trim(), email: email && !!pick?.email }));
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <SheetHeader>
        <SheetTitle>Send to manager</SheetTitle>
        <SheetDescription>{target.kind === "report" ? "They open the same recorded report in OpsX, under Reports." : proposed ? "Ask for a view before you do it. OpsX attaches what it knows; nothing is approved or run by sending." : "Share a change and its result. OpsX attaches the recorded evidence."}</SheetDescription>
      </SheetHeader>
      <div className="flex flex-col gap-5 px-4 pb-6">
        <ErrorBlock error={ev.error} what="the evidence" />
        {!ev.data && !ev.error && <LoadingBlock rows={4} />}
        {ev.data && (
          <section aria-label="Evidence that will be sent" className="rounded-xl border bg-sidebar p-4">
            <EvidenceView e={ev.data} />
          </section>
        )}
        {sent ? (
          <div role="status" className="flex flex-col gap-3">
            <p className="flex items-center gap-2 font-medium text-foreground"><CircleCheck className="size-4 text-status-ok" /> Sent to {pick?.name}</p>
            <ul className="space-y-1 text-[13px]">
              {sent.delivery.map((d, i) => (
                <li key={i} className="flex items-start gap-2">
                  {d.ok ? <CircleCheck className="mt-0.5 size-3.5 shrink-0 text-status-ok" /> : <CircleX className="mt-0.5 size-3.5 shrink-0 text-status-bad" />}
                  <span><span className="font-medium capitalize">{d.channel === "opsx" ? "OpsX" : d.channel}</span> · {d.detail}</span>
                </li>
              ))}
            </ul>
            <div className="flex gap-2">
              <Button size="sm" onClick={onClose}>Done</Button>
              <Button size="sm" variant="outline" asChild><Link to="/changes?tab=sent" onClick={onClose}>See what I sent</Link></Button>
            </div>
          </div>
        ) : (
          <form onSubmit={send} className="flex flex-col gap-4">
            <label className="flex flex-col gap-1.5 text-sm">
              <span className="font-medium text-foreground">To</span>
              {managers.data && !managers.data.length ? (
                <span className="text-muted-foreground">No SOC lead or admin to send to yet. An admin adds one in Users & roles.</span>
              ) : (
                <select value={to} onChange={(e) => setTo(e.target.value)} className="h-9 rounded-md border bg-transparent px-2 text-sm" required>
                  {(managers.data ?? []).map((m) => <option key={m.id} value={m.id}>{m.name} · {m.role === "admin" ? "Admin" : "SOC lead"}{m.email ? "" : " · no email"}</option>)}
                </select>
              )}
            </label>
            <label className="flex flex-col gap-1.5 text-sm">
              <span className="font-medium text-foreground">{proposed ? "Why is this needed?" : "Note (optional)"}</span>
              <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} maxLength={2000} required={proposed} className="rounded-md border bg-transparent px-3 py-2 text-sm" placeholder={proposed ? "What you want to do, and why now" : "What the manager should know"} />
            </label>
            <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
              <label title={pick && !pick.email ? `${pick.name} has no email address in OpsX` : undefined}><input type="checkbox" checked={email && !!pick?.email} disabled={!pick?.email} onChange={(e) => setEmail(e.target.checked)} /> Email too</label>
            </div>
            <p className="text-xs text-muted-foreground">Always delivered in OpsX, under Change history › Shared with me. Secrets are removed from what is sent.</p>
            <ErrorBlock error={error} what="the message" />
            <div className="flex gap-2">
              <Button type="submit" size="sm" disabled={!ok}><Send /> {busy ? "Sending…" : "Send"}</Button>
              <Button type="button" size="sm" variant="ghost" onClick={onClose}>Cancel</Button>
            </div>
          </form>
        )}
      </div>
    </>
  );
}

// After any change made through OpsX (the API returns its record's id), a short note: it is recorded, and can go to a
// manager in one click. Stays while pointed at or focused; otherwise leaves after 7 seconds. Never for the share itself.
function ChangeNote() {
  const role = useAuth().me?.user.role;
  const [c, setC] = useState<ChangeEvent | null>(null);
  const [hold, setHold] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<ChangeEvent>).detail;
      if (d.path.startsWith("/change-history")) return;
      setC(d);
    };
    window.addEventListener("opsx:change", on);
    return () => window.removeEventListener("opsx:change", on);
  }, []);
  useEffect(() => {
    window.clearTimeout(timer.current);
    if (c && !hold) timer.current = window.setTimeout(() => setC(null), 7000);
    return () => window.clearTimeout(timer.current);
  }, [c, hold]);
  if (!c || !canSend(role)) return null;
  const what = human(c.path.replace(/^\//, "").replace(/\/[0-9a-f-]{36}|\/\d+/gi, "").replace(/\//g, " "));
  return (
    <div
      role="status"
      aria-live="polite"
      onMouseEnter={() => setHold(true)}
      onMouseLeave={() => setHold(false)}
      onFocus={() => setHold(true)}
      onBlur={() => setHold(false)}
      className="v3 ox-note fixed right-4 bottom-4 z-50 flex w-[min(380px,calc(100vw-2rem))] items-start gap-3 rounded-xl border bg-popover p-3 pr-2 shadow-lg"
    >
      {c.ok ? <CircleCheck className="mt-0.5 size-4 shrink-0 text-status-ok" /> : <CircleX className="mt-0.5 size-4 shrink-0 text-status-bad" />}
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-foreground">{c.ok ? "Change recorded" : "Failed change recorded"}</p>
        <p className="truncate text-xs text-muted-foreground" title={c.message ?? what}>{c.ok ? what : (c.message ?? what)}</p>
        <div className="mt-2 flex gap-1.5">
          <Button size="sm" variant="secondary" className="h-7" onClick={() => { sendToManager({ kind: "done", auditId: c.id }); setC(null); }}><Send /> Send to manager</Button>
          <Button size="sm" variant="ghost" className="h-7" asChild><Link to={`/changes?audit=${c.id}`} onClick={() => setC(null)}><History /> History</Link></Button>
        </div>
      </div>
      <button type="button" aria-label="Close" onClick={() => setC(null)} className="rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground"><X className="size-4" /></button>
    </div>
  );
}

/** The header's button: propose a change from the page you are on, with that page and customer as context. */
export function PageSendToManager(): ReactNode {
  const role = useAuth().me?.user.role;
  const { pathname } = useLocation();
  if (!canSend(role) || pathname.startsWith("/changes")) return null;
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      className="h-8"
      title="Propose a change to a SOC lead or admin, with what this page shows as context"
      onClick={() => sendToManager({ kind: "proposed", context: { details: { title: document.title } } })}
    >
      <Send /> <span className={cn("hidden xl:inline")}>Send to manager</span>
    </Button>
  );
}
