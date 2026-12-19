import { capAll, useBlock, useReportFacts } from "../report/source";
import { useMemo, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowRight, ChevronRight, Waves } from "lucide-react";
import { api } from "../../api";
import { size } from "../../console/deck";
import type { QueueItem } from "../../console/ops";
import { usePortfolio, type PortfolioRow } from "../../portfolio";
import { useScope } from "../../scope";
import { useLoad } from "../../ui";
import { useAuth } from "../../auth";
import { awsOwnership, awsSplit, splitOpen, type Problem } from "../problems";
import { useProblems } from "../problems-context";
import { ProblemPanel } from "./ProblemPanel";
import { SidePanel, PanelBlock } from "../panel";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { EmptyNote, ErrorBlock, LoadingBlock, V3Page } from "../page";
import { AddConnection } from "../add-connection";
import { ago, agoText, pipOf, StatusPip, type PipState } from "../status";
import { fmtDay, areaWord, Panel, plural, Posture, ProblemRow, Tag, TEXT, WORD } from "../ds";
import { DeliveryLine, HopLegend } from "../delivery-line";

// Home · Command Center, in the OpsX design language (docs/design/DESIGN_LANGUAGE.md). Approved prototype:
// canvas "OpsX Home — Command Center prototype" (26 Nov 2026). Question: "What is happening, what matters, and what
// do I do next?" The brief answers it in one sentence; the panels below support it, each in its own shape.
// Read only. Owner APIs (unchanged from the previous Home): /api/situations + /api/issues (problems), /api/portfolio,
// /api/console/overview, /api/ingestion/fleet, /api/aws/accounts, /api/aws/command-center.

export interface Env {
  id: string;
  name: string;
  customerId: string | null;
  reachable: boolean;
  health: string;
  healthNote: string | null;
  lastRead: string | null;
  infrastructure?: { condition: string; note: string };
  resources: { cpuPercent: number | null; memPercent: number | null; disk: { usedPercent: number | null } | null } | null;
}
export interface Overview {
  lastCheck: string | null;
  matrix: Array<{ id: string; name: string; status: string; splunk: string | null; telemetry: { condition: string | null; note: string } }>;
  activity: Array<{ key: string; at: string; kind: string; title: string; condition: string; customer: string | null }>;
  environments: Env[];
}
interface Allowance {
  id: string;
  customerId: string;
  customer: string;
  timezone: string;
  scope: "customer" | "index";
  index: string;
  allowedMib: number;
  usedMib: number | null;
  percent: number | null;
  projection: { value: number; confidence: string } | null;
  days: Array<{ day: string; mib: number | null }>;
  evaluatedAt: string | null;
}
interface AwsCC {
  account: { id: string; name: string; regions: string[] };
  scope?: { customerId: string | null; owners: Array<{ id: string; name: string }>; shared: boolean };
  freshness: { lastSuccess: string | null; collectorAlive: boolean };
  figures: Array<{ key: string; value: string; of?: string; sub: string }>;
  queue: QueueItem[];
  backup: { readable: boolean; volumes: number; none: number; untested: number; verified: number };
  cost: null | { unit: string; mtd: number; budget?: { name: string; limit: number | null; actual: number | null } | null; budgets?: Array<{ name: string; limit: number | null; actual: number | null }> };
}

const STALE_MIN = 15;
const minutesSince = (iso: string | null | undefined) => (iso ? (Date.now() - Date.parse(iso)) / 60_000 : Infinity);
// Worst first: broken and active, broken but recovering, degraded, unknown; then the widest impact, then the oldest.
const rankOf = (p: Problem) => (p.condition === "broken" && p.state === "active" ? 0 : p.condition === "broken" ? 1 : p.condition === "degraded" ? 2 : 3);
const ranked = (rows: Problem[]) => [...rows].sort((a, b) => rankOf(a) - rankOf(b) || b.impact - a.impact || a.opened.localeCompare(b.opened));

