import { ISSUE_TABS } from "./Situations";
import { useState } from "react";
import { Link } from "react-router-dom";
import { Check, Circle, Lock, Minus, X } from "lucide-react";
import { api, when } from "../api";
import { useAuth } from "../auth";
import { ErrorNote, Loading, PageHead, useLoad } from "../ui";
import { useInScope } from "../scope";
import { Section, StateBadge, Topbar, toneOf } from "../kit";

// Playbooks. Primary question: "When something breaks, what does OpsX check — and what did it find?"
// Your troubleshooting guides; OpsX runs each step for you (read-only) and saves the evidence.
// Owner APIs: GET /api/playbooks, POST /api/playbooks/:id/dry-run.

interface PlaybookDef {
  code: string;
  title: string;
  when: string;
  description: string;
  steps: Array<{ guide: string; tool: string; target: string }>;
}
interface Step {
  name: string;
  state: "ok" | "warn" | "fail" | "skip";
  detail: string;
  query?: string;
}
interface Result {
  title: string;
  steps: Step[];
  conclusion: string;
  next?: string[];
  ranAt: string;
}
interface Data {
  playbooks: Record<string, PlaybookDef>;
  library: Array<{ name: string; locked: boolean }>;
  runs: Array<{ playbook: string; open: number; last_run: string | null }>;
  total: Array<{ playbook: string; n: number }>;
  cases: Array<{
    id: string;
    title: string;
    playbook: string;
    customer_id: string | null;
    customer_name: string | null;
    closed_at: string | null;
  }>;
  recent: Array<{
    id: string;
    title: string;
    condition: string;
    closed_at: string | null;
    customer_id: string | null;
    customer_name: string | null;
    connection_name: string | null;
    playbook: string;
    conclusion: string;
    ran_at: string;
  }>;
}

const ICON = {
  ok: <Check size={13} />,
  warn: <Minus size={13} />,
  fail: <X size={13} />,
  skip: <Circle size={10} />,
};
const FLOW = [
  "Finding",
  "read-only steps",
  "evidence",
  "hypothesis",
  "you confirm",
];

