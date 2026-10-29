import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { Boxes } from "lucide-react";
import { api } from "../api";
import { useAuth } from "../auth";
import { Empty, ErrorNote, Loading, PageHead, useLoad } from "../ui";
import { useScope } from "../scope";
import { Progress, Section, Topbar } from "../kit";

// Service & Packages · Packages. Primary question: "What did we promise, to whom, and what delivers it?"
// Approved template → customer copy → components, owners, dependencies.
// Owner APIs: GET /api/packages, GET /api/packages/:id/overview.

export const SERVICE_TABS = [
  { label: "Packages", to: "/packages" },
  { label: "Coverage", to: "/packages/coverage" },
];

interface Expectation {
  id: string;
  area: "service" | "telemetry" | "infrastructure";
  name: string;
  description: string | null;
}
interface Pkg {
  id: string;
  name: string;
  version: number;
  description: string | null;
  customers: number;
  expectations: Expectation[];
}
interface Overview {
  package: { id: string; name: string; version: number };
  copies: Array<{
    id: string;
    name: string;
    status: string;
    delivered: number;
    total: number;
    note: string;
  }>;
  selected: string | null;
  components: Array<{
    component: string;
    requirement: string;
    owner: string;
    dependsOn: string;
    how: string;
  }>;
}

const AREAS: Array<{ key: Expectation["area"]; label: string; hint: string }> =
  [
    { key: "service", label: "Service & Package", hint: "e.g. Log retention" },
    {
      key: "telemetry",
      label: "Security & Telemetry",
      hint: "e.g. Source freshness",
    },
    {
      key: "infrastructure",
      label: "Infrastructure",
      hint: "e.g. SIEM server",
    },
  ];

