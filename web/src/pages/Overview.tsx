import { Link } from "react-router-dom";
import { api } from "../api";
import {
  Heading,
  Metric,
  Panel,
  Pill,
  since,
  StateIcon,
  toneFor,
} from "../console/ui";
import { Visibility } from "../console/Visibility";
import { Topbar } from "../kit";
import { useScope } from "../scope";
import { ErrorNote, Loading, useLoad } from "../ui";
import { LEVEL_LABEL, type Situation } from "./Situations";

// Overview. Primary question: "What needs my attention across every customer's Splunk?"
// Owner APIs: GET /api/console/overview, /api/situations, /api/monitoring-states.

interface Cell {
  condition: string | null;
  note: string;
  to: string;
}
interface Data {
  hours: number;
  summary: {
    customers: number;
    attention: number;
    situations: number;
    splunkProblems: number;
    environments: number;
    sourcesAffected: number;
    unverifiable: number;
  };
  matrix: Array<{
    id: string;
    name: string;
    status: string;
    splunk: string | null;
    telemetry: Cell;
    siem: Cell;
    ingestion: Cell;
    infrastructure: Cell;
    active: number;
  }>;
  activity: Array<{
    key: string;
    at: string;
    kind: string;
    title: string;
    condition: string;
    customer: string | null;
    to: string;
  }>;
}

function Tile({ c }: { c: Cell }) {
  return (
    <Link
      to={c.to}
      className={`cx-tile ${c.condition ? `cx-${toneFor(c.condition)}` : "cx-none"}`}
    >
      <Pill state={c.condition} />
      <small>{c.note}</small>
    </Link>
  );
}

const KIND_WORD: Record<string, string> = {
  opened: "Opened",
  recovered: "Verified recovered",
  connection: "Connection failure",
  review: "Monitoring gap",
};
const KIND_TONE: Record<string, string> = {
  recovered: "cx-ok",
  connection: "cx-bad",
  review: "cx-info",
};
const clock = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });

