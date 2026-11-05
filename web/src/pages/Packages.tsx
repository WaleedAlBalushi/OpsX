import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Boxes, X } from "lucide-react";
import { api } from "../api";
import { useAuth } from "../auth";
import { Empty, ErrorNote, Loading, PageHead, useLoad } from "../ui";
import { Section, StateBadge, Topbar } from "../kit";
import {
  defaultParams,
  expectedText,
  KindInfo,
  Requirement,
  RequirementEditor,
  SERVICE_TABS,
} from "./CatalogParts";

export { SERVICE_TABS };

// Service & Packages (R4 Step A). Services: managed services with measurable requirements. Packages: versioned
// bundles of services. Agreements: every customer's agreement in force and in progress. Templates are drafts until
// published; a published version never changes (edit = a new version). Owner APIs: /api/catalog/*.

export interface Service {
  id: string;
  family_id: string;
  version: number;
  name: string;
  category: string | null;
  description: string | null;
  status: "draft" | "active" | "retired";
  packages: number;
  requirements: Requirement[];
}
export interface Pkg {
  id: string;
  family_id: string;
  name: string;
  version: number;
  description: string | null;
  status: "draft" | "active" | "retired";
  customers: number;
  services: Array<{
    id: string;
    name: string;
    version: number;
    status: string;
    category: string | null;
  }>;
}

const STATUS_TONE: Record<string, string> = {
  draft: "degraded",
  active: "healthy",
  retired: "unknown",
};
export const StatusChip = ({ s }: { s: string }) => (
  <StateBadge
    value={STATUS_TONE[s] ?? "unknown"}
    label={s.charAt(0).toUpperCase() + s.slice(1)}
  />
);
function useLead() {
  const role = useAuth().me?.user.role;
  return role === "admin" || role === "soc_lead";
}

export function Drawer({
  title,
  sub,
  onClose,
  children,
}: {
  title: string;
  sub?: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div
      className="drawer-back"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <aside
        className="drawer"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        style={{ width: "min(760px, 100%)" }}
      >
        <div className="section-head" style={{ flexWrap: "nowrap" }}>
          <div style={{ minWidth: 0, flex: 1 }}>
            <h2>{title}</h2>
            {sub && <p className="muted small">{sub}</p>}
          </div>
          <button
            className="btn btn-sm"
            aria-label="Close"
            onClick={onClose}
            style={{ flex: "none" }}
          >
            <X size={15} />
          </button>
        </div>
        {children}
      </aside>
    </div>
  );
}

// --- Services ----------------------------------------------------------------------------------------------

function ServiceEditor({
  s,
  kinds,
  onClose,
  onSaved,
}: {
  s: Service | null;
  kinds: KindInfo[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(s?.name ?? "");
  const [category, setCategory] = useState(s?.category ?? "");
  const [description, setDescription] = useState(s?.description ?? "");
  const [reqs, setReqs] = useState<Requirement[]>(s?.requirements ?? []);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const body = {
        name,
        category,
        description,
        requirements: reqs.map((r) => ({
          key: r.key,
          kind: r.kind,
          name: r.name,
          params: r.params,
        })),
      };
      if (s) await api.patch(`/catalog/services/${s.id}`, body);
      else await api.post("/catalog/services", body);
      onSaved();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Drawer
      title={s ? `${s.name} · v${s.version} (draft)` : "New service"}
      sub="A managed service and what it must deliver. Each requirement has its own way of being checked."
      onClose={onClose}
    >
      <div className="stack">
        <div className="form">
          <label className="field">
            Name
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Perimeter firewall monitoring"
            />
          </label>
          <label className="field">
            Category <span className="hint">optional</span>
            <input
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              placeholder="Network security"
            />
          </label>
        </div>
        <label className="field">
          Description <span className="hint">optional</span>
          <input
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </label>
        <h3 className="small">Requirements</h3>
        {reqs.length === 0 && (
          <p className="muted small">Add what this service must deliver.</p>
        )}
        {reqs.map((r, i) => (
          <RequirementEditor
            key={r.key ?? `new-${i}`}
            r={r}
            kinds={kinds}
            onChange={(n) => setReqs(reqs.map((x, j) => (j === i ? n : x)))}
            onRemove={() => setReqs(reqs.filter((_, j) => j !== i))}
          />
        ))}
        <div>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() =>
              setReqs([
                ...reqs,
                {
                  kind: "source_count",
                  name: "",
                  params: defaultParams("source_count"),
                },
              ])
            }
          >
            + Add requirement
          </button>
        </div>
        <ErrorNote error={error} />
        <div className="row" style={{ gap: 8, alignItems: "center" }}>
          <button
            className="btn btn-primary"
            disabled={busy || !name.trim()}
            onClick={save}
          >
            {busy ? "Saving…" : "Save draft"}
          </button>
          <span className="muted small">
            A draft is not used anywhere until it is published.
          </span>
        </div>
      </div>
    </Drawer>
  );
}

