import { Fragment, useEffect, useMemo, useState, type ReactNode } from "react";
import { ChevronDown, ChevronRight, Copy, Plus, X } from "lucide-react";
import { api, when } from "../../api";
import { useAuth } from "../../auth";
import { useLoad } from "../../ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { EmptyNote, ErrorBlock, Kpi, KpiStrip, LoadingBlock } from "../page";
import { agoText, StatusIcon, type Tone } from "../status";
import { Disclose } from "../aws/kit";
import { fieldCls } from "./SplunkConfig";
import { bytes, JobsPanel, KeysPanel, PackagesPanel, StoragePanel, type JobRow } from "./RecoveryExport";
import { Explain } from "../explain";

// Recovery workspace (ADR-0026 amendments 1–2): Discover → Select → Save → Schedule → Monitor → Export or Retrieve. The environment
// as one tree: tick what to keep, then "Back up now" or "Save schedule". Each item shows one plain status; details,
// history, storage and settings open on demand. Owner API: /api/recovery/workspace, /backup, /schedules, /retrieve, /exports.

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
  notConnected: Array<{ id: string; name: string }>; schedules: Schedule[]; storage: { s3Bytes: number; estimatedMonthlyCost: number; unmeasuredRepositories: number; exportBytes: number };
  activity: JobRow[]; exports: ExportRow[];
}
interface ExportRow {
  id: string; name: string; prefix: string; state: string; as_of: string | null; keep_days: number; expires_at: string | null; requested_at: string; started_at: string | null;
  finished_at: string | null; bytes_planned: string; bytes_done: string; s3_bytes: string; progress: { item?: string } | null; not_included: Array<{ server: string; item: string; why: string }>;
  error: string | null; deleted_at: string | null; requested_by: string | null; items: number; items_done: number; failed: Array<{ label: string; error: string | null }>; incomplete: string[];
}

const TONE: Record<State, Tone> = { saving: "info", failed: "bad", gaps: "warn", checking: "info", stale: "warn", saved: "ok", scheduled: "unk", not_saved: "unk" };
const OPSX = "opsx";
const k = (serverId: string, key: string) => `${serverId}|${key}`;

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

