import { useEffect, useState, type ReactNode } from "react";
import { api, when } from "../../api";
import { useAuth } from "../../auth";
import { useLoad } from "../../ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { generateAgeKey, type AgeKey } from "@/lib/agekey";
import { EmptyNote, ErrorBlock, LoadingBlock } from "../page";
import { agoText, StatusBadge, StatusIcon, type Tone } from "../status";
import { Disclose, Panel } from "../aws/kit";
import { CopyButton, fieldCls } from "./SplunkConfig";

// Application backups to S3 with Restic (ADR-0016 amendment 4). Owner API: /api/recovery/*. One card per application:
// Back up now · Schedule · Export · History. Data goes from the server straight to S3; OpsX plans, approves, verifies
// (reads every file back from S3), keeps retention and storage use, and makes retrieval commands. Backups made before
// S3 (packages, format opsx-recovery/1) stay listed and downloadable as they were. OpsX never holds a private key.

type Obj = Record<string, unknown>;
export interface PackageRow {
  id: string; name: string; server_id: string | null; server_name: string; state: string; bytes: string | number; files: number; created_at: string;
  integrity_at: string | null; integrity_ok: boolean | null; integrity_detail: string | null; held: boolean; deleted_at: string | null;
  store: string; store_kind: string; off_site: boolean; folder: string | null;
  components: Array<{ name: string; adapter: string; bytes: number; complete?: boolean | null; checks?: number; checksPassed?: number }>;
  app_key: string | null; status: PackageStatus; encrypted: boolean; expires_at: string | null; downloaded_at: string | null;
  repo_id?: string | null; data_added?: string | number | null; backup_type?: string | null; duration_seconds?: number | null;
}
type PackageStatus = "verified" | "complete" | "incomplete" | "damaged" | "unchecked";
interface JobRow {
  id: string; kind: "export" | "restore"; server_id: string | null; server_name: string; package_id: string | null; state: string; risk: string; reason: string;
  progress: Obj | null; error: string | null; requested_at: string; decided_at: string | null; started_at: string | null; finished_at: string | null;
  requested_by: string | null; decided_by: string | null; store: string | null; admin_override: boolean; downtime: string | null; estimate_bytes: string | null;
  components: Array<{ name: string }> | null;
}
interface Setup {
  keys: Array<{ id: string; name: string; public_key: string; role: string; created_at: string; retired_at: string | null }>;
  signingKey: { pem: string; keyId: string };
  s3: S3Usage | null;
}
interface S3Usage { storedBytes: number; logicalBytes: number; repositories: number; backups: number; priceGbMonth: number; monthlyCost: number }
const TYPES: Array<[string, string]> = [["complete", "Complete application"], ["config", "Configuration only"], ["data", "Data only"]];
const typeWord = (t: string | null | undefined) => (TYPES.find(([k]) => k === t)?.[1] ?? "Complete application").toLowerCase();

