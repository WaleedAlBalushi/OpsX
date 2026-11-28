import { one, query } from "../db";
import { loadSplunkTarget } from "../assurance/discovery";
import { requestJson } from "../connectors/http";
import { readHealth } from "../connectors/splunk-reads";
import { ExecError, sshExec, ssmExec, type ExecResult, type SsmSettings } from "../execution/adapters";
import { commandLine } from "../execution/commands";
import { execConnection, pinOf } from "../execution/run";
import { withSlot } from "../workflows/spl";
import { stateHash, type Risk } from "./types";
import type { Outcome } from "./run";

// Splunk Control Center (Phase 2, ADR-0011). Start, stop and restart of a self-hosted Splunk instance are operations
// like AWS ones (same table, policy, approvals, operator, audit); this file is what is Splunk-specific: the fixed
// wrapper requests, reading the service state, the precondition and plan, and deciding from what OpsX observes
// whether it worked. OpsX sends the wrapper one word; how Splunk runs (Docker, systemd, CLI) is the server's own setting.

export type ServiceState = "running" | "stopped" | "starting" | "unknown";
export interface ServiceStatus {
  state: ServiceState;
  mode: string | null;
  since: string | null;
  pid: string | null;
  version: string | null;
  detail: string;
}
export interface RestStatus {
  ok: boolean;
  health: string | null;
  version: string | null;
  startedAt: string | null;
  detail: string;
}

export type SplunkActionId = "splunk.start" | "splunk.restart" | "splunk.stop";
export interface SplunkActionDef {
  id: SplunkActionId;
  label: string;
  verb: "start" | "restart" | "stop";
  risk: Risk;
  /** The service must be in one of these states before the action. */
  from: ServiceState[];
  timeoutMs: number;
  pollMs: number;
}
export const SPLUNK_ACTIONS: SplunkActionDef[] = [
  { id: "splunk.start", label: "Start Splunk", verb: "start", risk: "medium", from: ["stopped"], timeoutMs: 5 * 60_000, pollMs: 10_000 },
  { id: "splunk.restart", label: "Restart Splunk", verb: "restart", risk: "high", from: ["running"], timeoutMs: 6 * 60_000, pollMs: 10_000 },
  { id: "splunk.stop", label: "Stop Splunk", verb: "stop", risk: "high", from: ["running", "starting"], timeoutMs: 4 * 60_000, pollMs: 10_000 },
];
export const SPLUNK_ACTION = new Map(SPLUNK_ACTIONS.map((a) => [a.id, a]));
export const SPLUNK_RESOURCE = "splunk_instance";
export const ENVIRONMENTS = ["production", "staging", "test", "lab"] as const;
export type Environment = (typeof ENVIRONMENTS)[number];

const UP: Record<Risk, Risk> = { low: "medium", medium: "high", high: "critical", critical: "critical" };
/** Production is one risk level higher (restart and stop become critical: two approvers with MFA). */
export const splunkRisk = (a: SplunkActionDef, env: string): Risk => (env === "production" ? UP[a.risk] : a.risk);

/** Splunk Cloud has no service control: the provider runs the service. */
export const isCloud = (host: string) => /\.splunkcloud(gc)?\.com$/i.test(host.trim());

// ---- Parsing the wrapper's answers (pure) -------------------------------------------------------------------------

const STATES: ServiceState[] = ["running", "stopped", "starting", "unknown"];

/** The wrapper's `status` answer, or null when the output isn't the wrapper's (wrong document, wrong user, old copy). */
export function parseStatus(stdout: string): ServiceStatus | null {
  const kv = new Map<string, string>();
  for (const line of stdout.split(/\r?\n/)) {
    const i = line.indexOf("=");
    if (i > 0) kv.set(line.slice(0, i).trim(), line.slice(i + 1).trim());
  }
  if (kv.get("opsx_splunkctl") !== "1") return null;
  const s = kv.get("state") as ServiceState | undefined;
  const v = (k: string) => (kv.get(k) ? kv.get(k)!.slice(0, 200) : null);
  return {
    state: s && STATES.includes(s) ? s : "unknown",
    mode: v("mode"),
    since: v("since"),
    pid: v("pid"),
    version: v("version"),
    detail: (kv.get("detail") ?? "").slice(0, 300),
  };
}

