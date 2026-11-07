import { useState, type FormEvent } from "react";
import { api } from "../api";
import { useAuth } from "../auth";
import { Topbar } from "../kit";
import { ErrorNote, Loading, useLoad } from "../ui";
import { EmptyState, SummaryCards } from "../console/ds";
import { Tag } from "../console/deck";
import { PolicyControl, STUDIO_TABS } from "./ServersAccess";

// Workflow Studio › Allowed commands (U4). One question: which commands may workflows run on servers? A command runs
// only when it matches an approved rule; it runs without a shell. Engineers propose rules, a SOC lead or admin who
// didn't write the rule approves it. Data comes only from /api/command-rules.

interface RuleRow {
  id: string;
  name: string;
  pattern: string;
  description: string;
  os: "linux" | "windows";
  status: "draft" | "approved" | "disabled";
  min_role: string;
  needs_approval: boolean;
  created_by: string | null;
  created_by_name: string | null;
  approved_by_name: string | null;
  approved_at: string | null;
}

const STATUS: Record<
  RuleRow["status"],
  { tone: "ok" | "warn" | "unk"; word: string }
> = {
  approved: { tone: "ok", word: "Approved" },
  draft: { tone: "warn", word: "Waiting for approval" },
  disabled: { tone: "unk", word: "Disabled" },
};

