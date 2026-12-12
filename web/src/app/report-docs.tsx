import type { ReactNode } from "react";
import { useRef } from "react";
import { Download, FileText } from "lucide-react";
import { openReport } from "./report/generate";
import { useBlock, useReportFacts, type ReportFacts } from "./report/source";
import { api } from "../api";
import { useLoad } from "../ui";
import { downloadCsv, type Customer } from "../pages/Reports";
import { KpiSummary, type Kpis as KpiData } from "../pages/Kpis";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { ErrorBlock, LoadingBlock } from "./page";
import { StatusBadge, toneText, type Tone } from "./status";

// Report documents in the V3 language: a printable page with its figures first, then its sections, then where the
// numbers come from. Same report APIs (/api/reports/service, /gaps, /operations) and CSV as pages/Reports.tsx, which
// old pages keep. A period without evidence is "not verified", never delivered.

const DEFAULT_FOOTER = 'Every number comes from OpsX check results. Periods without evidence are reported as "not verified", never as delivered.';

export function ReportDoc({ kicker, title, sub, csv, children, footer, facts }: { facts?: ReportFacts; kicker: string; title: string; sub: ReactNode; csv?: () => void; children: ReactNode; footer?: string }) {
  const box = useRef<HTMLElement>(null);
  useReportFacts({ title, kind: kicker, filters: [], summary: null, ...facts });
  return (
    <article ref={box} className="mx-auto w-full max-w-[1040px] space-y-6 rounded-[14px] border bg-card px-6 py-6 md:px-8 md:py-7">
      <header data-no-report className="flex flex-wrap items-start justify-between gap-4 border-b pb-5">
        <div className="min-w-0 space-y-1">
          <p className="text-xs font-medium text-primary">{kicker}</p>
          <h2 className="font-heading text-2xl font-medium text-foreground">{title}</h2>
          <p className="text-sm text-muted-foreground">{sub}</p>
        </div>
        <div className="flex gap-2">
          <Button size="sm" onClick={() => openReport({ root: box.current })}><FileText /> Report</Button>
          {csv && <Button size="sm" variant="outline" onClick={csv}><Download /> CSV</Button>}
        </div>
      </header>
      {children}
      <footer className="border-t pt-4 text-xs text-muted-foreground">{footer ?? DEFAULT_FOOTER}</footer>
    </article>
  );
}

function Figures({ items }: { items: Array<{ label: string; value: ReactNode; note?: string; tone?: Tone }> }) {
  return (
    <dl className={cn("grid overflow-hidden rounded-xl border", items.length >= 5 ? "grid-cols-2 sm:grid-cols-3 xl:grid-cols-5" : items.length === 4 ? "grid-cols-2 xl:grid-cols-4" : "grid-cols-1 sm:grid-cols-3")}>
      {items.map((f) => (
        <div key={f.label} data-r="stat" className="min-w-0 px-4 py-3 shadow-[1px_0_0_var(--border),0_1px_0_var(--border)]">
          <dt data-r="label" className="text-xs text-muted-foreground">{f.label}</dt>
          <dd data-r="value" className={cn("font-heading text-2xl font-medium whitespace-nowrap tabular-nums", f.tone ? toneText(f.tone) : "text-foreground")}>
            {typeof f.value === "number" ? f.value.toLocaleString("en-GB") : f.value}
          </dd>
          {f.note && <dd data-r="note" className="text-xs text-muted-foreground">{f.note}</dd>}
        </div>
      ))}
    </dl>
  );
}

function DocSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2 break-inside-avoid">
      <h3 className="font-heading text-base font-medium text-foreground">{title}</h3>
      {children}
    </section>
  );
}

