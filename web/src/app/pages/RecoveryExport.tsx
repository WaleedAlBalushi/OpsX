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

// Recovery exports, packages, restores, schedules and keys (ADR-0016, P6.3–P6.7). Owner API: /api/recovery/*.
// One flow per server: choose what goes in → preview (size, risks, downtime, compatibility) → request → a SOC lead or
// admin other than you approves → live progress → package (integrity L1) → restore test (L3/L4). "Recoverable" needs
// L4 on a package whose files still pass L1. Nothing here decrypts a package: OpsX never holds a private key.

type Obj = Record<string, unknown>;
export interface PackageRow {
  id: string; name: string; server_id: string | null; server_name: string; state: string; bytes: string | number; files: number; created_at: string;
  integrity_at: string | null; integrity_ok: boolean | null; integrity_detail: string | null; held: boolean; deleted_at: string | null;
  store: string; store_kind: string; off_site: boolean; folder: string | null; level: number | null;
  last_test: { level: number; summary: string; at: string; via: string; destination: string | null } | null;
  components: Array<{ name: string; adapter: string; bytes: number }>;
}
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
  stores: Array<{ id: string; name: string; kind: string; agent_url: string | null; folder: string | null; off_site: boolean }>;
  signingKey: { pem: string; keyId: string }; storeUsedBytes: number;
}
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