export interface LogLine {
  n: number;
  text: string;
  level: "error" | "warn" | "info" | "other";
}
/** splunkd.log lines, newest last, with the level splunkd wrote (FATAL/ERROR, WARN, INFO). */
export function parseLogs(stdout: string, max = 500): LogLine[] {
  const lines = stdout.split(/\r?\n/).filter((l) => l.trim().length > 0).slice(-max);
  return lines.map((text, i) => ({
    n: i + 1,
    text: text.slice(0, 2000),
    level: /\b(FATAL|ERROR|CRIT)\b/.test(text) ? "error" : /\bWARN(ING)?\b/.test(text) ? "warn" : /\bINFO\b/.test(text) ? "info" : "other",
  }));
}

/** The wrapper's request words for an action: one fixed word, quoted by commandLine(). */
export function requestFor(verb: "status" | "start" | "stop" | "restart" | "logs", lines?: number): string[] {
  if (verb !== "logs") return [verb];
  const n = Math.trunc(Number(lines));
  if (!Number.isFinite(n) || n < 1 || n > 500) throw new Error("Logs take 1–500 lines.");
  return ["logs", String(n)];
}

// ---- Precondition, plan, verdict (pure) ---------------------------------------------------------------------------

export interface ControlFacts {
  server: string;
  splunk: string;
  environment: string;
  customer: string | null;
  self: boolean;
  cloud: boolean;
}

/** Why the action can't be requested now, or null. */
export function preconditionOf(a: SplunkActionDef, s: ServiceStatus | null, f: ControlFacts): string | null {
  if (f.cloud) return "This is Splunk Cloud: the provider runs the service, so OpsX doesn't start, stop or restart it.";
  if (f.self && a.verb !== "start")
    return `${f.server} is the machine OpsX itself runs on. OpsX won't ${a.verb} a service there (it could cut itself off mid-operation); do it on the server.`;
  if (!s) return "OpsX couldn't read the service state through the control channel, so it won't act. Check status first.";
  if (s.state === "unknown") return `The service state is unknown (${s.detail || "no detail"}). OpsX only acts on a known state.`;
  if (!a.from.includes(s.state))
    return a.verb === "start"
      ? "Splunk is already running."
      : a.verb === "stop"
        ? "Splunk is already stopped."
        : "Splunk is stopped: start it instead of restarting.";
  return null;
}

export function planOf(a: SplunkActionDef, s: ServiceStatus, f: ControlFacts) {
  const to = a.verb === "stop" ? "stopped" : "running";
  const who = f.customer ? `${f.customer}'s monitoring` : "monitoring of every customer this shared Splunk serves";
  const warnings: string[] = [];
  if (a.verb !== "start")
    warnings.push(
      `While Splunk is down, searches, alerts and data arriving on ${f.splunk} stop; ${who} shows Unknown (not Healthy) until it's back.`,
      "Forwarders queue data while the indexer is down, within their own queue limits; data older than those limits can be lost.",
    );
  if (a.verb === "restart") warnings.push("A restart usually takes 1–3 minutes; OpsX waits for the service and Splunk's REST answer before calling it done.");
  if (f.environment === "production") warnings.push("Production: needs an approved change request and two approvers with MFA for stop or restart.");
  return {
    changes: [{ field: "Splunk service", from: s.state, to }],
    warnings,
    cost: "No AWS cost. Downtime of the Splunk service while it restarts or is stopped.",
  };
}

export interface Verdict {
  done: boolean;
  ok: boolean;
  note?: string;
}
const ms = (iso: string | null) => (iso ? Date.parse(iso) : NaN);
/**
 * Did it work, from what OpsX observed (never from the command's own answer)? A restart needs evidence that the
 * service really restarted: a start time after the request, or a new process id.
 */
