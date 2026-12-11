import { useState } from "react";
import { CalendarClock, Pause, Play, Plus, Trash2 } from "lucide-react";
import { api, when } from "../../api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { ErrorBlock } from "../page";
import { agoText } from "../status";
import { Drawer, Glyph, Pill } from "../workspace";
import { byGroup, type Schedule, type Sel, type Workspace } from "./types";

// Recovery › Schedules (final improvements part 3): one card per schedule saying what it protects, how often and when
// (with its time zone), what it keeps, how the last run went and when the next one is, with Run now, Edit, Pause and
// Remove beside it. The form validates as you type and can pick what to protect itself (customers, OpsX, everything), so a
// schedule no longer has to start from ticks in Environment.

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const FREQ: Array<[string, string]> = [["daily", "Daily"], ["weekly", "Weekly"], ["monthly", "Monthly"], ["interval", "Every few hours"]];
const ZONES = ["UTC", "Europe/Stockholm", "Europe/London", "Europe/Berlin", "Asia/Dubai", "Asia/Muscat", "America/New_York", "Asia/Singapore"];

export function often(s: Schedule["schedule"]): { big: string; small: string } {
  if (s.kind === "interval") return { big: `Every ${s.everyHours} h`, small: "around the clock" };
  const at = `at ${(s.times ?? []).join(", ")} ${s.tz}`;
  if (s.kind === "weekly") return { big: (s.weekdays ?? []).length === 7 ? "Every day" : (s.weekdays ?? []).map((d) => DAYS[d - 1]).join(", "), small: at };
  if (s.kind === "monthly") return { big: `Day ${(s.monthDays ?? []).join(", ")} monthly`, small: at };
  return { big: "Daily", small: at };
}

/** What a selection covers, in words. */
export function covers(sel: Sel, w: Workspace): string {
  if (sel.all) return "Everything, including what appears later";
  const parts: string[] = [];
  for (const g of sel.groups ?? []) parts.push(w.groups.find((x) => x.id === g)?.label ?? g);
  for (const s of sel.servers ?? []) parts.push(w.servers.find((x) => x.id === s)?.name ?? "a server");
  if (sel.opsx) parts.push("OpsX itself");
  const t = sel.targets ?? [];
  if (t.length) parts.push(t.length === 1 ? `${w.items.find((i) => i.serverId === t[0]!.serverId && i.key === t[0]!.key)?.name ?? t[0]!.key}` : `${t.length} items`);
  const ex = (sel.exclude ?? []).length;
  return (parts.join(", ") || "Nothing") + (ex ? `, minus ${ex} item${ex === 1 ? "" : "s"}` : "");
}

/** A time ahead, in words ("in 7 h"). */
export function inText(iso: string, now = Date.now()): string {
  const m = Math.round((Date.parse(iso) - now) / 60_000);
  if (m <= 0) return "Due now";
  if (m < 60) return `In ${m} min`;
  const h = Math.round(m / 60);
  return h < 48 ? `In ${h} h` : `In ${Math.round(h / 24)} days`;
}

const LAST: Record<string, [string, "ok" | "bad" | "warn" | "info" | "unk"]> = {
  done: ["Succeeded", "ok"], failed: ["Failed", "bad"], interrupted: ["Interrupted", "warn"], running: ["Running", "info"], approved: ["Queued", "info"], preparing: ["Running", "info"], cancelled: ["Cancelled", "unk"], rejected: ["Rejected", "unk"],
};