export function HomePage() {
  const { scope, customer, hours, tick, setScope } = useScope();
  const q = scope ? `customerId=${scope}` : "";
  const prob = useProblems();
  const { rows: portfolio } = usePortfolio();
  const ov = useLoad(() => api.get<Overview>(`/console/overview?hours=${hours}${q ? `&${q}` : ""}`), [scope, hours, tick]);
  const fleet = useLoad(() => api.get<{ allowances: Allowance[] }>(`/ingestion/fleet${q ? `?${q}` : ""}`), [scope, tick]);
  const accounts = useLoad(() => api.get<Array<{ id: string; name: string }>>("/aws/accounts"), [tick]);
  const account = accounts.data?.[0]?.id ?? null;
  const aws = useLoad(() => (account ? api.get<AwsCC | { notAttributed: true }>(`/aws/command-center?accountId=${account}&hours=${hours}${q ? `&${q}` : ""}`) : Promise.resolve(null)), [account, hours, scope, tick]);
  const awsData = aws.data && !("notAttributed" in aws.data) ? aws.data : null;

  // The problem side panel lives in the address (?open=), so Back closes it and a link opens it.
  const [params, setParams] = useSearchParams();
  const openKey = params.get("open");
  const opened = (prob.rows ?? []).find((r) => r.key === openKey) ?? null;
  const openPanel = (key: string | null) =>
    setParams((p) => { const n = new URLSearchParams(p); if (key) n.set("open", key); else n.delete("open"); return n; }, { replace: !key || !!openKey });
  const [awsOpen, setAwsOpen] = useState<string | null>(null);
  const [allCust, setAllCust] = useState(false);
  const [allPaths, setAllPaths] = useState(false);

  // One definition of an open problem (app/problems.ts): a customer's own; shared ones listed with All customers.
  const split = splitOpen(prob.rows ?? [], scope);
  const list = ranked([...split.own, ...split.shared]);
  const counted = scope ? split.own : [...split.own, ...split.shared];
  const { problems: awsQueue, findings: awsFindings } = awsSplit(awsData?.queue ?? []);
  const awsMine = awsOwnership(awsData?.scope, scope);
  const customers = (portfolio ?? []).filter((c) => !scope || c.id === scope);
  const envOf = (id: string) => (ov.data?.environments ?? []).find((e) => e.customerId === id) ?? null;
  const allowances = fleet.data?.allowances ?? [];
  // No open problem means "clear" only when something was measured and found healthy. No data is not Healthy.
  const blind = !portfolio ? "Customers not read yet" : !customers.length ? (account ? "No customer yet" : "Nothing is connected yet") : !customers.some((c) => c.checks.healthy > 0) ? "No check has a healthy result yet" : null;
  useReportFacts({
    title: "Operations summary",
    kind: "Shift board",
    customerId: scope,
    customer: scope ? (customer?.name ?? null) : null,
    summary: {
      text: counted.length ? `${counted.length} open problem${counted.length === 1 ? "" : "s"}` : (blind ?? "No open problem"),
      s: counted.some((p) => p.condition === "broken") ? "bad" : counted.length ? "warn" : blind ? "unk" : "ok",
      sub: awsQueue.length ? `${awsQueue.length} AWS condition${awsQueue.length === 1 ? "" : "s"}, counted apart.` : undefined,
    },
  });

  return (
    <V3Page className="gap-6">
      <Freshness problemsAt={prob.checkedAt?.toISOString() ?? null} awsAt={awsData?.freshness.lastSuccess ?? null} hasAws={!!account} licenceUnknown={allowances.some((a) => a.usedMib === null)} />
      <Brief
        loading={!prob.rows && !prob.error}
        error={prob.error}
        list={list}
        counted={counted}
        scopeName={customer?.name ?? null}
        portfolio={portfolio ?? []}
        awsCount={scope ? null : awsData ? awsQueue.length : null}
        unknownChecks={customers.reduce((n, c) => n + (c.checks.unknown ?? 0), 0)}
        blind={blind}
        onOpen={openPanel}
      />
      <PlatformRow
        envs={ov.data?.environments ?? null}
        envError={ov.error}
        aws={awsData}
        awsState={accounts.error || aws.error ? "error" : accounts.data && !account ? "none" : aws.data && "notAttributed" in aws.data ? "other" : awsData ? "ok" : "loading"}
        scope={scope}
      />
      <div className="grid grid-cols-12 gap-[22px]">
        <Panel className="col-span-12 xl:col-span-7" title="Needs you now" sub={list.length ? `${plural(list.length, "problem")}${scope ? ` for ${customer?.name ?? "this customer"}` : ""}` : prob.rows ? "nothing open" : prob.error ? "couldn't read problems" : "reading…"} right="worst first, then impact" delay={0.05}>
          <Queue list={list} loading={!prob.rows && !prob.error} selected={openKey} onOpen={openPanel} scoped={!!scope} />
        </Panel>
        <Panel className="col-span-12 xl:col-span-5" title="Customers" sub={scope ? "select again for all customers" : "select one to scope the page"} right="14 days · share of checks healthy" delay={0.1}>
          {!portfolio ? <LoadingBlock rows={4} /> : customers.length === 0 ? <EmptyNote title="No customer yet">Add a customer and connect their Splunk in Settings › Connections.</EmptyNote> : (
            // Part 3 (scale): the customers that need attention first, six at a time; every customer is one click away.
            <div className="flex flex-col gap-2.5">
              {[...customers]
                .sort((a, b) => (prob.byCustomer.get(b.id)?.open ?? 0) - (prob.byCustomer.get(a.id)?.open ?? 0) || (b.checks.total - b.checks.healthy) - (a.checks.total - a.checks.healthy) || a.name.localeCompare(b.name))
                .slice(0, capAll(allCust ? undefined : 6))
                .map((c) => (
                  <Posture key={c.id} c={c} env={envOf(c.id)} problems={prob.byCustomer.get(c.id)?.open ?? 0} selected={scope === c.id} onPick={() => setScope(scope === c.id ? null : c.id, "push")} />
                ))}
              {customers.length > 6 && (
                <div className="flex items-center justify-between gap-2 pt-1 text-sm">
                  <button type="button" className="text-primary hover:underline" onClick={() => setAllCust(!allCust)}>{allCust ? "Show the first six" : `Show all ${customers.length}`}</button>
                  <Link to="/customers" className="text-muted-foreground hover:text-foreground">Customers overview</Link>
                </div>
              )}
            </div>
          )}
        </Panel>
        <Panel className="col-span-12 xl:col-span-7" title="Where the data stops" sub="source → collection → Splunk → OpsX" delay={0.15}>
          {ov.error ? <ErrorBlock error={ov.error} what="the data path" /> : !ov.data || !portfolio ? <LoadingBlock rows={4} /> : (
            <>
              <PathView rows={ov.data.matrix.filter((m) => !scope || m.id === scope).slice(0, capAll(allPaths ? undefined : 6))} envOf={envOf} portfolio={portfolio} problems={split.own} />
              {!scope && ov.data.matrix.length > 6 && (
                <button type="button" className="mt-3 text-sm text-primary hover:underline" onClick={() => setAllPaths(!allPaths)}>{allPaths ? "Show the first six" : `Show all ${ov.data.matrix.length} customers`}</button>
              )}
            </>
          )}
        </Panel>
        <Panel className="col-span-12 xl:col-span-5" title="Ingestion vs allowance" sub="Per customer day, last 14 days" right={allowances.length > 3 ? <Link to="/ingestion" className="hover:text-foreground">all {allowances.length}</Link> : undefined} delay={0.2}>
          {fleet.error ? <ErrorBlock error={fleet.error} what="ingestion" /> : !fleet.data ? <LoadingBlock rows={4} /> : allowances.length === 0 ? <EmptyNote title="No allowance set">Set the customer allowance in Onboarding & doctor to compare ingestion against it.</EmptyNote> : (
            <div className="flex flex-col gap-5">{allowances.slice(0, 3).map((a) => <IngestChart key={a.id} a={a} />)}</div>
          )}
        </Panel>
        <Panel className="col-span-12 xl:col-span-7" title="Signal pulse" sub="stops and recoveries in the last hour" right="red: stopped · green: back" delay={0.25}>
          {ov.error ? <ErrorBlock error={ov.error} what="recent activity" /> : !ov.data ? <LoadingBlock rows={4} /> : <Pulse events={ov.data.activity} brokenSteady={split.own.some((p) => p.condition === "broken" && p.state === "active")} />}
        </Panel>
        <Panel className="col-span-12 xl:col-span-5" title="AWS" sub={awsData ? `${awsData.account.name} · ${awsData.account.regions.join(", ")}${awsData.scope?.shared || !awsData.scope?.owners.length ? " · shared account" : ""}` : "account posture"} right={awsData ? `read ${agoText(awsData.freshness.lastSuccess) ?? "never"}` : undefined} delay={0.3}>
          {accounts.data && !account ? (
            <EmptyNote title="No AWS account connected" action={<AddConnection variant="outline" />}>OpsX reads exposure, backups, budgets and status checks once an account is connected. Read only.</EmptyNote>
          ) : aws.error ? <ErrorBlock error={aws.error} what="the AWS account" /> : aws.data && "notAttributed" in aws.data ? (
            <p className="text-sm text-muted-foreground">This AWS account belongs to other customers, so it is not shown for {customer?.name ?? "this customer"}.</p>
          ) : !awsData ? <LoadingBlock rows={4} /> : (
            <AwsView d={awsData} queue={awsQueue} findings={awsFindings} dim={!!scope && awsMine !== "customer"} scopeName={customer?.name ?? null} selected={awsOpen} onOpen={setAwsOpen} />
          )}
        </Panel>
      </div>
      <ProblemPanel problem={opened} onClose={() => openPanel(null)} />
      <AwsDetail item={awsQueue.find((x) => x.id === awsOpen) ?? null} onClose={() => setAwsOpen(null)} />
    </V3Page>
  );
}