export function verdictOf(a: SplunkActionDef, before: ServiceStatus | null, after: ServiceStatus | null, rest: RestStatus | null, sentAtMs: number): Verdict {
  if (!after) return { done: false, ok: false, note: "The service state couldn't be read." };
  if (a.verb === "stop")
    return after.state === "stopped" ? { done: true, ok: true, note: "The service is stopped." } : { done: false, ok: false, note: `The service is ${after.state}.` };
  if (after.state !== "running") return { done: false, ok: false, note: `The service is ${after.state}.` };
  if (a.verb === "restart") {
    // Either source may be missing (NaN): take the latest known start time.
    const times = [ms(after.since), ms(rest?.startedAt ?? null)].filter((t) => Number.isFinite(t));
    const started = times.length ? Math.max(...times) : NaN;
    const newPid = !!before?.pid && !!after.pid && before.pid !== after.pid;
    if (!(started >= sentAtMs - 5_000) && !newPid) return { done: false, ok: false, note: "The service still shows its old start time." };
  }
  if (!rest?.ok) return { done: false, ok: false, note: `The service is running but Splunk's REST interface doesn't answer yet${rest ? ` (${rest.detail})` : ""}.` };
  return { done: true, ok: true, note: `Running${after.version ? ` (Splunk ${after.version})` : ""}; Splunk's REST interface answers${rest.health ? `, health ${rest.health}` : ""}.` };
}

/** When the wait ends without the expected state: failed when it clearly didn't happen, unknown otherwise. */
export function timeoutOutcome(a: SplunkActionDef, last: ServiceStatus | null, note: string | undefined, minutes: number): { status: "failed" | "unknown"; error: string } {
  if (a.verb !== "stop" && last?.state === "stopped")
    return { status: "failed", error: `Splunk didn't come back up within ${minutes} min: the service is stopped. Check its logs.` };
  if (a.verb === "stop" && last?.state === "running")
    return { status: "failed", error: `Splunk was still running after ${minutes} min.` };
  return { status: "unknown", error: `The expected state wasn't seen within ${minutes} min${note ? ` (${note})` : ""}. Check the service and its logs.` };
}

/** Production stop and restart need an approved or scheduled change request. */
export function changeProblem(a: SplunkActionDef, env: string, change: { status: string } | null | undefined): string | null {
  if (env !== "production" || a.verb === "start") return null;
  if (!change) return "Production: link the approved change request this stop or restart belongs to.";
  if (!["approved", "scheduled"].includes(change.status)) return `Production: the linked change request is ${change.status}; it must be approved or scheduled.`;
  return null;
}

/** The requester types the server's name for a stop or restart (wrong-target protection). */
export function confirmProblem(a: SplunkActionDef, server: string, typed: unknown): string | null {
  if (a.verb === "start") return null;
  return typeof typed === "string" && typed.trim().toLowerCase() === server.trim().toLowerCase()
    ? null
    : `Type the server's name (${server}) to confirm the ${a.verb}.`;
}

export const serviceHash = (s: ServiceStatus) => stateHash({ state: s.state });

/** What an approval covers: this server, through this channel, in this environment. */
export const pinnedTarget = (c: Pick<Control, "serverId" | "connectionId" | "environment">) => ({
  server_id: c.serverId,
  connection_id: c.connectionId,
  environment: c.environment,
});
/** Why the operator must not run: the admin set-up changed after the request (another server, channel or environment). */
export function targetMoved(input: Record<string, unknown>, c: Pick<Control, "serverId" | "connectionId" | "environment">): string | null {
  const p = pinnedTarget(c);
  if (input.server_id !== p.server_id || input.connection_id !== p.connection_id || input.environment !== p.environment)
    return "The control set-up changed after this was requested (another server, channel or environment). Nothing was done; request it again.";
  return null;
}

// ---- Reading and running (I/O) ------------------------------------------------------------------------------------

export interface Control {
  splunkId: string;
  splunkName: string;
  splunkHost: string;
  customerId: string | null;
  customer: string | null;
  serverId: string;
  serverName: string;
  address: string | null;
  instanceId: string | null;
  os: string;
  connectionId: string;
  connectionName: string;
  connectionKind: "ssh" | "aws_ssm";
  document: string | null;
  environment: string;
  enabled: boolean;
  lastStatus: (ServiceStatus & { rest?: RestStatus | null }) | null;
  lastStatusAt: string | null;
}

