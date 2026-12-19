import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Check } from "lucide-react";
import { api, when } from "../../api";
import { useAuth } from "../../auth";
import { useScope } from "../../scope";
import { useLoad } from "../../ui";
import { NewConnection } from "../../pages/Connections";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { DisconnectButton } from "../disconnect";
import { allowed, WORKSPACES } from "../nav";
import { OwnerForm } from "../owner";
import { CopyButton } from "./SplunkConfig";
import { CustomerAllowanceSheet } from "./CustomerAllowance";
import { EmptyNote, ErrorBlock, Kpi, LoadingBlock, PageHeader, Section, V3Page, KpiStrip, ViewTabs } from "../page";
import { agoText, StatusBadge, StatusIcon, toneOf, type Tone } from "../status";
import { Explain } from "../explain";

// Administration · Connections (V3). Onboarding & doctor, the connections themselves, notifications and the
// integration catalog. Owner APIs: /api/connections (+ /test, /discover, /notify-test, /trust-certificate),
// /api/onboarding/:customer, /api/customers, /api/issues. Reading is read-only; secrets are stored sealed and never
// returned. Writes are role-checked and audited by the API. Technical baselines live at /connections/baselines.

interface DocCheck {
  name: string;
  state: "ok" | "warn" | "fail" | "skip";
  detail: string;
  fix?: string;
  command?: string;
  fingerprint?: string;
}
interface Conn {
  id: string;
  name: string;
  kind: string;
  customer_id: string | null;
  customer_name: string | null;
  host: string | null;
  port: number;
  use_tls: boolean;
  username: string | null;
  has_secret: boolean;
  settings: Record<string, unknown> | null;
  tls_fingerprint: string | null;
  status: string;
  last_test_at: string | null;
  last_test_result: DocCheck[] | null;
  health: { value: { condition: string; actual: string | null; explanation: string }; observed_at: string } | null;
  last_discovery: { status: string; started_at: string; finished_at: string | null; steps: DocCheck[] } | null;
}
interface Customer {
  id: string;
  name: string;
  status: string;
}
interface OnboardingData {
  customer: { id: string; name: string; status: string; updated_at: string };
  steps: Array<{ name: string; state: DocCheck["state"]; detail: string; action?: "allowance" }>;
  ready: boolean;
}

const CHECK_TONE: Record<DocCheck["state"], Tone> = { ok: "ok", warn: "warn", fail: "bad", skip: "unk" };
const CONN_STATE: Record<string, { tone: Tone; word: string }> = {
  ok: { tone: "ok", word: "Healthy" },
  partial: { tone: "warn", word: "Partly" },
  failed: { tone: "bad", word: "Failed" },
};
const connState = (s: string) => CONN_STATE[s] ?? { tone: "unk" as Tone, word: "Not tested" };
const KIND_LABEL: Record<string, string> = {
  splunk: "Splunk (REST)",
  aws: "AWS (read-only: EC2, CloudWatch)",
  aws_billing: "AWS billing (Cost Explorer, read-only)",
  aws_change: "AWS operator role (changes after approval)",
  slack: "Slack",
  email: "Email sender (SMTP or Microsoft 365)",
  http: "HTTP API (workflows read it)",
  ssh: "SSH (run allowed commands)",
  aws_ssm: "AWS SSM (run allowed commands)",
};
const METHOD: Record<string, string> = {
  splunk: "read-only role · REST 8089",
  slack: "incoming webhook",
  aws: "IAM read-only role",
  aws_billing: "IAM read-only role (Cost Explorer)",
  aws_change: "operator role, approval required",
  email: "SMTP or Microsoft 365",
  http: "HTTP",
  ssh: "SSH key, allowed commands only",
  aws_ssm: "SSM, allowed commands only",
};

