import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, ArrowRight, Check, CircleAlert, ClipboardPaste, Copy, Loader2, Minus, ShieldCheck, X } from "lucide-react";
import { api } from "../../api";
import { useAuth } from "../../auth";
import { useLoad } from "../../ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { AddConnection } from "../add-connection";
import { DisconnectButton } from "../disconnect";
import { OwnerForm } from "../owner";
import { EmptyNote, ErrorBlock, LoadingBlock, PageHeader, V3Page } from "../page";
import { agoText, StatusBadge, type Tone } from "../status";
import { Panel } from "../aws/kit";
import { Explain } from "../explain";

// Add connection (ADR-0021). One question: "What is OpsX connecting right now, and does it need me?"
// One button, one command. The command finds out where it runs; this page only follows and asks when a person is needed.
// Owner API: /api/enrollments.

type StepState = "pending" | "running" | "done" | "unavailable" | "needs_you" | "failed";
interface Help { why: string; where?: string; command?: string; instructions?: string[]; connect?: boolean; owner?: { suggested: string | null; askControl: boolean } }
interface Step { key: string; stage: string; title: string; state: StepState; attempts: number; detail: string | null; help: Help | null; finished_at: string | null }
type State = "awaiting_approval" | "running" | "needs_you" | "active" | "failed" | "cancelled";
interface Row { id: string; provider: string; label: string; name: string; customer: string | null; environment: string; state: State; created_at: string; summary: { verified: number; total: number }; steps: Step[] }
interface Detail extends Row { creator: string; created_by: string; approver: string | null; server_id: string | null; splunk: { name: string; version: string | null } | null; canChange: boolean; open: string | null; children: Detail[]; landing: string | null }
interface CapState { state: "ready" | "not_set_up" | "denied" | "not_supported" | "unknown"; detail: string }
interface Siem { id: string; name: string; siem: string; customer: string | null; capabilities: Record<string, CapState> }

function stateOf(r: Pick<Row, "state" | "summary">): [string, Tone] {
  if (r.state === "active") return r.summary.verified === r.summary.total ? ["Connected", "ok"] : [`Connected, ${r.summary.verified} of ${r.summary.total}`, "warn"];
  return ({ awaiting_approval: ["Waiting for approval", "warn"], running: ["Working", "info"], needs_you: ["Needs you", "warn"], failed: ["Stopped", "warn"], cancelled: ["Cancelled", "unk"] } as Record<string, [string, Tone]>)[r.state]!;
}
const nowOf = (steps: Step[]) => steps.find((s) => s.state !== "done" && s.state !== "unavailable");

export function ConnectPage() {
  const { id } = useParams();
  return id ? <Connection key={id} id={id} /> : <List />;
}

