import { useState, type FormEvent } from "react";
import { Boxes } from "lucide-react";
import { api } from "../api";
import { useAuth } from "../auth";
import { Empty, ErrorNote, Loading, PageHead, useLoad } from "../ui";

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

const AREAS: Array<{ key: Expectation["area"]; label: string; hint: string }> =
  [
    {
      key: "service",
      label: "Service & package",
      hint: "e.g. Retention 90 days, monthly report",
    },
    {
      key: "telemetry",
      label: "Security & telemetry",
      hint: "e.g. Firewall logs every 5 min",
    },
    {
      key: "infrastructure",
      label: "Infrastructure",
      hint: "e.g. Collector server healthy",
    },
  ];

function AddExpectation({ pkg, onDone }: { pkg: Pkg; onDone: () => void }) {
  const [f, setF] = useState({ area: "telemetry", name: "" });
  const [error, setError] = useState<unknown>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await api.post(`/packages/${pkg.id}/expectations`, f);
      setF({ ...f, name: "" });
      onDone();
    } catch (err) {
      setError(err);
    }
  };
  return (
    <form
      className="row"
      style={{ gap: 8, alignItems: "flex-end" }}
      onSubmit={submit}
    >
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
      <label className="field grow">
        Expectation
        <input
          value={f.name}
          onChange={(e) => setF({ ...f, name: e.target.value })}
          placeholder={AREAS.find((a) => a.key === f.area)?.hint}
          required
        />
      </label>
      <button className="btn">Add</button>
      <div style={{ width: "100%" }}>
        <ErrorNote error={error} />
      </div>
    </form>
  );
}

export function Packages() {
  const role = useAuth().me?.user.role;
  const canEdit = role === "admin" || role === "soc_lead";
  const { data, error, reload } = useLoad(() => api.get<Pkg[]>("/packages"));
  const [name, setName] = useState("");
  const [createError, setCreateError] = useState<unknown>(null);
  const create = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await api.post("/packages", { name });
      setName("");
      reload();
    } catch (err) {
      setCreateError(err);
    }
  };
  const removeExp = async (pkg: Pkg, exp: Expectation) => {
    await api.del(`/packages/${pkg.id}/expectations/${exp.id}`);
    reload();
  };

  return (
    <>
      <PageHead
        title="Service & Packages"
        sub="What you promise each customer, split into the three assurance areas."
      />
      {canEdit && (
        <form
          className="card row"
          style={{ gap: 8, alignItems: "flex-end" }}
          onSubmit={create}
        >
          <label className="field grow">
            New package name
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Standard SOC"
              required
            />
          </label>
          <button className="btn btn-primary">Create package</button>
          <div style={{ width: "100%" }}>
            <ErrorNote error={createError} />
          </div>
        </form>
      )}
      <ErrorNote error={error} />
      {!data && !error && <Loading />}
      {data && data.length === 0 && (
        <Empty icon={<Boxes size={22} />} title="No service packages yet">
          A package is the list of approved expectations — what a customer
          should receive. OpsX compares reality against it.
        </Empty>
      )}
      {data?.map((p) => (
        <section key={p.id} className="card stack">
          <div className="page-head">
            <div>
              <h2>
                {p.name} <span className="muted small">v{p.version}</span>
              </h2>
              <p className="muted small">
                {p.customers} customer(s) · {p.expectations.length} expectations
              </p>
            </div>
          </div>
          <div className="row">
            {AREAS.map((a) => {
              const items = p.expectations.filter((e) => e.area === a.key);
              return (
                <div key={a.key} className="grow stack" style={{ gap: 6 }}>
                  <h3>{a.label}</h3>
                  {items.length === 0 && (
                    <p className="muted small">Nothing expected yet.</p>
                  )}
                  {items.map((e) => (
                    <div
                      key={e.id}
                      className="step"
                      style={{ padding: "8px 12px" }}
                    >
                      <span style={{ flex: 1, fontSize: 14 }}>{e.name}</span>
                      {canEdit && (
                        <button
                          className="btn btn-sm"
                          aria-label={`Remove ${e.name}`}
                          onClick={() => removeExp(p, e)}
                        >
                          ✕
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
          {canEdit && <AddExpectation pkg={p} onDone={reload} />}
        </section>
      ))}
    </>
  );
}