// ---------------------------------------------------------------------------------------------------------------

// Phase 7 · the platform at a glance (from the approved canvas): Splunk, backups and AWS spend, one tile each, every
// figure from a real read with its own empty, error and permission state. Each tile opens its workspace.
interface RecoveryLite {
  servers: Array<{ id: string; group: string }>;
  items: Array<{ serverId: string; status: { state: string } }>;
  setup: { ready: boolean };
}
function PlatformRow({ envs, envError, aws, awsState, scope }: { envs: Env[] | null; envError: unknown; aws: AwsCC | null; awsState: "ok" | "loading" | "error" | "none" | "other"; scope: string | null }) {
  const { me } = useAuth();
  const engineer = !!me && me.user.role !== "viewer";
  const rec = useLoad(() => (engineer ? api.get<RecoveryLite>("/recovery/workspace") : Promise.resolve(null)), [engineer]);
  const mine = (envs ?? []).filter((e) => !scope || e.customerId === scope || e.customerId === null);
  const reach = mine.filter((e) => e.reachable).length;
  const healthy = mine.filter((e) => e.reachable && e.health === "healthy").length;
  // A customer's backups are the items on that customer's servers; with All customers, everything OpsX can back up.
  const servers = new Set((rec.data?.servers ?? []).filter((s) => !scope || s.group === `customer:${scope}`).map((s) => s.id));
  const items = (rec.data?.items ?? []).filter((i) => !scope || servers.has(i.serverId));
  const saved = items.filter((i) => i.status.state === "saved" || i.status.state === "scheduled").length;
  const failing = items.filter((i) => ["failed", "gaps", "stale"].includes(i.status.state)).length;
  const budget = aws?.cost?.budget ?? aws?.cost?.budgets?.[0] ?? null;
  return (
    <div className="grid grid-cols-1 gap-[22px] md:grid-cols-3">
      <Tile to="/splunk" label="Splunk" state={envError ? "unknown" : !envs ? null : !mine.length ? "none" : reach < mine.length ? "broken" : healthy < mine.length ? "degraded" : "healthy"}
        value={envError ? "—" : !envs ? null : mine.length ? `${healthy}/${mine.length}` : "—"} unit={mine.length ? "healthy" : undefined}
        note={envError ? "Couldn't read the environments" : !envs ? "" : !mine.length ? "No Splunk connected" : reach < mine.length ? `${mine.length - reach} not answering · integration, not the customer` : `${reach} answering`} />
      <Tile to="/recovery" label="Backups" state={!engineer ? "none" : rec.error ? "unknown" : !rec.data ? null : !items.length ? "none" : failing ? "degraded" : saved < items.length ? "degraded" : "healthy"}
        value={!engineer || rec.error ? "—" : !rec.data ? null : items.length ? `${saved}/${items.length}` : "—"} unit={items.length ? "saved" : undefined}
        note={!engineer ? "Engineers and up see backups" : rec.error ? "Couldn't read Recovery" : !rec.data ? "" : !rec.data.setup.ready ? "Backup storage or recovery key not set up" : !items.length ? "Nothing discovered yet" : failing ? `${failing} failed, incomplete or out of date` : saved < items.length ? `${items.length - saved} not saved yet` : "Every discovered item has a usable backup"} />
      <Tile to="/aws/cost" label="AWS spend this month"
        state={awsState === "loading" ? null : awsState !== "ok" || !aws ? (awsState === "error" ? "unknown" : "none") : !aws.cost ? "unknown" : budget?.limit && budget.actual != null ? (budget.actual >= budget.limit ? "broken" : budget.actual >= budget.limit * 0.8 ? "degraded" : "healthy") : "none"}
        value={awsState === "loading" ? null : awsState !== "ok" || !aws?.cost ? "—" : Math.round(aws.cost.mtd).toLocaleString("en-GB")} unit={awsState === "ok" ? aws?.cost?.unit : undefined}
        note={awsState === "loading" ? "" : awsState === "error" ? "Couldn't read the AWS account" : awsState === "none" ? "No AWS account connected" : awsState === "other" ? "The account belongs to other customers" : !aws?.cost ? "No billing read yet" : budget?.limit ? `${Math.round(((budget.actual ?? 0) / budget.limit) * 100)}% of the ${budget.name} budget` : "No AWS budget set"} />
    </div>
  );
}

function Tile({ to, label, state, value, unit, note }: { to: string; label: string; state: PipState | null; value: string | null; unit?: string; note: string }) {
  return (
    <Link to={to} data-r="stat" className="group/tile ox-rise flex min-w-0 flex-col gap-1.5 rounded-[14px] border bg-sidebar px-5 py-4 transition-colors duration-(--dur-1) hover:border-primary/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
      <span className="flex items-center justify-between gap-2 text-[13px] text-muted-foreground">
        <span data-r="label" className="flex items-center gap-2">{state && state !== "none" && <span data-r="tone" className="contents"><StatusPip state={state} /></span>}{state === "none" && <StatusPip state={state} />}{label}</span>
        <ArrowRight className="size-3.5 opacity-0 transition-[opacity,transform] duration-(--dur-1) group-hover/tile:translate-x-0.5 group-hover/tile:opacity-100" aria-hidden />
      </span>
      {value === null ? (
        <span className="mt-1 h-7 w-24 animate-pulse rounded-md bg-card" aria-label={`Reading ${label}`} />
      ) : (
        <span className="flex items-baseline gap-1.5"><b data-r="value" className="font-heading text-[26px] leading-tight font-medium tabular-nums">{value}</b>{unit && <span data-r="unit" className="text-sm text-muted-foreground">{unit}</span>}</span>
      )}
      <span data-r="note" className="truncate text-xs text-muted-foreground" title={note}>{note || " "}</span>
    </Link>
  );
}

