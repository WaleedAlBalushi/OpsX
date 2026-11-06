import { api } from "../api";
import { Topbar } from "../kit";
import { useScope } from "../scope";
import { ErrorNote, Loading, useLoad } from "../ui";
import { Heading, Panel, Pill, since } from "../console/ui";
import { INFRA_TABS } from "./Infrastructure";

// Splunk Operations · Forwarders: what each Splunk reports about forwarders connecting to it. Owner API: /api/splunk/forwarders.

interface Row {
  connection_id: string;
  connection: string;
  customer: string | null;
  name: string;
  observed_at: string;
  status: string | null;
  condition: string | null;
  actual: string | null;
}

export function Forwarders() {
  const { scope } = useScope();
  const { data, error } = useLoad(
    () => api.get<Row[]>(`/splunk/forwarders${scope ? `?customerId=${scope}` : ""}`),
    [scope],
  );
  return (
    <>
      <Topbar crumbs={["Splunk Operations", "Forwarders"]} tabs={INFRA_TABS} />
      <Heading
        title="Forwarders"
        sub="Forwarders each Splunk has seen connect, where Splunk exposes them. An empty list means none were reported, not that none exist."
      />
      <ErrorNote error={error} />
      {!data && !error && <Loading />}
      {data && (
        <Panel title={`${data.length} forwarders`} flush>
          <table>
            <thead>
              <tr>
                <th>Forwarder</th>
                <th>Splunk</th>
                <th>Customer</th>
                <th>Check</th>
                <th>Seen by discovery</th>
              </tr>
            </thead>
            <tbody>
              {data.map((f) => (
                <tr key={`${f.connection_id}${f.name}`}>
                  <td>{f.name}</td>
                  <td>{f.connection}</td>
                  <td>{f.customer ?? "Shared"}</td>
                  <td>
                    {f.condition ? (
                      <Pill state={f.condition} />
                    ) : (
                      <span className="muted small">{f.status === "proposed" ? "Waiting for approval" : "No check"}</span>
                    )}
                  </td>
                  <td className="muted small">{since(f.observed_at)}</td>
                </tr>
              ))}
              {data.length === 0 && (
                <tr>
                  <td colSpan={5} className="muted small">
                    No forwarder data from any connected Splunk.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </Panel>
      )}
    </>
  );
}
