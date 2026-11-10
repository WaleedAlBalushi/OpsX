import { useCallback, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { useScope } from "../scope";
import { useLoad } from "../ui";
import { TimeChart } from "./TimeChart";
import { DataTable, Drawer, type Column } from "./ds";
import { Pill, since } from "./ui";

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
// A source as an engineer thinks of it: a host, an index or a sourcetype of one customer. A host owns its host check,
// its expected log types and its forwarder check; one expectation is never the identity of a source.
export type SourceType = "host" | "index" | "sourcetype";
export function sourceOf(r: {
  kind: string;
  subject: string;
}): { type: SourceType; name: string } | null {
  const p = parse(r.kind, r.subject);
  if (r.kind === "telemetry_host" || r.kind === "telemetry_logtype")
    return { type: "host", name: p.host };
  if (r.kind === "telemetry_forwarder")
    return { type: "host", name: r.subject };
  if (r.kind === "telemetry_sourcetype")
    return { type: "sourcetype", name: p.type };
  if (
    ["telemetry_index", "telemetry_volume", "telemetry_quality"].includes(
      r.kind,
    )
  )
    return { type: "index", name: p.index };
  return null;
}
export const sourcePath = (
  customerId: string,
  type: SourceType,
  name: string,
) => `/telemetry/source/${customerId}/${type}/${encodeURIComponent(name)}`;

export interface SourceGroup {
  key: string;
  customerId: string;
  customerName: string;
  type: SourceType;
  name: string;
  indexes: string[];
  members: SourceRow[];
  state: string;
  logTypes: { expected: number; reporting: number; missing: number };
  main: SourceRow | null;
  issueId: string | null;
}
export function groupSources(rows: SourceRow[]): SourceGroup[] {
  const by = new Map<string, SourceGroup>();
  for (const r of rows) {
    const s = sourceOf(r);
    if (!s || !s.name) continue;
    const key = `${r.customer_id}|${s.type}|${s.name}`;
    const g =
      by.get(key) ??
      ({
        key,
        customerId: r.customer_id,
        customerName: r.customer_name,
        type: s.type,
        name: s.name,
        indexes: [],
        members: [],
        state: "healthy",
        logTypes: { expected: 0, reporting: 0, missing: 0 },
        main: null,
        issueId: null,
      } as SourceGroup);
    g.members.push(r);
    const idx = parse(r.kind, r.subject).index;
    if (r.kind !== "telemetry_forwarder" && idx && !g.indexes.includes(idx))
      g.indexes.push(idx);
    if (r.kind === `telemetry_${s.type}` && !g.main) g.main = r;
    if (r.kind === "telemetry_logtype") {
      g.logTypes.expected++;
      const st = stateOf(r);
      if (st === "healthy") g.logTypes.reporting++;
      else if (st === "broken" || st === "degraded") g.logTypes.missing++;
    }
    if (!g.issueId && r.issue_id) g.issueId = r.issue_id;
    by.set(key, g);
  }
  for (const g of by.values()) {
    const states = g.members.map(stateOf);
    g.state = ORDER.find((o) => states.includes(o)) ?? "unknown";
  }
  return [...by.values()].sort(
    (a, b) =>
      ORDER.indexOf(a.state) - ORDER.indexOf(b.state) ||
      a.name.localeCompare(b.name),
  );
}

const stateOf = (r: SourceRow) =>
  !r.condition || r.stale ? "unknown" : r.condition;
const ORDER = ["broken", "degraded", "unknown", "healthy"];

function SourcePanel({
  row,
  rows,
  learned,
  onClose,
  onEdit,
}: {
  row: SourceRow;
  rows: SourceRow[];
  learned: LearnedType[];
  onClose: () => void;
  onEdit?: (id: string) => void;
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
    <Drawer
      title={p.host || p.type || p.index}
      sub={`${TYPE[row.kind]} · ${row.customer_name}`}
      onClose={onClose}
      actions={
        <>
          {row.issue_id && (
            <Link
              className="btn btn-primary btn-sm"
              to={`/issues/${row.issue_id}`}
            >
              Open the issue
            </Link>
          )}
          {onEdit && (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => onEdit(row.id)}
            >
              Change limit
            </button>
          )}
          {sourceOf(row) && (
            <Link
              className="btn btn-sm"
              to={sourcePath(
                row.customer_id,
                sourceOf(row)!.type,
                sourceOf(row)!.name,
              )}
            >
              View source details →
            </Link>
          )}
        </>
      }
    >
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
          <span>Expected interval</span>
          <b>
            {row.value} {row.unit ?? "min"}
          </b>
        </div>
        <div className="cx-fact">
          <span>Index</span>
          <b>{p.index}</b>
        </div>
      </div>
      <h3 className="small">Events received · last 24 h at most</h3>
      {data?.error ? (
        <p className="small muted">Couldn't read Splunk: {data.error}</p>
      ) : (
        <TimeChart
          label={`Events received from ${row.subject}`}
          unit="events"
          height={170}
          W={480}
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
                      <td className="small">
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
    </Drawer>
  );
}

const WORD: Record<string, string> = {
  broken: "Not reporting",
  degraded: "Late",
  unknown: "Cannot evaluate",
  healthy: "Reporting",
};

// What an engineer asks first: is it reporting, has it stopped, is a log type missing, or can't OpsX tell.
export const CATEGORY = {
  reporting: "Reporting correctly",
  not_reporting: "Not reporting",
  missing: "Missing expected log types",
  unknown: "Cannot evaluate",
} as const;
export type Category = keyof typeof CATEGORY;
export const categoryOf = (r: SourceRow): Category => {
  const st = stateOf(r);
  if (st === "unknown") return "unknown";
  if (st === "healthy") return "reporting";
  return r.kind === "telemetry_logtype" || r.kind === "telemetry_sourcetype"
    ? "missing"
    : "not_reporting";
};
const rank = (r: SourceRow) => ORDER.indexOf(stateOf(r));

export function SourceTable({
  rows,
  onEdit,
  category,
  onCategory,
}: {
  rows: SourceRow[];
  onEdit?: (id: string) => void;
  category?: string;
  onCategory?: (c: string) => void;
}) {
  const learned = useLoad(() => api.get<LearnedType[]>("/telemetry/log-types"));
  const [sel, setSel] = useState<string | null>(null);
  const close = useCallback(() => setSel(null), []);
  const list = useMemo(
    () =>
      rows
        .filter((r) => TYPE[r.kind])
        .sort(
          (a, b) => rank(a) - rank(b) || a.subject.localeCompare(b.subject),
        ),
    [rows],
  );
  const columns: Array<Column<SourceRow>> = [
    {
      key: "resource",
      head: "Source",
      sort: (r) => r.subject,
      cell: (r) => {
        const p = parse(r.kind, r.subject);
        return (
          <>
            {p.host || p.type || p.index}
            {p.host && p.type && <span className="muted"> · {p.type}</span>}
          </>
        );
      },
    },
    {
      key: "state",
      head: "Condition",
      sort: rank,
      cell: (r) => <Pill state={stateOf(r)} label={WORD[stateOf(r)]} />,
    },
    {
      key: "result",
      head: "Last result",
      hideable: true,
      cell: (r) => <span className="small">{r.actual ?? "—"}</span>,
    },
    {
      key: "type",
      head: "Type",
      hideable: true,
      sort: (r) => TYPE[r.kind]!,
      cell: (r) => <span className="small muted">{TYPE[r.kind]}</span>,
    },
    {
      key: "index",
      head: "Index",
      hideable: true,
      sort: (r) => parse(r.kind, r.subject).index,
      cell: (r) => (
        <span className="small muted">{parse(r.kind, r.subject).index}</span>
      ),
    },
    {
      key: "customer",
      head: "Customer",
      hideable: true,
      hidden: true,
      sort: (r) => r.customer_name,
      cell: (r) => <span className="small muted">{r.customer_name}</span>,
    },
  ];
  const selected = list.find((r) => r.id === sel);
  return (
    <>
      <DataTable
        rows={list}
        columns={columns}
        rowKey={(r) => r.id}
        rowLabel={(r) => `${r.subject}, ${WORD[stateOf(r)]}`}
        onRow={(r) => setSel(r.id)}
        selected={sel}
        search={(r) => `${r.subject} ${r.customer_name}`}
        searchLabel="Search host, index or log type"
        quick={{
          label: "Condition",
          get: categoryOf,
          options: (Object.keys(CATEGORY) as Category[]).map((value) => ({
            value,
            label: CATEGORY[value],
          })),
          value: category,
          onChange: onCategory,
        }}
        filters={[
          { key: "type", label: "Type", get: (r) => TYPE[r.kind]! },
          {
            key: "index",
            label: "Index",
            get: (r) => parse(r.kind, r.subject).index,
          },
          { key: "customer", label: "Customer", get: (r) => r.customer_name },
        ]}
        groupBy={{ label: "index", get: (r) => parse(r.kind, r.subject).index }}
        pageSize={20}
        id="telemetry-sources"
        rowActions={(r) => {
          const src = sourceOf(r);
          return [
            { label: "Show evidence here", onSelect: () => setSel(r.id) },
            ...(src?.name
              ? [
                  {
                    label: "Open the source page",
                    to: sourcePath(r.customer_id, src.type, src.name),
                  },
                ]
              : []),
            {
              label: "Reporting history",
              to: `/telemetry/history?customer=${r.customer_id}`,
            },
            ...(onEdit
              ? [
                  {
                    label: "Change reporting level",
                    onSelect: () => onEdit(r.id),
                  },
                ]
              : []),
          ];
        }}
      />
      {selected && (
        <SourcePanel
          row={selected}
          rows={list}
          learned={learned.data ?? []}
          onClose={close}
          onEdit={onEdit}
        />
      )}
    </>
  );
}