// Splunk freshness is in the shell header; these are the reads only Home depends on.
function Freshness({ problemsAt, awsAt, hasAws, licenceUnknown }: { problemsAt: string | null; awsAt: string | null; hasAws: boolean; licenceUnknown: boolean }) {
  const pill = (label: string, at: string | null, title: string) => {
    const fresh = minutesSince(at) <= STALE_MIN;
    return (
      <span key={label} title={title} className="inline-flex h-[30px] items-center gap-2 rounded-full border px-2.5 text-xs whitespace-nowrap text-muted-foreground">
        <span className={cn("size-2 rounded-full", fresh ? "bg-status-ok" : "border-[1.5px] border-dashed border-muted-foreground")} />
        {label} <span className="font-medium text-foreground">{at ? `read ${agoText(at)}` : "not read yet"}</span>
      </span>
    );
  };
  return (
    <div className="-mb-2 flex flex-wrap items-center justify-end gap-1.5" aria-label="Evidence freshness">
      {pill("Problems", problemsAt, "Open problems, read from OpsX's own evaluation")}
      {hasAws && pill("AWS", awsAt, "The newest successful AWS read")}
      {licenceUnknown && (
        <span title="Splunk's licence usage log has no entry for today yet, so today's ingestion is unknown for at least one index" className="inline-flex h-[30px] items-center gap-2 rounded-full border px-2.5 text-xs whitespace-nowrap text-muted-foreground">
          <span className="size-2 rounded-full border-[1.5px] border-dashed border-muted-foreground" />Licence log <span className="font-medium text-foreground">today not written yet</span>
        </span>
      )}
    </div>
  );
}

// The answer: what is happening, why OpsX thinks so, and the one next step.
function Brief({ loading, error, list, counted, scopeName, portfolio, awsCount, unknownChecks, blind, onOpen }: {
  loading: boolean; error: unknown; list: Problem[]; counted: Problem[]; scopeName: string | null; portfolio: PortfolioRow[]; awsCount: number | null; unknownChecks: number; blind: string | null; onOpen: (k: string) => void;
}) {
  if (error) return <ErrorBlock error={error} what="open problems" />;
  // The ring and the lead problem are the report's own summary line; the counts go in as figures.
  const data = useBlock(() => ({
    k: "stats",
    items: [
      { label: "Open problems", value: String(counted.length), note: list[0] ? `first: ${list[0].title}` : undefined, ...(counted.length ? { s: counted.some((p) => p.condition === "broken") ? ("bad" as const) : ("warn" as const) } : {}) },
      ...(awsCount === null ? [] : [{ label: "AWS conditions", value: String(awsCount), note: "counted apart", ...(awsCount ? { s: "warn" as const } : {}) }]),
      { label: "Checks that can't be evaluated", value: String(unknownChecks), note: "unknown, not healthy", ...(unknownChecks ? { s: "unk" as const } : {}) },
    ],
  }));
  if (loading) return <div className="h-[178px] animate-pulse rounded-[14px] border bg-sidebar" aria-label="Reading open problems" />;
  const lead = list[0] ?? null;
  const broken = counted.filter((p) => p.condition === "broken").length;
  type Chip = { n: number; text: string; s: PipState; title: string };
  const chips: Chip[] = ([
    { n: counted.length, text: counted.length === 1 ? "problem" : "problems", s: "none", title: "A problem is one situation (related alarms under one probable cause) or one alarm not grouped yet. Open = not verified recovered." },
    { n: broken, text: "broken", s: "broken", title: "A promise is not met now" },
    { n: counted.filter((p) => p.state === "recovering").length, text: "recovering, not verified", s: "recovering", title: "Healthy checks are adding up; it closes only with fresh evidence" },
    { n: counted.filter((p) => p.condition === "degraded").length, text: "degraded", s: "degraded", title: "Working, but outside what was approved" },
    { n: counted.filter((p) => p.condition === "unknown").length, text: "cannot be judged", s: "unknown", title: "Missing evidence is Unknown, never green" },
  ] satisfies Chip[]).filter((c) => c.n > 0 || c.s === "none");
  if (awsCount) chips.push({ n: awsCount, text: "AWS conditions · counted apart", s: "degraded", title: "The AWS account is counted once, in the AWS panel, never as a customer's problem" });
  if (unknownChecks) chips.push({ n: unknownChecks, text: unknownChecks === 1 ? "check cannot be evaluated" : "checks cannot be evaluated", s: "unknown", title: "Evidence missing or stale for these checks" });
  const share = counted.length ? broken / counted.length : 0;
  const mode = lead?.customerId ? portfolio.find((c) => c.id === lead.customerId)?.status : null;
  return (
    // Phase 7: a quiet panel; the ring and the state word carry the colour, not a tinted wash.
    <section ref={data} aria-label="What matters now" className="ox-rise relative grid grid-cols-1 items-center gap-x-7 gap-y-4 overflow-hidden rounded-[14px] border bg-sidebar p-5 md:p-6 xl:grid-cols-[minmax(0,1fr)_auto]">
      <div className="flex min-w-0 items-center gap-5">
        {/* 88 px so the word under the number fits inside the ring (it was clipped at 76 px). */}
        <div className="relative grid size-[88px] flex-none place-items-center" aria-hidden>
          <svg viewBox="0 0 76 76" className="absolute inset-0"><circle cx="38" cy="38" r="33" fill="none" stroke="var(--muted)" strokeWidth="5" /><circle cx="38" cy="38" r="33" fill="none" stroke={broken ? "var(--bad)" : counted.length ? "var(--warn)" : blind ? "var(--dim)" : "var(--ok)"} strokeWidth="5" strokeLinecap="round" strokeDasharray={`${(Math.max(counted.length ? share : 1, 0.08) * 207.3).toFixed(1)} 207.3`} transform="rotate(-90 38 38)" className="transition-[stroke-dasharray] duration-(--dur-3)" /></svg>
          <span className="flex flex-col items-center"><span className="font-heading text-[30px] leading-none font-semibold">{counted.length}</span><span className="mt-1 text-[10px] text-muted-foreground">{counted.length === 1 ? "problem" : "problems"}</span></span>
        </div>
        <div className="min-w-0">
          {lead ? (
            <>
              <p className="mb-1.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                <span className={cn("text-xs font-medium", TEXT[lead.condition])}>{lead.state === "recovering" ? "Broken · recovering" : WORD[lead.condition] ?? "Unknown"}</span>
                <span>·</span><span>{lead.customer}</span><span>·</span><span>{areaWord(lead)}</span>
                {mode && <><span>·</span><span>{mode === "live" ? "live customer" : "onboarding, no alerts sent"}</span></>}
              </p>
              <h1 className="font-heading text-[21px] leading-tight font-medium text-foreground md:text-[26px]">{lead.title}<span className="text-muted-foreground"> · open {ago(lead.opened) ?? "now"}</span></h1>
              {lead.cause && (
                <p className="mt-2 flex flex-wrap items-baseline gap-2 text-sm text-muted-foreground">
                  <span className={cn("rounded-md border px-1.5 py-0.5 text-[11.5px] font-medium", lead.cause.confirmed ? "border-status-ok/30 bg-status-ok/10 text-status-ok" : "border-hypothesis/35 bg-hypothesis/10 text-hypothesis")}>{lead.cause.confirmed ? "Confirmed cause" : "Hypothesis"}</span>
                  <span>{lead.cause.text}</span>
                </p>
              )}
            </>
          ) : blind ? (
            <>
              <p className="mb-1.5 text-xs font-medium text-status-unknown">Unknown</p>
              <h1 className="font-heading text-[21px] leading-tight font-medium md:text-[26px]">{blind}{scopeName ? ` for ${scopeName}` : ""}</h1>
              <p className="mt-2 text-sm text-muted-foreground">OpsX can't say that all is well until it has read evidence.</p>
            </>
          ) : (
            <>
              <p className="mb-1.5 text-xs font-medium text-status-ok">Clear</p>
              <h1 className="font-heading text-[21px] leading-tight font-medium md:text-[26px]">Nothing needs you{scopeName ? ` for ${scopeName}` : ""}</h1>
              <p className="mt-2 text-sm text-muted-foreground">No open problem. Unknown checks and AWS conditions, if any, are listed below.</p>
            </>
          )}
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        {lead && <Button className="h-10 rounded-[11px] px-4" onClick={() => onOpen(lead.key)}>Open investigation <ArrowRight /></Button>}
        {!lead && blind && <AddConnection size="default" className="h-10 rounded-[11px] px-4" />}
        <Button asChild variant="outline" className="h-10 rounded-[11px] px-4"><Link to="/issues">All problems</Link></Button>
      </div>
      <div className="col-span-full flex flex-wrap gap-2 border-t border-border/60 pt-3">
        {chips.map((c) => (
          <span key={c.text} title={c.title} className="inline-flex h-[30px] items-center gap-2 rounded-full border bg-background/30 px-3 text-[12.5px] text-muted-foreground">
            <StatusPip state={c.s} /><b className="font-mono text-xs font-semibold text-foreground">{c.n}</b>{c.text}
          </span>
        ))}
      </div>
    </section>
  );
}

