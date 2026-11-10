import { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { useAuth } from "../auth";
import { Topbar } from "../kit";
import { ErrorNote, Loading, useLoad } from "../ui";
import { DataTable, EmptyState, SummaryCards } from "../console/ds";
import { Tag } from "../console/deck";
import { since } from "../console/ui";
import { STUDIO_TABS } from "./ServersAccess";

// Workflow Studio › Approvals & activity (U7). Two questions on one page, in this order: what waits for my decision,
// and what did workflows do outside OpsX (commands on servers, API calls)? Data: /api/workflow-approvals and
// /api/workflow-activity (from the audit log).

interface Approval {
  id: string;
  run_id: string;
  run_number: number;
  mode: string;
  workflow_id: string;
  workflow_name: string;
  node_id: string;
  item_label: string | null;
  reason: string;
  request: Record<string, unknown>;
  status: "pending" | "approved" | "rejected" | "expired";
  note: string;
  created_at: string;
  expires_at: string;
  decided_at: string | null;
  requested_by: string | null;
  requested_by_name: string | null;
  decided_by_name: string | null;
}
interface Activity {
  id: number;
  at: string;
  action: "exec.command" | "http.request";
  detail: Record<string, unknown>;
  workflow_name: string | null;
  run_number: number | null;
  mode: string | null;
  started_by_name: string | null;
}

const left = (iso: string) => {
  const m = Math.max(
    0,
    Math.round((new Date(iso).getTime() - Date.now()) / 60000),
  );
  return m >= 120 ? `${Math.round(m / 60)} h` : `${m} min`;
};

const DECIDED = {
  approved: { tone: "ok" as const, word: "Approved" },
  rejected: { tone: "bad" as const, word: "Rejected" },
  expired: { tone: "unk" as const, word: "Expired" },
  pending: { tone: "warn" as const, word: "Waiting" },
};

function What({ r }: { r: Record<string, unknown> }) {
  if (r.kind === "command")
    return (
      <span>
        <span className="mono">{String(r.command)}</span> on{" "}
        <strong>{String(r.server)}</strong>{" "}
        <span className="muted small">
          · rule {String(r.rule)} · {String(r.via)}
        </span>
      </span>
    );
  if (r.kind === "integration")
    return (
      <span>
        <span className="mono">
          {String(r.method)} {String(r.path)}
        </span>{" "}
        <span className="muted small">
          · {String(r.operation)} ({String(r.package)}) · {String(r.connection)}
        </span>
        {r.body ? (
          <pre className="wf-pre">{JSON.stringify(r.body, null, 2)}</pre>
        ) : null}
      </span>
    );
  return <span>{String(r.message ?? "")}</span>;
}

export function WorkflowActivity() {
  const me = useAuth().me?.user;
  const lead = me?.role === "admin" || me?.role === "soc_lead";
  const approvals = useLoad(() => api.get<Approval[]>("/workflow-approvals"));
  const activity = useLoad(() =>
    api.get<Activity[]>("/workflow-activity?days=7"),
  );
  const [note, setNote] = useState<Record<string, string>>({});
  const [error, setError] = useState<unknown>(null);
  const [kind, setKind] = useState("");
  const decide = async (
    path: string,
    decision: "approve" | "reject",
    key: string,
  ) => {
    setError(null);
    try {
      await api.post(path, { decision, note: note[key] || undefined });
      approvals.reload();
    } catch (e) {
      setError(e);
    }
  };
  const all = approvals.data ?? [];
  const pending = all.filter((a) => a.status === "pending");
  const byRun = new Map<string, Approval[]>();
  for (const a of pending)
    byRun.set(a.run_id, [...(byRun.get(a.run_id) ?? []), a]);
  const decided = all.filter((a) => a.status !== "pending").slice(0, 30);
  const acts = (activity.data ?? []).filter((a) => !kind || a.action === kind);
  return (
    <>
      <Topbar
        crumbs={["Workflow Studio", "Approvals & activity"]}
        tabs={STUDIO_TABS("activity")}
      />
      <div className="page stack">
        <div className="page-head">
          <div>
            <h1>What waits for a decision, and what did workflows do?</h1>
            <p className="muted small">
              A run pauses where a step needs approval and continues once a SOC
              lead or admin who didn't start it decides. Undecided requests
              expire. Below: every command on a server and every API call, from
              the audit log.
            </p>
          </div>
        </div>
        <ErrorNote error={approvals.error ?? activity.error ?? error} />
        {(!approvals.data || !activity.data) && !approvals.error && <Loading />}
        {approvals.data && (
          <>
            <SummaryCards
              label="Approvals"
              items={[
                {
                  key: "p",
                  label: "Waiting for a decision",
                  count: pending.length,
                  tone: "warn",
                  note: `${byRun.size} run(s)`,
                },
                {
                  key: "a",
                  label: "Approved (recent)",
                  count: decided.filter((a) => a.status === "approved").length,
                  tone: "ok",
                },
                {
                  key: "r",
                  label: "Rejected or expired",
                  count: decided.filter((a) => a.status !== "approved").length,
                },
                {
                  key: "c",
                  label: "Calls and commands (7 days)",
                  count: activity.data?.length ?? 0,
                },
              ]}
            />
            <section className="card stack">
              <h2>Waiting for a decision</h2>
              {byRun.size === 0 && (
                <p className="muted small">
                  Nothing waits. Runs that need a person show up here.
                </p>
              )}
              {[...byRun.entries()].map(([runId, list]) => {
                const first = list[0]!;
                const mine = first.requested_by === me?.id;
                return (
                  <div key={runId} className="wa-run stack">
                    <div
                      className="row"
                      style={{
                        gap: 8,
                        alignItems: "baseline",
                        flexWrap: "wrap",
                      }}
                    >
                      <Link to={`/workflows/${first.workflow_id}?run=${runId}`}>
                        <strong>{first.workflow_name}</strong> · run #
                        {first.run_number}
                      </Link>
                      <span className="muted small">
                        {first.mode === "test" ? "Test run" : "Run"} started by{" "}
                        {first.requested_by_name ?? "—"} · asked{" "}
                        {since(first.created_at)} ago · expires in{" "}
                        {left(first.expires_at)}
                      </span>
                    </div>
                    <ul className="wa-list">
                      {list.map((a) => (
                        <li key={a.id}>
                          <Tag tone="warn">Waiting</Tag>
                          <div
                            className="stack"
                            style={{ gap: 4, flex: 1, minWidth: 0 }}
                          >
                            <What r={a.request} />
                            <span className="muted small">
                              step {a.node_id}
                              {a.item_label ? ` · ${a.item_label}` : ""}
                            </span>
                          </div>
                          {lead && !mine && list.length > 1 && (
                            <span className="row" style={{ gap: 6 }}>
                              <button
                                className="btn btn-sm"
                                onClick={() =>
                                  decide(
                                    `/workflow-approvals/${a.id}/decide`,
                                    "approve",
                                    a.id,
                                  )
                                }
                              >
                                Approve
                              </button>
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                    {lead && !mine && (
                      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
                        <input
                          style={{ flex: "1 1 240px" }}
                          placeholder="Note (required to reject)"
                          value={note[runId] ?? ""}
                          onChange={(e) =>
                            setNote({ ...note, [runId]: e.target.value })
                          }
                        />
                        <button
                          className="btn btn-primary btn-sm"
                          onClick={() =>
                            decide(
                              `/workflow-approvals/run/${runId}/decide`,
                              "approve",
                              runId,
                            )
                          }
                        >
                          {list.length > 1
                            ? `Approve all ${list.length}`
                            : "Approve"}
                        </button>
                        <button
                          className="btn btn-sm"
                          onClick={() =>
                            decide(
                              `/workflow-approvals/run/${runId}/decide`,
                              "reject",
                              runId,
                            )
                          }
                        >
                          {list.length > 1
                            ? `Reject all ${list.length}`
                            : "Reject"}
                        </button>
                      </div>
                    )}
                    {mine && (
                      <p className="muted small">
                        You started this run; another SOC lead or admin decides.
                      </p>
                    )}
                    {!lead && !mine && (
                      <p className="muted small">
                        A SOC lead or admin decides.
                      </p>
                    )}
                  </div>
                );
              })}
            </section>
            {decided.length > 0 && (
              <section className="card stack">
                <h2>Recently decided</h2>
                <ul className="wa-list">
                  {decided.map((a) => (
                    <li key={a.id}>
                      <Tag tone={DECIDED[a.status].tone}>
                        {DECIDED[a.status].word}
                      </Tag>
                      <div
                        className="stack"
                        style={{ gap: 4, flex: 1, minWidth: 0 }}
                      >
                        <What r={a.request} />
                        <span className="muted small">
                          {a.workflow_name} · run #{a.run_number} ·{" "}
                          {a.decided_by_name ??
                            (a.status === "expired" ? "nobody decided" : "—")}
                          {a.note ? ` · "${a.note}"` : ""} ·{" "}
                          {a.decided_at ? `${since(a.decided_at)} ago` : ""}
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )}
        {activity.data && (
          <section className="card stack">
            <h2>What workflows did outside OpsX (7 days)</h2>
            {activity.data.length === 0 ? (
              <EmptyState title="No command or API call yet" />
            ) : (
              <DataTable
                id="workflow-activity"
                rows={acts}
                rowKey={(a) => String(a.id)}
                search={(a) =>
                  `${a.workflow_name ?? ""} ${JSON.stringify(a.detail)}`
                }
                searchLabel="Search calls and commands"
                quick={{
                  label: "Kind",
                  get: (a) => a.action,
                  value: kind,
                  onChange: setKind,
                  options: [
                    { value: "exec.command", label: "Commands" },
                    { value: "http.request", label: "API calls" },
                  ],
                }}
                columns={[
                  {
                    key: "at",
                    head: "When",
                    cell: (a) => `${since(a.at)} ago`,
                    sort: (a) => a.at,
                  },
                  {
                    key: "what",
                    head: "What",
                    cell: (a) =>
                      a.action === "exec.command" ? (
                        <span>
                          <span className="mono">
                            {String(a.detail.command)}
                          </span>{" "}
                          on <strong>{String(a.detail.server)}</strong>
                        </span>
                      ) : (
                        <span className="mono small">
                          {String(a.detail.method)} {String(a.detail.path)}
                          {a.detail.operation
                            ? ` · ${String(a.detail.operation)}`
                            : ""}
                        </span>
                      ),
                  },
                  {
                    key: "result",
                    head: "Result",
                    cell: (a) => {
                      const ok =
                        a.action === "exec.command"
                          ? Number(a.detail.exitCode) === 0
                          : Number(a.detail.status) < 400;
                      return (
                        <Tag tone={ok ? "ok" : "warn"}>
                          {a.action === "exec.command"
                            ? `exit ${String(a.detail.exitCode)}`
                            : `HTTP ${String(a.detail.status)}`}
                        </Tag>
                      );
                    },
                  },
                  {
                    key: "via",
                    head: "Through",
                    cell: (a) => String(a.detail.connection ?? "—"),
                  },
                  {
                    key: "run",
                    head: "Workflow · run · started by",
                    cell: (a) =>
                      a.workflow_name
                        ? `${a.workflow_name} · #${a.run_number} · ${a.started_by_name ?? "—"}`
                        : "—",
                  },
                ]}
              />
            )}
          </section>
        )}
      </div>
    </>
  );
}
