import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { FileCog, FolderTree, Layers, Server } from "lucide-react";
import { api } from "../../api";
import { useAuth } from "../../auth";
import { useLoad } from "../../ui";
import { Button } from "@/components/ui/button";
import { ErrorBlock, LoadingBlock, Section } from "../page";
import { agoText, StatusBadge } from "../status";
import { RelatedLogs } from "./SplunkConfigExtras";
import { configHints, hintLink } from "../config-hints";

// Links from other pages into the read-only explorers (Phase 4, ADR-0014 §1/§6, ADR-0015). They appear only when the
// explorer is set up for that Splunk or server and your role may view it; otherwise they say so, never a dead link.

interface SplunkTarget { id: string; name: string; configured: boolean; canView: boolean; serverId: string | null; instanceId: string | null }
interface FileTarget { id: string; name: string; instanceId: string | null; configured: boolean; canView: boolean }

function useTargets() {
  const role = useAuth().me?.user.role ?? "viewer";
  const engineer = role !== "viewer"; // viewers never see configuration or server files
  const splunk = useLoad(() => (engineer ? api.get<{ targets: SplunkTarget[] }>("/splunk/config/targets") : Promise.resolve({ targets: [] })), [engineer]);
  const files = useLoad(() => (engineer ? api.get<{ targets: FileTarget[] }>("/server-files/targets") : Promise.resolve({ targets: [] })), [engineer]);
  return { splunk: splunk.data?.targets ?? [], files: files.data?.targets ?? [], engineer };
}

/**
 * "Configuration" and "Server files" buttons for one Splunk (by connection id) or one EC2 instance (by instance id).
 * Renders nothing when neither explorer is set up there for your role.
 */
// `customerId`: inside a customer's workspace the buttons open the server's Files there (IA restructure: stay in the
// customer); otherwise the shared explorer pages.
export function ExplorerButtons({ splunkId, instanceId, legacy = false, customerId }: { splunkId?: string; instanceId?: string; legacy?: boolean; customerId?: string | null }) {
  const t = useTargets();
  const sp = t.splunk.find((x) => (splunkId ? x.id === splunkId : !!instanceId && x.instanceId === instanceId) && x.canView);
  const serverId = sp?.serverId ?? null;
  const fs = t.files.find((x) => (serverId ? x.id === serverId : !!instanceId && x.instanceId === instanceId) && x.canView);
  if (!sp && !fs) return null;
  const inCustomer = (server: string, mode?: string) => `/customers/${customerId}/environment?server=${server}&tab=files${mode ? `&mode=${mode}` : ""}`;
  const links = [
    sp && { to: customerId && sp.serverId ? inCustomer(sp.serverId, "splunk") : `/splunk/config?splunk=${sp.id}`, label: "Splunk configuration", icon: <FileCog aria-hidden /> },
    fs && { to: customerId ? inCustomer(fs.id) : `/servers/files?server=${fs.id}`, label: "Server files", icon: <FolderTree aria-hidden /> },
  ].filter(Boolean) as Array<{ to: string; label: string; icon: ReactNode }>;
  if (legacy)
    return (
      <>
        {links.map((l) => (
          <Link key={l.to} className="btn btn-sm" to={l.to}>
            {l.label}
          </Link>
        ))}
      </>
    );
  return (
    <>
      {links.map((l) => (
        <Button key={l.to} variant="outline" size="sm" asChild>
          <Link to={l.to}>{l.icon} {l.label}</Link>
        </Button>
      ))}
    </>
  );
}

/** Investigation › Investigate: which configuration can explain a problem of this kind, opened on that Splunk. */
export function ConfigToCheck({ splunkId, kind, subject, situationId }: { splunkId: string | null; kind: string | null | undefined; subject: string | null | undefined; situationId?: string }) {
  const t = useTargets();
  if (!t.engineer) return null;
  return (
    <Section
      title="Configuration to check"
      description="Places in this Splunk's configuration that can explain a problem of this kind. A lead to read, not a finding: no file is assumed to be the cause."
    >
      <ConfigHintList t={t} splunkId={splunkId} kind={kind} subject={subject} situationId={situationId} />
    </Section>
  );
}

