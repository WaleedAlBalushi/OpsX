import { useRef, useState } from "react";
import { openReport } from "../app/report/generate";
import { useReportFacts } from "../app/report/source";
import { api, when } from "../api";
import { Badge, ErrorNote, Loading, useLoad } from "../ui";
import { useScope } from "../scope";
import { Bars } from "../kit";

// Reports. Primary question: "What did we deliver to this customer on this day, and what proves it?"
// Owner API: GET /api/reports/daily?customerId=&day=

export interface Customer {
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

export function DailyReport({ customer }: { customer: Customer }) {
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
  const box = useRef<HTMLElement>(null);
  useReportFacts({ title, kind: kicker.charAt(0) + kicker.slice(1).toLowerCase(), filters: [], summary: null });
  return (
    <section ref={box} className="card stack report doc">
      <div className="section-head no-print">
        {/* Sentence case: kickers are written in capitals by the callers. */}
        <span className="small muted" style={{ fontWeight: 500 }}>
          {kicker.charAt(0) + kicker.slice(1).toLowerCase()}
        </span>
        <span className="row no-print" style={{ gap: 8 }}>
          <button className="btn btn-sm btn-primary" onClick={() => openReport({ root: box.current })}>
            Report
          </button>
          {csv && (
            <button className="btn btn-sm" onClick={csv}>
              CSV
            </button>
          )}
        </span>
      </div>
      <h2 className="no-print" style={{ fontSize: 22 }}>{title}</h2>
      <span className="small muted">{sub}</span>
      {children}
      <span className="small muted">
        {footer ??
          'Every number comes from OpsX check results. Periods without evidence are reported as "not verified", never as delivered.'}
      </span>
    </section>
  );
}

export function HostDoc() {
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

export function EvidenceDoc({ id }: { id: string }) {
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

// "Which sources stopped, when, for how long, and is recovery proven?"
export type GapCustomer = Customer;

export type ReportKey = "service" | "gaps" | "operations" | "daily" | "ingestion" | "coverage" | "hosts" | "evidence" | "aws";

export const CATALOG: Array<{ key: ReportKey; title: string; sub: string; group: string; customer?: boolean; period?: boolean }> = [
  { key: "gaps", group: "Telemetry", title: "Host not reporting", sub: "Which sources stopped, when, and for how long", customer: true, period: true },
  { key: "ingestion", group: "Ingestion", title: "Ingestion & licensing", sub: "Daily use against each allowance, last 30 days" },
  { key: "operations", group: "Splunk", title: "Operational health", sub: "Splunk problems, unknown periods and verified recoveries", customer: true, period: true },
  { key: "coverage", group: "Monitoring", title: "Monitoring coverage", sub: "What OpsX could and couldn't verify" },
  { key: "aws", group: "AWS", title: "AWS accounts", sub: "Coverage, inventory, monthly cost, findings, changes and AWS issues" },
  { key: "evidence", group: "Audit", title: "Investigation evidence", sub: "One investigation or one change, with its proof" },
  { key: "service", group: "Customer", title: "Monthly service report", sub: "Customer-facing summary of the month", customer: true },
  { key: "daily", group: "Internal", title: "Daily report", sub: "One customer day", customer: true },
  { key: "hosts", group: "Internal", title: "Daily host report", sub: "All customers, today" },
];

interface FleetDays {
  allowances: Array<{ id: string; customer: string; index: string; allowedMib: number; days: Array<{ day: string; mib: number | null }> }>;
}

// Ingestion over a period, as a report: one row per day and allowance. The live analysis stays in Ingestion & Licensing.
export function IngestionDoc() {
  const { scope } = useScope();
  const { data, error } = useLoad(() => api.get<FleetDays>(`/ingestion/fleet${scope ? `?customerId=${scope}` : ""}`), [scope]);
  if (error) return <ErrorNote error={error} />;
  if (!data) return <Loading />;
  const rows = data.allowances.flatMap((a) =>
    a.days.map((d) => ({ customer: a.customer, index: a.index, day: d.day, usedMib: d.mib, allowanceMib: a.allowedMib, over: d.mib !== null && d.mib > a.allowedMib })),
  );
  return (
    <Doc
      kicker="INGESTION & LICENSING"
      title="Daily use against approved allowances, last 30 days"
      sub="From OpsX's allowance checks. A day without a check is reported as not measured, never as zero."
      csv={() => downloadCsv("ingestion-30d.csv", rows)}
    >
      {data.allowances.map((a) => {
        const over = a.days.filter((d) => d.mib !== null && d.mib > a.allowedMib).length;
        const missing = a.days.filter((d) => d.mib === null).length;
        return (
          <section key={a.id} className="stack" style={{ gap: 6 }}>
            <h3 style={{ fontSize: 15 }}>{a.customer} · {a.index}</h3>
            <p className="small" style={{ margin: 0 }}>
              {over ? `Over the allowance on ${over} day${over > 1 ? "s" : ""}.` : "Within the allowance every measured day."} {missing ? `${missing} day${missing > 1 ? "s" : ""} not measured.` : ""}
            </p>
            <Bars
              points={a.days.map((d) => ({ label: d.day, value: d.mib, tone: d.mib !== null && d.mib > a.allowedMib ? "bad" : "info" }))}
              unit="MiB"
              height={110}
              lines={[{ value: a.allowedMib, label: "allowance", tone: "bad" }]}
              axis={a.days.length ? [a.days[0]!.day, a.days[a.days.length - 1]!.day] : undefined}
              ariaLabel={`Daily use of ${a.index}`}
            />
          </section>
        );
      })}
      {!data.allowances.length && <p className="muted small">No allowance approved.</p>}
    </Doc>
  );
}

interface AwsReport {
  days: number;
  accounts: Array<{
    id: string;
    name: string;
    accountId: string | null;
    regions: string[];
    coverage: Array<{ state: string; n: number; missing: string[] }>;
    inventory: Array<{ category: string | null; type: string; n: number }>;
    findings: Array<{ type: string; severity: string | null; n: number }>;
    changes: Array<{ kind: string; source: string; n: number }>;
    issues: Array<{ title: string; condition: string; opened_at: string; closed_at: string | null }>;
  }>;
  cost: Array<{ billing: string; period: string; key: string; amount: number; unit: string; estimated: boolean }>;
  budgetIssues: Array<{ title: string; condition: string; opened_at: string; closed_at: string | null }>;
}

const money = (n: number, unit: string) => `${n.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${unit}`;

// AWS accounts over a period. Every number is an AWS read (or a count of them); what OpsX couldn't read is listed
// first, so a short list is never mistaken for a complete account.
export function AwsDoc() {
  const [days, setDays] = useState(30);
  const { data, error } = useLoad(() => api.get<AwsReport>(`/reports/aws?days=${days}`), [days]);
  if (error) return <ErrorNote error={error} />;
  if (!data) return <Loading />;
  const months = [...new Set(data.cost.map((c) => c.period))];
  const parts = [...new Set(data.cost.map((c) => c.key))];
  return (
    <Doc
      kicker="AWS ACCOUNTS"
      title={`AWS accounts, last ${data.days} days`}
      sub="From OpsX's read-only AWS collection. Coverage first: a type OpsX couldn't read isn't counted as zero."
      footer="Inventory, findings and changes: OpsX's AWS discovery (AWS APIs and CloudTrail). Cost: AWS Cost Explorer by record type, as AWS reported it."
      csv={() =>
        downloadCsv(
          `aws-${data.days}d.csv`,
          data.accounts.flatMap((a) => a.inventory.map((i) => ({ account: a.name, category: i.category ?? "", type: i.type, count: i.n }))),
        )
      }
    >
      <div className="row" style={{ gap: 6 }}>
        {[7, 30, 90].map((d) => (
          <button key={d} type="button" className={`btn btn-sm${d === days ? " btn-primary" : ""}`} onClick={() => setDays(d)}>
            {d} days
          </button>
        ))}
      </div>
      {data.accounts.length === 0 && <p className="muted small">No AWS account connected.</p>}
      {data.accounts.map((a) => {
        const unread = a.coverage.filter((c) => c.state !== "complete");
        return (
          <section key={a.id} className="stack" style={{ gap: 8 }}>
            <h3 style={{ fontSize: 15 }}>
              {a.name} {a.accountId ? `· ${a.accountId}` : ""} · {a.regions.join(", ")}
            </h3>
            <p className="small" style={{ margin: 0 }}>
              <strong>Coverage.</strong>{" "}
              {a.coverage.map((c) => `${c.n} ${c.state.replace("_", " ")}`).join(" · ") || "never read"}
              {unread.some((c) => c.missing.length) &&
                ` · missing permissions: ${[...new Set(unread.flatMap((c) => c.missing))].join(", ")}`}
            </p>
            <div className="flush-table">
              <table>
                <thead>
                  <tr><th>Category</th><th>Type</th><th className="num">Resources</th></tr>
                </thead>
                <tbody>
                  {a.inventory.map((i) => (
                    <tr key={i.type}><td>{i.category ?? "—"}</td><td>{i.type.replace(/_/g, " ")}</td><td className="num">{i.n}</td></tr>
                  ))}
                  {!a.inventory.length && <tr><td colSpan={3} className="muted">Nothing read yet.</td></tr>}
                </tbody>
              </table>
            </div>
            <p className="small" style={{ margin: 0 }}>
              <strong>Active findings.</strong>{" "}
              {a.findings.length ? a.findings.map((f) => `${f.n} ${f.severity ?? "unrated"} (${f.type.replace("_finding", "").replace(/_/g, " ")})`).join(" · ") : "none read (a security service that isn't enabled can't report any)"}
            </p>
            <p className="small" style={{ margin: 0 }}>
              <strong>Configuration changes.</strong>{" "}
              {a.changes.length ? a.changes.map((c) => `${c.n} ${c.kind} (${c.source.replace("_", " ")})`).join(" · ") : "none recorded"}
            </p>
            <p className="small" style={{ margin: 0 }}>
              <strong>AWS issues.</strong>{" "}
              {a.issues.length
                ? `${a.issues.length} (${a.issues.filter((i) => !i.closed_at).length} open): ${a.issues.slice(0, 5).map((i) => i.title).join("; ")}`
                : "none in the period"}
            </p>
          </section>
        );
      })}
      <section className="stack" style={{ gap: 8 }}>
        <h3 style={{ fontSize: 15 }}>Monthly cost by record type</h3>
        {data.cost.length === 0 ? (
          <p className="muted small">No billing connection, or Cost Explorer hasn't been read yet.</p>
        ) : (
          <div className="flush-table">
            <table>
              <thead>
                <tr><th>Record type</th>{months.map((m) => <th key={m} className="num">{m.slice(0, 7)}</th>)}</tr>
              </thead>
              <tbody>
                {parts.map((k) => (
                  <tr key={k}>
                    <td>{k}</td>
                    {months.map((m) => {
                      const c = data.cost.find((x) => x.period === m && x.key === k);
                      return <td key={m} className="num">{c ? `${money(c.amount, c.unit)}${c.estimated ? " (estimated)" : ""}` : "—"}</td>;
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {data.budgetIssues.length > 0 && (
          <p className="small" style={{ margin: 0 }}>
            <strong>Budgets reached.</strong> {data.budgetIssues.map((b) => b.title).join("; ")}
          </p>
        )}
      </section>
    </Doc>
  );
}

