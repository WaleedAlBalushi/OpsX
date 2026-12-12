import { capAll } from "../report/source";
import { useEffect, useState } from "react";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import { CustomerName } from "../customer-name";
import { ChevronRight, Copy, ScrollText } from "lucide-react";
import { api } from "../../api";
import { useAuth } from "../../auth";
import { duration, firstSentence, readResult } from "../../facts";
import { useInScope, useScope } from "../../scope";
import { useLoad } from "../../ui";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { BandBars } from "../charts";
import { EmptyNote, ErrorBlock, LoadingBlock, Meter, Section, StatStrip } from "../page";
import { ago, agoText, StatusBadge, StatusIcon, toneOf, type Tone } from "../status";
import { SplunkFrame } from "./Splunk";
import { Explain as Fold } from "../explain";

// Infrastructure & Cloud · Splunk (V3), the other four views. Every read is read-only on the customer's Splunk.
// Server performance: "Are the servers that carry customer data healthy?" GET /api/infrastructure.
// Diagnostics: "What went wrong inside this Splunk, without the noise?" GET /api/logs/splunkd/:id(?range=), /lines.
// Scheduled searches: "Did the approved searches run as approved?" (execution only, never detection quality)
//   GET /api/telemetry/scheduled-searches; leads approve proposed searches (POST /api/baseline/:id/approve).
// Forwarders: what each Splunk reports about forwarders connecting to it. GET /api/splunk/forwarders.

// Splunk's default minFreeSpace (server.conf): below it, searches stop. Default, not read from the server.
const SPLUNK_MIN_FREE_MB = 5000;
const gb = (mb: number | null | undefined) => (mb == null ? "—" : `${(mb / 1024).toFixed(1)} GB`);
const num = (n: number) => n.toLocaleString("en-US");

