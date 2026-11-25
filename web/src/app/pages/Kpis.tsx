import { useState, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
import { ChevronRight } from "lucide-react";
import { api, when } from "../../api";
import { usePortfolio } from "../../portfolio";
import { useScope } from "../../scope";
import { useLoad } from "../../ui";
import { dur, type Kpis as KpiData } from "../../pages/Kpis";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { BandBars } from "../charts";
import { ErrorBlock, Kpi, LinkTabs, LoadingBlock, PageHeader, Section, SegmentBar, V3Page } from "../page";
import type { Tone } from "../status";

// Reports & Evidence · KPIs (V3). "How fast do we detect, take and fix problems, and how much visibility did customers
// lose?" GET /api/kpis?customerId=&month=YYYY-MM. OpsX's own records only, no estimates; a finished month is a frozen
// snapshot. Months are UTC. A month without data is a gap, never zero.

const TABS = [
  { label: "Reports", to: "/reports" },
  { label: "KPIs", to: "/reports/kpis" },
];

export function ReportsFrame({ title, tone, sub, actions, children }: { title: ReactNode; tone?: Tone; sub?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  const { pathname } = useLocation();
  return (
    <V3Page>
      <PageHeader eyebrow="Reports & Evidence" title={title} tone={tone} sub={sub} actions={actions} />
      <LinkTabs label="Reports views" tabs={TABS.map((t) => ({ ...t, active: pathname === t.to || (t.to === "/reports/kpis" && pathname === "/kpis") }))} />
      {children}
    </V3Page>
  );
}

interface Data {
  month: string;
  snapshotAt: string | null;
  kpis: KpiData;
  causes?: { verified: number; with_cause: number; customer: number; ours: number; undetermined: number; repeats: number; repeats_ours: number; repeats_customer: number } | null;
  trend: Array<{ month: string; mttd: number | null; mttr: number | null; visibility: number | null; blind: number }>;
}
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "—");
const monthLabel = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });

