import { useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api, when } from "../api";
import { useAuth } from "../auth";
import { Badge, ErrorNote, Loading, PageHead, useLoad } from "../ui";

// Change Approval. Primary question: "What is waiting for a decision, and who decided what?"
// Owner API: GET /api/changes. OpsX records decisions; it does not carry out changes.

interface Request {
  id: string;
  title: string;
  reason: string;
  status: "requested" | "approved" | "rejected" | "done";
  customer_name: string | null;
  issue_id: string | null;
  issue_title: string | null;
  requested_by: string | null;
  requested_by_name: string | null;
  requested_at: string;
  decided_by_name: string | null;
  decided_at: string | null;
  decision_note: string | null;
  done_by_name: string | null;
  done_at: string | null;
  done_note: string | null;
}
interface Data {
  baseline: Array<{
    id: string;
    customer_id: string;
    customer_name: string;
    kind: string;
    subject: string;
    value: number;
    unit: string;
    approved_value: number | null;
  }>;
  requests: Request[];
  decisions: Array<{
    at: string;
    actor_label: string;
    action: string;
    detail: Record<string, unknown>;
  }>;
}

const STATUS_TONE: Record<string, string> = {
  requested: "warn",
  approved: "ok",
  rejected: "fail",
  done: "ok",
};

function NewRequest({ onDone }: { onDone: () => void }) {
  const [params] = useSearchParams();
  const [f, setF] = useState({
    title: params.get("title") ?? "",
    reason: "",
    issueId: params.get("issueId") ?? "",
    customerId: params.get("customerId") ?? "",
  });
  const [error, setError] = useState<unknown>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await api.post("/changes", {
        title: f.title,
        reason: f.reason,
        issueId: f.issueId || undefined,
        customerId: f.customerId || undefined,
      });
      setF({ title: "", reason: "", issueId: "", customerId: "" });
      onDone();
    } catch (err) {
      setError(err);
    }
  };
  return (
    <form className="card stack" onSubmit={submit}>
      <h2>Request a change</h2>
      {f.issueId && <p className="muted small">Linked to an issue.</p>}
      <div className="form">
        <label className="field">
          What should change?
          <input
            value={f.title}
            onChange={(e) => setF({ ...f, title: e.target.value })}
            required
          />
        </label>
        <label className="field">
          Why? <span className="hint">evidence, ticket, contract</span>
          <input
            value={f.reason}
            onChange={(e) => setF({ ...f, reason: e.target.value })}
            required
          />
        </label>
      </div>
      <ErrorNote error={error} />
      <div>
        <button className="btn btn-primary">Send for approval</button>
      </div>
    </form>
  );
}

