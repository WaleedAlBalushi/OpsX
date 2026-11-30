import { useState } from "react";
import { Link, Navigate, useLocation, useSearchParams } from "react-router-dom";
import { api } from "../../api";
import { useAuth } from "../../auth";
import { useLoad } from "../../ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { EmptyNote, ErrorBlock, LoadingBlock, PageHeader, Section, V3Page, ViewTabs } from "../page";
import { agoText, StatusBadge } from "../status";
import { CopyButton, CustomerPicker, FileExplorer, fieldCls } from "./SplunkConfig";

// Platforms › Server files (ADR-0015). One question per view:
// Explorer: "What is on this server's disk: files, contents, owners and permissions?" · Access: "Which servers have
// the file reader, through what, and who may look?" Read-only. Every server, not just Splunk. The reader runs on the
// server as the unprivileged user opsx-fsread and hides secret values before anything leaves the server.

interface Target {
  id: string; name: string; os: string; address: string | null; instanceId: string | null; customer: string | null; configured: boolean;
  connection: string | null; enabled: boolean; viewRoles: string[]; host: string | null; osName: string | null; canView: boolean;
}
interface Summary {
  configured: boolean; canView?: boolean; server: { id: string; name: string; os: string; address?: string | null; instanceId?: string | null };
  connection?: { id: string; name: string; kind: string; document: string | null }; viewRoles?: string[]; enabled?: boolean;
  info?: { user?: string; groups?: string[]; roots?: string[]; deny?: string[]; os?: string | null; host?: string } | null; infoAt?: string | null;
}
interface ConnOpt { id: string; name: string; kind: string; username?: string | null; settings?: Record<string, string> | null }

export function ServerFilesPage() {
  const { pathname } = useLocation();
  const view = pathname.replace(/\/$/, "").split("/")[3] ?? "explorer";
  const t = useLoad(() => api.get<{ targets: Target[] }>("/server-files/targets"), []);
  const [params, setParams] = useSearchParams();
  const admin = useAuth().me?.user.role === "admin";
  const viewable = (t.data?.targets ?? []).filter((x) => x.canView);
  const picked = viewable.find((x) => x.id === params.get("server")) ?? viewable[0] ?? null;
  // A link to a customer's server files opens them inside the customer's workspace, with the same file and
  // investigation (IA restructure: stay in the customer). A shared server, and the Access view, keep this page.
  const servers = useLoad(() => api.get<Array<{ id: string; customer_id: string | null }>>("/servers").catch(() => []), []);
  const askedId = params.get("server");
  const owner = askedId ? (servers.data?.find((s) => s.id === askedId)?.customer_id ?? null) : null;
  if (owner && askedId && view !== "access") {
    const p = new URLSearchParams(params);
    p.delete("customer");
    p.set("tab", "files");
    p.delete("mode");
    return <Navigate to={`/customers/${owner}/environment?${p}`} replace />;
  }
  return (
    <V3Page className="max-w-[1800px]">
      <PageHeader
        title={view === "access" ? "Who may browse which server" : "Server files"}
        sub="Read-only file browsing on any registered Linux server, through a separate reader that runs as an unprivileged user. Keys, credentials and secret values never leave the server."
      />
      <ViewTabs />
      <ErrorBlock error={t.error} what="the server list" />
      {!t.data && !t.error && <LoadingBlock rows={6} />}
      {t.data && t.data.targets.length === 0 && (
        <EmptyNote title="No registered servers" action={<Button asChild variant="outline"><Link to="/workflows/servers">Servers & access</Link></Button>}>
          Register a server in Automation › Access › Servers & access first.
        </EmptyNote>
      )}
      {t.data && t.data.targets.length > 0 && view === "access" && <AccessView targets={t.data.targets} reload={t.reload} />}
      {t.data && t.data.targets.length > 0 && view !== "access" && !picked && (
        <EmptyNote title="No server you may browse yet" action={<Button asChild variant="outline"><Link to="/servers/files/access">{admin ? "Set up access" : "See who may browse"}</Link></Button>}>
          {t.data.targets.some((x) => x.configured)
            ? "File access is set up, but not for your role. An admin allows roles per server in Server files › Access."
            : "No server has the file reader yet. An admin installs it on a server (one paste) and connects it in Server files › Access."}
        </EmptyNote>
      )}
      {picked && view !== "access" && (
        <>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
            <CustomerPicker items={viewable} pickedId={picked.id} what="Server" onPick={(id) => setParams((p) => { p.set("server", id); p.delete("path"); return p; }, { replace: true })} />
            <span className="text-muted-foreground">{picked.customer ?? "Shared"}</span>
            {picked.osName && <span className="text-muted-foreground">{picked.osName}</span>}
            <span className="font-mono text-xs text-muted-foreground">{picked.instanceId ?? picked.address}</span>
          </div>
          <FileExplorer key={picked.id} base={`/server-files/${picked.id}`} mode="server" />
        </>
      )}
    </V3Page>
  );
}

