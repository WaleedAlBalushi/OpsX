import { useState, type FormEvent, type ReactNode } from "react";
import { api } from "../../api";
import { useAuth } from "../../auth";
import { useLoad } from "../../ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { EmptyNote, ErrorBlock, FilterChips, LoadingBlock, Section } from "../page";
import { StatusBadge, type Tone } from "../status";
import { AutomationFrame } from "./Automation";

// Automation Studio · Servers & access (V3). "Which servers can workflows run commands on, and through which
// execution connection?" Reaching a server allows nothing by itself: every command must pass the allow-list.
// Owner APIs: /api/servers, /api/servers/candidates, /api/execution-bindings, /api/customers. Writes are role-checked
// and audited by the API (servers: SOC lead or admin; bindings and host keys: admin). Sheets are non-modal (CSP).

interface Route {
  bindingId: string;
  connectionId: string;
  connectionName: string;
  kind: "ssh" | "aws_ssm";
  explicit: boolean;
  usable: boolean;
  why: string;
  checkable: boolean;
  check: { status: "ok" | "failed" | "needs_trust"; detail: string; host_key: string | null; offered_host_key: string | null; checked_at: string } | null;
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
  aws: Array<{ instance_id: string; name: string | null; region: string; state: string | null; customer_id: string | null; customer: string | null }>;
  splunk: Array<{ host: string; customer_id: string; customer: string }>;
}
type Customer = { id: string; name: string };
type Body = Record<string, unknown>;

const KIND = { ssh: "SSH", aws_ssm: "AWS SSM" } as const;
const SOURCE: Record<string, string> = { aws: "AWS inventory", splunk: "Splunk hosts" };
const selectCls = "h-9 w-full rounded-md border bg-transparent px-2 text-sm";

function ruleText(s: Selector | null, customers: Map<string, string>): string {
  if (!s) return "";
  const parts: string[] = [];
  if (s.customerId) parts.push(`customer ${customers.get(s.customerId) ?? s.customerId}`);
  if (s.environment) parts.push(`environment ${s.environment}`);
  if (s.os) parts.push(s.os === "linux" ? "Linux" : "Windows");
  if (s.nameContains) parts.push(`name contains "${s.nameContains}"`);
  if (s.tag?.key) parts.push(`tag ${s.tag.key} = ${s.tag.value}`);
  return parts.join(" · ");
}

function Field({ label, hint, children, wide }: { label: string; hint?: string; children: ReactNode; wide?: boolean }) {
  return (
    <label className={cn("grid gap-1.5 text-sm", wide && "sm:col-span-2")}>
      <span className="font-medium">
        {label} {hint && <span className="font-normal text-muted-foreground">· {hint}</span>}
      </span>
      {children}
    </label>
  );
}

