import { useMemo, useState, type ReactNode } from "react";
import { api, when } from "../../api";
import { useAuth } from "../../auth";
import { useLoad } from "../../ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EmptyNote, ErrorBlock, LoadingBlock } from "../page";
import { agoText, StatusBadge, StatusIcon, type Tone } from "../status";
import { Disclose, Panel, Tile, TileRow } from "../aws/kit";
import { fieldCls } from "./SplunkConfig";
import { bytes } from "./RecoveryExport";

// Environment-wide recovery (ADR-0026). Owner API: /api/recovery/environment, /policies, /signatures, /environment/manifest.
// What exists (every discovered resource, recognised or not), what is protected (real backups only), what isn't and why,
// and what to do next. Functional layout only: the visual design is done separately.

type Protection = "protected" | "at_risk" | "partial" | "failed" | "unprotected" | "not_backupable" | "excluded" | "reference";
export interface Resource {
  id: string; kind: string; name: string; serverId: string | null; serverName: string; customer: string | null; parent: string | null; recognized: boolean;
  recognizedBy: string | null; category: string | null; version: string | null; paths: { config: string[]; data: string[] }; bytes: number | null; target: string | null;
  method: { kind: string; consistency: string; safe: boolean }; protection: { state: Protection; why: string; lastBackupAt: string | null; policies: string[] };
  migration: { portable: boolean; needs: string[] }; limitations: string[]; dependsOn: string[];
}
interface Summary { resources: number; backupable: number; protected: number; atRisk: number; partial: number; failed: number; unprotected: number; notBackupable: number; excluded: number; unrecognised: number; bytes: number }
interface EnvServer { id: string; name: string; customer: string | null; ready: boolean; agentVersion: string | null; discoveredAt: string | null; discovery: string; discoveryError: string | null;
  changes: { added: string[]; removed: string[]; at: string; first?: boolean } | null; problems: string[]; summary: Summary }
export interface Environment {
  servers: EnvServer[]; notConnected: Array<{ id: string; name: string; customer: string | null }>; resources: Resource[];
  attention: Array<{ id: string; server: string; serverId: string | null; name: string; kind: string; state: Protection; why: string; action: string; target: string | null }>;
  summary: Summary;
  storage: { s3Bytes: number; measuredRepositories: number; unmeasuredRepositories: number; estimatedMonthlyCost: number; priceGbMonth: number; repositories: number; backups: number;
    problems: Array<{ repository: string; server: string; check: string | null; measure: string | null }> };
  policies: Array<{ id: string; name: string; level: string; state: string; approved: boolean }>;
}

export const PROTECTION: Record<Protection, [string, Tone]> = {
  protected: ["Protected", "ok"], at_risk: ["At risk", "warn"], partial: ["Partly protected", "warn"], failed: ["Last backup failed", "bad"],
  unprotected: ["Not protected", "bad"], not_backupable: ["Needs another method", "warn"], excluded: ["Left out (secret)", "unk"], reference: ["Described, not backed up", "unk"],
};

const Note = ({ tone = "info", children }: { tone?: Tone; children: ReactNode }) => (
  <p className="flex items-start gap-2 rounded-lg border px-3 py-2 text-sm"><StatusIcon tone={tone} className="mt-0.5" /> <span>{children}</span></p>
);

function useAct(reload: () => void) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const act = async (f: () => Promise<unknown>, done?: string | ((r: unknown) => string)) => {
    setBusy(true); setErr(null); setMsg(null);
    try {
      const r = await f();
      if (done) setMsg(typeof done === "function" ? done(r) : done);
      reload();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };
  return { busy, err, msg, act };
}

/** The headline: how much of the environment is protected. */
export function EnvironmentTiles({ env }: { env: Environment }) {
  const s = env.summary;
  const todo = s.failed + s.partial + s.unprotected + s.notBackupable + s.atRisk;
  return (
    <TileRow>
      <Tile label="Resources" value={s.resources} foot={`${env.servers.length} server(s) · ${s.unrecognised} not recognised`} />
      <Tile label="Protected" value={`${s.protected} / ${s.backupable}`} tone={s.backupable && s.protected === s.backupable ? "ok" : s.protected ? "warn" : "bad"} foot="complete, verified, under an active policy" />
      <Tile label="Need attention" value={todo} tone={todo ? "warn" : "ok"} foot={`${s.failed} failed · ${s.unprotected} not protected · ${s.partial} partial`} />
      <Tile label="In S3 (measured)" value={bytes(env.storage.s3Bytes)} foot={`estimated $${env.storage.estimatedMonthlyCost.toFixed(2)}/month at $${env.storage.priceGbMonth}/GB${env.storage.unmeasuredRepositories ? ` · ${env.storage.unmeasuredRepositories} not measured yet` : ""}`} />
    </TileRow>
  );
}

