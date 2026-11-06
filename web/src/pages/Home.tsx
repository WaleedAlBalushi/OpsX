import { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { ErrorNote, Loading, useLoad } from "../ui";
import {
  Bars,
  FactStrip,
  LimitBar,
  Progress,
  Section,
  Segmented,
  StateBadge,
  Topbar,
  dayLabel,
  timeLabel,
  toneOf,
} from "../kit";
import { LEVEL_LABEL, type Situation } from "./Situations";
import { ago } from "./Baseline";
import { usePortfolio } from "../portfolio";
import { useInScope, useScope } from "../scope";

// Overview. Primary question: "What needs attention now, and what can't OpsX verify?"
// Owner APIs: GET /api/control-tower?days=1|7|30, GET /api/monitoring-states

interface Row {
  id: string;
  name: string;
  status: string;
  telemetry: string | null;
  service: string | null;
  infrastructure: string | null;
  slo: number | null;
  sloResults: number;
  openIssues: number;
}
interface Data {
  days: number;
  recent: Array<{
    id: string;
    title: string;
    condition: string;
    at: string;
    what: string;
    customer: string | null;
  }>;
  kpis: {
    onPromise: number;
    checkedCustomers: number;
    slo: number | null;
    sloResults: number;
    openIssues: number;
    brokenIssues: number;
    visibilityGaps: number;
    evaluated: number;
  };
  customers: Row[];
  estate: Array<{
    id: string;
    name: string;
    customer_name: string | null;
    status: string;
    condition: string | null;
  }>;
  series: Array<{ bucket: string; percent: number | null; results: number }>;
  lastCheck: string | null;
}

const TARGET = 99;

// Today's use of the allowance closest to its limit (from the customer portfolio).
function LicenceCell({ id }: { id: string }) {
  const lic = usePortfolio().rows?.find((r) => r.id === id)?.licence;
  if (!lic)
    return (
      <span className="muted" title="No daily allowance approved">
        —
      </span>
    );
  if (lic.percent === null)
    return (
      <span className="muted" title="Today's use is not known now">
        ?
      </span>
    );
  return (
    <Link
      to="/telemetry/licence"
      className="licence-cell"
      style={{ textDecoration: "none" }}
      title={`${lic.index}: ${lic.usedMib?.toFixed(2)} of ${lic.approvedMib} MiB`}
    >
      <LimitBar
        value={lic.usedMib ?? 0}
        limit={lic.approvedMib}
        direction="max"
        scale={Math.max(lic.usedMib ?? 0, lic.approvedMib) * 1.1}
        label=""
        compact
        tone={
          lic.condition === "broken"
            ? "bad"
            : lic.condition === "degraded"
              ? "warn"
              : "ok"
        }
      />
      <span className={`mono tone-${toneOf(lic.condition)}`}>
        {lic.percent}%
      </span>
    </Link>
  );
}

// What to act on, worst first: one row per situation (alarms that share a cause), then setup steps.
interface States {
  counts: Record<
    | "not_reporting"
    | "cannot_evaluate"
    | "no_check"
    | "proposed"
    | "undecided"
    | "reporting",
    number
  >;
  notScheduled: number;
  undecided: {
    learning: number;
    eventDriven: number;
    searches: number;
    patterned: number;
  };
}

// Six separate answers, never merged: a gap in monitoring is not a failure, and neither is proof of health.
export function MonitoringStates({ customerId }: { customerId?: string }) {
  const { scope } = useScope();
  const only = customerId ?? scope;
  const { data } = useLoad(
    () =>
      api.get<States>(`/monitoring-states${only ? `?customerId=${only}` : ""}`),
    [only],
  );
  if (!data) return null;
  const c = data.counts;
  const u = data.undecided;
  const rows: Array<[string, number, string, string, string]> = [
    [
      "Not reporting correctly",
      c.not_reporting,
      "bad",
      "/issues",
      "Open issues",
    ],
    ["Cannot be evaluated", c.cannot_evaluate, "muted", "/coverage", "See why"],
    ["Approved, no working check", c.no_check, "warn", "/coverage", "See why"],
    ["Waiting for approval", c.proposed, "warn", "/telemetry", "Review"],
    [
      "Discovered, no decision",
      c.undecided,
      "muted",
      "/telemetry",
      [
        u.patterned && `${u.patterned} with a pattern`,
        u.eventDriven && `${u.eventDriven} event-driven`,
        u.learning && `${u.learning} still learning`,
        u.searches && `${u.searches} searches`,
      ]
        .filter(Boolean)
        .join(" · ") || "Review",
    ],
    ["Reporting correctly", c.reporting, "ok", "/telemetry", "Fresh evidence"],
  ];
  return (
    <Section
      title="What is monitored"
      sub="What OpsX can prove, and what it can't"
    >
      <div className="flush-table">
        <table>
          <thead>
            <tr>
              <th>State</th>
              <th>Count</th>
              <th>Next</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([label, n, tone, to, next]) => (
              <tr key={label}>
                <td>
                  <span
                    className={`dot bg-${n ? tone : "muted"}`}
                    aria-hidden="true"
                  />{" "}
                  {label}
                </td>
                <td className="mono">{n}</td>
                <td className="small">
                  {n ? <Link to={to}>{next}</Link> : "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {data.notScheduled > 0 && (
        <p className="small muted">
          {data.notScheduled} approved setting
          {data.notScheduled > 1 ? "s are" : " is"} not checked on a schedule.
        </p>
      )}
    </Section>
  );
}

function NeedsYou({
  checking,
  situations,
}: {
  checking: boolean;
  situations: Situation[] | null;
}) {
  const inScope = useInScope();
  const rows = usePortfolio().rows?.filter((r) => inScope(r.id, true));
  const open = (situations ?? []).filter((s) => inScope(s.customer_id));
  const items = [
    ...open.map((s) => ({
      key: s.id,
      tone: toneOf(s.condition),
      title: s.title,
      sub: `${s.customer_name ?? s.connection_name ?? "shared"} · ${s.open} alarm${s.open === 1 ? "" : "s"} · ${LEVEL_LABEL[s.root_level ?? ""] ?? "cause"} level · open ${ago(s.opened_at)}${s.acknowledged_at ? "" : " · not acknowledged"}`,
      to: `/issues/situations/${s.id}`,
      cta: "Why? →",
    })),
    ...(rows ?? [])
      .filter((r) => r.next)
      .map((r) => ({
        key: `setup:${r.id}`,
        tone: "info",
        title: r.next!.text,
        sub: `${r.name} · setup not finished`,
        to: r.next!.to,
        cta: "Do it →",
      })),
  ];
  return (
    <Section
      title="Needs you now"
      sub="Worst first · one row per shared cause"
      actions={
        open.length > 0 && (
          <Link className="small muted" to="/issues/situations">
            All situations →
          </Link>
        )
      }
    >
      {!situations && <Loading />}
      {situations && items.length === 0 && (
        <p className="small muted">
          {checking
            ? "Nothing needs you now: no open situation."
            : "Nothing is checked yet, so this list cannot be trusted."}
        </p>
      )}
      {items.slice(0, 5).map((it) => (
        <Link
          key={it.key}
          to={it.to}
          className="qrow"
          style={{ textDecoration: "none", padding: "9px 12px" }}
        >
          <span className={`dot bg-${it.tone}`} aria-hidden="true" />
          <span className="what">
            <span style={{ fontWeight: 500 }}>{it.title}</span>
            <small className="muted">{it.sub}</small>
          </span>
          <span className="why-link">{it.cta}</span>
        </Link>
      ))}
      {items.length > 5 && (
        <Link className="muted small" to="/issues/situations">
          +{items.length - 5} more →
        </Link>
      )}
    </Section>
  );
}

// Fill every bucket of the window, so hours/days without results show as gaps.
function buckets(d: Data) {
  const step = d.days === 1 ? 3_600_000 : 86_400_000;
  const now = Date.now();
  const start = Math.floor((now - d.days * 86_400_000) / step) * step + step;
  const out = [];
  for (let t = start; t <= now; t += step) {
    const hit = d.series.find((s) => {
      const b = new Date(s.bucket).getTime();
      return b >= t - step / 2 && b < t + step / 2;
    });
    const iso = new Date(t).toISOString();
    out.push({
      label: d.days === 1 ? timeLabel(iso) : dayLabel(iso),
      value: hit?.percent ?? null,
      tone:
        hit?.percent == null
          ? undefined
          : hit.percent >= TARGET
            ? ("ok" as const)
            : ("bad" as const),
    });
  }
  return out;
}

export function Home() {
  const [days, setDays] = useState<"1" | "7" | "30">("30");
  const { scope, customer } = useScope();
  const { data, error } = useLoad(
    () =>
      api.get<Data>(
        `/control-tower?days=${days}${scope ? `&customerId=${scope}` : ""}`,
      ),
    [days, scope],
  );
  const fresh = data?.lastCheck
    ? Date.now() - new Date(data.lastCheck).getTime() < 15 * 60_000
    : false;
  const span = days === "1" ? "24 h" : `${days} d`;
  const sit = useLoad(() =>
    api.get<{ situations: Situation[] }>("/situations"),
  );
  const inScope = useInScope();
  const open = (sit.data?.situations ?? []).filter((s) =>
    inScope(s.customer_id),
  );
  const broken = open.filter((s) => s.condition === "broken").length;
  // The answer to the page's question, in a few words.
  const verdict = !data
    ? ""
    : data.kpis.evaluated === 0
      ? "Nothing is checked yet"
      : !fresh
        ? "Checks are not current"
        : open.length
          ? `${open.length} situation${open.length > 1 ? "s" : ""} need${open.length > 1 ? "" : "s"} you`
          : data.kpis.onPromise === data.kpis.checkedCustomers
            ? data.kpis.visibilityGaps
              ? "Nothing needs you, some checks can't be verified"
              : "Everything OpsX checks is healthy"
            : "No situation open, some checks not Healthy";
  const points = data ? buckets(data) : [];
  return (
    <>
      <Topbar crumbs={["Work", "Overview"]} />
      <ErrorNote error={error || sit.error} />
      {!data && !error && <Loading />}
      {data && data.kpis.evaluated === 0 && (
        <Section
          title="Get OpsX ready"
          sub="Nothing is checked yet, so nothing below is proven."
        >
          <ol
            className="small"
            style={{ margin: 0, paddingLeft: 18, lineHeight: 1.9 }}
          >
            <li>
              <Link to="/customers">Add a customer</Link>
            </li>
            <li>
              <Link to="/connections/manage">
                Add a connection and run the Connection Doctor
              </Link>
            </li>
            <li>
              <Link to="/connections/manage">Run discovery</Link>
            </li>
            <li>
              <Link to="/customers">Approve the proposed baseline</Link> —
              checks start within 5 minutes
            </li>
          </ol>
        </Section>
      )}
      {data && (
        <>
          <section className="card stack verdict">
            <div className="meta">
              <StateBadge
                value={
                  data.kpis.evaluated === 0 || !fresh
                    ? "unknown"
                    : broken
                      ? "broken"
                      : open.length
                        ? "degraded"
                        : "healthy"
                }
                label={
                  data.kpis.evaluated === 0
                    ? "Not checked"
                    : !fresh
                      ? "Stale"
                      : undefined
                }
              />
              <span>
                {data.lastCheck
                  ? `Evidence ${fresh ? "fresh" : "stale"} · ${ago(data.lastCheck)}`
                  : "No evidence yet"}
              </span>
              <span>{customer ? customer.name : "All customers"}</span>
            </div>
            <h1>{verdict}</h1>
            <FactStrip
              facts={[
                {
                  label: "Customers healthy",
                  value: data.kpis.checkedCustomers
                    ? `${data.kpis.onPromise} of ${data.kpis.checkedCustomers}`
                    : "—",
                  note: "every check they have is Healthy",
                },
                {
                  label: "Open situations",
                  value: String(open.length),
                  note: `${data.kpis.openIssues} alarm${data.kpis.openIssues === 1 ? "" : "s"} · ${data.kpis.brokenIssues} broken`,
                },
                {
                  label: "Cannot verify now",
                  value: String(data.kpis.visibilityGaps),
                  note: `of ${data.kpis.evaluated} checks · Unknown, not broken`,
                },
              ]}
            />
            <div className="row" style={{ gap: 8 }}>
              {open[0] && (
                <Link
                  className="btn btn-primary"
                  to={`/issues/situations/${open[0].id}`}
                >
                  Open the worst situation
                </Link>
              )}
              <Link className="btn" to="/reports">
                Export report
              </Link>
            </div>
          </section>
          <div className="split">
            <Section
              className="main-col"
              style={{ alignSelf: "flex-start" }}
              title="Customers"
              sub="Three areas, never merged into one colour"
            >
              {data.customers.length === 0 ? (
                <p className="muted small">
                  No customers yet. <Link to="/customers">Add one</Link>.
                </p>
              ) : (
                <div className="flush-table">
                  <table>
                    <thead>
                      <tr>
                        <th>Customer</th>
                        <th>Telemetry</th>
                        <th>Infrastructure</th>
                        <th>Service</th>
                        <th title="Use of the daily allowance today">
                          Licence
                        </th>
                        <th>SLO · {span}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.customers.map((r) => (
                        <tr key={r.id}>
                          <td style={{ whiteSpace: "nowrap" }}>
                            <Link
                              to={`/customers/${r.id}`}
                              style={{
                                fontWeight: 600,
                                textDecoration: "none",
                              }}
                            >
                              {r.name}
                            </Link>
                            {r.status !== "live" && (
                              <div className="muted small">
                                {r.status} · no alerts
                              </div>
                            )}
                          </td>
                          <td>
                            <StateBadge value={r.telemetry ?? "none"} />
                          </td>
                          <td>
                            <StateBadge value={r.infrastructure ?? "none"} />
                          </td>
                          <td>
                            <StateBadge value={r.service ?? "none"} />
                          </td>
                          <td className="small">
                            <LicenceCell id={r.id} />
                          </td>
                          <td style={{ minWidth: 150 }}>
                            {r.slo === null ? (
                              <span className="muted small">no results</span>
                            ) : (
                              <span
                                className="row"
                                style={{
                                  gap: 8,
                                  alignItems: "center",
                                  flexWrap: "nowrap",
                                }}
                              >
                                <Progress
                                  percent={r.slo}
                                  tone={r.slo >= TARGET ? "ok" : "bad"}
                                />
                                <span className="mono" style={{ fontSize: 12 }}>
                                  {r.slo}%
                                </span>
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Section>
            <div className="side-col stack">
              <NeedsYou
                checking={data.kpis.evaluated > 0}
                situations={sit.data?.situations ?? (sit.error ? [] : null)}
              />
              <MonitoringStates />
              <Section title="What changed" sub="Last 24 hours">
                {data.recent.length === 0 ? (
                  <p className="small muted">No problem opened or closed.</p>
                ) : (
                  <div className="stack" style={{ gap: 6 }}>
                    {data.recent.map((r) => (
                      <Link
                        key={`${r.what}${r.id}`}
                        className="small"
                        to={`/issues/${r.id}`}
                      >
                        <span className={`mono tone-${toneOf(r.condition)}`}>
                          {r.what === "recovered" ? "Recovered" : "Opened"}
                        </span>{" "}
                        {r.title}
                        <span className="muted">
                          {" "}
                          · {r.customer ?? "shared"} · {ago(r.at)}
                        </span>
                      </Link>
                    ))}
                  </div>
                )}
              </Section>
              <Section
                title="Estate"
                sub="SIEM servers OpsX reads"
                actions={
                  <Link className="small muted" to="/infrastructure/map">
                    Map →
                  </Link>
                }
              >
                {data.estate.length === 0 && (
                  <p className="muted small">No Splunk connection yet.</p>
                )}
                {data.estate.map((e) => (
                  <Link
                    key={e.id}
                    to={`/infrastructure/${e.id}`}
                    className="qrow"
                    style={{ textDecoration: "none", padding: "9px 12px" }}
                  >
                    <span className="what">
                      <span style={{ fontWeight: 500 }}>{e.name}</span>
                      <small className="muted">
                        {e.customer_name ?? "shared"} · Splunk
                      </small>
                    </span>
                    <StateBadge value={e.condition ?? "unknown"} />
                  </Link>
                ))}
              </Section>
            </div>
          </div>

          <Section
            title={`Telemetry SLO · last ${span}`}
            sub={`% of source checks Healthy per ${days === "1" ? "hour" : "day"} · ${customer ? customer.name : "all customers"} · hatched = no checks ran (never counted as good)`}
            actions={
              <Segmented
                label="Time window"
                value={days}
                onChange={setDays}
                options={[
                  { key: "1", label: "24 h" },
                  { key: "7", label: "7 d" },
                  { key: "30", label: "30 d" },
                ]}
              />
            }
          >
            <Bars
              points={points}
              max={100}
              unit="%"
              height={150}
              lines={[
                { value: TARGET, label: `target ${TARGET}%`, tone: "muted" },
              ]}
              axis={[
                points[0]?.label ?? "",
                points[Math.floor(points.length / 2)]?.label ?? "",
                "now",
              ]}
              ariaLabel="Telemetry SLO per period"
            />
          </Section>
          <p className="muted small">
            From OpsX check results (every 5 min, kept 30 days).
          </p>
        </>
      )}
    </>
  );
}
