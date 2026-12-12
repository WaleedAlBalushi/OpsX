import { capAll, useReportFacts } from "../report/source";
import { Fragment, useEffect, useMemo, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { ArrowLeft, Boxes, Building2, ChevronDown, ChevronRight, Cloud, DatabaseBackup, Network, Plus, Server as ServerIcon, ShieldCheck, X } from "lucide-react";
import { api, when } from "../../api";
import { useAuth } from "../../auth";
import { useLoad } from "../../ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { EmptyNote, ErrorBlock, Kpi, KpiStrip, LinkTabs, LoadingBlock } from "../page";
import { agoText, StatusIcon, type Tone } from "../status";
import { Disclose } from "../aws/kit";
import { fieldCls } from "./SplunkConfig";
import { bytes } from "./RecoveryExport";
import { Explain } from "../explain";
import { SendToManagerButton } from "../send-to-manager";
import { Glyph, PartsBar, Pill } from "../workspace";
import { attention, byGroup, good, money, OPSX, TONE, WORD, type Breakdown, type Item, type Other, type Schedule, type Sel, type Server, type State, type Workspace } from "../recovery/types";
import { StorageView } from "../recovery/storage-view";
import { ScheduleCards, ScheduleForm } from "../recovery/schedules";
import { ActivityView } from "../recovery/history";
import { NotConnected, SettingsView } from "../recovery/settings";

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

const OPSX_SERVER: Server = { id: OPSX, name: "OpsX", group: "internal", customer: null, environment: null, os: null, arch: null, provider: null, agentVersion: null, discoveredAt: null, discovery: "done", problems: [], ready: true };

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

function StatePill({ state, label }: { state: State; label: string }) {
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
  const [fromTicks, setFromTicks] = useState(false);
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

  useReportFacts({ title: { environment: "Backup coverage", storage: "Backup storage", schedules: "Backup schedules", activity: "Backup activity and history", settings: "Recovery settings" }[view] ?? "Recovery", kind: "Recovery & Portability",
    summary: w
      ? {
          text: `${w.items.filter((i) => good(i.status.state)).length} of ${w.items.length} discovered items have a usable backup`,
          s: w.items.some((i) => i.status.state === "failed") ? "bad" : !w.items.length ? "unk" : w.items.every((i) => good(i.status.state)) ? "ok" : "warn",
          sub: w.notConnected.length ? `${w.notConnected.length} servers have no recovery agent, so what they hold is unknown.` : undefined,
        }
      : undefined,
    // The cards fold each server's items away; the report lists every one, what isn't protected first.
    after: () => {
      if (view !== "environment" || !w) return [];
      const rank = (i: Item) => (attention(i.status.state) ? 0 : good(i.status.state) ? 2 : 1);
      return [
        {
          title: "Every item",
          note: `${w.items.length} discovered on ${w.servers.length} server${w.servers.length === 1 ? "" : "s"}, what needs attention first.`,
          blocks: [
            {
              k: "table",
              head: ["Item", "Server", "Owner", "Backup", "Last good backup", "In S3"],
              rows: [...w.items].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name)).map((i) => {
                const sv = w.servers.find((x) => x.id === i.serverId);
                return [i.name, i.serverId === OPSX ? "OpsX" : (sv?.name ?? "Unknown"), w.groups.find((g) => g.id === (i.serverId === OPSX ? "internal" : sv?.group))?.label ?? "Unassigned", { t: WORD[i.status.state], s: TONE[i.status.state], ...(i.status.why ? { sub: i.status.why } : {}) }, i.lastGoodAt ? when(i.lastGoodAt) : "None", i.storedBytes === null ? "Not measured" : bytes(i.storedBytes)];
              }),
            },
          ],
        },
      ];
    },
  });
  const viewTo = (v: string) => {
    const n = new URLSearchParams(sp);
    n.delete("group");
    if (v === "environment") {
      n.delete("view");
      if (openGroup) n.set("group", openGroup);
    } else n.set("view", v);
    return `/recovery${n.size ? `?${n}` : ""}`;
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

      <div className="flex flex-col gap-3">
        <LinkTabs
          label="Recovery views"
          tabs={VIEWS.map(([v, label]) => ({
            label,
            to: viewTo(v),
            active: view === v,
            extra:
              v === "schedules" && w.schedules.length > 0 ? <span className="ml-1.5 font-mono text-xs text-muted-foreground tabular-nums">{w.schedules.length}</span>
              : v === "activity" && live ? <span className="ml-1.5 inline-block size-1.5 rounded-full bg-status-info align-middle" aria-label="running" />
              : undefined,
          }))}
        />
        {view === "environment" && (
          <Button size="sm" variant="outline" className="self-end" disabled={busy || !w.setup.ready || !w.items.length} onClick={() => void backUp({ all: true })} title="Every discovered item, now">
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
            <Button size="sm" variant="outline" disabled={busy || sel.isEmpty()} onClick={() => { setEditing(null); setFromTicks(true); setScheduling(true); }}>Save schedule</Button>
            {!sel.isEmpty() && (
              <SendToManagerButton target={() => ({ kind: "proposed", title: `Back up ${picked.length} item(s) on ${pickedServers.size} server(s)`, context: { action: "recovery.backup", details: { items: picked.slice(0, 20).map((i) => i.name), backupType: type, includeSecrets: secrets } } })} variant="ghost" />
            )}
            {!sel.isEmpty() && <Button size="sm" variant="ghost" onClick={() => { setSel(Selection.empty); setEditing(null); }}>Clear</Button>}
          </div>
          {openGroup && w.groups.some((g) => g.id === openGroup) ? (
            <GroupDetail w={w} id={openGroup} store={store.data ?? null} sel={sel} setSel={setSel} grp={grp} reload={d.reload} onBack={() => go({ group: null })} />
          ) : (
            <GroupCards w={w} store={store.data ?? null} sel={sel} setSel={setSel} grp={grp} open={(id) => go({ group: id })} />
          )}
        </>
      )}
      {view === "storage" && <StorageView b={store.data ?? null} error={store.error} items={w.items} />}
      {view === "schedules" && (
        <ScheduleCards w={w} reload={d.reload}
          onNew={() => { setEditing(null); setFromTicks(false); setScheduling(true); }}
          onEdit={(s) => { setEditing(s); setType(s.backupType); setSecrets(s.includeSecrets); setScheduling(true); }} />
      )}
      {view === "activity" && <ActivityView w={w} reload={d.reload} />}
      {view === "settings" && <SettingsView w={w} reload={d.reload} />}
      {scheduling && (
        <ScheduleForm key={editing?.id ?? (fromTicks ? "ticks" : "new")} open={scheduling} onOpenChange={(o) => { if (!o) { setScheduling(false); setEditing(null); } }} w={w}
          selection={editing ? null : fromTicks ? sel.s : null} editing={editing} type={type} secrets={secrets} decider={decider}
          onDone={(t) => { setScheduling(false); setEditing(null); setMsg({ tone: "ok", text: t }); d.reload(); }} />
      )}
    </div>
  );
}