export const bytes = (n: number | string | null | undefined) => {
  const v0 = Number(n);
  if (n === null || n === undefined || !Number.isFinite(v0)) return "—";
  const u = ["B", "KB", "MB", "GB", "TB"];
  let v = v0;
  let i = 0;
  while (v >= 1000 && i < u.length - 1) {
    v /= 1000;
    i++;
  }
  return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1)} ${u[i]}`;
};
const RISK: Record<string, Tone> = { low: "ok", medium: "warn", high: "bad" };
const STATE: Record<string, [string, Tone]> = {
  pending_approval: ["Waiting for approval", "info"], approved: ["Approved, starting", "info"], preparing: ["Preparing", "info"], running: ["Running", "info"],
  waiting: ["Waiting for you", "warn"], done: ["Done", "ok"], failed: ["Failed", "bad"], rejected: ["Rejected", "unk"], cancelled: ["Cancelled", "unk"],
  interrupted: ["Interrupted", "warn"],
};
const SUPPORT: Record<string, string> = { supported: "Supported", partial: "Partly supported", generic: "Files only", verified: "Restore verified" };

/** A backup's state, in words. Verified = complete on the server and every file read back intact from S3. */
export function evidence(p: { status: PackageStatus; store_kind: string }): [string, Tone] {
  switch (p.status) {
    case "verified": return ["Verified: complete, every file read back intact", "ok"];
    case "damaged": return ["Damaged: a file failed its integrity check", "bad"];
    case "incomplete": return ["Incomplete: a completeness check failed", "warn"];
    case "complete": return p.store_kind === "s3" ? ["Complete; being read back from S3", "info"] : p.store_kind === "opsx" ? ["Complete (older package)", "info"] : ["Complete; in a server folder (older package)", "info"];
    default: return ["Stored; completeness not recorded (older agent)", "unk"];
  }
}

function useAct(reload: () => void) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const act = async (f: () => Promise<unknown>, done?: string) => {
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      await f();
      if (done) setMsg(done);
      reload();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };
  return { busy, err, msg, act };
}

const Note = ({ tone = "info", children }: { tone?: Tone; children: ReactNode }) => (
  <p className={cn("flex items-start gap-2 rounded-lg border px-3 py-2 text-sm", tone === "bad" ? "border-status-bad/40 bg-status-bad/5" : tone === "warn" ? "border-status-warn/40 bg-status-warn/5" : "border-status-info/30 bg-status-info/5")}>
    <StatusIcon tone={tone} className="mt-0.5" /> <span>{children}</span>
  </p>
);

// ---- Requests and progress ----------------------------------------------------------------------------------------------

export function JobsPanel({ serverId }: { serverId?: string }) {
  const me = useAuth().me?.user;
  const d = useLoad(() => api.get<JobRow[]>(`/recovery/jobs${serverId ? `?serverId=${serverId}` : ""}`), [serverId]);
  const live = (d.data ?? []).some((j) => ["approved", "preparing", "running"].includes(j.state));
  useEffect(() => {
    if (!live) return;
    const t = window.setInterval(() => d.reload(), 5000);
    return () => window.clearInterval(t);
  }, [live, d]);
  const { busy, err, act } = useAct(d.reload);
  const [pw, setPw] = useState("");
  const [note, setNote] = useState("");
  const decider = me?.role === "soc_lead" || me?.role === "admin";
  const rows = (d.data ?? []).filter((j) => j.kind === "export");
  return (
    <Panel title="Backup requests" note="Approvals and live progress. The page follows a running backup by itself.">
      <ErrorBlock error={d.error} what="the requests" />
      <ErrorBlock error={err} what="the action" />
      {!d.data && !d.error && <LoadingBlock rows={3} />}
      {d.data && rows.length === 0 && <p className="text-sm text-muted-foreground">No backup requested yet.</p>}
      <ul className="divide-y">
        {rows.slice(0, 30).map((j) => {
          const [word, tone] = STATE[j.state] ?? [j.state, "unk"];
          const p = (j.progress ?? {}) as Obj;
          return (
            <li key={j.id} className="space-y-1 py-3 text-sm">
              <p className="flex flex-wrap items-center gap-2">
                <StatusBadge tone={tone} label={word} />
                <span className="font-medium">Backup · {j.server_name}</span>
                <StatusBadge tone={RISK[j.risk] ?? "unk"} label={`${j.risk} risk`} />
                <span className="text-muted-foreground">by {j.requested_by ?? "a schedule"} {agoText(j.requested_at)}{j.decided_by ? ` · ${j.state === "rejected" ? "rejected" : "approved"} by ${j.decided_by}${j.admin_override ? " (Admin Override)" : ""}` : ""}</span>
              </p>
              <p className="text-muted-foreground">{j.reason}{j.components?.length ? ` · ${j.components.map((c) => c.name).join(", ")}` : ""}</p>
              {["running", "preparing"].includes(j.state) && (
                <p className="tabular-nums">
                  {String(p.stage ?? "")}{p.component ? ` · ${String(p.component)}` : ""}{p.bytesIn != null ? ` · ${bytes(Number(p.bytesIn))} read` : ""}{p.rate ? ` · ${bytes(Number(p.rate))}/s` : ""}
                  {p.lastPollError ? <span className="text-status-warn"> · can't reach the agent right now: {String(p.lastPollError)}</span> : null}
                </p>
              )}
              {j.error && <p className="text-status-bad">{j.error}</p>}
              <div className="flex flex-wrap items-center gap-2 pt-1">
                {j.state === "pending_approval" && decider && (
                  <>
                    <Input className="h-8 w-56" placeholder="Note (required to reject)" value={note} onChange={(e) => setNote(e.target.value)} aria-label="Decision note" />
                    {(j.risk === "high" || j.requested_by === me?.name) && <Input className="h-8 w-44" type="password" placeholder="Your password" value={pw} onChange={(e) => setPw(e.target.value)} aria-label="Password" />}
                    <Button size="sm" disabled={busy} onClick={() => void act(() => api.post(`/recovery/jobs/${j.id}/approve`, { note, password: pw }))}>Approve</Button>
                    <Button size="sm" variant="outline" disabled={busy || note.trim().length < 5} onClick={() => void act(() => api.post(`/recovery/jobs/${j.id}/reject`, { note }))}>Reject</Button>
                  </>
                )}
                {j.state === "interrupted" && <Button size="sm" disabled={busy} onClick={() => void act(() => api.post(`/recovery/jobs/${j.id}/continue`), "Continuing: parts already in S3 aren't sent again.")}>Continue</Button>}
                {["pending_approval", "approved", "preparing", "running", "interrupted"].includes(j.state) && (
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => void act(() => api.post(`/recovery/jobs/${j.id}/cancel`))}>Cancel</Button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}

// ---- History: verify, download, retrieve, delete ------------------------------------------------------------------------

export function PackagesPanel({ serverId, appKey: app, bare, openFirst }: { serverId?: string; appKey?: string; bare?: boolean; openFirst?: boolean }) {
  const me = useAuth().me?.user;
  const d = useLoad(() => api.get<PackageRow[]>(`/recovery/packages${serverId ? `?serverId=${serverId}` : ""}`), [serverId]);
  const { busy, err, msg, act } = useAct(d.reload);
  const [open, setOpen] = useState<string | null>(null);
  const rows = (d.data ?? []).filter((p) => !p.deleted_at && (!app || p.app_key === app));
  const first = rows[0];
  useEffect(() => {
    if (openFirst && first && open === null) setOpen(first.id);
  }, [openFirst, first, open]);
  const body = (
    <>
      <ErrorBlock error={d.error} what="the backups" />
      <ErrorBlock error={err} what="the action" />
      {msg && <Note>{msg}</Note>}
      {!d.data && !d.error && <LoadingBlock rows={3} />}
      {d.data && rows.length === 0 && <EmptyNote title="No backup yet">Back up an application to create the first one.</EmptyNote>}
      <ul className="divide-y">
        {rows.map((p) => {
          const [word, tone] = evidence(p);
          return (
            <li key={p.id} className="py-3 text-sm">
              <button type="button" className="flex w-full flex-wrap items-center gap-2 text-left" onClick={() => setOpen(open === p.id ? null : p.id)} aria-expanded={open === p.id}>
                <StatusBadge tone={tone} label={word} />
                <span className="font-medium">{p.server_name}</span>
                <span className="text-muted-foreground">
                  {when(p.created_at)} · {p.store_kind === "s3" ? `${typeWord(p.backup_type)} · ${bytes(p.bytes)}, ${bytes(p.data_added ?? 0)} new` : `${bytes(p.bytes)} · older package (${p.store})`}{p.held ? " · on hold" : ""}
                </span>
              </button>
              {open === p.id && (p.store_kind === "s3" ? <S3BackupActions p={p} busy={busy} act={act} role={me?.role ?? "viewer"} /> : <OlderPackage p={p} busy={busy} act={act} role={me?.role ?? "viewer"} />)}
            </li>
          );
        })}
      </ul>
    </>
  );
  return bare ? <div className="space-y-2">{body}</div> : <Panel title="Backups" note="Each backup: what it holds, whether every check passed, and whether it reads back intact.">{body}</Panel>;
}

type Act = (f: () => Promise<unknown>, done?: string) => Promise<void>;

function S3BackupActions({ p, busy, act, role }: { p: PackageRow; busy: boolean; act: Act; role: string }) {
  const files = useLoad(() => api.get<Array<{ name: string; bytes: number; sha256: string; snapshot: string }>>(`/recovery/packages/${p.id}/files`), [p.id]);
  const [pw, setPw] = useState("");
  const [os, setOs] = useState<"linux" | "windows">("linux");
  const [script, setScript] = useState<{ text: string; expires: string | null } | null>(null);
  const decider = role === "soc_lead" || role === "admin";
  return (
    <div className="mt-2 space-y-3 rounded-xl border bg-card p-3">
      <p className="text-xs text-muted-foreground">
        <span className="font-mono">{p.name}</span> · {p.components.map((c) => `${c.name} ${bytes(c.bytes)}${c.checks ? ` (${c.checksPassed}/${c.checks} checks)` : ""}`).join(", ")}
        {p.duration_seconds != null ? ` · took ${p.duration_seconds < 90 ? `${p.duration_seconds} s` : `${Math.round(p.duration_seconds / 60)} min`}` : ""}
        {p.integrity_detail ? ` · ${p.integrity_detail} (${agoText(p.integrity_at) ?? "—"})` : ""}
      </p>
      <ErrorBlock error={files.error} what="the files" />
      {files.data && (
        <ul className="divide-y rounded-lg border text-xs">
          {files.data.map((f) => (
            <li key={f.name} className="flex flex-wrap items-center gap-2 px-3 py-1.5">
              <span className="min-w-48 break-all font-mono">{f.name}</span>
              <span className="text-muted-foreground tabular-nums">{bytes(f.bytes)}</span>
              {decider && <Button size="xs" variant="outline" className="ml-auto" disabled={busy || !pw} title={pw ? undefined : "Enter your password below first"} onClick={() => void act(async () => {
                const r = await api.post<{ url: string }>(`/recovery/packages/${p.id}/download`, { password: pw, file: f.name });
                window.location.assign(r.url);
              })}>Download</Button>}
            </li>
          ))}
        </ul>
      )}
      {decider && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <Input className="h-8 w-44" type="password" placeholder="Your password" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} aria-label="Password" />
            <select className={fieldCls} value={os} onChange={(e) => setOs(e.target.value as "linux" | "windows")} aria-label="Operating system of the other machine">
              <option value="linux">Linux</option><option value="windows">Windows (PowerShell)</option>
            </select>
            <Button size="sm" variant="outline" disabled={busy || !pw} onClick={() => void act(async () => {
              const r = await api.post<{ script: string; expires: string | null }>(`/recovery/packages/${p.id}/retrieve`, { password: pw, os });
              setScript({ text: r.script, expires: r.expires });
            })}>Retrieval command</Button>
          </div>
          <p className="text-xs text-muted-foreground">Downloads come from S3 through OpsX, one file at a time; nothing is kept in OpsX. For large backups or another server, use the retrieval command: it fetches straight from S3 with a read-only session for this application only, checks every SHA-256, and installs nothing.</p>
          {script && (
            <div className="space-y-1">
              <pre className="max-h-64 overflow-auto rounded-lg border bg-muted/40 p-2 font-mono text-[11px]">{script.text}</pre>
              <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground"><CopyButton text={script.text} label="Copy the command" /> Start it before {script.expires ? when(script.expires) : "one hour from now"}. It holds this backup's password: don't share it.</p>
            </div>
          )}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void act(async () => { await api.post(`/recovery/packages/${p.id}/verify`); }, "Reading every file back from S3; the result shows here when done.")}>Verify now</Button>
        {decider && <Button size="sm" variant="ghost" disabled={busy} onClick={() => void act(() => api.post(`/recovery/packages/${p.id}/hold`, { held: !p.held }))}>{p.held ? "Release hold" : "Hold"}</Button>}
        {role === "admin" && !p.held && <Button size="sm" variant="ghost" className="text-status-bad" disabled={busy || !pw} onClick={() => void act(() => api.post(`/recovery/packages/${p.id}/delete`, { password: pw }), "Deleted: its snapshots are forgotten; OpsX's upkeep frees the space.")}>Delete (password)</Button>}
      </div>
    </div>
  );
}

/** A package made before backups moved to S3: kept as it was (format opsx-recovery/1, opened with opsx-restore). */
function OlderPackage({ p, busy, act, role }: { p: PackageRow; busy: boolean; act: Act; role: string }) {
  const [pw, setPw] = useState("");
  const decider = role === "soc_lead" || role === "admin";
  return (
    <div className="mt-2 space-y-2 rounded-xl border bg-card p-3 text-xs">
      <p className="text-muted-foreground"><span className="font-mono">{p.name}</span> · {p.files} files · made before backups moved to S3. Open it with <a className="underline" href="/api/recovery/tool" download="opsx-restore">opsx-restore</a> and your recovery key (README-RESTORE.md in the package).</p>
      {p.store_kind === "folder" && <p>On {p.server_name} in <span className="font-mono">{p.folder}/{p.name}</span> (root only); delete it there when you no longer need it.</p>}
      <div className="flex flex-wrap items-center gap-2">
        {decider && <Input className="h-8 w-44" type="password" placeholder="Your password" value={pw} onChange={(e) => setPw(e.target.value)} aria-label="Password" />}
        {decider && p.store_kind === "opsx" && <Button size="sm" variant="outline" disabled={busy || !pw} onClick={() => void act(async () => {
          const r = await api.post<{ url: string }>(`/recovery/packages/${p.id}/download`, { password: pw });
          window.location.assign(r.url);
        })}>Download (.tar)</Button>}
        {role === "admin" && !p.held && <Button size="sm" variant="ghost" className="text-status-bad" disabled={busy || !pw} onClick={() => void act(() => api.post(`/recovery/packages/${p.id}/delete`, { password: pw }), "Deleted.")}>Delete (password)</Button>}
      </div>
    </div>
  );
}

// ---- Recovery keys ------------------------------------------------------------------------------------------------------

/**
 * A recovery key made in this browser: the private key file is offered as a download and never leaves the page (no
 * request carries it; it is dropped from memory after the public key is registered). Registering needs the download done
 * and the person's confirmation that it is kept safe.
 */
export function KeyGenerator({ hasPrimary, onDone }: { hasPrimary: boolean; onDone: () => void }) {
  const { busy, err, msg, act } = useAct(onDone);
  const [key, setKey] = useState<AgeKey | null>(null);
  const [name, setName] = useState("");
  const [downloaded, setDownloaded] = useState(false);
  const [ack, setAck] = useState(false);
  const role = hasPrimary ? "break_glass" : "primary";
  const label = role === "primary" ? "primary" : "break-glass";
  const file = `opsx-recovery-key-${label}-${new Date().toISOString().slice(0, 10)}.key`;
  const reset = () => { setKey(null); setDownloaded(false); setAck(false); setName(""); };
  const download = () => {
    if (!key) return;
    const url = URL.createObjectURL(new Blob([key.file], { type: "application/octet-stream" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = file;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setDownloaded(true);
  };
  return (
    <div className="space-y-2 rounded-lg border p-3">
      <ErrorBlock error={err} what="the key" />
      {msg && <Note>{msg}</Note>}
      {!key ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" disabled={busy} onClick={() => void act(async () => setKey(await generateAgeKey()))}>Generate {label} recovery key</Button>
          <span className="text-xs text-muted-foreground">{hasPrimary ? "A second key, kept apart (another person or place): if the primary key is lost, this one still opens every backup." : "Made in your browser; OpsX receives only its public half."}</span>
        </div>
      ) : (
        <div className="space-y-2 text-xs">
          <p><span className="font-medium">Public key</span> (goes to OpsX): <span className="break-all font-mono">{key.publicKey}</span></p>
          <ol className="list-decimal space-y-2 pl-5">
            <li>
              <Button size="sm" variant={downloaded ? "outline" : "default"} onClick={download}>Download the private key file</Button>{" "}
              <span className="font-mono">{file}</span>
              <p className="mt-1 text-muted-foreground">Keep it offline: a password manager, an encrypted USB stick, or printed in a safe. Make two copies, kept apart. OpsX never receives this file; if every copy is lost, backups can only be opened through OpsX.</p>
            </li>
            <li>
              <label className="flex items-start gap-2"><input type="checkbox" className="mt-0.5" checked={ack} disabled={!downloaded} onChange={(e) => setAck(e.target.checked)} /> I saved the private key file somewhere safe, outside this computer's Downloads folder.</label>
            </li>
            <li className="flex flex-wrap items-center gap-2">
              <Input className="h-8 w-56" placeholder="Who holds it (e.g. SOC lead, safe A)" value={name} onChange={(e) => setName(e.target.value)} aria-label="Who holds the key" />
              <Button size="sm" disabled={busy || !downloaded || !ack} onClick={() => void act(async () => {
                await api.post("/recovery/keys", { name: name.trim() || `${label} key ${new Date().toISOString().slice(0, 10)}`, publicKey: key.publicKey, role });
                reset();
              }, `Registered the ${label} key's public half. New backups escrow their passwords to it.`)}>Register the public key</Button>
              <Button size="sm" variant="ghost" disabled={busy} onClick={reset}>Discard</Button>
            </li>
          </ol>
        </div>
      )}
    </div>
  );
}

