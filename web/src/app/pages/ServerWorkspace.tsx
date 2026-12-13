import { useState, type ReactNode } from "react";
import { LayoutGrid, Rows3, Server as ServerIcon } from "lucide-react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { Link, Navigate, useLocation, useParams, useSearchParams } from "react-router-dom";
import { api } from "../../api";
import { useLoad } from "../../ui";
import { useInScope } from "../../scope";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useCrumb } from "../crumbs";
import { capAll, useReportFacts } from "../report/source";
import { EmptyNote, ErrorBlock, FilterChips, InWorkspace, LinkTabs, LoadingBlock, PageHeader, Section, StatStrip, V3Page, ViewTabs } from "../page";
import { ActivityPage } from "./Operations";
import { agoText, StatusBadge, StatusIcon, toneOf, type Tone } from "../status";
import { FileExplorer, type Target as ConfigTarget } from "./SplunkConfig";
import type { CameFrom } from "../AppShell";
import { InCustomerFrame } from "./Splunk";
import { FROM_SERVER_LIST, serverHref } from "../resource-links";

// Server workspace: one place per machine. A server is
// registered once (the server registry, /api/servers); its Splunk, its files (both readers, kept separate on the server)
// and its AWS instance link to it. Reached from a customer's Environment, Customers › Servers (All customers) or an investigation.
// Reads only; every action keeps its approvals (Splunk control runs through the operations engine).

interface ServerRow {
  id: string;
  name: string;
  address: string | null;
  os: "linux" | "windows";
  customer_id: string | null;
  customer_name: string | null;
  environment: string;
  tags: Record<string, string>;
  aws_instance_id: string | null;
  splunk_host: string | null;
  source: string;
  routes: Array<{ bindingId: string; connectionName: string; kind: string; usable: boolean; why: string }>;
  capability: { available: boolean; why: string };
  /** Absent from a server older than 3.2. */
  status?: {
    power: "running" | "stopped" | "starting" | "stopping" | "terminated" | "unknown";
    power_why: string;
    power_at: string | null;
    reach: "reachable" | "unreachable" | "unknown";
    reach_why: string;
    reach_at: string | null;
    last_ok_at: string | null;
  };
}
interface FileTarget {
  id: string;
  name: string;
  configured: boolean;
  canView: boolean;
  customer: string | null;
  osName: string | null;
  enabled?: boolean;
  via?: string | null;
}
type CfgTarget = ConfigTarget & { serverId: string | null; instanceId: string | null };
interface AwsRow {
  id: string;
  type: string;
  resource_id: string;
}

// What OpsX knows about every server, joined once: its Splunk (config reader target), its file reader, its EC2 row.
function useServerFacts() {
  const servers = useLoad(() => api.get<ServerRow[]>("/servers"), []);
  const cfg = useLoad(() => api.get<{ targets: CfgTarget[] }>("/splunk/config/targets").catch(() => ({ targets: [] as CfgTarget[] })), []);
  const files = useLoad(() => api.get<{ targets: FileTarget[] }>("/server-files/targets").catch(() => ({ targets: [] as FileTarget[] })), []);
  const splunkOf = (s: ServerRow) => (cfg.data?.targets ?? []).find((t) => t.serverId === s.id) ?? null;
  const filesOf = (s: ServerRow) => (files.data?.targets ?? []).find((t) => t.id === s.id) ?? null;
  return { servers, splunkOf, filesOf, ready: !!servers.data && !!cfg.data && !!files.data };
}

const VIA: Record<string, string> = { aws_ssm: "AWS SSM", ssh: "SSH" };
// what OpsX can do with a server, as three separate answers. Reading files (the server's file-access
// connection) and running approved commands (Automation's execution bindings) are different set-ups; a server can be
// readable and still have no command route, and that is not "unreachable".
function accessOf(s: ServerRow, f: FileTarget | null) {
  const execVia = [...new Set(s.routes.filter((r) => r.usable).map((r) => VIA[r.kind] ?? r.kind))];
  const files: { tone: Tone; word: string; detail: string } = !f?.configured
    ? { tone: "unk", word: "Not set up", detail: "No file-access connection" }
    : !f.enabled
      ? { tone: "unk", word: "Switched off", detail: "Set up, switched off by an admin" }
      : { tone: "ok", word: f.canView ? "Readable" : "Readable, not for your role", detail: `via ${VIA[f.via ?? ""] ?? "its connection"}` };
  const commands: { tone: Tone; word: string; detail: string } = s.capability.available
    ? { tone: "ok", word: "Available", detail: `via ${execVia.join(" and ") || "its route"}, each command still needs its rule and approval` }
    : s.routes.length
      ? { tone: "warn", word: "Blocked", detail: s.capability.why }
      : { tone: "unk", word: "Not set up", detail: "Run the Add connection command again and say yes to diagnostic commands" };
  const via = [...new Set([...(f?.configured && f.enabled && f.via ? [VIA[f.via] ?? f.via] : []), ...execVia])];
  return { files, commands, via };
}

