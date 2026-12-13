// Cloud › Accounts › Enable management: from read-only to approved changes. One command for AWS CloudShell makes the roles;
// this page then looks for them by itself until they answer. Nothing is pasted back and reading never stops.
import { useEffect, useState } from "react";
import { Check, Copy, Loader2 } from "lucide-react";
import { api } from "../../api";
import { useAuth } from "../../auth";
import { useLoad } from "../../ui";
import { Button } from "@/components/ui/button";
import { ErrorBlock, LoadingBlock } from "../page";
import { agoText, StatusBadge, StatusIcon } from "../status";

interface Doctor {
  status: "ok" | "partial" | "fail";
  checks: Array<{ name: string; state: "ok" | "warn" | "fail"; detail: string }>;
}
interface Manage {
  account: string | null;
  regions: string[];
  tiers: Array<{ tier: string; enabled: boolean; doctor: Doctor | null; doctor_at: string | null }>;
  blocked: string | null;
  command: string | null;
  other_account: { account: string; role: string; resource: string } | null;
  actions: Array<{ id: string; title: string; tier: string }>;
}
const TIER: Record<string, string> = { routine: "Start, stop, reboot, tags and snapshots", modify: "Changes to existing resources", build: "New infrastructure" };

export function EnableManagement({ id, onDone }: { id: string; onDone: () => void }) {
  const admin = useAuth().me?.user.role === "admin";
  const [modify, setModify] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const d = useLoad(() => (admin ? api.get<Manage>(`/aws/operations/manage/${id}${modify ? "?modify=1" : ""}`) : Promise.resolve(null)), [id, modify, admin]);
  const want = modify ? "modify" : "routine";
  const look = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = await api.post<{ ready: string[]; detail: string }>(`/aws/operations/manage/${id}/check`);
      const ok = r.ready.includes(want);
      setSaid({ ok, text: r.detail });
      if (ok) {
        setWaiting(false);
        d.reload();
        onDone();
      }
    } catch (e) {
      setErr(e);
      setWaiting(false);
    } finally {
      setBusy(false);
    }
  };
  // After the copy, the administrator is in CloudShell: look every 10 seconds, for as long as this stays open.
  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(() => void look(), 10_000);
    return () => clearInterval(t);
  }, [waiting, want]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!admin) return <p className="text-sm text-muted-foreground">Only an admin enables management of an AWS account.</p>;
  if (d.error) return <ErrorBlock error={d.error} what="this account's management" />;
  if (!d.data) return <LoadingBlock rows={4} />;
  const m = d.data;
  const on = m.tiers.filter((t) => t.enabled);
  const has = (t: string) => m.tiers.some((x) => x.tier === t);
  const copy = async () => {
    await navigator.clipboard.writeText(m.command!);
    setCopied(true);
    setWaiting(true);
    setTimeout(() => setCopied(false), 4_000);
  };
  return (
    <div className="space-y-5 text-sm">
      {m.tiers.length > 0 && (
        <ul className="divide-y rounded-lg border">
          {m.tiers.map((t) => (
            <li key={t.tier} className="space-y-1.5 px-3 py-2.5">
              <p className="flex flex-wrap items-center gap-2">
                <StatusBadge tone={!t.enabled ? "unk" : t.doctor?.status === "ok" ? "ok" : t.doctor?.status === "fail" ? "bad" : "warn"} label={!t.enabled ? "Switched off" : t.doctor?.status === "ok" ? "Works" : t.doctor?.status === "fail" ? "Failing" : t.doctor ? "Partly checked" : "Not checked"} />
                <span className="font-medium">{TIER[t.tier] ?? t.tier}</span>
                {t.doctor_at && <span className="text-xs text-muted-foreground">checked {agoText(t.doctor_at)}</span>}
              </p>
              {t.doctor?.checks.filter((c) => c.state !== "ok").map((c) => (
                <p key={c.name} className="flex items-start gap-2 text-xs text-muted-foreground"><StatusIcon tone={c.state === "fail" ? "bad" : "warn"} className="mt-0.5" /> {c.name}: {c.detail}</p>
              ))}
            </li>
          ))}
        </ul>
      )}
      {m.blocked ? (
        <p className="flex items-start gap-2"><StatusIcon tone="warn" className="mt-0.5" /> {m.blocked}</p>
      ) : (
        <>
          <div className="space-y-2">
            <p>
              {on.length ? "Management works already. Run this again to update the roles or to add the larger one." : <>OpsX only reads account <span className="font-mono">{m.account}</span>. This gives it a second, separate role for changes; reading goes on as it is.</>}{" "}
              Every change still needs another person's approval.
            </p>
            <p className="text-muted-foreground">Only in {m.regions.join(", ")}, and only OpsX's own role can use it. OpsX never deletes or terminates an instance.</p>
            {has("modify") ? null : (
              <label className="flex items-start gap-2">
                <input type="checkbox" className="mt-1" checked={modify} onChange={(e) => { setModify(e.target.checked); setSaid(null); }} />
                <span>Also allow {m.actions.filter((a) => a.tier === "modify").map((a) => a.title.toLowerCase()).slice(0, 4).join(", ") || "resizing, volumes and security-group rules"}<span className="block text-xs text-muted-foreground">A second role of its own. You can add it later.</span></span>
              </label>
            )}
          </div>
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-3">
              <Button type="button" onClick={() => void copy()}>{copied ? <Check aria-hidden /> : <Copy aria-hidden />} {copied ? "Copied" : "Copy the command"}</Button>
              <span className="text-muted-foreground">Paste it in AWS CloudShell, signed in as an administrator of {m.account}. It says what it creates and asks first.</span>
            </div>
            <div role="status" aria-live="polite" className="space-y-1">
              {waiting && <p className="flex items-center gap-2 text-muted-foreground"><Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden /> Waiting for the role. OpsX looks every 10 seconds.</p>}
              {said && (said.ok || !waiting) && <p className="flex items-start gap-2"><StatusIcon tone={said.ok ? "ok" : "warn"} className="mt-0.5" /> {said.text}</p>}
            </div>
            {!waiting && <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void look()}>{busy ? "Checking…" : on.length ? "Check again" : "I ran it already: check now"}</Button>}
            <ErrorBlock error={err} what="the management role" />
          </div>
          {m.other_account && (
            <p className="flex items-start gap-2 rounded-lg border border-status-warn/40 bg-status-warn/8 px-3 py-2">
              <StatusIcon tone="warn" className="mt-0.5" />
              <span>OpsX runs in another account ({m.other_account.account}). There, its role <span className="font-mono">{m.other_account.role}</span> must be allowed <span className="font-mono">sts:AssumeRole</span> on <span className="font-mono [overflow-wrap:anywhere]">{m.other_account.resource}</span>.</span>
            </p>
          )}
          <details className="text-[13px]">
            <summary className="cursor-pointer text-muted-foreground hover:text-foreground">See the command</summary>
            <pre className="mt-2 max-h-56 overflow-auto rounded-md border bg-card p-3 font-mono text-xs whitespace-pre-wrap [overflow-wrap:anywhere]">{m.command}</pre>
          </details>
        </>
      )}
    </div>
  );
}