export function KeysPanel() {
  const role = useAuth().me?.user.role;
  const d = useLoad(() => api.get<Setup>("/recovery/setup"), []);
  const { busy, err, msg, act } = useAct(d.reload);
  const [k, setK] = useState({ name: "", publicKey: "", role: "primary" });
  const admin = role === "admin";
  const keys = (d.data?.keys ?? []).filter((x) => !x.retired_at);
  return (
    <Panel id="keys" title="Recovery keys" note="Each repository's password is escrowed in the bucket for these keys, so backups stay readable without OpsX. OpsX keeps only the public halves.">
      <ErrorBlock error={d.error} what="the keys" />
      <ErrorBlock error={err} what="the change" />
      {msg && <Note>{msg}</Note>}
      {!d.data && !d.error && <LoadingBlock rows={2} />}
      {d.data && (
        <div className="space-y-3 text-sm">
          {!keys.length && <Note tone="warn">No recovery key yet. Backups need one. Generate it below: it is made in your browser, you keep the private key file, and OpsX gets only the public key.</Note>}
          <ul className="space-y-1">
            {keys.map((x) => (
              <li key={x.id} className="flex flex-wrap items-center gap-2">
                <StatusBadge tone={x.role === "primary" ? "ok" : "info"} label={x.role === "primary" ? "primary" : "break-glass"} />
                <span>{x.name}</span> <span className="font-mono text-xs text-muted-foreground">{x.public_key.slice(0, 16)}…</span>
                {admin && <Button size="xs" variant="ghost" disabled={busy} onClick={() => void act(() => api.del(`/recovery/keys/${x.id}`))}>Retire</Button>}
              </li>
            ))}
          </ul>
          {admin && keys.length < 2 && <KeyGenerator hasPrimary={keys.some((x) => x.role === "primary")} onDone={d.reload} />}
          {admin && (
            <Disclose title="Advanced: register a public key you made yourself (age-keygen)">
              <div className="flex flex-wrap gap-2 p-2">
                <Input className="h-8 w-40" placeholder="Name / who holds it" value={k.name} onChange={(e) => setK({ ...k, name: e.target.value })} />
                <Input className="h-8 min-w-60 flex-1 font-mono" placeholder="age1… (public key only)" value={k.publicKey} onChange={(e) => setK({ ...k, publicKey: e.target.value })} />
                <select className={fieldCls} value={k.role} onChange={(e) => setK({ ...k, role: e.target.value })} aria-label="Key role"><option value="primary">primary</option><option value="break_glass">break-glass</option></select>
                <Button size="sm" disabled={busy} onClick={() => void act(() => api.post("/recovery/keys", k), "Key added.")}>Add key</Button>
              </div>
            </Disclose>
          )}
        </div>
      )}
    </Panel>
  );
}

