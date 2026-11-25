import { useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Cloud, Radio } from "lucide-react";
import { api } from "../../api";
import { crossingTime, size } from "../../console/deck";
import type { QueueItem } from "../../console/ops";
import { usePortfolio } from "../../portfolio";
import { useScope } from "../../scope";
import { useLoad } from "../../ui";
import { awsOwnership, awsSplit, problems as nProblems, PROBLEM_DEFINITION, splitOpen, type AwsScopeInfo } from "../problems";
import { useProblems } from "../problems-context";
import { ProblemPanel } from "./ProblemPanel";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import {
  DayBars,
  EmptyNote,
  ErrorBlock,
  Kpi,
  LoadingBlock,
  Meter,
  MoreLink,
  PageHeader,
  Section,
  SegmentBar,
  V3Page,
} from "../page";
import { ago, agoText, StatusBadge, StatusIcon, toneOf, type Tone } from "../status";

// Command Center (V3). Question: "What needs me now, across every customer and provider?"
// Everything the old Overview showed (situations, telemetry visibility, Splunk health and server resources,
// ingestion against allowances, customers, recent activity, first-run steps) plus AWS (exposure, health, backup
// and cost from the AWS Command Center read) and changes waiting for a decision, in one queue and one page.
// Owner APIs: GET /api/console/overview, /api/situations, /api/monitoring-states, /api/ingestion/fleet,
// /api/overview, /api/aws/accounts, /api/aws/command-center. Read only: this page changes nothing.

interface Cell {
  condition: string | null;
  note: string;
  to: string;
}
interface Overview {
  hours: number;
  lastCheck: string | null;
  summary: {
    customers: number;
    attention: number;
    situations: number;
    splunkProblems: number;
    environments: number;
    sourcesAffected: number;
    unverifiable: number;
  };
  matrix: Array<{
    id: string;
    name: string;
    status: string;
    splunk: string | null;
    telemetry: Cell;
    siem: Cell;
    ingestion: Cell;
    infrastructure: Cell;
    active: number;
  }>;
  activity: Array<{ key: string; at: string; kind: string; title: string; condition: string; customer: string | null; to: string }>;
  environments: Array<{
    id: string;
    name: string;
    customerId: string | null;
    reachable: boolean;
    health: string;
    healthNote: string | null;
    lastRead: string | null;
    resources: {
      cpuPercent: number | null;
      memPercent: number | null;
      disk: { mount: string; usedPercent: number | null } | null;
    } | null;
  }>;
}
interface States {
  counts: Record<"not_reporting" | "cannot_evaluate" | "no_check" | "proposed" | "undecided" | "reporting", number>;
}
interface Allowance {
  id: string;
  customer: string;
  index: string;
  allowedMib: number;
  usedMib: number | null;
  percent: number | null;
  hoursElapsed: number;
  projection: { value: number; confidence: string } | null;
  signal: string;
  normal: number | null;
  days: Array<{ day: string; mib: number | null }>;
}
interface NotAttributed {
  notAttributed: true;
  scope: { customerId: string; owners: Array<{ id: string; name: string }>; shared: boolean };
}
interface AwsCC {
  account: { id: string; name: string; awsAccount: string | null; regions: string[] };
  scope?: AwsScopeInfo;
  freshness: { lastSuccess: string | null; collectorAlive: boolean };
  figures: Array<{ key: string; value: string; of?: string; sub: string }>;
  queue: QueueItem[];
  backup: { readable: boolean; volumes: number; none: number; untested: number; verified: number };
  alarms: { readable: boolean; total: number; insufficient: number };
  cost: null | {
    unit: string;
    mtd: number;
    prevSame: number;
    budget: { name: string; limit: number | null; actual: number | null; forecast: number | null } | null;
    lastRefresh: string | null;
  };
}

// The allowance that most deserves a look: over, then on course to pass, then fullest.
function riskOf(a: Allowance): number {
  if ((a.percent ?? 0) >= 100) return 3;
  if (a.projection && a.projection.value > a.allowedMib) return 2;
  if ((a.percent ?? 0) >= 80 || a.signal === "high" || a.signal === "low") return 1;
  return 0;
}
const riskTone = (r: number): Tone => (r >= 3 ? "bad" : r ? "warn" : "ok");
const RISK_WORD = ["Within allowance", "Watch", "Risk to watch", "Over allowance"];
const ACTIVITY_WORD: Record<string, string> = {
  opened: "Opened",
  recovered: "Verified recovered",
  connection: "Connection failure",
  review: "Monitoring gap",
};
const money = (v: number | null | undefined, unit = "USD") =>
  v == null ? "—" : new Intl.NumberFormat("en-US", { style: "currency", currency: unit, maximumFractionDigits: 0 }).format(v);
const pct = (v: number | null | undefined) => (v == null ? "—" : `${Math.round(v)}%`);
const usageTone = (v: number | null | undefined): Tone => (v == null ? "unk" : v >= 95 ? "bad" : v >= 85 ? "warn" : "ok");
const RANK: Record<Tone, number> = { bad: 0, warn: 1, unk: 2, info: 3, ok: 4 };

interface QueueRow {
  key: string;
  tone: Tone;
  title: string;
  provider: "Splunk" | "AWS";
  where: string;
  /** The customer it belongs to, when it belongs to one (links the row with the customer table on hover). */
  customer: string | null;
  /** Shared: a Splunk or AWS account that no single customer owns. Shown, never counted as the customer's. */
  shared: boolean;
  /** Set for an OpsX problem: the row opens it in the side panel. */
  problemKey?: string;
  what: string;
  who: string;
  at: string | null;
  to: string;
}

