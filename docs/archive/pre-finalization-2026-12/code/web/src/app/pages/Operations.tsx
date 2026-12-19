import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { Download, Plus } from "lucide-react";
import { api } from "../../api";
import { useAuth } from "../../auth";
import { useInScope } from "../../scope";
import { customerParam } from "../../scope-url";
import { localZone, Pager, SortHead, useTable } from "../table";
import { useLoad } from "../../ui";
import { fmt, KIND_WORD, ref, windowText, type ChangeRow, type Status } from "../../pages/ChangeShared";
import { Retention } from "../../pages/ChangeManagement";
import { actionLabel, EventDrawer, VisibilityStrip, type Ev, type Facets, type Visibility } from "../../pages/Activity";
import { ChangeDetail } from "../../pages/ChangeDetail";
import { ChangeForm } from "../../pages/ChangeForm";
import { ChangeDecide } from "../../pages/ChangeDecide";
import { TopbarOff } from "../../kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { EmptyNote, ErrorBlock, LoadingBlock, PageHeader, Section, StatStrip, V3Page, ViewTabs } from "../page";
import { StatusBadge, type Tone } from "../status";
import { useCrumb } from "../crumbs";

// Operations (V3). Change requests: "What waits for a decision?" Scheduled: "What is approved, and what still has to
// be done or verified?" History: "What was changed, by whom, decided by whom, with what result?" (GET /api/changes,
// CSV export). Activity log: "What happened, who did it, and what can't OpsX see?" (GET /api/activity, /facets,
// /visibility, /export). Engineers describe a change; a SOC lead or admin who didn't write it decides. Approval never
// runs anything on a customer system and never mutes alerts by itself. Activity without an approved change is
// labelled as such, never as "unauthorized".

function OperationsFrame({ title, tone, sub, actions, children }: { title: ReactNode; tone?: Tone; sub?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <V3Page>
      <PageHeader title={title} tone={tone} sub={sub} actions={actions} />
      <ViewTabs />
      {children}
    </V3Page>
  );
}

const STATUS_TONE: Record<Status, Tone> = {
  draft: "unk",
  requested: "warn",
  changes_requested: "warn",
  approved: "info",
  scheduled: "info",
  rejected: "bad",
  implemented: "info",
  verified: "ok",
  verification_failed: "bad",
  cancelled: "unk",
  closed: "ok",
  done: "info",
};
const RISK_TONE: Record<string, Tone> = { low: "ok", medium: "warn", high: "bad" };

// ---------------------------------------------------------------------------------------------------------------
// Change requests, scheduled, history

type Section = "pending" | "scheduled" | "history";

export function ChangesPage({ section }: { section: Section }) {
  const [params] = useSearchParams();
  // Old links (search, other pages) open one change with ?id=.
  if (params.get("id")) return <Navigate to={`/changes/${params.get("id")}`} replace />;
  return <Changes key={section} section={section} />;
}

