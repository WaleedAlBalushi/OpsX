import { useMemo, useState } from "react";
import { Building2, ChevronRight, Database, HardDrive, Network, Search, ShieldCheck, X } from "lucide-react";
import { when } from "../../api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { LineChart } from "../charts";
import { EmptyNote, ErrorBlock, LoadingBlock } from "../page";
import { agoText, type Tone } from "../status";
import { BarList } from "../aws/kit";
import { bytes } from "../pages/RecoveryExport";
import { Box, Glyph, PartsBar, Pill } from "../workspace";
import { byGroup, good, kindOfKey, money, TONE, WORD, type Breakdown, type Item, type State } from "./types";

// Recovery › Storage (final improvements part 3): what S3 holds, grouped by customer. Each customer shows its subtotal,
// its backups and their state; inside a group the servers and applications sort by size, number of backups or the newest
// complete backup. Filters by customer, server, kind and backup state; selecting a customer in the chart filters the list.
// Three sizes stay apart: original (one copy of the newest backups), what Restic keeps (deduplicated, compressed) and what
// S3 physically holds (every object version). Each repository is counted once.

type Sort = "size" | "backups" | "newest";
type Status = State | "retired" | "unmeasured";
const STATUS_WORD = (s: Status) => (s === "retired" ? "No longer used" : s === "unmeasured" ? "Not measured" : WORD[s]);
const STATUS_TONE = (s: Status): Tone => (s === "retired" || s === "unmeasured" ? "unk" : TONE[s]);
const groupIcon = (id: string) => (id.startsWith("customer:") ? Building2 : id === "internal" ? ShieldCheck : id === "shared" ? Network : Database);