const th = "py-2 pr-3 text-left text-xs font-medium text-muted-foreground first:pl-0";
const td = "py-2 pr-3 align-top first:pl-0";
const at = (iso: string, timeZone?: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", ...(timeZone ? { timeZone } : {}) });

// --- Monthly service report -------------------------------------------------------------------------------------

interface ServiceReport {
  title: string;
  audience: string;
  period: { from: string; to: string; month: string; timeZone: string };
  kpis: { delivered: number | null; notVerified: number | null; notDelivered: number | null; issues: number; verifiedRecovered: number };
  delivered: string[];
  wrong: Array<{ at: string; text: string; state: string; cause: string | null; id: string }>;
  planned: string[];
  rows: Array<Record<string, unknown>>;
}

export function ServiceDocV3({ customer }: { customer: Customer }) {
  const share = useBlock(() => ({ k: "share", label: "Service delivered over the period", items: [{ name: "Delivered as promised", value: data?.kpis.delivered ?? 0, s: "ok", text: `${data?.kpis.delivered ?? 0}%` }, { name: "Not delivered", value: data?.kpis.notDelivered ?? 0, s: "bad", text: `${data?.kpis.notDelivered ?? 0}%` }, { name: "Not verified (no evidence)", value: data?.kpis.notVerified ?? 0, s: "unk", text: `${data?.kpis.notVerified ?? 0}%` }] }));
  const { data, error } = useLoad(() => api.get<ServiceReport>(`/reports/service?customerId=${customer.id}`), [customer.id]);
  const kpis = useLoad(() => (data ? api.get<{ kpis: KpiData }>(`/kpis?customerId=${customer.id}&month=${data.period.month}`) : Promise.resolve(null)), [customer.id, data?.period.month]);
  if (error) return <ErrorBlock error={error} what="the service report" />;
  if (!data) return <LoadingBlock rows={6} />;
  const k = data.kpis;
  const d = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: data.period.timeZone });
  const facts = { customerId: customer.id, customer: customer.name, timeZone: data.period.timeZone, period: `${d(data.period.from)} to ${d(data.period.to)}` };
  const parts = [
    { name: "Delivered as promised", value: k.delivered ?? 0, cls: "bg-status-ok" },
    { name: "Not delivered", value: k.notDelivered ?? 0, cls: "bg-status-bad" },
    { name: "Not verified (no evidence)", value: k.notVerified ?? 0, cls: "bg-status-unknown/60" },
  ];
  return (
    <ReportDoc kicker="Service report" title={data.title} sub={`${d(data.period.from)} to ${d(data.period.to)} · ${data.period.timeZone}`} csv={() => downloadCsv(`${customer.name}-service-${data.period.month}.csv`, data.rows)} facts={facts}>
      <Figures
        items={[
          { label: "Delivered as promised", value: k.delivered === null ? "—" : `${k.delivered}%`, tone: k.delivered === null ? undefined : k.delivered >= 99 ? "ok" : k.delivered >= 95 ? "warn" : "bad" },
          { label: "Not verified", value: k.notVerified === null ? "—" : `${k.notVerified}%`, note: "no evidence: not counted as delivered" },
          { label: "Problems verified recovered", value: `${k.verifiedRecovered.toLocaleString("en-GB")} of ${k.issues.toLocaleString("en-GB")}` },
        ]}
      />
      {k.delivered !== null && (
        <div ref={share} className="space-y-1.5">
          <div role="img" aria-label={parts.map((p) => `${p.value}% ${p.name}`).join(", ")} className="flex h-2.5 overflow-hidden rounded-full bg-muted">
            {parts.map((p) => (p.value > 0 ? <span key={p.name} className={p.cls} style={{ width: `${p.value}%` }} /> : null))}
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
            {parts.map((p) => (
              <span key={p.name} className="inline-flex items-center gap-1.5"><span aria-hidden className={cn("size-2 rounded-full", p.cls)} />{p.name} · {p.value}%</span>
            ))}
          </div>
        </div>
      )}
      <DocSection title="KPIs">
        {kpis.data ? <div className="legacy"><KpiSummary k={kpis.data.kpis} /></div> : <p className="text-sm text-muted-foreground">{kpis.error ? "KPIs couldn't be loaded." : "Loading KPIs…"}</p>}
      </DocSection>
      <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
        <DocSection title="What we delivered">
          {data.delivered.length ? <ul className="list-disc space-y-1 pl-5 text-sm">{data.delivered.map((x) => <li key={x}>{x}</li>)}</ul> : <p className="text-sm text-muted-foreground">No approved expectations in this period.</p>}
        </DocSection>
        <DocSection title="Planned work">
          {data.planned.length ? <ul className="list-disc space-y-1 pl-5 text-sm">{data.planned.map((x) => <li key={x}>{x}</li>)}</ul> : <p className="text-sm text-muted-foreground">None.</p>}
        </DocSection>
      </div>
      <DocSection title="What went wrong">
        {data.wrong.length ? (
          <ul className="divide-y rounded-lg border">
            {data.wrong.map((w) => (
              <li key={w.id} className="grid grid-cols-1 gap-1 px-3 py-2 text-sm sm:grid-cols-[8rem_minmax(0,1fr)_auto] sm:gap-3">
                <span className="text-muted-foreground tabular-nums">{at(w.at, data.period.timeZone)}</span>
                <span>
                  {w.text}
                  {w.cause && <span className="block text-xs text-muted-foreground">Cause: {w.cause}</span>}
                </span>
                <span className="text-xs text-muted-foreground">{w.state}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">Nothing in this period.</p>
        )}
      </DocSection>
    </ReportDoc>
  );
}

// --- Reporting gaps ---------------------------------------------------------------------------------------------

interface GapReport {
  title: string;
  timeZone: string;
  days: number;
  sources: number;
  minutes: number;
  open: number;
  verified: number;
  unknown: number;
  rows: Array<{ kind: string; subject: string; condition: string; evidence: string; started_at: string; ended_at: string | null; minutes: number; verified: boolean; cause_side: string | null; cause_note: string | null }>;
}
const GANTT_CAP = 14;

/** One row per source across the period, each gap drawn where it happened. Open gaps run to now. */
function GapTimeline({ rows, days, timeZone }: { rows: GapReport["rows"]; days: number; timeZone: string }) {
  const end = Date.now();
  const start = end - days * 86_400_000;
  const bySource = new Map<string, GapReport["rows"]>();
  for (const r of rows) bySource.set(r.subject, [...(bySource.get(r.subject) ?? []), r]);
  const sources = [...bySource.entries()].map(([s, list]) => ({ s, list, total: list.reduce((m, r) => m + r.minutes, 0) })).sort((a, b) => b.total - a.total);
  const pct = (t: number) => Math.min(100, Math.max(0, ((t - start) / (end - start)) * 100));
  const n = days === 7 ? 8 : 5;
  const ticks = Array.from({ length: n }, (_, i) => start + ((end - start) * i) / (n - 1));
  // On paper: one lane per source, one cell per hour (6 hours over 30 days), the worst gap that touches it.
  const block = useBlock(() => {
    const step = (days === 7 ? 1 : 6) * 3_600_000;
    const times = Array.from({ length: Math.round((end - start) / step) }, (_, i) => start + i * step);
    const tone = (r: GapReport["rows"][number]) => (!r.ended_at ? "bad" : r.evidence === "integration_failed" ? "unk" : "warn") as Tone;
    const rank: Partial<Record<Tone, number>> = { bad: 3, warn: 2, unk: 1 };
    return {
      k: "lanes",
      label: `When each source stopped (one cell is ${days === 7 ? "an hour" : "6 hours"}${sources.length > 40 ? `, the 40 longest of ${sources.length}` : ""})`,
      times: times.map((t) => new Date(t).toISOString()),
      rows: sources.slice(0, 40).map(({ s, list }) => ({
        label: s.replace("|", " · "),
        cells: times.map((t) => list.filter((r) => new Date(r.started_at).getTime() < t + step && (r.ended_at ? new Date(r.ended_at).getTime() : end) > t).map(tone).sort((a, b) => rank[b]! - rank[a]!)[0] ?? null),
      })),
      na: "No gap recorded",
      legend: [{ name: "Gap, ended", s: "warn" }, { name: "Still open", s: "bad" }, { name: "OpsX couldn't read (unknown, not a source failure)", s: "unk" }],
    };
  });
  return (
    <div ref={block} className="space-y-2">
      <div className="space-y-1.5">
        {sources.slice(0, GANTT_CAP).map(({ s, list, total }) => (
          <div key={s} className="grid grid-cols-1 items-center gap-1 sm:grid-cols-[minmax(0,16rem)_minmax(0,1fr)_4.5rem] sm:gap-3">
            {/* The source first (the index is usually the same for every row); the full name on hover. */}
            <span className="min-w-0 truncate text-xs" title={s.replace("|", " · ")}>
              <span className="font-mono text-foreground">{s.split("|")[1] ?? s}</span>
              {s.includes("|") && <span className="text-muted-foreground"> · {s.split("|")[0]}</span>}
            </span>
            <div className="relative h-4 rounded-sm bg-muted/60">
              {list.map((r) => {
                const a = pct(new Date(r.started_at).getTime());
                const b = pct(r.ended_at ? new Date(r.ended_at).getTime() : end);
                return (
                  <span
                    key={r.started_at}
                    title={`${at(r.started_at, timeZone)} to ${r.ended_at ? at(r.ended_at, timeZone) : "now"} · ${r.minutes} min${r.verified ? " · recovery verified" : r.ended_at ? "" : " · still open"}`}
                    className={cn("absolute inset-y-0 min-w-[3px] rounded-sm", !r.ended_at ? "bg-status-bad" : r.evidence === "integration_failed" ? "bg-status-unknown" : "bg-status-warn")}
                    style={{ left: `${a}%`, width: `${Math.max(0.4, b - a)}%` }}
                  />
                );
              })}
            </div>
            <span className="text-right text-xs text-muted-foreground tabular-nums">{total} min</span>
          </div>
        ))}
      </div>
      <div className="grid grid-cols-1 gap-1 sm:grid-cols-[minmax(0,16rem)_minmax(0,1fr)_4.5rem] sm:gap-3">
        <span />
        <div className="flex justify-between text-[11px] text-muted-foreground tabular-nums">
          {/* Every other date only on a wide screen, so the axis never runs together. */}
          {ticks.map((t, i) => (
            <span key={t} className={cn(i % 2 === 1 && i !== ticks.length - 1 && "hidden xl:inline")}>
              {new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone })}
            </span>
          ))}
        </div>
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1.5"><span aria-hidden className="h-2 w-3 rounded-sm bg-status-warn" />Gap, ended</span>
        <span className="inline-flex items-center gap-1.5"><span aria-hidden className="h-2 w-3 rounded-sm bg-status-bad" />Still open</span>
        <span className="inline-flex items-center gap-1.5"><span aria-hidden className="h-2 w-3 rounded-sm bg-status-unknown" />OpsX couldn't read (unknown, not a source failure)</span>
      </div>
      {sources.length > GANTT_CAP && <p className="text-xs text-muted-foreground">{sources.length - GANTT_CAP} more sources in the table below.</p>}
    </div>
  );
}

