import { useState, type ReactNode } from "react";
import { Link, Navigate, useParams, useSearchParams } from "react-router-dom";
import { api } from "../../api";
import { useLoad } from "../../ui";
import { useInScope } from "../../scope";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useCrumb } from "../crumbs";
import { EmptyNote, ErrorBlock, InWorkspace, LinkTabs, LoadingBlock, PageHeader, Section, V3Page, ViewTabs } from "../page";
import { ActivityPage } from "./Operations";
import { StatusBadge } from "../status";
import { EffectiveView, FileExplorer, type Target as ConfigTarget } from "./SplunkConfig";

// Server workspace (IA restructure S1, docs/rebuild/IA_RESTRUCTURE.md §3): one place per machine. A server is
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
}
interface FileTarget {
  id: string;
  name: string;
  configured: boolean;
  canView: boolean;
  customer: string | null;
  osName: string | null;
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

function ServerTable({ rows, splunkOf, filesOf, showCustomer, linkFor = (s) => `/servers/${s.id}` }: { rows: ServerRow[]; splunkOf: (s: ServerRow) => CfgTarget | null; filesOf: (s: ServerRow) => FileTarget | null; showCustomer: boolean; linkFor?: (s: ServerRow) => string }) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className="pl-5">Server</TableHead>
          {showCustomer && <TableHead>Customer</TableHead>}
          <TableHead>Splunk</TableHead>
          <TableHead>Files</TableHead>
          <TableHead className="pr-5">Reachable by OpsX</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((s) => {
          const sp = splunkOf(s);
          const f = filesOf(s);
          return (
            <TableRow key={s.id}>
              <TableCell className="pl-5">
                <Link to={linkFor(s)} className="font-mono text-sm text-primary hover:underline">
                  {s.name}
                </Link>
                <div className="text-xs text-muted-foreground">
                  {/* The environment label (production, lab) is optional; unset it is left out, not "no environment". */}
                  {s.environment ? `${s.environment} · ` : ""}{s.os === "linux" ? "Linux" : "Windows"}
                  {s.aws_instance_id ? ` · ${s.aws_instance_id}` : ""}
                </div>
              </TableCell>
              {showCustomer && <TableCell className="text-sm">{s.customer_name ?? <span className="text-muted-foreground">Shared</span>}</TableCell>}
              <TableCell className="text-sm">{sp ? sp.name : <span className="text-muted-foreground">—</span>}</TableCell>
              <TableCell className="text-sm">{f?.configured ? (f.canView ? "Readable" : "Set up, not for your role") : <span className="text-muted-foreground">Not set up</span>}</TableCell>
              <TableCell className="max-w-72 pr-5 whitespace-normal">
                <StatusBadge tone={s.capability.available ? "ok" : "unk"} label={s.capability.available ? "Yes" : "No"} />
                <div className="mt-1 text-xs text-muted-foreground">{s.capability.why}</div>
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}

// Customers › Servers (with All customers): every registered server, shared ones too, each opening its workspace.
export function ServersPage() {
  const { servers, splunkOf, filesOf, ready } = useServerFacts();
  // The header's customer filters the list: that customer's servers and the shared ones.
  const inScope = useInScope();
  const list = (servers.data ?? []).filter((s) => inScope(s.customer_id));
  return (
    <V3Page>
      <PageHeader
        title={servers.data ? `${list.length} registered server${list.length === 1 ? "" : "s"}` : "Servers"}
        sub="Every machine OpsX knows, with its customer (or shared), its Splunk and its file reader. Open one for its workspace: health, Splunk control, files and configuration."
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
        <Section title="Servers" description="Shared servers serve several customers and are never counted as one customer's." flush>
          <ServerTable rows={list} splunkOf={splunkOf} filesOf={filesOf} showCustomer />
        </Section>
      )}
    </V3Page>
  );
}

// Customer › Environment: this customer's servers and the shared ones it relies on.
export function CustomerServers({ customerId }: { customerId: string }) {
  const { servers, splunkOf, filesOf, ready } = useServerFacts();
  const mine = (servers.data ?? []).filter((s) => s.customer_id === customerId);
  const shared = (servers.data ?? []).filter((s) => !s.customer_id);
  return (
    <Section title="Servers" description="Open a server for its health, Splunk control, files and configuration." flush>
      <ErrorBlock error={servers.error} what="the servers" />
      {!ready && !servers.error && <div className="px-5"><LoadingBlock rows={3} /></div>}
      {ready && mine.length === 0 && shared.length === 0 && (
        <p className="px-5 text-sm text-muted-foreground">
          No server registered for this customer yet. Register servers in <Link to="/workflows/servers" className="text-primary hover:underline">Automation › Access › Servers</Link>.
        </p>
      )}
      {ready && mine.length > 0 && <ServerTable rows={mine} splunkOf={splunkOf} filesOf={filesOf} showCustomer={false} linkFor={(s) => `/customers/${customerId}/environment?server=${s.id}`} />}
      {ready && shared.length > 0 && (
        <div className="mt-4 space-y-2">
          <p className="px-5 text-xs font-medium tracking-wide text-muted-foreground uppercase">Shared servers (not this customer's alone)</p>
          <ServerTable rows={shared} splunkOf={splunkOf} filesOf={filesOf} showCustomer={false} linkFor={(s) => `/customers/${customerId}/environment?server=${s.id}`} />
        </div>
      )}
    </Section>
  );
}

// Overview, Files, Logs and Activity. Splunk control is not repeated here: it lives with the Splunk environment the
// server hosts (one home), and the Overview links to it.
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

// /servers/:id/<section>: a shared server's own page. A customer's server opens inside that customer's workspace
// (Environment), wherever the link came from.
export function ServerWorkspacePage() {
  const { id = "", section = "" } = useParams();
  const [params] = useSearchParams();
  const v = useServer(id);
  useCrumb(v.s && !v.s.customer_id ? v.s.name : null);
  if (v.error)
    return (
      <V3Page>
        <ErrorBlock error={v.error} what="this server" />
      </V3Page>
    );
  if (!v.ready || !v.s)
    return (
      <V3Page>
        <LoadingBlock rows={6} />
      </V3Page>
    );
  if (v.s.customer_id) {
    const p = new URLSearchParams(params);
    p.set("server", id);
    if (section) p.set("tab", section);
    return <Navigate to={`/customers/${v.s.customer_id}/environment?${p}`} replace />;
  }
  const here = SERVER_SECTIONS.find(([k]) => k === section)?.[0];
  if (here === undefined) return <Navigate to={`/servers/${id}`} replace />;
  return (
    <V3Page className="max-w-[1800px]">
      <PageHeader
        title={v.s.name}
        tone={v.s.capability.available ? undefined : "unk"}
        sub={`Shared (several customers) · ${v.s.environment ? `${v.s.environment} · ` : ""}${v.s.os === "linux" ? "Linux" : "Windows"}${v.s.address ? ` · ${v.s.address}` : ""}`}
      />
      <ServerBody v={v} id={id} here={here} hrefFor={(k, m) => `/servers/${id}${k ? `/${k}` : ""}${m ? `?mode=${m}` : ""}`} mode={params.get("mode")} pills={false} />
    </V3Page>
  );
}

// The same server inside a customer's Environment section (?server=<id>&tab=files).
export function EmbeddedServer({ id, tab, mode, hrefFor }: { id: string; tab: string; mode: string | null; hrefFor: (k: string, mode?: string) => string }) {
  const v = useServer(id);
  if (v.error) return <ErrorBlock error={v.error} what="this server" />;
  if (!v.ready || !v.s) return <LoadingBlock rows={5} />;
  const here = SERVER_SECTIONS.find(([k]) => k === tab)?.[0] ?? "";
  return (
    <div className="flex flex-col gap-4">
      <div className="min-w-0">
        <h2 className="flex flex-wrap items-center gap-2 font-heading text-lg font-medium">
          <span className="font-mono">{v.s.name}</span>
          <StatusBadge tone={v.s.capability.available ? "ok" : "unk"} label={v.s.capability.available ? "Reachable by OpsX" : "Not reachable by OpsX"} />
        </h2>
        <p className="text-sm text-muted-foreground">
          Server · {v.s.environment ? `${v.s.environment} · ` : ""}{v.s.os === "linux" ? "Linux" : "Windows"}
          {v.s.address ? ` · ${v.s.address}` : ""}
        </p>
      </div>
      <ServerBody v={v} id={id} here={here} hrefFor={hrefFor} mode={mode} pills />
    </div>
  );
}

function ServerBody({ v, id, here, hrefFor, mode, pills }: { v: ReturnType<typeof useServer>; id: string; here: string; hrefFor: (k: string, mode?: string) => string; mode: string | null; pills: boolean }) {
  const fileMode = mode ?? (v.fileT?.canView ? "" : v.splunk?.canView ? "splunk" : "");
  return (
    <>
      <LinkTabs
        label="Server views"
        variant={pills ? "pills" : "tabs"}
        tabs={SERVER_SECTIONS.map(([k, label]) => ({ label, to: k === "activity" ? withParam(hrefFor(k), "q", v.s!.name) : hrefFor(k), active: here === k }))}
      />
      {here === "" && <ServerOverview s={v.s!} splunk={v.splunk} fileT={v.fileT} ec2={v.ec2} />}
      {here === "files" && <ServerFiles id={id} fileT={v.fileT} splunk={v.splunk} mode={fileMode} hrefFor={(m) => hrefFor("files", m)} />}
      {here === "logs" && <ServerLogs fileT={v.fileT} splunk={v.splunk} hrefFor={(m) => hrefFor("files", m)} />}
      {here === "activity" && (
        // Every recorded action and change that names this server, from the activity log (the same API and access).
        <InWorkspace.Provider value={true}>
          <p className="text-sm text-muted-foreground">Events whose resources mention <span className="font-mono">{v.s!.name}</span>. Change the search to widen it.</p>
          <ActivityPage />
        </InWorkspace.Provider>
      )}
    </>
  );
}
function ServerOverview({ s, splunk, fileT, ec2 }: { s: ServerRow; splunk: CfgTarget | null; fileT: FileTarget | null; ec2: AwsRow | null }) {
  const facts: Array<[string, ReactNode]> = [
    ["Customer", s.customer_name ?? "Shared (several customers)"],
    ["Environment", s.environment || "—"],
    ["Address", <span className="font-mono">{s.address ?? "—"}</span>],
    ["EC2 instance", ec2 ? <Link to={`/aws/resource/${ec2.id}`} className="font-mono text-primary hover:underline">{s.aws_instance_id}</Link> : <span className="font-mono">{s.aws_instance_id ?? "—"}</span>],
    ["Splunk host name", <span className="font-mono">{s.splunk_host ?? "—"}</span>],
    ["Splunk", splunk ? <Link to={`/infrastructure/${splunk.id}`} className="text-primary hover:underline">{splunk.name}</Link> : "—"],
    ["File reader", fileT?.configured ? (fileT.canView ? "Set up" : "Set up, not for your role") : "Not set up"],
    ["Tags", Object.entries(s.tags).map(([k, v]) => `${k} = ${v}`).join(" · ") || "—"],
  ];
  return (
    <div className="grid gap-[22px] xl:grid-cols-12">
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
      <Section className="xl:col-span-5" title="How OpsX reaches it" description="Reaching a server allows nothing by itself: each action has its own rule and approvals.">
        <div className="space-y-3 text-sm">
          <p className="flex flex-wrap items-center gap-2">
            <StatusBadge tone={s.capability.available ? "ok" : "unk"} label={s.capability.available ? "Reachable" : "Not reachable"} />
            <span className="text-muted-foreground">{s.capability.why}</span>
          </p>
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
    { title: "OpsX can reach it", state: s.capability.available ? "done" : "todo", note: s.capability.why, to: "/workflows/servers" },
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
      to: `/infrastructure/${splunk.id}?tab=control`,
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

// One File Explorer for the server (IA restructure S2). The server's file tree is the main view (file reader, reads as
// the unprivileged opsx-fsread). Where Splunk is installed, its configuration files also open with Splunk's own
// features (effective settings from btool, what each setting means from the .spec files, related splunkd.log lines)
// through the Splunk configuration reader, and the same file links back to the tree. The two readers stay separate on
// the server (different users and scopes); only the screen joins them, by path.
function ServerFiles({ id, fileT, splunk, mode, hrefFor }: { id: string; fileT: FileTarget | null; splunk: CfgTarget | null; mode: string; hrefFor: (mode: string) => string }) {
  const home = useSplunkHome(splunk);
  const [open, setOpen] = useState<string | null>(null);
  const tabs = [
    ...(fileT?.canView ? [["", "Files"]] : []),
    ...(splunk?.canView ? [["splunk", "Splunk configuration"], ["effective", "Effective settings"]] : []),
  ] as Array<[string, string]>;
  if (!tabs.length)
    return (
      <EmptyNote title="No file access for your role on this server" action={<Button asChild size="sm" variant="outline"><Link to="/servers/files/access">File reader set-up</Link></Button>}>
        {fileT?.configured || splunk?.configured
          ? "A reader is set up here, but not for your role. An admin allows roles in the reader's Access view."
          : "Neither the file reader nor the Splunk configuration reader is set up on this server yet. An admin installs one (one paste on the server) and connects it."}
      </EmptyNote>
    );
  const active = tabs.some(([k]) => k === mode) ? mode : tabs[0]![0];
  // The open file, seen from the other view: a Splunk .conf in the tree ↔ the same file in Splunk's view.
  const inSplunk = active === "" && home && open && open.startsWith(`${home}/`) && open.endsWith(".conf") && splunk?.canView ? open.slice(home.length + 1) : null;
  const inTree = active === "splunk" && home && open && fileT?.canView ? `${home}/${open}` : null;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {tabs.length > 1 && <LinkTabs label="Files views" variant="pills" tabs={tabs.map(([k, label]) => ({ label, to: hrefFor(k), active: active === k }))} />}
        {splunk && home && <span className="text-xs text-muted-foreground">Splunk is installed at <code className="font-mono">/{home}</code></span>}
      </div>
      {inSplunk && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-card px-3 py-2 text-sm">
          <span className="text-muted-foreground">This is a Splunk configuration file.</span>
          <Link to={withParam(hrefFor("splunk"), "path", inSplunk)} className="text-primary hover:underline">
            Open it with Splunk's features: effective settings, what each setting means, related logs
          </Link>
        </div>
      )}
      {inTree && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-card px-3 py-2 text-sm">
          <Link to={withParam(hrefFor(""), "path", inTree)} className="text-primary hover:underline">
            Show this file in the server's file tree (owner, permissions, neighbours)
          </Link>
        </div>
      )}
      {active === "" && fileT && <FileExplorer key={`f-${id}`} base={`/server-files/${id}`} mode="server" onActive={setOpen} />}
      {active === "splunk" && splunk && <FileExplorer key={`s-${splunk.id}`} base={`/splunk/config/${splunk.id}`} mode="splunk" splunkId={splunk.id} onActive={setOpen} />}
      {active === "effective" && splunk && <EffectiveView key={`e-${splunk.id}`} splunk={splunk} />}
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
function ServerLogs({ fileT, splunk, hrefFor }: { fileT: FileTarget | null; splunk: CfgTarget | null; hrefFor: (mode: string) => string }) {
  const home = useSplunkHome(splunk);
  if (!fileT?.canView)
    return (
      <EmptyNote title="The server's logs need the file reader" action={<Button asChild size="sm" variant="outline"><Link to="/servers/files/access">File reader set-up</Link></Button>}>
        {fileT?.configured ? "The file reader is set up here, but not for your role." : "The file reader isn't set up on this server yet. It reads logs as an unprivileged user; files that user may not read say so."}
      </EmptyNote>
    );
  const line = (path: string, label: string) => (
    <li key={path} className="flex flex-wrap items-baseline justify-between gap-2 py-2">
      <Link to={withParam(hrefFor(""), "path", path)} className="font-mono text-sm text-primary hover:underline">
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