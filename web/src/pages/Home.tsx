import { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { ErrorNote, Loading, useLoad } from "../ui";
import {
  Bars,
  KpiCard,
  Progress,
  Section,
  Segmented,
  StateBadge,
  Topbar,
  dayLabel,
  timeLabel,
  toneOf,
} from "../kit";
import { ago } from "./Baseline";
import { usePortfolio } from "../portfolio";
import { useInScope, useScope } from "../scope";

// Home · Control Tower. Primary question: "Are we delivering what we promised — and what proves it?"
// Owner API: GET /api/control-tower?days=1|7|30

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

interface OpenIssue {
  id: string;
  customer_id: string | null;
  title: string;
  condition: string;
  customer_name: string | null;
  opened_at: string;
}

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
      className={`mono tone-${toneOf(lic.condition)}`}
      style={{ fontSize: 12, textDecoration: "none" }}
      title={`${lic.index}: ${lic.usedMib?.toFixed(2)} of ${lic.approvedMib} MiB`}
    >
      {lic.percent}%
    </Link>
  );
}

// The top three things to act on: worst open issues first, then missing setup steps.
function NeedsYou({ checking }: { checking: boolean }) {
  const issues = useLoad(() => api.get<{ open: OpenIssue[] }>("/issues"));
  const inScope = useInScope();
  const rows = usePortfolio().rows?.filter((r) => inScope(r.id, true));
  const open = (issues.data?.open ?? []).filter((i) => inScope(i.customer_id));
  const items: Array<{
    key: string;
    tone: string;
    title: string;
    sub: string;
    to: string;
    cta: string;
  }> = [
    ...open.map((i) => ({
      key: i.id,
      tone: toneOf(i.condition),
      title: i.title,
      sub: `${i.customer_name ?? "shared"} · open ${ago(i.opened_at)}`,
      to: `/issues/${i.id}`,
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
  ].slice(0, 3);
  const more = open.length + (rows ?? []).filter((r) => r.next).length - 3;
  return (
    <Section
      title="Needs you now"
      sub="Worst first · investigated by OpsX"
      actions={
        open.length > 0 && (
          <Link className="small muted" to="/issues">
            All {open.length} →
          </Link>
        )
      }
    >
      <ErrorNote error={issues.error} />
      {!issues.data && !issues.error && <Loading />}
      {issues.data && items.length === 0 && (
        <p className="small muted">
          {checking
            ? "Nothing needs you: no open issue and every customer is set up."
            : "Nothing is checked yet, so this list cannot be trusted."}
        </p>
      )}
      {items.map((it) => (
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
      {more > 0 && <span className="muted small">+{more} more waiting</span>}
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
  const points = data ? buckets(data) : [];
  return (
    <>
      <Topbar crumbs={["Workspace", "Control Tower"]} />
      <div className="page-head">
        <div>
          <h1>Control Tower{customer ? ` · ${customer.name}` : ""}</h1>
          <p className="muted" style={{ marginTop: 4 }}>
            {customer
              ? `Are we delivering what we promised ${customer.name} — and what proves it? Shared servers included.`
              : "Are we delivering what we promised — and what proves it? All customers."}
          </p>
        </div>
        <div className="row" style={{ gap: 8, alignItems: "center" }}>
          <span className="fresh" title="Newest check result">
            <span className={`dot ${fresh ? "bg-ok" : "bg-warn"}`} />
            {data?.lastCheck
              ? `Evidence ${fresh ? "fresh" : "stale"} · ${ago(data.lastCheck)}`
              : "No evidence yet"}
          </span>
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
          <Link className="btn btn-primary" to="/reports">
            Export report
          </Link>
        </div>
      </div>
      <ErrorNote error={error} />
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
          <div className="grid-kpi">
            <KpiCard
              label="Customers on promise"
              value={
                data.kpis.checkedCustomers
                  ? `${data.kpis.onPromise} / ${data.kpis.checkedCustomers}`
                  : "—"
              }
              note={
                data.kpis.checkedCustomers
                  ? data.kpis.onPromise === data.kpis.checkedCustomers
                    ? "every checked area is Healthy"
                    : "some have an area that is not Healthy"
                  : "no customer has approved checks yet"
              }
              to="/customers"
            />
            <KpiCard
              label={`Telemetry SLO · ${span}`}
              value={data.kpis.slo === null ? "—" : `${data.kpis.slo}%`}
              tone={
                data.kpis.slo === null
                  ? "muted"
                  : data.kpis.slo >= TARGET
                    ? "ok"
                    : "bad"
              }
              note={`of ${data.kpis.sloResults.toLocaleString("en-US")} source checks Healthy · target ${TARGET}%`}
              to="/telemetry"
            />
            <KpiCard
              label="Open issues"
              value={data.kpis.openIssues}
              tone={
                data.kpis.brokenIssues
                  ? "bad"
                  : data.kpis.openIssues
                    ? "warn"
                    : "fg"
              }
              note={`${data.kpis.brokenIssues} broken · each investigated by OpsX`}
              to="/issues"
            />
            <KpiCard
              label="Visibility gaps"
              value={data.kpis.visibilityGaps}
              tone={data.kpis.visibilityGaps ? "warn" : "fg"}
              note={`of ${data.kpis.evaluated} checks can't be verified now — not proven broken`}
              to="/issues"
            />
          </div>

          <div className="split">
            <Section
              className="main-col"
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
              <NeedsYou checking={data.kpis.evaluated > 0} />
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
            actions={<span className="muted small">Target {TARGET}%</span>}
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
