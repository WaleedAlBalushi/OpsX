import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Check } from "lucide-react";
import { api, when } from "../../api";
import { useAuth } from "../../auth";
import { useLoad } from "../../ui";
import { NewConnection } from "../../pages/Connections";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { allowed, WORKSPACES } from "../nav";
import { EmptyNote, ErrorBlock, Kpi, LoadingBlock, PageHeader, Section, V3Page, KpiStrip, ViewTabs } from "../page";
import { agoText, StatusBadge, StatusIcon, toneOf, type Tone } from "../status";

// Administration · Connections (V3). Onboarding & doctor, the connections themselves, notifications and the
// integration catalog. Owner APIs: /api/connections (+ /test, /discover, /notify-test, /trust-certificate),
// /api/onboarding/:customer, /api/customers, /api/issues. Reading is read-only; secrets are stored sealed and never
// returned. Writes are role-checked and audited by the API. Technical baselines live at /connections/baselines.

interface DocCheck {
  name: string;
  state: "ok" | "warn" | "fail" | "skip";
  detail: string;
  fix?: string;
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
  steps: Array<{ name: string; state: DocCheck["state"]; detail: string }>;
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
      <PageHeader title={title} tone={tone} sub={sub} actions={<>{role === "admin" && <Button asChild size="sm" variant={actions ? "outline" : "default"}><Link to="/connect">Connect environment</Link></Button>}{actions}</>} />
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
                          <span>
                            <span className="block text-sm">{s.name}</span>
                            <span className="block text-xs text-muted-foreground">{s.detail}</span>
                          </span>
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
          <p className="text-xs text-muted-foreground">Read-only accounts only. Secrets are kept encrypted and never displayed. Add, trust certificates, discover or delete under Connections.</p>
        </>
      )}
    </ConnectionsFrame>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Connections: "Where does OpsX read evidence from, and does each connection work?"

