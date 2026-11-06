import { dayForecast } from "../forecast";
import { useState } from "react";
import { Link } from "react-router-dom";
import {
  Bars,
  FactStrip,
  LimitBar,
  Section,
  Segmented,
  StateBadge,
  dayLabel,
} from "../kit";
import { ago } from "./Baseline";
import { UsageWhyView, type UsageWhy } from "./Why";
import { readResult } from "../facts";

// Telemetry · Ingestion & licence, one allowance of one customer: today, the last 7 or 30 days, any day's
// hours (click a day), and what makes up today's usage — shown healthy or not.
// Owner API: GET /api/telemetry/licence?customerId= (days, hours, why).

export interface Allowance {
  itemId: string;
  index: string;
  approvedMib: number;
  timeZone: string;
  connection: string | null;
  error: string | null;
  days: Array<{ day: string; mib: number | null }>;
  hours: Array<{ start: string; day: string; mib: number }>;
  why: UsageWhy | null;
  whyError: string | null;
  latest: {
    condition: string;
    actual: string | null;
    explanation: string;
    detail: { percent?: number; usedMib?: number; why?: UsageWhy };
    evaluated_at: string;
  } | null;
}

const HOUR = 3_600_000;
const mib = (v: number) => Math.round(v * 100) / 100;
const longDay = (day: string) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
  });

