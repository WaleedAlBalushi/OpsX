import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { X } from "lucide-react";
import { api } from "../api";
import { useScope } from "../scope";
import { useLoad } from "../ui";
import { TimeChart } from "./TimeChart";
import { Panel, Pill, since } from "./ui";

// Telemetry · Sources: one searchable table of everything expected. Index, host and log type stay separate things,
// and a host can appear in several indexes. Selecting a row opens its evidence in a side panel.

export interface SourceRow {
  id: string;
  customer_id: string;
  customer_name: string;
  kind: string;
  subject: string;
  value: number;
  unit?: string;
  condition: string | null;
  actual: string | null;
  evaluated_at: string | null;
  stale: boolean | null;
  issue_id?: string | null;
  log_pattern?: string | null;
  log_role?: string | null;
}
interface LearnedType {
  customer_id: string;
  subject: string;
  pattern: string | null;
  role: string | null;
  last_bucket: string | null;
}
interface Detail {
  item: { expected_value: number | null; unit: string | null };
  history: Array<{
    at: string;
    condition: string;
    silent_minutes: number | null;
  }>;
  gaps: Array<{
    id: string;
    title: string;
    condition: string;
    started_at: string;
    closed_at: string | null;
  }>;
  points: Array<{ start: string; count: number }> | null;
  error?: string;
}

const TYPE: Record<string, string> = {
  telemetry_index: "Index",
  telemetry_host: "Host",
  telemetry_sourcetype: "Log type",
  telemetry_logtype: "Host + log type",
  telemetry_forwarder: "Forwarder",
};
const parse = (kind: string, subject: string) => {
  const slash = subject.indexOf("/");
  const index = slash < 0 ? subject : subject.slice(0, slash);
  const rest = slash < 0 ? "" : subject.slice(slash + 1);
  const bar = rest.indexOf("|");
  return kind === "telemetry_logtype"
    ? { index, host: rest.slice(0, bar), type: rest.slice(bar + 1) }
    : kind === "telemetry_sourcetype"
      ? { index, host: "", type: rest }
      : kind === "telemetry_index"
        ? { index, host: "", type: "" }
        : { index, host: rest, type: "" };
};
const stateOf = (r: SourceRow) =>
  !r.condition || r.stale ? "unknown" : r.condition;
const ORDER = ["broken", "degraded", "unknown", "healthy"];