export function CommandCenter() {
  const { scope, customer, hours, tick } = useScope();
  const q = scope ? `customerId=${scope}` : "";
  const ov = useLoad(() => api.get<Overview>(`/console/overview?hours=${hours}${q ? `&${q}` : ""}`), [scope, hours, tick]);
  const week = useLoad(() => api.get<Overview>(`/console/overview?hours=168${q ? `&${q}` : ""}`), [scope, tick]);
  const prob = useProblems();
  // A problem from the queue opens in the side panel; it lives in the address (?open=), so Back closes it.
  const [params, setParams] = useSearchParams();
  const openKey = params.get("open");
  const opened = (prob.rows ?? []).find((r) => r.key === openKey) ?? null;
  const openPanel = (key: string | null) =>
    setParams(
      (p) => {
        const n = new URLSearchParams(p);
        if (key) n.set("open", key);
        else n.delete("open");
        return n;
      },
      { replace: !key || !!openKey },
    );
  const states = useLoad(() => api.get<States>(`/monitoring-states${q ? `?${q}` : ""}`), [scope, tick]);
  const fleet = useLoad(() => api.get<{ allowances: Allowance[] }>(`/ingestion/fleet${q ? `?${q}` : ""}`), [scope, tick]);
  const counts = useLoad(() => api.get<{ counts: Record<string, number> }>("/overview"), [tick]);
  const accounts = useLoad(() => api.get<Array<{ id: string; name: string }>>("/aws/accounts"), [tick]);
  const account = accounts.data?.[0]?.id ?? null;
  const aws = useLoad(
    () =>
      account
        ? api.get<AwsCC>(`/aws/command-center?accountId=${account}&hours=${hours}${q ? `&${q}` : ""}`)
        : Promise.resolve(null),
    [account, hours, scope, tick],
  );
  const { rows: portfolio } = usePortfolio();
  // Hover (or focus) a customer anywhere on the page: its problems, changes and row stay lit, the rest fades back.
  const [hot, setHot] = useState<string | null>(null);
  const link = (name: string | null) =>
    name ? { onMouseEnter: () => setHot(name), onMouseLeave: () => setHot(null), onFocus: () => setHot(name), onBlur: () => setHot(null) } : {};
  const fade = (name: string | null | undefined) => cn("transition-opacity duration-(--dur-2)", hot !== null && name !== hot && "opacity-35");
  // Open problems per customer from the shared definition: the same number as the sidebar, header picker and card.
  const openOf = (m: { id: string; active: number }) => (prob.rows ? (prob.byCustomer.get(m.id)?.open ?? 0) : m.active);

  const data = ov.data;
  const s = data?.summary;
  const envs = data?.environments ?? [];
  const c = states.data?.counts;
  const expected = c ? c.reporting + c.not_reporting + c.cannot_evaluate + c.no_check : 0;
  const split = splitOpen(prob.rows ?? [], scope);
  const allowances = [...(fleet.data?.allowances ?? [])].sort(
    (a, b) => riskOf(b) - riskOf(a) || (b.percent ?? -1) - (a.percent ?? -1),
  );
  const focus = allowances[0];
  const atRisk = allowances.filter((a) => riskOf(a) >= 2).length;
  const recovered = (week.data?.activity ?? []).filter((e) => e.kind === "recovered");
  const recoveredCapped = (week.data?.activity ?? []).filter((e) => e.kind !== "review").length >= 60;
  const healthyEnvs = envs.filter((e) => e.reachable && e.health === "healthy").length;
  // With a customer chosen, an AWS account that belongs to someone else answers "not attributed", not figures.
  const notMine = aws.data && "notAttributed" in aws.data ? (aws.data as unknown as NotAttributed) : null;
  const awsData = notMine ? null : aws.data;
  // AWS is counted once, as AWS conditions (one per root cause, as on /aws). Hygiene rules are configuration findings.
  // OpsX's own AWS alarms describe the same facts, so they are not added again; if the AWS read failed they stand in.
  const { problems: awsQueue, findings: awsFindings } = awsSplit(awsData?.queue ?? []);
  // Whose AWS account this is, in words. AWS conditions are never added to a customer's problem count.
  const awsOwner = awsOwnership(awsData?.scope, scope);
  const awsWhose = !awsData
    ? null
    : awsData.scope?.shared || !awsData.scope?.owners.length
      ? "shared account"
      : `${awsData.scope.owners[0]!.name}'s account`;
  const waiting = counts.data?.counts.changes_waiting ?? null;

  // One queue: open problems (situations and ungrouped alarms) and AWS conditions, worst first, then oldest.
  const awsStandIns = awsData ? [] : split.aws;
  const queue: QueueRow[] = [
    ...[...split.own, ...split.shared, ...awsStandIns].map<QueueRow>((x) => ({
      key: `p-${x.key}`,
      problemKey: x.key,
      tone: x.state === "recovering" ? "info" : toneOf(x.condition),
      title: x.title,
      provider: x.source === "aws" ? "AWS" : "Splunk",
      where: x.customer,
      customer: x.customerId ? x.customer : null,
      shared: !x.customerId,
      what: x.state === "recovering" ? "Recovering, not verified yet" : (x.levelLabel ?? (x.situationId ? "Level not known" : "Alarm, not grouped yet")),
      who: x.owner ? `With ${x.owner}` : x.acknowledged ? "Acknowledged" : "Not taken yet",
      at: x.opened,
      to: x.to,
    })),
    ...awsQueue.map<QueueRow>((x) => ({
      key: `a-${x.id}`,
      tone: x.tone,
      title: x.title,
      provider: "AWS",
      where: `${awsData?.account.name ?? "AWS"}${awsWhose ? ` · ${awsWhose}` : ""}`,
      customer: null,
      shared: awsOwner !== "customer" && !!scope,
      what: x.kind.charAt(0).toUpperCase() + x.kind.slice(1),
      who: x.certainty,
      at: null,
      to: x.action?.link ?? "/aws",
    })),
  ].sort((a, b) => RANK[a.tone] - RANK[b.tone] || (a.at ?? "").localeCompare(b.at ?? ""));

  // The counts every figure on this page uses: the same as the sidebar, header picker and Open alarms.
  // With a customer chosen, "own" is theirs; shared problems are listed, never added to it.
  const awsCount = awsData ? awsQueue.length : null;
  const sharedSplunk = split.shared.length;
  const headCount = scope ? split.own.length : split.own.length + sharedSplunk;
  const recovering = [...split.own, ...(scope ? [] : split.shared)].filter((r) => r.state === "recovering").length;
  const broken = [...split.own, ...(scope ? [] : split.shared)].some((r) => r.state === "active" && r.condition === "broken");
  // Until AWS and the problem list have answered, the headline must not read as complete.
  const awsPending = !!account && !awsData && !notMine && !aws.error;
  const problemsPending = !prob.rows && !prob.error;
  const awsClause = awsCount ? ` · ${awsCount} AWS condition${awsCount === 1 ? "" : "s"}` : "";
  const title = !s
    ? ""
    : problemsPending
      ? "Reading open problems…"
      : headCount
        ? `${nProblems(headCount)} ${scope && customer ? `for ${customer.name}` : `need${headCount === 1 ? "s" : ""} you`}${awsClause}`
        : scope && sharedSplunk
          ? `Nothing open for ${customer?.name ?? "this customer"} · ${sharedSplunk} on a shared Splunk${awsClause}`
          : awsCount
            ? `No open problem${scope && customer ? ` for ${customer.name}` : ""}${awsClause}`
            : atRisk
              ? `Nothing failing. ${atRisk === 1 ? "One ingestion risk is" : `${atRisk} ingestion risks are`} building.`
              : s.unverifiable
                ? `Nothing failing, ${s.unverifiable} check${s.unverifiable > 1 ? "s" : ""} can't be verified`
                : "Nothing needs you now";
  const heroTone: Tone = problemsPending
    ? "unk"
    : broken || awsQueue.some((x) => x.tone === "bad")
      ? "bad"
      : headCount || sharedSplunk || awsCount || atRisk
        ? "warn"
        : s?.unverifiable
          ? "unk"
          : "ok";
  const checkedAgo = prob.checkedAt ? ago(prob.checkedAt.toISOString()) : null;
  const checked = !checkedAgo ? "not read yet" : checkedAgo === "now" ? "read just now" : `read ${checkedAgo} ago`;
  const scopeWord = customer ? `${customer.name}'s own` : "all customers";

  if (ov.error) return <V3Page><ErrorBlock error={ov.error} what="the Command Center" /></V3Page>;
  if (!data || !s) return <V3Page><LoadingBlock rows={8} /></V3Page>;
  if (s.environments === 0) return <V3Page><FirstRun customers={portfolio?.length ?? 0} /></V3Page>;

  return (
    <V3Page>
      <PageHeader
        eyebrow="Command Center"
        tone={heroTone}
        title={title}
        sub={
          <>
            {customer ? customer.name : `${s.customers} customer${s.customers === 1 ? "" : "s"}`} ·{" "}
            {s.environments} Splunk environment{s.environments === 1 ? "" : "s"}
            {awsData ? ` · ${/^aws\b/i.test(awsData.account.name) ? "" : "AWS "}${awsData.account.name}` : ""}
            {expected ? ` · ${expected} expected checks` : ""}
            {data.lastCheck ? ` · last successful check ${agoText(data.lastCheck)}` : " · no successful check yet"}
            {awsPending ? " · AWS still loading" : ""}
          </>
        }
        actions={
          <>
            <Button asChild variant="outline" size="sm">
              <Link to="/issues">All alarms</Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link to="/issues/changed">What changed</Link>
            </Button>
          </>
        }
      />
      <ErrorBlock error={prob.error} what="open problems" />

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-6">
        <Kpi
          label="Open problems"
          to="/issues"
          value={problemsPending ? "—" : headCount}
          unit={scope ? scopeWord : `${split.own.length} customer-owned · ${sharedSplunk} shared`}
          tone={problemsPending ? "unk" : headCount ? (broken ? "bad" : "warn") : "ok"}
          title={PROBLEM_DEFINITION}
          note={
            <>
              {scope && sharedSplunk ? (
                <span className="block text-status-warn">Also {sharedSplunk} on a shared Splunk, listed below, not counted.</span>
              ) : null}
              <span className="block">
                AWS counted apart:{" "}
                {awsData
                  ? `${awsQueue.length} condition${awsQueue.length === 1 ? "" : "s"}${awsFindings.length ? ` + ${awsFindings.length} configuration finding${awsFindings.length === 1 ? "" : "s"}` : ""}`
                  : (accounts.data && !accounts.data.length) || notMine
                    ? "no AWS account in scope"
                    : aws.error
                      ? "AWS not read"
                      : "reading…"}
              </span>
              <span className="block">
                {recovering ? `${recovering} recovering (still open) · ` : ""}
                {/* The 7-day activity list stops at 60 events (server), so a full list means "at least", never exact. */}
                {recoveredCapped ? "at least " : ""}
                {recovered.length} verified recover{recovered.length === 1 ? "y" : "ies"} in 7 days · {checked}
              </span>
            </>
          }
        />
        <Kpi
          label="Telemetry checks"
          to="/telemetry"
          value={c ? c.reporting : "—"}
          unit={c ? `of ${expected} checks reporting` : undefined}
          tone={!c ? "unk" : c.not_reporting ? "bad" : c.cannot_evaluate || c.no_check ? "unk" : "ok"}
          note={
            c
              ? `Checks, not sources: one source can have several (silence, log types).${c.proposed ? ` ${c.proposed} proposed checks wait for review.` : ""}`
              : "Reading…"
          }
        >
          {c && (
            <SegmentBar
              label="Expected checks"
              parts={[
                { value: c.reporting, tone: "ok", name: "reporting" },
                { value: c.not_reporting, tone: "bad", name: "not reporting" },
                { value: c.cannot_evaluate + c.no_check, tone: "unk", name: "no evidence" },
              ]}
            />
          )}
        </Kpi>
        <Kpi
          label="Splunk health"
          to="/splunk"
          value={healthyEnvs}
          unit={`of ${envs.length} healthy`}
          tone={healthyEnvs === envs.length ? "ok" : envs.some((e) => !e.reachable) ? "unk" : "warn"}
          note={envs.some((e) => !e.reachable) ? "Some environments can't be read: Unknown, not Healthy" : "Splunk's own health report, read every 5 min"}
        />
        <Kpi
          label="Ingestion today"
          to="/ingestion"
          value={focus ? size(focus.usedMib) : "—"}
          unit={focus ? `of ${size(focus.allowedMib)}` : undefined}
          tone={focus ? riskTone(riskOf(focus)) : "unk"}
          note={focus ? `${focus.customer} · ${focus.index}` : fleet.data ? "No allowance approved yet" : "Reading…"}
        >
          {focus && <Meter percent={focus.percent} tone={riskTone(riskOf(focus)) === "ok" ? "info" : riskTone(riskOf(focus))} label="Used today" />}
        </Kpi>
        <Kpi
          label="AWS"
          to="/aws"
          value={awsData ? awsQueue.length : "—"}
          unit={awsData ? `open condition${awsQueue.length === 1 ? "" : "s"}` : undefined}
          title="One AWS condition per root cause, as on the AWS command center. Configuration hygiene findings are not counted."
          tone={!awsData ? "unk" : awsQueue.some((x) => x.tone === "bad") ? "bad" : awsQueue.length ? "warn" : "ok"}
          note={
            accounts.data && !accounts.data.length
              ? "No AWS account connected"
              : notMine
                ? "No AWS account for this customer"
                : awsData
                ? `${awsData.account.name} · ${
                    awsData.scope?.shared && awsData.scope.owners.length
                      ? `shared by ${awsData.scope.owners.map((o) => o.name).join(", ")}`
                      : (awsWhose ?? "")
                  } · not in the problem count · read ${agoText(awsData.freshness.lastSuccess) ?? "never"}`
                : aws.error
                  ? "AWS read failed"
                  : "Reading…"
          }
        />
        <Kpi
          label="Changes waiting"
          to="/changes"
          value={waiting ?? "—"}
          unit="for a decision"
          tone={waiting ? "warn" : waiting === 0 ? "ok" : "unk"}
          note="Change requests that need an approver"
        />
      </div>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
        <Section
          className="xl:col-span-2"
          title="Needs attention"
          description={`Open problems (Splunk and telemetry) and AWS conditions, worst first. Scope: ${
            customer ? `${customer.name}, plus shared items marked Shared` : "all customers and shared"
          } · ${checked}.`}
          action={<MoreLink to="/issues">All alarms</MoreLink>}
          flush
        >
          {queue.length === 0 ? (
            <div className="px-5">
              <EmptyNote title="Nothing open">No situation or AWS condition needs you in the current scope.</EmptyNote>
            </div>
          ) : (
            <ul className="divide-y">
              {queue.slice(0, 8).map((x) => {
                // A problem opens in the side panel (the board stays); an AWS condition opens its AWS page.
                const cls = cn(
                  "flex w-full items-start gap-3 px-5 py-3 text-left transition-colors hover:bg-accent focus-visible:bg-accent focus-visible:outline-none",
                  x.problemKey && x.problemKey === openKey && "bg-accent",
                );
                const wrap = (children: ReactNode) =>
                  x.problemKey ? (
                    <button type="button" onClick={() => openPanel(x.problemKey!)} aria-haspopup="dialog" aria-expanded={x.problemKey === openKey} {...link(x.customer)} className={cls}>
                      {children}
                    </button>
                  ) : (
                    <Link to={x.to} {...link(x.customer)} className={cls}>
                      {children}
                    </Link>
                  );
                return (
                <li key={x.key} className={fade(x.customer)}>
                  {wrap(<>
                    <StatusIcon tone={x.tone} className="mt-0.5" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-foreground">{x.title}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {x.where} · {x.what} · {x.who}
                      </span>
                    </span>
                    {x.shared && (
                      <Badge variant="outline" className="text-[11px] text-muted-foreground" title="Not owned by one customer: a Splunk or AWS account that serves several customers, or none">
                        Shared
                      </Badge>
                    )}
                    <Badge variant="outline" className="gap-1 text-[11px]">
                      {x.provider === "AWS" ? <Cloud className="size-3" /> : <Radio className="size-3" />}
                      {x.provider}
                    </Badge>
                    <span className="w-12 text-right text-xs text-muted-foreground tabular-nums">{x.at ? ago(x.at) : ""}</span>
                  </>)}
                </li>
                );
              })}
              {queue.length > 8 && (
                <li className="px-5 py-2 text-sm text-muted-foreground">
                  {queue.length - 8} more: <MoreLink to="/issues">all alarms</MoreLink>
                </li>
              )}
            </ul>
          )}
        </Section>
        <Section title="What changed" description={`Last ${hours === 168 ? "7 days" : `${hours} hours`}`} action={<MoreLink to="/issues/changed">Full history</MoreLink>} flush>
          {data.activity.length === 0 ? (
            <div className="px-5">
              <EmptyNote title="Nothing changed">No problem opened or closed in this period.</EmptyNote>
            </div>
          ) : (
            <ul className="divide-y">
              {data.activity.slice(0, 7).map((e) => (
                <li key={e.key} className={fade(e.customer)}>
                  <Link to={e.to} {...link(e.customer)} className="flex items-start gap-3 px-5 py-2.5 transition-colors hover:bg-accent">
                    <StatusIcon tone={e.kind === "recovered" ? "ok" : e.kind === "review" ? "unk" : toneOf(e.condition)} className="mt-0.5" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm text-foreground">{e.title}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {ACTIVITY_WORD[e.kind] ?? e.kind}
                        {e.customer ? ` · ${e.customer}` : ""}
                      </span>
                    </span>
                    <span className="text-xs text-muted-foreground tabular-nums">{ago(e.at)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
        <Section
          className="xl:col-span-2"
          title={focus ? `Ingestion · ${focus.customer} · ${focus.index}` : "Ingestion"}
          description={focus ? ingestionSentence(focus) : undefined}
          action={<MoreLink to="/ingestion">{allowances.length > 1 ? `All ${allowances.length} allowances` : "Ingestion & licensing"}</MoreLink>}
        >
          {fleet.error ? (
            <ErrorBlock error={fleet.error} what="ingestion" />
          ) : !fleet.data ? (
            <LoadingBlock rows={3} />
          ) : !focus ? (
            <EmptyNote title="No allowance to compare with">Approve a daily allowance for a customer index to see usage against it here.</EmptyNote>
          ) : (
            <div className="grid gap-4 lg:grid-cols-[1fr_220px]">
              <div className="space-y-2">
                <DayBars
                  days={focus.days.map((d) => ({ day: d.day, value: d.mib }))}
                  limit={focus.allowedMib}
                  today={{ used: focus.usedMib, estimate: focus.projection?.value ?? null }}
                  format={size}
                />
                <div className="flex flex-wrap gap-3 text-xs text-muted-foreground">
                  <span className="inline-flex items-center gap-1"><span className="size-2 rounded-sm bg-status-info" />Within allowance</span>
                  <span className="inline-flex items-center gap-1"><span className="size-2 rounded-sm bg-status-warn" />Over allowance</span>
                  <span className="inline-flex items-center gap-1"><span className="size-2 rounded-sm bg-status-info/30" />Today, estimate to midnight</span>
                  <span className="inline-flex items-center gap-1"><span className="h-0.5 w-3 bg-status-bad" />Allowance</span>
                </div>
              </div>
              <dl className="grid grid-cols-2 gap-3 lg:grid-cols-1">
                <Fact label="Used so far" value={size(focus.usedMib)} sub={focus.percent === null ? "not measured" : `${Math.round(focus.percent)}% of ${size(focus.allowedMib)}`} />
                <Fact label="By midnight" value={focus.projection ? size(focus.projection.value) : "too early"} sub={focus.projection ? `${focus.projection.confidence} confidence` : "needs 4 h of today"} tone={riskOf(focus) >= 2 ? "warn" : undefined} />
                <Fact label="Median day" value={focus.normal !== null ? size(focus.normal) : "learning"} sub="finished days" />
                <Fact label="State" value={RISK_WORD[riskOf(focus)] ?? "—"} tone={riskTone(riskOf(focus))} />
              </dl>
            </div>
          )}
        </Section>
        <AwsSection data={awsData} error={aws.error} connected={accounts.data ? accounts.data.length > 0 : null} notMine={notMine} />
      </div>

      <AutomationSection waitingChanges={waiting} tick={tick} />
      <ProblemPanel problem={opened} onClose={() => openPanel(null)} />

      <Section title="Customers" description="Each area judged from fresh evidence; no evidence is Unknown, never Healthy." action={<MoreLink to="/customers">All customers</MoreLink>} flush>
        {data.matrix.length === 0 ? (
          <div className="px-5">
            <EmptyNote title="No customers yet" action={<Button asChild size="sm"><Link to="/connections">Register a customer</Link></Button>} />
          </div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-5">Customer</TableHead>
                <TableHead>Telemetry</TableHead>
                <TableHead>Splunk</TableHead>
                <TableHead>Ingestion</TableHead>
                <TableHead>Infrastructure</TableHead>
                <TableHead className="pr-5 text-right" title="The customer's own open problems; shared problems are not included">Open problems</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {[...data.matrix]
                .sort((a, b) => openOf(b) - openOf(a) || a.name.localeCompare(b.name))
                .map((m) => (
                  <TableRow key={m.id} {...link(m.name)} className={cn(fade(m.name), hot === m.name && "bg-muted/50")}>
                    <TableCell className="pl-5 font-medium">
                      <Link className="hover:underline" to={`/customers/${m.id}`}>{m.name}</Link>
                      <div className="text-xs font-normal text-muted-foreground">{m.status.charAt(0).toUpperCase() + m.status.slice(1)}</div>
                    </TableCell>
                    {[m.telemetry, m.siem, m.ingestion, m.infrastructure].map((cell, i) => (
                      <TableCell key={i}>
                        <Link to={cell.to} title={cell.note} className="inline-flex max-w-56 flex-col gap-0.5">
                          <StatusBadge condition={cell.condition} />
                          {cell.condition && cell.condition !== "healthy" && <span className="truncate text-xs text-muted-foreground">{cell.note}</span>}
                        </Link>
                      </TableCell>
                    ))}
                    {/* Open alarms from the portfolio: the same number as the sidebar badge and the customer card. */}
                    <TableCell className={cn("pr-5 text-right tabular-nums", openOf(m) ? "text-status-bad" : "text-muted-foreground")}>
                      <Link to="/issues">{openOf(m)}</Link>
                    </TableCell>
                  </TableRow>
                ))}
            </TableBody>
          </Table>
        )}
      </Section>

      <Section title="Splunk environments" description="Read from Splunk REST. Amber from 85%, red from 95%. A dash means no fresh reading, not zero." action={<MoreLink to="/splunk/performance">Server performance</MoreLink>} flush>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="pl-5">Environment</TableHead>
              <TableHead>Splunk health</TableHead>
              <TableHead className="w-40">Busiest CPU</TableHead>
              <TableHead className="w-40">Memory</TableHead>
              <TableHead className="w-40 pr-5">Fullest disk</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {envs.map((e) => {
              const r = e.resources;
              const m = (v: number | null | undefined, label: string) => (
                <div className="space-y-1">
                  <span className="text-sm tabular-nums">{pct(v)}</span>
                  <Meter percent={v ?? null} tone={usageTone(v)} label={`${e.name} ${label}`} />
                </div>
              );
              return (
                <TableRow key={e.id}>
                  <TableCell className="pl-5 font-medium">
                    <Link className="hover:underline" to={`/infrastructure/${e.id}`}>{e.name}</Link>
                    <div className="text-xs font-normal text-muted-foreground">{e.lastRead ? `read ${agoText(e.lastRead)}` : "never read"}</div>
                  </TableCell>
                  <TableCell title={e.healthNote ?? undefined}>
                    <StatusBadge condition={e.reachable ? e.health : "unknown"} label={e.reachable ? undefined : "Integration unavailable"} />
                  </TableCell>
                  <TableCell>{m(r?.cpuPercent, "CPU")}</TableCell>
                  <TableCell>{m(r?.memPercent, "memory")}</TableCell>
                  <TableCell className="pr-5">{m(r?.disk?.usedPercent, "fullest disk")}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </Section>
    </V3Page>
  );
}

// --- Automation & operations: what OpsX is doing by itself, and what waits for a person -----------------------------
// Reads only: GET /api/workflows (each workflow with its last run), /api/workflow-approvals. Nothing here starts,
// approves or cancels anything: every action opens its own page, where the role checks and approvals apply.

interface WorkflowItem {
  id: string;
  name: string;
  status: "draft" | "active" | "disabled";
  folder: string;
  runs: number;
  last_run: { id: string; number: number; status: string; mode: string; queued_at: string } | null;
}
interface ApprovalItem {
  id: string;
  run_id: string;
  run_number: number;
  workflow_id: string;
  workflow_name: string;
  reason: string;
  status: string;
  created_at: string;
  expires_at: string;
  requested_by_name: string | null;
}
const RUN_WORD: Record<string, string> = {
  queued: "Queued",
  running: "Running",
  waiting: "Waiting for approval",
  succeeded: "Succeeded",
  failed: "Failed",
  cancelled: "Cancelled",
};
const runTone = (s: string): Tone => (s === "failed" ? "bad" : s === "waiting" ? "warn" : s === "succeeded" ? "ok" : s === "cancelled" ? "unk" : "info");

function AutomationSection({ waitingChanges, tick }: { waitingChanges: number | null; tick: number }) {
  const wf = useLoad(() => api.get<WorkflowItem[]>("/workflows"), [tick]);
  const ap = useLoad(() => api.get<ApprovalItem[]>("/workflow-approvals"), [tick]);
  const list = wf.data ?? [];
  const pending = (ap.data ?? []).filter((a) => a.status === "pending");
  const active = list.filter((w) => w.status === "active").length;
  const failed = list.filter((w) => w.last_run?.status === "failed");
  const running = list.filter((w) => w.last_run && ["queued", "running"].includes(w.last_run.status));
  const recent = [...list]
    .filter((w) => w.last_run)
    .sort((a, b) => (b.last_run!.queued_at ?? "").localeCompare(a.last_run!.queued_at ?? ""))
    .slice(0, 5);
  return (
    <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
      <Section
        className="xl:col-span-2"
        title="Automation & operations"
        description="What OpsX runs by itself, and what waits for a person. Every action opens its own page, with its approvals."
        action={<MoreLink to="/workflows">Automation Studio</MoreLink>}
      >
        {wf.error ? <ErrorBlock error={wf.error} what="workflows" /> : null}
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <AutoFig label="Approvals waiting" value={ap.data ? pending.length : "—"} tone={pending.length ? "warn" : ap.data ? "ok" : "unk"} to="/workflows/activity" note="workflow steps" />
          <AutoFig label="Changes waiting" value={waitingChanges ?? "—"} tone={waitingChanges ? "warn" : waitingChanges === 0 ? "ok" : "unk"} to="/changes" note="for a decision" />
          <AutoFig label="Last run failed" value={wf.data ? failed.length : "—"} tone={failed.length ? "bad" : wf.data ? "ok" : "unk"} to="/workflows" note="workflows" />
          <AutoFig label="Active workflows" value={wf.data ? active : "—"} to="/workflows" note={wf.data ? `${list.length - active} draft or disabled` : "reading…"} />
        </div>
        <div className="mt-4">
          <h3 className="mb-2 text-sm font-medium text-foreground">Recent runs</h3>
          {!wf.data ? (
            <LoadingBlock rows={3} />
          ) : recent.length === 0 ? (
            <EmptyNote title="No workflow has run yet" action={<Button asChild size="sm" variant="outline"><Link to="/workflows">Open Automation Studio</Link></Button>}>
              Build a workflow, test it with a dry run, then publish it.
            </EmptyNote>
          ) : (
            <ul className="divide-y rounded-lg border">
              {recent.map((w) => (
                <li key={w.id}>
                  <Link to={`/workflows/${w.id}`} className="flex items-center gap-3 px-3 py-2 text-sm hover:bg-accent">
                    <StatusIcon tone={runTone(w.last_run!.status)} />
                    <span className="min-w-0 flex-1 truncate text-foreground">{w.name}</span>
                    <span className="text-xs text-muted-foreground">#{w.last_run!.number} · {w.last_run!.mode === "test" ? "dry run" : w.last_run!.mode}</span>
                    <StatusBadge tone={runTone(w.last_run!.status)} label={RUN_WORD[w.last_run!.status] ?? w.last_run!.status} />
                    <span className="w-12 text-right text-xs text-muted-foreground tabular-nums">{ago(w.last_run!.queued_at)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {running.length > 0 && <p className="mt-2 text-xs text-muted-foreground">{running.length} running or queued now.</p>}
        </div>
      </Section>
      <Section title="Waiting for you" description="Workflow steps that need an approver. Nobody approves their own request." action={<MoreLink to="/workflows/activity">Runs & approvals</MoreLink>} flush>
        {ap.error ? (
          <div className="px-5"><ErrorBlock error={ap.error} what="approvals" /></div>
        ) : !ap.data ? (
          <div className="px-5"><LoadingBlock rows={3} /></div>
        ) : pending.length === 0 ? (
          <div className="px-5"><EmptyNote title="Nothing waits for approval" /></div>
        ) : (
          <ul className="divide-y">
            {pending.slice(0, 6).map((a) => (
              <li key={a.id}>
                <Link to="/workflows/activity" className="flex items-start gap-3 px-5 py-2.5 hover:bg-accent">
                  <StatusIcon tone="warn" className="mt-0.5" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-foreground">{a.workflow_name} · run #{a.run_number}</span>
                    <span className="block truncate text-xs text-muted-foreground">{a.reason}{a.requested_by_name ? ` · asked by ${a.requested_by_name}` : ""}</span>
                  </span>
                  <span className="text-xs text-muted-foreground">expires {new Date(a.expires_at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
        <div className="flex flex-wrap gap-2 px-5 pt-3">
          <Button asChild size="sm" variant="outline"><Link to="/workflows">New workflow</Link></Button>
          <Button asChild size="sm" variant="outline"><Link to="/changes/new">New change request</Link></Button>
          <Button asChild size="sm" variant="outline"><Link to="/playbooks">Playbooks</Link></Button>
        </div>
      </Section>
    </div>
  );
}

function AutoFig({ label, value, tone, to, note }: { label: string; value: number | string; tone?: Tone; to: string; note: string }) {
  return (
    <Link to={to} className="rounded-lg border px-3 py-2 transition-colors hover:border-primary/50">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={cn("font-heading text-2xl font-medium tabular-nums", tone === "bad" ? "text-status-bad" : tone === "warn" ? "text-status-warn" : "text-foreground")}>{value}</div>
      <div className="text-xs text-muted-foreground">{note}</div>
    </Link>
  );
}

function ingestionSentence(a: Allowance): string {
  const risk = riskOf(a);
  const est = a.projection?.value ?? null;
  const cross = crossingTime(a.usedMib, est, a.allowedMib, a.hoursElapsed);
  if (a.usedMib === null) return "Today's use isn't measured yet.";
  if (risk >= 3) return "Today's use is already above the approved allowance.";
  if (est === null) return "An end-of-day estimate needs at least 4 hours of today.";
  const p = Math.round((est / a.allowedMib) * 100);
  return est > a.allowedMib
    ? `At the pace measured over ${Math.floor(Number(a.hoursElapsed))} hours the day ends at ${p}% of the allowance${cross ? `, passing it around ${cross}` : ""}.`
    : `At the current pace the day ends within the allowance (${p}%).`;
}

function Fact({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: Tone }) {
  return (
    <div className="rounded-lg border px-3 py-2">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={cn("font-heading text-lg font-medium tabular-nums", tone === "warn" ? "text-status-warn" : tone === "bad" ? "text-status-bad" : "text-foreground")}>{value}</dd>
      {sub && <dd className="text-xs text-muted-foreground">{sub}</dd>}
    </div>
  );
}

function AwsSection({ data, error, connected, notMine }: { data: AwsCC | null; error: unknown; connected: boolean | null; notMine: NotAttributed | null }) {
  return (
    <Section title={data ? `AWS · ${data.account.name}` : "AWS"} description={data ? `${data.account.awsAccount ?? ""} · ${data.account.regions.join(", ")}` : undefined} action={<MoreLink to="/aws">AWS Command Center</MoreLink>}>
      {connected === false ? (
        <EmptyNote title="No AWS account connected" action={<Button asChild size="sm" variant="outline"><Link to="/aws/accounts">Accounts & Access</Link></Button>} />
      ) : notMine ? (
        <EmptyNote title="No AWS account for this customer">
          The connected AWS account belongs to {notMine.scope.owners.map((o) => o.name).join(", ") || "another customer"}. Clear the customer filter to see it.
        </EmptyNote>
      ) : error ? (
        <ErrorBlock error={error} what="AWS" />
      ) : !data ? (
        <LoadingBlock rows={4} />
      ) : (
        <div className="space-y-4">
          <dl className="grid grid-cols-2 gap-3">
            {data.figures.slice(0, 4).map((f) => (
              <div key={f.key} className="rounded-lg border px-3 py-2">
                <dt className="truncate text-xs text-muted-foreground">{f.key}</dt>
                <dd className="font-heading text-lg font-medium tabular-nums text-foreground">
                  {f.value}
                  {f.of && <span className="text-sm text-muted-foreground"> / {f.of}</span>}
                </dd>
                <dd className="truncate text-xs text-muted-foreground">{f.sub}</dd>
              </div>
            ))}
          </dl>
          <div className="space-y-2 text-sm">
            <Row label="Backups" value={data.backup.readable ? `${data.backup.verified} verified · ${data.backup.untested} untested · ${data.backup.none} unprotected` : "Can't be read"} tone={!data.backup.readable ? "unk" : data.backup.none ? "warn" : "ok"} />
            <Row label="Alarms" value={data.alarms.readable ? `${data.alarms.total} · ${data.alarms.insufficient} without data` : "Can't be read"} tone={!data.alarms.readable ? "unk" : data.alarms.insufficient ? "warn" : "ok"} />
            <Row
              label="Cost this month"
              value={data.cost ? `${money(data.cost.mtd, data.cost.unit)} · same point last month ${money(data.cost.prevSame, data.cost.unit)}` : "Not collected"}
              tone={!data.cost ? "unk" : budgetTone(data.cost.budget)}
            />
            {data.cost?.budget && (
              <Row
                label={`Budget · ${data.cost.budget.name}`}
                value={`${money(data.cost.budget.actual, data.cost.unit)} of ${money(data.cost.budget.limit, data.cost.unit)}${data.cost.budget.forecast != null ? `, forecast ${money(data.cost.budget.forecast, data.cost.unit)}` : ", no forecast from AWS"}`}
                tone={budgetTone(data.cost.budget)}
              />
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            Last AWS read {agoText(data.freshness.lastSuccess) ?? "never"}{data.freshness.collectorAlive ? "" : " · collector not running"}. Cost figures are stored readings, not a live Cost Explorer call.
          </p>
        </div>
      )}
    </Section>
  );
}

// Over the limit already: Broken. On course to pass it: Degraded. No limit set: nothing to judge.
function budgetTone(b: { limit: number | null; actual: number | null; forecast: number | null } | null | undefined): Tone {
  if (!b || b.limit == null) return "unk";
  if (b.actual != null && b.actual > b.limit) return "bad";
  if (b.forecast != null && b.forecast > b.limit) return "warn";
  return "ok";
}

function Row({ label, value, tone }: { label: string; value: string; tone: Tone }) {
  return (
    <div className="flex items-start gap-2">
      <StatusIcon tone={tone} className="mt-0.5" />
      <span className="w-32 shrink-0 text-muted-foreground">{label}</span>
      <span className="min-w-0 flex-1 text-foreground">{value}</span>
    </div>
  );
}

function FirstRun({ customers }: { customers: number }) {
  const steps = [
    { title: "Register a customer", note: "Who you are monitoring.", to: "/connections", done: customers > 0 },
    { title: "Connect their Splunk", note: "Read-only access. OpsX never changes anything there.", to: "/connections", done: false },
    { title: "Review what discovery found", note: "OpsX proposes indexes, hosts and log types. You decide what is expected.", to: "/connections/baselines", done: false },
    { title: "Start checking", note: "Approved expectations are checked on a schedule. Problems appear here.", to: "/", done: false },
  ];
  return (
    <>
      <PageHeader eyebrow="Command Center" title="Set up your first environment" sub="OpsX shows what it can prove about each customer's monitoring. Nothing shows until it has evidence." />
      <ol className="grid gap-3 md:grid-cols-2">
        {steps.map((s, i) => (
          <li key={s.title}>
            <Link to={s.to} className="flex h-full items-start gap-3 rounded-xl border bg-card p-4 transition-colors hover:border-primary/50">
              <span className={cn("flex size-7 shrink-0 items-center justify-center rounded-full text-sm font-medium", s.done ? "bg-status-ok/15 text-status-ok" : "bg-muted text-muted-foreground")}>{i + 1}</span>
              <span>
                <span className="block font-medium text-foreground">{s.title}</span>
                <span className="text-sm text-muted-foreground">{s.done ? "Done" : s.note}</span>
              </span>
            </Link>
          </li>
        ))}
      </ol>
    </>
  );
}
