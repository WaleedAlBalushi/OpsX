import { useState, type ComponentType, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../../api";
import { useAuth } from "../../auth";
import { useLoad } from "../../ui";
import {
  Breakdown,
  ConnectionCard,
  Increases,
  NewBilling,
  PolicyCard,
  Reconcile,
  type Billing,
  type Cost,
} from "../../pages/AwsCost";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useSlots, ChartTip } from "../charts";
import { EmptyNote, ErrorBlock, LinkTabs, LoadingBlock, Meter, Section, StatStrip } from "../page";
import { agoText, StatusBadge, StatusIcon, type Tone } from "../status";

// Platforms › AWS › Cost (Phase 5, Cloud Financial Intelligence). "What does AWS cost us, what is covered, what will
// we pay, and whose is it?" Every amount is AWS's own number (Cost Explorer, Budgets, the Billing API, Cost
// Optimization Hub) or an OpsX sum of AWS numbers, labelled. Estimates say "estimate"; spend, credits, budget remaining
// and the payable range are separate figures and never added together. Data: GET /api/aws/billing/:id/finance (Phase
// 5 model) and /cost (usage types, increases, reconciliation, savings), both reading OpsX's stored copy only.

type Frame = ComponentType<{ title: ReactNode; tone?: Tone; sub?: ReactNode; actions?: ReactNode; children: ReactNode }>;

interface Money {
  amount: number | null;
  currency: string | null;
}
interface Finance {
  billing: { id: string; name: string; account_id: string | null; last_refresh: string | null; cap: number; used_today: number; refresh_hours: number; status: string | null };
  unit: string;
  thisMonth: {
    month: string;
    unit: string;
    /** Set when nothing has been read for this month yet (the figures below are then null, never zero). */
    notRead?: { lastRead: string | null; reason: string } | null;
    gross: number | null;
    credits: number | null;
    refunds: number | null;
    afterCredits: number | null;
    estimatedDays: string[];
    forecast: { from: string; to: string; amount: number; unit: string; low?: number | null; high?: number | null } | null;
    expected: { amount: number; low: number | null; high: number | null } | null;
    payable: { low: number; high: number; assumptions: string[] } | null;
  };
  history: {
    unit: string;
    months: Array<{ period: string; gross: number | null; credits: number | null; refunds: number | null; tax: number | null; net: number | null; estimated: boolean; closed: boolean; change: number | null }>;
    services: Array<{ service: string; total: number; byMonth: Record<string, number> }>;
  };
  change?: {
    from: string;
    to: string;
    total: { from: number; to: number; diff: number };
    services: Array<{ key: string; from: number; to: number; diff: number }>;
    usageTypes: Array<{ key: string; from: number; to: number; diff: number }>;
    usageTypesRead: boolean;
    definition: string;
  };
  budgets: Array<{ name: string; period?: string | null; timeUnit: string | null; unit: string | null; limit: number | null; actual: number | null; forecast: number | null; remaining: number | null; used: number | null; overNow: boolean; overByForecast: boolean; counts: string; updated: string | null; definition: string }>;
  credits: {
    state: string;
    reason: string | null;
    readAt: string | null;
    credits: Array<{ id: string | null; type: string | null; description: string | null; status: string | null; initial: Money; remaining: Money; start: string | null; expires: string | null; exhausted: string | null; services: string[]; expiresIn: number | null; lastsDays: number | null; runsOutBeforeExpiry: boolean | null }>;
    remainingByCurrency: Record<string, number>;
    appliedLastClosedMonth: { period: string; amount: number | null } | null;
    definition: string;
  };
  allocation: {
    period: string;
    unit: string;
    total: number;
    estimated: boolean;
    key: string | null;
    unusedKeys: string[];
    customers: Array<{ id: string; name: string; amount: number; byAccount: number; byTag: number; how: string[] }>;
    shared: { amount: number; accounts: Array<{ account: string; name: string | null; amount: number; customers: string[]; reason: string }> };
    unattributed: { amount: number; items: Array<{ account: string; name: string | null; amount: number; reason: string }> };
    tagCoverage: number | null;
    checks: number;
    definition: string;
    periods: string[];
    rules: number;
  };
  freshness: Array<{ id: string; label: string; state: string; at: string | null; ageHours: number | null; error: string | null; requests: number }>;
  delays: string[];
  unavailable: Array<{ what: string; why: string }>;
}

const VIEWS = [
  { key: "overview", label: "Overview" },
  { key: "trends", label: "Trends" },
  { key: "breakdown", label: "Breakdown" },
  { key: "customers", label: "Customers" },
  { key: "savings", label: "Savings" },
  { key: "data", label: "Data" },
] as const;
type View = (typeof VIEWS)[number]["key"];

export const money = (v: number | null | undefined, unit = "USD") =>
  v === null || v === undefined || !Number.isFinite(v)
    ? "—"
    : `${v <= -0.005 ? "−" : ""}${unit === "USD" ? "$" : ""}${(Math.abs(v) < 0.005 ? 0 : Math.abs(v)).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${unit === "USD" ? "" : ` ${unit}`}`;
const monthName = (p: string, long = false) =>
  new Date(`${p}T00:00:00Z`).toLocaleDateString(undefined, { month: long ? "long" : "short", year: "numeric", timeZone: "UTC" });
const dateOf = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "—");
const pctText = (v: number | null) => (v === null ? "—" : `${v >= 0 ? "+" : "−"}${Math.abs(Math.round(v * 100))}%`);

const STATE_WORD: Record<string, [string, Tone]> = {
  ok: ["Read", "ok"],
  denied: ["No permission", "bad"],
  not_enabled: ["Not enabled in AWS", "unk"],
  failed: ["Read failed", "bad"],
  cap: ["Request budget reached", "warn"],
  unavailable: ["Not available yet", "unk"],
  never: ["Not read yet", "unk"],
};

// A small label that says what kind of number this is: AWS's own, an OpsX sum of AWS numbers, or an estimate.
function Kind({ k }: { k: "aws" | "opsx" | "estimate" }) {
  return (
    <span
      className={cn(
        "ml-1.5 rounded px-1 py-px align-middle text-[10.5px] font-semibold tracking-[0.06em] uppercase",
        k === "aws" ? "bg-status-info/12 text-status-info" : k === "opsx" ? "bg-accent text-muted-foreground" : "bg-status-warn/12 text-status-warn",
      )}
    >
      {k === "aws" ? "AWS" : k === "opsx" ? "OpsX sum" : "Estimate"}
    </span>
  );
}

export function AwsCostV3({ Frame }: { Frame: Frame }) {
  const list = useLoad(() => api.get<Billing[]>("/aws/billing"), []);
  const admin = useAuth().me?.user.role === "admin";
  const [params, setParams] = useSearchParams();
  const b = list.data?.find((x) => x.id === params.get("billing")) ?? list.data?.[0];
  if (list.error)
    return (
      <Frame title="Cost">
        <ErrorBlock error={list.error} what="billing connections" />
      </Frame>
    );
  if (!list.data)
    return (
      <Frame title="Cost">
        <LoadingBlock rows={6} />
      </Frame>
    );
  if (!b)
    return (
      <Frame title="No billing connection" tone="unk" sub="AWS cost comes from AWS's billing APIs through a separate, read-only billing connection.">
        <EmptyNote title="Not connected">
          OpsX shows no cost until it has read AWS's own numbers. Cost Explorer charges per request, so OpsX keeps to a daily request limit you set. Splunk monitoring doesn't depend on this.
        </EmptyNote>
        {admin && (
          <div className="legacy">
            <NewBilling onDone={list.reload} />
          </div>
        )}
        <div className="legacy">
          <PolicyCard />
        </div>
      </Frame>
    );
  return (
    <CostBody
      key={b.id}
      b={b}
      all={list.data}
      Frame={Frame}
      reload={list.reload}
      onPick={(id) => {
        const p = new URLSearchParams(params);
        p.set("billing", id);
        setParams(p, { replace: true });
      }}
    />
  );
}