export async function controlOf(splunkId: string): Promise<Control | null> {
  const r = await one<{
    splunk_id: string; splunk_name: string; splunk_host: string; customer_id: string | null; customer: string | null;
    server_id: string; server_name: string; address: string | null; instance_id: string | null; os: string;
    connection_id: string; connection_name: string; connection_kind: string; settings: Record<string, string> | null;
    environment: string; enabled: boolean; last_status: Control["lastStatus"]; last_status_at: string | null;
  }>(
    `SELECT sp.id AS splunk_id, sp.name AS splunk_name, sp.host AS splunk_host, sp.customer_id, cu.name AS customer,
       s.id AS server_id, s.name AS server_name, s.address, s.aws_instance_id AS instance_id, s.os,
       k.id AS connection_id, k.name AS connection_name, k.kind::text AS connection_kind, k.settings,
       c.environment, c.enabled, c.last_status, c.last_status_at
     FROM splunk_controls c
     JOIN connections sp ON sp.id = c.splunk_connection_id AND sp.kind = 'splunk'
     JOIN servers s ON s.id = c.server_id AND s.deleted_at IS NULL
     JOIN connections k ON k.id = c.control_connection_id
     LEFT JOIN customers cu ON cu.id = sp.customer_id
     WHERE c.splunk_connection_id = $1`,
    [splunkId],
  );
  if (!r) return null;
  return {
    splunkId: r.splunk_id, splunkName: r.splunk_name, splunkHost: r.splunk_host ?? "", customerId: r.customer_id, customer: r.customer,
    serverId: r.server_id, serverName: r.server_name, address: r.address, instanceId: r.instance_id, os: r.os,
    connectionId: r.connection_id, connectionName: r.connection_name, connectionKind: r.connection_kind === "ssh" ? "ssh" : "aws_ssm",
    document: r.settings?.document ?? null, environment: r.environment, enabled: r.enabled,
    lastStatus: r.last_status, lastStatusAt: r.last_status_at,
  };
}

/** Is this server the machine OpsX runs on (its instance role identity ends with the instance id, or a loopback)? */
export async function isSelf(c: Pick<Control, "instanceId" | "address">): Promise<boolean> {
  if (c.address && /^(localhost|127\.\d+\.\d+\.\d+|::1)$/i.test(c.address.trim())) return true;
  if (!c.instanceId) return false;
  const r = await one<{ n: number }>("SELECT count(*)::int AS n FROM aws_accounts WHERE identity LIKE $1", [`%/${c.instanceId}`]);
  return (r?.n ?? 0) > 0;
}

export async function factsOf(c: Control): Promise<ControlFacts> {
  return { server: c.serverName, splunk: c.splunkName, environment: c.environment, customer: c.customer, self: await isSelf(c), cloud: isCloud(c.splunkHost) };
}

/** Runs one wrapper request through the control connection (one command per server at a time, like every command). */
export async function runWrapper(c: Control, argv: string[], timeoutMs: number, maxBytes = 256_000): Promise<ExecResult> {
  if (c.os !== "linux") throw new ExecError("failed", "Splunk control works on Linux servers only.");
  const k = await execConnection(c.connectionId);
  if (!k) throw new ExecError("failed", "The control connection is gone.");
  const line = commandLine(argv);
  const signal = new AbortController().signal;
  const opts = { timeoutMs, maxBytes, signal, comment: `OpsX Splunk control: ${argv[0]}` };
  return withSlot(`server:${c.serverId}`, 1, signal, async () => {
    if (k.kind === "ssh") {
      if (!c.address) throw new ExecError("failed", `${c.serverName} has no address for SSH.`);
      const pin = await pinOf(c.serverId, k.id);
      if (!pin) throw new ExecError("host_key_unknown", "No trusted host key for this server and control connection; run Check access in Automation › Access.");
      return sshExec({ host: c.address, port: k.port, username: k.username ?? "", privateKey: k.secret ?? "", pin }, line, opts);
    }
    if (!c.instanceId) throw new ExecError("failed", `${c.serverName} has no EC2 instance id for SSM.`);
    return ssmExec(k.settings as unknown as SsmSettings, c.instanceId, line, opts);
  });
}

