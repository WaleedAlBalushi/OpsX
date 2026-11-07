import { Link } from "react-router-dom";
import { api } from "../api";
import { Block, EmptyState, Skeleton } from "../console/ds";
import { Heading, Pill, since, StateIcon, toneFor } from "../console/ui";
import { Visibility } from "../console/Visibility";
import { Topbar } from "../kit";
import { usePortfolio } from "../portfolio";
import { useScope } from "../scope";
import { ErrorNote, useLoad } from "../ui";
import { LEVEL_LABEL, type Situation } from "./Situations";

// Overview. Primary question: "What needs my attention right now?" The title answers it, the list below it is the work,
// the matrix is where to look next. Nothing repeats a count the title already gave.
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
      {c.condition !== "healthy" && <small>{c.note}</small>}
    </Link>
  );
}

const KIND_WORD: Record<string, string> = {
  opened: "Opened",
  recovered: "Verified recovered",
  connection: "Connection failure",
  review: "Monitoring gap",
};
const clock = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });

// Short ingestion warning. Ingestion & Licensing owns the analysis; this only says whether to go there.
function IngestionWatch() {
  const { scope } = useScope();
  const { data } = useLoad(
    () =>
      api.get<{ allowances: Array<{ id: string; customer: string; index: string; percent: number | null; allowedMib: number; projection: { value: number } | null; signal: string }> }>(
        `/ingestion/fleet${scope ? `?customerId=${scope}` : ""}`,
      ),
    [scope],
  );
  const flagged = (data?.allowances ?? [])
    .map((a) => ({
      ...a,
      why:
        (a.percent ?? 0) >= 100
          ? "over the allowance"
          : a.projection && a.projection.value > a.allowedMib
            ? "may pass it today"
            : (a.percent ?? 0) >= 80
              ? `${Math.round(a.percent!)}% used`
              : a.signal === "high" || a.signal === "low"
                ? `unusually ${a.signal}`
                : null,
    }))
    .filter((a) => a.why);
  if (!flagged.length) return null;
  return (
    <Block title="Ingestion" actions={<Link to="/ingestion">Open</Link>}>
      <ul className="ov-activity">
        {flagged.slice(0, 3).map((a) => (
          <li key={a.id}>
            <Link to="/ingestion">{a.customer} · {a.index}</Link>
            <small>{a.why}</small>
          </li>
        ))}
      </ul>
    </Block>
  );
}

// First use: the four steps that take OpsX from empty to checking, each marked done from real state.
function FirstRun() {
  const { rows } = usePortfolio();
  const customers = rows?.length ?? 0;
  const steps: Array<{ title: string; note: string; to: string; done: boolean }> = [
    {
      title: "Register a customer",
      note: "Who you are monitoring.",
      to: "/connections",
      done: customers > 0,
    },
    {
      title: "Connect their Splunk",
      note: "Read-only access. OpsX never changes anything there.",
      to: "/connections",
      done: false,
    },
    {
      title: "Review what discovery found",
      note: "OpsX proposes indexes, hosts and log types. You decide what is expected.",
      to: "/connections/baselines",
      done: false,
    },
    {
      title: "Start checking",
      note: "Approved expectations are checked on a schedule. Problems appear here.",
      to: "/",
      done: false,
    },
  ];
  return (
    <>
      <Heading
        title="Set up your first environment"
        sub="OpsX shows what it can prove about each customer's monitoring. Nothing shows until it has evidence."
      />
      <ol className="ov-steps">
        {steps.map((s) => (
          <li key={s.title} className={s.done ? "done" : undefined}>
            <Link to={s.to}>{s.title}</Link>
            <span>{s.done ? "Done" : s.note}</span>
          </li>
        ))}
      </ol>
    </>
  );
}

