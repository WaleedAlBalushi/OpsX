import { useEffect, useState } from "react";
import { Archive, Cloud, Fingerprint, KeyRound, Radar, ShieldCheck, Trash2, Wrench } from "lucide-react";
import { api } from "../../api";
import { useAuth } from "../../auth";
import { useLoad } from "../../ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { ErrorBlock, LoadingBlock } from "../page";
import { agoText, StatusIcon, type Tone } from "../status";
import { CopyButton, fieldCls } from "../pages/SplunkConfig";
import { bytes, KeyGenerator, Obsolete, useAct, type Setup, type StorageCheck, type StorageView } from "../pages/RecoveryExport";
import { Box, Drawer, Facts, Pill, TwoStacks } from "../workspace";
import type { Workspace } from "./types";

// Recovery › Settings (final improvements part 3): one box per concern, each with its state and its actions: where
// backups go (S3), whether that storage is healthy, repository upkeep, recovery keys, repositories no longer used,
// discovery and program signatures. Destructive actions are red, ask first and need a password where the server says so.
// All controls and safeguards are the same as before (admin-only where they were, passwords, retention, escrow).

const CHECK_TONE: Record<StorageCheck["state"], Tone> = { ok: "ok", warn: "warn", fail: "bad" };

export function SettingsView({ w, reload }: { w: Workspace; reload: () => void }) {
  const admin = useAuth().me?.user.role === "admin";
  const st = useLoad(() => api.get<StorageView>("/recovery/storage"), []);
  const setup = useLoad(() => api.get<Setup>("/recovery/setup"), []);
  const running = st.data?.testState === "running";
  useEffect(() => {
    if (!running) return;
    const t = setInterval(st.reload, 3000);
    return () => clearInterval(t);
  }, [running, st.reload]);
  if (st.error) return <ErrorBlock error={st.error} what="the backup storage" />;
  if (!st.data) return <LoadingBlock rows={6} />;
  const s = st.data;
  return (
    <TwoStacks
      wide="even"
      left={
        <>
          <StorageBox s={s} admin={admin} reload={st.reload} running={running} />
          <HealthBox s={s} admin={admin} />
          <UpkeepBox s={s} admin={admin} reload={st.reload} />
          {(s.obsolete ?? []).length > 0 && (
            <Box icon={Archive} accent="neutral" title="Repositories no longer used" status={<Pill tone="warn">{s.obsolete!.length}</Pill>} sub="Their item isn't in the newest discovery. Kept until an admin removes one; OpsX removes it only after proving every file is in a newer backup." tone="warn">
              <div className="legacy"><Obsolete list={s.obsolete!} admin={admin} reload={st.reload} /></div>
            </Box>
          )}
        </>
      }
      right={
        <>
          <KeysBox setup={setup.data ?? null} error={setup.error} admin={admin} reload={() => { setup.reload(); reload(); }} />
          <DiscoveryBox w={w} reload={reload} />
          <SignaturesBox admin={admin} />
        </>
      }
    />
  );
}

function StorageBox({ s, admin, reload, running }: { s: StorageView; admin: boolean; reload: () => void; running: boolean }) {
  const { busy, err, msg, act } = useAct(reload);
  const [change, setChange] = useState(false);
  const [bucket, setBucket] = useState("");
  const state: [Tone, string] = !s.configured ? ["unk", "Not connected"] : running ? ["info", "Testing…"] : s.testState === "passed" ? ["ok", "Tested"] : s.testState === "failed" ? ["bad", "Test failed"] : ["unk", "Not tested"];
  return (
    <Box icon={Cloud} accent="storage" title="S3 storage" status={<Pill tone={state[0]}>{state[1]}</Pill>} sub="Backups go from each server straight to this bucket, encrypted by Restic"
      action={admin && s.configured ? (
        <>
          <Button size="sm" variant="outline" disabled={busy || running} onClick={() => void act(() => api.post("/recovery/storage/test", {}), "The test is running.")}>Test again</Button>
          <Button size="sm" variant="ghost" onClick={() => setChange(true)}>Change bucket</Button>
        </>
      ) : undefined}>
      {!s.configured ? (
        <p className="text-sm text-muted-foreground">Run the connection command (Add connection) in AWS CloudShell and choose the bucket when it lists them. OpsX then registers and tests it.</p>
      ) : (
        <Facts cols={2} items={[
          { label: "Bucket", value: s.bucket, mono: true },
          { label: "Region", value: s.region },
          { label: "AWS account", value: s.accountId, mono: true },
          { label: "Last test", value: s.testedAt ? agoText(s.testedAt) : "never" },
        ]} />
      )}
      {s.stale && <p className="mt-3 text-xs text-status-warn">The last test stopped without an answer (OpsX restarted?). Run it again.</p>}
      {msg && <p className="mt-3 text-xs text-muted-foreground">{msg}</p>}
      <ErrorBlock error={err} what="the change" />
      {s.testData && admin && (
        <div className="mt-3 flex items-center justify-between gap-3 border-t pt-3 text-xs">
          <span className="text-muted-foreground">The storage test left its test repository in the bucket.</span>
          <Button size="xs" variant="outline" className="text-status-bad" disabled={busy || running} onClick={() => { if (window.confirm("Delete the storage test's data from the bucket? Backups aren't touched.")) void act(() => api.del("/recovery/storage/test-data"), "Test data removed."); }}><Trash2 /> Remove test data</Button>
        </div>
      )}
      <Drawer open={change} onOpenChange={setChange} title="Use another bucket" description="Repositories made in the current bucket stay where they are. The new bucket needs OpsX's roles first: run the connection command and choose it there." size="md">
        <div className="space-y-3 text-sm">
          <Input className="h-9 font-mono" placeholder={s.bucket ?? "bucket name"} aria-label="Bucket name" value={bucket} onChange={(e) => setBucket(e.target.value)} />
          <Button disabled={busy || running || !bucket.trim()} onClick={() => void act(() => api.put("/recovery/storage", { bucket: bucket.trim() }), "Saved. The test is running.").then(() => setChange(false))}>Save and test</Button>
        </div>
      </Drawer>
    </Box>
  );
}