/** What needs attention, worst first, each with the reason and the next action. */
export function AttentionPanel({ env, reload, ready }: { env: Environment; reload: () => void; ready: boolean }) {
  const { busy, err, msg, act } = useAct(reload);
  const role = useAuth().me?.user.role;
  const engineer = role === "engineer" || role === "soc_lead" || role === "admin";
  if (!env.attention.length) return <Note tone="ok">Nothing needs attention: every resource that can be backed up is protected.</Note>;
  return (
    <Panel title={`Needs attention (${env.attention.length})`} note="Worst first. Each line says why and what to do.">
      <ErrorBlock error={err} what="the backup" />
      {msg && <Note>{msg}</Note>}
      <ul className="divide-y text-sm">
        {env.attention.slice(0, 60).map((a) => (
          <li key={a.id} className="flex flex-wrap items-start gap-2 py-2">
            <StatusBadge tone={PROTECTION[a.state][1]} label={PROTECTION[a.state][0]} />
            <span className="font-medium">{a.server} · {a.name}</span>
            <span className="w-full text-muted-foreground">{a.why} <span className="text-foreground">{a.action}</span></span>
            {a.target && a.serverId && engineer && ready && (
              <Button size="xs" variant="outline" disabled={busy} onClick={() => void act(() => api.post<{ note: string }>("/recovery/apps/backup", { serverId: a.serverId, target: a.target }), (r) => (r as { note: string }).note)}>Back up now</Button>
            )}
            {a.target === "opsx:self" && role === "admin" && ready && (
              <Button size="xs" variant="outline" disabled={busy} onClick={() => void act(() => api.post("/recovery/opsx/backup", {}), "OpsX's own backup started.")}>Back up OpsX now</Button>
            )}
          </li>
        ))}
      </ul>
    </Panel>
  );
}

const KINDS = ["application", "database", "index", "compose", "container", "volume", "program", "service", "directory", "settings", "image", "disk", "server", "secret", "opsx"];