// ---- Access ----------------------------------------------------------------------------------------------------------

function AccessView({ targets, reload }: { targets: Target[]; reload: () => void }) {
  const admin = useAuth().me?.user.role === "admin";
  const linux = targets.filter((x) => x.os === "linux");
  return (
    <div className="flex flex-col gap-4">
      <Section
        title="Who may browse which server"
        description="Nothing is visible until an admin connects a server's file reader and picks the roles that may browse it. Viewers never browse servers. Every file opened and search is in the audit log."
      >
        {linux.length === 0 && <p className="text-sm text-muted-foreground">No Linux servers registered. The file reader works on Linux only.</p>}
        <div className="grid gap-3 lg:grid-cols-2">
          {linux.map((x) => <AccessCard key={x.id} x={x} admin={admin} onDone={reload} />)}
        </div>
      </Section>
      {admin && <InstallBlock />}
    </div>
  );
}

function AccessCard({ x, admin, onDone }: { x: Target; admin: boolean; onDone: () => void }) {
  const s = useLoad(() => (x.configured && admin ? api.get<Summary>(`/server-files/${x.id}`) : Promise.resolve(null)), [x.id, x.configured, admin]);
  const [edit, setEdit] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const run = async (f: () => Promise<unknown>) => {
    setBusy(true);
    setErr(null);
    try {
      await f();
      onDone();
      s.reload();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };
  const info = s.data?.info;
  return (
    <div className="flex flex-col gap-2 rounded-xl border bg-card p-3 text-sm">
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium">{x.name}</span>
        <span className="text-xs text-muted-foreground">{x.customer ?? "Shared"} · <span className="font-mono">{x.instanceId ?? x.address ?? "no address"}</span></span>
      </div>
      {!x.configured ? (
        <p className="text-muted-foreground">Not connected. {admin ? "Install the reader on the server (below), then connect it here." : "An admin connects it."}</p>
      ) : (
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
          <dt className="text-muted-foreground">State</dt><dd>{x.enabled ? <StatusBadge tone="ok" label="On" /> : <StatusBadge tone="unk" label="Switched off" />}</dd>
          {s.data?.connection && (<><dt className="text-muted-foreground">Through</dt><dd>{s.data.connection.name} ({s.data.connection.kind === "ssh" ? "SSH" : `SSM ${s.data.connection.document ?? ""}`})</dd></>)}
          <dt className="text-muted-foreground">May browse</dt><dd>{x.viewRoles.length ? x.viewRoles.map((r) => r.replace("_", " ")).join(", ") : "nobody yet"}</dd>
          {info && (
            <>
              <dt className="text-muted-foreground">Reads as</dt><dd>{info.user}{info.groups?.length ? ` (groups ${info.groups.join(", ")})` : ""}</dd>
              <dt className="text-muted-foreground">Scope</dt><dd className="font-mono">{info.roots?.join(", ")}{info.deny?.length ? ` · excluding ${info.deny.join(", ")}` : ""}</dd>
              <dt className="text-muted-foreground">Checked</dt><dd>{agoText(s.data?.infoAt) ?? "—"}</dd>
            </>
          )}
        </dl>
      )}
      {admin && (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={() => setEdit((v) => !v)}>{x.configured ? "Change" : "Connect"}</Button>
          {x.configured && (
            <>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(() => api.post(`/server-files/${x.id}/check`))}>{busy ? "Checking…" : "Check reader"}</Button>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(() => api.del(`/server-files/${x.id}/access`))}>Remove</Button>
            </>
          )}
        </div>
      )}
      {edit && admin && <AccessForm x={x} initial={s.data} onDone={() => { setEdit(false); onDone(); s.reload(); }} />}
      <ErrorBlock error={err} what="the file access" />
    </div>
  );
}