function CostBody({ b, all, Frame, reload, onPick }: { b: Billing; all: Billing[]; Frame: Frame; reload: () => void; onPick: (id: string) => void }) {
  const [params] = useSearchParams();
  const view = (VIEWS.find((v) => v.key === params.get("view"))?.key ?? "overview") as View;
  const month = params.get("month") ?? undefined;
  const f = useLoad(() => api.get<Finance>(`/aws/billing/${b.id}/finance${month ? `?month=${month}` : ""}`), [b.id, b.last_refresh, month]);
  const c = useLoad(() => api.get<Cost>(`/aws/billing/${b.id}/cost`), [b.id, b.last_refresh]);
  const tabTo = (k: View) => {
    const p = new URLSearchParams(params);
    if (k === "overview") p.delete("view");
    else p.set("view", k);
    const s = p.toString();
    return `/aws/cost${s ? `?${s}` : ""}`;
  };
  const checked = ["ok", "partial"].includes(b.status ?? "");
  const d = f.data;
  const t = d?.thisMonth;
  const u = d?.unit ?? "USD";
  const noData = !!d && !d.history.months.some((m) => m.gross !== null) && (t?.gross ?? 0) === 0 && !d.freshness.some((x) => x.id === "daily" && x.state === "ok");
  const failing = d?.freshness.filter((x) => ["denied", "failed", "cap"].includes(x.state)) ?? [];
  const over = d?.budgets.filter((x) => x.overNow) ?? [];
  const willPass = d?.budgets.filter((x) => !x.overNow && x.overByForecast) ?? [];
  const expiring = d?.credits.credits.filter((x) => (x.remaining.amount ?? 0) > 0 && x.expiresIn !== null && x.expiresIn >= 0 && x.expiresIn <= 30) ?? [];
  // Spending is never "Broken" (that word means a promised service is failing): a budget over its limit, a forecast
  // over it, a credit expiring soon or a part not read all "need attention"; the Budgets panel shows the overrun in red.
  const tone: Tone | undefined = !checked || !d ? "unk" : noData ? "unk" : over.length || willPass.length || expiring.length || failing.length ? "warn" : "ok";
  const lastClosed = d ? [...d.history.months].reverse().find((m) => m.closed && m.gross !== null) : undefined;
  const title = !checked
    ? "Billing connection not checked"
    : !d
      ? "Cost"
      : noData
        ? "No cost read yet"
        : t!.notRead || t!.gross === null
          ? `${monthName(t!.month, true)} not read yet${lastClosed ? ` · ${money(lastClosed.gross, u)} used in ${monthName(lastClosed.period, true)}` : ""}`
          : `${money(t!.gross, u)} used in ${monthName(t!.month, true)}${t!.credits ? `, ${money(-t!.credits, u)} covered by credits` : ""}`;
  const sub = d ? (
    <>
      {over.length ? `${over.length === 1 ? `Budget "${over[0]!.name}" is` : `${over.length} budgets are`} over its limit. ` : willPass.length ? `AWS forecasts ${willPass.length === 1 ? `budget "${willPass[0]!.name}"` : `${willPass.length} budgets`} will pass the limit. ` : ""}
      {expiring.length ? `${expiring.length === 1 ? "A credit expires" : `${expiring.length} credits expire`} within 30 days. ` : ""}
      AWS billing data, read {agoText(b.last_refresh) ?? "never"} · {b.used_today} of {b.daily_request_cap} Cost Explorer requests today
      {failing.length ? ` · ${failing.length} part${failing.length === 1 ? "" : "s"} not read (see Data)` : ""}
    </>
  ) : undefined;
  return (
    <Frame
      title={title}
      tone={tone}
      sub={sub}
      actions={
        all.length > 1 ? (
          <select aria-label="Billing connection" value={b.id} onChange={(e) => onPick(e.target.value)} className="h-9 rounded-md border bg-transparent px-2 text-sm">
            {all.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </select>
        ) : undefined
      }
    >
      <LinkTabs label="Cost views" variant="pills" tabs={VIEWS.map((v) => ({ label: v.label, to: tabTo(v.key), active: v.key === view }))} />
      {!checked && view !== "data" ? (
        <EmptyNote title="Run the billing doctor first" action={<Button asChild size="sm" variant="outline"><Link to={tabTo("data")}>Open Data</Link></Button>}>
          Nothing is read from AWS before the billing connection's doctor passes.
        </EmptyNote>
      ) : (
        <>
          <ErrorBlock error={f.error} what="the cost figures" />
          {!d && !f.error && <LoadingBlock rows={6} />}
          {d && noData && view !== "data" && (
            <EmptyNote title="No cost read yet">
              The first read runs within a few minutes of the doctor passing. If Cost Explorer isn't enabled for the account, Data says so. OpsX never shows sample or estimated amounts in place of AWS's.
            </EmptyNote>
          )}
          {d && !noData && view === "overview" && <Overview d={d} c={c.data ?? undefined} />}
          {d && !noData && view === "trends" && <Trends d={d} c={c.data ?? undefined} cError={c.error} />}
          {d && !noData && view === "breakdown" && <BreakdownView d={d} c={c.data ?? undefined} cError={c.error} />}
          {d && !noData && view === "customers" && <Customers d={d} />}
          {d && !noData && view === "savings" && <Savings c={c.data ?? undefined} cError={c.error} unit={u} />}
        </>
      )}
      {view === "data" && <DataView d={d ?? undefined} c={c.data ?? undefined} b={b} reload={reload} />}
    </Frame>
  );
}

// --- Overview ------------------------------------------------------------------------------------------------------

// Phase 5 rebuild (PHASE5_AWS_REVIEW.md §5.4): the overview answers the money questions in one screen. Each figure
// keeps its own period, source and read time; figures that look comparable but aren't get a reconciliation note.
function Overview({ d, c }: { d: Finance; c: Cost | undefined }) {
  return (
    <div className="space-y-[22px]">
      <Answers d={d} />
      <div className="grid gap-[22px] xl:grid-cols-12">
        <div className="space-y-[22px] xl:col-span-7">
          <WhyChanged d={d} c={c} />
          <Section title="Last 13 months" description="Cost before credits per month (bars), with the share credits covered. A month not read is dashed, never zero." action={<Link className="text-sm text-primary hover:underline" to="?view=trends">Trends</Link>}>
            <MonthBars months={d.history.months} unit={d.unit} height={120} />
          </Section>
          <ThisMonthDetail d={d} />
        </div>
        <div className="space-y-[22px] xl:col-span-5">
          <Reconciliation d={d} />
          <SavingsShort c={c} unit={d.unit} />
          <BudgetsPanel d={d} />
          <CreditsPanel d={d} />
        </div>
      </div>
    </div>
  );
}

// The four answers: spent, budget left, credits, what we will pay. Each says what it can't know.
function Answers({ d }: { d: Finance }) {
  const t = d.thisMonth;
  const u = d.unit;
  const last = [...d.history.months].reverse().find((m) => m.closed && m.gross !== null);
  const b = d.budgets[0];
  const cr = d.credits;
  const left = Object.entries(cr.remainingByCurrency);
  const Card = ({ q, value, note, tone, k }: { q: string; value: ReactNode; note: ReactNode; tone?: Tone; k?: "aws" | "opsx" | "estimate" }) => (
    <div className="min-w-0 rounded-xl border bg-card p-4">
      <p className="text-sm text-muted-foreground">
        {q}
        {k && <Kind k={k} />}
      </p>
      <p className={cn("mt-1 font-heading text-2xl font-medium tabular-nums", tone === "bad" ? "text-status-bad" : tone === "warn" ? "text-status-warn" : "text-foreground")}>{value}</p>
      <p className="mt-1 text-sm text-muted-foreground">{note}</p>
    </div>
  );
  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <Card
        q={`Spent in ${monthName(t.month, true)}`}
        k={t.gross === null ? undefined : "aws"}
        value={t.gross === null ? "Not read yet" : money(t.gross, u)}
        note={
          t.notRead
            ? `${t.notRead.reason}${last ? ` ${monthName(last.period, true)}: ${money(last.gross, u)} before credits${last.net !== null ? `, ${money(last.net, u)} after credits` : ""}.` : ""}`
            : `Before credits${t.credits ? `; ${money(-t.credits, u)} covered by credits` : ""}${t.estimatedDays.length ? `; ${t.estimatedDays.length} day${t.estimatedDays.length === 1 ? "" : "s"} still AWS estimates` : ""}.`
        }
      />
      <Card
        q={b ? `Budget left${b.period ? ` for ${monthName(b.period, true)}` : ""}` : "Budget left"}
        k={b ? "opsx" : undefined}
        value={!b ? "No budget" : b.remaining === null ? "No limit" : b.remaining < 0 ? `Over by ${money(-b.remaining, b.unit ?? u)}` : money(b.remaining, b.unit ?? u)}
        tone={b?.overNow ? "bad" : b?.overByForecast ? "warn" : undefined}
        note={
          !b
            ? "No AWS budget is set up; budgets are created in AWS."
            : `"${b.name}": ${money(b.actual, b.unit ?? u)} of ${money(b.limit, b.unit ?? u)} counted by AWS Budgets${b.updated ? `, updated ${agoText(b.updated)}` : ""}. A budget is a limit, not money in the account.`
        }
      />
      <Card
        q="Credits"
        k={cr.state === "ok" ? "aws" : undefined}
        value={cr.state === "ok" ? (left.length ? left.map(([cur, v]) => money(v, cur)).join(" + ") : "None left") : "Balance unavailable"}
        note={
          <>
            {cr.appliedLastClosedMonth?.amount != null ? `${money(-cr.appliedLastClosedMonth.amount, u)} applied in ${monthName(cr.appliedLastClosedMonth.period, true)}. ` : ""}
            {cr.state === "ok" ? "Remaining balance as AWS reports it." : "AWS's remaining balance isn't read yet (needs the Billing API); OpsX doesn't estimate it."}
          </>
        }
      />
      <Card
        q={`Expected to pay for ${monthName(t.month, true)}`}
        k={t.payable ? "estimate" : undefined}
        value={t.payable ? (t.payable.low === t.payable.high ? money(t.payable.low, u) : `${money(t.payable.low, u)} – ${money(t.payable.high, u)}`) : "Can't say yet"}
        note={
          t.payable
            ? "A range from AWS's forecast and the credits AWS reports; assumptions under This month."
            : t.notRead
              ? "Needs this month's first cost read."
              : cr.state !== "ok"
                ? "Needs AWS's remaining credit balance to tell what credits will still cover."
                : "Needs AWS's forecast and this month's charge types."
        }
      />
    </div>
  );
}

