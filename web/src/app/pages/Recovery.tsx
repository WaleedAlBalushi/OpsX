import { useEffect, useState, type ReactNode } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import { api } from "../../api";
import { useAuth } from "../../auth";
import { useLoad } from "../../ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { EmptyNote, ErrorBlock, LoadingBlock, PageHeader, V3Page } from "../page";
import { agoText, StatusBadge, StatusIcon, type Tone } from "../status";
import { Disclose, Gauge, Panel, Tile, TileRow } from "../aws/kit";
import { CopyButton, fieldCls } from "./SplunkConfig";
import { evidence, JobsPanel, KeysPanel, PackagesPanel, StoragePanel, type PackageRow } from "./RecoveryExport";
import { DiscoverAllButton, EnvironmentEmpty, InfrastructureOverview, MigrationSection, PoliciesSection, PriorityActions, ProtectionTiles, ReadinessChecklist, ResourcesSection,
  ScopeSelect, SecurityPanel, SignaturesPanel, inScope, scopeLabel, serversIn, summarise, useEnvironment, useScope } from "./RecoveryEnvironment";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

// Infrastructure › Recovery & Portability (ADR-0016, ADR-0026). One question: "Is everything in the connected environment
// protected, and if not, why and what next?" Six sections share one environment selector (?scope=): Overview, Resources,
// Policies, Backups, Migration, Settings (?tab=). Lists are grouped; details open on demand. OpsX restores nothing: an
// engineer restores from S3 on their own. Owner API: /api/recovery.

interface AppBrief { name: string; adapter: string; support: string; version: string | null; bytes: number | null; partial: boolean }
interface Brief {
  hostname: string | null; os: string | null; family: string | null; arch: string | null; provider: string | null; apps: AppBrief[];
  appBytes: number; sizePartial: boolean; unreadable: number; secrets: number; notPortable: number; candidates: number; warnings: number;
  agentVersion: string | null; at: string | null;
}
interface ServerRow {
  id: string; name: string; os: string; customer: string | null; configured: boolean; enabled: boolean; canView: boolean;
  connection: string | null; connectionKind: string | null; viewRoles: string[]; downloadRoles: string[];
  agent: { version?: string; root?: boolean; roots?: string[]; deny?: string[]; os?: string } | null; agentAt: string | null;
  discovery: { state: "none" | "running" | "done" | "failed" | "interrupted"; startedAt: string | null; error: string | null; at: string | null };
  brief: Brief | null;
}
interface Detail extends ServerRow { summary: Summary | null }
interface Measured { bytes?: number | null; sizePartial?: boolean }
interface App extends Measured {
  adapter: string; name: string; support: string; version?: string | null; running?: boolean; home?: string; owner?: string | null;
  paths?: Array<{ path: string; role: string }>; warnings?: string[]; container?: string;
  indexes?: Array<Measured & { name: string; disabled: boolean; homePath: string; coldPath: string | null; outsideHome: boolean; home: { hot: number; warm: number } | null; cold: { warm: number } | null }>;
  databases?: Array<{ name: string; sizeBytes: number }> | null; hotBuckets?: number; apps?: number; clusterMode?: string;
}
interface Summary {
  host: { hostname: string; os: { pretty?: string; family?: string }; kernel: string; arch: string; cpus: number; memoryBytes: number; provider: { name: string }; virtualization: string | null; python: string };
  mounts?: Array<{ target: string; fstype: string; network: boolean; sizeBytes: number | null; usedBytes: number | null; freeBytes: number | null }> | string;
  snapshots?: { filesystems: string[]; lvm: unknown[] };
  packages?: { manager: string; count: number; manual: number | null } | null;
  services?: { running: number; units: number; enabledTimers: number; custom: string[] } | null;
  docker?: { present: boolean; reachable: boolean; version?: string; containers?: number; running?: number; volumes?: number; images?: number; localImages?: number; projects?: Array<{ name: string; workingDir: string | null; services: string[] }> } | null;
  apps: App[];
  candidates: Array<Measured & { path: string; why: string; contains: string[] }>;
  secrets: Array<{ class: string; path: string; why: string }>;
  notPortable: Array<{ path: string; why: string }>;
  unreadable: Array<{ what: string; why: string }>;
  tools?: { tar: string | null; age: string | null; zstd: string | null };
  system?: Record<string, number | null>;
  scope?: { roots: string[]; deny: string[] };
  seconds?: number;
  at: string;
}
interface ConnOpt { id: string; name: string; kind: string; username?: string | null; settings?: Record<string, string> | null }

const STALE_DAYS = 7;
const SUPPORT: Record<string, [string, Tone]> = {
  verified: ["Restore verified", "ok"],
  supported: ["Supported, not yet restore-tested", "info"],
  generic: ["Files only: restore not verified", "unk"],
};

