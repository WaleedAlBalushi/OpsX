import { openReport } from "../app/report/generate";
import { useState, type ReactNode } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { api } from "../api";
import { useAuth } from "../auth";
import { ChangeEvidence } from "./ChangeEvidence";
import { ApprovalNotifications } from "./ChangeNotify";
import { Topbar, KeyValues } from "../kit";
import { ErrorNote, Loading, useLoad } from "../ui";
import { Tag } from "../console/deck";
import {
  CHANGE_TABS,
  fmt,
  KIND_WORD,
  ref,
  RISK_TONE,
  StatusTag,
  Track,
  windowText,
  type Status,
  type Target,
} from "./ChangeShared";
import { Explain } from "../app/explain";

// Change Management › one change. One question: what is this change, where does it stand, and what happens next?
// Top: the decision or next step for the person looking; then the proposal; then resources, muting, the record of
// the work and the full timeline. API: GET /api/changes/:id, POST /api/changes/:id/<action>, /comment.

interface Detail {
  id: string;
  number: number;
  status: Status;
  label: string;
  title: string;
  reason: string;
  what_changes: string | null;
  impact: string | null;
  verification_plan: string | null;
  steps: string | null;
  rollback: string | null;
  environment: string;
  change_type: string | null;
  risk: string | null;
  window_start: string | null;
  window_end: string | null;
  suppress_alerts: boolean;
  customer_name: string | null;
  issue_id: string | null;
  issue_title: string | null;
  issue_condition: string | null;
  issue_closed_at: string | null;
  requested_by: string | null;
  requested_by_name: string | null;
  requested_at: string;
  submitted_at: string | null;
  approver_name: string | null;
  approver_id: string | null;
  notify_to: string[];
  notify_cc: string[];
  mail_sender: string | null;
  decided_by_name: string | null;
  decided_at: string | null;
  decision_note: string | null;
  done_by_name: string | null;
  done_at: string | null;
  done_note: string | null;
  implemented_start: string | null;
  result: string | null;
  deviation: string | null;
  cancel_note: string | null;
  close_note: string | null;
  version: number;
  verification: Array<{ type: string; minutes?: number; hours?: number }>;
  verify_hours: number;
  verification_result: {
    checked_at: string;
    outcome: string;
    conditions: Array<{
      type: string;
      label: string;
      state: "pending" | "passed" | "failed";
      detail: string;
    }>;
  } | null;
  report: {
    why: string[];
    impact: string[];
    during: string[];
    proof: string[];
  } | null;
  maintenance: { id: string; starts_at: string; ends_at: string } | null;
  targets: Target[];
  /** Operations (AWS or Splunk service, ADR-0010/0011) that name this change as their authority. */
  operations?: Array<{ id: string; number: number; action: string; target_kind: string; resource_name: string | null; status: string; requested_at: string; finished_at: string | null; error: string | null; requester: string }>;
  suppressChecks: Array<{
    id: string;
    kind: string;
    subject: string;
    customer: string;
  }>;
  events: Array<{
    id: number;
    at: string;
    actor_label: string;
    kind: string;
    from_status: string | null;
    to_status: string | null;
    note: string | null;
    detail: Record<string, unknown>;
  }>;
  allowed: string[];
}

const WORD: Record<string, string> = {
  draft: "Draft",
  requested: "Submitted",
  changes_requested: "Returned for changes",
  approved: "Approved",
  scheduled: "Scheduled",
  rejected: "Rejected",
  implemented: "Implemented",
  verified: "Verified",
  verification_failed: "Verification failed",
  cancelled: "Cancelled",
  closed: "Closed",
};

function Text({
  label,
  value,
}: {
  label: string;
  value: string | null | undefined;
}) {
  if (!value) return null;
  return (
    <div className="cm-text">
      <span className="dk-label">{label}</span>
      <p>{value}</p>
    </div>
  );
}

