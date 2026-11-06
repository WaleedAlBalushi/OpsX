import { useState } from "react";
import { api, when } from "../api";
import { ErrorNote, Loading, PageHead, useLoad } from "../ui";
import { useScope } from "../scope";
import { usePortfolio } from "../portfolio";
import { REPORT_TABS } from "./Reports";
import {
  Bars,
  Distribution,
  FactStrip,
  KpiCard,
  Section,
  Topbar,
} from "../kit";

// Reports · KPIs. Primary question: "How fast do we detect, take and fix problems, and how much visibility
// did customers lose?" Owner API: GET /api/kpis?customerId=&month=YYYY-MM. OpsX's own records only; a finished
// month is a frozen snapshot. Months are UTC.

interface Stat {
  count: number;
  avg: number | null;
  p90: number | null;
}
export interface Kpis {
  period: { from: string; to: string; complete: boolean };
  mttd: Stat & { met: number; byLevel: Record<string, Stat> };
  mtta: Stat & { met: number; notAcknowledged: number };
  mttr: Stat;
  blind: {
    sourceMinutes: number;
    missingMinutes?: number;
    delayedMinutes?: number;
    uncheckedMinutes?: number;
    sources?: number;
    worst: Array<{ subject: string; minutes: number; missing?: number }>;
  };
  // Hosts still reporting while an approved log type was missing; apart from blind time (snapshots before
  // 2026-11-04 do not have it).
  partial?: {
    hostMinutes: number;
    missingMinutes: number;
    delayedMinutes: number;
    uncheckedMinutes: number;
    hosts: number;
    worst: Array<{ subject: string; minutes: number; missing: number }>;
  };
  visibility: { percent: number | null; watchedSourceMinutes: number };
  closings: {
    opened: number;
    verified: number;
    notVerified: number;
    stillOpen: number;
  };
}
interface Data {
  month: string;
  snapshotAt: string | null;
  kpis: Kpis;
  // R3: situations verified recovered this month, by whose side the confirmed cause was, and repeats.
  causes?: {
    verified: number;
    with_cause: number;
    customer: number;
    ours: number;
    undetermined: number;
    repeats: number;
    repeats_ours: number;
    repeats_customer: number;
  } | null;
  trend: Array<{
    month: string;
    mttd: number | null;
    mttr: number | null;
    visibility: number | null;
    blind: number;
  }>;
}

export const dur = (min: number | null) =>
  min === null
    ? "—"
    : min < 90
      ? `${Math.round(min)} min`
      : min < 2880
        ? `${Math.round(min / 6) / 10} h`
        : `${Math.round(min / 144) / 10} d`;
const pct = (a: number, b: number) =>
  b ? `${Math.round((a / b) * 100)}%` : "—";
const monthLabel = (m: string) =>
  new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-GB", {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });

// The KPI lines a monthly report shows (also used by the service report).
export function KpiSummary({ k }: { k: Kpis }) {
  return (
    <div className="grid-kpi">
      <KpiCard
        label="Time to detect (MTTD)"
        value={dur(k.mttd.avg)}
        tone={
          k.mttd.count ? (k.mttd.met === k.mttd.count ? "ok" : "warn") : "muted"
        }
        note={
          k.mttd.count
            ? `${pct(k.mttd.met, k.mttd.count)} within target · ${k.mttd.count} alarm(s)`
            : "no reporting alarm"
        }
      />
      <KpiCard
        label="Time to acknowledge (MTTA)"
        value={dur(k.mtta.avg)}
        tone={
          k.mtta.count ? (k.mtta.met === k.mtta.count ? "ok" : "warn") : "muted"
        }
        note={
          k.mtta.count || k.mtta.notAcknowledged
            ? `${pct(k.mtta.met, k.mtta.count)} within target${k.mtta.notAcknowledged ? ` · ${k.mtta.notAcknowledged} never acknowledged` : ""}`
            : "no situation"
        }
      />
      <KpiCard
        label="Time to recover (MTTR)"
        value={dur(k.mttr.avg)}
        tone={k.mttr.count ? "fg" : "muted"}
        note={
          k.mttr.count
            ? `${k.mttr.count} verified recover${k.mttr.count > 1 ? "ies" : "y"} · 90% within ${dur(k.mttr.p90)}`
            : "no verified recovery"
        }
      />
      <KpiCard
        label="Visibility"
        value={k.visibility.percent === null ? "—" : `${k.visibility.percent}%`}
        tone={
          k.visibility.percent === null
            ? "muted"
            : k.visibility.percent >= 99.9
              ? "ok"
              : k.visibility.percent >= 99
                ? "warn"
                : "bad"
        }
        note={
          k.blind.missingMinutes === undefined
            ? `${dur(k.blind.sourceMinutes)} of source time blind`
            : `${dur(k.blind.sourceMinutes)} blind · ${dur(k.blind.missingMinutes)} lost · ${dur(k.blind.delayedMinutes ?? 0)} arrived late`
        }
      />
    </div>
  );
}

