import { useState } from "react";
import { Link } from "react-router-dom";
import { api, when } from "../../api";
import { useAuth } from "../../auth";
import { useLoad } from "../../ui";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { EmptyNote, ErrorBlock, Kpi, LoadingBlock, Section, KpiStrip } from "../page";
import { ago, agoText, StatusBadge, StatusIcon, type Tone } from "../status";
import { AdminFrame } from "./Admin";
import { Explain } from "../explain";

// Administration · Lab & scenarios (V3). "Does OpsX react correctly when we break things on purpose?" You cause the
// failure on the AWS lab by hand; OpsX proves each expected reaction from its own issues and investigations. It never
// sends commands to the lab. Owner APIs: GET /api/lab, POST /api/lab/runs, POST /api/lab/runs/:id/finish (not viewers),
// GET /api/infrastructure, GET /api/customers.

interface Scenario {
  title: string;
  how: string;
  proves: string;
  withinMinutes: number;
}
type Judgement =
  | { state: "detected"; minutes: number; issue: { id: string; title: string }; violations: string[] }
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
interface LabData {
  scenarios: Record<string, Scenario>;
  expected: Record<string, string[]>;
  runs: Run[];
}
const REACTION_TONE: Record<Run["reactions"][number]["state"], Tone> = { ok: "ok", fail: "bad", pending: "unk" };

function outcome(r: Run | undefined): { tone: Tone; word: string } | null {
  if (!r) return null;
  if (r.reactions.length > 0 && r.reactions.every((x) => x.state === "ok")) return { tone: "ok", word: "Passed" };
  if (r.reactions.some((x) => x.state === "fail")) return { tone: "bad", word: "Failed" };
  return r.finished_at ? { tone: "unk", word: "Incomplete" } : { tone: "info", word: "Running" };
}