function HealthBox({ s, admin }: { s: StorageView; admin: boolean }) {
  const [cmd, setCmd] = useState(false);
  const checks = [...(s.testResult?.checks ?? [])].sort((a, b) => ["fail", "warn", "ok"].indexOf(a.state) - ["fail", "warn", "ok"].indexOf(b.state));
  if (!s.configured) return null;
  const n = (k: StorageCheck["state"]) => checks.filter((c) => c.state === k).length;
  return (
    <Box icon={ShieldCheck} accent="backup" title="Storage health and verification" status={checks.length ? <Pill tone={n("fail") ? "bad" : n("warn") ? "warn" : "ok"}>{n("ok")}/{checks.length} checks pass</Pill> : undefined}
      sub="Versioning, Object Lock, encryption, public access and OpsX's write and read roles"
      action={admin && s.testResult?.recovery ? <Button size="sm" variant="ghost" onClick={() => setCmd(true)}>Check without OpsX</Button> : undefined}>
      {checks.length ? (
        <ul className="divide-y overflow-hidden rounded-xl border bg-card text-sm">
          {checks.map((c) => (
            <li key={c.name} className="grid grid-cols-[auto_minmax(0,11rem)_minmax(0,1fr)] items-start gap-2.5 px-3 py-2">
              <StatusIcon tone={CHECK_TONE[c.state]} className="mt-0.5" />
              <span className={cn("font-medium", c.state !== "ok" && "text-foreground")}>{c.name}</span>
              <span className="text-muted-foreground">{c.detail}</span>
            </li>
          ))}
        </ul>
      ) : <p className="text-sm text-muted-foreground">Not tested yet.</p>}
      <Drawer open={cmd} onOpenChange={setCmd} title="Check the storage without OpsX" description="With your own AWS sign-in in CloudShell, not OpsX's roles, this reads the test repository with Restic. The password only opens the test repository." size="lg">
        {s.testResult?.recovery && (
          <div className="space-y-2">
            <pre className="overflow-x-auto rounded-lg border bg-background p-3 font-mono text-xs">{s.testResult.recovery.command}</pre>
            <CopyButton text={s.testResult.recovery.command} label="Copy the command" />
          </div>
        )}
      </Drawer>
    </Box>
  );
}

function UpkeepBox({ s, admin, reload }: { s: StorageView; admin: boolean; reload: () => void }) {
  const { busy, err, msg, act } = useAct(reload);
  if (!s.usage) return null;
  const u = s.usage;
  return (
    <Box icon={Wrench} accent="neutral" title="Repository maintenance" sub="Daily upkeep: prune what retention allows, check each repository, measure storage"
      action={admin ? <Button size="sm" variant="outline" disabled={busy} onClick={() => void act(() => api.post("/recovery/storage/maintain", {}), "Upkeep runs now: prune, check and statistics per repository.")}>Run upkeep now</Button> : undefined}>
      <Facts cols={4} items={[
        { label: "Stored in S3", value: bytes(u.storedBytes) },
        { label: "Backed-up data", value: bytes(u.logicalBytes) },
        { label: "Backups", value: `${u.backups} in ${u.repositories} repos` },
        { label: "Estimated", value: `$${u.monthlyCost.toFixed(2)}/month`, title: `S3 Standard at $${u.priceGbMonth}/GB-month; requests and downloads not included` },
      ]} />
      {msg && <p className="mt-3 text-xs text-muted-foreground">{msg}</p>}
      <ErrorBlock error={err} what="the upkeep" />
    </Box>
  );
}

