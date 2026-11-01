import { useState } from "react";
import { Link } from "react-router-dom";
import { Radio } from "lucide-react";
import { api } from "../api";
import { Empty, ErrorNote, Loading, PageHead, useLoad } from "../ui";
import { useInScope, useScope } from "../scope";
import { usePortfolio } from "../portfolio";
import { AllowanceEditor } from "./AllowanceEditor";
import {
  toneOf,
  Bars,
  Distribution,
  KpiCard,
  Progress,
  Section,
  StateBadge,
  Topbar,
  dayLabel,
} from "../kit";
import { ago } from "./Baseline";
import type { UsageWhy } from "./Why";

// Telemetry area: Sources · Ingestion & licence · SIEM health (one tab bar, as in the design canvas).

export const TELEMETRY_TABS = [
  { label: "Sources", to: "/telemetry" },
  { label: "Ingestion & licence", to: "/telemetry/licence" },
  { label: "SIEM health", to: "/telemetry/siem" },
];

interface Row {
  id: string;
  customer_id: string;
  customer_name: string;
  customer_status: string;
  timezone: string;
  kind: string;
  subject: string;
  value: number;
  condition: string | null;
  actual: string | null;
  explanation: string | null;
  detail: { silentMinutes?: number } | null;
  evaluated_at: string | null;
  stale: boolean | null;
  maintenance?: boolean;
  issue_id?: string | null;
}

const KIND: Record<string, string> = {
  telemetry_index: "Index",
  telemetry_host: "Host",
  telemetry_sourcetype: "Log type",
  telemetry_volume: "Volume within normal",
  telemetry_quality: "On time and well-formed",
  telemetry_forwarder: "Forwarder connected",
};
// Checks about data that stops completely; the others are visibility gaps (too little, late, mis-timed, lost forwarder).
const SILENCE = ["telemetry_index", "telemetry_host", "telemetry_sourcetype"];
const ORDER = ["broken", "degraded", "unknown", "healthy"];
const state = (r: Row) => (!r.condition || r.stale ? "unknown" : r.condition);
// What the row shows: maintenance and never-seen are told apart from plain Unknown.
const shownState = (r: Row): { value: string; label?: string } =>
  r.maintenance
    ? { value: "unknown", label: "Maintenance" }
    : !r.condition
      ? { value: "unknown", label: "Never seen" }
      : { value: state(r) };

