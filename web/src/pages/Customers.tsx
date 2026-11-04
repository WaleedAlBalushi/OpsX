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
import { AssuranceProfile, CustomerTopology } from "./CustomerViews";
import {
  DayStrip,
  Distribution,
  Progress,
  Section,
  Segmented,
  StateBadge,
  Topbar,
  toneOf,
  Verdict,
} from "../kit";
import { useScope } from "../scope";
import {
  typing,
  usePortfolio,
  worstFirst,
  type PortfolioRow,
} from "../portfolio";
import { ago } from "./Baseline";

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

type Filter = "all" | "attention" | "ok" | "setup";
const needsAttention = (r: PortfolioRow) =>
  ["broken", "degraded", "unknown"].includes(r.overall ?? "") ||
  r.issues.open > 0;
const settingUp = (r: PortfolioRow) => !!r.next || !r.overall;
const FILTERS: Record<Filter, (r: PortfolioRow) => boolean> = {
  all: () => true,
  attention: needsAttention,
  ok: (r) => r.overall === "healthy" && r.issues.open === 0,
  setup: settingUp,
};
const AREA_LABEL = {
  telemetry: "Telemetry",
  service: "Service",
  infrastructure: "Infra",
} as const;

const mib = (v: number) =>
  v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2);

// Customers · portfolio. Primary question: "Which customer needs me, and where do I go next?"
// Owner API: GET /api/portfolio (shared with the sidebar and search).
export function Customers() {
  const canEdit = useCanEdit();
  const [adding, setAdding] = useState(false);
  const { rows, error, reload } = usePortfolio();
  const [filter, setFilter] = useState<Filter>("all");
  const [text, setText] = useState("");
  const [sort, setSort] = useState<"worst" | "name" | "licence">("worst");
  const term = text.trim().toLowerCase();
  const list = (rows ?? [])
    .filter(FILTERS[filter])
    .filter(
      (r) =>
        !term ||
        [r.name, r.code, r.ownerTeam ?? "", ...r.packages].some((x) =>
          x.toLowerCase().includes(term),
        ),
    )
    .sort(
      sort === "name"
        ? (a, b) => a.name.localeCompare(b.name)
        : sort === "licence"
          ? (a, b) =>
              (b.licence?.percent ?? -1) - (a.licence?.percent ?? -1) ||
              a.name.localeCompare(b.name)
          : worstFirst,
    );
  const count = (f: Filter) => (rows ?? []).filter(FILTERS[f]).length;
  const by = (c: string | null) =>
    (rows ?? []).filter((r) => r.overall === c).length;
  const overLicence = (rows ?? []).filter(
    (r) => r.licence?.condition === "broken",
  ).length;
  const openIssues = (rows ?? []).reduce((n, r) => n + r.issues.open, 0);

  return (
    <>
      <Topbar crumbs={["Workspace", "Customers"]} />
      <PageHead
        title="Customers"
        sub="Every customer you deliver a managed service to — worst first. Press / to jump to one."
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
          Add a customer, give them a service package, then connect their SIEM.
          Until then OpsX has nothing to check.
        </Empty>
      )}
      {rows && rows.length > 0 && (
        <>
          <Section
            title={`${rows.length} customer${rows.length > 1 ? "s" : ""}`}
            sub="Overall = worst of Telemetry, Service and Infrastructure; stale evidence counts as Unknown"
          >
            <Distribution
              parts={[
                { label: "Broken", n: by("broken"), tone: "bad" },
                { label: "Degraded", n: by("degraded"), tone: "warn" },
                { label: "Unknown", n: by("unknown"), tone: "muted" },
                { label: "Healthy", n: by("healthy"), tone: "ok" },
              ]}
            />
            <div className="row small" style={{ gap: 18 }}>
              <span>
                <strong>{openIssues}</strong>{" "}
                <span className="muted">open issues</span>
              </span>
              <span>
                <strong className={overLicence ? "tone-bad" : undefined}>
                  {overLicence}
                </strong>{" "}
                <span className="muted">over their licence today</span>
              </span>
              <span>
                <strong>{count("setup")}</strong>{" "}
                <span className="muted">
                  still setting up
                  {by(null) ? ` (${by(null)} not checked yet)` : ""}
                </span>
              </span>
            </div>
          </Section>
          <div className="toolbar">
            <Segmented
              label="Show"
              value={filter}
              onChange={setFilter}
              options={[
                { key: "all", label: "All", count: count("all") },
                {
                  key: "attention",
                  label: "Needs attention",
                  count: count("attention"),
                },
                { key: "ok", label: "On promise", count: count("ok") },
                { key: "setup", label: "Setting up", count: count("setup") },
              ]}
            />
            <input
              type="search"
              placeholder="Filter by name, code, package, team…"
              aria-label="Filter customers"
              value={text}
              onChange={(e) => setText(e.target.value)}
              style={{ flex: "1 1 220px", maxWidth: 320 }}
            />
            <select
              aria-label="Sort customers"
              value={sort}
              onChange={(e) => setSort(e.target.value as typeof sort)}
            >
              <option value="worst">Worst first</option>
              <option value="name">Name</option>
              <option value="licence">Licence use today</option>
            </select>
          </div>
          {list.length === 0 && (
            <p className="muted small">No customer matches this view.</p>
          )}
          <div className="custgrid">
            {list.map((r) => (
              <CustomerCard key={r.id} r={r} />
            ))}
          </div>
        </>
      )}
    </>
  );
}

