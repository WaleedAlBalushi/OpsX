import { capAll } from "../report/source";
import { useMemo, useState } from "react";
import { Activity as ActivityIcon, History, Search } from "lucide-react";
import { api, when } from "../../api";
import { useAuth } from "../../auth";
import { useLoad } from "../../ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { ErrorBlock, LoadingBlock } from "../page";
import { agoText, StatusIcon, type Tone } from "../status";
import { bytes, evidence, JobsPanel, OlderPackage, RestoreTest, Results, S3BackupActions, useAct, type JobRow, type PackageRow } from "../pages/RecoveryExport";
import { Box, Pill } from "../workspace";
import type { Workspace } from "./types";

// Recovery › Activity & history (final improvements part 3): a summary first (running, succeeded and failed this week,
// data added, typical duration), backups in progress with a progress bar, then every backup as a timeline by day with
// its customer, size, new data and duration. Filters by customer, result and text. A backup's checks, files, verification
// and restore tests open on click; nothing technical is shown by default. Approvals stay in "Running and waiting".

const OPEN = ["pending_approval", "approved", "preparing", "running", "waiting", "interrupted"];
const dur = (s: number | null | undefined) => (s == null ? "—" : s < 90 ? `${s} s` : s < 5400 ? `${Math.round(s / 60)} min` : `${(s / 3600).toFixed(1)} h`);