export function LabPage() {
  const role = useAuth().me?.user.role;
  const canRun = !!role && role !== "viewer";
  const lab = useLoad(() => api.get<LabData>("/lab"));
  const customers = useLoad(() => api.get<Array<{ id: string; name: string }>>("/customers"));
  const conns = useLoad(() => api.get<Array<{ id: string; name: string; customer_name: string | null; status: string }>>("/infrastructure"));
  const [sel, setSel] = useState<string | null>(null);
  const [customerId, setCustomerId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const data = lab.data;
  const ids = Object.keys(data?.scenarios ?? {});
  const id = sel ?? ids[0] ?? "";
  const s = data?.scenarios[id];
  const last = data?.runs.find((r) => r.scenario === id);
  const running = !!last && !last.finished_at;
  const checks = last ? last.reactions : (data?.expected[id] ?? []).map((text) => ({ text, state: "pending" as const }));
  const res = outcome(last);
  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      lab.reload();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  const latest = ids.map((k) => outcome(data?.runs.find((x) => x.scenario === k)));
  const passed = latest.filter((o) => o?.word === "Passed").length;
  const failed = latest.filter((o) => o?.word === "Failed").length;
  const never = latest.filter((o) => !o).length;
  return (
    <AdminFrame
      title={data ? (failed ? `${failed} scenario${failed > 1 ? "s" : ""} failed on the last run` : ids.length ? `${passed} of ${ids.length} scenarios passed` : "Lab & scenarios") : "Lab & scenarios"}
      tone={data ? (failed ? "bad" : ids.length && passed === ids.length ? "ok" : undefined) : undefined}
      sub="Does OpsX react correctly when we break things on purpose? You cause the failure on the AWS lab; OpsX proves each expected reaction from its own issues and investigations."
    >
      <ErrorBlock error={lab.error ?? error} what="the lab" />
      {!data && !lab.error && <LoadingBlock rows={6} />}
      {data && ids.length === 0 && <EmptyNote title="No scenario defined" />}
      {data && s && (
        <>
          <KpiStrip>
            <Kpi label="Scenarios" value={ids.length} note="each with its expected reactions" />
            <Kpi label="Passed" value={passed} tone={passed ? "ok" : undefined} note="on their last run" />
            <Kpi label="Failed" value={failed} tone={failed ? "bad" : undefined} note="on their last run" />
            <Kpi label="Never run" value={never} tone={never ? "unk" : undefined} note="not proven yet" />
          </KpiStrip>
          <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
            <div className="space-y-4">
              <Section title="Scenarios" flush>
                <ul className="divide-y">
                  {ids.map((k) => {
                    const r = data.runs.find((x) => x.scenario === k);
                    const o = outcome(r);
                    return (
                      <li key={k}>
                        <button
                          type="button"
                          aria-pressed={k === id}
                          onClick={() => setSel(k)}
                          className={cn("flex w-full items-start justify-between gap-3 px-5 py-3 text-left transition-colors hover:bg-accent", k === id && "bg-accent")}
                        >
                          <span>
                            <span className="block text-sm font-medium">{data.scenarios[k]!.title}</span>
                            <span className="block text-xs text-muted-foreground">{r ? `last run ${agoText(r.started_at)}` : "not run yet"}</span>
                          </span>
                          {o && <StatusBadge tone={o.tone} label={o.word} />}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </Section>
              <Section title="Lab world" description="What OpsX watches in the lab">
                <ErrorBlock error={conns.error} what="the lab connections" />
                {!conns.data && !conns.error && <LoadingBlock rows={3} />}
                <ul className="divide-y">
                  {(conns.data ?? []).map((k) => (
                    <li key={k.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                      <span>{k.name} <span className="text-muted-foreground">· {k.customer_name ?? "shared"}</span></span>
                      <StatusBadge tone={k.status === "ok" ? "ok" : "unk"} label={k.status === "ok" ? "Connected" : k.status} />
                    </li>
                  ))}
                </ul>
                {conns.data?.length === 0 && <p className="text-sm text-muted-foreground">No connection yet.</p>}
              </Section>
            </div>
            <Section
              className="self-start"
              title={s.title}
              description={`Allowed: ${s.withinMinutes} min to detect`}
              action={<span className="rounded-md border border-status-warn/40 bg-status-warn/8 px-2 py-0.5 text-xs font-medium">Lab only · never on customers</span>}
            >
              <div className="space-y-4">
                <p className="text-sm"><span className="font-medium">Do on the lab:</span> {s.how}</p>
                {s.proves && <p className="text-sm text-muted-foreground">{s.proves}</p>}
                <div className="space-y-2">
                  <h3 className="text-xs font-medium text-muted-foreground">OpsX should react like this</h3>
                  <ol className="space-y-2">
                    {checks.map((c) => (
                      <li key={c.text} className="flex items-start gap-2 text-sm">
                        <StatusIcon tone={REACTION_TONE[c.state]} className="mt-0.5" />
                        {c.text}
                      </li>
                    ))}
                  </ol>
                </div>
                {last?.judgement.state === "detected" && (
                  <p className="text-sm">
                    Detected after {last.judgement.minutes} min · <Link to={`/issues/${last.judgement.issue.id}`} className="text-primary hover:underline">{last.judgement.issue.title}</Link>
                  </p>
                )}
                {last?.judgement.state === "already_open" && (
                  <p className="rounded-lg border border-status-warn/40 bg-status-warn/8 px-3 py-2 text-sm">A matching issue was already open when the run started. Resolve it first, then run again.</p>
                )}
                {last?.judgement.violations.length ? (
                  <p className="rounded-lg border border-status-bad/40 bg-status-bad/8 px-3 py-2 text-sm">Wrong verdict during the run: {last.judgement.violations.join("; ")}</p>
                ) : null}
                {res?.word === "Passed" && (
                  <p className="rounded-lg border border-status-ok/40 bg-status-ok/8 px-3 py-2 text-sm"><span className="font-medium">Test passed</span> · OpsX detected it, explained it and did not raise noise elsewhere. Saved to the test history.</p>
                )}
                {res?.word === "Failed" && last?.finished_at && (
                  <p className="rounded-lg border border-status-bad/40 bg-status-bad/8 px-3 py-2 text-sm"><span className="font-medium">Test failed</span> · at least one expected reaction did not happen.</p>
                )}
                {canRun && (
                  <div className="flex flex-wrap items-end gap-2">
                    {!running && (
                      <label className="grid gap-1.5 text-sm">
                        <span className="font-medium">Customer in the lab</span>
                        <select value={customerId} onChange={(e) => setCustomerId(e.target.value)} className="h-9 rounded-md border bg-transparent px-2 text-sm">
                          <option value="">Any</option>
                          {customers.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                        </select>
                      </label>
                    )}
                    {!running ? (
                      <Button disabled={busy} onClick={() => act(() => api.post("/lab/runs", { scenario: id, customerId: customerId || undefined }))}>Start: I will cause it now</Button>
                    ) : (
                      <Button variant="outline" disabled={busy} onClick={() => act(() => api.post(`/lab/runs/${last!.id}/finish`))}>Finish run</Button>
                    )}
                  </div>
                )}
                {last && (
                  <p className="text-xs text-muted-foreground">
                    Run started {when(last.started_at)} by {last.started_by_name ?? "—"}
                    {last.customer_name ? ` · ${last.customer_name}` : ""}
                    {last.finished_at ? ` · finished ${when(last.finished_at)}` : " · running"}
                  </p>
                )}
              </div>
            </Section>
          </div>
          <p className="text-xs text-muted-foreground"><Explain>{"Scenarios run on the AWS lab only, caused by you. OpsX never sends commands to the lab; the checklist is proven from its own issues and investigations."}</Explain></p>
        </>
      )}
    </AdminFrame>
  );
}
