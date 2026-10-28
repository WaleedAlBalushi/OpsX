import { useState } from "react";
import { Link } from "react-router-dom";
import { api, when } from "../api";
import { useAuth } from "../auth";
import { Badge, ErrorNote, Loading, PageHead, useLoad } from "../ui";

// Lab & Scenarios. Primary question: "Does OpsX catch what it should?"
// Owner API: GET /api/lab. You cause the failure on the lab by hand; OpsX proves whether it caught it.

interface Scenario {
  title: string;
  how: string;
  proves: string;
  withinMinutes: number;
}
type Judgement =
  | {
      state: "detected";
      minutes: number;
      issue: { id: string; title: string };
      violations: string[];
    }
  | { state: "waiting" | "missed" | "already_open"; violations: string[] };
interface Run {
  id: string;
  scenario: string;
  customer_name: string | null;
  note: string | null;
  started_by_name: string | null;
  started_at: string;
  finished_at: string | null;
  judgement: Judgement;
}
interface Data {
  scenarios: Record<string, Scenario>;
  runs: Run[];
}

const VERDICT: Record<Judgement["state"], { tone: string; text: string }> = {
  detected: { tone: "healthy", text: "Detected" },
  waiting: { tone: "unknown", text: "Waiting" },
  missed: { tone: "broken", text: "Missed" },
  already_open: { tone: "degraded", text: "Cannot prove" },
};

function Verdict({ j, within }: { j: Judgement; within: number }) {
  const v = VERDICT[j.state];
  return (
    <span className="stack" style={{ gap: 2 }}>
      <span className="row small" style={{ gap: 6, alignItems: "center" }}>
        <Badge value={v.tone} /> {v.text}
      </span>
      <span className="small muted">
        {j.state === "detected" && (
          <>
            after {j.minutes} min · <Link to="/issues">{j.issue.title}</Link>
          </>
        )}
        {j.state === "waiting" &&
          `no matching issue yet (allowed ${within} min)`}
        {j.state === "missed" &&
          `no matching issue opened within ${within} min`}
        {j.state === "already_open" &&
          "a matching issue was already open when the run started — resolve it first, then run again"}
      </span>
      {j.violations.length > 0 && (
        <span className="small" style={{ color: "var(--bad)" }}>
          Wrong verdict during the run: {j.violations.join("; ")}
        </span>
      )}
    </span>
  );
}

export function Lab() {
  const role = useAuth().me?.user.role;
  const canRun = role !== "viewer";
  const { data, error, reload } = useLoad(() => api.get<Data>("/lab"));
  const customers = useLoad(() =>
    api.get<Array<{ id: string; name: string }>>("/customers"),
  );
  const [customerId, setCustomerId] = useState("");
  const [actError, setActError] = useState<unknown>(null);
  const act = async (fn: () => Promise<unknown>) => {
    setActError(null);
    try {
      await fn();
      reload();
    } catch (err) {
      setActError(err);
    }
  };
  const running = (id: string) =>
    data?.runs.some((r) => r.scenario === id && !r.finished_at);
  return (
    <>
      <PageHead title="Lab & Scenarios" sub="Does OpsX catch what it should?" />
      <ErrorNote error={error ?? actError} />
      {!data && !error && <Loading />}
      {data && (
        <>
          <p className="muted small">
            1. Press <strong>Start</strong> (records the time). 2. Cause the
            failure on the lab yourself. 3. OpsX proves it caught it: a matching
            issue must <em>open</em> after the start, within the allowed time.
            4. Undo the failure and press <strong>Finish</strong>. OpsX never
            sends commands to the lab.
          </p>
          {canRun && (
            <label className="field" style={{ maxWidth: 320 }}>
              Customer in the lab
              <select
                value={customerId}
                onChange={(e) => setCustomerId(e.target.value)}
              >
                <option value="">Any</option>
                {customers.data?.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="grid2">
            {Object.entries(data.scenarios).map(([id, s]) => {
              const last = data.runs.find((r) => r.scenario === id);
              return (
                <section key={id} className="card stack" style={{ gap: 8 }}>
                  <div className="page-head">
                    <h2>{s.title}</h2>
                    {canRun && !running(id) && (
                      <button
                        className="btn btn-sm btn-primary"
                        onClick={() =>
                          act(() =>
                            api.post("/lab/runs", {
                              scenario: id,
                              customerId: customerId || undefined,
                            }),
                          )
                        }
                      >
                        Start
                      </button>
                    )}
                  </div>
                  <p className="small">
                    <strong>Do on the lab:</strong> {s.how}
                  </p>
                  <p className="small muted">
                    <strong>Proves:</strong> {s.proves} Allowed:{" "}
                    {s.withinMinutes} min.
                  </p>
                  {last && (
                    <div className="stack" style={{ gap: 4 }}>
                      <span className="small muted">
                        Last run {when(last.started_at)}
                        {last.customer_name && ` · ${last.customer_name}`}
                        {last.finished_at
                          ? ` · finished ${when(last.finished_at)}`
                          : " · running"}
                      </span>
                      <Verdict j={last.judgement} within={s.withinMinutes} />
                      {canRun && !last.finished_at && (
                        <div>
                          <button
                            className="btn btn-sm"
                            onClick={() =>
                              act(() => api.post(`/lab/runs/${last.id}/finish`))
                            }
                          >
                            Finish
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </section>
              );
            })}
          </div>
          {data.runs.length > 0 && (
            <details className="card">
              <summary>
                <strong>All runs ({data.runs.length})</strong>
              </summary>
              <div className="flush-table" style={{ marginTop: 12 }}>
                <table>
                  <thead>
                    <tr>
                      <th>Scenario</th>
                      <th>Started</th>
                      <th>Result</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.runs.map((r) => (
                      <tr key={r.id}>
                        <td>
                          {data.scenarios[r.scenario]?.title ?? r.scenario}
                        </td>
                        <td className="small">
                          {when(r.started_at)} · {r.started_by_name}
                        </td>
                        <td>
                          <Verdict
                            j={r.judgement}
                            within={
                              data.scenarios[r.scenario]?.withinMinutes ?? 0
                            }
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          )}
          <p className="muted small">
            Starting scenarios from OpsX (sending commands to the lab) is not
            built: it needs a security design first.
          </p>
        </>
      )}
    </>
  );
}
