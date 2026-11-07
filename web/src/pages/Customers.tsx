import { useEffect, useState, type FormEvent } from "react";
import {
  Link,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import { ChevronLeft, ChevronRight, Plug, Users } from "lucide-react";
import { api, when } from "../api";
import { useAuth } from "../auth";
import { Badge, Empty, ErrorNote, Loading, PageHead, useLoad } from "../ui";
import { Baseline } from "./Baseline";
import { AssuranceProfile } from "./CustomerViews";
import { CustomerTopologyTab } from "./Topology";
import { IngestionOverview } from "./Ingestion";
import { CustomerTelemetry } from "./CustomerTelemetry";
import { AwsCustomerNote } from "./AwsOperations";
import { Topbar, TopbarOff, Verdict } from "../kit";
import { Panel, Pill, since } from "../console/ui";
import { Environments } from "./Environments";
import { GapDoc, type GapCustomer } from "./Reports";
import { useScope } from "../scope";
import {
  typing,
  usePortfolio,
  worstFirst,
  type PortfolioRow,
} from "../portfolio";
import { ago } from "./Baseline";
import { Avatar, Tag, toneOfCondition } from "../console/deck";

// One customer as a card: who, which Splunk, the overall state, the four areas and the last evidence.
export interface MatrixRow {
  id: string;
  name: string;
  splunk: string | null;
  telemetry: { condition: string | null; note: string };
  siem: { condition: string | null; note: string };
  ingestion: { condition: string | null; note: string };
  infrastructure?: { condition: string | null; note: string };
  active: number;
}
const OVERALL_WORD: Record<string, string> = { healthy: "Healthy", degraded: "Degraded", broken: "Broken", unknown: "Unknown" };
export function CustomerCard({ m, p }: { m: MatrixRow; p: PortfolioRow | null }) {
  const overall = p?.overall ?? null;
  return (
    <Link className="dk-cust" to={`/customers/${m.id}`}>
      <span className="dk-cust-top">
        <span className="dk-who">
          <Avatar name={m.name} />
          <span>
            <strong>{m.name}</strong>
            <span className="dk-note">{m.splunk ? `Splunk ${m.splunk}` : "No Splunk connected"}</span>
          </span>
        </span>
        <Tag tone={toneOfCondition(overall)}>{overall ? OVERALL_WORD[overall] ?? overall : "Not checked"}</Tag>
      </span>
      <span className="dk-cells">
        <span><span>Telemetry</span><Pill state={m.telemetry.condition} /></span>
        <span><span>Splunk health</span><Pill state={m.siem.condition} /></span>
        <span>
          <span>Ingestion</span>
          <span>{p?.licence?.percent != null ? `${p.licence.percent}% of allowance` : <Pill state={m.ingestion.condition} />}</span>
        </span>
        <span><span>Active issues</span><span className="mono">{m.active}</span></span>
      </span>
      <span className="dk-note">{p?.lastEvidence ? `Last evidence ${since(p.lastEvidence)} ago` : "No evidence yet"}</span>
    </Link>
  );
}

interface Customer {
  id: string;
  name: string;
  code: string;
  status: string;
  owner_team: string | null;
  notes: string | null;
  timezone: string;
  connections: number;
  created_at: string;
}

const STATUSES = ["onboarding", "shadow", "live", "paused"];
const ZONES = [
  "UTC",
  ...Intl.supportedValuesOf("timeZone").filter((z) => z !== "UTC"),
];

function useCanEdit() {
  const role = useAuth().me?.user.role;
  return role === "admin" || role === "soc_lead";
}

function NewCustomer({ onDone }: { onDone: () => void }) {
  const [f, setF] = useState({
    name: "",
    code: "",
    ownerTeam: "",
    status: "onboarding",
  });
  const [error, setError] = useState<unknown>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await api.post("/customers", f);
      setF({ name: "", code: "", ownerTeam: "", status: "onboarding" });
      onDone();
    } catch (err) {
      setError(err);
    }
  };
  return (
    <form className="card stack" onSubmit={submit}>
      <h2>Add customer</h2>
      <div className="form">
        <label className="field">
          Name
          <input
            value={f.name}
            onChange={(e) => setF({ ...f, name: e.target.value })}
            required
          />
        </label>
        <label className="field">
          Code <span className="hint">short id, e.g. cedar</span>
          <input
            value={f.code}
            onChange={(e) => setF({ ...f, code: e.target.value })}
            pattern="[A-Za-z0-9][A-Za-z0-9-]*"
            required
          />
        </label>
        <label className="field">
          Owner team
          <input
            value={f.ownerTeam}
            onChange={(e) => setF({ ...f, ownerTeam: e.target.value })}
          />
        </label>
        <label className="field">
          Status
          <select
            value={f.status}
            onChange={(e) => setF({ ...f, status: e.target.value })}
          >
            {STATUSES.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
      </div>
      <ErrorNote error={error} />
      <div>
        <button className="btn btn-primary">Add customer</button>
      </div>
    </form>
  );
}

