import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ArrowLeft, Check, CircleAlert, Cloud, Copy, Download, Loader2, Minus, Server, ShieldCheck, X } from "lucide-react";
import { api, ApiError } from "../../api";
import { useAuth } from "../../auth";
import { useLoad } from "../../ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { EmptyNote, ErrorBlock, LoadingBlock, PageHeader, V3Page } from "../page";
import { agoText, StatusBadge, type Tone } from "../status";
import { Panel } from "../aws/kit";

// Connect environment (ADR-0018). One question: "What do I connect, and what is OpsX doing about it right now?"
// Pick what to connect and what OpsX may do; OpsX does the rest and asks only when a person is really needed.
// Owner API: /api/enrollments.

interface Capability { id: string; label: string; what: string; sensitive: boolean; default: boolean }
interface Adapter { id: string; label: string; kind: "cloud_account" | "server" | "siem"; what: string; why?: string; available: boolean; capabilities: Capability[] }
type StepState = "pending" | "running" | "done" | "unavailable" | "needs_you" | "failed";
interface Help { why: string; where?: string; command?: string; instructions?: string[]; paste?: boolean; file?: { name: string } }
interface Step { key: string; stage: string; title: string; state: StepState; attempts: number; detail: string | null; help: Help | null; started_at: string | null; finished_at: string | null }
type State = "awaiting_approval" | "running" | "needs_you" | "active" | "failed" | "cancelled";
interface Row { id: string; provider: string; name: string; customer: string | null; environment: string; target: string; state: State; capabilities: string[]; created_at: string; summary: { verified: number; total: number }; steps: Step[] }
interface Detail extends Row { creator: string; created_by: string; approver: string | null; server_id: string | null; next_run_at: string; capabilitySpecs: Capability[] }
interface CapState { state: "ready" | "not_set_up" | "denied" | "not_supported" | "unknown"; detail: string }
interface Siem { id: string; name: string; siem: string; customer: string | null; capabilities: Record<string, CapState> }
interface Candidate { parent_id: string; account: string; instance_id: string; name: string | null; region: string; state: string | null; ip: string | null; allowed: boolean | null; enrollment_id: string | null; server: string | null }

const PIPELINE = ["discover", "identify", "plan", "authorize", "install", "configure", "connect", "verify", "monitor"] as const;
const field = "h-9 w-full rounded-md border bg-transparent px-2 text-sm";

function stateOf(r: Pick<Row, "state" | "summary">): [string, Tone] {
  if (r.state === "active") return r.summary.verified === r.summary.total ? ["Connected", "ok"] : [`Connected, ${r.summary.verified} of ${r.summary.total}`, "warn"];
  return ({ awaiting_approval: ["Waiting for approval", "warn"], running: ["Working", "info"], needs_you: ["Needs you", "warn"], failed: ["Stopped", "warn"], cancelled: ["Cancelled", "unk"] } as Record<string, [string, Tone]>)[r.state]!;
}

export function ConnectPage() {
  const { id } = useParams();
  return id ? <Pipeline id={id} /> : <Start />;
}

// ---- Everything that is connected, and the way to connect more -------------------------------------------------------