export function ConnectionsFrame({ title, tone, sub, actions, children }: { title: ReactNode; tone?: Tone; sub?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  const role = useAuth().me?.user.role;
  const items = (WORKSPACES.find((w) => w.id === "admin")?.items ?? []).filter((i) => role && allowed(i, role));
  return (
    <V3Page>
      <PageHeader title={title} tone={tone} sub={sub} actions={<>{actions}</>} />
      <ViewTabs />
      {children}
    </V3Page>
  );
}

/** Connection Doctor result: one tile per check, then what to fix. Admins may pin a certificate the check offered. */
function DoctorChecks({ checks, onTrust }: { checks: DocCheck[]; onTrust?: (fingerprint: string) => void }) {
  return (
    <div className="space-y-3">
      <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
        {checks.map((c) => (
          <li key={c.name} className="flex items-start gap-2 rounded-lg border p-3">
            <StatusIcon tone={CHECK_TONE[c.state]} className="mt-0.5" />
            <span className="min-w-0">
              <span className="block text-sm font-medium">{c.name}</span>
              <span className="block text-xs break-words text-muted-foreground">{c.detail}</span>
            </span>
          </li>
        ))}
      </ul>
      {checks
        .filter((c) => c.fix && c.state !== "ok")
        .map((c) => (
          <div key={c.name} className={cn("rounded-lg border px-3 py-2 text-sm", c.state === "fail" ? "border-status-bad/40 bg-status-bad/8" : "border-status-warn/40 bg-status-warn/8")}>
            <span className="font-medium">{c.name}:</span> {c.fix}
            {c.command && (
              <div className="mt-2 flex items-start gap-1 rounded-md border bg-background px-2 py-1.5">
                <code className="min-w-0 flex-1 font-mono text-xs break-all">{c.command}</code>
                <CopyButton text={c.command} label="Copy the command" />
              </div>
            )}
            {c.fingerprint && (
              <div className="mt-2 space-y-2">
                <code className="block font-mono text-xs break-all">SHA-256 {c.fingerprint}</code>
                {onTrust && c.state === "warn" && <Button size="sm" variant="outline" onClick={() => onTrust(c.fingerprint!)}>Trust this certificate</Button>}
              </div>
            )}
          </div>
        ))}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Onboarding & doctor: "Is this customer ready to go live, and which connection needs fixing?"

export function OnboardingPage() {
  const role = useAuth().me?.user.role;
  const lead = role === "admin" || role === "soc_lead";
  const customers = useLoad(() => api.get<Customer[]>("/customers"));
  const conns = useLoad(() => api.get<Conn[]>("/connections"));
  const [pick, setPick] = useState("");
  const [doc, setDoc] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [allowance, setAllowance] = useState(false);
  const list = customers.data ?? [];
  const notLive = list.filter((c) => c.status !== "live");
  const customer = list.find((c) => c.id === pick) ?? notLive[0] ?? list[0];
  const ob = useLoad(() => (customer ? api.get<OnboardingData>(`/onboarding/${customer.id}`) : Promise.resolve(null)), [customer?.id]);
  const all = conns.data ?? [];
  const mine = all.filter((k) => k.customer_id === customer?.id);
  const doctorConn = all.find((k) => k.id === doc) ?? mine.find((k) => k.status !== "ok") ?? mine[0] ?? all[0];
  const healthy = all.filter((k) => k.status === "ok");
  const stale = all.filter((k) => !k.last_test_at || Date.now() - new Date(k.last_test_at).getTime() > 30 * 86_400_000);
  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      conns.reload();
      ob.reload();
      customers.reload();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  const loaded = customers.data && conns.data;
  const broken = all.length - healthy.length;
  const title = !loaded
    ? "Onboarding & doctor"
    : broken
      ? `${broken} connection${broken > 1 ? "s" : ""} need fixing`
      : notLive.length
        ? `${notLive.length} customer${notLive.length > 1 ? "s" : ""} still onboarding`
        : stale.length
          ? `${stale.length} connection${stale.length > 1 ? "s" : ""} not tested in 30 days`
          : all.length
            ? "Every customer live, every connection healthy"
            : "No connection yet";
  const shown = mine.length ? mine : all;
  return (
    <ConnectionsFrame
      title={title}
      tone={loaded ? (broken || stale.length ? "warn" : all.length ? "ok" : "unk") : undefined}
      sub="Is this customer ready to go live, and which connection needs fixing? New customers start in shadow mode: evidence is collected, no alerts or notifications are sent."
      actions={lead && <Button size="sm" asChild><Link to="/customers">Onboard customer</Link></Button>}
    >
      <ErrorBlock error={error ?? customers.error ?? conns.error} what="onboarding" />
      {!loaded && !customers.error && !conns.error && <LoadingBlock rows={6} />}
      {loaded && (
        <>
          <KpiStrip>
            <Kpi label="Live customers" value={list.filter((c) => c.status === "live").length} note={`of ${list.length}`} />
            <Kpi label="Shadow / onboarding" value={notLive.length} note={notLive.length ? "no alerts yet" : "none"} />
            <Kpi label="Connections healthy" value={healthy.length} unit={`of ${all.length}`} tone={broken ? "warn" : all.length ? "ok" : undefined} note="pass the Connection Doctor" />
            <Kpi label="Doctor not run in 30 days" value={stale.length} tone={stale.length ? "warn" : undefined} note="test again to keep them honest" />
          </KpiStrip>
          <div className="grid grid-cols-[minmax(0,1fr)] gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
            {customer ? (
              <Section
                className="self-start"
                title={
                  <select aria-label="Customer" value={customer.id} onChange={(e) => setPick(e.target.value)} className="h-8 max-w-full rounded-md border bg-transparent px-2 text-sm font-medium">
                    {list.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                }
                description={
                  customer.status === "live" ? "Live · alerts and notifications on" : `${customer.status}${ob.data ? ` since ${when(ob.data.customer.updated_at)}` : ""} · no alerts or notifications`
                }
                action={<StatusBadge tone={customer.status === "live" ? "ok" : "unk"} label={customer.status === "live" ? "Live" : customer.status} />}
              >
                <ErrorBlock error={ob.error} what="the onboarding steps" />
                {!ob.data && !ob.error && <LoadingBlock rows={4} />}
                {ob.data && (
                  <div className="space-y-4">
                    <ol className="space-y-3">
                      {ob.data.steps.map((s) => (
                        <li key={s.name} className="flex items-start gap-2.5">
                          <StatusIcon tone={CHECK_TONE[s.state]} className="mt-0.5" />
                          <span className="min-w-0 flex-1">
                            <span className="block text-sm">{s.name}</span>
                            <span className="block text-xs text-muted-foreground">{s.detail}</span>
                          </span>
                          {s.action === "allowance" && role !== "viewer" && (
                            <Button size="sm" variant="outline" onClick={() => setAllowance(true)}>{s.state === "ok" ? "Change" : "Set"}</Button>
                          )}
                        </li>
                      ))}
                    </ol>
                    {customer.status !== "live" &&
                      (lead && ob.data.ready ? (
                        <Button disabled={busy} onClick={() => act(() => api.patch(`/customers/${customer.id}`, { status: "live" }))}>Go live: start alerts and notifications</Button>
                      ) : (
                        <Button variant="outline" disabled>Go live · {lead ? "available when all checks pass" : "a SOC lead or admin decides"}</Button>
                      ))}
                  </div>
                )}
              </Section>
            ) : (
              <EmptyNote title="No customer yet">Onboard a customer first; its checklist appears here.</EmptyNote>
            )}
            {customer && <CustomerAllowanceSheet open={allowance} customerId={customer.id} onClose={() => setAllowance(false)} onSaved={() => ob.reload()} />}
            <div className="space-y-4">
              {doctorConn && (
                <Section
                  title={`Connection Doctor · ${doctorConn.name}`}
                  description={`Step by step, where the connection fails · tested ${doctorConn.last_test_at ? `${agoText(doctorConn.last_test_at)}` : "never"}`}
                  action={role !== "viewer" && <Button size="sm" variant="outline" disabled={busy} onClick={() => act(() => api.post(`/connections/${doctorConn.id}/test`))}>{busy ? "Testing…" : "Run again"}</Button>}
                >
                  {doctorConn.last_test_result ? <DoctorChecks checks={doctorConn.last_test_result} /> : <p className="text-sm text-muted-foreground">Not tested yet.</p>}
                </Section>
              )}
              <Section title={`Connections · ${mine.length ? customer?.name : "all"}`} description="Select a row to see its Connection Doctor" flush>
                {shown.length === 0 ? (
                  <p className="px-5 text-sm text-muted-foreground">No connection yet. An admin adds one under Connections.</p>
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="pl-5">Server / service</TableHead>
                        <TableHead>Method</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead>Last success</TableHead>
                        <TableHead className="pr-5" />
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {shown.map((k) => {
                        const st = connState(k.status);
                        const last = k.health?.observed_at ?? k.last_test_at;
                        return (
                          <TableRow key={k.id} data-state={doctorConn?.id === k.id ? "selected" : undefined}>
                            <TableCell className="pl-5">
                              <button type="button" className="text-left text-sm font-medium text-primary hover:underline" onClick={() => setDoc(k.id)}>{k.name}</button>
                              <div className="text-xs text-muted-foreground">{k.customer_name ?? "shared"}</div>
                            </TableCell>
                            <TableCell className="text-sm">{METHOD[k.kind] ?? k.kind}</TableCell>
                            <TableCell><StatusBadge tone={st.tone} label={st.word} /></TableCell>
                            <TableCell className="text-sm">{last ? `${agoText(last)}` : "never"}</TableCell>
                            <TableCell className="pr-5 text-right">
                              {role !== "viewer" && (
                                <Button size="sm" variant="outline" disabled={busy} onClick={() => { setDoc(k.id); void act(() => api.post(`/connections/${k.id}/test`)); }}>Test</Button>
                              )}
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                )}
              </Section>
            </div>
          </div>
          <p className="text-xs text-muted-foreground"><Explain>{"Read-only accounts only. Secrets are kept encrypted and never displayed. Add, trust certificates, discover or delete under Connections."}</Explain></p>
        </>
      )}
    </ConnectionsFrame>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Connections › Manage (ADR-0023): "What is connected, for whom, and does each part work?" One card per environment; its
// technical connections sit inside it. Owner APIs: /api/environments, /api/connections.

interface Cap { id: string; label: string; state: "ok" | "off" | "unknown" | "failed"; detail: string; checkedAt: string | null; connection: string | null; requests?: boolean }
interface Env {
  key: string; type: "server" | "aws_account" | "siem"; id: string; name: string; customer: { id: string; name: string } | null; environment: string | null;
  identity: string[]; via: string; integrations: string[]; capabilities: Cap[]; connections: Array<{ id: string; shared: boolean }>;
  enrollment: { id: string; state: string } | null; status: "ok" | "warn" | "unknown"; why: string;
}
interface Grouped { environments: Env[]; platform: string[]; unused: string[] }
const ENV_TONE: Record<Env["status"], [Tone, string]> = { ok: ["ok", "Connected"], warn: ["warn", "Needs attention"], unknown: ["unk", "Not checked"] };
const CAP_TONE: Record<Cap["state"], [Tone, string]> = { ok: ["ok", "Works"], off: ["unk", "Off"], unknown: ["unk", "Not checked"], failed: ["bad", "Failed"] };

interface Manage { list: Conn[]; customers: Array<{ id: string; name: string }>; open: string | null; setOpen: (id: string | null) => void; editing: string | null; setEditing: (id: string | null) => void; busy: string | null; sent: string | null; run: (id: string, fn: () => Promise<unknown>, show?: boolean) => Promise<void>; notifyTest: (id: string) => void; reload: () => void }

export function ConnectionsPage() {
  const role = useAuth().me?.user.role;
  const isAdmin = role === "admin";
  const { scope } = useScope();
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const conns = useLoad(() => api.get<Conn[]>("/connections"));
  const envs = useLoad(() => api.get<Grouped>("/environments"));
  const customers = useLoad(() => api.get<Array<{ id: string; name: string }>>("/customers"));
  const reload = () => {
    conns.reload();
    envs.reload();
    customers.reload();
  };
  const run = async (id: string, fn: () => Promise<unknown>, show = true) => {
    setBusy(id);
    setError(null);
    try {
      await fn();
      if (show) setOpen(id);
      reload();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(null);
    }
  };
  const notifyTest = (id: string) => {
    setSent(null);
    void run(id, async () => {
      await api.post(`/connections/${id}/notify-test`);
      setSent(id);
    }, false);
  };
  const all = conns.data ?? [];
  const g = envs.data;
  // The customer picked at the top filters what belongs to one; shared environments stay visible.
  const shown = (g?.environments ?? []).filter((e) => !scope || !e.customer || e.customer.id === scope);
  const n = (s: Env["status"]) => shown.filter((e) => e.status === s).length;
  const m: Manage = { list: all, customers: customers.data ?? [], open, setOpen, editing, setEditing, busy, sent, run, notifyTest, reload };
  const pick = (ids: string[]) => ids.map((id) => all.find((k) => k.id === id)).filter((k): k is Conn => !!k);
  const loaded = !!g && !!conns.data;
  return (
    <ConnectionsFrame
      title={loaded ? (shown.length ? (n("ok") === shown.length ? `${shown.length} environment${shown.length > 1 ? "s" : ""} connected` : `${n("ok")} of ${shown.length} environments fully working`) : "Nothing is connected yet") : "Connections"}
      tone={loaded ? (!shown.length ? "unk" : n("ok") === shown.length && !g.unused.length ? "ok" : "warn") : undefined}
      sub="What is connected, for whom, and does each part work? A problem here means OpsX can't read it, not that the customer's service is down."
      actions={isAdmin && <Button size="sm" variant="outline" onClick={() => setAdding(!adding)}>{adding ? "Close" : "Add by hand"}</Button>}
    >
      {adding && <div className="legacy"><NewConnection customers={customers.data ?? []} onDone={() => { setAdding(false); reload(); }} /></div>}
      <ErrorBlock error={error ?? envs.error ?? conns.error} what="connections" />
      {!loaded && !envs.error && !conns.error && <LoadingBlock rows={5} />}
      {loaded && (
        <>
          {g.unused.length > 0 && (
            <Section title={`${g.unused.length} connection${g.unused.length > 1 ? "s" : ""} used by nothing`} description="Left over from something that was removed. OpsX holds a key or role for them that nothing needs.">
              <ul className="divide-y">{pick(g.unused).map((k) => <ConnRow key={k.id} k={k} m={m} />)}</ul>
            </Section>
          )}
          {shown.length === 0 && !adding && <EmptyNote title="No environments yet">Click Add connection, copy the command and run it in AWS CloudShell or on a Linux server. Each server and account then appears here.</EmptyNote>}
          <ul className="space-y-4">{shown.map((e) => <li key={e.key}><EnvCard e={e} m={m} /></li>)}</ul>
          {g.platform.length > 0 && (
            <Section title="Platform connections" description="Notifications, HTTP APIs and access rules. They belong to no single environment.">
              <ul className="divide-y">{pick(g.platform).map((k) => <ConnRow key={k.id} k={k} m={m} />)}</ul>
            </Section>
          )}
        </>
      )}
    </ConnectionsFrame>
  );
}

function EnvCard({ e, m }: { e: Env; m: Manage }) {
  const role = useAuth().me?.user.role;
  const admin = role === "admin";
  const [moving, setMoving] = useState(false);
  const [said, setSaid] = useState<Record<string, { ok: boolean; detail: string }>>({});
  const [tone, word] = ENV_TONE[e.status];
  const cap = (c: Cap, action: "check" | "on" | "off" | "allow-requests") => {
    if (action === "off" && !confirm(`Switch off "${c.label}" on ${e.name}?\n\nOpsX stops using it. Nothing is uninstalled, and an admin can switch it on again${c.id === "splunk_config_apply" ? " from Add connection" : ""}.`)) return;
    if (action === "allow-requests" && !confirm(`Let engineers request start, stop and restart of Splunk on ${e.name}?\n\nAnother person approves each request.`)) return;
    void m.run(`${e.key}:${c.id}`, async () => {
      const r = await api.post<{ ok: boolean; detail: string }>(`/environments/servers/${e.id}/capabilities/${c.id}`, { action });
      setSaid((x) => ({ ...x, [c.id]: r }));
    }, false);
  };
  const mine = e.connections.map((x) => ({ ...x, k: m.list.find((k) => k.id === x.id) })).filter((x): x is { id: string; shared: boolean; k: Conn } => !!x.k);
  return (
    <Section
      title={<span className="flex flex-wrap items-center gap-2"><span className="min-w-0 break-words">{e.name}</span> <StatusBadge tone={tone} label={word} /></span>}
      description={<>{e.integrations.join(", ")} · {e.identity.length ? <span className="font-mono text-xs">{e.identity.join(" · ")}</span> : "no address known"} · {e.via}{e.environment ? ` · ${e.environment}` : ""}</>}
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
          <span>Customer: <span className="font-medium">{e.customer?.name ?? "Shared"}</span></span>
          {admin && e.type === "server" && <Button size="sm" variant="ghost" aria-expanded={moving} onClick={() => setMoving(!moving)}>{moving ? "Close" : "Change"}</Button>}
          {e.status !== "ok" && <span className="text-muted-foreground">{e.why}.{e.enrollment && ["failed", "needs_you", "running", "awaiting_approval"].includes(e.enrollment.state) && <> <Link to={`/connect/${e.enrollment.id}`} className="text-primary hover:underline">Open its set-up</Link></>}</span>}
        </div>
        {moving && <div className="rounded-lg border p-4"><OwnerForm path={`/environments/servers/${e.id}/owner`} current={e.customer?.id ?? null} submit="Move it" onCancel={() => setMoving(false)} onDone={() => { setMoving(false); m.reload(); }} /><p className="mt-2 text-xs text-muted-foreground">Its Splunk connection moves too. Baselines and history stay with the customer they were made for.</p></div>}
        {e.capabilities.length === 0 ? <p className="text-sm text-muted-foreground">No capability is set up.</p> : (
          <ul className="divide-y rounded-lg border">
            {e.capabilities.map((c) => {
              const [t, w] = CAP_TONE[c.state];
              const now = said[c.id];
              const working = m.busy === `${e.key}:${c.id}` || (c.id === "siem" && m.busy === c.connection);
              const isAgent = e.type === "server" && c.id !== "siem";
              return (
                <li key={`${c.id}:${c.connection}`} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-3 py-2.5">
                  <div className="min-w-0 flex-1 basis-56">
                    <p className="flex flex-wrap items-center gap-2 text-sm font-medium">{c.label} <StatusBadge tone={now && !now.ok ? "bad" : t} label={now && !now.ok ? "No answer" : w} /></p>
                    <p className="text-xs break-words text-muted-foreground" aria-live="polite">{now?.detail ?? c.detail}{!now && c.checkedAt && c.state !== "off" ? ` · ${agoText(c.checkedAt)}` : ""}{c.requests === false && c.state !== "off" ? " · start and stop can't be requested yet" : ""}</p>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {role !== "viewer" && c.state !== "off" && (isAgent ? <Button size="sm" variant="outline" disabled={working} onClick={() => cap(c, "check")}>{working ? "Checking…" : "Check"}</Button> : c.connection && <Button size="sm" variant="outline" disabled={working} onClick={() => void m.run(c.connection!, () => api.post(`/connections/${c.connection}/test`), false)}>{working ? "Checking…" : "Check"}</Button>)}
                    {admin && c.requests === false && c.state !== "off" && <Button size="sm" variant="outline" disabled={working} onClick={() => cap(c, "allow-requests")}>Allow requests</Button>}
                    {admin && isAgent && (c.state === "off" ? <Button size="sm" variant="outline" disabled={working} onClick={() => cap(c, "on")}>Switch on</Button> : <Button size="sm" variant="ghost" disabled={working} onClick={() => cap(c, "off")}>Switch off</Button>)}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        <details>
          <summary className="cursor-pointer text-sm text-muted-foreground hover:text-foreground">Technical connections ({mine.length})</summary>
          <ul className="mt-2 divide-y">{mine.map((x) => <ConnRow key={x.id} k={x.k} shared={x.shared} m={m} />)}</ul>
        </details>
        <div className="flex flex-wrap gap-2 border-t pt-3">
          {e.type === "server" && <Button size="sm" variant="outline" asChild><Link to={`/servers/${e.id}`}>Open server</Link></Button>}
          {e.type === "server" ? <DisconnectButton path={`/environments/servers/${e.id}`} onDone={m.reload} /> : e.enrollment ? <DisconnectButton path={`/enrollments/${e.enrollment.id}`} onDone={m.reload} /> : null}
          {e.type === "aws_account" && !e.enrollment && <p className="text-xs text-muted-foreground">Added by hand: remove it under Cloud › AWS › Accounts.</p>}
          {e.type === "siem" && <p className="text-xs text-muted-foreground">Its server isn't connected. Delete it under Technical connections.</p>}
        </div>
      </div>
    </Section>
  );
}

/** One technical connection, with what can be done to it. The API refuses to delete one that is in use. */
function ConnRow({ k, shared, m }: { k: Conn; shared?: boolean; m: Manage }) {
  const role = useAuth().me?.user.role;
  const isAdmin = role === "admin";
  const canTest = role !== "viewer";
  const lead = isAdmin || role === "soc_lead";
  const { open, setOpen, editing, setEditing, busy, sent, run } = m;
  const test = (id: string) => run(id, () => api.post(`/connections/${id}/test`));
  const trust = async (fingerprint: string) => {
    if (!confirm(`Trust only this certificate for "${k.name}"?\n\nSHA-256 ${fingerprint}\n\nCompare it with the fingerprint shown on the server itself first.`)) return;
    await run(k.id, async () => {
      await api.post(`/connections/${k.id}/trust-certificate`, { fingerprint });
      await api.post(`/connections/${k.id}/test`);
    });
  };
  const forget = () => {
    if (!confirm(`Forget the trusted certificate for "${k.name}"? OpsX stops sending the token until a certificate is trusted again.`)) return;
    void run(k.id, () => api.del(`/connections/${k.id}/trust-certificate`), false);
  };
  const remove = () => {
    if (!confirm(`Delete connection "${k.name}" and its stored secret?\n\nTo remove a whole environment, use Disconnect environment.`)) return;
    void run(k.id, () => api.del(`/connections/${k.id}`), false);
  };
  const st = connState(k.status);
  const where = k.host ? `${k.host}:${k.port}` : k.kind === "ssh" ? `port ${k.port}` : "";
  return (
    <li className="space-y-2 py-3">
      <div>
        <p className="flex flex-wrap items-center gap-2 text-sm font-medium"><span className="min-w-0 break-words">{k.name}</span> {/* An agent channel inside an environment is checked through its capability. */}{(shared === undefined || !["ssh", "aws_ssm"].includes(k.kind) || k.status !== "not_tested") && <StatusBadge tone={st.tone} label={st.word} />}{shared && <span className="text-xs font-normal text-muted-foreground">also used by another environment</span>}</p>
        <p className="text-xs break-words text-muted-foreground">
          {KIND_LABEL[k.kind] ?? k.kind}{where && <> · <span className="font-mono">{where}</span></>}{k.username ? ` · user ${k.username}` : ""} · {["ssh", "aws_ssm"].includes(k.kind) ? "" : <>{k.use_tls ? (k.tls_fingerprint ? "TLS (pinned certificate)" : "TLS") : "no TLS"} · </>} secret {k.has_secret ? "stored" : "none"} · tested {when(k.last_test_at)}
          {k.kind === "aws_ssm" && <> · document <span className="font-mono">{String(k.settings?.document ?? "OpsX-Diagnostic")}</span></>}
          {k.last_discovery && ` · discovered ${when(k.last_discovery.finished_at ?? k.last_discovery.started_at)}`}
        </p>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {canTest && <Button size="sm" variant="outline" disabled={busy === k.id} onClick={() => test(k.id)}>{busy === k.id ? "Working…" : "Run Connection Doctor"}</Button>}
        {canTest && k.kind === "splunk" && (
          <Button size="sm" variant="outline" disabled={busy === k.id || k.status === "not_tested" || k.status === "failed"} title={k.status === "ok" || k.status === "partial" ? "Find indexes, rhythm, settings and monitor records, and propose a baseline" : "Pass the Connection Doctor first"} onClick={() => void run(k.id, () => api.post(`/connections/${k.id}/discover`))}>Run discovery</Button>
        )}
        {lead && k.kind === "email" && <Button size="sm" variant="outline" disabled={busy === k.id} onClick={() => m.notifyTest(k.id)}>{sent === k.id ? <><Check /> Sent to you</> : "Send test email"}</Button>}
        {(k.last_test_result || k.last_discovery) && <Button size="sm" variant="ghost" aria-expanded={open === k.id} onClick={() => setOpen(open === k.id ? null : k.id)}>{open === k.id ? "Hide result" : "Show result"}</Button>}
        {isAdmin && k.tls_fingerprint && <Button size="sm" variant="ghost" onClick={forget}>Forget certificate</Button>}
        {isAdmin && <Button size="sm" variant="ghost" aria-expanded={editing === k.id} onClick={() => setEditing(editing === k.id ? null : k.id)}>{editing === k.id ? "Close edit" : "Edit"}</Button>}
        {isAdmin && <Button size="sm" variant="ghost" className="text-status-bad hover:text-status-bad" onClick={remove}>Delete</Button>}
      </div>
      {editing === k.id && <div className="legacy"><NewConnection customers={m.customers} initial={k} onCancel={() => setEditing(null)} onDone={() => { setEditing(null); m.reload(); }} /></div>}
      {k.health && (
        <p className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted-foreground">Splunk health report</span>
          <StatusBadge tone={toneOf(k.health.value.condition)} />
          <span className="text-muted-foreground">{k.health.value.condition === "healthy" ? k.health.value.explanation : <Link to="/issues" className="text-primary hover:underline">{k.health.value.explanation}</Link>} · read {when(k.health.observed_at)}</span>
        </p>
      )}
      {open === k.id && k.last_test_result && <div className="v3-fade"><DoctorChecks checks={k.last_test_result} onTrust={isAdmin ? (fp) => void trust(fp) : undefined} /></div>}
      {open === k.id && k.last_discovery && (
        <div className="v3-fade space-y-2">
          <h3 className="flex flex-wrap items-center gap-2 text-sm font-medium">Discovery <StatusBadge tone={CONN_STATE[k.last_discovery.status]?.tone ?? "unk"} label={k.last_discovery.status} /> <span className="font-normal text-muted-foreground">{when(k.last_discovery.finished_at)}</span></h3>
          <DoctorChecks checks={k.last_discovery.steps} />
          <p className="text-xs text-muted-foreground">Proposals appear on each customer's Baseline tab for approval.</p>
        </div>
      )}
    </li>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Notifications: "Who gets told what, and how does an approval stay safe?"

const WHO_GETS_WHAT: Array<[string, string, string]> = [
  ["New alarm · Broken, Degraded or Unknown", "Email to SOC leads and admins", "live customers and shared servers · once per cause"],
  ["Alarm gets worse (→ Broken)", "Email to SOC leads and admins", "same rules"],
  ["Recovery verified (3 Healthy checks)", "Email to SOC leads and admins", "only if the alarm was sent"],
  ["Backup failed or incomplete", "Email to SOC leads and admins", "every failure; the audit log always has it"],
  ["Maintenance window", "muted", "evidence and issues still recorded"],
  ["Onboarding / shadow customers", "never", "until Go live"],
  ["Change waiting for approval", "OpsX sidebar badge, and email to the approver", "the email only opens OpsX; it never approves by itself"],
  ["Send to manager", "OpsX (Shared with me), and email when chosen", "informs only; never approves or runs anything"],
];
const SAFE_APPROVAL = [
  "Only a SOC lead or admin approves, and never their own request.",
  "Every decision is signed with the person's name and written to the audit log.",
  "Approving opens the maintenance window; it does not run anything.",
  "A link in an email only opens OpsX, where you sign in (email scanners click links, so a link alone never approves).",
];

interface NotifLog { id: string; at: string; kind: string; subject: string; recipients: number; ok: boolean; detail: string }
const NOTIF_KIND: Record<string, string> = {
  "situation.opened": "Alarm",
  "situation.worse": "Alarm worse",
  "situation.resolved": "Recovered",
  "backup.problem": "Backup",
  test: "Test",
};

export function NotificationsPage() {
  const role = useAuth().me?.user.role;
  const lead = role === "admin" || role === "soc_lead";
  const conns = useLoad(() => api.get<Conn[]>("/connections"));
  const log = useLoad(() => api.get<NotifLog[]>("/connections/notifications/log"));
  const [sent, setSent] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [all, setAll] = useState(false);
  const mail = (conns.data ?? []).filter((k) => k.kind === "email");
  // Slack was removed (owner, 11 Dec). Connections made before stay listed under Manage, unused, until an admin removes them.
  const oldSlack = (conns.data ?? []).filter((k) => k.kind === "slack");
  const test = async (id: string) => {
    setError(null);
    try {
      await api.post(`/connections/${id}/notify-test`);
      setSent(id);
      log.reload();
    } catch (e) {
      setError(e);
    }
  };
  const rows = log.data ?? [];
  const failed = rows.filter((r) => !r.ok).length;
  const shown = all ? rows : rows.slice(0, 8);
  return (
    <ConnectionsFrame
      title={conns.data ? (mail.length ? "Notifications & approvals" : "No email sender yet") : "Notifications & approvals"}
      tone={conns.data && !mail.length ? "unk" : undefined}
      sub="Email is the only channel. Who gets told what, and how an approval stays safe."
    >
      <ErrorBlock error={error ?? conns.error} what="notification channels" />
      {!conns.data && !conns.error && <LoadingBlock rows={5} />}
      {conns.data && (
        <div className="grid gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <div className="space-y-4">
            <Section title="Email senders" description="Alarms, backup notices and change emails go out through the organization sender">
              {mail.length ? (
                <ul className="divide-y">
                  {mail.map((k) => {
                    const st = connState(k.status);
                    return (
                      <li key={k.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                        <span className="min-w-0">
                          <span className="block truncate text-sm font-medium">{k.name}</span>
                          <span className="block text-xs text-muted-foreground">{k.has_secret ? "credentials stored, encrypted" : "no credentials stored"}</span>
                        </span>
                        <span className="flex items-center gap-2">
                          <StatusBadge tone={st.tone} label={st.word} />
                          {lead && <Button size="sm" variant="outline" onClick={() => test(k.id)}>{sent === k.id ? <><Check /> Sent to you</> : "Send test email"}</Button>}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">No email sender yet, so nobody is told about alarms. An admin adds one (SMTP or Microsoft 365) under <Link to="/connections/manage" className="text-primary hover:underline">Connections</Link>.</p>
              )}
              {oldSlack.length > 0 && <p className="mt-3 text-xs text-muted-foreground">{oldSlack.length} Slack connection{oldSlack.length > 1 ? "s" : ""} from before stay{oldSlack.length > 1 ? "" : "s"} under Manage and {oldSlack.length > 1 ? "are" : "is"} no longer used. An admin may remove {oldSlack.length > 1 ? "them" : "it"}.</p>}
            </Section>
            <Section
              title="Recent notifications"
              description={log.data ? (rows.length ? `${rows.length} recorded${failed ? ` · ${failed} not delivered` : ""}` : "Nothing sent yet") : undefined}
              action={rows.length > 8 ? <Button size="sm" variant="ghost" onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${rows.length}`}</Button> : undefined}
              flush
            >
              <ErrorBlock error={log.error} what="the notification log" />
              {!log.data && !log.error && <div className="p-4"><LoadingBlock rows={3} /></div>}
              {rows.length > 0 && (
                <ul className="divide-y">
                  {shown.map((r) => (
                    <li key={r.id} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-x-3 px-5 py-2.5 text-sm">
                      <StatusIcon tone={r.ok ? "ok" : "bad"} className="mt-0.5" />
                      <span className="min-w-0">
                        <span className="block truncate" title={r.subject}>{r.subject}</span>
                        <span className="block truncate text-xs text-muted-foreground" title={r.detail}>{NOTIF_KIND[r.kind] ?? r.kind} · {r.recipients} recipient{r.recipients === 1 ? "" : "s"} · {r.ok ? "delivered to the mail server" : r.detail}</span>
                      </span>
                      <span className="text-xs whitespace-nowrap text-muted-foreground tabular-nums">{agoText(r.at)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Section>
          </div>
          <div className="space-y-4 self-start">
            <Section title="Who gets what" flush>
              <ul className="divide-y">
                {WHO_GETS_WHAT.map(([what, where, rule]) => (
                  <li key={what} className="px-5 py-2.5 text-sm">
                    <span className="block font-medium">{what}</span>
                    <span className="block text-xs text-muted-foreground">{where} · {rule}</span>
                  </li>
                ))}
              </ul>
            </Section>
            <Section title="How an approval stays safe">
              <ul className="space-y-2">
                {SAFE_APPROVAL.map((t) => (
                  <li key={t} className="flex items-start gap-2 text-sm"><StatusIcon tone="ok" className="mt-0.5" /> {t}</li>
                ))}
              </ul>
            </Section>
          </div>
        </div>
      )}
    </ConnectionsFrame>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Integrations: "What can OpsX read, and with which permission?" A connector is built when its connection type
// exists in OpsX; planned ones are not built yet and say so.

const CATALOG: Array<{ kinds: string[]; name: string; what: string; reads: string; permission: string; built: boolean }> = [
  { kinds: ["splunk"], name: "Splunk Enterprise", what: "SIEM connector", reads: "source freshness, licence usage, health report, _introspection, forwarders, index settings", permission: "read-only role (search, list_health), REST 8089", built: true },
  { kinds: ["aws", "aws_billing"], name: "AWS", what: "cloud inventory, metrics and cost", reads: "EC2 and other resources, CloudWatch metrics and alarms, Cost Explorer", permission: "IAM read-only roles", built: true },
  { kinds: ["aws_change"], name: "AWS operations", what: "approved AWS changes", reads: "nothing by itself: changes run only through the operation engine (preview, approval, precheck, read-back)", permission: "a separate operator role per tier, assumed with an external ID", built: true },
  { kinds: ["email"], name: "Email (SMTP or Microsoft 365)", what: "notifications and change emails", reads: "sends alarm, backup and change emails; a link only opens OpsX", permission: "SMTP account, or an app with Mail.Send for the sender only", built: true },
  { kinds: ["http"], name: "HTTP API", what: "integration packages for workflows", reads: "GET and HEAD reads of an approved package", permission: "token, API key or user per connection", built: true },
  { kinds: ["ssh", "aws_ssm"], name: "SSH / AWS SSM", what: "server checks for workflows", reads: "allow-listed commands only, never a shell", permission: "a low-privilege user or an SSM-only role; approval per policy", built: true },
  { kinds: [], name: "Push API / OpenTelemetry", what: "any tool can send status", reads: "heartbeats and results from scripts or agents", permission: "API token per customer", built: false },
  { kinds: [], name: "Microsoft Sentinel", what: "second SIEM connector", reads: "Health table, data connector status, usage", permission: "read-only app registration", built: false },
  { kinds: [], name: "ServiceNow / Jira", what: "tickets & changes", reads: "sync change requests and issues", permission: "integration user", built: false },
];

export function IntegrationsPage() {
  const conns = useLoad(() => api.get<Conn[]>("/connections"));
  const all = conns.data ?? [];
  return (
    <ConnectionsFrame title="Integrations" sub="What can OpsX read, and with which permission? Adding a vendor means adding a connector, never a new data model.">
      <ErrorBlock error={conns.error} what="connections" />
      {!conns.data && !conns.error && <LoadingBlock rows={6} />}
      {conns.data && (
        <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {CATALOG.map((c) => {
            const mine = all.filter((k) => c.kinds.includes(k.kind));
            const ok = mine.filter((k) => k.status === "ok");
            const last = mine.map((k) => k.health?.observed_at ?? k.last_test_at).filter((x): x is string => !!x).sort().pop() ?? null;
            const [tone, word]: [Tone, string] = !c.built ? ["unk", "Planned"] : !mine.length ? ["unk", "Not connected"] : ok.length === mine.length ? ["ok", "Connected"] : ["warn", "Needs attention"];
            return (
              <li key={c.name}>
                <Section
                  className="h-full"
                  title={c.name}
                  description={`${c.what}${mine.length ? ` · ${mine.length} connection${mine.length > 1 ? "s" : ""}` : ""}`}
                  action={<StatusBadge tone={tone} label={word} />}
                >
                  <div className="space-y-1.5 text-sm">
                    <p><span className="text-muted-foreground">Reads:</span> {c.reads}</p>
                    <p><span className="text-muted-foreground">Permission:</span> {c.permission}</p>
                    <p className="text-xs text-muted-foreground">{!c.built ? "Not built yet." : last ? `last success ${agoText(last)}` : "no successful read yet"}</p>
                  </div>
                </Section>
              </li>
            );
          })}
        </ul>
      )}
      <p className="text-xs text-muted-foreground"><Explain>{"Reading is always read-only. Commands use a separate role and pass the allow-list and, where the policy says so, an approval."}</Explain></p>
    </ConnectionsFrame>
  );
}
