import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { CircleCheck, CircleSlash } from "lucide-react";
import { api } from "../api";
import { useAuth } from "../auth";
import { ErrorNote, Loading, PageHead, useLoad } from "../ui";
import {
  KeyValues,
  KpiCard,
  Section,
  StateBadge,
  Topbar,
  toneOf,
} from "../kit";
import { ago } from "./Baseline";
import {
  ISSUE_TABS,
  LEVEL_LABEL,
  ref,
  who,
  type ChainLink,
  type Situation,
} from "./Situations";

// Issues · Situation. Primary question: "What is the probable root cause of these alarms, what does it harm,
// and what was ruled out?" Owner API: GET /api/situations/:id. Built by explicit rules (correlate.ts), never
// AI: same path + started within 30 min; the highest broken link is the probable root cause.

interface Detail extends Situation {
  merged_into: string | null;
  others: Array<{ id: string; title: string }>;
  causes: string[];
}

const clock = (iso: string) =>
  `${new Date(iso).toISOString().slice(11, 16)} UTC`;

function Node({
  n,
  chip,
  to,
  tone,
}: {
  n: { title: string; detail: string };
  chip?: string | null;
  to?: string;
  tone: string;
}) {
  const body = (
    <>
      <span className="row" style={{ gap: 6, alignItems: "center" }}>
        <span className={`dot bg-${tone}`} aria-hidden="true" />
        <strong className="small">{n.title}</strong>
        {chip && <span className={`chip tone-${tone}`}>{chip}</span>}
      </span>
      <span className="small muted cm-detail">{n.detail}</span>
    </>
  );
  return to ? (
    <Link to={to} className={`cm-node edge-${tone}`}>
      {body}
    </Link>
  ) : (
    <div className={`cm-node edge-${tone}`}>{body}</div>
  );
}

// Left to right in the direction harm flows: the probable root cause → the alarms it explains → the checks it can
// reach next. Each effect carries the link type OpsX has evidence for.
function Chain({ s }: { s: Detail }) {
  const chain = s.analysis.chain ?? [];
  const [root, ...effects] = chain;
  const potential = s.analysis.potential;
  const node = (c: ChainLink) => ({
    title: c.title,
    detail: `${c.levelLabel} · ${c.condition} since ${clock(c.openedAt)} — ${c.explanation.slice(0, 180)}`,
  });
  return (
    <Section
      title="Causal chain"
      sub="Left to right: probable root cause → the alarms it explains → checks on the same path with no alarm yet. Only links OpsX has evidence for."
    >
      <div className="causemap">
        <div className="cm-col">
          <span className="cm-head">Probable root cause</span>
          {root ? (
            <Node
              n={node(root)}
              chip={LEVEL_LABEL[s.analysis.level ?? root.level]}
              to={`/issues/${root.issueId}`}
              tone={toneOf(root.condition)}
            />
          ) : (
            <span className="muted small">Not worked out yet</span>
          )}
        </div>
        <div className="cm-col">
          <span className="cm-head">Effects ({effects.length})</span>
          {effects.length === 0 && (
            <span className="muted small">
              No other alarm on this path — a single alarm.
            </span>
          )}
          {effects.slice(0, 8).map((c) => (
            <Node
              key={c.issueId}
              n={node(c)}
              chip={c.link}
              to={`/issues/${c.issueId}`}
              tone={toneOf(c.condition)}
            />
          ))}
          {effects.length > 8 && (
            <span className="muted small">
              +{effects.length - 8} more in “Alarms” below
            </span>
          )}
        </div>
        <div className="cm-col">
          <span className="cm-head">
            Potentially affected ({potential?.total ?? 0})
          </span>
          {!potential?.total && (
            <span className="muted small">
              {s.analysis.level === "access" || s.analysis.level === "opsx"
                ? "Not known: OpsX cannot read this Splunk."
                : "No other check on this path."}
            </span>
          )}
          {potential?.top.map((p) => (
            <Node
              key={p.itemId}
              n={{ title: p.what, detail: p.note }}
              chip="no alarm yet"
              tone="muted"
            />
          ))}
          {potential && potential.total > potential.top.length && (
            <span className="muted small">
              +{potential.total - potential.top.length} more
            </span>
          )}
        </div>
      </div>
      <span className="muted small">
        Link types: on this Splunk server · same host · same index · stopped
        together on the same Splunk · same Splunk, same time. {potential?.why}
      </span>
    </Section>
  );
}

