import { useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { ChevronDown, CircleCheck, CircleX, Download, Inbox, Send, ShieldCheck, TriangleAlert } from "lucide-react";
import { api, when } from "../../api";
import { useAuth } from "../../auth";
import { customerParam } from "../../scope-url";
import { useLoad } from "../../ui";
import type { Ev } from "../../pages/Activity";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { EmptyNote, ErrorBlock, InWorkspace, LinkTabs, LoadingBlock, PageHeader, Section, V3Page } from "../page";
import { StatusBadge } from "../status";
import { localZone } from "../table";
import { EvidenceView, human, RESULT_TONE, SendToManagerButton, Values } from "../send-to-manager";

// Change History. "What changed, who did it, where, and did it work?" One page
// for every change made in OpsX (recorded centrally by the API's change recorder), AWS configuration changes OpsX
// confirmed, workflow runs and change checks: the activity log filtered to changes (GET /api/activity?kind=changes).
// Each row opens in place with who, when, where, previous and new values, the evidence and the result, and can go to a
// manager. What managers were sent lives in the same page (Shared with me, Sent by me). Change requests and the
// operations queue keep their own pages for the approvals critical work still needs; the strip at the top leads there.

interface Detail extends Ev {
  before: unknown;
  requested: unknown;
  after: unknown;
  related: Ev[];
}
interface Facets {
  actors: string[];
  customers: Array<{ id: string; name: string }>;
}
interface Summary {
  requests: number;
  operations: number;
  failed: number;
  inbox: number;
}
interface Share {
  id: string;
  created_at: string;
  from_label: string;
  to_label: string;
  kind: "done" | "proposed";
  title: string;
  reason: string | null;
  customer: string | null;
  evidence: Parameters<typeof EvidenceView>[0]["e"];
  delivery: Array<{ channel: string; ok: boolean; detail: string }>;
  seen_at: string | null;
}

const KINDS: Array<[string, string]> = [
  ["", "Every kind"],
  ["opsx", "OpsX actions"],
  ["operation", "Operations"],
  ["change", "Change requests"],
  ["workflow", "Workflows"],
  ["aws_config", "AWS configuration"],
  ["aws_call", "AWS API calls"],
];
const ORIGIN: Record<string, string> = { web: "the web app", api: "the API (opsxctl or a script)", operator: "an approved operation", onboarding: "Add connection", workflow: "a workflow run", collector: "the AWS collector", "outside OpsX": "outside OpsX", Splunk: "Splunk itself" };
const originWord = (o: string) => ORIGIN[o] ?? (o.startsWith("worker:") ? `a background job (${o.slice(7).replace(/-/g, " ")})` : o);
const PERIODS = [
  { d: 1, label: "Last 24 hours" },
  { d: 7, label: "Last 7 days" },
  { d: 30, label: "Last 30 days" },
  { d: 90, label: "Last 90 days" },
  { d: 365, label: "Last 365 days" },
];
const ROLE: Record<string, string> = { viewer: "viewer", engineer: "engineer", soc_lead: "SOC lead", admin: "admin" };
const SOURCE_WORD: Record<string, string> = { opsx: "OpsX", aws_cloudtrail: "AWS API call", aws_change: "AWS change seen", workflow: "Workflow run", change_verify: "Change check", record: "Configuration record", splunk_change: "Splunk's change tracker" };
const KEYS = ["q", "days", "category", "result", "actor", "customer", "resource", "platform", "audit", "by", "correlation"] as const;
const dayOf = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
const timeOf = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
const who = (a: string | null) => (a ? (a.match(/assumed-role\/([^/]+)\/(.+)$/)?.slice(1).join(" / ") ?? (a.startsWith("arn:") ? a.split(":").pop() : a.startsWith("system:") ? `OpsX itself (${a.slice(7).replace(/^worker:/, "").replace(/-/g, " ")})` : a) ?? a) : "Unknown person");
const resLabel = (r: Ev["resources"][number]) => r.name || (r.type && /^[0-9a-f-]{36}$/i.test(r.id) ? r.type.replace(/_/g, " ") : r.id);
/** The names of what changed; an unnamed one only repeats the kind of thing the action already says. */
const named = (e: Pick<Ev, "resources" | "action">) => e.action === "request.denied" ? [] : e.resources.map(resLabel).filter((l) => l !== e.action.split(".")[0]!.replace(/_/g, " "));
const labelOf = (e: Pick<Ev, "platform" | "action"> & { evidence?: Ev["evidence"] }) => {
  // A refused request: what was tried is the point.
  const tried = e.action === "request.denied" ? (e.evidence?.detail as { method?: string; route?: string } | undefined) : undefined;
  if (tried?.route) return `Refused: ${tried.method} ${tried.route.replace(/^\/?(api\/)?/, "/")}`;
  return e.platform === "aws" && e.action.includes(":") ? `${e.action.split(":")[1]} · ${e.action.split(":")[0]}` : human(e.action === "operation.failed" ? e.action : e.action.replace(/\.failed$/, ""));
};

function params(sp: URLSearchParams): URLSearchParams {
  const p = new URLSearchParams({ kind: "changes", routine: "hide" });
  for (const k of KEYS) {
    const v = k === "customer" ? customerParam(sp) : sp.get(k);
    if (v && k !== "days") p.set(k, v);
  }
  // A single record asked for by id is found whatever its age.
  if (!sp.get("audit")) p.set("from", new Date(Date.now() - Number(sp.get("days") ?? 7) * 86_400_000).toISOString());
  return p;
}

export function ChangeHistoryPage() {
  const [sp] = useSearchParams();
  const tab = sp.get("tab") === "shared" || sp.get("shared") ? "shared" : sp.get("tab") === "sent" ? "sent" : "all";
  const summary = useLoad(() => api.get<Summary>("/change-history/summary").catch(() => null), []);
  const inner = useContext(InWorkspace);
  const { pathname } = useLocation();
  const tabTo = (t: string) => {
    const n = new URLSearchParams(sp);
    n.delete("shared");
    if (t === "all") n.delete("tab");
    else n.set("tab", t);
    return `${pathname}${n.size ? `?${n}` : ""}`;
  };
  const s = summary.data;
  return (
    <V3Page>
      <PageHeader
        title="Change history"
        sub="Every change made in OpsX is recorded here by itself: who, what, where, the values before and after, and the result, failures included. Open one to see its evidence or send it to a manager."
        actions={<SendToManagerButton target={{ kind: "proposed" }} label="Propose a change" />}
      />
      {s && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Tile to="/changes/requests" n={s.requests} label="Waiting for a decision" note="change requests for critical work" icon={<ShieldCheck />} tone={s.requests ? "warn" : undefined} />
          <Tile to="/aws/operations" n={s.operations} label="Operations to approve" note="production and critical operations" icon={<ShieldCheck />} tone={s.operations ? "warn" : undefined} />
          <Tile to="/changes?result=failed&days=7" n={s.failed} label="Failed, last 7 days" note="refused or errored, as recorded" icon={<TriangleAlert />} tone={s.failed ? "bad" : undefined} />
          <Tile to="/changes?tab=shared" n={s.inbox} label="Shared with me, not opened" note="sent by engineers" icon={<Inbox />} tone={s.inbox ? "info" : undefined} />
        </div>
      )}
      <LinkTabs
        label="Change history views"
        variant={inner ? "pills" : "tabs"}
        tabs={[
          { label: "All changes", to: tabTo("all"), active: tab === "all" },
          { label: "Shared with me", to: tabTo("shared"), active: tab === "shared", extra: s?.inbox ? <span className="ml-1.5 font-mono text-xs text-muted-foreground tabular-nums">{s.inbox}</span> : undefined },
          { label: "Sent by me", to: tabTo("sent"), active: tab === "sent" },
        ]}
      />
      {tab === "all" ? <Changes /> : <Shared box={tab === "sent" ? "sent" : "inbox"} openId={sp.get("shared")} onSeen={summary.reload} />}
    </V3Page>
  );
}