type Answer = { tone: Tone; word: string; detail: string };
const POWER: Record<string, [Tone, string]> = { running: ["ok", "Running"], stopped: ["info", "Stopped"], starting: ["info", "Starting"], stopping: ["info", "Stopping"], terminated: ["unk", "Terminated"], unknown: ["unk", "Unknown"] };
const REACH: Record<string, [Tone, string]> = { reachable: ["ok", "Reachable"], unreachable: ["bad", "Unreachable"], unknown: ["unk", "Unknown"] };
/** Power and connection as two answers: a server that doesn't answer may well be running. */
function liveOf(s: ServerRow): { power: Answer; reach: Answer } {
  const v = s.status;
  if (!v) return { power: { tone: "unk", word: "Unknown", detail: "Not checked yet" }, reach: { tone: "unk", word: "Unknown", detail: "Not checked yet" } };
  const [pt, pw] = POWER[v.power] ?? POWER.unknown!;
  const [rt, rw] = REACH[v.reach] ?? REACH.unknown!;
  const off = v.power === "stopped" || v.power === "terminated";
  return {
    power: { tone: pt, word: pw, detail: `${v.power_why}${v.power_at ? ` Read ${agoText(v.power_at)}.` : ""}` },
    reach: { tone: off ? "unk" : rt, word: rw, detail: `${v.reach_why}${v.reach !== "reachable" && v.last_ok_at ? ` Last answered ${agoText(v.last_ok_at)}.` : v.reach === "reachable" && v.reach_at ? ` Checked ${agoText(v.reach_at)}.` : ""}` },
  };
}

// Whose server this is, from the registry: a customer's, or (no customer) internal or shared by its `ownership` tag.
export function ownerOf(s: { customer_name: string | null; tags: Record<string, string> }): string {
  if (s.customer_name) return s.customer_name;
  return String(s.tags?.ownership ?? "").toLowerCase() === "internal" ? "Internal (OpsX)" : "Shared";
}