function SourcePanel({
  row,
  rows,
  learned,
  onClose,
}: {
  row: SourceRow;
  rows: SourceRow[];
  learned: LearnedType[];
  onClose: () => void;
}) {
  const { hours } = useScope();
  const { data } = useLoad(
    () => api.get<Detail>(`/telemetry/source/${row.id}?hours=${hours}`),
    [row.id, hours],
  );
  const p = parse(row.kind, row.subject);
  const types = p.host
    ? learned.filter(
        (l) =>
          l.customer_id === row.customer_id &&
          l.subject.startsWith(`${p.index}/${p.host}|`),
      )
    : [];
  const watched = (subject: string) =>
    rows.find((r) => r.kind === "telemetry_logtype" && r.subject === subject);
  const missing = types.filter((t) => {
    const w = watched(t.subject);
    return w && ["broken", "degraded"].includes(stateOf(w));
  }).length;
  const alive = types.some((t) => {
    const w = watched(t.subject);
    return !w || stateOf(w) === "healthy";
  });
  return (
    <aside className="cx-drawer" aria-label={`Details of ${row.subject}`}>
      <header>
        <div>
          <span className="small muted">
            {TYPE[row.kind]} · {row.customer_name}
          </span>
          <h2>{p.host || p.type || p.index}</h2>
        </div>
        <button className="btn btn-sm" aria-label="Close" onClick={onClose}>
          <X size={15} aria-hidden="true" />
        </button>
      </header>
      {missing > 0 && alive && (
        <div className="alert alert-warn small">
          <strong>Partial security visibility.</strong> This host still sends
          other logs, but {missing} expected log type
          {missing > 1 ? "s are" : " is"} missing.
        </div>
      )}
      <div className="cx-facts">
        <div className="cx-fact">
          <span>Condition</span>
          <Pill state={stateOf(row)} />
        </div>
        <div className="cx-fact">
          <span>Measured</span>
          <b>{row.actual ?? "—"}</b>
        </div>
        <div className="cx-fact">
          <span>Approved limit</span>
          <b>
            {row.value} {row.unit ?? "min"}
          </b>
        </div>
        <div className="cx-fact">
          <span>Index</span>
          <b>{p.index}</b>
        </div>
      </div>
      {row.issue_id && (
        <Link className="btn btn-primary" to={`/issues/${row.issue_id}`}>
          Open the issue
        </Link>
      )}
      <h3 className="small">Events received · last 24 h at most</h3>
      {data?.error ? (
        <p className="small muted">Couldn't read Splunk: {data.error}</p>
      ) : (
        <TimeChart
          label={`Events received from ${row.subject}`}
          unit="events"
          height={170}
          series={[
            {
              name: "Events",
              points: (data?.points ?? []).map((x) => ({
                t: new Date(x.start).getTime(),
                v: x.count,
              })),
            },
          ]}
        />
      )}
      {types.length > 0 && (
        <>
          <h3 className="small">Log types on this host</h3>
          <div className="cx-flush">
            <table>
              <thead>
                <tr>
                  <th>Log type</th>
                  <th>Pattern</th>
                  <th>Last seen</th>
                  <th>State</th>
                </tr>
              </thead>
              <tbody>
                {types.map((t) => {
                  const w = watched(t.subject);
                  return (
                    <tr key={t.subject}>
                      <td className="mono small">
                        {t.subject.slice(t.subject.indexOf("|") + 1)}
                      </td>
                      <td className="small">
                        {(t.pattern ?? "—").replace("_", " ")}
                      </td>
                      <td className="small">{since(t.last_bucket)}</td>
                      <td>
                        {w ? (
                          <Pill state={stateOf(w)} />
                        ) : (
                          <span className="small muted">
                            {t.pattern === "event_driven"
                              ? "Silence proves nothing"
                              : "Not monitored"}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
      <h3 className="small">Reporting gaps</h3>
      {data?.gaps.length ? (
        data.gaps.map((g) => (
          <Link key={g.id} className="cx-visrow" to={`/issues/${g.id}`}>
            <span>
              {new Date(g.started_at).toLocaleString("en-GB", {
                day: "numeric",
                month: "short",
                hour: "2-digit",
                minute: "2-digit",
              })}
            </span>
            <span className="small muted">
              {g.closed_at ? "Closed" : "Open"}
            </span>
          </Link>
        ))
      ) : (
        <p className="small muted">No gap recorded.</p>
      )}
    </aside>
  );
}

export function SourceTable({
  rows,
  onEdit,
}: {
  rows: SourceRow[];
  onEdit?: (id: string) => void;
}) {
  const learned = useLoad(() => api.get<LearnedType[]>("/telemetry/log-types"));
  const [text, setText] = useState("");
  const [status, setStatus] = useState("");
  const [type, setType] = useState("");
  const [index, setIndex] = useState("");
  const [sel, setSel] = useState<string | null>(null);
  const list = useMemo(() => rows.filter((r) => TYPE[r.kind]), [rows]);
  const indexes = [...new Set(list.map((r) => parse(r.kind, r.subject).index))];
  const q = text.trim().toLowerCase();
  const shown = list
    .filter((r) => !status || stateOf(r) === status)
    .filter((r) => !type || r.kind === type)
    .filter((r) => !index || parse(r.kind, r.subject).index === index)
    .filter(
      (r) =>
        !q ||
        r.subject.toLowerCase().includes(q) ||
        r.customer_name.toLowerCase().includes(q),
    )
    .sort(
      (a, b) =>
        ORDER.indexOf(stateOf(a)) - ORDER.indexOf(stateOf(b)) ||
        a.subject.localeCompare(b.subject),
    );
  const selected = list.find((r) => r.id === sel);
  return (
    <div className={selected ? "cx-withdrawer" : undefined}>
      <Panel
        title={`Monitored sources (${shown.length} of ${list.length})`}
        sub="Problems first. Select a row to see its evidence."
        flush
      >
        <div className="cx-filters">
          <input
            aria-label="Search sources"
            placeholder="Search host, index, log type, customer…"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <select
            aria-label="Status"
            value={status}
            onChange={(e) => setStatus(e.target.value)}
          >
            <option value="">All states</option>
            <option value="broken">Broken</option>
            <option value="degraded">Degraded</option>
            <option value="unknown">Unknown</option>
            <option value="healthy">Healthy</option>
          </select>
          <select
            aria-label="Type"
            value={type}
            onChange={(e) => setType(e.target.value)}
          >
            <option value="">All types</option>
            {Object.entries(TYPE).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
          <select
            aria-label="Index"
            value={index}
            onChange={(e) => setIndex(e.target.value)}
          >
            <option value="">All indexes</option>
            {indexes.map((i) => (
              <option key={i}>{i}</option>
            ))}
          </select>
        </div>
        <table className="cx-select">
          <thead>
            <tr>
              <th>Resource</th>
              <th>Index</th>
              <th>Type</th>
              <th>Last result</th>
              <th>Allowed</th>
              <th>Condition</th>
              {onEdit && <th aria-label="Edit" />}
            </tr>
          </thead>
          <tbody>
            {shown.slice(0, 300).map((r) => {
              const p = parse(r.kind, r.subject);
              return (
                <tr
                  key={r.id}
                  className={sel === r.id ? "on" : undefined}
                  onClick={() => setSel(r.id)}
                >
                  <td>
                    <button
                      type="button"
                      className="cx-link"
                      onClick={() => setSel(r.id)}
                    >
                      {p.host || p.type || p.index}
                    </button>
                    {p.host && p.type && (
                      <span className="mono small muted"> · {p.type}</span>
                    )}
                  </td>
                  <td className="mono small">{p.index}</td>
                  <td className="small">{TYPE[r.kind]}</td>
                  <td className="small">{r.actual ?? "—"}</td>
                  <td className="mono small">
                    {r.value} {r.unit ?? "min"}
                  </td>
                  <td>
                    <Pill state={stateOf(r)} />
                  </td>
                  {onEdit && (
                    <td>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={(e) => {
                          e.stopPropagation();
                          onEdit(r.id);
                        }}
                      >
                        Edit
                      </button>
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
        {shown.length > 300 && (
          <p className="small muted" style={{ padding: 10 }}>
            Showing the first 300. Use the filters to narrow this down.
          </p>
        )}
      </Panel>
      {selected && (
        <SourcePanel
          row={selected}
          rows={list}
          learned={learned.data ?? []}
          onClose={() => setSel(null)}
        />
      )}
    </div>
  );
}
