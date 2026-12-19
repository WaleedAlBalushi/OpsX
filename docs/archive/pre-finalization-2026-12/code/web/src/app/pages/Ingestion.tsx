import { capAll, useBlock } from "../report/source";
import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { api } from "../../api";
import { daysToFloor } from "../../forecast";
import { crossingTime, licencePercent, size, sizeOfBytes } from "../../console/deck";
import { useScope } from "../../scope";
import { usePortfolio } from "../../portfolio";
import { CustomerName } from "../customer-name";
import { ingestionStatus, type IngestionKey } from "../ingestion-status";
import { useLoad } from "../../ui";
import type { UsageWhy } from "../../pages/Why";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { Legend, LineChart, Runway } from "../charts";
import { DayBars, EmptyNote, ErrorBlock, FilterChips, Kpi, LoadingBlock, Meter, MoreLink, PageHeader, Section, V3Page, KpiStrip, ViewTabs } from "../page";
import { agoText, StatusBadge, StatusIcon, type Tone } from "../status";
import { CustomerAllowancePanel } from "./CustomerAllowance";
import { IngestionAnalysis } from "./IngestionAnalysis";

// Ingestion & licensing (V3). Three limits stay apart (ADR-0025): the customer allowance (all of a customer's data), the
// capacity of each Splunk licence, and optional index allowances. None is derived from another. Reads: GET /api/ingestion/fleet,
// /api/telemetry/licence?customerId= (today's contributors and hours, from Splunk's licence log),
// /api/infrastructure/:id?hours=168 (disk history, for the capacity warning).

export interface Allowance {
  id: string;
  // "customer": the customer allowance over all its data; "index": an optional limit for one index.
  scope: "customer" | "index";
  customerId: string;
  customer: string;
  index: string;
  allowedMib: number;
  usedMib: number | null;
  percent: number | null;
  condition: string;
  explanation: string;
  evaluatedAt: string | null;
  hoursElapsed: number;
  projection: { value: number; confidence: "low" | "medium" } | null;
  signal: "learning" | "normal" | "high" | "low";
  normal: number | null;
  needDays: number;
  days: Array<{ day: string; mib: number | null }>;
}
interface Capacity {
  id: string;
  name: string;
  customer: string | null;
  customerId: string | null;
  quotaBytes: number | null;
  usedBytes: number | null;
  error: string | null;
  observedAt: string | null;
}
interface Fleet {
  allowances: Allowance[];
  capacity: Capacity[];
}
interface LicenceRead {
  customer: { timezone: string };
  allowances: Array<{ index: string; why: UsageWhy | null; whyError: string | null }>;
}

const SIGNAL: Record<Allowance["signal"], string> = { learning: "Learning", normal: "Normal", high: "Unusually high", low: "Unusually low" };
export const riskOf = (r: Allowance) =>
  (r.percent ?? 0) >= 100 ? 3 : r.projection && r.projection.value > r.allowedMib ? 2 : (r.percent ?? 0) >= 80 || r.signal === "high" || r.signal === "low" ? 1 : 0;
const riskTone = (risk: number): Tone => (risk >= 3 ? "bad" : risk ? "warn" : "ok");
const pctDelta = (now: number, then: number | null) => (then ? Math.round((now / then - 1) * 100) : null);
const signed = (n: number | null) => (n === null ? "—" : `${n > 0 ? "+" : n < 0 ? "−" : "±"}${Math.abs(n)}%`);
// Whether this allowance needs anything from the engineer, in one sentence.
function actionOf(r: Allowance): string {
  if ((r.percent ?? 0) >= 100) return "Over the allowance today. Review the top contributors.";
  if (r.projection && r.projection.value > r.allowedMib) return "May pass the allowance today at the current pace.";
  if (r.signal === "high") return "Unusually high volume compared with a normal day.";
  if (r.signal === "low") return "Unusually low volume. Check whether sources stopped.";
  if (r.usedMib === null) return "Today's use isn't measured yet.";
  return "No action needed.";
}

export function IngestionFrame({ title, tone, sub, children }: { title: ReactNode; tone?: Tone; sub: ReactNode; children: ReactNode }) {
  return (
    <V3Page>
      <PageHeader eyebrow="Customers & Services · Ingestion & licensing" title={title} tone={tone} sub={sub} />
      <ViewTabs />
      {children}
    </V3Page>
  );
}

const licenceOf = (fleet: Fleet, r: Allowance) => {
  const k = fleet.capacity.find((c) => c.customerId === r.customerId && c.quotaBytes);
  return k?.quotaBytes ? k.quotaBytes / 1024 / 1024 : null;
};

// ---------------------------------------------------------------------------------------------------------------
// All customers

// A customer's ingestion analysis: its own workspace section (Customers › <customer> › Telemetry › Ingestion & licence).
const customerIngestion = (id: string) => `/customers/${id}/telemetry?mode=ingestion`;
const FROM_INGESTION = { label: "Ingestion & licence · all customers", to: "/ingestion" };

