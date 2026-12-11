import { Fragment, useEffect, useMemo, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { ArrowLeft, Boxes, Building2, ChevronDown, ChevronRight, Cloud, DatabaseBackup, HardDrive, Network, Plus, Server as ServerIcon, ShieldCheck, X } from "lucide-react";
import { api, when } from "../../api";
import { useAuth } from "../../auth";
import { useLoad } from "../../ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { EmptyNote, ErrorBlock, Kpi, KpiStrip, LoadingBlock, SegmentBar } from "../page";
import { agoText, StatusIcon, type Tone } from "../status";
import { BarList, Disclose } from "../aws/kit";
import { LineChart } from "../charts";
import { fieldCls } from "./SplunkConfig";
import { bytes, JobsPanel, KeysPanel, PackagesPanel, StoragePanel, type JobRow } from "./RecoveryExport";
import { Explain } from "../explain";
import { SendToManagerButton } from "../send-to-manager";

// Recovery & Portability (ADR-0026; final improvements part 1, owner 11 Dec): environment backup management,
// visualisation and storage monitoring. Five views instead of stacked sections:
//  - Environment: one card per customer, shared infrastructure and OpsX itself, each saying what exists, what is
//    backed up and what is missing; opening one shows its servers as cards, every item with its status, its size on
//    the server and in S3. Tick items (or a whole card) to back them up now or on a schedule;
//  - Storage: what S3 really holds (measured over all object versions), the monthly estimate, by customer and by
//    server and application, growth from the daily measurements, versions and retention;
//  - Schedules, Activity & history, Settings.
// Export to S3 and Retrieve are no longer in the workspace (owner): recovery without OpsX stays documented
// (docs/runbooks/recovery.md: AWS, Restic, the recovery keys). Owner API: /api/recovery/workspace, /backup, /schedules,
// /storage/breakdown.

type State = "saving" | "failed" | "gaps" | "checking" | "stale" | "saved" | "scheduled" | "not_saved";
interface Item {
  serverId: string; key: string; name: string; category: string; size: number | null; custom: boolean; method: string; consistent: boolean; notes: string[]; contains: string[];
  status: { state: State; label: string; why: string }; lastAt: string | null; lastGoodAt: string | null; nextRunAt: string | null; storedBytes: number | null;
  packageId: string | null; missing: Array<{ name: string; detail: string }>; schedules: string[];
  job: { id: string; state: string; progress: Record<string, unknown> | null; error: string | null; at: string } | null;
}
interface Server { id: string; name: string; group: string; customer: string | null; environment: string | null; os: string | null; arch: string | null; provider: string | null;
  agentVersion: string | null; discoveredAt: string | null; discovery: string; problems: string[]; ready: boolean }
interface Other { serverId: string; name: string; kind: string; state: "excluded" | "needs_method" | "unknown"; why: string }
interface Sel { all?: boolean; groups?: string[]; servers?: string[]; targets?: Array<{ serverId: string; key: string }>; exclude?: Array<{ serverId: string; key: string }>; opsx?: boolean }
interface Schedule { id: string; name: string; selection: Sel; schedule: { kind: string; everyHours?: number; times?: string[]; weekdays?: number[]; monthDays?: number[]; tz: string };
  backupType: string; keepLast: number; includeSecrets: boolean; state: string; nextRunAt: string | null; lastRunAt: string | null; lastState: string | null; covers: number;
  skipped: Array<{ serverName: string; key: string | null; why: string }> }
interface Workspace {
  setup: { storage: { bucket: string; region: string; tested: boolean; state: string } | null; primaryKey: boolean; breakGlassKey: boolean; ready: boolean };
  categories: Array<{ id: string; label: string }>; groups: Array<{ id: string; label: string }>; servers: Server[]; items: Item[]; other: Other[];
  notConnected: Array<{ id: string; name: string }>; schedules: Schedule[]; storage: { s3Bytes: number; estimatedMonthlyCost: number; unmeasuredRepositories: number };
  activity: JobRow[];
}
interface Breakdown {
  total: { s3Bytes: number; estimatedMonthlyCost: number; priceGbMonth: number; repositories: number; unmeasured: number; oldestMeasurement: string | null; lastGoodAt: string | null; backups: number };
  owners: Array<{ id: string; label: string; s3Bytes: number; repositories: number; unmeasured: number; backups: number; originalBytes: number; lastGoodAt: string | null; servers: number; estimatedMonthlyCost: number }>;
  repositories: Array<{ id: string; serverId: string | null; server: string; appKey: string; owner: { id: string; label: string }; s3Bytes: number | null; s3Objects: number | null; resticBytes: number | null;
    originalBytes: number | null; backups: number; lastGoodAt: string | null; firstAt: string | null; measuredAt: string | null; measureError: string | null; retired: boolean }>;
  growth: Array<{ day: string; owner: string; bytes: number }>;
  retention: { policies: Array<{ name: string; keepLast: number; state: string }>; olderVersionsDays: number; orphansAfterDays: number };
}

const TONE: Record<State, Tone> = { saving: "info", failed: "bad", gaps: "warn", checking: "info", stale: "warn", saved: "ok", scheduled: "unk", not_saved: "unk" };
const OPSX = "opsx";
const OPSX_SERVER: Server = { id: OPSX, name: "OpsX", group: "internal", customer: null, environment: null, os: null, arch: null, provider: null, agentVersion: null, discoveredAt: null, discovery: "done", problems: [], ready: true };
const good = (s: State) => s === "saved" || s === "checking";
const attention = (s: State) => s === "failed" || s === "gaps" || s === "stale";
const money = (n: number) => `$${n < 10 ? n.toFixed(2) : Math.round(n).toLocaleString("en-US")}`;

// ---- Selection: what is ticked, kept the way the server stores it (a ticked parent stays live) ------------------------

class Selection {
  constructor(readonly s: Sel) {}
  static empty = new Selection({});
  private has = (l: string[] | undefined, v: string) => (l ?? []).includes(v);
  private hasPair = (l: Sel["targets"], sid: string, key: string) => (l ?? []).some((t) => t.serverId === sid && t.key === key);
  isEmpty() { const s = this.s; return !s.all && !s.opsx && !s.groups?.length && !s.servers?.length && !s.targets?.length; }
  /** Covered by a ticked parent (everything, its group, its server). */
  viaParent(it: Item, group: string) {
    if (it.serverId === OPSX) return !!this.s.all || this.has(this.s.groups, "internal") || !!this.s.opsx;
    return !!this.s.all || this.has(this.s.groups, group) || this.has(this.s.servers, it.serverId);
  }
  checked(it: Item, group: string) {
    if (this.hasPair(this.s.exclude, it.serverId, it.key)) return false;
    return this.viaParent(it, group) || this.hasPair(this.s.targets, it.serverId, it.key);
  }
  toggleItem(it: Item, group: string): Selection {
    const s = { ...this.s };
    const pair = { serverId: it.serverId, key: it.key };
    if (this.viaParent(it, group)) {
      s.exclude = this.hasPair(s.exclude, it.serverId, it.key) ? (s.exclude ?? []).filter((e) => !(e.serverId === it.serverId && e.key === it.key)) : [...(s.exclude ?? []), pair];
    } else if (it.serverId === OPSX) s.opsx = !s.opsx;
    else s.targets = this.hasPair(s.targets, it.serverId, it.key) ? (s.targets ?? []).filter((t) => !(t.serverId === it.serverId && t.key === it.key)) : [...(s.targets ?? []), pair];
    return new Selection(s);
  }
  /** Tick or untick a whole server (or OpsX), a group, or everything; what was ticked inside is folded into it. */
  toggleServer(sid: string, on: boolean, items: Item[]): Selection {
    const s = { ...this.s, targets: (this.s.targets ?? []).filter((t) => t.serverId !== sid), exclude: (this.s.exclude ?? []).filter((t) => t.serverId !== sid) };
    if (sid === OPSX) { s.opsx = on; if (!on && (s.all || this.has(s.groups, "internal"))) s.exclude = [...s.exclude, { serverId: OPSX, key: "opsx:self" }]; return new Selection(s); }
    s.servers = (s.servers ?? []).filter((x) => x !== sid);
    if (on) s.servers.push(sid);
    else if (s.all || (s.groups ?? []).length) s.exclude = [...s.exclude, ...items.filter((i) => i.serverId === sid).map((i) => ({ serverId: sid, key: i.key }))];
    return new Selection(s);
  }
  toggleGroup(g: string, on: boolean, serverIds: string[], items: Item[]): Selection {
    const ids = new Set(serverIds);
    const s: Sel = { ...this.s, servers: (this.s.servers ?? []).filter((x) => !ids.has(x)), targets: (this.s.targets ?? []).filter((t) => !ids.has(t.serverId)),
      exclude: (this.s.exclude ?? []).filter((t) => !ids.has(t.serverId)), groups: (this.s.groups ?? []).filter((x) => x !== g) };
    if (g === "internal") s.opsx = false;
    if (on) s.groups!.push(g);
    else if (s.all) s.exclude = [...s.exclude!, ...items.filter((i) => ids.has(i.serverId)).map((i) => ({ serverId: i.serverId, key: i.key }))];
    return new Selection(s);
  }
  toggleAll(on: boolean): Selection { return on ? new Selection({ all: true }) : Selection.empty; }
}

function TriBox({ state, onChange, label, disabled }: { state: "on" | "off" | "some"; onChange: (on: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <input type="checkbox" aria-label={label} disabled={disabled} className="size-4 shrink-0 accent-primary" checked={state === "on"}
      ref={(el) => { if (el) el.indeterminate = state === "some"; }} onChange={() => onChange(state !== "on")} onClick={(e) => e.stopPropagation()} />
  );
}

const stateOf = (n: number, of: number): "on" | "off" | "some" => (of && n === of ? "on" : n ? "some" : "off");

function Pill({ state, label }: { state: State; label: string }) {
  return <span className="inline-flex shrink-0 items-center gap-1.5 text-[13px] text-muted-foreground"><StatusIcon tone={TONE[state]} className="size-3.5" /><span className={state === "failed" ? "text-status-bad" : state === "gaps" || state === "stale" ? "text-status-warn" : undefined}>{label}</span></span>;
}

/** How a group of items is doing, in one line. */
function rollup(items: Item[]): { state: State; text: string } {
  const n = (s: State) => items.filter((i) => i.status.state === s).length;
  const saved = n("saved") + n("checking");
  const worst: State = n("saving") ? "saving" : n("failed") ? "failed" : n("gaps") ? "gaps" : n("stale") ? "stale" : saved === items.length && items.length ? "saved" : saved ? "scheduled" : "not_saved";
  const parts = [`${saved} of ${items.length} saved`, n("saving") ? `${n("saving")} saving` : null, n("failed") ? `${n("failed")} failed` : null, n("gaps") ? `${n("gaps")} with gaps` : null].filter(Boolean);
  return { state: worst, text: parts.join(" · ") };
}

// ---- The page ---------------------------------------------------------------------------------------------------------

const VIEWS = [
  ["environment", "Environment"],
  ["storage", "Storage"],
  ["schedules", "Schedules"],
  ["activity", "Activity & history"],
  ["settings", "Settings"],
] as const;
type View = (typeof VIEWS)[number][0];

export function RecoveryWorkspace() {
  const me = useAuth().me?.user;
  const decider = me?.role === "soc_lead" || me?.role === "admin";
  const d = useLoad(() => api.get<Workspace>("/recovery/workspace"), []);
  const store = useLoad(() => api.get<Breakdown>("/recovery/storage/breakdown").catch(() => null), []);
  const [sp, setSp] = useSearchParams();
  const view: View = (VIEWS.find(([v]) => v === sp.get("view"))?.[0] ?? "environment") as View;
  const openGroup = sp.get("group");
  const [sel, setSel] = useState<Selection>(Selection.empty);
  const [scheduling, setScheduling] = useState(false);
  const [editing, setEditing] = useState<Schedule | null>(null);
  const [msg, setMsg] = useState<{ tone: Tone; text: ReactNode } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const [type, setType] = useState("complete");
  const [secrets, setSecrets] = useState(false);
  const [pw, setPw] = useState("");
  const w = d.data;
  const saving = !!w?.items.some((i) => i.status.state === "saving");
  const live = saving || !!w?.activity.some((j) => ["approved", "preparing", "running", "waiting"].includes(j.state));
  useEffect(() => {
    if (!live) return;
    const t = window.setInterval(() => d.reload(), 5000);
    return () => window.clearInterval(t);
  }, [live, d]);
  const go = (p: Record<string, string | null>) => {
    const n = new URLSearchParams(sp);
    for (const [k, v] of Object.entries(p)) if (v) n.set(k, v); else n.delete(k);
    setSp(n);
  };

  const groupOfServer = useMemo(() => new Map((w?.servers ?? []).map((s) => [s.id, s.group])), [w]);
  const grp = (it: Item) => (it.serverId === OPSX ? "internal" : groupOfServer.get(it.serverId) ?? "unassigned");
  const picked = (w?.items ?? []).filter((i) => sel.checked(i, grp(i)));
  const pickedServers = new Set(picked.map((i) => i.serverId));

  const run = async (f: () => Promise<unknown>, done: (r: unknown) => ReactNode, tone: Tone = "ok") => {
    setBusy(true); setErr(null); setMsg(null);
    try {
      const r = await f();
      setMsg({ tone, text: done(r) });
      d.reload();
      store.reload();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };
  const started = (r: unknown) => {
    const x = r as { queued: number; skipped: Array<{ server: string; item: string | null; why: string }> };
    return <>Started {x.queued} backup{x.queued === 1 ? "" : "s"}; they run one per server at a time.{x.skipped.length ? <> Not started: {x.skipped.slice(0, 4).map((s) => `${s.server}${s.item ? ` · ${s.item}` : ""}: ${s.why}`).join("; ")}{x.skipped.length > 4 ? "…" : ""}</> : null}</>;
  };
  const backUp = (selection: Sel) => run(() => api.post("/recovery/backup", { selection, backupType: type, includeSecrets: secrets, ...(secrets ? { password: pw } : {}) }), started);

  if (d.error) return <ErrorBlock error={d.error} what="the recovery workspace" />;
  if (!w) return <LoadingBlock rows={6} />;
  const savedN = w.items.filter((i) => good(i.status.state)).length;
  const failingN = w.items.filter((i) => attention(i.status.state)).length;
  const unprotected = w.items.length - savedN;
  const activeSchedules = w.schedules.filter((s) => s.state === "active");
  const nextRun = activeSchedules.map((s) => s.nextRunAt).filter((x): x is string => !!x).sort()[0] ?? null;
  const lastGood = w.items.map((i) => i.lastGoodAt).filter((x): x is string => !!x).sort().at(-1) ?? null;
  const total = store.data?.total;
  return (
    <div className="space-y-5">
      <KpiStrip>
        <Kpi label="Protected" value={`${savedN}/${w.items.length}`} tone={!w.items.length ? undefined : failingN ? "warn" : unprotected ? "warn" : "ok"}
          note={failingN ? `${failingN} failed, incomplete or out of date` : unprotected ? `${unprotected} item${unprotected === 1 ? "" : "s"} without a usable backup` : w.items.length ? "every discovered item has a usable backup" : "nothing discovered yet"} />
        <Kpi label="Stored in S3" value={bytes(total?.s3Bytes ?? w.storage.s3Bytes)} note={`about ${money(total?.estimatedMonthlyCost ?? w.storage.estimatedMonthlyCost)} a month · measured, all versions`} />
        <Kpi label="Last successful backup" value={lastGood ? (agoText(lastGood) ?? "—") : "—"} tone={!lastGood ? "unk" : Date.now() - new Date(lastGood).getTime() > 2 * 864e5 ? "warn" : undefined} note={lastGood ? when(lastGood) : "no complete backup yet"} />
        <Kpi label="Schedules" value={activeSchedules.length} unit={`of ${w.schedules.length} on`} note={nextRun ? `next run ${when(nextRun)}` : "none planned"} />
      </KpiStrip>
      {!w.setup.ready && <SetupNote w={w} reload={d.reload} />}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" aria-label="Recovery views" className="flex flex-wrap items-center gap-1 rounded-lg border bg-sidebar p-1">
          {VIEWS.map(([v, label]) => (
            <button key={v} type="button" role="tab" aria-selected={view === v} onClick={() => go({ view: v === "environment" ? null : v, group: v === "environment" ? openGroup : null })}
              className={cn("h-8 rounded-md px-3 text-sm font-medium text-muted-foreground hover:text-foreground", view === v && "bg-card text-foreground shadow-sm ring-1 ring-border")}>
              {label}
              {v === "schedules" && w.schedules.length > 0 && <span className="ml-1.5 font-mono text-xs text-muted-foreground tabular-nums">{w.schedules.length}</span>}
              {v === "activity" && live && <span className="ml-1.5 inline-block size-1.5 rounded-full bg-status-info align-middle" aria-label="running" />}
            </button>
          ))}
        </div>
        {view === "environment" && (
          <Button size="sm" variant="outline" disabled={busy || !w.setup.ready || !w.items.length} onClick={() => void backUp({ all: true })} title="Every discovered item, now">
            <DatabaseBackup /> Back up everything now
          </Button>
        )}
      </div>
      <ErrorBlock error={err} what="the action" />
      {msg && <Note tone={msg.tone} onClose={() => setMsg(null)}>{msg.text}</Note>}

      {view === "environment" && (
        <>
          {/* What is ticked, and what to do with it. */}
          <div className="sticky top-16 z-10 flex flex-wrap items-center gap-2 rounded-[14px] border bg-sidebar/95 px-4 py-2.5 backdrop-blur-sm">
            <span className="mr-auto flex items-center gap-2 text-sm">
              {sel.isEmpty() ? (
                <span className="text-muted-foreground">Tick a card, a server or single items to back them up now or on a schedule</span>
              ) : (
                <>
                  <span className="inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-primary px-2 font-mono text-xs font-medium text-primary-foreground tabular-nums">{picked.length}</span>
                  <span>item{picked.length === 1 ? "" : "s"} on {pickedServers.size} server{pickedServers.size === 1 ? "" : "s"}{sel.s.all ? <span className="text-muted-foreground"> · everything, also what appears later</span> : null}</span>
                </>
              )}
            </span>
            <Options type={type} setType={setType} secrets={secrets} setSecrets={setSecrets} decider={decider} />
            {secrets && <Input type="password" className="h-8 w-40" placeholder="Your password" value={pw} onChange={(e) => setPw(e.target.value)} aria-label="Password (secrets)" />}
            <Button size="sm" disabled={busy || sel.isEmpty() || !w.setup.ready || (secrets && !pw)} onClick={() => void backUp(sel.s)}>Back up now</Button>
            <Button size="sm" variant="outline" disabled={busy || sel.isEmpty()} onClick={() => { setEditing(null); setScheduling(!scheduling); }}>Save schedule</Button>
            {!sel.isEmpty() && (
              <SendToManagerButton target={() => ({ kind: "proposed", title: `Back up ${picked.length} item(s) on ${pickedServers.size} server(s)`, context: { action: "recovery.backup", details: { items: picked.slice(0, 20).map((i) => i.name), backupType: type, includeSecrets: secrets } } })} variant="ghost" />
            )}
            {!sel.isEmpty() && <Button size="sm" variant="ghost" onClick={() => { setSel(Selection.empty); setEditing(null); }}>Clear</Button>}
          </div>
          {scheduling && <ScheduleForm sel={sel} editing={editing} type={type} secrets={secrets} decider={decider} onDone={(t) => { setScheduling(false); setEditing(null); setMsg({ tone: "ok", text: t }); d.reload(); }} onCancel={() => { setScheduling(false); setEditing(null); }} />}
          {openGroup && w.groups.some((g) => g.id === openGroup) ? (
            <GroupDetail w={w} id={openGroup} store={store.data ?? null} sel={sel} setSel={setSel} grp={grp} reload={d.reload} onBack={() => go({ group: null })} />
          ) : (
            <GroupCards w={w} store={store.data ?? null} sel={sel} setSel={setSel} grp={grp} open={(id) => go({ group: id })} />
          )}
        </>
      )}
      {view === "storage" && <StorageView b={store.data ?? null} error={store.error} groups={w.groups} />}
      {view === "schedules" && (
        <div className="space-y-4">
          {editing && <ScheduleForm sel={sel} editing={editing} type={type} secrets={secrets} decider={decider} onDone={(t) => { setEditing(null); setMsg({ tone: "ok", text: t }); d.reload(); }} onCancel={() => setEditing(null)} />}
          <section className="rounded-[14px] border bg-sidebar p-4">
            <Schedules list={w.schedules} reload={d.reload} edit={(s) => { setSel(new Selection(s.selection)); setEditing(s); setType(s.backupType); setSecrets(s.includeSecrets); }} />
            <p className="mt-3 text-xs text-muted-foreground">A new schedule starts from what you tick in Environment (Save schedule). What appears later inside it is included automatically.</p>
          </section>
        </div>
      )}
      {view === "activity" && (
        <div className="space-y-5">
          <section className="rounded-[14px] border bg-sidebar p-4" aria-label="Running and recent backups">
            <p className="mb-2 font-heading text-base font-medium">Running and recent</p>
            <JobsPanel rows={w.activity} reload={d.reload} />
          </section>
          <section className="rounded-[14px] border bg-sidebar p-4" aria-label="Backup history">
            <p className="mb-2 font-heading text-base font-medium">History</p>
            <p className="mb-3 text-xs text-muted-foreground">Every backup kept in S3 with its result, what it left out and why, and its integrity check.</p>
            <PackagesPanel bare />
          </section>
        </div>
      )}
      {view === "settings" && <section className="rounded-[14px] border bg-sidebar p-4"><Settings w={w} reload={d.reload} /></section>}
    </div>
  );
}

// ---- Environment: one card per customer, shared infrastructure and OpsX ----------------------------------------------

function iconOf(id: string) {
  return id.startsWith("customer:") ? Building2 : id === "internal" ? ShieldCheck : id === "shared" ? Network : Boxes;
}

function Coverage({ items }: { items: Item[] }) {
  const n = (f: (s: State) => boolean) => items.filter((i) => f(i.status.state)).length;
  return (
    <SegmentBar
      label="Protection"
      parts={([
        { value: n(good), tone: "ok", name: "backed up" },
        { value: n((s) => s === "saving"), tone: "info", name: "saving" },
        { value: n(attention), tone: "warn", name: "need attention" },
        { value: n((s) => s === "not_saved" || s === "scheduled"), tone: "unk", name: "not backed up" },
      ] as Array<{ value: number; tone: Tone; name: string }>).filter((p) => p.value > 0 || p.name === "backed up")}
    />
  );
}

function GroupCards({ w, store, sel, setSel, grp, open }: { w: Workspace; store: Breakdown | null; sel: Selection; setSel: (s: Selection) => void; grp: (i: Item) => string; open: (id: string) => void }) {
  if (!w.servers.length && !w.items.length)
    return <EmptyNote title="Nothing discovered yet">Run OpsX's connection command on your servers: each one is then discovered on its own and appears here. OpsX itself can be backed up already.</EmptyNote>;
  const count = (l: Item[]) => l.filter((i) => sel.checked(i, grp(i))).length;
  return (
    <>
      <ul className="grid grid-cols-1 gap-4 md:grid-cols-2 2xl:grid-cols-3" aria-label="Environments">
        {w.groups.map((g) => {
          const servers = w.servers.filter((s) => s.group === g.id);
          const items = w.items.filter((i) => grp(i) === g.id);
          const Icon = iconOf(g.id);
          const owner = store?.owners.find((o) => o.id === g.id);
          const s3 = owner?.s3Bytes ?? items.reduce((m, i) => m + (i.storedBytes ?? 0), 0);
          const saved = items.filter((i) => good(i.status.state)).length;
          const bad = items.filter((i) => attention(i.status.state)).length;
          const none = items.filter((i) => i.status.state === "not_saved" || i.status.state === "scheduled").length;
          const last = items.map((i) => i.lastGoodAt).filter((x): x is string => !!x).sort().at(-1) ?? null;
          const serverN = servers.length + (g.id === "internal" ? 1 : 0);
          return (
            <li key={g.id} className="group/card relative flex flex-col gap-3 rounded-[14px] border bg-sidebar p-4 transition-[border-color,background-color] duration-(--dur-1) hover:border-primary/40">
              <div className="flex items-start gap-3">
                <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary"><Icon className="size-[18px]" /></span>
                <button type="button" className="min-w-0 flex-1 text-left after:absolute after:inset-0 after:rounded-[14px] focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-ring" onClick={() => open(g.id)}>
                  <span className="block truncate font-heading text-[15px] font-medium text-foreground">{g.label}</span>
                  <span className="block text-xs text-muted-foreground">{serverN} server{serverN === 1 ? "" : "s"} · {items.length} item{items.length === 1 ? "" : "s"}</span>
                </button>
                <span className="relative z-[1]"><TriBox label={`Tick all of ${g.label}`} state={stateOf(count(items), items.length)} disabled={!items.length} onChange={(on) => setSel(sel.toggleGroup(g.id, on, servers.map((s) => s.id), w.items))} /></span>
              </div>
              <Coverage items={items} />
              <dl className="grid grid-cols-3 gap-2 text-xs">
                <div><dt className="text-muted-foreground">Backed up</dt><dd className="font-mono text-sm text-foreground tabular-nums">{saved}/{items.length}</dd></div>
                <div><dt className="text-muted-foreground">In S3</dt><dd className="font-mono text-sm text-foreground tabular-nums">{bytes(s3)}</dd></div>
                <div><dt className="text-muted-foreground">Last backup</dt><dd className="truncate text-sm text-foreground">{last ? agoText(last) : "never"}</dd></div>
              </dl>
              <p className={cn("flex items-center gap-1.5 text-xs", bad ? "text-status-warn" : none ? "text-muted-foreground" : "text-status-ok")}>
                <StatusIcon tone={bad ? "warn" : none ? "unk" : items.length ? "ok" : "unk"} className="size-3.5" />
                {bad ? `${bad} need${bad === 1 ? "s" : ""} attention` : none ? `${none} not backed up` : items.length ? "Everything here is backed up" : "No item discovered here yet"}
                {owner ? <span className="ml-auto text-muted-foreground">{money(owner.estimatedMonthlyCost)}/month</span> : null}
              </p>
              <ChevronRight className="pointer-events-none absolute top-5 right-12 size-4 text-muted-foreground opacity-0 transition-opacity duration-(--dur-1) group-hover/card:opacity-100" aria-hidden />
            </li>
          );
        })}
      </ul>
      {w.notConnected.length > 0 && (
        <p className="text-sm text-status-warn">Without the recovery agent, so not discovered and not protected: {w.notConnected.map((s) => s.name).join(", ")}. Run OpsX's connection command on them.</p>
      )}
    </>
  );
}

function GroupDetail({ w, id, store, sel, setSel, grp, reload, onBack }: { w: Workspace; id: string; store: Breakdown | null; sel: Selection; setSel: (s: Selection) => void; grp: (i: Item) => string; reload: () => void; onBack: () => void }) {
  const g = w.groups.find((x) => x.id === id)!;
  const [text, setText] = useState("");
  const servers = [...(id === "internal" ? [OPSX_SERVER] : []), ...w.servers.filter((s) => s.group === id)];
  const match = (s: string) => !text || s.toLowerCase().includes(text.toLowerCase());
  const all = w.items.filter((i) => grp(i) === id);
  const items = all.filter((i) => match(`${i.name} ${i.key} ${servers.find((s) => s.id === i.serverId)?.name ?? ""}`));
  const owner = store?.owners.find((o) => o.id === id);
  const missing = all.filter((i) => !good(i.status.state) && i.status.state !== "saving");
  const other = w.other.filter((o) => servers.some((s) => s.id === o.serverId));
  const Icon = iconOf(id);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <Button size="sm" variant="ghost" onClick={onBack}><ArrowLeft /> All environments</Button>
        <span className="grid size-8 place-items-center rounded-lg bg-primary/10 text-primary"><Icon className="size-4" /></span>
        <h2 className="font-heading text-lg font-medium text-foreground">{g.label}</h2>
        <Input className="ml-auto h-9 w-full sm:w-72" placeholder="Find a server, application or path" value={text} onChange={(e) => setText(e.target.value)} aria-label="Find" />
      </div>
      <KpiStrip>
        <Kpi label="Backed up" value={`${all.filter((i) => good(i.status.state)).length}/${all.length}`} tone={missing.length ? "warn" : all.length ? "ok" : undefined} note={missing.length ? `${missing.length} not protected` : "everything discovered here"} />
        <Kpi label="In S3" value={bytes(owner?.s3Bytes ?? all.reduce((m, i) => m + (i.storedBytes ?? 0), 0))} note={owner ? `about ${money(owner.estimatedMonthlyCost)} a month` : "measured per application"} />
        <Kpi label="Original size" value={owner ? bytes(owner.originalBytes) : "—"} note="newest backup of each item, before dedup and compression" />
        <Kpi label="Backups kept" value={owner?.backups ?? 0} note={owner?.lastGoodAt ? `newest complete ${agoText(owner.lastGoodAt)}` : "none complete yet"} />
      </KpiStrip>
      {missing.length > 0 && (
        <section className="rounded-[14px] border border-status-warn/30 bg-status-warn/[0.04] p-4" aria-label="Not protected">
          <p className="mb-2 flex items-center gap-2 text-sm font-medium text-foreground"><StatusIcon tone="warn" className="size-4" /> Not protected yet ({missing.length})</p>
          <ul className="grid gap-x-6 gap-y-1 text-[13px] md:grid-cols-2">
            {missing.slice(0, 12).map((i) => (
              <li key={`${i.serverId}|${i.key}`} className="flex min-w-0 gap-2">
                <span className="truncate font-medium text-foreground">{i.name}</span>
                <span className="truncate text-muted-foreground">{servers.find((s) => s.id === i.serverId)?.name} · {i.status.label}</span>
              </li>
            ))}
          </ul>
          {missing.length > 12 && <p className="mt-1 text-xs text-muted-foreground">and {missing.length - 12} more below.</p>}
        </section>
      )}
      <ul className="grid grid-cols-1 gap-4 xl:grid-cols-2" aria-label={`Servers of ${g.label}`}>
        {servers.map((s) => (
          <ServerCard key={s.id} server={s} items={items.filter((i) => i.serverId === s.id)} other={other.filter((o) => o.serverId === s.id && match(o.name))} w={w} sel={sel} setSel={setSel} grp={grp} reload={reload} />
        ))}
        {!servers.length && <li className="text-sm text-muted-foreground">No server here yet.</li>}
      </ul>
    </div>
  );
}

function ServerCard({ server: s, items, other, w, sel, setSel, grp, reload }: { server: Server; items: Item[]; other: Other[]; w: Workspace; sel: Selection; setSel: (s: Selection) => void; grp: (i: Item) => string; reload: () => void }) {
  const n = items.filter((i) => sel.checked(i, grp(i))).length;
  const r = rollup(items);
  const s3 = items.reduce((m, i) => m + (i.storedBytes ?? 0), 0);
  const onServer = items.reduce((m, i) => m + (i.size ?? 0), 0);
  return (
    <li className="flex min-w-0 flex-col rounded-[14px] border bg-sidebar">
      <div className="flex flex-wrap items-start gap-3 border-b px-4 py-3">
        <TriBox label={`Tick all of ${s.name}`} state={stateOf(n, items.length)} disabled={!items.length} onChange={(on) => setSel(sel.toggleServer(s.id, on, items))} />
        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-card text-muted-foreground ring-1 ring-border">{s.id === OPSX ? <ShieldCheck className="size-4" /> : s.provider === "aws" ? <Cloud className="size-4" /> : <ServerIcon className="size-4" />}</span>
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium text-foreground">{s.name}</p>
          <p className="truncate text-xs text-muted-foreground">
            {s.id === OPSX ? "This OpsX: its database, settings and evidence" : [s.os, s.arch, s.provider && s.provider !== "unknown" ? s.provider.toUpperCase() : null, s.environment, s.discoveredAt ? `discovered ${agoText(s.discoveredAt)}` : null].filter(Boolean).join(" · ")}
          </p>
        </div>
        <div className="text-right text-xs">
          <Pill state={r.state} label={r.text} />
          <p className="mt-0.5 font-mono text-muted-foreground tabular-nums">{bytes(onServer)} on server · {bytes(s3)} in S3</p>
        </div>
      </div>
      {s.problems.length > 0 && <div className="space-y-0.5 border-b px-4 py-2">{s.problems.map((p) => <p key={p} className="text-[13px] text-status-warn">{p}</p>)}</div>}
      <div className="flex flex-col py-1">
        {w.categories.map((c) => {
          const list = items.filter((i) => i.category === c.id);
          if (!list.length) return null;
          return (
            <div key={c.id} className="py-1">
              <p className="flex items-center gap-2 px-4 pt-1.5 pb-1 text-[11px] font-semibold tracking-[0.06em] text-muted-foreground uppercase">
                {c.label} <span className="font-mono font-normal tabular-nums">{list.length}</span>
              </p>
              {list.map((i) => <ItemLine key={i.key} it={i} checked={sel.checked(i, grp(i))} onToggle={() => setSel(sel.toggleItem(i, grp(i)))} reload={reload} />)}
            </div>
          );
        })}
        {!items.length && <p className="px-4 py-3 text-sm text-muted-foreground">{s.discovery === "done" ? "Nothing to back up was found." : "Not discovered yet."}</p>}
      </div>
      {(other.length > 0 || s.id !== OPSX) && (
        <div className="mt-auto space-y-1 border-t px-4 py-2">
          {other.length > 0 && <OtherList list={other} />}
          {s.id !== OPSX && <AddPath serverId={s.id} reload={reload} />}
        </div>
      )}
    </li>
  );
}

function ItemLine({ it, checked, onToggle, reload }: { it: Item; checked: boolean; onToggle: () => void; reload: () => void }) {
  const [open, setOpen] = useState(false);
  const p = (it.job?.progress ?? {}) as Record<string, unknown>;
  return (
    <div className={cn("transition-colors duration-(--dur-1)", checked && "bg-primary/[0.05]")}>
      <div className="grid grid-cols-[16px_minmax(0,1fr)_auto] items-center gap-x-3 px-4 py-1.5 hover:bg-accent/50">
        <input type="checkbox" className="size-4 accent-primary" checked={checked} onChange={onToggle} aria-label={it.name} />
        <button type="button" className="group/it flex min-w-0 items-center gap-1.5 text-left text-sm text-foreground" aria-expanded={open} onClick={() => setOpen(!open)}>
          <span className="min-w-0 truncate group-hover/it:underline group-hover/it:underline-offset-4" title={it.name}>{it.name}</span>
          {!it.consistent && <span className="shrink-0 text-xs text-muted-foreground">· files only</span>}
          <ChevronDown className={cn("size-3.5 shrink-0 text-muted-foreground transition-transform duration-(--dur-2) ease-(--ease-out)", !open && "-rotate-90")} />
        </button>
        <span className="flex items-center gap-3 text-xs text-muted-foreground tabular-nums">
          {it.status.state === "saving" && p.bytesIn != null && <span>{bytes(Number(p.bytesIn))}{p.bytesTotal ? ` of ${bytes(Number(p.bytesTotal))}` : ""}</span>}
          <span className="hidden font-mono sm:inline" title="On the server · in S3">{it.size != null ? bytes(it.size) : "—"} · {it.storedBytes != null ? bytes(it.storedBytes) : "—"}</span>
          <Pill state={it.status.state} label={it.lastGoodAt && good(it.status.state) ? `saved ${agoText(it.lastGoodAt)}` : it.status.label} />
        </span>
      </div>
      {open && <ItemDetails it={it} reload={reload} />}
    </div>
  );
}

// ---- Storage ------------------------------------------------------------------------------------------------------------

function StorageView({ b, error, groups }: { b: Breakdown | null; error: unknown; groups: Array<{ id: string; label: string }> }) {
  const [owner, setOwner] = useState<string | null>(null);
  if (error) return <ErrorBlock error={error} what="the storage measurements" />;
  if (!b) return <LoadingBlock rows={5} />;
  const t = b.total;
  const original = b.owners.reduce((m, o) => m + o.originalBytes, 0);
  const days = [...new Set(b.growth.map((g) => g.day))].sort();
  const byDay = (o?: string) => days.map((day) => ({ t: new Date(`${day}T00:00:00Z`).getTime(), v: b.growth.filter((g) => g.day === day && (!o || g.owner === o)).reduce((m, g) => m + g.bytes, 0) / 1e9 }));
  const repos = b.repositories.filter((r) => !owner || r.owner.id === owner);
  const label = (id: string) => b.owners.find((o) => o.id === id)?.label ?? groups.find((g) => g.id === id)?.label ?? id;
  if (!b.repositories.length)
    return <EmptyNote title="Nothing stored in S3 yet">The first backup creates its repository in your bucket; OpsX measures it straight after and every day.</EmptyNote>;
  return (
    <div className="space-y-5">
      <KpiStrip>
        <Kpi label="Stored in S3" value={bytes(t.s3Bytes)} note={`measured in the bucket, every version${t.unmeasured ? ` · ${t.unmeasured} not measured yet` : ""}`} />
        <Kpi label="Estimated cost" value={money(t.estimatedMonthlyCost)} unit="a month" note={`S3 Standard at $${t.priceGbMonth}/GB-month; requests not included`} />
        <Kpi label="Original size" value={bytes(original)} note={original && t.s3Bytes ? `one copy of everything; S3 holds ${(t.s3Bytes / original).toFixed(2)}× that with all kept versions` : "newest complete backup of each item"} />
        <Kpi label="Backups kept" value={t.backups} note={`${t.repositories} repositor${t.repositories === 1 ? "y" : "ies"} · newest complete ${t.lastGoodAt ? agoText(t.lastGoodAt) : "—"}`} />
      </KpiStrip>
      <div className="grid gap-5 xl:grid-cols-5">
        <section className="rounded-[14px] border bg-sidebar p-4 xl:col-span-3" aria-label="Storage over time">
          <p className="font-heading text-base font-medium">Growth{owner ? ` · ${label(owner)}` : ""}</p>
          <p className="mb-3 text-xs text-muted-foreground">One measurement a day, GB in S3. {days.length < 2 ? `Growth shows from the second day of measurements (first: ${days[0] ?? "none yet"}).` : `${days.length} days measured.`}</p>
          {days.length >= 2 ? <LineChart label="Stored in S3 per day" unit="GB" height={180} series={[{ name: owner ? label(owner) : "Everything", tone: "primary", points: byDay(owner ?? undefined) }]} /> : (
            <div className="grid h-[180px] place-items-center rounded-lg border border-dashed text-sm text-muted-foreground">{days.length ? `${bytes(byDay(owner ?? undefined)[0]!.v * 1e9)} on ${days[0]}` : "No measurement yet"}</div>
          )}
        </section>
        <section className="rounded-[14px] border bg-sidebar p-4 xl:col-span-2" aria-label="By customer">
          <p className="font-heading text-base font-medium">By customer</p>
          <p className="mb-3 text-xs text-muted-foreground">Select one to see its servers and applications below.</p>
          <BarList
            label="S3 storage by customer"
            selected={owner}
            onSelect={setOwner}
            items={b.owners.map((o) => ({ key: o.id, label: o.label, value: o.s3Bytes, text: bytes(o.s3Bytes), sub: `${money(o.estimatedMonthlyCost)}/month · ${o.servers} server${o.servers === 1 ? "" : "s"} · ${o.backups} backups`, tone: "info" as Tone }))}
          />
        </section>
      </div>
      <section className="overflow-hidden rounded-[14px] border bg-sidebar" aria-label="By server and application">
        <div className="flex flex-wrap items-center gap-2 px-4 pt-4 pb-3">
          <p className="font-heading text-base font-medium">By server and application{owner ? ` · ${label(owner)}` : ""}</p>
          {owner && <Button size="xs" variant="ghost" onClick={() => setOwner(null)}><X className="size-3.5" /> All</Button>}
          <p className="w-full text-xs text-muted-foreground"><Explain>{"In S3 is what the bucket holds for the application, every version included; Restic's own figure is the deduplicated, compressed data it keeps. Original is the newest complete backup before deduplication. Nothing is counted twice: each application has its own repository."}</Explain></p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-y bg-card/60 text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-4 py-2 font-medium">Server · application</th>
                <th className="px-3 py-2 font-medium">Customer</th>
                <th className="px-3 py-2 text-right font-medium">In S3</th>
                <th className="px-3 py-2 text-right font-medium">Restic data</th>
                <th className="px-3 py-2 text-right font-medium">Original</th>
                <th className="px-3 py-2 text-right font-medium">Backups</th>
                <th className="px-4 py-2 font-medium">Newest complete</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {repos.map((r) => (
                <tr key={r.id} className="hover:bg-accent/40">
                  <td className="max-w-[340px] px-4 py-2"><span className="block truncate font-medium text-foreground">{r.server}</span><span className="block truncate font-mono text-xs text-muted-foreground" title={r.appKey}>{r.appKey}{r.retired ? " · no longer used" : ""}</span></td>
                  <td className="px-3 py-2 text-muted-foreground">{r.owner.label}</td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums" title={r.measureError ?? (r.measuredAt ? `measured ${when(r.measuredAt)}` : undefined)}>{r.s3Bytes != null ? bytes(r.s3Bytes) : r.measureError ? "error" : "—"}</td>
                  <td className="px-3 py-2 text-right font-mono text-muted-foreground tabular-nums">{r.resticBytes != null ? bytes(r.resticBytes) : "—"}</td>
                  <td className="px-3 py-2 text-right font-mono text-muted-foreground tabular-nums">{r.originalBytes != null ? bytes(r.originalBytes) : "—"}</td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums">{r.backups}</td>
                  <td className="px-4 py-2 text-muted-foreground">{r.lastGoodAt ? agoText(r.lastGoodAt) : "none"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section className="rounded-[14px] border bg-sidebar p-4" aria-label="Versions and retention">
        <p className="font-heading text-base font-medium">Versions and retention</p>
        <ul className="mt-2 grid gap-x-8 gap-y-1.5 text-[13px] md:grid-cols-2">
          {b.retention.policies.map((p) => <li key={p.name}><HardDrive className="mr-1.5 inline size-3.5 text-muted-foreground" />{p.name}: keeps the newest {p.keepLast} backup{p.keepLast === 1 ? "" : "s"}{p.state !== "active" ? ` (${p.state})` : ""}</li>)}
          <li>Older S3 object versions are removed by the bucket after {b.retention.olderVersionsDays} days; nobody can delete a version by request.</li>
          <li>Leftovers of failed or cancelled runs are forgotten {b.retention.orphansAfterDays} day later by the daily upkeep.</li>
          <li>The newest usable backup of an item is always kept, whatever happens to later runs.</li>
          <li>Measured {t.oldestMeasurement ? `since ${when(t.oldestMeasurement)} at the oldest` : "after each backup"}; every repository again each day.</li>
        </ul>
      </section>
    </div>
  );
}

// ---- Shared parts ------------------------------------------------------------------------------------------------------

function Note({ tone, children, onClose }: { tone: Tone; children: ReactNode; onClose?: () => void }) {
  return (
    <div className="flex items-start gap-2 rounded-lg border px-3 py-2 text-sm">
      <StatusIcon tone={tone} className="mt-0.5" /><span className="min-w-0 flex-1">{children}</span>
      {onClose && <button type="button" aria-label="Close" onClick={onClose}><X className="size-4" /></button>}
    </div>
  );
}

function SetupNote({ w, reload }: { w: Workspace; reload: () => void }) {
  return (
    <Note tone="warn">
      Before the first backup: {!w.setup.storage?.tested ? "connect the S3 bucket (OpsX's connection command, then Test in Settings)" : null}
      {!w.setup.storage?.tested && !w.setup.primaryKey ? " and " : null}
      {!w.setup.primaryKey ? "make a recovery key (Settings › Recovery keys: one click, in your browser; keep the file safe)" : null}. This is done once.
      <button type="button" className="ml-2 underline" onClick={reload}>Check again</button>
    </Note>
  );
}

function Options({ type, setType, secrets, setSecrets, decider }: { type: string; setType: (t: string) => void; secrets: boolean; setSecrets: (b: boolean) => void; decider: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="relative">
      <Button size="sm" variant="ghost" aria-expanded={open} onClick={() => setOpen(!open)}>{type === "complete" ? "Everything" : type === "config" ? "Configuration only" : "Data only"}{secrets ? " + secrets" : ""} <ChevronDown className="size-3.5" /></Button>
      {open && (
        <div className="absolute right-0 z-20 mt-1 w-72 space-y-2 rounded-lg border bg-popover p-3 text-sm shadow-md">
          <label className="flex flex-col gap-1">What to save
            <select className={fieldCls} value={type} onChange={(e) => setType(e.target.value)}>
              <option value="complete">Everything (configuration and data)</option><option value="config">Configuration only</option><option value="data">Data only</option>
            </select>
          </label>
          <label className={cn("flex items-start gap-2", !decider && "opacity-60")}>
            <input type="checkbox" className="mt-1" disabled={!decider} checked={secrets} onChange={(e) => setSecrets(e.target.checked)} />
            <span>Include secrets (keys, credential files), encrypted. {decider ? "Needs your password." : "Only a SOC lead or admin."}</span>
          </label>
          <Button size="xs" variant="ghost" onClick={() => setOpen(false)}>Done</Button>
        </div>
      )}
    </span>
  );
}

function ItemDetails({ it, reload }: { it: Item; reload: () => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const job = it.job;
  const lines: Array<[string, ReactNode]> = [
    ["Status", it.status.why],
    ["How it's saved", `${it.method}${it.consistent ? "" : " — OpsX doesn't know this program's consistency needs; the files are copied as they are"}`],
    ...(it.contains.length ? [["Includes", it.contains.join(", ")] as [string, ReactNode]] : []),
    ...(it.size != null ? [["Size on the server", bytes(it.size)] as [string, ReactNode]] : []),
    ...(it.lastAt ? [["Last backup", `${when(it.lastAt)}${it.lastGoodAt && it.lastGoodAt !== it.lastAt ? ` (last complete one ${when(it.lastGoodAt)})` : ""}`] as [string, ReactNode]] : []),
    ...(it.schedules.length ? [["Schedules", it.schedules.join(", ")] as [string, ReactNode]] : []),
    ...(it.notes.length ? [["Notes", it.notes.join(" ")] as [string, ReactNode]] : []),
  ];
  return (
    <div className="space-y-2 px-4 pb-3 pl-11 text-[13px]">
      <dl className="grid gap-x-4 gap-y-1 rounded-[10px] border bg-card px-3 py-2.5 sm:grid-cols-[10rem_1fr]">{lines.map(([kk, v]) => <Fragment key={kk}><dt className="text-muted-foreground">{kk}</dt><dd>{v}</dd></Fragment>)}</dl>
      {it.missing.length > 0 && (
        <div><p className="font-medium text-status-warn">Not in the last backup</p><ul className="list-disc pl-4">{it.missing.map((m) => <li key={m.name}><span className="font-medium">{m.name}</span>: {m.detail}</li>)}</ul></div>
      )}
      {job && ["failed", "interrupted"].includes(job.state) && job.error && <p className="text-status-bad">Last run: {job.error}</p>}
      <ErrorBlock error={err} what="the action" />
      <div className="flex flex-wrap gap-2">
        {job?.state === "interrupted" && <Button size="xs" disabled={busy} onClick={() => { setBusy(true); api.post(`/recovery/jobs/${job.id}/continue`).then(reload, setErr).finally(() => setBusy(false)); }}>Continue it</Button>}
        {job && ["pending_approval", "approved", "preparing", "running", "interrupted"].includes(job.state) && (
          <Button size="xs" variant="outline" disabled={busy} onClick={() => { setBusy(true); api.post(`/recovery/jobs/${job.id}/cancel`).then(reload, setErr).finally(() => setBusy(false)); }}>Stop</Button>
        )}
      </div>
    </div>
  );
}

function OtherList({ list }: { list: Other[] }) {
  const word = { excluded: "Left out (secret)", needs_method: "Needs its own tool", unknown: "Not recognised" } as const;
  return (
    <Disclose title={`Not saved as files (${list.length})`}>
      <p className="mb-1 text-xs text-muted-foreground"><Explain>{"Listed so nothing is hidden. Secrets go in only when a SOC lead or admin includes them; programs that need their own tool can't be copied consistently while running; unknown programs can be saved through their folders (Files and directories) or recognised with a signature (Settings)."}</Explain></p>
      <ul className="text-xs">{list.map((o) => <li key={`${o.kind}${o.name}`} className="py-0.5"><span className="font-medium">{o.name}</span> — {word[o.state]}: {o.why}</li>)}</ul>
    </Disclose>
  );
}

function AddPath({ serverId, reload }: { serverId: string; reload: () => void }) {
  const [open, setOpen] = useState(false);
  const [path, setPath] = useState("");
  const [err, setErr] = useState<unknown>(null);
  if (!open)
    return (
      <div>
        <Button size="sm" variant="ghost" className="h-7 text-muted-foreground" onClick={() => setOpen(true)}><Plus className="size-3.5" />Add a folder or file</Button>
      </div>
    );
  return (
    <div className="flex flex-wrap items-center gap-2 text-[13px]">
      <Input className="h-7 w-72" placeholder="/opt/myapp/data or /etc/myapp.conf" value={path} onChange={(e) => setPath(e.target.value)} aria-label="Path" />
      <Button size="xs" disabled={!path.startsWith("/")} onClick={() => api.post(`/recovery/servers/${serverId}/paths`, { path }).then(() => { setOpen(false); setPath(""); reload(); }, setErr)}>Add</Button>
      <Button size="xs" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
      <ErrorBlock error={err} what="the path" />
    </div>
  );
}

// ---- Schedules ----------------------------------------------------------------------------------------------------------

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const whenText = (s: Schedule["schedule"]) =>
  s.kind === "interval" ? `every ${s.everyHours} h` : `${s.kind === "daily" ? "daily" : s.kind === "weekly" ? (s.weekdays ?? []).map((d) => DAYS[d - 1]).join(", ") : `on day ${(s.monthDays ?? []).join(", ")} of each month`} at ${(s.times ?? []).join(", ")} ${s.tz}`;

function ScheduleForm({ sel, editing, type, secrets, decider, onDone, onCancel }: { sel: Selection; editing: Schedule | null; type: string; secrets: boolean; decider: boolean;
  onDone: (text: string) => void; onCancel: () => void }) {
  const s0 = editing?.schedule;
  const [f, setF] = useState({ name: editing?.name ?? "", kind: s0?.kind ?? "daily", times: (s0?.times ?? ["02:00"]).join(", "), weekdays: s0?.weekdays ?? [7], monthDays: (s0?.monthDays ?? [1]).join(", "),
    everyHours: s0?.everyHours ?? 6, tz: s0?.tz ?? (Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"), keepLast: editing?.keepLast ?? 7 });
  const [pw, setPw] = useState("");
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const set = (p: Partial<typeof f>) => setF({ ...f, ...p });
  const withSecrets = secrets;
  const save = async () => {
    setBusy(true); setErr(null);
    const body = { name: f.name || undefined, selection: sel.s, backupType: type, keepLast: f.keepLast, includeSecrets: withSecrets, ...(withSecrets ? { password: pw } : {}),
      schedule: f.kind === "interval" ? { kind: "interval", everyHours: f.everyHours, tz: f.tz }
        : { kind: f.kind, times: f.times.split(",").map((t) => t.trim()).filter(Boolean), tz: f.tz, ...(f.kind === "weekly" ? { weekdays: f.weekdays } : {}), ...(f.kind === "monthly" ? { monthDays: f.monthDays.split(",").map(Number) } : {}) } };
    try {
      const r = editing ? await api.put<{ nextRunAt: string | null }>(`/recovery/schedules/${editing.id}`, body) : await api.post<{ nextRunAt: string | null }>("/recovery/schedules", body);
      onDone(`Schedule saved. Next run ${r.nextRunAt ? when(r.nextRunAt) : "when resumed"}. What appears later inside what you ticked is included automatically.`);
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="space-y-3 rounded-xl border bg-card p-4 text-sm" aria-label="Schedule">
      <p className="font-medium">{editing ? `Edit "${editing.name}"` : "Save a schedule for what is ticked"}</p>
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1">How often
          <select className={fieldCls} value={f.kind} onChange={(e) => set({ kind: e.target.value })}><option value="daily">Daily</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option><option value="interval">Every few hours</option></select>
        </label>
        {f.kind === "interval"
          ? <label className="flex flex-col gap-1">Every (hours)<Input className="h-8 w-24" type="number" min={1} max={720} value={f.everyHours} onChange={(e) => set({ everyHours: Number(e.target.value) })} /></label>
          : <label className="flex flex-col gap-1">At (HH:MM)<Input className="h-8 w-32" value={f.times} onChange={(e) => set({ times: e.target.value })} /></label>}
        {f.kind === "weekly" && <fieldset className="flex flex-wrap gap-2"><legend className="mb-1">On</legend>{DAYS.map((d, i) => <label key={d} className="flex items-center gap-1"><input type="checkbox" checked={f.weekdays.includes(i + 1)} onChange={(e) => set({ weekdays: e.target.checked ? [...f.weekdays, i + 1] : f.weekdays.filter((x) => x !== i + 1) })} />{d}</label>)}</fieldset>}
        {f.kind === "monthly" && <label className="flex flex-col gap-1">Day(s) of the month<Input className="h-8 w-28" value={f.monthDays} onChange={(e) => set({ monthDays: e.target.value })} /></label>}
        <label className="flex flex-col gap-1">Time zone<Input className="h-8 w-44" value={f.tz} onChange={(e) => set({ tz: e.target.value })} /></label>
        <label className="flex flex-col gap-1">Keep<span className="flex items-center gap-1"><Input className="h-8 w-20" type="number" min={1} max={365} value={f.keepLast} onChange={(e) => set({ keepLast: Number(e.target.value) })} />copies</span></label>
        <label className="flex flex-col gap-1">Name (optional)<Input className="h-8 w-48" value={f.name} onChange={(e) => set({ name: e.target.value })} placeholder="Nightly" /></label>
        {withSecrets && decider && <label className="flex flex-col gap-1">Your password (secrets)<Input type="password" className="h-8 w-40" value={pw} onChange={(e) => setPw(e.target.value)} /></label>}
      </div>
      <p className="text-xs text-muted-foreground"><Explain>{"The newest usable copy is always kept, whatever happens to later runs. Failed runs are retried; one backup per server runs at a time."}</Explain></p>
      <ErrorBlock error={err} what="the schedule" />
      <div className="flex gap-2"><Button size="sm" disabled={busy} onClick={() => void save()}>{editing ? "Save changes" : "Save schedule"}</Button><Button size="sm" variant="ghost" onClick={onCancel}>Cancel</Button></div>
    </section>
  );
}

function Schedules({ list, reload, edit }: { list: Schedule[]; reload: () => void; edit: (s: Schedule) => void }) {
  const [err, setErr] = useState<unknown>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const act = (f: () => Promise<unknown>, done?: string) => f().then(() => { setMsg(done ?? null); reload(); }, setErr);
  if (!list.length) return <p className="text-sm text-muted-foreground">No schedule yet: tick what to keep, then Save schedule.</p>;
  return (
    <div className="space-y-2">
      <ErrorBlock error={err} what="the schedule" />
      {msg && <p className="text-sm">{msg}</p>}
      <ul className="divide-y text-sm">
        {list.map((s) => (
          <li key={s.id} className="flex flex-wrap items-center gap-2 py-2">
            <Pill state={s.state === "active" ? "saved" : "not_saved"} label={s.state === "active" ? "On" : s.state === "waiting" ? "Waiting for approval" : "Paused"} />
            <span className="font-medium">{s.name}</span>
            <span className="text-muted-foreground">{whenText(s.schedule)} · {s.covers} item(s) · keep {s.keepLast}{s.includeSecrets ? " · with secrets" : ""}{s.nextRunAt ? ` · next ${when(s.nextRunAt)}` : ""}{s.lastRunAt ? ` · last ${agoText(s.lastRunAt)}${s.lastState ? ` (${s.lastState})` : ""}` : ""}</span>
            <span className="ml-auto flex gap-1">
              <Button size="xs" variant="outline" onClick={() => act(() => api.post(`/recovery/schedules/${s.id}/run`), "Started.")}>Run now</Button>
              <Button size="xs" variant="ghost" onClick={() => edit(s)}>Edit</Button>
              <Button size="xs" variant="ghost" onClick={() => act(() => api.post(`/recovery/schedules/${s.id}/state`, { state: s.state === "active" ? "paused" : "active" }))}>{s.state === "active" ? "Pause" : "Resume"}</Button>
              <Button size="xs" variant="ghost" onClick={() => { if (window.confirm(`Remove the schedule "${s.name}"? Its backups stay.`)) void act(() => api.del(`/recovery/schedules/${s.id}`), "Removed; its backups stay."); }}>Remove</Button>
            </span>
            {s.skipped.length > 0 && <p className="w-full text-xs text-status-warn">Not covered now: {s.skipped.slice(0, 4).map((x) => `${x.serverName}${x.key ? ` ${x.key}` : ""} (${x.why})`).join("; ")}</p>}
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---- Settings -----------------------------------------------------------------------------------------------------------

interface Sig { id: string; name: string; match: { exe?: string; image?: string; unit?: string }; category: string; method: string; builtin: boolean }

function Settings({ w, reload }: { w: Workspace; reload: () => void }) {
  const admin = useAuth().me?.user.role === "admin";
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<unknown>(null);
  return (
    <div className="space-y-4">
      <StoragePanel />
      <KeysPanel />
      <section className="space-y-2 text-sm">
        <p className="font-medium">Discovery</p>
        <p className="text-muted-foreground"><Explain>{"Every server with the agent is discovered again each day on its own; new servers and applications appear in the tree. Run the connection command on a new server to add it."}</Explain></p>
        <Button size="sm" variant="outline" onClick={() => api.post<{ started: number }>("/recovery/environment/discover").then((r) => { setMsg(`Discovering ${r.started} server(s), one after another.`); reload(); }, setErr)}>Discover everything now</Button>
        {msg && <p>{msg}</p>}
        <ErrorBlock error={err} what="the discovery" />
        {w.notConnected.length > 0 && <p className="text-status-warn">Without the agent (not discovered): {w.notConnected.map((s) => s.name).join(", ")}.</p>}
      </section>
      <SignaturesPanel admin={admin} />
    </div>
  );
}

function SignaturesPanel({ admin }: { admin: boolean }) {
  const d = useLoad(() => api.get<Sig[]>("/recovery/signatures"), []);
  const [f, setF] = useState({ name: "", exe: "", image: "", method: "files", category: "application" });
  const [err, setErr] = useState<unknown>(null);
  const mine = (d.data ?? []).filter((s) => !s.builtin);
  return (
    <section className="space-y-2 text-sm">
      <p className="font-medium">Program signatures</p>
      <p className="text-muted-foreground"><Explain>{`How OpsX recognises a program it finds running, and whether a live copy of its files is safe. ${(d.data ?? []).length - mine.length} built in${mine.length ? `, ${mine.length} of yours` : ""}.`}</Explain></p>
      <ul className="text-xs">{mine.map((s) => <li key={s.id}>{s.name} · {Object.values(s.match).filter(Boolean).join(", ")} · {s.method}{admin && <button type="button" className="ml-2 underline" onClick={() => api.del(`/recovery/signatures/${s.id}`).then(d.reload, setErr)}>remove</button>}</li>)}</ul>
      {admin && (
        <div className="flex flex-wrap items-end gap-2 text-xs">
          <Input className="h-7 w-36" placeholder="Name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
          <Input className="h-7 w-40" placeholder="Program path (regex)" value={f.exe} onChange={(e) => setF({ ...f, exe: e.target.value })} />
          <Input className="h-7 w-40" placeholder="Container image (regex)" value={f.image} onChange={(e) => setF({ ...f, image: e.target.value })} />
          <select className={fieldCls} value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })}><option value="files">Live copy is safe</option><option value="maintenance">Only when stopped</option><option value="none">Keeps nothing</option></select>
          <Button size="xs" disabled={f.name.length < 2 || (!f.exe && !f.image)} onClick={() => api.post("/recovery/signatures", { name: f.name, match: { exe: f.exe, image: f.image }, method: f.method, category: f.category }).then(() => { setF({ ...f, name: "", exe: "", image: "" }); d.reload(); }, setErr)}>Add</Button>
        </div>
      )}
      <ErrorBlock error={err} what="the signature" />
    </section>
  );
}
