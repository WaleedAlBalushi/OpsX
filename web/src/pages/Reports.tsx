import { useState } from "react";
import { FileText, Printer } from "lucide-react";
import { api, when } from "../api";
import { Badge, Empty, ErrorNote, Loading, PageHead, useLoad } from "../ui";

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

export function Reports() {
  const customers = useLoad(() => api.get<Customer[]>("/customers"));
  const [pick, setPick] = useState("");
  const [day, setDay] = useState("");
  const list = customers.data ?? [];
  const customer = list.find((c) => c.id === pick) ?? list[0];
  const shownDay = day || (customer ? today(customer.timezone) : "");
  return (
    <>
      <PageHead
        title="Reports"
        sub="What did we deliver to each customer, and what proves it?"
        actions={
          customer && (
            <button className="btn" onClick={() => window.print()}>
              <Printer size={16} /> Print / save as PDF
            </button>
          )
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
      {customer && (
        <>
          <div className="row no-print" style={{ gap: 12 }}>
            <label className="field">
              Customer
              <select
                value={customer.id}
                onChange={(e) => setPick(e.target.value)}
              >
                {list.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              Day <span className="hint">({customer.timezone})</span>
              <input
                type="date"
                value={shownDay}
                onChange={(e) => setDay(e.target.value)}
              />
            </label>
          </div>
          <View customerId={customer.id} day={shownDay} />
        </>
      )}
    </>
  );
}