function AddExpectation({ pkg, onDone }: { pkg: Pkg; onDone: () => void }) {
  const [f, setF] = useState({ area: "telemetry", name: "", description: "" });
  const [error, setError] = useState<unknown>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await api.post(`/packages/${pkg.id}/expectations`, {
        ...f,
        description: f.description || undefined,
      });
      setF({ ...f, name: "", description: "" });
      onDone();
    } catch (err) {
      setError(err);
    }
  };
  return (
    <form className="stack" onSubmit={submit}>
      <div className="form">
        <label className="field">
          Area
          <select
            value={f.area}
            onChange={(e) => setF({ ...f, area: e.target.value })}
          >
            {AREAS.map((a) => (
              <option key={a.key} value={a.key}>
                {a.label}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          Expectation
          <input
            value={f.name}
            onChange={(e) => setF({ ...f, name: e.target.value })}
            placeholder={AREAS.find((a) => a.key === f.area)?.hint}
            required
          />
        </label>
        <label className="field">
          Target <span className="hint">e.g. ≤ 15 min, 90 d</span>
          <input
            value={f.description}
            onChange={(e) => setF({ ...f, description: e.target.value })}
          />
        </label>
      </div>
      <ErrorNote error={error} />
      <div>
        <button className="btn btn-sm">Add to package</button>
      </div>
    </form>
  );
}

const howTone = (how: string) =>
  how.startsWith("confirmed")
    ? "ok"
    : how.startsWith("assumed")
      ? "warn"
      : "muted";

export function Packages() {
  const role = useAuth().me?.user.role;
  const canEdit = role === "admin" || role === "soc_lead";
  const { data, error, reload } = useLoad(() => api.get<Pkg[]>("/packages"));
  const [pick, setPick] = useState("");
  const { scope } = useScope();
  const [pickedCustomer, setCustomer] = useState("");
  // The customer chosen in the top bar is shown first; clicking a copy overrides it here.
  const customer = pickedCustomer || scope || "";
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState("");
  const [createError, setCreateError] = useState<unknown>(null);
  const pkg = data?.find((p) => p.id === pick) ?? data?.[0];
  const ov = useLoad(
    () =>
      pkg
        ? api.get<Overview>(
            `/packages/${pkg.id}/overview${customer ? `?customerId=${customer}` : ""}`,
          )
        : Promise.resolve(null),
    [pkg?.id, customer],
  );
  const create = async (e: FormEvent) => {
    e.preventDefault();
    try {
      const r = await api.post<{ id: string }>("/packages", { name });
      setName("");
      setPick(r.id);
      reload();
    } catch (err) {
      setCreateError(err);
    }
  };
  const selectedName = ov.data?.copies.find(
    (c) => c.id === ov.data?.selected,
  )?.name;

  return (
    <>
      <Topbar crumbs={["Service & Packages", "Packages"]} tabs={SERVICE_TABS} />
      <PageHead
        title={pkg ? pkg.name : "Service & Packages"}
        sub="Approved template → customer copy → requirements, owners, dependencies"
        actions={
          <>
            {data && data.length > 0 && (
              <select
                aria-label="Package template"
                value={pkg?.id ?? ""}
                onChange={(e) => (setPick(e.target.value), setCustomer(""))}
              >
                {data.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} v{p.version}
                  </option>
                ))}
              </select>
            )}
            {canEdit && (
              <button className="btn" onClick={() => setEditing(!editing)}>
                {editing ? "Done" : "Edit packages"}
              </button>
            )}
            {pkg && (
              <Link
                className="btn btn-primary"
                to={`/changes/new?title=${encodeURIComponent(`Change package ${pkg.name} v${pkg.version}`)}`}
              >
                Propose change
              </Link>
            )}
          </>
        }
      />
      <ErrorNote error={error ?? ov.error} />
      {editing && (
        <Section
          title="Edit packages"
          sub="Packages are templates; each customer gets a copy. Changes to a delivered package go through Change Approval."
        >
          <form
            className="row"
            style={{ gap: 8, alignItems: "flex-end" }}
            onSubmit={create}
          >
            <label className="field grow">
              New package name
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Managed Log Delivery · Standard"
                required
              />
            </label>
            <button className="btn btn-primary">Create package</button>
          </form>
          <ErrorNote error={createError} />
          {pkg && <AddExpectation pkg={pkg} onDone={reload} />}
        </Section>
      )}
      {!data && !error && <Loading />}
      {data && data.length === 0 && (
        <Empty icon={<Boxes size={22} />} title="No service packages yet">
          A package is the list of what a customer should receive. Create one
          with "Edit packages", then assign it on the customer.
        </Empty>
      )}
      {pkg && (
        <>
          <div className="grid-kpi">
            {AREAS.map((a) => {
              const items = pkg.expectations.filter((e) => e.area === a.key);
              return (
                <Section key={a.key}>
                  <span className="muted small">{a.label}</span>
                  {items.length === 0 && (
                    <p className="muted small">Nothing expected yet.</p>
                  )}
                  {items.map((e) => (
                    <div
                      key={e.id}
                      className="row"
                      style={{
                        justifyContent: "space-between",
                        gap: 8,
                        borderTop: "1px solid var(--border)",
                        paddingTop: 10,
                      }}
                    >
                      <span>{e.name}</span>
                      <span
                        className="row"
                        style={{ gap: 6, alignItems: "center" }}
                      >
                        <span className="mono" style={{ fontSize: 12 }}>
                          {e.description ?? ""}
                        </span>
                        {editing && (
                          <button
                            className="btn btn-sm"
                            aria-label={`Remove ${e.name}`}
                            onClick={() =>
                              api
                                .del(`/packages/${pkg.id}/expectations/${e.id}`)
                                .then(reload)
                            }
                          >
                            ✕
                          </button>
                        )}
                      </span>
                    </div>
                  ))}
                </Section>
              );
            })}
          </div>
          <Section
            title="Customer copies"
            sub="Delivered = approved checks that are Healthy with fresh evidence now. Click a customer for its components."
          >
            {ov.data?.copies.length === 0 && (
              <p className="muted small">
                No customer has this package yet — assign it on the customer's
                Settings tab.
              </p>
            )}
            {ov.data?.copies.map((c) => (
              <button
                key={c.id}
                type="button"
                className={`copyrow${c.id === ov.data?.selected ? " on" : ""}`}
                onClick={() => setCustomer(c.id)}
              >
                <span style={{ fontWeight: 500 }}>{c.name}</span>
                <span className="chip">
                  v{pkg.version} · {c.status}
                </span>
                <Progress
                  percent={c.total ? (c.delivered / c.total) * 100 : 0}
                  tone={c.delivered === c.total && c.total ? "ok" : "bad"}
                />
                <span className="mono">
                  {c.delivered} / {c.total}
                </span>
                <span className="small tone-info">{c.note}</span>
              </button>
            ))}
          </Section>
          {ov.data?.selected && (
            <Section
              title={`${selectedName}'s components · owners · dependencies`}
            >
              <div className="flush-table">
                <table>
                  <thead>
                    <tr>
                      <th>Component</th>
                      <th>Requirement</th>
                      <th>Owner</th>
                      <th>Depends on</th>
                      <th>How we know</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ov.data.components.map((c) => (
                      <tr key={c.component}>
                        <td>{c.component}</td>
                        <td className="small">{c.requirement}</td>
                        <td className="small">{c.owner}</td>
                        <td className="small">{c.dependsOn}</td>
                        <td>
                          <span className={`pill tone-${howTone(c.how)}`}>
                            {c.how}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Section>
          )}
          <p className="muted small">
            "Confirmed" links come from discovery or the Connection Doctor; "not
            monitored" means OpsX has no evidence source for it yet.
          </p>
        </>
      )}
    </>
  );
}