function KeysBox({ setup, error, admin, reload }: { setup: Setup | null; error: unknown; admin: boolean; reload: () => void }) {
  const { busy, err, msg, act } = useAct(reload);
  const [adv, setAdv] = useState(false);
  const [k, setK] = useState({ name: "", publicKey: "", role: "primary" });
  const keys = (setup?.keys ?? []).filter((x) => !x.retired_at);
  const primary = keys.some((x) => x.role === "primary");
  const glass = keys.some((x) => x.role === "break_glass");
  return (
    <Box icon={KeyRound} accent="identity" title="Recovery keys" status={<Pill tone={!primary ? "bad" : glass ? "ok" : "warn"}>{!primary ? "No key" : glass ? "Primary and break-glass" : "No break-glass key"}</Pill>}
      sub="Each repository's password is escrowed in the bucket for these keys, so backups stay readable without OpsX. OpsX keeps only public halves."
      action={admin ? <Button size="sm" variant="ghost" onClick={() => setAdv(true)}>Register your own</Button> : undefined}>
      <ErrorBlock error={error ?? err} what="the keys" />
      {!setup && !error && <LoadingBlock rows={2} />}
      {setup && (
        <div className="space-y-3 text-sm">
          <ul className="divide-y overflow-hidden rounded-xl border bg-card">
            {keys.map((x) => (
              <li key={x.id} className="flex items-center gap-3 px-3 py-2">
                <Pill tone={x.role === "primary" ? "ok" : "info"}>{x.role === "primary" ? "Primary" : "Break-glass"}</Pill>
                <span className="min-w-0 flex-1"><span className="block truncate">{x.name}</span><span className="block truncate font-mono text-[11px] text-muted-foreground">{x.public_key.slice(0, 20)}… · added {agoText(x.created_at)}</span></span>
                {admin && <Button size="xs" variant="ghost" className="text-status-bad" disabled={busy} onClick={() => { if (window.confirm(`Retire the key "${x.name}"? New backups stop escrowing to it; backups made before stay openable with it.`)) void act(() => api.del(`/recovery/keys/${x.id}`)); }}>Retire</Button>}
              </li>
            ))}
            {!keys.length && <li className="px-3 py-3 text-status-bad">No recovery key: backups need one.</li>}
          </ul>
          {!glass && primary && <p className="text-xs text-muted-foreground">Add a break-glass key kept by someone else or somewhere else: if the primary key is lost, it still opens every backup.</p>}
          {admin && keys.length < 2 && <KeyGenerator hasPrimary={primary} onDone={reload} />}
          {msg && <p className="text-xs text-muted-foreground">{msg}</p>}
        </div>
      )}
      <Drawer open={adv} onOpenChange={setAdv} title="Register a public key you made yourself" description="With age-keygen. Paste only the public key (age1…); the private key never comes to OpsX." size="md">
        <div className="space-y-3 text-sm">
          <Input className="h-9" placeholder="Who holds it" value={k.name} onChange={(e) => setK({ ...k, name: e.target.value })} />
          <Input className="h-9 font-mono" placeholder="age1…" value={k.publicKey} onChange={(e) => setK({ ...k, publicKey: e.target.value })} />
          <select className={fieldCls} value={k.role} onChange={(e) => setK({ ...k, role: e.target.value })} aria-label="Key role"><option value="primary">Primary</option><option value="break_glass">Break-glass</option></select>
          <Button disabled={busy || !/^age1[0-9a-z]{58}$/.test(k.publicKey.trim())} onClick={() => void act(() => api.post("/recovery/keys", { ...k, publicKey: k.publicKey.trim() }), "Key added.").then(() => setAdv(false))}>Add key</Button>
        </div>
      </Drawer>
    </Box>
  );
}

