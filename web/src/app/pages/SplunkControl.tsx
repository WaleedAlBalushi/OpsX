import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { FileText, Play, Power, RefreshCw, RotateCw, ShieldCheck } from "lucide-react";
import { api } from "../../api";
import { useAuth } from "../../auth";
import { useLoad } from "../../ui";
import { OperationDrawer } from "../../pages/AwsControl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { SidePanel } from "../panel";
import { EmptyNote, ErrorBlock, FilterChips, LoadingBlock, Section } from "../page";
import { agoText, StatusBadge, StatusPip, type Tone } from "../status";
import { Explain } from "../explain";
import { SendToManagerButton } from "../send-to-manager";

// Splunk Control Center (Phase 2, ADR-0011): the Control view of a Splunk environment (/infrastructure/:id?tab=control).
// One question: "Is this Splunk service up, and can I safely start, stop or restart it here?" Status and logs come
// from the fixed wrapper on the server plus Splunk's own REST answer; actions are operations (preview → approval →
// operator → read-back), decided in the same queue as AWS operations (Changes › Operations). Nothing here runs on the
// server by itself: status and logs only when an engineer asks, actions only through the operator.

type State = "running" | "stopped" | "starting" | "unknown";
interface Service { state: State; mode: string | null; since: string | null; pid: string | null; version: string | null; detail: string }
interface Rest { ok: boolean; health: string | null; version: string | null; startedAt: string | null; detail: string }
interface Policy { decision: "allow" | "approve" | "deny"; approvals: number; reason: string }
interface ActionInfo { id: string; label: string; verb: "start" | "restart" | "stop"; risk: string; from: State[]; policy: Policy; needsChange: boolean; confirm: boolean }
interface HistoryRow { id: string; number: number; action: string; status: string; requested_at: string; finished_at: string | null; error: string | null; requester: string; approvals: number; approvals_needed: number; overridden?: boolean }
interface Summary {
  configured: boolean;
  cloud: boolean;
  paused?: boolean;
  splunk: { id: string; name: string; customer?: string | null; shared?: boolean };
  target?: {
    server: { id: string; name: string; address: string | null; instanceId: string | null };
    connection: { id: string; name: string; kind: "ssh" | "aws_ssm"; document: string | null };
    environment: string;
    enabled: boolean;
    self: boolean;
  };
  lastStatus?: (Service & { rest?: Rest | null }) | null;
  lastStatusAt?: string | null;
  busy?: HistoryRow | null;
  actions?: ActionInfo[];
  history: HistoryRow[];
}
interface Live { service: Service | null; serviceError: string | null; rest: Rest; readAt: string }

const STATE_TONE: Record<State, Tone> = { running: "ok", starting: "info", stopped: "bad", unknown: "unk" };
const STATE_WORD: Record<State, string> = { running: "Running", starting: "Starting", stopped: "Stopped", unknown: "Unknown" };
const OP_TONE: Record<string, Tone> = {
  succeeded: "ok", failed: "bad", unknown: "unk", partial: "warn", pending_approval: "warn",
  queued: "info", prechecking: "info", executing: "info", verifying: "info", rejected: "unk", cancelled: "unk", expired: "unk",
};
const OP_WORD: Record<string, string> = {
  succeeded: "Verified", failed: "Failed", unknown: "Not confirmed", partial: "Partly done", pending_approval: "Waiting for approval",
  queued: "Queued", prechecking: "Checking", executing: "Running", verifying: "Reading back", rejected: "Rejected", cancelled: "Cancelled", expired: "Expired",
};
const ACTION_WORD: Record<string, string> = { "splunk.start": "Start", "splunk.restart": "Restart", "splunk.stop": "Stop" };
const ICON = { start: Play, restart: RotateCw, stop: Power } as const;
const STALE_MS = 15 * 60_000;