export function GapDocV3({ customer, period }: { customer: Customer; period: number }) {
  const { data, error } = useLoad(() => api.get<GapReport>(`/reports/gaps?customerId=${customer.id}&days=${period}`), [customer.id, period]);
  if (error) return <ErrorBlock error={error} what="the gap report" />;
  if (!data) return <LoadingBlock rows={6} />;
  return (
    <ReportDoc kicker="Reporting gaps" title={data.title} sub={`Last ${period} days · times in ${data.timeZone} · from OpsX records`} csv={() => downloadCsv(`${customer.name}-gaps-${period}d.csv`, data.rows)} facts={{ customerId: customer.id, customer: customer.name, timeZone: data.timeZone, period: `Last ${period} days, to ${at(new Date().toISOString(), data.timeZone)}` }}>
      <Figures
        items={[
          { label: "Sources with a gap", value: data.sources, tone: data.sources ? "warn" : "ok" },
          { label: "Total gap", value: `${data.minutes.toLocaleString("en-GB")} min` },
          { label: "Still open", value: data.open, tone: data.open ? "bad" : undefined },
          { label: "Recovery verified", value: data.verified },
          { label: "OpsX couldn't read", value: data.unknown, note: "unknown, not a source failure" },
        ]}
      />
      {data.rows.length === 0 ? (
        <p className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">No gap recorded in this period.</p>
      ) : (
        <>
          <DocSection title="When each source stopped">
            <GapTimeline rows={data.rows} days={period} timeZone={data.timeZone} />
          </DocSection>
          <DocSection title="Every gap">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[680px] text-sm">
                <thead className="border-b">
                  <tr><th className={th}>Source</th><th className={th}>From</th><th className={th}>To</th><th className={cn(th, "text-right")}>Minutes</th><th className={th}>Confirmed cause</th><th className={th}>Recovery</th></tr>
                </thead>
                <tbody className="divide-y">
                  {data.rows.map((r) => (
                    <tr key={`${r.subject}${r.started_at}`}>
                      <td className={cn(td, "max-w-64 font-mono text-xs break-all")}>{r.subject.replace("|", " · ")}</td>
                      <td className={cn(td, "tabular-nums")}>{at(r.started_at, data.timeZone)}</td>
                      <td className={cn(td, "tabular-nums")}>{r.ended_at ? at(r.ended_at, data.timeZone) : <span className="text-status-bad">Ongoing</span>}</td>
                      <td className={cn(td, "text-right tabular-nums")}>{r.minutes}</td>
                      <td className={td}>{r.cause_note ?? r.cause_side ?? <span className="text-muted-foreground">Not confirmed</span>}</td>
                      <td className={td}><StatusBadge tone={r.verified ? "ok" : r.ended_at ? "unk" : "bad"} label={r.verified ? "Verified" : r.ended_at ? "Closed" : "Open"} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </DocSection>
        </>
      )}
    </ReportDoc>
  );
}

// --- Operational health -----------------------------------------------------------------------------------------

interface OpsReport {
  title: string;
  days: number;
  problems: number;
  unknown: number;
  verified: number;
  open: number;
  rows: Array<{ title: string; condition: string; evidence: string; opened_at: string; closed_at: string | null; minutes: number; verified: boolean }>;
}

export function OperationsDocV3({ customer, period }: { customer: Customer; period: number }) {
  const { data, error } = useLoad(() => api.get<OpsReport>(`/reports/operations?customerId=${customer.id}&days=${period}`), [customer.id, period]);
  if (error) return <ErrorBlock error={error} what="the operational health report" />;
  if (!data) return <LoadingBlock rows={6} />;
  return (
    <ReportDoc kicker="Operational health" title={data.title} sub={`Last ${period} days · Splunk and infrastructure problems, from OpsX records`} csv={() => downloadCsv(`${customer.name}-operations.csv`, data.rows)} facts={{ customerId: customer.id, customer: customer.name, period: `Last ${period} days, to ${at(new Date().toISOString())}` }}>
      <Figures
        items={[
          { label: "Problems", value: data.problems, tone: data.problems ? "warn" : "ok" },
          { label: "Still open", value: data.open, tone: data.open ? "bad" : undefined },
          { label: "Recovery verified", value: data.verified },
          { label: "OpsX couldn't read", value: data.unknown, note: "unknown, not an outage" },
        ]}
      />
      {data.rows.length === 0 ? (
        <p className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">Nothing recorded in this period.</p>
      ) : (
        <DocSection title="Every problem">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[620px] text-sm">
              <thead className="border-b">
                <tr><th className={th}>Problem</th><th className={th}>Condition</th><th className={th}>Opened</th><th className={cn(th, "text-right")}>Minutes</th><th className={th}>Recovery</th></tr>
              </thead>
              <tbody className="divide-y">
                {data.rows.map((r) => (
                  <tr key={r.title + r.opened_at}>
                    <td className={td}>{r.title}</td>
                    <td className={td}><StatusBadge condition={r.condition} /></td>
                    <td className={cn(td, "tabular-nums")}>{at(r.opened_at)}</td>
                    <td className={cn(td, "text-right tabular-nums")}>{r.minutes}</td>
                    <td className={td}><StatusBadge tone={r.verified ? "ok" : r.closed_at ? "unk" : "bad"} label={r.verified ? "Verified" : r.closed_at ? "Closed" : "Open"} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </DocSection>
      )}
    </ReportDoc>
  );
}