function ServerCards({ rows, splunkOf, filesOf, showCustomer, title, from }: { rows: ServerRow[]; splunkOf: (s: ServerRow) => CfgTarget | null; filesOf: (s: ServerRow) => FileTarget | null; showCustomer: boolean; title?: string; from?: CameFrom }) {
  const linkFor = (s: ServerRow) => serverHref(s.id, s.customer_id);
  const state = from && { from };
  const [term, setTerm] = useState("");
  const [focus, setFocus] = useState("");
  const [compact, setCompact] = useState(rows.length > 24);
  const [limit, setLimit] = useState(24);
  const q = term.trim().toLowerCase();
  const list = rows.filter((s) => {
    const a = accessOf(s, filesOf(s));
    if (q && !`${s.name} ${s.customer_name ?? "shared"} ${s.address ?? ""} ${s.aws_instance_id ?? ""} ${splunkOf(s)?.name ?? ""}`.toLowerCase().includes(q)) return false;
    if (focus === "shared") return ownerOf(s) === "Shared";
    if (focus === "internal") return !s.customer_id && ownerOf(s) !== "Shared";
    if (focus === "nofiles") return a.files.tone !== "ok";
    if (focus === "nocmd") return a.commands.tone !== "ok";
    if (focus === "splunk") return !!splunkOf(s);
    if (focus === "stopped") return ["stopped", "terminated", "stopping"].includes(s.status?.power ?? "");
    if (focus === "noreach") return s.status?.reach === "unreachable" && liveOf(s).reach.tone === "bad";
    return true;
  });
  const count = (f: (s: ServerRow) => boolean) => rows.filter(f).length;
  const shown = list.slice(0, capAll(limit));
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        {title && <h2 className="mr-2 font-heading text-base font-medium">{title}</h2>}
        <FilterChips
          label="Show servers"
          value={focus}
          onChange={setFocus}
          options={[
            { key: "", label: "All", count: rows.length },
            { key: "stopped", label: "Stopped", count: count((s) => ["stopped", "terminated", "stopping"].includes(s.status?.power ?? "")) },
            { key: "noreach", label: "Unreachable", count: count((s) => liveOf(s).reach.tone === "bad"), tone: "bad" },
            { key: "splunk", label: "With Splunk", count: count((s) => !!splunkOf(s)) },
            { key: "nofiles", label: "Files not readable", count: count((s) => accessOf(s, filesOf(s)).files.tone !== "ok"), tone: "unk" },
            { key: "nocmd", label: "No command route", count: count((s) => accessOf(s, filesOf(s)).commands.tone !== "ok"), tone: "unk" },
            ...(showCustomer ? [{ key: "shared", label: "Shared", count: count((s) => ownerOf(s) === "Shared") }, { key: "internal", label: "Internal", count: count((s) => !s.customer_id && ownerOf(s) !== "Shared") }] : []),
          ]}
        />
        <Input type="search" aria-label="Search servers" placeholder="Search name, address, instance" className="ml-auto h-8 w-60" value={term} onChange={(e) => setTerm(e.target.value)} />
        <div role="group" aria-label="Layout" className="inline-flex h-8 rounded-md border p-0.5">
          <button type="button" aria-pressed={!compact} onClick={() => setCompact(false)} title="Cards" className="ox-seg h-full w-8 justify-center px-0"><LayoutGrid className="size-4" /><span className="sr-only">Cards</span></button>
          <button type="button" aria-pressed={compact} onClick={() => setCompact(true)} title="Compact list" className="ox-seg h-full w-8 justify-center px-0"><Rows3 className="size-4" /><span className="sr-only">Compact list</span></button>
        </div>
      </div>
      {list.length === 0 && <p className="text-sm text-muted-foreground">No server matches.</p>}
      {compact ? (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-4">Server</TableHead>
                {showCustomer && <TableHead>Owner</TableHead>}
                <TableHead>Power</TableHead>
                <TableHead>Connection</TableHead>
                <TableHead>Splunk</TableHead>
                <TableHead>Files</TableHead>
                <TableHead>Commands</TableHead>
                <TableHead className="pr-4">Connected via</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((s) => {
                const a = accessOf(s, filesOf(s));
                const l = liveOf(s);
                return (
                  <TableRow key={s.id}>
                    <TableCell className="max-w-64 pl-4"><Link to={linkFor(s)} state={state} className="block truncate font-mono text-sm text-foreground hover:underline" title={s.name}>{s.name}</Link><span className="text-xs text-muted-foreground">{s.os === "linux" ? "Linux" : "Windows"}{s.environment ? ` · ${s.environment}` : ""}</span></TableCell>
                    {showCustomer && <TableCell className="text-sm">{s.customer_name ?? <span className="text-muted-foreground">{ownerOf(s)}</span>}</TableCell>}
                    <TableCell title={l.power.detail}><StatusBadge tone={l.power.tone} label={l.power.word} /></TableCell>
                    <TableCell title={l.reach.detail}><StatusBadge tone={l.reach.tone} label={l.reach.word} /></TableCell>
                    <TableCell className="max-w-48 truncate text-sm">{splunkOf(s)?.name ?? <span className="text-muted-foreground">—</span>}</TableCell>
                    <TableCell><StatusBadge tone={a.files.tone} label={a.files.word} /></TableCell>
                    <TableCell title={a.commands.detail}><StatusBadge tone={a.commands.tone} label={a.commands.word} /></TableCell>
                    <TableCell className="pr-4 text-sm">{a.via.join(", ") || <span className="text-muted-foreground">nothing set up</span>}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {shown.map((s) => {
            const sp = splunkOf(s);
            const a = accessOf(s, filesOf(s));
            const l = liveOf(s);
            // A thing that isn't set up is one quiet line here; its page says what to do. What is known keeps its evidence.
            const line = (label: string, x: { tone: Tone; word: string; detail: string }, always = false) => (
              <div className="grid grid-cols-[84px_minmax(0,1fr)] items-start gap-2">
                <dt className="pt-0.5 text-xs text-muted-foreground">{label}</dt>
                <dd className="min-w-0">
                  {x.tone === "unk" && !always ? (
                    <span className="text-sm text-muted-foreground" title={x.detail}>{x.word}</span>
                  ) : (
                    <>
                      <span className="flex items-center gap-1.5 text-sm"><StatusIcon tone={x.tone} />{x.word}</span>
                      <span className="line-clamp-2 text-xs text-muted-foreground">{x.detail}</span>
                    </>
                  )}
                </dd>
              </div>
            );
            return (
              <li key={s.id}>
                <Link to={linkFor(s)} state={state} className="group/card flex h-full flex-col gap-3 rounded-xl border bg-card p-4 transition-colors duration-(--dur-1) hover:border-primary/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
                  <div className="flex items-start gap-3">
                    <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-accent text-muted-foreground"><ServerIcon className="size-4" /></span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-mono text-sm font-medium text-foreground" title={s.name}>{s.name}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {showCustomer && <span className={cn(s.customer_id ? "text-foreground" : "")} title={s.customer_id ? "Belongs to this customer" : ownerOf(s) === "Shared" ? "Serves several customers" : "The provider's own infrastructure"}>{ownerOf(s)} · </span>}
                        {s.os === "linux" ? "Linux" : "Windows"}{s.environment ? ` · ${s.environment}` : ""}{s.address ? ` · ${s.address}` : ""}
                      </span>
                    </span>
                  </div>
                  <dl className="flex flex-col gap-2">
                    {line("Power", l.power, true)}
                    {line("Connection", l.reach, true)}
                    {line("Splunk", sp ? { tone: "ok", word: sp.name, detail: s.splunk_host ? `host ${s.splunk_host}` : "Splunk on this server" } : { tone: "unk", word: "None linked", detail: "No Splunk environment on this server" })}
                    {line("Files", a.files)}
                    {line("Commands", a.commands)}
                  </dl>
                  <div className="mt-auto flex items-center justify-between gap-2 border-t pt-2.5 text-xs text-muted-foreground">
                    <span className="truncate">{a.via.length ? `Connected via ${a.via.join(" and ")}` : "No connection set up"}{s.aws_instance_id ? ` · ${s.aws_instance_id}` : ""}</span>
                    <span className="shrink-0 text-primary opacity-0 transition-opacity group-hover/card:opacity-100">Open</span>
                  </div>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      {list.length > limit && <Button size="sm" variant="ghost" className="self-start" onClick={() => setLimit(limit + 48)}>Show {Math.min(48, list.length - limit)} more of {list.length - limit}</Button>}
    </div>
  );
}

// Customers › Servers (with All customers): every registered server, shared ones too, each opening its workspace.
export function ServersPage() {
  const { servers, splunkOf, filesOf, ready } = useServerFacts();
  // The header's customer filters the list: that customer's servers and the shared ones.
  const inScope = useInScope();
  const list = (servers.data ?? []).filter((s) => inScope(s.customer_id));
  const noFiles = list.filter((s) => accessOf(s, filesOf(s)).files.tone !== "ok").length;
  const noCmd = list.filter((s) => accessOf(s, filesOf(s)).commands.tone !== "ok").length;
  const power = (w: string) => list.filter((s) => (s.status?.power ?? "unknown") === w).length;
  const lost = list.filter((s) => liveOf(s).reach.tone === "bad").length;
  return (
    <V3Page>
      <PageHeader
        title={servers.data ? `${list.length} registered server${list.length === 1 ? "" : "s"}` : "Servers"}
        sub="Every machine OpsX knows: who owns it, its Splunk, whether OpsX can read its files and whether it can run approved commands on it. Open one for its workspace."
        actions={<Button asChild size="sm" variant="outline"><Link to="/workflows/servers">Register servers</Link></Button>}
      />
      <ViewTabs />
      <ErrorBlock error={servers.error} what="the server list" />
      {!ready && !servers.error && <LoadingBlock rows={5} />}
      {ready && list.length === 0 && (
        <EmptyNote title="No server registered yet" action={<Button asChild size="sm"><Link to="/workflows/servers">Register servers</Link></Button>}>
          Register a server once (by hand, or from the AWS instances and Splunk hosts OpsX already knows); its Splunk, files and actions then live in its workspace.
        </EmptyNote>
      )}
      {ready && list.length > 0 && (
        <>
          <StatStrip
            items={[
              { label: "Running", value: `${power("running")} of ${list.length}`, note: [power("stopped") && `${power("stopped")} stopped`, power("unknown") && `${power("unknown")} unknown`].filter(Boolean).join(" · ") || "every one of them" },
              { label: "Unreachable", value: lost, tone: lost ? "bad" : "ok", note: "don't answer OpsX; not the same as stopped" },
              { label: "Files not readable", value: noFiles, tone: noFiles ? "unk" : "ok", note: "no reader, or not for your role" },
              { label: "No command route", value: noCmd, tone: noCmd ? "unk" : "ok", note: "a separate set-up from reading files" },
            ]}
          />
          <ServerCards rows={list} splunkOf={splunkOf} filesOf={filesOf} showCustomer from={FROM_SERVER_LIST} />
        </>
      )}
    </V3Page>
  );
}

// Customer › Environment: this customer's servers and the shared ones it relies on. Each opens the server's own
// workspace; "Back to <customer> · Environment" returns here.
export function CustomerServers({ customerId, from }: { customerId: string; from?: CameFrom }) {
  const { servers, splunkOf, filesOf, ready } = useServerFacts();
  const mine = (servers.data ?? []).filter((s) => s.customer_id === customerId);
  // Shared servers only: the provider's internal machines are not something this customer relies on.
  const shared = (servers.data ?? []).filter((s) => !s.customer_id && ownerOf(s) === "Shared");
  const [showShared, setShowShared] = useState(false);
  return (
    <Section title="Servers" description="Each opens its own workspace: what runs on it, files, logs and activity." flush>
      <ErrorBlock error={servers.error} what="the servers" />
      {!ready && !servers.error && <div className="px-5"><LoadingBlock rows={3} /></div>}
      {ready && mine.length === 0 && shared.length === 0 && (
        <p className="px-5 text-sm text-muted-foreground">
          No server registered for this customer yet. Register servers in <Link to="/workflows/servers" className="text-primary hover:underline">Settings › Automation access</Link>.
        </p>
      )}
      {ready && mine.length > 0 && <div className="px-5"><ServerCards rows={mine} splunkOf={splunkOf} filesOf={filesOf} showCustomer={false} from={from} /></div>}
      {/* Shared servers aren't this customer's: one line, opened on request (with 100 customers they'd repeat on every
          customer's page otherwise). */}
      {ready && shared.length > 0 && (
        <div className={cn("px-5", mine.length > 0 && "mt-5")}>
          {showShared ? (
            <ServerCards title="Shared servers (several customers)" rows={shared} splunkOf={splunkOf} filesOf={filesOf} showCustomer={false} from={from} />
          ) : (
            <button type="button" onClick={() => setShowShared(true)} className="flex w-full items-center justify-between gap-3 rounded-lg border border-dashed px-4 py-2.5 text-left text-sm transition-colors hover:bg-accent">
              <span><span className="font-medium">{shared.length} shared server{shared.length === 1 ? "" : "s"}</span> <span className="text-muted-foreground">serve several customers and are not this customer's</span></span>
              <span className="text-primary">Show</span>
            </button>
          )}
        </div>
      )}
    </Section>
  );
}

// Overview, Files, Logs and Activity. What runs on the server (its Splunk) opens that application's own workspace from
// the Overview; nothing of the application is repeated here.
const SERVER_SECTIONS = [
  ["", "Overview"],
  ["files", "Files"],
  ["logs", "Logs"],
  ["activity", "Activity"],
] as const;

// Everything about one server, loaded once.
function useServer(id: string) {
  const server = useLoad(() => api.get<ServerRow>(`/servers/${id}`), [id]);
  const cfg = useLoad(() => api.get<{ targets: CfgTarget[] }>("/splunk/config/targets").catch(() => ({ targets: [] as CfgTarget[] })), []);
  const files = useLoad(() => api.get<{ targets: FileTarget[] }>("/server-files/targets").catch(() => ({ targets: [] as FileTarget[] })), []);
  const s = server.data?.id === id ? server.data : null;
  const aws = useLoad(
    () => (s?.aws_instance_id ? api.get<AwsRow[]>("/aws/resources").catch(() => [] as AwsRow[]) : Promise.resolve([] as AwsRow[])),
    [s?.aws_instance_id],
  );
  const ready = !!s && !!cfg.data && !!files.data;
  return {
    s,
    error: server.error,
    ready,
    splunk: s ? (cfg.data?.targets.find((t) => t.serverId === s.id) ?? null) : null,
    fileT: s ? (files.data?.targets.find((t) => t.id === s.id) ?? null) : null,
    ec2: s ? ((aws.data ?? []).find((r) => r.type === "ec2_instance" && r.resource_id === s.aws_instance_id) ?? null) : null,
  };
}

// /servers/:id/<section>. A customer's server lives inside that customer's workspace
// (/customers/:cid/environment/server/:id?tab=), whichever page links to it; this address forwards there with its view,
// file and "Back to". Shared, internal and unassigned servers have this page.
export function ServerWorkspacePage() {
  const { id = "", section = "" } = useParams();
  const location = useLocation();
  const owner = useLoad(() => api.get<ServerRow>(`/servers/${id}`), [id]);
  if (owner.error) return <V3Page><ErrorBlock error={owner.error} what="this server" /></V3Page>;
  if (!owner.data) return <V3Page><LoadingBlock rows={6} /></V3Page>;
  if (owner.data.customer_id) {
    const p = new URLSearchParams(location.search);
    if (section) p.set("tab", section);
    return <Navigate to={`/customers/${owner.data.customer_id}/environment/server/${id}${p.size ? `?${p}` : ""}`} state={location.state} replace />;
  }
  return <ServerWorkspace id={id} view={section} hrefFor={(k) => `/servers/${id}${k ? `/${k}` : ""}`} />;
}

const WidePage = ({ children }: { children: ReactNode }) => <V3Page className="max-w-[1800px]">{children}</V3Page>;

/** One server: its one implementation, standalone or inside its customer's workspace (`inCustomer`). */
export function ServerWorkspace({ id, view, hrefFor, inCustomer }: { id: string; view: string; hrefFor: (k: string) => string; inCustomer?: { id: string; name: string } }) {
  const [params] = useSearchParams();
  const v = useServer(id);
  useCrumb(
    !v.s ? null : inCustomer ? [{ label: inCustomer.name, to: `/customers/${inCustomer.id}` }, { label: "Environment", to: `/customers/${inCustomer.id}/environment` }, { label: v.s.name }] : v.s.name,
  );
  useReportFacts(v.s ? { title: view ? `${v.s.name}: ${(SERVER_SECTIONS.find(([k]) => k === view)?.[1] ?? "").toLowerCase()}` : v.s.name, kind: "Server report", resource: v.s.name, summary: null, customerId: v.s.customer_id, customer: v.s.customer_id ? v.s.customer_name : null } : null);
  const Wrap = inCustomer ? InCustomerFrame : WidePage;
  if (v.error)
    return (
      <Wrap>
        <ErrorBlock error={v.error} what="this server" />
      </Wrap>
    );
  if (!v.ready || !v.s)
    return (
      <Wrap>
        <LoadingBlock rows={6} />
      </Wrap>
    );
  // Never under a customer that doesn't own it: an edited or stale address goes to this server's own home.
  if (inCustomer && v.s.customer_id !== inCustomer.id) return <Navigate to={`/servers/${id}`} replace />;
  const here = SERVER_SECTIONS.find(([k]) => k === view)?.[0];
  if (here === undefined) return <Navigate to={hrefFor("")} replace />;
  const s = v.s;
  // An old link to the Splunk configuration pills of this server: that configuration lives in the Splunk workspace now.
  const oldSplunk = params.get("splunkconfig");
  if (oldSplunk && v.splunk) {
    const p = new URLSearchParams(params);
    p.delete("splunkconfig");
    p.set("tab", "config");
    if (oldSplunk === "effective") p.set("mode", "effective");
    return <Navigate to={`/splunk/${v.splunk.id}?${p}`} replace />;
  }
  return (
    <Wrap>
      <PageHeader
        identity={
          <span className="inline-flex flex-wrap items-center gap-x-1.5">
            <span>Server</span>
            <span aria-hidden>·</span>
            {s.customer_id ? <Link to={`/customers/${s.customer_id}/environment`} className="hover:text-foreground hover:underline">{s.customer_name}</Link> : <span>{ownerOf(s)}</span>}
          </span>
        }
        title={<span className="font-mono">{s.name}</span>}
        tone={s.capability.available ? undefined : "unk"}
        sub={`${s.environment ? `${s.environment} · ` : ""}${s.os === "linux" ? "Linux" : "Windows"}${s.address ? ` · ${s.address}` : ""}`}
      />
      <LinkTabs label="Server views" variant={inCustomer ? "pills" : "tabs"} tabs={SERVER_SECTIONS.map(([k, label]) => ({ label, to: k === "activity" ? withParam(hrefFor(k), "q", s.name) : hrefFor(k), active: here === k }))} />
      {here === "" && <ServerOverview s={s} splunk={v.splunk} fileT={v.fileT} ec2={v.ec2} />}
      {here === "files" && <ServerFiles id={id} fileT={v.fileT} splunk={v.splunk} />}
      {here === "logs" && <ServerLogs fileT={v.fileT} splunk={v.splunk} filesHref={hrefFor("files")} />}
      {here === "activity" && (
        // Every recorded action and change that names this server, from the activity log (the same API and access).
        <InWorkspace.Provider value={true}>
          <p className="text-sm text-muted-foreground">Events whose resources mention <span className="font-mono">{s.name}</span>. Change the search to widen it.</p>
          <ActivityPage />
        </InWorkspace.Provider>
      )}
    </Wrap>
  );
}
function ServerOverview({ s, splunk, fileT, ec2 }: { s: ServerRow; splunk: CfgTarget | null; fileT: FileTarget | null; ec2: AwsRow | null }) {
  const from = { label: s.name, to: `/servers/${s.id}` };
  const live = liveOf(s);
  const a = accessOf(s, fileT);
  const health = useLoad(() => (splunk ? api.get<{ environments: Array<{ id: string; reachable: boolean; health: string | null; lastRead: string | null; healthNote?: string | null }> }>("/console/overview").catch(() => null) : Promise.resolve(null)), [splunk?.id]);
  const env = splunk ? (health.data?.environments.find((e) => e.id === splunk.id) ?? null) : null;
  const facts: Array<[string, ReactNode]> = [
    ["Owner", s.customer_id ? <Link to={`/customers/${s.customer_id}/environment`} className="text-primary hover:underline">{s.customer_name}</Link> : ownerOf(s) === "Shared" ? "Shared (several customers)" : ownerOf(s)],
    ["Environment", s.environment || "—"],
    ["Address", <span className="font-mono">{s.address ?? "—"}</span>],
    ["EC2 instance", ec2 ? <Link to={`/aws/resource/${ec2.id}`} state={{ from }} className="font-mono text-primary hover:underline">{s.aws_instance_id}</Link> : <span className="font-mono">{s.aws_instance_id ?? "—"}</span>],
    ["File reader", fileT?.configured ? (fileT.canView ? "Set up" : "Set up, not for your role") : "Not set up"],
    ["Tags", Object.entries(s.tags).map(([k, v]) => `${k} = ${v}`).join(" · ") || "—"],
  ];
  return (
    <div className="grid gap-[22px] xl:grid-cols-12">
      {/* Status first: five separate answers, each with its evidence. One of them never stands in for another. */}
      <Section className="xl:col-span-12" title="Status now" description={s.status?.last_ok_at ? `OpsX last reached it ${agoText(s.status.last_ok_at)}. Checked every 5 minutes.` : "OpsX hasn't reached it yet. Checked every 5 minutes."}>
        <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2 xl:grid-cols-5">
          {([
            ["Power", live.power],
            ["Connection", live.reach],
            ["Applications", !splunk ? { tone: "unk", word: "None linked", detail: "No Splunk environment on this server" } : !env ? { tone: "unk", word: "Unknown", detail: health.data || health.error ? "Its Splunk wasn't read yet" : "Reading…" } : { tone: env.reachable ? toneOf(env.health) : "unk", word: env.reachable ? `Splunk ${env.health ?? "unknown"}` : "Splunk unknown", detail: `${splunk.name}${env.lastRead ? `, read ${agoText(env.lastRead)}` : ""}` }],
            ["Files", a.files],
            ["Commands", a.commands],
          ] as Array<[string, Answer]>).map(([k, x]) => (
            <div key={k} className="min-w-0 space-y-1">
              <dt className="text-xs text-muted-foreground">{k}</dt>
              <dd className="space-y-1"><StatusBadge tone={x.tone} label={x.word} /><span className="block text-xs text-muted-foreground">{x.detail}</span></dd>
            </div>
          ))}
        </dl>
      </Section>
      {/* what runs on this server, each opening its own workspace. */}
      <Section className="xl:col-span-12" title="Applications on this server" description="Each application has its own workspace; this server's page keeps the machine: files, logs, activity and access." flush>
        <ul className="divide-y border-t">
          {splunk ? (
            <li>
              <Link to={`/splunk/${splunk.id}`} state={{ from }} className="flex flex-wrap items-center gap-3 px-5 py-3 text-sm transition-colors hover:bg-accent">
                <span className="font-medium">Splunk</span>
                <span className="text-muted-foreground">{splunk.name}{s.splunk_host ? ` · host ${s.splunk_host}` : ""}</span>
                <span className="ml-auto text-primary">Open Splunk: health, performance, diagnostics, configuration, control</span>
              </Link>
            </li>
          ) : (
            <li className="px-5 py-3 text-sm text-muted-foreground">No Splunk linked to this server. If it runs Splunk, the configuration reader links the two once installed.</li>
          )}
          <li>
            <Link to={`/recovery/${s.id}`} className="flex flex-wrap items-center gap-3 px-5 py-3 text-sm transition-colors hover:bg-accent">
              <span className="font-medium">Everything else the recovery agent found</span>
              <span className="text-muted-foreground">applications, databases and folders, and whether each is backed up</span>
              <span className="ml-auto text-primary">Open in Recovery</span>
            </Link>
          </li>
        </ul>
      </Section>
      <Section className="xl:col-span-7" title="This server" description="What OpsX has registered for it, and what it is linked to.">
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
          {facts.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-muted-foreground">{k}</dt>
              <dd className="min-w-0 break-words">{v}</dd>
            </div>
          ))}
        </dl>
      </Section>
      <Section className="xl:col-span-5" title="How OpsX reaches it" description="Reading files and running commands are separate set-ups. Reaching a server allows nothing by itself: each action has its own rule and approvals.">
        <div className="space-y-3 text-sm">
          <p>{a.via.length ? `Connected via ${a.via.join(" and ")}.` : "No way in is set up yet."}</p>
          {s.routes.length > 0 && (
            <ul className="divide-y rounded-lg border bg-card">
              {s.routes.map((r) => (
                <li key={r.bindingId} className="flex items-start gap-2 px-3 py-2">
                  <StatusBadge tone={r.usable ? "ok" : "unk"} label={r.usable ? "Works" : "Can't"} />
                  <span className="text-muted-foreground">{r.why}</span>
                </li>
              ))}
            </ul>
          )}
          <Link to="/workflows/servers" className="text-primary hover:underline">Change how it is reached</Link>
        </div>
      </Section>
      <SetupSteps s={s} splunk={splunk} fileT={fileT} ec2={ec2} />
    </div>
  );
}

// S6: guided server onboarding. Each step is checked from what OpsX already records (no call to the server); every
// "Set up" opens the page that owns that set-up, with its own rules and audit. Anything in AWS or IAM is a step the
// owner does in AWS: OpsX never changes IAM.
function SetupSteps({ s, splunk, fileT, ec2 }: { s: ServerRow; splunk: CfgTarget | null; fileT: FileTarget | null; ec2: AwsRow | null }) {
  const control = useLoad(
    () =>
      splunk && !splunk.cloud
        ? api.get<{ configured: boolean; unreadable?: boolean }>(`/splunk/control/${splunk.id}`).catch(() => ({ configured: false, unreadable: true }))
        : Promise.resolve({ configured: false, unreadable: true }),
    [splunk?.id],
  );
  const ctl = control.data && !control.data.unreadable ? control.data : null;
  type Step = { title: string; state: "done" | "todo" | "optional" | "unknown"; note: string; to?: string; owner?: boolean };
  const steps: Step[] = [
    { title: "Registered in OpsX", state: "done", note: `${s.customer_name ?? "Shared"} · ${s.environment || "no environment set"}` },
    { title: "OpsX can reach it", state: s.status?.reach === "reachable" || s.status?.last_ok_at ? "done" : "todo", note: s.status ? liveOf(s).reach.detail : "Not checked yet", to: "/connections" },
    { title: "Diagnostic commands", state: s.capability.available ? "done" : "optional", note: s.capability.available ? `${s.capability.why} Each command also needs an approved rule.` : s.routes.length ? s.capability.why : "Read-only commands from a fixed list on the server. Click Add connection, run the command again and say yes to diagnostic commands: OpsX sets up and checks the rest.", to: s.routes.length ? "/workflows/servers" : "/connections" },
    s.aws_instance_id
      ? { title: "Matched to its EC2 instance", state: ec2 ? "done" : "todo", note: ec2 ? s.aws_instance_id : "The instance isn't in OpsX's AWS inventory: connect its AWS account (the read-only role is created in AWS by the owner).", to: "/aws/accounts", owner: !ec2 }
      : { title: "Matched to an EC2 instance", state: "optional", note: "Only for servers on AWS: set the instance id where the server is registered.", to: "/workflows/servers" },
    { title: "Server file reader", state: fileT?.configured ? "done" : "todo", note: fileT?.configured ? (fileT.canView ? "Installed; your role can read it." : "Installed; your role can't read it.") : "Install the reader on the server, then allow paths and roles.", to: "/servers/files/access" },
    splunk
      ? { title: "Splunk configuration reader", state: splunk.configured ? "done" : "todo", note: `${splunk.name}${splunk.configured ? "" : ": the reader isn't set up yet"}`, to: "/splunk/config/access" }
      : { title: "Splunk on this server", state: "optional", note: "No Splunk is linked. If this server runs Splunk, install the configuration reader: it links the two.", to: "/splunk/config/access" },
  ];
  if (splunk && !splunk.cloud)
    steps.push({
      title: "Splunk control",
      state: ctl ? (ctl.configured ? "done" : "todo") : "unknown",
      note: ctl ? (ctl.configured ? "Start, stop and restart go through the operations engine and its approvals." : "Connect this Splunk to the server's control channel (admin).") : control.loading ? "Reading…" : "Couldn't read whether control is set up.",
      to: `/splunk/${splunk.id}?tab=control`,
    });
  const TONE = { done: "ok", todo: "warn", optional: "unk", unknown: "unk" } as const;
  const WORD = { done: "Done", todo: "To do", optional: "Optional", unknown: "Unknown" } as const;
  const left = steps.filter((x) => x.state === "todo").length;
  return (
    <Section className="xl:col-span-12" title="Set-up" description={left ? `${left} step${left === 1 ? "" : "s"} left. Each one opens the page that owns it.` : "Every required step is done."} flush>
      <ol className="divide-y border-t">
        {steps.map((x, i) => (
          <li key={x.title} className="flex items-start gap-3 px-5 py-2.5 text-sm">
            <span className="w-5 pt-0.5 text-right font-mono text-xs text-muted-foreground tabular-nums">{i + 1}</span>
            <StatusBadge tone={TONE[x.state]} label={WORD[x.state]} />
            <span className="min-w-0 flex-1">
              <span className="block font-medium">{x.title}{x.owner && <span className="ml-2 text-xs font-normal text-muted-foreground">owner step in AWS</span>}</span>
              <span className="block text-xs break-words text-muted-foreground">{x.note}</span>
            </span>
            {x.to && x.state !== "done" && <Link to={x.to} className="shrink-0 text-sm text-primary hover:underline">Set up</Link>}
          </li>
        ))}
      </ol>
    </Section>
  );
}

// Add a query parameter to a link that may or may not already have a query string.
const withParam = (url: string, key: string, value: string) => `${url}${url.includes("?") ? "&" : "?"}${key}=${encodeURIComponent(value)}`;

// Where Splunk is installed on this server (from the Splunk configuration reader), as a path relative to "/", the way
// the server file tree names paths: "opt/splunk". Null when unknown.
function useSplunkHome(splunk: CfgTarget | null): string | null {
  const s = useLoad(
    () => (splunk?.canView ? api.get<{ info?: { home?: string } | null }>(`/splunk/config/${splunk.id}`).catch(() => null) : Promise.resolve(null)),
    [splunk?.id, splunk?.canView],
  );
  const home = s.data?.info?.home;
  return home ? home.replace(/^\/+/, "").replace(/\/+$/, "") : null;
}

// The server's file tree (file reader, reads as the unprivileged opsx-fsread). Splunk's configuration view of
// the same files (effective settings, setting meanings, related logs) belongs to the Splunk workspace; a Splunk .conf
// opened here links there with the same file, instead of a second set of views inside the server.
function ServerFiles({ id, fileT, splunk }: { id: string; fileT: FileTarget | null; splunk: CfgTarget | null }) {
  const home = useSplunkHome(splunk);
  const [open, setOpen] = useState<string | null>(null);
  const splunkConfig = splunk?.canView ? `/splunk/${splunk.id}?tab=config` : null;
  if (!fileT?.canView)
    return (
      <EmptyNote
        title={fileT?.configured ? "This server's files aren't open to your role" : "The file reader isn't set up on this server"}
        action={
          <div className="flex flex-wrap gap-2">
            <Button asChild size="sm" variant="outline"><Link to="/servers/files/access">File reader access</Link></Button>
            {splunkConfig && <Button asChild size="sm" variant="outline"><Link to={splunkConfig}>Splunk configuration</Link></Button>}
          </div>
        }
      >
        {fileT?.configured ? "An admin allows roles in Settings › Server file access." : "An admin installs the read-only file reader on the server (one paste) and connects it."}
        {splunkConfig ? " This server's Splunk configuration is readable in the Splunk workspace." : ""}
      </EmptyNote>
    );
  const inSplunk = splunkConfig && home && open && open.startsWith(`${home}/`) && open.endsWith(".conf") ? open.slice(home.length + 1) : null;
  return (
    <div className="space-y-3">
      {splunk && home && (
        <p className="text-xs text-muted-foreground">
          Splunk is installed at <code className="font-mono">/{home}</code>
          {splunkConfig && <> · <Link to={splunkConfig} className="text-primary hover:underline">its configuration in the Splunk workspace</Link></>}
        </p>
      )}
      {inSplunk && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-card px-3 py-2 text-sm">
          <span className="text-muted-foreground">This is a Splunk configuration file.</span>
          <Link to={withParam(splunkConfig!, "path", inSplunk)} className="text-primary hover:underline">
            Open it in the Splunk workspace: effective settings, what each setting means, related logs
          </Link>
        </div>
      )}
      <FileExplorer key={`f-${id}`} base={`/server-files/${id}`} mode="server" onActive={setOpen} />
    </div>
  );
}

// Logs: the server's own logs and, where Splunk is installed, Splunk's, each opened in the Files view from its end.
const SYSTEM_LOGS = [
  ["var/log/syslog", "System log (Debian, Ubuntu)"],
  ["var/log/messages", "System log (Red Hat, Amazon Linux)"],
  ["var/log/kern.log", "Kernel"],
  ["var/log/amazon/ssm/amazon-ssm-agent.log", "AWS SSM agent"],
  ["var/log/cloud-init-output.log", "Cloud-init (first boot)"],
] as const;
const SPLUNK_LOGS = [
  ["var/log/splunk/splunkd.log", "splunkd: the Splunk server's own log"],
  ["var/log/splunk/metrics.log", "Throughput and queues"],
  ["var/log/splunk/scheduler.log", "Scheduled searches"],
  ["var/log/splunk/license_usage.log", "Licence usage"],
  ["var/log/splunk/splunkd_stderr.log", "splunkd start-up errors"],
] as const;
function ServerLogs({ fileT, splunk, filesHref }: { fileT: FileTarget | null; splunk: CfgTarget | null; filesHref: string }) {
  const home = useSplunkHome(splunk);
  if (!fileT?.canView)
    return (
      <EmptyNote title="The server's logs need the file reader" action={<Button asChild size="sm" variant="outline"><Link to="/servers/files/access">File reader set-up</Link></Button>}>
        {fileT?.configured ? "The file reader is set up here, but not for your role." : "The file reader isn't set up on this server yet. It reads logs as an unprivileged user; files that user may not read say so."}
      </EmptyNote>
    );
  const line = (path: string, label: string) => (
    <li key={path} className="flex flex-wrap items-baseline justify-between gap-2 py-2">
      <Link to={withParam(filesHref, "path", path)} className="font-mono text-sm text-primary hover:underline">
        /{path}
      </Link>
      <span className="text-xs text-muted-foreground">{label}</span>
    </li>
  );
  return (
    <div className="grid gap-[22px] xl:grid-cols-2">
      <Section title="System" description="The operating system's logs. One that doesn't exist on this system, or that the reader may not open, says so when opened.">
        <ul className="divide-y">{SYSTEM_LOGS.map(([p, l]) => line(p, l))}</ul>
      </Section>
      <Section title="Splunk" description={home ? `Splunk's logs under /${home}/var/log/splunk.` : "Where Splunk is installed isn't known: the Splunk configuration reader reports it once connected."}>
        {home ? <ul className="divide-y">{SPLUNK_LOGS.map(([p, l]) => line(`${home}/${p}`, l))}</ul> : <p className="text-sm text-muted-foreground">No Splunk known on this server.</p>}
      </Section>
    </div>
  );
}