/** Evidence of one package, in words: L4 recoverable … L0 stored. */
export function evidence(p: Pick<PackageRow, "integrity_ok" | "level" | "store_kind" | "state">): [string, Tone] {
  if (p.integrity_ok === false) return ["Damaged: failed its integrity check", "bad"];
  if (p.state !== "complete") return ["Incomplete package", "warn"];
  if (p.level === 4 && (p.integrity_ok || p.store_kind !== "opsx")) return ["L4 · restore and application checks passed", "ok"];
  if (p.level === 3) return ["L3 · restored, application checks not all passed", "warn"];
  if (p.level === 2) return ["L2 · decrypted, nothing restored yet", "warn"];
  if (p.integrity_ok) return ["L1 · intact, never restore-tested", "info"];
  return ["L0 · stored, not checked yet", "unk"];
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
    <Panel title="Exports and restores" note="Requests, approvals and live progress. The page follows a running job by itself.">
      <ErrorBlock error={d.error} what="the jobs" />
      <ErrorBlock error={err} what="the action" />
      {!d.data && !d.error && <LoadingBlock rows={3} />}
      {d.data && rows.length === 0 && <p className="text-sm text-muted-foreground">No export or restore yet.</p>}
      <ul className="divide-y">
        {rows.slice(0, 30).map((j) => {
          const [word, tone] = STATE[j.state] ?? [j.state, "unk"];
          const p = (j.progress ?? {}) as Obj;
          return (
            <li key={j.id} className="space-y-1 py-3 text-sm">
              <p className="flex flex-wrap items-center gap-2">
                <StatusBadge tone={tone} label={word} />
                <span className="font-medium">{j.kind === "export" ? "Export" : "Restore"} · {j.server_name}</span>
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
                {["waiting", "interrupted"].includes(j.state) && <Button size="sm" disabled={busy} onClick={() => void act(() => api.post(`/recovery/jobs/${j.id}/continue`))}>Continue</Button>}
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

export function PackagesPanel({ serverId, servers: given }: { serverId?: string; servers?: Array<{ id: string; name: string; configured: boolean }> }) {
  const me = useAuth().me?.user;
  const sv = useLoad(() => (given ? Promise.resolve(null) : api.get<{ servers: Array<{ id: string; name: string; configured: boolean }> }>("/recovery/servers")), [given]);
  const servers = given ?? sv.data?.servers ?? [];
  const d = useLoad(() => api.get<PackageRow[]>(`/recovery/packages${serverId ? `?serverId=${serverId}` : ""}`), [serverId]);
  const { busy, err, msg, act } = useAct(d.reload);
  const [open, setOpen] = useState<string | null>(null);
  const rows = (d.data ?? []).filter((p) => !p.deleted_at);
  return (
    <Panel title="Packages" note="Each package: where it is, whether its files are intact (L1), and what restore tests proved (L2–L4).">
      <ErrorBlock error={d.error} what="the packages" />
      <ErrorBlock error={err} what="the action" />
      {msg && <Note>{msg}</Note>}
      {!d.data && !d.error && <LoadingBlock rows={3} />}
      {d.data && rows.length === 0 && <EmptyNote title="No package yet">Export a server to create the first one.</EmptyNote>}
      <ul className="divide-y">
        {rows.map((p) => {
          const [word, tone] = evidence(p);
          return (
            <li key={p.id} className="py-3 text-sm">
              <button type="button" className="flex w-full flex-wrap items-center gap-2 text-left" onClick={() => setOpen(open === p.id ? null : p.id)} aria-expanded={open === p.id}>
                <StatusBadge tone={tone} label={word} />
                <span className="font-medium">{p.server_name}</span>
                <span className="text-muted-foreground">{when(p.created_at)} · {bytes(p.bytes)} · {p.store}{p.store_kind === "opsx" && !p.off_site ? " (not off-site)" : ""}{p.held ? " · on hold" : ""}</span>
              </button>
              {open === p.id && <PackageActions p={p} servers={servers} busy={busy} act={act} role={me?.role ?? "viewer"} />}
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}

function PackageActions({ p, servers, busy, act, role }: { p: PackageRow; servers: Array<{ id: string; name: string; configured: boolean }>; busy: boolean; act: (f: () => Promise<unknown>, done?: string) => Promise<void>; role: string }) {
  const [pw, setPw] = useState("");
  const [dest, setDest] = useState("");
  const [reason, setReason] = useState("");
  const [moveAside, setMoveAside] = useState(false);
  const [start, setStart] = useState(false);
  const [report, setReport] = useState("");
  const decider = role === "soc_lead" || role === "admin";
  return (
    <div className="mt-2 space-y-3 rounded-xl border bg-card p-3">
      <p className="text-xs text-muted-foreground">
        <span className="font-mono">{p.name}</span> · {p.files} files · {p.components.map((c) => `${c.name} ${bytes(c.bytes)}`).join(", ")}
        {p.integrity_detail ? ` · integrity: ${p.integrity_detail} (${agoText(p.integrity_at) ?? "—"})` : ""}
        {p.last_test ? ` · last test: ${p.last_test.summary.replace("_", " ")} on ${p.last_test.destination ?? "?"} (${p.last_test.via === "opsx" ? "run by OpsX" : "report imported"}) ${agoText(p.last_test.at)}` : " · never restore-tested"}
      </p>
      {p.store_kind !== "opsx" && <Note>This package is in {p.folder} on {p.server_name}. Copy that folder anywhere; restore with the tool from Keys and stores (Download opsx-restore).</Note>}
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
        <Disclose title="Restore to a connected server">
          <div className="space-y-2 p-3 text-sm">
            <p className="text-muted-foreground">The destination's agent fetches the package, checks its signature and every file, and restores with the package's own tool. Nothing existing is overwritten. The recovery key must be on the destination in /etc/opsx/recovery-keys/ (OpsX never holds it).</p>
            <div className="flex flex-wrap items-end gap-2">
              <select className={fieldCls} value={dest} onChange={(e) => setDest(e.target.value)} aria-label="Destination">
                <option value="">Destination…</option>
                {servers.filter((s) => s.configured).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
              <label className="flex items-center gap-1"><input type="checkbox" checked={moveAside} onChange={(e) => setMoveAside(e.target.checked)} /> move existing folders aside</label>
              <label className="flex items-center gap-1"><input type="checkbox" checked={start} onChange={(e) => setStart(e.target.checked)} /> start services after</label>
              <Input className="h-8 min-w-60 flex-1" placeholder="Why (e.g. restore test before the move)" value={reason} onChange={(e) => setReason(e.target.value)} />
              <Button size="sm" disabled={busy || !dest || reason.trim().length < 5} onClick={() => void act(() => api.post("/recovery/restores", { packageId: p.id, serverId: dest, moveAside, start, reason }), "Restore requested: another SOC lead or admin approves it.")}>Request restore</Button>
            </div>
            <p className="text-xs text-muted-foreground">On the destination, once: <span className="font-mono">sudo install -d -m 700 /etc/opsx/recovery-keys && sudo install -m 600 /dev/stdin /etc/opsx/recovery-keys/primary.key</span> (paste the key, then Ctrl+D).</p>
          </div>
        </Disclose>
      )}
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

// ---- Schedules ---------------------------------------------------------------------------------------------------------

export function SchedulesPanel({ servers }: { servers: Array<{ id: string; name: string; configured: boolean }> }) {
  const me = useAuth().me?.user;
  const d = useLoad(() => api.get<Array<Obj & { id: string; server: string; store: string; interval_hours: number; keep_last: number; enabled: boolean; approved_by: string | null; created_by: string | null; next_run_at: string | null; last_run_at: string | null }>>("/recovery/schedules"), []);
  const setup = useLoad(() => api.get<Setup>("/recovery/setup"), []);
  const { busy, err, msg, act } = useAct(d.reload);
  const [f, setF] = useState({ serverId: "", storeId: "", intervalHours: 24, keepLast: 7 });
  const [pw, setPw] = useState("");
  const admin = me?.role === "admin";
  const decider = me?.role === "soc_lead" || admin;
  return (
    <Panel title="Scheduled backups" note="Each schedule is approved once by a SOC lead or admin other than its creator; then every run goes ahead without a new approval. Scheduled exports never stop a service.">
      <ErrorBlock error={d.error} what="the schedules" />
      <ErrorBlock error={err} what="the change" />
      {msg && <Note>{msg}</Note>}
      <ul className="divide-y text-sm">
        {(d.data ?? []).map((s) => (
          <li key={s.id} className="flex flex-wrap items-center gap-2 py-2">
            <StatusBadge tone={s.enabled ? "ok" : s.approved_by ? "unk" : "info"} label={s.enabled ? "On" : s.approved_by ? "Paused" : "Waiting for approval"} />
            <span className="font-medium">{s.server}</span>
            <span className="text-muted-foreground">every {s.interval_hours} h · keep {s.keep_last} · {s.store}{s.next_run_at ? ` · next ${when(s.next_run_at)}` : ""}{s.last_run_at ? ` · last ${agoText(s.last_run_at)}` : ""}</span>
            {!s.approved_by && decider && s.created_by !== me?.name && (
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
      {d.data && !d.data.length && <p className="text-sm text-muted-foreground">No schedule yet.</p>}
      {admin && (
        <div className="mt-3 flex flex-wrap items-end gap-2 text-sm">
          <select className={fieldCls} value={f.serverId} onChange={(e) => setF({ ...f, serverId: e.target.value })} aria-label="Server"><option value="">Server…</option>{servers.filter((s) => s.configured).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
          <select className={fieldCls} value={f.storeId} onChange={(e) => setF({ ...f, storeId: e.target.value })} aria-label="Store"><option value="">Store…</option>{(setup.data?.stores ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
          <label className="flex items-center gap-1">every <Input type="number" className="h-8 w-20" value={f.intervalHours} min={1} max={720} onChange={(e) => setF({ ...f, intervalHours: Number(e.target.value) })} /> h</label>
          <label className="flex items-center gap-1">keep <Input type="number" className="h-8 w-20" value={f.keepLast} min={1} max={365} onChange={(e) => setF({ ...f, keepLast: Number(e.target.value) })} /></label>
          <Button size="sm" disabled={busy || !f.serverId || !f.storeId} onClick={() => void act(() => api.post("/recovery/schedules", { ...f, options: {} }), "Schedule created: it runs once another SOC lead or admin approves it.")}>Add schedule</Button>
        </div>
      )}
    </Panel>
  );
}