export function RecoveryWorkspace() {
  const me = useAuth().me?.user;
  const decider = me?.role === "soc_lead" || me?.role === "admin";
  const d = useLoad(() => api.get<Workspace>("/recovery/workspace"), []);
  const [sel, setSel] = useState<Selection>(Selection.empty);
  const [panel, setPanel] = useState<null | "schedule" | "retrieve" | "export">(null);
  const [editing, setEditing] = useState<Schedule | null>(null);
  const [msg, setMsg] = useState<{ tone: Tone; text: ReactNode } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const [type, setType] = useState("complete");
  const [secrets, setSecrets] = useState(false);
  const [pw, setPw] = useState("");
  const w = d.data;
  const saving = !!w?.items.some((i) => i.status.state === "saving");
  const exporting = !!w?.exports.some((e) => ["queued", "running"].includes(e.state));
  const live = saving || exporting || !!w?.activity.some((j) => ["approved", "preparing", "running", "waiting"].includes(j.state));
  useEffect(() => {
    if (!live) return;
    const t = window.setInterval(() => d.reload(), 5000);
    return () => window.clearInterval(t);
  }, [live, d]);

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
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };
  const backUpNow = () => run(() => api.post<{ queued: number; skipped: Array<{ server: string; item: string | null; why: string }> }>("/recovery/backup",
    { selection: sel.s, backupType: type, includeSecrets: secrets, ...(secrets ? { password: pw } : {}) }), (r) => {
    const x = r as { queued: number; skipped: Array<{ server: string; item: string | null; why: string }> };
    return <>Started {x.queued} backup(s); they run one per server at a time.{x.skipped.length ? <> Not started: {x.skipped.slice(0, 4).map((s) => `${s.server}${s.item ? ` · ${s.item}` : ""}: ${s.why}`).join("; ")}{x.skipped.length > 4 ? "…" : ""}</> : null}</>;
  });

  if (d.error) return <ErrorBlock error={d.error} what="the recovery workspace" />;
  if (!w) return <LoadingBlock rows={6} />;
  // How it stands, as figures (owner review 11 Dec: one grey line was hard to read).
  const savedN = w.items.filter((i) => i.status.state === "saved" || i.status.state === "checking").length;
  const failingN = w.items.filter((i) => ["failed", "gaps", "stale"].includes(i.status.state)).length;
  const activeSchedules = w.schedules.filter((s) => s.state === "active");
  const nextRun = activeSchedules.map((s) => s.nextRunAt).filter((x): x is string => !!x).sort()[0] ?? null;
  return (
    <div className="space-y-5">
      <KpiStrip>
        <Kpi label="Saved" value={`${savedN}/${w.items.length}`} tone={!w.items.length ? undefined : failingN ? "warn" : savedN === w.items.length ? "ok" : "warn"} note={failingN ? `${failingN} failed, incomplete or out of date` : saving ? "saving now" : savedN === w.items.length && w.items.length ? "every discovered item has a usable backup" : "items without a usable backup yet"} />
        <Kpi label="In S3" value={bytes(w.storage.s3Bytes)} note={`about $${w.storage.estimatedMonthlyCost.toFixed(2)} a month${w.storage.exportBytes ? ` · exports ${bytes(w.storage.exportBytes)} more` : ""}`} />
        <Kpi label="Schedules" value={activeSchedules.length} unit={`of ${w.schedules.length} on`} note={nextRun ? `next run ${when(nextRun)}` : "none planned"} />
        <Kpi label="Servers" value={w.servers.length} unit="with the agent" tone={w.notConnected.length ? "warn" : undefined} note={w.notConnected.length ? `${w.notConnected.length} without the agent: not discovered` : "all discovered"} />
      </KpiStrip>
      {!w.setup.ready && <SetupNote w={w} reload={d.reload} />}

      {/* What is ticked, and what to do with it. */}
      <div className="sticky top-16 z-10 flex flex-wrap items-center gap-2 rounded-[14px] border bg-sidebar/95 px-4 py-3 backdrop-blur-sm">
        <span className="mr-auto flex items-center gap-2 text-sm">
          {sel.isEmpty() ? (
            <span className="text-muted-foreground">Tick what to keep, then back it up now or on a schedule</span>
          ) : (
            <>
              <span className="inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-primary px-2 font-mono text-xs font-medium text-primary-foreground tabular-nums">{picked.length}</span>
              <span>item{picked.length === 1 ? "" : "s"} on {pickedServers.size} server{pickedServers.size === 1 ? "" : "s"} ticked{sel.s.all ? <span className="text-muted-foreground"> · everything, also what appears later</span> : null}</span>
            </>
          )}
        </span>
        <Options type={type} setType={setType} secrets={secrets} setSecrets={setSecrets} decider={decider} />
        {secrets && <Input type="password" className="h-8 w-40" placeholder="Your password" value={pw} onChange={(e) => setPw(e.target.value)} aria-label="Password (secrets)" />}
        <Button size="sm" disabled={busy || sel.isEmpty() || !w.setup.ready || (secrets && !pw)} onClick={() => void backUpNow()}>Back up now</Button>
        <Button size="sm" variant="outline" disabled={busy || sel.isEmpty()} onClick={() => { setEditing(null); setPanel(panel === "schedule" ? null : "schedule"); }}>Save schedule</Button>
        {decider && <Button size="sm" variant="outline" disabled={busy || sel.isEmpty()} onClick={() => setPanel(panel === "retrieve" ? null : "retrieve")}>Retrieve</Button>}
        {decider && <Button size="sm" variant="outline" disabled={busy || sel.isEmpty()} onClick={() => setPanel(panel === "export" ? null : "export")}>Export to S3</Button>}
        {!sel.isEmpty() && <Button size="sm" variant="ghost" onClick={() => { setSel(Selection.empty); setEditing(null); }}>Clear</Button>}
      </div>
      <ErrorBlock error={err} what="the action" />
      {msg && <Note tone={msg.tone} onClose={() => setMsg(null)}>{msg.text}</Note>}
      {panel === "schedule" && <ScheduleForm sel={sel} editing={editing} type={type} secrets={secrets} decider={decider} onDone={(t) => { setPanel(null); setEditing(null); setMsg({ tone: "ok", text: t }); d.reload(); }} onCancel={() => { setPanel(null); setEditing(null); }} />}
      {panel === "retrieve" && <RetrievePanel sel={sel} onClose={() => setPanel(null)} />}
      {panel === "export" && <ExportPanel sel={sel} onClose={() => setPanel(null)} onStarted={(t) => { setPanel(null); setMsg({ tone: "ok", text: t }); d.reload(); }} />}

      {/* The environment. */}
      <Tree w={w} sel={sel} setSel={setSel} grp={grp} reload={d.reload} />

      {/* Everything else, folded. */}
      <h2 className="pt-2 font-heading text-base font-medium text-foreground">Activity, schedules and settings</h2>
      <Disclose title={`Activity${saving ? " — saving now" : ""}`} open={saving}><JobsPanel rows={w.activity} reload={d.reload} /></Disclose>
      {w.exports.length > 0 && <Disclose title={`Exports (${w.exports.filter((e) => !e.deleted_at).length})${exporting ? " — preparing now" : ""}`} open={exporting}><Exports list={w.exports} reload={d.reload} /></Disclose>}
      <Disclose title={`Schedules (${w.schedules.length})`}>
        <Schedules list={w.schedules} reload={d.reload} edit={(s) => { setSel(new Selection(s.selection)); setEditing(s); setType(s.backupType); setSecrets(s.includeSecrets); setPanel("schedule"); window.scrollTo({ top: 0, behavior: "smooth" }); }} />
      </Disclose>
      <Disclose title="History"><PackagesPanel bare /></Disclose>
      <Disclose title="Settings: storage, recovery keys, discovery, program signatures"><Settings w={w} reload={d.reload} /></Disclose>
    </div>
  );
}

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