const AREA_LABEL = {
  telemetry: "Telemetry",
  service: "Ingestion & SIEM",
  infrastructure: "Infrastructure",
};

export function Customers() {
  const canEdit = useCanEdit();
  const [adding, setAdding] = useState(false);
  const { rows, error, reload } = usePortfolio();
  return (
    <>
      <Topbar crumbs={["Customers"]} />
      <PageHead
        title="Customers"
        sub="Each customer's dedicated Splunk environment, worst first. Press / to jump to one."
        actions={
          canEdit && (
            <button
              className="btn btn-primary"
              onClick={() => setAdding(!adding)}
            >
              {adding ? "Close" : "Add customer"}
            </button>
          )
        }
      />
      {adding && (
        <NewCustomer
          onDone={() => {
            setAdding(false);
            reload();
          }}
        />
      )}
      <ErrorNote error={error} />
      {!rows && !error && <Loading />}
      {rows && rows.length === 0 && (
        <Empty
          icon={<Users size={22} />}
          title="No customers yet"
          action={
            canEdit &&
            !adding && (
              <button
                className="btn btn-primary"
                onClick={() => setAdding(true)}
              >
                Add your first customer
              </button>
            )
          }
        >
          Add a customer, then connect their Splunk. Until then OpsX has nothing
          to check.
        </Empty>
      )}
      {rows && rows.length > 0 && <Portfolio rows={rows} />}
    </>
  );
}

// Cards while the list is short, a table when it grows (or when asked).
function Portfolio({ rows }: { rows: PortfolioRow[] }) {
  const [layout, setLayout] = useState<"cards" | "table">(rows.length > 8 ? "table" : "cards");
  const { data } = useLoad(() => api.get<{ matrix: MatrixRow[] }>("/console/overview"));
  const rank = (c: string | null) => ["broken", "degraded", "unknown", "healthy"].indexOf(c ?? "unknown");
  const sorted = [...rows].sort((a, b) => rank(a.overall) - rank(b.overall) || a.name.localeCompare(b.name));
  return (
    <>
      <div className="dk-head">
        <span className="dk-chips">
          {(["broken", "degraded", "unknown", "healthy"] as const).map((k) => {
            const n = rows.filter((r) => (r.overall ?? "unknown") === k).length;
            return n ? <Tag key={k} tone={toneOfCondition(k)}>{n} {OVERALL_WORD[k]}</Tag> : null;
          })}
          <span className="dk-note" style={{ alignSelf: "center" }}>{rows.length} customer{rows.length === 1 ? "" : "s"}, worst first</span>
        </span>
        <span className="dk-toggle" role="group" aria-label="Layout">
          {(["cards", "table"] as const).map((k) => (
            <button key={k} type="button" aria-pressed={layout === k} onClick={() => setLayout(k)}>
              {k === "cards" ? "Cards" : "Table"}
            </button>
          ))}
        </span>
      </div>
      {layout === "table" ? (
        <PortfolioTable rows={rows} />
      ) : (
        <div className="dk-custs">
          {sorted.map((r) => {
            const m = data?.matrix.find((x) => x.id === r.id);
            return m ? <CustomerCard key={r.id} m={m} p={r} /> : <div key={r.id} className="dk-cust"><strong>{r.name}</strong><span className="dk-note">Reading…</span></div>;
          })}
        </div>
      )}
    </>
  );
}

