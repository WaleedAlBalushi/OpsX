import { Link } from "react-router-dom";
import { AlertTriangle, CircleCheck } from "lucide-react";
import { api, when } from "../api";
import { Badge, Empty, ErrorNote, Loading, PageHead, useLoad } from "../ui";
import { ago } from "./Baseline";
import { WhyDetails } from "./Why";
import { Investigation, type InvestigationData } from "./Investigation";

// Issues. Primary question: "What is not Healthy right now, and why?"
// Owner API: GET /api/issues

interface Issue {
  id: string;
  title: string;
  condition: string;
  evidence: string;
  explanation: string;
  detail: Parameters<typeof WhyDetails>[0]["detail"];
  investigation: InvestigationData | null;
  opened_at: string;
  last_seen_at: string;
  closed_at: string | null;
  customer_id: string | null;
  customer_name: string | null;
  customer_status: string | null;
  connection_name: string | null;
  check_stale: boolean;
}
interface Data {
  open: Issue[];
  closed: Issue[];
  watching: { checks: number; health: number };
}

// Issues with the same customer, condition and explanation share one cause
// (e.g. one Splunk unreachable makes every source on it Unknown), so they are shown as one row.
function group(list: Issue[]): Issue[][] {
  const groups = new Map<string, Issue[]>();
  for (const i of list) {
    const key = `${i.customer_id}|${i.condition}|${i.explanation}`;
    groups.set(key, [...(groups.get(key) ?? []), i]);
  }
  return [...groups.values()];
}

function Who({ i }: { i: Issue }) {
  if (!i.customer_id)
    return <span className="muted">Shared · {i.connection_name}</span>;
  return (
    <>
      <Link to={`/customers/${i.customer_id}?tab=baseline`}>
        {i.customer_name}
      </Link>
      {i.customer_status !== "live" && (
        <div className="muted small">{i.customer_status} — no alerts</div>
      )}
    </>
  );
}

function Rows({
  list,
  closed,
  onChange = () => {},
}: {
  list: Issue[];
  closed?: boolean;
  onChange?: () => void;
}) {
  return (
    <div className="flush-table">
      <table>
        <thead>
          <tr>
            <th>State</th>
            <th>What</th>
            <th>Customer</th>
            <th>Why</th>
            <th>{closed ? "Resolved" : "Since"}</th>
          </tr>
        </thead>
        <tbody>
          {group(list).map((g) => {
            const i = g[0];
            return (
              <tr key={i.id}>
                <td>
                  <Badge value={closed ? "ok" : i.condition} />
                </td>
                <td>
                  {g.length === 1 ? (
                    i.title
                  ) : (
                    <details>
                      <summary>{g.length} checks</summary>
                      <ul
                        className="small"
                        style={{ margin: "6px 0 0", paddingLeft: 18 }}
                      >
                        {g.map((x) => (
                          <li key={x.id}>{x.title}</li>
                        ))}
                      </ul>
                    </details>
                  )}
                </td>
                <td>
                  <Who i={i} />
                </td>
                <td className="small">
                  {i.explanation}
                  {!closed && <WhyDetails detail={i.detail} />}
                  {!closed && <Investigation issue={i} onDone={onChange} />}
                  {!closed && i.check_stale && (
                    <div className="muted">
                      Last checked {ago(i.last_seen_at)} — checks are not
                      running, so this may be out of date.
                    </div>
                  )}
                </td>
                <td className="small">
                  {closed ? ago(i.closed_at) : ago(i.opened_at)}
                  <div className="muted">
                    {when(closed ? i.closed_at : i.opened_at)}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function Issues() {
  const { data, error, reload } = useLoad(() => api.get<Data>("/issues"));
  return (
    <>
      <PageHead title="Issues" sub="What is not Healthy right now, and why." />
      <ErrorNote error={error} />
      {!data && !error && <Loading />}
      {data && data.open.length === 0 && (
        <Empty
          icon={
            data.watching.checks + data.watching.health ? (
              <CircleCheck size={22} />
            ) : (
              <AlertTriangle size={22} />
            )
          }
          title={
            data.watching.checks + data.watching.health
              ? "No open issues"
              : "Nothing is being checked"
          }
          action={
            !(data.watching.checks + data.watching.health) && (
              <Link className="btn" to="/customers">
                Approve a baseline
              </Link>
            )
          }
        >
          {data.watching.checks + data.watching.health
            ? `${data.watching.checks} check(s) and ${data.watching.health} Splunk health report(s) are current and all Healthy.`
            : "No checks ran in the last 15 minutes, so an empty list here proves nothing."}
        </Empty>
      )}
      {data && data.open.length > 0 && (
        <section className="card stack">
          <h2>Open ({data.open.length})</h2>
          <Rows list={data.open} onChange={reload} />
        </section>
      )}
      {data && data.closed.length > 0 && (
        <details className="card">
          <summary>
            <strong>Resolved in the last 24 h ({data.closed.length})</strong>
          </summary>
          <div style={{ marginTop: 12 }}>
            <Rows list={data.closed} closed />
          </div>
        </details>
      )}
    </>
  );
}