function Start() {
  const admin = useAuth().me?.user.role === "admin";
  const [params, setParams] = useSearchParams();
  const cat = useLoad(() => api.get<{ adapters: Adapter[] }>("/enrollments/catalog"), []);
  const list = useLoad(() => api.get<{ enrollments: Row[] }>("/enrollments"), []);
  const pick = cat.data?.adapters.find((a) => a.id === params.get("what") && a.available);
  const kind = params.get("kind");
  const rows = (list.data?.enrollments ?? []).filter((e) => e.state !== "cancelled");
  const waiting = rows.filter((r) => r.state === "needs_you" || r.state === "awaiting_approval" || r.state === "failed").length;
  return (
    <V3Page className="max-w-[1200px]">
      <PageHeader
        title={pick ? `Connect: ${pick.label}` : waiting ? `${waiting} connection${waiting === 1 ? " needs" : "s need"} attention` : "Connect environment"}
        tone={!pick && waiting ? "warn" : undefined}
        sub="Choose what to connect and what OpsX may do. OpsX finds, installs, connects and checks by itself, and asks only when a person is needed."
        actions={pick ? <Button size="sm" variant="outline" onClick={() => setParams({})}><ArrowLeft aria-hidden /> Back</Button> : undefined}
      />
      <ErrorBlock error={cat.error ?? list.error} what="the connections" />
      {!cat.data && !cat.error && <LoadingBlock rows={4} />}
      {cat.data && pick && admin && <Wizard key={pick.id} a={pick} />}
      {cat.data && !pick && (
        <>
          {admin ? (
            <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {[...cat.data.adapters].sort((x, y) => Number(y.available) - Number(x.available)).filter((a) => !kind || a.kind === kind).map((a) => (
                <li key={a.id}>
                  <button type="button" disabled={!a.available} onClick={() => setParams({ what: a.id })}
                    className={cn("flex h-full w-full flex-col gap-2 rounded-2xl border bg-card p-4 text-left transition-colors focus-visible:outline-2 focus-visible:outline-ring", a.available ? "hover:border-primary/60" : "opacity-60")}>
                    <span className="flex items-center gap-2 font-medium">{a.kind === "cloud_account" ? <Cloud className="size-5" aria-hidden /> : <Server className="size-5" aria-hidden />}{a.label}</span>
                    <span className="text-sm text-muted-foreground">{a.what}</span>
                    {!a.available && <span className="mt-auto text-xs text-muted-foreground">Not available yet. {a.why?.replace(/^Not built yet\.\s*/, "")}</span>}
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">Only admins connect environments. You can follow the progress below.</p>
          )}
          <Panel title="Connected through this page" note="Connections made earlier by hand keep working; they're in Settings › Connections.">
            {!list.data && !list.error && <LoadingBlock rows={2} />}
            {list.data && rows.length === 0 && <EmptyNote title="Nothing yet">Start with the AWS account: the servers come after it.</EmptyNote>}
            <ul className="divide-y">
              {rows.map((r) => {
                const [word, tone] = stateOf(r);
                const now = r.steps.find((s) => s.state !== "done" && s.state !== "unavailable");
                return (
                  <li key={r.id}>
                    <Link to={`/connect/${r.id}`} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 rounded-md px-2 py-3 hover:bg-accent/40 focus-visible:outline-2 focus-visible:outline-ring">
                      <span className="min-w-0"><span className="block truncate font-medium">{r.name}</span><span className="text-xs text-muted-foreground">{cat.data?.adapters.find((a) => a.id === r.provider)?.label} · {r.customer ?? "Shared"} · {r.environment}</span></span>
                      <span className="flex items-center gap-3 text-sm text-muted-foreground">{now && r.state !== "active" ? now.title : null}<StatusBadge tone={tone} label={word} /></span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </Panel>
          <SiemPanel />
        </>
      )}
    </V3Page>
  );
}

const CAP_WORD: Record<CapState["state"], [string, string]> = {
  ready: ["Ready", "text-status-ok"], not_set_up: ["Not set up", "text-muted-foreground"], denied: ["No permission", "text-status-warn"],
  not_supported: ["Not supported", "text-muted-foreground"], unknown: ["Not checked", "text-muted-foreground"],
};
const CAP_LABEL: Record<string, string> = { search: "Search", ingestion: "Ingestion", health: "Health", configuration: "Configuration", service_control: "Service control", infrastructure: "Its server" };

/** Every connected SIEM and what really works on it, from the last checks. */
function SiemPanel() {
  const d = useLoad(() => api.get<{ connections: Siem[] }>("/siem/connections"), []);
  const list = d.data?.connections ?? [];
  if (d.data && !list.length) return null;
  return (
    <Panel title="What each SIEM can do" note="From OpsX's last check. Not every SIEM supports everything.">
      <ErrorBlock error={d.error} what="the SIEMs" />
      {!d.data && !d.error && <LoadingBlock rows={2} />}
      <ul className="divide-y">
        {list.map((s) => (
          <li key={s.id} className="space-y-2 py-3">
            <p className="text-sm font-medium">{s.name} <span className="font-normal text-muted-foreground">· {s.siem} · {s.customer ?? "Shared"}</span></p>
            <ul className="grid grid-cols-2 gap-x-6 gap-y-1 sm:grid-cols-3">
              {Object.entries(s.capabilities).map(([k, c]) => (
                <li key={k} className="flex justify-between gap-2 text-xs" title={c.detail}><span>{CAP_LABEL[k] ?? k}</span><span className={CAP_WORD[c.state][1]}>{CAP_WORD[c.state][0]}</span></li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function Labelled({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return <label className="grid gap-1.5 text-sm"><span className="font-medium">{label}{hint && <span className="font-normal text-muted-foreground"> · {hint}</span>}</span>{children}</label>;
}

function Wizard({ a }: { a: Adapter }) {
  const navigate = useNavigate();
  const customers = useLoad(() => api.get<Array<{ id: string; name: string }>>("/customers"), []);
  const servers = useLoad(() => (a.id === "linux_ssm" ? api.get<{ servers: Candidate[] }>("/enrollments/candidates") : Promise.resolve({ servers: [] as Candidate[] })), [a.id]);
  const [caps, setCaps] = useState(a.capabilities.filter((c) => c.default).map((c) => c.id));
  const [f, setF] = useState({ customerId: "", environment: "lab", account: "", regions: "eu-north-1", password: "" });
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const risky = a.capabilities.some((c) => c.sensitive && caps.includes(c.id));
  const free = (servers.data?.servers ?? []).filter((s) => !s.enrollment_id);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    const base = { provider: a.id, customerId: f.customerId || undefined, environment: f.environment, capabilities: caps, password: risky ? f.password : undefined };
    try {
      if (a.id === "aws_account") {
        const r = await api.post<{ id: string }>("/enrollments", { ...base, account: f.account.trim(), regions: f.regions.split(/[\s,]+/).filter(Boolean) });
        navigate(`/connect/${r.id}`);
        return;
      }
      let first = "";
      for (const i of picked) {
        const s = free.find((x) => x.instance_id === i)!;
        const r = await api.post<{ id: string }>("/enrollments", { ...base, parentId: s.parent_id, instanceId: i });
        first ||= r.id;
      }
      navigate(picked.length === 1 ? `/connect/${first}` : "/connect");
    } catch (x) {
      const dup = x instanceof ApiError && x.status === 409 ? (x as ApiError & { body?: { enrollmentId?: string } }).body?.enrollmentId : undefined;
      if (dup) navigate(`/connect/${dup}`);
      else setErr(x);
    } finally {
      setBusy(false);
    }
  };
  const ready = caps.length > 0 && (a.id === "aws_account" ? /^\d{12}$/.test(f.account.trim()) && !!f.regions.trim() : picked.length > 0) && (!risky || !!f.password);
  return (
    <form onSubmit={submit} className="grid gap-5 lg:grid-cols-12">
      <Panel className="lg:col-span-7" title={a.id === "aws_account" ? "Which account" : "Which servers"} note={a.id === "aws_account" ? "The 12-digit ID is at the top right of the AWS console." : "Running and stopped servers of the AWS accounts you connected with Server access."}>
        <div className="space-y-4">
          {a.id === "aws_account" ? (
            <>
              <Labelled label="AWS account ID"><Input value={f.account} onChange={set("account")} inputMode="numeric" pattern="\s*\d{12}\s*" title="12 digits" maxLength={14} autoComplete="off" required autoFocus /></Labelled>
              <Labelled label="Regions" hint="separated by spaces; the first is the home Region"><Input value={f.regions} onChange={set("regions")} className="font-mono" required /></Labelled>
            </>
          ) : (
            <>
              <ErrorBlock error={servers.error} what="the servers" />
              {!servers.data && !servers.error && <LoadingBlock rows={3} />}
              {servers.data && servers.data.servers.length === 0 && (
                <EmptyNote title="No servers to show" action={<Button asChild size="sm" variant="outline"><Link to="/connect?what=aws_account">Connect an AWS account</Link></Button>}>
                  Connect an AWS account with Server access first. Its servers appear after the first read, a few minutes later.
                </EmptyNote>
              )}
              <ul className="space-y-1">
                {(servers.data?.servers ?? []).map((s) => (
                  <li key={s.instance_id}>
                    <label className={cn("flex items-center gap-3 rounded-lg border px-3 py-2 text-sm", s.enrollment_id && "opacity-60")}>
                      <input type="checkbox" disabled={!!s.enrollment_id} checked={picked.includes(s.instance_id)} onChange={(e) => setPicked(e.target.checked ? [...picked, s.instance_id] : picked.filter((x) => x !== s.instance_id))} />
                      <span className="min-w-0 flex-1"><span className="block truncate font-medium">{s.name ?? s.instance_id}</span><span className="font-mono text-xs text-muted-foreground">{s.instance_id} · {s.region}{s.ip ? ` · ${s.ip}` : ""}</span></span>
                      {s.enrollment_id ? <Link to={`/connect/${s.enrollment_id}`} className="text-xs text-primary hover:underline">Enrolled</Link> : s.state !== "running" ? <span className="text-xs text-status-warn">{s.state}</span> : s.allowed ? <span className="text-xs text-muted-foreground">allowed in AWS</span> : <span className="text-xs text-muted-foreground">not allowed in AWS yet</span>}
                    </label>
                  </li>
                ))}
              </ul>
            </>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <Labelled label="Customer"><select value={f.customerId} onChange={set("customerId")} className={field}><option value="">{a.id === "aws_account" ? "Shared by several" : "Same as the account"}</option>{(customers.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Labelled>
            <Labelled label="Environment"><select value={f.environment} onChange={set("environment")} className={field}>{["lab", "test", "staging", "production"].map((x) => <option key={x}>{x}</option>)}</select></Labelled>
          </div>
        </div>
      </Panel>
      <div className="space-y-5 lg:col-span-5">
        <Panel title="What OpsX may do" note="Read-only parts are ticked. Anything that can change something is your choice.">
          <ul className="space-y-2">
            {a.capabilities.map((c) => (
              <li key={c.id}>
                <label className="flex items-start gap-3 rounded-lg border px-3 py-2 text-sm">
                  <input type="checkbox" className="mt-1" checked={caps.includes(c.id)} onChange={(e) => setCaps(e.target.checked ? [...caps, c.id] : caps.filter((x) => x !== c.id))} />
                  <span><span className="font-medium">{c.label}</span>{c.sensitive && <span className="ml-2 text-xs text-status-warn">can change things</span>}<span className="block text-xs text-muted-foreground">{c.what}</span></span>
                </label>
              </li>
            ))}
          </ul>
          {risky && (
            <div className="mt-4 space-y-2 border-t pt-4">
              <Labelled label="Your password" hint="to confirm the sensitive part"><Input type="password" value={f.password} onChange={set("password")} autoComplete="current-password" required /></Labelled>
              {f.environment === "production" && <p className="text-xs text-status-warn">Production: another SOC lead or admin must approve it before anything starts.</p>}
            </div>
          )}
        </Panel>
        <ErrorBlock error={err} what="the new connection" />
        <Button type="submit" className="w-full" disabled={busy || !ready}>{busy ? "Starting…" : a.id === "aws_account" ? "Continue" : `Enroll ${picked.length || ""} server${picked.length === 1 ? "" : "s"}`}</Button>
      </div>
    </form>
  );
}

// ---- One enrollment, live ----------------------------------------------------------------------------------------------

const MARK: Record<StepState, ReactNode> = {
  done: <Check className="size-4 text-status-ok" aria-hidden />,
  running: <Loader2 className="size-4 animate-spin text-status-info motion-reduce:animate-none" aria-hidden />,
  needs_you: <CircleAlert className="size-4 text-status-warn" aria-hidden />,
  failed: <X className="size-4 text-status-bad" aria-hidden />,
  unavailable: <Minus className="size-4 text-muted-foreground" aria-hidden />,
  pending: <span className="block size-2 rounded-full bg-muted-foreground/40" aria-hidden />,
};
const WORD: Record<StepState, string> = { done: "Done", running: "Working", needs_you: "Needs you", failed: "Failed", unavailable: "Not possible here", pending: "Waiting its turn" };

function Pipeline({ id }: { id: string }) {
  const me = useAuth().me?.user;
  const admin = me?.role === "admin";
  const d = useLoad(() => api.get<Detail>(`/enrollments/${id}`), [id]);
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [password, setPassword] = useState("");
  const x = d.data;
  const live = x?.state === "running" || x?.state === "needs_you" || x?.state === "awaiting_approval";
  useEffect(() => {
    if (!live) return;
    const t = window.setInterval(() => d.reload(), 4000);
    return () => window.clearInterval(t);
  }, [live, id]); // eslint-disable-line react-hooks/exhaustive-deps
  const act = async (path: string, body: Record<string, unknown> = {}) => {
    setBusy(true);
    setErr(null);
    try {
      await api.post(`/enrollments/${id}/${path}`, body);
      setPassword("");
      d.reload();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };
  if (!x) return <V3Page className="max-w-[1000px]"><PageHeader title="Connection" /><ErrorBlock error={d.error} what="this connection" />{!d.error && <LoadingBlock rows={6} />}</V3Page>;
  const [word, tone] = stateOf(x);
  const waiting = x.steps.find((s) => s.state === "needs_you");
  const stage = (g: string): StepState | null => {
    const s = x.steps.filter((y) => y.stage === g);
    if (!s.length) return null;
    const now = s.find((y) => ["needs_you", "failed", "running"].includes(y.state))?.state;
    if (now) return now;
    if (s.every((y) => y.state === "unavailable")) return "unavailable";
    if (s.every((y) => y.state === "done" || y.state === "unavailable")) return "done";
    return s.some((y) => y.attempts && y.state === "pending") ? "running" : "pending";
  };
  return (
    <V3Page className="max-w-[1000px]">
      <Link to="/connect" className="flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="size-4" aria-hidden /> Connect environment</Link>
      <PageHeader
        title={`${x.name}: ${word.toLowerCase()}`}
        tone={tone}
        sub={`${x.customer ?? "Shared"} · ${x.environment} · started by ${x.creator} ${agoText(x.created_at) ?? ""}${x.approver ? ` · approved by ${x.approver}` : ""}`}
        actions={admin ? (
          <div className="flex flex-wrap gap-2">
            {x.state === "failed" && <Button size="sm" disabled={busy} onClick={() => void act("retry")}>Retry</Button>}
            {x.state === "active" && <Button size="sm" variant="outline" disabled={busy} onClick={() => void act("retry", { all: true })}>Check everything again</Button>}
            {x.state !== "cancelled" && <Button size="sm" variant="outline" disabled={busy} onClick={() => { if (window.confirm(`Stop managing ${x.name} here? What works now keeps working.`)) void act("cancel"); }}>{x.state === "active" ? "Forget" : "Cancel"}</Button>}
          </div>
        ) : undefined}
      />
      <ErrorBlock error={d.error ?? err} what="the answer" />
      <ol className="v3-noscrollbar flex gap-1 overflow-x-auto" aria-label="Stages">
        {PIPELINE.filter((g) => stage(g)).map((g) => {
          const s = stage(g)!;
          return <li key={g} className={cn("relative flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs whitespace-nowrap capitalize", s === "done" ? "text-foreground" : s === "pending" ? "text-muted-foreground" : s === "failed" ? "border-status-bad/60" : s === "needs_you" ? "border-status-warn/60" : "border-status-info/60")}>{MARK[s]}{g}<span className="sr-only">: {WORD[s]}</span></li>;
        })}
      </ol>
      {x.state === "awaiting_approval" && (
        <Panel title="Waiting for a second person" note="It includes something that can change a production system.">
          {me?.id === x.created_by ? <p className="text-sm">Another SOC lead or admin opens this page and approves it. Nobody approves their own request.</p> : me?.role === "admin" || me?.role === "soc_lead" ? (
            <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); void act("approve", { password }); }}>
              <Labelled label="Your password"><Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required className="w-64" /></Labelled>
              <Button type="submit" disabled={busy || !password}><ShieldCheck aria-hidden /> Approve</Button>
            </form>
          ) : <p className="text-sm">Only a SOC lead or admin can approve it.</p>}
        </Panel>
      )}
      {waiting && <HelpCard id={id} s={waiting} busy={busy} onCheck={() => void act("check")} onLine={(line) => act("result", { line })} />}
      <Panel title="Steps">
        <ol className="divide-y">
          {x.steps.map((s) => (
            <li key={s.key} className="flex items-start gap-3 py-2.5 text-sm">
              <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center">{MARK[s.state]}</span>
              <span className="min-w-0 flex-1"><span className={cn("font-medium", s.state === "pending" && "font-normal text-muted-foreground")}>{s.title}</span>{s.detail && <span className="block text-xs break-words text-muted-foreground">{s.detail}</span>}</span>
              <span className="shrink-0 text-xs text-muted-foreground">{s.state === "pending" && s.attempts ? `Trying again (${s.attempts} of 5)` : s.state === "done" ? agoText(s.finished_at) : WORD[s.state]}</span>
            </li>
          ))}
        </ol>
      </Panel>
      {x.state === "active" && (
        <p className="text-sm text-muted-foreground">
          {x.provider === "aws_account" ? <>Next: <Link to="/connect?what=linux_ssm" className="text-primary hover:underline">enroll its servers</Link>, or open <Link to="/aws" className="text-primary hover:underline">Cloud</Link>.</> : x.server_id ? <>Open <Link to={`/servers/${x.server_id}`} className="text-primary hover:underline">the server</Link>, or approve what was proposed under its customer.</> : null}
        </p>
      )}
    </V3Page>
  );
}

function CopyText({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  return <Button type="button" size="sm" variant="outline" onClick={() => navigator.clipboard?.writeText(text).then(() => { setDone(true); window.setTimeout(() => setDone(false), 2000); }, () => undefined)}><Copy aria-hidden /> {done ? "Copied" : label}</Button>;
}

function HelpCard({ id, s, busy, onCheck, onLine }: { id: string; s: Step; busy: boolean; onCheck: () => void; onLine: (line: string) => Promise<void> }) {
  const h = s.help;
  const [line, setLine] = useState("");
  const [err, setErr] = useState<unknown>(null);
  const download = async () => {
    setErr(null);
    try {
      const r = await api.post<{ name: string; script: string }>(`/enrollments/${id}/script`);
      const url = URL.createObjectURL(new Blob([r.script], { type: "text/x-shellscript" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = r.name;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setErr(e);
    }
  };
  const long = (h?.command?.length ?? 0) > 600;
  return (
    <section role="status" className="space-y-3 rounded-2xl border border-status-warn/50 bg-status-warn/5 p-5">
      <h2 className="flex items-center gap-2 font-heading text-base font-medium"><CircleAlert className="size-5 text-status-warn" aria-hidden /> Needs you: {s.title}</h2>
      {h?.why && <p className="text-sm">{h.why}</p>}
      {h?.where && <p className="text-sm text-muted-foreground">Where: <span className="text-foreground">{h.where}</span></p>}
      {h?.instructions && <ol className="list-decimal space-y-1 pl-5 text-sm">{h.instructions.map((i) => <li key={i} className="break-words">{i}</li>)}</ol>}
      {h?.command && (
        <div className="space-y-2">
          <pre className="max-h-48 overflow-auto rounded-lg border bg-card p-3 font-mono text-xs whitespace-pre-wrap">{long ? `${h.command.split("\n").slice(0, 3).join("\n")}\n… ${h.command.split("\n").length} lines; Copy takes all of them` : h.command}</pre>
          <div className="flex flex-wrap gap-2">{h.file && <Button type="button" size="sm" onClick={() => void download()}><Download aria-hidden /> Download {h.file.name}</Button>}<CopyText text={h.command} label="Copy the command" /></div>
        </div>
      )}
      <ErrorBlock error={err} what="the script" />
      {h?.paste && (
        <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); void onLine(line).then(() => setLine("")); }}>
          <label className="grid gap-1.5 text-sm"><span className="font-medium">The line it printed</span><textarea rows={3} value={line} onChange={(e) => setLine(e.target.value)} placeholder="OPSXLINK1.…" spellCheck={false} autoComplete="off" className="w-full rounded-md border bg-card p-2 font-mono text-xs" required /></label>
          <Button type="submit" size="sm" disabled={busy || !line.trim()}>Continue</Button>
        </form>
      )}
      <div className="flex flex-wrap items-center gap-3 border-t pt-3 text-xs text-muted-foreground"><Button type="button" size="sm" variant="outline" disabled={busy} onClick={onCheck}>Check now</Button>OpsX checks by itself every 30 seconds and goes on when it works.</div>
    </section>
  );
}
