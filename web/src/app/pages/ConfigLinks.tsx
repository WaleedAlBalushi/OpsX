import type { ReactNode } from "react";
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
export function ExplorerButtons({ splunkId, instanceId, legacy = false }: { splunkId?: string; instanceId?: string; legacy?: boolean }) {
  const t = useTargets();
  const sp = t.splunk.find((x) => (splunkId ? x.id === splunkId : !!instanceId && x.instanceId === instanceId) && x.canView);
  const serverId = sp?.serverId ?? null;
  const fs = t.files.find((x) => (serverId ? x.id === serverId : !!instanceId && x.instanceId === instanceId) && x.canView);
  if (!sp && !fs) return null;
  const links = [
    sp && { to: `/splunk/config?splunk=${sp.id}`, label: "Splunk configuration", icon: <FileCog aria-hidden /> },
    fs && { to: `/servers/files?server=${fs.id}`, label: "Server files", icon: <FolderTree aria-hidden /> },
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
export function ConfigToCheck({ splunkId, kind, subject }: { splunkId: string | null; kind: string | null | undefined; subject: string | null | undefined }) {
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
              <Link className="inline-flex items-center gap-1.5 font-medium hover:text-primary" to={hintLink(sp.id, h)}>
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
