import { useEffect, useState, type ReactNode } from "react";
import { api, when } from "../../api";
import { useAuth } from "../../auth";
import { useLoad } from "../../ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { EmptyNote, ErrorBlock, LoadingBlock } from "../page";
import { agoText, StatusBadge, StatusIcon, type Tone } from "../status";
import { Disclose, Panel } from "../aws/kit";
import { CopyButton, fieldCls } from "./SplunkConfig";

// Application backups (ADR-0016, P6.3–P6.8). Owner API: /api/recovery/*. One card per application: Export (choose where the
// package goes and, on a lab server, whether it is encrypted), then download it. Advanced, apart: keys, stores, policies,
// a backup policy (schedule + retention, approved once), history and download. A backup is "verified" when every
// completeness check passed on the server and OpsX re-read every file against the signed index. OpsX restores nothing:
// the package works without OpsX (its README and encrypted APPLICATION.md). OpsX never holds a private key.

type Obj = Record<string, unknown>;
export interface PackageRow {
  id: string; name: string; server_id: string | null; server_name: string; state: string; bytes: string | number; files: number; created_at: string;
  integrity_at: string | null; integrity_ok: boolean | null; integrity_detail: string | null; held: boolean; deleted_at: string | null;
  store: string; store_kind: string; off_site: boolean; folder: string | null; level: number | null;
  last_test: { level: number; summary: string; at: string; via: string; destination: string | null } | null;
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
interface Preview {
  components: Array<{ name: string; adapter: string; support: string; paths: string[]; bytes: number | null; consistency: string; warnings: string[] }>;
  exclusions: Array<{ path: string; why: string }>; secrets: Array<{ class: string; path: string; why: string; included: boolean }>;
  estimateBytes: number; sizePartial: boolean; downtime: string | null; risk: "low" | "medium" | "high"; riskWhy: string[];
  warnings: string[]; blockers: string[]; compatibility: { arch: string | null; os: string | null; needFreeBytes: number; notes: string[] }; recipients: string[];
}
interface Setup {
  keys: Array<{ id: string; name: string; public_key: string; role: string; created_at: string; retired_at: string | null }>;
  stores: Array<{ id: string; name: string; kind: string; agent_url: string | null; folder: string | null; off_site: boolean; builtin: "opsx" | "server" | null }>;
  signingKey: { pem: string; keyId: string }; storeUsedBytes: number; uploadUrl: string | null; serverFolder: string;
  s3: S3Usage | null;
}
interface S3Usage { storedBytes: number; logicalBytes: number; repositories: number; backups: number; priceGbMonth: number; monthlyCost: number }
const TYPES: Array<[string, string]> = [["complete", "Complete application"], ["config", "Configuration only"], ["data", "Data only"]];
const typeWord = (t: string | null | undefined) => (TYPES.find(([k]) => k === t)?.[1] ?? "Complete application").toLowerCase();
interface AppLite { adapter: string; name: string; support: string; home?: string; dataDir?: string; container?: string; project?: string; bytes?: number | null }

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
const appKey = (a: AppLite) => `${a.adapter}:${a.home ?? a.dataDir ?? a.container ?? a.project ?? a.name}`;
const RISK: Record<string, Tone> = { low: "ok", medium: "warn", high: "bad" };
const STATE: Record<string, [string, Tone]> = {
  pending_approval: ["Waiting for approval", "info"], approved: ["Approved, starting", "info"], preparing: ["Preparing", "info"], running: ["Running", "info"],
  waiting: ["Waiting for you", "warn"], done: ["Done", "ok"], failed: ["Failed", "bad"], rejected: ["Rejected", "unk"], cancelled: ["Cancelled", "unk"],
  interrupted: ["Interrupted", "warn"],
};
const SUPPORT: Record<string, string> = { supported: "Supported, not yet restore-tested", partial: "Partly supported", generic: "Files only: restore not verified", verified: "Restore verified" };

/** A backup's state, in words. Verified = complete on the server and every file intact in OpsX's store. */
export function evidence(p: { status: PackageStatus; store_kind: string }): [string, Tone] {
  switch (p.status) {
    case "verified": return ["Verified: complete, every file intact", "ok"];
    case "damaged": return ["Damaged: a file failed its integrity check", "bad"];
    case "incomplete": return ["Incomplete: a completeness check failed", "warn"];
    case "complete": return p.store_kind === "s3" ? ["Complete; being read back from S3", "info"] : p.store_kind === "opsx" ? ["Complete; integrity check pending", "info"] : ["Complete; in a server folder (check it there)", "info"];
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

// ---- Export: choose, preview, request ---------------------------------------------------------------------------------

export function ExportPanel({ serverId, apps, candidates, secrets }: { serverId: string; apps: AppLite[]; candidates: Array<{ path: string; bytes?: number | null }>; secrets: Array<{ class: string; path: string; why: string }> }) {
  const setup = useLoad(() => api.get<Setup>("/recovery/setup"), []);
  const [pick, setPick] = useState<Set<string>>(() => new Set(apps.filter((a) => a.support !== "generic").map(appKey)));
  const [folders, setFolders] = useState<Set<string>>(new Set());
  const [secretsOn, setSecretsOn] = useState<Set<string>>(new Set());
  const [linux, setLinux] = useState(true);
  const [mode, setMode] = useState("live-no-hot");
  const [storeId, setStoreId] = useState("");
  const [reason, setReason] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const { busy, err, msg, act } = useAct(() => undefined);
  const options = { apps: [...pick], folders: [...folders], linux, secrets: [...secretsOn], splunkMode: mode };
  // Any change makes the last preview out of date.
  useEffect(() => setPreview(null), [pick, folders, secretsOn, linux, mode]);
  const stores = setup.data?.stores ?? [];
  const toggle = (s: Set<string>, set: (x: Set<string>) => void, k: string) => {
    const n = new Set(s);
    if (n.has(k)) n.delete(k);
    else n.add(k);
    set(n);
  };
  const hasSplunk = apps.some((a) => a.adapter === "splunk" && pick.has(appKey(a)));
  return (
    <Panel title="Export this server" note="Choose what goes in, look at the preview, then request it. A SOC lead or admin other than you approves; nothing runs before that.">
      <div className="grid gap-5 lg:grid-cols-2">
        <fieldset className="space-y-2">
          <legend className="mb-1 text-sm font-medium">Applications</legend>
          {apps.length === 0 && <p className="text-sm text-muted-foreground">No known application was discovered.</p>}
          {apps.map((a) => (
            <label key={appKey(a)} className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-1" checked={pick.has(appKey(a))} onChange={() => toggle(pick, setPick, appKey(a))} />
              <span>
                <span className="font-medium">{a.name}</span> <span className="text-muted-foreground">· {bytes(a.bytes)} · {SUPPORT[a.support] ?? a.support}</span>
              </span>
            </label>
          ))}
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" checked={pick.has("docker:docker")} onChange={() => toggle(pick, setPick, "docker:docker")} />
            <span><span className="font-medium">Docker</span> <span className="text-muted-foreground">· compose folders, volumes, local images (if any)</span></span>
          </label>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" checked={linux} onChange={(e) => setLinux(e.target.checked)} />
            <span><span className="font-medium">System settings and users</span> <span className="text-muted-foreground">· merged on restore, never overwritten</span></span>
          </label>
          {hasSplunk && (
            <label className="grid gap-1 text-sm">
              <span className="font-medium">Splunk method</span>
              <select className={fieldCls} value={mode} onChange={(e) => setMode(e.target.value)}>
                <option value="live-no-hot">Live, without hot buckets (no downtime; newest events missing)</option>
                <option value="two-pass">Two passes with a short stop (complete; you stop Splunk in Splunk › Control)</option>
                <option value="live">Live, everything (hot buckets crash-consistent at best)</option>
              </select>
            </label>
          )}
        </fieldset>
        <fieldset className="space-y-2">
          <legend className="mb-1 text-sm font-medium">Other folders (files only)</legend>
          {candidates.length === 0 && <p className="text-sm text-muted-foreground">None suggested.</p>}
          {candidates.slice(0, 30).map((c) => (
            <label key={c.path} className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={folders.has(c.path)} onChange={() => toggle(folders, setFolders, c.path)} />
              <span className="font-mono text-xs">{c.path}</span> <span className="text-muted-foreground">{bytes(c.bytes)}</span>
            </label>
          ))}
          {secrets.length > 0 && (
            <Disclose title={`Secrets found (${secrets.length}): left out unless you approve each`}>
              <div className="space-y-2 p-3">
                {secrets.map((s) => (
                  <label key={s.path} className="flex items-start gap-2 text-sm">
                    <input type="checkbox" className="mt-1" checked={secretsOn.has(s.path)} onChange={() => toggle(secretsOn, setSecretsOn, s.path)} />
                    <span><span className="font-mono text-xs">{s.path}</span> <span className="text-muted-foreground">· {s.why}</span></span>
                  </label>
                ))}
                <p className="text-xs text-muted-foreground">Including a secret makes the request high risk; a restore without it asks for it instead.</p>
              </div>
            </Disclose>
          )}
        </fieldset>
      </div>
      <div className="mt-4 flex flex-wrap items-end gap-3">
        <label className="grid gap-1 text-sm">
          <span className="font-medium">Store</span>
          <select className={fieldCls} value={storeId} onChange={(e) => setStoreId(e.target.value)} aria-label="Store">
            <option value="">Choose…</option>
            {stores.map((s) => (
              <option key={s.id} value={s.id}>{s.name} ({s.kind === "opsx" ? "OpsX" : s.folder}{s.off_site ? ", off-site" : ", not off-site"})</option>
            ))}
          </select>
        </label>
        <Button variant="outline" size="sm" disabled={busy} onClick={() => void act(async () => setPreview(await api.post<Preview>(`/recovery/servers/${serverId}/preview`, { options })))}>
          Preview
        </Button>
      </div>
      {!stores.length && setup.data && <p className="mt-2 text-sm text-status-warn">No store yet: an admin adds one under Keys and stores.</p>}
      <ErrorBlock error={err} what="the export" />
      {msg && <Note tone="info">{msg}</Note>}
      {preview && (
        <div className="mt-4 space-y-3">
          {preview.blockers.map((b) => <Note key={b} tone="bad">{b}</Note>)}
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl border bg-card p-3"><p className="text-xs text-muted-foreground">Size, before compression</p><p className="font-heading text-xl tabular-nums">{bytes(preview.estimateBytes)}{preview.sizePartial ? "+" : ""}</p></div>
            <div className="rounded-xl border bg-card p-3"><p className="text-xs text-muted-foreground">Service impact</p><p className="text-sm">{preview.downtime ?? "No downtime"}</p></div>
            <div className="rounded-xl border bg-card p-3"><p className="text-xs text-muted-foreground">Risk</p><StatusBadge tone={RISK[preview.risk]} label={preview.risk} /><p className="mt-1 text-xs text-muted-foreground">{preview.riskWhy.join("; ") || "no secrets, no downtime, nothing copied live"}</p></div>
          </div>
          <ul className="divide-y rounded-xl border bg-card text-sm">
            {preview.components.map((c) => (
              <li key={c.name} className="px-3 py-2">
                <p className="flex flex-wrap items-center gap-2"><span className="font-medium">{c.name}</span><span className="text-muted-foreground">{bytes(c.bytes)} · {c.consistency} · {SUPPORT[c.support] ?? c.support}</span></p>
                {c.warnings.map((w) => <p key={w} className="text-xs text-status-warn">{w}</p>)}
              </li>
            ))}
          </ul>
          <Disclose title={`Left out on purpose (${preview.exclusions.length})`}>
            <ul className="space-y-1 p-3 text-xs">{preview.exclusions.map((e) => <li key={e.path}><span className="font-mono">{e.path}</span> <span className="text-muted-foreground">· {e.why}</span></li>)}</ul>
          </Disclose>
          <Disclose title="Compatibility of the new server">
            <ul className="space-y-1 p-3 text-sm">
              <li>Built from {preview.compatibility.os ?? "?"}, {preview.compatibility.arch ?? "?"}; needs about {bytes(preview.compatibility.needFreeBytes)} free.</li>
              {preview.compatibility.notes.map((n) => <li key={n}>{n}</li>)}
              <li>Encrypted for: {preview.recipients.join("; ") || "no key yet"}.</li>
            </ul>
          </Disclose>
          {preview.warnings.map((w) => <Note key={w} tone="warn">{w}</Note>)}
          <div className="flex flex-wrap items-end gap-3">
            <label className="grid min-w-72 flex-1 gap-1 text-sm">
              <span className="font-medium">Why</span>
              <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. monthly portable backup before the AWS account move" maxLength={500} />
            </label>
            <Button disabled={busy || !!preview.blockers.length || !storeId || reason.trim().length < 5}
              onClick={() => void act(() => api.post("/recovery/exports", { serverId, storeId, options, reason }), "Requested. A SOC lead or admin other than you approves it in the list below.")}>
              Request export
            </Button>
          </div>
        </div>
      )}
    </Panel>
  );
}

// ---- Jobs: approval, live progress, continue, cancel ------------------------------------------------------------------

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
  const rows = d.data ?? [];
  return (
    <Panel title="Backup requests" note="Approvals and live progress. The page follows a running backup by itself.">
      <ErrorBlock error={d.error} what="the jobs" />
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
                <span className="font-medium">{j.kind === "export" ? "Backup" : "Restore (before OpsX stopped restoring)"} · {j.server_name}</span>
                <StatusBadge tone={RISK[j.risk] ?? "unk"} label={`${j.risk} risk`} />
                <span className="text-muted-foreground">by {j.requested_by ?? "a schedule"} {agoText(j.requested_at)}{j.decided_by ? ` · ${j.state === "rejected" ? "rejected" : "approved"} by ${j.decided_by}${j.admin_override ? " (Admin Override)" : ""}` : ""}</span>
              </p>
              <p className="text-muted-foreground">{j.reason}{j.components?.length ? ` · ${j.components.map((c) => c.name).join(", ")}` : ""}{j.downtime ? ` · ${j.downtime}` : ""}</p>
              {["running", "preparing", "waiting"].includes(j.state) && (
                <p className="tabular-nums">
                  {String(p.stage ?? "")}{p.component ? ` · ${String(p.component)}` : ""}{p.bytesIn != null ? ` · ${bytes(Number(p.bytesIn))} read` : ""}
                  {p.partsDone != null ? ` · ${String(p.partsDone)} part(s)` : ""}{p.rate ? ` · ${bytes(Number(p.rate))}/s` : ""}
                  {p.lastPollError ? <span className="text-status-warn"> · can't reach the agent right now: {String(p.lastPollError)}</span> : null}
                </p>
              )}
              {j.state === "waiting" && <Note tone="warn">{String(p.note ?? "Waiting.")} Stop Splunk in Splunk › Control (its own approval), then Continue. Start it again afterwards the same way.</Note>}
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
                {j.kind === "export" && ["waiting", "interrupted"].includes(j.state) && <Button size="sm" disabled={busy} onClick={() => void act(() => api.post(`/recovery/jobs/${j.id}/continue`))}>Continue</Button>}
                {["pending_approval", "approved", "preparing", "running", "waiting", "interrupted"].includes(j.state) && (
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

// ---- Packages: evidence, download, restore, tests --------------------------------------------------------------------

export function PackagesPanel({ serverId, appKey: app, bare, openFirst }: { serverId?: string; appKey?: string; bare?: boolean; openFirst?: boolean }) {
  const me = useAuth().me?.user;
  const d = useLoad(() => api.get<PackageRow[]>(`/recovery/packages${serverId ? `?serverId=${serverId}` : ""}`), [serverId]);
  const { busy, err, msg, act } = useAct(d.reload);
  const [open, setOpen] = useState<string | null>(null);
  const first = (d.data ?? []).find((p) => !p.deleted_at && (!app || p.app_key === app));
  useEffect(() => {
    if (openFirst && first && open === null) setOpen(first.id);
  }, [openFirst, first, open]);
  const rows = (d.data ?? []).filter((p) => !p.deleted_at && (!app || p.app_key === app));
  const body = (
    <>
      <ErrorBlock error={d.error} what="the packages" />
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
                <span className="text-muted-foreground">{when(p.created_at)} · {p.store_kind === "s3" ? `${typeWord(p.backup_type)} · ${bytes(p.bytes)}, ${bytes(p.data_added ?? 0)} new` : bytes(p.bytes)} · {p.store}{p.held ? " · on hold" : p.expires_at ? ` · deleted ${when(p.expires_at)}` : ""}</span>
                {!p.encrypted && <StatusBadge tone="bad" label="Not encrypted" />}
              </button>
              {open === p.id && (p.store_kind === "s3" ? <S3BackupActions p={p} busy={busy} act={act} role={me?.role ?? "viewer"} /> : <PackageActions p={p} busy={busy} act={act} role={me?.role ?? "viewer"} />)}
            </li>
          );
        })}
      </ul>
    </>
  );
  return bare ? <div className="space-y-2">{body}</div> : (
    <Panel title="Backups" note="Each backup: where it is, whether every completeness check passed, and whether its files are intact.">{body}</Panel>
  );
}

function S3BackupActions({ p, busy, act, role }: { p: PackageRow; busy: boolean; act: (f: () => Promise<unknown>, done?: string) => Promise<void>; role: string }) {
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
              <span className="min-w-48 font-mono">{f.name}</span>
              <span className="text-muted-foreground tabular-nums">{bytes(f.bytes)} · snapshot {f.snapshot}</span>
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
          <p className="text-xs text-muted-foreground">Downloads come through OpsX from S3 (nothing is kept in OpsX). For large backups or another server, use the retrieval command: it fetches straight from S3 with a one-hour read-only session, checks every SHA-256, and installs nothing.</p>
          {script && (
            <div className="space-y-1">
              <pre className="max-h-64 overflow-auto rounded-lg border bg-muted/40 p-2 font-mono text-[11px]">{script.text}</pre>
              <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground"><CopyButton text={script.text} label="Copy the command" /> Start it before {script.expires ? when(script.expires) : "one hour from now"}; it holds a password, so don't share it.</p>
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

function PackageActions({ p, busy, act, role }: { p: PackageRow; busy: boolean; act: (f: () => Promise<unknown>, done?: string) => Promise<void>; role: string }) {
  const [pw, setPw] = useState("");
  const [report, setReport] = useState("");
  const decider = role === "soc_lead" || role === "admin";
  return (
    <div className="mt-2 space-y-3 rounded-xl border bg-card p-3">
      <p className="text-xs text-muted-foreground">
        <span className="font-mono">{p.name}</span> · {p.files} files · {p.components.map((c) => `${c.name} ${bytes(c.bytes)}${c.checks ? ` (${c.checksPassed}/${c.checks} checks)` : ""}`).join(", ")}
        {p.integrity_detail ? ` · integrity: ${p.integrity_detail} (${agoText(p.integrity_at) ?? "—"})` : ""}
        {p.last_test ? ` · last test: ${p.last_test.summary.replace("_", " ")} on ${p.last_test.destination ?? "?"} (${p.last_test.via === "opsx" ? "run by OpsX" : "report imported"}) ${agoText(p.last_test.at)}` : " · never restore-tested"}
      </p>
      {p.store_kind !== "opsx" && (
        <Note>
          On {p.server_name} in <span className="font-mono">{p.folder}/{p.name}</span> (root only). To copy it: <span className="font-mono">sudo tar -C {p.folder} -cf ~/{p.name}.tar {p.name} && sudo chown $USER ~/{p.name}.tar</span>, then scp or WinSCP. It needs no OpsX. Delete it there when you're done.
        </Note>
      )}
      <p className="text-xs text-muted-foreground">{p.encrypted
        ? "Using it without OpsX: README-RESTORE.md (plain) and APPLICATION.md.age (decrypt with your recovery key: contents, versions, compatibility and the commands for Linux and Windows)."
        : "Using it without OpsX: APPLICATION.md (contents, versions, compatibility, and the commands for Linux and Windows: zstd and tar, no key)."}</p>
      <div className="flex flex-wrap items-center gap-2">
        {p.store_kind === "opsx" && <Button size="sm" variant="outline" disabled={busy} onClick={() => void act(() => api.post(`/recovery/packages/${p.id}/verify`), "Integrity checked.")}>Check integrity now</Button>}
        {decider && p.store_kind === "opsx" && (
          <>
            <Input className="h-8 w-44" type="password" placeholder="Your password" value={pw} onChange={(e) => setPw(e.target.value)} aria-label="Password" />
            <Button size="sm" variant="outline" disabled={busy || !pw} onClick={() => void act(async () => {
              const r = await api.post<{ url: string }>(`/recovery/packages/${p.id}/download`, { password: pw });
              setPw("");
              window.location.assign(r.url);
            })}>Download (.tar)</Button>
          </>
        )}
        {decider && <Button size="sm" variant="ghost" disabled={busy} onClick={() => void act(() => api.post(`/recovery/packages/${p.id}/hold`, { held: !p.held }))}>{p.held ? "Release hold" : "Hold"}</Button>}
        {role === "admin" && !p.held && <Button size="sm" variant="ghost" className="text-status-bad" disabled={busy || !pw} onClick={() => void act(() => api.post(`/recovery/packages/${p.id}/delete`, { password: pw }), "Deleted.")}>Delete (password)</Button>}
      </div>
      {role !== "viewer" && (
        <Disclose title="Import a restore report (a restore done outside OpsX)">
          <div className="space-y-2 p-3 text-sm">
            <p className="text-muted-foreground">On the server you restored to: <span className="font-mono">opsx-restore report &lt;package&gt; --json</span>. Paste the output; it is kept as engineer-submitted evidence.</p>
            <textarea className="min-h-24 w-full rounded-md border bg-transparent p-2 font-mono text-xs" value={report} onChange={(e) => setReport(e.target.value)} aria-label="Report JSON" />
            <Button size="sm" disabled={busy || !report.trim()} onClick={() => void act(async () => {
              await api.post(`/recovery/packages/${p.id}/tests`, { report: JSON.parse(report) });
              setReport("");
            }, "Report imported.")}>Import</Button>
          </div>
        </Disclose>
      )}
    </div>
  );
}

// ---- Keys, stores, restore tool ---------------------------------------------------------------------------------------

export function KeysPanel() {
  const role = useAuth().me?.user.role;
  const d = useLoad(() => api.get<Setup>("/recovery/setup"), []);
  const { busy, err, msg, act } = useAct(d.reload);
  const [k, setK] = useState({ name: "", publicKey: "", role: "primary" });
  const [s, setS] = useState({ name: "", kind: "opsx", agentUrl: "", folder: "", offSite: false });
  const admin = role === "admin";
  const keys = (d.data?.keys ?? []).filter((x) => !x.retired_at);
  return (
    <Panel id="keys" title="Keys and stores" note="Packages are encrypted to your recovery keys; OpsX keeps only their public half. Stores are where packages go.">
      <ErrorBlock error={d.error} what="the set-up" />
      <ErrorBlock error={err} what="the change" />
      {msg && <Note>{msg}</Note>}
      {d.data && (
        <div className="grid gap-5 lg:grid-cols-2">
          <div className="space-y-2 text-sm">
            <p className="font-medium">Recovery keys</p>
            {!keys.length && <Note tone="warn">No key yet. On a computer you trust: <span className="font-mono">age-keygen -o primary.key</span>; keep the file offline (two copies, apart), and register the public key it prints (age1…) here. Add a break-glass key the same way.</Note>}
            <ul className="space-y-1">
              {keys.map((x) => (
                <li key={x.id} className="flex flex-wrap items-center gap-2">
                  <StatusBadge tone={x.role === "primary" ? "ok" : "info"} label={x.role === "primary" ? "primary" : "break-glass"} />
                  <span>{x.name}</span> <span className="font-mono text-xs text-muted-foreground">{x.public_key.slice(0, 16)}…</span>
                  {admin && <Button size="xs" variant="ghost" disabled={busy} onClick={() => void act(() => api.del(`/recovery/keys/${x.id}`))}>Retire</Button>}
                </li>
              ))}
            </ul>
            {admin && (
              <div className="flex flex-wrap gap-2">
                <Input className="h-8 w-40" placeholder="Name / who holds it" value={k.name} onChange={(e) => setK({ ...k, name: e.target.value })} />
                <Input className="h-8 min-w-60 flex-1 font-mono" placeholder="age1… (public key only)" value={k.publicKey} onChange={(e) => setK({ ...k, publicKey: e.target.value })} />
                <select className={fieldCls} value={k.role} onChange={(e) => setK({ ...k, role: e.target.value })} aria-label="Key role"><option value="primary">primary</option><option value="break_glass">break-glass</option></select>
                <Button size="sm" disabled={busy} onClick={() => void act(() => api.post("/recovery/keys", k), "Key added.")}>Add key</Button>
              </div>
            )}
          </div>
          <div className="space-y-2 text-sm">
            <p className="font-medium">Stores</p>
            <ul className="space-y-1">
              {d.data.stores.map((x) => (
                <li key={x.id} className="flex flex-wrap items-center gap-2">
                  <span>{x.name}</span>
                  <span className="text-muted-foreground">{x.kind === "opsx" ? `OpsX's volume, agents send to ${x.agent_url}` : `folder ${x.folder} on each server`}{x.off_site ? " · off-site" : " · not off-site"}</span>
                  {admin && <Button size="xs" variant="ghost" disabled={busy} onClick={() => void act(() => api.del(`/recovery/stores/${x.id}`))}>Remove</Button>}
                </li>
              ))}
            </ul>
            <p className="text-xs text-muted-foreground">OpsX's volume holds {bytes(d.data.storeUsedBytes)}. It lives with OpsX, so it is no disaster-recovery location for OpsX itself.</p>
            <p className="text-xs text-muted-foreground">{d.data.uploadUrl
              ? <>Servers upload packages to <span className="font-mono">{d.data.uploadUrl}</span> (upload only; the connection command in CloudShell lets connected servers reach it).</>
              : <>OpsX has no upload address, so Export can only keep packages on the server. On AWS, <span className="font-mono">opsxctl start</span> sets one on the private address (OPSX_AGENT_URL in deploy/.env).</>}</p>
            {admin && (
              <div className="flex flex-wrap gap-2">
                <Input className="h-8 w-36" placeholder="Name" value={s.name} onChange={(e) => setS({ ...s, name: e.target.value })} />
                <select className={fieldCls} value={s.kind} onChange={(e) => setS({ ...s, kind: e.target.value })} aria-label="Store kind"><option value="opsx">OpsX's volume</option><option value="folder">A folder on the servers</option></select>
                {s.kind === "opsx" ? <Input className="h-8 min-w-52 flex-1" placeholder="http://10.0.1.5:15180 (as agents reach OpsX)" value={s.agentUrl} onChange={(e) => setS({ ...s, agentUrl: e.target.value })} />
                  : <Input className="h-8 min-w-52 flex-1" placeholder="/mnt/opsx-backup" value={s.folder} onChange={(e) => setS({ ...s, folder: e.target.value })} />}
                <label className="flex items-center gap-1"><input type="checkbox" checked={s.offSite} onChange={(e) => setS({ ...s, offSite: e.target.checked })} /> off-site</label>
                <Button size="sm" disabled={busy} onClick={() => void act(() => api.post("/recovery/stores", s), "Store added. Run the agent install again on each server so it may send there.")}>Add store</Button>
              </div>
            )}
          </div>
          <div className="space-y-2 text-sm lg:col-span-2">
            <p className="font-medium">For a restore without OpsX</p>
            <p className="text-muted-foreground">Keep these with your recovery keys: the OpsX signing key proves a package came from this OpsX (key id {d.data.signingKey.keyId}), and the restore tool works with no OpsX at all.</p>
            <div className="flex flex-wrap gap-2">
              <CopyButton text={d.data.signingKey.pem} label="Copy the OpsX signing key" />
              <Button asChild size="sm" variant="outline"><a href="/api/recovery/tool" download="opsx-restore">Download opsx-restore</a></Button>
            </div>
          </div>
        </div>
      )}
    </Panel>
  );
}

// ---- Backup storage (S3, ADR-0016 amendment 4) -------------------------------------------------------------------------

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
          Run the connection command (Add connection) in AWS CloudShell and choose the bucket when it lists them. OpsX then registers and tests it by itself. If the roles exist already, an admin can also enter the bucket's name here.
        </EmptyNote>
      )}
      {s && admin && (
        <div className="mt-2 flex flex-wrap gap-2">
          <Input className="h-8 w-72 font-mono" placeholder={s.bucket ?? "bucket name"} aria-label="Bucket name" value={bucket} onChange={(e) => setBucket(e.target.value)} />
          <Button size="sm" disabled={busy || running || !bucket.trim()} onClick={() => void act(() => api.put("/recovery/storage", { bucket: bucket.trim() }), "Saved. The test is running.")}>
            {s.configured ? "Change and test" : "Save and test"}
          </Button>
          {s.configured && <Button size="sm" variant="outline" disabled={busy || running} onClick={() => void act(() => api.post("/recovery/storage/test", {}), "The test is running.")}>Test again</Button>}
          {s.configured && s.testData && <Button size="sm" variant="ghost" disabled={busy || running} onClick={() => void act(() => api.del("/recovery/storage/test-data"), "Test data removed.")}>Remove test data</Button>}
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
          {checks.length > 0 && (
            <ul className="divide-y rounded-lg border">
              {checks.map((c) => (
                <li key={c.name} className="flex items-start gap-2 px-3 py-2">
                  <StatusIcon tone={CHECK_TONE[c.state]} className="mt-0.5" />
                  <span className="min-w-56 font-medium">{c.name}</span>
                  <span className="text-muted-foreground">{c.detail}</span>
                </li>
              ))}
            </ul>
          )}
          {admin && s.testResult?.recovery && (
            <div className="space-y-2">
              <p className="font-medium">Check it without OpsX</p>
              <p className="text-muted-foreground">Paste this in AWS CloudShell. It uses your own AWS sign-in, not OpsX's roles, and reads the test repository with Restic. The password only opens this test repository.</p>
              <pre className="overflow-x-auto rounded-lg border bg-muted/40 p-3 font-mono text-xs">{s.testResult.recovery.command}</pre>
              <CopyButton text={s.testResult.recovery.command} label="Copy the command" />
            </div>
          )}
        </div>
      )}
    </Panel>
  );
}

// ---- Schedules ---------------------------------------------------------------------------------------------------------

export function SchedulesPanel() {
  const me = useAuth().me?.user;
  const d = useLoad(() => api.get<Array<Obj & { id: string; server: string; store: string; interval_hours: number; keep_last: number; enabled: boolean; approved_by: string | null; created_by: string | null; next_run_at: string | null; last_run_at: string | null }>>("/recovery/schedules"), []);
  const { busy, err, msg, act } = useAct(d.reload);
  const [pw, setPw] = useState("");
  const admin = me?.role === "admin";
  const decider = me?.role === "soc_lead" || admin;
  return (
    <Panel title="Backup policies" note="Each policy is approved once by a SOC lead or admin other than its creator; then every routine run goes ahead without a new approval. Scheduled backups never stop a service. Add one from an application's card.">
      <ErrorBlock error={d.error} what="the schedules" />
      <ErrorBlock error={err} what="the change" />
      {msg && <Note>{msg}</Note>}
      <ul className="divide-y text-sm">
        {(d.data ?? []).map((s) => (
          <li key={s.id} className="flex flex-wrap items-center gap-2 py-2">
            <StatusBadge tone={s.enabled ? "ok" : s.approved_by ? "unk" : "info"} label={s.enabled ? "On" : s.approved_by ? "Paused" : "Waiting for approval"} />
            <span className="font-medium">{s.server}{s.app ? ` · ${String(s.app)}` : " · whole server (older policy)"}</span>
            <span className="text-muted-foreground">{typeWord((s.options as Obj | undefined)?.backupType as string | undefined)} · every {s.interval_hours} h · keep {s.keep_last} · {s.store}{s.next_run_at ? ` · next ${when(s.next_run_at)}` : ""}{s.last_run_at ? ` · last ${agoText(s.last_run_at)}` : ""}</span>
            {!s.approved_by && decider && (s.created_by !== me?.name || admin) && (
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
}
export interface AppServer { serverId: string; serverName: string; customer?: string | null; environment: string | null; discoveredAt: string | null; exportsEnabled: boolean; busy: boolean; apps: AppRow[] }

/** Is the last backup older than its policy allows (two intervals), or a week without a policy? */
export const overdue = (a: AppRow) =>
  !!a.lastBackup && Date.now() - new Date(a.lastBackup.at).getTime() > (a.policy?.approved_at ? 2 * a.policy.interval_hours * 3_600_000 : 7 * 864e5);

export function AppsDashboard({ servers, reload }: { servers: AppServer[]; reload: () => void }) {
  const setup = useLoad(() => api.get<Setup>("/recovery/setup"), []);
  const s3 = setup.data?.s3 ?? null;
  const live = servers.some((s) => s.apps.some((a) => a.job && ["approved", "preparing", "running"].includes(a.job.state)));
  useEffect(() => {
    if (!live) return;
    const t = window.setInterval(reload, 5000);
    return () => window.clearInterval(t);
  }, [live, reload]);
  const shown = servers.filter((s) => s.apps.length).sort((a, b) => (a.customer ?? "~").localeCompare(b.customer ?? "~") || a.serverName.localeCompare(b.serverName));
  if (!shown.length)
    return <EmptyNote title="No application discovered yet">Set up the recovery agent on a server and run Discover (Servers, below); each application it finds gets a card here.</EmptyNote>;
  return (
    <div className="space-y-5">
      {shown.map((s) => (
        <section key={s.serverId} aria-label={s.serverName} className="space-y-2">
          <h2 className="flex flex-wrap items-baseline gap-2 font-heading text-base font-medium">
            {s.customer ? <span className="text-muted-foreground">{s.customer} ·</span> : null}{s.serverName}
            <span className="text-xs font-normal text-muted-foreground">discovered {agoText(s.discoveredAt) ?? "—"}{s.exportsEnabled ? "" : " · backups not enabled on this server yet (run the agent install again)"}</span>
          </h2>
          <ul className="grid gap-3 md:grid-cols-2 2xl:grid-cols-3">
            {s.apps.map((a) => (s3 ? <S3AppCard key={a.key} s={s} a={a} reload={reload} /> : <AppBackupCard key={a.key} s={s} a={a} reload={reload} />))}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** One application with backups in S3 (ADR-0016 amendment 4): Back up now · Schedule · Export · History. */
function S3AppCard({ s, a, reload }: { s: AppServer; a: AppRow; reload: () => void }) {
  const role = useAuth().me?.user.role ?? "viewer";
  const { busy, err, msg, act } = useAct(reload);
  const [view, setView] = useState<"none" | "backup" | "schedule" | "export" | "history">("none");
  const [type, setType] = useState("complete");
  const [pw, setPw] = useState("");
  const [f, setF] = useState({ intervalHours: 24, keepLast: 7 });
  const last = a.lastBackup;
  const job = a.job;
  const p = (job?.progress ?? {}) as Obj;
  const engineer = role !== "viewer";
  const admin = role === "admin";
  const [word, tone]: [string, Tone] = !last ? ["No backup yet", "unk"] : overdue(a) ? [`Last backup ${agoText(last.at)}: overdue`, "warn"] : evidence({ status: last.status, store_kind: last.storeKind });
  const toggle = (v: typeof view) => setView(view === v ? "none" : v);
  const blocked = s.busy ? "A backup is running on this server: one at a time." : !s.exportsEnabled ? "Backups aren't enabled on this server yet: run the connection command once." : undefined;
  return (
    <li className="flex flex-col gap-3 rounded-xl border bg-card p-4 text-sm">
      <div>
        <p className="flex flex-wrap items-center gap-2 font-medium">{a.name}{a.version && <span className="text-xs font-normal text-muted-foreground">{a.version}</span>}</p>
        <p className="text-xs text-muted-foreground">{SUPPORT[a.support] ?? a.support}{a.bytes != null ? ` · about ${bytes(a.bytes)}` : ""}</p>
      </div>
      <StatusBadge tone={tone} label={word} />
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
        <dt className="text-muted-foreground">Last backup</dt>
        <dd>{last ? `${when(last.at)} · ${typeWord(last.backupType)} · ${bytes(last.bytes)}${last.dataAdded != null ? `, ${bytes(last.dataAdded)} new` : ""}` : "—"}</dd>
        <dt className="text-muted-foreground">In S3</dt>
        <dd>{a.repo?.storedBytes != null ? `${bytes(a.repo.storedBytes)} for ${a.packages} backup${a.packages === 1 ? "" : "s"} (compressed, deduplicated)` : a.packages ? `${a.packages} backup${a.packages === 1 ? "" : "s"}; size measured at the next upkeep` : "nothing yet"}{a.repo?.checkOk === false ? " · repository check failed" : ""}</dd>
        <dt className="text-muted-foreground">Schedule</dt>
        <dd>{!a.policy ? "none" : !a.policy.approved_at ? "waiting for approval" : !a.policy.enabled ? "paused" : `every ${a.policy.interval_hours} h, keep ${a.policy.keep_last} · next ${when(a.policy.next_run_at)}`}</dd>
      </dl>
      {job && (
        <p className="flex flex-wrap items-center gap-2 text-xs" role="status">
          <StatusBadge tone={(STATE[job.state] ?? [job.state, "unk"])[1]} label={(STATE[job.state] ?? [job.state])[0]} />
          {p.bytesIn != null && <span className="tabular-nums">{bytes(Number(p.bytesIn))} read{p.rate ? ` · ${bytes(Number(p.rate))}/s` : ""}{p.component ? ` · ${String(p.component)}` : ""}</span>}
          {job.state === "pending_approval" && <span className="text-muted-foreground">a SOC lead or admin approves it under Backup requests</span>}
        </p>
      )}
      <ErrorBlock error={err} what="the backup" />
      {msg && <Note>{msg}</Note>}
      <div className="mt-auto flex flex-wrap gap-2">
        {engineer && <Button size="sm" disabled={busy || !!job || !!blocked} title={blocked} aria-expanded={view === "backup"} onClick={() => toggle("backup")}>Back up now</Button>}
        {admin && !a.policy && <Button size="sm" variant="outline" disabled={busy} aria-expanded={view === "schedule"} onClick={() => toggle("schedule")}>Schedule</Button>}
        <Button size="sm" variant="outline" disabled={!a.packages} aria-expanded={view === "export"} onClick={() => toggle("export")}>Export</Button>
        <Button size="sm" variant="ghost" disabled={!a.packages} aria-expanded={view === "history"} onClick={() => toggle("history")}>History</Button>
      </div>
      {view === "backup" && (
        <form className="flex flex-wrap items-end gap-2 rounded-lg border p-3" onSubmit={(e) => {
          e.preventDefault();
          void act(async () => {
            const r = await api.post<{ note: string }>("/recovery/apps/backup", { serverId: s.serverId, appKey: a.key, backupType: type, ...(admin ? { password: pw } : {}) });
            setPw("");
            setView("none");
            return r;
          }, "Requested: the card shows the progress.");
        }}>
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

function AppBackupCard({ s, a, reload }: { s: AppServer; a: AppRow; reload: () => void }) {
  const role = useAuth().me?.user.role ?? "viewer";
  const setup = useLoad(() => api.get<Setup>("/recovery/setup"), []);
  const { busy, err, msg, act } = useAct(reload);
  const [view, setView] = useState<"none" | "export" | "schedule" | "history">("none");
  const [note, setNote] = useState<string | null>(null);
  const [f, setF] = useState({ storeId: "", intervalHours: 24, keepLast: 7 });
  const [x, setX] = useState({ destination: "opsx", encrypted: true, acknowledge: false, password: "" });
  const last = a.lastBackup;
  const [word, tone]: [string, Tone] = !last ? ["No backup yet", "unk"] : overdue(a) ? [`Last backup ${agoText(last.at)}: overdue`, "warn"] : evidence({ status: last.status, store_kind: last.storeKind });
  const job = a.job;
  const p = (job?.progress ?? {}) as Obj;
  const stores = setup.data?.stores ?? [];
  const engineer = role !== "viewer";
  const admin = role === "admin";
  const hasKeys = !!setup.data?.keys.some((k) => !k.retired_at && k.role === "primary");
  const lab = s.environment === "lab";
  const canReceive = !!setup.data?.uploadUrl;
  // What the form offers: encryption needs a recovery key; without one only an admin's lab export can go ahead.
  const plain = !x.encrypted;
  const dest = canReceive ? x.destination : "server";
  const ready = (plain ? admin && lab && x.acknowledge : hasKeys) && (!admin || !!x.password);
  return (
    <li className="flex flex-col gap-3 rounded-xl border bg-card p-4 text-sm">
      <div>
        <p className="flex flex-wrap items-center gap-2 font-medium">{a.name}{a.version && <span className="text-xs font-normal text-muted-foreground">{a.version}</span>}</p>
        <p className="text-xs text-muted-foreground">{SUPPORT[a.support] ?? a.support}{a.bytes != null ? ` · about ${bytes(a.bytes)}` : ""}</p>
      </div>
      <StatusBadge tone={tone} label={word} />
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
        <dt className="text-muted-foreground">Last backup</dt><dd>{last ? `${when(last.at)} · ${bytes(last.bytes)}` : "—"}</dd>
        <dt className="text-muted-foreground">Stored</dt><dd>{a.packages ? `${bytes(a.storageBytes)} in ${a.packages} backup${a.packages === 1 ? "" : "s"}` : "nothing"}</dd>
        <dt className="text-muted-foreground">Schedule</dt>
        <dd>{!a.policy ? "none" : !a.policy.approved_at ? "waiting for approval" : !a.policy.enabled ? "paused" : `every ${a.policy.interval_hours} h, keep ${a.policy.keep_last} · next ${when(a.policy.next_run_at)}`}</dd>
      </dl>
      {job && (
        <p className="flex flex-wrap items-center gap-2 text-xs" role="status">
          <StatusBadge tone={(STATE[job.state] ?? [job.state, "unk"])[1]} label={(STATE[job.state] ?? [job.state])[0]} />
          {p.bytesIn != null && <span className="tabular-nums">{bytes(Number(p.bytesIn))} read{p.rate ? ` · ${bytes(Number(p.rate))}/s` : ""}</span>}
          {job.state === "pending_approval" && <span className="text-muted-foreground">a SOC lead or admin approves it under Backup requests</span>}
        </p>
      )}
      <ErrorBlock error={err} what="the backup" />
      {msg && <Note>{msg}</Note>}
      {note && <Note>{note}</Note>}
      {last && (
        <p className="text-xs text-muted-foreground">
          {!last.encrypted && <span className="font-medium text-status-bad">Not encrypted · </span>}
          {last.storeKind === "opsx"
            ? last.expiresAt ? `In OpsX until ${when(last.expiresAt)}${last.downloadedAt ? " (downloaded)" : ""}, then deleted.` : "In OpsX."
            : <>On the server: <span className="font-mono">{last.folder}/{last.name}</span></>}
        </p>
      )}
      <div className="mt-auto flex flex-wrap gap-2">
        {engineer && (
          <Button size="sm" disabled={busy || !!job || s.busy || !s.exportsEnabled} aria-expanded={view === "export"}
            title={s.busy ? "A backup is running on this server: one at a time." : !s.exportsEnabled ? "Backups aren't enabled on this server yet: run the connection command there again." : undefined}
            onClick={() => setView(view === "export" ? "none" : "export")}>
            Export
          </Button>
        )}
        <Button size="sm" variant="outline" disabled={!a.packages} onClick={() => setView(view === "history" ? "none" : "history")} aria-expanded={view === "history"}>Download and history</Button>
        {admin && !a.policy && <Button size="sm" variant="ghost" disabled={busy} onClick={() => setView(view === "schedule" ? "none" : "schedule")} aria-expanded={view === "schedule"}>Schedule…</Button>}
      </div>
      {view === "export" && (
        <form className="space-y-3 rounded-lg border p-3" onSubmit={(e) => {
          e.preventDefault();
          void act(async () => {
            setNote((await api.post<{ note: string }>("/recovery/apps/export", { serverId: s.serverId, appKey: a.key, ...x, destination: dest })).note);
            setX({ ...x, password: "", acknowledge: false });
            setView("none");
          });
        }}>
          <fieldset className="space-y-1">
            <legend className="text-xs font-medium">Where the package goes</legend>
            <label className="flex items-start gap-2 text-xs">
              <input type="radio" name={`dest-${a.key}`} className="mt-0.5" checked={dest === "opsx"} disabled={!canReceive} onChange={() => setX({ ...x, destination: "opsx" })} />
              <span>Download it from OpsX. <span className="text-muted-foreground">{canReceive ? "Kept in OpsX until 24 hours after the download (7 days at most), then deleted." : "Not possible yet: OpsX has no upload address (Advanced › Storage)."}</span></span>
            </label>
            <label className="flex items-start gap-2 text-xs">
              <input type="radio" name={`dest-${a.key}`} className="mt-0.5" checked={dest === "server"} onChange={() => setX({ ...x, destination: "server" })} />
              <span>Keep it on the server. <span className="text-muted-foreground">In {setup.data?.serverFolder ?? "the agent's folder"} (root only); you copy it from there.</span></span>
            </label>
          </fieldset>
          <fieldset className="space-y-1">
            <legend className="text-xs font-medium">Encryption</legend>
            <label className="flex items-start gap-2 text-xs">
              <input type="radio" name={`enc-${a.key}`} className="mt-0.5" checked={x.encrypted} onChange={() => setX({ ...x, encrypted: true, acknowledge: false })} />
              <span>Encrypted for your recovery keys. <span className="text-muted-foreground">{hasKeys ? "Only your private key opens it." : "No recovery key yet: add one in Advanced › Keys."}</span></span>
            </label>
            {lab && admin && (
              <label className="flex items-start gap-2 text-xs">
                <input type="radio" name={`enc-${a.key}`} className="mt-0.5" checked={!x.encrypted} onChange={() => setX({ ...x, encrypted: false })} />
                <span>Not encrypted. <span className="text-muted-foreground">Lab servers only; secrets are never included.</span></span>
              </label>
            )}
          </fieldset>
          {plain && (
            <div role="alert" className="space-y-2 rounded-md border border-status-bad/50 bg-status-bad/5 p-2 text-xs">
              <p className="flex items-start gap-2 font-medium"><StatusIcon tone="bad" className="mt-0.5" /> This package won't be encrypted.</p>
              <p>Anyone who gets its files can read everything in them: configuration, data and logs of {a.name}. Keep it off shared drives and delete it when you're done. Recorded in the audit log under your name.</p>
              <label className="flex items-start gap-2"><input type="checkbox" className="mt-0.5" checked={x.acknowledge} onChange={(e) => setX({ ...x, acknowledge: e.target.checked })} /> I understand, and I authorize this export without encryption.</label>
            </div>
          )}
          <div className="flex flex-wrap items-end gap-2">
            {admin && <Input className="h-8 w-44" type="password" placeholder="Your password" autoComplete="current-password" value={x.password} onChange={(e) => setX({ ...x, password: e.target.value })} aria-label="Password" />}
            <Button size="sm" type="submit" disabled={busy || !ready}>Export</Button>
            <Button size="sm" type="button" variant="ghost" onClick={() => setView("none")}>Cancel</Button>
          </div>
          {!admin && <p className="text-xs text-muted-foreground">A SOC lead or admin approves it under Backup requests.</p>}
        </form>
      )}
      {view === "schedule" && (
        <div className="space-y-2 rounded-lg border p-3">
          <p className="text-xs text-muted-foreground">A backup policy for {a.name}: another SOC lead or admin approves it once; then its scheduled runs and Export need no further approval. It never stops a service; secrets still need an approval each time. Scheduled packages are always encrypted.</p>
          <div className="flex flex-wrap items-end gap-2">
            <select className={fieldCls} value={f.storeId} onChange={(e) => setF({ ...f, storeId: e.target.value })} aria-label="Store">
              <option value="">Store…</option>
              {stores.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
            <label className="flex items-center gap-1">every <Input type="number" className="h-8 w-20" value={f.intervalHours} min={1} max={720} onChange={(e) => setF({ ...f, intervalHours: Number(e.target.value) })} /> h</label>
            <label className="flex items-center gap-1">keep <Input type="number" className="h-8 w-20" value={f.keepLast} min={1} max={365} onChange={(e) => setF({ ...f, keepLast: Number(e.target.value) })} /></label>
            <Button size="sm" disabled={busy || !f.storeId} onClick={() => void act(async () => {
              await api.post("/recovery/schedules", { serverId: s.serverId, appKey: a.key, ...f, options: {} });
              setView("none");
            }, "Policy created: it runs once another SOC lead or admin approves it (Backup policies, below).")}>Create policy</Button>
          </div>
          {setup.data && !stores.length && <p className="text-xs text-status-warn">No store yet: an admin adds one under Settings.</p>}
        </div>
      )}
      {view === "history" && <PackagesPanel serverId={s.serverId} appKey={a.key} bare />}
    </li>
  );
}