/** The configuration places that can explain a problem of this kind, opened on that Splunk (or why they can't be). */
function ConfigHintList({ t, splunkId, kind, subject, situationId }: { t: ReturnType<typeof useTargets>; splunkId: string | null; kind: string | null | undefined; subject: string | null | undefined; situationId?: string }) {
  const sp = splunkId ? t.splunk.find((x) => x.id === splunkId) : undefined;
  const hints = configHints(kind, subject);
  return (
    <>
      {!splunkId ? (
        <p className="text-sm text-muted-foreground">This problem isn't tied to one Splunk, so there's no configuration to open.</p>
      ) : !sp?.configured ? (
        <p className="text-sm text-muted-foreground">
          The Configuration Explorer isn't connected for this Splunk. <Link className="text-primary hover:underline" to="/splunk/config/access">Set it up</Link> to open these from here.
        </p>
      ) : !sp.canView ? (
        <p className="text-sm text-muted-foreground">Your role can't view this Splunk's configuration (Configuration › Access).</p>
      ) : (
        <ul className="flex flex-col divide-y text-sm">
          {hints.map((h) => (
            <li key={h.label} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 py-2">
              <Link className="inline-flex items-center gap-1.5 font-medium hover:text-primary" to={hintLink(sp.id, h, situationId)}>
                {h.effective ? <Layers className="size-3.5 text-muted-foreground" aria-hidden /> : <FileCog className="size-3.5 text-muted-foreground" aria-hidden />}
                {h.label}
              </Link>
              <span className="text-xs text-muted-foreground">{h.effective ? `effective ${h.effective.conf}.conf${h.effective.stanza ? ` [${h.effective.stanza}]` : ""}` : h.file}</span>
              <span className="w-full text-xs text-muted-foreground">{h.why}</span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

// ---- Related panel (IA restructure S4, IA_RESTRUCTURE.md §6) -------------------------------------------------------

type ServerRef = { id: string; name: string; customer_id: string | null; customer_name: string | null };
interface Related {
  kind: string | null;
  subject: string | null;
  splunk: { id: string; name: string | null } | null;
  splunkServer: ServerRef | null;
  hostServer: ServerRef | null;
  control: { state: string | null; pid: string | null; since: string | null; readAt: string | null; environment: string; enabled: boolean } | null;
  changes: Array<{ id: string; number: number; action: string; status: string; resource_name: string | null; requested_at: string; finished_at: string | null; requester: string }>;
}
const STATE_TONE: Record<string, "ok" | "bad" | "warn" | "unk"> = { running: "ok", stopped: "bad", starting: "warn" };
const OP_TONE: Record<string, "ok" | "bad" | "warn" | "unk"> = { succeeded: "ok", failed: "bad", pending_approval: "warn", unknown: "unk" };

function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-1.5">
      <h3 className="text-[11px] font-semibold tracking-[0.05em] text-muted-foreground uppercase">{title}</h3>
      {children}
    </section>
  );
}

/**
 * On an investigation: where it runs, how the Splunk service was last seen, the configuration and logs that may explain
 * a problem of this kind, and recent operations on that Splunk. All leads ("may explain"), never a cause. Viewers see
 * the servers, service and changes; configuration and logs need a role that may view them (Configuration › Access).
 */
export function RelatedPanel({ situationId }: { situationId: string }) {
  const r = useLoad(() => api.get<Related>(`/situations/${situationId}/related`), [situationId]);
  const t = useTargets();
  const d = r.data;
  const sp = d?.splunk ? t.splunk.find((x) => x.id === d.splunk!.id) : undefined;
  const logConf = d ? (configHints(d.kind, d.subject).find((h) => h.effective)?.effective?.conf ?? null) : null;
  const servers = d ? ([d.splunkServer && { s: d.splunkServer, role: "Splunk runs on" }, d.hostServer && d.hostServer.id !== d.splunkServer?.id && { s: d.hostServer, role: "Sending host" }].filter(Boolean) as Array<{ s: ServerRef; role: string }>) : [];
  const activityServer = d?.splunkServer ?? d?.hostServer ?? null;
  return (
    <Section title="Related" description="Leads that may explain this problem: where it runs, how the service was last seen, the configuration and logs to read, and recent changes. None of them is assumed to be the cause.">
      <ErrorBlock error={r.error} what="what is related" />
      {!d && !r.error && <LoadingBlock rows={3} />}
      {d && (
        <div className="flex flex-col gap-4 text-sm">
          <Part title="Servers">
            {servers.length === 0 ? (
              <p className="text-muted-foreground">
                {d.splunk ? "No registered server is linked to this Splunk yet (Splunk Control or the configuration reader names it)." : "This problem isn't tied to one Splunk or server."}
              </p>
            ) : (
              <ul className="flex flex-col gap-1">
                {servers.map(({ s, role }) => (
                  <li key={role} className="flex flex-wrap items-baseline gap-x-2">
                    <span className="text-muted-foreground">{role}</span>
                    <Link to={`/servers/${s.id}`} className="inline-flex items-center gap-1 font-medium hover:text-primary">
                      <Server className="size-3.5 text-muted-foreground" aria-hidden /> {s.name}
                    </Link>
                    <span className="text-xs text-muted-foreground">{s.customer_name ?? "Shared"}</span>
                  </li>
                ))}
              </ul>
            )}
          </Part>
          {d.splunk && (
            <Part title={`Splunk service · ${d.splunk.name ?? "Splunk"}`}>
              {d.control ? (
                <p className="flex flex-wrap items-center gap-2">
                  <StatusBadge tone={STATE_TONE[d.control.state ?? ""] ?? "unk"} label={d.control.state ?? "unknown"} />
                  {d.control.pid && <span className="text-xs text-muted-foreground">pid {d.control.pid}</span>}
                  {d.control.since && <span className="text-xs text-muted-foreground">up since {new Date(d.control.since).toLocaleString()}</span>}
                  <span className="text-xs text-muted-foreground">as Splunk Control last read it {agoText(d.control.readAt) ?? "(never read)"}</span>
                  <Link to={`/infrastructure/${d.splunk.id}?tab=control&situation=${situationId}`} className="text-xs text-primary hover:underline">Splunk control</Link>
                </p>
              ) : (
                <p className="text-muted-foreground">Splunk Control isn't set up for this Splunk, so its service state isn't watched.</p>
              )}
            </Part>
          )}
          {t.engineer && (
            <Part title="Configuration that may explain it">
              <ConfigHintList t={t} splunkId={d.splunk?.id ?? null} kind={d.kind} subject={d.subject} situationId={situationId} />
            </Part>
          )}
          {t.engineer && sp?.configured && sp.canView && (
            <div className="-mx-5">
              <RelatedLogs base={`/splunk/config/${sp.id}`} conf={logConf} fileName={logConf ? `${logConf}.conf` : "splunkd.log"} evidenceUrl={`/splunk/config/${sp.id}/evidence`} situation={situationId} />
            </div>
          )}
          {d.splunk && (
            <Part title="Recent operations on this Splunk (14 days)">
              {d.changes.length === 0 ? (
                <p className="text-muted-foreground">None recorded.</p>
              ) : (
                <ul className="flex flex-col divide-y">
                  {d.changes.map((c) => (
                    <li key={c.id} className="flex flex-wrap items-center gap-2 py-1.5">
                      <StatusBadge tone={OP_TONE[c.status] ?? "unk"} label={c.status.replace(/_/g, " ")} />
                      <span className="font-medium">#{c.number} {c.action}</span>
                      <span className="text-xs text-muted-foreground">{c.requester} · {agoText(c.requested_at)}</span>
                    </li>
                  ))}
                </ul>
              )}
              <p className="flex flex-wrap gap-3 text-xs">
                <Link to="/aws/operations" className="text-primary hover:underline">All operations</Link>
                {activityServer && (
                  <Link to={`/servers/${activityServer.id}/activity?q=${encodeURIComponent(activityServer.name)}`} className="text-primary hover:underline">
                    Everything recorded on {activityServer.name}
                  </Link>
                )}
              </p>
            </Part>
          )}
        </div>
      )}
    </Section>
  );
}

export interface Evidence {
  id: string; kind: "file" | "effective" | "log"; source: "splunk_config" | "server_files"; target_id: string; target_name: string; path: string | null;
  conf: string | null; stanza: string | null; app: string | null; lines: string | null; file_mtime: string | null; file_sha256: string | null;
  content: string; content_sha256: string; hidden: number; note: string; captured_at: string; captured_by: string;
  /** IA restructure S4: the server and customer the evidence belongs to (older records may have none). */
  server_id?: string | null; server_name?: string | null; customer_id?: string | null; customer_name?: string | null;
}

/** Investigation › Evidence: what a file or an effective view said when someone saved it (read on the server by OpsX). */
export function SavedEvidence({ items }: { items: Evidence[] }) {
  const [open, setOpen] = useState<string | null>(null);
  if (!items.length) return null;
  const where = (e: Evidence) =>
    e.kind === "effective"
      ? `effective ${e.conf}.conf${e.stanza ? ` [${e.stanza}]` : ""}${e.app ? ` (app ${e.app})` : ""}`
      : e.kind === "log"
        ? `log ${e.path}${e.lines ? ` (${e.lines})` : ""}`
        : `${e.path}${e.lines ? `, lines ${e.lines}` : ""}`;
  const link = (e: Evidence) =>
    e.source === "server_files"
      ? `/servers/files?server=${e.target_id}&path=${encodeURIComponent((e.path ?? "").replace(/^\//, ""))}`
      : e.kind === "effective"
        ? `/splunk/config/effective?splunk=${e.target_id}&conf=${e.conf}${e.stanza ? `&stanza=${encodeURIComponent(e.stanza)}` : ""}${e.app ? `&app=${e.app}` : ""}`
        : `/splunk/config?splunk=${e.target_id}&path=${encodeURIComponent(e.path ?? "")}`;
  return (
    <Section title="Saved from configuration, files and logs" description="Excerpts OpsX read on the server when someone saved them, with the file's state at that moment. They show what the file or log said, not that it caused the problem.">
      <ul className="flex flex-col divide-y text-sm">
        {items.map((e) => (
          <li key={e.id} className="flex flex-col gap-1 py-2">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
              <button type="button" aria-expanded={open === e.id} onClick={() => setOpen(open === e.id ? null : e.id)} className="font-medium hover:text-primary">
                {e.target_name}: {where(e)}
              </button>
              <span className="text-xs text-muted-foreground">
                saved by {e.captured_by} {new Date(e.captured_at).toLocaleString()}
                {e.file_mtime ? ` · file changed ${new Date(e.file_mtime).toLocaleString()}` : ""}
                {e.file_sha256 ? ` · sha256 ${e.file_sha256.slice(0, 12)}` : ""}
                {e.hidden ? ` · ${e.hidden} secret value${e.hidden === 1 ? "" : "s"} hidden` : ""}
                {e.server_name ? ` · server ${e.server_name}` : ""}
                {e.customer_name ? ` · ${e.customer_name}` : ""}
              </span>
              <Link className="text-xs text-primary hover:underline" to={link(e)}>open now</Link>
            </div>
            {e.note && <p className="text-xs">{e.note}</p>}
            {open === e.id && <pre className="max-h-80 overflow-auto rounded-md border bg-card p-2 font-mono text-[11.5px] leading-[1.5] whitespace-pre">{e.content}</pre>}
          </li>
        ))}
      </ul>
    </Section>
  );
}
