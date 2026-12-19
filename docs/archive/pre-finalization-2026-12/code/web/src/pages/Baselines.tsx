import { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { useAuth } from "../auth";
import { ErrorNote, useLoad } from "../ui";
import { Heading, Panel } from "../console/ui";
import { Visibility } from "../console/Visibility";
import { Topbar } from "../kit";
import { usePortfolio } from "../portfolio";
import { CONNECTION_TABS } from "./Setup";

// Setup · Technical Baselines. Primary question: "What must OpsX monitor, and what is waiting for a decision?"
// Technical expectations only: discovery suggests, an authorized engineer approves.
export function Baselines() {
  const { rows } = usePortfolio();
  return (
    <>
      <Topbar
        crumbs={["Setup", "Technical Baselines"]}
        tabs={CONNECTION_TABS}
      />
      <Heading
        title="Technical baselines"
        sub="Hosts, indexes, log types, reporting levels and limits OpsX is approved to monitor."
      />
      <Visibility />
      <ChangedExpectations />
      <Panel title="By customer" flush>
        <table>
          <thead>
            <tr>
              <th>Customer</th>
              <th>Checks</th>
              <th>Next step</th>
            </tr>
          </thead>
          <tbody>
            {(rows ?? []).map((r) => (
              <tr key={r.id}>
                <td>
                  <Link to={`/customers/${r.id}?tab=setup`}>{r.name}</Link>
                </td>
                <td className="mono">
                  {r.checks.healthy} of {r.checks.total} healthy
                </td>
                <td className="small">
                  {r.next ? (
                    <Link to={r.next.to}>{r.next.text}</Link>
                  ) : (
                    "Nothing waiting"
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Panel>
    </>
  );
}

// Approved expectations whose configured value changed (e.g. an allowance). The approved value stays in use until a
// SOC lead or admin decides. (Moved here from the old Change Approval page.)
function ChangedExpectations() {
  const role = useAuth().me?.user.role;
  const lead = role === "admin" || role === "soc_lead";
  const rows = useLoad(() =>
    api.get<
      Array<{
        id: string;
        customer_name: string;
        kind: string;
        subject: string;
        value: number;
        unit: string;
        approved_value: number | null;
      }>
    >("/baseline/changed"),
  );
  const [error, setError] = useState<unknown>(null);
  if (!rows.data?.length && !rows.error) return null;
  const act = async (path: string) => {
    setError(null);
    try {
      await api.post(path);
      rows.reload();
    } catch (e) {
      setError(e);
    }
  };
  return (
    <Panel
      title={`Expectation changes found by discovery (${rows.data?.length ?? 0})`}
    >
      <p className="muted small">
        A configured value changed. The approved value stays in use until
        someone decides.
      </p>
      <ErrorNote error={rows.error ?? error} />
      {(rows.data ?? []).map((b) => (
        <div
          key={b.id}
          className="row"
          style={{ justifyContent: "space-between", gap: 8 }}
        >
          <span>
            {b.customer_name} ·{" "}
            <span className="mono">
              {b.kind} · {b.subject}
            </span>
            : {b.approved_value} → <strong>{b.value}</strong> {b.unit}
          </span>
          {lead && (
            <span className="row" style={{ gap: 6 }}>
              <button
                className="btn btn-sm"
                onClick={() => act(`/baseline/${b.id}/approve`)}
              >
                Approve
              </button>
              <button
                className="btn btn-sm"
                onClick={() => act(`/baseline/${b.id}/ignore`)}
              >
                Ignore
              </button>
            </span>
          )}
        </div>
      ))}
    </Panel>
  );
}