function Queue({ list, loading, selected, onOpen, scoped }: { list: Problem[]; loading: boolean; selected: string | null; onOpen: (k: string) => void; scoped: boolean }) {
  if (loading) return <LoadingBlock rows={5} />;
  if (!list.length) return <EmptyNote title="Nothing open">No open problem in this scope. Missing evidence is shown as Unknown, never as clear.</EmptyNote>;
  const shown = list.slice(0, capAll(8));
  return (
    <>
      <div className="flex flex-col gap-1.5">
        {shown.map((p) => <ProblemRow key={p.key} p={p} selected={selected === p.key} onOpen={onOpen} />)}
      </div>
      <p className="mt-3 px-0.5 text-xs text-muted-foreground">
        {list.length > shown.length ? <Link to="/issues" className="text-primary hover:underline">See all {list.length} in Problems</Link> : null}
        {list.length > shown.length ? " · " : ""}
        {scoped ? "This customer's own problems first; shared ones are listed, never counted as theirs." : "The AWS account is counted once, in the AWS panel."}
      </p>
    </>
  );
}

// Source → collection → Splunk → OpsX for each customer. Purple dashed marks where OpsX suspects the break.
export function PathView({ rows, envOf, portfolio, problems }: { rows: Overview["matrix"]; envOf: (id: string) => Env | null; portfolio: PortfolioRow[]; problems: Problem[] }) {
  if (!rows.length) return <EmptyNote title="No customer connected">Connect a customer's Splunk to see its data path.</EmptyNote>;
  return (
    <>
      <div className="flex flex-col gap-6">
        {rows.map((m) => {
          const env = envOf(m.id);
          const pf = portfolio.find((c) => c.id === m.id);
          // The break is suspected before Splunk when the customer's telemetry is broken and Splunk is reachable.
          // Only an active break: a recovering one is not where the data stops now.
          const telemetryBroken = problems.some((p) => p.customerId === m.id && p.area === "Telemetry" && p.condition === "broken" && p.state === "active");
          const splunkCond = env ? (env.reachable ? env.health : "unknown") : null;
          const freshRead = minutesSince(env?.lastRead) <= STALE_MIN;
          const res = env?.resources;
          return (
            <div key={m.id} className="ox-rise flex flex-col gap-1">
              <span data-no-report className="flex items-center gap-2 text-sm font-medium text-foreground"><StatusPip state={pipOf(m.telemetry.condition)} />{m.name}</span>
              <DeliveryLine
                label={`${m.name}: delivery from sources to OpsX`}
                stations={[
                  { label: "Sources", state: pipOf(m.telemetry.condition), value: m.telemetry.note || "No checks", note: telemetryBroken ? "stopped, see Needs you now" : "as the checks report" },
                  { label: "Collection", state: "unknown", value: "Not observed", note: "network, collector or forwarder: no direct check" },
                  {
                    label: env?.name ?? m.splunk ?? "Splunk",
                    state: splunkCond ? pipOf(splunkCond) : null,
                    value: env ? (env.reachable ? `Reachable · ${(WORD[env.health] ?? "unknown").toLowerCase()}` : "Integration unavailable") : "Not connected",
                    note: res ? `CPU ${Math.round(res.cpuPercent ?? 0)}% · mem ${Math.round(res.memPercent ?? 0)}% · disk ${Math.round(res.disk?.usedPercent ?? 0)}%` : env ? "no resource reading" : "connect in Settings",
                  },
                  { label: "OpsX", state: null, self: true, value: pf ? `${pf.checks.total} checks` : "—", note: pf ? (pf.status === "live" ? (pf.checks.unknown ? `${pf.checks.unknown} cannot be evaluated` : "all evaluated") : "onboarding: no alerts sent") : "" },
                ]}
                // Only a verified hop moves (owner, 11 Dec). Healthy checks prove data from the sources reaches Splunk,
                // through collection; degraded checks prove it arrives late or partly. OpsX's own reads prove the last hop.
                hops={[
                  telemetryBroken && env?.reachable
                    ? { s: "suspect", label: "probable break" }
                    : { s: m.telemetry.condition === "healthy" ? "ok" : m.telemetry.condition === "degraded" ? "degraded" : "unknown" },
                  !env
                    ? { s: "none" }
                    : m.telemetry.condition === "healthy"
                      ? { s: "ok", label: "data arriving" }
                      : m.telemetry.condition === "degraded"
                        ? { s: "degraded", label: "late or partial" }
                        : { s: "unknown", label: telemetryBroken ? "not arriving" : undefined },
                  !env
                    ? { s: "none" }
                    : !env.reachable
                      ? { s: "down", label: "no answer" }
                      : freshRead
                        ? { s: "ok", label: env.lastRead ? `read ${agoText(env.lastRead)}` : undefined }
                        : { s: "degraded", label: env.lastRead ? `last read ${agoText(env.lastRead)}` : "not read yet" },
                ]}
              />
            </div>
          );
        })}
      </div>
      <div className="mt-4 border-t border-border/60 pt-3"><HopLegend /></div>
    </>
  );
}

