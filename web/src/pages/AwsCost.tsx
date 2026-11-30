import { useState, type FormEvent } from "react";
import { api } from "../api";
import { useAuth } from "../auth";
import { ErrorNote, Loading, useLoad } from "../ui";
import { sinceAgo } from "../console/ui";
import { Link } from "react-router-dom";
import {
  DataTable,
  Disclosure,
  EmptyState,
  useView,
  ViewTabs,
} from "../console/ds";
import { Card, Meter, Tag, type DeckTone } from "../console/deck";

// Cost & Budgets (B1): what the account costs, whether a budget is close, and where money may be wasted. Every amount
// is AWS's own (Cost Explorer, Budgets, Cost Optimization Hub, Free Tier). OpsX adds only comparisons of those numbers
// and facts from its inventory, labelled as such, and never invents a price.

interface Part {
  at: string;
  state: "ok" | "denied" | "not_enabled" | "failed" | "cap" | "unavailable";
  error: string | null;
  requests: number;
}
export interface Billing {
  id: string;
  name: string;
  auth_mode: string;
  expected_account_id: string | null;
  account_id: string | null;
  daily_request_cap: number;
  refresh_hours: number;
  last_refresh: string | null;
  refresh_requested_at: string | null;
  status: string | null;
  parts: Record<string, Part>;
  used_today: number;
  doctor: {
    doctor: Array<{
      name: string;
      state: string;
      detail: string;
      fix?: string;
    }> | null;
    doctor_at: string | null;
  } | null;
}
export interface Cost {
  billing: {
    id: string;
    name: string;
    account_id: string | null;
    last_refresh: string | null;
    parts: Record<string, Part>;
    cap: number;
    used_today: number;
    refresh_hours: number;
  };
  summary: {
    unit: string;
    mtd: number;
    prevSame: number;
    prevMonth: number;
    daily: Array<{ day: string; amount: number; estimated: boolean }>;
    services: Array<{ service: string; mtd: number; prevSame: number }>;
    increases: Array<{
      service: string;
      last7: number;
      prev7: number;
      change: number | null;
    }>;
    window: { thisMonth: string; lastMonth: string };
  };
  months: Array<{
    period: string;
    dimension: string;
    key: string;
    amount: number;
    unit: string;
    estimated: boolean;
  }>;
  data: Record<string, { data: any; read_at: string }>;
  reconcile: {
    figures: Array<{
      id: string;
      label: string;
      value: number | null;
      unit: string;
      definition: string;
      scope: string;
      period: string;
      source: string;
      readAt: string | null;
      kind: "aws" | "opsx";
    }>;
    differences: Array<{
      between: [string, string];
      amount: number;
      explained: Array<{ part: string; amount: number; why: string }>;
      remainder: number;
      note: string;
    }>;
    components: {
      credits: number;
      refunds: number;
      tax: number;
      discounts: number;
    };
  };
  usage: Array<{
    period: string;
    key: string;
    amount: number;
    unit: string;
    estimated: boolean;
    costs: Record<string, number> | null;
    quantity: number | null;
    quantityUnit: string | null;
  }>;
  explanations: Array<{
    service: string;
    last7: number;
    prev7: number;
    awsAnomalies: Array<{
      start: string | null;
      impact: number | null;
      causes: Array<{ usageType: string | null; region: string | null }>;
    }>;
    topUsage: Array<{
      usageType: string;
      amount: number;
      quantity: number | null;
      unit: string | null;
    }>;
    changesNear: Array<{
      type: string;
      resource_id: string;
      name: string | null;
      kind: string;
      at: string;
      row_id: string | null;
      fields: string[] | null;
    }>;
    verdict: string;
  }>;
  idle: Array<{
    id: string;
    type: string;
    resource_id: string;
    name: string | null;
    region: string;
    account: string;
    why: string;
  }>;
}

const money = (v: number | null | undefined, unit = "USD") =>
  v === null || v === undefined || !Number.isFinite(v)
    ? "—"
    : `${v <= -0.005 ? "−" : ""}${unit === "USD" ? "$" : ""}${(Math.abs(v) < 0.005 ? 0 : Math.abs(v)).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${unit === "USD" ? "" : ` ${unit}`}`;
const pct = (a: number, b: number) =>
  b > 0
    ? `${a >= b ? "+" : ""}${Math.round(((a - b) / b) * 100)}%`
    : a > 0
      ? "new"
      : "—";
const PART_WORD: Record<Part["state"], [string, DeckTone]> = {
  ok: ["Read", "ok"],
  denied: ["No permission", "bad"],
  not_enabled: ["Not enabled", "unk"],
  failed: ["Read failed", "bad"],
  cap: ["Request budget reached", "warn"],
  unavailable: ["Not available yet", "unk"],
};

