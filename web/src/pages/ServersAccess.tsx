import { useState, type FormEvent } from "react";
import { api } from "../api";
import { useAuth } from "../auth";
import { KeyValues, Topbar } from "../kit";
import { ErrorNote, Loading, useLoad } from "../ui";
import { DataTable, Drawer, EmptyState, SummaryCards } from "../console/ds";
import { Tag } from "../console/deck";

// Workflow Studio › Servers & access (U3). One question: which servers can workflows run commands on, and through
// which execution connection? Reaching a server is not permission to run anything: what may run is decided per
// command (allow-list, actions, roles). Data comes only from /api/servers and /api/execution-bindings.

export const STUDIO_TABS = (
  on: "workflows" | "servers" | "commands" | "integrations" | "activity",
) => [
  { label: "Workflows", to: "/workflows", active: on === "workflows" },
  {
    label: "Servers & access",
    to: "/workflows/servers",
    active: on === "servers",
  },
  {
    label: "Allowed commands",
    to: "/workflows/commands",
    active: on === "commands",
  },
  {
    label: "API integrations",
    to: "/workflows/integrations",
    active: on === "integrations",
  },
  {
    label: "Approvals & activity",
    to: "/workflows/activity",
    active: on === "activity",
  },
];

interface Route {
  bindingId: string;
  connectionId: string;
  connectionName: string;
  kind: "ssh" | "aws_ssm";
  explicit: boolean;
  usable: boolean;
  why: string;
  checkable: boolean;
  check: {
    status: "ok" | "failed" | "needs_trust";
    detail: string;
    host_key: string | null;
    offered_host_key: string | null;
    checked_at: string;
  } | null;
}
interface Server {
  id: string;
  name: string;
  address: string | null;
  os: "linux" | "windows";
  customer_id: string | null;
  customer_name: string | null;
  environment: string;
  tags: Record<string, string>;
  aws_instance_id: string | null;
  splunk_host: string | null;
  source: string;
  routes: Route[];
  capability: { available: boolean; why: string };
}
interface Selector {
  customerId?: string;
  environment?: string;
  os?: string;
  nameContains?: string;
  tag?: { key: string; value: string };
}
interface BindingRow {
  id: string;
  connection_id: string;
  connection_name: string;
  kind: "ssh" | "aws_ssm";
  connection_status: string | null;
  server_id: string | null;
  server_name: string | null;
  selector: Selector | null;
  priority: number;
  enabled: boolean;
  note: string;
  created_by_name: string | null;
}
interface ExecConn {
  id: string;
  name: string;
  kind: "ssh" | "aws_ssm";
  status: string | null;
  customer_id: string | null;
}
interface Candidates {
  aws: Array<{
    instance_id: string;
    name: string | null;
    region: string;
    state: string | null;
    customer_id: string | null;
    customer: string | null;
  }>;
  splunk: Array<{ host: string; customer_id: string; customer: string }>;
}

const KIND = { ssh: "SSH", aws_ssm: "AWS SSM" } as const;

function ruleText(s: Selector | null, customers: Map<string, string>): string {
  if (!s) return "";
  const parts: string[] = [];
  if (s.customerId)
    parts.push(`customer ${customers.get(s.customerId) ?? s.customerId}`);
  if (s.environment) parts.push(`environment ${s.environment}`);
  if (s.os) parts.push(s.os === "linux" ? "Linux" : "Windows");
  if (s.nameContains) parts.push(`name contains "${s.nameContains}"`);
  if (s.tag?.key) parts.push(`tag ${s.tag.key} = ${s.tag.value}`);
  return parts.join(" · ");
}