// ---- Environment: one card per customer, shared infrastructure and OpsX ----------------------------------------------

function iconOf(id: string) {
  return id.startsWith("customer:") ? Building2 : id === "internal" ? ShieldCheck : id === "shared" ? Network : Boxes;
}

/** Saved, incomplete, failed and missing, each its own colour and count (part 3: they must read apart). */
function Coverage({ items }: { items: Item[] }) {
  const n = (f: (s: State) => boolean) => items.filter((i) => f(i.status.state)).length;
  const parts: Array<{ value: number; tone: Tone; label: string }> = [
    { value: n(good), tone: "ok", label: "Saved" },
    { value: n((s) => s === "saving"), tone: "info", label: "Saving" },
    { value: n((s) => s === "gaps" || s === "stale"), tone: "warn", label: "Incomplete or out of date" },
    { value: n((s) => s === "failed"), tone: "bad", label: "Failed" },
    { value: n((s) => s === "not_saved" || s === "scheduled"), tone: "unk", label: "Missing" },
  ];
  return (
    <div className="space-y-2">
      <PartsBar className="h-2" parts={parts} />
      <div className="flex flex-wrap gap-1.5">
        {parts.filter((p) => p.value > 0).map((p) => <Pill key={p.label} tone={p.tone}>{p.value} {p.label.toLowerCase()}</Pill>)}
        {!items.length && <span className="text-xs text-muted-foreground">Nothing discovered yet</span>}
      </div>
    </div>
  );
}

function GroupCards({ w, store, sel, setSel, grp, open }: { w: Workspace; store: Breakdown | null; sel: Selection; setSel: (s: Selection) => void; grp: (i: Item) => string; open: (id: string) => void }) {
  if (!w.servers.length && !w.items.length)
    return <EmptyNote title="Nothing discovered yet">Run OpsX's connection command on your servers: each one is then discovered on its own and appears here. OpsX itself can be backed up already.</EmptyNote>;
  const count = (l: Item[]) => l.filter((i) => sel.checked(i, grp(i))).length;
  return (
    <>
      <ul className="grid grid-cols-1 gap-4 md:grid-cols-2 2xl:grid-cols-3" aria-label="Environments">
        {[...w.groups].sort(byGroup).map((g) => {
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
                <Glyph icon={Icon} accent={g.id.startsWith("customer:") ? "customer" : g.id === "internal" ? "backup" : "neutral"} />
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
              {owner ? <p className="text-xs text-muted-foreground">About {money(owner.estimatedMonthlyCost)} a month in S3{bad ? <span className="text-status-warn"> · {bad} need{bad === 1 ? "s" : ""} attention</span> : null}{none ? ` · ${none} missing` : ""}</p> : null}
              <ChevronRight className="pointer-events-none absolute top-5 right-12 size-4 text-muted-foreground opacity-0 transition-opacity duration-(--dur-1) group-hover/card:opacity-100" aria-hidden />
            </li>
          );
        })}
      </ul>
      {w.notConnected.length > 0 && (
        <NotConnected list={w.notConnected} />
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
            {missing.slice(0, capAll(12)).map((i) => (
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
          <StatePill state={r.state} label={r.text} />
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
              <p className="flex items-center gap-2 px-4 pt-1.5 pb-1 text-xs font-medium text-muted-foreground">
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
          <StatePill state={it.status.state} label={it.lastGoodAt && good(it.status.state) ? `saved ${agoText(it.lastGoodAt)}` : it.status.label} />
        </span>
      </div>
      {open && <ItemDetails it={it} reload={reload} />}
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