// Daily ingestion against the approved allowance, 14 days ending today. Missing days and an unknown today are drawn.
export function IngestChart({ a }: { a: Allowance }) {
  const [hover, setHover] = useState<number | null>(null);
  const days = useMemo(() => {
    // The customer's days, as the server counts them; a UTC day would shift the bars near midnight.
    const key = new Intl.DateTimeFormat("en-CA", { timeZone: a.timezone });
    const out: Array<{ day: string; mib: number | null; today: boolean }> = [];
    for (let i = 13; i >= 0; i--) {
      const d = key.format(new Date(Date.now() - i * 86_400_000));
      const hit = a.days.find((x) => x.day === d);
      out.push({ day: d, mib: i === 0 ? a.usedMib : (hit?.mib ?? null), today: i === 0 });
    }
    return out;
  }, [a]);
  const top = Math.max(a.allowedMib, a.projection?.value ?? 0, ...days.map((d) => d.mib ?? 0)) * 1.12 || 1;
  const measured = days.filter((d) => !d.today && d.mib !== null);
  const over = measured.filter((d) => (d.mib ?? 0) > a.allowedMib).length;
  const fmt = fmtDay;
  const h = hover !== null ? days[hover] : null;
  const todayNote = a.usedMib === null ? "Today not known yet: no licence-log entry" : `${size(a.usedMib)} so far today (${Math.round(a.percent ?? 0)}%)`;
  return (
    <div className="ox-rise">
      <div className="flex flex-wrap items-baseline gap-2"><b className="font-semibold">{a.customer}</b><span className="text-xs text-muted-foreground">{a.scope === "customer" ? "all data" : <span className="font-mono">index {a.index}</span>}</span><span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground"><span className="w-4 border-t-[1.5px] border-dashed border-foreground/55" aria-hidden />{a.allowedMib} MiB allowance</span><span className="ml-auto text-xs text-muted-foreground">{measured.length ? `above the allowance on ${over} of ${measured.length} measured days` : "no measured day yet"}</span></div>
      <div className="group/ing relative flex h-24 items-end gap-1 pt-1.5" aria-label={`${a.customer}: daily ingestion against an allowance of ${size(a.allowedMib)}`} onMouseLeave={() => setHover(null)}>
        {days.map((d, i) => (
          <span key={d.day} onMouseEnter={() => setHover(i)} title={`${fmt(d.day)}: ${d.mib === null ? (d.today ? "not known yet" : "no licence-log entry") : `${size(d.mib)}${d.today ? " so far" : ""}`}`}
            className={cn("ox-grow min-w-[5px] flex-1 rounded-t rounded-b-[1px] transition-opacity duration-(--dur-1) group-hover/ing:opacity-50 hover:!opacity-100",
              d.mib === null ? "border-[1.5px] border-b-0 border-dashed border-input" : d.today ? "ox-hatch" : d.mib > a.allowedMib ? "bg-status-warn/85" : "bg-primary/70")}
            style={{ height: `${d.mib === null ? 28 : Math.max(4, (d.mib / top) * 100)}%`, animationDelay: `${i * 0.03}s` }} />
        ))}
        <span className="pointer-events-none absolute right-0 left-0 border-t-[1.5px] border-dashed border-foreground/55" title={`Allowance ${size(a.allowedMib)} per day`} style={{ bottom: `${(a.allowedMib / top) * 100}%` }} />
        {a.projection && <span className="pointer-events-none absolute right-0 w-[6%] border-t-2 border-status-warn" title="Projected end of day" style={{ bottom: `${(a.projection.value / top) * 100}%` }} />}
      </div>
      <div className="mt-1.5 flex justify-between gap-2 text-[11.5px] text-muted-foreground">
        <span>{h ? fmt(h.day) : todayNote}</span>
        <b className="font-medium text-foreground">{h ? (h.mib === null ? (h.today ? "not known yet" : "no licence-log entry that day") : `${size(h.mib)} · ${Math.round((h.mib / a.allowedMib) * 100)}% of allowance`) : a.projection ? `projected ~${size(a.projection.value)} · ${a.projection.confidence} confidence` : `allowance ${size(a.allowedMib)} / day`}</b>
      </div>
    </div>
  );
}