export function ActivityView({ w, reload }: { w: Workspace; reload: () => void }) {
  const me = useAuth().me?.user;
  const pk = useLoad(() => api.get<PackageRow[]>("/recovery/packages"), []);
  const { busy, err, msg, act } = useAct(pk.reload);
  const [cust, setCust] = useState("");
  const [result, setResult] = useState("");
  const [q, setQ] = useState("");
  const [limit, setLimit] = useState(30);
  const [open, setOpen] = useState<string | null>(null);
  const customerOf = useMemo(() => {
    const m = new Map<string, string>();
    for (const s of w.servers) m.set(s.id, w.groups.find((g) => g.id === s.group)?.label ?? s.customer ?? "Unassigned");
    return (sid: string | null) => (sid ? m.get(sid) ?? "Removed server" : "Internal infrastructure");
  }, [w]);
  const nameOf = useMemo(() => new Map(w.items.map((i) => [`${i.serverId}|${i.key}`, i.name])), [w]);
  const week = Date.now() - 7 * 864e5;
  const rows = (pk.data ?? []).filter((p) => !p.deleted_at);
  const failedJobs = w.activity.filter((j) => j.state === "failed" && j.kind !== "restore");
  const recent = rows.filter((p) => Date.parse(p.created_at) > week);
  const durations = recent.map((p) => p.duration_seconds).filter((x): x is number => x != null).sort((a, b) => a - b);
  const running = w.activity.filter((j) => OPEN.includes(j.state));
  const resOf = (p: PackageRow): string => (p.status === "verified" ? "verified" : p.status === "damaged" || p.integrity_ok === false ? "damaged" : p.status === "incomplete" ? "incomplete" : "complete");
  const RES: Record<string, [string, Tone]> = { verified: ["Verified", "ok"], complete: ["Complete, checking", "info"], incomplete: ["Incomplete", "warn"], damaged: ["Damaged", "bad"], failed: ["Run failed", "bad"] };
  type Entry = { id: string; at: string; res: string; server: string; serverId: string | null; what: string; p: PackageRow | null; j: JobRow | null };
  const entries: Entry[] = [
    ...rows.map((p) => ({ id: p.id, at: p.created_at, res: resOf(p), server: p.server_name, serverId: p.server_id, what: (p.app_key && nameOf.get(`${p.server_id ?? "opsx"}|${p.app_key}`)) ?? p.app_key ?? p.name, p, j: null })),
    ...failedJobs.map((j) => ({ id: j.id, at: j.finished_at ?? j.requested_at, res: "failed", server: j.server_name, serverId: j.server_id, what: j.target?.name ?? j.reason.replace(/^Back up now: /, ""), p: null, j })),
  ].sort((a, b) => b.at.localeCompare(a.at));
  const custs = [...new Set(entries.map((e) => customerOf(e.serverId)))].sort();
  const qq = q.trim().toLowerCase();
  const shown = entries.filter((e) => (!cust || customerOf(e.serverId) === cust) && (!result || e.res === result) && (!qq || `${e.server} ${e.what}`.toLowerCase().includes(qq)));
  const days: Array<[string, Entry[]]> = [];
  for (const e of shown.slice(0, capAll(limit))) {
    const d = new Date(e.at).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });
    const last = days.at(-1);
    if (last && last[0] === d) last[1].push(e);
    else days.push([d, [e]]);
  }
  const sel = "h-8 rounded-md border bg-transparent px-2 text-sm";
  return (
    <div className="space-y-5">
      <dl className="grid grid-cols-2 overflow-hidden rounded-xl border bg-card lg:grid-cols-5">
        {[
          { l: "Running or waiting", v: running.length, t: running.length ? "info" : undefined },
          { l: "Backups this week", v: recent.length, t: undefined },
          { l: "Failed this week", v: failedJobs.filter((j) => Date.parse(j.finished_at ?? j.requested_at) > week).length + recent.filter((p) => ["damaged", "incomplete"].includes(resOf(p))).length, t: "bad" },
          { l: "New data this week", v: bytes(recent.reduce((m, p) => m + Number(p.data_added ?? 0), 0)), t: undefined },
          { l: "Typical duration", v: durations.length ? dur(durations[Math.floor(durations.length / 2)]) : "—", t: undefined },
        ].map((s) => (
          <div key={s.l} className="px-4 py-2.5 shadow-[1px_0_0_var(--border),0_1px_0_var(--border)]">
            <dt className="text-xs text-muted-foreground">{s.l}</dt>
            <dd className={cn("font-heading text-xl font-medium tabular-nums", s.t === "bad" && Number(s.v) > 0 ? "text-status-bad" : s.t === "info" && Number(s.v) > 0 ? "text-status-info" : "")}>{s.v}</dd>
          </div>
        ))}
      </dl>

      {running.length > 0 && (
        <Box icon={ActivityIcon} accent="backup" title="Now" sub="Backups running or queued; the page follows them by itself">
          <ul className="space-y-2.5">
            {running.filter((j) => ["running", "preparing"].includes(j.state)).map((j) => {
              const p = (j.progress ?? {}) as Record<string, unknown>;
              const pct = p.bytesTotal ? Math.min(100, (Number(p.bytesIn ?? 0) / Number(p.bytesTotal)) * 100) : null;
              return (
                <li key={j.id} className="rounded-xl border bg-card p-3">
                  <p className="flex flex-wrap items-center gap-x-2 text-sm"><span className="font-medium">{j.server_name}</span><span className="text-muted-foreground">· {j.target?.name ?? j.reason.replace(/^Back up now: /, "")}</span><span className="ml-auto text-xs text-muted-foreground">{customerOf(j.server_id)}</span></p>
                  <div className="mt-2 h-2 overflow-hidden rounded-full bg-muted">{/* No total from the agent: a moving stripe says "working", never how far. */}{pct == null ? <div className="ox-working h-full w-full" /> : <div className="ox-progress h-full w-full bg-status-info" style={{ transform: `scaleX(${Math.max(2, pct) / 100})` }} />}</div>
                  <p className="mt-1.5 text-xs text-muted-foreground tabular-nums">{String(p.stage ?? j.state)}{p.bytesIn != null ? ` · ${bytes(Number(p.bytesIn))}${p.bytesTotal ? ` of ${bytes(Number(p.bytesTotal))}` : ""}` : ""}{p.rate ? ` · ${bytes(Number(p.rate))}/s` : ""}{pct != null ? ` · ${Math.round(pct)}%` : ""}</p>
                </li>
              );
            })}
          </ul>
          {running.some((j) => !["running", "preparing"].includes(j.state)) && (
            <div className="legacy mt-3"><JobsPanel rows={running.filter((j) => !["running", "preparing"].includes(j.state))} reload={reload} /></div>
          )}
        </Box>
      )}

      <Box icon={History} accent="backup" title="History" sub="Every backup with its result; open one for its checks, files, verification and restore tests" flush>
        <div className="flex flex-wrap items-center gap-2 px-4 pb-3">
          <span className="relative">
            <Search className="pointer-events-none absolute top-2 left-2.5 size-4 text-muted-foreground" aria-hidden />
            <Input type="search" aria-label="Search backups" placeholder="Search server or application" className="h-8 w-60 pl-8" value={q} onChange={(e) => setQ(e.target.value)} />
          </span>
          <select aria-label="Customer" className={sel} value={cust} onChange={(e) => setCust(e.target.value)}><option value="">All customers</option>{custs.map((c) => <option key={c}>{c}</option>)}</select>
          <select aria-label="Result" className={sel} value={result} onChange={(e) => setResult(e.target.value)}>
            <option value="">Any result</option>{Object.entries(RES).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}
          </select>
          <span className="ml-auto text-xs text-muted-foreground">{shown.length} of {entries.length}</span>
        </div>
        <ErrorBlock error={pk.error ?? err} what="the backups" />
        {msg && <p className="px-4 pb-2 text-sm text-status-ok">{msg}</p>}
        {!pk.data && !pk.error && <div className="px-4 pb-4"><LoadingBlock rows={4} /></div>}
        {days.map(([d, list]) => (
          <section key={d} className="border-t">
            <h3 className="bg-card/50 px-4 py-1.5 text-xs font-medium text-muted-foreground">{d}</h3>
            <ul className="divide-y">
              {list.map((e) => {
                const [word, tone] = RES[e.res]!;
                const isOpen = open === e.id;
                return (
                  <li key={e.id}>
                    <button type="button" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : e.id)} className="grid w-full grid-cols-[3.5rem_auto_minmax(0,1fr)_auto] items-center gap-3 px-4 py-2 text-left text-sm hover:bg-accent/30 xl:grid-cols-[3.5rem_auto_minmax(0,1fr)_9rem_6rem_6rem_5rem]">
                      <span className="font-mono text-xs text-muted-foreground tabular-nums">{new Date(e.at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", hour12: false })}</span>
                      <StatusIcon tone={tone} />
                      <span className="min-w-0"><span className="block truncate font-medium">{e.server} · {e.what}</span><span className="block truncate text-xs text-muted-foreground">{customerOf(e.serverId)}{e.j?.error ? ` · ${e.j.error}` : ""}</span></span>
                      <span className="hidden xl:block"><Pill tone={tone}>{word}</Pill></span>
                      <span className="hidden text-right font-mono text-xs tabular-nums xl:block" title="Size of the backup">{e.p ? bytes(e.p.bytes) : "—"}</span>
                      <span className="hidden text-right font-mono text-xs text-muted-foreground tabular-nums xl:block" title="New data sent to S3">{e.p?.data_added != null ? `+${bytes(e.p.data_added)}` : "—"}</span>
                      <span className="text-right text-xs text-muted-foreground tabular-nums">{dur(e.p?.duration_seconds)}</span>
                    </button>
                    {isOpen && (
                      <div className="space-y-2 border-t bg-background/30 px-4 py-3 xl:pl-24">
                        {e.p ? (
                          <>
                            <p className="text-xs text-muted-foreground">{evidence(e.p)[0]} · {when(e.p.created_at)}{e.p.held ? " · on hold" : ""}</p>
                            <Results p={e.p} />
                            {e.p.store_kind === "s3" ? <S3BackupActions p={e.p} busy={busy} act={act} role={me?.role ?? "viewer"} /> : <OlderPackage p={e.p} busy={busy} act={act} role={me?.role ?? "viewer"} />}
                            <RestoreTest p={e.p} busy={busy} act={act} />
                          </>
                        ) : (
                          <p className="text-sm"><span className="font-medium text-status-bad">The run failed</span> {agoText(e.at)}: <span className="font-mono text-xs">{e.j?.error ?? "no reason recorded"}</span>. The item's previous complete backup stays available.</p>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
        {shown.length > limit && <div className="border-t px-4 py-2"><Button size="sm" variant="ghost" onClick={() => setLimit(limit + 50)}>Show {Math.min(50, shown.length - limit)} more</Button></div>}
        {pk.data && !shown.length && <p className="border-t px-4 py-6 text-center text-sm text-muted-foreground">{entries.length ? "No backup matches." : "No backup yet."}</p>}
      </Box>
    </div>
  );
}