export function Kpis() {
  const { scope } = useScope();
  const name = (usePortfolio().rows ?? []).find((c) => c.id === scope)?.name;
  const thisMonth = new Date().toISOString().slice(0, 7);
  const [month, setMonth] = useState(thisMonth);
  const { data, error } = useLoad(
    () =>
      api.get<Data>(
        `/kpis?month=${month}${scope ? `&customerId=${scope}` : ""}`,
      ),
    [month, scope],
  );
  const k = data?.kpis;
  return (
    <>
      <Topbar crumbs={["Reports", "KPIs"]} tabs={REPORT_TABS} />
      <Section
        title="How each KPI is calculated"
        sub="From OpsX's own records. Nothing here needs configuring."
      >
        <details className="small">
          <summary>Formulas and limits</summary>
          <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
            <li>
              <strong>Time to detect:</strong> alarm opened minus the source's
              last event. Only alarms with a recorded last event count.
            </li>
            <li>
              <strong>Time to acknowledge:</strong> acknowledged minus opened.
              Unacknowledged alarms are left out.
            </li>
            <li>
              <strong>Time to recover:</strong> verified close minus opened.
              Open problems are left out, so a month with long open problems can
              look better than it was.
            </li>
            <li>
              <strong>Blind time:</strong> minutes a source was fully silent,
              counted once per source.
            </li>
            <li>
              <strong>Partial visibility:</strong> minutes a host lost a log
              type, never counted in a minute it was already fully blind.
            </li>
            <li>
              Results depend on what is monitored: a source with no approved
              check adds nothing to these numbers.
            </li>
          </ul>
        </details>
      </Section>
      <PageHead
        title="KPIs"
        sub={`How fast we detect, take and fix problems — ${name ?? "all customers"}. Measured from OpsX's own records, no estimates.`}
        actions={
          <label className="field" style={{ minWidth: 160 }}>
            Month (UTC)
            <input
              type="month"
              value={month}
              max={thisMonth}
              onChange={(e) => e.target.value && setMonth(e.target.value)}
            />
          </label>
        }
      />
      <ErrorNote error={error} />
      {!data && !error && <Loading />}
      {k && data && (
        <>
          <p className="muted small">
            {data.snapshotAt
              ? `${monthLabel(data.month)} · frozen snapshot taken ${when(data.snapshotAt)}`
              : k.period.complete
                ? `${monthLabel(data.month)} · finished, snapshot not taken yet (computed now)`
                : `${monthLabel(data.month)} so far · live`}
          </p>
          <KpiSummary k={k} />
          <div className="split">
            <div className="main-col stack">
              <Section
                title="Trend · last 6 months"
                sub="Average time to detect per month (minutes). A month without reporting alarms is a gap, not zero."
              >
                <Bars
                  points={data.trend.map((t) => ({
                    label: monthLabel(t.month),
                    value: t.mttd,
                    tip: `MTTR ${dur(t.mttr)} · visibility ${t.visibility ?? "—"}% · blind ${dur(t.blind)}`,
                  }))}
                  unit="min"
                  height={140}
                  ariaLabel="Average time to detect per month"
                  axis={[
                    monthLabel(data.trend[0].month),
                    monthLabel(data.trend.at(-1)!.month),
                  ]}
                />
              </Section>
              <Section
                title="Blind time"
                sub="Counted once per monitored source (a host; an index only where no host check covers it), overlapping alarms merged"
              >
                {k.blind.missingMinutes !== undefined &&
                  k.blind.sourceMinutes > 0 && (
                    <Distribution
                      parts={[
                        {
                          label: "Lost (no data even now)",
                          n: k.blind.missingMinutes,
                          tone: "bad",
                        },
                        {
                          label: "Arrived late",
                          n: k.blind.delayedMinutes ?? 0,
                          tone: "warn",
                        },
                        {
                          label: "Not re-checked yet",
                          n: k.blind.uncheckedMinutes ?? 0,
                          tone: "muted",
                        },
                      ]}
                    />
                  )}
                {k.blind.worst.length === 0 ? (
                  <p className="muted small">No source lost data this month.</p>
                ) : (
                  k.blind.worst.map((w) => (
                    <div
                      key={w.subject}
                      className="row small"
                      style={{ justifyContent: "space-between", gap: 8 }}
                    >
                      <span className="mono">{w.subject}</span>
                      <span>
                        {dur(w.minutes)}
                        {w.missing !== undefined && w.missing > 0 && (
                          <span className="tone-bad">
                            {" "}
                            · {dur(w.missing)} lost
                          </span>
                        )}
                      </span>
                    </div>
                  ))
                )}
              </Section>
              {k.partial && (
                <Section
                  title="Partial security visibility"
                  sub="Host still reporting while an approved log type (traffic, threat …) was missing · once per host, never in a minute already counted as blind"
                >
                  {k.partial.hostMinutes === 0 ? (
                    <p className="muted small">
                      No host lost an expected log type this month.
                    </p>
                  ) : (
                    <>
                      <Distribution
                        parts={[
                          {
                            label: "Lost (no data even now)",
                            n: k.partial.missingMinutes,
                            tone: "bad",
                          },
                          {
                            label: "Arrived late",
                            n: k.partial.delayedMinutes,
                            tone: "warn",
                          },
                          {
                            label: "Not re-checked yet",
                            n: k.partial.uncheckedMinutes,
                            tone: "muted",
                          },
                        ]}
                      />
                      {k.partial.worst.map((w) => (
                        <div
                          key={w.subject}
                          className="row small"
                          style={{ justifyContent: "space-between", gap: 8 }}
                        >
                          <span className="mono">{w.subject}</span>
                          <span>
                            {dur(w.minutes)}
                            {w.missing > 0 && (
                              <span className="tone-bad">
                                {" "}
                                · {dur(w.missing)} lost
                              </span>
                            )}
                          </span>
                        </div>
                      ))}
                    </>
                  )}
                </Section>
              )}
            </div>
            <div className="side-col stack">
              <Section
                title="Time to detect by level"
                sub="Target: the level's limit + one check"
              >
                {Object.keys(k.mttd.byLevel).length === 0 ? (
                  <p className="muted small">
                    No reporting alarm with a known start.
                  </p>
                ) : (
                  Object.entries(k.mttd.byLevel).map(([level, s]) => (
                    <div
                      key={level}
                      className="row small"
                      style={{ justifyContent: "space-between" }}
                    >
                      <span style={{ textTransform: "capitalize" }}>
                        {level}
                      </span>
                      <span>
                        {dur(s.avg)} avg · {dur(s.p90)} p90 · {s.count}
                      </span>
                    </div>
                  ))
                )}
              </Section>
              {data.causes && (
                <Section
                  title="Confirmed causes"
                  sub="Situations verified recovered this month · a cause recorded is what the next engineer sees as Seen before"
                >
                  <FactStrip
                    facts={[
                      {
                        label: "Cause recorded",
                        value: `${data.causes.with_cause} of ${data.causes.verified}`,
                        note:
                          data.causes.verified - data.causes.with_cause
                            ? `${data.causes.verified - data.causes.with_cause} closed without a cause`
                            : "every one recorded",
                      },
                      {
                        label: "Our side",
                        value: String(data.causes.ours),
                        note: "we fix it",
                      },
                      {
                        label: "Customer side",
                        value: String(data.causes.customer),
                        note: "tell the customer",
                      },
                      {
                        label: "Came back",
                        value: String(data.causes.repeats),
                        note: `${data.causes.repeats_ours} ours · ${data.causes.repeats_customer} customer's — seen before`,
                      },
                    ]}
                  />
                </Section>
              )}
              <Section title="How situations ended" sub="Opened this month">
                <div
                  className="row small"
                  style={{ justifyContent: "space-between" }}
                >
                  <span>Verified recovery (3 healthy checks)</span>
                  <strong>{k.closings.verified}</strong>
                </div>
                <div
                  className="row small"
                  style={{ justifyContent: "space-between" }}
                >
                  <span>
                    Closed, not verified (no longer watched or removed)
                  </span>
                  <strong>{k.closings.notVerified}</strong>
                </div>
                <div
                  className="row small"
                  style={{ justifyContent: "space-between" }}
                >
                  <span>Still open</span>
                  <strong>{k.closings.stillOpen}</strong>
                </div>
              </Section>
            </div>
          </div>
          <p className="muted small">
            MTTD: a reporting alarm's last event → alarm opened (alarms opened
            since 3 Nov 2026 record it). MTTA: situation opened → acknowledged;
            target 15 min for Critical/High sources and Splunk/access problems,
            1 h otherwise. MTTR: situation opened → verified recovery.
            Visibility: 1 − blind source-minutes ÷ watched source-minutes (Not
            watched sources excluded), each source counted once. After a
            recovery OpsX searches Splunk again for the blind period: data that
            came later was delayed (detections were blind at the time), data
            that never came was lost.
          </p>
        </>
      )}
    </>
  );
}