// ---- Backup storage (S3) ------------------------------------------------------------------------------------------------

interface StorageCheck { name: string; state: "ok" | "fail" | "warn"; detail: string }
interface StorageView {
  configured: boolean; bucket?: string; region?: string; accountId?: string; testState?: "never" | "running" | "passed" | "failed";
  testedAt?: string | null; testData?: boolean; stale?: boolean; usage?: S3Usage | null;
  testResult?: { checks: StorageCheck[]; recovery?: { command: string } } | null;
}
const CHECK_TONE: Record<StorageCheck["state"], Tone> = { ok: "ok", warn: "warn", fail: "bad" };

export function StoragePanel() {
  const admin = useAuth().me?.user.role === "admin";
  const d = useLoad(() => api.get<StorageView>("/recovery/storage"), []);
  const setup = useLoad(() => api.get<Setup>("/recovery/setup"), []);
  const noKey = !!setup.data && !setup.data.keys.some((k) => !k.retired_at && k.role === "primary");
  const { busy, err, msg, act } = useAct(d.reload);
  const [bucket, setBucket] = useState("");
  const running = d.data?.testState === "running";
  useEffect(() => {
    if (!running) return;
    const t = setInterval(d.reload, 3000);
    return () => clearInterval(t);
  }, [running, d.reload]);
  const s = d.data;
  const checks = s?.testResult?.checks ?? [];
  const failed = checks.filter((c) => c.state === "fail").length;
  return (
    <Panel id="storage" title="Backup storage (S3)" note="Backups go from each server straight to this bucket, encrypted by Restic. OpsX uses short sessions in three roles, never stored keys.">
      {!s && !d.error && <LoadingBlock rows={2} />}
      <ErrorBlock error={d.error} what="the backup storage" />
      <ErrorBlock error={err} what="the change" />
      {msg && <Note>{msg}</Note>}
      {s && !s.configured && (
        <EmptyNote title="No backup storage connected">
          Run the connection command (Add connection) in AWS CloudShell and choose the bucket when it lists them. OpsX then registers and tests it by itself.
        </EmptyNote>
      )}
      {noKey && (
        <div className="mt-2 space-y-2">
          <Note tone="warn">Backups need a recovery key first: each repository's password is escrowed in the bucket for it, so backups stay readable without OpsX.</Note>
          {admin && <KeyGenerator hasPrimary={false} onDone={setup.reload} />}
        </div>
      )}
      {s?.configured && (
        <div className="mt-3 space-y-3 text-sm">
          <p className="flex flex-wrap items-center gap-2">
            <StatusBadge tone={running ? "info" : s.testState === "passed" ? "ok" : s.testState === "failed" ? "bad" : "unk"}
              label={running ? "Testing…" : s.testState === "passed" ? "Tested, all checks passed" : s.testState === "failed" ? `Test failed${failed ? ` (${failed} check${failed === 1 ? "" : "s"})` : ""}` : "Not tested"} />
            <span className="font-mono">{s.bucket}</span>
            <span className="text-muted-foreground">{s.region} · account {s.accountId}{s.testedAt ? ` · tested ${agoText(s.testedAt)}` : ""}</span>
          </p>
          {s.stale && <Note tone="warn">The last test stopped without an answer (OpsX restarted?). Run it again.</Note>}
          {s.usage && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border px-3 py-2 text-xs">
              <span><span className="text-muted-foreground">Stored</span> <span className="font-medium tabular-nums">{bytes(s.usage.storedBytes)}</span></span>
              <span><span className="text-muted-foreground">Backed-up data</span> <span className="tabular-nums">{bytes(s.usage.logicalBytes)}</span></span>
              <span><span className="text-muted-foreground">Backups</span> <span className="tabular-nums">{s.usage.backups}</span> in {s.usage.repositories} repositor{s.usage.repositories === 1 ? "y" : "ies"}</span>
              <span title={`S3 Standard at $${s.usage.priceGbMonth}/GB-month; requests and downloads not included`}><span className="text-muted-foreground">Estimated</span> <span className="tabular-nums">${s.usage.monthlyCost.toFixed(2)}</span>/month</span>
              {admin && <Button size="xs" variant="ghost" className="ml-auto" disabled={busy} onClick={() => void act(() => api.post("/recovery/storage/maintain", {}), "Upkeep runs now: prune, check and statistics per repository.")}>Run upkeep now</Button>}
            </div>
          )}
          {admin && (
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" disabled={busy || running} onClick={() => void act(() => api.post("/recovery/storage/test", {}), "The test is running.")}>Test again</Button>
              {s.testData && <Button size="sm" variant="ghost" disabled={busy || running} onClick={() => void act(() => api.del("/recovery/storage/test-data"), "Test data removed.")}>Remove test data</Button>}
            </div>
          )}
          {checks.length > 0 && (
            <Disclose title={`The storage test: ${checks.length} checks${failed ? `, ${failed} failed` : ""}`}>
              <ul className="divide-y rounded-lg border">
                {checks.map((c) => (
                  <li key={c.name} className="flex items-start gap-2 px-3 py-2">
                    <StatusIcon tone={CHECK_TONE[c.state]} className="mt-0.5" />
                    <span className="min-w-56 font-medium">{c.name}</span>
                    <span className="text-muted-foreground">{c.detail}</span>
                  </li>
                ))}
              </ul>
            </Disclose>
          )}
          {admin && s.testResult?.recovery && (
            <Disclose title="Check the storage without OpsX (CloudShell)">
              <div className="space-y-2 p-2">
                <p className="text-muted-foreground">With your own AWS sign-in, not OpsX's roles, this reads the test repository with Restic. The password only opens this test repository.</p>
                <pre className="overflow-x-auto rounded-lg border bg-muted/40 p-3 font-mono text-xs">{s.testResult.recovery.command}</pre>
                <CopyButton text={s.testResult.recovery.command} label="Copy the command" />
              </div>
            </Disclose>
          )}
        </div>
      )}
      {s && admin && (
        <Disclose title="Advanced: use another bucket">
          <div className="flex flex-wrap gap-2 p-2">
            <Input className="h-8 w-72 font-mono" placeholder={s.bucket ?? "bucket name"} aria-label="Bucket name" value={bucket} onChange={(e) => setBucket(e.target.value)} />
            <Button size="sm" disabled={busy || running || !bucket.trim()} onClick={() => void act(() => api.put("/recovery/storage", { bucket: bucket.trim() }), "Saved. The test is running.")}>Save and test</Button>
            <p className="w-full text-xs text-muted-foreground">The bucket needs OpsX's roles first: run the connection command and choose it there. Repositories made in another bucket stay where they are.</p>
          </div>
        </Disclose>
      )}
    </Panel>
  );
}

