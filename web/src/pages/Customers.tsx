import { useState, type FormEvent } from "react";
import {
  Link,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import { Plug, Users } from "lucide-react";
import { api, when } from "../api";
import { useAuth } from "../auth";
import { Badge, Empty, ErrorNote, Loading, PageHead, useLoad } from "../ui";
import { Baseline } from "./Baseline";
import { AssuranceProfile, CustomerTopology } from "./CustomerViews";
import { Topbar } from "../kit";

interface Customer {
  id: string;
  name: string;
  code: string;
  status: string;
  owner_team: string | null;
  notes: string | null;
  timezone: string;
  packages: number;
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

export function Customers() {
  const canEdit = useCanEdit();
  const [adding, setAdding] = useState(false);
  const { data, error, reload } = useLoad(() =>
    api.get<Customer[]>("/customers"),
  );
  return (
    <>
      <PageHead
        title="Customers"
        sub="Everyone you deliver a managed service to."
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
      {!data && !error && <Loading />}
      {data && data.length === 0 && (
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
          Add a customer, give them a service package, then connect their SIEM.
          Until then OpsX has nothing to check.
        </Empty>
      )}
      {data && data.length > 0 && (
        <section className="card flush">
          <table>
            <thead>
              <tr>
                <th>Customer</th>
                <th>Code</th>
                <th>Status</th>
                <th>Packages</th>
                <th>Connections</th>
                <th>Assurance</th>
              </tr>
            </thead>
            <tbody>
              {data.map((c) => (
                <tr key={c.id}>
                  <td>
                    <Link to={`/customers/${c.id}`} style={{ fontWeight: 600 }}>
                      {c.name}
                    </Link>
                  </td>
                  <td className="mono">{c.code}</td>
                  <td>
                    <Badge value={c.status} />
                  </td>
                  <td>{c.packages}</td>
                  <td>{c.connections}</td>
                  <td>
                    <Badge value="unknown" />{" "}
                    <span className="muted small">no evidence yet</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </>
  );
}

interface Detail extends Customer {
  packages_list?: never;
  packages: never;
}

export function CustomerDetail() {
  const { id = "" } = useParams();
  const canEdit = useCanEdit();
  const customer = useLoad(
    () =>
      api.get<
        Omit<Detail, "packages"> & {
          packages: Array<{
            id: string;
            name: string;
            version: number;
            expectations: number;
          }>;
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
  const packages = useLoad(() =>
    api.get<Array<{ id: string; name: string; version: number }>>("/packages"),
  );
  const [pick, setPick] = useState("");
  const [error, setError] = useState<unknown>(null);
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const all = useLoad(() =>
    api.get<Array<{ id: string; name: string }>>("/customers"),
  );
  const issues = useLoad(
    () => api.get<{ open: Array<{ customer_id: string | null }> }>("/issues"),
    [id],
  );
  const openIssues =
    issues.data?.open.filter((i) => i.customer_id === id).length ?? 0;
  const TABS = [
    ["profile", "Assurance profile"],
    ["topology", "Topology"],
    ["baseline", "Baseline"],
    ["setup", "Settings"],
  ] as const;
  type Tab = (typeof TABS)[number][0];
  const tab: Tab = (TABS.find(([k]) => k === params.get("tab"))?.[0] ??
    "profile") as Tab;
  const act = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
      customer.reload();
    } catch (err) {
      setError(err);
    }
  };
  if (customer.error) return <ErrorNote error={customer.error} />;
  const c = customer.data;
  if (!c) return <Loading />;
  const unassigned = (packages.data ?? []).filter(
    (p) => !c.packages.some((a) => a.id === p.id),
  );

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
      <PageHead
        title={c.name}
        sub={`${c.packages.length ? c.packages.map((p) => `${p.name} v${p.version}`).join(" · ") : "No package"} · ${c.owner_team ? `owner: ${c.owner_team}` : "no owner team"} · ${c.status}`}
        actions={
          <>
            <select
              aria-label="Switch customer"
              value={id}
              onChange={(e) =>
                navigate(
                  `/customers/${e.target.value}${tab === "profile" ? "" : `?tab=${tab}`}`,
                )
              }
            >
              {(all.data ?? [{ id, name: c.name }]).map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
            {openIssues > 0 && (
              <Link className="btn btn-primary" to="/issues/situations">
                {openIssues} open situation{openIssues > 1 ? "s" : ""}
              </Link>
            )}
          </>
        }
      />
      <ErrorNote error={error} />
      {tab === "profile" && <AssuranceProfile customerId={id} />}
      {tab === "topology" && <CustomerTopology customerId={id} />}
      {tab === "baseline" && <Baseline customerId={id} canEdit={canEdit} />}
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
            <h2>Service packages</h2>
            <p className="muted small">
              What this customer is promised. OpsX checks every expectation in
              these packages.
            </p>
            {c.packages.length === 0 && (
              <p className="muted small">No package assigned yet.</p>
            )}
            {c.packages.map((p) => (
              <div key={p.id} className="step">
                <span style={{ flex: 1 }}>
                  <strong>{p.name}</strong>{" "}
                  <span className="muted small">
                    v{p.version} · {p.expectations} expectations
                  </span>
                </span>
                {canEdit && (
                  <button
                    className="btn btn-sm"
                    onClick={() =>
                      act(() => api.del(`/customers/${id}/packages/${p.id}`))
                    }
                  >
                    Remove
                  </button>
                )}
              </div>
            ))}
            {canEdit &&
              (unassigned.length ? (
                <div className="row" style={{ gap: 8 }}>
                  <select
                    value={pick}
                    onChange={(e) => setPick(e.target.value)}
                    aria-label="Package to assign"
                  >
                    <option value="">Choose a package…</option>
                    {unassigned.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} v{p.version}
                      </option>
                    ))}
                  </select>
                  <button
                    className="btn"
                    disabled={!pick}
                    onClick={() =>
                      act(async () => {
                        await api.post(`/customers/${id}/packages`, {
                          packageId: pick,
                        });
                        setPick("");
                      })
                    }
                  >
                    Assign
                  </button>
                </div>
              ) : (
                <Link className="small" to="/packages">
                  Create a package first →
                </Link>
              ))}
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