const ATTENTION_MAX = 6;
const MATRIX_MAX = 12;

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
  const worst = [...(data?.matrix ?? [])].sort((a, b) => b.active - a.active);
  const span = hours === 168 ? "7 days" : `${hours} hours`;
  return (
    <>
      <Topbar crumbs={["Overview"]} />
      <ErrorNote error={error ?? sit.error} />
      {!data && !error && <Skeleton rows={8} />}
      {data && s && s.environments === 0 && <FirstRun />}
      {data && s && s.environments > 0 && (
        <>
          <Heading
            title={
              s.situations
                ? `${s.situations} problem${s.situations > 1 ? "s" : ""} need${s.situations > 1 ? "" : "s"} you`
                : s.unverifiable
                  ? `Nothing failing, ${s.unverifiable} check${s.unverifiable > 1 ? "s" : ""} can't be verified`
                  : "Nothing needs you now"
            }
            sub={`${customer ? customer.name : `${s.attention} of ${s.customers} customer${s.customers === 1 ? "" : "s"} affected`} · ${s.splunkProblems} of ${s.environments} Splunk environment${s.environments === 1 ? "" : "s"} with problems`}
          />
          <div className="ds-work">
            <div className="ds-main">
              <Block
                title="Needs attention"
                actions={situations.length > ATTENTION_MAX ? <Link to="/issues">All {situations.length} problems</Link> : <Link to="/issues">All problems</Link>}
              >
                {situations.length === 0 ? (
                  <EmptyState title={sit.data ? "No open problems" : "Reading open problems…"}>
                    {s.unverifiable
                      ? `${s.unverifiable} checks can't be verified right now, so this isn't proof everything is fine.`
                      : "Healthy checks prove what is checked, not complete coverage."}
                  </EmptyState>
                ) : (
                  <div className="ds-group-card">
                    {situations.slice(0, ATTENTION_MAX).map((x) => (
                      <Link key={x.id} className="ov-row" to={`/issues/situations/${x.id}`}>
                        <span className={`ov-state cx-${toneFor(x.condition)}`}>
                          <StateIcon state={x.condition} />
                        </span>
                        <span className="ov-what">
                          <strong>{x.title}</strong>
                          <small>
                            {x.customer_name ?? "Shared Splunk"} ·{" "}
                            {LEVEL_LABEL[x.analysis.level ?? x.root_level ?? ""] ?? "Level not known"} ·{" "}
                            {x.assigned_to_name ? `With ${x.assigned_to_name}` : x.acknowledged_at ? "Acknowledged" : "Not taken yet"}
                          </small>
                        </span>
                        <span className="ov-age">{since(x.opened_at)}</span>
                      </Link>
                    ))}
                  </div>
                )}
              </Block>
              <Block title="Customers" note="Select any cell to open its evidence">
                {data.matrix.length === 0 ? (
                  <EmptyState title="No customers yet" action={<Link className="btn btn-sm" to="/connections">Register a customer</Link>} />
                ) : (
                  <div className="ds-scroll">
                    <table className="cx-matrix">
                      <thead>
                        <tr>
                          <th>Customer</th>
                          <th>Telemetry</th>
                          <th>Splunk health</th>
                          <th>Ingestion</th>
                          <th>Infrastructure</th>
                          <th className="num">Open</th>
                        </tr>
                      </thead>
                      <tbody>
                        {worst.slice(0, MATRIX_MAX).map((m) => (
                          <tr key={m.id}>
                            <td className="who">
                              <Link to={`/customers/${m.id}`}>{m.name}</Link>
                            </td>
                            <td><Tile c={m.telemetry} /></td>
                            <td><Tile c={m.siem} /></td>
                            <td><Tile c={m.ingestion} /></td>
                            <td><Tile c={m.infrastructure} /></td>
                            <td className="num">
                              <Link to="/issues">{m.active}</Link>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                {worst.length > MATRIX_MAX && <Link className="small" to="/customers">All {worst.length} customers</Link>}
              </Block>
            </div>
            <div className="ds-rail">
              <Visibility compact />
              <IngestionWatch />
              <Block title="Recent changes" note={`Last ${span}`} actions={<Link to="/issues/changed">Full history</Link>}>
                {data.activity.length === 0 ? (
                  <p className="small muted" style={{ margin: 0 }}>Nothing changed in this period.</p>
                ) : (
                  <ul className="ov-activity">
                    {data.activity.slice(0, 5).map((e) => (
                      <li key={e.key}>
                        <Link to={e.to}>{e.title}</Link>
                        <small>
                          {KIND_WORD[e.kind] ?? e.kind} · {clock(e.at)}
                        </small>
                      </li>
                    ))}
                  </ul>
                )}
              </Block>
            </div>
          </div>
        </>
      )}
    </>
  );
}