export function SplunkControl({ splunkId }: { splunkId: string }) {
  const role = useAuth().me?.user.role;
  const engineer = role === "engineer" || role === "soc_lead" || role === "admin";
  const admin = role === "admin";
  const s = useLoad(() => api.get<Summary>(`/splunk/control/${splunkId}`), [splunkId]);
  const [live, setLive] = useState<Live | null>(null);
  const [reading, setReading] = useState(false);
  const [readErr, setReadErr] = useState<unknown>(null);
  const [asking, setAsking] = useState<ActionInfo | null>(null);
  const [openOp, setOpenOp] = useState<string | null>(null);
  // S6: the page follows OpsX's stored state by itself (a database read, never a call to the server): every 5 s while
  // an operation is open, every minute otherwise, and not while the tab is hidden. "Check now" still reads it live.
  const busyNow = !!s.data?.busy;
  const watching = !!s.data?.configured;
  useEffect(() => {
    if (!watching) return;
    const t = setInterval(() => {
      if (!document.hidden) s.reload();
    }, busyNow ? 5_000 : 60_000);
    return () => clearInterval(t);
  }, [splunkId, busyNow, watching]); // eslint-disable-line react-hooks/exhaustive-deps

  if (s.error && !s.data) return <ErrorBlock error={s.error} what="Splunk control" />;
  if (!s.data) return <LoadingBlock rows={6} />;
  const d = s.data;

  if (d.cloud)
    return (
      <EmptyNote title="Splunk Cloud: no service control">
        The provider runs this Splunk's service, so OpsX doesn't start, stop or restart it. Monitoring and searches are unaffected.
      </EmptyNote>
    );
  if (!d.configured || !d.target)
    return (
      <div className="flex flex-col gap-[22px]">
        <LockedActions />
        {admin ? (
          <Setup splunkId={splunkId} onDone={s.reload} />
        ) : (
          <EmptyNote title="Control isn't set up for this Splunk instance">
            An admin connects it to the server it runs on, through a dedicated control channel (docs/runbooks/splunk-control.md). Until then OpsX
            doesn't read the service state or offer start, stop or restart here; monitoring is unaffected.
          </EmptyNote>
        )}
      </div>
    );

  const t = d.target;
  const read = async () => {
    setReading(true);
    setReadErr(null);
    try {
      setLive(await api.post<Live>(`/splunk/control/${splunkId}/status`));
      s.reload();
    } catch (e) {
      setReadErr(e);
    } finally {
      setReading(false);
    }
  };
  // The newest reading wins: a live one just made, unless the stored one is newer (an operation's read-back, or the
  // refresh above).
  const useLive = !!live && (!d.lastStatusAt || Date.parse(live.readAt) >= Date.parse(d.lastStatusAt));
  const svc: Service | null = useLive ? live!.service : (d.lastStatus ?? null);
  const rest: Rest | null = useLive ? live!.rest : (d.lastStatus?.rest ?? null);
  const readAt = (useLive ? live!.readAt : d.lastStatusAt) ?? null;
  const stale = !readAt || Date.now() - Date.parse(readAt) > STALE_MS;
  const state: State = svc?.state ?? "unknown";

  return (
    <div className="grid grid-cols-12 gap-[22px]">
      <div className="col-span-12 flex flex-col gap-[22px] xl:col-span-7">
        <Section
          title="Service"
          description={readAt ? `Read ${agoText(readAt)}${stale ? " · older than 15 minutes, so not current" : ""}` : "Not read yet"}
          action={
            engineer && t.enabled ? (
              <Button size="sm" variant="outline" onClick={() => void read()} disabled={reading}>
                <RefreshCw className={cn(reading && "animate-spin")} /> {reading ? "Reading…" : "Check now"}
              </Button>
            ) : undefined
          }
        >
          <ErrorBlock error={readErr} what="the service state" />
          {useLive && live?.serviceError && (
            <p role="alert" className="rounded-lg border border-status-warn/40 bg-status-warn/10 px-3 py-2 text-sm">
              The control channel didn't give a service state: {live.serviceError}. The state below is <b>Unknown</b>, not stopped.
            </p>
          )}
          <div className="flex flex-wrap items-center gap-4">
            <div className="flex items-center gap-3">
              <span className="grid size-12 place-items-center rounded-[14px] bg-card">
                <StatusPip state={stale || state === "unknown" ? "unknown" : state === "running" ? "healthy" : state === "starting" ? "recovering" : "broken"} />
              </span>
              <div>
                <div className="font-heading text-xl font-medium">{stale && svc ? `${STATE_WORD[state]} (last read)` : STATE_WORD[state]}</div>
                <div className="text-sm text-muted-foreground">{svc?.detail || (svc ? "" : "OpsX has no reading of this service yet.")}</div>
              </div>
            </div>
          </div>
          <dl className="mt-1 grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-4">
            <Fact label="Splunk REST" value={rest ? (rest.ok ? `answers${rest.health ? ` · ${rest.health}` : ""}` : "no answer") : "—"} tone={rest ? (rest.ok ? "ok" : "bad") : undefined} note={rest && !rest.ok ? rest.detail : undefined} />
            <Fact label="Version" value={svc?.version ?? rest?.version ?? "—"} />
            <Fact label="Running since" value={svc?.since ? new Date(svc.since).toLocaleString() : "—"} />
            <Fact label="Runs as" value={svc?.mode ? { docker: "Docker container", systemd: "systemd unit", cli: "Splunk CLI" }[svc.mode] ?? svc.mode : "—"} note={svc?.pid ? `PID ${svc.pid}` : undefined} />
          </dl>
        </Section>

        <Section title="Actions" description="Each one is previewed, approved where the policy says, run by OpsX's operator and only called done when OpsX sees the result.">
          {!t.enabled && <p className="text-sm text-muted-foreground">An admin switched control of this instance off. Nothing can be requested.</p>}
          {d.paused && <p className="text-sm text-status-warn">Operations are paused by an admin: nothing new can be requested.</p>}
          {d.busy && (
            <p className="text-sm">
              Operation <button type="button" className="font-mono text-primary underline-offset-2 hover:underline" onClick={() => setOpenOp(d.busy!.id)}>#{d.busy.number}</button> is
              still open ({OP_WORD[d.busy.status] ?? d.busy.status}). One action per instance at a time.
            </p>
          )}
          <div className="grid gap-3 sm:grid-cols-3">
            {(d.actions ?? []).map((a) => {
              const Icon = ICON[a.verb];
              const applies = svc && !stale ? a.from.includes(state) : true;
              const denied = a.policy.decision === "deny";
              const off = !engineer || !t.enabled || !!d.paused || !!d.busy || denied;
              return (
                <div key={a.id} className={cn("flex flex-col gap-2 rounded-xl border bg-card p-3", !applies && "opacity-70")}>
                  <div className="flex items-center gap-2 font-medium">
                    <Icon className="size-4" aria-hidden /> {a.label}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    Risk {a.risk}
                    {" · "}
                    {denied ? "not allowed for your role" : a.policy.decision === "approve" ? `${a.policy.approvals} approval${a.policy.approvals > 1 ? "s" : ""}${a.risk === "critical" ? " with password" : ""}` : "no approval needed"}
                    {a.needsChange ? " · change request" : ""}
                  </div>
                  <Button
                    size="sm"
                    variant={a.verb === "start" ? "default" : "outline"}
                    disabled={off}
                    title={!engineer ? "Engineers and above can request actions." : denied ? a.policy.reason : !applies ? `The service is ${state}: the preview will say why this doesn't apply.` : undefined}
                    onClick={() => setAsking(a)}
                  >
                    <Icon aria-hidden /> {ACTION_WORD[a.id] ?? a.label}…
                  </Button>
                </div>
              );
            })}
          </div>
          {!engineer && <p className="text-xs text-muted-foreground">Your role can see the last known state. Engineers and above read it live and request actions.</p>}
        </Section>

        {engineer && t.enabled && <Logs splunkId={splunkId} server={t.server.name} />}
      </div>

      <div className="col-span-12 flex flex-col gap-[22px] xl:col-span-5">
        <Section title="Target" description="Exactly what an action reaches. Set by an admin.">
          <div className="flex flex-col gap-4">
          <dl className="grid gap-2.5 text-sm">
            <Row k="Splunk" v={<>{d.splunk.name} <span className="text-muted-foreground">· {d.splunk.shared ? "shared (every customer it serves)" : d.splunk.customer}</span></>} />
            <Row k="Server" v={<><b>{t.server.name}</b> <span className="font-mono text-xs text-muted-foreground">{t.server.instanceId ?? t.server.address}</span></>} />
            <Row k="Channel" v={<>{t.connection.name} <span className="text-muted-foreground">· {t.connection.kind === "aws_ssm" ? `AWS SSM, document ${t.connection.document}` : "SSH, forced command"}</span></>} />
            <Row k="Environment" v={<span className={cn("font-medium", t.environment === "production" && "text-status-warn")}>{t.environment}</span>} />
            {t.self && <Row k="Note" v="This is the machine OpsX runs on: OpsX won't stop or restart Splunk here." />}
          </dl>
          <div className="flex flex-wrap gap-2">
            <Button asChild size="sm" variant="outline"><Link to={`/splunk/diagnostics?server=${splunkId}`}><FileText /> Splunk diagnostics</Link></Button>
            <Button asChild size="sm" variant="outline"><Link to="/aws/operations"><ShieldCheck /> Operations queue</Link></Button>
          </div>
          {admin && <SetupInline splunkId={splunkId} t={t} onDone={s.reload} />}
          </div>
        </Section>

        <Section title="Last actions" description="Every start, stop and restart on this instance, newest first. Also in Changes › Operations and the Activity log.">
          {d.history.length === 0 ? (
            <p className="text-sm text-muted-foreground">No action yet.</p>
          ) : (
            <ul className="flex flex-col divide-y">
              {d.history.map((h) => (
                <li key={h.id} className="flex items-start gap-3 py-2">
                  <StatusBadge tone={OP_TONE[h.status] ?? "unk"} label={OP_WORD[h.status] ?? h.status} />
                  <button type="button" onClick={() => setOpenOp(h.id)} className="min-w-0 flex-1 text-left">
                    <div className="text-sm font-medium hover:text-primary">{ACTION_WORD[h.action] ?? h.action} <span className="font-mono text-xs text-muted-foreground">#{h.number}</span></div>
                    <div className="truncate text-xs text-muted-foreground">
                      {h.requester} · {agoText(h.requested_at)}
                      {h.overridden ? " · Admin Override" : h.status === "pending_approval" ? ` · ${h.approvals} of ${h.approvals_needed} approvals` : ""}
                      {h.error ? ` · ${h.error}` : ""}
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>

      {asking && (
        <RequestPanel
          splunkId={splunkId}
          action={asking}
          onClose={() => setAsking(null)}
          onCreated={(id) => {
            setAsking(null);
            s.reload();
            setOpenOp(id);
          }}
        />
      )}
      {openOp && (
        <div className="legacy">
          <OperationDrawer id={openOp} onClose={() => { setOpenOp(null); s.reload(); }} />
        </div>
      )}
    </div>
  );
}

/** Where the actions will be, shown before set-up so nobody has to guess. Nothing here can be clicked. */
function LockedActions() {
  const verbs = [
    { verb: "start", word: "Start" },
    { verb: "restart", word: "Restart" },
    { verb: "stop", word: "Stop" },
  ] as const;
  return (
    <Section title="Actions" description="Not available yet: set up control below first. Then each action is previewed, approved where the policy says, and checked after it runs.">
      <div className="grid gap-3 sm:grid-cols-3">
        {verbs.map(({ verb, word }) => {
          const Icon = ICON[verb];
          return (
            <div key={verb} className="flex flex-col gap-2 rounded-xl border bg-card p-3 opacity-70">
              <div className="flex items-center gap-2 font-medium">
                <Icon className="size-4" aria-hidden /> {word} Splunk
              </div>
              <div className="text-xs text-muted-foreground">Set up control first</div>
              <Button size="sm" variant={verb === "start" ? "default" : "outline"} disabled title="Set up control for this Splunk instance first.">
                <Icon aria-hidden /> {word}…
              </Button>
            </div>
          );
        })}
      </div>
    </Section>
  );
}

function Fact({ label, value, note, tone }: { label: string; value: string; note?: string; tone?: Tone }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={cn("truncate font-medium", tone === "ok" && "text-status-ok", tone === "bad" && "text-status-bad")} title={note ?? value}>{value}</dd>
      {note && <dd className="truncate text-xs text-muted-foreground" title={note}>{note}</dd>}
    </div>
  );
}
const Row = ({ k, v }: { k: string; v: ReactNode }) => (
  <div className="grid grid-cols-[7rem_1fr] gap-2">
    <dt className="text-muted-foreground">{k}</dt>
    <dd className="min-w-0 break-words">{v}</dd>
  </div>
);

// ---- Request: preview → confirm → operation ---------------------------------------------------------------------

interface Preview {
  action: string; label: string; verb: string; risk: string;
  target: { splunk: string; server: string; address: string | null; instanceId: string | null; environment: string; customer: string | null; via: string };
  live: Live; state_hash: string | null; precondition: string | null;
  changes: Array<{ field: string; from: unknown; to: unknown }>; warnings: string[]; cost: string;
  policy: Policy; needsChange: boolean; confirm: string | null;
}

function RequestPanel({ splunkId, action, onClose, onCreated }: { splunkId: string; action: ActionInfo; onClose: () => void; onCreated: (id: string) => void }) {
  const [params] = useSearchParams();
  const situation = params.get("situation");
  const p = useLoad(() => api.post<Preview>(`/splunk/control/${splunkId}/preview`, { action: action.id }), [splunkId, action.id]);
  const changes = useLoad(
    () => (action.needsChange ? api.get<{ requests: Array<{ id: string; number: number; title: string; status: string }> }>("/changes") : Promise.resolve({ requests: [] })),
    [action.needsChange],
  );
  const [note, setNote] = useState("");
  const [confirm, setConfirm] = useState("");
  const [changeRef, setChangeRef] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const key = useMemo(() => crypto.randomUUID(), []);
  const usable = (changes.data?.requests ?? []).filter((c) => c.status === "approved" || c.status === "scheduled");
  const x = p.data;
  const ready = !!x && !x.precondition && x.policy.decision !== "deny" && !!x.state_hash && (!x.confirm || confirm.trim().toLowerCase() === x.confirm.toLowerCase()) && (!x.needsChange || !!changeRef);
  const submit = async () => {
    if (!x) return;
    setBusy(true);
    setErr(null);
    try {
      const r = await api.post<{ id: string }>(`/splunk/control/${splunkId}/operations`, {
        action: action.id, stateHash: x.state_hash, idempotencyKey: key, note: note.trim() || undefined,
        confirm: x.confirm ? confirm : undefined, changeRef: changeRef || undefined, situationRef: situation || undefined,
      });
      onCreated(r.id);
    } catch (e) {
      setErr(e);
      setBusy(false);
    }
  };
  return (
    <SidePanel open onClose={onClose} title={`${action.label}: preview`} description="Read live just now. Nothing runs until you request it and, where needed, someone else approves it.">
      <ErrorBlock error={p.error} what="the preview" />
      {!x && !p.error && <LoadingBlock rows={6} />}
      {x && (
        <div className="flex flex-col gap-4 text-sm">
          <div className="rounded-xl border bg-card p-3">
            <div className="text-xs text-muted-foreground">Target</div>
            <div className="font-heading text-base font-medium">{x.target.server}</div>
            <div className="text-muted-foreground">
              {x.target.splunk} · <span className="font-mono">{x.target.instanceId ?? x.target.address}</span> · {x.target.environment} · {x.target.customer ?? "shared"} · via {x.target.via}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-muted-foreground">Now:</span>
            <StatusBadge tone={x.live.service ? STATE_TONE[x.live.service.state] : "unk"} label={x.live.service ? STATE_WORD[x.live.service.state] : "Unknown"} />
            <span className="text-muted-foreground">· Splunk REST {x.live.rest.ok ? "answers" : "doesn't answer"}</span>
          </div>
          {x.live.serviceError && <p className="text-status-warn">Service state not readable: {x.live.serviceError}</p>}
          {x.precondition ? (
            <p role="alert" className="rounded-lg border border-status-bad/30 bg-status-bad/8 px-3 py-2">{x.precondition}</p>
          ) : (
            <>
              {x.changes.map((c) => (
                <p key={c.field}><b>{c.field}</b>: {String(c.from)} → <b>{String(c.to)}</b></p>
              ))}
              {x.warnings.length > 0 && (
                <ul className="list-disc space-y-1 pl-5 text-muted-foreground">{x.warnings.map((w) => <li key={w}>{w}</li>)}</ul>
              )}
            </>
          )}
          <p className={cn(x.policy.decision === "deny" ? "text-status-bad" : "text-muted-foreground")}>
            <b className="text-foreground">Risk {x.risk}.</b> {x.policy.reason}
          </p>
          {x.needsChange && !x.precondition && (
            <label className="flex flex-col gap-1">
              <span className="font-medium">Change request (approved or scheduled)</span>
              <select className="h-9 rounded-md border bg-transparent px-2" value={changeRef} onChange={(e) => setChangeRef(e.target.value)}>
                <option value="">Choose…</option>
                {usable.map((c) => <option key={c.id} value={c.id}>CR-{c.number} · {c.title}</option>)}
              </select>
              {changes.data && usable.length === 0 && <span className="text-xs text-muted-foreground">No approved change request yet. <Link className="text-primary" to="/changes/new">Request one</Link>.</span>}
            </label>
          )}
          {situation && <p className="text-xs text-muted-foreground">Linked to the situation you came from; its timeline will show this action.</p>}
          <label className="flex flex-col gap-1">
            <span className="font-medium">Why (shown to approvers)</span>
            <textarea rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} className="rounded-md border bg-transparent px-2 py-1.5" />
          </label>
          {x.confirm && !x.precondition && (
            <label className="flex flex-col gap-1">
              <span className="font-medium">Type <span className="font-mono">{x.confirm}</span> to confirm the {x.verb}</span>
              <Input value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" spellCheck={false} />
            </label>
          )}
          <ErrorBlock error={err} what="the request" />
          <div className="flex gap-2">
            <Button disabled={!ready || busy} onClick={() => void submit()}>
              {busy ? "Requesting…" : x.policy.decision === "approve" ? "Request (goes for approval)" : `Request ${x.verb}`}
            </Button>
            {/* Or ask a manager first, with what this preview read live (final improvements part 1). */}
            <SendToManagerButton
              size="default"
              target={() => ({
                kind: "proposed",
                title: `${action.label} on ${x.target.server}`,
                context: {
                  action: `splunk.${action.id}`,
                  resource: { type: "splunk", id: splunkId, name: `${x.target.splunk} · ${x.target.server}` },
                  status: `${x.live.service ? STATE_WORD[x.live.service.state] : "Service state unknown"}; Splunk REST ${x.live.rest.ok ? "answers" : "doesn't answer"}`,
                  affects: [x.target.customer ?? "shared", x.target.environment],
                  proposed: Object.fromEntries(x.changes.map((c) => [c.field, `${String(c.from)} → ${String(c.to)}`])),
                  details: { risk: x.risk, policy: x.policy.reason, warnings: x.warnings, precondition: x.precondition, note: note.trim() || null },
                },
              })}
            />
            <Button variant="outline" onClick={onClose}>Close</Button>
          </div>
        </div>
      )}
    </SidePanel>
  );
}

// ---- splunkd.log ------------------------------------------------------------------------------------------------

interface LogLine { n: number; text: string; level: "error" | "warn" | "info" | "other" }
function Logs({ splunkId, server }: { splunkId: string; server: string }) {
  const [lines, setLines] = useState(200);
  const [out, setOut] = useState<{ lines: LogLine[]; error: string | null; readAt: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const [level, setLevel] = useState("");
  const [q, setQ] = useState("");
  const read = async () => {
    setBusy(true);
    setErr(null);
    try {
      setOut(await api.post(`/splunk/control/${splunkId}/logs`, { lines }));
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };
  const all = out?.lines ?? [];
  const shown = all.filter((l) => (!level || l.level === level) && (!q.trim() || l.text.toLowerCase().includes(q.trim().toLowerCase())));
  return (
    <Section
      title="Recent splunkd.log"
      description={out ? `${all.length} lines read from ${server} ${agoText(out.readAt)} · not stored` : `Read on demand from ${server}; nothing is stored.`}
      action={
        <div className="flex items-center gap-2">
          <select aria-label="Lines" className="h-8 rounded-md border bg-transparent px-2 text-sm" value={lines} onChange={(e) => setLines(Number(e.target.value))}>
            {[100, 200, 500].map((n) => <option key={n} value={n}>{n} lines</option>)}
          </select>
          <Button size="sm" variant="outline" onClick={() => void read()} disabled={busy}>{busy ? "Reading…" : out ? "Read again" : "Read logs"}</Button>
        </div>
      }
    >
      <ErrorBlock error={err} what="the logs" />
      {out?.error && <p role="alert" className="text-sm text-status-warn">{out.error}</p>}
      {out && all.length > 0 && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <FilterChips
              label="Level"
              value={level}
              onChange={setLevel}
              options={[
                { key: "error", label: "Errors", count: all.filter((l) => l.level === "error").length, tone: "bad" },
                { key: "warn", label: "Warnings", count: all.filter((l) => l.level === "warn").length, tone: "warn" },
                { key: "info", label: "Info", count: all.filter((l) => l.level === "info").length },
              ]}
            />
            <Input aria-label="Filter lines" placeholder="Filter…" value={q} onChange={(e) => setQ(e.target.value)} className="h-8 max-w-56" />
          </div>
          <ol className="max-h-[28rem] overflow-auto rounded-lg border bg-background font-mono text-[11.5px] leading-5">
            {shown.map((l) => (
              <li key={l.n} className={cn("flex gap-3 px-3 whitespace-pre-wrap break-all", l.level === "error" && "bg-status-bad/8 text-status-bad", l.level === "warn" && "text-status-warn")}>
                <span className="w-8 shrink-0 text-right text-muted-foreground select-none">{l.n}</span>
                <span>{l.text}</span>
              </li>
            ))}
            {shown.length === 0 && <li className="px-3 py-2 text-muted-foreground">No line matches.</li>}
          </ol>
        </>
      )}
      {out && all.length === 0 && !out.error && <p className="text-sm text-muted-foreground">The log returned no lines.</p>}
    </Section>
  );
}

// ---- Set-up (admins) --------------------------------------------------------------------------------------------

interface ServerOpt { id: string; name: string; os: string; address: string | null; aws_instance_id: string | null }
interface ConnOpt { id: string; name: string; kind: string; username: string | null; settings: Record<string, string> | null }
const ENVS = ["production", "staging", "test", "lab"] as const;

function Setup({ splunkId, onDone }: { splunkId: string; onDone: () => void }) {
  return (
    <>
      <Section title="1. Install on the Splunk server" description="One command, pasted in a terminal on the server Splunk runs on. It detects how Splunk runs, installs the fixed wrapper and checks it. It doesn't start or stop Splunk.">
        <InstallCommand />
      </Section>
      <Section title="2. Connect it in OpsX" description="The server it runs on and the dedicated control channel (docs/runbooks/splunk-control.md). Until then nothing here reads or changes the service.">
        <SetupForm splunkId={splunkId} onDone={onDone} />
      </Section>
    </>
  );
}

/** Builds the paste-on-the-server command (admins). Nothing runs from OpsX; the command is plain text to read. */
function InstallCommand() {
  const [route, setRoute] = useState<"ssm" | "ssh">("ssm");
  const [sshKey, setSshKey] = useState("");
  const [mode, setMode] = useState("");
  const [name, setName] = useState("");
  const [cmd, setCmd] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const get = async () => {
    setBusy(true);
    setErr(null);
    setCopied(false);
    try {
      const r = await api.post<{ command: string }>("/splunk/control/install-command", {
        sshKey: route === "ssh" ? sshKey.trim() : undefined,
        mode: mode || undefined,
        name: mode ? name.trim() : undefined,
      });
      setCmd(r.command);
    } catch (e) {
      setErr(e);
      setCmd(null);
    } finally {
      setBusy(false);
    }
  };
  const copy = async () => {
    if (!cmd) return;
    try {
      await navigator.clipboard.writeText(cmd);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };
  const reset = () => setCmd(null);
  return (
    <div className="flex flex-col gap-3 text-sm">
      <div role="radiogroup" aria-label="Control channel" className="flex flex-wrap gap-4">
        <label className="flex items-center gap-2"><input type="radio" checked={route === "ssm"} onChange={() => { setRoute("ssm"); reset(); }} /> AWS SSM (the server is an EC2 instance with the SSM agent)</label>
        <label className="flex items-center gap-2"><input type="radio" checked={route === "ssh"} onChange={() => { setRoute("ssh"); reset(); }} /> SSH</label>
      </div>
      {route === "ssh" && (
        <label className="flex flex-col gap-1">
          <span className="font-medium">Public key of the SSH control connection</span>
          <Input className="font-mono" value={sshKey} onChange={(e) => { setSshKey(e.target.value); reset(); }} placeholder="ssh-ed25519 AAAA… opsx-splunkctl" spellCheck={false} autoComplete="off" />
          <span className="text-xs text-muted-foreground">The public half only. The server lets this key run the wrapper and nothing else.</span>
        </label>
      )}
      <details>
        <summary className="cursor-pointer text-muted-foreground">More than one Splunk on that server, or not in a standard place?</summary>
        <div className="mt-2 flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1">
            <span className="font-medium">Splunk runs as</span>
            <select className="h-9 rounded-md border bg-transparent px-2" value={mode} onChange={(e) => { setMode(e.target.value); reset(); }}>
              <option value="">Detect it</option>
              <option value="docker">Docker container</option>
              <option value="systemd">systemd unit</option>
              <option value="cli">Splunk CLI (SPLUNK_HOME)</option>
            </select>
          </label>
          {mode && (
            <label className="flex flex-col gap-1">
              <span className="font-medium">{mode === "docker" ? "Container name" : mode === "systemd" ? "Unit name" : "SPLUNK_HOME"}</span>
              <Input className="font-mono" value={name} onChange={(e) => { setName(e.target.value); reset(); }} placeholder={mode === "docker" ? "splunk" : mode === "systemd" ? "Splunkd" : "/opt/splunk"} />
            </label>
          )}
        </div>
      </details>
      <div><Button variant="outline" disabled={busy || (route === "ssh" && !sshKey.trim()) || (!!mode && !name.trim())} onClick={() => void get()}>{busy ? "Building…" : "Show the command"}</Button></div>
      <ErrorBlock error={err} what="the install command" />
      {cmd && (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" onClick={() => void copy()}>{copied ? "Copied" : "Copy command"}</Button>
            <span className="text-xs text-muted-foreground">{cmd.split("\n").length} lines. Paste all of it on the Splunk server; it ends by printing what to enter in step 2.</span>
          </div>
          <pre className="max-h-72 overflow-auto rounded-md border bg-card p-2 font-mono text-xs whitespace-pre">{cmd}</pre>
          <p className="text-xs text-muted-foreground">
            It writes two files to /root/opsx-setup, checks the wrapper's fingerprint, then runs the installer. Running it again is safe; replaced files are kept as .bak copies. To remove it later: <span className="font-mono">sudo bash /root/opsx-setup/install.sh --uninstall</span>
            {route === "ssm" && <> For SSM, the document OpsX-SplunkControl must exist in the AWS account once (runbook step 2).</>}
          </p>
        </div>
      )}
    </div>
  );
}

function SetupInline({ splunkId, t, onDone }: { splunkId: string; t: NonNullable<Summary["target"]>; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [install, setInstall] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  if (install)
    return (
      <div className="flex flex-col gap-2 border-t pt-3">
        <InstallCommand />
        <div><Button size="sm" variant="ghost" onClick={() => setInstall(false)}>Close</Button></div>
      </div>
    );
  if (!open)
    return (
      <div className="flex flex-wrap items-center gap-2 border-t pt-4">
        <span className="mr-1 text-xs text-muted-foreground">Admin</span>
        <Button size="sm" variant="outline" onClick={() => setOpen(true)}>Change set-up</Button>
        <Button size="sm" variant="outline" onClick={() => setInstall(true)}>Install command</Button>
        <Button
          size="sm"
          variant="outline"
          className={t.enabled ? "text-status-bad hover:text-status-bad" : undefined}
          onClick={async () => {
            setErr(null);
            try {
              await api.put(`/splunk/control/${splunkId}/setup`, { serverId: t.server.id, connectionId: t.connection.id, environment: t.environment, enabled: !t.enabled });
              onDone();
            } catch (e) {
              setErr(e);
            }
          }}
        >
          {t.enabled ? "Switch control off" : "Switch control on"}
        </Button>
        <ErrorBlock error={err} what="the set-up" />
      </div>
    );
  return (
    <div className="border-t pt-3">
      <SetupForm splunkId={splunkId} initial={{ serverId: t.server.id, connectionId: t.connection.id, environment: t.environment }} onDone={() => { setOpen(false); onDone(); }} onCancel={() => setOpen(false)} />
    </div>
  );
}

function SetupForm({ splunkId, initial, onDone, onCancel }: { splunkId: string; initial?: { serverId: string; connectionId: string; environment: string }; onDone: () => void; onCancel?: () => void }) {
  const servers = useLoad(() => api.get<ServerOpt[]>("/servers"));
  const conns = useLoad(() => api.get<ConnOpt[]>("/connections"));
  const [serverId, setServerId] = useState(initial?.serverId ?? "");
  const [connectionId, setConnectionId] = useState(initial?.connectionId ?? "");
  const [environment, setEnvironment] = useState(initial?.environment ?? "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  // Only dedicated control connections: the SSM document OpsX-SplunkControl, or the SSH user opsx-splunkctl.
  const control = (conns.data ?? []).filter(
    (k) => (k.kind === "aws_ssm" && k.settings?.document === "OpsX-SplunkControl") || (k.kind === "ssh" && k.username === "opsx-splunkctl"),
  );
  const linux = (servers.data ?? []).filter((x) => x.os === "linux");
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      await api.put(`/splunk/control/${splunkId}/setup`, { serverId, connectionId, environment });
      onDone();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };
  if (servers.error || conns.error) return <ErrorBlock error={servers.error ?? conns.error} what="servers and connections" />;
  if (!servers.data || !conns.data) return <LoadingBlock rows={3} />;
  return (
    <div className="flex flex-col gap-3 text-sm">
      <label className="flex flex-col gap-1">
        <span className="font-medium">Server it runs on</span>
        <select className="h-9 rounded-md border bg-transparent px-2" value={serverId} onChange={(e) => setServerId(e.target.value)}>
          <option value="">Choose…</option>
          {linux.map((x) => <option key={x.id} value={x.id}>{x.name} · {x.aws_instance_id ?? x.address ?? "no address"}</option>)}
        </select>
        {linux.length === 0 && <span className="text-xs text-muted-foreground">No Linux server registered. <Link className="text-primary" to="/workflows/servers">Register it in Automation › Access</Link>.</span>}
      </label>
      <label className="flex flex-col gap-1">
        <span className="font-medium">Control channel</span>
        <select className="h-9 rounded-md border bg-transparent px-2" value={connectionId} onChange={(e) => setConnectionId(e.target.value)}>
          <option value="">Choose…</option>
          {control.map((k) => <option key={k.id} value={k.id}>{k.name} · {k.kind === "aws_ssm" ? "SSM OpsX-SplunkControl" : "SSH opsx-splunkctl"}</option>)}
        </select>
        {control.length === 0 && (
          <span className="text-xs text-muted-foreground">
            No control connection yet: add an SSM connection with document OpsX-SplunkControl, or SSH for user opsx-splunkctl, in{" "}
            <Link className="text-primary" to="/connections/manage">Settings › Connections</Link> (a separate one from diagnostics).
          </span>
        )}
      </label>
      <label className="flex flex-col gap-1">
        <span className="font-medium">Environment</span>
        <select className="h-9 rounded-md border bg-transparent px-2" value={environment} onChange={(e) => setEnvironment(e.target.value)}>
          <option value="">Choose…</option>
          {ENVS.map((e) => <option key={e} value={e}>{e}{e === "production" ? " (stop/restart: change request + 2 approvers)" : ""}</option>)}
        </select>
      </label>
      <ErrorBlock error={err} what="the set-up" />
      <div className="flex gap-2">
        <Button size="sm" disabled={!serverId || !connectionId || !environment || busy} onClick={() => void save()}>{busy ? "Saving…" : "Save set-up"}</Button>
        {onCancel && <Button size="sm" variant="outline" onClick={onCancel}>Cancel</Button>}
      </div>
      <p className="text-xs text-muted-foreground"><Explain>{"Then add an operation policy that allows splunk.start, splunk.restart and splunk.stop for the right roles; without one, every action is denied."}</Explain></p>
    </div>
  );
}
