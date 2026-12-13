import { useState, type ReactNode } from "react";
import { Link, Navigate, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { FROM_SPLUNK_LIST, splunkHref } from "../resource-links";
import { ChevronRight, LayoutGrid, Rows3, Server, Wrench } from "lucide-react";
import { api } from "../../api";
import { siemVerdict } from "../../facts";
import { daysToFloor } from "../../forecast";
import { healthMeaning } from "../../meaning";
import { usePortfolio } from "../../portfolio";
import { useScope } from "../../scope";
import { useLoad } from "../../ui";
import type { Env } from "../../pages/Environments";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { LineChart } from "../charts";
import { SplunkDiagnostics } from "./SplunkOps";
import { EffectiveView, FileExplorer, type Target as ConfigTarget } from "./SplunkConfig";
import { ChangesView } from "./SplunkConfigEdit";
import { EmptyNote, ErrorBlock, FilterChips, LinkTabs, LoadingBlock, Meter, MoreLink, PageHeader, Section, StatStrip, V3Page, ViewTabs } from "../page";
import { agoText, StatusBadge, StatusIcon, toneOf, toneText, type Tone } from "../status";
import { useCrumb } from "../crumbs";
import { capAll, useReportFacts } from "../report/source";
import { SplunkControl } from "./SplunkControl";
import { Explain } from "../explain";

// Infrastructure & Cloud · Splunk (V3). Environments: "Is each customer's Splunk reachable and working?" Environment:
// "What does OpsX read from this Splunk, and why is it under pressure?" Lost access is "Integration unavailable",
// never "Splunk down". Splunk's own health (the application) and the server under it are judged apart.
// Owner APIs (read only): GET /api/console/overview, /api/infrastructure, /api/infrastructure/:id?hours=,
// /api/telemetry/scheduled-searches, /api/logs/splunkd/:id, /api/splunk/forwarders.

export function SplunkFrame({ title, tone, sub, actions, children }: { title: ReactNode; tone?: Tone; sub?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <V3Page>
      <PageHeader eyebrow="Infrastructure & Cloud · Splunk" title={title} tone={tone} sub={sub} actions={actions} />
      <ViewTabs />
      {children}
    </V3Page>
  );
}

interface InfraRow {
  id: string;
  health: { notGreen?: Array<{ name: string; health: string }> } | null;
}
interface Sched {
  servers: Array<{ id: string; scheduler: { runs: number; errored: number; skipped: number; late: number; condition: string; explanation: string } | null; observed_at: string | null }>;
}

const pct = (v: number | null | undefined) => (v == null ? "—" : `${Math.round(v)}%`);
const rank = (e: Env) => (!e.reachable ? 1 : e.health === "broken" ? 0 : e.health === "degraded" ? 2 : e.infrastructure.condition !== "healthy" ? 3 : 4);
const meterTone = (v: number | null | undefined): Tone => (v == null ? "unk" : v >= 90 ? "bad" : v >= 75 ? "warn" : "info");
const appTone = (e: Env): Tone => (!e.reachable ? "unk" : toneOf(e.health));
const srvTone = (e: Env): Tone => (!e.reachable || !e.resources ? "unk" : toneOf(e.infrastructure.condition));
const SRV_WORD: Record<Tone, string> = { ok: "Within limits", warn: "Near a limit", bad: "Over a limit", unk: "No reading", info: "Read" };

// The one sentence that says what this environment's state means.
function meaningOf(e: Env): string {
  if (!e.reachable) return "OpsX can't read this Splunk right now. Its state is unknown, which isn't the same as down.";
  if (e.health === "healthy" && e.infrastructure.condition === "healthy") return "Splunk reports healthy, and server resources are within limits.";
  if (e.health !== "healthy" && e.healthNote) return `${healthMeaning(e.healthNote)}. No effect on data arriving has been shown.`;
  if (e.infrastructure.condition !== "healthy") return e.infrastructure.note;
  return "Splunk reports a health warning.";
}

// ---------------------------------------------------------------------------------------------------------------
// Environments

export function EnvironmentsPage() {
  const { scope, tick } = useScope();
  const { rows } = usePortfolio();
  const navigate = useNavigate();
  const { data, error } = useLoad(() => api.get<{ environments: Env[] }>(`/console/overview${scope ? `?customerId=${scope}` : ""}`), [scope, tick]);
  const infra = useLoad(() => api.get<InfraRow[]>("/infrastructure"), [tick]);
  const sched = useLoad(() => api.get<Sched>("/telemetry/scheduled-searches"), [tick]);
  const list = [...(data?.environments ?? [])].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
  const [mode, setMode] = useState<"cards" | "table" | null>(null);
  const [filter, setFilter] = useState<"all" | "attention" | "unreachable">("all");
  const [text, setText] = useState("");
  const shown = mode ?? (list.length > 24 ? "table" : "cards"); // cards by default (owner); a table for a large fleet
  const bad = list.filter((e) => rank(e) < 4).length;
  const unreachable = list.filter((e) => !e.reachable).length;
  const appWarn = list.filter((e) => e.reachable && e.health !== "healthy").length;
  const srvWarn = list.filter((e) => srvTone(e) === "warn" || srvTone(e) === "bad").length;
  const schedBad = (sched.data?.servers ?? []).filter((s) => list.some((e) => e.id === s.id) && s.scheduler && s.scheduler.condition !== "healthy").length;
  const customer = (e: Env) => (e.customerId ? (rows?.find((r) => r.id === e.customerId)?.name ?? "Customer") : "Shared");
  const q = text.trim().toLowerCase();
  const visible = list
    .filter((e) => filter === "all" || (filter === "attention" ? rank(e) < 4 : !e.reachable))
    .filter((e) => !q || `${e.name} ${customer(e)}`.toLowerCase().includes(q));
  return (
    <SplunkFrame
      title={!data ? "Splunk environments" : bad ? `${bad} of ${list.length} environment${list.length === 1 ? "" : "s"} need attention` : `${list.length} environment${list.length === 1 ? "" : "s"} operating normally`}
      tone={!data ? undefined : unreachable ? "unk" : list.some((e) => e.health === "broken") ? "bad" : bad ? "warn" : list.length ? "ok" : undefined}
      sub="Each customer's dedicated Splunk, as far as OpsX can read it. Open one for its health, server, diagnostics and searches."
    >
      <ErrorBlock error={error} what="Splunk environments" />
      {!data && !error && <LoadingBlock rows={6} />}
      {data && list.length === 0 && (
        <EmptyNote title="No Splunk connected" action={<Button asChild size="sm"><Link to="/connections">Connect a customer's Splunk</Link></Button>}>
          OpsX reads Splunk's health, its server and its scheduled searches once a connection exists.
        </EmptyNote>
      )}
      {list.length > 0 && (
        <>
          <StatStrip
            items={[
              { label: "Reachable", value: list.length - unreachable, unit: `of ${list.length}`, tone: unreachable ? "unk" : "ok", note: unreachable ? "unreachable is Unknown, not down" : "OpsX can read every Splunk" },
              { label: "Splunk health warnings", value: appWarn, tone: appWarn ? "warn" : "ok", note: "Splunk's own health report" },
              { label: "Servers near a limit", value: srvWarn, tone: srvWarn ? "warn" : "ok", note: "CPU, memory or disk", to: "/splunk/performance" },
              { label: "Scheduler falling behind", value: sched.data ? schedBad : "—", tone: schedBad ? "warn" : sched.data ? "ok" : "unk", note: "errored or skipped searches", to: "/splunk/searches" },
            ]}
          />
          <div className="flex flex-wrap items-center gap-2">
            <FilterChips
              label="Filter"
              value={filter}
              onChange={(k) => setFilter(k as typeof filter)}
              options={[
                { key: "all", label: "All", count: list.length },
                { key: "attention", label: "Needs attention", count: bad, tone: bad ? "warn" : undefined },
                { key: "unreachable", label: "Unreachable", count: unreachable, tone: unreachable ? "unk" : undefined },
              ]}
            />
            <Input type="search" aria-label="Find an environment" placeholder="Find environment or customer" className="h-9 min-w-60 flex-1" value={text} onChange={(e) => setText(e.target.value)} />
            <div role="group" aria-label="Layout" className="ox-segs h-8">
              {(["cards", "table"] as const).map((m) => (
                <button key={m} type="button" aria-pressed={shown === m} aria-label={m === "cards" ? "Cards" : "Table"} title={m === "cards" ? "Cards" : "Table"} onClick={() => setMode(m)} className="ox-seg h-full w-8 justify-center px-0">
                  {m === "cards" ? <LayoutGrid className="size-4" /> : <Rows3 className="size-4" />}
                </button>
              ))}
            </div>
          </div>
          {visible.length === 0 ? (
            <EmptyNote title="Nothing matches">Change the filter or the search.</EmptyNote>
          ) : shown === "cards" ? (
            <ul className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,380px),1fr))] gap-4">
              {visible.map((e) => (
                <EnvCard key={e.id} e={e} from={FROM_SPLUNK_LIST} customer={customer(e)} notGreen={infra.data?.find((x) => x.id === e.id)?.health?.notGreen ?? []} sched={sched.data?.servers.find((x) => x.id === e.id)?.scheduler ?? null} />
              ))}
            </ul>
          ) : (
            <Section title="Environments" flush>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-5">Environment</TableHead>
                    <TableHead>Customer</TableHead>
                    <TableHead>Connection</TableHead>
                    <TableHead>Splunk health</TableHead>
                    <TableHead className="text-right">CPU</TableHead>
                    <TableHead className="text-right">Memory</TableHead>
                    <TableHead className="text-right">Disk used</TableHead>
                    <TableHead className="pr-5">Last read</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {visible.map((e) => (
                    <TableRow key={e.id} className="cursor-pointer" onClick={() => navigate(splunkHref(e.id, e.customerId), { state: { from: FROM_SPLUNK_LIST } })}>
                      <TableCell className="pl-5"><Link to={splunkHref(e.id, e.customerId)} state={{ from: FROM_SPLUNK_LIST }} className="font-medium hover:underline" onClick={(ev) => ev.stopPropagation()}>{e.name}</Link></TableCell>
                      <TableCell>{customer(e)}</TableCell>
                      <TableCell><StatusBadge tone={e.reachable ? "ok" : "unk"} label={e.reachable ? "Reachable" : "Unavailable"} /></TableCell>
                      <TableCell><StatusBadge condition={e.reachable ? e.health : "unknown"} /></TableCell>
                      <TableCell className="text-right tabular-nums">{pct(e.resources?.cpuPercent)}</TableCell>
                      <TableCell className="text-right tabular-nums">{pct(e.resources?.memPercent)}</TableCell>
                      <TableCell className="text-right tabular-nums">{pct(e.resources?.disk?.usedPercent)}</TableCell>
                      <TableCell className="pr-5 text-sm text-muted-foreground">{e.lastRead ? `${agoText(e.lastRead)}` : "Never"}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Section>
          )}
        </>
      )}
    </SplunkFrame>
  );
}

function ResourceRows({ r }: { r: NonNullable<Env["resources"]> }) {
  return (
    <div className="space-y-2">
      {([
        ["CPU", r.cpuPercent],
        ["Memory", r.memPercent],
        [`Disk ${r.disk?.mount ?? ""}`.trim(), r.disk?.usedPercent ?? null],
      ] as Array<[string, number | null]>).map(([n, v]) => (
        <div key={n} className="grid grid-cols-[80px_1fr_44px] items-center gap-2 text-sm">
          <span className="truncate text-muted-foreground">{n}</span>
          <Meter percent={v} tone={meterTone(v)} label={n} />
          <span className="text-right tabular-nums">{pct(v)}</span>
        </div>
      ))}
    </div>
  );
}

// One Splunk environment in the fleet: connection, Splunk's own health, the server under it, the scheduler, the
// newest warnings and the last read.
function EnvCard({ e, customer, notGreen, sched, from }: { e: Env; customer: string; notGreen: Array<{ name: string; health: string }>; sched: Sched["servers"][number]["scheduler"]; from?: { label: string; to: string } }) {
  const app = appTone(e);
  const srv = srvTone(e);
  const tone: Tone | undefined = app === "bad" || srv === "bad" ? "bad" : app === "warn" || srv === "warn" ? "warn" : !e.reachable ? "unk" : undefined;
  // The card's sentence already names one warning; list only the others.
  const said = meaningOf(e);
  const others = notGreen.filter((f) => !said.startsWith(healthMeaning(f.name)));
  return (
    <li
      className={cn(
        "flex flex-col gap-3 rounded-xl border border-l-4 bg-card p-4 transition-colors duration-(--dur-1) hover:border-foreground/20",
        tone === "bad" ? "border-l-status-bad" : tone === "warn" ? "border-l-status-warn" : tone === "unk" ? "border-l-status-unknown" : "border-l-status-ok",
      )}
    >
      <div className="flex items-start gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-primary"><Server className="size-4" /></span>
        <div className="min-w-0 flex-1">
          <Link to={splunkHref(e.id, e.customerId)} state={from && { from }} className="block truncate font-heading text-base font-medium text-foreground hover:underline" title={e.name}>{e.name}</Link>
          <div className="truncate text-xs text-muted-foreground">{customer}</div>
        </div>
        <StatusBadge tone={e.reachable ? "ok" : "unk"} label={e.reachable ? "Connected" : "Unavailable"} />
      </div>
      <p className="line-clamp-2 text-sm text-foreground/90">{said}</p>
      {/* Two answers on one line, no boxes: Splunk's own health and the server under it. */}
      <dl className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-sm">
        <div className="flex items-center gap-2">
          <dt className="text-muted-foreground">Splunk</dt>
          <dd><StatusBadge tone={app} label={!e.reachable ? "Unknown" : undefined} condition={e.reachable ? e.health : "unknown"} /></dd>
        </div>
        <div className="flex items-center gap-2">
          <dt className="text-muted-foreground">Server</dt>
          <dd><StatusBadge tone={srv} label={SRV_WORD[srv]} /></dd>
        </div>
      </dl>
      {e.resources ? <ResourceRows r={e.resources} /> : <p className="text-sm text-muted-foreground">No fresh CPU, memory or disk reading.</p>}
      <div className="flex justify-between gap-2 text-sm">
        <span className="text-muted-foreground">Scheduled searches</span>
        <span className={cn(sched && sched.condition !== "healthy" && "text-status-warn")}>
          {sched ? (sched.condition === "healthy" ? `keeping up · ${sched.runs} runs` : `${sched.errored} errored, ${sched.skipped} skipped`) : "no reading"}
        </span>
      </div>
      {others.length > 0 && (
        <ul className="space-y-1 text-sm">
          {others.slice(0, 2).map((f) => (
            <li key={f.name} className="flex items-start gap-2">
              <StatusIcon tone={f.health === "red" ? "bad" : "warn"} className="mt-0.5" />
              <span>{healthMeaning(f.name)}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-auto flex items-center justify-between gap-2 border-t pt-3">
        <span className="text-xs text-muted-foreground">{e.lastRead ? `Read ${agoText(e.lastRead)}` : "Never read"}</span>
        <Button asChild size="sm" variant="outline"><Link to={splunkHref(e.id, e.customerId)} state={from && { from }}>Open Splunk <ChevronRight /></Link></Button>
      </div>
    </li>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// One environment: overview, performance, health & queues

interface Host {
  host: string;
  time: string | null;
  cpuPercent: number | null;
  memUsedMb: number | null;
  memTotalMb: number | null;
  load1m: number | null;
  partitions: Array<{ mount: string; capacityMb: number | null; availableMb: number | null }>;
}
interface ServerData {
  id: string;
  name: string;
  host: string;
  processes: Array<{ process: string; cpuPercent: number | null; memMb: number | null }> | null;
  processesError: string | null;
  indexes: Array<{ subject: string; size_mb: number | null; max_mb: number | null }>;
  health: { value: { condition: string; explanation: string; actual?: string; notGreen?: Array<{ name: string; health: string; reasons: string[] }> }; observed_at: string } | null;
  metrics: { value: { hosts: Host[]; queueFillPercent?: number | null; pipelineError?: string; forwarders?: Array<{ name: string; last: string }> }; observed_at: string } | null;
  history: {
    resources: Array<{ time: string; host: string; cpuPercent: number | null; memPercent: number | null }>;
    disks: Array<{ time: string; host: string; mount: string; availableMb: number | null; capacityMb: number | null }>;
  } | null;
  historyError: string | null;
  conclusion: string | null;
  issues: Array<{ id: string; title: string; condition: string; closed_at: string | null }>;
}
interface Diag {
  error: string | null;
  readAt: string;
  totals?: { errors: number; warnings: number; worth: number; fresh: number };
  patterns?: Array<{ id: string; level: string; component: string; harm: string; area: string; count: number; worth: boolean; class: string }>;
}
interface Fwd {
  connection_id: string;
  name: string;
  condition: string | null;
  actual: string | null;
}

// Splunk's default minFreeSpace (server.conf): below it, searches stop. Default, not read from the server.
const SPLUNK_MIN_FREE_MB = 5000;
const gb = (mb: number | null | undefined) => (mb == null ? "—" : `${(mb / 1024).toFixed(1)} GB`);
const memPct = (h?: Host) => (h?.memUsedMb != null && h.memTotalMb ? (h.memUsedMb / h.memTotalMb) * 100 : null);
const rootDisk = (h?: Host) => h?.partitions.find((p) => p.mount === "/") ?? h?.partitions[0];
type Metric = "cpu" | "memory" | "disk";
const VIEWS = [
  { key: "overview", label: "Overview" },
  { key: "performance", label: "Performance" },
  // Service status, start/stop/restart, splunkd.log, through the operations engine.
  { key: "control", label: "Control" },
  // splunkd.log diagnostics live here, with the server they read (was a shared tab).
  { key: "diagnostics", label: "Diagnostics" },
  // this Splunk's configuration files, effective settings and configuration changes (was a server pill and
  // a separate explorer page).
  { key: "config", label: "Configuration" },
] as const;
const CONFIG_MODES = [
  ["", "Files"],
  ["effective", "Effective settings"],
  ["changes", "Changes"],
] as const;

// /splunk/:id. A customer's Splunk lives inside that customer's workspace
// (/customers/:cid/environment/splunk/:id), whichever page links to it (the Splunk list, the server it runs on, a
// problem, search); this address forwards there with its view, file and "Back to". A shared Splunk has this page.
export function EnvironmentPage() {
  const id = useParams().id ?? "";
  const location = useLocation();
  const envs = useLoad(() => api.get<{ environments: Env[] }>("/console/overview"), [id]);
  const owner = envs.data?.environments.find((e) => e.id === id)?.customerId ?? null;
  if (!envs.data && !envs.error) return <V3Page><LoadingBlock rows={8} /></V3Page>;
  if (owner) return <Navigate to={`/customers/${owner}/environment/splunk/${id}${location.search}`} state={location.state} replace />;
  return <SplunkWorkspace id={id} />;
}

/**
 * One Splunk environment: its one implementation. Standalone for a shared Splunk; inside the customer's workspace for
 * a customer's own (`inCustomer`), where the customer's sections stay above it and its views are the second row.
 */
export function SplunkWorkspace({ id, inCustomer }: { id: string; inCustomer?: { id: string; name: string } }) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const asked = params.get("tab") ?? params.get("view");
  // "Health & queues" was a view of its own; its figures are in Performance, where an old link now lands.
  const view = asked === "health" ? "performance" : VIEWS.some((v) => v.key === asked) ? asked! : "overview";
  const [hours, setHours] = useState<6 | 24 | 168>(24);
  const { data, error } = useLoad(() => api.get<ServerData>(`/infrastructure/${id}?hours=${hours}`), [id, hours]);
  useCrumb(
    !data ? null : inCustomer ? [{ label: inCustomer.name, to: `/customers/${inCustomer.id}` }, { label: "Environment", to: `/customers/${inCustomer.id}/environment` }, { label: data.name }] : data.name,
  );
  const envs = useLoad(() => api.get<{ environments: Env[] }>("/console/overview"), [id]);
  const env = envs.data?.environments.find((e) => e.id === id) ?? null;
  // The configuration reader names the server this Splunk runs on (servers are registered once).
  const targets = useLoad(() => api.get<{ targets: Array<ConfigTarget & { serverId?: string | null }> }>("/splunk/config/targets").catch(() => ({ targets: [] })), [id]);
  const target = targets.data?.targets.find((t) => t.id === id) ?? null;
  const server = useLoad(() => (target?.serverId ? api.get<{ id: string; name: string }>(`/servers/${target.serverId}`).catch(() => null) : Promise.resolve(null)), [target?.serverId]);
  const { rows } = usePortfolio();
  useReportFacts(data ? { title: view === "overview" ? data.name : `${data.name}: ${(VIEWS.find((v) => v.key === view)?.label ?? "").toLowerCase()}`, kind: "Splunk report", resource: data.name, customerId: env?.customerId ?? null, customer: rows?.find((r) => r.id === env?.customerId)?.name ?? null } : null);
  const tabTo = (k: string, mode?: string) => {
    const p = new URLSearchParams(params);
    p.set("tab", k);
    p.delete("view");
    if (mode !== undefined) {
      p.delete("path");
      if (mode) p.set("mode", mode);
      else p.delete("mode");
    }
    return `${pathname}?${p}`;
  };
  const Wrap = inCustomer ? InCustomerFrame : V3Page;
  if (error) return <Wrap><ErrorBlock error={error} what="this Splunk environment" /></Wrap>;
  if (!data) return <Wrap><LoadingBlock rows={8} /></Wrap>;
  const now = data.metrics?.value.hosts[0];
  const host = now?.host ?? data.history?.resources[0]?.host;
  const notGreen = data.health?.value.notGreen ?? [];
  const condition = env && !env.reachable ? "unknown" : (data.health?.value.condition ?? "unknown");
  const customer = env?.customerId ? rows?.find((r) => r.id === env.customerId) : null;
  // Never under a customer that doesn't own it: an edited or stale address goes to this Splunk's own home.
  if (inCustomer && env && env.customerId !== inCustomer.id) return <Navigate to={`/splunk/${id}?${params}`} replace />;
  const mode = params.get("mode") ?? "";
  const configMode = CONFIG_MODES.some(([k]) => k === mode) ? mode : "";
  const here = { label: data.name, to: `/splunk/${id}` };
  return (
    <Wrap>
      <PageHeader
        identity={
          <span className="inline-flex flex-wrap items-center gap-x-1.5">
            <span>Splunk application</span>
            <span aria-hidden>·</span>
            {customer ? <Link to={`/customers/${customer.id}/environment`} className="hover:text-foreground hover:underline">{customer.name}</Link> : <span>Shared</span>}
            {server.data && (
              <>
                <span aria-hidden>·</span>
                <span>runs on</span>
                <Link to={`/servers/${server.data.id}`} state={{ from: here }} className="font-mono hover:text-foreground hover:underline">{server.data.name}</Link>
              </>
            )}
          </span>
        }
        title={data.name}
        tone={toneOf(condition)}
        sub={
          <>
            <span className="font-mono">{host ?? data.host}</span>
            {env ? ` · ${env.reachable ? "connected" : "integration unavailable"}` : ""}
            {env?.lastRead ? ` · read ${agoText(env.lastRead)}` : ""}
          </>
        }
        actions={<Button variant="outline" size="sm" asChild><Link to={`/changes/new?title=${encodeURIComponent(`Change on ${data.name}`)}`}><Wrench /> Request a change</Link></Button>}
      />
      <LinkTabs label="Splunk views" variant={inCustomer ? "pills" : "tabs"} tabs={VIEWS.map((v) => ({ label: v.label, to: tabTo(v.key, v.key === "config" ? "" : undefined), active: v.key === view }))} />
      {view === "overview" && (env ? <EnvOverview e={env} here /> : envs.error ? <ErrorBlock error={envs.error} what="the environment summary" /> : <LoadingBlock rows={5} />)}
      {view === "performance" && <Performance d={data} hours={hours} setHours={setHours} host={host} now={now} notGreen={notGreen} telemetryTo={env?.customerId ? `/customers/${env.customerId}/telemetry` : "/telemetry"} />}
      {view === "control" && <SplunkControl splunkId={id} />}
      {view === "diagnostics" && <SplunkDiagnostics server={id} />}
      {view === "config" &&
        (!targets.data ? (
          <LoadingBlock rows={5} />
        ) : !target?.canView ? (
          <EmptyNote title={target?.configured ? "This Splunk's configuration isn't open to your role" : "The configuration reader isn't set up on this Splunk"} action={<Button asChild size="sm" variant="outline"><Link to="/splunk/config/access">Reader access</Link></Button>}>
            {target?.configured ? "An admin allows roles in Settings › Splunk configuration access." : "An admin installs the read-only configuration reader on the Splunk server (one paste) and connects it."}
          </EmptyNote>
        ) : (
          <div className="space-y-3">
            <LinkTabs label="Configuration views" variant="pills" tabs={CONFIG_MODES.map(([k, l]) => ({ label: l, to: tabTo("config", k), active: configMode === k }))} />
            {configMode === "effective" ? (
              <EffectiveView key={`e-${id}`} splunk={target} />
            ) : configMode === "changes" ? (
              <ChangesView key={`c-${id}`} splunkId={id} onOpenFile={(p, edit) => navigate(`${tabTo("config", "")}&path=${encodeURIComponent(p)}${edit ? "&edit=1" : ""}`)} />
            ) : (
              <FileExplorer key={`f-${id}`} base={`/splunk/config/${id}`} mode="splunk" splunkId={id} />
            )}
          </div>
        ))}
    </Wrap>
  );
}

// A resource shown inside a customer's workspace: the customer page already draws the page frame.
export function InCustomerFrame({ children }: { children: ReactNode }) {
  return <div className="flex flex-col gap-4">{children}</div>;
}

function Performance({
  d,
  hours,
  setHours,
  host,
  now,
  notGreen,
  telemetryTo,
}: {
  d: ServerData;
  hours: 6 | 24 | 168;
  setHours: (h: 6 | 24 | 168) => void;
  host: string | undefined;
  now: Host | undefined;
  notGreen: Array<{ name: string; health: string; reasons: string[] }>;
  telemetryTo: string;
}) {
  const [metric, setMetric] = useState<Metric>("disk");
  const res = (d.history?.resources ?? []).filter((r) => r.host === host);
  const mount = rootDisk(now)?.mount ?? "/";
  const disks = (d.history?.disks ?? []).filter((x) => x.host === host && x.mount === mount);
  // The window in 10-minute slots (hourly for 7 days); slots without a reading stay null, drawn as a gap.
  const step = hours > 48 ? 3_600_000 : 600_000;
  const end = Math.floor(Date.now() / step) * step;
  const slots = <T extends { time: string }>(rows: T[], value: (r: T) => number | null) => {
    const out: Array<{ t: number; v: number | null }> = [];
    for (let t = end - hours * 3_600_000 + step; t <= end; t += step) {
      const r = rows.find((x) => Math.abs(new Date(x.time).getTime() - t) < step / 2);
      out.push({ t, v: r ? value(r) : null });
    }
    return out;
  };
  const points =
    metric === "cpu"
      ? slots(res, (r) => r.cpuPercent)
      : metric === "memory"
        ? slots(res, (r) => r.memPercent)
        : slots(disks, (x) => (x.availableMb == null ? null : Math.round((x.availableMb / 1024) * 10) / 10));
  const span = hours === 168 ? "7 days" : `${hours} h`;
  const diskDays = metric === "disk" ? daysToFloor(points.map((p) => ({ t: p.t, value: p.v })), SPLUNK_MIN_FREE_MB / 1024) : null;
  const nowText = metric === "cpu" ? pct(now?.cpuPercent) : metric === "memory" ? pct(memPct(now)) : gb(rootDisk(now)?.availableMb);
  const condition = d.health?.value.condition ?? "unknown";
  const keyed = metric === "cpu" ? "cpuPercent" : "memMb";
  const procs = [...(d.processes ?? [])].sort((a, b) => (b[keyed] ?? 0) - (a[keyed] ?? 0));
  const procTop = Math.max(1, ...procs.map((p) => p[keyed] ?? 0));
  const idxTop = Math.max(1, ...d.indexes.map((i) => i.size_mb ?? 0));
  // The way in: the fullest indexing queue, and the forwarders that connected in the last 15 minutes.
  const m = d.metrics?.value;
  const queue = m?.queueFillPercent ?? null;
  const readOld = !d.metrics || Date.now() - new Date(d.metrics.observed_at).getTime() > 15 * 60_000;
  const fwds = m?.forwarders ?? [];
  const fwdDown = fwds.filter((f) => Date.now() - new Date(f.last).getTime() > 15 * 60_000);
  const root = rootDisk(now);
  const diskUsed = root?.capacityMb && root.availableMb != null ? Math.round(((root.capacityMb - root.availableMb) / root.capacityMb) * 100) : null;
  return (
    <>
      <Section title={`${d.name}: ${siemVerdict(condition, notGreen)}`} description="CPU, memory, disk and the indexing queues, as Splunk records them.">
        <div className="space-y-4">
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
            {([
              ["CPU now", pct(now?.cpuPercent), undefined],
              ["Memory now", pct(memPct(now)), undefined],
              [`Disk free ${mount}`, gb(rootDisk(now)?.availableMb), `${diskUsed !== null ? `${diskUsed}% used · ` : ""}searches stop below 5 GB`],
              ["Indexing queue", readOld ? "Unknown" : queue !== null ? `${queue}% full` : "not reported", readOld ? "no fresh reading" : queue !== null ? (queue >= 90 ? "blocked: Splunk can't index as fast as data arrives" : queue >= 60 ? "filling up" : "the fullest one, last 10 min") : m?.pipelineError ? "Splunk didn't let OpsX read it" : undefined, queue !== null && !readOld && queue >= 90 ? "bad" : queue !== null && !readOld && queue >= 60 ? "warn" : undefined],
              ["Forwarders connected", readOld ? "Unknown" : fwds.length ? `${fwds.length - fwdDown.length} of ${fwds.length}` : "none seen", readOld ? "no fresh reading" : <Link to={telemetryTo} className="hover:text-foreground hover:underline">{fwdDown.length ? `${fwdDown.slice(0, 3).map((f) => f.name).join(", ")}${fwdDown.length > 3 ? ` and ${fwdDown.length - 3} more` : ""} silent` : fwds.length ? "in the last 15 min" : "data may arrive by HEC"} · Telemetry</Link>, !readOld && fwdDown.length ? "warn" : undefined],
            ] as Array<[string, string, ReactNode, Tone?]>).map(([k, v, n, tone]) => (
              <div key={k} className="rounded-lg border px-3 py-2">
                <dt className="text-xs text-muted-foreground">{k}</dt>
                <dd className={cn("font-heading text-xl font-medium tabular-nums", tone ? toneText(tone) : "text-foreground")}>{v}</dd>
                {n && <dd className="text-xs text-muted-foreground">{n}</dd>}
              </div>
            ))}
          </dl>
          {d.conclusion && (
            <div className="rounded-lg bg-muted/40 px-3 py-2 text-sm">
              <div className="text-xs text-muted-foreground">What OpsX found</div>
              {d.conclusion}
            </div>
          )}
        </div>
      </Section>
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
        <div className="flex min-w-0 flex-col gap-5 xl:col-span-2">
          <Section
            title={`${metric === "disk" ? `Disk free on ${mount}` : metric === "cpu" ? "CPU used" : "Memory used"} · now ${nowText}`}
            description={`Last ${span} in ${hours === 168 ? "1-hour" : "10-minute"} steps · gaps = no reading · hover for values`}
            action={
              <div className="flex flex-wrap gap-2">
                <Seg label="Metric" value={metric} onChange={setMetric} options={[["cpu", "CPU"], ["memory", "Memory"], ["disk", "Disk"]]} />
                <Seg label="Time shown" value={String(hours)} onChange={(v) => setHours(Number(v) as 6 | 24 | 168)} options={[["6", "6 h"], ["24", "24 h"], ["168", "7 d"]]} />
              </div>
            }
          >
            {d.historyError ? (
              <p className="flex items-start gap-2 text-sm"><StatusIcon tone="warn" className="mt-0.5" /> Couldn't read the history: {d.historyError}</p>
            ) : (
              <LineChart
                key={`${metric}-${hours}`}
                label={`${metric} over the last ${span}`}
                unit={metric === "disk" ? "GB" : "%"}
                height={200}
                series={[{ name: metric === "disk" ? `Free on ${mount}` : metric === "cpu" ? "CPU" : "Memory", tone: "info", points }]}
                limits={metric === "disk" ? [{ value: SPLUNK_MIN_FREE_MB / 1024, label: "Splunk stops searches (5 GB default)", tone: "bad" }] : [{ value: 90, label: "90%", tone: "warn" }]}
              />
            )}
            {diskDays !== null && (
              <p className="mt-3 flex items-start gap-2 rounded-lg border border-status-warn/40 bg-status-warn/8 px-3 py-2 text-sm">
                <StatusIcon tone="warn" className="mt-0.5" />
                Estimate: at the trend shown, {mount} reaches Splunk's minimum free space in about {Math.round(diskDays)} day{Math.round(diskDays) === 1 ? "" : "s"}. A straight-line estimate from this chart, not a measurement.
              </p>
            )}
          </Section>
          {metric === "disk" ? (
            <Section title="Top disk users" description="Customer indexes by size · from Splunk index settings (internal indexes not included)">
              {d.indexes.length === 0 ? (
                <p className="text-sm text-muted-foreground">No index sizes read yet. Run discovery.</p>
              ) : (
                <ul className="space-y-2">
                  {d.indexes.map((i) => (
                    <li key={i.subject} className="grid grid-cols-[minmax(0,180px)_1fr_80px_80px] items-center gap-3 text-sm">
                      <span className="truncate font-mono text-xs" title={i.subject}>{i.subject}</span>
                      <Meter percent={((i.size_mb ?? 0) / idxTop) * 100} tone="info" label={`${i.subject} size`} />
                      <span className="text-right tabular-nums">{i.size_mb == null ? "—" : i.size_mb < 1024 ? `${Math.round(i.size_mb)} MB` : `${(i.size_mb / 1024).toFixed(2)} GB`}</span>
                      <span className="text-right text-xs text-muted-foreground">{i.max_mb ? `max ${(i.max_mb / 1024).toFixed(0)} GB` : ""}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Section>
          ) : (
            <Section title={`Top processes by ${metric === "cpu" ? "CPU" : "memory"}`} description="Average over the last 10 min · Splunk _introspection (PerProcess)">
              {d.processesError ? (
                <p className="text-sm text-status-warn">Not readable: {d.processesError}</p>
              ) : procs.length === 0 ? (
                <p className="text-sm text-muted-foreground">No per-process readings in the last 10 min.</p>
              ) : (
                <ul className="space-y-2">
                  {procs.map((p) => (
                    <li key={p.process} className="grid grid-cols-[minmax(0,180px)_1fr_80px] items-center gap-3 text-sm">
                      <span className="truncate font-mono text-xs" title={p.process}>{p.process}</span>
                      <Meter percent={((p[keyed] ?? 0) / procTop) * 100} tone={metric === "cpu" && (p.cpuPercent ?? 0) > 80 ? "warn" : "info"} label={p.process} />
                      <span className="text-right tabular-nums">{metric === "cpu" ? `${p.cpuPercent ?? "—"}%` : p.memMb == null ? "—" : `${p.memMb} MB`}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Section>
          )}
        </div>
        <Section title="What OpsX checked">
          <div className="space-y-3 text-sm">
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5">
              <dt className="text-muted-foreground">Splunk health report</dt>
              <dd><StatusBadge condition={condition} /></dd>
              <dt className="text-muted-foreground">Disk free</dt>
              <dd>{gb(rootDisk(now)?.availableMb)} on {mount}</dd>
              <dt className="text-muted-foreground">CPU now</dt>
              <dd>{now?.cpuPercent != null ? `${now.cpuPercent}%` : "not reported"}</dd>
              <dt className="text-muted-foreground">Memory now</dt>
              <dd>{memPct(now) !== null ? `${Math.round(memPct(now)!)}%` : "not reported"}</dd>
              <dt className="text-muted-foreground">Read</dt>
              <dd>{d.health ? `${agoText(d.health.observed_at)}` : "—"}</dd>
            </dl>
            {notGreen.length > 0 && (
              <ul className="space-y-1.5 border-t pt-3">
                {notGreen.map((f) => (
                  <li key={f.name} className="flex items-start gap-2">
                    <StatusIcon tone={f.health === "red" ? "bad" : "warn"} className="mt-0.5" />
                    <span>
                      {healthMeaning(f.name)}
                      <span className="block text-xs text-muted-foreground">{f.name}{f.reasons[0] ? ` · ${f.reasons[0]}` : ""}</span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {d.issues.length > 0 && (
              <ul className="space-y-1.5 border-t pt-3">
                {d.issues.map((i) => (
                  <li key={i.id} className="flex items-start gap-2">
                    <StatusIcon tone={i.closed_at ? "ok" : toneOf(i.condition)} className="mt-0.5" />
                    <Link to={`/issues/${i.id}`} className="hover:underline">{i.closed_at ? "Resolved" : "Open"}: {i.title}</Link>
                  </li>
                ))}
              </ul>
            )}
            <p className="border-t pt-3 text-xs text-muted-foreground"><Explain>{"Sources: Splunk _introspection (Hostwide, Partitions) and server/health/splunkd. The 5 GB line is Splunk's default minFreeSpace, not read from this server."}</Explain></p>
          </div>
        </Section>
      </div>
    </>
  );
}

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

const UNDESCRIBED = /^No general description/;

/** What OpsX reads from one Splunk: application, server, problems, last read, then one card per Splunk view. */
export function EnvOverview({ e, here }: { e: Env; here?: boolean }) {
  const d = useLoad(() => api.get<ServerData>(`/infrastructure/${e.id}?hours=24`), [e.id]);
  const diag = useLoad(() => api.get<Diag>(`/logs/splunkd/${e.id}?range=1d`), [e.id]);
  const sched = useLoad(() => api.get<Sched>("/telemetry/scheduled-searches"), [e.id]);
  const fwd = useLoad(() => api.get<Fwd[]>(`/splunk/forwarders?customerId=${e.customerId ?? ""}`), [e.id]);
  const h = d.data?.health?.value ?? null;
  const notGreen = h?.notGreen ?? [];
  const app = appTone(e);
  const srv = srvTone(e);
  const cpu = (d.data?.history?.resources ?? []).slice(-36).map((r) => ({ t: new Date(r.time).getTime(), v: r.cpuPercent }));
  const s = sched.data?.servers.find((x) => x.id === e.id)?.scheduler ?? null;
  const fwds = fwd.data?.filter((f) => f.connection_id === e.id) ?? [];
  const fwdBad = fwds.filter((f) => f.condition && f.condition !== "healthy").length;
  // Patterns with the same plain meaning are one line, with their counts added.
  const worth = Object.values(
    (diag.data?.patterns ?? [])
      .filter((p) => p.worth)
      .reduce<Record<string, { id: string; level: string; harm: string; count: number; components: string[] }>>((a, p) => {
        const k = `${p.level === "WARN" ? "w" : "e"}|${p.harm}`;
        const cur = a[k] ?? { id: p.id, level: p.level, harm: p.harm, count: 0, components: [] };
        cur.count += p.count;
        if (!cur.components.includes(p.component)) cur.components.push(p.component);
        a[k] = cur;
        return a;
      }, {}),
  )
    .sort((x, y) => y.count - x.count)
    .slice(0, 3);
  const open = d.data?.issues.filter((i) => !i.closed_at) ?? [];
  const recovered = d.data?.issues.filter((i) => i.closed_at) ?? [];
  const toTab = (t: string) => `${splunkHref(e.id, e.customerId)}?tab=${t}`;
  const problemsTo = e.customerId ? `/issues?customer=${e.customerId}` : "/issues";
  return (
    <div className="flex flex-col gap-5">
      <Section
        title={here ? "What OpsX reads from this Splunk" : e.name}
        action={here ? <StatusBadge tone={e.reachable ? "ok" : "unk"} label={e.reachable ? "Connected" : "Integration unavailable"} /> : <MoreLink to={splunkHref(e.id, e.customerId)}>View environment</MoreLink>}
        className={app === "bad" || srv === "bad" ? "border-status-bad/40" : app === "warn" || srv === "warn" ? "border-status-warn/40" : undefined}
      >
        <div className="space-y-4">
          <p className="text-sm text-foreground/90">{meaningOf(e)}</p>
          <StatStrip
            items={[
              { label: "Splunk application", value: <StatusBadge condition={e.reachable ? e.health : "unknown"} />, note: h?.actual ?? "health report not read" },
              { label: "Server under Splunk", value: <StatusBadge tone={srv} label={SRV_WORD[srv]} />, note: e.resources ? `${d.data?.metrics?.value.hosts.length ?? 1} host read` : "no fresh reading" },
              { label: "Open problems", value: d.data ? open.length : "—", tone: open.length ? "bad" : undefined, note: "on this Splunk", to: problemsTo },
              { label: "Last read", value: e.lastRead ? agoText(e.lastRead) : "never", note: "health every 5 min" },
            ]}
          />
          {/* Status first: the open problems sit here, under the figures, instead of in a card at the bottom. */}
          {(notGreen.length > 0 || open.length > 0 || recovered.length > 0 || !!d.error) && (
            <ul className="space-y-1.5 text-sm">
              {open.slice(0, capAll(4)).map((i) => (
                <li key={i.id} className="flex items-start gap-2">
                  <StatusIcon tone={toneOf(i.condition)} className="mt-0.5" />
                  <Link to={`/issues/${i.id}`} className="hover:underline">{i.title}</Link>
                </li>
              ))}
              {open.length > 4 && <li className="pl-6"><Link to={problemsTo} className="text-xs text-muted-foreground hover:underline">{open.length - 4} more open</Link></li>}
              {recovered.slice(0, 3).map((i) => (
                <li key={i.id} className="flex items-start gap-2 text-muted-foreground">
                  <StatusIcon tone="ok" className="mt-0.5" />
                  <Link to={`/issues/${i.id}`} className="hover:underline">Recovered in the last 24 h: {i.title}</Link>
                </li>
              ))}
              {notGreen.slice(0, 3).map((f) => (
                <li key={f.name} className="flex items-start gap-2">
                  <StatusIcon tone={f.health === "red" ? "bad" : "warn"} className="mt-0.5" />
                  <span>{healthMeaning(f.name)} <span className="text-xs text-muted-foreground">· {f.name.split(/›|>/).pop()!.trim()}</span></span>
                </li>
              ))}
              {!!d.error && <li className="text-muted-foreground">Couldn't read this environment's problems.</li>}
            </ul>
          )}
        </div>
      </Section>
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2 2xl:grid-cols-3">
        <Section title="Server performance" action={<MoreLink to={toTab("performance")}>Performance</MoreLink>}>
          {!e.resources ? (
            <p className="text-sm text-muted-foreground">Splunk didn't give OpsX a recent CPU, memory or disk reading for this server.</p>
          ) : (
            <div className="space-y-3">
              <ResourceRows r={e.resources} />
              {cpu.filter((p) => p.v !== null).length >= 6 && <LineChart label="CPU, recent 10-minute readings" unit="%" height={70} series={[{ name: "CPU", tone: "info", points: cpu }]} />}
            </div>
          )}
        </Section>
        <Section
          title="Internal diagnostics"
          description="splunkd.log, last 24 h, read-only"
          action={<MoreLink to={`${splunkHref(e.id, e.customerId)}?tab=diagnostics`}>Diagnostics</MoreLink>}
          className={worth.some((p) => p.level === "ERROR" || p.level === "FATAL") ? "border-status-warn/40" : undefined}
        >
          {diag.error || diag.data?.error ? (
            <p className="text-sm text-muted-foreground">Splunk's internal log couldn't be read{diag.data?.error ? `: ${diag.data.error}` : ""}.</p>
          ) : !diag.data ? (
            <LoadingBlock rows={3} />
          ) : (
            <div className="space-y-3">
              <dl className="grid grid-cols-3 gap-2 text-sm">
                <div><dt className="text-xs text-muted-foreground">Errors</dt><dd className={cn("tabular-nums", diag.data.totals?.errors && "text-status-warn")}>{diag.data.totals?.errors ?? "—"}</dd></div>
                <div><dt className="text-xs text-muted-foreground">Warnings</dt><dd className="tabular-nums">{diag.data.totals?.warnings ?? "—"}</dd></div>
                <div><dt className="text-xs text-muted-foreground">New today</dt><dd className="tabular-nums">{diag.data.totals?.fresh ?? "—"}</dd></div>
              </dl>
              {worth.length ? (
                <ul className="space-y-1.5 text-sm">
                  {worth.map((p) => (
                    <li key={p.id} className="flex items-start gap-2" title={p.components.join(", ")}>
                      <StatusIcon tone={p.level === "WARN" ? "warn" : "bad"} className="mt-0.5" />
                      {/* The server's fallback text is a placeholder; name the component instead so the line says something. */}
                      <span className="min-w-0 flex-1">{UNDESCRIBED.test(p.harm) ? <><span className="font-mono text-xs">{p.components.join(", ")}</span> <span className="text-muted-foreground">· not described in OpsX yet</span></> : p.harm}</span>
                      <span className="text-xs text-muted-foreground tabular-nums">{p.count}×</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">Everything Splunk logged is known background noise.</p>
              )}
            </div>
          )}
        </Section>
        <Section title="Scheduled searches" description="Last scheduler window" action={<MoreLink to="/splunk/searches">Searches</MoreLink>} className={s && s.condition !== "healthy" ? "border-status-warn/40" : undefined}>
          {sched.error ? (
            <p className="text-sm text-muted-foreground">Couldn't read the scheduler.</p>
          ) : !sched.data ? (
            <LoadingBlock rows={3} />
          ) : !s ? (
            <p className="text-sm text-muted-foreground">OpsX has no scheduler reading for this Splunk yet.</p>
          ) : (
            <div className="space-y-3 text-sm">
              <StatusBadge condition={s.condition} label={s.condition === "healthy" ? "Keeping up" : "Falling behind"} />
              <p>{s.explanation}</p>
              <dl className="grid grid-cols-3 gap-2">
                <div><dt className="text-xs text-muted-foreground">Runs</dt><dd className="tabular-nums">{s.runs}</dd></div>
                <div><dt className="text-xs text-muted-foreground">Errored</dt><dd className={cn("tabular-nums", s.errored && "text-status-warn")}>{s.errored}</dd></div>
                <div><dt className="text-xs text-muted-foreground">Skipped</dt><dd className={cn("tabular-nums", s.skipped && "text-status-warn")}>{s.skipped}</dd></div>
              </dl>
            </div>
          )}
        </Section>
        <Section title="Forwarders" description="As Splunk reports them" action={<MoreLink to="/splunk/forwarders">Forwarders</MoreLink>}>
          {fwd.error ? (
            <p className="text-sm text-muted-foreground">Couldn't read forwarders.</p>
          ) : !fwd.data ? (
            <LoadingBlock rows={2} />
          ) : fwds.length === 0 ? (
            <p className="text-sm text-muted-foreground">This Splunk reports no forwarders connecting to it. Data may arrive another way, such as HEC.</p>
          ) : (
            <div className="space-y-2">
              <StatusBadge tone={fwdBad ? "bad" : "ok"} label={`${fwds.length - fwdBad} of ${fwds.length} connected`} />
              <ul className="space-y-1.5 text-sm">
                {fwds.slice(0, capAll(4)).map((f) => (
                  <li key={f.name} className="flex items-start gap-2">
                    <StatusIcon tone={toneOf(f.condition)} className="mt-0.5" />
                    <span className="min-w-0 flex-1 truncate">{f.name}</span>
                    <span className="text-xs text-muted-foreground">{f.actual ?? ""}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Section>
      </div>
    </div>
  );
}

/**
 * A customer's Environment › Splunk: the same cards as the Splunk list, each opening the one Splunk workspace
 * (no second copy of its views inside the customer). Shared Splunks the customer's data passes through are marked.
 */
export function CustomerSplunkV3({ customerId, from }: { customerId: string; from?: { label: string; to: string } }) {
  const { tick } = useScope();
  const { data, error } = useLoad(() => api.get<{ environments: Env[] }>(`/console/overview?customerId=${customerId}`), [customerId, tick]);
  const infra = useLoad(() => api.get<InfraRow[]>("/infrastructure"), [tick]);
  const sched = useLoad(() => api.get<Sched>("/telemetry/scheduled-searches"), [tick]);
  if (error) return <ErrorBlock error={error} what="this customer's Splunk" />;
  if (!data) return <LoadingBlock rows={3} />;
  const envs = [...data.environments].sort((a, b) => Number(b.customerId === customerId) - Number(a.customerId === customerId) || rank(a) - rank(b) || a.name.localeCompare(b.name));
  return (
    <Section title="Splunk" description="Each opens its own workspace: health, performance, diagnostics, configuration and control." flush>
      <div className="px-5">
        {envs.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No Splunk connected for this customer. <Link to="/connections" className="text-primary hover:underline">Connect a Splunk</Link>
          </p>
        ) : (
          <ul className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,340px),1fr))] gap-4">
            {envs.map((e) => (
              <EnvCard key={e.id} e={e} from={from} customer={e.customerId === customerId ? "This customer" : "Shared"} notGreen={infra.data?.find((x) => x.id === e.id)?.health?.notGreen ?? []} sched={sched.data?.servers.find((x) => x.id === e.id)?.scheduler ?? null} />
            ))}
          </ul>
        )}
      </div>
    </Section>
  );
}