// Month over month by service and usage type (facts), then the possible explanations (hypotheses), kept apart.
function WhyChanged({ d, c }: { d: Finance; c: Cost | undefined }) {
  const ch = d.change;
  const u = d.unit;
  if (!ch) return null;
  const max = Math.max(0.01, ...ch.services.map((s) => Math.abs(s.diff)));
  const up = ch.total.diff >= 0;
  return (
    <Section
      title={`Why ${monthName(ch.to, true)} cost ${up ? "more" : "less"} than ${monthName(ch.from, true)}`}
      description={`${money(ch.total.from, u)} → ${money(ch.total.to, u)} before credits (${ch.total.diff >= 0 ? "+" : "−"}${money(Math.abs(ch.total.diff), u)}). AWS Cost Explorer by service.`}
    >
      {ch.services.length === 0 ? (
        <p className="text-sm text-muted-foreground">No service changed by a cent or more between the two months.</p>
      ) : (
        <ul className="space-y-2">
          {ch.services.slice(0, 6).map((s) => (
            <li key={s.key} className="grid grid-cols-[minmax(0,1fr)_minmax(80px,40%)_auto] items-center gap-3 text-sm">
              <span className="truncate" title={s.key}>{s.key}</span>
              <span className="relative h-2.5 rounded bg-muted" aria-hidden>
                <span className={cn("absolute inset-y-0 left-0 rounded", s.diff >= 0 ? "bg-status-warn" : "bg-status-ok")} style={{ width: `${(Math.abs(s.diff) / max) * 100}%` }} />
              </span>
              <span className="text-right tabular-nums">
                {s.diff >= 0 ? "+" : "−"}
                {money(Math.abs(s.diff), u)}
              </span>
            </li>
          ))}
        </ul>
      )}
      {ch.usageTypes.length > 0 && (
        <details className="mt-3 rounded-lg border bg-card px-3 py-2 text-sm">
          <summary className="cursor-pointer text-muted-foreground select-none">Which usage types moved</summary>
          <ul className="mt-2 divide-y">
            {ch.usageTypes.slice(0, 8).map((x) => (
              <li key={x.key} className="flex justify-between gap-3 py-1.5">
                <span className="min-w-0 truncate font-mono text-xs" title={x.key}>{x.key}</span>
                <span className="tabular-nums">
                  {money(x.from, u)} → {money(x.to, u)}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
      {!ch.usageTypesRead && <p className="mt-2 text-xs text-muted-foreground">Usage types for {monthName(ch.to, true)} aren't read yet.</p>}
      {c && c.explanations.length > 0 && (
        <div className="mt-4 space-y-1.5">
          <p className="text-sm font-medium">Possible explanations <span className="font-normal text-muted-foreground">(hypotheses, last 14 days)</span></p>
          <ul className="space-y-1 text-sm text-muted-foreground">
            {c.explanations.slice(0, 3).map((x) => (
              <li key={x.service}>
                <span className="text-foreground">{x.service}</span>: {money(x.prev7, u)} → {money(x.last7, u)} a week. <Link to="?view=breakdown" className="text-primary hover:underline">Evidence</Link>
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="mt-3 text-xs text-muted-foreground">{ch.definition}</p>
    </Section>
  );
}

// When two figures look comparable but aren't (a budget for last month, a month not read yet), say so with both
// periods, sources and read times, and the difference when it can be computed.
function Reconciliation({ d }: { d: Finance }) {
  const u = d.unit;
  const notes: Array<{ title: string; lines: string[] }> = [];
  const daily = d.freshness.find((x) => x.id === "daily");
  for (const b of d.budgets) {
    if (!b.period || b.actual === null) continue;
    const m = d.history.months.find((x) => x.period === b.period);
    const lines = [
      `AWS Budgets "${b.name}": ${money(b.actual, b.unit ?? u)} for ${monthName(b.period, true)} (${b.counts})${b.updated ? `, updated ${dateTime(b.updated)}` : ""}.`,
      m && m.gross !== null
        ? `Cost Explorer: ${money(m.gross, u)} before credits for ${monthName(b.period, true)}${m.credits !== null ? `, ${money(-m.credits, u)} credits, ${money(m.net, u)} after credits` : ""}${m.estimated ? " (still an AWS estimate)" : ""}${daily?.at ? `, read ${dateTime(daily.at)}` : ""}.`
        : `Cost Explorer has no figure for ${monthName(b.period, true)} yet.`,
    ];
    if (m && m.gross !== null) {
      const diff = b.actual - m.gross;
      lines.push(
        Math.abs(diff) < 0.01
          ? "They agree."
          : `Difference ${money(Math.abs(diff), u)}: the budget counts its own cost types and filters and AWS Budgets updates on its own schedule, so the two can differ until AWS closes the month.`,
      );
    }
    if (b.period !== d.thisMonth.month) lines.push(`The budget figure is for ${monthName(b.period, true)}; "Spent" above is ${monthName(d.thisMonth.month, true)}. Don't compare them.`);
    notes.push({ title: `${b.name} and Cost Explorer`, lines });
  }
  if (!notes.length) return null;
  return (
    <Section title="Why figures differ" description="Figures from different AWS services, periods or read times, side by side.">
      <div className="space-y-3 text-sm">
        {notes.map((n) => (
          <div key={n.title}>
            <p className="font-medium">{n.title}</p>
            <ul className="mt-1 list-disc space-y-1 pl-5 text-muted-foreground">
              {n.lines.map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </Section>
  );
}

// What could be cheaper: OpsX's idle facts and AWS's recommendations, short; the Savings view has the detail.
function SavingsShort({ c, unit }: { c: Cost | undefined; unit: string }) {
  if (!c) return null;
  const recs = (c.data.recommendations?.data ?? []) as Rec[];
  const part = c.billing.parts.recommendations;
  return (
    <Section title="Could cost less" description="Facts, not savings guesses. Each opens the resource or AWS's own estimate." action={<Link className="text-sm text-primary hover:underline" to="?view=savings">Savings</Link>}>
      <ul className="space-y-1.5 text-sm">
        {c.idle.slice(0, 5).map((r) => (
          <li key={r.id}>
            <Link to={`/aws/resource/${r.id}`} className="font-mono text-primary hover:underline">{r.name ?? r.resource_id}</Link>
            <span className="text-muted-foreground"> · {r.why}</span>
          </li>
        ))}
        {c.idle.length === 0 && <li className="text-muted-foreground">Nothing idle in the inventory (unattached volumes, free Elastic IPs, stopped instances with volumes).</li>}
        <li className="pt-1 text-muted-foreground">
          {part?.state === "ok"
            ? `${recs.length} AWS recommendation${recs.length === 1 ? "" : "s"}, up to ${money(recs.reduce((m, r) => m + (r.savings ?? 0), 0), recs[0]?.currency ?? unit)} a month (AWS estimate).`
            : part?.state === "not_enabled"
              ? "AWS Cost Optimization Hub isn't enabled, so there are no AWS savings estimates."
              : "AWS savings recommendations aren't read."}
        </li>
      </ul>
    </Section>
  );
}

const dateTime = (iso: string) => `${new Date(iso).toISOString().slice(0, 16).replace("T", " ")} UTC`;

// This month in detail: the figures behind "Spent" and "Expected to pay".
function ThisMonthDetail({ d }: { d: Finance }) {
  const t = d.thisMonth;
  const u = d.unit;
  const f = t.forecast;
  const range = (lo: number | null | undefined, hi: number | null | undefined) => (lo != null && hi != null ? `${money(lo, u)} to ${money(hi, u)}` : null);
  if (t.notRead) return null;
  return (
    <div className="space-y-[22px]">
        <Section title={`${monthName(t.month, true)} in detail`} description="What AWS has charged this month, and how much credits covered. AWS's numbers; today and yesterday are still AWS estimates.">
          <div className="space-y-4">
            <StatStrip
              items={[
                { label: "Used, before credits", value: money(t.gross, u), title: "Sum of AWS's daily unblended cost of every service this month, before credits and refunds (Cost Explorer).", note: t.estimatedDays.length ? `${t.estimatedDays.length} day${t.estimatedDays.length === 1 ? "" : "s"} still estimated by AWS` : "AWS's daily numbers" },
                { label: "Covered by credits", value: t.credits === null ? "—" : money(t.credits === 0 ? 0 : -t.credits, u), title: "This month's Credit record type in Cost Explorer (shown as a positive amount covered).", note: t.credits === null ? "charge types not read yet" : "Credit record type" },
                { label: "After credits and refunds", value: money(t.afterCredits, u), title: "OpsX sum: used before credits, plus this month's credits and refunds (negative). Not an invoice.", note: "OpsX sum of the two AWS figures" },
              ]}
            />
            <div className="space-y-1.5">
              <p className="text-xs font-medium text-muted-foreground">
                Rest of the month <Kind k="estimate" />
              </p>
              <StatStrip
                items={[
                  { label: "AWS forecast, from today", value: f ? money(f.amount, f.unit) : "—", title: "AWS's forecast of spend from today to the end of the month (Cost Explorer GetCostForecast), not the whole month.", note: f ? (range(f.low, f.high) ? `80% range ${range(f.low, f.high)}` : "AWS gave no range") : "forecast not read" },
                  { label: "Expected month total", value: t.expected ? money(t.expected.amount, u) : "—", title: "OpsX sum: AWS's cost of the days before today plus AWS's forecast from today. Before credits.", note: t.expected ? (range(t.expected.low, t.expected.high) ? `range ${range(t.expected.low, t.expected.high)}` : "before credits") : "needs the forecast" },
                  { label: "Payable this month", value: t.payable ? (t.payable.low === t.payable.high ? money(t.payable.low, u) : `${money(t.payable.low, u)} – ${money(t.payable.high, u)}`) : "—", title: "A range, not a bill: after credits so far, plus the rest of the month, with and without further credits. The assumptions are listed below.", note: t.payable ? "range; see assumptions" : "needs the forecast and charge types" },
                ]}
              />
              {t.payable && (
                <details className="group rounded-lg border bg-card px-4 py-2.5 text-sm">
                  <summary className="cursor-pointer text-muted-foreground select-none group-open:mb-2">How the payable range is worked out</summary>
                  <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
                    {t.payable.assumptions.map((a) => (
                      <li key={a}>{a}</li>
                    ))}
                  </ul>
                </details>
              )}
            </div>
          </div>
        </Section>
    </div>
  );
}

function BudgetsPanel({ d }: { d: Finance }) {
  const part = d.freshness.find((x) => x.id === "budgets");
  return (
    <Section title="Budgets" description="Each AWS budget on its own: what it counts, what is left, and AWS's forecast for it.">
      {part?.state !== "ok" ? (
        <PartNote part={part} what="AWS Budgets" />
      ) : d.budgets.length === 0 ? (
        <p className="text-sm text-muted-foreground">No AWS budget is set up for this account. Budgets are created in AWS; OpsX only reads them.</p>
      ) : (
        <ul className="space-y-4">
          {d.budgets.map((x) => {
            const u = x.unit ?? d.unit;
            const tone: Tone = x.used === null ? "unk" : x.overNow ? "bad" : x.overByForecast || x.used >= 0.8 ? "warn" : "ok";
            return (
              <li key={x.name} className="space-y-1.5">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="font-medium">{x.name}</span>
                  <span className="text-sm tabular-nums text-muted-foreground">
                    {money(x.actual, u)} of {money(x.limit, u)}
                  </span>
                </div>
                <div className="relative">
                  <Meter percent={x.used === null ? null : x.used * 100} tone={tone} label={`${x.name} used`} />
                  {x.forecast !== null && x.limit ? (
                    <span aria-hidden title={`AWS forecast ${money(x.forecast, u)}`} className="absolute -top-1 h-3.5 w-0.5 rounded bg-foreground/80" style={{ left: `${Math.min(100, (x.forecast / x.limit) * 100)}%` }} />
                  ) : null}
                </div>
                <p className={cn("text-sm", x.overNow ? "text-status-bad" : "text-muted-foreground")}>
                  {x.remaining === null ? "No limit set." : x.remaining < 0 ? `Over by ${money(-x.remaining, u)}.` : `${money(x.remaining, u)} left.`}
                  {x.forecast !== null ? ` AWS forecasts ${money(x.forecast, u)} by the end of the period${x.overByForecast ? ", over the limit" : ""} (the mark).` : " No forecast from AWS."}
                </p>
                <p className="text-xs text-muted-foreground">
                  Counts {x.counts}
                  {x.updated ? ` · AWS updated it ${agoText(x.updated)}` : ""}
                </p>
              </li>
            );
          })}
          <li className="text-xs text-muted-foreground">{d.budgets[0]!.definition}</li>
        </ul>
      )}
    </Section>
  );
}

function CreditsPanel({ d }: { d: Finance }) {
  const cr = d.credits;
  const u = d.unit;
  const applied = d.thisMonth.credits;
  const remaining = Object.entries(cr.remainingByCurrency);
  return (
    <Section title="Credits" description="What AWS reports is left on each credit, and when it expires. Separate from budgets and from what is payable.">
      <div className="space-y-3 text-sm">
        <p className="text-muted-foreground">
          Applied this month: <span className="font-medium text-foreground tabular-nums">{applied === null ? "—" : money(applied === 0 ? 0 : -applied, u)}</span> <Kind k="aws" />
          {cr.appliedLastClosedMonth?.amount != null && (
            <>
              {" "}· {monthName(cr.appliedLastClosedMonth.period)}: <span className="tabular-nums">{money(-cr.appliedLastClosedMonth.amount, u)}</span>
            </>
          )}
        </p>
        {cr.state !== "ok" ? (
          <div className="flex items-start gap-2 rounded-lg border border-dashed px-3 py-2.5">
            <StatusIcon tone="unk" className="mt-0.5" />
            <div>
              <p className="font-medium">Remaining balance and expiry: unavailable</p>
              <p className="text-muted-foreground">{cr.reason ?? "Not read yet."} OpsX doesn't estimate a balance AWS hasn't reported. The Billing console's Credits page shows it.</p>
            </div>
          </div>
        ) : cr.credits.length === 0 ? (
          <p className="text-muted-foreground">AWS reports no credit on this account{cr.readAt ? ` (read ${agoText(cr.readAt)})` : ""}.</p>
        ) : (
          <>
            <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
              {remaining.length ? (
                remaining.map(([cur, v]) => (
                  <span key={cur} className="font-heading text-2xl font-medium tabular-nums">
                    {money(v, cur)}
                    <span className="ml-1.5 text-sm font-normal text-muted-foreground">left</span>
                  </span>
                ))
              ) : (
                <span className="text-muted-foreground">No active credit left.</span>
              )}
              <Kind k="aws" />
            </div>
            <ul className="divide-y rounded-lg border bg-card">
              {cr.credits.map((x, i) => {
                const left = x.remaining.amount ?? 0;
                const soon = left > 0 && x.expiresIn !== null && x.expiresIn <= 30;
                return (
                  <li key={x.id ?? i} className="space-y-1 px-3 py-2.5">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <span className="font-medium">{x.description ?? x.type ?? "Credit"}</span>
                      <span className="tabular-nums">
                        {money(x.remaining.amount, x.remaining.currency ?? u)}
                        <span className="text-muted-foreground"> of {money(x.initial.amount, x.initial.currency ?? u)}</span>
                      </span>
                    </div>
                    {x.initial.amount ? <Meter percent={((x.remaining.amount ?? 0) / x.initial.amount) * 100} tone={soon ? "warn" : "info"} label="Credit left" /> : null}
                    <p className={cn("text-xs", soon ? "text-status-warn" : "text-muted-foreground")}>
                      {x.status && x.status !== "ENABLED" ? `${x.status.toLowerCase()} · ` : ""}
                      {x.expires ? `expires ${dateOf(x.expires)}${x.expiresIn !== null ? (x.expiresIn >= 0 ? ` (in ${x.expiresIn} days)` : " (expired)") : ""}` : "no expiry given"}
                      {x.exhausted ? ` · used up ${dateOf(x.exhausted)}` : ""}
                      {x.services.length ? ` · for ${x.services.slice(0, 3).join(", ")}${x.services.length > 3 ? ` and ${x.services.length - 3} more` : ""}` : ""}
                    </p>
                    {x.lastsDays !== null && (
                      <p className="text-xs text-muted-foreground">
                        At last month's use it lasts about {x.lastsDays} days{x.runsOutBeforeExpiry ? ", so it runs out before it expires" : ", so part of it may expire unused"} <Kind k="estimate" />
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
          </>
        )}
        <p className="text-xs text-muted-foreground">{cr.definition}</p>
      </div>
    </Section>
  );
}

function PartNote({ part, what }: { part: Finance["freshness"][number] | undefined; what: string }) {
  const [word, tone] = STATE_WORD[part?.state ?? "never"] ?? STATE_WORD.never!;
  return (
    <div className="flex items-start gap-2 text-sm">
      <StatusIcon tone={tone} className="mt-0.5" />
      <p className="text-muted-foreground">
        {what}: {word.toLowerCase()}
        {part?.error ? ` (${part.error})` : ""}. This is about reading the data, not about the account's spend.
      </p>
    </div>
  );
}

// 13 monthly bars: cost before credits; credits as a band at the foot of the bar; estimated months outlined; a month
// not read is a dashed stub, never zero. A readout line answers the hover.
function MonthBars({ months, unit, height = 140 }: { months: Finance["history"]["months"]; unit: string; height?: number }) {
  const max = Math.max(1, ...months.map((m) => m.gross ?? 0)) * 1.08;
  const { i: hot, handlers } = useSlots(months.length);
  const h = hot === null ? null : months[hot];
  const w = 100 / Math.max(1, months.length);
  return (
    <div className="space-y-2">
      <div role="group" aria-label="Cost per month for 13 months. Use the arrow keys to read each month." className="relative rounded-sm outline-offset-2" {...handlers}>
        {h && (
          <ChartTip at={(hot! + 0.5) * w}>
            <div className="font-medium text-foreground">{monthName(h.period, true)}</div>
            <div className="tabular-nums">{h.gross === null ? "Not read" : `${money(h.gross, unit)} before credits`}</div>
            {h.credits ? <div className="tabular-nums text-muted-foreground">{money(-h.credits, unit)} covered by credits</div> : null}
          </ChartTip>
        )}
        <div className="flex items-end gap-[3px] border-b border-border" style={{ height }}>
          {months.map((m, i) => {
            const pct = (x: number) => Math.min(100, (Math.max(0, x) / max) * 100);
            return (
              <div key={m.period} className={cn("relative flex h-full min-w-[6px] flex-1 items-end", hot !== null && hot !== i && "opacity-55")}>
                {m.gross === null ? (
                  <span className="block h-[30%] w-full rounded-t-[3px] border border-b-0 border-dashed border-input" />
                ) : (
                  <span
                    className={cn("ox-grow relative block w-full overflow-hidden rounded-t-[3px]", m.estimated ? "border border-b-0 border-status-info bg-status-info/35" : "bg-status-info")}
                    style={{ height: `${Math.max(1.5, pct(m.gross))}%`, animationDelay: `${i * 25}ms` }}
                  >
                    {/* Credits as a neutral band, never a status colour (design language §3). */}
                    {m.credits ? <span className="absolute inset-x-0 bottom-0 bg-foreground/30" style={{ height: `${Math.min(100, (-m.credits / Math.max(m.gross, 0.0001)) * 100)}%` }} /> : null}
                  </span>
                )}
              </div>
            );
          })}
        </div>
        <div className="mt-1 flex justify-between text-[11.5px] text-muted-foreground">
          <span>{months[0] ? monthName(months[0].period) : ""}</span>
          <span>{months.at(-1) ? monthName(months.at(-1)!.period) : ""}</span>
        </div>
      </div>
      <p className="text-xs text-muted-foreground" aria-live="polite">
        {h
          ? `${monthName(h.period, true)}: ${h.gross === null ? "not read" : `${money(h.gross, unit)} before credits${h.credits ? `, ${money(-h.credits, unit)} covered by credits` : ""}${h.change !== null ? `, ${pctText(h.change)} against the month before` : ""}${h.estimated ? " (AWS estimate, still changing)" : ""}`}`
          : "Bars: cost before credits. Grey foot: the share credits covered. Outlined: AWS still estimates the month. Dashed: not read."}
      </p>
    </div>
  );
}

// --- Trends --------------------------------------------------------------------------------------------------------

function Trends({ d, c, cError }: { d: Finance; c: Cost | undefined; cError: unknown }) {
  const u = d.unit;
  const months = d.history.months;
  const last6 = months.slice(-6);
  const top = d.history.services.slice(0, 8);
  const rest = d.history.services.slice(8);
  const restBy = (p: string) => rest.reduce((m, s) => m + (s.byMonth[p] ?? 0), 0);
  const cur = months.find((m) => m.period === d.thisMonth.month);
  const curGap = cur?.gross != null && d.thisMonth.gross !== null ? cur.gross - d.thisMonth.gross : null;
  return (
    <div className="space-y-[22px]">
      <Section title="Month by month" description="Cost before credits, credits applied and the result, for 13 months. A month OpsX hasn't read is a dash, never zero." flush>
        <div className="space-y-4">
          <div className="px-5">
            <MonthBars months={months} unit={u} />
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="text-xs text-muted-foreground">
                <tr className="border-b">
                  <th className="py-2 pl-5 text-left font-medium">Month</th>
                  <th className="py-2 text-right font-medium">Before credits</th>
                  <th className="py-2 text-right font-medium">Credits</th>
                  <th className="py-2 text-right font-medium">After credits and refunds</th>
                  <th className="py-2 text-right font-medium">Change</th>
                  <th className="py-2 pr-5 text-right font-medium">State</th>
                </tr>
              </thead>
              <tbody className="tabular-nums">
                {[...months].reverse().map((m) => (
                  <tr key={m.period} className="border-b last:border-0">
                    <td className="py-2 pl-5">{monthName(m.period, true)}</td>
                    <td className="py-2 text-right">{money(m.gross, u)}</td>
                    <td className="py-2 text-right text-muted-foreground">{m.credits === null ? "—" : money(m.credits === 0 ? 0 : m.credits, u)}</td>
                    <td className="py-2 text-right">{money(m.net, u)}</td>
                    <td className={cn("py-2 text-right", (m.change ?? 0) > 0.2 && "text-status-warn")}>{pctText(m.change)}</td>
                    <td className="py-2 pr-5 text-right text-xs text-muted-foreground">{m.gross === null ? "not read" : m.estimated ? "AWS estimate" : m.closed ? "closed" : "this month"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {curGap !== null && Math.abs(curGap) >= 0.01 && (
            <p className="flex items-start gap-2 px-5 text-xs text-muted-foreground">
              <StatusIcon tone="info" className="mt-0.5 size-3.5" />
              <span>
                {monthName(d.thisMonth.month, true)} here ({money(cur!.gross, u)}, AWS's monthly figure) differs from Overview ({money(d.thisMonth.gross, u)}, the sum of AWS's daily figures) by {money(curGap, u)}. The monthly history is read at most once a day and the daily figures every refresh, while AWS is still updating the month; Overview is the newer read.
              </span>
            </p>
          )}
        </div>
      </Section>
      <Section title="By service, last 6 months" description="Before credits. The biggest 8 services over 13 months, then the rest together." flush>
        {top.length === 0 ? (
          <p className="px-5 text-sm text-muted-foreground">The 13-month history by service hasn't been read yet. OpsX reads it at most once a day.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead className="text-xs text-muted-foreground">
                <tr className="border-b">
                  <th className="py-2 pl-5 text-left font-medium">Service</th>
                  {last6.map((m) => (
                    <th key={m.period} className="py-2 text-right font-medium">
                      {monthName(m.period)}
                    </th>
                  ))}
                  <th className="py-2 pr-5 text-right font-medium">13 months</th>
                </tr>
              </thead>
              <tbody className="tabular-nums">
                {top.map((s) => (
                  <tr key={s.service} className="border-b last:border-0">
                    <td className="max-w-72 truncate py-2 pl-5" title={s.service}>
                      {s.service}
                    </td>
                    {last6.map((m) => (
                      <td key={m.period} className="py-2 text-right">
                        {s.byMonth[m.period] === undefined ? <span className="text-muted-foreground">—</span> : money(s.byMonth[m.period]!, u)}
                      </td>
                    ))}
                    <td className="py-2 pr-5 text-right font-medium">{money(s.total, u)}</td>
                  </tr>
                ))}
                {rest.length > 0 && (
                  <tr className="text-muted-foreground">
                    <td className="py-2 pl-5">{rest.length} other services</td>
                    {last6.map((m) => (
                      <td key={m.period} className="py-2 text-right">
                        {money(restBy(m.period), u)}
                      </td>
                    ))}
                    <td className="py-2 pr-5 text-right">{money(rest.reduce((a, s) => a + s.total, 0), u)}</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </Section>
      <Section title="Increases and their evidence" description="Where spend grew in the last 7 days, with AWS anomalies, top usage types and resource changes near it. Possible explanations, not proven causes.">
        <ErrorBlock error={cError} what="the increase evidence" />
        {!c && !cError ? (
          <LoadingBlock rows={3} />
        ) : c ? (
          <div className="legacy">
            <Increases c={c} />
          </div>
        ) : null}
      </Section>
    </div>
  );
}

// --- Breakdown -----------------------------------------------------------------------------------------------------

function BreakdownView({ d, c, cError }: { d: Finance; c: Cost | undefined; cError: unknown }) {
  return (
    <div className="space-y-[22px]">
      <Section title="Where the money goes" description="Pick a month: each service's usage types with their quantities, and the split by Region, account and charge type. AWS's numbers.">
        <ErrorBlock error={cError} what="the cost breakdown" />
        {!c && !cError ? (
          <LoadingBlock rows={4} />
        ) : c ? (
          <div className="legacy">
            <Breakdown c={c} />
          </div>
        ) : null}
      </Section>
      {d.unavailable.map((x) => (
        <div key={x.what} className="flex items-start gap-2 rounded-lg border border-dashed px-4 py-3 text-sm">
          <StatusIcon tone="unk" className="mt-0.5" />
          <p>
            <span className="font-medium">{x.what}: unavailable.</span> <span className="text-muted-foreground">{x.why}</span>
          </p>
        </div>
      ))}
    </div>
  );
}

// --- Customers -----------------------------------------------------------------------------------------------------

function Customers({ d }: { d: Finance }) {
  const a = d.allocation;
  const u = a.unit;
  const [params, setParams] = useSearchParams();
  const part = d.freshness.find((x) => x.id === "allocation");
  const share = (v: number) => (a.total > 0 ? (v / a.total) * 100 : 0);
  const assigned = a.customers.reduce((m, x) => m + x.amount, 0);
  // The same month, before credits, from another read: if they differ, say by how much and why (never leave two
  // figures that should agree silently different).
  const ref = d.history.months.find((m) => m.period === a.period);
  const histPart = d.freshness.find((x) => x.id === "history");
  const gap = ref?.gross != null ? a.total - ref.gross : null;
  return (
    <div className="space-y-[22px]">
      <div className="flex items-start gap-2 rounded-lg border border-status-warn/40 bg-status-warn/8 px-4 py-3 text-sm">
        <StatusIcon tone="warn" className="mt-0.5" />
        <p>
          This is AWS cost attributed by OpsX rules, not what a customer is charged. Open issue R18 (a server attributed to the wrong customer) uses the same rules: until it is fixed, treat customer figures as provisional.
        </p>
      </div>
      {part?.state !== "ok" ? (
        <Section title="Cost by customer">
          <PartNote part={part} what="Cost by account and allocation tag" />
        </Section>
      ) : (
        <>
          <Section
            title={`Cost by customer, ${monthName(a.period, true)}`}
            description={a.definition}
            action={
              a.periods.length > 1 ? (
                <select
                  aria-label="Month"
                  value={a.period.slice(0, 7)}
                  onChange={(e) => {
                    const p = new URLSearchParams(params);
                    p.set("month", e.target.value);
                    setParams(p, { replace: true });
                  }}
                  className="h-8 rounded-md border bg-transparent px-2 text-sm"
                >
                  {[...a.periods].reverse().map((p) => (
                    <option key={p} value={p.slice(0, 7)}>
                      {monthName(p, true)}
                    </option>
                  ))}
                </select>
              ) : undefined
            }
          >
            <div className="space-y-4">
              <StatStrip
                items={[
                  { label: "Attributed to customers", value: money(assigned, u), note: `${Math.round(share(assigned))}% of the month` },
                  { label: "Shared", value: money(a.shared.amount, u), tone: a.shared.amount > 0.005 ? "unk" : undefined, note: "accounts several customers use" },
                  { label: "Unattributed", value: money(a.unattributed.amount, u), tone: a.unattributed.amount > 0.005 ? "warn" : undefined, note: "no rule says whose" },
                  { label: "Total, before credits", value: money(a.total, u), note: a.estimated ? "AWS still estimates this month" : "AWS's month" },
                ]}
              />
              {gap !== null && Math.abs(gap) >= 0.01 && (
                <p className="flex items-start gap-2 text-xs text-muted-foreground">
                  <StatusIcon tone="info" className="mt-0.5 size-3.5" />
                  <span>
                    This total differs from the month in Trends ({money(ref!.gross, u)}) by {money(gap, u)}. Both are AWS's cost before credits for {monthName(a.period, true)}, read at different times
                    {part?.at ? ` (this one ${agoText(part.at)}` : ""}
                    {histPart?.at ? `, Trends ${agoText(histPart.at)})` : part?.at ? ")" : ""} while AWS was still updating the month. The newer read is the better figure.
                  </span>
                </p>
              )}
              {a.customers.length === 0 ? (
                <p className="text-sm text-muted-foreground">No cost is attributed to a customer this month. An AWS account that belongs to one customer, or an approved tag rule, attributes cost.</p>
              ) : (
                <ul className="space-y-3">
                  {a.customers.map((x) => (
                    <li key={x.id} className="space-y-1">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <span className="font-medium">{x.name}</span>
                        <span className="tabular-nums">
                          {money(x.amount, u)} <span className="text-muted-foreground">· {Math.round(share(x.amount))}%</span>
                        </span>
                      </div>
                      <Meter percent={share(x.amount)} tone="info" label={`${x.name} share`} />
                      <p className="text-xs text-muted-foreground">
                        {x.byAccount ? `${money(x.byAccount, u)} by account` : ""}
                        {x.byAccount && x.byTag ? " · " : ""}
                        {x.byTag ? `${money(x.byTag, u)} by tag` : ""} · {x.how.slice(0, 3).join("; ")}
                        {x.how.length > 3 ? ` and ${x.how.length - 3} more` : ""}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </Section>
          <div className="grid gap-[22px] xl:grid-cols-2">
            <Section title="Shared" description="Cost in accounts that several customers use, which no tag rule assigns. Never split by a guessed ratio.">
              {a.shared.accounts.length === 0 ? (
                <p className="text-sm text-muted-foreground">None this month.</p>
              ) : (
                <ul className="divide-y text-sm">
                  {a.shared.accounts.map((s) => (
                    <li key={s.account} className="flex items-start justify-between gap-3 py-2">
                      <span>
                        {s.name ?? s.account} <span className="font-mono text-xs text-muted-foreground">{s.account}</span>
                        <span className="block text-xs text-muted-foreground">{s.reason}</span>
                      </span>
                      <span className="tabular-nums">{money(s.amount, u)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Section>
            <Section title="Unattributed" description="Cost OpsX can't place: accounts with no customer, tag values without a rule, or rules that conflict.">
              {a.unattributed.items.length === 0 ? (
                <p className="text-sm text-muted-foreground">None this month.</p>
              ) : (
                <ul className="divide-y text-sm">
                  {a.unattributed.items.map((s) => (
                    <li key={`${s.account}|${s.reason}`} className="flex items-start justify-between gap-3 py-2">
                      <span>
                        {s.name ?? s.account} <span className="font-mono text-xs text-muted-foreground">{s.account}</span>
                        <span className="block text-xs text-muted-foreground">{s.reason}</span>
                      </span>
                      <span className="tabular-nums">{money(s.amount, u)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Section>
          </div>
          <Section title="How cost is allocated" description="The rules behind the figures above.">
            <ul className="list-disc space-y-1.5 pl-5 text-sm text-muted-foreground">
              <li>An AWS account linked to exactly one customer: all its cost is that customer's. Accounts are linked in Accounts &amp; Access.</li>
              <li>
                Otherwise, the allocation tag key:{" "}
                {a.key ? (
                  <>
                    <code className="font-mono text-foreground">{a.key}</code>, used by {a.rules} approved tag rule{a.rules === 1 ? "" : "s"}
                    {a.tagCoverage !== null ? `; rules placed ${Math.round(a.tagCoverage * 100)}% of the cost that needs a tag this month` : ""}.
                  </>
                ) : (
                  "none yet: no approved customer tag rule exists, so cost in shared accounts stays shared."
                )}
              </li>
              {a.unusedKeys.length > 0 && (
                <li>
                  Not used for cost: {a.unusedKeys.map((k) => `"${k}"`).join(", ")}. One key only, because grouping by two keys counts the same cost twice.
                </li>
              )}
              <li>AWS attributes cost to a tag only after the key is activated as a cost allocation tag in the Billing console (by the payer account), and only from that day on. OpsX never activates it.</li>
              {Math.abs(a.checks) >= 0.01 && <li className="text-status-warn">The buckets differ from the total by {money(a.checks, u)} (rounding). </li>}
            </ul>
          </Section>
        </>
      )}
    </div>
  );
}

// --- Savings -------------------------------------------------------------------------------------------------------

interface Rec {
  id: string | null;
  account: string | null;
  region: string | null;
  resourceId: string | null;
  current: string | null;
  action: string | null;
  savings: number | null;
  savingsPct: number | null;
  cost: number | null;
  currency: string | null;
  effort: string | null;
  restart: boolean | null;
  summary: string | null;
  refreshed: string | null;
}
function Savings({ c, cError, unit }: { c: Cost | undefined; cError: unknown; unit: string }) {
  if (cError) return <ErrorBlock error={cError} what="savings" />;
  if (!c) return <LoadingBlock rows={4} />;
  const recs = ((c.data.recommendations?.data ?? []) as Rec[]).slice().sort((a, b) => (b.savings ?? 0) - (a.savings ?? 0));
  const part = c.billing.parts.recommendations;
  const total = recs.reduce((m, r) => m + (r.savings ?? 0), 0);
  return (
    <div className="grid gap-[22px] xl:grid-cols-12">
      <Section
        className="xl:col-span-7"
        title="AWS recommendations"
        description="From AWS Cost Optimization Hub. Each saving is AWS's own estimate for the resource, shown with what AWS bases it on. OpsX changes nothing."
      >
        {part?.state !== "ok" ? (
          <p className="text-sm text-muted-foreground">
            {part?.state === "not_enabled"
              ? "Cost Optimization Hub isn't enabled for this account. Enabling it is free, and OpsX never enables it."
              : `AWS recommendations: ${(STATE_WORD[part?.state ?? "never"] ?? STATE_WORD.never!)[0].toLowerCase()}${part?.error ? ` (${part.error})` : ""}.`}
          </p>
        ) : recs.length === 0 ? (
          <p className="text-sm text-muted-foreground">AWS has no savings recommendation for this account.</p>
        ) : (
          <div className="space-y-3">
            <p className="text-sm">
              <span className="font-heading text-xl font-medium tabular-nums">{money(total, recs[0]?.currency ?? unit)}</span>{" "}
              <span className="text-muted-foreground">a month if every recommendation were applied</span> <Kind k="estimate" />
            </p>
            <ul className="divide-y rounded-lg border bg-card">
              {recs.slice(0, 30).map((r, i) => (
                <li key={r.id ?? i} className="space-y-1 px-3 py-2.5 text-sm">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="font-medium">
                      {r.action ?? "Optimize"} {r.current ?? ""}
                    </span>
                    <span className="tabular-nums">{money(r.savings, r.currency ?? unit)} a month</span>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    <span className="font-mono">{r.resourceId ?? "—"}</span> · {r.region ?? "—"}
                    {r.summary ? ` · ${r.summary}` : ""}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Basis: AWS's estimated monthly cost {money(r.cost, r.currency ?? unit)}
                    {r.savingsPct !== null ? `, saving ${Math.round(r.savingsPct)}%` : ""}
                    {r.effort ? ` · effort ${r.effort.toLowerCase()}` : ""}
                    {r.restart !== null ? ` · ${r.restart ? "needs a restart" : "no restart"}` : ""}
                    {r.refreshed ? ` · AWS refreshed it ${agoText(r.refreshed)}` : ""}
                  </p>
                </li>
              ))}
            </ul>
            <p className="text-xs text-muted-foreground">Savings from different recommendations for the same resource can overlap, so the total is an upper bound.</p>
          </div>
        )}
      </Section>
      <Section className="xl:col-span-5" title="Probably idle" description="Facts from OpsX's inventory that usually still cost money. OpsX doesn't guess their price.">
        {c.idle.length === 0 ? (
          <p className="text-sm text-muted-foreground">No unattached volume, unassociated Elastic IP or stopped instance with volumes in the inventory.</p>
        ) : (
          <ul className="divide-y text-sm">
            {c.idle.map((r) => (
              <li key={r.id} className="py-2">
                <Link to={`/aws/resource/${r.id}`} className="font-mono text-primary hover:underline">
                  {r.name ?? r.resource_id}
                </Link>
                <span className="block text-xs text-muted-foreground">
                  {r.why} · {r.region} · {r.account}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}

// --- Data: can these numbers be trusted right now? -----------------------------------------------------------------

function DataView({ d, c, b, reload }: { d: Finance | undefined; c: Cost | undefined; b: Billing; reload: () => void }) {
  const admin = useAuth().me?.user.role === "admin";
  return (
    <div className="space-y-[22px]">
      {d && (
        <Section title="What OpsX read, and when" description={`Every part of the billing data with its last read. OpsX reads every ${b.refresh_hours} h within a daily limit of ${b.daily_request_cap} Cost Explorer requests (AWS charges $0.01 a request); today ${b.used_today} used. Slow-moving parts are read at most once a day.`} flush>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="text-xs text-muted-foreground">
                <tr className="border-b">
                  <th className="py-2 pl-5 text-left font-medium">Part</th>
                  <th className="py-2 text-left font-medium">State</th>
                  <th className="py-2 text-left font-medium">Read</th>
                  <th className="py-2 pr-5 text-right font-medium">Requests</th>
                </tr>
              </thead>
              <tbody>
                {d.freshness.map((x) => {
                  const [word, tone] = STATE_WORD[x.state] ?? STATE_WORD.never!;
                  return (
                    <tr key={x.id} className="border-b align-top last:border-0">
                      <td className="py-2 pl-5">{x.label}</td>
                      <td className="py-2">
                        <StatusBadge tone={tone} label={word} />
                        {x.error && x.state !== "ok" && <span className="mt-1 block max-w-md text-xs text-muted-foreground">{x.error}</span>}
                      </td>
                      <td className="py-2 text-muted-foreground">{x.at ? agoText(x.at) : "—"}</td>
                      <td className="py-2 pr-5 text-right tabular-nums text-muted-foreground">{x.state === "never" ? "—" : x.requests}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Section>
      )}
      {d && (
        <Section title="AWS's own delays">
          <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
            {d.delays.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </Section>
      )}
      {c && (
        <Section title="Reconcile the figures" description="Why month to date, charge types, budgets and the forecast differ, with each figure's definition and source.">
          <div className="legacy">
            <Reconcile c={c} />
          </div>
        </Section>
      )}
      <Section title="Billing connection" description={b.name}>
        <div className="legacy space-y-3">
          <ConnectionCard b={b} reload={reload} />
          {admin && <NewBilling onDone={reload} />}
          <PolicyCard />
        </div>
      </Section>
    </div>
  );
}
