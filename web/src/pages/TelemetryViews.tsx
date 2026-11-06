import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { Topbar } from "../kit";
import { useScope } from "../scope";
import { ErrorNote, Loading, useLoad } from "../ui";
import { Heading, Metric, Panel, since } from "../console/ui";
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

const CELL: Record<Cell["state"], { icon: string; word: string }> = {
  reporting: { icon: "✓", word: "Reporting" },
  lost: { icon: "✕", word: "Not reporting" },
  cannot_evaluate: { icon: "?", word: "Cannot evaluate" },
  no_check: { icon: "–", word: "Approved, no check result" },
  waiting_approval: { icon: "•", word: "Waiting for approval" },
  seen: { icon: "·", word: "Seen, not expected yet" },
};

export function SourceMatrix() {
  const [id, set] = useCustomer();
  const { data, error } = useLoad(
    () => (id ? api.get<Matrix>(`/telemetry/matrix?customerId=${id}`) : Promise.resolve(null)),
    [id],
  );
  const [sel, setSel] = useState<Cell | null>(null);
  const [role, setRole] = useState("");
  const [term, setTerm] = useState("");
  const map = useMemo(() => {
    const m = new Map<string, Cell[]>();
    for (const c of data?.cells ?? []) {
      const k = `${c.host}|${c.type}`;
      m.set(k, [...(m.get(k) ?? []), c]);
    }
    return m;
  }, [data]);
  const cells = data?.cells ?? [];
  const fits = (c: Cell) => !role || c.role === role;
  const hosts = (data?.hosts ?? []).filter(
    (h) => h.toLowerCase().includes(term.trim().toLowerCase()) && cells.some((c) => c.host === h && fits(c)),
  );
  const types = (data?.types ?? []).filter((t) => cells.some((c) => c.type === t && fits(c)));
  const lostHosts = new Set(cells.filter((c) => c.state === "lost").map((c) => c.host));
  const count = (s: Cell["state"]) => cells.filter((c) => c.state === s).length;
  const eventDriven = (c: Cell) => c.pattern === "event_driven";
  return (
    <>
      <Topbar crumbs={["Telemetry", "Matrix"]} tabs={TELEMETRY_TABS} />
      <Heading
        title="Host and log type matrix"
        sub="Which hosts send which log types, and which host lost a required one. Hosts with problems come first."
        actions={id ? <CustomerSelect id={id} onChange={set} /> : undefined}
      />
      <ErrorNote error={error} />
      {!id && <NeedCustomer onPick={set} />}
      {id && !data && !error && <Loading />}
      {data && data.cells.length === 0 && (
        <Panel>
          <p className="muted small">
            No log types learned yet. They appear after discovery has run on this customer's Splunk.
          </p>
        </Panel>
      )}
      {data && data.cells.length > 0 && (
        <>
          <div className="cx-metrics">
            <Metric label="Hosts losing a log type" value={lostHosts.size} state={lostHosts.size ? "broken" : "healthy"} />
            <Metric label="Reporting" value={count("reporting")} note="host and log type pairs" />
            <Metric label="Cannot evaluate" value={count("cannot_evaluate")} state={count("cannot_evaluate") ? "degraded" : undefined} />
            <Metric label="Not checked yet" value={count("no_check") + count("waiting_approval") + count("seen")} note="approve them to start checking" />
          </div>
          <Panel
            title={`${hosts.length} hosts · ${types.length} log types`}
            sub={
              data.totalHosts > data.hosts.length || data.totalTypes > data.types.length
                ? `Showing the ${data.hosts.length} of ${data.totalHosts} hosts and ${data.types.length} of ${data.totalTypes} log types that need attention first`
                : "An empty square means this host doesn't send this log type"
            }
            actions={
              <div className="tp-toolbar">
                <input type="search" aria-label="Search hosts" placeholder="Search hosts" value={term} onChange={(e) => setTerm(e.target.value)} />
                <select aria-label="Log role" value={role} onChange={(e) => setRole(e.target.value)}>
                  <option value="">All roles</option>
                  <option value="security">Security</option>
                  <option value="health">Health</option>
                </select>
              </div>
            }
            flush
          >
            <div className="mx-wrap">
              <table className="mx">
                <thead>
                  <tr>
                    <th className="mx-host">Host</th>
                    {types.map((t) => (
                      <th key={t} title={t}>
                        <span>{t}</span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {hosts.map((h) => (
                    <tr key={h}>
                      <td className="mx-host" title={h}>
                        {h}
                      </td>
                      {types.map((t) => {
                        const list = (map.get(`${h}|${t}`) ?? []).filter(fits);
                        const c = list.find((x) => x.state === "lost") ?? list[0];
                        if (!c) return <td key={t} />;
                        return (
                          <td key={t}>
                            <button
                              type="button"
                              className={`mx-cell ${c.state}${sel === c ? " on" : ""}`}
                              aria-label={`${h}, ${t}: ${CELL[c.state].word}${eventDriven(c) ? ", event-driven" : ""}`}
                              title={`${t}: ${CELL[c.state].word}`}
                              onClick={() => setSel(sel === c ? null : c)}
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
            <div className="mx-legend">
              {(Object.keys(CELL) as Array<Cell["state"]>).map((s) => (
                <span key={s}>
                  <span className={`mx-cell ${s}`}>{CELL[s].icon}</span> {CELL[s].word}
                </span>
              ))}
            </div>
          </Panel>
          {sel && (
            <Panel title={`${sel.host} · ${sel.type}`} sub={`Index ${sel.index}`}>
              <p className="small" style={{ margin: 0 }}>
                <strong>{CELL[sel.state].word}.</strong> {sel.actual ?? ""}
              </p>
              <p className="muted small" style={{ margin: 0 }}>
                Role: {sel.role ?? "not set"} · Pattern: {(sel.pattern ?? "not learned").replace("_", " ")}
              </p>
              {eventDriven(sel) && (
                <p className="muted small" style={{ margin: 0 }}>
                  Event-driven: this log type only appears when something happens, so silence alone isn't a failure.
                </p>
              )}
              <Link className="small" to={`/topology/relationships?customer=${id}`}>
                See its relationships →
              </Link>
            </Panel>
          )}
        </>
      )}
    </>
  );
}

interface History {
  hours: number;
  minutes: number;
  buckets: string[];
  total: number;
  rows: Array<{
    id: string;
    kind: string;
    subject: string;
    pattern: string | null;
    cells: Record<string, string>;
    bad: number;
  }>;
}

const HISTORY_WORD: Record<string, string> = {
  healthy: "Reporting",
  degraded: "Late or partial",
  broken: "Silent",
  unknown: "Unverifiable",
};
const rowName = (r: History["rows"][number]) => {
  const v = r.subject.slice(r.subject.indexOf("/") + 1);
  return r.kind === "telemetry_logtype" ? v.replace("|", " · ") : v;
};
const clock = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export function ReportingHistory() {
  const [id, set] = useCustomer();
  const { hours } = useScope();
  const { data, error } = useLoad(
    () => (id ? api.get<History>(`/telemetry/history?customerId=${id}&hours=${hours}`) : Promise.resolve(null)),
    [id, hours],
  );
  const [onlyBad, setOnlyBad] = useState(false);
  const rows = (data?.rows ?? []).filter((r) => !onlyBad || r.bad > 0);
  const span = hours === 168 ? "7 days" : `${hours} hours`;
  return (
    <>
      <Topbar crumbs={["Telemetry", "History"]} tabs={TELEMETRY_TABS} />
      <Heading
        title="Reporting history"
        sub={`When each approved source was reporting, late, silent or unverifiable, last ${span}. An event-driven source is judged by its own check, so quiet stays Reporting.`}
        actions={id ? <CustomerSelect id={id} onChange={set} /> : undefined}
      />
      <ErrorNote error={error} />
      {!id && <NeedCustomer onPick={set} />}
      {id && !data && !error && <Loading />}
      {data && data.total === 0 && (
        <Panel>
          <p className="muted small">
            No approved host or log type checks yet.{" "}
            <Link to="/connections/baselines">Approve them in Technical Baselines</Link>.
          </p>
        </Panel>
      )}
      {data && data.total > 0 && (
        <Panel
          title={`${rows.length} of ${data.total} sources`}
          sub={`Each square is ${data.minutes >= 60 ? `${data.minutes / 60} h` : `${data.minutes} min`}, showing the worst result in it. A hatched square means no check ran.`}
          actions={
            <label className="small row" style={{ gap: 6 }}>
              <input type="checkbox" checked={onlyBad} onChange={(e) => setOnlyBad(e.target.checked)} />
              Only sources with a problem
            </label>
          }
          flush
        >
          <div className="hm">
            {rows.map((r) => (
              <div key={r.id} className="hm-row">
                <span className="hm-label" title={r.subject}>
                  {rowName(r)}
                  {r.pattern === "event_driven" ? <span className="muted"> · event-driven</span> : null}
                </span>
                <div
                  className="hm-cells"
                  style={{ gridTemplateColumns: `repeat(${data.buckets.length}, minmax(0, 1fr))` }}
                  role="img"
                  aria-label={`${rowName(r)}: ${data.buckets.filter((b) => r.cells[b] && r.cells[b] !== "healthy").length} periods with a problem or unverifiable`}
                >
                  {data.buckets.map((b) => (
                    <span
                      key={b}
                      className={`hm-cell ${r.cells[b] ?? ""}`}
                      title={`${clock(b)}: ${HISTORY_WORD[r.cells[b] ?? ""] ?? "No check ran"}`}
                    />
                  ))}
                </div>
              </div>
            ))}
            <div className="hm-row">
              <span />
              <div className="hm-axis">
                <span>{clock(data.buckets[0]!)}</span>
                <span>{clock(data.buckets[data.buckets.length - 1]!)}</span>
              </div>
            </div>
          </div>
          <div className="mx-legend">
            {[
              ["healthy", "Reporting"],
              ["degraded", "Late or partial"],
              ["broken", "Silent"],
              ["unknown", "Unverifiable"],
              ["", "No check ran"],
            ].map(([c, w]) => (
              <span key={w}>
                <span className={`hm-cell ${c}`} style={{ display: "inline-block", width: 14, height: 12 }} /> {w}
              </span>
            ))}
            {data.total > data.rows.length && <span>Showing the {data.rows.length} with the most problems.</span>}
          </div>
        </Panel>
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

function ItemList({ items, none, cap = 12 }: { items: BlindItem[]; none: string; cap?: number }) {
  if (!items.length) return <p className="muted small" style={{ margin: 0 }}>{none}</p>;
  return (
    <>
      {items.slice(0, cap).map((i) => (
        <div key={i.id} className="tp-row small">
          <span style={{ overflowWrap: "anywhere" }}>{i.subject}</span>
          <span className="muted">
            {i.customer}
            {i.evidence ? ` · ${i.evidence.replace("_", " ")}` : ""}
            {i.evaluatedAt ? ` · last check ${since(i.evaluatedAt)}` : ""}
          </span>
        </div>
      ))}
      {items.length > cap && <p className="muted small" style={{ margin: 0 }}>{items.length - cap} more.</p>}
    </>
  );
}

export function BlindSpots() {
  const { scope } = useScope();
  const { data, error } = useLoad(
    () => api.get<Blind>(`/console/blindspots${scope ? `?customerId=${scope}` : ""}`),
    [scope],
  );
  const noCheck = data?.noCheck.length ?? 0;
  const cannot = data?.cannotEvaluate.length ?? 0;
  const gaps = data?.workerGaps.length ?? 0;
  return (
    <>
      <Topbar crumbs={["Telemetry", "Blind Spots"]} tabs={TELEMETRY_TABS} />
      <Heading
        title="Monitoring blind spots"
        sub="What OpsX should watch but can't see, and when it couldn't look. Nothing here means a resource is healthy or down."
      />
      <ErrorNote error={error} />
      {!data && !error && <Loading />}
      {data && (
        <>
          <div className="cx-metrics">
            <Metric label="Approved, no check result" value={noCheck} state={noCheck ? "degraded" : undefined} />
            <Metric label="Cannot evaluate now" value={cannot} state={cannot ? "degraded" : undefined} />
            <Metric label="Waiting for a decision" value={data.waiting.length} to="/connections/baselines" />
            <Metric label="OpsX not checking, 7 days" value={gaps} note="periods of 15 min or more" state={gaps ? "degraded" : undefined} />
          </div>
          <div className="cx-grid2">
            <Panel title="Approved, no check result" sub="Expected, and nothing is checking it yet">
              <ItemList items={data.noCheck} none="Every approved item has a check result." />
            </Panel>
            <Panel title="Cannot evaluate now" sub="Evidence is missing, old or unavailable">
              <ItemList items={data.cannotEvaluate} none="Every check has fresh evidence." />
            </Panel>
            <Panel title="Metrics unavailable" sub="Evidence this Splunk doesn't give OpsX">
              {data.metrics.length ? (
                data.metrics.map((m, i) => (
                  <div key={i} className="tp-row small">
                    <strong>{m.what}</strong>
                    <span className="muted" style={{ overflowWrap: "anywhere" }}>
                      {m.connection} · {m.why}
                    </span>
                  </div>
                ))
              ) : (
                <p className="muted small" style={{ margin: 0 }}>All expected metrics are being read.</p>
              )}
            </Panel>
            <Panel title="Discovery waiting for a decision" sub="Seen by discovery, not approved or ignored">
              <ItemList items={data.waiting} none="Nothing waiting." />
            </Panel>
            <Panel title="Recorded, not monitored" sub="Components people recorded. No integration watches them">
              {data.recorded.length ? (
                data.recorded.slice(0, 12).map((r) => (
                  <div key={r.id} className="tp-row small">
                    <span>{r.name}</span>
                    <span className="muted">
                      {r.kind.replace("_", " ")} · {r.customer ?? "shared"}
                    </span>
                  </div>
                ))
              ) : (
                <p className="muted small" style={{ margin: 0 }}>Nothing recorded.</p>
              )}
            </Panel>
            <Panel title="Periods OpsX could not evaluate" sub="Last 7 days. Whatever happened then isn't in OpsX's evidence">
              {!gaps && !data.integrationFailed.length && (
                <p className="muted small" style={{ margin: 0 }}>No gaps found in the last 7 days.</p>
              )}
              {data.workerGaps.slice(0, 8).map((g) => (
                <div key={g.from} className="tp-row small">
                  <strong>OpsX worker stopped</strong>
                  <span className="muted">
                    {clock(g.from)} to {clock(g.to)} · {g.minutes} min
                  </span>
                </div>
              ))}
              {data.integrationFailed.slice(0, 8).map((f) => (
                <div key={`${f.customer}${f.at}`} className="tp-row small">
                  <strong>Integration failed</strong>
                  <span className="muted">
                    {f.customer} · {clock(f.at)} · {f.items} checks
                  </span>
                </div>
              ))}
            </Panel>
          </div>
        </>
      )}
    </>
  );
}
