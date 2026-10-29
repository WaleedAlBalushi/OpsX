import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { CircleCheck } from "lucide-react";
import { api, when } from "../api";
import { useAuth } from "../auth";
import { Empty, ErrorNote, Loading, PageHead, useLoad } from "../ui";
import { useInScope } from "../scope";
import { KeyValues, Section, StateBadge, Topbar } from "../kit";
import { ago } from "./Baseline";

// Issues · Situations. Primary question: "Which problems share one cause, and who is handling them?"
// Owner API: GET /api/situations. Acknowledged ≠ recovered: only fresh Healthy evidence closes an issue.

export const ISSUE_TABS = [
  { label: "Action queue", to: "/issues" },
  { label: "Situations", to: "/issues/situations" },
];

interface Situation {
  id: string;
  condition: string;
  explanation: string;
  customer_id: string | null;
  customer_name: string | null;
  connection_name: string | null;
  opened_at: string;
  acknowledged_at: string | null;
  acknowledged_by_name: string | null;
  assigned_to: string | null;
  assigned_to_name: string | null;
  hypothesis: string | null;
  playbook: string | null;
  members: Array<{ id: string; title: string; opened_at: string }>;
  notes: Array<{ text: string; created_at: string; author: string | null }>;
}
interface Resolved {
  id: string;
  title: string;
  condition: string;
  customer_id: string | null;
  customer_name: string | null;
  connection_name: string | null;
  opened_at: string;
  closed_at: string;
  cause: string | null;
}
interface Data {
  situations: Situation[];
  resolved: Resolved[];
  windows: Array<{
    id: string;
    reason: string;
    starts_at: string;
    ends_at: string;
    customer_name: string | null;
    connection_name: string | null;
    created_by_name: string | null;
  }>;
  causes: string[];
}

const ref = (id: string) => `S-${id.slice(0, 4).toUpperCase()}`;
const who = (s: {
  customer_name: string | null;
  connection_name: string | null;
}) => s.customer_name ?? `Shared · ${s.connection_name ?? "server"}`;

