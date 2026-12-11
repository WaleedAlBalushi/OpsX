import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { api, when } from "../../api";
import { useAuth } from "../../auth";
import { usePortfolio } from "../../portfolio";
import { useInScope, useScope } from "../../scope";
import { useLoad } from "../../ui";
import { levelLabel } from "../../pages/LevelEditor";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { EmptyNote, ErrorBlock, LoadingBlock, Meter, PageHeader, Section, V3Page, ViewTabs, MoreLink } from "../page";
import { ago, agoText, StatusBadge, StatusIcon, type Tone } from "../status";
import { LevelSheet, type LevelItem } from "./LevelSheet";

// Technical baselines (V3). "What must OpsX monitor, and what is waiting for a decision?" Discovery proposes, an
// authorized person approves; nothing is expected until approved. Owner APIs: GET /api/monitoring-states,
// /api/baseline/changed, /api/customers/:id/baseline; decisions POST /api/baseline/:id/approve|ignore (SOC lead,
// admin), POST /api/customers/:id/baseline (manual expectation), level changes via LevelSheet (any engineer).

const isLead = (role: string | undefined) => role === "admin" || role === "soc_lead";
const DOT: Record<Tone, string> = { ok: "bg-status-ok", warn: "bg-status-warn", bad: "bg-status-bad", info: "bg-status-info", unk: "bg-muted-foreground/50" };
const fmt = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });

// ---------------------------------------------------------------------------------------------------------------
// The page: monitoring visibility, changed expectations, and every customer's baseline