// ---- Backup policies --------------------------------------------------------------------------------------------------

export function SchedulesPanel() {
  const me = useAuth().me?.user;
  const d = useLoad(() => api.get<Array<Obj & { id: string; server: string; store: string; interval_hours: number; keep_last: number; enabled: boolean; approved_by: string | null; created_by: string | null; next_run_at: string | null; last_run_at: string | null }>>("/recovery/schedules"), []);
  const { busy, err, msg, act } = useAct(d.reload);
  const [pw, setPw] = useState("");
  const admin = me?.role === "admin";
  const decider = me?.role === "soc_lead" || admin;
  return (
    <Panel title="Backup policies" note="Each policy is approved once; then every routine run goes ahead without a new approval. Scheduled backups never stop a service. Add one from an application's card.">
      <ErrorBlock error={d.error} what="the policies" />
      <ErrorBlock error={err} what="the change" />
      {msg && <Note>{msg}</Note>}
      <ul className="divide-y text-sm">
        {(d.data ?? []).map((s) => (
          <li key={s.id} className="flex flex-wrap items-center gap-2 py-2">
            <StatusBadge tone={s.enabled ? "ok" : s.approved_by ? "unk" : "info"} label={s.enabled ? "On" : s.approved_by ? "Paused" : "Waiting for approval"} />
            <span className="font-medium">{s.server}{s.app ? ` · ${String(s.app)}` : ""}</span>
            <span className="text-muted-foreground">{typeWord((s.options as Obj | undefined)?.backupType as string | undefined)} · every {s.interval_hours} h · keep {s.keep_last}{s.next_run_at ? ` · next ${when(s.next_run_at)}` : ""}{s.last_run_at ? ` · last ${agoText(s.last_run_at)}` : ""}</span>
            {!s.approved_by && decider && (
              <>
                <Input className="h-8 w-40" type="password" placeholder="Your password" value={pw} onChange={(e) => setPw(e.target.value)} aria-label="Password" />
                <Button size="xs" disabled={busy || !pw} onClick={() => void act(() => api.post(`/recovery/schedules/${s.id}/approve`, { password: pw }))}>Approve</Button>
              </>
            )}
            {admin && s.approved_by && <Button size="xs" variant="ghost" disabled={busy} onClick={() => void act(() => api.post(`/recovery/schedules/${s.id}/enabled`, { enabled: !s.enabled }))}>{s.enabled ? "Pause" : "Resume"}</Button>}
            {admin && <Button size="xs" variant="ghost" disabled={busy} onClick={() => void act(() => api.del(`/recovery/schedules/${s.id}`))}>Remove</Button>}
          </li>
        ))}
      </ul>
      {d.data && !d.data.length && <p className="text-sm text-muted-foreground">No backup policy yet.</p>}
    </Panel>
  );
}