export function Playbooks() {
  const role = useAuth().me?.user.role;
  const canRun = role === "admin" || role === "soc_lead" || role === "engineer";
  const inScope = useInScope();
  const all = useLoad(() => api.get<Data>("/playbooks"));
  const error = all.error;
  const data = all.data && {
    ...all.data,
    cases: all.data.cases.filter((c) => inScope(c.customer_id)),
    recent: all.data.recent.filter((r) => inScope(r.customer_id)),
  };
  const [sel, setSel] = useState<string | null>(null);
  const [run, setRun] = useState<{
    id: string;
    issueId: string;
    result: Result;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [runError, setRunError] = useState<unknown>(null);
  if (error) return <ErrorNote error={error} />;
  if (!data) return <Loading />;
  const ids = Object.keys(data.playbooks);
  const id = sel ?? ids[0];
  const pb = data.playbooks[id];
  const testCase = data.cases.find((c) => c.playbook === id);
  const result = run?.id === id ? run.result : null;
  const dryRun = async () => {
    setBusy(true);
    setRunError(null);
    try {
      const r = await api.post<{ issueId: string; result: Result }>(
        `/playbooks/${id}/dry-run`,
        {},
      );
      setRun({ id, ...r });
    } catch (e) {
      setRunError(e);
    } finally {
      setBusy(false);
    }
  };
  // Results come back in the same order as the guide steps; extra results (e.g. a failed lookup) are listed after.
  const resultAt = (n: number) => result?.steps[n] ?? null;

  return (
    <>
      <Topbar crumbs={["Issues & Investigations", "Playbooks"]} tabs={ISSUE_TABS} />
      <PageHead
        title="Playbooks"
        sub="Your troubleshooting guides — OpsX runs each step for you and saves the evidence"
        actions={
          <div className="row" style={{ gap: 6, alignItems: "center" }}>
            {FLOW.map((f, i) => (
              <span
                key={f}
                className="row"
                style={{ gap: 6, alignItems: "center" }}
              >
                {i > 0 && <span className="muted">→</span>}
                <span className="chip">{f}</span>
              </span>
            ))}
          </div>
        }
      />
      <div className="split">
        <div className="side-col stack" style={{ flex: "1 1 300px" }}>
          {ids.map((k) => {
            const p = data.playbooks[k];
            const n = data.total.find((t) => t.playbook === k)?.n ?? 0;
            const open = data.runs.find((r) => r.playbook === k)?.open ?? 0;
            return (
              <button
                key={k}
                type="button"
                className={`card pbcard${k === id ? " on" : ""}`}
                onClick={() => setSel(k)}
              >
                <span
                  className="row"
                  style={{ justifyContent: "space-between", gap: 8 }}
                >
                  <strong>{p.title}</strong>
                  <span className="pill tone-ok">Read-only</span>
                </span>
                <span className="mono" style={{ fontSize: 12 }}>
                  {p.code}
                </span>
                <span className="small muted">
                  {p.steps.length} auto-checks · {n} run{n === 1 ? "" : "s"}
                  {open ? ` · ${open} open` : ""}
                </span>
              </button>
            );
          })}
          <div className="card pbcard locked">
            <span
              className="row"
              style={{ justifyContent: "space-between", gap: 8 }}
            >
              <strong>Restart a service</strong>
              <span className="pill tone-muted">Action</span>
            </span>
            <span className="mono" style={{ fontSize: 12 }}>
              ACTION · via AWS SSM
            </span>
            <span className="small muted">
              later phase · needs an approved change and a security design
            </span>
          </div>
          <div
            className="card stack"
            style={{ borderStyle: "dashed", gap: 10 }}
          >
            <strong className="small">Approved step library</strong>
            <div className="row" style={{ gap: 6 }}>
              {data.library.map((l) => (
                <span
                  key={l.name}
                  className={`chip${l.locked ? " tone-muted" : ""}`}
                  title={
                    l.locked ? "Locked · needs approved change" : "Read-only"
                  }
                >
                  {l.locked && <Lock size={11} style={{ marginRight: 4 }} />}
                  {l.name}
                </span>
              ))}
            </div>
            <span className="small muted">
              Read-only building blocks. No free scripts.
            </span>
          </div>
        </div>

        <Section
          className="main-col"
          title={pb.title}
          sub={pb.description}
          actions={
            canRun && (
              <button
                className="btn btn-primary"
                disabled={busy || !testCase}
                onClick={dryRun}
                title={testCase ? "" : "No issue to test on yet"}
              >
                {busy ? "Running…" : "Dry run on test case"}
              </button>
            )
          }
        >
          <span className="small">
            Trigger: <span className="mono">{pb.code}</span> ·{" "}
            {pb.when.toLowerCase()} · test case:{" "}
            {testCase ? (
              <Link to={`/issues/${testCase.id}`}>
                {testCase.customer_name ? `${testCase.customer_name} · ` : ""}
                {testCase.title}
              </Link>
            ) : (
              <span className="muted">
                none yet — it runs by itself when such an issue opens
              </span>
            )}
          </span>
          <div className="row" style={{ gap: 6, alignItems: "center" }}>
            {[
              "Finding",
              ...pb.steps.map((_, i) => String(i + 1)),
              "Conclusion",
            ].map((c, i) => (
              <span
                key={c}
                className="row"
                style={{ gap: 6, alignItems: "center" }}
              >
                {i > 0 && <span className="muted">→</span>}
                <span className="chip">{c}</span>
              </span>
            ))}
          </div>
          <ErrorNote error={runError} />
          {pb.steps.map((st, n) => {
            const r = resultAt(n);
            return (
              <div key={n} className="pbstep">
                <span className={`n ${r ? `tone-${toneOf(r.state)}` : ""}`}>
                  {r ? ICON[r.state] : n + 1}
                </span>
                <div className="stack" style={{ gap: 4 }}>
                  <span style={{ fontWeight: 500 }}>{st.guide}</span>
                  <span className="small">
                    <span
                      className="chip"
                      style={{ height: 20, marginRight: 6 }}
                    >
                      {st.tool}
                    </span>
                    <span className="muted">{st.target}</span>
                  </span>
                  {r ? (
                    <>
                      <span className="small">{r.detail}</span>
                      {r.query && (
                        <span
                          className="mono"
                          style={{ fontSize: 11, color: "var(--muted-fg)" }}
                        >
                          {r.query}
                        </span>
                      )}
                    </>
                  ) : (
                    <span className="small muted">not run yet</span>
                  )}
                </div>
              </div>
            );
          })}
          {result && result.steps.length > pb.steps.length && (
            <p className="small muted">
              Also checked:{" "}
              {result.steps
                .slice(pb.steps.length)
                .map((s) => s.name)
                .join(", ")}
            </p>
          )}
          {result && (
            <div className="conclusion">
              <span
                className="small"
                style={{ fontWeight: 600, letterSpacing: "0.04em" }}
              >
                CONCLUSION · HYPOTHESIS, NOT A FACT
              </span>
              <span>{result.conclusion}</span>
              {result.next?.length ? (
                <span className="small">
                  <strong>Next:</strong> {result.next.join(" · ")}
                </span>
              ) : null}
              <span className="row" style={{ gap: 8 }}>
                <Link
                  className="btn btn-sm"
                  to={`/changes/new?issueId=${run!.issueId}&title=${encodeURIComponent(pb.title)}`}
                >
                  Request a change
                </Link>
                <Link className="btn btn-sm" to={`/issues/${run!.issueId}`}>
                  Open full evidence
                </Link>
              </span>
              <span className="small muted">
                Dry run at {when(result.ranAt)} — nothing was saved or changed.
              </span>
            </div>
          )}
        </Section>
      </div>

      <Section
        title="Latest investigations"
        sub="Started by OpsX when an issue opened or got worse"
      >
        {data.recent.length === 0 ? (
          <p className="muted small">
            None yet — the first one runs when an issue opens.
          </p>
        ) : (
          <div className="flush-table">
            <table>
              <tbody>
                {data.recent.map((i) => (
                  <tr key={i.id}>
                    <td>
                      <StateBadge
                        value={i.closed_at ? "healthy" : i.condition}
                        label={i.closed_at ? "Recovered" : undefined}
                      />
                    </td>
                    <td>
                      <Link to={`/issues/${i.id}`}>{i.title}</Link>
                      <div className="small muted">
                        {i.customer_name ??
                          `Shared · ${i.connection_name ?? ""}`}
                      </div>
                    </td>
                    <td className="small">{i.conclusion}</td>
                    <td className="small mono">{when(i.ran_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>
    </>
  );
}