export function BaselinesPage() {
  const { rows, error } = usePortfolio();
  const inScope = useInScope();
  // Part 5: each customer opens its own Baselines (Customers › <customer> › Telemetry › Baselines).
  const from = { label: "Baselines · all customers", to: "/connections/baselines" };
  const list = [...(rows ?? [])].filter((r) => inScope(r.id, true)).sort((a, b) => (b.next ? 1 : 0) - (a.next ? 1 : 0) || a.name.localeCompare(b.name));
  const waiting = list.filter((r) => r.next).length;
  return (
    <V3Page>
      <PageHeader
        eyebrow="Customers & Services · Baselines"
        title={!rows ? "Technical baselines" : waiting ? `${waiting} customer${waiting > 1 ? "s" : ""} with a decision waiting` : "No baseline decision waiting"}
        tone={rows ? (waiting ? "warn" : "ok") : undefined}
        sub="Hosts, indexes, log types, reporting levels and limits OpsX is approved to monitor. Discovery suggests; an authorized person approves."
      />
      <ViewTabs />
      <VisibilityPanel />
      <ChangedExpectations />
      <Section title="By customer" description="Open a customer's Baselines to review, approve or add expectations." flush>
        <ErrorBlock error={error} what="customers" />
        {!rows && !error && <div className="px-5"><LoadingBlock rows={4} /></div>}
        {rows && rows.length === 0 && <div className="px-5"><EmptyNote title="No customers yet">Add a customer first.</EmptyNote></div>}
        {rows && rows.length > 0 && (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-5">Customer</TableHead>
                <TableHead className="w-56">Checks</TableHead>
                <TableHead className="pr-5">Next step</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="pl-5">
                    <Link to={`/customers/${r.id}/telemetry?mode=baselines`} state={{ from }} className="font-medium text-foreground hover:underline">{r.name}</Link>
                  </TableCell>
                  <TableCell>
                    {r.checks.total ? (
                      <div className="space-y-1">
                        <Meter percent={(r.checks.healthy / r.checks.total) * 100} tone={r.checks.healthy === r.checks.total ? "ok" : "info"} label={`${r.name} healthy checks`} />
                        <span className="text-xs text-muted-foreground tabular-nums">{r.checks.healthy} of {r.checks.total} healthy{r.checks.unknown ? ` · ${r.checks.unknown} unknown` : ""}</span>
                      </div>
                    ) : (
                      <span className="text-xs text-muted-foreground">No approved checks</span>
                    )}
                  </TableCell>
                  <TableCell className="pr-5 text-sm">
                    {r.next ? <Link to={r.next.to} className="text-foreground underline-offset-2 hover:underline">{r.next.text}</Link> : <span className="text-muted-foreground">Nothing waiting</span>}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Section>
    </V3Page>
  );
}

interface States {
  counts: Record<"not_reporting" | "cannot_evaluate" | "no_check" | "proposed" | "undecided" | "reporting", number>;
  notScheduled: number;
  undecided: { learning: number; eventDriven: number; searches: number; patterned: number };
}

// Six answers, never merged: a gap in monitoring isn't a failure, and all-green checks aren't proof of coverage.
export function VisibilityPanel({ customerId }: { customerId?: string }) {
  const { scope, tick } = useScope();
  const only = customerId ?? scope;
  const { data, error } = useLoad(() => api.get<States>(`/monitoring-states${only ? `?customerId=${only}` : ""}`), [only, tick]);
  const c = data?.counts;
  const u = data?.undecided;
  const rows = c && u
    ? [
        { name: "Reporting with fresh evidence", value: c.reporting, tone: "ok" as const, to: "/telemetry" },
        { name: "Degraded or broken", value: c.not_reporting, tone: "bad" as const, to: "/issues" },
        { name: "Can't be evaluated now", value: c.cannot_evaluate, tone: "unk" as const, to: "/telemetry/blindspots" },
        { name: "Approved, no working check", value: c.no_check, tone: "warn" as const, to: "/telemetry/blindspots" },
        { name: "Waiting for approval", value: c.proposed, tone: "info" as const, to: only ? `/customers/${only}/telemetry?mode=baselines` : "/connections/baselines" },
        {
          name: "Discovered, no decision",
          value: c.undecided,
          tone: "unk" as const,
          to: "/telemetry/blindspots",
          note: [u.patterned && `${u.patterned} with a pattern`, u.eventDriven && `${u.eventDriven} event-driven`, u.learning && `${u.learning} learning`, u.searches && `${u.searches} searches`].filter(Boolean).join(" · "),
        },
      ]
    : [];
  const total = rows.reduce((n, r) => n + r.value, 0);
  return (
    <Section title="Monitoring visibility" description="What OpsX can prove, and what it can't. A gap in monitoring is not a failure." action={<MoreLink to="/telemetry/blindspots">Blind spots</MoreLink>}>
      <ErrorBlock error={error} what="monitoring visibility" />
      {!data && !error && <LoadingBlock rows={3} />}
      {data && (
        <div className="space-y-3">
          <div role="img" aria-label={`Monitoring visibility: ${rows.map((r) => `${r.value} ${r.name}`).join(", ")}`} className="flex h-1.5 w-full overflow-hidden rounded-full bg-muted">
            {total > 0 && rows.map((r) => (r.value ? <div key={r.name} className={DOT[r.tone]} style={{ width: `${(r.value / total) * 100}%` }} /> : null))}
          </div>
          <ul className="grid grid-cols-1 gap-x-6 sm:grid-cols-2 xl:grid-cols-3">
            {rows.map((r) => (
              <li key={r.name}>
                <Link to={r.to} className="flex items-baseline justify-between gap-3 rounded-md px-2 py-1.5 text-sm hover:bg-accent">
                  <span className="min-w-0">
                    <span className={cn("mr-2 inline-block size-2 rounded-full", DOT[r.tone])} aria-hidden />
                    {r.name}
                    {r.note && r.value > 0 && <span className="block text-xs text-muted-foreground">{r.note}</span>}
                  </span>
                  <span className="font-heading tabular-nums text-foreground">{r.value}</span>
                </Link>
              </li>
            ))}
          </ul>
          {data.notScheduled > 0 && (
            <p className="text-xs text-muted-foreground">
              {data.notScheduled} approved setting{data.notScheduled > 1 ? "s are" : " is"} not checked on a schedule.
            </p>
          )}
        </div>
      )}
    </Section>
  );
}

interface Changed {
  id: string;
  customer_name: string;
  kind: string;
  subject: string;
  value: number;
  unit: string;
  approved_value: number | null;
}

// Approved expectations whose configured value changed. The approved value stays in use until a lead decides.
function ChangedExpectations() {
  const lead = isLead(useAuth().me?.user.role);
  const rows = useLoad(() => api.get<Changed[]>("/baseline/changed"));
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState<string | null>(null);
  if (!rows.data?.length && !rows.error) return null;
  const act = async (id: string, to: "approve" | "ignore") => {
    setError(null);
    setBusy(id);
    try {
      await api.post(`/baseline/${id}/${to}`);
      rows.reload();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(null);
    }
  };
  return (
    <Section
      title={`Expectation changes found by discovery (${rows.data?.length ?? 0})`}
      description="A configured value changed. The approved value stays in use until someone decides."
      className="border-status-warn/40"
      flush
    >
      <div className="px-5"><ErrorBlock error={rows.error ?? error} what="the changed expectations" /></div>
      <ul className="divide-y">
        {(rows.data ?? []).map((b) => (
          <li key={b.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-2.5 text-sm">
            <span className="min-w-0">
              <span className="font-medium text-foreground">{b.customer_name}</span>
              <span className="text-muted-foreground"> · {b.kind} · </span>
              <span className="font-mono text-xs">{b.subject}</span>
              <span className="block tabular-nums">
                {b.approved_value === null ? "—" : fmt(b.approved_value)} → <strong>{fmt(b.value)}</strong> <span className="text-muted-foreground">{b.unit}</span>
              </span>
            </span>
            {lead ? (
              <span className="flex gap-2">
                <Button size="sm" disabled={busy !== null} onClick={() => act(b.id, "approve")}>Approve</Button>
                <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => act(b.id, "ignore")}>Ignore</Button>
              </span>
            ) : (
              <span className="text-xs text-muted-foreground">A SOC lead or admin decides</span>
            )}
          </li>
        ))}
      </ul>
    </Section>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// One customer's baseline (Customer 360° · Setup): review, approved expectations by area, manual expectation

interface Kind {
  area: string;
  label: string;
  unit: string;
  evaluated: boolean;
  subject: "index" | "source" | "forwarder" | "search" | "customer";
}
interface Item {
  id: string;
  area: string;
  kind: string;
  subject: string;
  expected_value: number;
  unit: string;
  provenance: "learned" | "manual";
  provenance_note: string;
  status: "proposed" | "approved";
  version: number;
  decided_at: string | null;
  decided_by: string | null;
  observed_at: string | null;
  source_time: string | null;
  connection_name: string | null;
  approved_value: number | null;
  sensitivity: string | null;
  late_minutes: number | null;
}
interface Result {
  baseline_item_id: string;
  condition: string;
  evidence: string;
  actual: string | null;
  explanation: string;
  detail: { percent?: number };
  evaluated_at: string;
  evaluation_stale: boolean;
}
interface BaselineData {
  customerStatus: string;
  kinds: Record<string, Kind>;
  items: Item[];
  results: Result[];
}

const EVIDENCE: Record<string, string> = {
  fresh: "Fresh evidence",
  stale: "Stale evidence",
  empty: "Empty result",
  integration_failed: "Integration failed",
  not_configured: "Not configured",
  never_observed: "Never observed",
};
const AREA: Record<string, string> = { service: "Service", telemetry: "Telemetry", infrastructure: "Infrastructure" };
const SILENCE_KINDS = ["telemetry_index", "telemetry_host", "telemetry_sourcetype"];
const PAGE = 20;

function Source({ item }: { item: Item }) {
  if (item.provenance === "manual") return <span className="block text-xs text-muted-foreground">Entered manually: {item.provenance_note}</span>;
  return (
    <span className="block text-xs text-muted-foreground">
      {item.provenance_note}
      <span className="block">
        Source: {item.connection_name ?? "connection removed"} · read {item.observed_at ? `${agoText(item.observed_at)}` : "—"}
        {item.source_time && ` · record time ${when(item.source_time)}`}
      </span>
    </span>
  );
}

function ResultLine({ kind, result }: { kind?: Kind; result?: Result }) {
  if (kind && !kind.evaluated) return <span className="text-xs text-muted-foreground">Not checked on a schedule. If the configuration changes, OpsX proposes the change.</span>;
  if (!result) return <span className="text-xs text-muted-foreground">Waiting for the first check (runs every 5 min).</span>;
  if (result.evaluation_stale)
    return (
      <span className="flex items-start gap-2 text-xs">
        <StatusBadge condition="unknown" />
        <span className="text-muted-foreground">Last check {agoText(result.evaluated_at)}. Checks aren't running, so the current state isn't known.</span>
      </span>
    );
  return (
    <span className="block space-y-1">
      <span className="flex flex-wrap items-center gap-2 text-xs">
        <StatusBadge condition={result.condition} />
        {result.actual && <strong className="text-foreground">{result.actual}</strong>}
        <span className="text-muted-foreground">{EVIDENCE[result.evidence] ?? result.evidence} · {agoText(result.evaluated_at)}</span>
      </span>
      {typeof result.detail?.percent === "number" && (
        <Meter percent={result.detail.percent} tone={result.detail.percent >= 100 ? "bad" : result.detail.percent >= 80 ? "warn" : "info"} label={`${Math.round(result.detail.percent)}% used`} />
      )}
      <span className="line-clamp-2 block text-xs text-muted-foreground" title={result.explanation}>{result.explanation}</span>
    </span>
  );
}

export function CustomerBaseline({ customerId, customerName, canEdit }: { customerId: string; customerName: string; canEdit: boolean }) {
  const data = useLoad(() => api.get<BaselineData>(`/customers/${customerId}/baseline`), [customerId]);
  const role = useAuth().me?.user.role;
  // Any engineer may change a reporting level (reason required, versioned, audited).
  const canLevel = role === "admin" || role === "soc_lead" || role === "engineer";
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [level, setLevel] = useState<LevelItem | null>(null);
  const [area, setArea] = useState<string>("all");
  const [term, setTerm] = useState("");
  const [page, setPage] = useState(0);
  const [manual, setManual] = useState(false);
  const [reviewAll, setReviewAll] = useState(false);
  if (data.error) return <ErrorBlock error={data.error} what="the baseline" />;
  if (!data.data) return <LoadingBlock rows={5} />;
  const { kinds, items, results, customerStatus } = data.data;
  const proposed = items.filter((i) => i.status === "proposed");
  const approved = items.filter((i) => i.status === "approved");
  const label = (i: Item) => kinds[i.kind]?.label ?? i.kind;
  const areas = [...new Set(approved.map((i) => i.area))];
  const shown = approved.filter((i) => (area === "all" || i.area === area) && (!term.trim() || `${label(i)} ${i.subject}`.toLowerCase().includes(term.trim().toLowerCase())));
  const pages = Math.max(1, Math.ceil(shown.length / PAGE));
  const at = Math.min(page, pages - 1);

  // One request per item, so every approval is audited on its own.
  const approveAll = async () => {
    setBusy("all");
    setError(null);
    try {
      for (const i of proposed) await api.post(`/baseline/${i.id}/approve`);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(null);
      data.reload();
    }
  };
  const decide = async (id: string, to: "approve" | "ignore") => {
    setBusy(id);
    setError(null);
    try {
      await api.post(`/baseline/${id}/${to}`);
      data.reload();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      {customerStatus !== "live" && (
        <div className="flex gap-2 rounded-lg border border-status-warn/40 bg-status-warn/8 px-3 py-2 text-sm">
          <StatusIcon tone="warn" className="mt-0.5" />
          <span>Customer status is <strong>{customerStatus}</strong>: checks run and results are recorded, but nobody is alerted until the customer is live.</span>
        </div>
      )}
      <ErrorBlock error={error} what="the decision" />
      {items.length === 0 && (
        <EmptyNote title="Nothing to review yet" action={<Button asChild size="sm" variant="outline"><Link to="/connections/manage">Run discovery</Link></Button>}>
          Run discovery on this customer's connections. OpsX proposes what it finds; nothing is expected until someone approves it.
        </EmptyNote>
      )}

      {proposed.length > 0 && (
        <Section
          title={`To review (${proposed.length})`}
          description="Found in the configuration or learned from 24 h of traffic. A found value is a candidate, not proof of what the customer was promised."
          action={canEdit ? <Button size="sm" disabled={busy !== null} onClick={approveAll}>{busy === "all" ? "Approving…" : `Approve all ${proposed.length}`}</Button> : <span className="text-xs text-muted-foreground">A SOC lead or admin approves</span>}
          className="border-status-info/40"
          flush
        >
          <ul className="divide-y border-t">
            {proposed.slice(0, reviewAll ? undefined : PAGE).map((i) => (
              <li key={i.id} className="grid gap-x-4 gap-y-2 px-5 py-3 md:grid-cols-[minmax(0,1fr)_160px_auto]">
                <div className="min-w-0">
                  <span className="text-sm text-foreground">{label(i)}</span>
                  <span className="block truncate font-mono text-xs text-muted-foreground" title={i.subject}>{i.subject}</span>
                  <details className="mt-1">
                    <summary className="cursor-pointer text-xs text-muted-foreground">Where it comes from</summary>
                    <Source item={i} />
                  </details>
                </div>
                <div className="text-sm tabular-nums">
                  {i.approved_value !== null && <span className="block text-xs text-status-warn">changed from {fmt(i.approved_value)}</span>}
                  <strong>{fmt(i.expected_value)}</strong> <span className="text-xs text-muted-foreground">{i.unit}</span>
                </div>
                {canEdit && (
                  <span className="flex gap-2 md:justify-end">
                    <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => decide(i.id, "approve")}>Approve</Button>
                    <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => decide(i.id, "ignore")}>Ignore</Button>
                  </span>
                )}
              </li>
            ))}
          </ul>
          {proposed.length > PAGE && (
            <div className="px-5 pt-3">
              <Button size="sm" variant="outline" onClick={() => setReviewAll(!reviewAll)}>{reviewAll ? "Show fewer" : `Show all ${proposed.length}`}</Button>
            </div>
          )}
        </Section>
      )}

      {approved.length > 0 && (
        <Section
          title={`Approved expectations (${approved.length})`}
          description="What OpsX checks for this customer, with the latest result of each."
          action={
            <Input type="search" aria-label="Search expectations" placeholder="Search" className="h-8 w-48" value={term} onChange={(e) => { setTerm(e.target.value); setPage(0); }} />
          }
          flush
        >
          {areas.length > 1 && (
            <div role="group" aria-label="Area" className="flex flex-wrap gap-1.5 px-5 pb-3">
              {["all", ...areas].map((a) => (
                <button
                  key={a}
                  type="button"
                  aria-pressed={area === a}
                  onClick={() => { setArea(a); setPage(0); }}
                  className={cn("h-7 rounded-md border px-2.5 text-xs text-muted-foreground hover:text-foreground", area === a && "border-primary/60 bg-primary/10 text-foreground")}
                >
                  {a === "all" ? "All" : (AREA[a] ?? a)} · {a === "all" ? approved.length : approved.filter((i) => i.area === a).length}
                </button>
              ))}
            </div>
          )}
          <ul className="divide-y border-t">
              {shown.slice(at * PAGE, at * PAGE + PAGE).map((i) => (
                <li key={i.id} className="grid gap-x-4 gap-y-2 px-5 py-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] xl:grid-cols-[minmax(0,1fr)_240px_minmax(0,1.2fr)]">
                  <div className="min-w-0">
                    <span className="text-sm text-foreground">{label(i)}</span>
                    <span className="block truncate font-mono text-xs text-muted-foreground" title={i.subject}>{i.subject}</span>
                    <span className="text-xs text-muted-foreground">{AREA[i.area] ?? i.area}</span>
                  </div>
                  <div className="min-w-0 text-sm">
                    {SILENCE_KINDS.includes(i.kind) ? (
                      <span className="flex flex-wrap items-center gap-2">
                        <strong className="tabular-nums">{i.sensitivity === "not_watched" ? "Not watched" : `${fmt(i.expected_value)} min`}</strong>
                        <span className="text-xs text-muted-foreground">{levelLabel(i.sensitivity)}{i.late_minutes ? ` · late after ${i.late_minutes} min` : ""}</span>
                        {canLevel && (
                          <Button size="sm" variant="outline" className="h-7" onClick={() => setLevel({ id: i.id, name: i.subject, customer: customerName, sensitivity: i.sensitivity, value: i.expected_value })}>
                            Edit level
                          </Button>
                        )}
                      </span>
                    ) : (
                      <span className="tabular-nums"><strong>{fmt(i.expected_value)}</strong> <span className="text-xs text-muted-foreground">{i.unit}</span></span>
                    )}
                    <details className="mt-1">
                      <summary className="cursor-pointer text-xs text-muted-foreground">v{i.version} · {i.provenance === "manual" ? "entered" : "approved"} by {i.decided_by ?? "—"}</summary>
                      <span className="mt-1 block text-xs text-muted-foreground">{when(i.decided_at)}</span>
                      <Source item={i} />
                    </details>
                  </div>
                  <div className="min-w-0 md:col-span-2 xl:col-span-1">
                    <ResultLine kind={kinds[i.kind]} result={results.find((r) => r.baseline_item_id === i.id)} />
                  </div>
                </li>
              ))}
          </ul>
          {shown.length === 0 && <p className="px-5 text-sm text-muted-foreground">No expectation matches.</p>}
          {pages > 1 && (
            <div className="flex items-center justify-end gap-2 px-5 pt-3 text-sm">
              <Button size="sm" variant="outline" disabled={at === 0} onClick={() => setPage(at - 1)}>Previous</Button>
              <span className="text-muted-foreground">Page {at + 1} of {pages}</span>
              <Button size="sm" variant="outline" disabled={at >= pages - 1} onClick={() => setPage(at + 1)}>Next</Button>
            </div>
          )}
        </Section>
      )}

      {canEdit && (
        <Section
          title="Add an expectation manually"
          description="For values discovery can't find, such as a contract term. Saved as approved, with its source."
          action={<Button size="sm" variant="outline" onClick={() => setManual(!manual)}>{manual ? "Close" : "Add"}</Button>}
        >
          {manual ? (
            <ManualForm customerId={customerId} kinds={kinds} onDone={() => { setManual(false); data.reload(); }} />
          ) : (
            <p className="text-sm text-muted-foreground">Nothing is expected until it is approved here or through discovery.</p>
          )}
        </Section>
      )}
      <LevelSheet item={level} onClose={() => setLevel(null)} onSaved={() => { setLevel(null); data.reload(); }} />
    </div>
  );
}

function ManualForm({ customerId, kinds, onDone }: { customerId: string; kinds: Record<string, Kind>; onDone: () => void }) {
  const [f, setF] = useState({ kind: "ingestion_allowance", subject: "", value: "", note: "" });
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const subject = kinds[f.kind]?.subject;
  const [subjectLabel, placeholder] =
    f.kind === "telemetry_logtype"
      ? ["Index/host|log type", "opsx_aster/FYODOR-L|WinEventLog:Security"]
      : subject === "search"
        ? ["App/search name", "search/Brute force detection"]
        : subject === "forwarder"
          ? ["Forwarder host", "fw-collector-01"]
          : subject === "source"
            ? ["Index/host or sourcetype", "opsx_aster/PCERF-L"]
            : ["Index", "opsx_aster"];
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      // The customer allowance is about the customer as a whole (ADR-0025): its subject is always "customer".
      await api.post(`/customers/${customerId}/baseline`, { ...f, subject: subject === "customer" ? "customer" : f.subject, value: Number(f.value) });
      onDone();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="space-y-3" onSubmit={submit}>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1.5 text-sm">
          <span className="font-medium text-foreground">Expectation</span>
          <select className="h-9 rounded-md border bg-transparent px-2 text-sm" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>
            {Object.entries(kinds).map(([k, v]) => (
              <option key={k} value={k}>{v.label}</option>
            ))}
          </select>
        </label>
        <label className="grid gap-1.5 text-sm">
          <span className="font-medium text-foreground">{subjectLabel}</span>
          {subject === "customer" ? (
            <Input value="All of the customer's data" disabled />
          ) : (
            <Input placeholder={placeholder} value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} required />
          )}
        </label>
        <label className="grid gap-1.5 text-sm">
          <span className="font-medium text-foreground">Value <span className="font-normal text-muted-foreground">· {kinds[f.kind]?.unit}</span></span>
          <Input type="number" min={0} step="any" value={f.value} onChange={(e) => setF({ ...f, value: e.target.value })} required />
        </label>
        <label className="grid gap-1.5 text-sm">
          <span className="font-medium text-foreground">Where does this value come from? <span className="font-normal text-muted-foreground">· contract section, ticket</span></span>
          <Input value={f.note} maxLength={500} onChange={(e) => setF({ ...f, note: e.target.value })} required />
        </label>
      </div>
      <ErrorBlock error={error} what="the expectation" />
      <Button type="submit" disabled={busy}>{busy ? "Saving…" : "Save as approved"}</Button>
    </form>
  );
}