// ---- Applications: the dashboard ---------------------------------------------------------------------------------------

interface AppRow {
  key: string; name: string; adapter: string; support: string; version: string | null; bytes: number | null; packages: number; storageBytes: number;
  lastBackup: {
    id: string; name: string; at: string; bytes: number; storeKind: string; folder: string | null; integrityAt: string | null; status: PackageStatus;
    encrypted: boolean; expiresAt: string | null; downloadedAt: string | null; dataAdded?: number | null; backupType?: string | null; durationSeconds?: number | null;
  } | null;
  repo?: { storedBytes: number | null; checkOk: boolean | null; checkedAt: string | null } | null;
  policy: { id: string; interval_hours: number; keep_last: number; enabled: boolean; approved_at: string | null; next_run_at: string | null; last_run_at: string | null; store: string } | null;
  job: { id: string; state: string; risk: string; progress: Obj | null; requested_at: string } | null;
  lastFailure?: { at: string; error: string | null; state: string } | null;
}
export interface AppServer { serverId: string; serverName: string; customer?: string | null; environment: string | null; discoveredAt: string | null; exportsEnabled: boolean; busy: boolean; apps: AppRow[] }

/** Is the last backup older than its policy allows (two intervals), or a week without a policy? */
export const overdue = (a: AppRow) =>
  !!a.lastBackup && Date.now() - new Date(a.lastBackup.at).getTime() > (a.policy?.approved_at ? 2 * a.policy.interval_hours * 3_600_000 : 7 * 864e5);