function exportCsv(rows: Row[]) {
  const q = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const lines = [
    [
      "Source",
      "Kind",
      "Index",
      "Customer",
      "Condition",
      "Latest",
      "Threshold (min)",
      "Checked at",
    ]
      .map(q)
      .join(","),
    ...rows.map((r) =>
      [
        nameOf(r),
        KIND[r.kind],
        r.subject.split("/")[0],
        r.customer_name,
        shownState(r).label ?? state(r),
        r.actual,
        r.value,
        r.evaluated_at,
      ]
        .map(q)
        .join(","),
    ),
  ];
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob([lines.join("\n")], { type: "text/csv" }),
  );
  a.download = `opsx-host-reporting-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
}
const nameOf = (r: Row) =>
  r.kind === "telemetry_index"
    ? r.subject
    : r.subject.slice(r.subject.indexOf("/") + 1);

// --- Sources: "Is every expected source sending?" ----------------------------------------------

export function TelemetrySources() {
  const inScope = useInScope();
  const all = useLoad(() => api.get<Row[]>("/telemetry"));
  const error = all.error;
  const data = all.data?.filter((r) => inScope(r.customer_id, true));
  const [showHealthy, setShowHealthy] = useState(false);
  const gaps = (data ?? [])
    .filter((r) => r.kind.startsWith("telemetry_") && !SILENCE.includes(r.kind))
    .sort(
      (a, b) =>
        ORDER.indexOf(state(a)) - ORDER.indexOf(state(b)) ||
        a.subject.localeCompare(b.subject),
    );
  const sources = (data ?? [])
    .filter((r) => SILENCE.includes(r.kind))
    .sort(
      (a, b) =>
        ORDER.indexOf(state(a)) - ORDER.indexOf(state(b)) ||
        a.subject.localeCompare(b.subject),
    );
  const n = (s: string) => sources.filter((r) => state(r) === s).length;
  const shown = showHealthy
    ? sources
    : sources.filter((r) => state(r) !== "healthy");
  const tz = sources[0]?.timezone;
  return (
    <>
      <Topbar crumbs={["Telemetry", "Sources"]} tabs={TELEMETRY_TABS} />
      <PageHead
        title="Host Reporting"
        sub={`Every expected source, per host and log type${tz ? ` · ${tz}` : ""}. Stopped logs ≠ host down.`}
        actions={
          sources.length > 0 && (
            <button
              className="btn btn-primary"
              onClick={() => exportCsv(sources)}
            >
              Export .csv
            </button>
          )
        }
      />
      <ErrorNote error={error} />
      {!data && !error && <Loading />}
      {data && sources.length === 0 && (
        <Empty
          icon={<Radio size={22} />}
          title="No expected sources yet"
          action={
            <Link className="btn" to="/customers">
              Approve a baseline
            </Link>
          }
        >
          Run discovery on a customer's Splunk and approve its hosts and log
          types on the Baseline tab.
        </Empty>
      )}
      {sources.length > 0 && (
        <>
          <Section
            title={`${sources.length} expected sources`}
            actions={<span className="muted small">checked every 5 min</span>}
          >
            <Distribution
              parts={[
                { label: "Healthy", n: n("healthy"), tone: "ok" },
                { label: "Degraded", n: n("degraded"), tone: "warn" },
                { label: "Broken", n: n("broken"), tone: "bad" },
                { label: "Unknown", n: n("unknown"), tone: "muted" },
              ]}
            />
          </Section>
          <Section
            title={showHealthy ? "All sources" : "Needs attention"}
            actions={
              <label className="check small">
                <input
                  type="checkbox"
                  checked={showHealthy}
                  onChange={(e) => setShowHealthy(e.target.checked)}
                />{" "}
                Show healthy ({n("healthy")})
              </label>
            }
          >
            {shown.length === 0 ? (
              <p className="muted small">
                Every source is sending within its threshold.
              </p>
            ) : (
              <div className="flush-table">
                <table>
                  <thead>
                    <tr>
                      <th>Source</th>
                      <th>Customer</th>
                      <th>Condition</th>
                      <th>Last event</th>
                      <th>Threshold</th>
                      <th>Silence vs allowed</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((r) => {
                      const silent = r.detail?.silentMinutes;
                      return (
                        <tr key={r.id}>
                          <td>
                            <span className="mono">{nameOf(r)}</span>
                            <div className="muted small">
                              {KIND[r.kind]}
                              {r.kind !== "telemetry_index" &&
                                ` · ${r.subject.split("/")[0]}`}
                            </div>
                          </td>
                          <td className="small">{r.customer_name}</td>
                          <td>
                            <StateBadge {...shownState(r)} />
                          </td>
                          <td className="small">
                            {r.actual ?? "—"}
                            <div className="muted">
                              checked {ago(r.evaluated_at)}
                            </div>
                          </td>
                          <td className="small">{r.value} min</td>
                          <td style={{ minWidth: 120 }}>
                            {typeof silent === "number" ? (
                              <Progress
                                percent={(silent / r.value) * 100}
                                tone={
                                  silent > r.value
                                    ? "bad"
                                    : silent > r.value * 0.7
                                      ? "warn"
                                      : "ok"
                                }
                              />
                            ) : (
                              <span className="muted small">not measured</span>
                            )}
                          </td>
                          <td>
                            {state(r) !== "healthy" && (
                              <Link
                                className="why-link"
                                to={
                                  r.issue_id
                                    ? `/issues/${r.issue_id}`
                                    : "/issues"
                                }
                              >
                                Why? →
                              </Link>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Section>
          <Section
            title="Visibility gaps"
            sub="Data that still arrives, but too little, too late, with the wrong time, badly parsed — or a forwarder that stopped connecting"
          >
            {gaps.length === 0 ? (
              <p className="muted small">
                No volume, data-quality or forwarder checks approved yet.
                Discovery proposes them once an index has a few days of history;
                approve them on the customer's Baseline tab.
              </p>
            ) : (
              <div className="flush-table">
                <table>
                  <thead>
                    <tr>
                      <th>Check</th>
                      <th>Customer</th>
                      <th>Condition</th>
                      <th>Measured</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {gaps.map((r) => (
                      <tr key={r.id}>
                        <td>
                          <span className="mono">{r.subject}</span>
                          <div className="muted small">{KIND[r.kind]}</div>
                        </td>
                        <td className="small">{r.customer_name}</td>
                        <td>
                          <StateBadge {...shownState(r)} />
                        </td>
                        <td className="small" style={{ maxWidth: 520 }}>
                          {r.actual ?? "—"}
                          <div className="muted">
                            {r.explanation ?? "not checked yet"} · checked{" "}
                            {ago(r.evaluated_at)}
                          </div>
                        </td>
                        <td>
                          {state(r) !== "healthy" && (
                            <Link
                              className="why-link"
                              to={
                                r.issue_id ? `/issues/${r.issue_id}` : "/issues"
                              }
                            >
                              Why? →
                            </Link>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Section>
        </>
      )}
    </>
  );
}

// --- Ingestion & licence: "Is each customer inside the volume their package allows?" --------------

interface Licence {
  customer: { id: string; name: string; timezone: string };
  allowances: Array<{
    itemId: string;
    index: string;
    approvedMib: number;
    timeZone: string;
    connection: string | null;
    error: string | null;
    days: Array<{ day: string; mib: number | null }>;
    latest: {
      condition: string;
      actual: string | null;
      explanation: string;
      detail: { percent?: number; usedMib?: number; why?: UsageWhy };
      evaluated_at: string;
    } | null;
  }>;
}

// All customers: today's use of every allowance on one screen, closest to the limit first.
type Editing = { customerId: string; index?: string; used?: number | null };

function LicenceSummary() {
  const { rows, error, reload } = usePortfolio();
  const { setScope } = useScope();
  const [editing, setEditing] = useState<Editing | null>(null);
  if (error) return <ErrorNote error={error} />;
  if (!rows) return <Loading />;
  const list = [...rows].sort(
    (a, b) =>
      (b.licence?.percent ?? -1) - (a.licence?.percent ?? -1) ||
      a.name.localeCompare(b.name),
  );
  const measured = rows.filter((r) => r.licence?.percent != null);
  const over = measured.filter((r) => r.licence!.condition === "broken");
  const near = measured.filter((r) => r.licence!.condition === "degraded");
  return (
    <>
      <div className="grid-kpi">
        <KpiCard
          label="Over the allowance today"
          value={over.length}
          tone={over.length ? "bad" : "fg"}
          note={`of ${measured.length} customers measured now`}
        />
        <KpiCard
          label="Close to the limit"
          value={near.length}
          tone={near.length ? "warn" : "fg"}
          note="80% or more of today's allowance"
        />
        <KpiCard
          label="No allowance approved"
          value={rows.filter((r) => !r.licence).length}
          tone={rows.some((r) => !r.licence) ? "warn" : "fg"}
          note="usage cannot be judged without one"
        />
      </div>
      <Section
        title="Every customer today"
        sub="Measured by OpsX from each customer's own Splunk licence usage log · day resets at the customer's midnight"
      >
        <div className="flush-table">
          <table>
            <thead>
              <tr>
                <th>Customer</th>
                <th>Index</th>
                <th>Used today</th>
                <th style={{ minWidth: 180 }}>Of allowance</th>
                <th>Condition</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {list.map((r) => {
                const l = r.licence;
                return (
                  <tr key={r.id}>
                    <td style={{ fontWeight: 600, whiteSpace: "nowrap" }}>
                      {r.name}
                    </td>
                    <td className="mono">{l?.index ?? "—"}</td>
                    <td className="mono">
                      {!l
                        ? "—"
                        : l.usedMib === null
                          ? "not known now"
                          : `${Math.round(l.usedMib * 100) / 100} / ${l.approvedMib} MiB`}
                    </td>
                    <td>
                      {l?.percent != null ? (
                        <span
                          className="row"
                          style={{ gap: 8, flexWrap: "nowrap" }}
                        >
                          <Progress
                            percent={l.percent}
                            tone={toneOf(l.condition)}
                          />
                          <span className="mono" style={{ fontSize: 12 }}>
                            {l.percent}%
                          </span>
                        </span>
                      ) : (
                        <span className="muted small">
                          {l ? "result older than 15 min" : "—"}
                        </span>
                      )}
                    </td>
                    <td>
                      {l ? (
                        <StateBadge value={l.condition} />
                      ) : (
                        <button
                          type="button"
                          className="linkbtn small tone-warn"
                          onClick={() => setEditing({ customerId: r.id })}
                        >
                          Add the contracted allowance →
                        </button>
                      )}
                    </td>
                    <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                      {l && (
                        <span
                          className="row"
                          style={{
                            gap: 6,
                            justifyContent: "flex-end",
                            flexWrap: "nowrap",
                          }}
                        >
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() =>
                              setEditing({
                                customerId: r.id,
                                index: l.index,
                                used: l.usedMib,
                              })
                            }
                          >
                            Edit limit
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => setScope(r.id)}
                          >
                            30 days →
                          </button>
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Section>
      {editing && (
        <AllowanceEditor
          customerId={editing.customerId}
          index={editing.index}
          usedTodayMib={editing.used}
          onClose={() => setEditing(null)}
          onSaved={reload}
        />
      )}
    </>
  );
}

export function TelemetryLicence() {
  const { scope } = useScope();
  const portfolio = usePortfolio();
  const [editing, setEditing] = useState<Editing | null>(null);
  const customerId = scope ?? "";
  const lic = useLoad(
    () =>
      customerId
        ? api.get<Licence>(`/telemetry/licence?customerId=${customerId}`)
        : Promise.resolve(null),
    [customerId],
  );
  return (
    <>
      <Topbar
        crumbs={["Telemetry", "Ingestion & licence"]}
        tabs={TELEMETRY_TABS}
      />
      <PageHead
        title="Ingestion & licence"
        sub="Is each customer inside the volume their package allows — and is the number trustworthy?"
      />
      {!scope && <LicenceSummary />}
      <ErrorNote error={lic.error} />
      {scope && lic.loading && <Loading />}
      {lic.data && lic.data.allowances.length === 0 && (
        <Empty
          icon={<Radio size={22} />}
          title="No daily allowance approved for this customer"
        >
          Enter the contracted daily allowance, with where the number comes
          from. OpsX then measures usage from the customer's own Splunk.
          <div style={{ marginTop: 12 }}>
            <button
              className="btn btn-primary"
              onClick={() => setEditing({ customerId })}
            >
              Add allowance
            </button>
          </div>
        </Empty>
      )}
      {lic.data?.allowances.map((a) => {
        const today = a.days[a.days.length - 1];
        const measured = a.days.filter((d) => d.mib !== null);
        const over = measured.filter((d) => d.mib! >= a.approvedMib).length;
        const why = a.latest?.detail?.why;
        const used = a.latest?.detail?.usedMib ?? today?.mib ?? null;
        const percent =
          a.latest?.detail?.percent ??
          (used !== null ? (used / a.approvedMib) * 100 : null);
        return (
          <div key={a.itemId} className="stack">
            <div className="grid-kpi">
              <KpiCard
                label="Used today"
                value={
                  used === null
                    ? "—"
                    : `${Math.round(used * 100) / 100} / ${a.approvedMib} MiB`
                }
                tone={
                  percent === null
                    ? "muted"
                    : percent >= 100
                      ? "bad"
                      : percent >= 80
                        ? "warn"
                        : "ok"
                }
                note={`${percent === null ? "not measured" : `${Math.floor(percent * 100) / 100}%`} · resets 00:00 ${a.timeZone}`}
              />
              <KpiCard
                label="Days over allowance"
                value={`${over} / ${measured.length}`}
                tone={over ? "bad" : "fg"}
                note="in the last 30 days with data"
              />
              <KpiCard
                label="Latest check"
                value={<StateBadge value={a.latest?.condition ?? "unknown"} />}
                note={
                  a.latest
                    ? `checked ${ago(a.latest.evaluated_at)}`
                    : "not checked yet"
                }
              />
              <KpiCard
                label="Days without data"
                value={a.days.filter((d) => d.mib === null).length}
                tone="muted"
                note="hatched in the chart — not zero"
              />
            </div>
            <div className="split">
              <Section
                className="main-col"
                title={`${lic.data!.customer.name} · daily ingestion, last 30 days`}
                sub={`MiB per customer day (${a.timeZone}) · index ${a.index} · allowance ${a.approvedMib} MiB`}
                actions={
                  <span
                    className="row"
                    style={{ gap: 8, alignItems: "center" }}
                  >
                    <StateBadge value={a.latest?.condition ?? "unknown"} />
                    <button
                      className="btn btn-sm"
                      onClick={() =>
                        setEditing({
                          customerId,
                          index: a.index,
                          used: a.latest?.detail?.usedMib ?? today?.mib ?? null,
                        })
                      }
                    >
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
                  <Bars
                    points={a.days.map((d) => ({
                      label: d.day,
                      value: d.mib,
                      tone:
                        d.mib === null
                          ? undefined
                          : d.mib >= a.approvedMib
                            ? "bad"
                            : d.mib >= a.approvedMib * 0.8
                              ? "warn"
                              : "info",
                    }))}
                    unit="MiB"
                    height={220}
                    lines={[
                      { value: a.approvedMib, label: "allowance", tone: "bad" },
                      {
                        value: a.approvedMib * 0.8,
                        label: "80%",
                        tone: "warn",
                      },
                    ]}
                    axis={[
                      dayLabel(a.days[0]?.day ?? ""),
                      dayLabel(
                        a.days[Math.floor(a.days.length / 2)]?.day ?? "",
                      ),
                      `today ${dayLabel(today?.day ?? "")}`,
                    ]}
                    ariaLabel="MiB per day"
                  />
                )}
              </Section>
              <Section className="side-col" title="Top contributors today">
                {why ? (
                  <>
                    {why.sourcetypes.map((t) => (
                      <div key={t.name} className="stack" style={{ gap: 4 }}>
                        <span
                          className="row small"
                          style={{ justifyContent: "space-between", gap: 8 }}
                        >
                          <span className="mono">{t.name}</span>
                          <span>
                            {t.todayMib} MiB · {t.sharePercent}%
                          </span>
                        </span>
                        <Progress percent={t.sharePercent} />
                      </div>
                    ))}
                    <p
                      className="small"
                      style={{
                        borderTop: "1px solid var(--border)",
                        paddingTop: 10,
                      }}
                    >
                      {why.summary}
                    </p>
                  </>
                ) : (
                  <p className="muted small">
                    {percent !== null && percent >= 80
                      ? "No breakdown stored yet — open the ingestion issue and re-run the investigation."
                      : "OpsX breaks usage down by source when the allowance reaches 80%. Today is below that."}
                  </p>
                )}
                <Link className="btn btn-sm" to="/issues">
                  Open the ingestion issue →
                </Link>
              </Section>
            </div>
          </div>
        );
      })}
      <p className="muted small">
        Source: Splunk license_usage.log on the customer's Splunk, index →
        customer from discovery. Days follow the customer's time zone.
      </p>
      {editing && (
        <AllowanceEditor
          customerId={editing.customerId}
          index={editing.index}
          usedTodayMib={editing.used}
          onClose={() => setEditing(null)}
          onSaved={() => {
            lic.reload();
            portfolio.reload();
          }}
        />
      )}
    </>
  );
}

// --- SIEM health: "Can our SIEMs receive, index and search — apart from any one customer?" -------

interface Siem {
  id: string;
  name: string;
  host: string;
  status: string;
  customer_id: string | null;
  customer_name: string | null;
  last_test_at: string | null;
  health: {
    condition: string;
    explanation: string;
    notGreen?: Array<{ name: string; health: string; reasons: string[] }>;
  } | null;
  health_at: string | null;
  resources: {
    hosts: Array<{
      host: string;
      cpuPercent: number | null;
      memUsedMb: number | null;
      memTotalMb: number | null;
      partitions: Array<{
        mount: string;
        availableMb: number | null;
        capacityMb: number | null;
      }>;
    }>;
    error?: string;
    queueFillPercent?: number | null;
    forwarders?: Array<{ name: string; last: string }>;
    pipelineError?: string;
  } | null;
  problems: Array<{
    id: string;
    opened_at: string;
    closed_at: string | null;
    condition: string;
    evidence: string;
    explanation: string;
  }> | null;
}

const fresh = (iso: string | null, min = 15) =>
  !!iso && Date.now() - new Date(iso).getTime() < min * 60_000;

function Meter2({
  label,
  value,
  text,
  warnAt = 80,
  badAt = 90,
}: {
  label: string;
  value: number | null;
  text: string;
  warnAt?: number;
  badAt?: number;
}) {
  return (
    <div className="stack" style={{ gap: 4 }}>
      <span className="row small" style={{ justifyContent: "space-between" }}>
        <span className="muted">{label}</span>
        <span>{text}</span>
      </span>
      {value !== null && (
        <Progress
          percent={value}
          tone={value >= badAt ? "bad" : value >= warnAt ? "warn" : "ok"}
        />
      )}
    </div>
  );
}

export function TelemetrySiem() {
  const inScope = useInScope();
  const all = useLoad(() => api.get<Siem[]>("/infrastructure"));
  const error = all.error;
  const data = all.data?.filter((s) => inScope(s.customer_id));
  const cond = (s: Siem) =>
    fresh(s.health_at) ? (s.health?.condition ?? "unknown") : "unknown";
  const reachable = (s: Siem) =>
    fresh(s.health_at) && s.health?.condition !== "unknown";
  const fwd = (s: Siem) => {
    const all = s.resources?.forwarders ?? [];
    return { all, up: all.filter((f) => fresh(f.last)) };
  };
  const totals = (data ?? []).reduce(
    (t, s) => ({ up: t.up + fwd(s).up.length, all: t.all + fwd(s).all.length }),
    { up: 0, all: 0 },
  );
  const problems = (data ?? [])
    .flatMap((s) => (s.problems ?? []).map((p) => ({ ...p, siem: s })))
    .sort((a, b) => b.opened_at.localeCompare(a.opened_at));
  return (
    <>
      <Topbar crumbs={["Telemetry", "SIEM health"]} tabs={TELEMETRY_TABS} />
      <PageHead
        title="SIEM health"
        sub="Are our SIEMs able to receive, index and search — separately from any one customer?"
      />
      <ErrorNote error={error} />
      {!data && !error && <Loading />}
      {data && (
        <>
          <div className="grid-kpi">
            <KpiCard
              label="SIEM instances"
              value={data.length}
              note="Splunk servers OpsX reads"
            />
            <KpiCard
              label="Reachable by OpsX"
              value={`${data.filter(reachable).length} / ${data.length}`}
              tone={data.every(reachable) ? "ok" : "warn"}
              note="REST read-only role · read in the last 15 min"
            />
            <KpiCard
              label="Forwarders connected"
              value={totals.all ? `${totals.up} / ${totals.all}` : "—"}
              tone={totals.all && totals.up < totals.all ? "bad" : "fg"}
              note={
                totals.all
                  ? totals.up < totals.all
                    ? `${totals.all - totals.up} not seen in 15 min`
                    : "all seen in the last 15 min"
                  : "none seen in 24 h — data may arrive by HEC"
              }
            />
            <KpiCard
              label="Not healthy"
              value={
                data.filter((s) => ["broken", "degraded"].includes(cond(s)))
                  .length
              }
              tone={
                data.some((s) => ["broken", "degraded"].includes(cond(s)))
                  ? "bad"
                  : "fg"
              }
              note="red or yellow in Splunk's health report"
            />
          </div>
          <div
            className="grid2"
            style={{
              gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))",
            }}
          >
            {data.map((s) => {
              const h = s.resources?.hosts[0];
              const mem =
                h?.memUsedMb != null && h.memTotalMb
                  ? (h.memUsedMb / h.memTotalMb) * 100
                  : null;
              const disk =
                h?.partitions.find((p) => p.mount === "/") ?? h?.partitions[0];
              const diskUsed =
                disk?.capacityMb && disk.availableMb !== null
                  ? ((disk.capacityMb - disk.availableMb) / disk.capacityMb) *
                    100
                  : null;
              const f = fwd(s);
              const down = f.all.filter((x) => !fresh(x.last));
              return (
                <section
                  key={s.id}
                  className={`card stack tone-border-${toneOf(cond(s))}`}
                >
                  <div className="section-head">
                    <div>
                      <h2>{s.name} (Splunk)</h2>
                      <p className="muted small">
                        {s.customer_name ?? "shared"} · {s.host}
                      </p>
                    </div>
                    <StateBadge value={cond(s)} />
                  </div>
                  <Meter2
                    label={`Disk ${disk?.mount ?? ""}`}
                    value={diskUsed}
                    text={
                      disk?.availableMb != null
                        ? `${Math.round(diskUsed ?? 0)}% used · ${(disk.availableMb / 1024).toFixed(1)} GB free`
                        : "not reported"
                    }
                  />
                  <Meter2
                    label="Indexing queue"
                    value={s.resources?.queueFillPercent ?? null}
                    text={
                      s.resources?.queueFillPercent != null
                        ? `${s.resources.queueFillPercent}% full`
                        : s.resources?.pipelineError
                          ? "not readable"
                          : "not reported"
                    }
                    warnAt={60}
                    badAt={90}
                  />
                  <Meter2
                    label="CPU"
                    value={h?.cpuPercent ?? null}
                    text={
                      h?.cpuPercent != null
                        ? `${h.cpuPercent}%`
                        : "not reported"
                    }
                  />
                  <Meter2
                    label="Memory"
                    value={mem}
                    text={mem !== null ? `${Math.round(mem)}%` : "not reported"}
                  />
                  <div className="kvrows">
                    <span>Forwarders</span>
                    <span>
                      {f.all.length
                        ? `${f.up.length} / ${f.all.length}${down.length ? ` · ${down.map((d) => d.name).join(", ")} down` : ""}`
                        : "none seen · HEC or local input"}
                    </span>
                    <span>Health report</span>
                    <span>
                      {s.health?.notGreen?.length
                        ? s.health.notGreen
                            .map((n) => `${n.name} (${n.health})`)
                            .join(", ")
                        : s.health
                          ? "all features green"
                          : "not read yet"}
                    </span>
                    <span>OpsX link</span>
                    <span className={reachable(s) ? "" : "tone-warn"}>
                      {reachable(s)
                        ? `REST ok · ${ago(s.health_at)}`
                        : s.health_at
                          ? `last read ${ago(s.health_at)}`
                          : "not read yet"}
                    </span>
                  </div>
                  <Link
                    className="why-link"
                    to={`/infrastructure/${s.id}`}
                    style={{ width: "fit-content" }}
                  >
                    Why? CPU · RAM · disk →
                  </Link>
                </section>
              );
            })}
          </div>
          <Section
            title="SIEM problems · last 24 h"
            sub="Shared SIEM problems stay at SIEM level. If OpsX cannot reach a SIEM, its customers show Unknown — not Broken."
          >
            {problems.length === 0 ? (
              <p className="muted small">None in the last 24 h.</p>
            ) : (
              <div className="flush-table">
                <table>
                  <tbody>
                    {problems.map((p) => (
                      <tr key={p.id}>
                        <td className="mono">
                          {new Date(p.opened_at).toLocaleTimeString([], {
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </td>
                        <td>{p.siem.name}</td>
                        <td className="small">
                          <Link to={`/issues/${p.id}`}>
                            {p.explanation.length > 110
                              ? `${p.explanation.slice(0, 110)}…`
                              : p.explanation}
                          </Link>
                        </td>
                        <td>
                          <StateBadge
                            value={
                              p.closed_at
                                ? "healthy"
                                : p.evidence === "integration_failed"
                                  ? "unknown"
                                  : p.condition
                            }
                            label={
                              p.closed_at
                                ? "Recovered"
                                : p.evidence === "integration_failed"
                                  ? "Integration failed"
                                  : undefined
                            }
                          />
                        </td>
                        <td className="small muted">
                          {p.siem.customer_name
                            ? `customer impact: ${p.siem.customer_name}`
                            : "shared — customers show Unknown, not Broken"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Section>
        </>
      )}
    </>
  );
}
