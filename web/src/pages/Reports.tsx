import { useState } from "react";
import { FileText, Printer } from "lucide-react";
import { api, when } from "../api";
import { Badge, Empty, ErrorNote, Loading, PageHead, useLoad } from "../ui";
import { useInScope } from "../scope";
import { Topbar } from "../kit";
import { KpiSummary, type Kpis as KpiData } from "./Kpis";

// Reports. Primary question: "What did we deliver to this customer on this day, and what proves it?"
// Owner API: GET /api/reports/daily?customerId=&day=

interface Customer {
  id: string;
  name: string;
  timezone: string;
}
interface Item {
  id: string;
  kind: string;
  subject: string;
  value: number;
  unit: string;
  checks: number;
  healthy: number;
  degraded: number;
  broken: number;
  unknown: number;
  peak_mib: number | null;
  last_actual: string | null;
}
interface Report {
  customer: Customer & { status: string };
  day: string;
  from: string;
  to: string;
  expectedChecksPerItem: number;
  kinds: Record<string, { label: string }>;
  items: Item[];
  issues: Array<{
    id: string;
    title: string;
    condition: string;
    explanation: string;
    opened_at: string;
    closed_at: string | null;
  }>;
}

const today = (timeZone: string) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
const worst = (i: Item) =>
  i.broken
    ? "broken"
    : i.degraded
      ? "degraded"
      : i.unknown
        ? "unknown"
        : "healthy";