function Seg<T extends string>({ label, value, onChange, options }: { label: string; value: T; onChange: (v: T) => void; options: Array<[T, string]> }) {
  return (
    <div role="group" aria-label={label} className="ox-segs h-8">
      {options.map(([k, l]) => (
        <button key={k} type="button" aria-pressed={value === k} onClick={() => onChange(k)} className="ox-seg h-full px-2.5 text-xs">
          {l}
        </button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Server performance

interface Partition {
  mount: string;
  capacityMb: number | null;
  availableMb: number | null;
}
interface Host {
  host: string;
  time: string | null;
  cpuPercent: number | null;
  memUsedMb: number | null;
  memTotalMb: number | null;
  load1m: number | null;
  partitions: Partition[];
}
interface Conn {
  id: string;
  name: string;
  host: string;
  port: number;
  status: string;
  customer_id: string | null;
  customer_name: string | null;
  health: { condition: string; explanation: string } | null;
  health_at: string | null;
  resources: { hosts: Host[]; error?: string } | null;
  resources_at: string | null;
}
const memPct = (h?: Host) => (h?.memUsedMb != null && h.memTotalMb ? (h.memUsedMb / h.memTotalMb) * 100 : null);
const rootDisk = (h?: Host) => h?.partitions.find((p) => p.mount === "/") ?? h?.partitions[0];
const lowDisk = (p?: Partition) => p?.availableMb != null && p.availableMb < SPLUNK_MIN_FREE_MB * 1.2;
const usedPct = (p?: Partition) => (p?.availableMb != null && p.capacityMb ? 100 - (p.availableMb / p.capacityMb) * 100 : null);
const meterTone = (v: number | null | undefined): Tone => (v == null ? "unk" : v >= 90 ? "bad" : v >= 75 ? "warn" : "info");

export function ServerPerformancePage() {
  const inScope = useInScope();
  const { tick } = useScope();
  const all = useLoad(() => api.get<Conn[]>("/infrastructure"), [tick]);
  const data = all.data?.filter((k) => inScope(k.customer_id));
  const [sel, setSel] = useState<string | null>(null);
  const picked = data?.find((k) => k.id === sel) ?? data?.[0];
  const hosts = (k: Conn) => k.resources?.hosts ?? [];
  const cond = (k: Conn) => k.health?.condition ?? "unknown";
  const low = (data ?? []).filter((k) => hosts(k).some((h) => h.partitions.some(lowDisk))).length;
  const notOk = (data ?? []).filter((k) => cond(k) !== "healthy").length;
  const noRead = (data ?? []).filter((k) => !hosts(k).length).length;
  return (
    <SplunkFrame
      title={!data ? "Server performance" : !data.length ? "No servers connected" : low ? `${low} server${low > 1 ? "s" : ""} low on disk` : notOk ? `${notOk} of ${data.length} report a Splunk health warning` : `All ${data.length} servers healthy`}
      tone={!data?.length ? undefined : low ? "bad" : data.some((k) => cond(k) === "unknown") ? "unk" : notOk ? "warn" : "ok"}
      sub="Are the servers that carry customer data healthy? Measured by Splunk itself (_introspection, about every 10 min) and its health report (every 5 min)."
    >
      <ErrorBlock error={all.error} what="the servers" />
      {!data && !all.error && <LoadingBlock rows={5} />}
      {data && data.length === 0 && (
        <EmptyNote title="No servers connected" action={<Button asChild size="sm"><Link to="/connections/manage">Add a connection</Link></Button>}>
          Connect a Splunk server. OpsX reads its health report and its own CPU, memory and disk measurements.
        </EmptyNote>
      )}
      {data && data.length > 0 && picked && (
        <>
          <StatStrip
            items={[
              { label: "Health report green", value: data.length - notOk, unit: `of ${data.length}`, tone: notOk ? "warn" : "ok", note: "Splunk's own health report" },
              { label: "Low on disk", value: low, tone: low ? "bad" : "ok", note: "under 6 GB free; searches stop at 5 GB" },
              { label: "No resource readings", value: noRead, tone: noRead ? "unk" : "ok", note: "CPU, memory, disk not reported" },
            ]}
          />
          <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
            <Section title="Servers" description="Select one for its hosts and disks." className="xl:col-span-2" flush>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-5">Server</TableHead>
                    <TableHead>Serves</TableHead>
                    <TableHead className="w-28">CPU</TableHead>
                    <TableHead className="w-28">Memory</TableHead>
                    <TableHead className="text-right">Disk free</TableHead>
                    <TableHead>Access</TableHead>
                    <TableHead className="pr-5">State</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.map((k) => {
                    const h = hosts(k)[0];
                    const m = memPct(h);
                    const d = rootDisk(h);
                    return (
                      <TableRow key={k.id} data-state={picked.id === k.id ? "selected" : undefined} className="cursor-pointer" onClick={() => setSel(k.id)}>
                        <TableCell className="pl-5">
                          <button type="button" onClick={() => setSel(k.id)} className="text-left font-medium hover:underline">{k.name}</button>
                          <div className="font-mono text-xs text-muted-foreground">{h?.host ?? k.host}</div>
                        </TableCell>
                        <TableCell className="text-sm" onClick={(ev) => ev.stopPropagation()}><CustomerName id={k.customer_id} name={k.customer_name} section="environment" /></TableCell>
                        <TableCell>
                          <div className="space-y-1"><Meter percent={h?.cpuPercent ?? null} tone={meterTone(h?.cpuPercent)} label="CPU" /><span className="text-xs tabular-nums">{h?.cpuPercent != null ? `${h.cpuPercent}%` : "—"}</span></div>
                        </TableCell>
                        <TableCell>
                          <div className="space-y-1"><Meter percent={m} tone={meterTone(m)} label="Memory" /><span className="text-xs tabular-nums">{m !== null ? `${Math.round(m)}%` : "—"}</span></div>
                        </TableCell>
                        <TableCell className={cn("text-right tabular-nums", lowDisk(d) && "text-status-bad")}>{gb(d?.availableMb)}</TableCell>
                        <TableCell><StatusBadge tone={k.status === "ok" ? "ok" : k.status === "failed" ? "bad" : "unk"} label={k.status === "ok" ? "Verified" : k.status.replace("_", " ")} /></TableCell>
                        <TableCell className="pr-5"><StatusBadge condition={cond(k)} /></TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </Section>
            <Section key={picked.id} className="v3-fade" title={picked.name} description={`Splunk · ${picked.customer_name ?? "shared"} · ${picked.host}:${picked.port}`} action={<StatusBadge condition={cond(picked)} />}>
              <div className="space-y-4 text-sm">
                <Explain text={picked.health?.explanation ?? "Health report not read yet."} />
                {hosts(picked).map((h) => (
                  <div key={h.host} className="space-y-2 rounded-lg border p-3">
                    <div className="font-mono text-xs">{h.host}</div>
                    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
                      <dt className="text-muted-foreground">CPU</dt>
                      <dd>{h.cpuPercent != null ? `${h.cpuPercent}%` : "not reported"}</dd>
                      <dt className="text-muted-foreground">Memory</dt>
                      <dd>{memPct(h) !== null ? `${gb(h.memUsedMb)} of ${gb(h.memTotalMb)}` : "not reported"}</dd>
                      <dt className="text-muted-foreground">Load (1 min, per CPU)</dt>
                      <dd>{h.load1m ?? "not reported"}</dd>
                      <dt className="text-muted-foreground">Measured</dt>
                      <dd>{h.time ? `${agoText(h.time)}` : "—"}</dd>
                    </dl>
                    {h.partitions.map((p) => (
                      <div key={p.mount} className="space-y-1">
                        <div className="flex justify-between text-xs"><span className="font-mono">{p.mount}</span><span className={cn("tabular-nums", lowDisk(p) && "text-status-bad")}>{gb(p.availableMb)} free of {gb(p.capacityMb)}</span></div>
                        <Meter percent={usedPct(p)} tone={lowDisk(p) ? "bad" : meterTone(usedPct(p))} label={`Disk ${p.mount} used`} />
                      </div>
                    ))}
                  </div>
                ))}
                {picked.resources?.error && <p className="flex items-start gap-2 text-status-warn"><StatusIcon tone="warn" className="mt-0.5" />{picked.resources.error}</p>}
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" asChild><Link to={`/splunk/${picked.id}?tab=performance`}>Why? CPU · memory · disk</Link></Button>
                  <Button size="sm" variant="outline" asChild><Link to="/topology">On the map</Link></Button>
                  <Button size="sm" variant="outline" asChild><Link to={`/changes/new?title=${encodeURIComponent(`Change on ${picked.name}`)}`}>Request a change</Link></Button>
                </div>
              </div>
            </Section>
          </div>
          <p className="text-xs text-muted-foreground"><Fold>{"Servers without Splunk need a cloud connector, which is not built yet. The 5 GB line is Splunk's default minFreeSpace, not read from each server."}</Fold></p>
        </>
      )}
    </SplunkFrame>
  );
}

// Splunk's health text can run to a long list of file paths: two lines, the rest on request.
function Explain({ text }: { text: string }) {
  const [full, setFull] = useState(false);
  const long = text.length > 160;
  return (
    <div>
      <p className={cn("break-words", long && !full && "line-clamp-2")}>{text}</p>
      {long && (
        <button type="button" onClick={() => setFull((v) => !v)} aria-expanded={full} className="mt-1 text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline">
          {full ? "Less" : "Full text"}
        </button>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Forwarders

interface FwdRow {
  connection_id: string;
  connection: string;
  customer_id: string | null;
  customer: string | null;
  name: string;
  observed_at: string;
  status: string | null;
  condition: string | null;
  actual: string | null;
}

export function ForwardersPage() {
  const { scope, tick } = useScope();
  const { data, error } = useLoad(() => api.get<FwdRow[]>(`/splunk/forwarders${scope ? `?customerId=${scope}` : ""}`), [scope, tick]);
  const [text, setText] = useState("");
  const bad = (data ?? []).filter((f) => f.condition && f.condition !== "healthy").length;
  const watched = (data ?? []).filter((f) => f.condition).length;
  const q = text.trim().toLowerCase();
  const rows = (data ?? []).filter((f) => !q || `${f.name} ${f.connection} ${f.customer ?? ""}`.toLowerCase().includes(q));
  return (
    <SplunkFrame
      title={!data ? "Forwarders" : !data.length ? "No forwarder reported" : bad ? `${bad} forwarder${bad > 1 ? "s" : ""} not connected` : `${data.length} forwarder${data.length === 1 ? "" : "s"} reported`}
      tone={!data?.length ? undefined : bad ? "bad" : "ok"}
      sub="Forwarders each Splunk has seen connect, where Splunk exposes them. An empty list means none were reported, not that none exist."
    >
      <ErrorBlock error={error} what="forwarders" />
      {!data && !error && <LoadingBlock rows={4} />}
      {data && (
        <>
          {data.length > 0 && (
            <StatStrip
              items={[
                { label: "Reported", value: data.length, note: "by the connected Splunks" },
                { label: "Watched by a check", value: watched, tone: watched < data.length ? "unk" : "ok", note: `${data.length - watched} without a check or waiting for approval` },
                { label: "Not connected", value: bad, tone: bad ? "bad" : "ok", note: "checks that failed" },
              ]}
            />
          )}
          <Section title="Forwarders" action={<Input type="search" aria-label="Search forwarders" placeholder="Search" className="h-8 w-48" value={text} onChange={(e) => setText(e.target.value)} />} flush>
            {data.length === 0 ? (
              <div className="px-5"><EmptyNote title="No forwarder data">No connected Splunk reports forwarders. Data may arrive another way, such as HEC.</EmptyNote></div>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-5">Forwarder</TableHead>
                    <TableHead>Splunk</TableHead>
                    <TableHead>Customer</TableHead>
                    <TableHead>Check</TableHead>
                    <TableHead className="pr-5">Seen by discovery</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((f) => (
                    <TableRow key={`${f.connection_id}${f.name}`}>
                      <TableCell className="pl-5 font-mono text-xs">{f.name}</TableCell>
                      <TableCell><Link to={`/splunk/${f.connection_id}`} className="hover:underline">{f.connection}</Link></TableCell>
                      <TableCell><CustomerName id={f.customer_id} name={f.customer} section="environment" /></TableCell>
                      <TableCell>
                        {f.condition ? (
                          <span className="flex flex-col gap-0.5"><StatusBadge condition={f.condition} />{f.actual && <span className="text-xs text-muted-foreground">{f.actual}</span>}</span>
                        ) : (
                          <span className="text-xs text-muted-foreground">{f.status === "proposed" ? "Waiting for approval" : "No check"}</span>
                        )}
                      </TableCell>
                      <TableCell className="pr-5 text-sm text-muted-foreground">{agoText(f.observed_at)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </Section>
        </>
      )}
    </SplunkFrame>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Scheduled searches

interface SearchItem {
  id: string;
  customer_id: string;
  customer_name: string;
  subject: string;
  value: number;
  status: string;
  note: string | null;
  condition: string | null;
  evidence: string | null;
  explanation: string | null;
  detail: Record<string, unknown> | null;
  evaluated_at: string | null;
  stale: boolean | null;
  issue_id: string | null;
}
interface Known {
  connection_id: string;
  connection_name: string;
  customer_id: string | null;
  subject: string;
  value: { cron: string | null; intervalMinutes: number | null; disabled: boolean; ok25h: boolean | null; errored25h: number | null; lastError: string | null };
}
interface SchedServer {
  id: string;
  name: string;
  customer_id: string | null;
  customer_name: string | null;
  scheduler: { condition: string; explanation: string; runs?: number; skipped?: number } | null;
  observed_at: string | null;
}
const searchName = (subject: string) => subject.slice(subject.indexOf("/") + 1);
const searchApp = (subject: string) => subject.slice(0, subject.indexOf("/"));
const fresh = (iso: string | null, min = 15) => !!iso && Date.now() - new Date(iso).getTime() < min * 60_000;
const ORDER = ["broken", "degraded", "unknown", "healthy"];
// Why a readable scheduled search is not watched, said plainly, never left out.
function notWatchedWhy(k: Known): string {
  if (!k.customer_id) return "shared Splunk · ownership not assigned";
  if (k.value.disabled) return "disabled";
  if (k.value.intervalMinutes === null) return "runs weekly or less often, or schedule not understood";
  if (k.value.intervalMinutes > 1440) return "runs less than daily";
  if (k.value.ok25h === false) return k.value.errored25h ? "every run failed in 25 h" : "no successful run in 25 h";
  return "not approved";
}

export function ScheduledSearchesPage() {
  const inScope = useInScope();
  const { tick } = useScope();
  const role = useAuth().me?.user.role;
  const lead = role === "admin" || role === "soc_lead";
  const d = useLoad(() => api.get<{ servers: SchedServer[]; items: SearchItem[]; known: Known[] }>("/telemetry/scheduled-searches"), [tick]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const [text, setText] = useState("");
  const items = (d.data?.items ?? []).filter((i) => inScope(i.customer_id));
  const approved = items.filter((i) => i.status === "approved");
  const waiting = items.filter((i) => i.status === "proposed");
  const servers = (d.data?.servers ?? []).filter((x) => inScope(x.customer_id, true));
  const st = (i: SearchItem) => (!i.condition || i.stale ? "unknown" : i.condition);
  const bad = approved.filter((i) => ["broken", "degraded"].includes(st(i)));
  const watchedSubjects = new Set(items.map((i) => `${i.customer_id}|${i.subject}`));
  const unwatched = (d.data?.known ?? []).filter((k) => inScope(k.customer_id, true) && !watchedSubjects.has(`${k.customer_id}|${k.subject}`));
  const q = text.trim().toLowerCase();
  const sorted = [...approved]
    .filter((i) => !q || `${i.subject} ${i.customer_name}`.toLowerCase().includes(q))
    .sort((a, b) => ORDER.indexOf(st(a)) - ORDER.indexOf(st(b)) || a.subject.localeCompare(b.subject));
  const approveSome = async (ids: string[]) => {
    setBusy(true);
    setErr(null);
    try {
      // One request per search, so every approval is audited on its own.
      for (const id of ids) await api.post(`/baseline/${id}/approve`, {});
      d.reload();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <SplunkFrame
      title={!d.data ? "Scheduled searches" : bad.length ? `${bad.length} approved search${bad.length > 1 ? "es" : ""} not running as approved` : approved.length ? `All ${approved.length} approved searches ran as approved` : "No scheduled search approved yet"}
      tone={!d.data ? undefined : bad.length ? "bad" : approved.length ? "ok" : "unk"}
      sub="Did each approved search run on time, not skipped and without errors? This checks execution, not whether the detection is correct."
    >
      <ErrorBlock error={d.error} what="scheduled searches" />
      {!d.data && !d.error && <LoadingBlock rows={6} />}
      {d.data && (
        <>
          <StatStrip
            items={[
              { label: "Approved", value: approved.length, note: "watched every 5 min" },
              { label: "Not running as approved", value: bad.length, tone: bad.length ? "bad" : "ok", note: "late, skipped or failing" },
              { label: "Waiting for approval", value: waiting.length, tone: waiting.length ? "warn" : undefined, note: "found by discovery" },
              { label: "Readable, not watched", value: unwatched.length, tone: unwatched.length ? "unk" : undefined, note: "each with the reason below" },
            ]}
          />
          {servers.length > 0 && (
            <Section title="Search schedulers" description="Each Splunk's scheduler, last 15 minutes." flush>
              <ul className="divide-y border-t">
                {servers.map((x) => (
                  <li key={x.id} className="flex flex-wrap items-start gap-3 px-5 py-2.5 text-sm">
                    <span className="min-w-40">
                      <Link to={`/splunk/${x.id}`} className="font-medium hover:underline">{x.name}</Link>
                      <span className="block text-xs text-muted-foreground"><CustomerName id={x.customer_id} name={x.customer_name} none="shared" section="environment" className="hover:underline" /></span>
                    </span>
                    <StatusBadge condition={x.scheduler && fresh(x.observed_at) ? x.scheduler.condition : "unknown"} />
                    <span className="min-w-0 flex-1 text-muted-foreground">{x.scheduler ? firstSentence(x.scheduler.explanation) : "Not read yet."}</span>
                  </li>
                ))}
              </ul>
            </Section>
          )}
          {waiting.length > 0 && (
            <Section
              title={`${waiting.length} scheduled search${waiting.length > 1 ? "es" : ""} waiting for approval`}
              description="Enabled, at least daily, ran successfully in the last 25 h."
              className="border-status-warn/40"
              action={lead ? <Button size="sm" disabled={busy} onClick={() => approveSome(waiting.map((w) => w.id))}>{busy ? "Approving…" : `Approve these ${waiting.length}`}</Button> : <span className="text-xs text-muted-foreground">A SOC lead or admin approves them</span>}
            >
              <ErrorBlock error={err} what="the approval" />
              <Collapsible>
                <CollapsibleTrigger className="group/r flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
                  <ChevronRight className="size-4 transition-transform duration-(--dur-2) group-data-[state=open]/r:rotate-90" /> Review them
                </CollapsibleTrigger>
                <CollapsibleContent>
                  <ul className="mt-2 space-y-1 text-sm">
                    {waiting.map((w) => (
                      <li key={w.id}>
                        <span className="font-mono text-xs">{searchName(w.subject)}</span>
                        <span className="text-muted-foreground"> · {searchApp(w.subject)} · {w.customer_name} · every {duration(w.value)}</span>
                      </li>
                    ))}
                  </ul>
                </CollapsibleContent>
              </Collapsible>
            </Section>
          )}
          <Section title="Approved searches" description="Worst first." action={<Input type="search" aria-label="Search searches" placeholder="Search" className="h-8 w-48" value={text} onChange={(e) => setText(e.target.value)} />} flush>
            {approved.length === 0 ? (
              <div className="px-5"><EmptyNote title="No scheduled search approved yet">Approve discovered searches above, or run discovery on the customer's Splunk.</EmptyNote></div>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-5">Search</TableHead>
                    <TableHead>Condition</TableHead>
                    <TableHead className="min-w-60">Measured</TableHead>
                    <TableHead className="pr-5" />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {sorted.map((i) => {
                    const rd = readResult({ kind: "scheduled_search", condition: st(i), evidence: i.evidence, detail: i.detail, value: i.value, explanation: i.explanation });
                    const lp = rd.limit ? Math.min(100, (rd.limit.value / Math.max(rd.limit.scale ?? Math.max(rd.limit.value, rd.limit.limit) * 1.1, 1e-9)) * 100) : null;
                    return (
                      <TableRow key={i.id}>
                        <TableCell className="max-w-80 pl-5 whitespace-normal">
                          <span className="font-mono text-xs">{searchName(i.subject)}</span>
                          <div className="text-xs text-muted-foreground">{searchApp(i.subject)} · <CustomerName id={i.customer_id} name={i.customer_name} section="environment" className="hover:underline" /> · every {duration(i.value)}</div>
                        </TableCell>
                        <TableCell><StatusBadge condition={st(i)} /></TableCell>
                        <TableCell className="whitespace-normal">
                          <div className="text-sm font-medium">{i.condition ? rd.verdict : "Not checked yet"}</div>
                          {lp !== null && <div className="my-1"><Meter percent={lp} tone={st(i) === "healthy" ? "ok" : toneOf(st(i))} label={rd.limit!.label} /></div>}
                          <div className="text-xs text-muted-foreground">
                            {[rd.facts[2] && `${rd.facts[2].value} recent runs · ${rd.facts[2].note}`, i.evaluated_at && `checked ${agoText(i.evaluated_at)}`].filter(Boolean).join(" · ")}
                          </div>
                        </TableCell>
                        <TableCell className="pr-5 text-right">
                          {st(i) !== "healthy" && i.issue_id && <Link className="text-sm text-primary hover:underline" to={`/issues/${i.issue_id}`}>Why? →</Link>}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
          </Section>
          {unwatched.length > 0 && (
            <Collapsible>
              <Section
                title={`${unwatched.length} more scheduled search${unwatched.length > 1 ? "es" : ""} OpsX can read, not watched`}
                description="With the reason for each. Nothing is left out."
                action={<CollapsibleTrigger asChild><Button size="sm" variant="outline">Show</Button></CollapsibleTrigger>}
                flush
              >
                <CollapsibleContent>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="pl-5">Search</TableHead>
                        <TableHead>Splunk</TableHead>
                        <TableHead>Schedule</TableHead>
                        <TableHead className="pr-5">Not watched because</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {unwatched.slice(0, 300).map((k) => (
                        <TableRow key={`${k.connection_id}|${k.subject}`}>
                          <TableCell className="max-w-80 pl-5 whitespace-normal">
                            <span className="font-mono text-xs">{searchName(k.subject)}</span>
                            <div className="text-xs text-muted-foreground">{searchApp(k.subject)}</div>
                          </TableCell>
                          <TableCell className="text-sm">{k.connection_name}</TableCell>
                          <TableCell className="text-sm">{k.value.intervalMinutes ? `every ${duration(k.value.intervalMinutes)}` : (k.value.cron ?? "—")}</TableCell>
                          <TableCell className="pr-5 text-sm" title={k.value.lastError ?? undefined}>{notWatchedWhy(k)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                  {unwatched.length > 300 && <p className="px-5 pt-2 text-xs text-muted-foreground">First 300 shown.</p>}
                </CollapsibleContent>
              </Section>
            </Collapsible>
          )}
        </>
      )}
    </SplunkFrame>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Diagnostics (splunkd.log)

type Klass = "new" | "rising" | "steady" | "occasional" | "noise";
interface Pattern {
  id: string;
  level: string;
  component: string;
  pattern: string;
  example: string;
  count: number;
  last24h: number;
  days: number;
  first: string | null;
  last: string | null;
  hosts: string[];
  class: Klass;
  worth: boolean;
  noise: string | null;
  area: string;
  harm: string;
}
interface Summary {
  connection: { id: string; name: string };
  range: string;
  span: string;
  readAt: string;
  source: string;
  error: string | null;
  errorKind?: string;
  totals?: { errors: number; warnings: number; patterns: number; worth: number; fresh: number; hidden: number };
  capped?: boolean;
  chart?: Array<Record<string, number | string>> | null;
  patterns?: Pattern[];
}
interface Line {
  time: string | null;
  host: string;
  level: string;
  component: string;
  message: string;
  raw: string;
}
interface Filter {
  title: string;
  level: string;
  component?: string;
  pattern?: string;
}
const PRESETS: Array<[string, string]> = [["4h", "4 h"], ["1d", "1 d"], ["3d", "3 d"], ["7d", "7 d"], ["14d", "14 d"], ["30d", "30 d"]];
const CLASS: Record<Klass, { label: string; tone: Tone }> = {
  new: { label: "New in 24 h", tone: "bad" },
  rising: { label: "Rising", tone: "warn" },
  occasional: { label: "Now and then", tone: "unk" },
  steady: { label: "Every day", tone: "unk" },
  noise: { label: "Known noise", tone: "unk" },
};
const TOP = 10;
const TEXT_OK = /^[A-Za-z0-9 .:/=-]{0,60}$/;
const rangeLabel = (r: string) => (r === "4h" ? "last 4 hours" : `last ${r.replace("d", "")} day${r === "1d" ? "" : "s"}`);
const at = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-GB", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "—");
const levelTone = (l: string): Tone => (l === "WARN" ? "warn" : "bad");
// What a failed read means, by the connector's failure kind (connectors/http.ts), and the next step for each.
const READ_FAILURE: Record<string, [string, string]> = {
  unreachable: ["no connection", "OpsX couldn't open a connection to the Splunk management port (8089). Check the network path, security group or firewall, and the tunnel if one is used; run the Connection Doctor."],
  timeout: ["the search didn't answer in time", "Splunk accepted the connection but the search took longer than 30 s. Try a shorter range; check whether splunkd is overloaded."],
  auth_failed: ["sign-in refused", "Splunk rejected OpsX's token or account. Renew it in Settings › Connections."],
  permission_denied: ["missing permission", "OpsX's Splunk role can't search the _internal index. Add it to the role's allowed indexes."],
  untrusted_certificate: ["certificate not trusted", "The server's certificate changed or isn't trusted. Review and trust it in Settings › Connections."],
  unavailable: ["Splunk unavailable", "Splunk answered that the service is unavailable (restarting or overloaded)."],
  bad_response: ["unexpected answer", "Splunk answered with something OpsX couldn't read."],
};

// Part 2 (owner): diagnostics live with the Splunk server they read, as its Diagnostics view (EnvironmentPage), where
// the engineer already has the server in context. The old shared address opens the chosen server's view.
export function DiagnosticsPage() {
  const inScope = useInScope();
  const [params] = useSearchParams();
  const servers = useLoad(() => api.get<Array<{ id: string; name: string; customer_id: string | null; customer_name: string | null }>>("/infrastructure"));
  const list = (servers.data ?? []).filter((s) => inScope(s.customer_id));
  const server = list.find((s) => s.id === params.get("server"))?.id ?? list[0]?.id ?? "";
  if (servers.data && server) {
    const p = new URLSearchParams(params);
    p.delete("server");
    p.set("tab", "diagnostics");
    return <Navigate to={`/splunk/${server}?${p}`} replace />;
  }
  return (
    <SplunkFrame title="Splunk diagnostics" sub="Diagnostics open from a Splunk server's own page.">
      <ErrorBlock error={servers.error} what="the Splunk servers" />
      {!servers.data && !servers.error && <LoadingBlock rows={3} />}
      {servers.data && list.length === 0 && <EmptyNote title="No Splunk connection">No Splunk connection for this customer yet.</EmptyNote>}
    </SplunkFrame>
  );
}

/** splunkd.log diagnostics for one Splunk server: patterns, new or rising errors, where they come from, the real lines. */
export function SplunkDiagnostics({ server }: { server: string }) {
  const [params, setParams] = useSearchParams();
  const range = /^(4h|([1-9]|[12][0-9]|30)d)$/.test(params.get("range") ?? "") ? params.get("range")! : "1d";
  const [days, setDays] = useState(range.endsWith("d") ? range.replace("d", "") : "");
  useEffect(() => setDays(range.endsWith("d") ? range.replace("d", "") : ""), [range]);
  const set = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    next.set(k, v);
    setParams(next, { replace: true });
  };
  const sum = useLoad(() => (server ? api.get<Summary>(`/logs/splunkd/${server}?range=${range}`) : Promise.resolve(null)), [server, range]);
  const [lines, setLines] = useState<Filter | null>(null);
  const d = sum.data;
  const [area, setArea] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  useEffect(() => {
    setArea(null);
    setShowAll(false);
  }, [server, range]);
  const worthAll = d?.patterns?.filter((p) => p.worth) ?? [];
  const worth = worthAll.filter((p) => !area || p.area === area);
  const shownWorth = showAll ? worth : worth.slice(0, capAll(TOP));
  // Which parts of Splunk the errors worth a look come from.
  const areas = [...new Set(worthAll.map((p) => p.area))]
    .map((a) => {
      const ps = worthAll.filter((p) => p.area === a);
      return { area: a, patterns: ps.length, lines: ps.reduce((n, p) => n + p.count, 0), errors: ps.some((p) => p.level !== "WARN") };
    })
    .sort((a, b) => b.lines - a.lines);
  const topLines = areas[0]?.lines ?? 1;
  const steady = d?.patterns?.filter((p) => !p.worth && p.class !== "noise") ?? [];
  const noise = d?.patterns?.filter((p) => p.class === "noise") ?? [];
  const short = range === "4h" || range === "1d" || range === "3d";
  const fmt = (iso: string) => new Date(iso).toLocaleString("en-GB", short ? { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" } : { day: "numeric", month: "short" });
  const points = (d?.chart ?? []).map((c) => {
    const v = Number(c.FATAL ?? 0) + Number(c.CRIT ?? 0) + Number(c.ERROR ?? 0);
    const iso = String(c.start);
    return { key: iso, value: v, tone: (v ? "bad" : "ok") as Tone, tip: `${fmt(iso)}: ${num(v)} error line${v === 1 ? "" : "s"}` };
  });
  const view = (p: Pattern) => setLines({ title: p.pattern, level: p.level, component: p.component, pattern: p.id });
  const t = d?.totals;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="flex items-center gap-2 font-heading text-base font-medium">
          {t && <StatusIcon tone={t.fresh ? "bad" : t.worth ? "warn" : "ok"} />}
          {!t ? "Splunk diagnostics" : t.fresh ? `${t.fresh} new or rising error pattern${t.fresh > 1 ? "s" : ""}` : t.worth ? `${t.worth} pattern${t.worth > 1 ? "s" : ""} worth a look, none new` : "Nothing worth a look"}
        </h3>
        <span className="text-sm text-muted-foreground">splunkd.log, grouped into patterns, noise folded away. Read-only.</span>
        {d && !d.error && <Button size="sm" variant="outline" className="ml-auto" onClick={() => setLines({ title: `All errors · ${rangeLabel(range)}`, level: "errors" })}><ScrollText /> All errors</Button>}
      </div>
      {server && (
        <div className="flex flex-wrap items-center gap-2">
          <Seg label="Time range" value={PRESETS.some(([k]) => k === range) ? range : ""} onChange={(v) => set("range", v)} options={PRESETS} />
          <label className="flex items-center gap-1.5 text-sm text-muted-foreground">
            Last
            <Input
              type="number"
              min={1}
              max={30}
              value={days}
              aria-label="Number of days"
              className="h-9 w-16"
              onChange={(e) => setDays(e.target.value)}
              onBlur={() => {
                const n = Math.round(Number(days));
                if (n >= 1 && n <= 30) set("range", `${n}d`);
              }}
              onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
            />
            days
          </label>
          {d && <span className="ml-auto text-xs text-muted-foreground">read {agoText(d.readAt)} · kept 3 min</span>}
        </div>
      )}
      <ErrorBlock error={sum.error} what="splunkd.log" />
      {server && sum.loading && <LoadingBlock rows={5} />}
      {d?.error && (
        <div role="alert" className="flex items-start gap-2 rounded-lg border border-status-bad/30 bg-status-bad/8 px-4 py-3 text-sm">
          <StatusIcon tone="bad" className="mt-0.5" />
          <span>
            <strong>Couldn't read splunkd.log from {d.connection.name}: {READ_FAILURE[d.errorKind ?? ""]?.[0] ?? "the read failed"}.</strong> {READ_FAILURE[d.errorKind ?? ""]?.[1] ?? "See the detail below."}{" "}
            This says nothing about whether Splunk itself is healthy.
            <span className="mt-1 block font-mono text-xs text-muted-foreground">{d.error}</span>
          </span>
        </div>
      )}
      {t && d && (
        <>
          <StatStrip
            items={[
              { label: "Error lines", value: num(t.errors), tone: t.errors ? "warn" : "ok", note: "FATAL, CRIT and ERROR" },
              { label: "Worth a look", value: t.worth, tone: t.worth ? "warn" : "ok", note: `of ${t.patterns} patterns${d.capped ? " (top 300)" : ""}` },
              { label: "New or rising", value: t.fresh, tone: t.fresh ? "bad" : "ok", note: short && range !== "3d" ? "needs a range over 1 day" : "started or jumped in 24 h" },
              { label: "Folded away", value: num(t.hidden), note: "known noise and steady warnings" },
            ]}
          />
          {d.chart && (
            <Section title={`Errors per ${d.span === "1d" ? "day" : d.span === "1h" ? "hour" : "10 min"}`} description={`FATAL + CRIT + ERROR lines in splunkd.log · ${rangeLabel(range)} · zero means Splunk logged none · hover for counts`}>
              <BandBars points={points} label="Errors per period" height={110} axis={[points[0] ? fmt(points[0].key) : "", "now"]} />
            </Section>
          )}
          {areas.length > 0 && (
            <Section title="Where the problems come from" description="Patterns worth a look, by part of Splunk. Select one to show only it.">
              <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                {areas.map((a) => (
                  <button
                    key={a.area}
                    type="button"
                    aria-pressed={area === a.area}
                    onClick={() => setArea(area === a.area ? null : a.area)}
                    className={cn("grid gap-1.5 rounded-lg border px-3 py-2 text-left transition-[border-color,background-color] duration-(--dur-1) hover:border-primary/50", area === a.area && "border-primary bg-primary/5")}
                  >
                    <span className="flex justify-between gap-2 text-sm"><span className="font-medium">{a.area}</span><span className="text-xs text-muted-foreground tabular-nums">{num(a.lines)} lines · {a.patterns} pattern{a.patterns === 1 ? "" : "s"}</span></span>
                    <Meter percent={(a.lines / topLines) * 100} tone={a.errors ? "bad" : "warn"} label={a.area} />
                  </button>
                ))}
              </div>
            </Section>
          )}
          <Section
            title={area ? `Worth a look · ${area}` : "Worth a look"}
            description="Errors first, then what is new or rising. The same message with different numbers, addresses or ids is one pattern."
            action={area && <Button size="sm" variant="outline" onClick={() => setArea(null)}>All areas</Button>}
            flush
          >
            {worth.length === 0 ? (
              <p className="px-5 text-sm text-muted-foreground">Nothing worth a look: no errors, and every warning is either seen every day or known noise.</p>
            ) : (
              <ul className="divide-y border-t">{shownWorth.map((p) => <PatternRow key={p.id} p={p} onView={() => view(p)} />)}</ul>
            )}
            {worth.length > TOP && (
              <div className="px-5 pt-3"><Button size="sm" variant="outline" onClick={() => setShowAll(!showAll)}>{showAll ? `Show top ${TOP}` : `Show all ${worth.length} patterns`}</Button></div>
            )}
          </Section>
          {(steady.length > 0 || noise.length > 0) && (
            <Section title="Folded away" description="Still counted, never deleted. Open to check." flush>
              {([
                ["Other warnings, not new or rising", steady],
                ["Known noise", noise],
              ] as Array<[string, Pattern[]]>)
                .filter(([, ps]) => ps.length)
                .map(([label, ps]) => (
                  <Collapsible key={label} className="border-t">
                    <CollapsibleTrigger className="group/fa flex w-full items-center gap-1.5 px-5 py-2.5 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground">
                      <ChevronRight className="size-4 transition-transform duration-(--dur-2) group-data-[state=open]/fa:rotate-90" />
                      {label} ({ps.length} patterns, {num(ps.reduce((n, p) => n + p.count, 0))} lines)
                    </CollapsibleTrigger>
                    <CollapsibleContent>
                      <ul className="divide-y border-t">{ps.map((p) => <PatternRow key={p.id} p={p} onView={() => view(p)} />)}</ul>
                    </CollapsibleContent>
                  </Collapsible>
                ))}
            </Section>
          )}
          <p className="text-xs text-muted-foreground"><Fold>{`${d.source}. Splunk keeps _internal for 30 days by default, so older lines may be gone. Read-only search with OpsX's token; nothing runs on the server.`}</Fold></p>
        </>
      )}
      <LinesSheet server={server} serverName={d?.connection.name ?? ""} range={range} filter={lines} onClose={() => setLines(null)} />
    </div>
  );
}

function PatternRow({ p, onView }: { p: Pattern; onView: () => void }) {
  const c = CLASS[p.class];
  return (
    <li className="space-y-1.5 px-5 py-3 transition-colors hover:bg-accent/40">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <StatusBadge tone={levelTone(p.level)} label={p.level} />
        <StatusBadge tone={c.tone} label={c.label} />
        <span className="font-medium">{p.component}</span>
        <span className="text-xs text-muted-foreground">· {p.area}</span>
        <span className="ml-auto font-mono text-xs tabular-nums">{num(p.count)}×</span>
      </div>
      <p className="font-mono text-xs break-words text-foreground/90">{p.pattern}</p>
      <p className="text-sm">{p.noise ? <span className="text-muted-foreground">Why it is folded: {p.noise}</span> : <><span className="text-muted-foreground">What it can harm:</span> {p.harm}</>}</p>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span>last 24 h: {num(p.last24h)}</span>
        <span>on {p.days} day{p.days === 1 ? "" : "s"}</span>
        <span>first {at(p.first)}</span>
        <span>last {at(p.last)}</span>
        <span className="truncate">{p.hosts.join(", ")}</span>
        <Button size="sm" variant="outline" className="ml-auto h-7" onClick={onView}>View lines</Button>
      </div>
    </li>
  );
}

// The real lines behind a pattern (or all errors), newest first, 100 at a time. Non-modal: CSP-safe.
function LinesSheet({ server, serverName, range, filter, onClose }: { server: string; serverName: string; range: string; filter: Filter | null; onClose: () => void }) {
  return (
    <Sheet open={!!filter && !!server} onOpenChange={(o) => !o && onClose()} modal={false}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-2xl">
        {filter && server && <Lines key={`${server}|${range}|${filter.title}`} server={server} serverName={serverName} range={range} filter={filter} />}
      </SheetContent>
    </Sheet>
  );
}

function Lines({ server, serverName, range, filter }: { server: string; serverName: string; range: string; filter: Filter }) {
  const [level, setLevel] = useState(filter.level);
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  const [pages, setPages] = useState<Line[][]>([]);
  const [more, setMore] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  const base = new URLSearchParams({
    range,
    level: level === "all" ? "" : level,
    ...(filter.component ? { component: filter.component } : {}),
    ...(filter.pattern ? { pattern: filter.pattern } : {}),
    ...(q ? { q } : {}),
  });
  const key = base.toString();
  const load = async (offset: number) => {
    setBusy(true);
    setError(null);
    try {
      const p = new URLSearchParams(base);
      p.set("offset", String(offset));
      for (const [k, v] of [...p.entries()]) if (!v) p.delete(k);
      const r = await api.get<{ error: string | null; lines: Line[]; more: boolean }>(`/logs/splunkd/${server}/lines?${p}`);
      setReadError(r.error);
      setPages((old) => (offset ? [...old, r.lines] : [r.lines]));
      setMore(r.more);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    setOpen(null);
    void load(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, server]);
  const rows = pages.flat();
  const textOk = TEXT_OK.test(text);
  return (
    <>
      <SheetHeader>
        <SheetTitle>Real lines from splunkd.log</SheetTitle>
        <SheetDescription className="font-mono text-xs break-words">{filter.title}</SheetDescription>
        <p className="text-xs text-muted-foreground">{serverName} · {rangeLabel(range)} · newest first · select a line for the full text</p>
      </SheetHeader>
      <div className="space-y-3 px-4 pb-6">
        <div className="flex flex-wrap gap-2">
          {!filter.pattern && (
            <select aria-label="Level" value={level} onChange={(e) => setLevel(e.target.value)} className="h-9 rounded-md border bg-transparent px-2 text-sm">
              <option value="errors">Errors (FATAL, CRIT, ERROR)</option>
              <option value="WARN">Warnings</option>
              <option value="all">Errors and warnings</option>
            </select>
          )}
          <form className="flex min-w-56 flex-1 gap-2" onSubmit={(e) => { e.preventDefault(); if (textOk) setQ(text.trim()); }}>
            <Input type="search" placeholder="Contains text, e.g. refused" aria-label="Filter lines by text" value={text} maxLength={60} onChange={(e) => setText(e.target.value)} className="h-9" />
            <Button size="sm" variant="outline" disabled={!textOk} className="h-9">Filter</Button>
          </form>
        </div>
        {!textOk && <p className="text-xs text-status-warn">Letters, digits, space and . : / = - only.</p>}
        <ErrorBlock error={error} what="the lines" />
        {readError && <p className="text-sm text-status-bad">Couldn't read the lines: {readError}</p>}
        <ul className="divide-y rounded-lg border">
          {rows.map((l, i) => (
            <li key={i}>
              <button type="button" onClick={() => setOpen(open === i ? null : i)} aria-expanded={open === i} className={cn("grid w-full grid-cols-[136px_auto_1fr] items-start gap-2 px-3 py-2 text-left text-xs transition-colors hover:bg-accent", open === i && "bg-accent")}>
                <span className="font-mono text-muted-foreground tabular-nums">{at(l.time)}</span>
                <StatusBadge tone={levelTone(l.level)} label={l.level} />
                <span className="min-w-0"><span className="font-medium">{l.component}</span> <span className="text-muted-foreground">{l.message}</span></span>
              </button>
              {open === i && (
                <div className="v3-fade space-y-2 bg-muted/30 px-3 py-2">
                  <div className="flex items-center justify-between text-xs text-muted-foreground">
                    <span>host {l.host} · {l.time ?? ""}</span>
                    <Button size="sm" variant="outline" className="h-7" onClick={() => navigator.clipboard?.writeText(l.raw).catch(() => undefined)}><Copy /> Copy</Button>
                  </div>
                  <pre className="overflow-x-auto font-mono text-xs whitespace-pre-wrap">{l.raw}</pre>
                </div>
              )}
            </li>
          ))}
          {!busy && !readError && rows.length === 0 && <li className="px-3 py-3 text-sm text-muted-foreground">No lines match in this time range.</li>}
        </ul>
        {busy && <LoadingBlock rows={3} />}
        {more && !busy && <Button variant="outline" onClick={() => load(rows.length)}>Load 100 more</Button>}
      </div>
    </>
  );
}