function Changes({ section }: { section: Section }) {
  const me = useAuth().me?.user;
  const lead = me?.role === "admin" || me?.role === "soc_lead";
  const navigate = useNavigate();
  const inScope = useInScope();
  const [status, setStatus] = useState("");
  const [customer, setCustomer] = useState("");
  const [risk, setRisk] = useState("");
  const [text, setText] = useState("");
  // History: a date range on when requests were submitted (server-side), and the same filters in the CSV.
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const range = new URLSearchParams({
    ...(section === "history" && from ? { from: new Date(from).toISOString() } : {}),
    ...(section === "history" && to ? { to: new Date(`${to}T23:59:59`).toISOString() } : {}),
  }).toString();
  const all = useLoad(() => api.get<{ requests: ChangeRow[] }>(`/changes${range ? `?${range}` : ""}`), [range]);
  const rows = useMemo(() => (all.data?.requests ?? []).filter((r) => inScope(r.customer_id)), [all.data, inScope]);
  const waiting = rows.filter((r) => r.status === "requested");
  const forMe = waiting.filter((r) => r.requested_by !== me?.id);
  const mineOpen = rows.filter((r) => r.section === "drafts" && r.requested_by === me?.id);
  const scheduled = rows.filter((r) => r.section === "scheduled");
  const now = Date.now();
  const inWindow = scheduled.filter((r) => r.window_start && r.window_end && now >= Date.parse(r.window_start) && now <= Date.parse(r.window_end));
  const toVerify = scheduled.filter((r) => r.status === "implemented" || r.status === "done" || r.status === "verification_failed");
  const base = section === "pending" ? waiting : section === "scheduled" ? scheduled : rows;
  const approvedOpen = scheduled.filter((r) => r.status === "approved" || r.status === "scheduled").length;
  // Nothing at all to show in this section: the empty note alone says so, no strip of zeros above it.
  const quiet =
    base.length === 0 &&
    (section === "pending" ? !mineOpen.length && !approvedOpen && !toVerify.length && !(lead ? forMe.length : waiting.length) : section === "scheduled");
  const q = text.trim().toLowerCase();
  const shown = base
    .filter((r) => section !== "history" || !status || r.status === status)
    .filter((r) => !customer || (r.customer_name ?? "No customer") === customer)
    .filter((r) => !risk || r.risk === risk)
    .filter((r) => !q || `${ref(r.number)} ${r.title} ${r.reason} ${r.customer_name ?? ""} ${(r.targets ?? []).map((t) => t.name).join(" ")} ${r.requested_by_name ?? ""}`.toLowerCase().includes(q));
  const customers = [...new Set(base.map((r) => r.customer_name ?? "No customer"))].sort();
  // 50 a page; newest submitted first; number, status, window and submitted time sort (app/table.tsx).
  const table = useTable(
    shown,
    (r, k) => (k === "number" ? r.number : k === "status" ? r.label : k === "window" ? r.window_start : (r.submitted_at ?? r.requested_at)),
    { initial: { key: "submitted", dir: "desc" }, resetOn: [status, customer, risk, text, range, section] },
  );
  const title =
    section === "pending"
      ? !all.data
        ? "Change requests"
        : waiting.length
          ? `${lead ? forMe.length : waiting.length} change${(lead ? forMe.length : waiting.length) === 1 ? "" : "s"} wait${(lead ? forMe.length : waiting.length) === 1 ? "s" : ""} for ${lead ? "your" : "a"} decision`
          : "Nothing waits for a decision"
      : section === "scheduled"
        ? !all.data
          ? "Scheduled changes"
          : inWindow.length
            ? `${inWindow.length} change${inWindow.length === 1 ? "" : "s"} in the window now`
            : scheduled.length
              ? `${scheduled.length} approved change${scheduled.length === 1 ? "" : "s"} open`
              : "No approved change open"
        : "Change history";
  return (
    <OperationsFrame
      title={title}
      tone={section === "pending" && waiting.length ? "warn" : section === "scheduled" && inWindow.length ? "warn" : undefined}
      sub="Engineers describe a change and its affected resources; a SOC lead or admin who didn't write it decides. Approval never runs anything on a customer system and never mutes alerts by itself."
      actions={me?.role !== "viewer" && <Button asChild><Link to="/changes/new"><Plus /> New change request</Link></Button>}
    >
      <ErrorBlock error={all.error} what="change requests" />
      {!all.data && !all.error && <LoadingBlock rows={6} />}
      {all.data && (
        <>
          {section === "pending" && !quiet && (
            <StatStrip
              items={[
                { label: lead ? "Waiting for your decision" : "Waiting for a decision", value: lead ? forMe.length : waiting.length, tone: (lead ? forMe.length : waiting.length) ? "warn" : "ok", note: lead ? "you can't decide your own requests" : "a SOC lead or admin decides" },
                { label: "Your drafts and returned", value: mineOpen.length, tone: mineOpen.length ? "warn" : undefined, note: "continue or change and resubmit" },
                { label: "Approved, not yet done", value: approvedOpen, note: "in Scheduled changes", to: "/changes/scheduled" },
                { label: "Waiting for verification", value: toVerify.length, tone: toVerify.length ? "info" : undefined, note: "implemented, not yet proven", to: "/changes/scheduled" },
              ]}
            />
          )}
          {section === "scheduled" && !quiet && (
            <StatStrip
              items={[
                { label: "Approved, no window yet", value: scheduled.filter((r) => r.status === "approved").length, note: "needs a time" },
                { label: "Scheduled", value: scheduled.filter((r) => r.status === "scheduled").length, note: "with a window" },
                { label: "In the window now", value: inWindow.length, tone: inWindow.length ? "warn" : undefined, note: "being carried out" },
                { label: "Implemented, to verify", value: toVerify.length, tone: toVerify.some((r) => r.status === "verification_failed") ? "bad" : toVerify.length ? "info" : undefined, note: "or close" },
              ]}
            />
          )}
          {section === "pending" && mineOpen.length > 0 && (
            <Section title="Your drafts and returned requests" flush className="border-status-warn/40">
              <ul className="divide-y border-t">
                {mineOpen.map((r) => (
                  <li key={r.id} className="flex flex-wrap items-center gap-3 px-5 py-2.5 text-sm">
                    <StatusBadge tone={STATUS_TONE[r.status] ?? "unk"} label={r.label} />
                    <Link to={`/changes/${r.id}`} className="min-w-0 flex-1 hover:underline"><span className="font-mono text-xs">{ref(r.number)}</span> {r.title}</Link>
                    <span className="text-xs text-muted-foreground">updated {fmt(r.updated_at)}</span>
                    <Button asChild size="sm" variant="outline"><Link to={`/changes/${r.id}/edit`}>{r.status === "draft" ? "Continue" : "Change and resubmit"}</Link></Button>
                  </li>
                ))}
              </ul>
            </Section>
          )}
          {section === "history" && (
            <div className="flex flex-wrap items-end gap-3">
              <label className="grid gap-1 text-sm"><span className="text-muted-foreground">Submitted from</span><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="h-9" /></label>
              <label className="grid gap-1 text-sm"><span className="text-muted-foreground">to</span><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="h-9" /></label>
              <Button variant="outline" asChild><a href={`/api/changes/export.csv${range ? `?${range}` : ""}`}><Download /> Download CSV</a></Button>
            </div>
          )}
          {base.length === 0 && section !== "history" ? (
            <EmptyNote
              title={section === "pending" ? (quiet ? "No request open" : "No request waits for a decision") : "No approved change open"}
              action={<Button asChild size="sm" variant="outline"><Link to="/changes/history">Change history</Link></Button>}
            >
              {section === "pending"
                ? quiet
                  ? "No draft or returned request, nothing approved but not done, nothing to verify. Submitted requests appear here until a SOC lead or admin decides."
                  : "Submitted requests appear here until a SOC lead or admin decides."
                : "Approved changes stay here until they are implemented, verified and closed."}
            </EmptyNote>
          ) : (
            <Section
              title={section === "pending" ? "Waiting for a decision" : section === "scheduled" ? "Approved and open" : "All changes"}
              description={`${shown.length} of ${base.length}`}
              action={<Input type="search" aria-label="Search number, title, resource, person" placeholder="Search number, title, resource, person" className="h-8 w-64" value={text} onChange={(e) => setText(e.target.value)} />}
              flush
            >
              <div className="flex flex-wrap gap-2 px-5 pb-3">
                {section === "history" && (
                  <select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)} className="h-8 rounded-md border bg-transparent px-2 text-sm">
                    <option value="">Any status</option>
                    {[["verified", "Verified"], ["closed", "Closed"], ["implemented", "Implemented"], ["rejected", "Rejected"], ["cancelled", "Cancelled"]].map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select>
                )}
                <select aria-label="Customer" value={customer} onChange={(e) => setCustomer(e.target.value)} className="h-8 rounded-md border bg-transparent px-2 text-sm">
                  <option value="">All customers</option>
                  {customers.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
                <select aria-label="Risk" value={risk} onChange={(e) => setRisk(e.target.value)} className="h-8 rounded-md border bg-transparent px-2 text-sm">
                  <option value="">Any risk</option>
                  {["low", "medium", "high"].map((x) => <option key={x} value={x}>{x[0]!.toUpperCase() + x.slice(1)}</option>)}
                </select>
              </div>
              {shown.length === 0 ? (
                <p className="px-5 text-sm text-muted-foreground">Nothing matches.</p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <SortHead table={table} k="number" first="desc" className="pl-5">Change</SortHead>
                      <SortHead table={table} k="status">Status</SortHead>
                      <TableHead>Type · risk</TableHead>
                      <SortHead table={table} k="window">Window</SortHead>
                      <SortHead table={table} k="submitted" first="desc" className="pr-5">{section === "history" ? "Requested · decided by" : "Requested by"}</SortHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {table.rows.map((r) => (
                      <TableRow key={r.id} className="cursor-pointer" onClick={() => navigate(`/changes/${r.id}`)}>
                        <TableCell className="max-w-96 min-w-64 pl-5 whitespace-normal">
                          <Link to={`/changes/${r.id}`} onClick={(e) => e.stopPropagation()} className="font-medium hover:underline">
                            <span className="font-mono text-xs">{ref(r.number)}</span> {r.title}
                          </Link>
                          <div className="text-xs text-muted-foreground">
                            {(r.targets ?? []).length ? (
                              <>
                                {(r.targets ?? []).slice(0, 2).map((t, i) => <span key={i}>{i > 0 && " · "}{KIND_WORD[t.kind] ?? t.kind} {t.name}</span>)}
                                {(r.targets ?? []).length > 2 && ` · +${(r.targets ?? []).length - 2}`}
                              </>
                            ) : "no resource"}
                            {r.customer_name ? ` · ${r.customer_name}` : ""}
                          </div>
                        </TableCell>
                        <TableCell><StatusBadge tone={STATUS_TONE[r.status] ?? "unk"} label={r.label} /></TableCell>
                        <TableCell className="text-sm">
                          {r.change_type ?? "—"} {r.risk && <StatusBadge tone={RISK_TONE[r.risk] ?? "unk"} label={r.risk} className="ml-1" />}
                        </TableCell>
                        <TableCell className="text-sm">{windowText(r.window_start, r.window_end)}</TableCell>
                        <TableCell className="pr-5 text-sm">
                          {r.requested_by_name ?? "—"}
                          {section === "history" && r.decided_by_name ? ` · ${r.decided_by_name}` : ""}
                          <span className="block text-xs text-muted-foreground">{fmt(r.submitted_at ?? r.requested_at)}</span>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
              <div className="flex flex-wrap items-center justify-between gap-2 px-5 pt-3">
                <span className="text-xs text-muted-foreground">Times in {localZone()}.</span>
                <Pager table={table} noun="changes" className="flex-1 justify-end" />
              </div>
            </Section>
          )}
          {section === "history" && <div className="legacy"><Retention admin={me?.role === "admin"} /></div>}
        </>
      )}
    </OperationsFrame>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// One change: detail, new / edit form, decide (email link). The existing pages inside the Operations frame; their
// own title stays, the old top bar is switched off. Same APIs, approval rules and audit.

export function ChangeShell({ page }: { page: "detail" | "form" | "decide" }) {
  const { pathname } = useLocation();
  useCrumb(page === "form" ? (pathname.endsWith("/new") ? "New change request" : "Edit change request") : page === "decide" ? "Decision" : "Change request");
  return (
    <V3Page>
      <div className="legacy">
        <TopbarOff.Provider value={true}>{page === "detail" ? <ChangeDetail /> : page === "form" ? <ChangeForm /> : <ChangeDecide />}</TopbarOff.Provider>
      </div>
    </V3Page>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Activity log

const SOURCE_WORD: Record<string, string> = { opsx: "OpsX", aws_cloudtrail: "AWS API call", aws_change: "AWS change seen", workflow: "Workflow run", change_verify: "Change check" };
const CATEGORY_WORD: Record<string, string> = {
  aws_call: "AWS API calls (CloudTrail)",
  aws_config: "AWS configuration changes",
  opsx: "OpsX actions",
  view: "Resources viewed",
  workflow: "Workflows",
  change: "Change Management",
  access: "Sign-in & users",
};
const RESULT_TONE: Record<string, Tone> = { succeeded: "ok", failed: "bad", partial: "warn", cancelled: "unk", pending: "info", unknown: "unk" };
const PERIODS = [
  { d: 1, label: "Last 24 hours" },
  { d: 7, label: "Last 7 days" },
  { d: 30, label: "Last 30 days" },
  { d: 90, label: "Last 90 days" },
  { d: 365, label: "Last 365 days" },
];
const FILTER_KEYS = ["q", "days", "category", "result", "actor", "account", "region", "customer", "approval", "resource", "routine"] as const;
const dayOf = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
const timeOf = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
const who = (a: string | null) => (a ? (a.match(/assumed-role\/([^/]+)\/(.+)$/)?.slice(1).join(" / ") ?? (a.startsWith("arn:") ? a.split(":").pop() : a) ?? a) : "Not recorded by this source");
const resLabel = (r: Ev["resources"][number]) => r.name || (r.type && /^[0-9a-f-]{36}$/i.test(r.id) ? r.type.replace(/_/g, " ") : r.id);
function query(sp: URLSearchParams): URLSearchParams {
  const p = new URLSearchParams();
  for (const k of FILTER_KEYS) {
    // The customer is the app-wide one from the address: only a real id goes to the API ("all" means no filter).
    const v = k === "customer" ? customerParam(sp) : sp.get(k);
    if (v && k !== "days" && k !== "routine") p.set(k, v);
  }
  // Routine AWS calls (agent check-ins) are hidden unless asked for (?routine=show); GET /activity/routine counts them.
  if (sp.get("routine") !== "show") p.set("routine", sp.get("routine") === "only" ? "only" : "hide");
  p.set("from", new Date(Date.now() - Number(sp.get("days") ?? 7) * 86_400_000).toISOString());
  return p;
}

export function ActivityPage() {
  const me = useAuth().me?.user;
  const lead = me?.role === "admin" || me?.role === "soc_lead";
  const [sp, setSp] = useSearchParams();
  const [q, setQ] = useState(sp.get("q") ?? "");
  const [open, setOpen] = useState<string | null>(sp.get("event"));
  const [more, setMore] = useState<Ev[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const key = FILTER_KEYS.map((k) => sp.get(k) ?? "").join("|");
  const p = useMemo(() => query(sp), [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const d = useLoad(() => api.get<{ rows: Ev[]; next: string | null }>(`/activity?${p}`), [p]);
  const vis = useLoad(() => api.get<Visibility>("/activity/visibility"), []);
  const facets = useLoad(() => api.get<Facets>("/activity/facets"), []);
  const routine = useLoad(() => {
    const r = new URLSearchParams(p);
    r.delete("routine");
    return api.get<{ total: number; calls: Array<{ action: string; n: number; what: string }> }>(`/activity/routine?${r}`).catch(() => null);
  }, [p]);
  useEffect(() => {
    setMore([]);
    setNext(d.data?.next ?? null);
  }, [d.data]);
  const set = (k: string, v: string) => {
    const n = new URLSearchParams(sp);
    if (v) n.set(k, v);
    // The customer filter is the app-wide customer (scope-url.ts): "All" is written out, or the address would refill it.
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
  const f = facets.data;
  // The customer is the app-wide one (header), so it is not a page filter here and "Clear filters" keeps it.
  const active = FILTER_KEYS.some((k) => k !== "days" && k !== "customer" && sp.get(k));
  const failed = rows.filter((e) => e.result === "failed").length;
  const noChange = rows.filter((e) => e.platform === "aws" && e.category === "aws_call" && !e.change).length;
  const sel = (label: string, k: string, options: Array<[string, string]>) => (
    <select aria-label={label} value={(k === "customer" ? customerParam(sp) : sp.get(k)) ?? ""} onChange={(e) => set(k, e.target.value)} className="h-9 max-w-56 truncate rounded-md border bg-transparent px-2 text-sm">
      {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
    </select>
  );
  return (
    <OperationsFrame
      title="Activity log"
      sub="Every action through OpsX, AWS API calls from CloudTrail, the configuration changes OpsX confirmed, workflow runs and change checks, in one timeline. A record only says what its source can prove."
      actions={
        <>
          <Button variant="outline" size="sm" asChild><a href={`/api/activity/export?${p}&format=csv`}><Download /> CSV</a></Button>
          <Button variant="outline" size="sm" asChild><a href={`/api/activity/export?${p}&format=json`}><Download /> JSON</a></Button>
        </>
      }
    >
      <div className="legacy"><VisibilityStrip v={vis.data} error={vis.error} lead={lead} /></div>
      <form className="flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); set("q", q.trim()); }}>
        <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Action, person, resource or customer" aria-label="Search activity" className="h-9 min-w-56 flex-1" />
        <Button type="submit" size="sm" variant="outline" className="h-9">Search</Button>
        <select aria-label="Period" value={sp.get("days") ?? "7"} onChange={(e) => set("days", e.target.value)} className="h-9 rounded-md border bg-transparent px-2 text-sm">
          {PERIODS.map((x) => <option key={x.d} value={x.d}>{x.label}</option>)}
        </select>
        {sel("Kind", "category", [["", "All kinds"], ...Object.entries(CATEGORY_WORD).filter(([k]) => lead || k !== "access")])}
        {sel("Result", "result", [["", "Any result"], ...Object.keys(RESULT_TONE).map((k) => [k, k[0]!.toUpperCase() + k.slice(1)] as [string, string])])}
        {sel("Approval", "approval", [["", "Any approval"], ["linked", "Covered by an approved change"], ["none", "AWS calls with no approved change"]])}
        {f && f.actors.length > 0 && sel("Who", "actor", [["", "Anyone"], ...f.actors.map((a) => [a, who(a)] as [string, string])])}
        {f && f.accounts.length > 0 && sel("AWS account", "account", [["", "All accounts"], ...f.accounts.map((a) => [a, a] as [string, string])])}
        {f && f.regions.length > 0 && sel("Region", "region", [["", "All Regions"], ...f.regions.map((a) => [a, a] as [string, string])])}
        {f && f.customers.length > 0 && sel("Customer", "customer", [["", "All customers"], ...f.customers.map((c) => [c.id, c.name] as [string, string])])}
        {sp.get("resource") && <Button type="button" size="sm" variant="outline" className="h-9" onClick={() => set("resource", "")}>Resource {sp.get("resource")} ✕</Button>}
        {active && (
          <Button type="button" size="sm" variant="ghost" className="h-9" onClick={() => { setQ(""); const keep = new URLSearchParams(); for (const k of ["days", "customer", "hours"]) if (sp.get(k)) keep.set(k, sp.get(k)!); setSp(keep, { replace: true }); }}>
            Clear filters
          </Button>
        )}
      </form>
      {routine.data && routine.data.total > 0 && (
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border bg-card px-3 py-2 text-sm">
          <span className="text-muted-foreground">
            {sp.get("routine") === "show" ? "Showing" : "Hiding"} {routine.data.total} routine AWS call{routine.data.total === 1 ? "" : "s"}:{" "}
            {routine.data.calls.slice(0, 3).map((c) => `${c.what} (${c.action}) ×${c.n}`).join(", ")}
            {routine.data.calls.length > 3 ? ` and ${routine.data.calls.length - 3} more` : ""}.
          </span>
          <button type="button" className="text-primary hover:underline" onClick={() => set("routine", sp.get("routine") === "show" ? "" : "show")}>
            {sp.get("routine") === "show" ? "Hide them" : "Show them"}
          </button>
        </p>
      )}
      <ErrorBlock error={d.error} what="the activity log" />
      {!d.data && !d.error && <LoadingBlock rows={6} />}
      {d.data && (
        // Failed and no-change count only the records loaded so far: with older ones still on the server they are a floor.
        <StatStrip
          items={[
            { label: "Records shown", value: rows.length, note: next ? "more are older: load them below" : "all in this period" },
            { label: "Failed", value: next ? `${failed}+` : failed, tone: failed ? "bad" : next ? "unk" : "ok", note: `refused or errored, as the source reports${next ? ` · among the ${rows.length} loaded, older not counted yet` : ""}` },
            { label: "AWS calls with no approved change", value: next ? `${noChange}+` : noChange, tone: noChange ? "warn" : undefined, note: `not covered by a change, not 'unauthorized'${next ? ` · among the ${rows.length} loaded` : ""}` },
          ]}
        />
      )}
      {d.data && !rows.length && (
        <EmptyNote title={active ? "No activity matches these filters" : "No activity in this period"}>
          {vis.data && !vis.data.copied.length ? "OpsX hasn't copied any activity yet; the worker does it every minute." : "Try a longer period. Activity a source didn't record can't appear here: see what this log can see above."}
        </EmptyNote>
      )}
      {days.map(([label, items]) => (
        <Section key={label} title={label} description={`${items.length} record${items.length === 1 ? "" : "s"}`} flush>
          <ul className="divide-y border-t">
            {items.map((e) => (
              <li key={e.id}>
                <button type="button" onClick={() => setOpen(e.id)} className={cn("grid w-full grid-cols-[52px_auto_1fr] items-start gap-3 px-5 py-2.5 text-left text-sm transition-colors hover:bg-accent", open === e.id && "bg-accent")}>
                  <span className="font-mono text-xs text-muted-foreground tabular-nums">{timeOf(e.occurred_at)}</span>
                  <StatusBadge tone={RESULT_TONE[e.result] ?? "unk"} label={e.result} />
                  <span className="min-w-0">
                    <span className="font-medium text-foreground">{actionLabel(e)}</span>
                    {e.resources.length > 0 && <span className="ml-1.5 font-mono text-xs [overflow-wrap:anywhere]">{e.resources.slice(0, 2).map(resLabel).join(", ")}</span>}
                    <span className="block truncate text-xs text-muted-foreground">
                      {SOURCE_WORD[e.source] ?? e.source} · {who(e.actor)}
                      {e.aws_account && ` · ${e.aws_account}`}
                      {e.region && ` · ${e.region}`}
                      {e.customer && ` · ${e.customer}`}
                      {e.change && ` · change: ${e.change.title}`}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </Section>
      ))}
      {next && <Button variant="outline" size="sm" className="self-start" disabled={loadingMore} onClick={() => void loadMore()}>{loadingMore ? "Loading…" : "Show older activity"}</Button>}
      {rows.length > 0 && <p className="text-xs text-muted-foreground">Times in {localZone()}.</p>}
      {open && <div className="legacy"><EventDrawer id={open} onClose={() => setOpen(null)} onOpen={setOpen} /></div>}
    </OperationsFrame>
  );
}
