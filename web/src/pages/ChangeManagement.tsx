import { useMemo, useState } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { api } from "../api";
import { useAuth } from "../auth";
import { Topbar } from "../kit";
import { ErrorNote, Loading, useLoad } from "../ui";
import { useInScope } from "../scope";
import { DataTable, EmptyState, SummaryCards } from "../console/ds";
import { Tag } from "../console/deck";
import {
  CHANGE_TABS,
  fmt,
  KIND_WORD,
  ref,
  RISK_TONE,
  StatusTag,
  windowText,
  type ChangeRow,
} from "./ChangeShared";

// Change Management (docs/CHANGE_MANAGEMENT_PLAN.md). Three list sections, one question each:
//  Pending approvals    — what waits for a decision (and my drafts / returned requests)?
//  Approved & scheduled — what is approved, when is it done, what waits to be implemented or verified?
//  Change history       — what was changed, by whom, decided by whom, with what result? (searchable)
// Owner API: GET /api/changes (?q, ?status). One change: /changes/:id.

type Section = "pending" | "scheduled" | "history";

function Targets({ r }: { r: ChangeRow }) {
  const t = r.targets ?? [];
  if (!t.length) return <span className="muted small">no resource</span>;
  return (
    <span className="small">
      {t.slice(0, 2).map((x, i) => (
        <span key={i}>
          {i > 0 && " · "}
          <span className="muted">{KIND_WORD[x.kind] ?? x.kind}</span> {x.name}
        </span>
      ))}
      {t.length > 2 && <span className="muted"> · +{t.length - 2}</span>}
    </span>
  );
}

export function ChangeManagement({ section }: { section: Section }) {
  const [params] = useSearchParams();
  // Old links (search, other pages) open one change with ?id=.
  if (params.get("id"))
    return <Navigate to={`/changes/${params.get("id")}`} replace />;
  return <ChangeList section={section} />;
}