// ---- The tree ---------------------------------------------------------------------------------------------------------

function Tree({ w, sel, setSel, grp, reload }: { w: Workspace; sel: Selection; setSel: (s: Selection) => void; grp: (i: Item) => string; reload: () => void }) {
  const [open, setOpen] = useState<Set<string>>(() => new Set(["all", ...w.groups.map((g) => g.id)]));
  const [text, setText] = useState("");
  const tog = (id: string) => setOpen((o) => { const n = new Set(o); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const match = (s: string) => !text || s.toLowerCase().includes(text.toLowerCase());
  const items = w.items.filter((i) => match(`${i.name} ${i.key} ${w.servers.find((s) => s.id === i.serverId)?.name ?? "OpsX"}`));
  const count = (l: Item[]) => l.filter((i) => sel.checked(i, grp(i))).length;
  return (
    <>
    {!w.servers.length && <EmptyNote title="No server discovered yet">Run OpsX's connection command on your servers: each one is then discovered on its own and appears here. OpsX itself can be backed up already.</EmptyNote>}
    <section className="overflow-hidden rounded-[14px] border bg-sidebar" aria-label="Environment">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b px-4 py-3">
        <TriBox label="Everything" state={stateOf(count(w.items), w.items.length)} onChange={(on) => setSel(sel.toggleAll(on))} />
        <span className="min-w-0">
          <span className="block font-heading text-base font-medium text-foreground">Everything</span>
          <span className="block text-xs text-muted-foreground">Current and future: new servers and applications are included as they are discovered</span>
        </span>
        <Input className="ml-auto h-9 w-full sm:w-72" placeholder="Find a server, application or path" value={text} onChange={(e) => setText(e.target.value)} aria-label="Find" />
      </div>
      <ul>
        {w.groups.map((g) => {
          const servers = w.servers.filter((s) => s.group === g.id);
          const gItems = items.filter((i) => grp(i) === g.id);
          const r = rollup(gItems);
          const isOpen = open.has(g.id) || !!text;
          return (
            <li key={g.id} className="border-b last:border-0">
              <Row depth={0} open={isOpen} onToggle={() => tog(g.id)}
                box={<TriBox label={g.label} state={stateOf(count(gItems), gItems.length)} onChange={(on) => setSel(sel.toggleGroup(g.id, on, servers.map((s) => s.id), w.items))} />}
                title={g.label} meta={<><Pill state={r.state} label={r.text} /><span className="text-xs text-muted-foreground">{servers.length + (g.id === "internal" ? 1 : 0)} server(s)</span></>} />
              {isOpen && (
                <ul>
                  {g.id === "internal" && (
                    <ServerNode key="opsx" server={{ id: OPSX, name: "OpsX", group: "internal", customer: null, environment: null, os: null, arch: null, provider: null, agentVersion: null, discoveredAt: null, discovery: "done", problems: [], ready: true }}
                      items={items.filter((i) => i.serverId === OPSX)} other={[]} w={w} sel={sel} setSel={setSel} grp={grp} open={open} tog={tog} reload={reload} forceOpen={!!text} />
                  )}
                  {servers.map((s) => (
                    <ServerNode key={s.id} server={s} items={items.filter((i) => i.serverId === s.id)} other={w.other.filter((o) => o.serverId === s.id && match(o.name))} w={w}
                      sel={sel} setSel={setSel} grp={grp} open={open} tog={tog} reload={reload} forceOpen={!!text} />
                  ))}
                  {!servers.length && g.id !== "internal" && <li className="px-12 py-2 text-sm text-muted-foreground">No server here yet.</li>}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
    </section>
    </>
  );
}

// One level of the tree: one row height and one indent step per level; a thin guide line marks each level, so you
// can follow a branch down (the delivery line's language, in grey). The chevron rotates rather than swapping icons.
const INDENT = 1.5; // rem per level
function Guides({ depth }: { depth: number }) {
  return (
    <>
      {Array.from({ length: depth }, (_, i) => (
        <span key={i} aria-hidden className="pointer-events-none absolute inset-y-0 w-px bg-border" style={{ left: `${1.5 + i * INDENT}rem` }} />
      ))}
    </>
  );
}
function Row({ depth, open, onToggle, box, title, meta, children }: { depth: number; open?: boolean; onToggle?: () => void; box: ReactNode; title: ReactNode; meta?: ReactNode; children?: ReactNode }) {
  return (
    <div
      className={cn("relative flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 py-2 pr-4 transition-colors duration-(--dur-1) hover:bg-accent/50", depth === 0 && "bg-card/40")}
      style={{ paddingLeft: `${1 + depth * INDENT}rem` }}
    >
      <Guides depth={depth} />
      {onToggle ? (
        <button type="button" className="grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground" aria-expanded={!!open} aria-label={open ? "Close" : "Open"} onClick={onToggle}>
          <ChevronRight className={cn("size-4 transition-transform duration-(--dur-2) ease-(--ease-out)", open && "rotate-90")} />
        </button>
      ) : <span className="w-6 shrink-0" />}
      {box}
      <span className={cn("min-w-0 flex-1 basis-40 break-words text-foreground", depth === 0 ? "text-[15px] font-medium" : depth === 1 ? "text-sm font-medium" : "text-sm")}>{title}</span>
      <span className="ml-auto flex flex-wrap items-center gap-x-4 gap-y-1">{meta}</span>
      {children}
    </div>
  );
}

function ServerNode({ server: s, items, other, w, sel, setSel, grp, open, tog, reload, forceOpen }: { server: Server; items: Item[]; other: Other[]; w: Workspace; sel: Selection;
  setSel: (s: Selection) => void; grp: (i: Item) => string; open: Set<string>; tog: (id: string) => void; reload: () => void; forceOpen: boolean }) {
  const isOpen = open.has(s.id) || forceOpen;
  const r = rollup(items);
  const n = items.filter((i) => sel.checked(i, grp(i))).length;
  return (
    <li className="border-t">
      <Row depth={1} open={isOpen} onToggle={() => tog(s.id)}
        box={<TriBox label={s.name} state={stateOf(n, items.length)} disabled={!items.length} onChange={(on) => setSel(sel.toggleServer(s.id, on, items))} />}
        title={<>{s.name}{s.id !== OPSX && <span className="ml-2 text-xs font-normal text-muted-foreground">{[s.os, s.arch, s.provider && s.provider !== "unknown" ? s.provider.toUpperCase() : null, s.environment].filter(Boolean).join(" · ")}</span>}</>}
        meta={<>{s.problems.length > 0 && <Pill state="stale" label={`${s.problems.length} note(s)`} />}<Pill state={r.state} label={r.text} /></>} />
      {isOpen && (
        <div className="relative pb-2">
          {(s.problems.length > 0 || (s.id !== OPSX && s.discoveredAt)) && (
            <div className="relative space-y-0.5 pr-4 pb-1" style={{ paddingLeft: `${1 + 2 * INDENT + 1.5 + 0.75}rem` }}>
              <Guides depth={2} />
              {s.problems.map((p) => <p key={p} className="text-[13px] text-status-warn">{p}</p>)}
              {s.id !== OPSX && s.discoveredAt && <p className="text-[13px] text-muted-foreground"><Explain>{`Discovered ${agoText(s.discoveredAt)}. Its system information (OS, packages, services, network, firewall) is saved with every backup of it.`}</Explain></p>}
            </div>
          )}
          {w.categories.map((c) => {
            const list = items.filter((i) => i.category === c.id);
            if (!list.length) return null;
            const id = `${s.id}:${c.id}`;
            const cOpen = open.has(id) || forceOpen || list.length <= 3;
            const cn2 = list.filter((i) => sel.checked(i, grp(i))).length;
            const cr = rollup(list);
            return (
              <div key={c.id}>
                <Row depth={2} open={cOpen} onToggle={() => tog(id)}
                  box={<TriBox label={c.label} state={stateOf(cn2, list.length)} onChange={(on) => { let x = sel; for (const i of list) if (sel.checked(i, grp(i)) !== on) x = x.toggleItem(i, grp(i)); setSel(x); }} />}
                  title={<span className="font-normal">{c.label}</span>} meta={<Pill state={cr.state} label={cr.text} />} />
                {cOpen && list.map((i) => <ItemRow key={i.key} it={i} checked={sel.checked(i, grp(i))} onToggle={() => setSel(sel.toggleItem(i, grp(i)))} reload={reload} />)}
              </div>
            );
          })}
          {other.length > 0 && <OtherList list={other} />}
          {s.id !== OPSX && <AddPath serverId={s.id} reload={reload} />}
        </div>
      )}
    </li>
  );
}

function ItemRow({ it, checked, onToggle, reload }: { it: Item; checked: boolean; onToggle: () => void; reload: () => void }) {
  const [open, setOpen] = useState(false);
  const p = (it.job?.progress ?? {}) as Record<string, unknown>;
  return (
    <div className={cn("relative transition-colors duration-(--dur-1)", checked && "bg-primary/[0.04]")}>
      <Guides depth={3} />
      <div className="flex min-h-10 flex-wrap items-center gap-x-3 gap-y-1 py-1.5 pr-4 transition-colors duration-(--dur-1) hover:bg-accent/50" style={{ paddingLeft: `${1 + 3 * INDENT}rem` }}>
        <span className="w-6 shrink-0" />
        <input type="checkbox" className="size-4 shrink-0 accent-primary" checked={checked} onChange={onToggle} aria-label={it.name} />
        <button type="button" className="group/it flex min-w-0 flex-1 basis-40 items-center gap-1.5 text-left text-sm text-foreground" aria-expanded={open} onClick={() => setOpen(!open)}>
          <span className="min-w-0 break-words group-hover/it:underline group-hover/it:underline-offset-4">{it.name}</span>
          {!it.consistent && <span className="shrink-0 text-xs text-muted-foreground">· files only</span>}
          <ChevronDown className={cn("size-3.5 shrink-0 text-muted-foreground transition-transform duration-(--dur-2) ease-(--ease-out)", !open && "-rotate-90")} />
        </button>
        <span className="flex flex-wrap items-center gap-x-4 text-[13px] text-muted-foreground tabular-nums">
          <Pill state={it.status.state} label={it.status.label} />
          {it.status.state === "saving" && p.bytesIn != null && <span className="tabular-nums">{bytes(Number(p.bytesIn))}{p.bytesTotal ? ` of ${bytes(Number(p.bytesTotal))}` : ""}{p.rate ? ` · ${bytes(Number(p.rate))}/s` : ""}</span>}
          {it.lastGoodAt && <span>saved {agoText(it.lastGoodAt)}</span>}
          {it.nextRunAt && <span>next {when(it.nextRunAt)}</span>}
          {it.storedBytes != null && <span>{bytes(it.storedBytes)} in S3</span>}
        </span>
      </div>
      {open && <ItemDetails it={it} reload={reload} />}
    </div>
  );
}

function ItemDetails({ it, reload }: { it: Item; reload: () => void }) {
  const me = useAuth().me?.user;
  const decider = me?.role === "soc_lead" || me?.role === "admin";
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
    <div className="relative space-y-2 pr-4 pb-3 text-[13px]" style={{ paddingLeft: `${1 + 3 * INDENT + 3.5}rem` }}>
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
        {it.packageId && decider && <Downloads packageId={it.packageId} />}
      </div>
    </div>
  );
}

function Downloads({ packageId }: { packageId: string }) {
  const [open, setOpen] = useState(false);
  const [pw, setPw] = useState("");
  const [err, setErr] = useState<unknown>(null);
  const files = useLoad(() => (open ? api.get<Array<{ name: string; bytes: number; folder: boolean; downloadable: boolean; files: number | null }>>(`/recovery/packages/${packageId}/files`) : Promise.resolve(null)), [open, packageId]);
  if (!open) return <Button size="xs" variant="outline" onClick={() => setOpen(true)}>Download files</Button>;
  return (
    <div className="w-full space-y-1 rounded border p-2">
      <Input type="password" className="h-7 w-48" placeholder="Your password" value={pw} onChange={(e) => setPw(e.target.value)} aria-label="Password to download" />
      <ErrorBlock error={err} what="the download" />
      <ul>{(files.data ?? []).map((f) => (
        <li key={f.name} className="flex flex-wrap items-center gap-2">
          <span>{f.folder ? `${f.name} (${f.files ?? "?"} files, as one .tar)` : f.name}</span><span className="text-muted-foreground">{bytes(f.bytes)}</span>
          {f.downloadable ? <Button size="xs" variant="ghost" disabled={!pw} onClick={() => api.post<{ url: string }>(`/recovery/packages/${packageId}/download`, { password: pw, file: f.name }).then((r) => { window.location.href = r.url; }, setErr)}>Download</Button>
            : <span className="text-muted-foreground">too large here: use Retrieve</span>}
        </li>
      ))}</ul>
    </div>
  );
}

function OtherList({ list }: { list: Other[] }) {
  const word = { excluded: "Left out (secret)", needs_method: "Needs its own tool", unknown: "Not recognised" } as const;
  return (
    <Disclose title={`Not saved as files (${list.length})`} className="mt-2 mr-4 ml-[5.75rem]">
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
      <div style={{ paddingLeft: `${1 + 2 * INDENT + 1.5 + 0.75}rem` }} className="pt-1">
        <Button size="sm" variant="ghost" className="h-7 text-muted-foreground" onClick={() => setOpen(true)}><Plus className="size-3.5" />Add a folder or file</Button>
      </div>
    );
  return (
    <div className="mt-1 flex flex-wrap items-center gap-2 pr-4 text-[13px]" style={{ paddingLeft: `${1 + 2 * INDENT + 1.5 + 0.75}rem` }}>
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

// ---- Retrieve -----------------------------------------------------------------------------------------------------------

function RetrievePanel({ sel, onClose }: { sel: Selection; onClose: () => void }) {
  const [os, setOs] = useState<"linux" | "windows">("linux");
  const [pw, setPw] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const [res, setRes] = useState<{ script: string; expires: string | null; items: number; notSaved: Array<{ server: string; item: string; why: string }> } | null>(null);
  return (
    <section className="space-y-3 rounded-xl border bg-card p-4 text-sm" aria-label="Retrieve">
      <p className="font-medium">Retrieve what is ticked onto another machine</p>
      <p className="text-xs text-muted-foreground"><Explain>{"One command, run on the machine that needs the content: it fetches the newest saved copy of each item straight from S3 (nothing passes through OpsX or this computer), checks it, and writes RETRIEVAL.md with what was saved, what is missing and why, and each server's description. Any provider or machine: you choose later."}</Explain></p>
      {!res && (
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1">For<select className={fieldCls} value={os} onChange={(e) => setOs(e.target.value as "linux" | "windows")}><option value="linux">Linux or macOS (bash)</option><option value="windows">Windows (PowerShell)</option></select></label>
          <label className="flex flex-col gap-1">Your password<Input type="password" className="h-8 w-44" value={pw} onChange={(e) => setPw(e.target.value)} /></label>
          <Button size="sm" disabled={busy || !pw} onClick={() => { setBusy(true); setErr(null); api.post<typeof res>("/recovery/retrieve", { selection: sel.s, os, password: pw }).then(setRes, setErr).finally(() => setBusy(false)); }}>Make the command</Button>
          <Button size="sm" variant="ghost" onClick={onClose}>Cancel</Button>
        </div>
      )}
      <ErrorBlock error={err} what="the retrieval command" />
      {res && (
        <div className="space-y-2">
          <p>{res.items} item(s). The command holds read-only sessions valid until {res.expires ? when(res.expires) : "one hour from now"} (AWS's limit for OpsX's sessions). If it stops (also when they expire), make a new command here and run it in the same folder: what is finished isn't fetched again. For very large moves, Export to S3 and your own AWS access have no time limit.</p>
          {res.notSaved.length > 0 && <p className="text-status-warn">Not included: {res.notSaved.slice(0, 6).map((n) => `${n.server} · ${n.item}: ${n.why}`).join("; ")}</p>}
          <pre className="max-h-48 overflow-auto rounded bg-muted p-2 text-xs">{res.script.slice(0, 3000)}{res.script.length > 3000 ? "\n…" : ""}</pre>
          <div className="flex gap-2">
            <Button size="sm" onClick={() => void navigator.clipboard.writeText(res.script)}><Copy className="size-3.5" />Copy the command</Button>
            <Button size="sm" variant="ghost" onClick={onClose}>Close</Button>
          </div>
        </div>
      )}
    </section>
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

// ---- Export to S3 -------------------------------------------------------------------------------------------------------

interface Preview { items: Array<{ label: string; at: string; complete: boolean; verified: boolean | null; usable: boolean; missing: string[]; bytes: number }>; notSaved: Array<{ server: string; item: string; why: string }> }

function ExportPanel({ sel, onClose, onStarted }: { sel: Selection; onClose: () => void; onStarted: (text: string) => void }) {
  const [asOf, setAsOf] = useState("");
  const [keep, setKeep] = useState(7);
  const [pw, setPw] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const [pv, setPv] = useState<Preview | null>(null);
  const when2 = asOf ? new Date(asOf).toISOString() : null;
  const check = () => { setBusy(true); setErr(null); api.post<Preview>("/recovery/exports/preview", { selection: sel.s, asOf: when2 }).then(setPv, setErr).finally(() => setBusy(false)); };
  const bad = (pv?.items ?? []).filter((i) => !i.usable);
  const total = (pv?.items ?? []).reduce((m, i) => m + i.bytes, 0);
  return (
    <section className="space-y-3 rounded-xl border bg-card p-4 text-sm" aria-label="Export to S3">
      <p className="font-medium">Export what is ticked to S3, as ordinary files</p>
      <p className="text-xs text-muted-foreground"><Explain>{"OpsX prepares the saved backups as folders of ordinary files (folders as .tar.gz with their paths and permissions, database dumps, documents) under exports/ in your bucket, encrypted to your recovery keys. Nothing is backed up again and nothing passes through your computer. You move and restore it later, wherever you like."}</Explain></p>
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1">Backup to use
          <select className={fieldCls} value={asOf ? "asof" : "latest"} onChange={(e) => { setAsOf(e.target.value === "asof" ? new Date().toISOString().slice(0, 16) : ""); setPv(null); }}>
            <option value="latest">Newest usable backup</option><option value="asof">As of a date and time</option>
          </select>
        </label>
        {asOf && <label className="flex flex-col gap-1">As of<Input type="datetime-local" className="h-8 w-52" value={asOf} onChange={(e) => { setAsOf(e.target.value); setPv(null); }} /></label>}
        <label className="flex flex-col gap-1">Keep it
          <select className={fieldCls} value={keep} onChange={(e) => setKeep(Number(e.target.value))}>{[1, 3, 7, 14, 30].map((n) => <option key={n} value={n}>{n} day{n > 1 ? "s" : ""}</option>)}</select>
        </label>
        {!pv && <Button size="sm" disabled={busy} onClick={check}>Check what it holds</Button>}
        <Button size="sm" variant="ghost" onClick={onClose}>Cancel</Button>
      </div>
      <ErrorBlock error={err} what="the export" />
      {pv && (
        <div className="space-y-2">
          <p>{pv.items.length} item(s), about {bytes(total)} before compression.</p>
          {bad.length > 0 && (
            <div className="rounded border border-status-warn/40 p-2 text-xs"><p className="font-medium text-status-warn">Exported, but not complete or not checked ({bad.length}):</p>
              <ul className="list-disc pl-4">{bad.map((b) => <li key={b.label}>{b.label} — backup of {when(b.at)}: {b.missing.slice(0, 2).join("; ") || (b.verified === false ? "its check failed" : "not checked yet")}</li>)}</ul></div>
          )}
          {pv.notSaved.length > 0 && (
            <div className="rounded border border-status-bad/40 p-2 text-xs"><p className="font-medium text-status-bad">Not in the export ({pv.notSaved.length}):</p>
              <ul className="list-disc pl-4">{pv.notSaved.slice(0, 20).map((n) => <li key={`${n.server}${n.item}`}>{n.server} · {n.item}: {n.why}</li>)}</ul></div>
          )}
          {!bad.length && !pv.notSaved.length && <p className="text-status-ok">Every ticked item has a complete, checked backup.</p>}
          <p className="text-xs text-muted-foreground"><Explain>{`The export uses extra storage in S3 (about its compressed size) until it is deleted: by you, or automatically after ${keep} day(s). The ENVIRONMENT.md inside names everything above.`}</Explain></p>
          <div className="flex flex-wrap items-end gap-2">
            <label className="flex flex-col gap-1">Your password<Input type="password" className="h-8 w-44" value={pw} onChange={(e) => setPw(e.target.value)} /></label>
            <Button size="sm" disabled={busy || !pw || !pv.items.length} onClick={() => { setBusy(true); setErr(null);
              api.post<{ name: string; items: number }>("/recovery/exports", { selection: sel.s, asOf: when2, keepDays: keep, password: pw })
                .then((r) => onStarted(`Export ${r.name} started (${r.items} item(s)). Its progress is under Exports.`), setErr).finally(() => setBusy(false)); }}>Prepare the export</Button>
          </div>
        </div>
      )}
    </section>
  );
}

const EXPORT_STATE: Record<string, [string, Tone]> = {
  queued: ["Waiting to start", "info"], running: ["Preparing", "info"], interrupted: ["Interrupted", "warn"], done: ["Ready", "ok"], failed: ["Ready, with failures", "bad"],
  cancelled: ["Stopped", "unk"], expired: ["Expired (deleted)", "unk"], deleted: ["Deleted", "unk"],
};

function Exports({ list, reload }: { list: ExportRow[]; reload: () => void }) {
  const [pw, setPw] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [cmd, setCmd] = useState<{ id: string; script: string; until: string | null; bucket: string; prefix: string } | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const act = (f: () => Promise<unknown>) => { setBusy(true); setErr(null); f().then(reload, setErr).finally(() => setBusy(false)); };
  return (
    <div className="space-y-2 text-sm">
      <p className="text-xs text-muted-foreground"><Explain>{"Each export is a folder in your bucket (exports/\u2026): README.txt says how to use it without OpsX (your AWS access and your recovery key). Exports are deleted automatically when they expire; the backups are never touched."}</Explain></p>
      <ErrorBlock error={err} what="the export" />
      <ul className="divide-y">
        {list.map((e) => {
          const [word, tone] = EXPORT_STATE[e.state] ?? [e.state, "unk"];
          const planned = Number(e.bytes_planned) || 0;
          const doneB = Number(e.bytes_done) || 0;
          return (
            <li key={e.id} className="space-y-1 py-2">
              <p className="flex flex-wrap items-center gap-2">
                <Pill state={tone === "ok" ? "saved" : tone === "bad" ? "failed" : tone === "warn" ? "stale" : tone === "info" ? "saving" : "not_saved"} label={word} />
                <span className="font-medium">{e.name}</span>
                <span className="text-muted-foreground">{e.items_done} of {e.items} item(s){e.deleted_at ? ` · removed from S3 ${agoText(e.deleted_at)}` : Number(e.s3_bytes) ? ` · ${bytes(Number(e.s3_bytes))} in S3` : ""} · {e.as_of ? `as of ${when(e.as_of)}` : "newest backups"} · by {e.requested_by ?? "?"} {agoText(e.requested_at)}{e.expires_at && !e.deleted_at ? ` · kept until ${when(e.expires_at)}` : ""}</span>
              </p>
              {e.state === "running" && <p className="tabular-nums text-xs">{bytes(doneB)}{planned ? ` of about ${bytes(planned)}` : ""} read{e.progress?.item ? ` · ${e.progress.item}` : ""}</p>}
              {e.error && <p className="text-xs text-status-bad">{e.error}</p>}
              {(e.incomplete.length > 0 || e.not_included.length > 0) && !e.deleted_at && (
                <p className="text-xs text-status-warn">{e.incomplete.length ? `Incomplete backups exported: ${e.incomplete.slice(0, 4).join(", ")}${e.incomplete.length > 4 ? "…" : ""}. ` : ""}{e.not_included.length ? `Not included: ${e.not_included.slice(0, 4).map((n) => `${n.server} · ${n.item} (${n.why})`).join("; ")}${e.not_included.length > 4 ? "…" : ""}.` : ""}</p>
              )}
              {!e.deleted_at && (
                <div className="flex flex-wrap gap-1">
                  {["done", "failed"].includes(e.state) && <Button size="xs" variant="outline" onClick={() => setOpen(open === e.id ? null : e.id)}>Get it</Button>}
                  {["failed", "interrupted", "cancelled"].includes(e.state) && <Button size="xs" variant="outline" disabled={busy} onClick={() => act(() => api.post(`/recovery/exports/${e.id}/continue`))}>Continue</Button>}
                  {["queued", "running", "interrupted"].includes(e.state) && <Button size="xs" variant="ghost" disabled={busy} onClick={() => act(() => api.post(`/recovery/exports/${e.id}/cancel`))}>Stop</Button>}
                  {!["queued", "running"].includes(e.state) && <Button size="xs" variant="ghost" disabled={busy} onClick={() => setOpen(open === `del${e.id}` ? null : `del${e.id}`)}>Delete</Button>}
                </div>
              )}
              {open === e.id && (
                <div className="space-y-2 rounded border p-2 text-xs">
                  <p>Without OpsX: <code>aws s3 sync s3://…/{e.prefix} {e.name}/</code>, then follow README.txt (your recovery key decrypts it). Or a command for any Linux or macOS machine (curl, age), with download links valid for an hour:</p>
                  <div className="flex flex-wrap items-end gap-2">
                    <Input type="password" className="h-7 w-44" placeholder="Your password" value={pw} onChange={(x) => setPw(x.target.value)} aria-label="Password" />
                    <Button size="xs" disabled={busy || !pw} onClick={() => { setBusy(true); setErr(null); api.post<{ script: string; until: string | null; bucket: string; prefix: string }>(`/recovery/exports/${e.id}/command`, { password: pw })
                      .then((r) => setCmd({ id: e.id, ...r }), setErr).finally(() => setBusy(false)); }}>Make the command</Button>
                  </div>
                  {cmd?.id === e.id && (
                    <>
                      <p>Bucket <code>{cmd.bucket}</code>, folder <code>{cmd.prefix}</code>. Links valid until {cmd.until ? when(cmd.until) : "one hour from now"}; run a new command to continue after that (finished files stay). Run it as <code>OPSX_RECOVERY_KEY=/path/to/recovery.key bash get-export.sh</code>.</p>
                      <Button size="xs" onClick={() => void navigator.clipboard.writeText(cmd.script)}><Copy className="size-3.5" />Copy the command</Button>
                    </>
                  )}
                </div>
              )}
              {open === `del${e.id}` && (
                <div className="flex flex-wrap items-end gap-2 rounded border p-2 text-xs">
                  <span>Delete this export's files from S3 (the backups stay)?</span>
                  <Input type="password" className="h-7 w-44" placeholder="Your password" value={pw} onChange={(x) => setPw(x.target.value)} aria-label="Password to delete" />
                  <Button size="xs" variant="destructive" disabled={busy || !pw} onClick={() => act(() => api.post(`/recovery/exports/${e.id}/delete`, { password: pw }))}>Delete it</Button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
