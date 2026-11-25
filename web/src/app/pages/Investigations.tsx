import { useState, type FormEvent, type ReactNode } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { ChevronRight, ShieldCheck } from "lucide-react";
import { api, when } from "../../api";
import { useAuth } from "../../auth";
import { useInScope, useScope } from "../../scope";
import { useLoad } from "../../ui";
import { SIDE_LABEL, type CauseOption, type CauseSide } from "../../pages/Known";
import { LEVEL_LABEL, ref, who, type Situation } from "../../pages/Situations";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { EmptyNote, ErrorBlock, Kpi, LinkTabs, LoadingBlock, Meter, PageHeader, Section, V3Page } from "../page";
import { ago, agoText, StatusBadge, StatusIcon, toneOf, type Tone } from "../status";
import { problems as nProblems, PROBLEM_DEFINITION, splitOpen, type Problem, type ProblemState } from "../problems";
import { useProblems } from "../problems-context";
import { ProblemPanel } from "./ProblemPanel";

// Investigations (V3). Open alarms: "What failed, and what should I open first?" One row per problem (a situation
// groups related alarms under one probable cause); every alarm is one click below. Situations: "Which problems share
// one cause, and who is handling them?" Owner APIs: GET /api/situations, /api/issues; writes POST /api/maintenance,
// /api/maintenance/:id/end (leads), /api/situations/:id/cause (engineers, after a verified recovery).
// Acknowledged is not recovered: recovery needs consecutive healthy checks.

const TABS = [
  { label: "Open alarms", to: "/issues" },
  { label: "Situations & maintenance", to: "/issues/situations" },
  { label: "Delivery check", to: "/telemetry/delivery" },
];