function ChangeList({ section }: { section: Section }) {
  const me = useAuth().me?.user;
  const lead = me?.role === "admin" || me?.role === "soc_lead";
  const navigate = useNavigate();
  const inScope = useInScope();
  const [status, setStatus] = useState("");
  // History: a date range on when requests were submitted (server-side), and the same filters in the CSV.
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const range = new URLSearchParams({
    ...(section === "history" && from
      ? { from: new Date(from).toISOString() }
      : {}),
    ...(section === "history" && to
      ? { to: new Date(`${to}T23:59:59`).toISOString() }
      : {}),
  }).toString();
  const all = useLoad(
    () =>
      api.get<{ requests: ChangeRow[] }>(`/changes${range ? `?${range}` : ""}`),
    [range],
  );
  const rows = useMemo(
    () => (all.data?.requests ?? []).filter((r) => inScope(r.customer_id)),
    [all.data, inScope],
  );
  const waiting = rows.filter((r) => r.status === "requested");
  const forMe = waiting.filter((r) => r.requested_by !== me?.id);
  const mineOpen = rows.filter(
    (r) => r.section === "drafts" && r.requested_by === me?.id,
  );
  const scheduled = rows.filter((r) => r.section === "scheduled");
  const now = Date.now();
  const inWindow = scheduled.filter(
    (r) =>
      r.window_start &&
      r.window_end &&
      now >= Date.parse(r.window_start) &&
      now <= Date.parse(r.window_end),
  );
  const toVerify = scheduled.filter(
    (r) =>
      r.status === "implemented" ||
      r.status === "done" ||
      r.status === "verification_failed",
  );
  const shown =
    section === "pending"
      ? waiting
      : section === "scheduled"
        ? scheduled
        : rows.filter((r) => !status || r.status === status);
  const title =
    section === "pending"
      ? "What waits for a decision?"
      : section === "scheduled"
        ? "What is approved, and what still has to be done or verified?"
        : "What was changed, and how did it end?";
  return (
    <>
      <Topbar
        crumbs={[
          "Change Management",
          section === "pending"
            ? "Pending approvals"
            : section === "scheduled"
              ? "Approved & scheduled"
              : "Change history",
        ]}
        tabs={CHANGE_TABS(section)}
      />
      <div className="page stack">
        <div className="page-head">
          <div>
            <h1>{title}</h1>
            <p className="muted small">
              Engineers describe a change and its affected resources; a SOC lead
              or admin who didn't write it decides. Approval never runs anything
              on a customer system and never mutes alerts by itself.
            </p>
          </div>
          {me?.role !== "viewer" && (
            <Link className="btn btn-primary" to="/changes/new">
              New change request
            </Link>
          )}
        </div>
        {section === "history" && (
          <div
            className="row cm-history-tools"
            style={{ gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}
          >
            <label className="field">
              Submitted from
              <input
                type="date"
                value={from}
                onChange={(e) => setFrom(e.target.value)}
              />
            </label>
            <label className="field">
              to
              <input
                type="date"
                value={to}
                onChange={(e) => setTo(e.target.value)}
              />
            </label>
            <a
              className="btn"
              href={`/api/changes/export.csv${range ? `?${range}` : ""}`}
            >
              Download CSV
            </a>
            <Retention admin={me?.role === "admin"} />
          </div>
        )}
        <ErrorNote error={all.error} />
        {!all.data && !all.error && <Loading />}
        {all.data && (
          <>
            {section === "pending" && (
              <SummaryCards
                label="Waiting"
                items={[
                  {
                    key: "w",
                    label: lead
                      ? "Waiting for your decision"
                      : "Waiting for a decision",
                    count: lead ? forMe.length : waiting.length,
                    tone: "warn",
                  },
                  {
                    key: "d",
                    label: "Your drafts and returned requests",
                    count: mineOpen.length,
                    tone: mineOpen.length ? "warn" : undefined,
                  },
                  {
                    key: "s",
                    label: "Approved, not yet done",
                    count: scheduled.filter(
                      (r) =>
                        r.status === "approved" || r.status === "scheduled",
                    ).length,
                  },
                  {
                    key: "v",
                    label: "Waiting for verification",
                    count: toVerify.length,
                  },
                ]}
              />
            )}
            {section === "scheduled" && (
              <SummaryCards
                label="Approved"
                items={[
                  {
                    key: "a",
                    label: "Approved, no window yet",
                    count: scheduled.filter((r) => r.status === "approved")
                      .length,
                  },
                  {
                    key: "s",
                    label: "Scheduled",
                    count: scheduled.filter((r) => r.status === "scheduled")
                      .length,
                  },
                  {
                    key: "n",
                    label: "In the window now",
                    count: inWindow.length,
                    tone: inWindow.length ? "warn" : undefined,
                  },
                  {
                    key: "v",
                    label: "Implemented, to verify or close",
                    count: toVerify.length,
                  },
                ]}
              />
            )}
            {section === "pending" && mineOpen.length > 0 && (
              <section className="card stack">
                <h2>Your drafts and returned requests</h2>
                <ul className="cm-list">
                  {mineOpen.map((r) => (
                    <li key={r.id}>
                      <StatusTag s={r.status} label={r.label} />
                      <Link to={`/changes/${r.id}`}>
                        <span className="mono">{ref(r.number)}</span> {r.title}
                      </Link>
                      <span className="muted small">
                        updated {fmt(r.updated_at)}
                      </span>
                      <Link className="btn btn-sm" to={`/changes/${r.id}/edit`}>
                        {r.status === "draft"
                          ? "Continue"
                          : "Change and resubmit"}
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {shown.length === 0 && section !== "history" ? (
              <EmptyState
                title={
                  section === "pending"
                    ? "Nothing waits for a decision"
                    : "Nothing approved is open"
                }
                action={
                  me?.role !== "viewer" ? (
                    <Link className="btn" to="/changes/new">
                      New change request
                    </Link>
                  ) : undefined
                }
              >
                {section === "pending"
                  ? "Submitted requests appear here until a SOC lead or admin decides."
                  : "Approved changes stay here until they are implemented, verified and closed."}
              </EmptyState>
            ) : (
              <DataTable
                id="change-requests"
                rows={shown}
                rowKey={(r) => r.id}
                onRow={(r) => navigate(`/changes/${r.id}`)}
                rowLabel={(r) => `${ref(r.number)} ${r.title}`}
                search={(r) =>
                  `${ref(r.number)} ${r.title} ${r.reason} ${r.customer_name ?? ""} ${(r.targets ?? []).map((t) => t.name).join(" ")} ${r.requested_by_name ?? ""}`
                }
                searchLabel="Search number, title, resource, person"
                quick={
                  section === "history"
                    ? {
                        label: "Status",
                        get: (r) => r.status,
                        value: status,
                        onChange: setStatus,
                        options: [
                          { value: "verified", label: "Verified" },
                          { value: "closed", label: "Closed" },
                          { value: "implemented", label: "Implemented" },
                          { value: "rejected", label: "Rejected" },
                          { value: "cancelled", label: "Cancelled" },
                        ],
                      }
                    : undefined
                }
                filters={[
                  {
                    key: "customer",
                    label: "Customer",
                    get: (r) => r.customer_name ?? "No customer",
                  },
                  {
                    key: "type",
                    label: "Type",
                    get: (r) => r.change_type ?? "—",
                  },
                  { key: "risk", label: "Risk", get: (r) => r.risk ?? "—" },
                ]}
                columns={[
                  {
                    key: "ref",
                    head: "Change",
                    cell: (r) => (
                      <span className="stack" style={{ gap: 2 }}>
                        <strong>
                          <span className="mono">{ref(r.number)}</span>{" "}
                          {r.title}
                        </strong>
                        <Targets r={r} />
                      </span>
                    ),
                    sort: (r) => r.number,
                  },
                  {
                    key: "status",
                    head: "Status",
                    cell: (r) => <StatusTag s={r.status} label={r.label} />,
                    sort: (r) => r.status,
                  },
                  {
                    key: "risk",
                    head: "Type · risk",
                    cell: (r) => (
                      <span className="small">
                        {r.change_type ?? "—"}{" "}
                        {r.risk && (
                          <Tag tone={RISK_TONE[r.risk] ?? "unk"}>{r.risk}</Tag>
                        )}
                      </span>
                    ),
                  },
                  {
                    key: "window",
                    head: "Window",
                    cell: (r) => (
                      <span className="small">
                        {windowText(r.window_start, r.window_end)}
                      </span>
                    ),
                    sort: (r) => r.window_start ?? "",
                  },
                  {
                    key: "who",
                    head:
                      section === "history"
                        ? "Requested · decided by"
                        : "Requested by",
                    cell: (r) => (
                      <span className="small">
                        {r.requested_by_name ?? "—"}
                        {section === "history" && r.decided_by_name
                          ? ` · ${r.decided_by_name}`
                          : ""}
                        <span className="muted">
                          {" "}
                          · {fmt(r.submitted_at ?? r.requested_at)}
                        </span>
                      </span>
                    ),
                    sort: (r) => r.submitted_at ?? r.requested_at,
                  },
                ]}
              />
            )}
          </>
        )}
      </div>
    </>
  );
}

// Retention (C6) and OpsX's address for email links (C5). Everyone sees them; admins change them.
function Retention({ admin }: { admin: boolean }) {
  const st = useLoad(() =>
    api.get<{
      keep_change_days: number;
      keep_log_days: number;
      public_url: string | null;
    }>("/changes/settings"),
  );
  const [edit, setEdit] = useState(false);
  const [v, setV] = useState({ c: 365, l: 90, url: "" });
  const [error, setError] = useState<unknown>(null);
  if (!st.data) return null;
  const d = st.data;
  return (
    <span className="small muted cm-retention">
      Kept {d.keep_change_days} days after a change ends; execution logs{" "}
      {d.keep_log_days} days. Open changes are never removed. Email links open{" "}
      {d.public_url ?? "no OpsX address yet (emails say to open OpsX)"}.{" "}
      {admin && !edit && (
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => {
            setV({
              c: d.keep_change_days,
              l: d.keep_log_days,
              url: d.public_url ?? "",
            });
            setEdit(true);
          }}
        >
          Change
        </button>
      )}
      {edit && (
        <span
          className="row"
          style={{
            gap: 6,
            alignItems: "center",
            display: "inline-flex",
            flexWrap: "wrap",
          }}
        >
          <input
            type="number"
            className="cm-num"
            min={90}
            max={3650}
            value={v.c}
            onChange={(e) => setV({ ...v, c: Number(e.target.value) })}
          />{" "}
          days · logs{" "}
          <input
            type="number"
            className="cm-num"
            min={30}
            max={365}
            value={v.l}
            onChange={(e) => setV({ ...v, l: Number(e.target.value) })}
          />{" "}
          days · OpsX address{" "}
          <input
            value={v.url}
            placeholder="https://opsx.example.internal"
            onChange={(e) => setV({ ...v, url: e.target.value })}
          />
          <button
            type="button"
            className="btn btn-sm btn-primary"
            onClick={async () => {
              setError(null);
              try {
                await api.put("/changes/settings", {
                  keepChangeDays: v.c,
                  keepLogDays: v.l,
                  publicUrl: v.url,
                });
                setEdit(false);
                st.reload();
              } catch (e) {
                setError(e);
              }
            }}
          >
            Save
          </button>
        </span>
      )}
      <ErrorNote error={error} />
    </span>
  );
}