function CustomerCard({ r }: { r: PortfolioRow }) {
  const lic = r.licence;
  return (
    <article className="card custcard">
      <div className="row" style={{ justifyContent: "space-between", gap: 8 }}>
        <Link to={`/customers/${r.id}`} className="nm">
          {r.name}
        </Link>
        <StateBadge
          value={r.overall ?? "none"}
          label={r.overall ? undefined : "Not checked"}
        />
      </div>
      <span className="muted small">
        {r.packages.length ? r.packages.join(", ") : "No package"} · {r.status}{" "}
        · {r.timezone}
      </span>
      <div className="areas">
        {(Object.keys(AREA_LABEL) as Array<keyof typeof AREA_LABEL>).map(
          (k) => (
            <span key={k} className="area">
              <span
                className={`dot bg-${r.areas[k] ? toneOf(r.areas[k]) : "muted"}`}
              />
              {AREA_LABEL[k]}{" "}
              <strong
                className={r.areas[k] ? `tone-${toneOf(r.areas[k])}` : "muted"}
              >
                {r.areas[k]
                  ? r.areas[k]!.charAt(0).toUpperCase() + r.areas[k]!.slice(1)
                  : "—"}
              </strong>
            </span>
          ),
        )}
      </div>
      <div className="stack" style={{ gap: 4 }}>
        <span
          className="row small"
          style={{ justifyContent: "space-between", gap: 8 }}
        >
          <span className="muted">
            Licence today{lic ? ` · ${lic.index}` : ""}
          </span>
          {!lic ? (
            <span className="muted">no allowance approved</span>
          ) : lic.usedMib === null || lic.percent === null ? (
            <span className="muted">not known now</span>
          ) : (
            <span className={`mono tone-${toneOf(lic.condition)}`}>
              {mib(lic.usedMib)} / {mib(lic.approvedMib)} MiB · {lic.percent}%
            </span>
          )}
        </span>
        {lic && lic.percent !== null && (
          <Progress percent={lic.percent} tone={toneOf(lic.condition)} />
        )}
      </div>
      <div className="small">
        {r.issues.worst ? (
          <Link
            to={`/issues/${r.issues.worst.id}`}
            className={`tone-${toneOf(r.issues.worst.condition)}`}
          >
            {r.issues.worst.title}
            {r.issues.open > 1 ? ` · +${r.issues.open - 1} more` : ""}
          </Link>
        ) : (
          <span className="muted">No open issues</span>
        )}
      </div>
      <DayStrip days={r.days} label={`${r.name}, results last 14 days`} />
      <div
        className="row small"
        style={{ justifyContent: "space-between", gap: 8, marginTop: "auto" }}
      >
        {r.next ? (
          <Link to={r.next.to} className="tone-warn">
            Next: {r.next.text} →
          </Link>
        ) : (
          <span className="muted">
            {r.lastEvidence
              ? `evidence ${ago(r.lastEvidence)}`
              : "no evidence yet"}
          </span>
        )}
        <Link className="why-link" to={`/customers/${r.id}`}>
          Open →
        </Link>
      </div>
    </article>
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
      reloadPortfolio();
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
                <select
                  aria-label="Switch customer"
                  value={id}
                  onChange={(e) => navigate(keep(e.target.value))}
                >
                  {order.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name}
                      {x.issues.open ? ` · ${x.issues.open} open` : ""}
                    </option>
                  ))}
                </select>
                <span className="muted small mono">
                  {at + 1}/{order.length}
                </span>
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
            {openIssues > 0 && (
              <Link className="btn btn-primary" to="/issues/situations">
                {openIssues} open situation{openIssues > 1 ? "s" : ""}
              </Link>
            )}
          </>
        }
      />
      <ErrorNote error={error} />
      {me && tab === "profile" && (
        <Verdict
          state={me.overall ?? "unknown"}
          stateLabel={me.overall ? undefined : "Not checked"}
          meta={[me.status, me.timezone]}
          title={
            !me.overall
              ? (me.next?.text ?? "Not checked yet")
              : me.issues.open
                ? `${me.issues.open} open alarm${me.issues.open > 1 ? "s" : ""}${me.issues.worst ? ` · ${me.issues.worst.title}` : ""}`
                : "On promise: every checked area Healthy"
          }
          facts={[
            ...(Object.keys(AREA_LABEL) as Array<keyof typeof AREA_LABEL>).map(
              (k) => ({
                label: AREA_LABEL[k],
                value: me.areas[k]
                  ? me.areas[k]!.charAt(0).toUpperCase() + me.areas[k]!.slice(1)
                  : "Not set",
              }),
            ),
            {
              label: "Licence today",
              value:
                me.licence?.percent != null ? `${me.licence.percent}%` : "—",
              note: me.licence
                ? `of ${me.licence.approvedMib} MiB`
                : "no allowance approved",
            },
            {
              label: "Checks Healthy",
              value: `${me.checks.healthy} of ${me.checks.total}`,
              note: me.checks.unknown
                ? `${me.checks.unknown} unknown`
                : undefined,
            },
          ]}
        />
      )}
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