export function AllowanceView({
  a,
  customerName,
  onEdit,
}: {
  a: Allowance;
  customerName: string;
  onEdit: (used: number | null) => void;
}) {
  const [span, setSpan] = useState<"7" | "30">("30");
  const days = a.days.slice(-Number(span));
  const today = a.days[a.days.length - 1];
  const [pick, setPick] = useState<string | null>(null);
  const picked = pick && days.some((d) => d.day === pick) ? pick : today?.day;
  const measured = a.days.filter((d) => d.mib !== null);
  const over = measured.filter((d) => d.mib! >= a.approvedMib).length;
  const used = a.latest?.detail?.usedMib ?? today?.mib ?? null;
  const percent =
    a.latest?.detail?.percent ??
    (used !== null ? (used / a.approvedMib) * 100 : null);
  const tone = (v: number | null) =>
    v === null
      ? undefined
      : v >= a.approvedMib
        ? ("bad" as const)
        : v >= a.approvedMib * 0.8
          ? ("warn" as const)
          : ("info" as const);
  const pace = a.approvedMib / 24;
  const fmtHour = (t: number) =>
    new Intl.DateTimeFormat("en-GB", {
      timeZone: a.timeZone,
      hour: "2-digit",
      minute: "2-digit",
    }).format(t);
  // The picked day's 24 hours in the customer's time zone; an hour without a licence-log entry stays a gap.
  const dayHours = a.hours.filter((h) => h.day === picked);
  const firstHour = dayHours.length
    ? Math.min(...dayHours.map((h) => new Date(h.start).getTime()))
    : null;
  const hourPoints = [];
  if (firstHour !== null) {
    const byStart = new Map(
      dayHours.map((h) => [new Date(h.start).getTime(), h.mib]),
    );
    const isToday = picked === today?.day;
    const end = isToday ? Date.now() : firstHour + 24 * HOUR;
    for (let t = firstHour; t < end; t += HOUR) {
      const v = byStart.get(t) ?? null;
      hourPoints.push({
        label: `${fmtHour(t)}–${fmtHour(t + HOUR)}`,
        value: v === null ? null : Math.round(v * 1000) / 1000,
        tone:
          v === null
            ? undefined
            : v > pace
              ? ("warn" as const)
              : ("info" as const),
        tip:
          v === null
            ? undefined
            : v > pace
              ? "above the even pace"
              : "within the even pace",
      });
    }
  }
  const pickedTotal = a.days.find((d) => d.day === picked)?.mib ?? null;
  const todayHours = a.hours.filter((h) => h.day === today?.day);
  const forecast = dayForecast(
    used,
    todayHours.length
      ? (Date.now() -
          Math.min(...todayHours.map((h) => new Date(h.start).getTime()))) /
          HOUR
      : 0,
  );

  return (
    <div className="stack">
      <section className="card stack verdict">
        <div className="meta">
          <StateBadge value={a.latest?.condition ?? "unknown"} />
          <span>
            {a.latest
              ? `checked ${ago(a.latest.evaluated_at)}`
              : "not checked yet"}
          </span>
          <span>{customerName}</span>
          <span className="mono">{a.index}</span>
        </div>
        <h1>
          {a.latest
            ? readResult({
                kind: "ingestion_allowance",
                condition: a.latest.condition,
                detail: a.latest.detail as Record<string, unknown>,
                value: a.approvedMib,
                explanation: a.latest.explanation,
              }).verdict
            : "Today's use is not measured yet"}
        </h1>
        <FactStrip
          facts={[
            {
              label: "Used today",
              value: used === null ? "—" : `${mib(used)} MiB`,
              note: `of ${a.approvedMib} MiB · resets 00:00 ${a.timeZone}`,
            },
            {
              label: "Days over the allowance",
              value: `${over} of ${measured.length}`,
              note: "last 30 days with data",
            },
            ...(forecast === null
              ? []
              : [
                  {
                    label: "Estimate for today",
                    value: `${mib(forecast)} MiB`,
                    note:
                      forecast > a.approvedMib
                        ? "over the allowance at this pace"
                        : "at this pace · not a measurement",
                  },
                ]),
            {
              label: "Days without data",
              value: String(a.days.filter((d) => d.mib === null).length),
              note: "a gap, never zero",
            },
          ]}
        />
        {used !== null && (
          <LimitBar
            value={used}
            limit={a.approvedMib}
            direction="max"
            label={`${mib(used)} of ${a.approvedMib} MiB${percent === null ? "" : ` · ${Math.floor(percent * 100) / 100}%`}`}
            tone={
              percent === null
                ? "muted"
                : percent >= 100
                  ? "bad"
                  : percent >= 80
                    ? "warn"
                    : "ok"
            }
          />
        )}
      </section>
      <Section
        title={`${customerName} · daily ingestion`}
        sub={`MiB per customer day (${a.timeZone}) · index ${a.index} · allowance ${a.approvedMib} MiB · click a day for its hours`}
        actions={
          <span className="row" style={{ gap: 8, alignItems: "center" }}>
            <Segmented
              label="Days shown"
              value={span}
              onChange={setSpan}
              options={[
                { key: "7", label: "7 d" },
                { key: "30", label: "30 d" },
              ]}
            />
            <StateBadge value={a.latest?.condition ?? "unknown"} />
            <button className="btn btn-sm" onClick={() => onEdit(used)}>
              Edit limit
            </button>
          </span>
        }
      >
        {a.error ? (
          <div className="alert alert-warn small">
            Could not read the licence log: {a.error}
          </div>
        ) : (
          <>
            <Bars
              points={days.map((d) => ({
                label: longDay(d.day),
                value: d.mib,
                tone: tone(d.mib),
                tip:
                  d.mib === null
                    ? "no licence-log entry that day (nothing indexed, or Splunk not running)"
                    : `${Math.floor((d.mib / a.approvedMib) * 100)}% of the allowance${d.day === today?.day ? " · today so far" : ""}`,
              }))}
              unit="MiB"
              height={200}
              lines={[
                { value: a.approvedMib, label: "allowance", tone: "bad" },
                { value: a.approvedMib * 0.8, label: "80%", tone: "warn" },
              ]}
              axis={[
                dayLabel(days[0]?.day ?? ""),
                dayLabel(days[Math.floor(days.length / 2)]?.day ?? ""),
                `today ${dayLabel(today?.day ?? "")}`,
              ]}
              ariaLabel="MiB per day"
              onPick={(i) => setPick(days[i].day)}
              picked={days.findIndex((d) => d.day === picked)}
            />
            <h3 style={{ marginTop: 8 }}>
              {picked ? longDay(picked) : "—"} by hour
              <span className="muted small" style={{ fontWeight: 400 }}>
                {" "}
                ·{" "}
                {pickedTotal === null
                  ? "no data"
                  : `${mib(pickedTotal)} MiB that day`}{" "}
                · dashed line: even pace {mib(pace)} MiB/h
              </span>
            </h3>
            {hourPoints.length ? (
              <Bars
                points={hourPoints}
                unit="MiB"
                height={110}
                lines={[{ value: pace, label: "even pace", tone: "muted" }]}
                axis={[
                  hourPoints[0].label.split("–")[0],
                  picked === today?.day
                    ? "now"
                    : hourPoints[hourPoints.length - 1].label.split("–")[1],
                ]}
                ariaLabel={`MiB per hour on ${picked}`}
              />
            ) : (
              <p className="muted small">
                No licence-log entries for this day.
              </p>
            )}
          </>
        )}
      </Section>
      <Section
        title="What makes up today's usage"
        sub="By log type and host, against the same time yesterday — shown every day, not only when the allowance is at risk"
        actions={
          a.latest && a.latest.condition !== "healthy" ? (
            <Link className="small muted" to="/issues">
              Open issues →
            </Link>
          ) : undefined
        }
      >
        {a.why ? (
          <UsageWhyView
            why={a.why}
            approvedMib={a.approvedMib}
            timeZone={a.timeZone}
          />
        ) : (
          <p className="muted small">
            {a.whyError
              ? `Could not read the breakdown: ${a.whyError}`
              : "No usage recorded yet today."}
          </p>
        )}
      </Section>
    </div>
  );
}