/** Splunk's own answer over REST (read-only connector): health and version. */
export async function readRest(splunkId: string): Promise<RestStatus> {
  const t = await loadSplunkTarget(splunkId);
  if (!t) return { ok: false, health: null, version: null, startedAt: null, detail: "The Splunk connection is gone." };
  const [h, info] = await Promise.all([
    readHealth(t.target),
    requestJson(t.target, "/services/server/info?output_mode=json", { bearer: t.target.token ?? undefined, limits: { connectMs: 4000, readMs: 8000, retries: 0 } }),
  ]);
  const c = info.ok ? ((info.value as { entry?: Array<{ content?: Record<string, unknown> }> })?.entry?.[0]?.content ?? null) : null;
  const startup = typeof c?.startup_time === "number" ? new Date((c.startup_time as number) * 1000).toISOString() : null;
  return {
    ok: h.ok || info.ok,
    health: h.ok ? h.value.health : null,
    version: typeof c?.version === "string" ? c.version : null,
    startedAt: startup,
    detail: h.ok || info.ok ? "answers" : `${h.kind.replace("_", " ")}: ${h.detail}`,
  };
}

export async function readService(c: Control): Promise<{ status: ServiceStatus | null; error: string | null }> {
  try {
    const r = await runWrapper(c, requestFor("status"), 90_000, 16_000);
    const s = parseStatus(r.stdout);
    if (r.exitCode === 3) return { status: null, error: `The wrapper isn't set up on ${c.serverName}: ${parseStatus(r.stdout)?.detail ?? r.stdout.trim().slice(0, 200)}` };
    if (!s) return { status: null, error: `The control channel answered, but not as the OpsX wrapper (exit ${r.exitCode}): ${(r.stderr || r.stdout).trim().slice(0, 200)}` };
    return { status: s, error: null };
  } catch (e) {
    return { status: null, error: (e as Error).message };
  }
}

/** Service state + REST answer, both at once; stored as the last known status. */
export async function readLive(c: Control) {
  const [svc, rest] = await Promise.all([readService(c), readRest(c.splunkId)]);
  const at = new Date().toISOString();
  if (svc.status)
    await query("UPDATE splunk_controls SET last_status = $2, last_status_at = NOW() WHERE splunk_connection_id = $1", [
      c.splunkId,
      JSON.stringify({ ...svc.status, rest }),
    ]);
  return { service: svc.status, serviceError: svc.error, rest, readAt: at };
}

// ---- The operation, run by the operator process -------------------------------------------------------------------

export interface SplunkDeps {
  paused(): Promise<boolean>;
  status(s: "executing" | "verifying", patch?: { result?: Record<string, unknown> }): Promise<void>;
  step(name: string, detail?: string): Promise<void>;
  sleep(ms: number): Promise<void>;
  now(): number;
  // Seams for tests; the operator uses the real ones.
  service?(c: Control): Promise<{ status: ServiceStatus | null; error: string | null }>;
  rest?(splunkId: string): Promise<RestStatus>;
  wrapper?(c: Control, argv: string[], timeoutMs: number): Promise<ExecResult>;
  control?(splunkId: string): Promise<Control | null>;
  facts?(c: Control): Promise<ControlFacts>;
  saveStatus?(splunkId: string, status: Record<string, unknown>): Promise<void>;
}

const saveStatusDb = async (splunkId: string, status: Record<string, unknown>) => {
  await query("UPDATE splunk_controls SET last_status = $2, last_status_at = NOW() WHERE splunk_connection_id = $1", [splunkId, JSON.stringify(status)]);
};
export interface SplunkOpRow {
  id: string;
  number: number;
  action: string;
  input: Record<string, unknown>;
  state_hash: string;
  resource_id: string;
  result: Record<string, unknown>;
  started_at: string | Date | null;
}

const failed = (error: string, before: ServiceStatus | null = null): Outcome => ({ status: "failed", result: {}, error, before: before ? { ...before } : null, after: null });

/** A command error before anything ran on the server (it couldn't connect or was refused) vs one where it may have. */
const notSent = (e: unknown) =>
  e instanceof ExecError && (["host_key_unknown", "host_key_changed", "auth", "permission", "network", "cancelled"].includes(e.kind) || /^SSM SendCommand/.test(e.message));

