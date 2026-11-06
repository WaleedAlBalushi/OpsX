import { ISSUE_TABS } from "./Situations";
import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Search } from "lucide-react";
import { api, ROLE_LABEL, when } from "../api";
import { useAuth } from "../auth";
import { ErrorNote, Loading, PageHead, useLoad } from "../ui";
import { useInScope } from "../scope";
import { Section, StateBadge, Topbar, Verdict } from "../kit";
import { ago } from "./Baseline";

// Change Approval. Requests (manager): "What is waiting for my decision, and is each change proven to work?"
// New request (engineer): pick the asset, OpsX writes the evidence and impact, you add the plan.
// Owner APIs: GET/POST /api/changes, /api/changes/assets, /api/changes/preview, /:id/approve|reject|request-changes|done.

const TABS = [
  { label: "Requests", to: "/changes" },
  { label: "New request", to: "/changes/new" },
];

interface Report {
  why: string[];
  impact: string[];
  during: string[];
  proof: string[];
}
interface Request {
  id: string;
  customer_id: string | null;
  number: number;
  title: string;
  reason: string;
  status: string;
  stage:
    | "waiting"
    | "changes_requested"
    | "scheduled"
    | "window"
    | "verifying"
    | "closed"
    | "rejected";
  verified: boolean;
  asset_name: string | null;
  change_type: string | null;
  risk: string | null;
  window_start: string | null;
  window_minutes: number | null;
  steps: string | null;
  rollback: string | null;
  report: Report | null;
  issue_id: string | null;
  issue_title: string | null;
  issue_streak: number | null;
  situation_id: string | null;
  requested_by: string | null;
  requested_by_name: string | null;
  requested_at: string;
  approver_name: string | null;
  decided_by_name: string | null;
  decided_at: string | null;
  decision_note: string | null;
  done_by_name: string | null;
  done_at: string | null;
  done_note: string | null;
}
interface Data {
  requests: Request[];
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
  decisions: Array<{
    at: string;
    actor_label: string;
    action: string;
    detail: Record<string, unknown>;
  }>;
}

const ref = (n: number) => `CHG-${String(n).padStart(3, "0")}`;
const STAGE: Record<Request["stage"], { label: string; tone: string }> = {
  waiting: { label: "Waiting", tone: "degraded" },
  changes_requested: { label: "Changes requested", tone: "degraded" },
  scheduled: { label: "Approved", tone: "info" },
  window: { label: "Window open", tone: "info" },
  verifying: { label: "Verifying", tone: "unknown" },
  closed: { label: "Closed", tone: "healthy" },
  rejected: { label: "Rejected", tone: "broken" },
};
const TRACK = [
  "Requested",
  "Approval",
  "Window",
  "Change done",
  "Verify",
  "Closed",
];
const trackAt = (s: Request["stage"]) =>
  ({
    waiting: 1,
    changes_requested: 1,
    scheduled: 2,
    window: 2,
    verifying: 4,
    closed: 6,
    rejected: 1,
  })[s];
const windowText = (r: Request) =>
  r.window_start
    ? `${new Date(r.window_start).toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit" })} · ${r.window_minutes ?? "?"} min`
    : r.window_minutes
      ? `on approval · ${r.window_minutes} min`
      : "no window";

function ReportBoxes({ report, r }: { report: Report | null; r?: Request }) {
  if (!report)
    return (
      <p className="small muted">
        No OpsX report — this request was made without an asset. Reason:{" "}
        {r?.reason}
      </p>
    );
  return (
    <div
      className="grid2"
      style={{ gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))" }}
    >
      <div className="rbox">
        <span className="rh tone-bad">Why · evidence</span>
        {report.why.map((w) => (
          <span key={w}>• {w}</span>
        ))}
      </div>
      <div className="rbox">
        <span className="rh tone-warn">Impact</span>
        {report.impact.map((w) => (
          <span key={w}>• {w}</span>
        ))}
      </div>
      <div className="rbox">
        <span className="rh">
          {r ? "Plan & rollback" : "During the window"}
        </span>
        {r ? (
          <>
            <span>{r.steps ?? "—"}</span>
            {r.rollback && (
              <span className="muted">Rollback: {r.rollback}</span>
            )}
          </>
        ) : (
          report.during.map((w) => <span key={w}>• {w}</span>)
        )}
      </div>
      <div className="rbox">
        <span className="rh tone-ok">How OpsX will prove it worked</span>
        {report.proof.map((w) => (
          <span key={w}>• {w}</span>
        ))}
      </div>
    </div>
  );
}