export function AwsCostView() {
  const list = useLoad(() => api.get<Billing[]>("/aws/billing"), []);
  const [sel, setSel] = useState<string | null>(null);
  const admin = useAuth().me?.user.role === "admin";
  if (list.error) return <ErrorNote error={list.error} />;
  if (!list.data) return <Loading />;
  const b = list.data.find((x) => x.id === sel) ?? list.data[0];
  return (
    <>
      {!b ? (
        <>
          <EmptyState title="No billing connection">
            Cost data comes from AWS's billing APIs through a separate,
            read-only billing connection (usually the payer account; a
            standalone account is its own). OpsX shows no cost until it has read
            AWS's numbers. Cost Explorer charges per request, so OpsX keeps to a
            daily limit you set.
          </EmptyState>
          {admin && <NewBilling onDone={list.reload} />}
          <PolicyCard />
        </>
      ) : (
        <>
          {list.data.length > 1 && (
            <select
              value={b.id}
              onChange={(e) => setSel(e.target.value)}
              aria-label="Billing connection"
              style={{ marginBottom: 12 }}
            >
              {list.data.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          )}
          <CostBody key={b.id} b={b} reload={list.reload} />
          <Disclosure title="Billing connection" note={b.name}>
            <ConnectionCard b={b} reload={list.reload} />
            {admin && <NewBilling onDone={list.reload} />}
            <PolicyCard />
          </Disclosure>
        </>
      )}
    </>
  );
}

function CostBody({ b, reload }: { b: Billing; reload: () => void }) {
  const [view, setView] = useView([
    "summary",
    "breakdown",
    "increases",
    "reconcile",
  ] as const);
  const c = useLoad(
    () => api.get<Cost>(`/aws/billing/${b.id}/cost`),
    [b.id, b.last_refresh],
  );
  if (!["ok", "partial"].includes(b.status ?? ""))
    return (
      <>
        <EmptyState title="Billing connection not checked">
          Run the billing doctor below. Nothing is read before it passes.
        </EmptyState>
        <ConnectionCard b={b} reload={reload} />
      </>
    );
  if (c.error) return <ErrorNote error={c.error} />;
  if (!c.data) return <Loading />;
  const { summary: s, data, billing } = c.data;
  const u = s.unit;
  const monthTotal = c.data.reconcile.figures.find(
    (f) => f.id === "month_total",
  );
  const forecast = data.forecast?.data as
    | { amount: number; low: number | null; high: number | null; unit: string }
    | undefined;
  const budgets = (data.budgets?.data ?? []) as Array<{
    name: string;
    type: string;
    timeUnit: string;
    limit: number | null;
    unit: string | null;
    actual: number | null;
    forecast: number | null;
  }>;
  const anomalies = (data.anomalies?.data ?? []) as Array<{
    id: string;
    start: string;
    end: string | null;
    dimension: string | null;
    impact: number | null;
    causes: Array<{
      service: string | null;
      region: string | null;
      usageType: string | null;
    }>;
  }>;
  const recs = (data.recommendations?.data ?? []) as Array<{
    id: string;
    resourceId: string | null;
    region: string | null;
    current: string | null;
    action: string | null;
    savings: number | null;
    currency: string | null;
    effort: string | null;
    summary: string | null;
  }>;
  const free = (data.freetier?.data ?? []) as Array<{
    service: string | null;
    usageType: string | null;
    actual: number | null;
    forecast: number | null;
    limit: number | null;
    unit: string | null;
    description: string | null;
  }>;
  const noData = !s.daily.length;
  const worst = budgets
    .filter((x) => x.limit)
    .map((x) => ({
      ...x,
      used: ((x.actual ?? 0) / x.limit!) * 100,
      fc: x.forecast !== null ? (x.forecast / x.limit!) * 100 : null,
    }));
  const parts = billing.parts;
  return (
    <>
      <p className="aws-topo-fresh">
        <Tag tone={billing.last_refresh ? "ok" : "unk"}>
          {billing.last_refresh
            ? `Read ${sinceAgo(billing.last_refresh)}`
            : "Not read yet"}
        </Tag>
        <span>
          AWS updates cost data at least once a day, so today and yesterday are
          incomplete (marked estimated, AWS's own flag). OpsX reads every{" "}
          {billing.refresh_hours} h. Cost Explorer requests today:{" "}
          {billing.used_today} of {billing.cap}.
          {Object.entries(parts).filter(([, p]) => p.state !== "ok").length >
            0 && (
            <>
              {" "}
              Not read:{" "}
              {Object.entries(parts)
                .filter(([, p]) => p.state !== "ok")
                .map(
                  ([k, p]) =>
                    `${k.replace(/_/g, " ")} (${PART_WORD[p.state][0].toLowerCase()})`,
                )
                .join(", ")}
              .
            </>
          )}
        </span>
      </p>
      {noData ? (
        <EmptyState title="No cost read yet">
          The first read runs within a minute of the doctor passing (or press
          Read now). If Cost Explorer isn't enabled for the account, the
          connection card says so. OpsX never shows estimated or sample amounts.
        </EmptyState>
      ) : (
        <>
          <div className="dk-tiles">
            <span className="dk-tile">
              Used this month<b>{money(s.mtd, u)}</b>
              <span>
                before credits · {pct(s.mtd, s.prevSame)} vs the same days last
                month ({money(s.prevSame, u)})
              </span>
            </span>
            <span className="dk-tile">
              Expected month total
              <b>{monthTotal ? money(monthTotal.value, u) : "—"}</b>
              <span>
                {forecast && Number.isFinite(forecast.amount) && monthTotal
                  ? `OpsX sum: days before today + AWS's forecast from today (${money(forecast.amount, u)}${forecast.low !== null && forecast.high !== null ? `, 80% range ${money(forecast.low, u)}–${money(forecast.high, u)}` : ""})`
                  : parts.forecast
                    ? PART_WORD[parts.forecast.state][0]
                    : "not read"}
              </span>
            </span>
            <span className="dk-tile">
              Last month<b>{money(s.prevMonth, u)}</b>
              <span>AWS's numbers, final once the month closes</span>
            </span>
            <span className="dk-tile">
              Budgets
              <b>
                {worst.length
                  ? `${Math.round(Math.max(...worst.map((w) => w.used)))}% used (highest)`
                  : budgets.length
                    ? `${budgets.length}`
                    : "none set"}
              </b>
              <span>
                {budgets.length
                  ? `${budgets.length} budget${budgets.length === 1 ? "" : "s"} in AWS Budgets`
                  : parts.budgets?.state === "ok"
                    ? "No AWS budget is set up"
                    : parts.budgets
                      ? PART_WORD[parts.budgets.state][0]
                      : "not read"}
              </span>
            </span>
          </div>
          <ViewTabs
            label="Cost view"
            value={view}
            onChange={setView}
            options={[
              { key: "summary", label: "Summary" },
              { key: "breakdown", label: "Where the money goes" },
              {
                key: "increases",
                label: "Increases explained",
                note: c.data.explanations.length || undefined,
              },
              {
                key: "reconcile",
                label: "Reconcile the figures",
                note: c.data.reconcile.differences.length || undefined,
              },
            ]}
          />
          {view === "breakdown" ? (
            <Breakdown c={c.data} />
          ) : view === "increases" ? (
            <Increases c={c.data} />
          ) : view === "reconcile" ? (
            <Reconcile c={c.data} />
          ) : (
            <>
              <MoneyFlow
                c={c.data}
                budgets={budgets}
                onReconcile={() => setView("reconcile")}
              />
              <Card
                title="Daily cost"
                tag={
                  <span className="dk-note">
                    AWS Cost Explorer · unblended · {u}
                  </span>
                }
                wide
              >
                <CostBars
                  days={s.daily}
                  unit={u}
                  thisMonth={s.window.thisMonth}
                />
              </Card>
              <div className="dk-page">
                {budgets.length > 0 && (
                  <Card
                    title="Budgets"
                    tag={<span className="dk-note">AWS Budgets</span>}
                  >
                    <ul className="dk-lines aws-timeline">
                      {budgets.map((x) => {
                        const used = x.limit
                          ? ((x.actual ?? 0) / x.limit) * 100
                          : null;
                        const fc =
                          x.limit && x.forecast !== null
                            ? (x.forecast / x.limit) * 100
                            : null;
                        const tone: DeckTone =
                          used === null
                            ? "unk"
                            : used >= 100
                              ? "bad"
                              : used >= 80 || (fc ?? 0) >= 100
                                ? "warn"
                                : "ok";
                        return (
                          <li key={x.name} style={{ display: "block" }}>
                            <span
                              style={{
                                display: "flex",
                                justifyContent: "space-between",
                                gap: 8,
                              }}
                            >
                              <b>{x.name}</b>
                              <span className="dk-note">
                                {money(x.actual, x.unit ?? u)} of{" "}
                                {money(x.limit, x.unit ?? u)} ·{" "}
                                {x.timeUnit?.toLowerCase()}{" "}
                                {x.type?.toLowerCase()}
                              </span>
                            </span>
                            <Meter
                              percent={used}
                              tone={tone}
                              label={`${x.name} used`}
                            />
                            <span className="dk-note">
                              {used !== null
                                ? `${Math.round(used)}% used`
                                : "no limit"}
                              {fc !== null
                                ? ` · AWS forecasts ${Math.round(fc)}% by the end of the period`
                                : ""}{" "}
                              ·{" "}
                              {money(
                                (x.limit ?? 0) - (x.actual ?? 0),
                                x.unit ?? u,
                              )}{" "}
                              left
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  </Card>
                )}
                <Card
                  title="By service, this month"
                  tag={
                    <span className="dk-note">
                      before credits · vs the same days last month
                    </span>
                  }
                >
                  <DataTable
                    rows={s.services}
                    rowKey={(r) => r.service}
                    pageSize={12}
                    columns={[
                      {
                        key: "s",
                        head: "Service",
                        cell: (r) => r.service,
                        sort: (r) => r.service,
                      },
                      {
                        key: "m",
                        head: "Month to date",
                        align: "right",
                        cell: (r) => money(r.mtd, u),
                        sort: (r) => r.mtd,
                      },
                      {
                        key: "p",
                        head: "Same days last month",
                        align: "right",
                        cell: (r) => money(r.prevSame, u),
                        sort: (r) => r.prevSame,
                      },
                      {
                        key: "c",
                        head: "Change",
                        align: "right",
                        cell: (r) => pct(r.mtd, r.prevSame),
                      },
                    ]}
                  />
                </Card>
                <Card
                  title="Unexpected increases"
                  tag={
                    <span className="dk-note">
                      AWS anomalies and OpsX comparisons
                    </span>
                  }
                >
                  {anomalies.length === 0 && s.increases.length === 0 ? (
                    <p className="dk-note">
                      No anomaly reported by AWS Cost Anomaly Detection
                      {parts.anomalies && parts.anomalies.state !== "ok"
                        ? ` (${PART_WORD[parts.anomalies.state][0].toLowerCase()})`
                        : ""}
                      , and no service whose last 7 days clearly grew against
                      the 7 before.
                    </p>
                  ) : (
                    <ul className="dk-lines aws-timeline">
                      {anomalies.map((a) => (
                        <li key={a.id}>
                          <Tag tone="warn">AWS anomaly</Tag>
                          <span>
                            {a.causes[0]?.service ?? a.dimension ?? "Spend"} ·{" "}
                            {money(a.impact, u)} above expected · from {a.start}
                            {a.end ? ` to ${a.end}` : " (ongoing)"}
                            {a.causes.length > 0 && (
                              <span
                                className="dk-note"
                                style={{ display: "block" }}
                              >
                                {a.causes
                                  .map((r) =>
                                    [r.service, r.region, r.usageType]
                                      .filter(Boolean)
                                      .join(" · "),
                                  )
                                  .join("; ")}
                              </span>
                            )}
                          </span>
                        </li>
                      ))}
                      {s.increases.map((x) => (
                        <li key={x.service}>
                          <Tag tone="info">OpsX comparison</Tag>
                          <span>
                            {x.service}: {money(x.last7, u)} in the last 7 days,{" "}
                            {money(x.prev7, u)} the 7 before (
                            {x.change !== null
                              ? `+${Math.round(x.change * 100)}%`
                              : "new"}
                            )
                            <span
                              className="dk-note"
                              style={{ display: "block" }}
                            >
                              Compared from AWS's daily numbers; the newest days
                              are still estimated. It says where spend grew, not
                              why.
                            </span>
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </Card>
                <Card
                  title="Possible savings"
                  tag={
                    <span className="dk-note">
                      AWS Cost Optimization Hub · OpsX inventory facts
                    </span>
                  }
                >
                  {recs.length > 0 && (
                    <ul className="dk-lines aws-timeline">
                      {recs.slice(0, 15).map((r) => (
                        <li key={r.id ?? r.resourceId ?? Math.random()}>
                          <Tag tone="info">AWS</Tag>
                          <span>
                            {r.action ?? "Optimize"} {r.current ?? ""}{" "}
                            <span className="mono">{r.resourceId}</span> ·{" "}
                            {r.region} · AWS estimates{" "}
                            {money(r.savings, r.currency ?? u)} a month
                            {r.summary ? (
                              <span
                                className="dk-note"
                                style={{ display: "block" }}
                              >
                                {r.summary}
                                {r.effort
                                  ? ` · effort ${r.effort.toLowerCase()}`
                                  : ""}
                              </span>
                            ) : null}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                  {recs.length === 0 && (
                    <p className="dk-note">
                      {parts.recommendations?.state === "not_enabled"
                        ? "Cost Optimization Hub isn't enabled for this account (no additional charge to enable; OpsX never enables it)."
                        : parts.recommendations?.state === "ok"
                          ? "AWS has no savings recommendation for this account."
                          : parts.recommendations
                            ? `AWS recommendations: ${PART_WORD[parts.recommendations.state][0].toLowerCase()}.`
                            : "AWS recommendations not read yet."}
                    </p>
                  )}
                  {c.data.idle.length > 0 && (
                    <ul className="dk-lines aws-timeline">
                      {c.data.idle.map((r) => (
                        <li key={r.id}>
                          <Tag tone="unk">Inventory</Tag>
                          <span>
                            {r.why}:{" "}
                            <span className="mono">
                              {r.name ?? r.resource_id}
                            </span>{" "}
                            · {r.region} · {r.account}
                            <span
                              className="dk-note"
                              style={{ display: "block" }}
                            >
                              A fact from OpsX's inventory, usually still
                              billed. OpsX doesn't estimate its price.
                            </span>
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </Card>
                <MonthsCard months={c.data.months} unit={u} />
                {free.length > 0 && (
                  <Card
                    title="Free Tier"
                    tag={<span className="dk-note">AWS Free Tier usage</span>}
                  >
                    <ul className="dk-lines aws-timeline">
                      {free.slice(0, 20).map((f, i) => {
                        const used = f.limit
                          ? ((f.actual ?? 0) / f.limit) * 100
                          : null;
                        const fc =
                          f.limit && f.forecast !== null
                            ? (f.forecast / f.limit) * 100
                            : null;
                        return (
                          <li key={i} style={{ display: "block" }}>
                            <span
                              style={{
                                display: "flex",
                                justifyContent: "space-between",
                                gap: 8,
                              }}
                            >
                              <b>{f.service}</b>
                              <span className="dk-note">
                                {f.actual ?? "—"} of {f.limit ?? "—"}{" "}
                                {f.unit ?? ""}
                              </span>
                            </span>
                            <Meter
                              percent={used}
                              tone={(fc ?? 0) >= 100 ? "warn" : "info"}
                              label={`${f.service} Free Tier used`}
                            />
                            <span className="dk-note">
                              {f.description ?? f.usageType}
                              {fc !== null
                                ? ` · AWS forecasts ${Math.round(fc)}% this month`
                                : ""}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  </Card>
                )}
              </div>
            </>
          )}
        </>
      )}
    </>
  );
}

// Daily cost bars: last month (faint) and this month, estimated days outlined. Gaps stay gaps; nothing is smoothed.
function CostBars({
  days,
  unit,
  thisMonth,
}: {
  days: Array<{ day: string; amount: number; estimated: boolean }>;
  unit: string;
  thisMonth: string;
}) {
  const w = 980;
  const h = 180;
  const pad = { l: 56, r: 8, t: 10, b: 24 };
  const top = Math.max(...days.map((d) => d.amount), 0.01) * 1.1;
  const bw = (w - pad.l - pad.r) / Math.max(days.length, 1);
  const y = (v: number) => pad.t + (h - pad.t - pad.b) * (1 - v / top);
  const ticks = [0, top / 2, top];
  return (
    <figure
      className="aws-costbars"
      aria-label={`Daily cost for ${days.length} days, highest ${money(top / 1.1, unit)}`}
    >
      <svg viewBox={`0 0 ${w} ${h}`} role="img" preserveAspectRatio="none" shapeRendering="crispEdges">
        {ticks.map((t) => (
          <g key={t}>
            <line
              x1={pad.l}
              x2={w - pad.r}
              y1={y(t)}
              y2={y(t)}
              className="aws-costbars-grid"
            />
            <text
              x={pad.l - 6}
              y={y(t) + 4}
              textAnchor="end"
              className="aws-costbars-axis"
            >
              {money(t, unit)}
            </text>
          </g>
        ))}
        {days.map((d, i) => (
          <rect
            key={d.day}
            x={pad.l + i * bw + 1}
            y={y(d.amount)}
            width={Math.max(1, bw - 2)}
            height={Math.max(1, y(0) - y(d.amount))}
            className={`aws-costbar${d.day >= thisMonth ? " cur" : ""}${d.estimated ? " est" : ""}`}
          >
            <title>{`${d.day}: ${money(d.amount, unit)}${d.estimated ? " (estimated by AWS)" : ""}`}</title>
          </rect>
        ))}
        {days.length > 0 && (
          <>
            <text x={pad.l} y={h - 6} className="aws-costbars-axis">
              {days[0]!.day}
            </text>
            <text
              x={w - pad.r}
              y={h - 6}
              textAnchor="end"
              className="aws-costbars-axis"
            >
              {days[days.length - 1]!.day}
            </text>
          </>
        )}
      </svg>
      <figcaption className="dk-note">
        Faint: last month · solid: this month · outlined: not final yet (AWS's
        Estimated flag). Hover a bar for its amount.
      </figcaption>
    </figure>
  );
}

function MonthsCard({
  months,
  unit,
}: {
  months: Cost["months"];
  unit: string;
}) {
  const [dim, setDim] = useState<"region" | "account" | "record_type">(
    "region",
  );
  const periods = [...new Set(months.map((m) => m.period))].sort().slice(-3);
  const rows = [
    ...new Set(months.filter((m) => m.dimension === dim).map((m) => m.key)),
  ].map((key) => ({
    key,
    values: periods.map(
      (p) =>
        months.find(
          (m) => m.dimension === dim && m.key === key && m.period === p,
        )?.amount ?? null,
    ),
  }));
  return (
    <Card
      title="By month"
      tag={
        <select
          value={dim}
          onChange={(e) => setDim(e.target.value as typeof dim)}
          aria-label="Group by"
        >
          <option value="region">Region</option>
          <option value="account">Linked account</option>
          <option value="record_type">
            Charge type (usage, credits, refunds, tax)
          </option>
        </select>
      }
    >
      {rows.length === 0 ? (
        <p className="dk-note">Not read yet.</p>
      ) : (
        <DataTable
          rows={rows}
          rowKey={(r) => r.key}
          pageSize={12}
          columns={[
            {
              key: "k",
              head:
                dim === "record_type"
                  ? "Charge type"
                  : dim === "account"
                    ? "Account"
                    : "Region",
              cell: (r) => r.key || "(none)",
            },
            ...periods.map((p, i) => ({
              key: p,
              head: p.slice(0, 7),
              align: "right" as const,
              cell: (r: (typeof rows)[number]) => money(r.values[i], unit),
              sort: (r: (typeof rows)[number]) => r.values[i] ?? 0,
            })),
          ]}
        />
      )}
    </Card>
  );
}

export function ConnectionCard({ b, reload }: { b: Billing; reload: () => void }) {
  const role = useAuth().me?.user.role;
  const admin = role === "admin";
  const canTest = admin || role === "soc_lead" || role === "engineer";
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const [cap, setCap] = useState(String(b.daily_request_cap));
  const [hours, setHours] = useState(String(b.refresh_hours));
  const act = async (what: "doctor" | "refresh" | "remove" | "save") => {
    if (
      what === "remove" &&
      !window.confirm(
        "Remove this billing connection? Its stored cost data goes too. Nothing changes in AWS.",
      )
    )
      return;
    setBusy(what);
    setErr(null);
    try {
      if (what === "remove") await api.del(`/aws/billing/${b.id}`);
      else if (what === "save")
        await api.patch(`/aws/billing/${b.id}`, {
          dailyRequestCap: Number(cap),
          refreshHours: Number(hours),
        });
      else await api.post(`/aws/billing/${b.id}/${what}`);
      reload();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(null);
    }
  };
  return (
    <Card
      title={b.name}
      tag={
        <Tag
          tone={
            b.status === "ok"
              ? "ok"
              : b.status === "partial"
                ? "warn"
                : b.status === "failed"
                  ? "bad"
                  : "unk"
          }
        >
          {b.status === "ok"
            ? "Doctor passed"
            : b.status === "partial"
              ? "Some parts missing"
              : b.status === "failed"
                ? "Doctor failed"
                : "Doctor not run"}
        </Tag>
      }
    >
      <div className="dk-tiles">
        <span className="dk-tile">
          Billing account
          <b className="mono">{b.account_id ?? "not confirmed"}</b>
          <span>
            {b.auth_mode === "assume_role"
              ? "assumed role"
              : "instance role / default chain"}
          </span>
        </span>
        <span className="dk-tile">
          Cost Explorer requests today
          <b>
            {b.used_today} of {b.daily_request_cap}
          </b>
          <span>$0.01 each at AWS's price; pages count</span>
        </span>
        <span className="dk-tile">
          Refresh<b>every {b.refresh_hours} h</b>
          <span>
            {b.last_refresh ? `last ${sinceAgo(b.last_refresh)}` : "not yet"}
          </span>
        </span>
      </div>
      {Object.keys(b.parts ?? {}).length > 0 && (
        <ul className="dk-lines aws-timeline">
          {Object.entries(b.parts).map(([k, p]) => (
            <li key={k}>
              <Tag tone={PART_WORD[p.state][1]}>{PART_WORD[p.state][0]}</Tag>
              <span>
                {k.replace(/_/g, " ")} · {sinceAgo(p.at)}
                {p.requests
                  ? ` · ${p.requests} request${p.requests === 1 ? "" : "s"}`
                  : ""}
                {p.error ? (
                  <span className="dk-note" style={{ display: "block" }}>
                    {p.error}
                  </span>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      )}
      {b.doctor?.doctor && (
        <Disclosure
          title="Doctor"
          note={b.doctor.doctor_at ? sinceAgo(b.doctor.doctor_at) : undefined}
        >
          <ul className="dk-lines aws-timeline">
            {b.doctor.doctor.map((s) => (
              <li key={s.name}>
                <Tag
                  tone={
                    s.state === "ok"
                      ? "ok"
                      : s.state === "warn"
                        ? "warn"
                        : "bad"
                  }
                >
                  {s.state === "ok"
                    ? "OK"
                    : s.state === "warn"
                      ? "Missing"
                      : "Failed"}
                </Tag>
                <span>
                  <strong>{s.name}</strong> {s.detail}
                  {s.fix ? (
                    <span className="dk-note" style={{ display: "block" }}>
                      Fix: {s.fix}
                    </span>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        </Disclosure>
      )}
      <ErrorNote error={err} />
      <span className="dk-cust-foot">
        <span className="dk-note">
          Read-only. OpsX never changes billing settings or enables a billing
          feature.
        </span>
        <span style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {canTest && (
            <button
              type="button"
              className="btn btn-sm btn-primary"
              disabled={!!busy}
              onClick={() => act("doctor")}
            >
              {busy === "doctor" ? "Checking…" : "Run billing doctor"}
            </button>
          )}
          {canTest && (
            <button
              type="button"
              className="btn btn-sm"
              disabled={!!busy || !["ok", "partial"].includes(b.status ?? "")}
              onClick={() => act("refresh")}
            >
              Read now
            </button>
          )}
          {admin && (
            <button
              type="button"
              className="btn btn-sm btn-danger"
              disabled={!!busy}
              onClick={() => act("remove")}
            >
              Remove
            </button>
          )}
        </span>
      </span>
      {admin && (
        <form
          className="dk-form"
          onSubmit={(e) => {
            e.preventDefault();
            void act("save");
          }}
        >
          <label>
            Cost Explorer requests a day (0–500)
            <input
              type="number"
              min={0}
              max={500}
              value={cap}
              onChange={(e) => setCap(e.target.value)}
            />
          </label>
          <label>
            Refresh every (hours, 6–168)
            <input
              type="number"
              min={6}
              max={168}
              value={hours}
              onChange={(e) => setHours(e.target.value)}
            />
          </label>
          <button className="btn btn-sm" disabled={!!busy}>
            Save limits
          </button>
        </form>
      )}
    </Card>
  );
}

export function NewBilling({ onDone }: { onDone: () => void }) {
  const [f, setF] = useState({
    name: "",
    mode: "default_chain" as "default_chain" | "assume_role",
    expected: "",
    roleArn: "",
    externalId: "",
    cap: "20",
    hours: "12",
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      await api.post("/aws/billing", {
        name: f.name,
        authMode: f.mode,
        expectedAccountId: f.expected || undefined,
        dailyRequestCap: Number(f.cap),
        refreshHours: Number(f.hours),
        ...(f.mode === "assume_role"
          ? { roleArn: f.roleArn, externalId: f.externalId || undefined }
          : {}),
      });
      setF({ ...f, name: "", expected: "", roleArn: "", externalId: "" });
      onDone();
    } catch (x) {
      setErr(x);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card
      title="Connect billing"
      tag={
        <span className="dk-note">
          read-only · separate from infrastructure
        </span>
      }
    >
      <form className="dk-form" onSubmit={submit}>
        <label>
          Name
          <input
            required
            value={f.name}
            onChange={(e) => setF({ ...f, name: e.target.value })}
            placeholder="Lab billing"
          />
        </label>
        <label>
          Billing account ID
          <input
            value={f.expected}
            onChange={(e) => setF({ ...f, expected: e.target.value.trim() })}
            placeholder="12 digits"
            inputMode="numeric"
          />
        </label>
        <label>
          Signs in with
          <select
            value={f.mode}
            onChange={(e) =>
              setF({ ...f, mode: e.target.value as typeof f.mode })
            }
          >
            <option value="default_chain">
              Instance role (default credential chain)
            </option>
            <option value="assume_role">
              Assume a billing role in another account
            </option>
          </select>
        </label>
        {f.mode === "assume_role" && (
          <>
            <label>
              Role ARN
              <input
                required
                value={f.roleArn}
                onChange={(e) => setF({ ...f, roleArn: e.target.value.trim() })}
                placeholder="arn:aws:iam::123456789012:role/OpsXBillingReadOnly"
              />
            </label>
            <label>
              External ID
              <input
                value={f.externalId}
                onChange={(e) => setF({ ...f, externalId: e.target.value })}
                type="password"
                autoComplete="off"
              />
            </label>
          </>
        )}
        <label>
          Cost Explorer requests a day
          <input
            type="number"
            min={0}
            max={500}
            value={f.cap}
            onChange={(e) => setF({ ...f, cap: e.target.value })}
          />
        </label>
        <label>
          Refresh every (hours)
          <input
            type="number"
            min={6}
            max={168}
            value={f.hours}
            onChange={(e) => setF({ ...f, hours: e.target.value })}
          />
        </label>
        <button className="btn btn-primary btn-sm" disabled={busy}>
          {busy ? "Saving…" : "Connect"}
        </button>
      </form>
      <ErrorNote error={err} />
    </Card>
  );
}

export function PolicyCard() {
  const p = useLoad(
    () =>
      api.get<{
        document: unknown;
        lines: Array<{ action: string; why: string }>;
      }>("/aws/billing/policy"),
    [],
  );
  if (!p.data) return null;
  return (
    <Disclosure
      title="Read-only billing policy"
      note={`${p.data.lines.length} actions`}
    >
      <p className="dk-note">
        Attach to the billing role. Cost Explorer actions are charged per
        request by AWS; the others are free reads.
      </p>
      <pre className="aws-pre">{JSON.stringify(p.data.document, null, 2)}</pre>
      <ul className="dk-lines aws-timeline">
        {p.data.lines.map((l) => (
          <li key={l.action}>
            <span className="mono">{l.action}</span>
            <span>{l.why}</span>
          </li>
        ))}
      </ul>
    </Disclosure>
  );
}

// Where the money goes: each service split into its AWS usage types (billing dimensions) with the quantity AWS
// metered, in every cost type AWS returned; plus Region and account splits.
export function Breakdown({ c }: { c: Cost }) {
  const u = c.summary.unit;
  const months = [...new Set(c.usage.map((x) => x.period))].sort().reverse();
  const [month, setMonth] = useState(months[0] ?? "");
  const rows = c.usage.filter((x) => x.period === month);
  const services = [...new Set(rows.map((x) => x.key.split(" / ")[0]!))]
    .map((svc) => ({
      svc,
      items: rows.filter((x) => x.key.startsWith(`${svc} / `)),
    }))
    .map((g) => ({ ...g, total: g.items.reduce((m, x) => m + x.amount, 0) }))
    .filter((g) => Math.abs(g.total) >= 0.005)
    .sort((a, b) => b.total - a.total);
  const split = (dim: string) =>
    c.months.filter(
      (m) =>
        m.dimension === dim &&
        m.period === month &&
        Math.abs(m.amount) >= 0.005,
    );
  if (!c.usage.length)
    return (
      <EmptyState title="Usage types not read yet">
        The next billing read adds them (one Cost Explorer request, grouped by
        service and usage type). Nothing is estimated meanwhile.
      </EmptyState>
    );
  return (
    <div className="dk-page">
      <p className="dk-note">
        Month{" "}
        <select
          value={month}
          onChange={(e) => setMonth(e.target.value)}
          aria-label="Month"
        >
          {months.map((m) => (
            <option key={m} value={m}>
              {m.slice(0, 7)}
            </option>
          ))}
        </select>{" "}
        · AWS Cost Explorer, MONTHLY, grouped by service and usage type ·
        unblended, with net and amortized where AWS returned them · a usage type
        is AWS's billing dimension (for example instance hours, GB-month of
        storage, data transfer). Per-resource cost isn't read (it needs Cost
        Explorer's resource-level setting).
      </p>
      {services.map((g) => (
        <Card
          key={g.svc}
          title={g.svc}
          tag={<span className="mono">{money(g.total, u)}</span>}
          wide
        >
          <DataTable
            rows={g.items.filter(
              (x) => Math.abs(x.amount) >= 0.005 || (x.quantity ?? 0) > 0,
            )}
            rowKey={(x) => x.key}
            pageSize={15}
            columns={[
              {
                key: "t",
                head: "Usage type",
                cell: (x) => (
                  <span className="mono">{x.key.slice(g.svc.length + 3)}</span>
                ),
                sort: (x) => x.key,
              },
              {
                key: "q",
                head: "Quantity (AWS)",
                cell: (x) =>
                  x.quantity === null
                    ? "—"
                    : `${x.quantity.toLocaleString(undefined, { maximumFractionDigits: 3 })} ${x.quantityUnit ?? ""}`,
              },
              {
                key: "a",
                head: "Unblended",
                cell: (x) => money(x.amount, u),
                sort: (x) => x.amount,
              },
              {
                key: "n",
                head: "Net unblended",
                cell: (x) => money(x.costs?.NetUnblendedCost, u),
              },
              {
                key: "m",
                head: "Amortized",
                cell: (x) => money(x.costs?.AmortizedCost, u),
              },
              {
                key: "e",
                head: "",
                cell: (x) =>
                  x.estimated ? (
                    <span className="dk-note">estimated</span>
                  ) : null,
              },
            ]}
          />
        </Card>
      ))}
      <div className="dk-row even">
        {(["region", "account", "record_type"] as const).map((dim) => (
          <Card
            key={dim}
            title={
              dim === "region"
                ? "By Region"
                : dim === "account"
                  ? "By account"
                  : "By charge type"
            }
          >
            <ul className="dk-lines aws-timeline">
              {split(dim).map((m) => (
                <li key={m.key}>
                  <span>{m.key}</span>
                  <span className="mono">{money(m.amount, u)}</span>
                </li>
              ))}
              {split(dim).length === 0 && (
                <li className="dk-note">Not read for this month.</li>
              )}
            </ul>
          </Card>
        ))}
      </div>
    </div>
  );
}

// Increases with the evidence near them: AWS anomaly root causes, the service's biggest usage types, and resources of
// the types it bills that OpsX saw created or resized in the same window. Possible explanations, never proof.
export function Increases({ c }: { c: Cost }) {
  const u = c.summary.unit;
  if (!c.explanations.length)
    return (
      <EmptyState title="No clear increase">
        No service's last 7 days grew clearly against the 7 before (AWS's daily
        numbers). AWS anomalies, if any, are on the Summary.
      </EmptyState>
    );
  return (
    <div className="dk-page">
      {c.explanations.map((x) => (
        <Card
          key={x.service}
          title={x.service}
          tag={
            <span className="mono">
              {money(x.last7, u)} vs {money(x.prev7, u)} (7 days each)
            </span>
          }
          wide
        >
          <p className="dk-note">{x.verdict}</p>
          <div className="dk-row even">
            <div>
              <h3 className="dk-label">AWS anomaly detection</h3>
              {x.awsAnomalies.length === 0 ? (
                <p className="dk-note">No anomaly for this service.</p>
              ) : (
                <ul className="dk-lines aws-timeline">
                  {x.awsAnomalies.map((a, i) => (
                    <li key={i}>
                      <Tag tone="warn">AWS</Tag>
                      <span>
                        from {a.start} · {money(a.impact, u)} above expected
                        <span className="dk-note" style={{ display: "block" }}>
                          {a.causes
                            .map((r) =>
                              [r.usageType, r.region]
                                .filter(Boolean)
                                .join(" · "),
                            )
                            .join("; ")}
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              <h3 className="dk-label">Biggest usage types this month (AWS)</h3>
              <ul className="dk-lines aws-timeline">
                {x.topUsage.map((t) => (
                  <li key={t.usageType}>
                    <span className="mono">{t.usageType}</span>
                    <span>
                      {money(t.amount, u)}
                      {t.quantity !== null
                        ? ` · ${t.quantity.toLocaleString(undefined, { maximumFractionDigits: 2 })} ${t.unit ?? ""}`
                        : ""}
                    </span>
                  </li>
                ))}
                {x.topUsage.length === 0 && (
                  <li className="dk-note">Usage types not read yet.</li>
                )}
              </ul>
            </div>
            <div>
              <h3 className="dk-label">
                Resources OpsX saw change in the window (OpsX correlation)
              </h3>
              {x.changesNear.length === 0 ? (
                <p className="dk-note">
                  None of the resource types this service bills was created,
                  deleted or resized.
                </p>
              ) : (
                <ul className="dk-lines aws-timeline">
                  {x.changesNear.map((ch) => (
                    <li key={`${ch.resource_id}${ch.at}`}>
                      <Tag
                        tone={
                          ch.kind === "created"
                            ? "ok"
                            : ch.kind === "deleted"
                              ? "bad"
                              : "info"
                        }
                      >
                        {ch.kind}
                      </Tag>
                      <span>
                        {ch.row_id ? (
                          <Link to={`/aws/resource/${ch.row_id}`}>
                            {ch.name || ch.resource_id}
                          </Link>
                        ) : (
                          ch.name || ch.resource_id
                        )}
                        {ch.fields?.length
                          ? ` · ${ch.fields.slice(0, 4).join(", ")}`
                          : ""}
                      </span>
                      <span>{new Date(ch.at).toLocaleDateString()}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </Card>
      ))}
    </div>
  );
}

// Every cost figure OpsX shows, with its definition, scope, period and source, and how the differences between them
// break down. Engineers can reconcile Month to date, the service table, charge types, budgets and the forecast.
export function Reconcile({ c }: { c: Cost }) {
  const r = c.reconcile;
  const label = (id: string) => r.figures.find((f) => f.id === id)?.label ?? id;
  return (
    <div className="dk-page">
      <Card title="Each figure and what it means" wide>
        <DataTable
          rows={r.figures}
          rowKey={(f) => f.id}
          pageSize={30}
          columns={[
            { key: "l", head: "Figure", cell: (f) => <b>{f.label}</b> },
            {
              key: "v",
              head: "Amount",
              cell: (f) => (
                <span className="mono">{money(f.value, f.unit)}</span>
              ),
            },
            { key: "d", head: "Definition", cell: (f) => f.definition },
            { key: "s", head: "Scope", cell: (f) => f.scope },
            { key: "p", head: "Period", cell: (f) => f.period },
            {
              key: "o",
              head: "Source",
              cell: (f) => (
                <>
                  <Tag tone={f.kind === "aws" ? "info" : "unk"}>
                    {f.kind === "aws" ? "AWS" : "OpsX"}
                  </Tag>{" "}
                  <span className="mono dk-note">{f.source}</span>
                  {f.readAt && (
                    <span className="dk-note">
                      {" "}
                      · read {sinceAgo(f.readAt)}
                    </span>
                  )}
                </>
              ),
            },
          ]}
        />
      </Card>
      <Card
        title="Why the figures differ"
        tag={
          <span className="dk-note">OpsX arithmetic over AWS's numbers</span>
        }
        wide
      >
        {r.differences.length === 0 ? (
          <p className="dk-note">The figures agree to the cent.</p>
        ) : (
          <ul className="dk-lines aws-timeline">
            {r.differences.map((d) => (
              <li key={d.between.join("|")}>
                <Tag tone={Math.abs(d.remainder) < 0.01 ? "ok" : "warn"}>
                  {Math.abs(d.remainder) < 0.01
                    ? "Explained"
                    : "Partly explained"}
                </Tag>
                <span>
                  <b>
                    {label(d.between[0])} − {label(d.between[1])} ={" "}
                    {money(d.amount, c.summary.unit)}
                  </b>
                  {d.explained.map((e) => (
                    <span
                      key={e.part}
                      className="dk-note"
                      style={{ display: "block" }}
                    >
                      {e.part}: {money(e.amount, c.summary.unit)} · {e.why}
                    </span>
                  ))}
                  {Math.abs(d.remainder) >= 0.01 && (
                    <span className="dk-note" style={{ display: "block" }}>
                      Not explained by cost types:{" "}
                      {money(d.remainder, c.summary.unit)}
                    </span>
                  )}
                  <span className="dk-note" style={{ display: "block" }}>
                    {d.note}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        )}
        <p className="dk-note">
          This month so far: credits{" "}
          {money(r.components.credits, c.summary.unit)} · refunds{" "}
          {money(r.components.refunds, c.summary.unit)} · tax{" "}
          {money(r.components.tax, c.summary.unit)} · discounts{" "}
          {money(r.components.discounts, c.summary.unit)} (AWS record types).
        </p>
      </Card>
    </div>
  );
}

// What was used, what credits and refunds took off, and what remains, as AWS reports each part. Each budget is placed
// next to the figure it matches, so "$45.72 budget vs $0.00 Cost Explorer" explains itself.
function MoneyFlow({
  c,
  budgets,
  onReconcile,
}: {
  c: Cost;
  budgets: Array<{ name: string; actual: number | null; unit: string | null }>;
  onReconcile: () => void;
}) {
  const u = c.summary.unit;
  const after = c.reconcile.figures.find((f) => f.id === "after_credits");
  if (!after || after.value === null) return null;
  const k = c.reconcile.components;
  const used = c.summary.mtd;
  const steps = [
    {
      label: "Used (before credits)",
      v: used,
      from: 0,
      to: used,
      src: "Cost Explorer · by service",
    },
    ...(k.credits
      ? [
          {
            label: "Credits",
            v: k.credits,
            from: used + k.credits,
            to: used,
            src: "Cost Explorer · charge type Credit",
          },
        ]
      : []),
    ...(k.refunds
      ? [
          {
            label: "Refunds",
            v: k.refunds,
            from: used + k.credits + k.refunds,
            to: used + k.credits,
            src: "Cost Explorer · charge type Refund",
          },
        ]
      : []),
    {
      label: "After credits",
      v: after.value,
      from: 0,
      to: after.value,
      src: "OpsX sum of the lines above",
    },
  ];
  const max = Math.max(used, ...steps.map((x) => Math.abs(x.to)), 0.01);
  const near = (a: number, b: number) =>
    Math.abs(a - b) < Math.max(0.01, Math.abs(b) * 0.02);
  return (
    <Card
      title="What you used and what you pay, this month"
      tag={<span className="dk-note">AWS figures · unblended · {u}</span>}
      wide
    >
      <ul className="aws-flow">
        {steps.map((x) => (
          <li key={x.label} className={x.v < 0 ? "minus" : undefined}>
            <span className="aws-flow-l">{x.label}</span>
            <span className="aws-flow-track">
              <i
                style={{
                  left: `${(Math.max(0, Math.min(x.from, x.to)) / max) * 100}%`,
                  width: `${(Math.abs(x.to - x.from) / max) * 100}%`,
                }}
              />
            </span>
            <span className="aws-flow-v mono">{money(x.v, u)}</span>
            <span className="dk-note aws-flow-s">{x.src}</span>
          </li>
        ))}
      </ul>
      {budgets
        .filter((b) => b.actual !== null)
        .map((b) => (
          <p key={b.name} className="dk-note">
            Budget <b>{b.name}</b> counts {money(b.actual, b.unit ?? u)}:{" "}
            {near(b.actual!, used)
              ? "the same as usage before credits, so credits don't reduce it."
              : near(b.actual!, after.value!)
                ? "the same as the amount after credits."
                : "different from both figures. AWS Budgets updates on its own schedule and can use other cost types or filters."}{" "}
            <button type="button" className="aws-link" onClick={onReconcile}>
              Reconcile the figures
            </button>
          </p>
        ))}
    </Card>
  );
}
