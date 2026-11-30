import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { FileCog, FolderTree, Layers } from "lucide-react";
import { api } from "../../api";
import { useAuth } from "../../auth";
import { useLoad } from "../../ui";
import { Button } from "@/components/ui/button";
import { Section } from "../page";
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
  const sp = splunkId ? t.splunk.find((x) => x.id === splunkId) : undefined;
  const hints = configHints(kind, subject);
  return (
    <Section
      title="Configuration to check"
      description="Places in this Splunk's configuration that can explain a problem of this kind. A lead to read, not a finding: no file is assumed to be the cause."
    >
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
    </Section>
  );
}

export interface Evidence {
  id: string; kind: "file" | "effective"; source: "splunk_config" | "server_files"; target_id: string; target_name: string; path: string | null;
  conf: string | null; stanza: string | null; app: string | null; lines: string | null; file_mtime: string | null; file_sha256: string | null;
  content: string; content_sha256: string; hidden: number; note: string; captured_at: string; captured_by: string;
}

/** Investigation › Evidence: what a file or an effective view said when someone saved it (read on the server by OpsX). */
export function SavedEvidence({ items }: { items: Evidence[] }) {
  const [open, setOpen] = useState<string | null>(null);
  if (!items.length) return null;
  const where = (e: Evidence) =>
    e.kind === "effective"
      ? `effective ${e.conf}.conf${e.stanza ? ` [${e.stanza}]` : ""}${e.app ? ` (app ${e.app})` : ""}`
      : `${e.path}${e.lines ? `, lines ${e.lines}` : ""}`;
  const link = (e: Evidence) =>
    e.source === "server_files"
      ? `/servers/files?server=${e.target_id}&path=${encodeURIComponent((e.path ?? "").replace(/^\//, ""))}`
      : e.kind === "effective"
        ? `/splunk/config/effective?splunk=${e.target_id}&conf=${e.conf}${e.stanza ? `&stanza=${encodeURIComponent(e.stanza)}` : ""}${e.app ? `&app=${e.app}` : ""}`
        : `/splunk/config?splunk=${e.target_id}&path=${encodeURIComponent(e.path ?? "")}`;
  return (
    <Section title="Saved from configuration and files" description="Excerpts OpsX read on the server when someone saved them, with the file's state at that moment. They show what the file said, not that it caused the problem.">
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