export function Changes() {
  const me = useAuth().me?.user;
  const lead = me?.role === "admin" || me?.role === "soc_lead";
  const canRequest = lead || me?.role === "engineer";
  const inScope = useInScope();
  const all = useLoad(() => api.get<Data>("/changes"));
  const { error, reload } = all;
  const data = all.data && {
    ...all.data,
    requests: all.data.requests.filter((r) => inScope(r.customer_id)),
  };
  const [params] = useSearchParams();
  // ?id= opens one change (used by search and links from other pages).
  const [sel, setSel] = useState<string | null>(params.get("id"));
  const [note, setNote] = useState("");
  const [actError, setActError] = useState<unknown>(null);
  const act = async (path: string, body?: Record<string, unknown>) => {
    setActError(null);
    try {
      await api.post(path, body);
      setNote("");
      reload();
    } catch (err) {
      setActError(err);
    }
  };
  if (error) return <ErrorNote error={error} />;
  if (!data) return <Loading />;
  const rs = data.requests;
  const mine = rs.filter(
    (r) => r.stage === "waiting" && r.requested_by !== me?.id,
  );
  const r = rs.find((x) => x.id === sel) ?? mine[0] ?? rs[0];
  const closed30 = rs.filter(
    (x) =>
      x.stage === "closed" &&
      Date.now() - new Date(x.done_at ?? x.requested_at).getTime() <
        30 * 86_400_000,
  );
  const changed = data.baseline.filter((b) => b.approved_value !== null);
  return (
    <>
      <Topbar crumbs={["Issues & Investigations", "Change approvals"]} tabs={ISSUE_TABS} />
      <PageHead
        title="Change Approval"
        sub={`Signed in as ${me ? ROLE_LABEL[me.role] : ""} · ${lead ? `${mine.length} request${mine.length === 1 ? " is" : "s are"} waiting for your decision` : "you can request changes; a SOC Lead decides"}`}
      />
      <ErrorNote error={actError} />
      <Verdict
        state={
          (lead ? mine.length : rs.filter((x) => x.stage === "waiting").length)
            ? "degraded"
            : "healthy"
        }
        stateLabel={
          (lead ? mine.length : rs.filter((x) => x.stage === "waiting").length)
            ? "Waiting"
            : "Clear"
        }
        meta={[me ? ROLE_LABEL[me.role] : ""]}
        title={
          lead
            ? mine.length
              ? `${mine.length} request${mine.length > 1 ? "s" : ""} waiting for your decision`
              : "Nothing waiting for your decision"
            : `${rs.filter((x) => x.stage === "waiting").length} request(s) waiting for a SOC Lead`
        }
        facts={[
          {
            label: lead ? "Waiting for you" : "Waiting for a decision",
            value: String(
              lead
                ? mine.length
                : rs.filter((x) => x.stage === "waiting").length,
            ),
            note: mine[0]
              ? `oldest ${ago(mine[mine.length - 1].requested_at)}`
              : "none",
          },
          {
            label: "Approved · scheduled",
            value: String(
              rs.filter((x) => x.stage === "scheduled" || x.stage === "window")
                .length,
            ),
            note: rs.find((x) => x.stage === "window")
              ? "a window is open now"
              : "next window from the plan",
          },
          {
            label: "Verifying recovery",
            value: String(rs.filter((x) => x.stage === "verifying").length),
            note: "OpsX checking fresh evidence",
          },
          {
            label: "Closed · 30 days",
            value: String(closed30.length),
            note: `${closed30.filter((x) => x.verified).length} verified by evidence`,
          },
        ]}
      />
      {rs.length === 0 ? (
        <Section>
          <p className="muted small">
            No change requests yet.{" "}
            {canRequest && <Link to="/changes/new">Request a change</Link>} — or
            use "Request a change" on an issue.
          </p>
        </Section>
      ) : (
        <div className="split">
          <Section
            className="side-col"
            style={{
              padding: 0,
              gap: 0,
              alignSelf: "flex-start",
              flex: "1 1 360px",
            }}
          >
            {rs.map((x) => (
              <button
                key={x.id}
                type="button"
                className={`chgrow${x.id === r?.id ? " on" : ""}`}
                onClick={() => setSel(x.id)}
              >
                <span
                  className="row"
                  style={{ justifyContent: "space-between", gap: 8 }}
                >
                  <span style={{ fontWeight: 500 }}>{x.title}</span>
                  <StateBadge
                    value={STAGE[x.stage].tone}
                    label={
                      x.stage === "closed" && x.verified
                        ? "Verified"
                        : STAGE[x.stage].label
                    }
                  />
                </span>
                <span className="small muted">
                  <span className="mono">{ref(x.number)}</span> ·{" "}
                  {x.asset_name ?? "no asset"} · by {x.requested_by_name ?? "—"}
                  {x.risk && ` · risk ${x.risk}`}
                </span>
              </button>
            ))}
          </Section>
          {r && (
            <section
              className="card stack main-col"
              style={{ flex: "1.6 1 520px" }}
            >
              <div className="section-head">
                <span
                  className={`small ${r.stage === "waiting" ? "tone-warn" : "muted"}`}
                  style={{ fontWeight: 600 }}
                >
                  {r.stage === "waiting"
                    ? r.requested_by === me?.id
                      ? "WAITING FOR A SOC LEAD"
                      : "WAITING FOR YOU"
                    : STAGE[r.stage].label.toUpperCase()}{" "}
                  · sent {ago(r.requested_at)}
                </span>
                {r.issue_id && (
                  <Link className="small" to={`/issues/${r.issue_id}`}>
                    Open evidence →
                  </Link>
                )}
              </div>
              <h2 style={{ fontSize: 20 }}>
                {ref(r.number)} · {r.title}
              </h2>
              <span className="small muted">
                Requested by {r.requested_by_name ?? "—"} · window{" "}
                {windowText(r)} · risk {r.risk ?? "not set"}
                {r.approver_name && ` · approver ${r.approver_name}`}
                {r.situation_id && (
                  <>
                    {" · "}
                    <Link to={`/issues/situations/${r.situation_id}`}>
                      Open the situation
                    </Link>
                  </>
                )}
              </span>
              <div className="track">
                {TRACK.map((t, i) => (
                  <div
                    key={t}
                    className={
                      i < trackAt(r.stage)
                        ? "done"
                        : i === trackAt(r.stage)
                          ? "now"
                          : ""
                    }
                  >
                    <span className="bar" />
                    <span className="small">{t}</span>
                  </div>
                ))}
              </div>
              <ReportBoxes report={r.report} r={r} />
              {r.decision_note && (
                <p className="small">
                  <strong>{r.decided_by_name}:</strong> {r.decision_note}
                </p>
              )}
              {r.done_note && (
                <p className="small">
                  <strong>Done by {r.done_by_name}:</strong> {r.done_note}
                  {r.stage === "verifying" &&
                    ` — OpsX is verifying recovery (${r.issue_streak ?? 0} Healthy checks so far).`}
                </p>
              )}
              {lead && r.stage === "waiting" && r.requested_by !== me?.id && (
                <>
                  <label className="field">
                    Your comment (required for reject / request changes)
                    <textarea
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                    />
                  </label>
                  <div className="row" style={{ gap: 8 }}>
                    <button
                      className="btn btn-ok"
                      onClick={() =>
                        act(`/changes/${r.id}/approve`, {
                          note: note || undefined,
                        })
                      }
                    >
                      Approve
                    </button>
                    <button
                      className="btn"
                      disabled={!note.trim()}
                      onClick={() =>
                        act(`/changes/${r.id}/request-changes`, { note })
                      }
                    >
                      Request changes
                    </button>
                    <button
                      className="btn btn-danger"
                      disabled={!note.trim()}
                      onClick={() => act(`/changes/${r.id}/reject`, { note })}
                    >
                      Reject
                    </button>
                  </div>
                  <span className="small muted">
                    Your decision is signed with your name and written to the
                    audit log. Approving opens the maintenance window; it does
                    not run anything.
                  </span>
                </>
              )}
              {r.stage === "changes_requested" && r.requested_by === me?.id && (
                <div className="row" style={{ gap: 8 }}>
                  <button
                    className="btn btn-primary"
                    onClick={() => act(`/changes/${r.id}/resubmit`)}
                  >
                    Send again
                  </button>
                </div>
              )}
              {canRequest &&
                (r.stage === "scheduled" || r.stage === "window") && (
                  <div
                    className="row"
                    style={{ gap: 8, alignItems: "flex-end" }}
                  >
                    <label className="field grow">
                      What was done?
                      <input
                        value={note}
                        onChange={(e) => setNote(e.target.value)}
                      />
                    </label>
                    <button
                      className="btn"
                      disabled={!note.trim()}
                      onClick={() => act(`/changes/${r.id}/done`, { note })}
                    >
                      Mark change done
                    </button>
                  </div>
                )}
            </section>
          )}
        </div>
      )}
      <Section
        title={`Expectation changes found by discovery (${changed.length})`}
        sub="A configured value changed (e.g. the allowance). The approved value stays in use until someone decides."
      >
        {changed.length === 0 ? (
          <p className="muted small">
            No approved expectation has changed in the configuration.
          </p>
        ) : (
          changed.map((b) => (
            <div
              key={b.id}
              className="row"
              style={{ justifyContent: "space-between", gap: 8 }}
            >
              <span>
                {b.customer_name} ·{" "}
                <span className="mono">
                  {b.kind} · {b.subject}
                </span>
                : {b.approved_value} → <strong>{b.value}</strong> {b.unit}
              </span>
              {lead && (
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
              )}
            </div>
          ))
        )}
      </Section>
      <p className="muted small">
        Later: approved action playbooks can run inside the window, and requests
        can sync to ServiceNow / Jira.
      </p>
    </>
  );
}