function Maintenance({ onDone }: { onDone: () => void }) {
  const customers = useLoad(() =>
    api.get<Array<{ id: string; name: string }>>("/customers"),
  );
  const servers = useLoad(() =>
    api.get<Array<{ id: string; name: string }>>("/infrastructure"),
  );
  const [f, setF] = useState({ scope: "", hours: "2", reason: "" });
  const [error, setError] = useState<unknown>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const [type, id] = f.scope.split(":");
    try {
      await api.post("/maintenance", {
        ...(type === "c" ? { customerId: id } : { connectionId: id }),
        hours: Number(f.hours),
        reason: f.reason,
      });
      onDone();
    } catch (err) {
      setError(err);
    }
  };
  return (
    <form className="stack" onSubmit={submit}>
      <div className="form">
        <label className="field">
          Customer or server
          <select
            value={f.scope}
            onChange={(e) => setF({ ...f, scope: e.target.value })}
            required
          >
            <option value="">Choose…</option>
            {customers.data?.map((c) => (
              <option key={c.id} value={`c:${c.id}`}>
                Customer · {c.name}
              </option>
            ))}
            {servers.data?.map((k) => (
              <option key={k.id} value={`k:${k.id}`}>
                Server · {k.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          Hours
          <input
            type="number"
            min="0.25"
            max="72"
            step="0.25"
            value={f.hours}
            onChange={(e) => setF({ ...f, hours: e.target.value })}
            required
          />
        </label>
        <label className="field">
          Reason <span className="hint">e.g. CHG-031 patching</span>
          <input
            value={f.reason}
            onChange={(e) => setF({ ...f, reason: e.target.value })}
            required
          />
        </label>
      </div>
      <ErrorNote error={error} />
      <div>
        <button className="btn btn-primary btn-sm">Start maintenance</button>
      </div>
    </form>
  );
}

function Workflow({
  s,
  canAct,
  onDone,
}: {
  s: Situation;
  canAct: boolean;
  onDone: () => void;
}) {
  const people = useLoad(() =>
    api.get<Array<{ id: string; name: string; role: string }>>("/people"),
  );
  const [note, setNote] = useState("");
  const [error, setError] = useState<unknown>(null);
  const act = async (path: string, body?: Record<string, unknown>) => {
    setError(null);
    try {
      await api.post(path, body);
      onDone();
    } catch (err) {
      setError(err);
    }
  };
  return (
    <Section
      className="side-col"
      title={`${ref(s.id)} · ${s.members.length} grouped check${s.members.length > 1 ? "s" : ""}`}
      sub={`${who(s)} · opened ${ago(s.opened_at)}`}
      actions={<StateBadge value={s.condition} />}
    >
      <div className="stack" style={{ gap: 4 }}>
        <span className="muted small" style={{ fontWeight: 600 }}>
          HYPOTHESIS{s.playbook ? ` · playbook "${s.playbook}"` : ""} — not
          proven until recovery
        </span>
        <span className="small">{s.hypothesis ?? "Not investigated yet."}</span>
      </div>
      <details open={s.members.length <= 6}>
        <summary className="small">Grouped checks ({s.members.length})</summary>
        <ul className="small" style={{ margin: "6px 0 0", paddingLeft: 18 }}>
          {s.members.map((m) => (
            <li key={m.id}>
              <Link to={`/issues/${m.id}`}>{m.title}</Link>
            </li>
          ))}
        </ul>
      </details>
      <h3 className="small">Workflow</h3>
      <KeyValues
        rows={[
          [
            "Acknowledged",
            s.acknowledged_at
              ? `${s.acknowledged_by_name ?? "—"} · ${ago(s.acknowledged_at)}`
              : "not yet",
          ],
          ["Owner", s.assigned_to_name ?? "nobody"],
        ]}
      />
      <ErrorNote error={error} />
      {canAct && (
        <>
          <div className="row" style={{ gap: 8, alignItems: "center" }}>
            {!s.acknowledged_at && (
              <button
                className="btn btn-sm btn-primary"
                onClick={() => act(`/situations/${s.id}/acknowledge`)}
              >
                Acknowledge
              </button>
            )}
            <select
              aria-label="Assign to"
              value={s.assigned_to ?? ""}
              onChange={(e) =>
                act(`/situations/${s.id}/assign`, {
                  userId: e.target.value || undefined,
                })
              }
              style={{ height: 30 }}
            >
              <option value="">Assign to…</option>
              {people.data?.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
          <form
            className="row"
            style={{ gap: 8 }}
            onSubmit={(e) => {
              e.preventDefault();
              if (note.trim())
                act(`/situations/${s.id}/notes`, { text: note }).then(() =>
                  setNote(""),
                );
            }}
          >
            <input
              aria-label="Note"
              placeholder="Add a note…"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              style={{ flex: 1, minWidth: 0, height: 30 }}
            />
            <button className="btn btn-sm">Note</button>
          </form>
        </>
      )}
      {s.notes.map((n, i) => (
        <p key={i} className="small">
          <span className="muted">
            {n.author ?? "—"} · {ago(n.created_at)}:
          </span>{" "}
          {n.text}
        </p>
      ))}
      <p className="muted small">
        Acknowledged ≠ recovered. OpsX closes the situation only on fresh
        Healthy evidence.
      </p>
    </Section>
  );
}

export function Situations() {
  const role = useAuth().me?.user.role;
  const canAct = role === "admin" || role === "soc_lead" || role === "engineer";
  const lead = role === "admin" || role === "soc_lead";
  const inScope = useInScope();
  const all = useLoad(() => api.get<Data>("/situations"));
  const { error, reload } = all;
  const data = all.data && {
    ...all.data,
    situations: all.data.situations.filter((s) => inScope(s.customer_id)),
    resolved: all.data.resolved.filter((s) => inScope(s.customer_id)),
  };
  const [sel, setSel] = useState<string | null>(null);
  const [planning, setPlanning] = useState(false);
  const [actError, setActError] = useState<unknown>(null);
  const picked =
    data?.situations.find((s) => s.id === sel) ?? data?.situations[0];
  const setCause = async (id: string, cause: string) => {
    setActError(null);
    try {
      await api.post(`/issues/${id}/cause`, { cause });
      reload();
    } catch (err) {
      setActError(err);
    }
  };
  return (
    <>
      <Topbar crumbs={["Issues", "Situations"]} tabs={ISSUE_TABS} />
      <PageHead
        title="Situations"
        sub="Related findings grouped by one cause — every individual check kept"
        actions={
          lead && (
            <button className="btn" onClick={() => setPlanning(!planning)}>
              {planning ? "Close" : "Start maintenance"}
            </button>
          )
        }
      />
      <ErrorNote error={error ?? actError} />
      {planning && (
        <Section
          title="Maintenance window"
          sub="Notifications are muted for the customer or server; evidence and issues are still recorded."
        >
          <Maintenance
            onDone={() => {
              setPlanning(false);
              reload();
            }}
          />
        </Section>
      )}
      {data?.windows.map((w) => (
        <div
          key={w.id}
          className="alert alert-warn row"
          style={{ justifyContent: "space-between", alignItems: "center" }}
        >
          <span className="small">
            <strong>Maintenance active:</strong>{" "}
            {w.customer_name ?? w.connection_name} until {when(w.ends_at)} —{" "}
            {w.reason}. Notifications muted, evidence still recorded.
          </span>
          {lead && (
            <button
              className="btn btn-sm"
              onClick={() =>
                api.post(`/maintenance/${w.id}/end`).then(reload, setActError)
              }
            >
              End now
            </button>
          )}
        </div>
      ))}
      {!data && !error && <Loading />}
      {data && data.situations.length === 0 && (
        <Empty icon={<CircleCheck size={22} />} title="No open situations">
          Nothing is open right now. Resolved issues from the last 7 days are
          below.
        </Empty>
      )}
      {data && data.situations.length > 0 && (
        <div className="split">
          <Section className="main-col">
            <div className="flush-table">
              <table>
                <thead>
                  <tr>
                    <th>ID</th>
                    <th>Situation</th>
                    <th>Condition</th>
                    <th>Findings</th>
                    <th>Owner</th>
                    <th>Opened</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {data.situations.map((s) => (
                    <tr
                      key={s.id}
                      className={`select-row${picked?.id === s.id ? " on" : ""}`}
                      onClick={() => setSel(s.id)}
                    >
                      <td className="mono">{ref(s.id)}</td>
                      <td>
                        <button
                          type="button"
                          className="linkbtn"
                          onClick={() => setSel(s.id)}
                        >
                          {s.members.length > 1
                            ? `${s.members.length} checks · one cause`
                            : s.members[0].title}
                        </button>
                        <div className="muted small">
                          {who(s)}
                          {s.acknowledged_at && " · acknowledged"}
                        </div>
                      </td>
                      <td>
                        <StateBadge value={s.condition} />
                      </td>
                      <td>{s.members.length}</td>
                      <td className="small">
                        {s.assigned_to_name ?? <span className="muted">—</span>}
                      </td>
                      <td className="small">{ago(s.opened_at)}</td>
                      <td>
                        <Link
                          className="why-link"
                          to={`/issues/${s.members[0].id}`}
                          onClick={(e) => e.stopPropagation()}
                        >
                          Why? →
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Section>
          {picked && (
            <Workflow
              key={picked.id}
              s={picked}
              canAct={canAct}
              onDone={reload}
            />
          )}
        </div>
      )}
      {data && data.resolved.length > 0 && (
        <Section
          title={`Resolved in the last 7 days (${data.resolved.length})`}
          sub="Record the confirmed cause after recovery — recorded causes show which fixes and playbooks work."
        >
          <div className="flush-table">
            <table>
              <thead>
                <tr>
                  <th>Issue</th>
                  <th>Who</th>
                  <th>Was</th>
                  <th>Resolved</th>
                  <th>Confirmed cause</th>
                </tr>
              </thead>
              <tbody>
                {data.resolved.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <Link to={`/issues/${r.id}`}>{r.title}</Link>
                    </td>
                    <td className="small">{who(r)}</td>
                    <td>
                      <StateBadge value={r.condition} />
                    </td>
                    <td className="small">{ago(r.closed_at)}</td>
                    <td>
                      {canAct ? (
                        <select
                          aria-label={`Confirmed cause for ${r.title}`}
                          value={r.cause ?? ""}
                          onChange={(e) =>
                            e.target.value && setCause(r.id, e.target.value)
                          }
                          style={{ height: 30 }}
                        >
                          <option value="">
                            Select after verified recovery…
                          </option>
                          {data.causes.map((c) => (
                            <option key={c}>{c}</option>
                          ))}
                        </select>
                      ) : (
                        <span className="small">{r.cause ?? "—"}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>
      )}
    </>
  );
}