export function Overview() {
  const { scope, customer, hours, tick } = useScope();
  const { data, error } = useLoad(
    () =>
      api.get<Data>(
        `/console/overview?hours=${hours}${scope ? `&customerId=${scope}` : ""}`,
      ),
    [scope, hours, tick],
  );
  const sit = useLoad(
    () => api.get<{ situations: Situation[] }>("/situations"),
    [tick],
  );
  const situations = (sit.data?.situations ?? [])
    .filter((s) => !scope || s.customer_id === scope || !s.customer_id)
    .sort(
      (a, b) =>
        Number(b.condition === "broken") - Number(a.condition === "broken") ||
        new Date(a.opened_at).getTime() - new Date(b.opened_at).getTime(),
    );
  const s = data?.summary;
  return (
    <>
      <Topbar crumbs={["Overview"]} />
      <ErrorNote error={error ?? sit.error} />
      {!data && !error && <Loading />}
      {data && s && (
        <>
          <Heading
            state={
              <Pill
                state={
                  s.environments === 0
                    ? null
                    : s.situations === 0 && s.unverifiable === 0
                      ? "healthy"
                      : situations.some((x) => x.condition === "broken")
                        ? "broken"
                        : s.situations
                          ? "degraded"
                          : "unknown"
                }
                label={
                  s.environments === 0
                    ? "Nothing connected"
                    : s.situations === 0 && s.unverifiable === 0
                      ? "All checks healthy"
                      : undefined
                }
              />
            }
            title={
              s.environments === 0
                ? "Connect a customer's Splunk to begin"
                : s.situations
                  ? `${s.situations} problem${s.situations > 1 ? "s" : ""} need${s.situations > 1 ? "" : "s"} you`
                  : s.unverifiable
                    ? `Nothing failing, ${s.unverifiable} check${s.unverifiable > 1 ? "s" : ""} can't be verified`
                    : "Nothing needs you now"
            }
            sub={`${customer ? customer.name : `${s.customers} customer${s.customers === 1 ? "" : "s"}`} · ${s.environments} Splunk environment${s.environments === 1 ? "" : "s"}. Healthy checks prove what is checked, not complete coverage.`}
            actions={
              s.environments === 0 ? (
                <Link className="btn btn-primary" to="/connections">
                  Start setup
                </Link>
              ) : (
                <>
                  <Link className="btn btn-sm" to="/issues/changed">
                    What changed?
                  </Link>
                  <Link className="btn btn-sm" to="/telemetry/blindspots">
                    Blind spots
                  </Link>
                  <Link className="btn btn-sm" to="/ingestion/capacity">
                    Capacity warnings
                  </Link>
                </>
              )
            }
          />
          <div className="cx-metrics">
            <Metric
              label="Customers needing attention"
              value={`${s.attention} of ${s.customers}`}
              state={s.attention ? "degraded" : "healthy"}
              to="/customers"
            />
            <Metric
              label="Active situations"
              value={s.situations}
              state={s.situations ? "broken" : "healthy"}
              to="/issues"
            />
            <Metric
              label="Splunk environments with problems"
              value={`${s.splunkProblems} of ${s.environments}`}
              state={s.splunkProblems ? "degraded" : "healthy"}
              to="/splunk"
            />
            <Metric
              label="Sources losing visibility"
              value={s.sourcesAffected}
              state={s.sourcesAffected ? "broken" : "healthy"}
              to="/telemetry"
            />
            <Metric
              label="Can't be verified now"
              value={s.unverifiable}
              state={s.unverifiable ? "unknown" : "healthy"}
              to="/telemetry/coverage"
            />
          </div>
          <Panel
            title="Customer assurance matrix"
            sub="Every state comes from the latest checks. Select one to open its evidence."
            flush
          >
            {data.matrix.length === 0 ? (
              <p className="small muted" style={{ padding: 14 }}>
                No customers yet. <Link to="/customers">Add one</Link>.
              </p>
            ) : (
              <table className="cx-matrix">
                <thead>
                  <tr>
                    <th>Customer</th>
                    <th>Telemetry</th>
                    <th>SIEM health</th>
                    <th>Ingestion</th>
                    <th>Infrastructure</th>
                    <th>Active</th>
                  </tr>
                </thead>
                <tbody>
                  {data.matrix.map((m) => (
                    <tr key={m.id}>
                      <td className="who">
                        <Link to={`/customers/${m.id}`}>{m.name}</Link>
                        <small>{m.splunk ?? "No Splunk connected"}</small>
                      </td>
                      <td>
                        <Tile c={m.telemetry} />
                      </td>
                      <td>
                        <Tile c={m.siem} />
                      </td>
                      <td>
                        <Tile c={m.ingestion} />
                      </td>
                      <td>
                        <Tile c={m.infrastructure} />
                      </td>
                      <td>
                        <Link className="cx-count" to="/issues">
                          {m.active}
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Panel>
          <div className="cx-main">
            <div className="cx-col">
              <Panel
                title="What needs attention now"
                sub="Worst first, then oldest"
                flush
                actions={
                  <Link className="small" to="/issues">
                    All issues
                  </Link>
                }
              >
                {situations.length === 0 ? (
                  <p className="small muted" style={{ padding: 14 }}>
                    {sit.data
                      ? "No open situation."
                      : "Reading open situations…"}
                  </p>
                ) : (
                  situations.slice(0, 8).map((x) => {
                    const a = x.analysis;
                    return (
                      <Link
                        key={x.id}
                        className="cx-attn"
                        to={`/issues/situations/${x.id}`}
                      >
                        <span className={`bar cx-${toneFor(x.condition)}`} />
                        <span>
                          <strong>{a.cause ?? x.title}</strong>
                          <span className="meta">
                            <b>{x.customer_name ?? "Shared Splunk"}</b>
                            <span>{x.title}</span>
                          </span>
                          <span className="meta">
                            <span>Started {clock(x.opened_at)}</span>
                            <span>
                              {LEVEL_LABEL[a.level ?? x.root_level ?? ""] ??
                                "Level not known"}
                            </span>
                            <span>
                              {x.cause ? "Cause confirmed" : "Cause not proven"}
                            </span>
                            <span>
                              {x.members.length} alarm
                              {x.members.length > 1 ? "s" : ""}
                              {a.potential?.total
                                ? ` · ${a.potential.total} possibly affected`
                                : ""}
                            </span>
                            <span>
                              {x.assigned_to_name
                                ? `With ${x.assigned_to_name}`
                                : x.acknowledged_at
                                  ? "Acknowledged"
                                  : "Not taken yet"}
                            </span>
                          </span>
                        </span>
                        <span className="age">
                          <StateIcon state={x.condition} /> {since(x.opened_at)}
                        </span>
                      </Link>
                    );
                  })
                )}
              </Panel>
            </div>
            <div className="cx-col">
              <Visibility />
              <Panel
                title="Operational activity"
                sub={`Last ${hours === 168 ? "7 days" : `${hours} hours`}`}
              >
                {data.activity.length === 0 ? (
                  <p className="small muted">Nothing changed in this period.</p>
                ) : (
                  <ul className="cx-tl">
                    {data.activity.slice(0, 14).map((e) => (
                      <li
                        key={e.key}
                        className={
                          KIND_TONE[e.kind] ??
                          (e.condition === "broken"
                            ? "cx-bad"
                            : e.condition === "degraded"
                              ? "cx-warn"
                              : "")
                        }
                      >
                        <time>
                          {clock(e.at)} · {KIND_WORD[e.kind] ?? e.kind}
                        </time>
                        <Link to={e.to}>{e.title}</Link>
                        {e.customer && (
                          <span className="muted"> · {e.customer}</span>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </Panel>
            </div>
          </div>
        </>
      )}
    </>
  );
}
