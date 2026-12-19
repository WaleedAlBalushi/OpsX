import { useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { api } from "../api";
import { Topbar } from "../kit";
import { ErrorNote, Loading, useLoad } from "../ui";
import { Tag } from "../console/deck";
import { CHANGE_TABS, fmt, ref, RISK_TONE } from "./ChangeShared";
import { Explain } from "../app/explain";

// The decision page an approval email opens (Change Management C5). One question: do you approve this change?
// Reaching it needed a full OpsX sign-in; the server also checks the link was sent to you, is unused,
// unexpired and for the current version. The decision runs through the same code as the change page.

interface Opened {
  change: {
    id: string;
    number: number;
    title: string;
    change_type: string | null;
    risk: string | null;
    customer_name: string | null;
    environment: string;
    window_start: string | null;
    window_end: string | null;
    requested_by_name: string | null;
    what_changes: string | null;
    reason: string;
    impact: string | null;
    steps: string | null;
    verification_plan: string | null;
    rollback: string | null;
    suppress_alerts: boolean;
    targets: Array<{ kind: string; name: string }>;
    evidence: Array<{
      kind: string;
      title: string;
      condition: string | null;
      summary: string;
    }>;
  };
  linkFor: string;
  expires: string;
}

const WORD = {
  approve: "Approve",
  return: "Request changes",
  reject: "Reject",
} as const;

export function ChangeDecide() {
  const { token } = useParams();
  const [params] = useSearchParams();
  const pre = params.get("d");
  const d = useLoad(() => api.get<Opened>(`/changes/decide/${token}`), [token]);
  const [decision, setDecision] = useState<keyof typeof WORD>(
    pre === "reject" || pre === "return" ? pre : "approve",
  );
  const [note, setNote] = useState("");
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  return (
    <>
      <Topbar
        crumbs={["Change Management", "Decision"]}
        tabs={CHANGE_TABS(null)}
      />
      <div className="page stack" style={{ maxWidth: 900 }}>
        {!!d.error && (
          <section className="card stack">
            <h1>This link can't be used</h1>
            <ErrorNote error={d.error} />
            <p className="small">
              Nothing was decided. You can still decide from{" "}
              <Link to="/changes">Pending approvals</Link> if you are a SOC lead
              or admin.
            </p>
          </section>
        )}
        {!d.data && !d.error && <Loading />}
        {d.data && !done && (
          <>
            <div className="page-head">
              <div>
                <h1>
                  <span className="mono">{ref(d.data.change.number)}</span>{" "}
                  {d.data.change.title}
                </h1>
                <p className="muted small">
                  Sent to you ({d.data.linkFor}) · link valid until{" "}
                  {fmt(d.data.expires)} · requested by{" "}
                  {d.data.change.requested_by_name ?? "—"}
                </p>
              </div>
              <Link className="btn" to={`/changes/${d.data.change.id}`}>
                Open the full request
              </Link>
            </div>
            <section className="card stack">
              <p className="small">
                {d.data.change.change_type ?? "—"} · risk{" "}
                {d.data.change.risk ? (
                  <Tag tone={RISK_TONE[d.data.change.risk] ?? "unk"}>
                    {d.data.change.risk}
                  </Tag>
                ) : (
                  "—"
                )}{" "}
                · {d.data.change.customer_name ?? "no single customer"} ·{" "}
                {d.data.change.targets.map((t) => t.name).join(", ") ||
                  "no resource"}{" "}
                ·{" "}
                {d.data.change.window_start
                  ? `${fmt(d.data.change.window_start)} → ${fmt(d.data.change.window_end)}`
                  : "not scheduled yet"}{" "}
                · alerts{" "}
                {d.data.change.suppress_alerts
                  ? "muted for chosen checks"
                  : "not muted"}
              </p>
              <div className="cm-grid">
                {(
                  [
                    ["What will change", d.data.change.what_changes],
                    ["Why it is needed", d.data.change.reason],
                    ["Expected impact", d.data.change.impact],
                    ["Execution plan", d.data.change.steps],
                    ["Verification plan", d.data.change.verification_plan],
                    ["Rollback", d.data.change.rollback],
                  ] as const
                )
                  .filter(([, v]) => v)
                  .map(([k, v]) => (
                    <div key={k} className="cm-text">
                      <span className="dk-label">{k}</span>
                      <p>{v}</p>
                    </div>
                  ))}
              </div>
              <span className="dk-label">
                Evidence ({d.data.change.evidence.length})
              </span>
              {d.data.change.evidence.length === 0 ? (
                <p className="muted small">
                  None attached; the request relies on its justification.
                </p>
              ) : (
                <ul className="cm-list">
                  {d.data.change.evidence.map((e, i) => (
                    <li key={i}>
                      <strong>{e.title}</strong>
                      {e.condition && (
                        <span className="muted small">
                          observed {e.condition.replace("_", " ")}
                        </span>
                      )}
                      <span className="muted small">{e.summary}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <section className="card stack cm-decide">
              <h2>Your decision</h2>
              <div className="cm-risk" role="radiogroup" aria-label="Decision">
                {(Object.keys(WORD) as Array<keyof typeof WORD>).map((k) => (
                  <label key={k}>
                    <input
                      type="radio"
                      name="d"
                      checked={decision === k}
                      onChange={() => setDecision(k)}
                    />{" "}
                    {WORD[k]}
                  </label>
                ))}
              </div>
              <textarea
                rows={3}
                placeholder={
                  decision === "approve"
                    ? "Note (optional)"
                    : "Note (required): what must change or why it is rejected"
                }
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
              <ErrorNote error={error} />
              <div>
                <button
                  className="btn btn-primary"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    setError(null);
                    try {
                      const r = await api.post<{ label: string }>(
                        `/changes/decide/${token}/confirm`,
                        { decision, note: note || undefined },
                      );
                      setDone(r.label);
                    } catch (e) {
                      setError(e);
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  Confirm: {WORD[decision]}
                </button>
              </div>
              <p className="muted small"><Explain>{"Approving doesn't run anything; the engineer does the work and records it afterwards."}</Explain></p>
            </section>
          </>
        )}
        {done && d.data && (
          <section className="card stack">
            <h1>Recorded: {done}</h1>
            <p className="small">
              {ref(d.data.change.number)} is now{" "}
              <strong>{done.toLowerCase()}</strong>. The engineer sees it in
              OpsX; this link can't be used again.
            </p>
            <Link className="btn" to={`/changes/${d.data.change.id}`}>
              Open the request
            </Link>
          </section>
        )}
      </div>
    </>
  );
}