function AccessForm({ x, initial, onDone }: { x: Target; initial: Summary | null; onDone: () => void }) {
  const conns = useLoad(() => api.get<ConnOpt[]>("/connections"));
  const [connectionId, setConnectionId] = useState(initial?.connection?.id ?? "");
  const [roles, setRoles] = useState<string[]>(initial?.viewRoles ?? x.viewRoles);
  const [enabled, setEnabled] = useState(initial?.enabled ?? true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  // Only the dedicated file reader: the SSM document OpsX-FileRead, or the SSH user opsx-fsread.
  const readers = (conns.data ?? []).filter((k) => (k.kind === "aws_ssm" && k.settings?.document === "OpsX-FileRead") || (k.kind === "ssh" && k.username === "opsx-fsread"));
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      await api.put(`/server-files/${x.id}/access`, { connectionId, viewRoles: roles, enabled });
      onDone();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-2 border-t pt-2">
      <ErrorBlock error={conns.error} what="connections" />
      <label className="flex flex-wrap items-center gap-2">
        <span className="w-28 text-muted-foreground">Reader channel</span>
        <select className={cn(fieldCls, "min-w-56")} value={connectionId} onChange={(e) => setConnectionId(e.target.value)}>
          <option value="">Pick the file reader connection…</option>
          {readers.map((k) => <option key={k.id} value={k.id}>{k.name} ({k.kind === "ssh" ? "SSH opsx-fsread" : "SSM OpsX-FileRead"})</option>)}
        </select>
      </label>
      {conns.data && readers.length === 0 && (
        <p className="text-xs text-status-warn">No file reader connection yet. Add one in Settings › Connections: AWS SSM with document <code>OpsX-FileRead</code>, or SSH for user <code>opsx-fsread</code>.</p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <span className="w-28 text-muted-foreground">May browse</span>
        {(["engineer", "soc_lead", "admin"] as const).map((r) => (
          <label key={r} className="flex items-center gap-1">
            <input type="checkbox" checked={roles.includes(r)} onChange={(e) => setRoles(e.target.checked ? [...roles, r] : roles.filter((y) => y !== r))} />
            {r.replace("_", " ")}
          </label>
        ))}
      </div>
      <label className="flex items-center gap-2"><input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} /> On (switch off to stop all reads at once)</label>
      <div><Button size="sm" disabled={busy || !connectionId} onClick={save}>{busy ? "Saving…" : "Save"}</Button></div>
      <ErrorBlock error={err} what="the access" />
    </div>
  );
}

function InstallBlock() {
  const [roots, setRoots] = useState("");
  const [deny, setDeny] = useState("");
  const [groups, setGroups] = useState("");
  const [hidden, setHidden] = useState(true);
  const [ssh, setSsh] = useState(false);
  const [key, setKey] = useState("");
  const [cmd, setCmd] = useState<string | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const split = (s: string) => s.split(/[\s,]+/).map((x) => x.trim()).filter(Boolean);
  const show = async () => {
    setErr(null);
    try {
      setCmd((await api.post<{ command: string }>("/server-files/install-command", { roots: split(roots), deny: split(deny), groups: split(groups), hidden, sshKey: ssh ? key.trim() : undefined })).command);
    } catch (e) {
      setErr(e);
    }
  };
  return (
    <Section title="Install the file reader on a server" description="One paste in a terminal on the server (needs sudo, and python3). It creates the unprivileged user opsx-fsread, never gives it root, and checks that it refuses /etc/shadow. Plain text: read it before pasting.">
      <div className="flex flex-col gap-2 text-sm">
        <ol className="list-decimal space-y-1 pl-5 text-muted-foreground">
          <li>Choose the scope (empty = the whole file system; /proc /sys /dev /run are always excluded) and show the command.</li>
          <li>AWS: create the SSM document <code>OpsX-FileRead</code> from <code>deploy/server-files/OpsX-FileRead.ssm.json</code>, allow OpsX's role to send it to the server, and add an SSM connection with that document. SSH: use the key's user <code>opsx-fsread</code>.</li>
          <li>Bind that connection to the server in Automation › Access › Servers & access and run Check access.</li>
          <li>Connect it here, pick who may browse, then Check reader.</li>
        </ol>
        <label className="flex flex-col gap-1">
          <span className="text-xs text-muted-foreground">Only these folders (optional, space-separated; empty = /)</span>
          <Input value={roots} onChange={(e) => setRoots(e.target.value)} placeholder="/etc /opt /var/log /home" className="font-mono text-xs" />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs text-muted-foreground">Also exclude (optional)</span>
          <Input value={deny} onChange={(e) => setDeny(e.target.value)} placeholder="/srv/private" className="font-mono text-xs" />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs text-muted-foreground">Let it read what these groups may (optional; e.g. adm for /var/log, splunk for /opt/splunk). Never root, sudo, wheel, docker, disk or shadow.</span>
          <Input value={groups} onChange={(e) => setGroups(e.target.value)} placeholder="adm" className="font-mono text-xs" />
        </label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={hidden} onChange={(e) => setHidden(e.target.checked)} /> Show hidden (dot) files</label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={ssh} onChange={(e) => setSsh(e.target.checked)} /> Use SSH instead of AWS SSM</label>
        {ssh && <Input value={key} onChange={(e) => setKey(e.target.value)} placeholder="ssh-ed25519 AAAA… (public key for the opsx-fsread user)" className="font-mono text-xs" />}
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
    </Section>
  );
}
