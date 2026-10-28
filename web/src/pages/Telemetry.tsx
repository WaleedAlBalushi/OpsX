import { Link } from "react-router-dom";
import { Radio } from "lucide-react";
import { api } from "../api";
import { Badge, Empty, ErrorNote, Loading, PageHead, useLoad } from "../ui";
import { ago, Meter } from "./Baseline";
import { WhyDetails } from "./Why";

// Telemetry. Primary question: "Is every customer's data arriving, and within its allowance?"
// Owner API: GET /api/telemetry

interface Row {
  id: string;
  customer_id: string;
  customer_name: string;
  customer_status: string;
  timezone: string;
  kind: string;
  subject: string;
  value: number;
  unit: string;
  condition: string | null;
  evidence: string | null;
  actual: string | null;
  explanation: string | null;
  detail: Parameters<typeof WhyDetails>[0]["detail"] & { percent?: number };
  evaluated_at: string | null;
  stale: boolean | null;
}

const KIND: Record<string, string> = {
  telemetry_index: "Index",
  telemetry_host: "Host",
  telemetry_sourcetype: "Sourcetype",
};
const ORDER = ["broken", "degraded", "unknown", "healthy"];

// A missing or stale result is Unknown — never Healthy.
const state = (r: Row) => (!r.condition || r.stale ? "unknown" : r.condition);
const name = (r: Row) =>
  r.kind === "telemetry_index"
    ? r.subject
    : r.subject.slice(r.subject.indexOf("/") + 1);

function Sources({ rows }: { rows: Row[] }) {
  return (
    <div className="flush-table">
      <table>
        <thead>
          <tr>
            <th>State</th>
            <th>Source</th>
            <th>Latest</th>
            <th>Allowed silence</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td>
                <Badge value={state(r)} />
              </td>
              <td>
                <span className="muted small">{KIND[r.kind]}</span>{" "}
                <span className="mono">{name(r)}</span>
                {state(r) !== "healthy" && r.explanation && (
                  <div className="small muted">{r.explanation}</div>
                )}
              </td>
              <td className="small">
                {r.actual ?? "—"}
                <div className="muted">checked {ago(r.evaluated_at)}</div>
              </td>
              <td className="small">{r.value} min</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Customer({ rows }: { rows: Row[] }) {
  const c = rows[0];
  const allowance = rows.filter((r) => r.kind === "ingestion_allowance");
  const sources = rows
    .filter((r) => r.kind !== "ingestion_allowance")
    .sort((a, b) => ORDER.indexOf(state(a)) - ORDER.indexOf(state(b)));
  const problems = sources.filter((r) => state(r) !== "healthy");
  const tally = ORDER.map(
    (s) => [s, sources.filter((r) => state(r) === s).length] as const,
  ).filter(([, n]) => n > 0);
  return (
    <section className="card stack">
      <div className="page-head">
        <div>
          <h2>
            <Link to={`/customers/${c.customer_id}?tab=baseline`}>
              {c.customer_name}
            </Link>
          </h2>
          <p className="muted small">
            {sources.length} source check(s):{" "}
            {tally.map(([s, n]) => `${n} ${s}`).join(" · ")}
            {c.customer_status !== "live" &&
              ` · ${c.customer_status} — no alerts`}
          </p>
        </div>
      </div>

      {allowance.map((r) => (
        <div key={r.id} className="stack" style={{ gap: 4 }}>
          <span className="row small" style={{ gap: 8, alignItems: "center" }}>
            <strong>Daily ingestion · {r.subject}</strong>
            <Badge value={state(r)} />
            <span>{r.actual ?? "—"}</span>
            <span className="muted">
              of {r.value} MiB/day ({c.timezone}) · checked{" "}
              {ago(r.evaluated_at)}
            </span>
          </span>
          {typeof r.detail?.percent === "number" && (
            <Meter percent={r.detail.percent} />
          )}
          {r.explanation && (
            <span className="small muted">{r.explanation}</span>
          )}
          <WhyDetails detail={r.detail} />
        </div>
      ))}

      {problems.length > 0 && (
        <>
          <h3 className="small">Needs attention ({problems.length})</h3>
          <Sources rows={problems} />
        </>
      )}
      {sources.length > 0 && (
        <details>
          <summary className="small">
            {problems.length
              ? "All sources"
              : `All ${sources.length} sources are healthy`}{" "}
            — show list
          </summary>
          <div style={{ marginTop: 8 }}>
            <Sources rows={sources} />
          </div>
        </details>
      )}
    </section>
  );
}

export function Telemetry() {
  const { data, error } = useLoad(() => api.get<Row[]>("/telemetry"));
  const byCustomer = new Map<string, Row[]>();
  for (const r of data ?? [])
    byCustomer.set(r.customer_id, [
      ...(byCustomer.get(r.customer_id) ?? []),
      r,
    ]);
  return (
    <>
      <PageHead
        title="Telemetry"
        sub="Is every customer's data arriving, and within its allowance?"
      />
      <ErrorNote error={error} />
      {!data && !error && <Loading />}
      {data && data.length === 0 && (
        <Empty
          icon={<Radio size={22} />}
          title="No telemetry expectations approved"
          action={
            <Link className="btn" to="/customers">
              Go to customers
            </Link>
          }
        >
          Run discovery on a customer's Splunk and approve its indexes, hosts
          and sourcetypes on the Baseline tab.
        </Empty>
      )}
      {[...byCustomer.values()].map((rows) => (
        <Customer key={rows[0].customer_id} rows={rows} />
      ))}
    </>
  );
}