export function IngestionPage() {
  const { scope } = useScope();
  const { data, error } = useLoad(() => api.get<Fleet>(`/ingestion/fleet${scope ? `?customerId=${scope}` : ""}`), [scope]);
  const { rows: portfolio } = usePortfolio();
  const rows = [...(data?.allowances ?? [])].sort((a, b) => riskOf(b) - riskOf(a) || (b.percent ?? -1) - (a.percent ?? -1));
  // Customers with no approved allowance are named too, so none silently drops out of the fleet view.
  const unset = (portfolio ?? []).filter((c) => (!scope || c.id === scope) && !rows.some((a) => a.customerId === c.id));
  const n = (k: IngestionKey) => rows.filter((r) => ingestionStatus(r).key === k).length;
  const over = n("over");
  const passing = n("may_pass");
  const abnormal = n("watch");
  const unread = n("unknown");
  const [focus, setFocus] = useState("");
  const [term, setTerm] = useState("");
  const [limit, setLimit] = useState(25);
  const q = term.trim().toLowerCase();
  const list = rows.filter((r) => (!focus || ingestionStatus(r).key === focus) && (!q || r.customer.toLowerCase().includes(q)));
  const title = over
    ? `${over} over allowance today`
    : passing
      ? `${passing} may pass ${passing === 1 ? "its" : "their"} allowance today`
      : abnormal
        ? `${abnormal} to watch: close to the allowance or unusual volume`
        : unread
          ? `${unread} of ${rows.length} without a recent reading`
          : data && rows.length
            ? "Ingestion within limits"
            : "Ingestion & licence";
  const fleet = useBlock(() => ({
    k: "table",
    head: ["Customer", "State", "Used today", "Allowance", "Share", "Estimate to midnight", "Passes at"],
    rows: list.map((r) => {
      const st = ingestionStatus(r);
      return [{ t: r.customer, ...(r.scope === "index" ? { sub: `index ${r.index}` } : {}) }, { t: st.word, s: st.tone }, size(r.usedMib), size(r.allowedMib), r.percent === null ? "Not read" : `${Math.round(r.percent)}%`, r.projection ? size(r.projection.value) : "Too early", crossingTime(r.usedMib, r.projection?.value ?? null, r.allowedMib, r.hoursElapsed) ?? ""];
    }),
  }));
  return (
    <IngestionFrame
      title={title}
      tone={data ? (over ? "bad" : passing || abnormal ? "warn" : unread ? "unk" : rows.length ? "ok" : undefined) : undefined}
      sub="How much data arrived today, where the day will end, and what is driving it. The customer allowance and the Splunk licence are separate limits."
    >
      <ErrorBlock error={error} what="ingestion" />
      {!data && !error && <LoadingBlock rows={6} />}
      {data && rows.length === 0 && (
        <EmptyNote title="No allowance approved yet" action={<Button asChild size="sm" variant="outline"><Link to="/connections">Set it in onboarding</Link></Button>}>
          OpsX can only compare usage once a customer's daily allowance is set. Open a customer's Ingestion & licence for its usage history.
        </EmptyNote>
      )}
      {/* Part 5: always the fleet summary. A customer opens its own Ingestion & licence section (the same page as from
          the customer), never a reduced copy here. */}
      {data && rows.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <FilterChips
            label="Show customers"
            value={focus}
            onChange={setFocus}
            options={[
              { key: "", label: "All", count: rows.length },
              { key: "over", label: "Over", count: over, tone: over ? "bad" : undefined },
              { key: "may_pass", label: "May pass today", count: passing, tone: passing ? "warn" : undefined },
              { key: "watch", label: "Watch", count: abnormal, tone: abnormal ? "warn" : undefined },
              { key: "unknown", label: "No recent reading", count: unread, tone: unread ? "unk" : undefined },
              { key: "within", label: "Within", count: n("within") },
            ]}
          />
          <Input type="search" aria-label="Find a customer" placeholder="Find a customer" className="ml-auto h-8 w-56" value={term} onChange={(e) => setTerm(e.target.value)} />
        </div>
      )}
      {data && rows.length > 0 && (
        <Section title="Today across customers" description="Closest to its allowance first · solid = measured, light = estimate to midnight. Open a customer for its analysis." flush>
          <ul ref={fleet} className="divide-y">
            {list.slice(0, capAll(limit)).map((r) => {
              const st = ingestionStatus(r);
              const tone = st.tone;
              const cross = crossingTime(r.usedMib, r.projection?.value ?? null, r.allowedMib, r.hoursElapsed);
              return (
                <li key={r.id} className="grid grid-cols-1 items-center gap-3 px-5 py-3 md:grid-cols-[minmax(0,190px)_1fr_140px_130px_auto] xl:grid-cols-[minmax(0,220px)_1fr_140px_130px_112px_auto]">
                  <span className="min-w-0">
                    <Link to={customerIngestion(r.customerId)} state={{ from: FROM_INGESTION }} className="block truncate font-medium text-foreground hover:underline">{r.customer}</Link>
                    <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground"><StatusBadge tone={st.tone} label={st.word} />{r.scope === "index" && <span className="truncate font-mono">index {r.index}</span>}</span>
                  </span>
                  <Runway used={r.usedMib} estimate={r.projection?.value ?? null} allowance={r.allowedMib} licence={null} format={size} legend={false} />
                  <span>
                    <span className={cn("block font-heading text-lg tabular-nums", tone === "bad" ? "text-status-bad" : tone === "warn" ? "text-status-warn" : "text-foreground")}>{r.percent === null ? "—" : `${Math.round(r.percent)}%`}</span>
                    <span className="text-xs whitespace-nowrap text-muted-foreground">{size(r.usedMib)} of {size(r.allowedMib)}</span>
                  </span>
                  <span>
                    <span className="block font-heading text-lg tabular-nums text-foreground">{r.projection ? `≈ ${size(r.projection.value)}` : "—"}</span>
                    <span className="text-xs text-muted-foreground">{r.projection ? (cross ? `passes ≈ ${cross}` : "by midnight") : "too early to estimate"}</span>
                  </span>
                  <span className="hidden xl:block"><Spark r={r} /></span>
                  <MoreLink to={customerIngestion(r.customerId)} state={{ from: FROM_INGESTION }}>Analysis</MoreLink>
                </li>
              );
            })}
          </ul>
          {list.length === 0 && <p className="px-5 py-3 text-sm text-muted-foreground">No customer matches.</p>}
          {list.length > limit && <div className="px-5 pt-2"><Button size="sm" variant="ghost" onClick={() => setLimit(limit + 50)}>Show {Math.min(50, list.length - limit)} more of {list.length - limit}</Button></div>}
          <div className="px-5 pt-3">
            <Legend items={[{ tone: "info", name: "Used so far" }, { tone: "info", name: "Estimate to midnight (light)" }, { tone: "bad", name: "Approved allowance", kind: "limit" }]} />
          </div>
        </Section>
      )}
      {data && unset.length > 0 && (
        <Section title={`${unset.length} customer${unset.length === 1 ? "" : "s"} without an approved allowance`} description="Usage can't be compared until an allowance is approved. Each opens its own Ingestion & licence, with its usage history.">
          <p className="text-sm text-muted-foreground">
            {unset.slice(0, capAll(24)).map((c, i) => (
              <span key={c.id}>{i ? ", " : ""}<Link to={customerIngestion(c.id)} state={{ from: FROM_INGESTION }} className="text-foreground hover:underline">{c.name}</Link></span>
            ))}{unset.length > 24 ? ` and ${unset.length - 24} more` : ""}
          </p>
        </Section>
      )}
      {data && rows.length > 0 && <CapacityTable capacity={data.capacity} />}
    </IngestionFrame>
  );
}