function View({ customerId, day }: { customerId: string; day: string }) {
  const { data, error } = useLoad(
    () => api.get<Report>(`/reports/daily?customerId=${customerId}&day=${day}`),
    [customerId, day],
  );
  if (error) return <ErrorNote error={error} />;
  if (!data) return <Loading />;
  const r = data;
  const inProgress = new Date(r.to).getTime() > Date.now();
  const totals = r.items.reduce(
    (t, i) => ({ checks: t.checks + i.checks, healthy: t.healthy + i.healthy }),
    { checks: 0, healthy: 0 },
  );
  return (
    <section className="card stack report">
      <div>
        <h2>
          {r.customer.name} — daily assurance report, {r.day}
        </h2>
        <p className="muted small">
          {when(r.from)} → {when(r.to)} ({r.customer.timezone})
          {inProgress && " · day in progress, partial"} · customer status{" "}
          {r.customer.status}
        </p>
      </div>
      {r.items.length === 0 ? (
        <p className="muted">
          No checks ran for this customer on this day, so nothing can be
          reported.
        </p>
      ) : (
        <>
          <p>
            <strong>
              {totals.checks
                ? Math.round((totals.healthy / totals.checks) * 1000) / 10
                : 0}
              %
            </strong>{" "}
            of {totals.checks.toLocaleString("en-US")} check results were
            Healthy across {r.items.length} expectations. Checks run every 5 min
            (about {r.expectedChecksPerItem} per expectation per full day).
          </p>
          <div className="flush-table">
            <table>
              <thead>
                <tr>
                  <th>Expectation</th>
                  <th>Expected</th>
                  <th>Healthy</th>
                  <th>Worst</th>
                  <th>Results</th>
                  <th>Latest</th>
                </tr>
              </thead>
              <tbody>
                {r.items.map((i) => (
                  <tr key={i.id}>
                    <td>
                      {r.kinds[i.kind]?.label ?? i.kind}
                      <div className="mono">{i.subject}</div>
                    </td>
                    <td className="small">
                      {i.value} {i.unit}
                    </td>
                    <td>{Math.round((i.healthy / i.checks) * 1000) / 10}%</td>
                    <td>
                      <Badge value={worst(i)} />
                    </td>
                    <td className="small">
                      {i.checks}
                      {i.unknown > 0 && (
                        <div className="muted">{i.unknown} unknown</div>
                      )}
                    </td>
                    <td className="small">
                      {i.last_actual ?? "—"}
                      {i.peak_mib !== null && (
                        <div className="muted">
                          peak {Math.round(i.peak_mib * 100) / 100} MiB
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      <h3>Issues during the day ({r.issues.length})</h3>
      {r.issues.length === 0 ? (
        <p className="muted small">None.</p>
      ) : (
        <div className="flush-table">
          <table>
            <thead>
              <tr>
                <th>State</th>
                <th>What</th>
                <th>Why</th>
                <th>Opened</th>
                <th>Resolved</th>
              </tr>
            </thead>
            <tbody>
              {r.issues.map((i) => (
                <tr key={i.id}>
                  <td>
                    <Badge value={i.condition} />
                  </td>
                  <td>{i.title}</td>
                  <td className="small">{i.explanation}</td>
                  <td className="small">{when(i.opened_at)}</td>
                  <td className="small">
                    {i.closed_at ? when(i.closed_at) : "still open"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="muted small">
        Evidence: OpsX check results (kept 30 days) from the customer's own
        Splunk. Generated {when(new Date().toISOString())}.
      </p>
    </section>
  );
}

function DailyReport({ customer }: { customer: Customer }) {
  const [day, setDay] = useState(today(customer.timezone));
  return (
    <div className="stack">
      <label className="field no-print" style={{ maxWidth: 260 }}>
        Day <span className="hint">({customer.timezone})</span>
        <input
          type="date"
          value={day}
          onChange={(e) => setDay(e.target.value)}
        />
      </label>
      <View customerId={customer.id} day={day} />
    </div>
  );
}

// --- Report library -------------------------------------------------------------------------------

interface ServiceReport {
  title: string;
  audience: string;
  period: { from: string; to: string; month: string; timeZone: string };
  package: string;
  kpis: {
    delivered: number | null;
    notVerified: number | null;
    notDelivered: number | null;
    issues: number;
    verifiedRecovered: number;
  };
  delivered: string[];
  wrong: Array<{
    at: string;
    text: string;
    state: string;
    cause: string | null;
    id: string;
  }>;
  planned: string[];
  rows: Array<Record<string, unknown>>;
}
interface HostReport {
  title: string;
  at: string;
  customers: Array<{
    name: string;
    total: number;
    reporting: number;
    late: string[];
    silent: string[];
    unknown: number;
    notWatched: string[];
  }>;
  rows: Array<Record<string, unknown>>;
}
interface Evidence {
  title: string;
  request: Record<string, unknown> & {
    report: {
      why: string[];
      impact: string[];
      during: string[];
      proof: string[];
    } | null;
  };
  trail: Array<{ at: string; actor_label: string; action: string }>;
  history: Array<{
    evaluated_at: string;
    condition: string;
    actual: string | null;
  }>;
}

export function downloadCsv(
  name: string,
  rows: Array<Record<string, unknown>>,
) {
  if (!rows.length) return;
  const cols = Object.keys(rows[0]);
  const q = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const text = [
    cols.map(q).join(","),
    ...rows.map((r) => cols.map((c) => q(r[c])).join(",")),
  ].join("\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: "text/csv" }));
  a.download = name;
  a.click();
}

export function Doc({
  kicker,
  title,
  sub,
  csv,
  children,
  footer,
}: {
  kicker: string;
  title: string;
  sub: string;
  csv?: () => void;
  children: React.ReactNode;
  // Where the numbers come from, when it is not OpsX's own check results.
  footer?: string;
}) {
  return (
    <section className="card stack report doc">
      <div className="section-head">
        <span
          className="small muted"
          style={{ fontWeight: 600, letterSpacing: "0.05em" }}
        >
          {kicker}
        </span>
        <span className="row no-print" style={{ gap: 8 }}>
          <button className="btn btn-sm" onClick={() => window.print()}>
            PDF
          </button>
          {csv && (
            <button className="btn btn-sm" onClick={csv}>
              CSV + evidence
            </button>
          )}
        </span>
      </div>
      <h2 style={{ fontSize: 22 }}>{title}</h2>
      <span className="small muted">{sub}</span>
      {children}
      <span className="small muted">
        {footer ??
          'Every number comes from OpsX check results. Periods without evidence are reported as "not verified", never as delivered.'}
      </span>
    </section>
  );
}

function ServiceDoc({ customer }: { customer: Customer }) {
  const { data, error } = useLoad(
    () => api.get<ServiceReport>(`/reports/service?customerId=${customer.id}`),
    [customer.id],
  );
  const kpis = useLoad(
    () =>
      data
        ? api.get<{ kpis: KpiData }>(
            `/kpis?customerId=${customer.id}&month=${data.period.month}`,
          )
        : Promise.resolve(null),
    [customer.id, data?.period.month],
  );
  if (error) return <ErrorNote error={error} />;
  if (!data) return <Loading />;
  const k = data.kpis;
  return (
    <Doc
      kicker="SERVICE REPORT"
      title={data.title}
      sub={`${new Date(data.period.from).toLocaleDateString()} – ${new Date(data.period.to).toLocaleDateString()} (${data.period.timeZone}) · ${data.package}`}
      csv={() =>
        downloadCsv(
          `${customer.name}-service-${data.period.month}.csv`,
          data.rows,
        )
      }
    >
      <div
        className="grid-kpi"
        style={{ gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))" }}
      >
        <div className="card kpi2">
          <span className="label">Delivered as promised</span>
          <span className="value tone-ok">{k.delivered ?? "—"}%</span>
        </div>
        <div className="card kpi2">
          <span className="label">Not verified (no evidence)</span>
          <span className="value tone-muted">{k.notVerified ?? "—"}%</span>
        </div>
        <div className="card kpi2">
          <span className="label">Issues · verified recovered</span>
          <span
            className={`value ${k.verifiedRecovered < k.issues ? "tone-warn" : "tone-ok"}`}
          >
            {k.verifiedRecovered} / {k.issues}
          </span>
        </div>
      </div>
      <div className="docsec">
        <h3>Assurance KPIs</h3>
        {kpis.data ? (
          <KpiSummary k={kpis.data.kpis} />
        ) : (
          <span className="muted">
            {kpis.error ? "KPIs could not be loaded." : "Loading KPIs…"}
          </span>
        )}
      </div>
      <div className="docsec">
        <h3>What we delivered</h3>
        {data.delivered.length ? (
          data.delivered.map((d) => <span key={d}>• {d}</span>)
        ) : (
          <span className="muted">
            No approved expectations in this period.
          </span>
        )}
      </div>
      <div className="docsec">
        <h3>What went wrong</h3>
        {data.wrong.length ? (
          data.wrong.map((w) => (
            <span key={w.id}>
              • {when(w.at)} — {w.text} ({w.state}
              {w.cause ? ` · cause: ${w.cause}` : ""})
            </span>
          ))
        ) : (
          <span className="muted">Nothing in this period.</span>
        )}
      </div>
      <div className="docsec">
        <h3>Planned work</h3>
        {data.planned.length ? (
          data.planned.map((p) => <span key={p}>• {p}</span>)
        ) : (
          <span className="muted">None.</span>
        )}
      </div>
    </Doc>
  );
}

function HostDoc() {
  const { data, error } = useLoad(() => api.get<HostReport>("/reports/hosts"));
  if (error) return <ErrorNote error={error} />;
  if (!data) return <Loading />;
  return (
    <Doc
      kicker="DAILY HOST REPORT"
      title={data.title}
      sub={`${when(data.at)} · internal`}
      csv={() =>
        downloadCsv(`host-report-${data.at.slice(0, 10)}.csv`, data.rows)
      }
    >
      {data.customers.length === 0 && (
        <span className="muted small">No approved hosts yet.</span>
      )}
      {data.customers.map((c) => (
        <div key={c.name} className="docsec">
          <h3>{c.name}</h3>
          <span>
            • {c.reporting} of {c.total} hosts reporting
            {c.late.length ? ` · ${c.late.length} late` : ""}
            {c.unknown ? ` · ${c.unknown} not verified (no fresh check)` : ""}
          </span>
          {c.silent.map((h) => (
            <span key={h} className="tone-bad">
              • not reporting: {h}
            </span>
          ))}
          {c.late.map((h) => (
            <span key={h} className="tone-warn">
              • late, needs a check: {h}
            </span>
          ))}
          {c.notWatched.length > 0 && (
            <span className="muted">
              • not watched (customer request): {c.notWatched.join(", ")}
            </span>
          )}
        </div>
      ))}
    </Doc>
  );
}

function EvidenceDoc({ id }: { id: string }) {
  const { data, error } = useLoad(
    () => api.get<Evidence>(`/reports/evidence/${id}`),
    [id],
  );
  if (error) return <ErrorNote error={error} />;
  if (!data) return <Loading />;
  const r = data.request;
  return (
    <Doc
      kicker="EVIDENCE PACK · AUDIT"
      title={data.title}
      sub={`${String(r.title)} · ${String(r.status)}`}
      csv={() =>
        downloadCsv(
          `${data.title}.csv`,
          data.trail as unknown as Array<Record<string, unknown>>,
        )
      }
    >
      {r.report &&
        (
          [
            ["Why · evidence", r.report.why],
            ["Impact", r.report.impact],
            ["During the window", r.report.during],
            ["Proof of success", r.report.proof],
          ] as const
        ).map(([h, list]) => (
          <div key={h} className="docsec">
            <h3>{h}</h3>
            {list.map((x) => (
              <span key={x}>• {x}</span>
            ))}
          </div>
        ))}
      <div className="docsec">
        <h3>Plan</h3>
        <span>{String(r.steps ?? "—")}</span>
        {r.rollback ? (
          <span className="muted">Rollback: {String(r.rollback)}</span>
        ) : null}
      </div>
      <div className="docsec">
        <h3>Decision trail</h3>
        {data.trail.map((t, i) => (
          <span key={i}>
            • {when(t.at)} — {t.action.replace("change.", "")} by{" "}
            {t.actor_label}
          </span>
        ))}
      </div>
      {data.history.length > 0 && (
        <div className="docsec">
          <h3>Proof · linked check results</h3>
          {data.history.slice(0, 12).map((h, i) => (
            <span key={i}>
              • {when(h.evaluated_at)} — {h.condition}
              {h.actual ? ` · ${h.actual}` : ""}
            </span>
          ))}
        </div>
      )}
    </Doc>
  );
}

type Pick =
  | { kind: "service" | "daily"; customer: Customer }
  | { kind: "hosts" }
  | { kind: "evidence"; id: string; label: string };

export function Reports() {
  const customers = useLoad(() => api.get<Customer[]>("/customers"));
  const changes = useLoad(() =>
    api.get<{
      requests: Array<{
        id: string;
        number: number;
        title: string;
        stage: string;
        customer_id: string | null;
      }>;
    }>("/changes"),
  );
  const [pick, setPick] = useState<Pick | null>(null);
  const inScope = useInScope();
  const list = (customers.data ?? []).filter((c) => inScope(c.id, true));
  const items: Array<{ key: string; title: string; sub: string; pick: Pick }> =
    [
      ...list.map((c) => ({
        key: `s:${c.id}`,
        title: `${c.name} · monthly service report`,
        sub: `customer-facing · ${new Date().toLocaleString([], { month: "long", year: "numeric" })}`,
        pick: { kind: "service" as const, customer: c },
      })),
      ...list.map((c) => ({
        key: `d:${c.id}`,
        title: `${c.name} · daily report`,
        sub: "internal · one customer day",
        pick: { kind: "daily" as const, customer: c },
      })),
      {
        key: "hosts",
        title: "Daily host report · all customers",
        sub: "internal · today",
        pick: { kind: "hosts" },
      },
      ...(changes.data?.requests ?? [])
        .filter((r) => inScope(r.customer_id))
        .slice(0, 5)
        .map((r) => ({
          key: `e:${r.id}`,
          title: `Evidence pack · CHG-${String(r.number).padStart(3, "0")}`,
          sub: `audit · ${r.title}`,
          pick: { kind: "evidence" as const, id: r.id, label: r.title },
        })),
    ];
  const keyOf = (p: Pick) =>
    p.kind === "hosts"
      ? "hosts"
      : p.kind === "evidence"
        ? `e:${p.id}`
        : `${p.kind === "service" ? "s" : "d"}:${p.customer.id}`;
  // A picked report of another customer is dropped when the scope changes.
  const current =
    (pick && items.some((i) => i.key === keyOf(pick)) ? pick : null) ??
    items[0]?.pick ??
    null;
  return (
    <>
      <Topbar crumbs={["Act", "Reports"]} />
      <PageHead
        title="Reports"
        sub="Proof for customers, managers and auditors — generated from evidence"
        actions={
          <button
            className="btn btn-primary"
            disabled
            title="Scheduled delivery by email is not built yet"
          >
            Schedule report (later)
          </button>
        }
      />
      <ErrorNote error={customers.error} />
      {!customers.data && !customers.error && <Loading />}
      {customers.data && list.length === 0 && (
        <Empty icon={<FileText size={22} />} title="No customers yet">
          Reports are built from check results. Add a customer and approve its
          baseline first.
        </Empty>
      )}
      {current && (
        <div className="split">
          <div
            className="side-col stack no-print"
            style={{ flex: "1 1 300px" }}
          >
            {items.map((it) => (
              <button
                key={it.key}
                type="button"
                className={`card pbcard${keyOf(current) === it.key ? " on" : ""}`}
                onClick={() => setPick(it.pick)}
              >
                <strong>{it.title}</strong>
                <span className="small muted">{it.sub}</span>
              </button>
            ))}
          </div>
          <div className="main-col" style={{ flex: "2 1 560px" }}>
            {current.kind === "service" && (
              <ServiceDoc customer={current.customer} />
            )}
            {current.kind === "daily" && (
              <DailyReport customer={current.customer} />
            )}
            {current.kind === "hosts" && <HostDoc />}
            {current.kind === "evidence" && <EvidenceDoc id={current.id} />}
          </div>
        </div>
      )}
    </>
  );
}
