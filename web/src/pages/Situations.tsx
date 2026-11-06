import {
  SIDE_LABEL,
  type CauseOption,
  type CauseSide,
  type SeenBeforeData,
} from "./Known";
import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { CircleCheck } from "lucide-react";
import { api, when } from "../api";
import { useAuth } from "../auth";
import { Empty, ErrorNote, Loading, PageHead, useLoad } from "../ui";
import { useInScope } from "../scope";
import { FactStrip, Section, StateBadge, Topbar } from "../kit";
import { ago } from "./Baseline";

// Issues · Situations. Primary question: "Which problems share one cause, and who is handling them?"
// Owner API: GET /api/situations (grouped by the worker; one situation = one probable root cause).
// Details on /issues/situations/:id (SituationDetail.tsx). Acknowledged ≠ recovered.

export const ISSUE_TABS = [
  { label: "Problems", to: "/issues" },
  { label: "Situations & maintenance", to: "/issues/situations" },
  { label: "What Changed", to: "/issues/changed" },
  { label: "Change approvals", to: "/changes" },
  { label: "Playbooks", to: "/playbooks" },
];

export interface ChainLink {
  issueId: string;
  title: string;
  level: string;
  levelLabel: string;
  condition: string;
  openedAt: string;
  explanation: string;
  link: string | null;
}
export interface Analysis {
  level?: string;
  summary?: string;
  chain?: ChainLink[];
  potential?: {
    total: number;
    why: string;
    top: Array<{ itemId: string; what: string; note: string }>;
  };
  impact?: string[];
  ruledOut?: Array<{ name: string; detail: string }>;
  changes?: Array<{ title: string; when: string; note: string }>;
  // The probable cause in words, what supports it, and what OpsX cannot see. Confirmed only by an engineer.
  cause?: string;
  evidence?: string[];
  unknown?: string[];
  // How it closed: every alarm recovered (3 healthy checks), checks no longer watched, or removed with a connection.
  closedBy?: "verified" | "not_watched" | "removed";
  // R3: past verified situations with a confirmed cause that look like this one.
  seenBefore?: SeenBeforeData;
}
export interface Situation {
  id: string;
  title: string;
  condition: string;
  customer_id: string | null;
  customer_name: string | null;
  connection_id: string | null;
  connection_name: string | null;
  opened_at: string;
  closed_at: string | null;
  root_issue_id: string | null;
  root_level: string | null;
  analysis: Analysis;
  acknowledged_at: string | null;
  acknowledged_by_name: string | null;
  assigned_to: string | null;
  assigned_to_name: string | null;
  cause: string | null;
  cause_side?: string | null;
  cause_note?: string | null;
  cause_by_name?: string | null;
  cause_at?: string | null;
  members: Array<{
    id: string;
    title: string;
    condition: string;
    opened_at: string;
    closed_at: string | null;
    pinned: boolean;
  }>;
  open: number;
  notes: Array<{ text: string; created_at: string; author: string | null }>;
}
interface Data {
  situations: Situation[];
  resolved: Situation[];
  windows: Array<{
    id: string;
    reason: string;
    starts_at: string;
    ends_at: string;
    customer_name: string | null;
    connection_name: string | null;
    created_by_name: string | null;
  }>;
  waiting: number;
  causes: CauseOption[];
}

export const ref = (id: string) => `S-${id.slice(0, 4).toUpperCase()}`;
export const who = (s: {
  customer_name: string | null;
  connection_name: string | null;
  analysis?: Analysis;
}) =>
  s.customer_name ??
  (s.analysis?.level === "opsx"
    ? "OpsX side"
    : `Shared · ${s.connection_name ?? "server"}`);