// Optional limits for single indexes, inside the customer allowance (never added to it).
function IndexAllowances({ rows: all, fleet, sel, setSel, compact }: { rows: Allowance[]; fleet: Fleet; sel: string | null; setSel: (id: string) => void; compact?: boolean }) {
  const rows = all.filter((r) => r.scope === "index");
  const focus = rows.find((r) => r.id === sel) ?? rows[0];
  if (!focus) return null;
  return (
    <>
      <h2 className="pt-2 font-heading text-base font-medium">Index allowances <span className="text-sm font-normal text-muted-foreground">· optional, inside the customer allowance</span></h2>
      {rows.length > 1 && <AllowancePicker rows={rows} value={focus.id} onChange={setSel} />}
      <AllowanceFocus key={focus.id} r={focus} licenceMib={licenceOf(fleet, focus)} compact={compact} />
      {rows.length > 1 && !compact && <AllowanceTable rows={rows} selected={focus.id} onSelect={setSel} />}
    </>
  );
}

function AllowancePicker({ rows, value, onChange }: { rows: Allowance[]; value: string; onChange: (id: string) => void }) {
  return (
    <div role="group" aria-label="Allowance" className="flex flex-wrap gap-1.5">
      {rows.map((x) => (
        <button
          key={x.id}
          type="button"
          aria-pressed={x.id === value}
          onClick={() => onChange(x.id)}
          className="ox-chip font-mono text-xs"
        >
          {x.index}
        </button>
      ))}
    </div>
  );
}