function useAct(reload: () => void) {
  const [error, setError] = useState<unknown>(null);
  const act = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
      reload();
    } catch (e) {
      setError(e);
    }
  };
  return { error, act };
}

export function CatalogServices() {
  const lead = useLead();
  const d = useLoad(() =>
    api.get<{ kinds: KindInfo[]; services: Service[] }>("/catalog/services"),
  );
  const [editing, setEditing] = useState<Service | "new" | null>(null);
  const { error, act } = useAct(d.reload);
  const services = d.data?.services ?? [];
  const active = services.filter((s) => s.status === "active").length;
  return (
    <>
      <Topbar crumbs={["Service & Packages", "Services"]} tabs={SERVICE_TABS} />
      <PageHead
        title="Services"
        sub="Reusable building blocks: what we deliver and how each requirement is checked."
        actions={
          lead && (
            <button
              className="btn btn-primary"
              onClick={() => setEditing("new")}
            >
              New service
            </button>
          )
        }
      />
      <ErrorNote error={d.error ?? error} />
      {!d.data && !d.error && <Loading />}
      {d.data && services.length === 0 && (
        <Empty icon={<Boxes size={22} />} title="No services yet">
          Create a service and add the requirements it must deliver.
        </Empty>
      )}
      {services.length > 0 && (
        <Section
          title={`${active} active service${active === 1 ? "" : "s"} · ${services.length} version${services.length === 1 ? "" : "s"}`}
          sub="A published version never changes; editing makes a new version. Packages keep the version they use."
        >
          <div className="flush-table">
            <table>
              <thead>
                <tr>
                  <th>Service</th>
                  <th>Version</th>
                  <th>Requirements</th>
                  <th>Used in</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {services.map((s) => (
                  <tr key={s.id}>
                    <td>
                      <strong>{s.name}</strong>
                      <div className="muted small">{s.category ?? "—"}</div>
                    </td>
                    <td>
                      v{s.version} <StatusChip s={s.status} />
                    </td>
                    <td className="small">
                      {s.requirements.map((r) => (
                        <div key={r.key}>
                          {r.name}{" "}
                          <span className="muted">· {expectedText(r)}</span>
                        </div>
                      ))}
                    </td>
                    <td className="small">{s.packages} package(s)</td>
                    <td>
                      {lead && (
                        <span
                          className="row"
                          style={{ gap: 6, flexWrap: "wrap" }}
                        >
                          {s.status === "draft" && (
                            <>
                              <button
                                className="btn btn-sm"
                                onClick={() => setEditing(s)}
                              >
                                Edit
                              </button>
                              <button
                                className="btn btn-sm btn-primary"
                                onClick={() =>
                                  act(() =>
                                    api.post(
                                      `/catalog/services/${s.id}/publish`,
                                    ),
                                  )
                                }
                              >
                                Publish
                              </button>
                            </>
                          )}
                          {s.status !== "draft" &&
                            !services.some(
                              (x) =>
                                x.family_id === s.family_id &&
                                x.status === "draft",
                            ) && (
                              <button
                                className="btn btn-sm"
                                onClick={() =>
                                  act(() =>
                                    api.post(
                                      `/catalog/services/${s.id}/new-version`,
                                    ),
                                  )
                                }
                              >
                                New version
                              </button>
                            )}
                          {s.status === "active" && (
                            <button
                              className="btn btn-sm"
                              onClick={() =>
                                act(() =>
                                  api.post(`/catalog/services/${s.id}/retire`),
                                )
                              }
                            >
                              Retire
                            </button>
                          )}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>
      )}
      {editing && d.data && (
        <ServiceEditor
          s={editing === "new" ? null : editing}
          kinds={d.data.kinds}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            d.reload();
          }}
        />
      )}
    </>
  );
}

// --- Packages ----------------------------------------------------------------------------------------------

// The newest version of each service that is not retired (what new packages and add-ons can use).
export const offerOf = (services: Service[]) =>
  services.filter(
    (s) =>
      s.status !== "retired" &&
      !services.some(
        (x) =>
          x.family_id === s.family_id &&
          x.status !== "retired" &&
          x.version > s.version,
      ),
  );

function PackageEditor({
  p,
  services,
  onClose,
  onSaved,
}: {
  p: Pkg | null;
  services: Service[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(p?.name ?? "");
  const [description, setDescription] = useState(p?.description ?? "");
  const [chosen, setChosen] = useState<string[]>(
    p?.services.map((s) => s.id) ?? [],
  );
  const [error, setError] = useState<unknown>(null);
  const familyOf = (id: string) => services.find((x) => x.id === id)?.family_id;
  const offer = offerOf(services);
  // Services already in the package keep their version even if a newer one exists.
  const pinned = services.filter(
    (s) => chosen.includes(s.id) && !offer.includes(s),
  );
  const save = async () => {
    setError(null);
    try {
      if (p)
        await api.patch(`/catalog/packages/${p.id}`, {
          description,
          serviceIds: chosen,
        });
      else
        await api.post("/catalog/packages", {
          name,
          description,
          serviceIds: chosen,
        });
      onSaved();
    } catch (e) {
      setError(e);
    }
  };
  return (
    <Drawer
      title={p ? `${p.name} · v${p.version} (draft)` : "New package"}
      sub="A bundle of services a customer can take as a base."
      onClose={onClose}
    >
      <div className="stack">
        {!p && (
          <label className="field">
            Name
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Standard SOC"
            />
          </label>
        )}
        <label className="field">
          Description <span className="hint">optional</span>
          <input
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </label>
        <fieldset
          className="stack"
          style={{ gap: 6, border: 0, padding: 0, margin: 0 }}
        >
          <legend className="small" style={{ fontWeight: 600 }}>
            Services in this package
          </legend>
          {offer.length + pinned.length === 0 && (
            <span className="muted small">
              Create services first (Services tab).
            </span>
          )}
          {[...pinned, ...offer].map((s) => (
            <label key={s.id} className="check small">
              <input
                type="checkbox"
                checked={chosen.includes(s.id)}
                onChange={(e) =>
                  setChosen(
                    e.target.checked
                      ? [
                          ...chosen.filter((c) => familyOf(c) !== s.family_id),
                          s.id,
                        ]
                      : chosen.filter((c) => c !== s.id),
                  )
                }
              />{" "}
              <strong>{s.name}</strong> v{s.version}{" "}
              <span className="muted">
                · {s.status} · {s.requirements.length} requirement(s)
              </span>
            </label>
          ))}
        </fieldset>
        <ErrorNote error={error} />
        <div>
          <button
            className="btn btn-primary"
            disabled={!p && !name.trim()}
            onClick={save}
          >
            Save draft
          </button>
        </div>
      </div>
    </Drawer>
  );
}

export function Packages() {
  const lead = useLead();
  const d = useLoad(() => api.get<Pkg[]>("/catalog/packages"));
  const s = useLoad(() =>
    api.get<{ kinds: KindInfo[]; services: Service[] }>("/catalog/services"),
  );
  const [editing, setEditing] = useState<Pkg | "new" | null>(null);
  const { error, act } = useAct(d.reload);
  const pkgs = d.data ?? [];
  return (
    <>
      <Topbar crumbs={["Service & Packages", "Packages"]} tabs={SERVICE_TABS} />
      <PageHead
        title="Packages"
        sub="Bundles of services. A customer agreement uses one as its base and can add more."
        actions={
          lead && (
            <button
              className="btn btn-primary"
              onClick={() => setEditing("new")}
            >
              New package
            </button>
          )
        }
      />
      <ErrorNote error={d.error ?? error} />
      {!d.data && !d.error && <Loading />}
      {d.data && pkgs.length === 0 && (
        <Empty icon={<Boxes size={22} />} title="No packages yet">
          Create services, then bundle them into a package.
        </Empty>
      )}
      {pkgs.length > 0 && (
        <Section
          title={`${pkgs.filter((p) => p.status === "active").length} active package(s)`}
          sub="Agreements keep the exact version they use; moving a customer to a newer version is an agreement change."
        >
          <div className="flush-table">
            <table>
              <thead>
                <tr>
                  <th>Package</th>
                  <th>Version</th>
                  <th>Services</th>
                  <th>Customers</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {pkgs.map((p) => (
                  <tr key={p.id}>
                    <td>
                      <strong>{p.name}</strong>
                      <div className="muted small">{p.description ?? ""}</div>
                    </td>
                    <td>
                      v{p.version} <StatusChip s={p.status} />
                    </td>
                    <td className="small">
                      {p.services.length ? (
                        p.services.map((x) => (
                          <div key={x.id}>
                            {x.name} v{x.version}
                          </div>
                        ))
                      ) : (
                        <span className="muted">none</span>
                      )}
                    </td>
                    <td className="small">{p.customers} in force</td>
                    <td>
                      {lead && (
                        <span
                          className="row"
                          style={{ gap: 6, flexWrap: "wrap" }}
                        >
                          {p.status === "draft" && (
                            <>
                              <button
                                className="btn btn-sm"
                                onClick={() => setEditing(p)}
                              >
                                Edit
                              </button>
                              <button
                                className="btn btn-sm btn-primary"
                                onClick={() =>
                                  act(() =>
                                    api.post(
                                      `/catalog/packages/${p.id}/publish`,
                                    ),
                                  )
                                }
                              >
                                Publish
                              </button>
                            </>
                          )}
                          {p.status !== "draft" &&
                            !pkgs.some(
                              (x) =>
                                x.family_id === p.family_id &&
                                x.status === "draft",
                            ) && (
                              <button
                                className="btn btn-sm"
                                onClick={() =>
                                  act(() =>
                                    api.post(
                                      `/catalog/packages/${p.id}/new-version`,
                                    ),
                                  )
                                }
                              >
                                New version
                              </button>
                            )}
                          {p.status === "active" && (
                            <button
                              className="btn btn-sm"
                              onClick={() =>
                                act(() =>
                                  api.post(`/catalog/packages/${p.id}/retire`),
                                )
                              }
                            >
                              Retire
                            </button>
                          )}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>
      )}
      {editing && s.data && (
        <PackageEditor
          p={editing === "new" ? null : editing}
          services={s.data.services}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            d.reload();
          }}
        />
      )}
    </>
  );
}

// --- Agreements (all customers) ------------------------------------------------------------------------------

interface AgreementRow {
  customer_id: string;
  customer_name: string;
  customer_status: string;
  active_id: string | null;
  active_version: number | null;
  active_from: string | null;
  package_name: string | null;
  package_version: number | null;
  contract_owner_name: string | null;
  pending_id: string | null;
  pending_version: number | null;
  pending_status: string | null;
  pending_from: string | null;
  needs_ops: boolean | null;
  needs_contract: boolean | null;
  ops_done: boolean | null;
  contract_done: boolean | null;
}

export function CatalogAgreements() {
  const d = useLoad(() => api.get<AgreementRow[]>("/catalog/agreements"));
  const rows = d.data ?? [];
  const withActive = rows.filter((r) => r.active_id).length;
  const waiting = rows.filter((r) => r.pending_status === "submitted").length;
  return (
    <>
      <Topbar
        crumbs={["Service & Packages", "Agreements"]}
        tabs={SERVICE_TABS}
      />
      <PageHead
        title="Service agreements"
        sub="What each customer expects: a package, add-ons and their own requirements — versioned and approved."
      />
      <ErrorNote error={d.error} />
      {!d.data && !d.error && <Loading />}
      {d.data && (
        <Section
          title={`${withActive} of ${rows.length} customers with an agreement in force${waiting ? ` · ${waiting} waiting for approval` : ""}`}
          sub="Open a customer to edit its agreement. Expected vs configured vs observed comes with R4 Step B."
        >
          <div className="flush-table">
            <table>
              <thead>
                <tr>
                  <th>Customer</th>
                  <th>In force</th>
                  <th>Contract owner</th>
                  <th>In progress</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.customer_id}>
                    <td>
                      <strong>{r.customer_name}</strong>
                      <div className="muted small">{r.customer_status}</div>
                    </td>
                    <td className="small">
                      {r.active_id ? (
                        <>
                          v{r.active_version} ·{" "}
                          {r.package_name
                            ? `${r.package_name} v${r.package_version}`
                            : "custom"}
                          <div className="muted">
                            since {r.active_from ?? "approval"}
                          </div>
                        </>
                      ) : (
                        <span className="muted">none</span>
                      )}
                    </td>
                    <td className="small">{r.contract_owner_name ?? "—"}</td>
                    <td className="small">
                      {r.pending_status ? (
                        <>
                          v{r.pending_version} · {r.pending_status}
                          {r.pending_status === "submitted" && (
                            <div className="muted">
                              waiting for{" "}
                              {[
                                r.needs_ops && !r.ops_done && "a SOC Lead",
                                r.needs_contract &&
                                  !r.contract_done &&
                                  "the contract owner",
                              ]
                                .filter(Boolean)
                                .join(" and ")}
                            </div>
                          )}
                          {r.pending_status === "approved" && (
                            <div className="muted">
                              effective {r.pending_from}
                            </div>
                          )}
                        </>
                      ) : (
                        <span className="muted">—</span>
                      )}
                    </td>
                    <td>
                      <Link
                        className="why-link"
                        to={`/customers/${r.customer_id}?tab=agreement`}
                      >
                        Open →
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>
      )}
    </>
  );
}