function Tile({ to, n, label, note, icon, tone }: { to: string; n: number; label: string; note: string; icon: ReactNode; tone?: "warn" | "bad" | "info" }) {
  return (
    <Link to={to} className="group flex items-start gap-3 rounded-xl border bg-sidebar px-4 py-3 hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring">
      <span className={cn("mt-0.5 [&_svg]:size-4", tone === "bad" ? "text-status-bad" : tone === "warn" ? "text-status-warn" : tone === "info" ? "text-status-info" : "text-muted-foreground")}>{icon}</span>
      <span className="min-w-0">
        <span className="block font-heading text-xl leading-tight font-medium text-foreground tabular-nums">{n}</span>
        <span className="block text-[13px] font-medium text-foreground">{label}</span>
        <span className="block truncate text-xs text-muted-foreground">{note}</span>
      </span>
    </Link>
  );
}

function Changes() {
  const me = useAuth().me?.user;
  const lead = me?.role === "admin" || me?.role === "soc_lead";
  const [sp, setSp] = useSearchParams();
  const [q, setQ] = useState(sp.get("q") ?? "");
  const [open, setOpen] = useState<string | null>(null);
  const [more, setMore] = useState<Ev[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const key = KEYS.map((k) => sp.get(k) ?? "").join("|");
  const p = useMemo(() => params(sp), [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const d = useLoad(() => api.get<{ rows: Ev[]; next: string | null }>(`/activity?${p}`), [p]);
  const facets = useLoad(() => api.get<Facets>("/activity/facets").catch(() => null), []);
  useEffect(() => {
    setMore([]);
    setNext(d.data?.next ?? null);
    if (sp.get("audit") && d.data?.rows.length === 1) setOpen(d.data.rows[0]!.id);
  }, [d.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k: string, v: string) => {
    const n = new URLSearchParams(sp);
    if (v) n.set(k, v);
    else if (k === "customer") n.set(k, "all");
    else n.delete(k);
    setSp(n, { replace: true });
  };
  const rows = [...(d.data?.rows ?? []), ...more];
  const days = useMemo(() => {
    const m = new Map<string, Ev[]>();
    for (const e of rows) m.set(dayOf(e.occurred_at), [...(m.get(dayOf(e.occurred_at)) ?? []), e]);
    return [...m];
  }, [rows]); // eslint-disable-line react-hooks/exhaustive-deps
  const loadMore = async () => {
    if (!next) return;
    setLoadingMore(true);
    try {
      const r = await api.get<{ rows: Ev[]; next: string | null }>(`/activity?${p}&before=${encodeURIComponent(next)}`);
      setMore((m) => [...m, ...r.rows]);
      setNext(r.next);
    } finally {
      setLoadingMore(false);
    }
  };
  const active = KEYS.some((k) => k !== "days" && k !== "customer" && sp.get(k));
  const f = facets.data;
  const sel = (label: string, k: string, options: Array<[string, string]>) => (
    <select aria-label={label} value={sp.get(k) ?? ""} onChange={(e) => set(k, e.target.value)} className="h-9 max-w-52 truncate rounded-md border bg-transparent px-2 text-sm">
      {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
    </select>
  );
  const exportQs = new URLSearchParams(p);
  return (
    <>
      <form className="flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); set("q", q.trim()); }}>
        <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="What, who, resource or customer" aria-label="Search changes" className="h-9 min-w-56 flex-1" />
        {sel("Period", "days", PERIODS.map((x) => [x.d === 7 ? "" : String(x.d), x.label]))}
        {sel("Kind", "category", KINDS)}
        {sel("Result", "result", [["", "Any result"], ["succeeded", "Succeeded"], ["failed", "Failed"], ["partial", "Partly done"], ["pending", "Waiting"], ["cancelled", "Cancelled"], ["unknown", "Unknown"]])}
        {sel("Where", "platform", [["", "OpsX, AWS and Splunk"], ["opsx", "OpsX"], ["aws", "AWS"], ["splunk", "Splunk"]])}
        {sel("By", "by", [["", "People and systems"], ["user", "People"], ["system", "OpsX itself"], ["outside", "Nobody OpsX knows"]])}
        {f && f.actors.length > 0 && sel("Who", "actor", [["", "Anyone"], ...f.actors.map((a) => [a, who(a)] as [string, string])])}
        {sp.get("resource") && <Button type="button" size="sm" variant="outline" className="h-9" onClick={() => set("resource", "")}>Resource {sp.get("resource")} ✕</Button>}
        {sp.get("correlation") && <Button type="button" size="sm" variant="outline" className="h-9" onClick={() => set("correlation", "")}>Everything of one action ✕</Button>}
        {active && (
          <Button type="button" size="sm" variant="ghost" className="h-9" onClick={() => { setQ(""); const keep = new URLSearchParams(); if (sp.get("customer")) keep.set("customer", sp.get("customer")!); setSp(keep, { replace: true }); }}>
            Clear filters
          </Button>
        )}
        <span className="ml-auto flex gap-1.5">
          <Button variant="ghost" size="sm" className="h-9" asChild><a href={`/api/activity/export?${exportQs}&format=csv`}><Download /> CSV</a></Button>
          <Button variant="ghost" size="sm" className="h-9" asChild><a href={`/api/activity/export?${exportQs}&format=json`}><Download /> JSON</a></Button>
        </span>
      </form>
      <ErrorBlock error={d.error} what="the change history" />
      {!d.data && !d.error && <LoadingBlock rows={6} />}
      {d.data && !rows.length && (
        sp.get("audit") ? (
          <EmptyNote title="Recorded, on its way here" action={<SendToManagerButton target={{ kind: "done", auditId: sp.get("audit")! }} />}>
            OpsX copies new records into the history every minute. It can already be sent to a manager.
          </EmptyNote>
        ) : (
          <EmptyNote title={active ? "No change matches these filters" : "No change in this period"}>Try a longer period or clear the filters.</EmptyNote>
        )
      )}
      {days.map(([label, items]) => (
        <Section key={label} title={label} description={`${items.length} change${items.length === 1 ? "" : "s"}`} flush>
          <ul className="divide-y border-t">
            {items.map((e) => (
              <li key={e.id}>
                <button
                  type="button"
                  aria-expanded={open === e.id}
                  onClick={() => setOpen(open === e.id ? null : e.id)}
                  className={cn("grid w-full grid-cols-[48px_minmax(0,auto)_minmax(0,1fr)_16px] sm:grid-cols-[48px_104px_minmax(0,1fr)_16px] items-start gap-3 px-5 py-2.5 text-left text-sm hover:bg-accent", open === e.id && "bg-accent")}
                >
                  <span className="pt-0.5 font-mono text-xs text-muted-foreground tabular-nums">{timeOf(e.occurred_at)}</span>
                  <span><StatusBadge tone={RESULT_TONE[e.result] ?? "unk"} label={e.result} /></span>
                  <span className="min-w-0">
                    <span className="font-medium text-foreground">{labelOf(e)}</span>
                    {named(e).length > 0 && <span className="ml-1.5 font-mono text-xs text-muted-foreground [overflow-wrap:anywhere]">{named(e).slice(0, 2).join(", ")}</span>}
                    <span className="block truncate text-xs text-muted-foreground">
                      {who(e.actor)} · {SOURCE_WORD[e.source] ?? e.source}
                      {e.customer && ` · ${e.customer}`}
                      {e.aws_account && ` · ${e.aws_account}`}
                      {e.region && ` · ${e.region}`}
                      {e.change && ` · change: ${e.change.title}`}
                    </span>
                  </span>
                  <ChevronDown className={cn("mt-1 size-4 text-muted-foreground transition-transform duration-(--dur-2) ease-(--ease-out)", open === e.id && "rotate-180")} />
                </button>
                {open === e.id && <ChangeDetail id={e.id} lead={lead} />}
              </li>
            ))}
          </ul>
        </Section>
      ))}
      {next && <Button variant="outline" size="sm" className="self-start" disabled={loadingMore} onClick={() => void loadMore()}>{loadingMore ? "Loading…" : "Show older changes"}</Button>}
      <Visibility lead={lead} />
      {rows.length > 0 && <p className="text-xs text-muted-foreground">Times in {localZone()}. Records can't be edited, are hash-chained so a missing one shows, and are kept for a year.</p>}
    </>
  );
}

interface Seen {
  opsx_since: string | null;
  retention_days: number;
  aws: Array<{ name: string; region: string; state: string | null; missing_action: string | null; error: string | null; checked_to: string | null }>;
  limits: string[];
}
/** What this history can and can't know, next to the history itself: a source OpsX can't read is a gap, not "no change". */
function Visibility({ lead }: { lead: boolean }) {
  const [open, setOpen] = useState(false);
  const [check, setCheck] = useState<{ ok: boolean; checked: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const d = useLoad(() => (open ? api.get<Seen>("/activity/visibility") : Promise.resolve(null)), [open]);
  const blind = d.data?.aws.filter((a) => a.state !== "complete") ?? [];
  const verify = async () => {
    setBusy(true);
    setErr(null);
    try {
      setCheck(await api.get<{ ok: boolean; checked: number }>("/activity/verify"));
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <details className="rounded-xl border bg-card px-5 py-3 text-sm" onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}>
      <summary className="cursor-pointer font-medium">What OpsX can and can't see</summary>
      <div className="mt-3 space-y-3 text-muted-foreground">
        <ErrorBlock error={d.error ?? err} what="what this history covers" />
        {d.data && (
          <>
            {blind.length > 0 && (
              <div>
                <p className="text-foreground">AWS changes aren't seen in:</p>
                <ul className="list-disc pl-5">
                  {blind.slice(0, 8).map((a) => <li key={`${a.name} ${a.region}`}>{a.name}, {a.region}: {a.missing_action ? `needs ${a.missing_action}` : (a.error ?? "not read yet")}</li>)}
                </ul>
              </div>
            )}
            <ul className="list-disc space-y-1 pl-5">{d.data.limits.map((l) => <li key={l}>{l}</li>)}</ul>
          </>
        )}
        {lead && (
          <p className="flex flex-wrap items-center gap-3">
            <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void verify()}><ShieldCheck /> {busy ? "Checking…" : "Check that no record was changed"}</Button>
            {check && <span className={check.ok ? "text-status-ok" : "text-status-bad"}>{check.ok ? `All ${check.checked.toLocaleString("en-US")} records are intact.` : "A record was edited or removed. Run opsxctl activity-verify on the server."}</span>}
          </p>
        )}
      </div>
    </details>
  );
}

function ChangeDetail({ id, lead }: { id: string; lead: boolean }) {
  const d = useLoad(() => api.get<Detail>(`/activity/${id}`), [id]);
  const e = d.data;
  const ev = (e?.evidence ?? {}) as Record<string, unknown>;
  const detail = ev.detail as Record<string, unknown> | undefined;
  const error = typeof detail?.error === "string" ? detail.error : null;
  const note = typeof ev.note === "string" ? ev.note : null;
  // How an operation was authorized: by whom, with what decision, or by which rule (the operator records it).
  const approvals = Array.isArray(detail?.approvals) ? (detail.approvals as Array<{ by?: string; role?: string; decision?: string }>) : [];
  const authorization = approvals.length
    ? approvals.map((x) => `${x.decision === "override" ? "Admin Override" : x.decision === "reject" ? "Rejected" : "Approved"} by ${x.by}`).join(" · ")
    : detail?.authorization === "policy" ? "Allowed by an operation policy, no approval needed" : typeof detail?.authorization === "string" ? human(detail.authorization) : null;
  const chain = typeof ev.correlation_id === "string" ? ev.correlation_id : null;
  return (
    <div className="v3-fade border-t bg-card/60 px-5 py-4">
      <ErrorBlock error={d.error} what="this change" />
      {!e && !d.error && <LoadingBlock rows={3} />}
      {e && (
        <div className="flex flex-col gap-4">
          <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1 text-[13px] sm:grid-cols-[auto_1fr_auto_1fr]">
            <dt className="text-muted-foreground">Who</dt><dd>{who(e.actor)}{typeof ev.role === "string" ? ` (${ROLE[ev.role] ?? ev.role} at the time)` : e.actor_type && !["user", "system", "unknown"].includes(e.actor_type) ? ` (${e.actor_type})` : ""}{e.actor_user_id && <span className="block font-mono text-[11px] text-muted-foreground" title="The user's permanent id: it stays the same when the name changes">{e.actor_user_id}</span>}</dd>
            <dt className="text-muted-foreground">When</dt><dd>{when(e.occurred_at)}</dd>
            <dt className="text-muted-foreground">Where</dt><dd>{e.platform === "aws" ? `AWS${e.aws_account ? ` ${e.aws_account}` : ""}${e.region ? ` · ${e.region}` : ""}` : "OpsX"}{e.customer ? ` · ${e.customer}` : ""}</dd>
            <dt className="text-muted-foreground">Result</dt><dd className="flex items-center gap-1.5">{e.result === "failed" ? <CircleX className="size-3.5 text-status-bad" /> : e.result === "succeeded" ? <CircleCheck className="size-3.5 text-status-ok" /> : null}{e.result}{error ? ` · ${error}` : ""}</dd>
            <dt className="text-muted-foreground">Action</dt><dd className="font-mono text-xs [overflow-wrap:anywhere]">{e.action}</dd>
            <dt className="text-muted-foreground">Source</dt><dd>{SOURCE_WORD[e.source] ?? e.source}{typeof ev.origin === "string" ? `, from ${originWord(ev.origin)}` : ""}</dd>
            {e.resources.length > 0 && (<><dt className="text-muted-foreground">Resources</dt><dd className="font-mono text-xs [overflow-wrap:anywhere] sm:col-span-3">{e.resources.map((r) => `${r.type ? `${r.type.replace(/_/g, " ")} ` : ""}${resLabel(r)}`).join(", ")}</dd></>)}
            {authorization && (<><dt className="text-muted-foreground">Approval</dt><dd className="sm:col-span-3">{authorization}</dd></>)}
            {note && (<><dt className="text-muted-foreground">Note</dt><dd className="sm:col-span-3">{note}</dd></>)}
            {typeof detail?.reason === "string" && (<><dt className="text-muted-foreground">Reason</dt><dd className="sm:col-span-3">{detail.reason}</dd></>)}
          </dl>
          <div className="grid gap-3 lg:grid-cols-3">
            <Values label="Before" value={e.before} />
            <Values label="Requested" value={e.requested} />
            <Values label="After" value={e.after} />
          </div>
          {detail && Object.keys(detail).length > 0 && (
            <details className="group text-[13px]">
              <summary className="cursor-pointer text-muted-foreground hover:text-foreground">Recorded evidence</summary>
              <pre className="mt-2 max-h-72 overflow-auto rounded-md border bg-card p-3 font-mono text-xs whitespace-pre-wrap [overflow-wrap:anywhere]">{JSON.stringify(detail, null, 2)}</pre>
            </details>
          )}
          {e.related.length > 0 && (
            <div className="text-[13px]">
              <p className="mb-1 text-xs font-medium text-muted-foreground">Around the same time on the same resources</p>
              <ul className="space-y-0.5 font-mono text-xs">
                {e.related.slice(0, 8).map((r) => <li key={r.id}>{timeOf(r.occurred_at)} · {labelOf(r)} · {r.result} · {who(r.actor)}</li>)}
              </ul>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <SendToManagerButton target={{ kind: "done", activityId: e.id }} />
            {e.change && <Button size="sm" variant="ghost" asChild><Link to={`/changes/${e.change.id}`}>Change request: {e.change.title}</Link></Button>}
            {e.approval_ref && e.category === "change" && <Button size="sm" variant="ghost" asChild><Link to={`/changes/${e.approval_ref}`}>Open the change request</Link></Button>}
            {e.run_id && <Button size="sm" variant="ghost" asChild><Link to="/workflows/activity">Workflow runs</Link></Button>}
            {chain && <Button size="sm" variant="ghost" asChild><Link to={`?correlation=${encodeURIComponent(chain)}&days=365`}>Everything this action did</Link></Button>}
            {lead && <span className="ml-auto font-mono text-[11px] text-muted-foreground" title="This record's place in the hash chain">#{e.id} · {e.hash.slice(0, 12)}</span>}
          </div>
        </div>
      )}
    </div>
  );
}

function Shared({ box, openId, onSeen }: { box: "inbox" | "sent"; openId: string | null; onSeen: () => void }) {
  const d = useLoad(() => api.get<Share[]>(`/change-history/shared?box=${box === "sent" ? "sent" : "inbox"}`), [box]);
  const [open, setOpen] = useState<string | null>(openId);
  const toggle = async (s: Share) => {
    const next = open === s.id ? null : s.id;
    setOpen(next);
    if (next && box === "inbox" && !s.seen_at) {
      await api.post(`/change-history/shared/${s.id}/seen`).catch(() => undefined);
      d.reload();
      onSeen();
    }
  };
  useEffect(() => {
    const s = d.data?.find((x) => x.id === openId);
    if (s && box === "inbox" && !s.seen_at) void api.post(`/change-history/shared/${s.id}/seen`).then(onSeen).catch(() => undefined);
  }, [d.data]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <ErrorBlock error={d.error} what="shared changes" />
      {!d.data && !d.error && <LoadingBlock rows={4} />}
      {d.data && !d.data.length && (
        <EmptyNote title={box === "sent" ? "You haven't sent anything yet" : "Nothing shared with you"}>
          {box === "sent" ? "Use Send to manager next to an action, after a change, or from a record above." : "Engineers' changes and proposals sent to you show here, with their evidence."}
        </EmptyNote>
      )}
      {d.data && d.data.length > 0 && (
        <Section title={box === "sent" ? "Sent by me" : "Shared with me"} description="Newest first. Sending informs; approvals stay with change requests and the operations queue." flush>
          <ul className="divide-y border-t">
            {d.data.map((s) => (
              <li key={s.id}>
                <button type="button" aria-expanded={open === s.id} onClick={() => void toggle(s)} className={cn("grid w-full grid-cols-[minmax(0,auto)_minmax(0,1fr)_16px] items-start gap-3 px-5 py-2.5 text-left text-sm hover:bg-accent", open === s.id && "bg-accent")}>
                  <StatusBadge tone={s.kind === "proposed" ? "info" : (RESULT_TONE[s.evidence.result ?? ""] ?? "unk")} label={s.kind === "proposed" ? "Proposed" : "Done"} />
                  <span className="min-w-0">
                    <span className={cn("text-foreground", box === "inbox" && !s.seen_at ? "font-semibold" : "font-medium")}>{s.title}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {box === "sent" ? `To ${s.to_label}` : `From ${s.from_label}`} · {when(s.created_at)}{s.customer ? ` · ${s.customer}` : ""}
                      {box === "sent" && (s.seen_at ? " · opened" : " · not opened yet")}
                    </span>
                  </span>
                  <ChevronDown className={cn("mt-1 size-4 text-muted-foreground transition-transform duration-(--dur-2) ease-(--ease-out)", open === s.id && "rotate-180")} />
                </button>
                {open === s.id && (
                  <div className="v3-fade flex flex-col gap-4 border-t bg-card/60 px-5 py-4">
                    {s.reason && <p className="text-sm"><span className="text-muted-foreground">{s.kind === "proposed" ? "Why: " : "Note: "}</span>{s.reason}</p>}
                    <EvidenceView e={s.evidence} />
                    <ul className="flex flex-wrap gap-2 text-xs">
                      {s.delivery.map((x, i) => (
                        <li key={i} className={cn("rounded-full px-2 py-0.5 ring-1 ring-inset", x.ok ? "text-status-ok ring-status-ok/30" : "text-status-bad ring-status-bad/30")} title={x.detail}>
                          {x.channel === "opsx" ? "OpsX" : x.channel} · {x.ok ? "delivered" : "not sent"}
                        </li>
                      ))}
                    </ul>
                    {box === "inbox" && s.kind === "proposed" && (
                      <p className="flex items-center gap-2 text-xs text-muted-foreground"><Send className="size-3.5" /> Reply to {s.from_label} directly; for critical work, ask for a change request so the approval is recorded.</p>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
        </Section>
      )}
    </>
  );
}
