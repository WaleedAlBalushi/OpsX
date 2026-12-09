import { Fragment, useMemo, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { ChevronDown, ChevronRight } from "lucide-react";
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

// Recovery & Portability (ADR-0026), the six sections' building blocks. Owner API: /api/recovery/environment, /policies,
// /signatures, /environment/manifest. One shared scope (the environment selector) filters every section. Lists are grouped
// and closed by default; technical detail opens on demand. Functional layout only: the visual design is done separately.

type Protection = "protected" | "at_risk" | "partial" | "failed" | "unprotected" | "not_backupable" | "excluded" | "reference";
export interface Resource {
  id: string; kind: string; name: string; serverId: string | null; serverName: string; customer: string | null; parent: string | null; recognized: boolean;
  recognizedBy: string | null; category: string | null; version: string | null; paths: { config: string[]; data: string[] }; bytes: number | null; target: string | null;
  method: { kind: string; consistency: string; safe: boolean }; protection: { state: Protection; why: string; lastBackupAt: string | null; policies: string[] };
  migration: { portable: boolean; needs: string[] }; limitations: string[]; dependsOn: string[];
}
interface Summary { resources: number; backupable: number; protected: number; atRisk: number; partial: number; failed: number; unprotected: number; notBackupable: number; excluded: number; unrecognised: number; bytes: number }
export interface EnvServer { id: string; name: string; customer: string | null; environment: string | null; ready: boolean; agentVersion: string | null; discoveredAt: string | null; discovery: string;
  discoveryError: string | null; changes: { added: string[]; removed: string[]; at: string; first?: boolean } | null; problems: string[]; summary: Summary }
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
const NEEDS: Protection[] = ["failed", "partial", "not_backupable", "unprotected", "at_risk"];
const SEVERITY: Record<string, number> = { failed: 0, partial: 1, not_backupable: 2, unprotected: 3, at_risk: 4 };

export const Note = ({ tone = "info", children }: { tone?: Tone; children: ReactNode }) => (
  <p className="flex items-start gap-2 rounded-lg border px-3 py-2 text-sm"><StatusIcon tone={tone} className="mt-0.5" /> <span>{children}</span></p>
);

export function useAct(reload: () => void) {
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

// ---- The shared environment selector ----------------------------------------------------------------------------------

/** What the page looks at: everything, one customer, servers without a customer, or one environment label (lab, production…). */
export type Scope = { kind: "all" } | { kind: "customer"; name: string } | { kind: "unassigned" } | { kind: "env"; name: string };
export const parseScope = (v: string | null): Scope =>
  !v || v === "all" ? { kind: "all" } : v === "unassigned" ? { kind: "unassigned" } : v.startsWith("customer:") ? { kind: "customer", name: v.slice(9) } : v.startsWith("env:") ? { kind: "env", name: v.slice(4) } : { kind: "all" };
const scopeValue = (s: Scope) => (s.kind === "all" ? "all" : s.kind === "unassigned" ? "unassigned" : `${s.kind}:${s.name}`);
export const scopeLabel = (s: Scope) => (s.kind === "all" ? "the whole environment" : s.kind === "unassigned" ? "servers without a customer" : s.kind === "customer" ? `customer ${s.name}` : `${s.name} servers`);

/** The servers in scope (null = all of them, OpsX itself included). */
export function serversIn(env: Environment | null, s: Scope): Set<string> | null {
  if (s.kind === "all" || !env) return null;
  return new Set(env.servers.filter((x) => (s.kind === "unassigned" ? !x.customer : s.kind === "customer" ? x.customer === s.name : (x.environment ?? "") === s.name)).map((x) => x.id));
}
export const inScope = (ids: Set<string> | null, serverId: string | null) => (ids ? !!serverId && ids.has(serverId) : true);

/** The selector, kept in the address (?scope=), so every section and a shared link show the same thing. */
export function useScope(): [Scope, (s: Scope) => void] {
  const [params, setParams] = useSearchParams();
  const scope = parseScope(params.get("scope"));
  return [scope, (s) => { const p = new URLSearchParams(params); if (s.kind === "all") p.delete("scope"); else p.set("scope", scopeValue(s)); setParams(p, { replace: true }); }];
}

export function ScopeSelect({ env, scope, onChange }: { env: Environment | null; scope: Scope; onChange: (s: Scope) => void }) {
  const customers = [...new Set((env?.servers ?? []).map((s) => s.customer).filter((c): c is string => !!c))].sort();
  const envs = [...new Set((env?.servers ?? []).map((s) => s.environment).filter((c): c is string => !!c))].sort();
  return (
    <label className="flex items-center gap-2 text-sm">
      <span className="text-muted-foreground">Environment</span>
      <select className={fieldCls} value={scopeValue(scope)} onChange={(e) => onChange(parseScope(e.target.value))} aria-label="Environment">
        <option value="all">Whole environment</option>
        {customers.length > 0 && <optgroup label="Customers">{customers.map((c) => <option key={c} value={`customer:${c}`}>{c}</option>)}</optgroup>}
        <option value="unassigned">No customer (internal, shared)</option>
        {envs.length > 0 && <optgroup label="Environments">{envs.map((e) => <option key={e} value={`env:${e}`}>{e}</option>)}</optgroup>}
      </select>
    </label>
  );
}

/** The headline numbers for a set of resources (the same rules as the server's summary). */
export function summarise(rs: Resource[]): Summary {
  const count = (s: Protection) => rs.filter((r) => r.protection.state === s).length;
  return {
    resources: rs.length, backupable: rs.filter((r) => !["reference", "excluded"].includes(r.protection.state)).length, protected: count("protected"), atRisk: count("at_risk"),
    partial: count("partial"), failed: count("failed"), unprotected: count("unprotected"), notBackupable: count("not_backupable"), excluded: count("excluded"),
    unrecognised: rs.filter((r) => !r.recognized).length,
    bytes: rs.filter((r) => ["application", "database", "volume", "directory"].includes(r.kind) && !!r.parent?.includes("|server|")).reduce((m, r) => m + (r.bytes ?? 0), 0),
  };
}

// ---- Overview -------------------------------------------------------------------------------------------------------

export function ProtectionTiles({ s, env, servers, attention }: { s: Summary; env: Environment; servers: number; attention: Attention[] }) {
  // The same list as Priority actions and Resources › Needs attention (parts inside an application count with it).
  const n = (st: Protection) => attention.filter((a) => a.state === st).length;
  return (
    <TileRow>
      <Tile label="Protected" value={`${s.protected} / ${s.backupable}`} tone={s.backupable && s.protected === s.backupable ? "ok" : s.protected ? "warn" : "bad"} foot="complete, verified, under an active policy" />
      <Tile label="Need attention" value={attention.length} tone={attention.length ? "warn" : "ok"} foot={`${n("failed")} failed · ${n("unprotected")} not protected · ${n("partial")} partial · ${n("at_risk")} at risk`} />
      <Tile label="Discovered" value={s.resources} foot={`${servers} server(s) · ${bytes(s.bytes)} of data · ${s.unrecognised} not recognised`} />
      <Tile label="In S3 (measured)" value={bytes(env.storage.s3Bytes)} foot={`estimated $${env.storage.estimatedMonthlyCost.toFixed(2)}/month · all environments`} />
    </TileRow>
  );
}

/** Is the set-up complete? Storage, keys, a policy, OpsX itself, discovery, agents. Each line says where to fix it. */
export function ReadinessChecklist({ env, ready, hasBreakGlass, go }: { env: Environment; ready: { storage: boolean; key: boolean }; hasBreakGlass: boolean; go: (tab: string) => void }) {
  const opsx = env.resources.find((r) => r.kind === "opsx");
  const oldAgents = env.servers.filter((s) => s.problems.some((p) => p.startsWith("Agent "))).length;
  const stale = env.servers.filter((s) => !s.discoveredAt || Date.now() - Date.parse(s.discoveredAt) > 2 * 864e5).length;
  const items: Array<[boolean, string, string, string]> = [
    [ready.storage, "Backup storage connected and tested", "Connect the S3 bucket (the connection command), then test it.", "settings"],
    [ready.key, "A primary recovery key", "Generate one in the browser; keep two copies apart.", "settings"],
    [hasBreakGlass, "A break-glass recovery key, held by someone else", "Without it, losing the primary key leaves backups readable only through OpsX.", "settings"],
    [env.policies.some((p) => p.approved && p.state === "active"), "An approved, active backup policy", "A policy on the whole environment covers everything discovered, now and later.", "policies"],
    [opsx?.protection.state === "protected", "OpsX itself protected", opsx?.protection.why ?? "Add a policy with scope \"OpsX itself\".", "policies"],
    [env.notConnected.length === 0 && stale === 0, "Every server connected and discovered in the last 2 days", `${env.notConnected.length} without an agent, ${stale} not discovered recently.`, "settings"],
    [oldAgents === 0, "Every agent up to date (0.5.0)", `${oldAgents} server(s) need the connection command once more.`, "settings"],
  ];
  return (
    <Panel title="Set-up" note="What has to be in place before anything counts as protected.">
      <ul className="grid gap-1 text-sm sm:grid-cols-2">
        {items.map(([ok, label, fix, tab]) => (
          <li key={label} className="flex items-start gap-2">
            <StatusIcon tone={ok ? "ok" : "warn"} className="mt-0.5" />
            <span className="min-w-0"><span className={ok ? "" : "font-medium"}>{label}</span>
              {!ok && <><span className="block text-xs text-muted-foreground">{fix}</span><button type="button" className="text-xs underline" onClick={() => go(tab)}>Go to {tab}</button></>}
            </span>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

/** One line per server: how much of it is protected and what's wrong. Opens the server's resources. */
export function InfrastructureOverview({ env, servers, go }: { env: Environment; servers: EnvServer[]; go: (tab: string, extra?: Record<string, string>) => void }) {
  return (
    <Panel title="Infrastructure" note="Each server in this environment. Open one to see its resources grouped.">
      {!servers.length && <p className="text-sm text-muted-foreground">No server in this environment has been discovered yet.</p>}
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-muted-foreground"><tr><th className="py-1 pr-3 font-normal">Server</th><th className="pr-3 font-normal">Customer · environment</th>
            <th className="pr-3 font-normal">Protected</th><th className="pr-3 font-normal">Attention</th><th className="pr-3 font-normal">Discovered</th><th className="font-normal">Notes</th></tr></thead>
          <tbody className="divide-y">
            {servers.map((s) => {
              const todo = s.summary.failed + s.summary.partial + s.summary.unprotected + s.summary.notBackupable + s.summary.atRisk;
              return (
                <tr key={s.id}>
                  <td className="py-2 pr-3"><button type="button" className="font-medium underline-offset-2 hover:underline" onClick={() => go("resources", { group: "server", open: s.name })}>{s.name}</button></td>
                  <td className="pr-3 text-muted-foreground">{s.customer ?? "no customer"}{s.environment ? ` · ${s.environment}` : ""}</td>
                  <td className="pr-3 tabular-nums">{s.summary.protected} / {s.summary.backupable}</td>
                  <td className="pr-3">{todo ? <StatusBadge tone="warn" label={String(todo)} /> : <StatusBadge tone="ok" label="0" />}</td>
                  <td className="pr-3 text-muted-foreground">{s.discoveredAt ? agoText(s.discoveredAt) : "never"}</td>
                  <td className="text-xs text-status-warn">{s.problems[0] ?? ""}{s.problems.length > 1 ? ` (+${s.problems.length - 1})` : ""}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {env.notConnected.length > 0 && <p className="mt-2 text-xs text-status-warn">{env.notConnected.length} registered server(s) have no recovery agent, so nothing on them is discovered: {env.notConnected.slice(0, 6).map((s) => s.name).join(", ")}{env.notConnected.length > 6 ? "…" : ""}.</p>}
    </Panel>
  );
}

type Attention = Environment["attention"][number];

/** The few things to do first; the rest is one click away (Resources › needs attention). */
export function PriorityActions({ items, reload, ready, limit = 6, onShowAll }: { items: Attention[]; reload: () => void; ready: boolean; limit?: number; onShowAll: () => void }) {
  const { busy, err, msg, act } = useAct(reload);
  const role = useAuth().me?.user.role;
  const engineer = role === "engineer" || role === "soc_lead" || role === "admin";
  // Grouped by what is wrong: one line per reason, with how many resources share it.
  const groups = useMemo(() => {
    const m = new Map<string, Attention[]>();
    for (const a of [...items].sort((x, y) => SEVERITY[x.state]! - SEVERITY[y.state]!)) m.set(a.state, [...(m.get(a.state) ?? []), a]);
    return [...m.entries()];
  }, [items]);
  if (!items.length) return <Note tone="ok">Nothing needs attention here: every resource that can be backed up is protected.</Note>;
  return (
    <Panel title="Priority actions" note="Worst first. Each line says why and what to do." action={<Button size="sm" variant="outline" onClick={onShowAll}>All {items.length} in Resources</Button>}>
      <ErrorBlock error={err} what="the backup" />
      {msg && <Note>{msg}</Note>}
      <div className="mb-3 flex flex-wrap gap-2 text-xs">
        {groups.map(([state, list]) => <StatusBadge key={state} tone={PROTECTION[state as Protection][1]} label={`${PROTECTION[state as Protection][0]}: ${list.length}`} />)}
      </div>
      <ul className="divide-y text-sm">
        {[...items].sort((x, y) => SEVERITY[x.state]! - SEVERITY[y.state]!).slice(0, limit).map((a) => (
          <li key={a.id} className="flex flex-wrap items-start gap-2 py-2">
            <StatusBadge tone={PROTECTION[a.state][1]} label={PROTECTION[a.state][0]} />
            <span className="font-medium">{a.server} · {a.name}</span>
            <span className="w-full text-muted-foreground">{a.action}</span>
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

// ---- Resources: grouped, closed by default, details on demand ---------------------------------------------------------

const KIND_WORD: Record<string, string> = {
  application: "Applications", database: "Databases", index: "Splunk indexes", compose: "Compose projects", container: "Containers", volume: "Volumes", program: "Programs",
  service: "Custom services", directory: "Folders", settings: "System settings", image: "Images", disk: "Disks", server: "Servers", secret: "Secrets", opsx: "OpsX itself",
};
type GroupBy = "server" | "type" | "protection" | "customer";
type Show = "attention" | "backupable" | "all";

function groupKey(r: Resource, by: GroupBy, env: Environment): string {
  if (by === "server") return r.serverName;
  if (by === "type") return KIND_WORD[r.kind] ?? r.kind;
  if (by === "protection") return PROTECTION[r.protection.state][0];
  const s = env.servers.find((x) => x.id === r.serverId);
  return r.kind === "opsx" ? "OpsX" : `${s?.customer ?? "No customer"}${s?.environment ? ` · ${s.environment}` : ""}`;
}

export function ResourcesSection({ env, ids, reload, ready }: { env: Environment; ids: Set<string> | null; reload: () => void; ready: boolean }) {
  const [params, setParams] = useSearchParams();
  const by = (["server", "type", "protection", "customer"].includes(params.get("group") ?? "") ? params.get("group") : "server") as GroupBy;
  const show = (["attention", "backupable", "all"].includes(params.get("show") ?? "") ? params.get("show") : "backupable") as Show;
  const openName = params.get("open");
  const [text, setText] = useState("");
  const setParam = (k: string, v: string | null) => { const p = new URLSearchParams(params); if (v) p.set(k, v); else p.delete(k); setParams(p, { replace: true }); };
  const { busy, err, msg, act } = useAct(reload);
  const rs = useMemo(() => env.resources.filter((r) => (r.kind === "opsx" ? !ids : inScope(ids, r.serverId))
    && (show === "all" || (show === "attention" ? NEEDS.includes(r.protection.state) : !["reference", "excluded"].includes(r.protection.state)))
    && (!text || `${r.name} ${r.serverName} ${r.paths.data.join(" ")} ${r.paths.config.join(" ")} ${r.kind}`.toLowerCase().includes(text.toLowerCase()))), [env, ids, show, text]);
  const groups = useMemo(() => {
    const m = new Map<string, Resource[]>();
    for (const r of rs) { const k = groupKey(r, by, env); m.set(k, [...(m.get(k) ?? []), r]); }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [rs, by, env]);
  const hidden = env.resources.filter((r) => inScope(ids, r.serverId)).length - rs.length;
  return (
    <Panel title="Resources" note="Everything discovered, grouped. Open a group, then a resource for its details. Protection comes from real backups only.">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <label className="flex items-center gap-1">Group by
          <select className={fieldCls} value={by} onChange={(e) => setParam("group", e.target.value)}>
            <option value="server">Server</option><option value="type">Resource type</option><option value="protection">Protection</option><option value="customer">Customer and environment</option>
          </select>
        </label>
        <label className="flex items-center gap-1">Show
          <select className={fieldCls} value={show} onChange={(e) => setParam("show", e.target.value)}>
            <option value="attention">Needs attention</option><option value="backupable">Everything that can be backed up</option><option value="all">Everything, also described-only (servers, disks, secrets)</option>
          </select>
        </label>
        <Input className="h-8 w-56" placeholder="Search name or path" value={text} onChange={(e) => setText(e.target.value)} aria-label="Search" />
        <span className="text-muted-foreground">{rs.length} shown{hidden > 0 ? ` · ${hidden} hidden by the filter` : ""}</span>
      </div>
      <ErrorBlock error={err} what="the backup" />
      {msg && <Note>{msg}</Note>}
      {!groups.length && <p className="mt-3 text-sm text-muted-foreground">{show === "attention" ? "Nothing needs attention here." : "Nothing matches."}</p>}
      <div className="mt-3 space-y-2">
        {groups.map(([name, list]) => <ResourceGroup key={`${by}:${name}`} name={name} list={list} env={env} by={by} initiallyOpen={openName === name || groups.length === 1} busy={busy} act={act} ready={ready} />)}
      </div>
    </Panel>
  );
}

type ActFn = ReturnType<typeof useAct>["act"];

function ResourceGroup({ name, list, env, by, initiallyOpen, busy, act, ready }: { name: string; list: Resource[]; env: Environment; by: GroupBy; initiallyOpen: boolean; busy: boolean; act: ActFn; ready: boolean }) {
  const [open, setOpen] = useState(initiallyOpen);
  const [more, setMore] = useState(false);
  const s = summarise(list);
  const todo = s.failed + s.partial + s.unprotected + s.notBackupable + s.atRisk;
  const srv = by === "server" ? env.servers.find((x) => x.name === name) : undefined;
  // Parts (a database inside PostgreSQL, a Splunk index) sit under their application, shown when it is opened.
  const sorted = [...list].sort((a, b) => (SEVERITY[a.protection.state] ?? 9) - (SEVERITY[b.protection.state] ?? 9) || a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name));
  const here = new Set(list.map((r) => r.id));
  const top = sorted.filter((r) => !r.parent || !here.has(r.parent));
  const partsOf = (r: Resource) => sorted.filter((c) => c.parent === r.id);
  const shown = more ? top : top.slice(0, 40);
  return (
    <section className="rounded-xl border bg-card">
      <button type="button" className="flex w-full items-center gap-2 px-4 py-3 text-left text-sm" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? <ChevronDown className="size-4 shrink-0" aria-hidden /> : <ChevronRight className="size-4 shrink-0" aria-hidden />}
        <span className="font-medium">{name}</span>
        <span className="text-muted-foreground">{list.length} · {s.protected} protected</span>
        {todo > 0 && <StatusBadge tone="warn" label={`${todo} need attention`} />}
        {srv?.problems.length ? <StatusBadge tone="warn" label={`${srv.problems.length} server note(s)`} /> : null}
      </button>
      {open && (
        <div className="border-t px-4 py-2">
          {srv?.problems.map((p) => <Note key={p} tone="warn">{p}</Note>)}
          {srv?.changes && !srv.changes.first && (srv.changes.added.length > 0 || srv.changes.removed.length > 0) && (
            <Note>Since the discovery before: {srv.changes.added.length} new, {srv.changes.removed.length} gone{srv.changes.added.length ? ` (new: ${srv.changes.added.slice(0, 4).join(", ")}${srv.changes.added.length > 4 ? "…" : ""})` : ""}.</Note>
          )}
          <ul className="divide-y text-sm">{shown.map((r) => <ResourceRow key={r.id} r={r} parts={partsOf(r)} busy={busy} act={act} ready={ready} showServer={by !== "server"} />)}</ul>
          {top.length > 40 && !more && <Button size="xs" variant="ghost" onClick={() => setMore(true)}>Show all {top.length}</Button>}
        </div>
      )}
    </section>
  );
}

function ResourceRow({ r, parts = [], busy, act, ready, showServer }: { r: Resource; parts?: Resource[]; busy: boolean; act: ActFn; ready: boolean; showServer: boolean }) {
  const [open, setOpen] = useState(false);
  const role = useAuth().me?.user.role;
  const engineer = role === "engineer" || role === "soc_lead" || role === "admin";
  const canBackUp = !!r.target && engineer && ready && !["reference", "excluded"].includes(r.protection.state);
  const partsTodo = parts.filter((p) => NEEDS.includes(p.protection.state)).length;
  return (
    <li className="py-2">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="flex min-w-0 flex-1 flex-wrap items-center gap-2 text-left" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden /> : <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />}
          <StatusBadge tone={PROTECTION[r.protection.state][1]} label={PROTECTION[r.protection.state][0]} />
          <span className="font-medium">{r.name}</span>
          <span className="text-xs text-muted-foreground">{showServer ? `${r.serverName} · ` : ""}{r.kind}{r.bytes != null ? ` · ${bytes(r.bytes)}` : ""}{r.recognized ? "" : " · not recognised"}
            {parts.length ? ` · ${parts.length} part(s)${partsTodo ? `, ${partsTodo} need attention` : ""}` : ""}</span>
        </button>
        {canBackUp && r.serverId && <Button size="xs" variant="ghost" disabled={busy} onClick={() => void act(() => api.post<{ note: string }>("/recovery/apps/backup", { serverId: r.serverId, target: r.target }), (x) => (x as { note: string }).note)}>Back up now</Button>}
        {canBackUp && r.kind === "opsx" && role === "admin" && <Button size="xs" variant="ghost" disabled={busy} onClick={() => void act(() => api.post("/recovery/opsx/backup", {}), "OpsX's own backup started.")}>Back up now</Button>}
      </div>
      {open && (
        <dl className="mt-1 grid gap-x-4 gap-y-0.5 pl-1 text-xs sm:grid-cols-[9rem_1fr]">
          <dt className="text-muted-foreground">Protection</dt><dd>{r.protection.why}{r.protection.lastBackupAt ? ` Last usable backup ${agoText(r.protection.lastBackupAt)}.` : ""}</dd>
          {r.paths.data.length > 0 && <><dt className="text-muted-foreground">Data</dt><dd className="break-all">{r.paths.data.join(", ")}</dd></>}
          {r.paths.config.length > 0 && <><dt className="text-muted-foreground">Settings</dt><dd className="break-all">{r.paths.config.join(", ")}</dd></>}
          {r.method.consistency && <><dt className="text-muted-foreground">Method</dt><dd>{r.method.kind}: {r.method.consistency}</dd></>}
          {r.target && <><dt className="text-muted-foreground">Backed up as</dt><dd className="break-all">{r.target}</dd></>}
          {r.migration.needs.length > 0 && <><dt className="text-muted-foreground">A move needs</dt><dd>{r.migration.needs.join("; ")}</dd></>}
          {r.dependsOn.length > 0 && <><dt className="text-muted-foreground">Depends on</dt><dd className="break-all">{r.dependsOn.map((d) => d.split("|").pop()).join(", ")}</dd></>}
          {r.limitations.length > 0 && <><dt className="text-muted-foreground">Limits</dt><dd className="text-status-warn">{r.limitations.join(" ")}</dd></>}
          <dt className="text-muted-foreground">Recognised by</dt><dd>{r.recognizedBy ?? "nothing yet (add a signature in Settings)"}{r.version ? ` · ${r.version}` : ""}</dd>
        </dl>
      )}
      {open && parts.length > 0 && (
        <ul className="mt-1 ml-5 border-l pl-3 text-xs">
          {parts.map((p) => (
            <li key={p.id} className="py-0.5">
              <StatusBadge tone={PROTECTION[p.protection.state][1]} label={PROTECTION[p.protection.state][0]} /> <span className="font-medium">{p.name}</span>
              {p.bytes != null ? <span className="text-muted-foreground"> · {bytes(p.bytes)}</span> : null}
              {NEEDS.includes(p.protection.state) && <span className="block text-muted-foreground">{p.protection.why}</span>}
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

// ---- Policies -----------------------------------------------------------------------------------------------------------

interface PolicyView {
  id: string; name: string; scope: { level: string; serverIds?: string[]; customerId?: string; targets?: Array<{ serverId: string; key: string }>; includeFolders?: boolean };
  backupType: string; schedule: { kind: string; everyHours?: number; times?: string[]; weekdays?: number[]; monthDays?: number[]; tz: string }; keepLast: number; retries: number;
  rateMiB: number | null; state: string; approvedBy: string | null; createdBy: string | null; nextRunAt: string | null; lastRunAt: string | null; lastState: string | null;
  covers: Array<{ serverId: string; server: string; key: string; name: string }>; skipped: Array<{ serverName: string; key: string | null; why: string }>;
}
const LEVEL: Record<string, string> = { target: "Chosen targets", server: "One server", servers: "Chosen servers", customer: "A customer", unassigned: "Servers without a customer", environment: "The whole environment", opsx: "OpsX itself" };
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const scheduleText = (s: PolicyView["schedule"]) =>
  s.kind === "interval" ? `every ${s.everyHours} h` : `${s.kind === "daily" ? "daily" : s.kind === "weekly" ? (s.weekdays ?? []).map((d) => DAYS[d - 1]).join(", ") : `days ${(s.monthDays ?? []).join(", ")} of the month`} at ${(s.times ?? []).join(", ")} (${s.tz})`;

/** The policies that touch this environment: those covering one of its servers, and those whose scope is wider. */
export function PoliciesSection({ env, ids, scope }: { env: Environment | null; ids: Set<string> | null; scope: Scope }) {
  const me = useAuth().me?.user;
  const d = useLoad(() => api.get<PolicyView[]>("/recovery/policies"), []);
  const customers = useLoad(() => api.get<Array<{ id: string; name: string }>>("/customers").catch(() => []), []);
  const { busy, err, msg, act } = useAct(d.reload);
  const [pw, setPw] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const decider = me?.role === "soc_lead" || me?.role === "admin";
  const rows = (d.data ?? []).filter((p) => !ids || p.scope.level === "environment" || p.covers.some((c) => ids.has(c.serverId)) || (p.scope.serverIds ?? []).some((x) => ids.has(x)));
  const waiting = rows.filter((p) => !p.approvedBy);
  return (
    <div className="space-y-4">
      <Panel title="Backup policies" note={`Policies that cover ${scopeLabel(scope)}. Each run takes what the newest discovery found in its scope, so new servers and applications are protected under the approval already given. Secrets or downtime always wait for their own approval.`}>
        <ErrorBlock error={d.error} what="the policies" />
        <ErrorBlock error={err} what="the change" />
        {msg && <Note>{msg}</Note>}
        {!d.data && !d.error && <LoadingBlock rows={3} />}
        {decider && waiting.length > 0 && (
          <Note tone="warn">{waiting.length} polic{waiting.length === 1 ? "y waits" : "ies wait"} for approval by another SOC lead or admin. Your password:{" "}
            <Input className="inline-flex h-7 w-48" type="password" value={pw} onChange={(e) => setPw(e.target.value)} aria-label="Password to approve" /></Note>
        )}
        <ul className="divide-y text-sm">
          {rows.map((p) => (
            <li key={p.id} className="py-2">
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge tone={!p.approvedBy ? "info" : p.state === "active" ? "ok" : "unk"} label={!p.approvedBy ? "Waiting for approval" : p.state === "active" ? "Active" : "Paused"} />
                <span className="font-medium">{p.name}</span>
                <span className="text-muted-foreground">{LEVEL[p.scope.level] ?? p.scope.level} · {p.backupType} · {scheduleText(p.schedule)}</span>
                <span className="ml-auto flex flex-wrap gap-1">
                  {!p.approvedBy && decider && <Button size="xs" disabled={busy || !pw} onClick={() => void act(() => api.post(`/recovery/policies/${p.id}/approve`, { password: pw }), "Approved.")}>Approve</Button>}
                  {p.approvedBy && <Button size="xs" variant="outline" disabled={busy} onClick={() => void act(() => api.post<{ queued: number; waiting: number }>(`/recovery/policies/${p.id}/run`), (r) => `Queued ${(r as { queued: number }).queued}, waiting for approval ${(r as { waiting: number }).waiting}.`)}>Run now</Button>}
                  {p.approvedBy && decider && <Button size="xs" variant="ghost" disabled={busy} onClick={() => void act(() => api.post(`/recovery/policies/${p.id}/state`, { state: p.state === "active" ? "paused" : "active" }))}>{p.state === "active" ? "Pause" : "Resume"}</Button>}
                  {decider && <Button size="xs" variant="ghost" onClick={() => setEditing(editing === p.id ? null : p.id)}>{editing === p.id ? "Close" : "Edit"}</Button>}
                  {me?.role === "admin" && <Button size="xs" variant="ghost" disabled={busy} onClick={() => void act(() => api.del(`/recovery/policies/${p.id}`), "Removed (its backups stay).")}>Remove</Button>}
                </span>
              </div>
              <p className="text-xs text-muted-foreground">
                Keep {p.keepLast} usable · retry {p.retries}×{p.rateMiB ? ` · ${p.rateMiB} MiB/s` : ""}{p.nextRunAt ? ` · next ${when(p.nextRunAt)}` : ""}{p.lastRunAt ? ` · last ${agoText(p.lastRunAt)}${p.lastState ? ` (${p.lastState})` : ""}` : ""}
                {" · "}{p.scope.level === "opsx" ? "covers OpsX's database, settings and master key" : `covers ${p.covers.length} target(s)`}{p.skipped.length ? `, ${p.skipped.length} not covered` : ""}
              </p>
              {(p.covers.length > 0 || p.skipped.length > 0) && (
                <Disclose title="What it covers now" className="mt-1">
                  <ul className="text-xs">{p.covers.filter((c) => !ids || ids.has(c.serverId)).map((c) => <li key={`${c.serverId}${c.key}`}>{c.server}: {c.name}</li>)}</ul>
                  {p.skipped.length > 0 && <ul className="mt-1 text-xs text-status-warn">{p.skipped.map((s, i) => <li key={i}>Not covered: {s.serverName}{s.key ? ` ${s.key}` : ""} — {s.why}</li>)}</ul>}
                </Disclose>
              )}
              {editing === p.id && <PolicyForm env={env} customers={customers.data ?? []} initial={p} onDone={() => { setEditing(null); d.reload(); }} />}
            </li>
          ))}
        </ul>
        {d.data && !rows.length && <p className="text-sm text-muted-foreground">No policy covers {scopeLabel(scope)} yet. A policy on the whole environment protects everything discovered, now and later.</p>}
      </Panel>
      {decider && (
        <Disclose title="New policy">
          <PolicyForm env={env} customers={customers.data ?? []} scope={scope} onDone={d.reload} />
        </Disclose>
      )}
    </div>
  );
}

/** Create or edit a policy. Changing the scope or the type needs a new approval; the API says so. */
function PolicyForm({ env, customers, onDone, initial, scope }: { env: Environment | null; customers: Array<{ id: string; name: string }>; onDone: () => void; initial?: PolicyView; scope?: Scope }) {
  const fromScope = (): { level: string; customerId: string; serverIds: string[] } => {
    if (!scope || scope.kind === "all") return { level: "environment", customerId: "", serverIds: [] };
    if (scope.kind === "unassigned") return { level: "unassigned", customerId: "", serverIds: [] };
    if (scope.kind === "customer") return { level: "customer", customerId: customers.find((c) => c.name === scope.name)?.id ?? "", serverIds: [] };
    return { level: "servers", customerId: "", serverIds: [...(serversIn(env, scope) ?? [])] };
  };
  const s0 = initial ? { level: initial.scope.level, customerId: initial.scope.customerId ?? "", serverIds: initial.scope.serverIds ?? [] } : fromScope();
  const sc = initial?.schedule;
  const [f, setF] = useState({
    name: initial?.name ?? "", ...s0, backupType: initial?.backupType ?? "complete", kind: sc?.kind ?? "daily", everyHours: sc?.everyHours ?? 24, times: (sc?.times ?? ["02:00"]).join(", "),
    weekdays: sc?.weekdays ?? [1], monthDays: (sc?.monthDays ?? [1]).join(", "), tz: sc?.tz ?? (Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"),
    keepLast: initial?.keepLast ?? 7, retries: initial?.retries ?? 2, rateMiB: initial?.rateMiB ?? "", includeFolders: initial?.scope.includeFolders ?? false,
  });
  const { busy, err, msg, act } = useAct(onDone);
  const set = (p: Partial<typeof f>) => setF({ ...f, ...p });
  const body = () => ({
    name: f.name, backupType: f.backupType, keepLast: f.keepLast, retries: f.retries, rateMiB: f.rateMiB === "" ? null : Number(f.rateMiB),
    scope: { level: f.level, ...(f.level === "server" || f.level === "servers" ? { serverIds: f.serverIds } : {}), ...(f.level === "customer" ? { customerId: f.customerId } : {}),
      ...(f.level === "target" ? { targets: initial?.scope.targets ?? [] } : {}), includeFolders: f.includeFolders },
    schedule: f.kind === "interval" ? { kind: "interval", everyHours: f.everyHours, tz: f.tz }
      : { kind: f.kind, times: f.times.split(",").map((t) => t.trim()).filter(Boolean), tz: f.tz, ...(f.kind === "weekly" ? { weekdays: f.weekdays } : {}), ...(f.kind === "monthly" ? { monthDays: f.monthDays.split(",").map(Number) } : {}) },
  });
  return (
    <div className="mt-2 space-y-2">
      <div className="grid gap-2 text-sm sm:grid-cols-2">
        <label className="flex flex-col gap-1">Name<Input className="h-8" value={f.name} onChange={(e) => set({ name: e.target.value })} placeholder="Nightly — whole environment" /></label>
        <label className="flex flex-col gap-1">Scope
          <select className={fieldCls} value={f.level} onChange={(e) => set({ level: e.target.value })} disabled={f.level === "target"}>{Object.entries(LEVEL).filter(([k]) => k !== "target" || f.level === "target").map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        </label>
        {(f.level === "server" || f.level === "servers") && (
          <label className="flex flex-col gap-1 sm:col-span-2">Servers
            <select multiple={f.level === "servers"} className={fieldCls} value={f.level === "servers" ? f.serverIds : f.serverIds[0] ?? ""}
              onChange={(e) => set({ serverIds: [...e.target.selectedOptions].map((o) => o.value) })}>
              {f.level === "server" && <option value="">Choose…</option>}
              {(env?.servers ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}{s.customer ? ` (${s.customer})` : ""}{s.environment ? ` · ${s.environment}` : ""}</option>)}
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
        <label className="flex flex-col gap-1">Bandwidth limit (MiB/s, empty = server's own)<Input className="h-8" type="number" min={1} value={f.rateMiB} onChange={(e) => set({ rateMiB: e.target.value === "" ? "" : Number(e.target.value) })} /></label>
        {f.level !== "opsx" && <label className="flex items-center gap-2 sm:col-span-2"><input type="checkbox" checked={f.includeFolders} onChange={(e) => set({ includeFolders: e.target.checked })} />Also discovered folders (application folders, custom services' folders, scripts) as file backups</label>}
      </div>
      <ErrorBlock error={err} what="the policy" />
      {msg && <Note>{msg}</Note>}
      <Button size="sm" disabled={busy || f.name.trim().length < 2}
        onClick={() => void act(() => (initial ? api.put<{ needsApproval: boolean }>(`/recovery/policies/${initial.id}`, body()) : api.post<{ note: string }>("/recovery/policies", body())),
          (r) => (initial ? ((r as { needsApproval: boolean }).needsApproval ? "Saved. The scope or type changed: it needs a new approval." : "Saved.") : (r as { note: string }).note))}>
        {initial ? "Save changes" : "Create policy"}
      </Button>
    </div>
  );
}

// ---- Migration: guided --------------------------------------------------------------------------------------------------

const DESTINATIONS: Array<[string, string]> = [["aws", "Another AWS account"], ["azure", "Azure"], ["gcp", "Google Cloud"], ["on-premises", "On-premises"], ["other", "Other"]];

/** Three steps: where to, how ready this environment is (and what blocks it), then the manifest. */
export function MigrationSection({ env, ids, scope }: { env: Environment; ids: Set<string> | null; scope: Scope }) {
  const role = useAuth().me?.user.role;
  const decider = role === "soc_lead" || role === "admin";
  const d = useLoad(() => api.get<Array<{ id: string; scope: { level: string; customerId?: string }; summary: { servers: number; resources: number; protected: number; notReady: number }; stored_snapshot: string | null; stored_error: string | null; created_at: string; created_by: string | null }>>("/recovery/environment/manifests"), []);
  const customers = useLoad(() => api.get<Array<{ id: string; name: string }>>("/customers").catch(() => []), []);
  const { busy, err, msg, act } = useAct(d.reload);
  const [destination, setDestination] = useState("azure");
  const servers = env.servers.filter((s) => inScope(ids, s.id));
  const rs = env.resources.filter((r) => (r.kind === "opsx" ? !ids : inScope(ids, r.serverId)) && !["reference", "excluded"].includes(r.protection.state));
  const ready = rs.filter((r) => r.protection.state === "protected" || r.protection.state === "at_risk");
  const blockers = new Map<string, Resource[]>();
  for (const r of rs.filter((x) => !ready.includes(x))) blockers.set(r.protection.state, [...(blockers.get(r.protection.state) ?? []), r]);
  const unrecognised = env.resources.filter((r) => inScope(ids, r.serverId) && !r.recognized && r.kind !== "directory");
  const archs = [...new Set(env.resources.filter((r) => r.kind === "server" && inScope(ids, r.serverId)).flatMap((r) => r.migration.needs.filter((n) => /architecture/.test(n))))];
  const needs = [...new Set(rs.flatMap((r) => r.migration.needs))];
  const pct = rs.length ? Math.round((ready.length / rs.length) * 100) : 0;
  const scopeBody = () => scope.kind === "all" ? { level: "environment" } : scope.kind === "unassigned" ? { level: "unassigned" }
    : scope.kind === "customer" ? { level: "customer", customerId: customers.data?.find((c) => c.name === scope.name)?.id } : { level: "servers", serverIds: [...(ids ?? [])] };
  return (
    <div className="space-y-4">
      <Panel title="1. Where to" note="OpsX prepares the move; engineers install and restore on the destination with what it prepared.">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted-foreground">Moving {scopeLabel(scope)} ({servers.length} server(s)) to</span>
          <select className={fieldCls} value={destination} onChange={(e) => setDestination(e.target.value)} aria-label="Destination">{DESTINATIONS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        </div>
      </Panel>
      <Panel title="2. Readiness" note="A part is ready when a complete, verified backup holds it. Everything else is listed by reason.">
        <TileRow>
          <Tile label="Ready to move" value={`${pct}%`} tone={pct === 100 ? "ok" : pct ? "warn" : "bad"} foot={`${ready.length} of ${rs.length} parts have a usable backup`} />
          <Tile label="Blocking" value={rs.length - ready.length} tone={rs.length - ready.length ? "warn" : "ok"} foot="no usable backup yet" />
          <Tile label="Not recognised" value={unrecognised.length} tone={unrecognised.length ? "warn" : "ok"} foot="copied as files only" />
          <Tile label="Data to move" value={bytes(summarise(env.resources.filter((r) => inScope(ids, r.serverId))).bytes)} foot="measured at discovery" />
        </TileRow>
        <div className="mt-3 space-y-2">
          {[...blockers.entries()].sort((a, b) => (SEVERITY[a[0]] ?? 9) - (SEVERITY[b[0]] ?? 9)).map(([state, list]) => (
            <Disclose key={state} title={`${PROTECTION[state as Protection][0]}: ${list.length}`}>
              <ul className="text-xs">{list.slice(0, 100).map((r) => <li key={r.id} className="py-0.5"><span className="font-medium">{r.serverName} · {r.name}</span> — {r.protection.why}</li>)}</ul>
            </Disclose>
          ))}
        </div>
        <Disclose title={`Compatibility: what the destination needs (${needs.length})`} className="mt-2">
          <ul className="list-disc pl-4 text-xs">
            {archs.map((a) => <li key={a}>{a}</li>)}
            {needs.filter((n) => !archs.includes(n)).slice(0, 60).map((n) => <li key={n}>{n}</li>)}
          </ul>
        </Disclose>
      </Panel>
      <Panel title="3. Manifest" note="One document: every server and resource, versions, dependencies, disks, network and cloud settings as reference, the backup snapshot that holds each part (nothing copied again), requirements, what isn't included and restore steps. Stored encrypted in OpsX's own repository.">
        <ErrorBlock error={err} what="the manifest" />
        {msg && <Note>{msg}</Note>}
        {decider ? (
          <Button size="sm" disabled={busy || (scope.kind === "customer" && !customers.data)} onClick={() => void act(() => api.post<{ totals: { servers: number } }>("/recovery/environment/manifest", { scope: scopeBody(), destination }),
            (r) => `Manifest made for ${(r as { totals: { servers: number } }).totals.servers} server(s).`)}>Make the manifest for {scopeLabel(scope)}</Button>
        ) : <p className="text-sm text-muted-foreground">A SOC lead or admin makes and downloads manifests.</p>}
        <ul className="mt-3 divide-y text-sm">
          {(d.data ?? []).map((m) => (
            <li key={m.id} className="flex flex-wrap items-center gap-2 py-2">
              <span className="font-medium">{when(m.created_at)}</span>
              <span className="text-muted-foreground">{m.scope.level} · {m.summary.servers} server(s), {m.summary.resources} resource(s), {m.summary.protected} protected, {m.summary.notReady} not ready · {m.stored_snapshot ? `in S3 (snapshot ${m.stored_snapshot.slice(0, 8)})` : `in OpsX only${m.stored_error ? `: ${m.stored_error}` : ""}`}</span>
              {decider && <><a className="underline" href={`/api/recovery/environment/manifests/${m.id}/md`}>Markdown</a><a className="underline" href={`/api/recovery/environment/manifests/${m.id}/json`}>JSON</a></>}
            </li>
          ))}
        </ul>
        {d.data && !d.data.length && <p className="text-sm text-muted-foreground">No manifest yet.</p>}
      </Panel>
    </div>
  );
}

// ---- Settings: signatures, discovery, security -------------------------------------------------------------------------

interface Sig { id: string; name: string; match: { exe?: string; image?: string; unit?: string }; category: string; method: string; notes: string; builtin: boolean }

export function SignaturesPanel() {
  const admin = useAuth().me?.user.role === "admin";
  const d = useLoad(() => api.get<Sig[]>("/recovery/signatures"), []);
  const { busy, err, msg, act } = useAct(d.reload);
  const [f, setF] = useState({ name: "", exe: "", image: "", unit: "", category: "application", method: "files", dataPaths: "", notes: "" });
  const mine = (d.data ?? []).filter((s) => !s.builtin);
  const builtin = (d.data ?? []).filter((s) => s.builtin);
  const line = (s: Sig) => (
    <li key={s.id} className="flex flex-wrap items-center gap-2 py-1">
      <span className="font-medium">{s.name}</span>
      <span className="text-muted-foreground">{s.category} · {s.method === "files" ? "live copy is safe" : s.method === "maintenance" ? "consistent only stopped" : "keeps nothing"} · {Object.entries(s.match).filter(([, v]) => v).map(([k, v]) => `${k} ~ ${v}`).join(", ")}</span>
      {admin && !s.builtin && <Button size="xs" variant="ghost" disabled={busy} onClick={() => void act(() => api.del(`/recovery/signatures/${s.id}`))}>Remove</Button>}
    </li>
  );
  return (
    <Panel title="How OpsX recognises programs" note="A program no signature matches is still listed, as not recognised. Add one so OpsX knows its data and a safe method, without a code change.">
      <ErrorBlock error={d.error} what="the signatures" />
      <ErrorBlock error={err} what="the change" />
      {msg && <Note>{msg}</Note>}
      {mine.length ? <ul className="divide-y text-sm">{mine.map(line)}</ul> : <p className="text-sm text-muted-foreground">No signatures of your own yet.</p>}
      <Disclose title={`Built-in signatures (${builtin.length})`} className="mt-2"><ul className="divide-y text-sm">{builtin.map(line)}</ul></Disclose>
      {admin && (
        <Disclose title="Add a signature" className="mt-2">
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

/** The security rules in force, in one place (read-only: they are enforced by the API and the agents). */
export function SecurityPanel() {
  const rules = [
    ["Sessions", "No stored AWS keys. Each backup gets a one-hour session for one target's folder, renewed every 40 minutes while it runs; backup sessions can't delete backups."],
    ["Secrets on servers", "Sessions and repository passwords reach a server encrypted to that server's own key; the command channel holds ciphertext only."],
    ["Agents", "Run only plans signed by OpsX, send only to the bucket their recovery.conf names."],
    ["Approvals", "A policy is approved once by another SOC lead or admin (password). Secrets or downtime need an approval each time. Admin Override only for an admin's own backup in a permitted non-production environment."],
    ["Downloads and deletion", "Downloads and retrieval commands: SOC lead or admin with the server's download roles, password again. Deletion: admin, password; only OpsX's upkeep role may delete in S3."],
    ["Customer isolation", "Accounts limited to some customers can't open Recovery; every query is also filtered to the user's customers."],
    ["Independent recovery", "Every repository's password and OpsX's master key are escrowed in the bucket for the recovery keys: backups open without OpsX."],
    ["Audit", "Every request, approval, run, verification, download, deletion and change is in the audit log."],
  ];
  return (
    <Panel title="Security" note="Enforced by the API and the agents; shown here so you know what holds.">
      <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[11rem_1fr]">{rules.map(([k, v]) => <Fragment key={k}><dt className="font-medium">{k}</dt><dd className="text-muted-foreground">{v}</dd></Fragment>)}</dl>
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
    <span className="inline-flex flex-wrap items-center gap-2">
      <Button size="sm" variant="outline" disabled={busy} onClick={() => void act(() => api.post<{ started: number }>("/recovery/environment/discover"), (r) => `Discovering ${(r as { started: number }).started} server(s), one after another (a few minutes each).`)}>Discover everything now</Button>
      {msg && <span className="text-sm text-muted-foreground">{msg}</span>}
      <ErrorBlock error={err} what="the discovery" />
    </span>
  );
}

export function EnvironmentEmpty() {
  return <EmptyNote title="Nothing discovered yet">Connect servers with OpsX's connection command; each one is discovered on its own within a day, or now with "Discover everything now" (Settings › Discovery).</EmptyNote>;
}