export function ServersAccess() {
  const role = useAuth().me?.user.role;
  const lead = role === "admin" || role === "soc_lead";
  const admin = role === "admin";
  const servers = useLoad(() => api.get<Server[]>("/servers"));
  const binds = useLoad(() =>
    api.get<{ bindings: BindingRow[]; connections: ExecConn[] }>(
      "/execution-bindings",
    ),
  );
  const customers = useLoad(() =>
    api.get<Array<{ id: string; name: string }>>("/customers"),
  );
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [binding, setBinding] = useState(false);
  const [q, setQ] = useState("");
  const reload = () => {
    servers.reload();
    binds.reload();
  };
  const cmap = new Map((customers.data ?? []).map((c) => [c.id, c.name]));
  const list = servers.data ?? [];
  const reachable = list.filter((s) => s.capability.available).length;
  const conns = binds.data?.connections ?? [];
  const sel = list.find((s) => s.id === open) ?? null;
  return (
    <>
      <Topbar
        crumbs={["Workflow Studio", "Servers & access"]}
        tabs={STUDIO_TABS("servers")}
      />
      <div className="page stack">
        <div className="page-head">
          <div>
            <h1>Which servers can workflows run commands on?</h1>
            <p className="muted small">
              A server is reached through an execution connection (SSH or AWS
              SSM), never through a monitoring connection. Reaching it doesn't
              allow anything by itself: each command must pass the allow-list.
            </p>
          </div>
          {lead && (
            <button className="btn btn-primary" onClick={() => setAdding(true)}>
              Add servers
            </button>
          )}
        </div>
        <ErrorNote error={servers.error ?? binds.error} />
        {(!servers.data || !binds.data) && !servers.error && !binds.error && (
          <Loading />
        )}
        {servers.data && binds.data && (
          <>
            <SummaryCards
              label="Servers by access"
              value={q}
              onChange={setQ}
              items={[
                { key: "", label: "Servers", count: list.length },
                {
                  key: "yes",
                  label: "Can be reached",
                  count: reachable,
                  tone: "ok",
                },
                {
                  key: "no",
                  label: "Can't be reached",
                  count: list.length - reachable,
                  tone: "warn",
                  note: "each says why",
                },
                {
                  key: "conns",
                  label: "Execution connections",
                  count: conns.length,
                  note: conns.length
                    ? `${conns.filter((c) => c.status === "ok").length} with a passing check`
                    : "add in Setup › Connections",
                },
              ]}
            />
            {list.length === 0 ? (
              <EmptyState
                title="No servers yet"
                action={
                  lead ? (
                    <button className="btn" onClick={() => setAdding(true)}>
                      Add servers
                    </button>
                  ) : undefined
                }
              >
                Add the servers workflows may run commands on, by hand or from
                the AWS instances and Splunk hosts OpsX already knows.
              </EmptyState>
            ) : (
              <DataTable
                rows={
                  q === "yes"
                    ? list.filter((s) => s.capability.available)
                    : q === "no"
                      ? list.filter((s) => !s.capability.available)
                      : list
                }
                rowKey={(s) => s.id}
                onRow={(s) => setOpen(s.id)}
                selected={open}
                rowLabel={(s) => s.name}
                search={(s) =>
                  `${s.name} ${s.address ?? ""} ${s.customer_name ?? ""} ${s.environment} ${s.aws_instance_id ?? ""}`
                }
                searchLabel="Search servers"
                filters={[
                  {
                    key: "customer",
                    label: "Customer",
                    get: (s) => s.customer_name ?? "Shared",
                  },
                  {
                    key: "env",
                    label: "Environment",
                    get: (s) => s.environment || "—",
                  },
                ]}
                columns={[
                  {
                    key: "name",
                    head: "Server",
                    cell: (s) => <span className="mono">{s.name}</span>,
                    sort: (s) => s.name.toLowerCase(),
                  },
                  {
                    key: "customer",
                    head: "Customer",
                    cell: (s) => s.customer_name ?? "Shared",
                  },
                  {
                    key: "env",
                    head: "Environment · OS",
                    cell: (s) =>
                      `${s.environment || "—"} · ${s.os === "linux" ? "Linux" : "Windows"}`,
                  },
                  {
                    key: "where",
                    head: "Address · EC2",
                    cell: (s) => (
                      <span className="mono small">
                        {[s.address, s.aws_instance_id]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    ),
                  },
                  {
                    key: "access",
                    head: "Can run commands",
                    cell: (s) => (
                      <span className="stack" style={{ gap: 2 }}>
                        <Tag tone={s.capability.available ? "ok" : "unk"}>
                          {s.capability.available
                            ? "Reachable"
                            : "Not reachable"}
                        </Tag>
                        <span className="muted small">{s.capability.why}</span>
                      </span>
                    ),
                    sort: (s) => (s.capability.available ? 0 : 1),
                  },
                ]}
              />
            )}
            <Bindings
              rows={binds.data.bindings}
              conns={conns}
              servers={list}
              customers={cmap}
              admin={admin}
              onChange={reload}
              onAdd={() => setBinding(true)}
            />
          </>
        )}
      </div>
      {sel && (
        <ServerDrawer
          s={sel}
          lead={lead}
          admin={admin}
          customers={customers.data ?? []}
          onClose={() => setOpen(null)}
          onChange={reload}
        />
      )}
      {adding && (
        <AddServers
          customers={customers.data ?? []}
          onClose={() => setAdding(false)}
          onDone={() => {
            setAdding(false);
            reload();
          }}
        />
      )}
      {binding && (
        <AddBinding
          conns={conns}
          servers={list}
          customers={customers.data ?? []}
          onClose={() => setBinding(false)}
          onDone={() => {
            setBinding(false);
            reload();
          }}
        />
      )}
    </>
  );
}

function Bindings({
  rows,
  conns,
  servers,
  customers,
  admin,
  onChange,
  onAdd,
}: {
  rows: BindingRow[];
  conns: ExecConn[];
  servers: Server[];
  customers: Map<string, string>;
  admin: boolean;
  onChange: () => void;
  onAdd: () => void;
}) {
  const [error, setError] = useState<unknown>(null);
  const act = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
      onChange();
    } catch (e) {
      setError(e);
    }
  };
  const reach = (b: BindingRow) =>
    servers.filter((s) =>
      s.routes.some((r) => r.bindingId === b.id && r.usable),
    ).length;
  return (
    <section className="card stack">
      <div className="section-head">
        <div>
          <h2>How servers are reached</h2>
          <p className="muted small">
            Each line binds an execution connection to one server or to a rule.
            A server uses the first line that works: its own binding first, then
            rules by priority (lower first). Only admins change these.
          </p>
        </div>
        {admin && conns.length > 0 && (
          <button className="btn" onClick={onAdd}>
            Add binding
          </button>
        )}
      </div>
      <ErrorNote error={error} />
      {conns.length === 0 && (
        <EmptyState title="No execution connection yet">
          An admin adds an SSH or AWS SSM connection in Setup › Connections.
          Monitoring connections (Splunk, AWS read) can't run commands.
        </EmptyState>
      )}
      {conns.length > 0 && rows.length === 0 && (
        <p className="muted small">No binding yet: no server can be reached.</p>
      )}
      {rows.length > 0 && (
        <div className="flush-table">
          <table>
            <thead>
              <tr>
                <th>Connection</th>
                <th>Applies to</th>
                <th>Priority</th>
                <th>Reaches now</th>
                <th>State</th>
                {admin && <th />}
              </tr>
            </thead>
            <tbody>
              {rows.map((b) => (
                <tr key={b.id}>
                  <td>
                    {b.connection_name}{" "}
                    <span className="muted small">· {KIND[b.kind]}</span>
                    {b.connection_status !== "ok" && (
                      <div className="muted small">
                        Check not passed ({b.connection_status ?? "not tested"})
                      </div>
                    )}
                  </td>
                  <td>
                    {b.server_id ? (
                      <span className="mono">{b.server_name}</span>
                    ) : (
                      ruleText(b.selector, customers)
                    )}
                  </td>
                  <td>{b.server_id ? "own" : b.priority}</td>
                  <td>{reach(b)} server(s)</td>
                  <td>
                    <Tag tone={b.enabled ? "ok" : "unk"}>
                      {b.enabled ? "On" : "Off"}
                    </Tag>
                  </td>
                  {admin && (
                    <td className="row" style={{ gap: 6 }}>
                      <button
                        className="btn btn-sm"
                        onClick={() =>
                          act(() =>
                            api.post(`/execution-bindings/${b.id}/enabled`, {
                              enabled: !b.enabled,
                            }),
                          )
                        }
                      >
                        {b.enabled ? "Switch off" : "Switch on"}
                      </button>
                      <button
                        className="btn btn-sm"
                        onClick={() => {
                          if (
                            confirm(
                              "Remove this binding? Servers it reached can no longer be reached through it.",
                            )
                          )
                            void act(() =>
                              api.del(`/execution-bindings/${b.id}`),
                            );
                        }}
                      >
                        Remove
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function ServerDrawer({
  s,
  lead,
  admin,
  customers,
  onClose,
  onChange,
}: {
  s: Server;
  lead: boolean;
  admin: boolean;
  customers: Array<{ id: string; name: string }>;
  onClose: () => void;
  onChange: () => void;
}) {
  const [edit, setEdit] = useState(false);
  const [error, setError] = useState<unknown>(null);
  return (
    <Drawer
      title={s.name}
      sub={`${s.customer_name ?? "Shared"} · ${s.environment || "no environment"} · ${s.os === "linux" ? "Linux" : "Windows"}`}
      onClose={onClose}
      actions={
        lead && (
          <>
            <button className="btn btn-sm" onClick={() => setEdit(!edit)}>
              {edit ? "Cancel" : "Edit"}
            </button>
            <button
              className="btn btn-sm"
              onClick={async () => {
                if (
                  !confirm(
                    `Remove ${s.name}? Its own bindings and agent set-ups are removed too. Nothing on the server changes.`,
                  )
                )
                  return;
                try {
                  await api.del(`/servers/${s.id}`);
                  onClose();
                  onChange();
                } catch (e) {
                  setError(e);
                }
              }}
            >
              Remove
            </button>
          </>
        )
      }
    >
      <ErrorNote error={error} />
      {edit ? (
        <ServerForm
          initial={s}
          customers={customers}
          onSave={async (body) => {
            await api.put(`/servers/${s.id}`, body);
            setEdit(false);
            onChange();
          }}
        />
      ) : (
        <div className="stack">
          <div>
            <span className="dk-label">Can run commands</span>
            <p>
              <Tag tone={s.capability.available ? "ok" : "unk"}>
                {s.capability.available ? "Reachable" : "Not reachable"}
              </Tag>{" "}
              {s.capability.why}
            </p>
          </div>
          <div>
            <span className="dk-label">Ways to reach it, best first</span>
            {s.routes.length === 0 ? (
              <p className="muted small">No binding applies to this server.</p>
            ) : (
              <ol className="sa-routes">
                {s.routes.map((r) => (
                  <RouteLine
                    key={r.bindingId}
                    s={s}
                    r={r}
                    lead={lead}
                    admin={admin}
                    onChange={onChange}
                  />
                ))}
              </ol>
            )}
          </div>
          <KeyValues
            rows={[
              ["Address", <span className="mono">{s.address ?? "—"}</span>],
              [
                "EC2 instance",
                <span className="mono">{s.aws_instance_id ?? "—"}</span>,
              ],
              [
                "Splunk host name",
                <span className="mono">{s.splunk_host ?? "—"}</span>,
              ],
              [
                "Tags",
                Object.entries(s.tags)
                  .map(([k, v]) => `${k} = ${v}`)
                  .join(" · ") || "—",
              ],
              [
                "Added from",
                s.source === "aws"
                  ? "AWS inventory"
                  : s.source === "splunk"
                    ? "Splunk hosts"
                    : "by hand",
              ],
            ]}
          />
        </div>
      )}
    </Drawer>
  );
}

type ServerBody = Record<string, unknown>;

function ServerForm({
  initial,
  customers,
  onSave,
}: {
  initial?: Partial<Server>;
  customers: Array<{ id: string; name: string }>;
  onSave: (b: ServerBody) => Promise<void>;
}) {
  const [f, setF] = useState({
    name: initial?.name ?? "",
    address: initial?.address ?? "",
    os: initial?.os ?? "linux",
    customerId: initial?.customer_id ?? "",
    environment: initial?.environment ?? "",
    awsInstanceId: initial?.aws_instance_id ?? "",
    splunkHost: initial?.splunk_host ?? "",
    tags: Object.entries(initial?.tags ?? {})
      .map(([k, v]) => `${k}=${v}`)
      .join(", "),
  });
  const [error, setError] = useState<unknown>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const tags = Object.fromEntries(
        f.tags
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean)
          .map((t) => [
            t.split("=")[0]!.trim(),
            t.slice(t.indexOf("=") + 1).trim(),
          ]),
      );
      await onSave({
        ...f,
        address: f.address || undefined,
        customerId: f.customerId || undefined,
        awsInstanceId: f.awsInstanceId || undefined,
        splunkHost: f.splunkHost || undefined,
        tags,
        source: initial?.source ?? "manual",
      });
    } catch (err) {
      setError(err);
    }
  };
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) =>
    setF({ ...f, [k]: e.target.value });
  return (
    <form className="stack" onSubmit={submit}>
      <div className="form">
        <label className="field">
          Name
          <input value={f.name} onChange={set("name")} required />
        </label>
        <label className="field">
          Customer
          <select value={f.customerId} onChange={set("customerId")}>
            <option value="">Shared</option>
            {customers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          Address <span className="hint">for SSH: hostname or IP</span>
          <input value={f.address} onChange={set("address")} />
        </label>
        <label className="field">
          EC2 instance ID <span className="hint">for SSM</span>
          <input
            value={f.awsInstanceId}
            onChange={set("awsInstanceId")}
            placeholder="i-0123456789abcdef0"
          />
        </label>
        <label className="field">
          OS
          <select value={f.os} onChange={set("os")}>
            <option value="linux">Linux</option>
            <option value="windows">Windows</option>
          </select>
        </label>
        <label className="field">
          Environment <span className="hint">e.g. production, lab</span>
          <input value={f.environment} onChange={set("environment")} />
        </label>
        <label className="field">
          Tags <span className="hint">role=web, team=soc</span>
          <input value={f.tags} onChange={set("tags")} />
        </label>
        <label className="field">
          Splunk host name{" "}
          <span className="hint">optional, links to Telemetry</span>
          <input value={f.splunkHost} onChange={set("splunkHost")} />
        </label>
      </div>
      <ErrorNote error={error} />
      <div>
        <button className="btn btn-primary">Save server</button>
      </div>
    </form>
  );
}

function AddServers({
  customers,
  onClose,
  onDone,
}: {
  customers: Array<{ id: string; name: string }>;
  onClose: () => void;
  onDone: () => void;
}) {
  const cands = useLoad(() => api.get<Candidates>("/servers/candidates"));
  const [error, setError] = useState<unknown>(null);
  const [added, setAdded] = useState<Set<string>>(new Set());
  const add = async (key: string, body: ServerBody) => {
    setError(null);
    try {
      await api.post("/servers", body);
      setAdded(new Set([...added, key]));
    } catch (e) {
      setError(e);
    }
  };
  return (
    <Drawer
      title="Add servers"
      sub="By hand, or from what OpsX already knows"
      onClose={added.size ? onDone : onClose}
    >
      <ErrorNote error={error ?? cands.error} />
      <details open>
        <summary>
          <strong>By hand</strong>
        </summary>
        <ServerForm
          customers={customers}
          onSave={async (b) => {
            await api.post("/servers", b);
            onDone();
          }}
        />
      </details>
      {!cands.data && !cands.error && <Loading />}
      {cands.data && (
        <>
          <details open={cands.data.aws.length > 0}>
            <summary>
              <strong>AWS instances</strong>{" "}
              <span className="muted small">
                ({cands.data.aws.length} not added yet)
              </span>
            </summary>
            {cands.data.aws.length === 0 && (
              <p className="muted small">
                None: every known instance is added, or no AWS account is
                connected.
              </p>
            )}
            <ul className="dk-lines">
              {cands.data.aws.map((a) => (
                <li key={a.instance_id}>
                  <span className="mono">{a.name ?? a.instance_id}</span>
                  <span className="muted small">
                    {a.instance_id} · {a.region} · {a.state ?? "?"} ·{" "}
                    {a.customer ?? "Shared"}
                  </span>
                  <button
                    className="btn btn-sm"
                    disabled={added.has(a.instance_id)}
                    onClick={() =>
                      add(a.instance_id, {
                        name: a.name ?? a.instance_id,
                        awsInstanceId: a.instance_id,
                        customerId: a.customer_id ?? undefined,
                        source: "aws",
                      })
                    }
                  >
                    {added.has(a.instance_id) ? "Added" : "Add"}
                  </button>
                </li>
              ))}
            </ul>
            <p className="muted small">
              Added from AWS without an address: reachable through SSM, or add
              an address for SSH.
            </p>
          </details>
          <details>
            <summary>
              <strong>Splunk hosts</strong>{" "}
              <span className="muted small">
                ({cands.data.splunk.length} not added yet)
              </span>
            </summary>
            <p className="muted small">
              The name Splunk reports isn't always a reachable address. It is
              used as the address; check it before binding SSH.
            </p>
            <ul className="dk-lines">
              {cands.data.splunk.map((h) => {
                const k = `${h.customer_id}|${h.host}`;
                return (
                  <li key={k}>
                    <span className="mono">{h.host}</span>
                    <span className="muted small">{h.customer}</span>
                    <button
                      className="btn btn-sm"
                      disabled={added.has(k)}
                      onClick={() =>
                        add(k, {
                          name: h.host,
                          address: h.host,
                          splunkHost: h.host,
                          customerId: h.customer_id,
                          source: "splunk",
                        })
                      }
                    >
                      {added.has(k) ? "Added" : "Add"}
                    </button>
                  </li>
                );
              })}
            </ul>
          </details>
        </>
      )}
    </Drawer>
  );
}

function AddBinding({
  conns,
  servers,
  customers,
  onClose,
  onDone,
}: {
  conns: ExecConn[];
  servers: Server[];
  customers: Array<{ id: string; name: string }>;
  onClose: () => void;
  onDone: () => void;
}) {
  const [f, setF] = useState({
    connectionId: conns[0]?.id ?? "",
    mode: "rule" as "rule" | "server",
    serverId: "",
    customerId: "",
    environment: "",
    os: "",
    nameContains: "",
    tagKey: "",
    tagValue: "",
    priority: 100,
    note: "",
  });
  const [error, setError] = useState<unknown>(null);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) =>
    setF({ ...f, [k]: e.target.value });
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await api.post("/execution-bindings", {
        connectionId: f.connectionId,
        serverId: f.mode === "server" ? f.serverId : undefined,
        selector:
          f.mode === "rule"
            ? {
                customerId: f.customerId || undefined,
                environment: f.environment || undefined,
                os: f.os || undefined,
                nameContains: f.nameContains || undefined,
                tag: f.tagKey
                  ? { key: f.tagKey, value: f.tagValue }
                  : undefined,
              }
            : undefined,
        priority: Number(f.priority) || 100,
        note: f.note || undefined,
      });
      onDone();
    } catch (err) {
      setError(err);
    }
  };
  return (
    <Drawer
      title="Add binding"
      sub="Which servers this execution connection may reach"
      onClose={onClose}
    >
      <form className="stack" onSubmit={submit}>
        <div className="form">
          <label className="field">
            Execution connection
            <select
              value={f.connectionId}
              onChange={set("connectionId")}
              required
            >
              {conns.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} · {KIND[c.kind]}
                  {c.status !== "ok" ? " (check not passed)" : ""}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            Applies to
            <select value={f.mode} onChange={set("mode")}>
              <option value="rule">Servers matching a rule</option>
              <option value="server">One server</option>
            </select>
          </label>
          {f.mode === "server" ? (
            <label className="field">
              Server
              <select value={f.serverId} onChange={set("serverId")} required>
                <option value="">Choose…</option>
                {servers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} · {s.customer_name ?? "Shared"}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <>
              <label className="field">
                Customer
                <select value={f.customerId} onChange={set("customerId")}>
                  <option value="">Any</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                Environment
                <input value={f.environment} onChange={set("environment")} />
              </label>
              <label className="field">
                OS
                <select value={f.os} onChange={set("os")}>
                  <option value="">Any</option>
                  <option value="linux">Linux</option>
                  <option value="windows">Windows</option>
                </select>
              </label>
              <label className="field">
                Name contains
                <input value={f.nameContains} onChange={set("nameContains")} />
              </label>
              <label className="field">
                Tag key
                <input value={f.tagKey} onChange={set("tagKey")} />
              </label>
              <label className="field">
                Tag value
                <input value={f.tagValue} onChange={set("tagValue")} />
              </label>
              <label className="field">
                Priority{" "}
                <span className="hint">1–1000, lower is tried first</span>
                <input
                  type="number"
                  min={1}
                  max={1000}
                  value={f.priority}
                  onChange={set("priority")}
                />
              </label>
            </>
          )}
          <label className="field">
            Note <span className="hint">why this access exists</span>
            <input value={f.note} onChange={set("note")} />
          </label>
        </div>
        <p className="muted small">
          A rule needs at least one condition. A connection that belongs to a
          customer never reaches another customer's servers.
        </p>
        <ErrorNote error={error} />
        <div>
          <button className="btn btn-primary">Save binding</button>
        </div>
      </form>
    </Drawer>
  );
}

// One way to reach a server, with its own check: Check access (SOC lead, admin), and trusting the SSH host key the
// server presented (admin), which pins it and checks again.
function RouteLine({
  s,
  r,
  lead,
  admin,
  onChange,
}: {
  s: Server;
  r: Route;
  lead: boolean;
  admin: boolean;
  onChange: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const act = async (path: string, body: Record<string, unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await api.post(path, body);
      onChange();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  const offered =
    r.check?.status === "needs_trust" ? r.check.offered_host_key : null;
  return (
    <li>
      <div
        className="row"
        style={{ gap: 8, alignItems: "baseline", flexWrap: "wrap" }}
      >
        <Tag
          tone={r.usable ? "ok" : r.check?.status === "failed" ? "bad" : "unk"}
        >
          {r.usable ? "Works" : "Can't"}
        </Tag>
        <span>{r.why}</span>
      </div>
      {r.check?.status === "ok" && (
        <p className="muted small">{r.check.detail}</p>
      )}
      {offered && (
        <p className="small">
          Host key presented: <span className="mono">{offered}</span>. Compare
          it with the server (
          <span className="mono">
            ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub
          </span>
          ) before trusting it.
        </p>
      )}
      <div className="row" style={{ gap: 6 }}>
        {lead && r.checkable && (
          <button
            className="btn btn-sm"
            disabled={busy}
            onClick={() =>
              act(`/servers/${s.id}/check`, { connectionId: r.connectionId })
            }
          >
            {busy
              ? "Checking…"
              : r.check
                ? "Check access again"
                : "Check access"}
          </button>
        )}
        {admin && offered && (
          <button
            className="btn btn-sm"
            disabled={busy}
            onClick={() =>
              act(`/servers/${s.id}/trust-host-key`, {
                connectionId: r.connectionId,
                fingerprint: offered,
              })
            }
          >
            Trust this host key
          </button>
        )}
      </div>
      <ErrorNote error={error} />
    </li>
  );
}

// Policy of an allowed command or an integration package (U7): the lowest role of the person who starts the run,
// and whether every use waits for a SOC lead or admin. Everyone sees it; SOC leads and admins change it.
const ROLE_LABEL: Record<string, string> = {
  engineer: "Engineers and up",
  soc_lead: "SOC leads and admins",
  admin: "Admins only",
};
export function PolicyControl({
  minRole,
  needsApproval,
  canEdit,
  path,
  onDone,
}: {
  minRole: string;
  needsApproval: boolean;
  canEdit: boolean;
  path: string;
  onDone: () => void;
}) {
  const [error, setError] = useState<unknown>(null);
  const save = async (body: { minRole: string; needsApproval: boolean }) => {
    setError(null);
    try {
      await api.post(path, body);
      onDone();
    } catch (e) {
      setError(e);
    }
  };
  if (!canEdit)
    return (
      <span className="small">
        {ROLE_LABEL[minRole] ?? minRole}
        {needsApproval ? " · each use approved" : ""}
      </span>
    );
  return (
    <span
      className="row"
      style={{ gap: 6, alignItems: "center", flexWrap: "wrap" }}
    >
      <select
        aria-label="Who may use it"
        value={minRole}
        onChange={(e) => save({ minRole: e.target.value, needsApproval })}
      >
        {Object.entries(ROLE_LABEL).map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
      <label className="check small">
        <input
          type="checkbox"
          checked={needsApproval}
          onChange={(e) => save({ minRole, needsApproval: e.target.checked })}
        />{" "}
        Each use approved
      </label>
      <ErrorNote error={error} />
    </span>
  );
}
