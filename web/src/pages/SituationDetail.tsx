import {
  CauseForm,
  SeenBefore,
  SIDE_LABEL,
  type CauseOption,
  type CauseSide,
} from "./Known";
import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { CircleCheck } from "lucide-react";
import { api } from "../api";
import { useAuth } from "../auth";
import { ErrorNote, Loading, useLoad } from "../ui";
import {
  Checked,
  FactStrip,
  KeyValues,
  Section,
  StateBadge,
  Topbar,
  toneOf,
} from "../kit";
import { firstSentence } from "../facts";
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
  causes: CauseOption[];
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
    <Link to={to} className="cm-node">
      {body}
    </Link>
  ) : (
    <div className="cm-node">{body}</div>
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
    detail: `${c.levelLabel} · ${c.condition} since ${clock(c.openedAt)}`,
  });
  return (
    <Section
      title="Causal chain"
      sub="Left to right, the way harm travels. Only links OpsX has evidence for."
    >
      <div className="causemap three">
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
      title="Work on it"
      sub="Acknowledged is not recovered"
    >
      <KeyValues
        rows={[
          [
            "Confirmed cause",
            s.cause
              ? `${s.cause} · ${SIDE_LABEL[(s.cause_side as CauseSide) ?? "undetermined"]}${s.cause_by_name ? ` · ${s.cause_by_name}` : ""}`
              : open
                ? "after recovery"
                : "not recorded",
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
      {canAct &&
        !open &&
        !s.merged_into &&
        s.analysis.closedBy === "verified" && (
          <CauseForm
            key={`${s.cause}|${s.cause_side}|${s.cause_note}`}
            situationId={s.id}
            causes={s.causes}
            current={{
              cause: s.cause,
              side: s.cause_side ?? null,
              note: s.cause_note ?? null,
            }}
            onSaved={reload}
          />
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
      <section className="card stack verdict">
        <div className="meta">
          <StateBadge
            value={s.closed_at ? "healthy" : s.condition}
            label={s.closed_at ? "Resolved" : undefined}
          />
          <span>{who(s)}</span>
          <span>opened {ago(s.opened_at)}</span>
          <span className="mono">{ref(s.id)}</span>
        </div>
        <h1>
          {s.cause
            ? s.cause
            : a.cause
              ? `${a.cause[0].toUpperCase()}${a.cause.slice(1)}`
              : s.title}
        </h1>
        <p className="cause">
          {s.cause ? (
            <>
              <strong>Confirmed by an engineer.</strong> OpsX's probable cause
              was: {a.cause ?? "—"}.
            </>
          ) : (
            <>
              <strong>Probable cause, not confirmed.</strong>{" "}
              {LEVEL_LABEL[a.level ?? s.root_level ?? ""] ?? ""} level ·{" "}
              {s.title}
            </>
          )}
        </p>
        {!s.cause && <SeenBefore data={a.seenBefore} />}
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          {s.root_issue_id && (
            <Link className="btn" to={`/issues/${s.root_issue_id}`}>
              See the evidence
            </Link>
          )}
          {s.customer_id ? (
            <Link
              className="btn"
              to={`/customers/${s.customer_id}?tab=topology`}
            >
              See the topology
            </Link>
          ) : (
            <Link className="btn" to="/infrastructure/map">
              See the dependency map
            </Link>
          )}
          {!s.closed_at && s.root_issue_id && (
            <Link
              className="btn"
              to={`/changes/new?${new URLSearchParams({ issueId: s.root_issue_id, title: s.title, ...(s.customer_id ? { customerId: s.customer_id } : {}) })}`}
            >
              Request a change
            </Link>
          )}
          <Link className="btn" to="/reports">
            Report
          </Link>
        </div>
        <FactStrip
          facts={[
            {
              label: "Alarms open",
              value: `${open.length} of ${s.members.length}`,
            },
            {
              label: "Potentially affected",
              value: String(a.potential?.total ?? 0),
              note: "same path, no alarm yet",
            },
            { label: "Owner", value: s.assigned_to_name ?? "nobody" },
            {
              label: "Acknowledged",
              value: s.acknowledged_at ? ago(s.acknowledged_at) : "not yet",
              note: s.acknowledged_by_name ?? undefined,
            },
          ]}
        />
      </section>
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
      <Section
        title="Why OpsX thinks so"
        sub="Explicit rules (same path, started within 30 min), never AI"
      >
        {a.evidence?.length || a.unknown?.length || a.ruledOut?.length ? (
          <Checked
            steps={[
              // "Checked and fine" lines are listed below as Ruled out.
              ...(a.evidence ?? [])
                .filter((e) => !e.startsWith("Checked and fine"))
                .map((e) => ({
                  name: firstSentence(e),
                  state: "warn" as const,
                  word: "Evidence",
                  short: "",
                })),
              ...(a.ruledOut ?? []).map((r) => ({
                name: r.name,
                state: "ok" as const,
                word: "Ruled out",
                short: firstSentence(r.detail),
                more:
                  r.detail.length > firstSentence(r.detail).length + 2
                    ? r.detail
                    : undefined,
              })),
              ...(a.unknown ?? []).map((u) => ({
                name: u,
                state: "skip" as const,
                word: "Cannot see",
                short: "",
              })),
            ]}
          />
        ) : (
          <p className="muted small">
            {a.summary ??
              "Not worked out yet — the worker refreshes every cycle."}
          </p>
        )}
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
          <Section title="Changes at the time" sub="Within 2 h of the start">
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
                No recorded change around the start.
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
        Source: OpsX issues and investigations, regrouped every worker cycle.
        Slack gets one message per situation.
      </p>
    </>
  );
}