export function bytesText(n: number | null | undefined): string {
  if (n === null || n === undefined) return "—";
  const u = ["B", "KB", "MB", "GB", "TB", "PB"];
  let v = n;
  let i = 0;
  while (v >= 1000 && i < u.length - 1) {
    v /= 1000;
    i++;
  }
  return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1)} ${u[i]}`;
}
const sized = (m: Measured) => (m.bytes == null ? "not measured" : `${bytesText(m.bytes)}${m.sizePartial ? "+" : ""}`);
const stale = (at: string | null) => !!at && Date.now() - new Date(at).getTime() > STALE_DAYS * 864e5;

export function RecoveryPage() {
  const { id } = useParams();
  return id ? <ServerRecovery id={id} /> : <Readiness />;
}

// ---- Readiness: every server -------------------------------------------------------------------------------------

const TABS = [["overview", "Overview"], ["resources", "Resources"], ["policies", "Policies"], ["backups", "Backups"], ["migration", "Migration"], ["settings", "Settings"]] as const;
type Tab = (typeof TABS)[number][0];

function Readiness() {
  const admin = useAuth().me?.user.role === "admin";
  const [params, setParams] = useSearchParams();
  const tab: Tab = (TABS.map((t) => t[0]) as string[]).includes(params.get("tab") ?? "") ? (params.get("tab") as Tab) : "overview";
  const go = (t: string, extra: Record<string, string> = {}) => {
    const p = new URLSearchParams(params);
    p.set("tab", t);
    for (const k of ["group", "show", "open"]) p.delete(k);
    for (const [k, v] of Object.entries(extra)) p.set(k, v);
    setParams(p);
  };
  const env = useEnvironment();
  const [scope, setScope] = useScope();
  const d = useLoad(() => api.get<{ servers: ServerRow[] }>("/recovery/servers"), []);
  const pk = useLoad(() => api.get<PackageRow[]>("/recovery/packages"), []);
  const setup = useLoad(() => api.get<{ s3: { storedBytes: number; monthlyCost: number } | null; keys: Array<{ role: string; retired_at: string | null }> }>("/recovery/setup"), []);
  const hasKey = !!setup.data?.keys.some((k) => k.role === "primary" && !k.retired_at);
  const hasGlass = !!setup.data?.keys.some((k) => k.role === "break_glass" && !k.retired_at);
  const ready = !!setup.data?.s3 && hasKey;
  const ids = serversIn(env.data ?? null, scope);
  const inView = (env.data?.resources ?? []).filter((r) => (r.kind === "opsx" ? !ids : inScope(ids, r.serverId)));
  const sum = summarise(inView);
  const servers = (env.data?.servers ?? []).filter((s) => inScope(ids, s.id));
  const attention = (env.data?.attention ?? []).filter((a) => (a.target === "opsx:self" ? !ids : inScope(ids, a.serverId)));
  const linux = (d.data?.servers ?? []).filter((s) => s.os === "linux" && inScope(ids, s.id));
  return (
    <V3Page className="max-w-[1500px]">
      <PageHeader
        title={!env.data ? "Recovery & Portability" : !sum.resources ? "Nothing discovered yet" : `${sum.protected} of ${sum.backupable} resources protected`}
        tone={env.data && sum.backupable ? (sum.protected === sum.backupable ? "ok" : sum.protected ? "warn" : "bad") : undefined}
        sub={`Everything OpsX discovers in ${scopeLabel(scope)}: what it is, whether a complete, verified backup protects it, and what to do when not. Backups go from each server straight to S3; a manifest prepares a move to another provider.`}
      />
      <ErrorBlock error={env.error} what="the environment" />
      {!env.data && !env.error && <LoadingBlock rows={5} />}
      {d.data && d.data.servers.filter((s) => s.os === "linux").length === 0 && (
        <EmptyNote title="No Linux servers registered" action={<Button asChild variant="outline"><Link to="/workflows/servers">Servers & access</Link></Button>}>
          Register a server in Automation › Access › Servers & access first. The recovery agent works on Linux servers.
        </EmptyNote>
      )}
      {env.data && (
        <Tabs value={tab} onValueChange={(v) => go(v)} className="gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <TabsList aria-label="Recovery sections">
              {TABS.map(([k, label]) => <TabsTrigger key={k} value={k}>{label}{k === "resources" && attention.length ? ` (${attention.length})` : ""}</TabsTrigger>)}
            </TabsList>
            <ScopeSelect env={env.data} scope={scope} onChange={setScope} />
          </div>

          <TabsContent value="overview" className="space-y-4">
            <ProtectionTiles s={sum} env={env.data} servers={servers.length} attention={attention} />
            {setup.data && !ready && <Note tone="warn">Backups can't run yet: {!setup.data.s3 ? "the backup storage isn't connected and tested" : "there is no primary recovery key"}. <button type="button" className="underline" onClick={() => go("settings")}>Settings</button></Note>}
            {!env.data.resources.length ? <EnvironmentEmpty /> : <PriorityActions items={attention} reload={env.reload} ready={ready} onShowAll={() => go("resources", { show: "attention", group: "protection" })} />}
            <InfrastructureOverview env={env.data} servers={servers} go={go} />
            <ReadinessChecklist env={env.data} ready={{ storage: !!setup.data?.s3, key: hasKey }} hasBreakGlass={hasGlass} go={go} />
          </TabsContent>

          <TabsContent value="resources">
            {env.data.resources.length ? <ResourcesSection env={env.data} ids={ids} reload={env.reload} ready={ready} /> : <EnvironmentEmpty />}
          </TabsContent>

          <TabsContent value="policies">
            <PoliciesSection env={env.data} ids={ids} scope={scope} />
          </TabsContent>

          <TabsContent value="backups" className="space-y-4">
            <JobsPanel servers={ids} />
            <PackagesPanel servers={ids} />
          </TabsContent>

          <TabsContent value="migration">
            <MigrationSection env={env.data} ids={ids} scope={scope} />
          </TabsContent>

          <TabsContent value="settings" className="space-y-4">
            <StoragePanel />
            {env.data.storage.problems.length > 0 && (
              <Note tone="warn">Storage problems: {env.data.storage.problems.map((p) => `${p.server}: ${p.check ?? p.measure}`).join(" · ")}</Note>
            )}
            <KeysPanel />
            <Panel title="Discovery" note="Every server with an agent is discovered again daily on its own. Set up an agent or open a server for its full discovery." action={<DiscoverAllButton onDone={env.reload} />}>
              <ul className="divide-y">
                {linux.map((s) => <ServerLine key={s.id} s={s} admin={admin} pkgs={(pk.data ?? []).filter((p) => p.server_id === s.id && !p.deleted_at)} />)}
              </ul>
              {d.data && !linux.length && <p className="text-sm text-muted-foreground">No Linux server in {scopeLabel(scope)}.</p>}
            </Panel>
            <SignaturesPanel />
            <SecurityPanel />
          </TabsContent>
        </Tabs>
      )}
    </V3Page>
  );
}

const Note = ({ tone, children }: { tone: Tone; children: ReactNode }) => (
  <p className="flex items-start gap-2 rounded-lg border px-3 py-2 text-sm"><StatusIcon tone={tone} className="mt-0.5" /> <span>{children}</span></p>
);

function readiness(s: ServerRow, pkgs: PackageRow[]): [string, Tone] {
  if (!s.configured) return ["Agent not set up", "unk"];
  if (!s.enabled) return ["Agent switched off", "unk"];
  if (pkgs.length) return evidence(pkgs[0]);
  if (s.discovery.state === "running") return ["Discovering…", "info"];
  if (!s.brief) return s.discovery.state === "failed" || s.discovery.state === "interrupted" ? ["Discovery failed", "warn"] : ["Not discovered yet", "unk"];
  return ["No backup yet", "warn"];
}

function ServerLine({ s, admin, pkgs }: { s: ServerRow; admin: boolean; pkgs: PackageRow[] }) {
  const [word, tone] = readiness(s, pkgs);
  const b = s.brief;
  const open = s.canView || admin;
  const body = (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 py-3">
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-2 font-medium">
          {s.name}
          <span className="text-xs font-normal text-muted-foreground">{s.customer ?? "Shared"}</span>
        </p>
        <p className="truncate text-sm text-muted-foreground">
          {b ? [b.os, b.provider && b.provider !== "unknown" ? b.provider.toUpperCase() : null, b.apps.length ? b.apps.map((a) => a.name).join(", ") : "no known applications"].filter(Boolean).join(" · ") : s.configured && !s.canView ? "Your role can't see this server's recovery details." : "—"}
        </p>
      </div>
      <div className="flex items-center gap-4 text-sm">
        {b && <span className="tabular-nums text-muted-foreground">{bytesText(b.appBytes)}{b.sizePartial ? "+" : ""} in applications</span>}
        {s.discovery.at && <span className={cn("text-xs", stale(s.discovery.at) ? "text-status-warn" : "text-muted-foreground")}>discovered {agoText(s.discovery.at)}</span>}
        <StatusBadge tone={tone} label={word} />
      </div>
    </div>
  );
  return <li>{open ? <Link to={`/recovery/${s.id}`} className="block rounded-md px-2 hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">{body}</Link> : <div className="px-2">{body}</div>}</li>;
}

// ---- One server ----------------------------------------------------------------------------------------------------

function ServerRecovery({ id }: { id: string }) {
  const admin = useAuth().me?.user.role === "admin";
  const d = useLoad(() => api.get<Detail>(`/recovery/servers/${id}`), [id]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const x = d.data;
  const running = x?.discovery.state === "running";
  // While a discovery runs, read its state every 5 s (it takes up to about four minutes on a large server).
  useEffect(() => {
    if (!running) return;
    const t = window.setInterval(() => d.reload(), 5000);
    return () => window.clearInterval(t);
  }, [running, d]);
  const act = async (f: () => Promise<unknown>) => {
    setBusy(true);
    setErr(null);
    try {
      await f();
      d.reload();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };
  const s = x?.summary ?? null;
  const tone: Tone | undefined = !x ? undefined : !x.configured || !s ? "unk" : "warn";
  return (
    <V3Page className="max-w-[1500px]">
      <Link to="/recovery" className="flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="size-4" aria-hidden /> All servers</Link>
      <PageHeader
        title={!x ? "Server" : !x.configured ? `${x.name}: recovery agent not set up` : !s ? `${x.name}: not discovered yet` : `${x.name}: recovery`}
        tone={tone}
        sub={
          s
            ? `${[s.host.os.pretty, s.host.arch, s.host.provider.name !== "unknown" ? `on ${s.host.provider.name.toUpperCase()}` : null].filter(Boolean).join(" · ")} · discovered ${agoText(x?.discovery.at) ?? "—"}. Back up its applications from the Backups page.`
            : "What the server holds, where, how big, and what couldn't be read. Discovery reads only; it never sends file content."
        }
        actions={
          x?.configured && x.canView ? (
            <Button size="sm" disabled={busy || running} onClick={() => void act(() => api.post(`/recovery/servers/${id}/discover`))}>
              {running ? "Discovering…" : s ? "Discover again" : "Discover"}
            </Button>
          ) : undefined
        }
      />
      <ErrorBlock error={d.error} what="the server" />
      <ErrorBlock error={err} what="the request" />
      {!x && !d.error && <LoadingBlock rows={6} />}
      {x && !x.configured && (
        <EmptyNote title="The recovery agent isn't set up on this server" action={!admin ? undefined : <Button asChild variant="outline"><a href="#setup">Set it up</a></Button>}>
          {admin ? "Install it on the server (one paste), then connect it below." : "An admin installs it on the server and connects it here."}
        </EmptyNote>
      )}
      {x?.configured && !x.canView && (
        <EmptyNote title="Your role can't see this server's recovery details">An admin allows roles in this server's Set-up below.</EmptyNote>
      )}
      {x?.configured && x.canView && (
        <>
          {running && (
            <div role="status" className="flex items-center gap-3 rounded-xl border border-status-info/40 bg-status-info/5 px-4 py-3 text-sm">
              <span className="size-2 animate-pulse rounded-full bg-status-info" aria-hidden />
              Discovering since {agoText(x.discovery.startedAt) ?? "just now"}: listing what is installed and measuring folders. Usually under four minutes; this page updates by itself.
            </div>
          )}
          {(x.discovery.state === "failed" || x.discovery.state === "interrupted") && (
            <div role="alert" className="rounded-xl border border-status-warn/40 bg-status-warn/5 px-4 py-3 text-sm">
              <p className="flex items-center gap-2 font-medium"><StatusIcon tone="warn" /> The last discovery {x.discovery.state === "interrupted" ? "was interrupted (OpsX restarted while it ran)" : "failed"}</p>
              {x.discovery.error && <p className="mt-1 text-muted-foreground">{x.discovery.error}</p>}
              {s && <p className="mt-1 text-muted-foreground">Below is the last good result, from {agoText(x.discovery.at)}.</p>}
            </div>
          )}
          {s && stale(x.discovery.at) && !running && (
            <p className="text-sm text-status-warn">This discovery is older than {STALE_DAYS} days; discover again before planning an export.</p>
          )}
          {!s && !running && x.discovery.state === "none" && (
            <EmptyNote title="Not discovered yet">Discover lists what is installed and measures the data. It reads only and takes up to about four minutes.</EmptyNote>
          )}
          {s && <Discovery id={id} s={s} />}
          <JobsPanel serverId={id} />
          <PackagesPanel serverId={id} />
        </>
      )}
      {x && admin && <SetupPanel x={x} onDone={d.reload} />}
      {x && admin && !x.configured && <InstallPanel />}
    </V3Page>
  );
}

function Discovery({ id, s }: { id: string; s: Summary }) {
  const appBytes = s.apps.reduce((m, a) => m + (a.bytes ?? 0), 0);
  const partial = s.apps.some((a) => a.bytes == null || a.sizePartial);
  const mounts = Array.isArray(s.mounts) ? s.mounts : [];
  return (
    <>
      <TileRow>
        <Tile label="Applications found" value={s.apps.length} foot={s.apps.length ? s.apps.map((a) => a.name).join(", ") : "none OpsX knows; folders below"} />
        <Tile label="Data in applications" value={`${bytesText(appBytes)}${partial ? "+" : ""}`} foot={partial ? "some sizes not complete (time limit or containers)" : "measured on disk"} />
        <Tile label="Couldn't read" value={s.unreadable.length} tone={s.unreadable.length ? "warn" : "ok"} foot={s.unreadable.length ? "unknown, not safe: see below" : "everything discovery needed"} />
        <Tile label="Won't move as is" value={s.notPortable.length} foot="machine or provider settings" />
      </TileRow>
      <div className="grid gap-5 xl:grid-cols-12">
        <Panel className="xl:col-span-8" title="What runs on this server" note="Each application gets its own backup method. Nothing is called restorable until a restore test passes.">
          {s.apps.length === 0 ? (
            <p className="text-sm text-muted-foreground">No application OpsX has an adapter for (Splunk, PostgreSQL, Docker, OpsX). The folders below can still be packaged as files, labelled "restore not verified".</p>
          ) : (
            <ul className="space-y-3">{s.apps.map((a, i) => <AppCard key={`${a.name}-${i}`} a={a} />)}</ul>
          )}
        </Panel>
        <div className="min-w-0 space-y-5 xl:col-span-4">
          <Panel title="Storage" note={s.snapshots?.filesystems.length || s.snapshots?.lvm.length ? `Snapshots possible: ${[...(s.snapshots?.filesystems ?? []), s.snapshots?.lvm.length ? "LVM" : null].filter(Boolean).join(", ")}` : "No snapshot-capable storage found"}>
            {mounts.length === 0 ? <p className="text-sm text-muted-foreground">Not in this view.</p> : (
              <ul className="space-y-3 text-sm">
                {mounts.map((m) => (
                  <li key={m.target} className="space-y-1">
                    <div className="flex justify-between gap-2"><span className="truncate font-mono text-xs" title={m.target}>{m.target}</span><span className="shrink-0 text-xs text-muted-foreground">{m.fstype}{m.network ? " · network" : ""} · {bytesText(m.freeBytes)} free</span></div>
                    <Gauge value={m.usedBytes} max={m.sizeBytes} tone={m.sizeBytes && m.usedBytes && m.usedBytes / m.sizeBytes > 0.9 ? "warn" : "ok"} label={`${m.target} used`} />
                  </li>
                ))}
              </ul>
            )}
          </Panel>
          <Panel title="Secrets found" note="Excluded from packages by default. A restore asks for them, or you approve including them.">
            {s.secrets.length === 0 ? <p className="text-sm text-muted-foreground">None of the known kinds found.</p> : (
              <ul className="space-y-1.5 text-sm">
                {s.secrets.map((x) => <li key={x.path}><span className="font-mono text-xs break-all">{x.path}</span><span className="block text-xs text-muted-foreground">{x.class} · {x.why}</span></li>)}
              </ul>
            )}
          </Panel>
          <Panel title="Couldn't read" note="Unknown, not safe.">
            {s.unreadable.length === 0 ? <p className="text-sm text-muted-foreground">Nothing: discovery read everything it needed.</p> : (
              <ul className="space-y-1.5 text-sm">{s.unreadable.map((u, i) => <li key={i}><span className="font-medium">{u.what}</span><span className="block text-xs text-muted-foreground">{u.why}</span></li>)}</ul>
            )}
          </Panel>
        </div>
      </div>
      <div className="grid gap-5 xl:grid-cols-2">
        <Panel title="Other folders with data" note="No adapter knows them. They can go in a package as plain files.">
          {s.candidates.length === 0 ? <p className="text-sm text-muted-foreground">None.</p> : (
            <ul className="divide-y text-sm">
              {s.candidates.map((c) => (
                <li key={c.path} className="flex items-start justify-between gap-3 py-1.5">
                  <span className="min-w-0"><span className="block truncate font-mono text-xs" title={c.path}>{c.path}</span><span className="text-xs text-muted-foreground">{c.why}{c.contains.length ? ` · contains ${c.contains.join(", ")}` : ""}</span></span>
                  <span className="shrink-0 tabular-nums text-muted-foreground">{sized(c)}</span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel title="Won't move to a new server as is" note="Kept in the package as reference; the new server keeps its own.">
          <ul className="divide-y text-sm">
            {s.notPortable.map((n) => <li key={n.path} className="py-1.5"><span className="font-mono text-xs break-all">{n.path}</span><span className="block text-xs text-muted-foreground">{n.why}</span></li>)}
          </ul>
        </Panel>
      </div>
      <Disclose title="System details and the full inventory">
        <SystemDetails id={id} s={s} />
      </Disclose>
    </>
  );
}

function AppCard({ a }: { a: App }) {
  const [word, tone] = SUPPORT[a.support] ?? SUPPORT.generic!;
  return (
    <li className="rounded-xl border bg-card p-3 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-medium">{a.name}{a.version ? <span className="font-normal text-muted-foreground"> {a.version}</span> : null}</p>
          <p className="text-xs text-muted-foreground">
            {[a.running === undefined ? null : a.running ? "running" : "not running", a.home ?? a.container ?? null, a.owner ? `owner ${a.owner}` : null].filter(Boolean).join(" · ")}
          </p>
        </div>
        <div className="flex items-center gap-3">
          <span className="tabular-nums">{sized(a)}</span>
          <StatusBadge tone={tone} label={word} />
        </div>
      </div>
      {a.warnings?.length ? <ul className="mt-2 space-y-1">{a.warnings.map((w) => <li key={w} className="flex gap-2 text-xs"><StatusIcon tone="warn" className="mt-px" />{w}</li>)}</ul> : null}
      {a.indexes && a.indexes.length > 0 && (
        <details className="mt-2">
          <summary className="cursor-pointer text-xs text-muted-foreground hover:text-foreground">{a.indexes.length} indexes · {a.hotBuckets ?? 0} hot buckets (copied during the short stop)</summary>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full text-xs">
              <thead><tr className="text-left text-muted-foreground"><th className="py-1 pr-3 font-normal">Index</th><th className="py-1 pr-3 font-normal">Size</th><th className="py-1 pr-3 font-normal">Hot</th><th className="py-1 pr-3 font-normal">Warm</th><th className="py-1 font-normal">Cold</th></tr></thead>
              <tbody>
                {[...a.indexes].sort((p, q) => (q.bytes ?? 0) - (p.bytes ?? 0)).map((i) => (
                  <tr key={i.name} className="border-t">
                    <td className="py-1 pr-3 font-mono">{i.name}{i.disabled ? " (disabled)" : ""}{i.outsideHome ? " ·  outside SPLUNK_HOME" : ""}</td>
                    <td className="py-1 pr-3 tabular-nums">{sized(i)}</td>
                    <td className="py-1 pr-3 tabular-nums">{i.home?.hot ?? "—"}</td>
                    <td className="py-1 pr-3 tabular-nums">{i.home?.warm ?? "—"}</td>
                    <td className="py-1 tabular-nums">{i.cold?.warm ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
      {a.databases && a.databases.length > 0 && (
        <p className="mt-2 text-xs text-muted-foreground">Databases: {a.databases.map((x) => `${x.name} (${bytesText(x.sizeBytes)})`).join(", ")}</p>
      )}
      {a.paths && a.paths.length > 0 && (
        <details className="mt-2">
          <summary className="cursor-pointer text-xs text-muted-foreground hover:text-foreground">Where it lives ({a.paths.length})</summary>
          <ul className="mt-1 space-y-0.5 text-xs">{a.paths.map((p) => <li key={p.path}><span className="font-mono">{p.path}</span> <span className="text-muted-foreground">· {p.role}</span></li>)}</ul>
        </details>
      )}
    </li>
  );
}

interface Inventory {
  packages?: { manager: string; count: number; manual: string[] | null } | null;
  services?: { running: number; units: Array<{ unit: string; sub: string; enabled: boolean }>; custom: string[] } | null;
  users?: Array<{ name: string; uid: number; home: string; groups: string[] }>;
  cron?: { cronD: string[]; users: Array<{ user: string; entries: number }> };
  firewall?: Array<{ tool: string; active?: boolean; rules?: number }>;
  listening?: Array<{ proto: string; address: string; port: string; process: string | null }> | null;
}

function SystemDetails({ id, s }: { id: string; s: Summary }) {
  const inv = useLoad(() => api.get<{ inventory: Inventory | null }>(`/recovery/servers/${id}/inventory`), [id]);
  const i = inv.data?.inventory;
  const row = (k: string, v: ReactNode) => (<><dt className="text-muted-foreground">{k}</dt><dd className="min-w-0">{v}</dd></>);
  return (
    <div className="space-y-4 p-1 text-sm">
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
        {row("Host", `${s.host.hostname} · ${s.host.cpus} CPUs · ${bytesText(s.host.memoryBytes)} memory · kernel ${s.host.kernel}`)}
        {row("Runs on", `${s.host.provider.name}${s.host.virtualization ? ` (${s.host.virtualization})` : ""}`)}
        {s.packages && row("Packages", `${s.packages.count} (${s.packages.manager})${s.packages.manual !== null ? `, ${s.packages.manual} installed by hand` : ""}`)}
        {s.services && row("Services", `${s.services.running} running of ${s.services.units}; ${s.services.custom.length} custom unit files`)}
        {s.docker && row("Docker", s.docker.reachable ? `${s.docker.version} · ${s.docker.running}/${s.docker.containers} containers running · ${s.docker.volumes} volumes · ${s.docker.images} images${s.docker.localImages ? ` (${s.docker.localImages} built locally)` : ""}` : "installed, not reachable")}
        {s.system && row("System folders", Object.entries(s.system).map(([k, v]) => `${k} ${bytesText(v)}`).join(" · "))}
        {s.tools && row("Export tools", `tar ${s.tools.tar ? "✓" : "missing"} · age ${s.tools.age ? "✓" : "not installed (needed for exports)"} · zstd ${s.tools.zstd ? "✓" : "not installed (needed for exports)"}`)}
        {s.scope && row("Agent scope", <span className="font-mono text-xs">{s.scope.roots.join(", ")}{s.scope.deny.length ? ` · never ${s.scope.deny.join(", ")}` : ""}</span>)}
        {row("Discovery took", s.seconds !== undefined ? `${s.seconds} s` : "—")}
      </dl>
      <ErrorBlock error={inv.error} what="the full inventory" />
      {!inv.data && !inv.error && <LoadingBlock rows={2} />}
      {i && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Block title={`Installed by hand (${i.packages?.manual?.length ?? "—"})`}>{i.packages?.manual?.join(", ") ?? "The package manager couldn't say."}</Block>
          <Block title={`Custom service files (${i.services?.custom.length ?? 0})`}>{i.services?.custom.length ? i.services.custom.join(", ") : "None."}</Block>
          <Block title={`Users (${i.users?.length ?? 0})`}>{(i.users ?? []).map((u) => `${u.name} (${u.uid})`).join(", ") || "None beyond system users."}</Block>
          <Block title="Scheduled tasks">{[i.cron?.cronD.length ? `cron.d: ${i.cron.cronD.join(", ")}` : null, i.cron?.users.length ? `crontabs: ${i.cron.users.map((u) => `${u.user} (${u.entries})`).join(", ")}` : null].filter(Boolean).join(" · ") || "None found."}</Block>
          <Block title="Firewall">{(i.firewall ?? []).map((f) => `${f.tool}${f.active !== undefined ? (f.active ? " active" : " inactive") : ""}${f.rules !== undefined ? `, ${f.rules} rules` : ""}`).join(" · ") || "No firewall tool found."}</Block>
          <Block title={`Listening ports (${i.listening?.length ?? "—"})`}>{(i.listening ?? []).slice(0, 40).map((l) => `${l.port}/${l.proto}${l.process ? ` ${l.process}` : ""}`).join(", ") || "—"}</Block>
        </div>
      )}
    </div>
  );
}

const Block = ({ title, children }: { title: string; children: ReactNode }) => (
  <div className="min-w-0"><p className="mb-1 text-xs font-medium text-muted-foreground">{title}</p><p className="text-xs break-words">{children}</p></div>
);

// ---- Set-up (admins) ------------------------------------------------------------------------------------------------

function SetupPanel({ x, onDone }: { x: ServerRow; onDone: () => void }) {
  const conns = useLoad(() => api.get<ConnOpt[]>("/connections"));
  const [connectionId, setConnectionId] = useState("");
  const [roles, setRoles] = useState<string[]>(x.configured ? x.viewRoles : ["engineer", "soc_lead", "admin"]);
  const [enabled, setEnabled] = useState(x.configured ? x.enabled : true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const [checked, setChecked] = useState<string | null>(null);
  // Only the agent's own channel: SSM document OpsX-RecoveryExport, or SSH user opsx-recover.
  const agents = (conns.data ?? []).filter((k) => (k.kind === "aws_ssm" && k.settings?.document === "OpsX-RecoveryExport") || (k.kind === "ssh" && k.username === "opsx-recover"));
  const current = agents.find((k) => k.name === x.connection);
  const pick = connectionId || current?.id || "";
  const act = async (f: () => Promise<unknown>, after?: (r: unknown) => void) => {
    setBusy(true);
    setErr(null);
    try {
      const r = await f();
      after?.(r);
      onDone();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };
  if (x.os !== "linux") return null;
  return (
    <Panel id="setup" title="Set-up" note="Admins only. The agent's own channel, who may see what it finds, and the switch to stop it at once.">
      <div className="flex flex-col gap-3 text-sm">
        {x.configured && (
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
            <dt className="text-muted-foreground">State</dt><dd>{x.enabled ? <StatusBadge tone="ok" label="On" /> : <StatusBadge tone="unk" label="Switched off" />}</dd>
            <dt className="text-muted-foreground">Through</dt><dd>{x.connection} ({x.connectionKind === "ssh" ? "SSH opsx-recover" : "SSM OpsX-RecoveryExport"})</dd>
            {x.agent && (<><dt className="text-muted-foreground">Agent</dt><dd>version {x.agent.version} · {x.agent.root ? "runs as root" : "NOT root"} · scope <span className="font-mono text-xs">{x.agent.roots?.join(", ")}</span> · checked {agoText(x.agentAt)}</dd></>)}
          </dl>
        )}
        <ErrorBlock error={conns.error} what="connections" />
        <label className="flex flex-wrap items-center gap-2">
          <span className="w-32 text-muted-foreground">Agent channel</span>
          <select className={cn(fieldCls, "min-w-56")} value={pick} onChange={(e) => setConnectionId(e.target.value)}>
            <option value="">Pick the recovery agent connection…</option>
            {agents.map((k) => <option key={k.id} value={k.id}>{k.name} ({k.kind === "ssh" ? "SSH opsx-recover" : "SSM OpsX-RecoveryExport"})</option>)}
          </select>
        </label>
        {conns.data && agents.length === 0 && (
          <p className="text-xs text-status-warn">No recovery agent connection yet. Add one in Settings › Connections: AWS SSM with document <code>OpsX-RecoveryExport</code>, or SSH for user <code>opsx-recover</code>.</p>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <span className="w-32 text-muted-foreground">May see and discover</span>
          {(["engineer", "soc_lead", "admin"] as const).map((r) => (
            <label key={r} className="flex items-center gap-1">
              <input type="checkbox" checked={roles.includes(r)} onChange={(e) => setRoles(e.target.checked ? [...roles, r] : roles.filter((y) => y !== r))} />
              {r.replace("_", " ")}
            </label>
          ))}
        </div>
        <label className="flex items-center gap-2"><input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} /> On (switch off to stop the agent being used at once)</label>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={busy || !pick} onClick={() => void act(() => api.put(`/recovery/servers/${x.id}/agent`, { connectionId: pick, viewRoles: roles, enabled }))}>{busy ? "Saving…" : x.configured ? "Save" : "Connect"}</Button>
          {x.configured && (
            <>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => void act(() => api.post<{ info: { version: string } }>(`/recovery/servers/${x.id}/check`), (r) => setChecked(`Agent ${(r as { info: { version: string } }).info.version} answered as root.`))}>Check agent</Button>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => void act(() => api.del(`/recovery/servers/${x.id}/agent`))}>Remove</Button>
            </>
          )}
        </div>
        {checked && <p className="text-xs text-status-ok">{checked}</p>}
        <ErrorBlock error={err} what="an answer about the agent" />
      </div>
    </Panel>
  );
}

function InstallPanel() {
  const [roots, setRoots] = useState("");
  const [deny, setDeny] = useState("");
  const [ssh, setSsh] = useState(false);
  const [key, setKey] = useState("");
  const [cmd, setCmd] = useState<string | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const split = (v: string) => v.split(/[\s,]+/).map((y) => y.trim()).filter(Boolean);
  const show = async () => {
    setErr(null);
    try {
      setCmd((await api.post<{ command: string }>("/recovery/install-command", { roots: split(roots), deny: split(deny), sshKey: ssh ? key.trim() : undefined })).command);
    } catch (e) {
      setErr(e);
    }
  };
  return (
    <Disclose title="Install the recovery agent on a server">
      <div className="flex flex-col gap-2 p-1 text-sm">
        <p className="text-muted-foreground">
          One paste in a terminal on the server (needs sudo and python3). The agent runs as root so it can see every application's data, but it never sends
          file content to OpsX: this version only lists and measures. Plain text: read it before pasting.
        </p>
        <ol className="list-decimal space-y-1 pl-5 text-muted-foreground">
          <li>Choose what may ever be exported (empty = the whole file system; /proc /sys /dev /run never are) and show the command.</li>
          <li>AWS: create the SSM document <code>OpsX-RecoveryExport</code> from <code>deploy/recovery/OpsX-RecoveryExport.ssm.json</code>, allow OpsX's role to send it to the server, and add an SSM connection with that document. SSH: use the key's user <code>opsx-recover</code>.</li>
          <li>Bind that connection to the server in Automation › Access › Servers & access and run Check access.</li>
          <li>Open the server here, connect it in Set-up, Check agent, then Discover.</li>
        </ol>
        <label className="flex flex-col gap-1">
          <span className="text-xs text-muted-foreground">Only these folders may be exported (optional, space-separated; empty = /)</span>
          <Input value={roots} onChange={(e) => setRoots(e.target.value)} placeholder="/opt /etc /var/lib /home" className="font-mono text-xs" />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs text-muted-foreground">Never export (optional)</span>
          <Input value={deny} onChange={(e) => setDeny(e.target.value)} placeholder="/srv/private" className="font-mono text-xs" />
        </label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={ssh} onChange={(e) => setSsh(e.target.checked)} /> Use SSH instead of AWS SSM</label>
        {ssh && <Input value={key} onChange={(e) => setKey(e.target.value)} placeholder="ssh-ed25519 AAAA… (public key for the opsx-recover user)" className="font-mono text-xs" />}
        <div><Button size="sm" variant="outline" disabled={ssh && !key.trim()} onClick={show}>Show the command</Button></div>
        <ErrorBlock error={err} what="the install command" />
        {cmd && (
          <div className="relative">
            <CopyButton text={cmd} label="Copy the command" className="absolute top-1 right-1" />
            <pre className="max-h-72 overflow-auto rounded-lg border bg-card p-3 text-[11px] leading-relaxed">{[...cmd.split("\n").slice(0, 3), "…", ...cmd.trimEnd().split("\n").slice(-1)].join("\n")}</pre>
            <p className="mt-1 text-xs text-muted-foreground">Shortened above; Copy takes the whole command ({cmd.split("\n").length} lines), including the files it writes.</p>
          </div>
        )}
      </div>
    </Disclose>
  );
}