export function AllowedCommands() {
  const me = useAuth().me?.user;
  const lead = me?.role === "admin" || me?.role === "soc_lead";
  const canPropose = lead || me?.role === "engineer";
  const rules = useLoad(() => api.get<RuleRow[]>("/command-rules"));
  const [q, setQ] = useState("");
  const [error, setError] = useState<unknown>(null);
  const act = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
      rules.reload();
    } catch (e) {
      setError(e);
    }
  };
  const list = rules.data ?? [];
  const shown = q ? list.filter((r) => r.status === q) : list;
  return (
    <>
      <Topbar
        crumbs={["Workflow Studio", "Allowed commands"]}
        tabs={STUDIO_TABS("commands")}
      />
      <div className="page stack">
        <div className="page-head">
          <div>
            <h1>Which commands may workflows run on servers?</h1>
            <p className="muted small">
              A command runs only when it matches an approved rule, and it runs
              without a shell: pipes, redirects, ;, &amp;&amp;, $( ), quotes and
              wildcards are always refused. A rule is approved by a SOC lead or
              admin who didn't write it.
            </p>
          </div>
        </div>
        <ErrorNote error={rules.error ?? error} />
        {!rules.data && !rules.error && <Loading />}
        {rules.data && (
          <>
            <SummaryCards
              label="Rules by state"
              value={q}
              onChange={setQ}
              items={[
                { key: "", label: "Rules", count: list.length },
                {
                  key: "approved",
                  label: "Approved",
                  count: list.filter((r) => r.status === "approved").length,
                  tone: "ok",
                },
                {
                  key: "draft",
                  label: "Waiting for approval",
                  count: list.filter((r) => r.status === "draft").length,
                  tone: "warn",
                },
                {
                  key: "disabled",
                  label: "Disabled",
                  count: list.filter((r) => r.status === "disabled").length,
                },
              ]}
            />
            <TryCommand />
            {list.length === 0 ? (
              <EmptyState title="No rule yet">
                Nothing can run on a server until a rule is approved. Start with
                read-only commands such as <span className="mono">uptime</span>,{" "}
                <span className="mono">df -h</span> or{" "}
                <span className="mono">{"systemctl status <unit>"}</span>.
              </EmptyState>
            ) : (
              <section className="card stack sa-rules">
                <div className="flush-table">
                  <table>
                    <thead>
                      <tr>
                        <th>Rule</th>
                        <th>Pattern</th>
                        <th>State</th>
                        <th>Who may use it</th>
                        <th>Proposed · approved by</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {shown.map((r) => (
                        <tr key={r.id}>
                          <td>
                            <strong>{r.name}</strong>
                            {r.description && (
                              <div className="muted small">{r.description}</div>
                            )}
                          </td>
                          <td>
                            <span className="mono">{r.pattern}</span>{" "}
                            <span className="muted small">
                              · {r.os === "linux" ? "Linux" : "Windows"}
                            </span>
                          </td>
                          <td>
                            <Tag tone={STATUS[r.status].tone}>
                              {STATUS[r.status].word}
                            </Tag>
                          </td>
                          <td>
                            <PolicyControl
                              minRole={r.min_role}
                              needsApproval={r.needs_approval}
                              canEdit={lead}
                              path={`/command-rules/${r.id}/policy`}
                              onDone={rules.reload}
                            />
                          </td>
                          <td className="small">
                            {r.created_by_name ?? "—"}
                            {r.approved_by_name
                              ? ` · ${r.approved_by_name}`
                              : ""}
                          </td>
                          <td className="row" style={{ gap: 6 }}>
                            {lead && r.status === "draft" && (
                              <button
                                className="btn btn-sm"
                                disabled={r.created_by === me?.id}
                                title={
                                  r.created_by === me?.id
                                    ? "Another SOC lead or admin approves your rule"
                                    : undefined
                                }
                                onClick={() =>
                                  act(() =>
                                    api.post(`/command-rules/${r.id}/approve`),
                                  )
                                }
                              >
                                Approve
                              </button>
                            )}
                            {lead && r.status === "approved" && (
                              <button
                                className="btn btn-sm"
                                onClick={() =>
                                  act(() =>
                                    api.post(`/command-rules/${r.id}/disable`),
                                  )
                                }
                              >
                                Disable
                              </button>
                            )}
                            {canPropose && r.status === "draft" && (
                              <button
                                className="btn btn-sm"
                                onClick={() =>
                                  act(() => api.del(`/command-rules/${r.id}`))
                                }
                              >
                                Delete
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            )}
            {canPropose && <ProposeRule onDone={rules.reload} />}
          </>
        )}
      </div>
    </>
  );
}

function TryCommand() {
  const [command, setCommand] = useState("");
  const [r, setR] = useState<{
    ok: boolean;
    why?: string;
    rule?: { name: string; pattern: string };
  } | null>(null);
  const [error, setError] = useState<unknown>(null);
  const run = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      setR(await api.post("/command-rules/try", { command }));
    } catch (err) {
      setError(err);
    }
  };
  return (
    <form className="card stack" onSubmit={run}>
      <h2>Would this command be allowed?</h2>
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        <input
          className="mono"
          style={{ flex: "1 1 260px" }}
          value={command}
          onChange={(e) => setCommand(e.target.value)}
          placeholder="journalctl -u nginx -n 200 --no-pager"
          spellCheck={false}
        />
        <button className="btn" disabled={!command.trim()}>
          Check
        </button>
      </div>
      {r && (
        <p className="small">
          <Tag tone={r.ok ? "ok" : "warn"}>
            {r.ok ? "Allowed" : "Not allowed"}
          </Tag>{" "}
          {r.ok ? (
            <>
              by <strong>{r.rule!.name}</strong> (
              <span className="mono">{r.rule!.pattern}</span>). Nothing was run.
            </>
          ) : (
            r.why
          )}
        </p>
      )}
      <ErrorNote error={error} />
    </form>
  );
}

function ProposeRule({ onDone }: { onDone: () => void }) {
  const [f, setF] = useState({ name: "", pattern: "", description: "" });
  const [error, setError] = useState<unknown>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await api.post("/command-rules", { ...f, os: "linux" });
      setF({ name: "", pattern: "", description: "" });
      onDone();
    } catch (err) {
      setError(err);
    }
  };
  return (
    <form className="card stack" onSubmit={submit}>
      <h2>Propose a rule</h2>
      <p className="muted small">
        Plain words are matched exactly. Placeholders:{" "}
        <span className="mono">{"<unit>"}</span> one safe word (never starting
        with -), <span className="mono">{"<lines:1-500>"}</span> a whole number
        in a range, <span className="mono">{"<file:/var/log/>"}</span> a path
        under a folder. Linux only for now.
      </p>
      <div className="form">
        <label className="field">
          Name
          <input
            value={f.name}
            onChange={(e) => setF({ ...f, name: e.target.value })}
            placeholder="Recent service log"
            required
          />
        </label>
        <label className="field">
          Pattern
          <input
            className="mono"
            value={f.pattern}
            onChange={(e) => setF({ ...f, pattern: e.target.value })}
            placeholder="journalctl -u <unit> -n <lines:1-500> --no-pager"
            spellCheck={false}
            required
          />
        </label>
        <label className="field" style={{ gridColumn: "1 / -1" }}>
          Why it is safe{" "}
          <span className="hint">what it reads, that it changes nothing</span>
          <input
            value={f.description}
            onChange={(e) => setF({ ...f, description: e.target.value })}
          />
        </label>
      </div>
      <ErrorNote error={error} />
      <div>
        <button className="btn btn-primary">Propose</button>
      </div>
    </form>
  );
}