function DiscoveryBox({ w, reload }: { w: Workspace; reload: () => void }) {
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const last = w.servers.map((s) => s.discoveredAt).filter((x): x is string => !!x).sort().at(-1) ?? null;
  const failed = w.servers.filter((s) => s.discovery === "failed").length;
  return (
    <Box icon={Radar} accent="monitoring" title="Environment discovery" status={<Pill tone={failed ? "warn" : w.notConnected.length ? "warn" : "ok"}>{w.servers.length} servers</Pill>}
      sub={`Each server is discovered again every day on its own · newest ${last ? agoText(last) : "never"}`}
      action={<Button size="sm" variant="outline" onClick={() => api.post<{ started: number }>("/recovery/environment/discover").then((r) => { setMsg(`Discovering ${r.started} server(s), one after another.`); reload(); }, setErr)}>Discover now</Button>}>
      <div className="space-y-2 text-sm">
        {failed > 0 && <p className="text-status-warn">{failed} discover{failed === 1 ? "y" : "ies"} failed last time; the server's card says why.</p>}
        {w.notConnected.length > 0 ? <NotConnected list={w.notConnected} /> : <p className="text-muted-foreground">Every Linux server has the agent.</p>}
        {msg && <p className="text-xs text-muted-foreground">{msg}</p>}
        <ErrorBlock error={err} what="the discovery" />
      </div>
    </Box>
  );
}

/** Servers without the recovery agent: the count and a few names, the rest one click away (there may be hundreds). */
export function NotConnected({ list }: { list: Array<{ id: string; name: string }> }) {
  const [all, setAll] = useState(false);
  return (
    <div className="rounded-lg border border-status-warn/30 bg-status-warn/5 px-3 py-2 text-sm">
      <p className="font-medium text-status-warn">{list.length} server{list.length === 1 ? "" : "s"} without the agent, so not discovered or protected</p>
      <p className="mt-1 break-words text-xs text-muted-foreground">{(all ? list : list.slice(0, 6)).map((s) => s.name).join(", ")}{!all && list.length > 6 ? "…" : ""}</p>
      <div className="mt-1 flex items-center gap-3 text-xs">
        {list.length > 6 && <button type="button" className="text-primary hover:underline" onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${list.length}`}</button>}
        <span className="text-muted-foreground">Run OpsX's connection command on them.</span>
      </div>
    </div>
  );
}

interface Sig { id: string; name: string; match: { exe?: string; image?: string; unit?: string }; category: string; method: string; builtin: boolean }

function SignaturesBox({ admin }: { admin: boolean }) {
  const d = useLoad(() => api.get<Sig[]>("/recovery/signatures"), []);
  const [f, setF] = useState({ name: "", exe: "", image: "", method: "files", category: "application" });
  const [err, setErr] = useState<unknown>(null);
  const [open, setOpen] = useState(false);
  const mine = (d.data ?? []).filter((s) => !s.builtin);
  const METHOD: Record<string, string> = { files: "live copy is safe", maintenance: "only when stopped", none: "keeps nothing" };
  return (
    <Box icon={Fingerprint} accent="neutral" title="Program signatures" sub={`How OpsX recognises a program and whether a live copy is safe · ${(d.data ?? []).length - mine.length} built in, ${mine.length} of yours`}
      action={admin ? <Button size="sm" variant="ghost" onClick={() => setOpen(true)}>Add</Button> : undefined}>
      {mine.length ? (
        <ul className="divide-y overflow-hidden rounded-xl border bg-card text-sm">
          {mine.map((s) => (
            <li key={s.id} className="flex items-center gap-3 px-3 py-2">
              <span className="min-w-0 flex-1"><span className="block truncate font-medium">{s.name}</span><span className="block truncate font-mono text-[11px] text-muted-foreground">{Object.values(s.match).filter(Boolean).join(", ")} · {METHOD[s.method] ?? s.method}</span></span>
              {admin && <Button size="xs" variant="ghost" className="text-status-bad" onClick={() => { if (window.confirm(`Remove the signature "${s.name}"?`)) api.del(`/recovery/signatures/${s.id}`).then(d.reload, setErr); }}>Remove</Button>}
            </li>
          ))}
        </ul>
      ) : <p className="text-sm text-muted-foreground">Only the built-in signatures. Add one when discovery lists a program as not recognised.</p>}
      <ErrorBlock error={err} what="the signature" />
      <Drawer open={open} onOpenChange={setOpen} title="Add a program signature" description="Matches a running program by its path or container image (regular expressions)." size="md">
        <div className="space-y-3 text-sm">
          <Input className="h-9" placeholder="Name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
          <Input className="h-9 font-mono" placeholder="Program path, e.g. ^/opt/acme/bin/acmed$" value={f.exe} onChange={(e) => setF({ ...f, exe: e.target.value })} />
          <Input className="h-9 font-mono" placeholder="Container image, e.g. ^acme/server" value={f.image} onChange={(e) => setF({ ...f, image: e.target.value })} />
          <select className={fieldCls} value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })} aria-label="Method"><option value="files">Live copy is safe</option><option value="maintenance">Only when stopped</option><option value="none">Keeps nothing</option></select>
          <Button disabled={f.name.length < 2 || (!f.exe && !f.image)} onClick={() => api.post("/recovery/signatures", { name: f.name, match: { exe: f.exe, image: f.image }, method: f.method, category: f.category }).then(() => { setF({ ...f, name: "", exe: "", image: "" }); d.reload(); setOpen(false); }, setErr)}>Add signature</Button>
        </div>
      </Drawer>
    </Box>
  );
}