function List() {
  const problem = (useLocation().state as { problem?: string } | null)?.problem;
  const list = useLoad(() => api.get<{ enrollments: Row[] }>("/enrollments"), []);
  const rows = list.data?.enrollments ?? [];
  const open = rows.filter((r) => r.state === "needs_you" || r.state === "failed" || r.state === "awaiting_approval" || r.state === "cancelled").length;
  return (
    <V3Page className="max-w-[1000px]">
      <PageHeader
        title={open ? `${open} connection${open === 1 ? " needs" : "s need"} attention` : "Connections"}
        tone={open ? "warn" : undefined}
        sub="One command connects an AWS account with its servers, or any Linux server. It finds out by itself what it runs on."
        actions={<AddConnection size="default" />}
      />
      {problem && <p role="alert" className="text-sm text-status-bad">A new connection couldn't be started: {problem}</p>}
      <ErrorBlock error={list.error} what="your connections" />
      <Panel title="Connected with the command" note="Connections made earlier by hand keep working; they're in Settings › Connections.">
        {!list.data && !list.error && <LoadingBlock rows={3} />}
        {list.data && rows.length === 0 && <EmptyNote title="Nothing yet">Click Add connection, copy the command and run it in AWS CloudShell or on a Linux server.</EmptyNote>}
        <ul className="divide-y">
          {rows.map((r) => {
            const [word, tone] = r.state === "cancelled" ? (["Cancelled, not disconnected", "warn"] as [string, Tone]) : stateOf(r);
            return (
              <li key={r.id}>
                <Link to={`/connect/${r.id}`} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 rounded-md px-2 py-3 hover:bg-accent/40 focus-visible:outline-2 focus-visible:outline-ring">
                  <span className="min-w-0"><span className="block truncate font-medium">{r.name}</span><span className="text-xs text-muted-foreground">{r.provider === "session" ? `command made ${agoText(r.created_at) ?? "now"}` : `${r.label} · ${r.customer ?? "Shared"} · ${r.environment}`}</span></span>
                  <span className="flex items-center gap-3 text-sm text-muted-foreground">{r.state !== "active" && r.state !== "cancelled" ? nowOf(r.steps)?.title : null}<StatusBadge tone={tone} label={word} /></span>
                </Link>
              </li>
            );
          })}
        </ul>
      </Panel>
      <SiemPanel />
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

// ---- One connection, live ----------------------------------------------------------------------------------------------

const MARK: Record<StepState, React.ReactNode> = {
  done: <Check className="size-4 text-status-ok" aria-hidden />,
  running: <Loader2 className="size-4 animate-spin text-status-info motion-reduce:animate-none" aria-hidden />,
  needs_you: <CircleAlert className="size-4 text-status-warn" aria-hidden />,
  failed: <X className="size-4 text-status-bad" aria-hidden />,
  unavailable: <Minus className="size-4 text-muted-foreground" aria-hidden />,
  pending: <span className="block size-2 rounded-full bg-muted-foreground/40" aria-hidden />,
};
const WORD: Record<StepState, string> = { done: "Done", running: "Working", needs_you: "Needs you", failed: "Failed", unavailable: "Not possible here", pending: "Waiting its turn" };

// The session's own steps are the stages, in the owner's words (ADR-0021).
const STAGES: Array<[key: string, word: string]> = [
  ["authorize:script", "Waiting"], ["discover:environment", "Discovering"], ["identify:environment", "Identifying"], ["configure:environment", "Configuring"], ["connect:environment", "Connecting"], ["verify:environment", "Verifying"],
];

function Connection({ id }: { id: string }) {
  const d = useLoad(() => api.get<Detail>(`/enrollments/${id}`), [id]);
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const x = d.data;
  const live = !!x && [x, ...x.children].some((e) => ["running", "needs_you", "awaiting_approval"].includes(e.state));
  useEffect(() => {
    if (!live) return;
    const t = window.setInterval(() => d.reload(), 3000);
    return () => window.clearInterval(t);
  }, [live, id]); // eslint-disable-line react-hooks/exhaustive-deps
  const act = async (target: string, path: string, body: Record<string, unknown> = {}): Promise<boolean> => {
    setBusy(true);
    setErr(null);
    try {
      await api.post(`/enrollments/${target}/${path}`, body);
      d.reload();
      return true;
    } catch (e) {
      setErr(e);
      return false;
    } finally {
      setBusy(false);
    }
  };
  if (!x) return <V3Page className="max-w-[1000px]"><PageHeader title="Connection" /><ErrorBlock error={d.error} what="this connection" />{!d.error && <LoadingBlock rows={6} />}</V3Page>;
  const p = { x, busy, act, reload: d.reload };
  return (
    <V3Page className="max-w-[1000px]">
      <Link to="/connect" className="flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="size-4" aria-hidden /> Connections</Link>
      {x.provider === "session" ? <Session {...p} error={d.error ?? err} /> : <One {...p} error={d.error ?? err} />}
    </V3Page>
  );
}

interface ViewProps { x: Detail; busy: boolean; reload: () => void; act: (target: string, path: string, body?: Record<string, unknown>) => Promise<boolean>; error: unknown }

/** Waiting → Discovering → Identifying → Configuring → Connecting → Verifying → Connected. */
function Session({ x, busy, act, reload, error }: ViewProps) {
  const navigate = useNavigate();
  const now = STAGES.find(([k]) => x.steps.some((s) => s.key === k && s.state !== "done" && s.state !== "unavailable"));
  const step = x.steps.find((s) => s.key === now?.[0]);
  const kids = x.children;
  const asks = kids.filter((c) => c.state === "needs_you" || c.state === "failed" || c.state === "awaiting_approval").length;
  const word = x.state === "active" ? "Connected" : x.state === "cancelled" ? "Cancelled" : (now?.[1] ?? "Working");
  const done = kids.filter((c) => c.state === "active").length;
  // Seen while it was still working: then the finished page opens the workspace by itself. Coming back later doesn't.
  const watched = useRef(false);
  if (x.state !== "active") watched.current = true;
  const going = x.state === "active" && watched.current && x.landing;
  useEffect(() => {
    if (!going) return;
    const t = window.setTimeout(() => navigate(going), 2500);
    return () => window.clearTimeout(t);
  }, [going, navigate]);
  const tone: Tone = x.state === "active" ? (done === kids.length ? "ok" : "warn") : asks || step?.state === "needs_you" ? "warn" : x.state === "cancelled" ? "unk" : "info";
  return (
    <>
      <PageHeader
        title={x.state === "active" ? (done === kids.length ? "Connected" : `Connected: ${done} of ${kids.length}`) : step?.help?.connect && step.key === "authorize:script" ? "Run one command" : `${word}…`}
        tone={tone}
        sub={going ? "Opening its workspace…" : x.state === "active" ? (done === kids.length ? "Everything below was checked by OpsX, not only installed." : "Not everything is connected yet: see below.") : (step?.detail ?? "Starting.")}
        actions={<div className="flex flex-wrap gap-2">{kids.length > 0 && <DisconnectButton path={`/enrollments/${x.id}`} onDone={reload} />}{x.state !== "active" && x.state !== "cancelled" ? <Button size="sm" variant="outline" disabled={busy} onClick={() => { if (window.confirm("Cancel this connection?\n\nNothing is removed: registered servers, connections, agents, Splunk's read-only user and its token stay. Running a new command on the same server reuses them. To remove them, use Disconnect environment.")) void act(x.id, "cancel"); }}>Cancel</Button> : null}</div>}
      />
      <ErrorBlock error={error} what="the answer" />
      <ol className="v3-noscrollbar flex gap-1 overflow-x-auto" aria-label="Stages" aria-live="polite">
        {[...STAGES, ["", "Connected"] as [string, string]].map(([k, w], i) => {
          const s: StepState = x.state === "active" ? "done" : !k ? "pending" : k === now?.[0] ? (step?.state === "needs_you" ? "needs_you" : "running") : i < STAGES.findIndex(([q]) => q === now?.[0]) ? "done" : "pending";
          return <li key={w} aria-current={k === now?.[0] ? "step" : undefined} className={cn("relative flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs whitespace-nowrap", s === "pending" && "text-muted-foreground", s === "needs_you" && "border-status-warn/60", s === "running" && "border-status-info/60")}>{MARK[s]}{w}<span className="sr-only">: {WORD[s]}</span></li>;
        })}
      </ol>
      {step?.help && (step.help.connect ? <CommandCard id={x.id} step={step} busy={busy} onLine={(line) => act(x.id, "answer", { line })} /> : <HelpCard title={step.title} h={step.help} />)}
      {kids.length > 0 && (
        <section aria-label="What was found" className="space-y-3">
          <h2 className="font-heading text-base font-medium">What was found</h2>
          {kids.map((c) => <Found key={c.id} c={c} busy={busy} act={act} reload={reload} />)}
        </section>
      )}
    </>
  );
}

/** One thing the command found: its result, what it's doing, and what it needs. */
function Found({ c, busy, act, reload }: { c: Detail; busy: boolean; act: ViewProps["act"]; reload: () => void }) {
  const admin = useAuth().me?.user.role === "admin";
  const [word, tone] = stateOf(c);
  const now = nowOf(c.steps);
  const waiting = c.steps.find((s) => s.state === "needs_you");
  return (
    <article className="space-y-3 rounded-[14px] border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <h3 className="truncate text-sm font-medium"><Link to={`/connect/${c.id}`} className="hover:underline">{c.name}</Link></h3>
          <p className="text-xs text-muted-foreground">{c.customer ? `${c.customer} · ` : ""}{c.label}{c.splunk ? ` · ${c.splunk.name}${c.splunk.version ? ` ${c.splunk.version}` : ""}` : ""} · {c.environment}</p>
        </div>
        <div className="flex items-center gap-2">
          <StatusBadge tone={tone} label={word} />
          {c.state === "failed" && admin && <Button size="sm" variant="outline" disabled={busy} onClick={() => void act(c.id, "retry")}>Retry</Button>}
          {c.open && <Button asChild size="sm" variant="outline"><Link to={c.open}>Open <ArrowRight aria-hidden /></Link></Button>}
        </div>
      </div>
      {now && !waiting?.help && <p className="flex items-start gap-2 text-sm"><span className="mt-0.5 flex size-5 shrink-0 items-center justify-center">{MARK[now.state === "pending" && c.state === "running" ? "running" : now.state]}</span><span className="min-w-0"><span className="font-medium">{now.title}</span>{now.detail && <span className="block text-xs break-words text-muted-foreground">{now.detail}</span>}</span></p>}
      {waiting?.help && <HelpCard title={waiting.title} h={waiting.help} id={c.id} onDone={reload} />}
      <details className="text-sm">
        <summary className="cursor-pointer text-xs text-muted-foreground hover:text-foreground">{c.steps.filter((s) => s.state === "done").length} of {c.steps.length} steps done</summary>
        <Steps steps={c.steps} />
      </details>
    </article>
  );
}

function Steps({ steps }: { steps: Step[] }) {
  return (
    <ol className="divide-y">
      {steps.map((s) => (
        <li key={s.key} className="flex items-start gap-3 py-2.5 text-sm">
          <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center">{MARK[s.state]}</span>
          <span className="min-w-0 flex-1"><span className={cn("font-medium", s.state === "pending" && "font-normal text-muted-foreground")}>{s.title}</span>{s.detail && <span className="block text-xs break-words text-muted-foreground">{s.detail}</span>}</span>
          <span className="shrink-0 text-xs text-muted-foreground">{s.state === "pending" && s.attempts ? `Trying again (${s.attempts} of 5)` : s.state === "done" ? agoText(s.finished_at) : WORD[s.state]}</span>
        </li>
      ))}
    </ol>
  );
}

/** One connected account or server: its checks, a re-check, and the switch for Splunk changes. */
function One({ x, busy, act, reload, error }: ViewProps) {
  const me = useAuth().me?.user;
  const admin = me?.role === "admin";
  const [password, setPassword] = useState("");
  const [word, tone] = stateOf(x);
  const waiting = x.steps.find((s) => s.state === "needs_you");
  const send = (path: string) => (e: FormEvent) => {
    e.preventDefault();
    void act(x.id, path, { password }).then(() => setPassword(""));
  };
  const field = <label className="grid gap-1.5 text-sm"><span className="font-medium">Your password</span><Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required className="w-64" /></label>;
  return (
    <>
      <PageHeader
        title={`${x.name}: ${word.toLowerCase()}`}
        tone={tone}
        sub={`${x.label} · ${x.customer ?? "Shared"} · ${x.environment} · started by ${x.creator} ${agoText(x.created_at) ?? ""}${x.approver ? ` · approved by ${x.approver}` : ""}`}
        actions={
          <div className="flex flex-wrap gap-2">
            {x.open && <Button asChild size="sm"><Link to={x.open}>Open <ArrowRight aria-hidden /></Link></Button>}
            {admin && x.state === "failed" && <Button size="sm" disabled={busy} onClick={() => void act(x.id, "retry")}>Retry</Button>}
            {admin && x.state === "active" && <Button size="sm" variant="outline" disabled={busy} onClick={() => void act(x.id, "retry", { all: true })}>Check everything again</Button>}
            {admin && x.state !== "cancelled" && <Button size="sm" variant="outline" disabled={busy} onClick={() => { if (window.confirm(`Stop managing ${x.name} here?\n\nNothing is removed: the server, its connections, agents and Splunk's read-only user stay. Connecting it again reuses them. To remove them, use Disconnect environment.`)) void act(x.id, "cancel"); }}>{x.state === "active" ? "Forget" : "Cancel"}</Button>}
            <DisconnectButton path={`/enrollments/${x.id}`} onDone={reload} />
          </div>
        }
      />
      <ErrorBlock error={error} what="the answer" />
      {x.state === "awaiting_approval" && (
        <Panel title="Splunk changes wait for a second person" note="This is production. What is connected keeps working meanwhile.">
          {me?.role === "admin" || me?.role === "soc_lead" ? <form className="flex flex-wrap items-end gap-3" onSubmit={send("approve")}>{field}<Button type="submit" disabled={busy || !password}><ShieldCheck aria-hidden /> Approve</Button><Button type="button" variant="outline" disabled={busy} onClick={() => void act(x.id, "decline")}>Decline</Button></form> : <p className="text-sm">A SOC lead or another admin approves it here.</p>}
        </Panel>
      )}
      {waiting?.help && <HelpCard title={waiting.title} h={waiting.help} id={x.id} onDone={reload} />}
      <Panel title="Steps"><Steps steps={x.steps} /></Panel>
      {admin && x.canChange && x.state === "active" && (
        <Panel title="Let OpsX change this Splunk's configuration" note="Approved configuration changes only. Every single change still needs its own approval.">
          <form className="flex flex-wrap items-end gap-3" onSubmit={send("allow-changes")}>{field}<Button type="submit" variant="outline" disabled={busy || !password}>Switch it on</Button></form>
          {x.environment === "production" && <p className="mt-2 text-xs text-status-warn">Production: another SOC lead or admin approves it first.</p>}
        </Panel>
      )}
    </>
  );
}

// ---- What a person is asked ---------------------------------------------------------------------------------------------

/** Copies text; where the browser gives no clipboard (plain http addresses), the text is shown to copy by hand. */
/** Copies text; where the browser has no clipboard API (plain http addresses) through a hidden field. */
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const t = document.createElement("textarea");
    t.value = text;
    t.setAttribute("readonly", "");
    t.style.cssText = "position:fixed;opacity:0;top:0;left:0";
    document.body.appendChild(t);
    t.select();
    const ok = document.execCommand("copy");
    t.remove();
    return ok;
  }
}

function useCopy(): [boolean, (text: string) => Promise<void>] {
  const [copied, setCopied] = useState(false);
  return [copied, async (text) => {
    const ok = await copyText(text);
    setCopied(ok);
    if (ok) window.setTimeout(() => setCopied(false), 4000);
  }];
}

interface Commands { command: string | null; offline: string; offlineParts?: string[]; at: number }

/**
 * The short command downloads the signed bundle (ADR-0024); the offline one carries it (about 64,000 characters). Neither
 * is drawn whole: the page shows one line of it. Each copy holds an enrollment code for one hour, so it is fetched again
 * after 50 minutes.
 */
function CommandCard({ id, step, busy, onLine }: { id: string; step: Step; busy: boolean; onLine: (line: string) => Promise<boolean> }) {
  const [cmds, setCmds] = useState<Commands | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const [line, setLine] = useState("");
  const [done, setDone] = useState<{ which: "short" | "offline"; ok: boolean; at: number; part: number } | null>(null);
  // The offline command is two pastes (each within CloudShell's limit): part 1 saves half of the files, part 2 starts.
  const offlineOf = (c: Commands, part: number) => c.offlineParts?.[part - 1] ?? c.offline;
  const get = async (which: "short" | "offline", part = 1) => {
    setErr(null);
    try {
      const c = cmds && Date.now() - cmds.at < 50 * 60_000 ? cmds : { ...(await api.post<Omit<Commands, "at">>(`/enrollments/${id}/command`)), at: Date.now() };
      setCmds(c);
      const short = which === "short" && !!c.command;
      setDone({ which: short ? "short" : "offline", ok: await copyText(short ? c.command! : offlineOf(c, part)), at: Date.now(), part: short ? 1 : part });
    } catch (e) {
      setErr(e);
    }
  };
  const parts = cmds?.offlineParts?.length ?? 1;
  const shown = done && cmds ? (done.which === "short" ? cmds.command! : offlineOf(cmds, done.part)) : null;
  const again = step.key !== "authorize:script";
  const take = (text: string) => {
    const found = /OPSXHOST1\.[\w.-]+(?:\r?\n[\w.-]+(?=\r?\n|$))*/.exec(text)?.[0];
    if (found) void onLine(found).then((ok) => ok && setLine(""));
    return !!found;
  };
  // The line can be pasted anywhere on this page.
  const latest = useRef(take);
  latest.current = take;
  useEffect(() => {
    if (again) return;
    const onPaste = (ev: ClipboardEvent) => {
      if (latest.current(ev.clipboardData?.getData("text") ?? "")) ev.preventDefault();
    };
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, [again]);
  const [noLine, setNoLine] = useState(false);
  const fromClipboard = async () => {
    try {
      setNoLine(!take(await navigator.clipboard.readText()));
    } catch {
      setNoLine(true); // no permission, or a browser without it
    }
  };
  return (
    <section role="status" className="space-y-4 rounded-[14px] border border-primary/40 bg-primary/5 p-5">
      {again && <p className="flex items-start gap-2 text-sm"><CircleAlert className="mt-0.5 size-4 shrink-0 text-status-warn" aria-hidden /> {step.detail}</p>}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" size="default" onClick={() => void get("short")}>{done?.ok && done.which === "short" ? <Check aria-hidden /> : <Copy aria-hidden />} {done?.ok && done.which === "short" ? "Copied" : "Copy the command"}</Button>
        <span className="text-sm text-muted-foreground">Paste it in a terminal and press Enter.</span>
      </div>
      {shown && done && (
        <div role="status" className="space-y-1 text-xs text-muted-foreground">
          <p>{done.ok ? "Copied" : "Your browser didn't let OpsX copy it"}: {done.which === "short" ? "the short command" : parts > 1 ? `part ${done.part} of ${parts} of the offline command` : "the offline command"}, {shown.length.toLocaleString("en")} characters, valid for one hour.{cmds?.command === null && done.which === "offline" ? " The short command isn't published for this OpsX version yet." : ""}</p>
          {done.which === "offline" && done.part < parts && (
            <p className="text-sm text-foreground">Paste it and press Enter, then <button type="button" className="text-primary underline-offset-2 hover:underline" onClick={() => void get("offline", done.part + 1)}>copy part {done.part + 1}</button>.</p>
          )}
          {/* One line of it, never the whole: the offline one is about 64,000 characters. */}
          <p className="truncate rounded-md border bg-card px-2 py-1 font-mono text-foreground" title="Only the beginning is shown">{shown.slice(0, 160)}</p>
          {!done.ok && done.which === "short" && <textarea aria-label="The short command" readOnly rows={3} value={shown} onFocus={(e) => e.currentTarget.select()} spellCheck={false} className="w-full rounded-lg border bg-card p-2 font-mono break-all text-foreground" />}
        </div>
      )}
      <dl className="grid gap-2 text-sm sm:grid-cols-[11rem_1fr]">
        <dt className="font-medium">Anything in AWS</dt><dd className="text-muted-foreground">Once, in AWS CloudShell, signed in as an administrator. Not on the servers: it connects the account, its servers and their Splunk together, with nothing to copy back.</dd>
        <dt className="font-medium">A Linux server elsewhere</dt><dd className="text-muted-foreground">A terminal on that server. At the end it prints one line; press Ctrl+V on this page.</dd>
      </dl>
      <p className="text-sm text-muted-foreground"><Explain>{"It downloads OpsX's connection files from GitHub, checks their signature, shows everything it will change and asks first. This page then follows by itself. Start it within an hour: it holds a one-time code for this connection."}</Explain></p>
      <p className="text-sm"><button type="button" className="text-primary underline-offset-2 hover:underline" onClick={() => void get("offline")}>No internet there? Copy the offline command</button> <span className="text-muted-foreground">(it carries the files itself, in two pastes; slower)</span></p>
      <ErrorBlock error={err} what="the command" />
      {!again && (
        <details className="border-t pt-3">
          <summary className="cursor-pointer text-sm text-muted-foreground hover:text-foreground">The command printed a line starting with OPSXHOST1</summary>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <Button type="button" size="sm" disabled={busy} onClick={() => void fromClipboard()}><ClipboardPaste aria-hidden /> Paste the line</Button>
            <span role="status" className="text-sm text-muted-foreground">{noLine ? "No such line on the clipboard. Copy it from the terminal, or paste it below." : "Or press Ctrl+V anywhere on this page."}</span>
          </div>
          <form className="mt-3 space-y-2" onSubmit={(e) => { e.preventDefault(); void onLine(line).then((ok) => ok && setLine("")); }}>
            <label className="grid gap-1.5 text-sm">By hand: the whole line.
              <textarea rows={3} value={line} onChange={(e) => setLine(e.target.value)} placeholder="OPSXHOST1.…" spellCheck={false} autoComplete="off" className="w-full rounded-md border bg-card p-2 font-mono text-xs break-all" required />
            </label>
            <Button type="submit" size="sm" disabled={busy || !line.trim()}>Continue</Button>
          </form>
        </details>
      )}
      <p className="text-xs text-muted-foreground"><Explain>{"Azure, Google Cloud, Splunk Cloud and Microsoft Sentinel aren't built yet; the command says so there and changes nothing."}</Explain></p>
    </section>
  );
}

function HelpCard({ title, h, id, onDone }: { title: string; h: Help; id?: string; onDone?: () => void }) {
  const [copied, copy] = useCopy();
  if (h.owner && id)
    return (
      <section role="status" className="space-y-3 rounded-[14px] border border-primary/40 bg-primary/5 p-4">
        <h4 className="font-heading text-sm font-medium">{title}</h4>
        <p className="text-sm text-muted-foreground">{h.why} OpsX goes on by itself after this.</p>
        <OwnerForm path={`/enrollments/${id}/owner`} current={h.owner.suggested} askControl={h.owner.askControl} submit="Confirm" onDone={onDone ?? (() => undefined)} />
      </section>
    );
  return (
    <section role="status" className="space-y-3 rounded-[14px] border border-status-warn/50 bg-status-warn/5 p-4">
      <h4 className="flex items-center gap-2 font-heading text-sm font-medium"><CircleAlert className="size-4 text-status-warn" aria-hidden /> Needs you: {title}</h4>
      <p className="text-sm">{h.why}</p>
      {h.where && <p className="text-sm text-muted-foreground">Where: <span className="text-foreground">{h.where}</span></p>}
      {h.instructions && <ol className="list-decimal space-y-1 pl-5 text-sm">{h.instructions.map((i) => <li key={i} className="break-words">{i}</li>)}</ol>}
      {h.command && (
        <div className="space-y-2">
          <pre className="max-h-40 overflow-auto rounded-lg border bg-card p-3 font-mono text-xs break-all whitespace-pre-wrap">{h.command}</pre>
          <Button type="button" size="sm" variant="outline" onClick={() => void copy(h.command!)}>{copied ? <Check aria-hidden /> : <Copy aria-hidden />} {copied ? "Copied" : "Copy"}</Button>
        </div>
      )}
      <p className="text-xs text-muted-foreground">OpsX checks by itself and goes on when it works.</p>
    </section>
  );
}