function Workflow({ s, reload }: { s: Detail; reload: () => void }) {
  const role = useAuth().me?.user.role;
  const canAct = role === "admin" || role === "soc_lead" || role === "engineer";
  const people = useLoad(() =>
    api.get<Array<{ id: string; name: string; role: string }>>("/people"),
  );
  const [note, setNote] = useState("");
  const [other, setOther] = useState("");
  const [error, setError] = useState<unknown>(null);
  const act = async (path: string, body?: Record<string, unknown>) => {
    setError(null);
    try {
      await api.post(path, body);
      reload();
      return true;
    } catch (err) {
      setError(err);
      return false;
    }
  };
  const open = !s.closed_at;
  return (
    <Section
      className="side-col"
      title="Workflow"
      sub="Acknowledged ≠ recovered"
    >
      <KeyValues
        rows={[
          [
            "Acknowledged",
            s.acknowledged_at
              ? `${s.acknowledged_by_name ?? "—"} · ${ago(s.acknowledged_at)}`
              : "not yet",
          ],
          ["Owner", s.assigned_to_name ?? "nobody"],
          [
            "Confirmed cause",
            s.cause ?? (open ? "after recovery" : "not recorded"),
          ],
        ]}
      />
      <ErrorNote error={error} />
      {canAct && open && (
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
          {s.others.length > 0 && (
            <form
              className="row"
              style={{ gap: 8 }}
              onSubmit={(e) => {
                e.preventDefault();
                if (other) act(`/situations/${s.id}/merge`, { otherId: other });
              }}
            >
              <select
                aria-label="Merge another situation into this one"
                value={other}
                onChange={(e) => setOther(e.target.value)}
                style={{ flex: 1, minWidth: 0, height: 30 }}
              >
                <option value="">Same problem as…</option>
                {s.others.map((o) => (
                  <option key={o.id} value={o.id}>
                    {ref(o.id)} · {o.title}
                  </option>
                ))}
              </select>
              <button className="btn btn-sm" disabled={!other}>
                Merge
              </button>
            </form>
          )}
        </>
      )}
      {canAct && !open && !s.merged_into && (
        <label className="field">
          Confirmed cause
          <select
            value={s.cause ?? ""}
            onChange={(e) =>
              e.target.value &&
              act(`/situations/${s.id}/cause`, { cause: e.target.value })
            }
            style={{ height: 30 }}
          >
            <option value="">Select after verified recovery…</option>
            {s.causes.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
      )}
      {canAct && (
        <form
          className="row"
          style={{ gap: 8 }}
          onSubmit={(e) => {
            e.preventDefault();
            if (note.trim())
              act(`/situations/${s.id}/notes`, { text: note }).then(
                (ok) => ok && setNote(""),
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
      )}
      {s.notes.map((n, i) => (
        <p key={i} className="small">
          <span className="muted">
            {n.author ?? "—"} · {ago(n.created_at)}:
          </span>{" "}
          {n.text}
        </p>
      ))}
    </Section>
  );
}

export function SituationDetail() {
  const { id = "" } = useParams();
  const role = useAuth().me?.user.role;
  const canAct = role === "admin" || role === "soc_lead" || role === "engineer";
  const {
    data: s,
    error,
    reload,
  } = useLoad(() => api.get<Detail>(`/situations/${id}`), [id]);
  const [picked, setPicked] = useState<string[]>([]);
  const [splitError, setSplitError] = useState<unknown>(null);
  if (!s)
    return (
      <>
        <Topbar crumbs={["Issues", "Situations"]} tabs={ISSUE_TABS} />
        <ErrorNote error={error} />
        {!error && <Loading />}
      </>
    );
  const a = s.analysis;
  const open = s.members.filter((m) => !m.closed_at);
  const split = async () => {
    setSplitError(null);
    try {
      const r = await api.post<{ id: string }>(`/situations/${s.id}/split`, {
        issueIds: picked,
      });
      setPicked([]);
      reload();
      return r;
    } catch (err) {
      setSplitError(err);
    }
  };
  return (
    <>
      <Topbar
        crumbs={["Issues", "Situations", ref(s.id)]}
        tabs={ISSUE_TABS.map((t) => ({
          ...t,
          active: t.to === "/issues/situations",
        }))}
      />
      <PageHead
        title={s.title}
        sub={`${who(s)} · opened ${ago(s.opened_at)} · ${open.length} of ${s.members.length} alarm(s) open`}
        actions={
          <StateBadge
            value={s.closed_at ? "healthy" : s.condition}
            label={s.closed_at ? "Resolved" : undefined}
          />
        }
      />
      <ErrorNote error={error} />
      {s.merged_into && (
        <div className="alert small">
          A person merged this situation into{" "}
          <Link to={`/issues/situations/${s.merged_into}`}>
            {ref(s.merged_into)}
          </Link>
          .
        </div>
      )}
      {s.closed_at &&
        !s.merged_into &&
        (a.closedBy === "verified" ? (
          <div className="alert alert-ok small">
            <CircleCheck size={14} aria-hidden="true" /> Resolved{" "}
            {ago(s.closed_at)}: every alarm recovered with 3 healthy checks in a
            row.
          </div>
        ) : (
          <div className="alert alert-warn small">
            Closed {ago(s.closed_at)}, <strong>not a verified recovery</strong>:{" "}
            {a.closedBy === "removed"
              ? "its alarms were removed with their connection."
              : "its checks are no longer watched (expectation no longer approved, or the customer was paused)."}
          </div>
        ))}
      <div className="grid-kpi">
        <KpiCard
          label={s.cause ? "Cause (confirmed)" : "Probable cause"}
          value={LEVEL_LABEL[a.level ?? s.root_level ?? ""] ?? "—"}
          note="the highest broken link on the path"
        />
        <KpiCard
          label="Alarms explained"
          value={`${open.length} / ${s.members.length}`}
          tone={open.length ? toneOf(s.condition) : "ok"}
          note="open / all in this situation"
        />
        <KpiCard
          label="Potentially affected"
          value={a.potential?.total ?? 0}
          tone={a.potential?.total ? "warn" : "fg"}
          note="same path, no alarm yet"
        />
        <KpiCard
          label="Owner"
          value={s.assigned_to_name ?? "nobody"}
          tone={s.assigned_to_name ? "fg" : "muted"}
          note={
            s.acknowledged_at
              ? `acknowledged ${ago(s.acknowledged_at)}`
              : "not acknowledged"
          }
        />
      </div>
      <Section
        title={s.cause ? "Cause" : "Probable cause"}
        sub="Explicit rules (same path, started within 30 min), never AI. A probable cause is a hypothesis until an engineer confirms the cause after recovery (Workflow)."
        actions={
          s.cause ? (
            <span className="pill tone-ok">Confirmed by an engineer</span>
          ) : (
            <span className="pill tone-warn">Probable — not confirmed</span>
          )
        }
      >
        {s.cause ? (
          <p>
            <strong>Confirmed cause: {s.cause}.</strong>{" "}
            <span className="muted">
              OpsX's hypothesis was: {a.cause ?? "—"}.
            </span>
          </p>
        ) : (
          <p>
            <strong>
              {a.cause
                ? `${a.cause[0].toUpperCase()}${a.cause.slice(1)}.`
                : (a.summary ??
                  "Not worked out yet — the worker refreshes every cycle.")}
            </strong>
          </p>
        )}
        {a.evidence?.length || a.unknown?.length ? (
          <div className="split">
            <div className="main-col stack" style={{ gap: 4 }}>
              <span className="small" style={{ fontWeight: 600 }}>
                Evidence for it
              </span>
              {(a.evidence ?? []).map((e) => (
                <span key={e} className="small">
                  • {e}
                </span>
              ))}
            </div>
            <div className="side-col stack" style={{ gap: 4 }}>
              <span className="small" style={{ fontWeight: 600 }}>
                Still unknown — OpsX cannot see this
              </span>
              {(a.unknown ?? []).map((u) => (
                <span key={u} className="small muted">
                  • {u}
                </span>
              ))}
            </div>
          </div>
        ) : null}
        {a.summary && <p className="muted small">{a.summary}</p>}
      </Section>
      <Chain s={s} />
      <div className="split">
        <div className="main-col stack">
          <Section title="Impact" sub="Measured only — no estimates">
            {a.impact?.length ? (
              <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>
                {a.impact.map((x, i) => (
                  <li key={i}>{x}</li>
                ))}
              </ul>
            ) : (
              <p className="muted small">
                Nothing measured beyond the alarms themselves.
              </p>
            )}
          </Section>
          <Section
            title="Ruled out"
            sub="Steps of the root cause's investigation that came back healthy"
          >
            {a.ruledOut?.length ? (
              a.ruledOut.map((r) => (
                <div key={r.name} className="row small" style={{ gap: 8 }}>
                  <CircleCheck
                    size={14}
                    className="tone-ok"
                    aria-hidden="true"
                  />
                  <span>
                    <strong>{r.name}</strong> — {r.detail}
                  </span>
                </div>
              ))
            ) : (
              <p className="muted small">
                Nothing ruled out yet (the investigation found no healthy step,
                or has not run).
              </p>
            )}
          </Section>
          <Section
            title="Changes at the time"
            sub="Approved or done change requests and changed expectations within 2 h of the start"
          >
            {a.changes?.length ? (
              a.changes.map((c) => (
                <div
                  key={c.title + c.when}
                  className="row small"
                  style={{ justifyContent: "space-between", gap: 8 }}
                >
                  <strong>{c.title}</strong>
                  <span className="muted">{c.note}</span>
                </div>
              ))
            ) : (
              <p className="muted small">
                <CircleSlash size={14} aria-hidden="true" /> No recorded change
                around the start.
              </p>
            )}
          </Section>
          <Section
            title={`Alarms (${s.members.length})`}
            sub="Every alarm stays a full issue with its own Why?. Split moves the ticked ones to their own situation."
            actions={
              canAct &&
              open.length > 1 &&
              !s.closed_at && (
                <button
                  className="btn btn-sm"
                  disabled={!picked.length || picked.length === open.length}
                  onClick={split}
                >
                  Split {picked.length || ""} into a new situation
                </button>
              )
            }
          >
            <ErrorNote error={splitError} />
            <div className="flush-table">
              <table>
                <thead>
                  <tr>
                    {canAct && open.length > 1 && !s.closed_at && (
                      <th aria-label="Pick" />
                    )}
                    <th>Alarm</th>
                    <th>Role</th>
                    <th>Condition</th>
                    <th>Opened</th>
                  </tr>
                </thead>
                <tbody>
                  {s.members.map((m) => {
                    const link = a.chain?.find((c) => c.issueId === m.id);
                    return (
                      <tr key={m.id}>
                        {canAct && open.length > 1 && !s.closed_at && (
                          <td>
                            {!m.closed_at && (
                              <input
                                type="checkbox"
                                aria-label={`Pick ${m.title}`}
                                checked={picked.includes(m.id)}
                                onChange={(e) =>
                                  setPicked(
                                    e.target.checked
                                      ? [...picked, m.id]
                                      : picked.filter((x) => x !== m.id),
                                  )
                                }
                              />
                            )}
                          </td>
                        )}
                        <td>
                          <Link to={`/issues/${m.id}`}>{m.title}</Link>
                          {m.pinned && (
                            <span className="muted small">
                              {" "}
                              · placed by a person
                            </span>
                          )}
                        </td>
                        <td className="small">
                          {m.id === s.root_issue_id
                            ? "probable root cause"
                            : (link?.link ?? (m.closed_at ? "recovered" : "—"))}
                        </td>
                        <td>
                          <StateBadge
                            value={m.closed_at ? "healthy" : m.condition}
                            label={m.closed_at ? "Recovered" : undefined}
                          />
                        </td>
                        <td className="small">{ago(m.opened_at)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Section>
        </div>
        <Workflow s={s} reload={reload} />
      </div>
      <p className="muted small">
        Source: OpsX issues and their investigations, grouped every worker
        cycle. Slack gets one message per situation: when it opens, when it gets
        worse, and when it is resolved.
      </p>
    </>
  );
}