export function InvestigationsFrame({ title, tone, sub, actions, children }: { title: ReactNode; tone?: Tone; sub?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  const { pathname } = useLocation();
  return (
    <V3Page>
      <PageHeader eyebrow="Investigations" title={title} tone={tone} sub={sub} actions={actions} />
      <LinkTabs label="Investigation views" tabs={TABS.map((t) => ({ ...t, active: pathname === t.to }))} />
      {children}
    </V3Page>
  );
}

type State = ProblemState;
type Row = Problem;

const STATE_LABEL: Record<State, string> = { active: "Active", recovering: "Recovering", resolved: "Resolved" };
const cap = (s: string) => (s ? `${s[0]!.toUpperCase()}${s.slice(1)}` : s);

// Median minutes from opening to verified recovery, for problems that closed in the window.
function medianRecovery(rows: Row[], cutoff: number): string | null {
  const m = rows
    .filter((r) => r.state === "resolved" && r.closed && new Date(r.opened).getTime() > cutoff)
    .map((r) => (new Date(r.closed!).getTime() - new Date(r.opened).getTime()) / 60_000)
    .sort((a, b) => a - b);
  if (!m.length) return null;
  const v = Math.round(m[Math.floor(m.length / 2)]!);
  return v < 60 ? `${v} min` : `${Math.floor(v / 60)} h ${v % 60} min`;
}

export function AlarmsPage() {
  const { scope, customer, hours } = useScope();
  // The shared open-problem list (app/problems.ts): the same rows the sidebar, header and Command Center count.
  const prob = useProblems();
  const [state, setState] = useState<State>("active");
  const [severity, setSeverity] = useState("");
  const [area, setArea] = useState("");
  const [owner, setOwner] = useState("");
  const [text, setText] = useState("");
  const rows = prob.rows ?? [];
  // The open side panel lives in the address (?open=<problem>), so Back closes it and a link opens it.
  const [params, setParams] = useSearchParams();
  const openKey = params.get("open");
  const opened = rows.find((r) => r.key === openKey) ?? null;
  const openPanel = (key: string | null) =>
    setParams(
      (p) => {
        const n = new URLSearchParams(p);
        if (key) n.set("open", key);
        else n.delete("open");
        return n;
      },
      { replace: !key || !!openKey }, // opening from the list adds a Back step; switching or closing doesn't
    );
  const scoped = rows.filter((r) => !scope || r.customerId === scope || !r.customerId);
  const cutoff = Date.now() - hours * 3_600_000;
  const inWindow = (r: Row) => r.state !== "resolved" || new Date(r.opened).getTime() > cutoff;
  const q = text.trim().toLowerCase();
  const shown = scoped
    .filter((r) => r.state === state && inWindow(r))
    .filter((r) => !severity || r.condition === severity)
    .filter((r) => !area || r.area === area)
    .filter((r) => !owner || (r.owner ?? "") === owner)
    .filter((r) => !q || [r.title, r.customer, ref(r.situationId ?? "") ?? "", ...r.alarms.map((a) => a.title)].some((x) => x.toLowerCase().includes(q)))
    .sort((a, b) => Number(b.condition === "broken") - Number(a.condition === "broken") || new Date(a.opened).getTime() - new Date(b.opened).getTime());
  const count = (s: State) => scoped.filter((r) => r.state === s && inWindow(r)).length;
  // Of those, the ones counted as this scope's problems (the rest are shared or AWS alarms, listed but not counted).
  const counted = (s: State) =>
    scoped.filter((r) => r.state === s && inWindow(r) && r.source !== "aws" && (!scope || r.customerId === scope)).length;
  const split = splitOpen(rows, scope);
  const open = scope ? split.own : [...split.own, ...split.shared];
  const active = open.filter((r) => r.state === "active");
  const broken = active.filter((r) => r.condition === "broken").length;
  const untaken = active.filter((r) => !r.owner && !r.acknowledged).length;
  const owners = [...new Set(scoped.flatMap((r) => (r.owner ? [r.owner] : [])))];
  const median = medianRecovery(scoped, cutoff);
  // The sidebar counts problems too; alarms are the checks inside them. Say both.
  const openAlarms = (prob.issues?.open ?? []).filter((a) => a.kind !== "aws" && (scope ? a.customer_id === scope : true)).length;
  const awsNote = split.aws.length
    ? ` ${split.aws.length} AWS alarm${split.aws.length === 1 ? " is" : "s are"} listed too, counted once with the AWS conditions.`
    : "";
  const loading = !prob.rows;
  const checkedAgo = prob.checkedAt ? ago(prob.checkedAt.toISOString()) : null;
  const checked = !checkedAgo ? "not read yet" : checkedAgo === "now" ? "read just now" : `read ${checkedAgo} ago`;
  const windowWord = hours === 168 ? "7 days" : `${hours} h`;
  return (
    <InvestigationsFrame
      title={
        loading
          ? "Open alarms"
          : open.length
            ? `${nProblems(open.length)} open${customer ? ` for ${customer.name}` : ""}`
            : `No open problems${customer ? ` for ${customer.name}` : ""}`
      }
      tone={loading ? undefined : broken ? "bad" : open.length ? "warn" : scope && split.shared.length ? "warn" : "ok"}
      sub={
        loading ? undefined : <span title={PROBLEM_DEFINITION}>
          {scope
            ? `Scope: ${customer?.name ?? "this customer"}'s own problems${split.shared.length ? `; ${split.shared.length} shared problem${split.shared.length === 1 ? "" : "s"} listed too, marked Shared, not counted` : ""}`
            : `Scope: all customers (${split.own.length}) and shared (${split.shared.length})`}
          {" · "}
          {checked}.{awsNote} A situation groups related alarms under one probable cause, which stays a hypothesis until an engineer confirms it.
        </span>
      }
    >
      <ErrorBlock error={prob.error} what="alarms" />
      {loading && !prob.error && <LoadingBlock rows={6} />}
      {!loading && (
        <>
          <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
            <Kpi label="Active" value={active.length} tone={broken ? "bad" : active.length ? "warn" : "ok"} title={PROBLEM_DEFINITION} note={`${openAlarms} open alarm${openAlarms === 1 ? "" : "s"} inside · ${broken} broken · ${active.length - broken} degraded or unknown`} />
            <Kpi label="Not taken yet" value={untaken} tone={untaken ? "warn" : "ok"} note="nobody acknowledged or assigned" />
            <Kpi label="Recovering" value={open.length - active.length} tone={open.length - active.length ? "info" : undefined} note="still open: healthy checks adding up, not verified yet" />
            <Kpi label="Median to verified recovery" value={median ?? "—"} note={median ? `problems opened in the last ${windowWord}` : `no verified recovery in the last ${windowWord}`} />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div role="group" aria-label="State" className="flex h-9 rounded-md border p-0.5">
              {(["active", "recovering", "resolved"] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  aria-pressed={state === s}
                  onClick={() => setState(s)}
                  className={cn("rounded px-3 text-sm text-muted-foreground transition-colors duration-(--dur-1) hover:text-foreground", state === s && "bg-accent text-foreground")}
                >
                  {STATE_LABEL[s]}{" "}
                  <span className="tabular-nums" title={count(s) > counted(s) ? `${counted(s)} counted, plus ${count(s) - counted(s)} shared or AWS listed but not counted` : undefined}>
                    ({counted(s)}{count(s) > counted(s) ? ` + ${count(s) - counted(s)}` : ""})
                  </span>
                </button>
              ))}
            </div>
            <Select label="Condition" value={severity} onChange={setSeverity} options={[["", "All conditions"], ["broken", "Broken"], ["degraded", "Degraded"], ["unknown", "Unknown"]]} />
            <Select label="Area" value={area} onChange={setArea} options={[["", "All areas"], ["Telemetry", "Telemetry"], ["Splunk Operations", "Splunk Operations"], ["AWS Operations", "AWS Operations"]]} />
            <Select label="Assigned engineer" value={owner} onChange={setOwner} options={[["", "Anyone"], ...owners.map((o) => [o, o] as [string, string])]} />
            <Input type="search" aria-label="Search alarms" placeholder="Search host, log type, customer, S-number…" className="h-9 min-w-56 flex-1" value={text} onChange={(e) => setText(e.target.value)} />
          </div>
          {shown.length === 0 && state === "active" && !q && !severity && !area && !owner ? (
            <div className="v3-fade flex flex-wrap items-start gap-3 rounded-xl border bg-card p-4">
              <StatusIcon tone="ok" className="mt-0.5 size-5" />
              <div className="min-w-0 flex-1 space-y-1 text-sm">
                <p className="font-medium text-foreground">No active problems{scope ? " for this customer" : ""}.</p>
                <p className="text-muted-foreground">
                  {count("recovering")} recovering · {count("resolved")} resolved in the last {windowWord}
                  {median ? ` · median ${median} from opening to verified recovery` : ""}. No open problem is not proof of health: Blind spots lists what OpsX can't verify.
                </p>
              </div>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" onClick={() => setState("resolved")}>History</Button>
                <Button size="sm" variant="outline" asChild><Link to="/telemetry/blindspots">Blind spots</Link></Button>
              </div>
            </div>
          ) : shown.length === 0 ? (
            <EmptyNote title="Nothing matches">Change the filters. Resolved problems follow the time window at the top.</EmptyNote>
          ) : (
            <ul className="grid grid-cols-1 gap-3 xl:grid-cols-2">
              {shown.map((r) => (
                <ProblemCard key={r.key} r={r} selected={r.key === openKey} onOpen={() => openPanel(r.key)} />
              ))}
            </ul>
          )}
        </>
      )}
      {openKey && prob.rows && !opened && (
        <p role="status" className="text-sm text-muted-foreground">
          The problem in this link isn't in the current list (it may have closed more than 24 h ago).{" "}
          <button type="button" className="text-primary hover:underline" onClick={() => openPanel(null)}>Dismiss</button>
        </p>
      )}
      <ProblemPanel problem={opened} onClose={() => openPanel(null)} />
    </InvestigationsFrame>
  );
}

