import { Link } from "react-router-dom";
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