// Stops and recoveries per source in the last hour (opened / verified recovered events), so flapping is visible.
export function Pulse({ events, brokenSteady }: { events: Overview["activity"]; brokenSteady: boolean }) {
  const [hover, setHover] = useState<string | null>(null);
  const SPAN = 60;
  const end = Date.now();
  const start = end - SPAN * 60_000;
  const recent = events.filter((e) => (e.kind === "opened" || e.kind === "recovered") && Date.parse(e.at) >= start).sort((a, b) => a.at.localeCompare(b.at));
  const nameOf = (t: string) => { const tail = t.split(" · ").pop() ?? t; return tail.includes("/") ? tail.slice(tail.lastIndexOf("/") + 1) : tail; };
  const byName = new Map<string, typeof recent>();
  for (const e of recent) byName.set(nameOf(e.title), [...(byName.get(nameOf(e.title)) ?? []), e]);
  const lanes = [...byName.entries()].sort((a, b) => b[1].length - a[1].length).slice(0, 8).map(([name, ev]) => {
    const pos = (iso: string) => Math.max(0, Math.min(100, ((Date.parse(iso) - start) / (SPAN * 60_000)) * 100));
    const segs: Array<{ left: number; width: number }> = [];
    let down: number | null = ev[0]?.kind === "recovered" ? 0 : null;
    let stops = 0, longest = 0;
    for (const e of ev) {
      if (e.kind === "opened") { down = pos(e.at); stops++; }
      else if (down !== null) { const x = pos(e.at); segs.push({ left: down, width: x - down }); longest = Math.max(longest, ((x - down) / 100) * SPAN); down = null; }
    }
    const downNow = down !== null;
    if (downNow) segs.push({ left: down!, width: 100 - down! });
    return { name, full: ev[0]?.title ?? name, customer: ev[0]?.customer ?? null, ev, segs, stops, longest: Math.round(longest), downNow, pos };
  });
  if (!lanes.length) {
    return <p className="rounded-[10px] border bg-card px-3 py-2.5 text-sm text-muted-foreground">No source stopped or came back in the last hour.{brokenSteady ? " The broken sources above have been silent longer: a steady outage, not flapping." : ""}</p>;
  }
  const flapping = lanes.filter((l) => l.stops >= 2);
  const totalStops = lanes.reduce((n, l) => n + l.stops, 0);
  const downNow = lanes.filter((l) => l.downNow).length;
  const who = [...new Set(lanes.map((l) => l.customer).filter(Boolean))].join(", ");
  const hl = lanes.find((l) => l.name === hover) ?? null;
  const clock = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" });
  const axis = [0, 15, 30, 45, 60].map((m) => clock(new Date(start + m * 60_000).toISOString()));
  return (
    <>
      <div className="mb-3.5 flex items-start gap-2.5 rounded-[10px] border border-hypothesis/30 bg-hypothesis/8 px-3 py-2.5 text-[13px] text-foreground">
        <Waves className="mt-0.5 size-4 flex-none text-hypothesis" aria-hidden />
        <span>{flapping.length >= 2
          ? `${who ? `${who}: ` : ""}${flapping.length} sources stopped ${totalStops} times in the last hour${downNow ? `, ${downNow} down now` : ", all back now"}. Many sources flapping together usually points at a shared path, not the sources.`
          : `${plural(totalStops, "stop")} on ${plural(lanes.length, "source")} in the last hour${downNow ? `, ${downNow} down now` : ""}.`}</span>
      </div>
      <div className="flex flex-col gap-[7px]">
        {lanes.map((l) => (
          <div key={l.name} onMouseEnter={() => setHover(l.name)} onMouseLeave={() => setHover(null)} className="grid grid-cols-[84px_minmax(0,1fr)] items-center gap-2.5 rounded-lg px-1 py-[3px] text-xs transition-colors duration-(--dur-1) hover:bg-card sm:grid-cols-[120px_minmax(0,1fr)_92px]">
            <span className="truncate font-mono text-muted-foreground" title={l.full}>{l.name}</span>
            <span className="relative h-4 rounded bg-card">
              {l.segs.map((s, i) => <span key={i} className="absolute top-[3px] bottom-[3px] rounded-[3px] bg-status-bad/75" style={{ left: `${s.left}%`, width: `${Math.max(0.6, s.width)}%` }} />)}
              {l.ev.map((e) => <span key={e.key} title={`${clock(e.at)} UTC · ${e.kind === "opened" ? "stopped" : "back"}`} className={cn("absolute -top-px h-[18px] w-0.5 rounded-sm", e.kind === "opened" ? "bg-status-bad" : "bg-status-ok")} style={{ left: `${l.pos(e.at)}%` }} />)}
            </span>
            <span className="hidden text-right font-mono text-[11.5px] text-muted-foreground sm:block">{l.downNow ? "down now" : plural(l.stops, "stop")}</span>
          </div>
        ))}
      </div>
      <div className="mt-1 grid grid-cols-[84px_minmax(0,1fr)] gap-2.5 px-1 text-[10.5px] text-muted-foreground sm:grid-cols-[120px_minmax(0,1fr)_92px]"><span /><span className="flex justify-between">{axis.map((t) => <span key={t}>{t}</span>)}</span></div>
      <div className="mt-2.5 flex justify-between gap-2 text-[11.5px] text-muted-foreground">
        <span className="truncate">{hl ? hl.full : "Hover a lane for its history · times in UTC"}</span>
        <b className="font-medium whitespace-nowrap text-foreground">{hl ? `${plural(hl.stops, "stop")}${hl.longest ? ` · longest gap ${hl.longest} min` : ""}${hl.downNow ? " · down now" : ""}` : `${plural(lanes.length, "source")} changed`}</b>
      </div>
    </>
  );
}