/** Every resource, by server, filterable: what it is, where its data is, how it's backed up, protection, what a move needs. */
export function ResourcesPanel({ env, reload, ready }: { env: Environment; reload: () => void; ready: boolean }) {
  const [state, setState] = useState("");
  const [kind, setKind] = useState("");
  const [text, setText] = useState("");
  const { busy, err, msg, act } = useAct(reload);
  const role = useAuth().me?.user.role;
  const engineer = role === "engineer" || role === "soc_lead" || role === "admin";
  const shown = useMemo(() => env.resources.filter((r) => (!state || r.protection.state === state) && (!kind || r.kind === kind)
    && (!text || `${r.name} ${r.serverName} ${r.paths.data.join(" ")} ${r.paths.config.join(" ")}`.toLowerCase().includes(text.toLowerCase()))), [env, state, kind, text]);
  const byServer = [...new Set(shown.map((r) => r.serverName))];
  return (
    <Panel title="Everything discovered" note="Recognised or not, every resource is listed. Protection comes from real backups only.">
      <div className="flex flex-wrap gap-2 text-sm">
        <select className={fieldCls} value={state} onChange={(e) => setState(e.target.value)} aria-label="Protection">
          <option value="">Any protection</option>{Object.entries(PROTECTION).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}
        </select>
        <select className={fieldCls} value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Kind">
          <option value="">Any kind</option>{KINDS.map((k) => <option key={k} value={k}>{k}</option>)}
        </select>
        <Input className="h-8 w-64" placeholder="Search name or path" value={text} onChange={(e) => setText(e.target.value)} aria-label="Search" />
        <span className="self-center text-muted-foreground">{shown.length} of {env.resources.length}</span>
      </div>
      <ErrorBlock error={err} what="the backup" />
      {msg && <Note>{msg}</Note>}
      {byServer.map((name) => {
        const rs = shown.filter((r) => r.serverName === name);
        const srv = env.servers.find((s) => s.name === name);
        return (
          <Disclose key={name} title={`${name}${srv?.customer ? ` (${srv.customer})` : srv ? " (no customer)" : ""} · ${rs.length} resource(s)${srv ? ` · ${srv.summary.protected} protected` : ""}`}>
            {srv?.problems.map((p) => <Note key={p} tone="warn">{p}</Note>)}
            {srv?.changes && !srv.changes.first && (srv.changes.added.length || srv.changes.removed.length) ? (
              <Note>Since the discovery before: {srv.changes.added.length} new ({srv.changes.added.slice(0, 5).join(", ")}{srv.changes.added.length > 5 ? "…" : ""}), {srv.changes.removed.length} gone.</Note>) : null}
            <ul className="divide-y text-sm">
              {rs.map((r) => (
                <li key={r.id} className="py-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge tone={PROTECTION[r.protection.state][1]} label={PROTECTION[r.protection.state][0]} />
                    <span className="font-medium">{r.name}</span>
                    <span className="text-muted-foreground">{r.kind}{r.version ? ` · ${r.version}` : ""}{r.bytes != null ? ` · ${bytes(r.bytes)}` : ""}{r.recognized ? "" : " · not recognised"}</span>
                    {r.target && r.serverId && engineer && ready && !["reference", "excluded"].includes(r.protection.state) && (
                      <Button size="xs" variant="ghost" disabled={busy} onClick={() => void act(() => api.post<{ note: string }>("/recovery/apps/backup", { serverId: r.serverId, target: r.target }), (x) => (x as { note: string }).note)}>Back up now</Button>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground">{r.protection.why}</p>
                  <p className="text-xs text-muted-foreground">
                    {r.paths.data.length ? `Data: ${r.paths.data.slice(0, 3).join(", ")}. ` : ""}{r.paths.config.length ? `Settings: ${r.paths.config.slice(0, 3).join(", ")}. ` : ""}
                    {r.method.consistency ? `Method: ${r.method.kind} (${r.method.consistency}). ` : ""}{r.migration.needs.length ? `A move needs: ${r.migration.needs.slice(0, 3).join("; ")}.` : ""}
                  </p>
                  {r.limitations.length > 0 && <p className="text-xs text-status-warn">{r.limitations.slice(0, 3).join(" ")}</p>}
                </li>
              ))}
            </ul>
          </Disclose>
        );
      })}
      {env.notConnected.length > 0 && (
        <Note tone="warn">{env.notConnected.length} registered server(s) have no recovery agent, so nothing on them is discovered or protected: {env.notConnected.slice(0, 8).map((s) => s.name).join(", ")}{env.notConnected.length > 8 ? "…" : ""}. Run OpsX's connection command on them.</Note>
      )}
    </Panel>
  );
}

// ---- Policies with a scope ------------------------------------------------------------------------------------------

interface PolicyView {
  id: string; name: string; scope: { level: string; serverIds?: string[]; customerId?: string; targets?: Array<{ serverId: string; key: string }>; includeFolders?: boolean };
  backupType: string; schedule: { kind: string; everyHours?: number; times?: string[]; weekdays?: number[]; monthDays?: number[]; tz: string }; keepLast: number; retries: number;
  state: string; approvedBy: string | null; createdBy: string | null; nextRunAt: string | null; lastRunAt: string | null; lastState: string | null;
  covers: Array<{ server: string; key: string; name: string }>; skipped: Array<{ serverName: string; key: string | null; why: string }>;
}
const LEVEL: Record<string, string> = { target: "Chosen targets", server: "One server", servers: "Chosen servers", customer: "A customer", unassigned: "Servers without a customer", environment: "The whole environment", opsx: "OpsX itself" };
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const scheduleText = (s: PolicyView["schedule"]) =>
  s.kind === "interval" ? `every ${s.everyHours} h` : `${s.kind === "daily" ? "daily" : s.kind === "weekly" ? (s.weekdays ?? []).map((d) => DAYS[d - 1]).join(", ") : `days ${(s.monthDays ?? []).join(", ")} of the month`} at ${(s.times ?? []).join(", ")} (${s.tz})`;

export function PoliciesPanel({ env }: { env: Environment | null }) {
  const me = useAuth().me?.user;
  const d = useLoad(() => api.get<PolicyView[]>("/recovery/policies"), []);
  const customers = useLoad(() => api.get<Array<{ id: string; name: string }>>("/customers").catch(() => []), []);
  const { busy, err, msg, act } = useAct(d.reload);
  const [pw, setPw] = useState("");
  const decider = me?.role === "soc_lead" || me?.role === "admin";
  return (
    <Panel title="Backup policies" note="A policy covers a scope (a target, servers, a customer, servers without a customer, the whole environment or OpsX itself). Each run takes what the newest discovery found in that scope, so new servers and applications are protected under the approval already given. Secrets or downtime always wait for their own approval.">
      <ErrorBlock error={d.error} what="the policies" />
      <ErrorBlock error={err} what="the change" />
      {msg && <Note>{msg}</Note>}
      {decider && <Input className="h-8 w-56" type="password" placeholder="Your password (to approve)" value={pw} onChange={(e) => setPw(e.target.value)} aria-label="Password" />}
      <ul className="divide-y text-sm">
        {(d.data ?? []).map((p) => (
          <li key={p.id} className="space-y-1 py-2">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge tone={!p.approvedBy ? "info" : p.state === "active" ? "ok" : "unk"} label={!p.approvedBy ? "Waiting for approval" : p.state === "active" ? "Active" : "Paused"} />
              <span className="font-medium">{p.name}</span>
              <span className="text-muted-foreground">{LEVEL[p.scope.level] ?? p.scope.level} · {p.backupType} · {scheduleText(p.schedule)} · keep {p.keepLast} usable · retry {p.retries}×{p.nextRunAt ? ` · next ${when(p.nextRunAt)}` : ""}{p.lastRunAt ? ` · last ${agoText(p.lastRunAt)}${p.lastState ? ` (${p.lastState})` : ""}` : ""}</span>
            </div>
            <p className="text-xs text-muted-foreground">Covers now: {p.scope.level === "opsx" ? "OpsX's database, settings and master key (escrowed)" : p.covers.length ? `${p.covers.length} target(s) — ${p.covers.slice(0, 6).map((c) => `${c.server}: ${c.name}`).join("; ")}${p.covers.length > 6 ? "…" : ""}` : "nothing yet"}</p>
            {p.skipped.length > 0 && <p className="text-xs text-status-warn">Not covered: {p.skipped.slice(0, 5).map((s) => `${s.serverName}${s.key ? ` ${s.key}` : ""} (${s.why})`).join("; ")}</p>}
            <div className="flex flex-wrap gap-1">
              {!p.approvedBy && decider && p.createdBy !== me?.name && <Button size="xs" disabled={busy || !pw} onClick={() => void act(() => api.post(`/recovery/policies/${p.id}/approve`, { password: pw }), "Approved.")}>Approve</Button>}
              {p.approvedBy && <Button size="xs" variant="outline" disabled={busy} onClick={() => void act(() => api.post<{ queued: number; waiting: number }>(`/recovery/policies/${p.id}/run`), (r) => `Queued ${(r as { queued: number }).queued}, waiting for approval ${(r as { waiting: number }).waiting}.`)}>Run now</Button>}
              {p.approvedBy && decider && <Button size="xs" variant="ghost" disabled={busy} onClick={() => void act(() => api.post(`/recovery/policies/${p.id}/state`, { state: p.state === "active" ? "paused" : "active" }))}>{p.state === "active" ? "Pause" : "Resume"}</Button>}
              {me?.role === "admin" && <Button size="xs" variant="ghost" disabled={busy} onClick={() => void act(() => api.del(`/recovery/policies/${p.id}`), "Removed (its backups stay).")}>Remove</Button>}
            </div>
          </li>
        ))}
      </ul>
      {d.data && !d.data.length && <p className="text-sm text-muted-foreground">No backup policy yet. A policy on the whole environment protects everything discovered, now and later.</p>}
      {decider && <NewPolicy env={env} customers={customers.data ?? []} onDone={d.reload} />}
    </Panel>
  );
}

function NewPolicy({ env, customers, onDone }: { env: Environment | null; customers: Array<{ id: string; name: string }>; onDone: () => void }) {
  const [f, setF] = useState({ name: "", level: "environment", serverIds: [] as string[], customerId: "", backupType: "complete", kind: "daily", everyHours: 24, times: "02:00",
    weekdays: [1] as number[], monthDays: "1", tz: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC", keepLast: 7, retries: 2, includeFolders: false });
  const { busy, err, msg, act } = useAct(onDone);
  const set = (p: Partial<typeof f>) => setF({ ...f, ...p });
  const body = () => ({
    name: f.name, backupType: f.backupType, keepLast: f.keepLast, retries: f.retries,
    scope: { level: f.level, ...(f.level === "server" || f.level === "servers" ? { serverIds: f.serverIds } : {}), ...(f.level === "customer" ? { customerId: f.customerId } : {}), includeFolders: f.includeFolders },
    schedule: f.kind === "interval" ? { kind: "interval", everyHours: f.everyHours, tz: f.tz }
      : { kind: f.kind, times: f.times.split(",").map((t) => t.trim()).filter(Boolean), tz: f.tz, ...(f.kind === "weekly" ? { weekdays: f.weekdays } : {}), ...(f.kind === "monthly" ? { monthDays: f.monthDays.split(",").map(Number) } : {}) },
  });
  return (
    <Disclose title="New policy">
      <div className="grid gap-2 p-1 text-sm sm:grid-cols-2">
        <label className="flex flex-col gap-1">Name<Input className="h-8" value={f.name} onChange={(e) => set({ name: e.target.value })} placeholder="Nightly — whole environment" /></label>
        <label className="flex flex-col gap-1">Scope
          <select className={fieldCls} value={f.level} onChange={(e) => set({ level: e.target.value })}>{Object.entries(LEVEL).filter(([k]) => k !== "target").map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        </label>
        {(f.level === "server" || f.level === "servers") && (
          <label className="flex flex-col gap-1 sm:col-span-2">Servers
            <select multiple={f.level === "servers"} className={fieldCls} value={f.level === "servers" ? f.serverIds : f.serverIds[0] ?? ""}
              onChange={(e) => set({ serverIds: [...e.target.selectedOptions].map((o) => o.value) })}>
              {f.level === "server" && <option value="">Choose…</option>}
              {(env?.servers ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}{s.customer ? ` (${s.customer})` : ""}</option>)}
            </select>
          </label>
        )}
        {f.level === "customer" && (
          <label className="flex flex-col gap-1">Customer
            <select className={fieldCls} value={f.customerId} onChange={(e) => set({ customerId: e.target.value })}><option value="">Choose…</option>{customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
          </label>
        )}
        <label className="flex flex-col gap-1">What
          <select className={fieldCls} value={f.backupType} onChange={(e) => set({ backupType: e.target.value })}>
            <option value="complete">Complete (configuration and data)</option><option value="config">Configuration only</option><option value="data">Data only</option>
          </select>
        </label>
        <label className="flex flex-col gap-1">When
          <select className={fieldCls} value={f.kind} onChange={(e) => set({ kind: e.target.value })}><option value="daily">Daily</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option><option value="interval">Every few hours</option></select>
        </label>
        {f.kind === "interval" ? (
          <label className="flex flex-col gap-1">Every (hours)<Input className="h-8" type="number" min={1} max={720} value={f.everyHours} onChange={(e) => set({ everyHours: Number(e.target.value) })} /></label>
        ) : (
          <label className="flex flex-col gap-1">At (HH:MM, comma-separated)<Input className="h-8" value={f.times} onChange={(e) => set({ times: e.target.value })} /></label>
        )}
        {f.kind === "weekly" && (
          <fieldset className="flex flex-wrap gap-2"><legend className="w-full">Days</legend>
            {DAYS.map((d, i) => <label key={d} className="flex items-center gap-1"><input type="checkbox" checked={f.weekdays.includes(i + 1)} onChange={(e) => set({ weekdays: e.target.checked ? [...f.weekdays, i + 1] : f.weekdays.filter((x) => x !== i + 1) })} />{d}</label>)}
          </fieldset>
        )}
        {f.kind === "monthly" && <label className="flex flex-col gap-1">Days of the month<Input className="h-8" value={f.monthDays} onChange={(e) => set({ monthDays: e.target.value })} /></label>}
        <label className="flex flex-col gap-1">Time zone<Input className="h-8" value={f.tz} onChange={(e) => set({ tz: e.target.value })} /></label>
        <label className="flex flex-col gap-1">Keep (usable backups per target)<Input className="h-8" type="number" min={1} max={365} value={f.keepLast} onChange={(e) => set({ keepLast: Number(e.target.value) })} /></label>
        <label className="flex flex-col gap-1">Retries after a failure<Input className="h-8" type="number" min={0} max={5} value={f.retries} onChange={(e) => set({ retries: Number(e.target.value) })} /></label>
        {f.level !== "opsx" && <label className="flex items-center gap-2 sm:col-span-2"><input type="checkbox" checked={f.includeFolders} onChange={(e) => set({ includeFolders: e.target.checked })} />Also discovered folders (application folders, custom services' folders, scripts) as file backups</label>}
      </div>
      <ErrorBlock error={err} what="the policy" />
      {msg && <Note>{msg}</Note>}
      <Button size="sm" disabled={busy || f.name.trim().length < 2} onClick={() => void act(() => api.post<{ note: string }>("/recovery/policies", body()), (r) => (r as { note: string }).note)}>Create policy</Button>
    </Disclose>
  );
}

// ---- Signatures -------------------------------------------------------------------------------------------------------

interface Sig { id: string; name: string; match: { exe?: string; image?: string; unit?: string }; category: string; method: string; notes: string; builtin: boolean }

export function SignaturesPanel() {
  const admin = useAuth().me?.user.role === "admin";
  const d = useLoad(() => api.get<Sig[]>("/recovery/signatures"), []);
  const { busy, err, msg, act } = useAct(d.reload);
  const [f, setF] = useState({ name: "", exe: "", image: "", unit: "", category: "application", method: "files", dataPaths: "", notes: "" });
  return (
    <Panel title="How OpsX recognises programs" note="Built-in signatures plus yours. A program no signature matches is still listed, as not recognised. Add one so OpsX knows its data and a safe method, without a code change.">
      <ErrorBlock error={d.error} what="the signatures" />
      <ErrorBlock error={err} what="the change" />
      {msg && <Note>{msg}</Note>}
      <ul className="divide-y text-sm">
        {(d.data ?? []).map((s) => (
          <li key={s.id} className="flex flex-wrap items-center gap-2 py-1">
            <span className="font-medium">{s.name}</span>
            <span className="text-muted-foreground">{s.category} · {s.method === "files" ? "live copy is safe" : s.method === "maintenance" ? "consistent only stopped" : "keeps nothing"} · {Object.entries(s.match).filter(([, v]) => v).map(([k, v]) => `${k} ~ ${v}`).join(", ")}{s.builtin ? " · built in" : ""}</span>
            {admin && !s.builtin && <Button size="xs" variant="ghost" disabled={busy} onClick={() => void act(() => api.del(`/recovery/signatures/${s.id}`))}>Remove</Button>}
          </li>
        ))}
      </ul>
      {admin && (
        <Disclose title="Add a signature">
          <div className="grid gap-2 p-1 text-sm sm:grid-cols-2">
            <label className="flex flex-col gap-1">Name<Input className="h-8" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
            <label className="flex flex-col gap-1">Program path pattern (regex)<Input className="h-8" value={f.exe} onChange={(e) => setF({ ...f, exe: e.target.value })} placeholder="/acmed$" /></label>
            <label className="flex flex-col gap-1">Container image pattern<Input className="h-8" value={f.image} onChange={(e) => setF({ ...f, image: e.target.value })} /></label>
            <label className="flex flex-col gap-1">systemd unit pattern<Input className="h-8" value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value })} /></label>
            <label className="flex flex-col gap-1">Category<select className={fieldCls} value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>{["database", "application", "web", "queue", "search", "cache", "monitoring", "security", "other"].map((c) => <option key={c}>{c}</option>)}</select></label>
            <label className="flex flex-col gap-1">Backup method<select className={fieldCls} value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })}><option value="files">Files: a live copy is safe</option><option value="maintenance">Maintenance: only with it stopped</option><option value="none">None: keeps nothing</option></select></label>
            <label className="flex flex-col gap-1 sm:col-span-2">Data folders (comma-separated)<Input className="h-8" value={f.dataPaths} onChange={(e) => setF({ ...f, dataPaths: e.target.value })} /></label>
            <label className="flex flex-col gap-1 sm:col-span-2">Notes<Input className="h-8" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></label>
          </div>
          <Button size="sm" disabled={busy || f.name.trim().length < 2} onClick={() => void act(() => api.post("/recovery/signatures", {
            name: f.name, match: { exe: f.exe, image: f.image, unit: f.unit }, category: f.category, method: f.method, dataPaths: f.dataPaths.split(",").map((x) => x.trim()).filter(Boolean), notes: f.notes }), "Added: discovery results use it at once.")}>Add</Button>
        </Disclose>
      )}
    </Panel>
  );
}

// ---- Migration preparation --------------------------------------------------------------------------------------------

export function ManifestPanel() {
  const role = useAuth().me?.user.role;
  const decider = role === "soc_lead" || role === "admin";
  const d = useLoad(() => api.get<Array<{ id: string; scope: { level: string }; summary: { servers: number; resources: number; protected: number; notReady: number }; stored_snapshot: string | null; stored_error: string | null; created_at: string; created_by: string | null }>>("/recovery/environment/manifests"), []);
  const { busy, err, msg, act } = useAct(d.reload);
  const [destination, setDestination] = useState("azure");
  return (
    <Panel title="Prepare a move (environment manifest)" note="One document for moving the environment to another provider: every server and resource, versions, dependencies, disks, network and cloud settings as reference, the backups that hold each part (by snapshot, nothing copied again), destination requirements, what isn't included and restore steps. OpsX prepares; engineers move and restore.">
      <ErrorBlock error={d.error} what="the manifests" />
      <ErrorBlock error={err} what="the manifest" />
      {msg && <Note>{msg}</Note>}
      {decider && (
        <div className="flex flex-wrap items-end gap-2 text-sm">
          <label className="flex flex-col gap-1">Destination
            <select className={fieldCls} value={destination} onChange={(e) => setDestination(e.target.value)}>
              <option value="aws">Another AWS account</option><option value="azure">Azure</option><option value="gcp">Google Cloud</option><option value="on-premises">On-premises</option><option value="other">Other</option>
            </select>
          </label>
          <Button size="sm" disabled={busy} onClick={() => void act(() => api.post<{ totals: { servers: number; resources: number; notReady: number } }>("/recovery/environment/manifest", { scope: { level: "environment" }, destination }),
            (r) => `Manifest made: ${(r as { totals: { servers: number } }).totals.servers} server(s); see below.`)}>Make manifest for the whole environment</Button>
        </div>
      )}
      <ul className="divide-y text-sm">
        {(d.data ?? []).map((m) => (
          <li key={m.id} className="flex flex-wrap items-center gap-2 py-2">
            <span className="font-medium">{when(m.created_at)}</span>
            <span className="text-muted-foreground">{m.scope.level} · {m.summary.servers} server(s), {m.summary.resources} resource(s), {m.summary.protected} protected, {m.summary.notReady} not ready · {m.stored_snapshot ? `stored in S3 (snapshot ${m.stored_snapshot.slice(0, 8)})` : `in OpsX only${m.stored_error ? `: ${m.stored_error}` : ""}`}</span>
            {decider && <><a className="underline" href={`/api/recovery/environment/manifests/${m.id}/md`}>Markdown</a><a className="underline" href={`/api/recovery/environment/manifests/${m.id}/json`}>JSON</a></>}
          </li>
        ))}
      </ul>
      {d.data && !d.data.length && <p className="text-sm text-muted-foreground">No manifest yet.</p>}
    </Panel>
  );
}

/** Loads the environment once for the page. */
export function useEnvironment() {
  return useLoad(() => api.get<Environment>("/recovery/environment"), []);
}

export function DiscoverAllButton({ onDone }: { onDone: () => void }) {
  const { busy, err, msg, act } = useAct(onDone);
  return (
    <span className="inline-flex items-center gap-2">
      <Button size="sm" variant="outline" disabled={busy} onClick={() => void act(() => api.post<{ started: number }>("/recovery/environment/discover"), (r) => `Discovering ${(r as { started: number }).started} server(s), one after another (a few minutes each).`)}>Discover everything now</Button>
      {msg && <span className="text-sm text-muted-foreground">{msg}</span>}
      <ErrorBlock error={err} what="the discovery" />
    </span>
  );
}

export function EnvironmentEmpty() {
  return <EmptyNote title="Nothing discovered yet">Connect servers with OpsX's connection command; each one is discovered on its own within a day, or now with "Discover everything now".</EmptyNote>;
}
export { LoadingBlock };
