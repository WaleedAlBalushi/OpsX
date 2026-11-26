import { useMemo, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowRight, ChevronRight, Waves } from "lucide-react";
import { api } from "../../api";
import type { QueueItem } from "../../console/ops";
import { usePortfolio, type PortfolioRow } from "../../portfolio";
import { useScope } from "../../scope";
import { useLoad } from "../../ui";
import { awsOwnership, awsSplit, splitOpen, type Problem } from "../problems";
import { useProblems } from "../problems-context";
import { ProblemPanel } from "./ProblemPanel";
import { SidePanel, PanelBlock } from "../panel";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { EmptyNote, ErrorBlock, LoadingBlock, V3Page } from "../page";
import { ago, agoText, pipOf, StatusPip, type PipState } from "../status";

// Home · Command Center, in the OpsX design language (docs/design/DESIGN_LANGUAGE.md). Approved prototype:
// canvas "OpsX Home — Command Center prototype" (26 Nov 2026). Question: "What is happening, what matters, and what
// do I do next?" The brief answers it in one sentence; the panels below support it, each in its own shape.
// Read only. Owner APIs (unchanged from the previous Home): /api/situations + /api/issues (problems), /api/portfolio,
// /api/console/overview, /api/ingestion/fleet, /api/aws/accounts, /api/aws/command-center.

interface Env {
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
interface Overview {
  lastCheck: string | null;
  matrix: Array<{ id: string; name: string; status: string; splunk: string | null; telemetry: { condition: string | null; note: string } }>;
  activity: Array<{ key: string; at: string; kind: string; title: string; condition: string; customer: string | null }>;
  environments: Env[];
}
interface Allowance {
  id: string;
  customerId: string;
  customer: string;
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

const WORD: Record<string, string> = { broken: "Broken", degraded: "Degraded", unknown: "Unknown", healthy: "Healthy" };
const TEXT: Record<string, string> = { broken: "text-status-bad", degraded: "text-status-warn", unknown: "text-muted-foreground", healthy: "text-status-ok", recovering: "text-status-ok" };
const STALE_MIN = 15;
const minutesSince = (iso: string | null | undefined) => (iso ? (Date.now() - Date.parse(iso)) / 60_000 : Infinity);
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
const areaWord = (p: Problem) =>
  p.levelLabel === "Licence allowance" ? "Licence" : p.area === "Splunk Operations" ? "Splunk server" : p.area === "AWS Operations" ? "AWS" : p.area;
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

  // One definition of an open problem (app/problems.ts): a customer's own; shared ones listed with All customers.
  const split = splitOpen(prob.rows ?? [], scope);
  const list = ranked([...split.own, ...split.shared]);
  const counted = scope ? split.own : [...split.own, ...split.shared];
  const { problems: awsQueue, findings: awsFindings } = awsSplit(awsData?.queue ?? []);
  const awsMine = awsOwnership(awsData?.scope, scope);
  const customers = (portfolio ?? []).filter((c) => !scope || c.id === scope);
  const envOf = (id: string) => (ov.data?.environments ?? []).find((e) => e.customerId === id) ?? null;
  const allowances = fleet.data?.allowances ?? [];

