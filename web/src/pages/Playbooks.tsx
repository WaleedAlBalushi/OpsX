import { Link } from "react-router-dom";
import { api, when } from "../api";
import { Badge, ErrorNote, Loading, PageHead, useLoad } from "../ui";

// Playbooks. Primary question: "When something breaks, what does OpsX check — and what did it find?"
// Owner API: GET /api/playbooks. Playbooks only read; they never change anything.

interface Data {
  playbooks: Record<string, { title: string; when: string; steps: string[] }>;
  runs: Array<{ playbook: string; open: number; last_run: string | null }>;
  recent: Array<{
    id: string;
    title: string;
    condition: string;
    closed_at: string | null;
    customer_name: string | null;
    connection_name: string | null;
    playbook: string;
    conclusion: string;
    ran_at: string;
  }>;
}

export function Playbooks() {
  const { data, error } = useLoad(() => api.get<Data>("/playbooks"));
  return (
    <>
      <PageHead
        title="Playbooks"
        sub="When something breaks, what does OpsX check — and what did it find?"
      />
      <ErrorNote error={error} />
      {!data && !error && <Loading />}
      {data && (
        <>
          <p className="muted small">
            OpsX runs the matching playbook by itself when an issue opens (and
            again when it gets worse). Every step only reads. The conclusion is
            shown on the issue and sent to Slack for live customers.
          </p>
          <div className="grid2">
            {Object.entries(data.playbooks).map(([id, p]) => {
              const r = data.runs.find((x) => x.playbook === id);
              return (
                <section key={id} className="card stack" style={{ gap: 8 }}>
                  <h2>{p.title}</h2>
                  <p className="muted small">Runs when: {p.when}</p>
                  <ol className="small" style={{ margin: 0, paddingLeft: 18 }}>
                    {p.steps.map((s) => (
                      <li key={s}>{s}</li>
                    ))}
                  </ol>
                  <p className="muted small">
                    {r
                      ? `${r.open} open issue(s) · last run ${when(r.last_run)}`
                      : "Not run yet."}
                  </p>
                </section>
              );
            })}
          </div>
          <section className="card stack">
            <h2>Latest investigations</h2>
            {data.recent.length === 0 ? (
              <p className="muted small">
                None yet — the first one runs when an issue opens.
              </p>
            ) : (
              <div className="flush-table">
                <table>
                  <thead>
                    <tr>
                      <th>Issue</th>
                      <th>Who</th>
                      <th>What OpsX found</th>
                      <th>Ran</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.recent.map((i) => (
                      <tr key={i.id}>
                        <td>
                          <Badge value={i.closed_at ? "ok" : i.condition} />{" "}
                          {i.title}
                        </td>
                        <td className="small">
                          {i.customer_name ??
                            `Shared · ${i.connection_name ?? ""}`}
                        </td>
                        <td className="small">{i.conclusion}</td>
                        <td className="small">{when(i.ran_at)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <Link className="small" to="/issues">
              Open issues →
            </Link>
          </section>
          <p className="muted small">
            Playbooks that change servers (restart, clean up disk) are not
            built: they need a security design and an approved change request
            first.
          </p>
        </>
      )}
    </>
  );
}