export async function runSplunkOperation(op: SplunkOpRow, d: SplunkDeps): Promise<Outcome> {
  const a = SPLUNK_ACTION.get(op.action as SplunkActionId);
  if (!a) return failed(`Unknown action ${op.action}.`);
  const c = await (d.control ?? controlOf)(op.resource_id);
  if (!c) return failed("The Splunk control set-up was removed.");
  if (!c.enabled) return failed("Control of this Splunk instance was switched off by an admin.");
  const moved = targetMoved(op.input, c);
  if (moved) return failed(moved);
  const service = d.service ?? readService;
  const wrapper = d.wrapper ?? ((x: Control, argv: string[], t: number) => runWrapper(x, argv, t));
  const before = await service(c);
  if (!before.status) return failed(`Couldn't read the service before acting: ${before.error}`);
  if (serviceHash(before.status) !== op.state_hash) return failed("The service state changed after the preview. Nothing was done; preview it again.", before.status);
  const pre = preconditionOf(a, before.status, await (d.facts ?? factsOf)(c));
  if (pre) return failed(pre, before.status);
  if (await d.paused()) return { status: "queued", result: {}, error: null, before: { ...before.status }, after: null };
  await d.step("prechecked", `The service is ${before.status.state}, as previewed.`);

  await d.status("executing");
  const sentAt = d.now();
  let r: ExecResult;
  try {
    r = await wrapper(c, requestFor(a.verb), 7 * 60_000);
  } catch (e) {
    if (notSent(e)) return failed(`The request didn't reach ${c.serverName}: ${(e as Error).message}`, before.status);
    return {
      status: "unknown",
      result: {},
      error: `No clear answer from ${c.serverName}: ${(e as Error).message}. The ${a.verb} may have happened; check the service.`,
      before: { ...before.status },
      after: null,
    };
  }
  const answer = (r.stdout.match(/^detail=(.*)$/m)?.[1] ?? r.stderr ?? "").trim().slice(0, 300);
  if (r.exitCode !== 0)
    return failed(
      r.exitCode === 2
        ? `The wrapper refused the request: ${r.stderr.trim().slice(0, 200)}`
        : r.exitCode === 3
          ? `The wrapper isn't set up on ${c.serverName}: ${answer}`
          : `The ${a.verb} command failed on ${c.serverName} (exit ${r.exitCode}): ${answer}`,
      before.status,
    );
  await d.step("sent", `The wrapper ran "${a.verb}" on ${c.serverName}${answer ? ` (${answer})` : ""}. Reading the result back.`);
  const result = { sent_at: new Date(sentAt).toISOString(), wrapper: answer, server: c.serverName, before_pid: before.status.pid };
  await d.status("verifying", { result });
  return { ...(await verifySplunkOperation(op, d, result, sentAt, before.status)), before: { ...before.status } };
}

/** Also used to resume after an operator restart (then `before` is what was stored). */
export async function verifySplunkOperation(
  op: SplunkOpRow,
  d: SplunkDeps,
  result: Record<string, unknown>,
  sentAtMs: number,
  before: ServiceStatus | null = null,
): Promise<Outcome> {
  const a = SPLUNK_ACTION.get(op.action as SplunkActionId);
  const c = await (d.control ?? controlOf)(op.resource_id);
  if (!a || !c) return { status: "unknown", result, error: "The action or the Splunk control set-up is gone; check the service.", before: null, after: null };
  const service = d.service ?? readService;
  const rest = d.rest ?? readRest;
  const prev: ServiceStatus | null = before ?? (result.before_pid ? ({ state: "running", pid: String(result.before_pid) } as ServiceStatus) : null);
  let last: ServiceStatus | null = null;
  let lastRest: RestStatus | null = null;
  let note: string | undefined;
  while (d.now() - sentAtMs < a.timeoutMs) {
    const s = await service(c);
    last = s.status ?? last;
    lastRest = a.verb === "stop" ? null : await rest(c.splunkId);
    const v = verdictOf(a, prev, s.status, lastRest, sentAtMs);
    note = s.status ? v.note : `service state not readable: ${s.error}`;
    if (v.done && v.ok) {
      const after = { ...s.status, rest: lastRest };
      await (d.saveStatus ?? saveStatusDb)(c.splunkId, after);
      return { status: "succeeded", result: { ...result, note }, error: null, before: null, after };
    }
    await d.sleep(a.pollMs);
  }
  const t = timeoutOutcome(a, last, note, Math.round(a.timeoutMs / 60_000));
  return { status: t.status, result: { ...result, note }, error: t.error, before: null, after: last ? { ...last, rest: lastRest } : null };
}