export function AppsDashboard({ servers, reload, ready }: { servers: AppServer[]; reload: () => void; ready: boolean }) {
  const live = servers.some((s) => s.apps.some((a) => a.job && ["approved", "preparing", "running"].includes(a.job.state)));
  useEffect(() => {
    if (!live) return;
    const t = window.setInterval(reload, 5000);
    return () => window.clearInterval(t);
  }, [live, reload]);
  const shown = servers.filter((s) => s.apps.length).sort((a, b) => (a.customer ?? "~").localeCompare(b.customer ?? "~") || a.serverName.localeCompare(b.serverName));
  if (!shown.length)
    return <EmptyNote title="No application discovered yet">Connect a server (Add connection) and run Discover on it (Servers, below); each application it finds gets a card here.</EmptyNote>;
  return (
    <div className="space-y-5">
      {shown.map((s) => (
        <section key={s.serverId} aria-label={s.serverName} className="space-y-2">
          <h2 className="flex flex-wrap items-baseline gap-2 font-heading text-base font-medium">
            {s.customer ? <span className="text-muted-foreground">{s.customer} ·</span> : null}{s.serverName}
            <span className="text-xs font-normal text-muted-foreground">discovered {agoText(s.discoveredAt) ?? "—"}{s.exportsEnabled ? "" : " · backups not enabled on this server yet (run the connection command once)"}</span>
          </h2>
          <ul className="grid gap-3 md:grid-cols-2 2xl:grid-cols-3">
            {s.apps.map((a) => <AppCard key={a.key} s={s} a={a} reload={reload} ready={ready} />)}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** One application: Back up now · Schedule · Export · History. */
function AppCard({ s, a, reload, ready }: { s: AppServer; a: AppRow; reload: () => void; ready: boolean }) {
  const role = useAuth().me?.user.role ?? "viewer";
  const { busy, err, msg, act } = useAct(reload);
  const [view, setView] = useState<"none" | "backup" | "schedule" | "export" | "history">("none");
  const [type, setType] = useState(a.lastBackup?.backupType ?? "complete");
  const [pw, setPw] = useState("");
  const [f, setF] = useState({ intervalHours: 24, keepLast: 7 });
  const last = a.lastBackup;
  const job = a.job;
  const p = (job?.progress ?? {}) as Obj;
  const engineer = role !== "viewer";
  const admin = role === "admin";
  const [word, tone]: [string, Tone] = !last ? ["No backup yet", "unk"] : overdue(a) ? [`Last backup ${agoText(last.at)}: overdue`, "warn"] : evidence({ status: last.status, store_kind: last.storeKind });
  const toggle = (v: typeof view) => setView(view === v ? "none" : v);
  const blocked = !ready ? "Connect the backup storage and add a recovery key first (Backup storage, below)." : s.busy ? "A backup is running on this server: one at a time." : !s.exportsEnabled ? "Backups aren't enabled on this server yet: run the connection command once." : undefined;
  const backup = (t: string) => act(async () => {
    await api.post("/recovery/apps/backup", { serverId: s.serverId, appKey: a.key, backupType: t, ...(admin ? { password: pw } : {}) });
    setPw("");
    setView("none");
  }, "Requested: the card shows the progress.");
  return (
    <li className="flex flex-col gap-3 rounded-xl border bg-card p-4 text-sm">
      <div>
        <p className="flex flex-wrap items-center gap-2 font-medium">{a.name}{a.version && <span className="text-xs font-normal text-muted-foreground">{a.version}</span>}</p>
        <p className="text-xs text-muted-foreground">{SUPPORT[a.support] ?? a.support}{a.bytes != null ? ` · about ${bytes(a.bytes)}` : ""}</p>
      </div>
      <StatusBadge tone={tone} label={word} />
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
        <dt className="text-muted-foreground">Last backup</dt>
        <dd>{last ? `${when(last.at)} · ${last.storeKind === "s3" ? `${typeWord(last.backupType)} · ${bytes(last.bytes)}${last.dataAdded != null ? `, ${bytes(last.dataAdded)} new` : ""}` : `older package · ${bytes(last.bytes)}`}` : "—"}</dd>
        <dt className="text-muted-foreground">In S3</dt>
        <dd>{a.repo?.storedBytes != null ? `${bytes(a.repo.storedBytes)} (compressed, deduplicated)` : a.repo ? "measured at the next upkeep" : "nothing yet"}{a.repo?.checkOk === false ? " · repository check failed" : ""}</dd>
        <dt className="text-muted-foreground">Schedule</dt>
        <dd>{!a.policy ? "none" : !a.policy.approved_at ? "waiting for approval" : !a.policy.enabled ? "paused" : `every ${a.policy.interval_hours} h, keep ${a.policy.keep_last} · next ${when(a.policy.next_run_at)}`}</dd>
      </dl>
      {job && (
        <p className="flex flex-wrap items-center gap-2 text-xs" role="status">
          <StatusBadge tone={(STATE[job.state] ?? [job.state, "unk"])[1]} label={(STATE[job.state] ?? [job.state])[0]} />
          {p.bytesIn != null && <span className="tabular-nums">{bytes(Number(p.bytesIn))} read{p.rate ? ` · ${bytes(Number(p.rate))}/s` : ""}{p.component ? ` · ${String(p.component)}` : ""}</span>}
          {job.state === "pending_approval" && <span className="text-muted-foreground">a SOC lead or admin approves it under Backup requests</span>}
          {job.state === "interrupted" && engineer && <Button size="xs" disabled={busy} onClick={() => void act(() => api.post(`/recovery/jobs/${job.id}/continue`), "Continuing: parts already in S3 aren't sent again.")}>Continue</Button>}
        </p>
      )}
      {!job && a.lastFailure && (!last || new Date(a.lastFailure.at) > new Date(last.at)) && (
        <Note tone="bad">The last backup {a.lastFailure.state === "cancelled" ? "was cancelled" : "failed"} {agoText(a.lastFailure.at)}{a.lastFailure.error ? `: ${a.lastFailure.error}` : ""}. Back up now again: what reached S3 already isn't sent twice.</Note>
      )}
      <ErrorBlock error={err} what="the backup" />
      {msg && <Note>{msg}</Note>}
      <div className="mt-auto flex flex-wrap gap-2">
        {engineer && <Button size="sm" disabled={busy || !!job || !!blocked} title={blocked} aria-expanded={view === "backup"} onClick={() => toggle("backup")}>Back up now</Button>}
        {admin && !a.policy && <Button size="sm" variant="outline" disabled={busy || !ready} title={!ready ? blocked : undefined} aria-expanded={view === "schedule"} onClick={() => toggle("schedule")}>Schedule</Button>}
        <Button size="sm" variant="outline" disabled={!a.packages} aria-expanded={view === "export"} onClick={() => toggle("export")}>Export</Button>
        <Button size="sm" variant="ghost" disabled={!a.packages} aria-expanded={view === "history"} onClick={() => toggle("history")}>History</Button>
      </div>
      {view === "backup" && (
        <form className="flex flex-wrap items-end gap-2 rounded-lg border p-3" onSubmit={(e) => { e.preventDefault(); void backup(type); }}>
          <select className={fieldCls} value={type} onChange={(e) => setType(e.target.value)} aria-label="What to back up">
            {TYPES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
          {admin && <Input className="h-8 w-44" type="password" placeholder="Your password" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} aria-label="Password" />}
          <Button size="sm" type="submit" disabled={busy || (admin && !pw)}>Back up to S3</Button>
          <p className="w-full text-xs text-muted-foreground">Straight from {s.serverName} to S3, encrypted by Restic; only new data is uploaded. The service keeps running (Splunk's hot buckets are left out). {admin ? "On a lab or test server your own backup starts at once (Admin Override, recorded)." : "Without an approved policy a SOC lead or admin approves it."}</p>
        </form>
      )}
      {view === "schedule" && (
        <form className="flex flex-wrap items-end gap-2 rounded-lg border p-3" onSubmit={(e) => {
          e.preventDefault();
          void act(async () => {
            const r = await api.post<{ id: string }>("/recovery/schedules", { serverId: s.serverId, appKey: a.key, ...f, options: { backupType: type } });
            try {
              await api.post(`/recovery/schedules/${r.id}/approve`, { password: pw });
            } catch {
              /* not the admin's own lab server: another SOC lead or admin approves it under Backup policies */
            }
            setPw("");
            setView("none");
          }, "Policy saved. On a lab or test server it is approved at once (Admin Override); otherwise it waits under Backup policies.");
        }}>
          <select className={fieldCls} value={type} onChange={(e) => setType(e.target.value)} aria-label="What to back up">
            {TYPES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
          <label className="flex items-center gap-1 text-xs">every <Input type="number" className="h-8 w-20" value={f.intervalHours} min={1} max={720} onChange={(e) => setF({ ...f, intervalHours: Number(e.target.value) })} /> h</label>
          <label className="flex items-center gap-1 text-xs">keep the last <Input type="number" className="h-8 w-20" value={f.keepLast} min={1} max={365} onChange={(e) => setF({ ...f, keepLast: Number(e.target.value) })} /></label>
          <Input className="h-8 w-44" type="password" placeholder="Your password" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} aria-label="Password" />
          <Button size="sm" type="submit" disabled={busy || !pw}>Save policy</Button>
          <p className="w-full text-xs text-muted-foreground">Older backups beyond "keep the last" are forgotten in S3 and their space freed by OpsX's upkeep. Scheduled backups never stop a service.</p>
        </form>
      )}
      {view === "export" && <PackagesPanel serverId={s.serverId} appKey={a.key} bare openFirst />}
      {view === "history" && <PackagesPanel serverId={s.serverId} appKey={a.key} bare />}
    </li>
  );
}