export function ServersAccessPage() {
  const role = useAuth().me?.user.role;
  const lead = role === "admin" || role === "soc_lead";
  const admin = role === "admin";
  const servers = useLoad(() => api.get<Server[]>("/servers"));
  const binds = useLoad(() => api.get<{ bindings: BindingRow[]; connections: ExecConn[] }>("/execution-bindings"));
  const customers = useLoad(() => api.get<Customer[]>("/customers"));
  const [open, setOpen] = useState<string | null>(null);
  const [sheet, setSheet] = useState<"add" | "bind" | null>(null);
  const [state, setState] = useState("");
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
  const needle = q.trim().toLowerCase();
  const shown = list.filter(
    (s) =>
      (state === "yes" ? s.capability.available : state === "no" ? !s.capability.available : true) &&
      (!needle || `${s.name} ${s.address ?? ""} ${s.customer_name ?? ""} ${s.environment} ${s.aws_instance_id ?? ""}`.toLowerCase().includes(needle)),
  );
  const cards: Array<[string, string, number, Tone | undefined, string]> = [
    ["", "Servers", list.length, undefined, "select to show all"],
    ["yes", "Can be reached", reachable, reachable ? "ok" : undefined, "select to filter"],
    ["no", "Can't be reached", list.length - reachable, list.length - reachable ? "warn" : undefined, "each says why"],
  ];
  return (
    <AutomationFrame
      title={servers.data ? (list.length ? `${reachable} of ${list.length} servers can be reached` : "Servers & access") : "Servers & access"}
      sub="Which servers can workflows run commands on? A server is reached through an execution connection (SSH or AWS SSM), never a monitoring connection. Reaching it allows nothing by itself: each command must pass the allow-list."
      actions={lead && <Button size="sm" onClick={() => setSheet("add")}>Add servers</Button>}
    >
      <ErrorBlock error={servers.error ?? binds.error} what="servers" />
      {(!servers.data || !binds.data) && !servers.error && !binds.error && <LoadingBlock rows={5} />}
      {servers.data && binds.data && (
        <>
          {/* Filter chips, then the execution connections as one line (they reach the servers; they are not a filter). */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            {list.length > 0 ? <FilterChips label="Reachability" value={state} onChange={setState} options={cards.map(([k, l, n, t]) => ({ key: k, label: k ? l : "All", count: n, tone: t }))} /> : <span />}
            <span className="text-sm text-muted-foreground">
              Execution connections: <span className="font-medium text-foreground tabular-nums">{conns.length}</span>
              {conns.length ? ` · ${conns.filter((c) => c.status === "ok").length} with a passing check` : " · an admin adds them in Connections"}
            </span>
          </div>
          {list.length === 0 ? (
            <EmptyNote title="No servers yet" action={lead && <Button size="sm" variant="outline" onClick={() => setSheet("add")}>Add servers</Button>}>
              Add the servers workflows may run commands on, by hand or from the AWS instances and Splunk hosts OpsX already knows.
            </EmptyNote>
          ) : (
            <Section
              title="Servers"
              description={`${shown.length} of ${list.length} · select a server for how it is reached`}
              action={<Input className="h-8 w-56" aria-label="Search servers" placeholder="Search servers" value={q} onChange={(e) => setQ(e.target.value)} />}
              flush
            >
              {shown.length === 0 ? (
                <p className="px-5 text-sm text-muted-foreground">Nothing matches this filter.</p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="pl-5">Server</TableHead>
                      <TableHead>Customer</TableHead>
                      <TableHead>Environment · OS</TableHead>
                      <TableHead>Address · EC2</TableHead>
                      <TableHead className="pr-5">Can run commands</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {shown.map((s) => (
                      <TableRow key={s.id} data-state={open === s.id ? "selected" : undefined}>
                        <TableCell className="pl-5">
                          <button type="button" className="font-mono text-sm text-primary hover:underline" onClick={() => setOpen(s.id)}>{s.name}</button>
                        </TableCell>
                        <TableCell className="text-sm">{s.customer_name ?? "Shared"}</TableCell>
                        <TableCell className="text-sm">{s.environment || "—"} · {s.os === "linux" ? "Linux" : "Windows"}</TableCell>
                        <TableCell className="font-mono text-xs">{[s.address, s.aws_instance_id].filter(Boolean).join(" · ") || "—"}</TableCell>
                        <TableCell className="max-w-80 pr-5 whitespace-normal">
                          <StatusBadge tone={s.capability.available ? "ok" : "unk"} label={s.capability.available ? "Reachable" : "Not reachable"} />
                          <div className="mt-1 text-xs text-muted-foreground">{s.capability.why}</div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </Section>
          )}
          <Bindings rows={binds.data.bindings} conns={conns} servers={list} customers={cmap} admin={admin} onChange={reload} onAdd={() => setSheet("bind")} />
        </>
      )}
      <Sheet open={!!sel} onOpenChange={(o) => !o && setOpen(null)} modal={false}>
        <SheetContent className="w-full overflow-y-auto sm:max-w-lg">
          {sel && <ServerDetail key={sel.id} s={sel} lead={lead} admin={admin} customers={customers.data ?? []} onRemoved={() => { setOpen(null); reload(); }} onChange={reload} />}
        </SheetContent>
      </Sheet>
      <Sheet open={sheet === "add"} onOpenChange={(o) => !o && setSheet(null)} modal={false}>
        <SheetContent className="w-full overflow-y-auto sm:max-w-lg">{sheet === "add" && <AddServers customers={customers.data ?? []} onChange={reload} onDone={() => { setSheet(null); reload(); }} />}</SheetContent>
      </Sheet>
      <Sheet open={sheet === "bind"} onOpenChange={(o) => !o && setSheet(null)} modal={false}>
        <SheetContent className="w-full overflow-y-auto sm:max-w-lg">{sheet === "bind" && <AddBinding conns={conns} servers={list} customers={customers.data ?? []} onDone={() => { setSheet(null); reload(); }} />}</SheetContent>
      </Sheet>
    </AutomationFrame>
  );
}

function Bindings({ rows, conns, servers, customers, admin, onChange, onAdd }: { rows: BindingRow[]; conns: ExecConn[]; servers: Server[]; customers: Map<string, string>; admin: boolean; onChange: () => void; onAdd: () => void }) {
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
  const reach = (b: BindingRow) => servers.filter((s) => s.routes.some((r) => r.bindingId === b.id && r.usable)).length;
  return (
    <Section
      title="How servers are reached"
      description="Each line binds an execution connection to one server or to a rule. A server uses the first line that works: its own binding first, then rules by priority (lower first). Only admins change these."
      action={admin && conns.length > 0 && <Button size="sm" variant="outline" onClick={onAdd}>Add binding</Button>}
      flush
    >
      <div className="space-y-3">
        <div className="px-5"><ErrorBlock error={error} what="the binding" /></div>
        {conns.length === 0 && (
          <div className="px-5">
            <EmptyNote title="No execution connection yet">An admin adds an SSH or AWS SSM connection in Connections. Monitoring connections (Splunk, AWS read) can't run commands.</EmptyNote>
          </div>
        )}
        {conns.length > 0 && rows.length === 0 && <p className="px-5 text-sm text-muted-foreground">No binding yet: no server can be reached.</p>}
        {rows.length > 0 && (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-5">Connection</TableHead>
                <TableHead>Applies to</TableHead>
                <TableHead>Priority</TableHead>
                <TableHead>Reaches now</TableHead>
                <TableHead className={cn(!admin && "pr-5")}>State</TableHead>
                {admin && <TableHead className="pr-5 text-right">Actions</TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((b) => {
                const n = reach(b);
                return (
                  <TableRow key={b.id}>
                    <TableCell className="pl-5 whitespace-normal">
                      <span className="text-sm">{b.connection_name}</span> <span className="text-xs text-muted-foreground">· {KIND[b.kind]}</span>
                      {b.connection_status !== "ok" && <div className="text-xs text-muted-foreground">Check not passed ({b.connection_status ?? "not tested"})</div>}
                    </TableCell>
                    <TableCell className="max-w-80 text-sm whitespace-normal">{b.server_id ? <span className="font-mono">{b.server_name}</span> : ruleText(b.selector, customers)}</TableCell>
                    <TableCell className="text-sm">{b.server_id ? "own" : b.priority}</TableCell>
                    <TableCell className="text-sm">{n} server{n === 1 ? "" : "s"}</TableCell>
                    <TableCell className={cn(!admin && "pr-5")}><StatusBadge tone={b.enabled ? "ok" : "unk"} label={b.enabled ? "On" : "Off"} /></TableCell>
                    {admin && (
                      <TableCell className="pr-5 text-right">
                        <span className="inline-flex gap-1.5">
                          <Button size="sm" variant="outline" onClick={() => act(() => api.post(`/execution-bindings/${b.id}/enabled`, { enabled: !b.enabled }))}>{b.enabled ? "Switch off" : "Switch on"}</Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => {
                              if (confirm("Remove this binding? Servers it reached can no longer be reached through it.")) void act(() => api.del(`/execution-bindings/${b.id}`));
                            }}
                          >
                            Remove
                          </Button>
                        </span>
                      </TableCell>
                    )}
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </div>
    </Section>
  );
}

function ServerDetail({ s, lead, admin, customers, onRemoved, onChange }: { s: Server; lead: boolean; admin: boolean; customers: Customer[]; onRemoved: () => void; onChange: () => void }) {
  const [edit, setEdit] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const remove = async () => {
    if (!confirm(`Remove ${s.name}? Its own bindings and agent set-ups (files, recovery, Splunk) are removed too. Nothing on the server changes.`)) return;
    setError(null);
    try {
      await api.del(`/servers/${s.id}`);
      onRemoved();
    } catch (e) {
      setError(e);
    }
  };
  const facts: Array<[string, ReactNode]> = [
    ["Address", <span className="font-mono">{s.address ?? "—"}</span>],
    ["EC2 instance", <span className="font-mono">{s.aws_instance_id ?? "—"}</span>],
    ["Splunk host name", <span className="font-mono">{s.splunk_host ?? "—"}</span>],
    ["Tags", Object.entries(s.tags).map(([k, v]) => `${k} = ${v}`).join(" · ") || "—"],
    ["Added from", SOURCE[s.source] ?? "by hand"],
  ];
  return (
    <>
      <SheetHeader>
        <SheetTitle className="font-mono">{s.name}</SheetTitle>
        <SheetDescription>{s.customer_name ?? "Shared"} · {s.environment || "no environment"} · {s.os === "linux" ? "Linux" : "Windows"}</SheetDescription>
        {lead && (
          <div className="flex gap-2 pt-2">
            <Button size="sm" variant="outline" onClick={() => setEdit(!edit)}>{edit ? "Cancel" : "Edit"}</Button>
            <Button size="sm" variant="ghost" onClick={remove}>Remove</Button>
          </div>
        )}
      </SheetHeader>
      <div className="space-y-5 px-4 pb-6">
        <ErrorBlock error={error} what="the server" />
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
          <>
            <div className="space-y-1.5">
              <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Can run commands</h3>
              <p className="flex flex-wrap items-center gap-2 text-sm">
                <StatusBadge tone={s.capability.available ? "ok" : "unk"} label={s.capability.available ? "Reachable" : "Not reachable"} /> {s.capability.why}
              </p>
            </div>
            <div className="space-y-1.5">
              <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Ways to reach it, best first</h3>
              {s.routes.length === 0 ? (
                <p className="text-sm text-muted-foreground">No binding applies to this server.</p>
              ) : (
                <ol className="divide-y rounded-lg border">
                  {s.routes.map((r) => <RouteLine key={r.bindingId} s={s} r={r} lead={lead} admin={admin} onChange={onChange} />)}
                </ol>
              )}
            </div>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
              {facts.map(([k, v]) => (
                <div key={k} className="contents">
                  <dt className="text-muted-foreground">{k}</dt>
                  <dd className="min-w-0 break-words">{v}</dd>
                </div>
              ))}
            </dl>
          </>
        )}
      </div>
    </>
  );
}

// One way to reach a server, with its own check: Check access (SOC lead, admin), and trusting the SSH host key the
// server presented (admin), which pins it and checks again.
function RouteLine({ s, r, lead, admin, onChange }: { s: Server; r: Route; lead: boolean; admin: boolean; onChange: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const act = async (path: string, body: Body) => {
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
  const offered = r.check?.status === "needs_trust" ? r.check.offered_host_key : null;
  return (
    <li className="space-y-2 p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge tone={r.usable ? "ok" : r.check?.status === "failed" ? "bad" : "unk"} label={r.usable ? "Works" : "Can't"} />
        <span>{r.why}</span>
      </div>
      {r.check?.status === "ok" && <p className="text-xs text-muted-foreground">{r.check.detail}</p>}
      {offered && (
        <p className="text-xs">
          Host key presented: <code className="font-mono break-all">{offered}</code>. Compare it with the server (<code className="font-mono">ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub</code>) before trusting it.
        </p>
      )}
      {((lead && r.checkable) || (admin && offered)) && (
        <div className="flex gap-1.5">
          {lead && r.checkable && (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => act(`/servers/${s.id}/check`, { connectionId: r.connectionId })}>
              {busy ? "Checking…" : r.check ? "Check access again" : "Check access"}
            </Button>
          )}
          {admin && offered && (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => act(`/servers/${s.id}/trust-host-key`, { connectionId: r.connectionId, fingerprint: offered })}>
              Trust this host key
            </Button>
          )}
        </div>
      )}
      <ErrorBlock error={error} what="the check" />
    </li>
  );
}

function ServerForm({ initial, customers, onSave }: { initial?: Partial<Server>; customers: Customer[]; onSave: (b: Body) => Promise<void> }) {
  const [f, setF] = useState({
    name: initial?.name ?? "",
    address: initial?.address ?? "",
    os: initial?.os ?? "linux",
    customerId: initial?.customer_id ?? "",
    environment: initial?.environment ?? "",
    awsInstanceId: initial?.aws_instance_id ?? "",
    splunkHost: initial?.splunk_host ?? "",
    tags: Object.entries(initial?.tags ?? {}).map(([k, v]) => `${k}=${v}`).join(", "),
  });
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const tags = Object.fromEntries(
        f.tags
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean)
          .map((t) => [t.split("=")[0]!.trim(), t.slice(t.indexOf("=") + 1).trim()]),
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
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="space-y-3" onSubmit={submit}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Name"><Input value={f.name} onChange={set("name")} required /></Field>
        <Field label="Customer">
          <select className={selectCls} value={f.customerId} onChange={set("customerId")}>
            <option value="">Shared</option>
            {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </Field>
        <Field label="Address" hint="for SSH: hostname or IP"><Input value={f.address} onChange={set("address")} /></Field>
        <Field label="EC2 instance ID" hint="for SSM"><Input className="font-mono" value={f.awsInstanceId} onChange={set("awsInstanceId")} placeholder="i-0123456789abcdef0" /></Field>
        <Field label="OS">
          <select className={selectCls} value={f.os} onChange={set("os")}>
            <option value="linux">Linux</option>
            <option value="windows">Windows</option>
          </select>
        </Field>
        <Field label="Environment" hint="e.g. production, lab"><Input value={f.environment} onChange={set("environment")} /></Field>
        <Field label="Tags" hint="role=web, team=soc"><Input value={f.tags} onChange={set("tags")} /></Field>
        <Field label="Splunk host name" hint="optional, links to Telemetry"><Input value={f.splunkHost} onChange={set("splunkHost")} /></Field>
      </div>
      <ErrorBlock error={error} what="the server" />
      <Button type="submit" disabled={busy}>{busy ? "Saving…" : "Save server"}</Button>
    </form>
  );
}

function AddServers({ customers, onChange, onDone }: { customers: Customer[]; onChange: () => void; onDone: () => void }) {
  const cands = useLoad(() => api.get<Candidates>("/servers/candidates"));
  const [error, setError] = useState<unknown>(null);
  const [added, setAdded] = useState<Set<string>>(new Set());
  const add = async (key: string, body: Body) => {
    setError(null);
    try {
      await api.post("/servers", body);
      setAdded(new Set([...added, key]));
      onChange();
    } catch (e) {
      setError(e);
    }
  };
  const line = (key: string, name: string, sub: string, body: Body) => (
    <li key={key} className="flex items-center gap-3 py-2">
      <div className="min-w-0 flex-1">
        <div className="truncate font-mono text-sm">{name}</div>
        <div className="truncate text-xs text-muted-foreground">{sub}</div>
      </div>
      <Button size="sm" variant="outline" disabled={added.has(key)} onClick={() => add(key, body)}>{added.has(key) ? "Added" : "Add"}</Button>
    </li>
  );
  return (
    <>
      <SheetHeader>
        <SheetTitle>Add servers</SheetTitle>
        <SheetDescription>By hand, or from what OpsX already knows</SheetDescription>
      </SheetHeader>
      <div className="space-y-6 px-4 pb-6">
        <ErrorBlock error={error ?? cands.error} what="the servers" />
        <section className="space-y-3">
          <h3 className="text-sm font-medium">By hand</h3>
          <ServerForm
            customers={customers}
            onSave={async (b) => {
              await api.post("/servers", b);
              onDone();
            }}
          />
        </section>
        {!cands.data && !cands.error && <LoadingBlock rows={3} />}
        {cands.data && (
          <>
            <section className="space-y-2">
              <h3 className="text-sm font-medium">AWS instances <span className="font-normal text-muted-foreground">· {cands.data.aws.length} not added yet</span></h3>
              {cands.data.aws.length === 0 ? (
                <p className="text-sm text-muted-foreground">None: every known instance is added, or no AWS account is connected.</p>
              ) : (
                <ul className="divide-y">
                  {cands.data.aws.map((a) =>
                    line(a.instance_id, a.name ?? a.instance_id, `${a.instance_id} · ${a.region} · ${a.state ?? "?"} · ${a.customer ?? "Shared"}`, {
                      name: a.name ?? a.instance_id,
                      awsInstanceId: a.instance_id,
                      customerId: a.customer_id ?? undefined,
                      source: "aws",
                    }),
                  )}
                </ul>
              )}
              <p className="text-xs text-muted-foreground">Added from AWS without an address: reachable through SSM, or add an address for SSH.</p>
            </section>
            <section className="space-y-2">
              <h3 className="text-sm font-medium">Splunk hosts <span className="font-normal text-muted-foreground">· {cands.data.splunk.length} not added yet</span></h3>
              <p className="text-xs text-muted-foreground">The name Splunk reports isn't always a reachable address. It is used as the address; check it before binding SSH.</p>
              {cands.data.splunk.length > 0 && (
                <ul className="max-h-96 divide-y overflow-y-auto">
                  {cands.data.splunk.map((h) =>
                    line(`${h.customer_id}|${h.host}`, h.host, h.customer, { name: h.host, address: h.host, splunkHost: h.host, customerId: h.customer_id, source: "splunk" }),
                  )}
                </ul>
              )}
            </section>
          </>
        )}
      </div>
    </>
  );
}

function AddBinding({ conns, servers, customers, onDone }: { conns: ExecConn[]; servers: Server[]; customers: Customer[]; onDone: () => void }) {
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
    priority: "100",
    note: "",
  });
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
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
                tag: f.tagKey ? { key: f.tagKey, value: f.tagValue } : undefined,
              }
            : undefined,
        priority: Number(f.priority) || 100,
        note: f.note || undefined,
      });
      onDone();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <SheetHeader>
        <SheetTitle>Add binding</SheetTitle>
        <SheetDescription>Which servers this execution connection may reach</SheetDescription>
      </SheetHeader>
      <form className="space-y-4 px-4 pb-6" onSubmit={submit}>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Execution connection" wide>
            <select className={selectCls} value={f.connectionId} onChange={set("connectionId")} required>
              {conns.map((c) => <option key={c.id} value={c.id}>{c.name} · {KIND[c.kind]}{c.status !== "ok" ? " (check not passed)" : ""}</option>)}
            </select>
          </Field>
          <Field label="Applies to" wide>
            <select className={selectCls} value={f.mode} onChange={set("mode")}>
              <option value="rule">Servers matching a rule</option>
              <option value="server">One server</option>
            </select>
          </Field>
          {f.mode === "server" ? (
            <Field label="Server" wide>
              <select className={selectCls} value={f.serverId} onChange={set("serverId")} required>
                <option value="">Choose…</option>
                {servers.map((s) => <option key={s.id} value={s.id}>{s.name} · {s.customer_name ?? "Shared"}</option>)}
              </select>
            </Field>
          ) : (
            <>
              <Field label="Customer">
                <select className={selectCls} value={f.customerId} onChange={set("customerId")}>
                  <option value="">Any</option>
                  {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </Field>
              <Field label="Environment"><Input value={f.environment} onChange={set("environment")} /></Field>
              <Field label="OS">
                <select className={selectCls} value={f.os} onChange={set("os")}>
                  <option value="">Any</option>
                  <option value="linux">Linux</option>
                  <option value="windows">Windows</option>
                </select>
              </Field>
              <Field label="Name contains"><Input value={f.nameContains} onChange={set("nameContains")} /></Field>
              <Field label="Tag key"><Input value={f.tagKey} onChange={set("tagKey")} /></Field>
              <Field label="Tag value"><Input value={f.tagValue} onChange={set("tagValue")} /></Field>
              <Field label="Priority" hint="1–1000, lower is tried first"><Input type="number" min={1} max={1000} value={f.priority} onChange={set("priority")} /></Field>
            </>
          )}
          <Field label="Note" hint="why this access exists" wide><Input value={f.note} onChange={set("note")} /></Field>
        </div>
        <p className="text-xs text-muted-foreground">A rule needs at least one condition. A connection that belongs to a customer never reaches another customer's servers.</p>
        <ErrorBlock error={error} what="the binding" />
        <Button type="submit" disabled={busy}>{busy ? "Saving…" : "Save binding"}</Button>
      </form>
    </>
  );
}