export function Changes() {
  const me = useAuth().me?.user;
  const lead = me?.role === "admin" || me?.role === "soc_lead";
  const canRequest = lead || me?.role === "engineer";
  const [params] = useSearchParams();
  const [adding, setAdding] = useState(params.has("issueId"));
  const [error, setError] = useState<unknown>(null);
  const {
    data,
    error: loadError,
    reload,
  } = useLoad(() => api.get<Data>("/changes"));

  const act = async (path: string, body?: Record<string, unknown>) => {
    setError(null);
    try {
      await api.post(path, body);
      reload();
    } catch (err) {
      setError(err);
    }
  };
  const withNote = (path: string, label: string, required: boolean) => {
    const note = prompt(label);
    if (note === null || (required && !note.trim())) return;
    act(path, { note });
  };
  const changed = data?.baseline.filter((b) => b.approved_value !== null) ?? [];
  const fresh = data?.baseline.filter((b) => b.approved_value === null) ?? [];
  const perCustomer = new Map<
    string,
    { id: string; name: string; n: number }
  >();
  for (const b of fresh)
    perCustomer.set(b.customer_id, {
      id: b.customer_id,
      name: b.customer_name,
      n: (perCustomer.get(b.customer_id)?.n ?? 0) + 1,
    });

  return (
    <>
      <PageHead
        title="Change Approval"
        sub="What is waiting for a decision, and who decided what?"
        actions={
          canRequest && (
            <button
              className="btn btn-primary"
              onClick={() => setAdding(!adding)}
            >
              {adding ? "Close" : "Request a change"}
            </button>
          )
        }
      />
      <ErrorNote error={loadError ?? error} />
      {adding && (
        <NewRequest
          onDone={() => {
            setAdding(false);
            reload();
          }}
        />
      )}
      {!data && !loadError && <Loading />}
      {data && (
        <>
          <section className="card stack">
            <h2>Expectation changes found by discovery ({changed.length})</h2>
            {changed.length === 0 ? (
              <p className="muted small">
                No approved expectation has changed in the configuration.
              </p>
            ) : (
              <div className="flush-table">
                <table>
                  <thead>
                    <tr>
                      <th>Customer</th>
                      <th>Expectation</th>
                      <th>Change</th>
                      {lead && <th />}
                    </tr>
                  </thead>
                  <tbody>
                    {changed.map((b) => (
                      <tr key={b.id}>
                        <td>{b.customer_name}</td>
                        <td className="mono">
                          {b.kind} · {b.subject}
                        </td>
                        <td>
                          {b.approved_value} → <strong>{b.value}</strong>{" "}
                          {b.unit}
                        </td>
                        {lead && (
                          <td>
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
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {perCustomer.size > 0 && (
              <p className="small">
                New proposals waiting:{" "}
                {[...perCustomer.values()].map((c, n) => (
                  <span key={c.id}>
                    {n > 0 && " · "}
                    <Link to={`/customers/${c.id}?tab=baseline`}>
                      {c.name} ({c.n})
                    </Link>
                  </span>
                ))}
              </p>
            )}
          </section>

          <section className="card stack">
            <h2>Change requests ({data.requests.length})</h2>
            <p className="muted small">
              Someone asks, another person decides (you cannot approve your own
              request), and the person who does the work records it. OpsX does
              not carry out the change.
            </p>
            {data.requests.length === 0 ? (
              <p className="muted small">
                No requests yet. Use "Request a change", or the button on an
                issue.
              </p>
            ) : (
              <div className="flush-table">
                <table>
                  <thead>
                    <tr>
                      <th>State</th>
                      <th>Change</th>
                      <th>Trail</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {data.requests.map((r) => (
                      <tr key={r.id}>
                        <td>
                          <Badge value={STATUS_TONE[r.status]} />{" "}
                          <span className="small">{r.status}</span>
                        </td>
                        <td>
                          <strong>{r.title}</strong>
                          <div className="small muted">
                            {r.customer_name ?? "Shared"}
                            {r.issue_title && ` · issue: ${r.issue_title}`}
                          </div>
                          <div className="small">{r.reason}</div>
                        </td>
                        <td className="small">
                          Asked by {r.requested_by_name ?? "—"}{" "}
                          {when(r.requested_at)}
                          {r.decided_at && (
                            <div>
                              {r.status === "rejected"
                                ? "Rejected"
                                : "Approved"}{" "}
                              by {r.decided_by_name} {when(r.decided_at)}
                              {r.decision_note && ` — ${r.decision_note}`}
                            </div>
                          )}
                          {r.done_at && (
                            <div>
                              Done by {r.done_by_name} {when(r.done_at)} —{" "}
                              {r.done_note}
                            </div>
                          )}
                        </td>
                        <td>
                          <span className="row" style={{ gap: 6 }}>
                            {lead &&
                              r.status === "requested" &&
                              r.requested_by !== me?.id && (
                                <>
                                  <button
                                    className="btn btn-sm"
                                    onClick={() =>
                                      withNote(
                                        `/changes/${r.id}/approve`,
                                        "Note (optional)",
                                        false,
                                      )
                                    }
                                  >
                                    Approve
                                  </button>
                                  <button
                                    className="btn btn-sm"
                                    onClick={() =>
                                      withNote(
                                        `/changes/${r.id}/reject`,
                                        "Why is it rejected?",
                                        true,
                                      )
                                    }
                                  >
                                    Reject
                                  </button>
                                </>
                              )}
                            {canRequest && r.status === "approved" && (
                              <button
                                className="btn btn-sm"
                                onClick={() =>
                                  withNote(
                                    `/changes/${r.id}/done`,
                                    "What was done?",
                                    true,
                                  )
                                }
                              >
                                Mark done
                              </button>
                            )}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <details className="card">
            <summary>
              <strong>
                Recent baseline decisions ({data.decisions.length})
              </strong>
            </summary>
            <ul className="small" style={{ marginTop: 8 }}>
              {data.decisions.map((d, n) => (
                <li key={n}>
                  {when(d.at)} · {d.actor_label} ·{" "}
                  {d.action.replace("baseline.", "")} ·{" "}
                  {String(d.detail.kind ?? "")} {String(d.detail.subject ?? "")}{" "}
                  = {String(d.detail.value ?? "")}
                </li>
              ))}
            </ul>
          </details>
        </>
      )}
    </>
  );
}