function Spark({ r }: { r: Allowance }) {
  const days = r.days.slice(-30);
  const top = Math.max(r.allowedMib, ...days.map((d) => d.mib ?? 0)) || 1;
  return (
    <svg viewBox={`0 0 ${days.length * 5} 24`} className="h-6 w-28" role="img" aria-label={`Last ${days.length} days of use`}>
      {days.map((d, i) =>
        d.mib === null ? null : (
          <rect key={d.day} x={i * 5} y={24 - Math.max(1, (d.mib / top) * 24)} width={4} height={Math.max(1, (d.mib / top) * 24)} rx="0.5" fill={d.mib > r.allowedMib ? "var(--color-status-warn)" : "var(--color-status-info)"}>
            <title>{`${d.day}: ${size(d.mib)}`}</title>
          </rect>
        ),
      )}
    </svg>
  );
}

// One allowance, so the answer reads before the numbers: where today ends against the allowance, how sure that is,
// how it compares with usual, and what is driving it. Contributors and hours come from Splunk's licence log.
export function AllowanceFocus({ r, licenceMib, compact }: { r: Allowance; licenceMib: number | null; compact?: boolean }) {
  const detail = useLoad(() => api.get<LicenceRead>(`/telemetry/licence?customerId=${r.customerId}`), [r.customerId]);
  const [by, setBy] = useState<"sourcetypes" | "hosts">("sourcetypes");
  const why = detail.data?.allowances.find((a) => a.index === r.index);
  const w = why?.why ?? null;
  const est = r.projection?.value ?? null;
  const risk = riskOf(r);
  const tone = riskTone(risk);
  const cross = crossingTime(r.usedMib, est, r.allowedMib, r.hoursElapsed);
  const vsMedian = est !== null && r.normal ? pctDelta(est, r.normal) : null;
  const vsYesterday = w ? pctDelta(w.todayMib, w.yesterdayMib) : null;
  const top = w?.[by] ?? [];
  const overDays = r.days.filter((d) => d.mib !== null && d.mib > r.allowedMib).length;
  const contributors = (
    <Section
      title="Top contributors today"
      description="Same time yesterday, from Splunk's licence usage log. Nothing here is projected."
      action={
        <div role="group" aria-label="Group by" className="ox-segs h-8">
          {(["sourcetypes", "hosts"] as const).map((k) => (
            <button key={k} type="button" aria-pressed={by === k} onClick={() => setBy(k)} className="ox-seg h-full px-2.5 text-xs">
              {k === "sourcetypes" ? "Sourcetype" : "Host"}
            </button>
          ))}
        </div>
      }
      flush
    >
      {detail.error ? (
        <p className="px-5 text-sm text-muted-foreground">Splunk couldn't be read, so today's contributors are unavailable.</p>
      ) : !detail.data ? (
        <div className="px-5"><LoadingBlock rows={4} /></div>
      ) : top.length === 0 ? (
        <p className="px-5 text-sm text-muted-foreground">{why?.whyError ?? "Splunk gave no breakdown for today."}</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="pl-5">{by === "sourcetypes" ? "Sourcetype" : "Host"}</TableHead>
              <TableHead className="w-40">Share of today</TableHead>
              <TableHead className="text-right">Today</TableHead>
              <TableHead className="pr-5 text-right">vs yesterday</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {top.slice(0, compact ? 5 : 8).map((c) => {
              const d = pctDelta(c.todayMib, c.yesterdayMib);
              return (
                <TableRow key={c.name}>
                  <TableCell className="max-w-56 truncate pl-5 font-mono text-xs" title={c.name}>{c.name}</TableCell>
                  <TableCell><div className="flex items-center gap-2"><Meter percent={c.sharePercent} tone="info" label={`${c.name} share`} /><span className="w-10 text-right text-xs tabular-nums">{c.sharePercent}%</span></div></TableCell>
                  <TableCell className="text-right tabular-nums">{size(c.todayMib)}</TableCell>
                  <TableCell className={cn("pr-5 text-right tabular-nums", d !== null && d > 10 && "text-status-warn")}>{c.yesterdayMib ? signed(d) : "new"}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
    </Section>
  );
  return (
    <>
      <Section
        title={`${r.customer} · ${r.index} — today against the allowance`}
        action={
          <div className="flex items-center gap-2">
            <StatusBadge tone={tone} label={risk >= 3 ? "Over the allowance" : risk === 2 ? (cross ? `May pass ≈ ${cross}` : "May pass today") : risk ? "Watch" : "Within allowance"} />
          </div>
        }
        className={tone === "bad" ? "border-status-bad/40" : tone === "warn" ? "border-status-warn/40" : undefined}
      >
        <div className="space-y-4">
          <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Fig label="Used so far" value={size(r.usedMib)} sub={r.percent === null ? "not measured yet" : `${Math.round(r.percent)}% of allowance · ${Math.floor(r.hoursElapsed)} h into the day`} />
            <Fig label="Estimated by midnight" value={est !== null ? size(est) : "—"} tone={risk >= 2 ? "warn" : undefined} sub={r.projection ? `${Math.round((est! / r.allowedMib) * 100)}% · ${r.projection.confidence} confidence` : "needs 4 hours of today"} />
            <Fig label="Daily allowance" value={size(r.allowedMib)} sub="approved in OpsX" />
            <Fig label="Splunk licence" value={licenceMib ? size(licenceMib) : "—"} sub={licenceMib ? "pool capacity, read from Splunk" : "not read from Splunk"} muted />
          </dl>
          <Runway used={r.usedMib} estimate={est} allowance={r.allowedMib} licence={licenceMib} format={size} />
          <p className="flex items-start gap-2 text-sm">
            <StatusIcon tone={tone} className="mt-0.5" />
            <span>
              {actionOf(r)}
              {vsMedian !== null && Math.abs(vsMedian) >= 5 ? ` The estimate is ${Math.abs(vsMedian)}% ${vsMedian > 0 ? "above" : "below"} a median day.` : ""}
              {w && w.sourcetypes[0] ? ` The largest part today is ${w.sourcetypes[0].name} (${w.sourcetypes[0].sharePercent}%).` : ""}
            </span>
          </p>
        </div>
      </Section>
      <div className={cn("grid grid-cols-1 gap-5", compact ? "xl:grid-cols-2" : "xl:grid-cols-3")}>
        <Section className={compact ? undefined : "xl:col-span-2"} title="Last 30 days" description={`${overDays} day${overDays === 1 ? "" : "s"} over the allowance`}>
          <DayBars days={r.days.map((d) => ({ day: d.day, value: d.mib }))} limit={r.allowedMib} today={{ used: r.usedMib, estimate: est }} format={size} />
          <div className="mt-2">
            <Legend items={[{ tone: "info", name: "Within allowance" }, { tone: "warn", name: "Over allowance" }, { tone: "info", name: "Today, estimate (light)" }, { tone: "bad", name: "Allowance", kind: "limit" }]} />
          </div>
        </Section>
        {compact ? (
          contributors
        ) : (
          <Section title="Compared with usual">
            <dl className="grid gap-2">
              <Fig label="Estimate vs median day" value={signed(vsMedian)} tone={vsMedian !== null && vsMedian > 10 ? "warn" : undefined} sub={r.normal !== null ? `median ${size(r.normal)}` : `${r.needDays} more days of history needed`} />
              <Fig label="So far vs same time yesterday" value={w ? signed(vsYesterday) : "—"} tone={vsYesterday !== null && vsYesterday > 10 ? "warn" : undefined} sub={w ? `${size(w.todayMib)} vs ${size(w.yesterdayMib)}` : "not read"} />
              <Fig label="Against a normal day" value={SIGNAL[r.signal]} tone={r.signal === "high" || r.signal === "low" ? "warn" : undefined} />
            </dl>
          </Section>
        )}
      </div>
      {!compact && (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
          <Section title="Today, hour by hour" description={`Running total · ${detail.data?.customer.timezone ?? ""}`}>
            {detail.error ? (
              <p className="text-sm text-muted-foreground">Splunk couldn't be read for today's hours, so this chart is unavailable.</p>
            ) : !detail.data ? (
              <LoadingBlock rows={3} />
            ) : w && w.hours.length ? (
              <DayCurve hours={w.hours} allowance={r.allowedMib} estimate={est} hoursElapsed={r.hoursElapsed} />
            ) : (
              <p className="text-sm text-muted-foreground">{why?.whyError ?? "Splunk gave no hourly usage for today."}</p>
            )}
          </Section>
          {contributors}
        </div>
      )}
      {!compact && (
        <Section title="How the estimate is made" description={r.projection ? `${r.projection.confidence[0]!.toUpperCase()}${r.projection.confidence.slice(1)} confidence` : "No estimate yet"}>
          <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
            <li>Today's measured pace over {Math.floor(r.hoursElapsed)} hours, carried to midnight.</li>
            <li>Needs at least 4 hours of today; more hours, more confidence.</li>
            <li>Median day from {r.normal === null ? `history still learning (${r.needDays} more days)` : "earlier finished days"}.</li>
            <li>Passes the allowance: {cross ? `≈ ${cross}` : risk >= 3 ? "already" : "not today"} · last check {r.evaluatedAt ? `${agoText(r.evaluatedAt)}` : "none"}.</li>
          </ul>
          <p className="mt-2 text-sm">{r.explanation}</p>
        </Section>
      )}
    </>
  );
}

function Fig({ label, value, sub, tone, muted }: { label: string; value: string; sub?: string; tone?: Tone; muted?: boolean }) {
  return (
    <div className="rounded-lg border px-3 py-2">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={cn("font-heading text-xl font-medium tabular-nums", tone === "warn" ? "text-status-warn" : tone === "bad" ? "text-status-bad" : muted ? "text-muted-foreground" : "text-foreground")}>{value}</dd>
      {sub && <dd className="text-xs text-muted-foreground">{sub}</dd>}
    </div>
  );
}

// Running total of today's ingestion, hour by hour, with the estimate carried to midnight and the allowance.
function DayCurve({ hours, allowance, estimate, hoursElapsed }: { hours: Array<{ start: string; mib: number }>; allowance: number; estimate: number | null; hoursElapsed: number }) {
  let total = 0;
  const pts = hours.map((h) => {
    total += h.mib;
    return { t: new Date(h.start).getTime() + 3_600_000, v: Math.round(total * 10) / 10 };
  });
  const last = pts[pts.length - 1];
  const midnight = last ? last.t + Math.max(0, 24 - Number(hoursElapsed)) * 3_600_000 : null;
  return (
    <LineChart
      label="Today's ingestion, running total"
      unit="MiB"
      series={[
        { name: "Measured", tone: estimate !== null && estimate > allowance ? "warn" : "info", points: pts },
        ...(estimate !== null && last && midnight ? [{ name: "Estimate to midnight", tone: "info" as const, dashed: true, points: [last, { t: midnight, v: estimate }] }] : []),
      ]}
      limits={[{ value: allowance, label: "Allowance", tone: "bad" }]}
    />
  );
}

const PAGE = 15;
function AllowanceTable({ rows, selected, onSelect }: { rows: Allowance[]; selected: string; onSelect: (id: string) => void }) {
  const [term, setTerm] = useState("");
  const [page, setPage] = useState(0);
  const list = rows.filter((r) => !term.trim() || `${r.customer} ${r.index}`.toLowerCase().includes(term.trim().toLowerCase()));
  const pages = Math.max(1, Math.ceil(list.length / PAGE));
  const at = Math.min(page, pages - 1);
  return (
    <Section title="All allowances" description="Select one to show it above." action={<Input type="search" aria-label="Search customer or index" placeholder="Search customer or index" className="h-8 w-56" value={term} onChange={(e) => { setTerm(e.target.value); setPage(0); }} />} flush>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="pl-5">Customer · index</TableHead>
            <TableHead className="w-56">Today against allowance</TableHead>
            <TableHead className="text-right">Used</TableHead>
            <TableHead className="text-right">End of day estimate</TableHead>
            <TableHead>Against normal</TableHead>
            <TableHead className="pr-5">30 days</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {list.slice(at * PAGE, at * PAGE + PAGE).map((r) => (
            <TableRow key={r.id} className={cn("cursor-pointer", r.id === selected && "bg-accent")} onClick={() => onSelect(r.id)}>
              <TableCell className="pl-5"><button type="button" onClick={() => onSelect(r.id)} className="text-left hover:underline">{r.customer}<span className="text-muted-foreground"> · {r.index}</span></button></TableCell>
              <TableCell>
                {r.usedMib === null ? (
                  <span className="text-xs text-muted-foreground">Not measured today</span>
                ) : (
                  <div className="space-y-1">
                    <Meter percent={r.percent} tone={(r.percent ?? 0) >= 100 ? "bad" : (r.percent ?? 0) >= 80 ? "warn" : "info"} label="Used today" />
                    <span className="text-xs text-muted-foreground">{size(r.usedMib)} of {size(r.allowedMib)}</span>
                  </div>
                )}
              </TableCell>
              <TableCell className="text-right tabular-nums">{r.percent === null ? "—" : `${Math.round(r.percent)}%`}</TableCell>
              <TableCell className="text-right tabular-nums">{r.projection ? `≈ ${size(r.projection.value)}` : <span className="text-xs text-muted-foreground">Too early</span>}</TableCell>
              <TableCell className={cn("text-sm", r.signal === "high" || r.signal === "low" ? "text-status-warn" : "text-muted-foreground")}>{SIGNAL[r.signal]}</TableCell>
              <TableCell className="pr-5"><Spark r={r} /></TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {pages > 1 && (
        <div className="flex items-center justify-end gap-2 px-5 pt-3 text-sm">
          <Button size="sm" variant="outline" disabled={at === 0} onClick={() => setPage(at - 1)}>Previous</Button>
          <span className="text-muted-foreground">Page {at + 1} of {pages}</span>
          <Button size="sm" variant="outline" disabled={at >= pages - 1} onClick={() => setPage(at + 1)}>Next</Button>
        </div>
      )}
    </Section>
  );
}

function CapacityTable({ capacity }: { capacity: Capacity[] }) {
  const read = capacity.filter((k) => k.quotaBytes !== null).length;
  return (
    <Collapsible>
      <Section
        title="Splunk licence capacity"
        description={`${read} of ${capacity.length} read. The licence is the pool Splunk enforces; it is separate from each customer's allowance.`}
        action={<CollapsibleTrigger asChild><Button size="sm" variant="outline">Show</Button></CollapsibleTrigger>}
        flush
      >
        <CollapsibleContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-5">Splunk</TableHead>
                <TableHead>Customer</TableHead>
                <TableHead>Licensed per day</TableHead>
                <TableHead>Used, licence day</TableHead>
                <TableHead className="pr-5">Read</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {capacity.map((k) => (
                <TableRow key={k.id}>
                  <TableCell className="pl-5">{k.name}</TableCell>
                  <TableCell><CustomerName id={k.customerId} name={k.customer} section="telemetry?mode=ingestion" /></TableCell>
                  <TableCell>{k.quotaBytes !== null ? sizeOfBytes(k.quotaBytes) : <span className="text-muted-foreground">Not available</span>}</TableCell>
                  <TableCell>
                    {k.usedBytes !== null ? sizeOfBytes(k.usedBytes) : <span className="text-muted-foreground">Not available</span>}
                    {k.usedBytes !== null && k.quotaBytes ? ` · ${licencePercent(k.usedBytes, k.quotaBytes)}` : ""}
                  </TableCell>
                  <TableCell className="max-w-80 pr-5 text-xs whitespace-normal text-muted-foreground">{k.error ?? (k.observedAt ? `${agoText(k.observedAt)}` : "—")}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {capacity.length === 0 && <p className="px-5 text-sm text-muted-foreground">No Splunk connected.</p>}
        </CollapsibleContent>
      </Section>
    </Collapsible>
  );
}

/** The ingestion tab of Customer 360°: the same analysis, compact, with a picker when the customer has several. */
export function CustomerIngestion({ customerId }: { customerId: string }) {
  const { data, error } = useLoad(() => api.get<Fleet>(`/ingestion/fleet?customerId=${customerId}`), [customerId]);
  const [sel, setSel] = useState<string | null>(null);
  if (error) return <ErrorBlock error={error} what="ingestion" />;
  if (!data) return <LoadingBlock rows={5} />;
  const rows = [...data.allowances].sort((a, b) => riskOf(b) - riskOf(a) || (b.percent ?? -1) - (a.percent ?? -1));
  return (
    // Part 2: the customer's one ingestion workspace. Allowance and today first, then the analysis (contributors,
    // comparisons, unusual days, the month, what to look at), then index allowances. The shared licence stays apart.
    <div className="flex flex-col gap-5">
      <CustomerAllowancePanel customerId={customerId} />
      <IngestionAnalysis customerId={customerId} />
      <IndexAllowances rows={rows} fleet={data} sel={sel} setSel={setSel} compact />
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Capacity warnings: limits being approached before they fail

interface DiskHistory {
  name: string;
  history: { disks: Array<{ time: string; host: string; mount: string; availableMb: number | null }> } | null;
  historyError: string | null;
}
interface Environment {
  id: string;
  name: string;
  days: number | null;
  free: number | null;
  mount: string | null;
  points: number;
  note: string | null;
}
const FLOOR_GB = 5000 / 1024; // Splunk stops indexing near 5 GB free by default.

export function CapacityPage() {
  const { scope } = useScope();
  const { data, error } = useLoad(() => api.get<Fleet>(`/ingestion/fleet${scope ? `?customerId=${scope}` : ""}`), [scope]);
  const [envs, setEnvs] = useState<Environment[] | null>(null);
  const ids = data?.capacity.map((k) => k.id).join() ?? "";
  useEffect(() => {
    if (!data) return;
    let live = true;
    (async () => {
      const out: Environment[] = [];
      // One at a time: each reads 7 days from a Splunk.
      for (const k of data.capacity) {
        try {
          const d = await api.get<DiskHistory>(`/infrastructure/${k.id}?hours=168`);
          const groups = new Map<string, Array<{ t: number; value: number | null }>>();
          for (const p of d.history?.disks ?? []) {
            const key = `${p.host} ${p.mount}`;
            groups.set(key, [...(groups.get(key) ?? []), { t: new Date(p.time).getTime(), value: p.availableMb === null ? null : p.availableMb / 1024 }]);
          }
          if (!groups.size) {
            out.push({ id: k.id, name: k.name, days: null, free: null, mount: null, points: 0, note: d.historyError ?? "No disk history from this Splunk." });
            continue;
          }
          const ranked = [...groups].map(([mount, pts]) => ({ mount, pts, free: pts[pts.length - 1]?.value ?? null, days: daysToFloor(pts, FLOOR_GB) }));
          ranked.sort((a, b) => (a.days ?? 1e9) - (b.days ?? 1e9) || (a.free ?? 1e9) - (b.free ?? 1e9));
          const top = ranked[0]!;
          out.push({ id: k.id, name: k.name, days: top.days, free: top.free, mount: top.mount, points: top.pts.length, note: null });
        } catch (e) {
          out.push({ id: k.id, name: k.name, days: null, free: null, mount: null, points: 0, note: (e as Error).message });
        }
        if (live) setEnvs([...out]);
      }
      if (live) setEnvs(out);
    })();
    return () => {
      live = false;
    };
  }, [ids]); // eslint-disable-line react-hooks/exhaustive-deps
  const passing = (data?.allowances ?? []).filter((r) => r.projection && r.projection.value > r.allowedMib);
  const licence = (data?.capacity ?? []).filter((k) => k.quotaBytes && k.usedBytes !== null && k.usedBytes / k.quotaBytes >= 0.8);
  const diskSoon = (envs ?? []).filter((e) => e.days !== null && e.days < 30).length;
  const warnings = passing.length + licence.length + diskSoon;
  return (
    <IngestionFrame
      title={data ? (warnings ? `${warnings} capacity warning${warnings > 1 ? "s" : ""}` : "No limit is being approached") : "Capacity early warnings"}
      tone={data ? (warnings ? "warn" : "ok") : undefined}
      sub="Limits being approached before they fail. Every estimate needs real history, and each row says when it doesn't have enough."
    >
      <ErrorBlock error={error} what="capacity" />
      {!data && !error && <LoadingBlock rows={6} />}
      {data && (
        <>
          <KpiStrip>
            <Kpi label="Allowances passing today" value={passing.length} tone={passing.length ? "warn" : "ok"} note="at the current pace, needs 4 h of today" />
            <Kpi label="Licences over 80%" value={data.capacity.some((k) => k.quotaBytes !== null) ? licence.length : "—"} tone={licence.length ? "warn" : undefined} note={data.capacity.some((k) => k.quotaBytes !== null) ? "of licensed daily volume" : "licence capacity not readable"} />
            <Kpi label="Disks near Splunk's floor" value={envs ? diskSoon : "—"} tone={diskSoon ? "warn" : undefined} note="under 30 days at the measured trend" />
          </KpiStrip>
          <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
            <Section title="Daily allowance" description="At the current pace. Needs 4 hours of today.">
              {passing.length === 0 ? (
                <p className="flex items-center gap-2 text-sm text-muted-foreground"><StatusIcon tone="ok" /> No allowance is on course to be passed today.</p>
              ) : (
                <ul className="space-y-3">
                  {passing.map((r) => (
                    <li key={r.id} className="text-sm">
                      At the current measured pace, <CustomerName id={r.customerId} name={r.customer} section="telemetry?mode=ingestion" className="font-medium text-foreground hover:underline" /> may exceed today's approved allowance for {r.scope === "customer" ? "all its data" : <span className="font-mono text-xs">{r.index}</span>}.
                      <span className="block text-xs text-muted-foreground">
                        Estimate {size(r.projection!.value)} against {size(r.allowedMib)}, {r.projection!.confidence} confidence, from {Math.floor(r.hoursElapsed)} hours of today. Based on the pace so far, not on history.
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Section>
            <Section title="Splunk licence" description="Warns from 80% of licensed volume.">
              {licence.length === 0 ? (
                <p className="flex items-center gap-2 text-sm text-muted-foreground">
                  <StatusIcon tone={data.capacity.some((k) => k.quotaBytes !== null) ? "ok" : "unk"} />
                  {data.capacity.some((k) => k.quotaBytes !== null) ? "No Splunk is near its licensed volume." : "Licence capacity isn't available from any connected Splunk yet."}
                </p>
              ) : (
                <ul className="space-y-3">
                  {licence.map((k) => (
                    <li key={k.id} className="text-sm">
                      <span className="font-medium text-foreground">{k.name}</span> has used {licencePercent(k.usedBytes!, k.quotaBytes!)} of its licensed daily volume.
                      <span className="block text-xs text-muted-foreground">{sizeOfBytes(k.usedBytes!)} of {sizeOfBytes(k.quotaBytes!)} on Splunk's licence day (the licence server's midnight), read from Splunk's licenser.</span>
                    </li>
                  ))}
                </ul>
              )}
            </Section>
            <Section title="Splunk disk" description="Days until free space reaches Splunk's 5 GB floor. Needs 3 days, 12 points and a clear falling trend.">
              {!envs ? (
                <LoadingBlock rows={2} />
              ) : envs.length === 0 ? (
                <p className="text-sm text-muted-foreground">No Splunk connected.</p>
              ) : (
                <ul className="space-y-3">
                  {envs.map((e) => (
                    <li key={e.id} className="text-sm">
                      <Link to={`/splunk/${e.id}`} className="font-medium text-foreground hover:underline">{e.name}</Link>
                      <span className="block text-xs text-muted-foreground">
                        {e.note ??
                          (e.days !== null
                            ? `At the measured trend, free space on ${e.mount} reaches Splunk's floor in about ${Math.round(e.days)} days (${e.free?.toFixed(1)} GB free now, from ${e.points} points).`
                            : `No warning: free space on ${e.mount} isn't clearly falling (${e.free?.toFixed(1)} GB free, ${e.points} points). Free space alone says nothing about disk performance.`)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Section>
          </div>
        </>
      )}
    </IngestionFrame>
  );
}
