import { Link } from "react-router-dom";
import { api } from "../api";
import { ErrorNote, useLoad } from "../ui";
import { Block, Skeleton, SummaryCards } from "../console/ds";
import { CATEGORY, categoryOf, type Category, type SourceRow } from "../console/SourceTable";
import { Pill } from "../console/ui";

// Customer · Telemetry: this customer's summary only. The full source workspace is Telemetry, filtered to this customer.

const KINDS = ["telemetry_index", "telemetry_host", "telemetry_sourcetype", "telemetry_logtype", "telemetry_forwarder"];
const nameOf = (r: SourceRow) => r.subject.slice(r.subject.indexOf("/") + 1).replace("|", " · ") || r.subject;

export function CustomerTelemetry({ customerId }: { customerId: string }) {
  const { data, error } = useLoad(() => api.get<SourceRow[]>("/telemetry"), [customerId]);
  if (error) return <ErrorNote error={error} />;
  if (!data) return <Skeleton rows={4} />;
  const rows = data.filter((r) => r.customer_id === customerId && KINDS.includes(r.kind));
  const problems = rows.filter((r) => categoryOf(r) !== "reporting").slice(0, 8);
  return (
    <div className="ds-main">
      <SummaryCards
        label="Source condition"
        items={(Object.keys(CATEGORY) as Category[]).map((k) => ({
          key: k,
          label: CATEGORY[k],
          count: rows.filter((r) => categoryOf(r) === k).length,
          tone: k === "reporting" ? undefined : k === "unknown" ? "unk" : "bad",
        }))}
      />
      <Block
        title={problems.length ? "Sources needing attention" : "Every expected source is reporting"}
        actions={
          <>
            <Link to="/telemetry">All sources</Link>
            <Link to={`/telemetry/matrix?customer=${customerId}`}>Matrix</Link>
            <Link to={`/telemetry/history?customer=${customerId}`}>History</Link>
          </>
        }
      >
        {problems.length > 0 && (
          <div className="ds-group-card">
            {problems.map((r) => (
              <Link key={r.id} className="ov-row" to={r.issue_id ? `/issues/${r.issue_id}` : "/telemetry"}>
                <span />
                <span className="ov-what">
                  <strong>{nameOf(r)}</strong>
                  <small>{CATEGORY[categoryOf(r)]}{r.actual ? ` · ${r.actual}` : ""}</small>
                </span>
                <Pill state={!r.condition || r.stale ? "unknown" : r.condition} />
              </Link>
            ))}
          </div>
        )}
      </Block>
    </div>
  );
}