// One row per customer's dedicated Splunk, worst first. The same conditions as the Overview matrix.
function PortfolioTable({ rows }: { rows: PortfolioRow[] }) {
  const { data } = useLoad(() =>
    api.get<{
      matrix: Array<{
        id: string;
        splunk: string | null;
        telemetry: { condition: string | null };
        siem: { condition: string | null };
        ingestion: { condition: string | null; note: string };
        active: number;
      }>;
    }>("/console/overview"),
  );
  const [text, setText] = useState("");
  const q = text.trim().toLowerCase();
  const rank = (c: string | null) =>
    ["broken", "degraded", "unknown", "healthy"].indexOf(c ?? "unknown");
  const list = rows
    .filter(
      (r) =>
        !q ||
        [r.name, r.code, r.ownerTeam ?? ""].some((x) =>
          x.toLowerCase().includes(q),
        ),
    )
    .sort(
      (a, b) =>
        rank(a.overall) - rank(b.overall) || a.name.localeCompare(b.name),
    );
  return (
    <Panel flush>
      <div className="cx-filters">
        <input
          aria-label="Find a customer"
          placeholder="Find a customer…"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      </div>
      <table>
        <thead>
          <tr>
            <th>Customer</th>
            <th>Splunk</th>
            <th>Attention</th>
            <th>Telemetry</th>
            <th>SIEM & infrastructure</th>
            <th>Ingestion</th>
            <th>Active</th>
            <th>Last check</th>
          </tr>
        </thead>
        <tbody>
          {list.map((r) => {
            const m = data?.matrix.find((x) => x.id === r.id);
            return (
              <tr key={r.id}>
                <td>
                  <Link to={`/customers/${r.id}`}>
                    <strong>{r.name}</strong>
                  </Link>
                  <div className="small muted">{r.status}</div>
                </td>
                <td className="small">{m?.splunk ?? "Not connected"}</td>
                <td>
                  <Pill
                    state={r.overall}
                    label={r.overall ? undefined : "Not checked"}
                  />
                </td>
                <td>
                  <Pill state={m?.telemetry.condition} />
                </td>
                <td>
                  <Pill state={m?.siem.condition} />
                </td>
                <td>
                  <Pill state={m?.ingestion.condition} />
                  {r.licence?.percent != null && (
                    <div className="small muted">
                      {r.licence.percent}% of allowance
                    </div>
                  )}
                </td>
                <td className="mono">{m?.active ?? r.issues.open}</td>
                <td className="small">{since(r.lastEvidence)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </Panel>
  );
}

type Detail = Customer;

export function CustomerDetail() {
  const { id = "" } = useParams();
  const canEdit = useCanEdit();
  const customer = useLoad(
    () =>
      api.get<
        Detail & {
          connections: Array<{
            id: string;
            name: string;
            kind: string;
            status: string;
            last_test_at: string | null;
          }>;
        }
      >(`/customers/${id}`),
    [id],
  );
  const [error, setError] = useState<unknown>(null);
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { rows: all, reload: reloadPortfolio } = usePortfolio();
  // Opening a customer makes it the customer shown on every page (top bar → "Show all" undoes it).
  const { setScope } = useScope();
  useEffect(() => setScope(id), [id, setScope]);
  const order = all ?? [];
  const at = order.findIndex((x) => x.id === id);
  const me = at >= 0 ? order[at] : null;
  const prev = at > 0 ? order[at - 1] : order[order.length - 1];
  const next = at >= 0 ? order[(at + 1) % order.length] : order[0];
  const keep = (to: string) =>
    `/customers/${to}${params.get("tab") ? `?tab=${params.get("tab")}` : ""}`;
  // "[" and "]" go to the previous / next customer and keep the open tab.
  useEffect(() => {
    if (order.length < 2) return;
    const onKey = (e: KeyboardEvent) => {
      if (typing(e) || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "[" && prev) navigate(keep(prev.id));
      if (e.key === "]" && next) navigate(keep(next.id));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  const issues = useLoad(
    () => api.get<{ open: Array<{ customer_id: string | null }> }>("/issues"),
    [id],
  );
  const openIssues =
    issues.data?.open.filter((i) => i.customer_id === id).length ?? 0;
  const TABS = [
    ["profile", "Overview"],
    ["telemetry", "Telemetry"],
    ["ingestion", "Ingestion"],
    ["siem", "Splunk Operations"],
    ["aws", "AWS"],
    ["topology", "Topology"],
    ["evidence", "Evidence"],
    ["setup", "Setup"],
  ] as const;
  type Tab = (typeof TABS)[number][0];
  const asked = params.get("tab") === "baseline" ? "setup" : params.get("tab");
  const tab: Tab = (TABS.find(([k]) => k === asked)?.[0] ?? "profile") as Tab;
  const act = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
      customer.reload();
      reloadPortfolio();
    } catch (err) {
      setError(err);
    }
  };
  if (customer.error) return <ErrorNote error={customer.error} />;
  const c = customer.data;
  if (!c) return <Loading />;

  return (
    <>
      <Topbar
        crumbs={["Customers", c.name]}
        tabs={TABS.map(([key, label]) => ({
          label,
          to:
            key === "profile"
              ? `/customers/${id}`
              : `/customers/${id}?tab=${key}`,
          active: tab === key,
        }))}
      />
      <div className="dk-ident" style={{ marginBottom: 4 }}>
        <div>
          <span className="dk-avatar lg" aria-hidden="true">{c.name.split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase()).join("")}</span>
          <div>
            <h1>
              {c.name}
              <Tag tone={toneOfCondition(me?.overall)}>{me?.overall ? OVERALL_WORD[me.overall] ?? me.overall : "Not checked"}</Tag>
            </h1>
            <p>
              {c.connections.filter((k) => k.kind === "splunk").map((k) => k.name).join(", ") || "No Splunk connected"} · {c.status}
              {c.owner_team ? ` · owner ${c.owner_team}` : ""} · day starts in {c.timezone}
              {openIssues ? ` · ${openIssues} open alarm${openIssues > 1 ? "s" : ""}` : ""}
            </p>
          </div>
        </div>
        <div className="cx-actions">
            {order.length > 1 && (
              <div
                className="custnav"
                role="group"
                aria-label="Go through customers"
              >
                <Link
                  className="btn btn-sm"
                  to={keep(prev.id)}
                  title={`Previous: ${prev.name} ( [ )`}
                  aria-label={`Previous customer: ${prev.name}`}
                >
                  <ChevronLeft size={15} />
                </Link>
                <Link
                  className="btn btn-sm"
                  to={keep(next.id)}
                  title={`Next: ${next.name} ( ] )`}
                  aria-label={`Next customer: ${next.name}`}
                >
                  <ChevronRight size={15} />
                </Link>
              </div>
            )}
        </div>
      </div>
      <ErrorNote error={error} />
      {tab === "profile" && <AssuranceProfile customerId={id} />}
      {tab === "telemetry" && <CustomerTelemetry customerId={id} />}
      {tab === "siem" && (
        <TopbarOff.Provider value={true}>
          <Environments embedded />
        </TopbarOff.Provider>
      )}
      {tab === "ingestion" && (
        <TopbarOff.Provider value={true}>
          <IngestionOverview customerId={id} embedded />
          <Link className="small" to="/ingestion/detail">Full analysis in Ingestion & Licensing</Link>
        </TopbarOff.Provider>
      )}
      {tab === "aws" && <AwsCustomerNote />}
      {tab === "topology" && <CustomerTopologyTab customerId={id} />}
      {tab === "evidence" && (
        <>
          <div className="cx-actions">
            <Link className="btn" to="/telemetry/delivery">
              Delivery verification
            </Link>
            <Link className="btn" to="/reports">
              All reports
            </Link>
          </div>
          <GapDoc customer={c as unknown as GapCustomer} />
        </>
      )}
      {tab === "setup" && <Baseline customerId={id} canEdit={canEdit} />}
      {tab === "setup" && (
        <div className="row">
          <section className="card stack grow">
            <h2>Customer settings</h2>
            {canEdit ? (
              <div className="form">
                <label className="field">
                  Status <span className="hint">alerts only when live</span>
                  <select
                    value={c.status}
                    onChange={(e) =>
                      act(() =>
                        api.patch(`/customers/${id}`, {
                          status: e.target.value,
                        }),
                      )
                    }
                  >
                    {STATUSES.map((s) => (
                      <option key={s}>{s}</option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  Day starts in{" "}
                  <span className="hint">
                    daily allowances reset at midnight here
                  </span>
                  <select
                    value={c.timezone}
                    onChange={(e) =>
                      act(() =>
                        api.patch(`/customers/${id}`, {
                          timezone: e.target.value,
                        }),
                      )
                    }
                  >
                    {ZONES.includes(c.timezone) ? null : (
                      <option>{c.timezone}</option>
                    )}
                    {ZONES.map((z) => (
                      <option key={z}>{z}</option>
                    ))}
                  </select>
                </label>
              </div>
            ) : (
              <p className="small">
                <Badge value={c.status} /> · day starts in {c.timezone}
              </p>
            )}
          </section>
          <section className="card stack grow">
            <h2>Connections</h2>
            {c.connections.length === 0 ? (
              <Empty
                icon={<Plug size={20} />}
                title="Not connected"
                action={
                  <Link className="btn" to="/connections/manage">
                    Add a connection
                  </Link>
                }
              >
                No evidence source for this customer, so everything stays
                Unknown.
              </Empty>
            ) : (
              c.connections.map((k) => (
                <div key={k.id} className="step">
                  <span style={{ flex: 1 }}>
                    <strong>{k.name}</strong>{" "}
                    <span className="muted small">
                      {k.kind} · tested {when(k.last_test_at)}
                    </span>
                  </span>
                  <Badge value={k.status} />
                </div>
              ))
            )}
          </section>
        </div>
      )}
    </>
  );
}