export const LEVEL_LABEL: Record<string, string> = {
  opsx: "OpsX itself",
  access: "OpsX access",
  server: "Splunk server",
  forwarder: "Forwarder",
  source: "Source",
  signal: "Volume or quality",
  allowance: "Licence allowance",
};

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
  const [planning, setPlanning] = useState(false);
  const [actError, setActError] = useState<unknown>(null);
  const setCause = async (id: string, cause: string) => {
    setActError(null);
    try {
      await api.post(`/situations/${id}/cause`, { cause });
      reload();
    } catch (err) {
      setActError(err);
    }
  };
  const open = data?.situations ?? [];
  const alarms = open.reduce((n, s) => n + s.open, 0);
  return (
    <>
      <Topbar crumbs={["Issues", "Situations"]} tabs={ISSUE_TABS} />
      <PageHead
        title="Situations"
        sub="Many alarms, one probable root cause — every alarm kept and linked"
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
      {data && (
        <section className="card stack verdict">
          <div className="meta">
            <StateBadge
              value={
                open.some((x) => x.condition === "broken")
                  ? "broken"
                  : open.length
                    ? "degraded"
                    : "healthy"
              }
            />
            <span>one row per probable root cause</span>
          </div>
          <h1>
            {open.length
              ? `${open.length} open situation${open.length > 1 ? "s" : ""} · ${alarms} alarm${alarms === 1 ? "" : "s"}`
              : "No open situation"}
          </h1>
          <FactStrip
            facts={[
              {
                label: "Broken",
                value: String(
                  open.filter((x) => x.condition === "broken").length,
                ),
                note: "a promise is not met now",
              },
              {
                label: "Not acknowledged",
                value: String(open.filter((x) => !x.acknowledged_at).length),
                note: "nobody has taken it yet",
              },
              {
                label: "Fewer things to chase",
                value: String(Math.max(0, alarms - open.length)),
                note: "alarms grouped under a cause",
              },
            ]}
          />
        </section>
      )}
      {data && data.waiting > 0 && (
        <p className="muted small">
          {data.waiting} new alarm(s) not grouped yet — the worker groups them
          within a minute. They are on the Action queue meanwhile.
        </p>
      )}
      {data && open.length === 0 && (
        <Empty icon={<CircleCheck size={22} />} title="No open situations">
          Nothing is open right now. Resolved situations from the last 7 days
          are below.
        </Empty>
      )}
      {open.length > 0 && (
        <Section
          title="Open situations"
          sub="Worst first. Each row is one probable root cause and the alarms that follow from it."
        >
          <div className="flush-table">
            <table>
              <thead>
                <tr>
                  <th>Situation</th>
                  <th>Probable cause</th>
                  <th>Condition</th>
                  <th>Alarms</th>
                  <th>Owner</th>
                  <th>Opened</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {open.map((s) => (
                  <tr key={s.id}>
                    <td>
                      <Link to={`/issues/situations/${s.id}`}>{s.title}</Link>
                      <div className="muted small">
                        {who(s)} · <span className="mono">{ref(s.id)}</span>
                        {s.acknowledged_at
                          ? " · acknowledged"
                          : " · not acknowledged"}
                      </div>
                    </td>
                    <td className="small" style={{ maxWidth: 340 }}>
                      {s.analysis.cause
                        ? `${s.analysis.cause[0].toUpperCase()}${s.analysis.cause.slice(1)}`
                        : (LEVEL_LABEL[s.root_level ?? ""] ?? "—")}
                    </td>
                    <td>
                      <StateBadge value={s.condition} />
                    </td>
                    <td>{s.open}</td>
                    <td className="small">
                      {s.assigned_to_name ?? <span className="muted">—</span>}
                    </td>
                    <td className="small">{ago(s.opened_at)}</td>
                    <td>
                      <Link
                        className="why-link"
                        to={`/issues/situations/${s.id}`}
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
                  <th>Situation</th>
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
                      <Link to={`/issues/situations/${r.id}`}>{r.title}</Link>
                      <div className="muted small">
                        {r.members.length} alarm(s)
                      </div>
                    </td>
                    <td className="small">{who(r)}</td>
                    <td>
                      <StateBadge value={r.condition} />
                    </td>
                    <td className="small">
                      {ago(r.closed_at)}
                      {r.analysis.closedBy &&
                        r.analysis.closedBy !== "verified" && (
                          <div className="muted">not a verified recovery</div>
                        )}
                    </td>
                    <td>
                      {r.cause ? (
                        <span className="small">
                          {r.cause}
                          <div className="muted">
                            {SIDE_LABEL[
                              (r.cause_side as CauseSide) ?? "undetermined"
                            ] ?? ""}
                            {r.cause_note ? ` · ${r.cause_note}` : ""}
                          </div>
                        </span>
                      ) : canAct && r.analysis.closedBy === "verified" ? (
                        <select
                          aria-label={`Confirmed cause for ${r.title}`}
                          value=""
                          onChange={(e) =>
                            e.target.value && setCause(r.id, e.target.value)
                          }
                          style={{ height: 30 }}
                        >
                          <option value="">Record the cause…</option>
                          {(["customer", "ours", "undetermined"] as const).map(
                            (g) => (
                              <optgroup key={g} label={SIDE_LABEL[g]}>
                                {data.causes
                                  .filter((c) => c.side === g)
                                  .map((c) => (
                                    <option key={c.cause}>{c.cause}</option>
                                  ))}
                              </optgroup>
                            ),
                          )}
                        </select>
                      ) : (
                        <span className="small muted">—</span>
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