function AwsView({ d, queue, findings, dim, scopeName, selected, onOpen }: { d: AwsCC; queue: QueueItem[]; findings: QueueItem[]; dim: boolean; scopeName: string | null; selected: string | null; onOpen: (id: string) => void }) {
  const [hyg, setHyg] = useState(false);
  const budget = d.cost?.budget ?? d.cost?.budgets?.[0] ?? null;
  const ratio = budget?.limit && budget.actual != null ? budget.actual / budget.limit : null;
  const C = 2 * Math.PI * 38;
  const fig = (k: string) => d.figures.find((f) => f.key === k);
  const inst = fig("instances");
  const vis = fig("visibility");
  return (
    <div className={cn("flex flex-col gap-3.5 transition-opacity duration-(--dur-2)", dim && "opacity-60")}>
      {dim && <p className="rounded-[10px] border bg-card px-3 py-2 text-[13px] text-muted-foreground">This AWS account is shared, so its conditions are not counted as {scopeName ?? "this customer"}'s problems.</p>}
      <div className="flex flex-wrap items-center gap-4">
        <div className="relative size-[92px] flex-none" title={budget ? `AWS Budgets: ${budget.actual} of ${budget.limit} ${d.cost?.unit ?? ""} this month` : "No AWS budget read"}>
          <svg viewBox="0 0 92 92" className="absolute inset-0 -rotate-90" aria-hidden>
            <circle cx="46" cy="46" r="38" fill="none" stroke="var(--muted)" strokeWidth="8" />
            {ratio !== null && <circle cx="46" cy="46" r="38" fill="none" stroke={ratio >= 1 ? "var(--bad)" : ratio >= 0.8 ? "var(--warn)" : "var(--ok)"} strokeWidth="8" strokeLinecap="round" strokeDasharray={`${(Math.min(ratio, 1) * C).toFixed(1)} ${C.toFixed(1)}`} />}
            {ratio !== null && ratio > 1 && <circle cx="46" cy="46" r="38" fill="none" stroke="var(--bad)" strokeOpacity=".45" strokeWidth="8" strokeLinecap="round" strokeDasharray={`${(Math.min(ratio - 1, 1) * C).toFixed(1)} ${C.toFixed(1)}`} />}
          </svg>
          <span className="absolute inset-0 flex flex-col items-center justify-center"><b className="font-heading text-xl font-semibold">{ratio !== null ? `${Math.round(ratio * 100)}%` : "—"}</b><span className="text-[10.5px] text-muted-foreground">{ratio !== null ? "of budget" : "no budget"}</span></span>
        </div>
        <div className="grid min-w-0 flex-1 grid-cols-3 gap-2">
          <Stat label="Instances" value={inst?.value ?? "—"} of={inst?.of} tone={inst ? "text-status-ok" : ""} title={inst?.sub ?? "EC2 status checks as AWS reports them"} />
          <Stat label="Recovery proven" value={d.backup.readable ? String(d.backup.verified) : "—"} of={d.backup.readable ? String(d.backup.volumes) : undefined} tone={d.backup.readable && d.backup.verified < d.backup.volumes ? "text-status-warn" : ""} title="A completed snapshot is a backup; only a passed restore test proves recovery" />
          <Stat label="Checks visible" value={vis?.value ?? "—"} of={vis?.of} tone={vis && vis.value !== vis.of ? "text-muted-foreground" : ""} title={vis?.sub ?? "Checks OpsX could read"} />
        </div>
      </div>
      <div>
        {queue.length === 0 ? <p className="px-2 py-1 text-sm text-muted-foreground">No AWS condition open.</p> : queue.map((x) => (
          <button key={x.id} type="button" onClick={() => onOpen(x.id)} className={cn("flex w-full items-center gap-2.5 rounded-[10px] px-2.5 py-[9px] text-left transition-colors duration-(--dur-1) hover:bg-card", selected === x.id && "bg-primary/8")}>
            <StatusPip state={x.tone === "bad" ? "broken" : x.tone === "warn" ? "degraded" : "unknown"} />
            <span className="min-w-0 flex-1 truncate text-[13px]">{x.title}</span>
            <span className="text-[11px] text-muted-foreground capitalize">{x.kind}</span>
          </button>
        ))}
        {findings.length > 0 && (
          <>
            <button type="button" onClick={() => setHyg((v) => !v)} aria-expanded={hyg} className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs text-muted-foreground hover:bg-card hover:text-foreground">
              <ChevronRight className={cn("size-3 transition-transform duration-(--dur-2)", hyg && "rotate-90")} aria-hidden />{plural(findings.length, "configuration finding")}, listed apart from conditions
            </button>
            {hyg && <div className="ox-rise ml-1.5 flex flex-col gap-0.5 border-l pl-2">{findings.map((f) => <span key={f.id} className="px-1.5 py-1 text-[12.5px] text-muted-foreground">{f.title}</span>)}</div>}
          </>
        )}
      </div>
    </div>
  );
}

function Stat({ label, value, of, tone, title }: { label: string; value: string; of?: string; tone?: string; title: string }) {
  return (
    <span title={title} className="min-w-0 rounded-[10px] bg-card px-2.5 py-2">
      <span className="block truncate text-[11px] text-muted-foreground">{label}</span>
      <span className={cn("font-heading text-lg font-semibold", tone)}>{value}{of && <small className="font-sans text-xs font-normal text-muted-foreground"> /{of}</small>}</span>
    </span>
  );
}

// An AWS condition in the side preview: why, how sure, from where, what it touches, what to do (each step needs an approval).
function AwsDetail({ item, onClose }: { item: QueueItem | null; onClose: () => void }) {
  return (
    <SidePanel open={!!item} onClose={onClose} title={item?.title ?? ""} report={item ? { title: item.title, kind: "AWS condition", customer: null, customerId: null, filters: [], summary: { text: item.title, s: "warn" } } : undefined} description={item ? `AWS condition · ${item.kind} · ${item.certainty}` : undefined}>
      {item && (
        <div className="flex flex-col gap-5 text-sm">
          <div className="rounded-xl border bg-card p-3.5"><p>{item.why}</p><p className="mt-2 text-xs text-muted-foreground">Source: {item.source}</p></div>
          {item.affected.length > 0 && <PanelBlock title="Affected"><ul className="flex flex-col gap-1.5">{item.affected.map((a) => <li key={a.row + a.name} className="flex justify-between gap-3 rounded-lg bg-card px-2.5 py-2"><span>{a.name}</span><span className="text-right text-muted-foreground">{a.detail ?? a.type}</span></li>)}</ul></PanelBlock>}
          {item.causes.length > 0 && <PanelBlock title="Because of"><ul className="flex flex-col gap-1.5">{item.causes.map((a) => <li key={a.row + a.name} className="flex justify-between gap-3 rounded-lg bg-card px-2.5 py-2"><span>{a.name}</span><span className="text-right text-muted-foreground">{a.detail ?? a.type}</span></li>)}</ul></PanelBlock>}
          {item.verify && <PanelBlock title="How OpsX will verify the fix"><p className="text-muted-foreground">{item.verify}</p></PanelBlock>}
          <p className="text-xs text-muted-foreground">The AWS account is counted once, here and on AWS, never as one customer's problem. Any change goes through an approval.</p>
          {item.action && <Button asChild><Link to={item.action.link}>{item.action.label} <ArrowRight /></Link></Button>}
        </div>
      )}
    </SidePanel>
  );
}