export function ChangeDetail() {
  const { id } = useParams();
  const me = useAuth().me?.user;
  const [params] = useSearchParams();
  const notice = params.get("notice");
  const d = useLoad(() => api.get<Detail>(`/changes/${id}`), [id]);
  const [error, setError] = useState<unknown>(null);
  const [note, setNote] = useState("");
  const [open, setOpen] = useState<
    "schedule" | "implement" | "cancel" | "close" | null
  >(null);
  const [form, setForm] = useState({
    windowStart: "",
    windowEnd: "",
    startedAt: "",
    finishedAt: "",
    result: "success",
    deviation: "",
  });
  if (d.error) return <ErrorNote error={d.error} />;
  if (!d.data) return <Loading />;
  const c = d.data;
  const can = (a: string) => c.allowed.includes(a);
  const act = async (action: string, extra: Record<string, unknown> = {}) => {
    setError(null);
    try {
      await api.post(`/changes/${c.id}/${action}`, {
        note: note || undefined,
        version: c.version,
        ...extra,
      });
      setNote("");
      setOpen(null);
      d.reload();
    } catch (e) {
      setError(e);
    }
  };
  const iso = (v: string) => (v ? new Date(v).toISOString() : undefined);
  const decide = can("approve") || can("reject") || can("return");
  return (
    <>
      <Topbar
        crumbs={["Change Management", ref(c.number)]}
        tabs={CHANGE_TABS(null)}
      />
      <div className="page stack">
        <div className="page-head">
          <div>
            <h1>
              <span className="mono">{ref(c.number)}</span> {c.title}
            </h1>
            <p className="muted small">
              <StatusTag s={c.status} label={c.label} /> {c.change_type ?? "—"}{" "}
              · risk{" "}
              {c.risk ? (
                <Tag tone={RISK_TONE[c.risk] ?? "unk"}>{c.risk}</Tag>
              ) : (
                "—"
              )}{" "}
              · {windowText(c.window_start, c.window_end)} · requested by{" "}
              {c.requested_by_name ?? "—"}{" "}
              {fmt(c.submitted_at ?? c.requested_at)}
            </p>
          </div>
          <button
            type="button"
            className="btn cm-print"
            onClick={() => openReport()}
          >
            Report
          </button>
          {can("edit") && (
            <Link className="btn" to={`/changes/${c.id}/edit`}>
              {c.status === "draft"
                ? "Continue editing"
                : "Change and resubmit"}
            </Link>
          )}
        </div>
        <Track
          s={c.status}
          verified={c.events.some((e) => e.to_status === "verified")}
        />
        <ErrorNote error={error} />
        {notice && <p className="cm-note">{notice}</p>}
        {/* Two columns on a wide screen (redesign): what to do now on the right, sticky; the change itself on the left. */}
        <div className="cm-layout">
        <aside className="cm-side stack">

        {decide && (
          <section className="card stack cm-decide">
            <h2>Your decision</h2>
            <p className="muted small"><Explain>{"Approving doesn't run anything; the engineer does the work and records it afterwards."}</Explain></p>
            <textarea
              rows={2}
              placeholder="Note (required to reject or return)"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
            <div className="row" style={{ gap: 8 }}>
              <button
                className="btn btn-primary"
                onClick={() => act("approve")}
              >
                Approve
              </button>
              <button className="btn" onClick={() => act("return")}>
                Return for changes
              </button>
              <button className="btn" onClick={() => act("reject")}>
                Reject
              </button>
            </div>
          </section>
        )}
        {c.status === "requested" && !decide && (
          <p className="cm-note">
            <Tag tone="warn">Waiting for a decision</Tag>{" "}
            {c.approver_name
              ? `Asked: ${c.approver_name}.`
              : "Any SOC lead or admin can decide."}{" "}
            {c.requested_by && !decide
              ? "The person who wrote it can't decide it."
              : ""}
          </p>
        )}
        {(can("schedule") ||
          can("implement") ||
          can("reimplement") ||
          can("cancel") ||
          can("close") ||
          can("submit")) && (
          <section className="card stack">
            <h2>Next step</h2>
            <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
              {can("submit") && (
                <button
                  className="btn btn-primary"
                  onClick={() => act("submit")}
                >
                  Submit for approval
                </button>
              )}
              {can("schedule") && (
                <button
                  className="btn"
                  onClick={() =>
                    setOpen(open === "schedule" ? null : "schedule")
                  }
                >
                  {c.window_start ? "Change the window" : "Schedule"}
                </button>
              )}
              {(can("implement") || can("reimplement")) && (
                <button
                  className="btn btn-primary"
                  onClick={() =>
                    setOpen(open === "implement" ? null : "implement")
                  }
                >
                  Record the work done
                </button>
              )}
              {can("close") && (
                <button
                  className="btn"
                  onClick={() => setOpen(open === "close" ? null : "close")}
                >
                  Close
                </button>
              )}
              {can("cancel") && (
                <button
                  className="btn"
                  onClick={() =>
                    c.status === "draft"
                      ? act("cancel")
                      : setOpen(open === "cancel" ? null : "cancel")
                  }
                >
                  Cancel the change
                </button>
              )}
            </div>
            {open === "schedule" && (
              <div className="form">
                <label className="field">
                  Window start
                  <input
                    type="datetime-local"
                    value={form.windowStart}
                    onChange={(e) =>
                      setForm({ ...form, windowStart: e.target.value })
                    }
                  />
                </label>
                <label className="field">
                  Window end
                  <input
                    type="datetime-local"
                    value={form.windowEnd}
                    onChange={(e) =>
                      setForm({ ...form, windowEnd: e.target.value })
                    }
                  />
                </label>
                <button
                  className="btn btn-primary"
                  onClick={() =>
                    act("schedule", {
                      windowStart: iso(form.windowStart),
                      windowEnd: iso(form.windowEnd),
                    })
                  }
                >
                  Save the window
                </button>
              </div>
            )}
            {open === "implement" && (
              <div className="stack" style={{ gap: 8 }}>
                <div className="form">
                  <label className="field">
                    Started
                    <input
                      type="datetime-local"
                      value={form.startedAt}
                      onChange={(e) =>
                        setForm({ ...form, startedAt: e.target.value })
                      }
                    />
                  </label>
                  <label className="field">
                    Finished <span className="hint">empty = now</span>
                    <input
                      type="datetime-local"
                      value={form.finishedAt}
                      onChange={(e) =>
                        setForm({ ...form, finishedAt: e.target.value })
                      }
                    />
                  </label>
                  <label className="field">
                    Result
                    <select
                      value={form.result}
                      onChange={(e) =>
                        setForm({ ...form, result: e.target.value })
                      }
                    >
                      <option value="success">Done as planned</option>
                      <option value="partial">Partly done</option>
                      <option value="failed">Failed / rolled back</option>
                    </select>
                  </label>
                </div>
                <textarea
                  rows={3}
                  placeholder="What was done (required)"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
                <textarea
                  rows={2}
                  placeholder="Differences from the plan (optional)"
                  value={form.deviation}
                  onChange={(e) =>
                    setForm({ ...form, deviation: e.target.value })
                  }
                />
                <div>
                  <button
                    className="btn btn-primary"
                    onClick={() =>
                      act(can("reimplement") ? "reimplement" : "implement", {
                        startedAt: iso(form.startedAt),
                        finishedAt: iso(form.finishedAt),
                        result: form.result,
                        deviation: form.deviation || undefined,
                      })
                    }
                  >
                    Save the work record
                  </button>
                </div>
                <p className="muted small"><Explain>{"OpsX then checks the verification conditions it can check; it never marks a change verified without them."}</Explain></p>
              </div>
            )}
            {(open === "cancel" || open === "close") && (
              <div className="stack" style={{ gap: 8 }}>
                <textarea
                  rows={2}
                  placeholder={
                    open === "cancel"
                      ? "Why it is cancelled (required)"
                      : "Why it is closed (required)"
                  }
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
                <div>
                  <button className="btn btn-primary" onClick={() => act(open)}>
                    {open === "cancel"
                      ? "Cancel the change"
                      : "Close the change"}
                  </button>
                </div>
              </div>
            )}
          </section>
        )}

        <Timeline
          c={c}
          onComment={async (text) => {
            await api.post(`/changes/${c.id}/comment`, { note: text });
            d.reload();
          }}
        />
        </aside>
        <div className="cm-main stack">
        <section className="card stack">
          <h2>The proposal</h2>
          <div className="cm-grid">
            <Text label="What will change" value={c.what_changes} />
            <Text label="Why it is needed" value={c.reason} />
            <Text label="Expected impact" value={c.impact} />
            <Text label="Execution plan" value={c.steps} />
            <Text label="Verification plan" value={c.verification_plan} />
            <Text label="Rollback" value={c.rollback} />
          </div>
          {c.issue_id && (
            <p className="small">
              Linked issue:{" "}
              <Link to={`/issues/${c.issue_id}`}>{c.issue_title}</Link>{" "}
              {c.issue_closed_at ? (
                <Tag tone="ok">recovered {fmt(c.issue_closed_at)}</Tag>
              ) : (
                <Tag tone="warn">{c.issue_condition ?? "open"}</Tag>
              )}
            </p>
          )}
          {c.report && (
            <details>
              <summary className="small">
                What OpsX recorded when it was requested
              </summary>
              <div className="cm-report">
                {(
                  [
                    ["Why · problems then", c.report.why],
                    ["Impact OpsX saw", c.report.impact],
                    ["During the window", c.report.during],
                    ["Proof OpsX looks for", c.report.proof],
                  ] as const
                ).map(([h, lines]) => (
                  <div key={h}>
                    <span className="dk-label">{h}</span>
                    <ul>
                      {lines.map((l) => (
                        <li key={l}>{l}</li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </details>
          )}
        </section>

        <section className="card stack">
          <h2>Where and when</h2>
          <KeyValues
            rows={[
              ["Customer", c.customer_name ?? "No single customer"],
              ["Environment", c.environment || "—"],
              ["Window", windowText(c.window_start, c.window_end)],
              ["Approver asked", c.approver_name ?? "Any SOC lead or admin"],
              [
                "Decided",
                c.decided_by_name
                  ? `${c.decided_by_name} · ${fmt(c.decided_at)}${c.decision_note ? ` · "${c.decision_note}"` : ""}`
                  : "—",
              ],
            ]}
          />
          <span className="dk-label">Affected resources</span>
          {c.targets.length === 0 ? (
            <p className="muted small">None recorded.</p>
          ) : (
            <ul className="cm-list">
              {c.targets.map((t, i) => (
                <li key={i}>
                  <span className="muted small">
                    {KIND_WORD[t.kind] ?? t.kind}
                  </span>{" "}
                  <strong>
                    {t.kind === "aws_resource" && t.ref ? (
                      <Link to={`/aws/resource/${t.ref}`}>{t.name}</Link>
                    ) : (
                      t.name
                    )}
                  </strong>
                  {t.customer_name && (
                    <span className="muted small"> · {t.customer_name}</span>
                  )}
                  <span className="muted small">
                    {t.state ? `${t.state} when picked` : ""}{" "}
                    {t.picked_at ? `· ${fmt(t.picked_at)}` : ""}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <span className="dk-label">Alerts during the window</span>
          {c.suppress_alerts ? (
            <div className="small stack" style={{ gap: 4 }}>
              <span>
                Muted for {c.suppressChecks.length} chosen check
                {c.suppressChecks.length === 1 ? "" : "s"}, only inside the
                window
                {c.maintenance
                  ? ` (${windowText(c.maintenance.starts_at, c.maintenance.ends_at)})`
                  : " (starts when approved and scheduled)"}
                . Evidence keeps being recorded.
              </span>
              <span className="muted mono">
                {c.suppressChecks.map((x) => x.subject).join(" · ")}
              </span>
            </div>
          ) : (
            <p className="small">Not muted: every alert goes out as usual.</p>
          )}
        </section>

        {(c.done_at || c.status === "implemented") && (
          <section className="card stack">
            <h2>The work done</h2>
            <KeyValues
              rows={[
                ["By", c.done_by_name ?? "—"],
                [
                  "When",
                  `${c.implemented_start ? `${fmt(c.implemented_start)} → ` : ""}${fmt(c.done_at)}`,
                ],
                [
                  "Result",
                  c.result === "partial"
                    ? "Partly done"
                    : c.result === "failed"
                      ? "Failed / rolled back"
                      : "Done as planned",
                ],
              ]}
            />
            <Text label="What was done" value={c.done_note} />
            <Text label="Differences from the plan" value={c.deviation} />
          </section>
        )}

        {c.status !== "draft" && (
          <ApprovalNotifications
            c={c}
            canSend={
              c.requested_by === me?.id ||
              me?.role === "admin" ||
              me?.role === "soc_lead"
            }
          />
        )}

        {(c.operations?.length ?? 0) > 0 && (
          <section className="card stack">
            <h2>Operations under this change</h2>
            <p className="small">Each was approved and run by OpsX's operator, and checked by reading the result back.</p>
            <ul className="dk-lines">
              {c.operations!.map((o) => (
                <li key={o.id}>
                  <span className="mono dk-note">#{o.number}</span>
                  <span>
                    <b>{o.action}</b> · {o.resource_name ?? ""} · {o.status.replace(/_/g, " ")}
                    <br />
                    <span className="dk-note">{o.requester} · {fmt(o.requested_at)}{o.error ? ` · ${o.error}` : ""}</span>
                  </span>
                </li>
              ))}
            </ul>
            <Link to="/aws/operations">Open the operations queue</Link>
          </section>
        )}

        <Verification c={c} />

        <ChangeEvidence
          changeId={c.id}
          canAdd={
            me?.role !== "viewer" &&
            !["rejected", "cancelled", "closed"].includes(c.status)
          }
          meId={me?.id}
          lead={me?.role === "admin" || me?.role === "soc_lead"}
        />

        </div>
        </div>
      </div>
    </>
  );
}

function Timeline({
  c,
  onComment,
}: {
  c: Detail;
  onComment: (t: string) => Promise<void>;
}) {
  const [text, setText] = useState("");
  const [error, setError] = useState<unknown>(null);
  const line = (e: Detail["events"][number]): ReactNode =>
    e.kind === "status" ? (
      <>
        {e.from_status ? `${WORD[e.from_status] ?? e.from_status} → ` : ""}
        <strong>{WORD[e.to_status ?? ""] ?? e.to_status}</strong>
      </>
    ) : e.kind === "comment" ? (
      <strong>Comment</strong>
    ) : e.kind === "evidence" ? (
      <strong>Evidence</strong>
    ) : e.kind === "sent" ? (
      <strong>
        {e.detail?.kind === "notification" ? "Notified" : "Sent for approval"}
      </strong>
    ) : (
      <strong>Edited</strong>
    );
  return (
    <section className="card stack">
      <h2>Timeline</h2>
      <ol className="cm-timeline">
        {c.events.map((e) => (
          <li key={e.id}>
            <span className="muted small mono">{fmt(e.at)}</span>
            <span>
              {line(e)} <span className="muted small">· {e.actor_label}</span>
              {e.detail?.migrated ? (
                <span className="muted small">
                  {" "}
                  · from the old Change Approval
                </span>
              ) : null}
            </span>
            {e.note && <p className="small">{e.note}</p>}
          </li>
        ))}
      </ol>
      <div className="row" style={{ gap: 8 }}>
        <input
          style={{ flex: 1 }}
          placeholder="Add a comment"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <button
          className="btn btn-sm"
          disabled={!text.trim()}
          onClick={async () => {
            setError(null);
            try {
              await onComment(text);
              setText("");
            } catch (err) {
              setError(err);
            }
          }}
        >
          Comment
        </button>
      </div>
      <ErrorNote error={error} />
    </section>
  );
}

const COND_LABEL: Record<string, string> = {
  checks_healthy: "Checks of the affected resources stay healthy",
  issue_recovered: "The linked issue recovers",
  no_new_issues: "No new problem on the affected resources",
  splunk_health: "Splunk health is healthy again",
};

// What OpsX checks after the work, and what it found. Never "verified" without these conditions met.
function Verification({ c }: { c: Detail }) {
  const r = c.verification_result;
  const deadline = c.done_at
    ? new Date(
        new Date(c.done_at).getTime() + c.verify_hours * 3600_000,
      ).toISOString()
    : null;
  if (!c.verification?.length)
    return (
      <section className="card stack">
        <h2>Verification by OpsX</h2>
        <p className="small">
          No condition was chosen, so OpsX won't mark this change verified.
          After the work, the requester or a SOC lead closes it; it then shows
          as closed without verification.
        </p>
      </section>
    );
  const tone = (st: string) =>
    st === "passed" ? "ok" : st === "failed" ? "bad" : "info";
  return (
    <section className="card stack">
      <h2>Verification by OpsX</h2>
      <p className="muted small">
        {c.status === "implemented"
          ? `OpsX checks every minute until every condition is met${deadline ? ` or the deadline (${fmt(deadline)})` : ""}.`
          : c.done_at
            ? `Checked ${r ? fmt(r.checked_at) : "—"}.`
            : `OpsX starts checking when the work is recorded (deadline ${c.verify_hours} h after it).`}
      </p>
      <ul className="cm-list">
        {(
          r?.conditions ??
          c.verification.map((v) => ({
            type: v.type,
            label: COND_LABEL[v.type] ?? v.type,
            state: "pending" as const,
            detail: "Not checked yet.",
          }))
        ).map((x, i) => (
          <li key={i}>
            <Tag tone={tone(x.state)}>
              {x.state === "passed"
                ? "Met"
                : x.state === "failed"
                  ? "Not met"
                  : "Waiting"}
            </Tag>
            <strong>{x.label}</strong>
            <span className="muted small">{x.detail}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