export function ConnectionsPage() {
  const role = useAuth().me?.user.role;
  const isAdmin = role === "admin";
  const canTest = role !== "viewer";
  const lead = isAdmin || role === "soc_lead";
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const list = useLoad(() => api.get<Conn[]>("/connections"));
  const customers = useLoad(() => api.get<Array<{ id: string; name: string }>>("/customers"));
  const run = async (id: string, fn: () => Promise<unknown>, show = true) => {
    setBusy(id);
    setError(null);
    try {
      await fn();
      if (show) setOpen(id);
      list.reload();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(null);
    }
  };
  const test = (id: string) => run(id, () => api.post(`/connections/${id}/test`));
  const trust = async (k: Conn, fingerprint: string) => {
    if (!confirm(`Trust only this certificate for "${k.name}"?\n\nSHA-256 ${fingerprint}\n\nCompare it with the fingerprint shown on the server itself first.`)) return;
    await run(k.id, async () => {
      await api.post(`/connections/${k.id}/trust-certificate`, { fingerprint });
      await api.post(`/connections/${k.id}/test`);
    });
  };
  const forget = (k: Conn) => {
    if (!confirm(`Forget the trusted certificate for "${k.name}"? OpsX stops sending the token until a certificate is trusted again.`)) return;
    void run(k.id, () => api.del(`/connections/${k.id}/trust-certificate`), false);
  };
  const notifyTest = (id: string) => {
    setSent(null);
    void run(id, async () => {
      await api.post(`/connections/${id}/notify-test`);
      setSent(id);
    }, false);
  };
  const remove = (k: Conn) => {
    if (!confirm(`Delete connection "${k.name}" and its stored secret?`)) return;
    void run(k.id, () => api.del(`/connections/${k.id}`), false);
  };
  const all = list.data ?? [];
  const count = (s: string) => all.filter((k) => (CONN_STATE[k.status] ? k.status : "none") === s).length;
  return (
    <ConnectionsFrame
      title={list.data ? (all.length ? `${count("ok")} of ${all.length} connections healthy` : "Connections") : "Connections"}
      tone={list.data && all.length ? (count("ok") === all.length ? "ok" : "warn") : undefined}
      sub="Where does OpsX read evidence from, and does each connection work? Read-only accounts only. OpsX only sends credentials to a trusted or pinned certificate."
      actions={isAdmin && <Button size="sm" variant={adding ? "outline" : "default"} onClick={() => setAdding(!adding)}>{adding ? "Close" : "Add connection"}</Button>}
    >
      {adding && (
        <div className="legacy">
          <NewConnection customers={customers.data ?? []} onDone={() => { setAdding(false); list.reload(); }} />
        </div>
      )}
      <div className="rounded-lg border border-status-warn/40 bg-status-warn/8 px-4 py-3 text-sm">
        The Connection Doctor checks DNS, network and TLS for real. Splunk connections also check login, permission and a test query. Other types show "Not run" until their connector is installed, never "OK".
      </div>
      <ErrorBlock error={error ?? list.error} what="connections" />
      {!list.data && !list.error && <LoadingBlock rows={5} />}
      {list.data && (
        <>
          <KpiStrip>
            <Kpi label="Healthy" value={count("ok")} tone={count("ok") ? "ok" : undefined} note="passed the last check" />
            <Kpi label="Partly" value={count("partial")} tone={count("partial") ? "warn" : undefined} note="some checks warn" />
            <Kpi label="Failed" value={count("failed")} tone={count("failed") ? "bad" : undefined} note="see what to fix" />
            <Kpi label="Not tested" value={count("none")} tone={count("none") ? "unk" : undefined} note="never counted as healthy" />
          </KpiStrip>
          {all.length === 0 && !adding && (
            <EmptyNote title="No connections yet" action={isAdmin && <Button size="sm" onClick={() => setAdding(true)}>Add your first connection</Button>}>
              Add your SIEM, for example a Splunk server in the AWS lab. OpsX only reads; it never changes anything there.
            </EmptyNote>
          )}
          <ul className="space-y-3">
            {all.map((k) => {
              const st = connState(k.status);
              const where = k.host ? `${k.host}:${k.port}` : k.kind === "ssh" ? `servers chosen in Servers & access · port ${k.port}` : "servers chosen in Servers & access";
              return (
                <li key={k.id}>
                  <Section
                    title={<span className="flex flex-wrap items-center gap-2">{k.name} <StatusBadge tone={st.tone} label={st.word} /></span>}
                    description={
                      <>
                        {KIND_LABEL[k.kind] ?? k.kind} · <span className="font-mono">{where}</span> · {k.use_tls ? (k.tls_fingerprint ? "TLS (pinned certificate)" : "TLS") : "no TLS"} · {k.customer_name ?? "shared"} · secret {k.has_secret ? "stored" : "none"} · tested {when(k.last_test_at)}
                        {k.last_discovery && ` · discovered ${when(k.last_discovery.finished_at ?? k.last_discovery.started_at)}`}
                      </>
                    }
                  >
                    <div className="space-y-3">
                      <div className="flex flex-wrap gap-1.5">
                        {canTest && <Button size="sm" variant="outline" disabled={busy === k.id} onClick={() => test(k.id)}>{busy === k.id ? "Working…" : "Run Connection Doctor"}</Button>}
                        {canTest && k.kind === "splunk" && (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={busy === k.id || k.status === "not_tested" || k.status === "failed"}
                            title={k.status === "ok" || k.status === "partial" ? "Find indexes, rhythm, settings and monitor records, and propose a baseline" : "Pass the Connection Doctor first"}
                            onClick={() => run(k.id, () => api.post(`/connections/${k.id}/discover`))}
                          >
                            Run discovery
                          </Button>
                        )}
                        {lead && k.kind === "slack" && (
                          <Button size="sm" variant="outline" disabled={busy === k.id} onClick={() => notifyTest(k.id)}>
                            {sent === k.id ? <><Check /> Sent</> : "Send test message"}
                          </Button>
                        )}
                        {(k.last_test_result || k.last_discovery) && <Button size="sm" variant="ghost" aria-expanded={open === k.id} onClick={() => setOpen(open === k.id ? null : k.id)}>{open === k.id ? "Hide result" : "Show result"}</Button>}
                        {isAdmin && k.tls_fingerprint && <Button size="sm" variant="ghost" onClick={() => forget(k)}>Forget certificate</Button>}
                        {isAdmin && <Button size="sm" variant="ghost" aria-expanded={editing === k.id} onClick={() => setEditing(editing === k.id ? null : k.id)}>{editing === k.id ? "Close edit" : "Edit"}</Button>}
                        {isAdmin && <Button size="sm" variant="ghost" className="text-status-bad hover:text-status-bad" onClick={() => remove(k)}>Delete</Button>}
                      </div>
                      {editing === k.id && (
                        <div className="legacy">
                          <NewConnection
                            customers={customers.data ?? []}
                            initial={k}
                            onCancel={() => setEditing(null)}
                            onDone={() => { setEditing(null); list.reload(); }}
                          />
                        </div>
                      )}
                      {k.kind === "aws_ssm" && <p className="text-xs text-muted-foreground">SSM document <span className="font-mono">{String(k.settings?.document ?? "not set (uses OpsX-Diagnostic)")}</span></p>}
                      {k.health && (
                        <p className="flex flex-wrap items-center gap-2 text-sm">
                          <span className="text-muted-foreground">Splunk health report</span>
                          <StatusBadge tone={toneOf(k.health.value.condition)} />
                          <span className="text-muted-foreground">
                            {k.health.value.condition === "healthy" ? k.health.value.explanation : <Link to="/issues" className="text-primary hover:underline">{k.health.value.explanation}</Link>} · read {when(k.health.observed_at)}
                          </span>
                        </p>
                      )}
                      {open === k.id && k.last_test_result && <div className="v3-fade"><DoctorChecks checks={k.last_test_result} onTrust={isAdmin ? (fp) => trust(k, fp) : undefined} /></div>}
                      {open === k.id && k.last_discovery && (
                        <div className="v3-fade space-y-2">
                          <h3 className="flex flex-wrap items-center gap-2 text-sm font-medium">
                            Discovery <StatusBadge tone={CONN_STATE[k.last_discovery.status]?.tone ?? "unk"} label={k.last_discovery.status} />
                            <span className="font-normal text-muted-foreground">{when(k.last_discovery.finished_at)}</span>
                          </h3>
                          <DoctorChecks checks={k.last_discovery.steps} />
                          <p className="text-xs text-muted-foreground">Proposals appear on each customer's Baseline tab for approval.</p>
                        </div>
                      )}
                    </div>
                  </Section>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </ConnectionsFrame>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Notifications: "Who gets told what, and how does an approval stay safe?"

const WHO_GETS_WHAT: Array<[string, string, string]> = [
  ["New alarm · Broken, Degraded or Unknown", "Slack channel", "live customers and shared servers · once per cause"],
  ["Alarm gets worse (→ Broken)", "Slack channel", "same rules"],
  ["Recovery verified (3 Healthy checks)", "Slack channel", "only if the alarm was sent"],
  ["Maintenance window", "muted", "evidence and issues still recorded"],
  ["Onboarding / shadow customers", "never", "until Go live"],
  ["Change waiting for approval", "OpsX sidebar badge, and email when a sender is set", "the email only opens OpsX; it never approves by itself"],
];
const SAFE_APPROVAL = [
  "Only a SOC lead or admin approves, and never their own request.",
  "Every decision is signed with the person's name and written to the audit log.",
  "Approving opens the maintenance window; it does not run anything.",
  "A link in Slack or email only opens OpsX, where you sign in (email scanners click links, so a link alone never approves).",
];

export function NotificationsPage() {
  const role = useAuth().me?.user.role;
  const lead = role === "admin" || role === "soc_lead";
  const conns = useLoad(() => api.get<Conn[]>("/connections"));
  const issues = useLoad(() =>
    api.get<{ open: Array<{ id: string; title: string; condition: string; explanation: string; customer_name: string | null; connection_name: string | null; investigation: { conclusion?: string } | null }> }>("/issues"),
  );
  const [sent, setSent] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const slack = (conns.data ?? []).filter((k) => k.kind === "slack");
  const mail = (conns.data ?? []).filter((k) => k.kind === "email");
  const sample = issues.data?.open[0];
  const test = async (id: string) => {
    setError(null);
    try {
      await api.post(`/connections/${id}/notify-test`);
      setSent(id);
    } catch (e) {
      setError(e);
    }
  };
  const channel = (key: string, name: ReactNode, sub: string, tone: Tone, word: string, action?: ReactNode) => (
    <li key={key} className="flex flex-wrap items-center justify-between gap-2 py-3">
      <span>
        <span className="block text-sm">{name}</span>
        <span className="block text-xs text-muted-foreground">{sub}</span>
      </span>
      <span className="flex items-center gap-2">
        <StatusBadge tone={tone} label={word} />
        {action}
      </span>
    </li>
  );
  return (
    <ConnectionsFrame
      title={conns.data ? (slack.length || mail.length ? "Notifications & approvals" : "No notification channel yet") : "Notifications & approvals"}
      tone={conns.data && !slack.length && !mail.length ? "unk" : undefined}
      sub="Who gets told what, where, and how an approval stays safe."
    >
      <ErrorBlock error={error ?? conns.error} what="notification channels" />
      {!conns.data && !conns.error && <LoadingBlock rows={5} />}
      {conns.data && (
        <div className="grid gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <div className="space-y-4">
            <Section title="Channels">
              <ul className="divide-y">
                {slack.map((k) =>
                  channel(
                    k.id,
                    <><span className="font-medium">Slack</span> · {k.name}</>,
                    `alarm messages · ${k.has_secret ? "webhook stored" : "no webhook"}`,
                    k.has_secret ? "ok" : "unk",
                    k.has_secret ? "Ready" : "No webhook",
                    lead && <Button size="sm" variant="outline" onClick={() => test(k.id)}>{sent === k.id ? <><Check /> Sent</> : "Send test"}</Button>,
                  ),
                )}
                {mail.map((k) => {
                  const st = connState(k.status);
                  return channel(k.id, <><span className="font-medium">Email</span> · {k.name}</>, "change request emails", st.tone, st.word);
                })}
              </ul>
              {slack.length === 0 && (
                <p className="text-sm text-muted-foreground">
                  No Slack channel yet. Add a Slack connection (host hooks.slack.com, webhook URL as the secret) under <Link to="/connections/manage" className="text-primary hover:underline">Connections</Link>.
                </p>
              )}
              {mail.length === 0 && <p className="mt-2 text-sm text-muted-foreground">No email sender yet. An admin adds one (SMTP or Microsoft 365) under Connections.</p>}
            </Section>
            <Section title="Who gets what" description="What OpsX sends today" flush>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-5">Event</TableHead>
                    <TableHead>Where</TableHead>
                    <TableHead className="pr-5">Rule</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {WHO_GETS_WHAT.map(([what, where, rule]) => (
                    <TableRow key={what}>
                      <TableCell className="pl-5 text-sm whitespace-normal">{what}</TableCell>
                      <TableCell className="text-sm whitespace-normal">{where}</TableCell>
                      <TableCell className="pr-5 text-xs whitespace-normal text-muted-foreground">{rule}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Section>
            <Section title="How an approval stays safe">
              <ul className="space-y-2">
                {SAFE_APPROVAL.map((t) => (
                  <li key={t} className="flex items-start gap-2 text-sm"><StatusIcon tone="ok" className="mt-0.5" /> {t}</li>
                ))}
              </ul>
            </Section>
          </div>
          <Section className="self-start" title="Slack preview" description={sample ? "The message for the newest open alarm" : "Appears when an alarm is open"}>
            <ErrorBlock error={issues.error} what="open alarms" />
            {sample ? (
              <div className="space-y-2 rounded-lg border bg-muted/40 p-3 text-sm">
                <div className="flex items-center gap-2">
                  <span className="grid size-7 place-items-center rounded-md bg-primary text-xs font-semibold text-primary-foreground">Ox</span>
                  <span className="font-medium">OpsX</span>
                  <span className="rounded border px-1 text-[10px] text-muted-foreground">APP</span>
                </div>
                <p className="flex flex-wrap items-center gap-1.5">
                  <StatusBadge tone={toneOf(sample.condition)} />
                  <span>{sample.customer_name ?? `Shared · ${sample.connection_name}`} · {sample.title}</span>
                </p>
                <p className="text-xs">Why: {sample.explanation}</p>
                {sample.investigation?.conclusion && <p className="text-xs">OpsX investigated: {sample.investigation.conclusion}</p>}
              </div>
            ) : (
              issues.data && <p className="text-sm text-muted-foreground">No open alarm right now.</p>
            )}
          </Section>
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
  { kinds: ["slack"], name: "Slack", what: "notifications", reads: "sends alarm messages to a channel", permission: "incoming webhook URL", built: true },
  { kinds: ["email"], name: "Email (SMTP or Microsoft 365)", what: "change request emails", reads: "sends emails; a link only opens OpsX", permission: "SMTP account, or an app with Mail.Send for the sender only", built: true },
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
      <p className="text-xs text-muted-foreground">Reading is always read-only. Commands use a separate role and pass the allow-list and, where the policy says so, an approval.</p>
    </ConnectionsFrame>
  );
}
