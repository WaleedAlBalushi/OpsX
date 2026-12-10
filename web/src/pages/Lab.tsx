import { CONNECTION_TABS } from "./Setup";
import { useState } from "react";
import { Link } from "react-router-dom";
import { Check, Circle, X } from "lucide-react";
import { api, when } from "../api";
import { useAuth } from "../auth";
import { ErrorNote, Loading, PageHead, useLoad } from "../ui";
import { Section, StateBadge, Topbar } from "../kit";
import { ago } from "./Baseline";
import { Explain } from "../app/explain";

// Lab & Scenarios. Primary question: "Does OpsX react correctly when we break things on purpose?"
// You cause the failure on the lab by hand; OpsX proves each expected reaction from evidence.
// Owner API: GET /api/lab, POST /api/lab/runs, POST /api/lab/runs/:id/finish.

interface Scenario {
  title: string;
  how: string;
  proves: string;
  withinMinutes: number;
}
type Judgement =
  | {
      state: "detected";
      minutes: number;
      issue: { id: string; title: string };
      violations: string[];
    }
  | { state: "waiting" | "missed" | "already_open"; violations: string[] };
interface Run {
  id: string;
  scenario: string;
  customer_name: string | null;
  started_by_name: string | null;
  started_at: string;
  finished_at: string | null;
  judgement: Judgement;
  reactions: Array<{ text: string; state: "ok" | "fail" | "pending" }>;
}
interface Data {
  scenarios: Record<string, Scenario>;
  expected: Record<string, string[]>;
  runs: Run[];
}

const ICON = {
  ok: <Check size={14} />,
  fail: <X size={14} />,
  pending: <Circle size={10} />,
};
const TONE = { ok: "ok", fail: "bad", pending: "muted" } as const;

