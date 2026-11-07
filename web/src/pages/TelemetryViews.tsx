import { useCallback, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { Topbar } from "../kit";
import { useScope } from "../scope";
import { ErrorNote, useLoad } from "../ui";
import { Block, Drawer, EmptyState, Skeleton, SummaryCards, Term } from "../console/ds";
import { Heading, since } from "../console/ui";
import { TERMS } from "../meaning";
import { TELEMETRY_TABS } from "./Telemetry";
import { CustomerSelect, NeedCustomer, useCustomer } from "./Topology";

// Telemetry · Matrix, History and Blind Spots. Owner APIs: /api/telemetry/matrix, /telemetry/history, /console/blindspots.

interface Cell {
  index: string;
  host: string;
  type: string;
  state: "reporting" | "lost" | "cannot_evaluate" | "no_check" | "waiting_approval" | "seen";
  pattern: string | null;
  role: string | null;
  actual: string | null;
  itemId: string | null;
}
interface Matrix {
  totalHosts: number;
  totalTypes: number;
  hosts: string[];
  types: string[];
  cells: Cell[];
}

const CELL: Record<Cell["state"], { icon: string; word: string; means: string }> = {
  lost: { icon: "✕", word: "Not reporting", means: "Expected and approved, and it stopped." },
  cannot_evaluate: { icon: "?", word: "Cannot evaluate", means: "Expected, but OpsX has no fresh evidence right now." },
  reporting: { icon: "✓", word: "Reporting", means: "Expected, approved and arriving." },
  no_check: { icon: "–", word: "Approved, no result yet", means: "Expected, but no check has run yet." },
  waiting_approval: { icon: "•", word: "Waiting for approval", means: "Discovery proposed it. Not checked until approved." },
  seen: { icon: "·", word: "Seen, not expected", means: "This host sends it, but nobody decided it is expected." },
};
const PROBLEM = new Set(["lost", "cannot_evaluate"]);

export function SourceMatrix() {
  const [id, set] = useCustomer();
  const { data, error } = useLoad(
    () => (id ? api.get<Matrix>(`/telemetry/matrix?customerId=${id}`) : Promise.resolve(null)),
    [id],
  );
  const [sel, setSel] = useState<Cell | null>(null);
  const [col, setCol] = useState<string | null>(null);
  const [role, setRole] = useState("");
  const [index, setIndex] = useState("");
  const [focus, setFocus] = useState("");
  const [term, setTerm] = useState("");
  const close = useCallback(() => {
    setSel(null);
    setCol(null);
  }, []);
  const cells = useMemo(() => (data?.cells ?? []).filter((c) => (!role || c.role === role) && (!index || c.index === index)), [data, role, index]);
  const map = useMemo(() => {
    const m = new Map<string, Cell[]>();
    for (const c of cells) m.set(`${c.host}|${c.type}`, [...(m.get(`${c.host}|${c.type}`) ?? []), c]);
    return m;
  }, [cells]);
  const hostState = (h: string) => cells.filter((c) => c.host === h);
  const hosts = (data?.hosts ?? []).filter((h) => {
    const mine = hostState(h);
    if (!mine.length || !h.toLowerCase().includes(term.trim().toLowerCase())) return false;
    if (focus === "lost") return mine.some((c) => c.state === "lost");
    if (focus === "unknown") return mine.some((c) => c.state === "cannot_evaluate");
    if (focus === "unchecked") return mine.some((c) => !PROBLEM.has(c.state) && c.state !== "reporting");
    return true;
  });
  const types = (data?.types ?? []).filter((t) => cells.some((c) => c.type === t && hosts.includes(c.host)));
  const indexes = [...new Set((data?.cells ?? []).map((c) => c.index))].sort();
  const lostHosts = new Set(cells.filter((c) => c.state === "lost").map((c) => c.host));
  const unknownHosts = new Set(cells.filter((c) => c.state === "cannot_evaluate").map((c) => c.host));
  const unchecked = new Set(cells.filter((c) => ["no_check", "waiting_approval", "seen"].includes(c.state)).map((c) => c.host));
  const column = col ? cells.filter((c) => c.type === col) : [];
  return (
    <>
      <Topbar crumbs={["Telemetry", "Matrix"]} tabs={TELEMETRY_TABS} />
      <Heading
        title={data ? (lostHosts.size ? `${lostHosts.size} host${lostHosts.size > 1 ? "s" : ""} lost a required log type` : "No host lost a required log type") : "Host and log type matrix"}
        sub="Rows are hosts, columns are log types. A blank square means this host doesn't send that log type, which isn't a failure."
        actions={id ? <CustomerSelect id={id} onChange={set} /> : undefined}
      />
      <ErrorNote error={error} />
      {!id && <NeedCustomer onPick={set} />}
      {id && !data && !error && <Skeleton rows={8} />}
      {data && data.cells.length === 0 && (
        <EmptyState title="No log types learned yet">They appear after discovery has run on this customer's Splunk.</EmptyState>
      )}
      {data && data.cells.length > 0 && (
        <>
          <SummaryCards
            label="Focus"
            value={focus}
            onChange={setFocus}
            items={[
              { key: "lost", label: "Hosts not reporting a log type", count: lostHosts.size, tone: "bad" },
              { key: "unknown", label: "Hosts OpsX can't evaluate", count: unknownHosts.size, tone: "unk" },
              { key: "unchecked", label: "Hosts with unchecked log types", count: unchecked.size, note: "Approve them to start checking" },
            ]}
          />
          <div className="ds-bar">
            <input type="search" aria-label="Search hosts" placeholder="Search hosts" value={term} onChange={(e) => setTerm(e.target.value)} />
            {indexes.length > 1 && (
              <select aria-label="Index" value={index} onChange={(e) => setIndex(e.target.value)}>
                <option value="">Index: all</option>
                {indexes.map((i) => <option key={i}>{i}</option>)}
              </select>
            )}
            <select aria-label="Log role" value={role} onChange={(e) => setRole(e.target.value)}>
              <option value="">Role: all</option>
              <option value="security">Security logs</option>
              <option value="health">Health logs</option>
            </select>
            <span className="ds-note">
              {hosts.length} hosts · {types.length} log types
              {data.totalHosts > data.hosts.length ? ` · the ${data.hosts.length} needing attention first of ${data.totalHosts}` : ""}
            </span>
          </div>
          <div className="mx-wrap ds-group-card">
            <table className="mx">
              <thead>
                <tr>
                  <th className="mx-host">Host</th>
                  {types.map((t) => (
                    <th key={t}>
                      <button type="button" className="mx-col" title={t} onClick={() => { setSel(null); setCol(t); }}>
                        <span>{t}</span>
                      </button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {hosts.map((h) => (
                  <tr key={h} className={lostHosts.has(h) ? "mx-bad" : undefined}>
                    <td className="mx-host" title={h}>{h}</td>
                    {types.map((t) => {
                      const list = map.get(`${h}|${t}`) ?? [];
                      const c = list.find((x) => x.state === "lost") ?? list.find((x) => x.state === "cannot_evaluate") ?? list[0];
                      if (!c) return <td key={t} aria-label={`${h} doesn't send ${t}`} />;
                      return (
                        <td key={t}>
                          <button
                            type="button"
                            className={`mx-cell ${c.state}${sel === c ? " on" : ""}`}
                            aria-label={`${h}, ${t}: ${CELL[c.state].word}${c.pattern === "event_driven" ? ", event-driven" : ""}`}
                            title={`${t}: ${CELL[c.state].word}`}
                            onClick={() => { setCol(null); setSel(c); }}
                          >
                            {CELL[c.state].icon}
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mx-legend ds-group-card">
            {(Object.keys(CELL) as Array<Cell["state"]>).map((s) => (
              <span key={s}>
                <span className={`mx-cell ${s}`}>{CELL[s].icon}</span> {CELL[s].word}
              </span>
            ))}
            <span><span className="mx-cell blank" /> Not sent by this host</span>
          </div>
        </>
      )}
      {sel && (
        <Drawer title={`${sel.host} · ${sel.type}`} sub={`Index ${sel.index}`} onClose={close}
          actions={<Link className="btn btn-sm" to={`/telemetry?customer=${id}`}>Open in Sources</Link>}>
          <p style={{ margin: 0 }}><strong>{CELL[sel.state].word}.</strong> {CELL[sel.state].means}</p>
          <dl className="inv-facts">
            <div><dt>Latest result</dt><dd>{sel.actual ?? "—"}</dd></div>
            <div><dt>Role</dt><dd>{sel.role ?? "not set"}</dd></div>
            <div><dt>Reporting pattern</dt><dd>{(sel.pattern ?? "not learned yet").replace("_", " ")}</dd></div>
          </dl>
          {sel.pattern === "event_driven" && <p className="small muted" style={{ margin: 0 }}>{TERMS.eventDriven}</p>}
        </Drawer>
      )}
      {col && (
        <Drawer title={col} sub="Log type across hosts" onClose={close}>
          <SummaryCards
            label="Hosts by state"
            items={(["lost", "cannot_evaluate", "reporting"] as const).map((k) => ({ key: k, label: CELL[k].word, count: column.filter((c) => c.state === k).length, tone: k === "lost" ? "bad" : k === "cannot_evaluate" ? "unk" : undefined }))}
          />
          <ul className="inv-list">
            {column.filter((c) => PROBLEM.has(c.state)).map((c) => <li key={c.host}>{c.host}: {CELL[c.state].word}</li>)}
          </ul>
        </Drawer>
      )}
    </>
  );
}

interface Episode {
  id: string;
  subject: string;
  kind: string;
  state: "failed" | "unknown";
  worst: string;
  from: string;
  to: string | null;
  minutes: number;
}
interface History {
  hours: number;
  minutes: number;
  buckets: string[];
  total: number;
  rows: Array<{ id: string; kind: string; subject: string; pattern: string | null; cells: Record<string, string>; bad: number }>;
  episodes: Episode[];
}

const HISTORY_WORD: Record<string, string> = { healthy: "Reporting", degraded: "Late or partial", broken: "Not reporting", unknown: "Couldn't evaluate" };
const nameOf = (kind: string, subject: string) => {
  const v = subject.slice(subject.indexOf("/") + 1);
  return kind === "telemetry_logtype" ? v.replace("|", " · ") : v;
};
const clock = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const hm = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
const sameDay = (a: string, b: string) => new Date(a).toDateString() === new Date(b).toDateString();
const dur = (m: number) => (m < 60 ? `${m} minutes` : `${Math.floor(m / 60)} h ${m % 60} min`);

// One sentence per interruption: what stopped, when, and for how long.
function story(e: Episode) {
  const what = nameOf(e.kind, e.subject);
  const end = e.to ? (sameDay(e.from, e.to) ? hm(e.to) : clock(e.to)) : null;
  if (e.state === "unknown")
    return end
      ? `OpsX couldn't evaluate ${what} from ${clock(e.from)} to ${end}, for ${dur(e.minutes)}.`
      : `OpsX can't evaluate ${what} since ${clock(e.from)} (${dur(e.minutes)} so far).`;
  const verb = e.worst === "broken" ? "stopped reporting" : "was late or partly missing";
  return end
    ? `${what} ${verb} at ${clock(e.from)} and recovered at ${end}. The gap lasted ${dur(e.minutes)}.`
    : `${what} ${verb} at ${clock(e.from)} and hasn't recovered (${dur(e.minutes)} so far).`;
}

export function ReportingHistory() {
  const [id, set] = useCustomer();
  const { hours } = useScope();
  const { data, error } = useLoad(
    () => (id ? api.get<History>(`/telemetry/history?customerId=${id}&hours=${hours}`) : Promise.resolve(null)),
    [id, hours],
  );
  const [all, setAll] = useState(false);
  const rows = (data?.rows ?? []).filter((r) => all || r.bad > 0);
  const span = hours === 168 ? "7 days" : `${hours} hours`;
  const failed = data?.episodes.filter((e) => e.state === "failed") ?? [];
  const unknown = data?.episodes.filter((e) => e.state === "unknown") ?? [];
  const ticks = data ? [0, 0.25, 0.5, 0.75, 1].map((f) => data.buckets[Math.min(data.buckets.length - 1, Math.round(f * (data.buckets.length - 1)))]!) : [];
  return (
    <>
      <Topbar crumbs={["Telemetry", "History"]} tabs={TELEMETRY_TABS} />
      <Heading
        title={data ? (failed.length ? `${failed.length} reporting interruption${failed.length > 1 ? "s" : ""} in the last ${span}` : `No reporting interruption in the last ${span}`) : "Reporting history"}
        sub="When approved hosts and log types stopped, how long for, and when OpsX couldn't tell."
        actions={id ? <CustomerSelect id={id} onChange={set} /> : undefined}
      />
      <ErrorNote error={error} />
      {!id && <NeedCustomer onPick={set} />}
      {id && !data && !error && <Skeleton rows={6} />}
      {data && data.total === 0 && (
        <EmptyState title="No approved host or log type checks yet" action={<Link className="btn btn-sm" to="/connections/baselines">Review what discovery found</Link>} />
      )}
      {data && data.total > 0 && (
        <>
          <Block title="What happened" note="From each check's own results, not the squares below">
            {data.episodes.length === 0 ? (
              <p className="small muted" style={{ margin: 0 }}>Every approved source reported throughout this period.</p>
            ) : (
              <ol className="ds-story ds-group-card">
                {[...failed, ...unknown].slice(0, 12).map((e) => (
                  <li key={`${e.id}${e.from}`}>
                    <span className={`cx-${e.state === "failed" ? (e.worst === "broken" ? "bad" : "warn") : "unk"}`} aria-hidden="true">●</span>
                    <span>{story(e)}</span>
                    <small>{dur(e.minutes)}</small>
                  </li>
                ))}
              </ol>
            )}
          </Block>
          <Block
            title="Timeline"
            note={`Each square is ${data.minutes >= 60 ? `${data.minutes / 60} hour${data.minutes > 60 ? "s" : ""}` : `${data.minutes} minutes`} and shows the worst result in it`}
            actions={
              <label className="ds-check">
                <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />
                Show all {data.total} sources
              </label>
            }
          >
            {rows.length === 0 ? (
              <p className="small muted" style={{ margin: 0 }}>No source had a problem. Tick "Show all" to see every source.</p>
            ) : (
              <div className="hm ds-group-card">
                {rows.map((r) => (
                  <div key={r.id} className="hm-row">
                    <span className="hm-label" title={r.subject}>
                      {nameOf(r.kind, r.subject)}
                      {r.pattern === "event_driven" ? <span className="muted"> · <Term means={TERMS.eventDriven}>event-driven</Term></span> : null}
                    </span>
                    <div className="hm-cells" style={{ gridTemplateColumns: `repeat(${data.buckets.length}, minmax(0, 1fr))` }} role="img"
                      aria-label={`${nameOf(r.kind, r.subject)}: ${data.buckets.filter((b) => r.cells[b] && r.cells[b] !== "healthy").length} periods with a problem or no evaluation`}>
                      {data.buckets.map((b) => (
                        <span key={b} className={`hm-cell ${r.cells[b] ?? ""}`} title={`${clock(b)}: ${HISTORY_WORD[r.cells[b] ?? ""] ?? "No check ran"}`} />
                      ))}
                    </div>
                  </div>
                ))}
                <div className="hm-row">
                  <span />
                  <div className="hm-axis">{ticks.map((t, i) => <span key={i}>{clock(t)}</span>)}</div>
                </div>
              </div>
            )}
          </Block>
          <div className="mx-legend ds-group-card">
            {[["healthy", "Reporting"], ["degraded", "Late or partial"], ["broken", "Not reporting"], ["unknown", "Couldn't evaluate (integration or evidence problem)"], ["", "No check ran (OpsX wasn't checking yet, or the worker was stopped)"]].map(([c, w]) => (
              <span key={w}><span className={`hm-cell ${c}`} style={{ display: "inline-block", width: 14, height: 12 }} /> {w}</span>
            ))}
          </div>
        </>
      )}
    </>
  );
}

interface BlindItem {
  id: string;
  customerId: string;
  customer: string;
  kind: string;
  subject: string;
  evidence: string | null;
  evaluatedAt: string | null;
  explanation: string | null;
}
interface Blind {
  noCheck: BlindItem[];
  cannotEvaluate: BlindItem[];
  waiting: BlindItem[];
  metrics: Array<{ connectionId: string; connection: string; customer: string | null; what: string; why: string }>;
  recorded: Array<{ id: string; name: string; kind: string; customer_id: string | null; customer: string | null }>;
  workerGaps: Array<{ from: string; to: string; minutes: number }>;
  integrationFailed: Array<{ customer: string; at: string; items: number }>;
}

const FIX_EVIDENCE: Record<string, string> = {
  integration_failed: "Run the Connection Doctor for this customer's Splunk.",
  stale: "Check the OpsX worker in Platform health. Results stopped arriving.",
  empty: "Splunk answered with nothing. Check the index and the OpsX role's access to it.",
  never_observed: "Discovery never saw it. Check that it still exists, or remove the expectation.",
};

function Category({ title, count, why, fix, to, children }: { title: string; count: number; why: string; fix: string; to?: string; children?: React.ReactNode }) {
  return (
    <section className="ds-cat">
      <h3>
        <span>{title}</span>
        <span className={count ? "cx-warn" : "muted"}>{count}</span>
      </h3>
      <p className="small muted" style={{ margin: 0 }}>{why}</p>
      {count > 0 && (
        <p className="ds-fix" style={{ margin: 0 }}>
          <b>To restore visibility:</b> {fix} {to && <Link to={to}>Open</Link>}
        </p>
      )}
      {count > 0 && children}
    </section>
  );
}

const firstItems = (items: BlindItem[], n = 6) => (
  <ul className="inv-list">
    {items.slice(0, n).map((i) => (
      <li key={i.id}>
        {i.subject} <span className="muted">· {i.customer}{i.evidence ? ` · ${i.evidence.replace("_", " ")}` : ""}{i.evaluatedAt ? ` · last check ${since(i.evaluatedAt)} ago` : ""}</span>
      </li>
    ))}
    {items.length > n && <li className="muted">{items.length - n} more</li>}
  </ul>
);

export function BlindSpots() {
  const { scope } = useScope();
  const { data, error } = useLoad(() => api.get<Blind>(`/console/blindspots${scope ? `?customerId=${scope}` : ""}`), [scope]);
  const total = data ? data.noCheck.length + data.cannotEvaluate.length + data.metrics.length + data.workerGaps.length : 0;
  const reasons = data ? [...new Set(data.cannotEvaluate.map((i) => i.evidence ?? "stale"))] : [];
  return (
    <>
      <Topbar crumbs={["Telemetry", "Blind Spots"]} tabs={TELEMETRY_TABS} />
      <Heading
        title={data ? (total ? `${total} thing${total > 1 ? "s" : ""} OpsX can't verify right now` : "OpsX can verify everything it expects") : "Blind spots"}
        sub="A blind spot is something important OpsX can't verify right now. A source that OpsX saw stop isn't a blind spot: OpsX detected it, and it is in Issues."
      />
      <ErrorNote error={error} />
      {!data && !error && <Skeleton rows={6} />}
      {data && (
        <>
          <div className="cx-grid2" style={{ alignItems: "start" }}>
            <Category title="Approved, but nothing is checking it" count={data.noCheck.length}
              why="Someone expects it, but no check result exists yet." fix="Wait one check cycle, then look at the item in Technical Baselines." to="/connections/baselines">
              {firstItems(data.noCheck)}
            </Category>
            <Category title="Checks without current evidence" count={data.cannotEvaluate.length}
              why="The check runs, but its evidence is missing, old or failed, so the result is Unknown." fix={reasons.map((r) => FIX_EVIDENCE[r] ?? "").filter(Boolean).join(" ") || FIX_EVIDENCE.stale!} to="/connections/manage">
              {firstItems(data.cannotEvaluate)}
            </Category>
            <Category title="Measurements Splunk doesn't give OpsX" count={data.metrics.length}
              why="A permission, a failed read, or a feature this Splunk doesn't expose." fix="Give the OpsX role in Splunk the capability named below, then run the Connection Doctor." to="/connections/manage">
              <ul className="inv-list">{data.metrics.map((m, i) => <li key={i}><strong>{m.what}</strong> on {m.connection}: <span className="muted">{m.why}</span></li>)}</ul>
            </Category>
            <Category title="Periods OpsX wasn't checking" count={data.workerGaps.length + data.integrationFailed.length}
              why="Last 7 days. Whatever happened in these periods isn't in OpsX's evidence." fix="Check the OpsX worker and connections in Platform health." to="/admin/platform">
              <ul className="inv-list">
                {data.workerGaps.slice(0, 6).map((g) => <li key={g.from}>Worker stopped {clock(g.from)} to {clock(g.to)} <span className="muted">· {g.minutes} min</span></li>)}
                {data.integrationFailed.slice(0, 6).map((f) => <li key={f.customer + f.at}>Couldn't read {f.customer}'s Splunk around {clock(f.at)} <span className="muted">· {f.items} checks</span></li>)}
              </ul>
            </Category>
          </div>
          <Block title="Known, but not monitored" note="Not counted as blind spots: these were never meant to be checked by OpsX yet">
            <div className="cx-grid2" style={{ alignItems: "start" }}>
              <Category title="Waiting for a decision" count={data.waiting.length} why="Discovery proposed them. They're checked once someone approves them." fix="Approve or ignore them." to="/connections/baselines">
                {firstItems(data.waiting)}
              </Category>
              <Category title="Recorded components" count={data.recorded.length} why={TERMS.configured} fix="No integration exists for these yet. They're shown for context on the topology." to="/topology/architecture">
                <ul className="inv-list">{data.recorded.slice(0, 6).map((r) => <li key={r.id}>{r.name} <span className="muted">· {r.kind.replace("_", " ")} · {r.customer ?? "shared"}</span></li>)}</ul>
              </Category>
            </div>
          </Block>
        </>
      )}
    </>
  );
}