export function StorageView({ b, error, items }: { b: Breakdown | null; error: unknown; items: Item[] }) {
  const [owner, setOwner] = useState<string | null>(null);
  const [server, setServer] = useState("");
  const [kind, setKind] = useState("");
  const [status, setStatus] = useState("");
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<Sort>("size");
  const [closed, setClosed] = useState<Set<string> | null>(null);
  const [allOwners, setAllOwners] = useState(false);
  const byKey = useMemo(() => new Map(items.map((i) => [`${i.serverId}|${i.key}`, i])), [items]);
  if (error) return <ErrorBlock error={error} what="the storage measurements" />;
  if (!b) return <LoadingBlock rows={5} />;
  if (!b.repositories.length) return <EmptyNote title="Nothing stored in S3 yet">The first backup creates its repository in your bucket; OpsX measures it straight after and every day.</EmptyNote>;

  const t = b.total;
  const original = b.owners.reduce((m, o) => m + o.originalBytes, 0);
  const restic = b.repositories.reduce((m, r) => m + (r.resticBytes ?? 0), 0);
  const repoOf = (r: Breakdown["repositories"][number]) => {
    const it = byKey.get(`${r.serverId ?? "opsx"}|${r.appKey}`);
    const st: Status = r.retired ? "retired" : it ? it.status.state : r.s3Bytes == null ? "unmeasured" : r.lastGoodAt ? "saved" : "not_saved";
    return { ...r, name: it?.name ?? r.appKey, kind: kindOfKey(r.appKey), status: st };
  };
  const all = b.repositories.map(repoOf);
  const owners = [...b.owners].sort(byGroup);
  const servers = [...new Set(all.filter((r) => !owner || r.owner.id === owner).map((r) => r.server))].sort();
  const kinds = [...new Set(all.map((r) => r.kind))].sort();
  const statuses = [...new Set(all.map((r) => r.status))];
  const qq = q.trim().toLowerCase();
  const rows = all.filter((r) => (!owner || r.owner.id === owner) && (!server || r.server === server) && (!kind || r.kind === kind) && (!status || r.status === status)
    && (!qq || `${r.server} ${r.name} ${r.appKey}`.toLowerCase().includes(qq)));
  const sorter = (x: (typeof rows)[number], y: (typeof rows)[number]) =>
    sort === "size" ? (y.s3Bytes ?? -1) - (x.s3Bytes ?? -1) : sort === "backups" ? y.backups - x.backups : (y.lastGoodAt ?? "").localeCompare(x.lastGoodAt ?? "");
  const groups = owners.map((o) => ({ o, list: rows.filter((r) => r.owner.id === o.id).sort(sorter) })).filter((g) => g.list.length);
  // Many customers: open the groups with problems and the first few; the rest fold to one line each.
  const isClosed = (id: string) => (closed ? closed.has(id) : groups.length > 8 && !groups.slice(0, 4).some((g) => g.o.id === id) && !groups.find((g) => g.o.id === id)?.list.some((r) => ["failed", "gaps", "stale"].includes(r.status)));
  const toggle = (id: string) => {
    const n = new Set(closed ?? groups.filter((g) => isClosed(g.o.id)).map((g) => g.o.id));
    if (n.has(id)) n.delete(id);
    else n.add(id);
    setClosed(n);
  };
  const days = [...new Set(b.growth.map((g) => g.day))].sort();
  const byDay = (o?: string | null) => days.map((day) => ({ t: new Date(`${day}T00:00:00Z`).getTime(), v: b.growth.filter((g) => g.day === day && (!o || g.owner === o)).reduce((m, g) => m + g.bytes, 0) / 1e9 }));
  const label = (id: string) => b.owners.find((o) => o.id === id)?.label ?? id;
  const filtered = !!(owner || server || kind || status || qq);
  const clear = () => { setOwner(null); setServer(""); setKind(""); setStatus(""); setQ(""); };
  const sel = "h-8 rounded-md border bg-transparent px-2 text-sm";

  return (
    <div className="space-y-5">
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <Box icon={HardDrive} accent="storage" title="What the bucket holds" sub={`${t.repositories} repositories · ${t.backups} backups · measured in S3${t.unmeasured ? ` · ${t.unmeasured} not measured yet` : ""}`}>
          <div className="grid gap-4 sm:grid-cols-[auto_minmax(0,1fr)] sm:items-center">
            <div>
              <p className="font-heading text-3xl font-medium tabular-nums">{bytes(t.s3Bytes)}</p>
              <p className="text-sm text-muted-foreground">about <span className="text-foreground">{money(t.estimatedMonthlyCost)}</span> a month</p>
              <p className="text-xs text-muted-foreground">S3 Standard at ${t.priceGbMonth}/GB-month, requests not included</p>
            </div>
            <SizeBars original={original} restic={restic} s3={t.s3Bytes} />
          </div>
        </Box>
        <Box icon={Building2} accent="customer" title="By customer" sub="Select one to filter the list below" action={owner ? <Button size="sm" variant="ghost" onClick={() => setOwner(null)}><X /> All customers</Button> : undefined}>
          <BarList label="S3 storage by customer" selected={owner} onSelect={(k) => { setOwner(k); setServer(""); }}
            items={(allOwners ? owners : [...b.owners].sort((x, y) => y.s3Bytes - x.s3Bytes).filter((o, i) => i < 8 || o.id === owner)).map((o) => ({ key: o.id, label: o.label, value: o.s3Bytes, text: bytes(o.s3Bytes), sub: `${money(o.estimatedMonthlyCost)}/month · ${o.servers} server${o.servers === 1 ? "" : "s"} · ${o.backups} backups`, tone: "info" as Tone }))} />
          {owners.length > 8 && (
            <button type="button" className="mt-2 text-sm text-primary hover:underline" onClick={() => setAllOwners(!allOwners)}>
              {allOwners ? "Show the eight largest" : `Show all ${owners.length} (the eight largest are shown)`}
            </button>
          )}
        </Box>
      </div>

      <Box icon={HardDrive} accent="storage" title={owner ? `${label(owner)}: servers and applications` : "Servers and applications by customer"}
        sub="Each repository once: what S3 holds for it (every version), what Restic keeps and the original size of its newest backup" flush
        action={filtered ? <Button size="sm" variant="ghost" onClick={clear}><X /> Show everything</Button> : undefined}>
        <div className="flex flex-wrap items-center gap-2 px-4 pb-3">
          <span className="relative">
            <Search className="pointer-events-none absolute top-2 left-2.5 size-4 text-muted-foreground" aria-hidden />
            <Input type="search" aria-label="Search" placeholder="Search server or application" className="h-8 w-60 pl-8" value={q} onChange={(e) => setQ(e.target.value)} />
          </span>
          <select aria-label="Customer" className={sel} value={owner ?? ""} onChange={(e) => { setOwner(e.target.value || null); setServer(""); }}>
            <option value="">All customers</option>
            {owners.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
          </select>
          <select aria-label="Server" className={sel} value={server} onChange={(e) => setServer(e.target.value)}>
            <option value="">All servers</option>
            {servers.map((s) => <option key={s}>{s}</option>)}
          </select>
          <select aria-label="Kind" className={sel} value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="">All kinds</option>
            {kinds.map((k) => <option key={k}>{k}</option>)}
          </select>
          <select aria-label="Backup state" className={sel} value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">Any state</option>
            {statuses.map((s) => <option key={s} value={s}>{STATUS_WORD(s)}</option>)}
          </select>
          <label className="ml-auto flex items-center gap-2 text-xs text-muted-foreground">Sort
            <select aria-label="Sort" className={sel} value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
              <option value="size">Largest in S3</option>
              <option value="backups">Most backups</option>
              <option value="newest">Newest complete backup</option>
            </select>
          </label>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[860px] text-sm">
            <thead className="border-y bg-card/60 text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-4 py-2 font-medium">Server · application</th>
                <th className="px-3 py-2 font-medium">State</th>
                <th className="px-3 py-2 text-right font-medium" title="Physically stored in S3, every object version">In S3</th>
                <th className="px-3 py-2 text-right font-medium" title="Deduplicated and compressed data Restic keeps">Restic keeps</th>
                <th className="px-3 py-2 text-right font-medium" title="The newest complete backup before deduplication">Original</th>
                <th className="px-3 py-2 text-right font-medium">Backups</th>
                <th className="px-4 py-2 font-medium">Newest complete</th>
              </tr>
            </thead>
            {groups.map(({ o, list }) => {
              const shut = isClosed(o.id);
              const sub = list.reduce((m, r) => m + (r.s3Bytes ?? 0), 0);
              const n = (f: (s: Status) => boolean) => list.filter((r) => f(r.status)).length;
              const ok = n((s) => s !== "retired" && s !== "unmeasured" && good(s as State));
              const bad = n((s) => s === "failed");
              const gaps = n((s) => s === "gaps" || s === "stale");
              const newest = list.map((r) => r.lastGoodAt).filter((x): x is string => !!x).sort().at(-1) ?? null;
              return (
                <tbody key={o.id} className="border-b">
                  <tr className="bg-card/40">
                    <th colSpan={7} className="p-0 text-left font-normal">
                      <button type="button" aria-expanded={!shut} onClick={() => toggle(o.id)} className="flex w-full flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5 text-left hover:bg-accent/40">
                        <ChevronRight className={cn("size-4 shrink-0 text-muted-foreground transition-transform duration-(--dur-1)", !shut && "rotate-90")} aria-hidden />
                        <Glyph icon={groupIcon(o.id)} accent={o.id.startsWith("customer:") ? "customer" : o.id === "internal" ? "backup" : "neutral"} size="sm" />
                        <span className="min-w-0 font-medium text-foreground">{o.label}</span>
                        <span className="text-xs text-muted-foreground">{list.length} of {o.repositories} repositor{o.repositories === 1 ? "y" : "ies"}</span>
                        <PartsBar className="hidden w-28 sm:flex" parts={[{ value: ok, tone: "ok", label: "saved" }, { value: gaps, tone: "warn", label: "incomplete or out of date" }, { value: bad, tone: "bad", label: "failed" }, { value: list.length - ok - gaps - bad, tone: "unk", label: "other" }]} />
                        {bad > 0 && <Pill tone="bad">{bad} failed</Pill>}
                        {gaps > 0 && <Pill tone="warn">{gaps} incomplete or out of date</Pill>}
                        <span className="ml-auto flex items-center gap-4 text-xs text-muted-foreground tabular-nums">
                          <span><span className="font-mono text-sm text-foreground">{bytes(sub)}</span> in S3</span>
                          <span>{list.reduce((m, r) => m + r.backups, 0)} backups</span>
                          <span>newest {newest ? agoText(newest) : "none"}</span>
                        </span>
                      </button>
                    </th>
                  </tr>
                  {!shut && list.map((r) => (
                    <tr key={r.id} className="hover:bg-accent/30">
                      <td className="max-w-[380px] px-4 py-2 pl-12">
                        <span className="block truncate font-medium text-foreground" title={r.name}>{r.server} · {r.name}</span>
                        <span className="block truncate font-mono text-xs text-muted-foreground" title={r.appKey}>{r.kind} · {r.appKey}</span>
                      </td>
                      <td className="px-3 py-2"><Pill tone={STATUS_TONE(r.status)}>{STATUS_WORD(r.status)}</Pill></td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums" title={r.measureError ?? (r.measuredAt ? `measured ${when(r.measuredAt)}` : undefined)}>{r.s3Bytes != null ? bytes(r.s3Bytes) : r.measureError ? <span className="text-status-warn">error</span> : "—"}</td>
                      <td className="px-3 py-2 text-right font-mono text-muted-foreground tabular-nums">{r.resticBytes != null ? bytes(r.resticBytes) : "—"}</td>
                      <td className="px-3 py-2 text-right font-mono text-muted-foreground tabular-nums">{r.originalBytes != null ? bytes(r.originalBytes) : "—"}</td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums">{r.backups}</td>
                      <td className="px-4 py-2 text-muted-foreground">{r.lastGoodAt ? agoText(r.lastGoodAt) : "none"}</td>
                    </tr>
                  ))}
                </tbody>
              );
            })}
          </table>
          {!groups.length && <p className="px-4 py-6 text-center text-sm text-muted-foreground">Nothing matches. <button type="button" className="text-primary hover:underline" onClick={clear}>Show everything</button></p>}
        </div>
      </Box>

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <Box icon={HardDrive} accent="storage" title={`Growth${owner ? ` · ${label(owner)}` : ""}`} sub={days.length < 2 ? `Growth shows from the second day of measurements (first: ${days[0] ?? "none yet"})` : `GB in S3, one measurement a day · ${days.length} days`}>
          {days.length >= 2 ? <LineChart label="Stored in S3 per day" unit="GB" height={170} series={[{ name: owner ? label(owner) : "Everything", tone: "primary", points: byDay(owner) }]} /> : (
            <div className="grid h-[170px] place-items-center rounded-lg border border-dashed text-sm text-muted-foreground">{days.length ? `${bytes(byDay(owner)[0]!.v * 1e9)} on ${days[0]}` : "No measurement yet"}</div>
          )}
        </Box>
        <Box icon={ShieldCheck} accent="backup" title="Versions and retention" sub="What is kept, and for how long">
          <ul className="space-y-2 text-sm">
            {b.retention.policies.map((p) => (
              <li key={p.name} className="flex items-center justify-between gap-3"><span className="min-w-0 truncate">{p.name}</span><span className="shrink-0 text-xs text-muted-foreground">newest {p.keepLast}{p.state !== "active" ? ` · ${p.state}` : ""}</span></li>
            ))}
            <li className="border-t pt-2 text-xs text-muted-foreground">Older S3 object versions are removed by the bucket after {b.retention.olderVersionsDays} days; nobody can delete a version by request.</li>
            <li className="text-xs text-muted-foreground">Leftovers of failed runs are cleaned {b.retention.orphansAfterDays} day later. The newest usable backup of an item is always kept.</li>
          </ul>
        </Box>
      </div>
    </div>
  );
}

/** Original, what Restic keeps and what S3 holds, on one scale. The last part of S3 is the difference: older versions
 *  and repository overhead, worked out, not measured on its own. */
function SizeBars({ original, restic, s3 }: { original: number; restic: number; s3: number }) {
  const max = Math.max(original, restic, s3, 1);
  const extra = Math.max(0, s3 - restic);
  const rows: Array<{ label: string; value: number; note: string; cls: string; split?: boolean }> = [
    { label: "Original data", value: original, note: "one copy of the newest backups, before deduplication", cls: "bg-muted-foreground/50" },
    { label: "Restic keeps", value: restic, note: "deduplicated and compressed, every kept backup", cls: "bg-violet-500/80" },
    { label: "S3 holds", value: s3, note: extra ? `${bytes(extra)} of it is older object versions and overhead (the difference)` : "measured in the bucket, every version", cls: "bg-violet-500", split: extra > 0 },
  ];
  return (
    <ul className="space-y-2.5">
      {rows.map((r) => (
        <li key={r.label} className="space-y-1">
          <p className="flex items-baseline justify-between gap-3 text-sm"><span>{r.label}</span><span className="font-mono text-sm tabular-nums">{bytes(r.value)}</span></p>
          <div className="flex h-2 overflow-hidden rounded-full bg-muted">
            {r.split ? (
              <>
                <span className={cn("h-full", r.cls)} style={{ width: `${(restic / max) * 100}%` }} />
                <span className="h-full bg-[repeating-linear-gradient(135deg,var(--color-violet-500)_0_2px,transparent_2px_5px)]" style={{ width: `${(extra / max) * 100}%` }} />
              </>
            ) : (
              <span className={cn("h-full", r.cls)} style={{ width: `${(r.value / max) * 100}%` }} />
            )}
          </div>
          <p className="text-xs text-muted-foreground">{r.note}</p>
        </li>
      ))}
    </ul>
  );
}