export function Lab() {
  const role = useAuth().me?.user.role;
  const canRun = role !== "viewer";
  const { data, error, reload } = useLoad(() => api.get<Data>("/lab"));
  const customers = useLoad(() =>
    api.get<Array<{ id: string; name: string }>>("/customers"),
  );
  const conns = useLoad(() =>
    api.get<
      Array<{
        id: string;
        name: string;
        customer_name: string | null;
        status: string;
      }>
    >("/infrastructure"),
  );
  const [sel, setSel] = useState<string | null>(null);
  const [customerId, setCustomerId] = useState("");
  const [actError, setActError] = useState<unknown>(null);
  if (error) return <ErrorNote error={error} />;
  if (!data) return <Loading />;
  const ids = Object.keys(data.scenarios);
  const id = sel ?? ids[0];
  const s = data.scenarios[id];
  const last = data.runs.find((r) => r.scenario === id);
  const running = last && !last.finished_at;
  const checks = last
    ? last.reactions
    : data.expected[id].map((text) => ({ text, state: "pending" as const }));
  const passed =
    !!last &&
    last.reactions.length > 0 &&
    last.reactions.every((r) => r.state === "ok");
  const failed = !!last && last.reactions.some((r) => r.state === "fail");
  const act = async (fn: () => Promise<unknown>) => {
    setActError(null);
    try {
      await fn();
      reload();
    } catch (e) {
      setActError(e);
    }
  };
  return (
    <>
      <Topbar crumbs={["Setup", "Lab"]} tabs={CONNECTION_TABS} />
      <PageHead
        title="Lab & scenarios"
        sub="Break things on purpose and check OpsX reacts correctly"
      />
      <ErrorNote error={actError} />
      <div className="split">
        <div className="side-col stack" style={{ flex: "1 1 320px" }}>
          <Section title="Lab world" sub="What OpsX watches in the lab">
            {(conns.data ?? []).map((k) => (
              <div
                key={k.id}
                className="row small"
                style={{ justifyContent: "space-between", gap: 8 }}
              >
                <span>
                  {k.name}{" "}
                  <span className="muted">· {k.customer_name ?? "shared"}</span>
                </span>
                <StateBadge
                  value={k.status === "ok" ? "healthy" : "unknown"}
                  label={k.status === "ok" ? "Connected" : k.status}
                />
              </div>
            ))}
            {canRun && (
              <label className="field">
                Customer in the lab
                <select
                  value={customerId}
                  onChange={(e) => setCustomerId(e.target.value)}
                >
                  <option value="">Any</option>
                  {customers.data?.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </Section>
          <Section style={{ padding: 0, gap: 0 }}>
            <h2 style={{ padding: "18px 20px 10px" }}>Scenarios</h2>
            {ids.map((k) => {
              const r = data.runs.find((x) => x.scenario === k);
              const ok =
                r &&
                r.reactions.length > 0 &&
                r.reactions.every((x) => x.state === "ok");
              const bad = r && r.reactions.some((x) => x.state === "fail");
              return (
                <button
                  key={k}
                  type="button"
                  className={`chgrow${k === id ? " on" : ""}`}
                  onClick={() => setSel(k)}
                >
                  <span
                    className="row"
                    style={{ justifyContent: "space-between", gap: 8 }}
                  >
                    <span style={{ fontWeight: 500 }}>
                      {data.scenarios[k].title}
                    </span>
                    {r && (
                      <StateBadge
                        value={ok ? "healthy" : bad ? "broken" : "unknown"}
                        label={
                          ok
                            ? "Passed"
                            : bad
                              ? "Failed"
                              : r.finished_at
                                ? "Incomplete"
                                : "Running"
                        }
                      />
                    )}
                  </span>
                  <span className="small muted">
                    {r ? `last run ${ago(r.started_at)}` : "not run yet"}
                  </span>
                </button>
              );
            })}
          </Section>
        </div>
        <Section
          className="main-col"
          title={s.title}
          sub={`Allowed: ${s.withinMinutes} min to detect`}
          actions={
            <span className="pill tone-warn">
              LAB ONLY · never on customers
            </span>
          }
          style={{ flex: "1.6 1 520px", alignSelf: "flex-start" }}
        >
          <p className="small">
            <strong>Do on the lab:</strong> {s.how}
          </p>
          <span className="small muted">OpsX should react like this:</span>
          <ol className="obsteps">
            {checks.map((c) => (
              <li key={c.text}>
                <span className={`n tone-${TONE[c.state]}`}>
                  {ICON[c.state]}
                </span>
                <span className="small" style={{ paddingTop: 3 }}>
                  {c.text}
                </span>
              </li>
            ))}
          </ol>
          {last?.judgement.state === "detected" && (
            <span className="small">
              Detected after {last.judgement.minutes} min ·{" "}
              <Link to={`/issues/${last.judgement.issue.id}`}>
                {last.judgement.issue.title}
              </Link>
            </span>
          )}
          {last?.judgement.state === "already_open" && (
            <span className="small tone-warn">
              A matching issue was already open when the run started — resolve
              it first, then run again.
            </span>
          )}
          {last?.judgement.violations.length ? (
            <span className="small tone-bad">
              Wrong verdict during the run:{" "}
              {last.judgement.violations.join("; ")}
            </span>
          ) : null}
          {passed && (
            <div className="alert alert-ok small">
              <strong>Test passed</strong> · OpsX detected it, explained it and
              did not raise noise elsewhere. Saved to the test history.
            </div>
          )}
          {failed && last?.finished_at && (
            <div className="alert alert-bad small">
              <strong>Test failed</strong> · at least one expected reaction did
              not happen.
            </div>
          )}
          {canRun && (
            <div className="row" style={{ gap: 8 }}>
              {!running ? (
                <button
                  className="btn btn-primary"
                  onClick={() =>
                    act(() =>
                      api.post("/lab/runs", {
                        scenario: id,
                        customerId: customerId || undefined,
                      }),
                    )
                  }
                >
                  Start — I will cause it now
                </button>
              ) : (
                <button
                  className="btn"
                  onClick={() =>
                    act(() => api.post(`/lab/runs/${last!.id}/finish`))
                  }
                >
                  Finish run
                </button>
              )}
            </div>
          )}
          {last && (
            <span className="small muted">
              Run started {when(last.started_at)} by{" "}
              {last.started_by_name ?? "—"}
              {last.finished_at
                ? ` · finished ${when(last.finished_at)}`
                : " · running"}
            </span>
          )}
        </Section>
      </div>
      <p className="muted small"><Explain>{"Scenarios run on the AWS lab only, caused by you. OpsX never sends commands to the lab; the checklist is proven from its own issues and investigations."}</Explain></p>
    </>
  );
}
