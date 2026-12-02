import { useMemo, useState, type FormEvent, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { Copy, RefreshCw } from "lucide-react";
import { api, ROLE_LABEL, when, type Role } from "../../api";
import { useAuth } from "../../auth";
import { useLoad } from "../../ui";
import { ChangePasswordFields, USERNAME_HINT, USERNAME_PATTERN } from "./Auth";
import { MailAccountsCard, MailApps } from "../../pages/MailAccounts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { BandBars } from "../charts";
import { allowed, WORKSPACES } from "../nav";
import { EmptyNote, ErrorBlock, Kpi, LinkTabs, LoadingBlock, PageHeader, Section, V3Page, KpiStrip } from "../page";
import { StatusBadge, StatusIcon, type Tone } from "../status";
import { localZone, Pager, SortHead, useTable } from "../table";

// Administration (V3). Users & roles (admin): "Who can see and do what?" Audit log (leads): "Who did what, when?"
// (append-only). Platform health (leads): "Is OpsX itself working? If OpsX is blind, it says so." My account. Email
// sign-in (admin). Owner APIs: /api/users (+ reset-password, PATCH username/name/email/role/disabled), /api/audit,
// /api/platform. Every change is audited by the API; nobody can change their own role or disable themselves here.

export function AdminFrame({ title, tone, sub, actions, children }: { title: ReactNode; tone?: Tone; sub?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  const { pathname } = useLocation();
  const role = useAuth().me?.user.role;
  const items = (WORKSPACES.find((w) => w.id === "admin")?.items ?? []).filter((i) => role && allowed(i, role));
  return (
    <V3Page>
      <PageHeader eyebrow="Administration" title={title} tone={tone} sub={sub} actions={actions} />
      {children}
    </V3Page>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Users & roles

interface User {
  id: string;
  username: string;
  email: string | null;
  name: string;
  role: Role;
  disabled: boolean;
  must_change_password: boolean;
  last_login_at: string | null;
}
const ROLES: Role[] = ["viewer", "engineer", "soc_lead", "admin"];
const MATRIX: Array<[string, number, number, number, number]> = [
  ["View dashboards, issues and reports", 1, 1, 1, 1],
  ["Acknowledge, assign, add notes, record cause", 0, 1, 1, 1],
  ["Run read-only playbooks, dry runs, discovery", 0, 1, 1, 1],
  ["Request a change, start lab scenarios", 0, 1, 1, 1],
  ["Approve or reject a change (never your own)", 0, 0, 1, 1],
  ["Approve the baseline, start maintenance", 0, 0, 1, 1],
  ["Customers, audit log, platform health", 0, 0, 1, 1],
  ["Connections, secrets, certificates, users", 0, 0, 0, 1],
];

export function UsersPage() {
  const { me, refresh } = useAuth();
  const { data, error, reload } = useLoad(() => api.get<User[]>("/users"));
  const [f, setF] = useState({ name: "", username: "", email: "", role: "engineer" });
  const [edit, setEdit] = useState<{ id: string; name: string; username: string; email: string } | null>(null);
  const [secret, setSecret] = useState<{ who: string; password: string } | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const act = async (fn: () => Promise<unknown>) => {
    setActionError(null);
    setBusy(true);
    try {
      await fn();
      reload();
    } catch (err) {
      setActionError(err);
    } finally {
      setBusy(false);
    }
  };
  const create = (e: FormEvent) => {
    e.preventDefault();
    void act(async () => {
      const r = await api.post<{ temporaryPassword: string }>("/users", f);
      setSecret({ who: f.username.trim().toLowerCase(), password: r.temporaryPassword });
      setF({ name: "", username: "", email: "", role: "engineer" });
    });
  };
  const resetPassword = (u: User) =>
    act(async () => {
      const r = await api.post<{ temporaryPassword: string }>(`/users/${u.id}/reset-password`);
      setSecret({ who: u.username, password: r.temporaryPassword });
    });
  const saveEdit = (e: FormEvent) => {
    e.preventDefault();
    if (!edit) return;
    void act(async () => {
      await api.patch(`/users/${edit.id}`, { name: edit.name, username: edit.username, email: edit.email });
      if (edit.id === me?.user.id) await refresh();
      setEdit(null);
    });
  };
  const list = data ?? [];
  const admins = list.filter((u) => !u.disabled && u.role === "admin").length;
  return (
    <AdminFrame title="Users & roles" sub="Who can see and do what. Every change is written to the audit log.">
      <ErrorBlock error={error ?? actionError} what="users" />
      {!data && !error && <LoadingBlock rows={5} />}
      {data && (
        <>
          <KpiStrip>
            <Kpi label="Users" value={list.filter((u) => !u.disabled).length} note={`${list.filter((u) => u.disabled).length} disabled`} />
            <Kpi label="Admins" value={admins} tone={admins < 2 ? "warn" : "ok"} note={admins < 2 ? "one admin is a single point of failure" : "can manage users and secrets"} />
            <Kpi label="Temporary passwords" value={list.filter((u) => !u.disabled && u.must_change_password).length} note="not signed in yet" />
          </KpiStrip>
          {secret && (
            <div role="status" className="v3-fade space-y-2 rounded-xl border border-status-warn/40 bg-status-warn/8 p-4">
              <p className="text-sm font-medium">Temporary password for {secret.who}, shown once</p>
              <div className="flex items-center gap-2">
                <code className="rounded-md border bg-card px-3 py-1.5 font-mono text-sm">{secret.password}</code>
                <Button size="sm" variant="outline" onClick={() => navigator.clipboard?.writeText(secret.password).catch(() => undefined)}><Copy /> Copy</Button>
              </div>
              <p className="text-xs text-muted-foreground">Give it to the user through a safe channel. It stops working once they set their own.</p>
              <Button size="sm" onClick={() => setSecret(null)}>I have copied it</Button>
            </div>
          )}
          <Section title="Add a user" description="OpsX creates a temporary password. The user chooses their own at first sign-in. Email is only for notifications and approval emails.">
            <form className="flex flex-wrap items-end gap-3" onSubmit={create}>
              <label className="grid gap-1.5 text-sm"><span className="font-medium">Full name</span><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required className="w-56" /></label>
              <label className="grid gap-1.5 text-sm"><span className="font-medium">Username</span><Input value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} autoComplete="off" autoCapitalize="none" spellCheck={false} pattern={USERNAME_PATTERN} title={USERNAME_HINT} required className="w-48" /></label>
              <label className="grid gap-1.5 text-sm"><span className="font-medium">Email <span className="font-normal text-muted-foreground">· optional</span></span><Input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} autoComplete="off" className="w-64" /></label>
              <label className="grid gap-1.5 text-sm">
                <span className="font-medium">Role</span>
                <select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })} className="h-9 rounded-md border bg-transparent px-2 text-sm">
                  {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
                </select>
              </label>
              <Button type="submit" disabled={busy}>Create user</Button>
            </form>
          </Section>
          {edit && (
            <Section title={`Edit ${list.find((u) => u.id === edit.id)?.name ?? "user"}`} description="A new username applies from the next sign-in. The audit history stays with the same account.">
              <form className="flex flex-wrap items-end gap-3" onSubmit={saveEdit}>
                <label className="grid gap-1.5 text-sm"><span className="font-medium">Full name</span><Input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} maxLength={120} autoFocus required className="w-56" /></label>
                <label className="grid gap-1.5 text-sm"><span className="font-medium">Username</span><Input value={edit.username} onChange={(e) => setEdit({ ...edit, username: e.target.value })} autoComplete="off" autoCapitalize="none" spellCheck={false} pattern={USERNAME_PATTERN} title={USERNAME_HINT} required className="w-48" /></label>
                <label className="grid gap-1.5 text-sm"><span className="font-medium">Email <span className="font-normal text-muted-foreground">· optional</span></span><Input type="email" value={edit.email} onChange={(e) => setEdit({ ...edit, email: e.target.value })} autoComplete="off" className="w-64" /></label>
                <Button type="submit" disabled={busy}>Save</Button>
                <Button type="button" variant="outline" onClick={() => setEdit(null)}>Cancel</Button>
              </form>
            </Section>
          )}
          <Section title="Users" flush>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-5">User</TableHead>
                  <TableHead>Role</TableHead>
                  <TableHead>State</TableHead>
                  <TableHead>Last sign-in</TableHead>
                  <TableHead className="pr-5 text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {list.map((u) => {
                  const self = u.id === me?.user.id;
                  return (
                    <TableRow key={u.id} className={cn(u.disabled && "opacity-60")}>
                      <TableCell className="pl-5">
                        <span className="font-medium">{u.name}</span>
                        {self && <span className="text-xs text-muted-foreground"> (you)</span>}
                        <div className="text-xs text-muted-foreground"><span className="font-mono">{u.username}</span>{u.email ? ` · ${u.email}` : ""}</div>
                      </TableCell>
                      <TableCell>
                        {self ? (
                          ROLE_LABEL[u.role]
                        ) : (
                          <select aria-label={`Role of ${u.name}`} value={u.role} disabled={busy} onChange={(e) => act(() => api.patch(`/users/${u.id}`, { role: e.target.value }))} className="h-8 rounded-md border bg-transparent px-2 text-sm">
                            {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
                          </select>
                        )}
                      </TableCell>
                      <TableCell>
                        {u.disabled ? <StatusBadge tone="unk" label="Disabled" /> : u.must_change_password ? <span className="text-xs text-muted-foreground">temporary password</span> : <StatusBadge tone="ok" label="Active" />}
                      </TableCell>
                      <TableCell className="text-sm">{when(u.last_login_at)}</TableCell>
                      <TableCell className="pr-5 text-right">
                        <span className="inline-flex flex-wrap justify-end gap-1.5">
                          <Button size="sm" variant="outline" disabled={busy} aria-label={`Edit ${u.name}`} onClick={() => setEdit({ id: u.id, name: u.name, username: u.username, email: u.email ?? "" })}>Edit</Button>
                          {!self && (
                            <>
                              <Button size="sm" variant="outline" disabled={busy} onClick={() => resetPassword(u)}>Reset password</Button>
                              <Button size="sm" variant={u.disabled ? "outline" : "destructive"} disabled={busy} onClick={() => act(() => api.patch(`/users/${u.id}`, { disabled: !u.disabled }))}>
                                {u.disabled ? "Enable" : "Disable"}
                              </Button>
                            </>
                          )}
                        </span>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </Section>
          <Section title="What each role can do" description="Enforced by the API on every request, not just hidden buttons." flush>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-5">Action</TableHead>
                  {ROLES.map((r) => <TableHead key={r} className="text-center last:pr-5">{ROLE_LABEL[r]}</TableHead>)}
                </TableRow>
              </TableHeader>
              <TableBody>
                {MATRIX.map(([action, ...cells]) => (
                  <TableRow key={action}>
                    <TableCell className="pl-5">{action}</TableCell>
                    {cells.map((c, i) => (
                      <TableCell key={i} className="text-center last:pr-5" aria-label={c ? "allowed" : "not allowed"}>
                        {c ? <StatusIcon tone="ok" className="mx-auto" /> : <span className="text-muted-foreground">—</span>}
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <p className="px-5 pt-3 text-xs text-muted-foreground">Local accounts. Company single sign-on (OIDC / SAML) is a later phase.</p>
          </Section>
        </>
      )}
    </AdminFrame>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Audit log

interface AuditRow {
  id: string;
  at: string;
  actor_label: string;
  action: string;
  target_type: string | null;
  detail: Record<string, unknown>;
  ip: string | null;
}

export function AuditPage() {
  const { data, error } = useLoad(() => api.get<AuditRow[]>("/audit"));
  const [q, setQ] = useState("");
  const [area, setArea] = useState("");
  const areas = useMemo(() => [...new Set((data ?? []).map((r) => r.action.split(".")[0]!))].sort(), [data]);
  const rows = useMemo(
    () => (data ?? []).filter((r) => (!area || r.action.startsWith(`${area}.`)) && (!q || `${r.actor_label} ${r.action} ${JSON.stringify(r.detail)}`.toLowerCase().includes(q.toLowerCase()))),
    [data, q, area],
  );
  // 50 rows a page, newest first; Time, Who and Action sort (the page used to draw all 500 at once).
  const table = useTable(rows, (r, k) => (k === "at" ? r.at : k === "who" ? r.actor_label : r.action), {
    initial: { key: "at", dir: "desc" },
    resetOn: [q, area],
  });
  return (
    <AdminFrame
      title="Audit log"
      sub="Who did what, when. Append-only: entries can't be changed or deleted."
      actions={<Button variant="outline" size="sm" asChild><Link to="/activity">Activity log (with AWS)</Link></Button>}
    >
      <ErrorBlock error={error} what="the audit log" />
      {!data && !error && <LoadingBlock rows={6} />}
      {data && (
        <Section
          title={`${rows.length} of ${data.length} entries${data.length >= 500 ? " (the newest 500)" : ""}`}
          action={
            <div className="flex flex-wrap gap-2">
              <select aria-label="Area" value={area} onChange={(e) => setArea(e.target.value)} className="h-8 rounded-md border bg-transparent px-2 text-sm">
                <option value="">All areas</option>
                {areas.map((a) => <option key={a} value={a}>{a}</option>)}
              </select>
              <Input type="search" aria-label="Filter" placeholder="Filter who, action, detail" value={q} onChange={(e) => setQ(e.target.value)} className="h-8 w-56" />
            </div>
          }
          flush
        >
          {rows.length === 0 ? (
            <p className="px-5 text-sm text-muted-foreground">No entries match.</p>
          ) : (
            <>
              <Table>
                <TableHeader>
                  <TableRow>
                    <SortHead table={table} k="at" first="desc" className="pl-5">Time</SortHead>
                    <SortHead table={table} k="who">Who</SortHead>
                    <SortHead table={table} k="action">Action</SortHead>
                    <TableHead>Detail</TableHead>
                    <TableHead className="pr-5">From</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {table.rows.map((r) => (
                    <TableRow key={r.id}>
                      <TableCell className="pl-5 font-mono text-xs whitespace-nowrap">{when(r.at)}</TableCell>
                      <TableCell className="text-sm">{r.actor_label}</TableCell>
                      <TableCell className="font-mono text-xs">{r.action}</TableCell>
                      <TableCell className="max-w-96 text-xs whitespace-normal text-muted-foreground">
                        {/* Long detail stays one line until opened, so a page of 50 rows stays readable. */}
                        {Object.keys(r.detail).length ? <Detail value={r.detail} /> : "—"}
                      </TableCell>
                      <TableCell className="pr-5 font-mono text-xs text-muted-foreground">{r.ip ?? "—"}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              <div className="flex flex-wrap items-center justify-between gap-2 px-5 pt-3">
                <span className="text-xs text-muted-foreground">Times in {localZone()}.</span>
                <Pager table={table} noun="entries" className="flex-1 justify-end" />
              </div>
            </>
          )}
        </Section>
      )}
    </AdminFrame>
  );
}

// A JSON detail: one clipped line; "more" opens the full, wrapped text in place.
function Detail({ value }: { value: Record<string, unknown> }) {
  const [open, setOpen] = useState(false);
  const text = JSON.stringify(value);
  if (text.length <= 90) return <span className="break-all">{text}</span>;
  return (
    <span className="flex items-start gap-1">
      <span className={open ? "break-all" : "truncate"} title={open ? undefined : text}>{text}</span>
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="shrink-0 text-primary underline-offset-2 hover:underline">
        {open ? "less" : "more"}
      </button>
    </span>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Platform health

interface PlatformInfo {
  intervalMs: number;
  cycles: Array<{ bucket: string; avg_s: number; max_s: number; n: number; failed: number }>;
  parts: { last_check: string | null; approved: number; splunk: number; splunk_bad: number; connector_errors: number };
  version: string;
  worker: { ok: boolean; beat: { worker_id: string; age: number } | null };
  migrations: Array<{ filename: string; applied_at: string }>;
  database: { version: string; size: string };
}

export function PlatformPage() {
  const { data, error, reload } = useLoad(() => api.get<PlatformInfo>("/platform"));
  const points = data
    ? Array.from({ length: 144 }, (_, i) => {
        const t = Math.floor(Date.now() / 600_000) * 600_000 - (143 - i) * 600_000;
        const c = data.cycles.find((x) => Math.abs(new Date(x.bucket).getTime() - t) < 300_000);
        const label = new Date(t).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
        return {
          key: String(t),
          value: c ? c.max_s : null,
          tone: (!c ? "unk" : c.max_s > 60 || c.failed ? "bad" : c.max_s > 50 ? "warn" : "ok") as Tone,
          tip: c ? `${label}: slowest ${c.max_s} s, average ${c.avg_s} s, ${c.n} cycles${c.failed ? `, ${c.failed} failed` : ""}` : `${label}: no cycle ran (missed)`,
        };
      })
    : [];
  const missed = points.filter((p) => p.value === null).length;
  const slow = points.filter((p) => p.tone === "bad").length;
  return (
    <AdminFrame
      title={!data ? "Platform health" : data.worker.ok ? "OpsX is working" : "The worker is not running"}
      tone={!data ? undefined : data.worker.ok ? (slow ? "warn" : "ok") : "bad"}
      sub="Is OpsX itself working? If OpsX is blind, it says so."
      actions={<Button variant="outline" size="sm" onClick={reload}><RefreshCw /> Refresh</Button>}
    >
      <ErrorBlock error={error} what="platform health" />
      {!data && !error && <LoadingBlock rows={6} />}
      {data && (
        <>
          {!data.worker.ok && (
            <p role="alert" className="flex items-start gap-2 rounded-lg border border-status-bad/40 bg-status-bad/8 px-4 py-3 text-sm">
              <StatusIcon tone="bad" className="mt-0.5" />
              The worker is not running. Nothing is evaluated until it is back: treat every result as stale.
            </p>
          )}
          <KpiStrip>
            <Kpi label="Version" value={data.version} note={`${data.migrations.length} migrations applied`} />
            <Kpi label="Worker" value={data.worker.ok ? "Running" : "Stopped"} tone={data.worker.ok ? "ok" : "bad"} note={data.worker.beat ? `last heartbeat ${data.worker.beat.age} s ago` : "never seen"} />
            <Kpi label="Slow or failed windows" value={slow} unit="of 144" tone={slow ? "warn" : "ok"} note={`${missed} windows with no cycle, last 24 h`} />
            <Kpi label="Database" value={data.database.size} note={data.database.version.split(" on ")[0]} />
          </KpiStrip>
          <Section title="Worker cycle time · last 24 h" description={`Slowest cycle per 10 minutes, target under 60 s · runs every ${Math.round(data.intervalMs / 1000)} s · hatched = no cycle ran · hover for detail`}>
            <BandBars points={points} label="Worker cycle time per 10 minutes" height={120} axis={["-24 h", "now"]} />
          </Section>
          <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
            <Section title="Parts of OpsX">
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
                <dt className="text-muted-foreground">Worker</dt>
                <dd>{data.worker.ok ? `running · heartbeat ${data.worker.beat?.age} s ago` : "NOT running"}</dd>
                <dt className="text-muted-foreground">Last evaluation</dt>
                <dd>{data.parts.last_check ? when(data.parts.last_check) : "never"}</dd>
                <dt className="text-muted-foreground">Checks per cycle</dt>
                <dd>{data.parts.approved} approved expectations</dd>
                <dt className="text-muted-foreground">Splunk connector</dt>
                <dd>{data.parts.splunk} instance{data.parts.splunk === 1 ? "" : "s"}{data.parts.splunk_bad ? ` · ${data.parts.splunk_bad} not passing the Doctor` : ""}</dd>
                <dt className="text-muted-foreground">Connector errors now</dt>
                <dd className={cn(data.parts.connector_errors && "text-status-warn")}>{data.parts.connector_errors} place{data.parts.connector_errors === 1 ? "" : "s"} where evidence couldn't be read</dd>
                <dt className="text-muted-foreground">Database</dt>
                <dd>{data.database.size} · {data.migrations.length} migrations</dd>
              </dl>
              <p className="mt-3 text-xs text-muted-foreground">Watchdog: a check result older than 15 min counts as Unknown (stale), never left showing Healthy.</p>
            </Section>
            <Section title="Migrations" description={`${data.migrations.length} applied`} flush>
              <ul className="max-h-80 divide-y overflow-y-auto border-t">
                {[...data.migrations].reverse().map((m) => (
                  <li key={m.filename} className="flex justify-between gap-3 px-5 py-1.5 text-xs">
                    <span className="truncate font-mono">{m.filename}</span>
                    <span className="shrink-0 text-muted-foreground">{when(m.applied_at)}</span>
                  </li>
                ))}
              </ul>
            </Section>
          </div>
        </>
      )}
    </AdminFrame>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// My account, email sign-in

export function AccountPage() {
  const { me, refresh } = useAuth();
  const [done, setDone] = useState(false);
  if (!me) return null;
  return (
    <AdminFrame title="My account" sub="Your profile, password and the mailboxes OpsX may send from on your behalf.">
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        <Section title="Profile">
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
            <dt className="text-muted-foreground">Name</dt>
            <dd className="font-medium">{me.user.name}</dd>
            <dt className="text-muted-foreground">Username</dt>
            <dd className="font-mono">{me.user.username}</dd>
            <dt className="text-muted-foreground">Email</dt>
            <dd>{me.user.email ?? "none (optional)"}</dd>
            <dt className="text-muted-foreground">Role</dt>
            <dd>{ROLE_LABEL[me.user.role]}</dd>
          </dl>
          <p className="mt-3 text-xs text-muted-foreground">An admin changes your username or email in Users & roles.</p>
        </Section>
        <Section title="Change password">
          {done && <p className="mb-3 flex items-start gap-2 text-sm"><StatusIcon tone="ok" className="mt-0.5" /> Password changed. Your other sessions were signed out.</p>}
          {me.devAutoLogin ? (
            <EmptyNote title="Not while sign-in is off">Sign-in is turned off for development, so there is no session to change a password from.</EmptyNote>
          ) : (
            <ChangePasswordFields onDone={async () => { setDone(true); await refresh(); }} />
          )}
        </Section>
      </div>
      <div className="legacy"><MailAccountsCard canSend={me.user.role !== "viewer"} /></div>
    </AdminFrame>
  );
}

export function EmailSignInPage() {
  return (
    <AdminFrame title="Email sign-in" sub="Lets users connect their own Gmail or Microsoft 365 mailbox to send change emails. The organization sender (Connections) stays the default.">
      {/* The old page draws its own title; the frame already has it, so it is hidden here (one h1 per page). */}
      <div className="legacy legacy-nohead"><MailApps /></div>
    </AdminFrame>
  );
}