  return (
    <V3Page className="gap-6">
      <Freshness problemsAt={prob.checkedAt?.toISOString() ?? null} splunkAt={ov.data?.lastCheck ?? null} awsAt={awsData?.freshness.lastSuccess ?? null} hasAws={!!account} licenceUnknown={allowances.some((a) => a.usedMib === null)} />
      <Brief
        loading={!prob.rows && !prob.error}
        error={prob.error}
        list={list}
        counted={counted}
        scopeName={customer?.name ?? null}
        portfolio={portfolio ?? []}
        awsCount={scope ? null : awsData ? awsQueue.length : null}
        unknownChecks={customers.reduce((n, c) => n + (c.checks.unknown ?? 0), 0)}
        onOpen={openPanel}
      />
      <div className="grid grid-cols-12 gap-[22px]">
        <Panel className="col-span-12 xl:col-span-7" title="Needs you now" sub={list.length ? `${plural(list.length, "problem")}${scope ? ` for ${customer?.name ?? "this customer"}` : ""}` : "nothing open"} right="worst first, then impact" delay={0.05}>
          <Queue list={list} loading={!prob.rows && !prob.error} selected={openKey} onOpen={openPanel} scoped={!!scope} />
        </Panel>
        <Panel className="col-span-12 xl:col-span-5" title="Customers" sub={scope ? "select again for all customers" : "select one to scope the page"} right="14 days · share of checks healthy" delay={0.1}>
          {!portfolio ? <LoadingBlock rows={4} /> : customers.length === 0 ? <EmptyNote title="No customer yet">Add a customer and connect their Splunk in Settings › Connections.</EmptyNote> : (
            <div className="flex flex-col gap-2.5">
              {customers.map((c) => (
                <Posture key={c.id} c={c} env={envOf(c.id)} problems={prob.byCustomer.get(c.id)?.open ?? 0} selected={scope === c.id} onPick={() => setScope(scope === c.id ? null : c.id, "push")} />
              ))}
            </div>
          )}
        </Panel>
        <Panel className="col-span-12 xl:col-span-7" title="Where the data stops" sub="source → collection → Splunk → OpsX" delay={0.15}>
          {ov.error ? <ErrorBlock error={ov.error} what="the data path" /> : !ov.data || !portfolio ? <LoadingBlock rows={4} /> : (
            <PathView rows={ov.data.matrix.filter((m) => !scope || m.id === scope)} envOf={envOf} portfolio={portfolio} problems={split.own} />
          )}
        </Panel>
        <Panel className="col-span-12 xl:col-span-5" title="Ingestion vs allowance" sub="MiB per day, last 14 days" right={allowances.length > 3 ? <Link to="/ingestion" className="hover:text-foreground">all {allowances.length}</Link> : undefined} delay={0.2}>
          {fleet.error ? <ErrorBlock error={fleet.error} what="ingestion" /> : !fleet.data ? <LoadingBlock rows={4} /> : allowances.length === 0 ? <EmptyNote title="No allowance approved">Approve a daily allowance on the customer's Setup to compare ingestion against it.</EmptyNote> : (
            <div className="flex flex-col gap-5">{allowances.slice(0, 3).map((a) => <IngestChart key={a.id} a={a} />)}</div>
          )}
        </Panel>
        <Panel className="col-span-12 xl:col-span-7" title="Signal pulse" sub="stops and recoveries in the last hour" right="red: stopped · green: back" delay={0.25}>
          {ov.error ? <ErrorBlock error={ov.error} what="recent activity" /> : !ov.data ? <LoadingBlock rows={4} /> : <Pulse events={ov.data.activity} brokenSteady={split.own.some((p) => p.condition === "broken" && p.state === "active")} />}
        </Panel>
        <Panel className="col-span-12 xl:col-span-5" title="AWS" sub={awsData ? `${awsData.account.name} · ${awsData.account.regions.join(", ")}${awsData.scope?.shared || !awsData.scope?.owners.length ? " · shared account" : ""}` : "account posture"} right={awsData ? `read ${agoText(awsData.freshness.lastSuccess) ?? "never"}` : undefined} delay={0.3}>
          {accounts.data && !account ? (
            <EmptyNote title="No AWS account connected" action={<Button asChild size="sm" variant="outline"><Link to="/aws/accounts?view=accounts">Connect AWS</Link></Button>}>OpsX reads exposure, backups, budgets and status checks once an account is connected. Read only.</EmptyNote>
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

function Panel({ title, sub, right, className, delay = 0, children }: { title: string; sub?: ReactNode; right?: ReactNode; className?: string; delay?: number; children: ReactNode }) {
  return (
    <section aria-label={title} className={cn("ox-rise min-w-0 rounded-2xl border bg-sidebar p-4 sm:p-[18px]", className)} style={{ animationDelay: `${delay}s` }}>
      <div className="mb-3.5 flex flex-wrap items-baseline gap-x-3 gap-y-1 px-0.5">
        <h2 className="font-heading text-base font-semibold text-foreground">{title}</h2>
        {sub && <span className="text-[12.5px] text-muted-foreground">{sub}</span>}
        {right && <span className="ml-auto text-xs text-muted-foreground">{right}</span>}
      </div>
      {children}
    </section>
  );
}

function Freshness({ problemsAt, splunkAt, awsAt, hasAws, licenceUnknown }: { problemsAt: string | null; splunkAt: string | null; awsAt: string | null; hasAws: boolean; licenceUnknown: boolean }) {
  const pill = (label: string, at: string | null, title: string) => {
    const fresh = minutesSince(at) <= STALE_MIN;
    return (
      <span key={label} title={title} className="inline-flex h-[30px] items-center gap-2 rounded-full border px-2.5 text-xs whitespace-nowrap text-muted-foreground">
        <span className={cn("size-2 rounded-full", fresh ? "ox-beat bg-status-ok" : "border-[1.5px] border-dashed border-muted-foreground")} />
        {label} <span className="font-medium text-foreground">{at ? `read ${agoText(at)}` : "not read yet"}</span>
      </span>
    );
  };
  return (
    <div className="-mb-2 flex flex-wrap items-center justify-end gap-1.5" aria-label="Evidence freshness">
      {pill("Problems", problemsAt, "Open problems, read from OpsX's own evaluation")}
      {pill("Splunk", splunkAt, "The newest successful Splunk health read; older than 15 min counts as stale")}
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
function Brief({ loading, error, list, counted, scopeName, portfolio, awsCount, unknownChecks, onOpen }: {
  loading: boolean; error: unknown; list: Problem[]; counted: Problem[]; scopeName: string | null; portfolio: PortfolioRow[]; awsCount: number | null; unknownChecks: number; onOpen: (k: string) => void;
}) {
  if (error) return <ErrorBlock error={error} what="open problems" />;
  if (loading) return <div className="h-[178px] animate-pulse rounded-[18px] border bg-sidebar" aria-label="Reading open problems" />;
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
  const tint = lead ? (lead.condition === "broken" ? "var(--bad)" : lead.condition === "degraded" ? "var(--warn)" : "var(--dim)") : "var(--ok)";
  const mode = lead?.customerId ? portfolio.find((c) => c.id === lead.customerId)?.status : null;
  return (
    <section aria-label="What matters now" className="ox-rise relative grid grid-cols-1 items-center gap-x-7 gap-y-4 overflow-hidden rounded-[18px] border p-5 md:p-6 xl:grid-cols-[minmax(0,1fr)_auto]"
      style={{ background: `radial-gradient(120% 140% at 0% 0%, color-mix(in oklab, ${tint} 14%, var(--canvas)) 0%, var(--canvas) 55%)` }}>
      <div className="flex min-w-0 items-center gap-5">
        <div className="relative grid size-[76px] flex-none place-items-center" aria-hidden>
          <svg viewBox="0 0 76 76" className="absolute inset-0"><circle cx="38" cy="38" r="33" fill="none" stroke="var(--muted)" strokeWidth="5" /><circle cx="38" cy="38" r="33" fill="none" stroke={broken ? "var(--bad)" : counted.length ? "var(--warn)" : "var(--ok)"} strokeWidth="5" strokeLinecap="round" strokeDasharray={`${(Math.max(counted.length ? share : 1, 0.08) * 207.3).toFixed(1)} 207.3`} transform="rotate(-90 38 38)" className="transition-[stroke-dasharray] duration-(--dur-3)" /></svg>
          <span className="flex flex-col items-center"><span className="font-heading text-[30px] leading-none font-semibold">{counted.length}</span><span className="mt-0.5 text-[10px] tracking-[0.08em] text-muted-foreground uppercase">{counted.length === 1 ? "problem" : "problems"}</span></span>
        </div>
        <div className="min-w-0">
          {lead ? (
            <>
              <p className="mb-1.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                <span className={cn("text-[11px] font-semibold tracking-[0.06em] uppercase", TEXT[lead.condition])}>{lead.state === "recovering" ? "Broken · recovering" : WORD[lead.condition] ?? "Unknown"}</span>
                <span>·</span><span>{lead.customer}</span><span>·</span><span>{areaWord(lead)}</span>
                {mode && <><span>·</span><span>{mode === "live" ? "live customer" : "onboarding, no alerts sent"}</span></>}
              </p>
              <h1 className="font-heading text-[21px] leading-tight font-medium text-foreground md:text-[26px]">{lead.title}<span className="text-muted-foreground"> · open {ago(lead.opened) ?? "now"}</span></h1>
              {lead.cause && (
                <p className="mt-2 flex flex-wrap items-baseline gap-2 text-sm text-muted-foreground">
                  <span className={cn("rounded-md border px-1.5 py-0.5 text-[10.5px] font-semibold tracking-[0.07em] uppercase", lead.cause.confirmed ? "border-status-ok/30 bg-status-ok/10 text-status-ok" : "border-hypothesis/35 bg-hypothesis/10 text-hypothesis")}>{lead.cause.confirmed ? "Confirmed cause" : "Hypothesis"}</span>
                  <span>{lead.cause.text}</span>
                </p>
              )}
            </>
          ) : (
            <>
              <p className="mb-1.5 text-[11px] font-semibold tracking-[0.06em] text-status-ok uppercase">Clear</p>
              <h1 className="font-heading text-[21px] leading-tight font-medium md:text-[26px]">Nothing needs you{scopeName ? ` for ${scopeName}` : ""}</h1>
              <p className="mt-2 text-sm text-muted-foreground">No open problem. Unknown checks and AWS conditions, if any, are listed below.</p>
            </>
          )}
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        {lead && <Button className="h-10 rounded-[11px] px-4" onClick={() => onOpen(lead.key)}>Open investigation <ArrowRight /></Button>}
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
  const shown = list.slice(0, 8);
  return (
    <>
      <div className="flex flex-col gap-1.5">
        {shown.map((p) => {
          const rec = p.state === "recovering";
          return (
            <button key={p.key} type="button" onClick={() => onOpen(p.key)} aria-label={`${p.title}, ${WORD[p.condition] ?? "Unknown"}, ${p.customer}, open ${ago(p.opened) ?? "now"}`}
              className={cn("group relative grid w-full grid-cols-1 items-center gap-x-[18px] gap-y-1.5 overflow-hidden rounded-xl border border-transparent bg-card py-[13px] pr-4 pl-5 text-left transition-[background-color,border-color,transform] duration-(--dur-2) hover:translate-x-0.5 hover:border-input hover:bg-accent sm:grid-cols-[minmax(0,1fr)_auto]", selected === p.key && "border-primary/50 bg-primary/8")}>
              <span className={cn("absolute top-2.5 bottom-2.5 left-0 w-[3px] rounded-r", p.condition === "broken" ? "bg-status-bad" : p.condition === "degraded" ? "bg-status-warn" : "ox-spine-unknown")} />
              <span className="flex min-w-0 flex-col gap-[5px]">
                <span className="flex min-w-0 items-center gap-2.5"><StatusPip state={pipOf(p.condition, rec)} /><span className="truncate text-[14.5px] font-semibold text-foreground">{p.title}</span></span>
                <span className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                  <Tag>{p.customerId ? p.customer : `Shared · ${p.customer.replace(/^Shared · /, "")}`}</Tag>
                  <Tag>{areaWord(p)}</Tag>
                  <Tag className={rec ? "border-status-ok/30 bg-status-ok/10 text-status-ok" : p.owner ? "" : p.acknowledged ? "" : "border-status-warn/30 bg-status-warn/10 text-status-warn"}>{rec ? "Recovering · not verified" : p.owner ? `With ${p.owner}` : p.acknowledged ? "Acknowledged" : "Not acknowledged"}</Tag>
                  {p.alarms.length > 1 && <span>{plural(p.alarms.length, "alarm")}</span>}
                </span>
                {p.cause && <span className="truncate text-[12.5px] text-muted-foreground"><span className={p.cause.confirmed ? "text-status-ok" : "text-hypothesis"}>{p.cause.confirmed ? "cause" : "probably"}</span> {p.cause.text}</span>}
              </span>
              <span className="flex flex-row items-center gap-3 sm:min-w-[120px] sm:flex-col sm:items-end sm:gap-[7px]">
                <span className="font-mono text-[12.5px] text-foreground" title="Open for">{ago(p.opened) ?? "now"}</span>
                <span className="flex flex-col gap-1 text-[11.5px] sm:items-end">
                  <span className="h-1 w-[110px] overflow-hidden rounded-sm bg-muted"><span className={cn("block h-full rounded-sm", p.condition === "broken" ? "bg-status-bad" : p.condition === "degraded" ? "bg-status-warn" : "bg-muted-foreground")} style={{ width: `${Math.min(100, Math.round((p.impact / 60) * 100))}%` }} /></span>
                  <span className="text-muted-foreground">{p.impact ? `${p.impact} more may be affected` : "no wider impact found"}</span>
                </span>
              </span>
            </button>
          );
        })}
      </div>
      <p className="mt-3 px-0.5 text-xs text-muted-foreground">
        {list.length > shown.length ? <Link to="/issues" className="text-primary hover:underline">See all {list.length} in Problems</Link> : null}
        {list.length > shown.length ? " · " : ""}
        {scoped ? "This customer's own problems first; shared ones are listed, never counted as theirs." : "The AWS account is counted once, in the AWS panel."}
      </p>
    </>
  );
}

function Tag({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cn("inline-flex h-5 items-center rounded-md border bg-background/30 px-[7px] text-[11.5px] text-muted-foreground", className)}>{children}</span>;
}

// One customer: mode, problems, four areas, checks and 14 days of "share of checks healthy". Click scopes the page.
function Posture({ c, env, problems, selected, onPick }: { c: PortfolioRow; env: Env | null; problems: number; selected: boolean; onPick: () => void }) {
  const [hover, setHover] = useState<number | null>(null);
  const failing = Math.max(0, c.checks.total - c.checks.healthy - c.checks.unknown);
  const splunk = env ? (env.reachable ? env.health : "unknown") : null;
  const areas: Array<[string, string | null, string]> = [
    ["Telemetry", c.areas.telemetry, "Sources, log types, volume and forwarders"],
    ["Splunk server", splunk, env ? `${env.name}${env.healthNote ? `: ${env.healthNote.split("(")[0]!.trim()}` : ""}` : "No Splunk connected"],
    ["Service", c.areas.service, "Scheduled searches and service checks"],
    ["Infrastructure", env?.infrastructure?.condition ?? c.areas.infrastructure, env?.infrastructure?.note ?? "Server CPU, memory and disk"],
  ];
  const days = c.days.slice(-14);
  const last = days.length - 1;
  const fill = (v: number | null) => (v === null ? "" : v >= 98 ? "bg-status-ok" : v >= 90 ? "bg-status-ok/60" : v >= 70 ? "bg-status-warn" : "bg-status-bad");
  const fmtDay = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
  const h = hover !== null ? days[hover] : null;
  return (
    <article className={cn("rounded-[14px] border border-transparent bg-card p-3.5 pb-3 transition-colors duration-(--dur-2) hover:border-input", selected && "border-primary/50")}>
      <button type="button" onClick={onPick} className="flex w-full items-center gap-2.5 text-left" aria-pressed={selected} aria-label={selected ? `Show all customers` : `Scope the page to ${c.name}`}>
        <StatusPip state={pipOf(c.overall)} />
        <span className="flex min-w-0 flex-col"><span className="truncate font-heading text-[15.5px] font-semibold">{c.name}</span><span className="text-[11.5px] text-muted-foreground">{c.status === "live" ? "Live · alerts on" : "Onboarding · shadow mode, no alerts sent"}</span></span>
        <span className="ml-auto flex items-baseline gap-1.5"><b className={cn("font-heading text-[22px] font-semibold", problems ? TEXT[c.overall ?? "unknown"] : "text-foreground")}>{problems}</b><span className="text-muted-foreground">{problems === 1 ? "problem" : "problems"}</span></span>
      </button>
      <div className="my-3 grid grid-cols-2 gap-1.5 sm:grid-cols-4">
        {areas.map(([label, cond, title]) => (
          <span key={label} title={title} className="flex min-w-0 flex-col gap-[3px] rounded-[9px] border bg-background/25 px-2.5 py-2">
            <span className="text-[11px] text-muted-foreground">{label}</span>
            <span className="flex items-center gap-1.5 text-[12.5px] font-medium"><StatusPip state={cond ? pipOf(cond) : "none"} /><span className={TEXT[cond ?? "unknown"]}>{cond ? (WORD[cond] ?? "Unknown") : "None"}</span></span>
          </span>
        ))}
      </div>
      <div className="flex h-1.5 overflow-hidden rounded-full bg-muted" title={`${c.checks.healthy} healthy, ${failing} failing, ${c.checks.unknown} unknown`}>
        <span className="bg-status-ok" style={{ width: `${(c.checks.healthy / Math.max(1, c.checks.total)) * 100}%` }} />
        <span className="bg-status-bad" style={{ width: `${(failing / Math.max(1, c.checks.total)) * 100}%` }} />
        <span className="bg-status-unknown" style={{ width: `${(c.checks.unknown / Math.max(1, c.checks.total)) * 100}%` }} />
      </div>
      <div className="mt-1.5 mb-2 flex justify-between gap-2 text-[11.5px] text-muted-foreground"><span>{c.checks.healthy} of {c.checks.total} checks healthy{c.checks.unknown ? ` · ${c.checks.unknown} unknown` : ""}</span><span>{plural(c.issues.open, "open alarm")}</span></div>
      <div className="group/rib flex h-[46px] items-end gap-[3px] py-0.5" aria-label={`${c.name}: share of checks healthy per day, last 14 days`} onMouseLeave={() => setHover(null)}>
        {days.map((d, i) => (
          <span key={d.day} title={`${fmtDay(d.day)}: ${d.value === null ? "no checks ran" : `${d.value}% of checks healthy`}`} onMouseEnter={() => setHover(i)}
            className={cn("ox-grow min-w-1 flex-1 rounded-t-[3px] rounded-b-[1px] transition-opacity duration-(--dur-1) group-hover/rib:opacity-45 hover:!opacity-100", d.value === null ? "border border-dashed border-input" : fill(d.value))}
            style={{ height: `${d.value === null ? 30 : Math.max(6, d.value)}%`, animationDelay: `${i * 0.025}s` }} />
        ))}
      </div>
      <div className="mt-1.5 flex justify-between gap-2 text-[11.5px] text-muted-foreground">
        <span>{h ? fmtDay(h.day) : days[0] ? fmtDay(days[0].day) : ""}</span>
        <b className="font-medium text-foreground">{h ? (h.value === null ? "no checks ran" : `${h.value}% of checks healthy${hover === last ? " so far" : ""}`) : days[last]?.value != null ? `today ${days[last]!.value}% healthy` : "today not measured yet"}</b>
      </div>
    </article>
  );
}

// Source → collection → Splunk → OpsX for each customer. Purple dashed marks where OpsX suspects the break.
function PathView({ rows, envOf, portfolio, problems }: { rows: Overview["matrix"]; envOf: (id: string) => Env | null; portfolio: PortfolioRow[]; problems: Problem[] }) {
  if (!rows.length) return <EmptyNote title="No customer connected">Connect a customer's Splunk to see its data path.</EmptyNote>;
  return (
    <>
      <div className="flex flex-col gap-3.5">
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
            <div key={m.id} className="ox-rise flex flex-col gap-2">
              <span className="flex items-center gap-2 text-xs text-muted-foreground"><StatusPip state={pipOf(m.telemetry.condition)} />{m.name}</span>
              <div className="grid grid-cols-1 items-center gap-1.5 md:grid-cols-[minmax(0,1fr)_56px_minmax(0,1fr)_56px_minmax(0,1fr)_56px_minmax(0,1fr)] md:gap-0">
                <Node cond={m.telemetry.condition} label="Sources" value={m.telemetry.note || "No checks"} note={telemetryBroken ? "stopped, see Needs you now" : "as the checks report"} />
                <LinkLine s={telemetryBroken && env?.reachable ? "suspect" : "none"} label={telemetryBroken && env?.reachable ? "probable break" : ""} />
                <Node cond="unknown" dashed label="Collection" value="Not observed" note="network, collector or forwarder: no direct check" />
                <LinkLine s={env?.reachable ? "ok" : "unknown"} label={env ? (env.reachable ? "Splunk answers" : "no answer") : ""} />
                <Node cond={splunkCond} label={env?.name ?? m.splunk ?? "Splunk"} value={env ? (env.reachable ? `Reachable · ${(WORD[env.health] ?? "unknown").toLowerCase()}` : "Integration unavailable") : "Not connected"}
                  note={res ? `CPU ${Math.round(res.cpuPercent ?? 0)}% · mem ${Math.round(res.memPercent ?? 0)}% · disk ${Math.round(res.disk?.usedPercent ?? 0)}%` : env ? "no resource reading" : "connect in Settings"} />
                <LinkLine s={env ? (freshRead ? "ok" : "unknown") : "none"} label={env?.lastRead ? `read ${agoText(env.lastRead)}` : ""} />
                <Node cond={null} self label="OpsX" value={pf ? `${pf.checks.total} checks` : "—"} note={pf ? (pf.status === "live" ? (pf.checks.unknown ? `${pf.checks.unknown} cannot be evaluated` : "all evaluated") : "onboarding: no alerts sent") : ""} />
              </div>
            </div>
          );
        })}
      </div>
      <p className="mt-3 px-0.5 text-xs text-muted-foreground">Purple dashes: where OpsX thinks the break is, a hypothesis until a person confirms it. Collection is dashed grey because OpsX has no direct check there.</p>
    </>
  );
}

function Node({ cond, label, value, note, dashed, self }: { cond: string | null; label: string; value: string; note: string; dashed?: boolean; self?: boolean }) {
  return (
    <div className={cn("min-w-0 rounded-[11px] border bg-card px-[11px] py-2.5",
      cond === "broken" && "border-status-bad/40 bg-status-bad/8", cond === "degraded" && "border-status-warn/40 bg-status-warn/8", dashed && "border-dashed border-input", self && "border-primary/30")}>
      <span className="flex items-center gap-1.5 truncate text-[11px] text-muted-foreground">{cond && <StatusPip state={pipOf(cond)} />}{label}</span>
      <span className="mt-1 block text-[13px] leading-snug font-semibold">{value}</span>
      <span className="mt-0.5 block text-[11.5px] leading-snug text-muted-foreground">{note}</span>
    </div>
  );
}

function LinkLine({ s, label }: { s: "ok" | "suspect" | "unknown" | "none"; label: string }) {
  return (
    <div className="ox-link mx-1 hidden md:block" data-s={s === "none" ? undefined : s}>
      {label && <span className={cn("absolute bottom-[7px] left-1/2 -translate-x-1/2 text-[10.5px] whitespace-nowrap", s === "suspect" ? "text-hypothesis" : "text-muted-foreground")}>{label}</span>}
    </div>
  );
}

// Daily ingestion against the approved allowance, 14 days ending today. Missing days and an unknown today are drawn.
function IngestChart({ a }: { a: Allowance }) {
  const [hover, setHover] = useState<number | null>(null);
  const days = useMemo(() => {
    const today = new Date(a.evaluatedAt ?? Date.now());
    const out: Array<{ day: string; mib: number | null; today: boolean }> = [];
    for (let i = 13; i >= 0; i--) {
      const d = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - i)).toISOString().slice(0, 10);
      const hit = a.days.find((x) => x.day === d);
      out.push({ day: d, mib: i === 0 ? a.usedMib : (hit?.mib ?? null), today: i === 0 });
    }
    return out;
  }, [a]);
  const top = Math.max(a.allowedMib, a.projection?.value ?? 0, ...days.map((d) => d.mib ?? 0)) * 1.12 || 1;
  const measured = days.filter((d) => !d.today && d.mib !== null);
  const over = measured.filter((d) => (d.mib ?? 0) > a.allowedMib).length;
  const fmt = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
  const h = hover !== null ? days[hover] : null;
  const todayNote = a.usedMib === null ? "Today not known yet: no licence-log entry" : `${a.usedMib.toFixed(1)} MiB so far today (${Math.round(a.percent ?? 0)}%)`;
  return (
    <div className="ox-rise">
      <div className="flex flex-wrap items-baseline gap-2"><b className="font-semibold">{a.customer}</b><span className="font-mono text-xs text-muted-foreground">{a.index}</span><span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground"><span className="w-4 border-t-[1.5px] border-dashed border-foreground/55" aria-hidden />{a.allowedMib} MiB allowance</span><span className="ml-auto text-xs text-muted-foreground">{measured.length ? `above the allowance on ${over} of ${measured.length} measured days` : "no measured day yet"}</span></div>
      <div className="group/ing relative flex h-24 items-end gap-1 pt-1.5" aria-label={`${a.customer}: daily ingestion against an allowance of ${a.allowedMib} MiB`} onMouseLeave={() => setHover(null)}>
        {days.map((d, i) => (
          <span key={d.day} onMouseEnter={() => setHover(i)} title={`${fmt(d.day)}: ${d.mib === null ? (d.today ? "not known yet" : "no licence-log entry") : `${d.mib.toFixed(1)} MiB${d.today ? " so far" : ""}`}`}
            className={cn("ox-grow min-w-[5px] flex-1 rounded-t rounded-b-[1px] transition-opacity duration-(--dur-1) group-hover/ing:opacity-50 hover:!opacity-100",
              d.mib === null ? "border-[1.5px] border-b-0 border-dashed border-input" : d.today ? "ox-hatch" : d.mib > a.allowedMib ? "bg-status-warn/85" : "bg-primary/70")}
            style={{ height: `${d.mib === null ? 28 : Math.max(4, (d.mib / top) * 100)}%`, animationDelay: `${i * 0.03}s` }} />
        ))}
        <span className="pointer-events-none absolute right-0 left-0 border-t-[1.5px] border-dashed border-foreground/55" title={`Allowance ${a.allowedMib} MiB per day`} style={{ bottom: `${(a.allowedMib / top) * 100}%` }} />
        {a.projection && <span className="pointer-events-none absolute right-0 w-[6%] border-t-2 border-status-warn" title="Projected end of day" style={{ bottom: `${(a.projection.value / top) * 100}%` }} />}
      </div>
      <div className="mt-1.5 flex justify-between gap-2 text-[11.5px] text-muted-foreground">
        <span>{h ? fmt(h.day) : todayNote}</span>
        <b className="font-medium text-foreground">{h ? (h.mib === null ? (h.today ? "not known yet" : "no licence-log entry that day") : `${h.mib.toFixed(1)} MiB · ${Math.round((h.mib / a.allowedMib) * 100)}% of allowance`) : a.projection ? `projected ~${Math.round(a.projection.value)} MiB · ${a.projection.confidence} confidence` : `allowance ${a.allowedMib} MiB / day`}</b>
      </div>
    </div>
  );
}

// Stops and recoveries per source in the last hour (opened / verified recovered events), so flapping is visible.
function Pulse({ events, brokenSteady }: { events: Overview["activity"]; brokenSteady: boolean }) {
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
    <SidePanel open={!!item} onClose={onClose} title={item?.title ?? ""} description={item ? `AWS condition · ${item.kind} · ${item.certainty}` : undefined}>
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