export function ScheduleCards({ w, reload, onEdit, onNew }: { w: Workspace; reload: () => void; onEdit: (s: Schedule) => void; onNew: () => void }) {
  const [err, setErr] = useState<unknown>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const act = (id: string, f: () => Promise<unknown>, done?: string) => {
    setBusy(id); setErr(null); setMsg(null);
    f().then(() => { setMsg(done ?? null); reload(); }, setErr).finally(() => setBusy(null));
  };
  const list = [...w.schedules].sort((a, b) => Number(b.state === "active") - Number(a.state === "active") || (a.nextRunAt ?? "z").localeCompare(b.nextRunAt ?? "z"));
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <p className="mr-auto text-sm text-muted-foreground">{w.schedules.filter((s) => s.state === "active").length} of {w.schedules.length} on · the newest usable copy of every item is always kept</p>
        <Button size="sm" onClick={onNew}><Plus /> New schedule</Button>
      </div>
      <ErrorBlock error={err} what="the schedule" />
      {msg && <p className="text-sm text-status-ok">{msg}</p>}
      {!list.length && (
        <div className="grid place-items-center rounded-[14px] border border-dashed px-6 py-12 text-center">
          <Glyph icon={CalendarClock} accent="backup" size="lg" />
          <p className="mt-3 font-medium">No schedule yet</p>
          <p className="mt-1 max-w-md text-sm text-muted-foreground">A schedule backs up what you choose on its own, at the time you set, and keeps the copies you ask for.</p>
          <Button size="sm" className="mt-4" onClick={onNew}><Plus /> New schedule</Button>
        </div>
      )}
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,22rem),1fr))] items-start gap-4">
        {list.map((s) => {
          const on = s.state === "active";
          const f = often(s.schedule);
          const [lw, lt] = s.lastState ? (LAST[s.lastState] ?? [s.lastState, "unk"]) : ["Never run", "unk"];
          return (
            <li key={s.id} className={cn("flex flex-col rounded-[14px] border bg-sidebar", !on && "opacity-80")}>
              <div className="flex items-start gap-3 px-4 pt-4">
                <Glyph icon={CalendarClock} accent={on ? "backup" : "neutral"} />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-heading text-[15px] font-medium" title={s.name}>{s.name}</p>
                  <p className="truncate text-xs text-muted-foreground" title={covers(s.selection, w)}>{covers(s.selection, w)} · {s.covers} item{s.covers === 1 ? "" : "s"}</p>
                </div>
                <Pill tone={on ? "ok" : s.state === "waiting" ? "info" : "unk"}>{on ? "On" : s.state === "waiting" ? "Awaiting approval" : "Paused"}</Pill>
              </div>
              <div className="mx-4 mt-3 grid grid-cols-2 gap-px overflow-hidden rounded-xl border bg-border text-sm">
                <div className="bg-card px-3 py-2"><p className="text-xs text-muted-foreground">How often</p><p className="truncate font-medium">{f.big}</p><p className="truncate text-xs text-muted-foreground">{f.small}</p></div>
                <div className="bg-card px-3 py-2"><p className="text-xs text-muted-foreground">Keeps</p><p className="font-medium">Newest {s.keepLast}</p><p className="truncate text-xs text-muted-foreground">{s.backupType === "complete" ? "configuration and data" : s.backupType === "config" ? "configuration only" : "data only"}{s.includeSecrets ? " · with secrets" : ""}</p></div>
                <div className="bg-card px-3 py-2"><p className="text-xs text-muted-foreground">Last run</p><p className={cn("font-medium", lt === "bad" ? "text-status-bad" : lt === "warn" ? "text-status-warn" : "")}>{lw}</p><p className="truncate text-xs text-muted-foreground">{s.lastRunAt ? agoText(s.lastRunAt) : "—"}</p></div>
                <div className="bg-card px-3 py-2"><p className="text-xs text-muted-foreground">Next run</p><p className="truncate font-medium">{on && s.nextRunAt ? inText(s.nextRunAt) : "—"}</p><p className="truncate text-xs text-muted-foreground">{on && s.nextRunAt ? when(s.nextRunAt) : on ? "not planned" : "paused"}</p></div>
              </div>
              {s.skipped.length > 0 && <p className="mx-4 mt-2 text-xs text-status-warn">Not covered now: {s.skipped.slice(0, 3).map((x) => `${x.serverName}${x.key ? ` ${x.key}` : ""} (${x.why})`).join("; ")}</p>}
              <div className="mt-3 flex items-center gap-1.5 border-t px-3 py-2">
                <Button size="sm" variant="outline" disabled={!!busy} onClick={() => act(s.id, () => api.post(`/recovery/schedules/${s.id}/run`), `${s.name}: started.`)}><Play /> Run now</Button>
                <Button size="sm" variant="ghost" onClick={() => onEdit(s)}>Edit</Button>
                <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => act(s.id, () => api.post(`/recovery/schedules/${s.id}/state`, { state: on ? "paused" : "active" }))}>{on ? <><Pause /> Pause</> : <><Play /> Resume</>}</Button>
                <Button size="icon-sm" variant="ghost" className="ml-auto text-muted-foreground hover:text-status-bad" aria-label={`Remove ${s.name}`} disabled={!!busy}
                  onClick={() => { if (window.confirm(`Remove the schedule "${s.name}"? Its backups stay.`)) act(s.id, () => api.del(`/recovery/schedules/${s.id}`), "Removed; its backups stay."); }}><Trash2 /></Button>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Create or edit a schedule. `selection` comes from Environment's ticks; without one the form offers groups to pick. */
export function ScheduleForm({ open, onOpenChange, w, selection, editing, type, secrets, decider, onDone }: {
  open: boolean; onOpenChange: (o: boolean) => void; w: Workspace; selection: Sel | null; editing: Schedule | null; type: string; secrets: boolean; decider: boolean; onDone: (text: string) => void;
}) {
  const s0 = editing?.schedule;
  const [f, setF] = useState({ name: editing?.name ?? "", kind: s0?.kind ?? "daily", times: (s0?.times ?? ["02:00"]).join(", "), weekdays: s0?.weekdays ?? [7], monthDays: (s0?.monthDays ?? [1]).join(", "),
    everyHours: s0?.everyHours ?? 6, tz: s0?.tz ?? (Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"), keepLast: editing?.keepLast ?? 7, backupType: editing?.backupType ?? type });
  const [picked, setPicked] = useState<Sel>(editing?.selection ?? selection ?? { groups: [] });
  const [pw, setPw] = useState("");
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const set = (p: Partial<typeof f>) => setF({ ...f, ...p });
  const withSecrets = editing?.includeSecrets ?? secrets;
  const sel = editing ? editing.selection : selection ?? picked;
  const times = f.times.split(",").map((t) => t.trim()).filter(Boolean);
  const days = f.monthDays.split(",").map((d) => Number(d.trim())).filter((d) => d);
  const problems = [
    !sel.all && !sel.opsx && !(sel.groups ?? []).length && !(sel.servers ?? []).length && !(sel.targets ?? []).length ? "Choose what to protect." : null,
    f.kind !== "interval" && (!times.length || times.some((t) => !TIME.test(t))) ? "Times are HH:MM, 24-hour, separated by commas." : null,
    f.kind === "interval" && !(f.everyHours >= 1 && f.everyHours <= 720) ? "Every 1 to 720 hours." : null,
    f.kind === "weekly" && !f.weekdays.length ? "Pick at least one day." : null,
    f.kind === "monthly" && (!days.length || days.some((d) => d < 1 || d > 31)) ? "Days of the month are 1 to 31." : null,
    !(f.keepLast >= 1 && f.keepLast <= 365) ? "Keep 1 to 365 copies." : null,
    withSecrets && decider && !pw ? "Your password: this schedule includes secrets." : null,
  ].filter((x): x is string => !!x);
  const save = async () => {
    setBusy(true); setErr(null);
    const body = { name: f.name || undefined, selection: sel, backupType: f.backupType, keepLast: f.keepLast, includeSecrets: withSecrets, ...(withSecrets ? { password: pw } : {}),
      schedule: f.kind === "interval" ? { kind: "interval", everyHours: f.everyHours, tz: f.tz }
        : { kind: f.kind, times, tz: f.tz, ...(f.kind === "weekly" ? { weekdays: f.weekdays } : {}), ...(f.kind === "monthly" ? { monthDays: days } : {}) } };
    try {
      const r = editing ? await api.put<{ nextRunAt: string | null }>(`/recovery/schedules/${editing.id}`, body) : await api.post<{ nextRunAt: string | null }>("/recovery/schedules", body);
      onDone(`Schedule saved. Next run ${r.nextRunAt ? when(r.nextRunAt) : "when resumed"}.`);
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };
  const lbl = "mb-1 block text-xs font-medium text-muted-foreground";
  const groups = [...w.groups].sort(byGroup);
  return (
    <Drawer open={open} onOpenChange={onOpenChange} title={editing ? `Edit ${editing.name}` : "New schedule"} description="Backs up on its own at the time you set. What appears later inside what you choose is included automatically.">
      <div className="space-y-5 text-sm">
        <section>
          <p className={lbl}>What to protect</p>
          {editing || selection ? (
            <p className="rounded-lg border bg-card px-3 py-2">{covers(sel, w)}</p>
          ) : (
            <div className="grid gap-1.5 sm:grid-cols-2">
              <label className={cn("flex items-center gap-2 rounded-lg border bg-card px-3 py-2", picked.all && "border-primary/60 bg-primary/5")}>
                <input type="checkbox" className="accent-primary" checked={!!picked.all} onChange={(e) => setPicked(e.target.checked ? { all: true } : { groups: [] })} /> Everything
              </label>
              {groups.map((g) => (
                <label key={g.id} className={cn("flex min-w-0 items-center gap-2 rounded-lg border bg-card px-3 py-2", (picked.groups ?? []).includes(g.id) && "border-primary/60 bg-primary/5", picked.all && "opacity-50")}>
                  <input type="checkbox" className="accent-primary" disabled={!!picked.all} checked={(picked.groups ?? []).includes(g.id)}
                    onChange={(e) => setPicked({ groups: e.target.checked ? [...(picked.groups ?? []), g.id] : (picked.groups ?? []).filter((x) => x !== g.id) })} />
                  <span className="truncate">{g.label}</span>
                </label>
              ))}
              <p className="text-xs text-muted-foreground sm:col-span-2">For single servers or items, tick them in Environment and choose Save schedule.</p>
            </div>
          )}
        </section>
        <section className="space-y-3">
          <div>
            <p className={lbl}>How often</p>
            <div role="radiogroup" className="inline-flex flex-wrap gap-0.5 rounded-lg border bg-card p-0.5">
              {FREQ.map(([k, l]) => (
                <button key={k} type="button" role="radio" aria-checked={f.kind === k} onClick={() => set({ kind: k })} className={cn("rounded-md px-3 py-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground", f.kind === k && "bg-accent font-medium text-foreground")}>{l}</button>
              ))}
            </div>
          </div>
          {f.kind === "weekly" && (
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Days">
              {DAYS.map((d, i) => {
                const on = f.weekdays.includes(i + 1);
                return <button key={d} type="button" aria-pressed={on} onClick={() => set({ weekdays: on ? f.weekdays.filter((x) => x !== i + 1) : [...f.weekdays, i + 1].sort() })} className={cn("h-8 w-11 rounded-md border text-sm", on ? "border-primary/60 bg-primary/10 font-medium" : "text-muted-foreground")}>{d}</button>;
              })}
            </div>
          )}
          <div className="grid gap-3 sm:grid-cols-3">
            {f.kind === "interval" ? (
              <label><span className={lbl}>Every (hours)</span><Input type="number" min={1} max={720} className="h-9" value={f.everyHours} onChange={(e) => set({ everyHours: Number(e.target.value) })} /></label>
            ) : (
              <label><span className={lbl}>At (24-hour)</span><Input className="h-9 font-mono" value={f.times} onChange={(e) => set({ times: e.target.value })} placeholder="02:00" /></label>
            )}
            {f.kind === "monthly" && <label><span className={lbl}>Day of the month</span><Input className="h-9" value={f.monthDays} onChange={(e) => set({ monthDays: e.target.value })} placeholder="1" /></label>}
            <label className={f.kind === "monthly" ? "" : "sm:col-span-2"}><span className={lbl}>Time zone</span>
              <Input className="h-9" list="tz-list" value={f.tz} onChange={(e) => set({ tz: e.target.value })} />
              <datalist id="tz-list">{ZONES.map((z) => <option key={z} value={z} />)}</datalist>
            </label>
          </div>
        </section>
        <section className="grid gap-3 sm:grid-cols-3">
          <label><span className={lbl}>Keep (copies)</span><Input type="number" min={1} max={365} className="h-9" value={f.keepLast} onChange={(e) => set({ keepLast: Number(e.target.value) })} /></label>
          <label><span className={lbl}>What to save</span>
            <select className="h-9 w-full rounded-md border bg-transparent px-2" value={f.backupType} onChange={(e) => set({ backupType: e.target.value })}>
              <option value="complete">Configuration and data</option><option value="config">Configuration only</option><option value="data">Data only</option>
            </select>
          </label>
          <label><span className={lbl}>Name (optional)</span><Input className="h-9" value={f.name} onChange={(e) => set({ name: e.target.value })} placeholder="Nightly" /></label>
          {withSecrets && decider && <label className="sm:col-span-3"><span className={lbl}>Your password (this schedule includes secrets)</span><Input type="password" className="h-9 w-60" value={pw} onChange={(e) => setPw(e.target.value)} /></label>}
        </section>
        {problems.length > 0 && <ul className="space-y-1 rounded-lg border border-status-warn/30 bg-status-warn/5 px-3 py-2 text-xs text-status-warn">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
        <ErrorBlock error={err} what="the schedule" />
        <div className="flex gap-2 border-t pt-4">
          <Button disabled={busy || problems.length > 0} onClick={() => void save()}>{busy ? "Saving…" : editing ? "Save changes" : "Save schedule"}</Button>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
        </div>
      </div>
    </Drawer>
  );
}