// --- New request ---------------------------------------------------------------------------------

interface Asset {
  id: string;
  name: string;
  kind: "connection" | "customer";
  customer_name: string | null;
  state: string;
  detail: string;
}

export function ChangeNew() {
  const me = useAuth().me?.user;
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const assets = useLoad(() =>
    api.get<{
      assets: Asset[];
      types: string[];
      approvers: Array<{ id: string; name: string; role: string }>;
    }>("/changes/assets"),
  );
  const [q, setQ] = useState("");
  const [asset, setAsset] = useState<Asset | null>(null);
  const [f, setF] = useState({
    changeType: "Restart service",
    risk: "medium",
    windowStart: "",
    windowMinutes: "20",
    approverId: "",
    steps: "",
    rollback: "",
  });
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState<unknown>(null);
  const issueId = params.get("issueId");
  useEffect(() => {
    if (!asset) return setReport(null);
    api
      .post<Report>("/changes/preview", {
        assetKind: asset.kind,
        assetId: asset.id,
        issueId: issueId ?? undefined,
        windowMinutes: Number(f.windowMinutes) || undefined,
      })
      .then(setReport, setError);
  }, [asset, issueId, f.windowMinutes]);
  const list = (assets.data?.assets ?? []).filter(
    (a) =>
      !q ||
      `${a.name} ${a.customer_name ?? ""}`
        .toLowerCase()
        .includes(q.toLowerCase()),
  );
  const send = async () => {
    setError(null);
    try {
      await api.post("/changes", {
        assetKind: asset?.kind,
        assetId: asset?.id,
        issueId: issueId ?? undefined,
        changeType: f.changeType,
        risk: f.risk,
        windowStart: f.windowStart
          ? new Date(f.windowStart).toISOString()
          : undefined,
        windowMinutes: Number(f.windowMinutes) || undefined,
        approverId: f.approverId || undefined,
        steps: f.steps || undefined,
        rollback: f.rollback || undefined,
        title: params.get("title") && !asset ? params.get("title") : undefined,
      });
      navigate("/changes");
    } catch (err) {
      setError(err);
    }
  };
  const approver = assets.data?.approvers.find((a) => a.id === f.approverId);
  return (
    <>
      <Topbar crumbs={["Issues & Investigations", "New change request"]} tabs={ISSUE_TABS} />
      <PageHead
        title="Request a change"
        sub="Pick the asset — OpsX writes the evidence and impact for you. You add the plan."
      />
      <ErrorNote error={error ?? assets.error} />
      <div className="split">
        <div className="main-col stack" style={{ flex: "1 1 440px" }}>
          <Section title="1 · Choose the asset">
            <label className="side-search" style={{ margin: 0 }}>
              <Search size={14} aria-hidden="true" />
              <input
                type="search"
                placeholder="Search servers and customers…"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                aria-label="Search assets"
              />
            </label>
            {assets.loading && <Loading />}
            {list.map((a) => (
              <label
                key={`${a.kind}:${a.id}`}
                className={`assetrow${asset?.id === a.id ? " on" : ""}`}
              >
                <input
                  type="radio"
                  name="asset"
                  checked={asset?.id === a.id}
                  onChange={() => setAsset(a)}
                />
                <span className="what">
                  <span style={{ fontWeight: 500 }}>{a.name}</span>
                  <span className="small muted">
                    {a.kind === "connection"
                      ? `Splunk server · ${a.customer_name ?? "shared"} · ${a.detail}`
                      : `Customer · ${a.detail}`}
                  </span>
                </span>
                <StateBadge value={a.state} />
              </label>
            ))}
          </Section>
          <Section title="2 · Your plan">
            <div className="form">
              <label className="field">
                Change type
                <select
                  value={f.changeType}
                  onChange={(e) => setF({ ...f, changeType: e.target.value })}
                >
                  {assets.data?.types.map((t) => (
                    <option key={t}>{t}</option>
                  ))}
                </select>
              </label>
              <label className="field">
                Risk
                <select
                  value={f.risk}
                  onChange={(e) => setF({ ...f, risk: e.target.value })}
                >
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                </select>
              </label>
              <label className="field">
                Window start <span className="hint">empty = when approved</span>
                <input
                  type="datetime-local"
                  value={f.windowStart}
                  onChange={(e) => setF({ ...f, windowStart: e.target.value })}
                />
              </label>
              <label className="field">
                Window length (min)
                <input
                  type="number"
                  min="5"
                  max="4320"
                  value={f.windowMinutes}
                  onChange={(e) =>
                    setF({ ...f, windowMinutes: e.target.value })
                  }
                />
              </label>
              <label className="field">
                Approver
                <select
                  value={f.approverId}
                  onChange={(e) => setF({ ...f, approverId: e.target.value })}
                >
                  <option value="">Any SOC Lead</option>
                  {assets.data?.approvers
                    .filter((a) => a.id !== me?.id)
                    .map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name} ·{" "}
                        {a.role === "soc_lead" ? "SOC Lead" : "Admin"}
                      </option>
                    ))}
                </select>
              </label>
            </div>
            <label className="field">
              Steps
              <textarea
                value={f.steps}
                onChange={(e) => setF({ ...f, steps: e.target.value })}
                placeholder="1) … 2) … 3) …"
              />
            </label>
            <label className="field">
              Rollback
              <textarea
                value={f.rollback}
                onChange={(e) => setF({ ...f, rollback: e.target.value })}
                placeholder="If it fails: …"
              />
            </label>
          </Section>
        </div>
        <section
          className="card stack side-col"
          style={{ flex: "1 1 440px", alignSelf: "flex-start" }}
        >
          <div className="section-head">
            <span className="small tone-warn" style={{ fontWeight: 600 }}>
              REPORT PREVIEW · WRITTEN BY OPSX
            </span>
            <StateBadge value="degraded" label="Draft" />
          </div>
          <h2 style={{ fontSize: 20 }}>
            {asset ? `${f.changeType} · ${asset.name}` : "Choose an asset"}
          </h2>
          {issueId && (
            <span className="small">
              Linked issue:{" "}
              <Link to={`/issues/${issueId}`}>
                {params.get("title") ?? "open issue"}
              </Link>
            </span>
          )}
          {report ? (
            <div className="stack" style={{ gap: 14 }}>
              {(
                [
                  ["Why it is needed · evidence", report.why, "tone-bad"],
                  ["Impact", report.impact, "tone-warn"],
                  ["During the window", report.during, ""],
                  ["How OpsX will prove it worked", report.proof, "tone-ok"],
                ] as const
              ).map(([h, items, tone]) => (
                <div
                  key={h}
                  className="stack"
                  style={{
                    gap: 4,
                    borderTop: "1px solid var(--border)",
                    paddingTop: 10,
                  }}
                >
                  <span className={`small ${tone}`} style={{ fontWeight: 600 }}>
                    {h}
                  </span>
                  {items.map((w) => (
                    <span key={w} className="small">
                      • {w}
                    </span>
                  ))}
                </div>
              ))}
            </div>
          ) : (
            <p className="small muted">
              Pick an asset on the left — OpsX fills in the evidence, the impact
              and how success will be proven.
            </p>
          )}
          <div className="row" style={{ gap: 8 }}>
            <button
              className="btn btn-primary"
              disabled={!asset}
              onClick={send}
            >
              Send to {approver ? `${approver.name}` : "a SOC Lead"} for
              approval
            </button>
          </div>
          <span className="small muted">
            You cannot approve your own request. Approval ≠ execution: the
            engineer still makes the change.
          </span>
        </section>
      </div>
    </>
  );
}