function Select({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: Array<[string, string]> }) {
  return (
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className="h-9 rounded-md border bg-transparent px-2 text-sm transition-colors hover:border-muted-foreground/50">
      {options.map(([v, l]) => (
        <option key={v} value={v}>{l}</option>
      ))}
    </select>
  );
}

function ProblemCard({ r, selected, onOpen }: { r: Row; selected: boolean; onOpen: () => void }) {
  const tone: Tone = r.state === "resolved" ? "ok" : r.state === "recovering" ? "info" : toneOf(r.condition);
  const label = r.state === "resolved" ? "Recovered" : r.state === "recovering" ? "Recovering" : undefined;
  const openFor = ago(r.opened);
  return (
    <li
      className={cn(
        "group/card flex flex-col gap-3 rounded-xl border border-l-4 bg-card p-4 transition-[border-color,box-shadow,translate] duration-(--dur-1) ease-(--ease-out) hover:-translate-y-0.5 hover:shadow-md",
        selected && "ring-2 ring-primary/60",
        tone === "bad" ? "border-l-status-bad" : tone === "warn" ? "border-l-status-warn" : tone === "info" ? "border-l-status-info" : tone === "ok" ? "border-l-status-ok" : "border-l-status-unknown",
      )}
    >
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
            {r.source === "aws" ? (
              <Badge variant="outline" className="h-4 shrink-0 px-1 text-[10px]" title="An OpsX alarm on AWS facts: counted once, with the AWS conditions, not as a problem">
                AWS
              </Badge>
            ) : (
              !r.customerId && (
                <Badge variant="outline" className="h-4 shrink-0 px-1 text-[10px]" title="Not owned by one customer: never counted as one customer's problem">
                  Shared
                </Badge>
              )
            )}
            <span className="truncate">
              {r.customer} · {r.area}
              {r.situationId ? ` · ${ref(r.situationId)}` : " · single alarm"}
            </span>
          </div>
          {/* Opens the side panel; the list stays in place. "Investigate" below opens the full page. */}
          <button
            type="button"
            onClick={onOpen}
            aria-haspopup="dialog"
            aria-expanded={selected}
            className="mt-0.5 block text-left font-heading text-base font-medium text-foreground hover:underline focus-visible:underline focus-visible:outline-none"
          >
            {r.title}
          </button>
        </div>
        <StatusBadge condition={r.condition} tone={tone} label={label} />
      </div>
      {r.cause ? (
        <div className="rounded-lg bg-muted/40 px-3 py-2 text-sm">
          <div className="text-xs text-muted-foreground">{r.cause.confirmed ? "Cause, confirmed by an engineer" : "Probable cause, not confirmed"}</div>
          {cap(r.cause.text)}
        </div>
      ) : (
        r.summary && <p className="text-sm text-muted-foreground">{r.summary}</p>
      )}
      <dl className="grid grid-cols-3 gap-2 text-sm">
        <div>
          <dt className="text-xs text-muted-foreground">{r.state === "resolved" ? "Opened" : "Open for"}</dt>
          <dd className="tabular-nums">{openFor ? (r.state === "resolved" ? `${openFor} ago` : openFor) : "—"}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Alarms</dt>
          <dd className="tabular-nums">{r.alarms.length || 1}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">May be affected</dt>
          <dd className={cn("tabular-nums", r.impact > 0 && "text-status-warn")}>{r.impact}</dd>
        </div>
      </dl>
      {r.recovery && r.state !== "resolved" && (
        <div className="space-y-1">
          <div className="flex justify-between text-xs text-muted-foreground">
            <span>Recovery check</span>
            <span className="tabular-nums">{r.recovery.streak} of {r.recovery.needed} healthy</span>
          </div>
          <Meter percent={Math.min(100, (r.recovery.streak / Math.max(1, r.recovery.needed)) * 100)} tone="ok" label="Healthy checks toward verified recovery" />
        </div>
      )}
      {r.alarms.length > 1 && (
        <Collapsible>
          <CollapsibleTrigger className="group/al flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
            <ChevronRight className="size-3.5 transition-transform duration-(--dur-2) group-data-[state=open]/al:rotate-90" />
            {r.alarms.length} alarms in this problem
          </CollapsibleTrigger>
          <CollapsibleContent>
            <ul className="mt-2 space-y-1">
              {r.alarms.map((a) => (
                <li key={a.id} className="flex items-center gap-2 text-sm">
                  <StatusIcon tone={a.closed_at ? "ok" : toneOf(a.condition)} />
                  <Link to={`/issues/${a.id}`} className="truncate hover:underline">{a.title}</Link>
                </li>
              ))}
            </ul>
          </CollapsibleContent>
        </Collapsible>
      )}
      <div className="mt-auto flex items-center justify-between gap-2 border-t pt-3">
        <span className="text-xs text-muted-foreground">
          {r.owner ? `Taken by ${r.owner}` : r.acknowledged ? "Acknowledged" : r.state === "active" ? "Not taken yet" : r.closed ? `Closed ${agoText(r.closed)}` : ""}
        </span>
        <span className="flex gap-2">
          <Button size="sm" variant="outline" onClick={onOpen} aria-haspopup="dialog">Details</Button>
          <Button asChild size="sm" variant={r.state === "active" ? "default" : "outline"}>
            <Link to={r.to}>{r.state === "active" ? "Investigate" : "Open"}</Link>
          </Button>
        </span>
      </div>
    </li>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Situations & maintenance

interface SituationsData {
  situations: Situation[];
  resolved: Situation[];
  windows: Array<{ id: string; reason: string; starts_at: string; ends_at: string; customer_name: string | null; connection_name: string | null; created_by_name: string | null }>;
  waiting: number;
  causes: CauseOption[];
}

export function SituationsPage() {
  const role = useAuth().me?.user.role;
  const canAct = role === "admin" || role === "soc_lead" || role === "engineer";
  const lead = role === "admin" || role === "soc_lead";
  const inScope = useInScope();
  const { tick } = useScope();
  const all = useLoad(() => api.get<SituationsData>("/situations"), [tick]);
  const data = all.data && {
    ...all.data,
    situations: all.data.situations.filter((s) => inScope(s.customer_id)),
    resolved: all.data.resolved.filter((s) => inScope(s.customer_id)),
  };
  const [planning, setPlanning] = useState(false);
  const [actError, setActError] = useState<unknown>(null);
  const act = async (path: string, body?: Record<string, unknown>) => {
    setActError(null);
    try {
      await api.post(path, body);
      all.reload();
    } catch (err) {
      setActError(err);
    }
  };
  const open = data?.situations ?? [];
  const alarms = open.reduce((n, s) => n + s.open, 0);
  const broken = open.filter((x) => x.condition === "broken").length;
  return (
    <InvestigationsFrame
      title={!data ? "Situations" : open.length ? `${open.length} open situation${open.length > 1 ? "s" : ""} · ${alarms} alarm${alarms === 1 ? "" : "s"}` : "No open situation"}
      tone={!data ? undefined : broken ? "bad" : open.length ? "warn" : "ok"}
      sub="Many alarms, one probable root cause. Every alarm is kept and linked. Grouping follows explicit rules, never AI."
      actions={lead && <Button variant="outline" size="sm" onClick={() => setPlanning(!planning)}>{planning ? "Close" : "Start maintenance"}</Button>}
    >
      <ErrorBlock error={all.error ?? actError} what="situations" />
      {planning && (
        <Section title="Maintenance window" description="Notifications are muted for the customer or server; evidence and alarms are still recorded.">
          <MaintenanceForm onDone={() => { setPlanning(false); all.reload(); }} />
        </Section>
      )}
      {data?.windows.map((w) => (
        <div key={w.id} className="v3-fade flex flex-wrap items-center gap-3 rounded-lg border border-status-warn/40 bg-status-warn/8 px-4 py-2.5 text-sm">
          <StatusIcon tone="warn" />
          <span className="min-w-0 flex-1">
            <strong>Maintenance active:</strong> {w.customer_name ?? w.connection_name} until {when(w.ends_at)} · {w.reason}. Notifications muted, evidence still recorded.
          </span>
          {lead && <Button size="sm" variant="outline" onClick={() => act(`/maintenance/${w.id}/end`)}>End now</Button>}
        </div>
      ))}
      {!data && !all.error && <LoadingBlock rows={5} />}
      {data && (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Kpi label="Broken" value={broken} tone={broken ? "bad" : "ok"} note="a promise is not met now" />
            <Kpi label="Not acknowledged" value={open.filter((x) => !x.acknowledged_at).length} tone={open.some((x) => !x.acknowledged_at) ? "warn" : "ok"} note="nobody has taken it yet" />
            <Kpi label="Fewer things to chase" value={Math.max(0, alarms - open.length)} note="alarms grouped under a cause" />
          </div>
          {data.waiting > 0 && <p className="text-sm text-muted-foreground">{data.waiting} new alarm{data.waiting === 1 ? "" : "s"} not grouped yet. The worker groups them within a minute; they show in Open alarms meanwhile.</p>}
          <Section title="Open situations" description="Worst first. Each row is one probable root cause and the alarms that follow from it." flush>
            {open.length === 0 ? (
              <div className="px-5"><EmptyNote title="No open situations">Resolved situations from the last 7 days are below.</EmptyNote></div>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-5">Situation</TableHead>
                    <TableHead>Probable cause</TableHead>
                    <TableHead>Condition</TableHead>
                    <TableHead className="text-right">Alarms</TableHead>
                    <TableHead>Owner</TableHead>
                    <TableHead className="pr-5 text-right">Opened</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {open.map((s) => (
                    <TableRow key={s.id} className="group/row">
                      <TableCell className="max-w-80 pl-5 whitespace-normal">
                        <Link to={`/issues/situations/${s.id}`} className="font-medium text-foreground hover:underline">{s.title}</Link>
                        <div className="text-xs text-muted-foreground">
                          {who(s)} · <span className="font-mono">{ref(s.id)}</span> · {s.acknowledged_at ? "acknowledged" : "not acknowledged"}
                        </div>
                      </TableCell>
                      <TableCell className="max-w-80 text-sm whitespace-normal">{s.analysis.cause ? cap(s.analysis.cause) : (LEVEL_LABEL[s.root_level ?? ""] ?? "—")}</TableCell>
                      <TableCell><StatusBadge condition={s.condition} /></TableCell>
                      <TableCell className="text-right tabular-nums">{s.open}</TableCell>
                      <TableCell className="text-sm">{s.assigned_to_name ?? <span className="text-muted-foreground">—</span>}</TableCell>
                      <TableCell className="pr-5 text-right text-sm tabular-nums">
                        <Link to={`/issues/situations/${s.id}`} className="inline-flex items-center gap-1 text-muted-foreground group-hover/row:text-foreground">
                          {agoText(s.opened_at)} <ChevronRight className="size-3.5 transition-transform duration-(--dur-1) group-hover/row:translate-x-0.5" />
                        </Link>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </Section>
          {data.resolved.length > 0 && (
            <Section title={`Resolved in the last 7 days (${data.resolved.length})`} description="Record the confirmed cause after recovery: recorded causes show which fixes work." flush>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-5">Situation</TableHead>
                    <TableHead>Who</TableHead>
                    <TableHead>Was</TableHead>
                    <TableHead>Resolved</TableHead>
                    <TableHead className="pr-5">Confirmed cause</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.resolved.map((r) => (
                    <TableRow key={r.id}>
                      <TableCell className="max-w-80 pl-5 whitespace-normal">
                        <Link to={`/issues/situations/${r.id}`} className="hover:underline">{r.title}</Link>
                        <div className="text-xs text-muted-foreground">{r.members.length} alarm{r.members.length === 1 ? "" : "s"}</div>
                      </TableCell>
                      <TableCell className="text-sm">{who(r)}</TableCell>
                      <TableCell><StatusBadge condition={r.condition} /></TableCell>
                      <TableCell className="text-sm">
                        {r.closed_at ? `${agoText(r.closed_at)}` : "—"}
                        {r.analysis.closedBy && r.analysis.closedBy !== "verified" && <div className="text-xs text-status-warn">not a verified recovery</div>}
                        {r.analysis.closedBy === "verified" && <div className="inline-flex items-center gap-1 text-xs text-status-ok"><ShieldCheck className="size-3" /> verified</div>}
                      </TableCell>
                      <TableCell className="pr-5 text-sm whitespace-normal">
                        {r.cause ? (
                          <>
                            {r.cause}
                            <div className="text-xs text-muted-foreground">
                              {SIDE_LABEL[(r.cause_side as CauseSide) ?? "undetermined"] ?? ""}
                              {r.cause_note ? ` · ${r.cause_note}` : ""}
                            </div>
                          </>
                        ) : canAct && r.analysis.closedBy === "verified" ? (
                          <select
                            aria-label={`Confirmed cause for ${r.title}`}
                            value=""
                            onChange={(e) => e.target.value && act(`/situations/${r.id}/cause`, { cause: e.target.value })}
                            className="h-8 rounded-md border bg-transparent px-2 text-sm"
                          >
                            <option value="">Record the cause…</option>
                            {(["customer", "ours", "undetermined"] as const).map((g) => (
                              <optgroup key={g} label={SIDE_LABEL[g]}>
                                {data.causes.filter((c) => c.side === g).map((c) => (
                                  <option key={c.cause}>{c.cause}</option>
                                ))}
                              </optgroup>
                            ))}
                          </select>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Section>
          )}
          <p className="text-xs text-muted-foreground">
            <Badge variant="outline" className="mr-1.5">Rule</Badge>
            Same path and started within 30 minutes: one situation. The highest broken link is the probable root cause.
          </p>
        </>
      )}
    </InvestigationsFrame>
  );
}

function MaintenanceForm({ onDone }: { onDone: () => void }) {
  const customers = useLoad(() => api.get<Array<{ id: string; name: string }>>("/customers"));
  const servers = useLoad(() => api.get<Array<{ id: string; name: string }>>("/infrastructure"));
  const [f, setF] = useState({ scope: "", hours: "2", reason: "" });
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const [type, id] = f.scope.split(":");
    setBusy(true);
    setError(null);
    try {
      await api.post("/maintenance", { ...(type === "c" ? { customerId: id } : { connectionId: id }), hours: Number(f.hours), reason: f.reason });
      onDone();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="space-y-3" onSubmit={submit}>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="grid gap-1.5 text-sm">
          <span className="font-medium text-foreground">Customer or server</span>
          <select className="h-9 rounded-md border bg-transparent px-2 text-sm" value={f.scope} onChange={(e) => setF({ ...f, scope: e.target.value })} required>
            <option value="">Choose…</option>
            {customers.data?.map((c) => <option key={c.id} value={`c:${c.id}`}>Customer · {c.name}</option>)}
            {servers.data?.map((k) => <option key={k.id} value={`k:${k.id}`}>Server · {k.name}</option>)}
          </select>
        </label>
        <label className="grid gap-1.5 text-sm">
          <span className="font-medium text-foreground">Hours</span>
          <Input type="number" min={0.25} max={72} step={0.25} value={f.hours} onChange={(e) => setF({ ...f, hours: e.target.value })} required />
        </label>
        <label className="grid gap-1.5 text-sm">
          <span className="font-medium text-foreground">Reason <span className="font-normal text-muted-foreground">· e.g. CHG-031 patching</span></span>
          <Input value={f.reason} maxLength={300} onChange={(e) => setF({ ...f, reason: e.target.value })} required />
        </label>
      </div>
      <ErrorBlock error={error} what="the maintenance window" />
      <Button type="submit" size="sm" disabled={busy}>{busy ? "Starting…" : "Start maintenance"}</Button>
    </form>
  );
}