function Worst({ list }: { list: Array<{ subject: string; minutes: number; missing?: number }> }) {
  return (
    <ul className="divide-y rounded-lg border text-sm">
      {list.map((w) => (
        <li key={w.subject} className="flex justify-between gap-3 px-3 py-1.5">
          <span className="truncate font-mono text-xs" title={w.subject}>{w.subject}</span>
          <span className="shrink-0 tabular-nums">
            {dur(w.minutes)}
            {w.missing !== undefined && w.missing > 0 && <span className="text-status-bad"> · {dur(w.missing)} lost</span>}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function KpisPage() {
  const { scope } = useScope();
  const name = (usePortfolio().rows ?? []).find((c) => c.id === scope)?.name;
  const thisMonth = new Date().toISOString().slice(0, 7);
  const [month, setMonth] = useState(thisMonth);
  const { data, error } = useLoad(() => api.get<Data>(`/kpis?month=${month}${scope ? `&customerId=${scope}` : ""}`), [month, scope]);
  const k = data?.kpis;
  return (
    <ReportsFrame
      title="KPIs"
      sub={`How fast we detect, take and fix problems, and how much visibility was lost: ${name ?? "all customers"}. Measured from OpsX's own records, no estimates.`}
      actions={
        <label className="flex items-center gap-2 text-sm">
          <span className="text-muted-foreground">Month (UTC)</span>
          <Input type="month" value={month} max={thisMonth} onChange={(e) => e.target.value && setMonth(e.target.value)} className="h-9 w-40" />
        </label>
      }
    >
      <ErrorBlock error={error} what="the KPIs" />
      {!data && !error && <LoadingBlock rows={6} />}
      {k && data && (
        <>
          <p className="text-sm text-muted-foreground">
            {data.snapshotAt ? `${monthLabel(data.month)} · frozen snapshot taken ${when(data.snapshotAt)}` : k.period.complete ? `${monthLabel(data.month)} · finished, snapshot not taken yet (computed now)` : `${monthLabel(data.month)} so far · live`}
          </p>
          <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
            <Kpi label="Time to detect (MTTD)" value={dur(k.mttd.avg)} tone={k.mttd.count ? (k.mttd.met === k.mttd.count ? "ok" : "warn") : "unk"} note={k.mttd.count ? `${pct(k.mttd.met, k.mttd.count)} within target · ${k.mttd.count} alarm(s)` : "no reporting alarm"} />
            <Kpi
              label="Time to acknowledge (MTTA)"
              value={dur(k.mtta.avg)}
              tone={k.mtta.count ? (k.mtta.met === k.mtta.count ? "ok" : "warn") : "unk"}
              note={k.mtta.count || k.mtta.notAcknowledged ? `${pct(k.mtta.met, k.mtta.count)} within target${k.mtta.notAcknowledged ? ` · ${k.mtta.notAcknowledged} never acknowledged` : ""}` : "no situation"}
            />
            <Kpi label="Time to recover (MTTR)" value={dur(k.mttr.avg)} tone={k.mttr.count ? undefined : "unk"} note={k.mttr.count ? `${k.mttr.count} verified recover${k.mttr.count > 1 ? "ies" : "y"} · 90% within ${dur(k.mttr.p90)}` : "no verified recovery"} />
            <Kpi
              label="Visibility"
              value={k.visibility.percent === null ? "—" : `${k.visibility.percent}%`}
              tone={k.visibility.percent === null ? "unk" : k.visibility.percent >= 99.9 ? "ok" : k.visibility.percent >= 99 ? "warn" : "bad"}
              note={k.blind.missingMinutes === undefined ? `${dur(k.blind.sourceMinutes)} of source time blind` : `${dur(k.blind.sourceMinutes)} blind · ${dur(k.blind.missingMinutes)} lost · ${dur(k.blind.delayedMinutes ?? 0)} late`}
            />
          </div>
          <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
            <div className="flex min-w-0 flex-col gap-5 xl:col-span-2">
              <Section title="Trend · last 6 months" description="Average time to detect per month. A month without reporting alarms is a gap, not zero. Hover for MTTR, visibility and blind time.">
                <BandBars
                  label="Average time to detect per month"
                  height={130}
                  points={data.trend.map((t) => ({
                    key: t.month,
                    value: t.mttd,
                    tone: "info" as Tone,
                    tip: `${monthLabel(t.month)}: MTTD ${dur(t.mttd)} · MTTR ${dur(t.mttr)} · visibility ${t.visibility ?? "—"}% · blind ${dur(t.blind)}`,
                  }))}
                  axis={[monthLabel(data.trend[0]?.month ?? month), monthLabel(data.trend.at(-1)?.month ?? month)]}
                />
              </Section>
              <Section title="Blind time" description="Counted once per monitored source (a host; an index only where no host check covers it), overlapping alarms merged.">
                <div className="space-y-3">
                  {k.blind.missingMinutes !== undefined && k.blind.sourceMinutes > 0 && (
                    <SegmentBar
                      label="Blind time"
                      parts={[
                        { value: Math.round(k.blind.missingMinutes), tone: "bad", name: "min lost (no data even now)" },
                        { value: Math.round(k.blind.delayedMinutes ?? 0), tone: "warn", name: "min arrived late" },
                        { value: Math.round(k.blind.uncheckedMinutes ?? 0), tone: "unk", name: "min not re-checked yet" },
                      ]}
                    />
                  )}
                  {k.blind.worst.length === 0 ? <p className="text-sm text-muted-foreground">No source lost data this month.</p> : <Worst list={k.blind.worst} />}
                </div>
              </Section>
              {k.partial && (
                <Section title="Partial security visibility" description="A host still reporting while an approved log type was missing · once per host, never in a minute already counted as blind.">
                  {k.partial.hostMinutes === 0 ? (
                    <p className="text-sm text-muted-foreground">No host lost an expected log type this month.</p>
                  ) : (
                    <div className="space-y-3">
                      <SegmentBar
                        label="Partial visibility"
                        parts={[
                          { value: Math.round(k.partial.missingMinutes), tone: "bad", name: "min lost" },
                          { value: Math.round(k.partial.delayedMinutes), tone: "warn", name: "min late" },
                          { value: Math.round(k.partial.uncheckedMinutes), tone: "unk", name: "min not re-checked" },
                        ]}
                      />
                      <Worst list={k.partial.worst} />
                    </div>
                  )}
                </Section>
              )}
            </div>
            <div className="flex min-w-0 flex-col gap-5">
              <Section title="Time to detect by level" description="Target: the level's limit plus one check.">
                {Object.keys(k.mttd.byLevel).length === 0 ? (
                  <p className="text-sm text-muted-foreground">No reporting alarm with a known start.</p>
                ) : (
                  <ul className="space-y-1.5 text-sm">
                    {Object.entries(k.mttd.byLevel).map(([level, s]) => (
                      <li key={level} className="flex justify-between gap-3">
                        <span className="capitalize">{level}</span>
                        <span className="tabular-nums text-muted-foreground">{dur(s.avg)} avg · {dur(s.p90)} p90 · {s.count}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </Section>
              {data.causes && (
                <Section title="Confirmed causes" description="Situations verified recovered this month. A recorded cause is what the next engineer sees as Seen before.">
                  <dl className="grid grid-cols-2 gap-3 text-sm">
                    <div><dt className="text-xs text-muted-foreground">Cause recorded</dt><dd className="font-heading text-lg">{data.causes.with_cause} of {data.causes.verified}</dd></div>
                    <div><dt className="text-xs text-muted-foreground">Our side</dt><dd className="font-heading text-lg">{data.causes.ours}</dd></div>
                    <div><dt className="text-xs text-muted-foreground">Customer side</dt><dd className="font-heading text-lg">{data.causes.customer}</dd></div>
                    <div><dt className="text-xs text-muted-foreground">Came back</dt><dd className="font-heading text-lg">{data.causes.repeats}</dd><dd className="text-xs text-muted-foreground">{data.causes.repeats_ours} ours · {data.causes.repeats_customer} customer's</dd></div>
                  </dl>
                </Section>
              )}
              <Section title="How situations ended" description="Opened this month.">
                <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1.5 text-sm">
                  <dt>Verified recovery (3 healthy checks)</dt><dd className="font-medium tabular-nums">{k.closings.verified}</dd>
                  <dt>Closed, not verified</dt><dd className="font-medium tabular-nums">{k.closings.notVerified}</dd>
                  <dt>Still open</dt><dd className="font-medium tabular-nums">{k.closings.stillOpen}</dd>
                </dl>
              </Section>
            </div>
          </div>
          <Collapsible>
            <CollapsibleTrigger className="group/f flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
              <ChevronRight className="size-4 transition-transform duration-(--dur-2) group-data-[state=open]/f:rotate-90" /> How each KPI is calculated
            </CollapsibleTrigger>
            <CollapsibleContent>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-muted-foreground">
                <li><strong className="text-foreground">Time to detect:</strong> alarm opened minus the source's last event. Only alarms with a recorded last event count (alarms opened since 3 Nov 2026).</li>
                <li><strong className="text-foreground">Time to acknowledge:</strong> acknowledged minus opened; target 15 min for Critical/High sources and Splunk/access problems, 1 h otherwise. Unacknowledged ones are left out.</li>
                <li><strong className="text-foreground">Time to recover:</strong> verified close minus opened. Open problems are left out, so a month with long open problems can look better than it was.</li>
                <li><strong className="text-foreground">Visibility:</strong> 1 − blind source-minutes ÷ watched source-minutes, each source counted once; Not watched sources excluded.</li>
                <li><strong className="text-foreground">Lost or late:</strong> after a recovery OpsX searches Splunk again for the blind period: data that came later was late (detections were blind at the time), data that never came was lost.</li>
                <li>Results depend on what is monitored: a source with no approved check adds nothing to these numbers.</li>
              </ul>
            </CollapsibleContent>
          </Collapsible>
        </>
      )}
    </ReportsFrame>
  );
}
