import { useState, type FormEvent, type ReactNode } from "react";
import { Check, Copy, Unplug } from "lucide-react";
import { api } from "../api";
import { useAuth } from "../auth";
import { useLoad } from "../ui";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { ErrorBlock, LoadingBlock } from "./page";

// Disconnect environment (ADR-0022). One action for one connection: the list first, then the password. Owner API:
// /api/enrollments/:id/disconnect. Removes OpsX's own records only.

interface Outside { servers: string[]; splunk: string[]; aws: string[] }
interface Plan {
  name: string; seen: string;
  servers: Array<{ id: string; name: string }>;
  setUps: Array<{ label: string; key: string; kind: string; name: string }>;
  connections: Array<{ id: string; name: string; kind: string }>;
  kept: Array<{ name: string; why: string }>;
  also: Array<{ what: string; count: number }>;
  blockers: string[];
  outside: Outside;
}
interface Done { outside: Outside; removed: { servers: number; connections: number; setUps: number } }

const CLEAN =
  "sudo bash -c 'rm -f /usr/local/bin/opsx-{fsread,recover,splunkctl,splunkconf,splunkconf-apply} /etc/sudoers.d/opsx-{recover,splunkctl,splunkconf,splunkapply} /etc/opsx/installed-* /var/lib/opsx/splunk-link; rm -rf /usr/local/lib/opsx; for u in opsx-fsread opsx-recover opsx-splunkctl opsx-splunkconf opsx-splunkapply; do h=$(getent passwd $u | cut -d: -f6); [ -n \"$h\" ] && rm -f \"$h/.ssh/authorized_keys\"; done; echo OpsX agents removed.'";

/** `path`: the owner API of what is disconnected, e.g. /enrollments/<id> or /environments/servers/<id>. */
export function DisconnectButton({ path, onDone }: { path: string; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  if (useAuth().me?.user.role !== "admin") return null;
  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) onDone(); }}>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}><Unplug aria-hidden /> Disconnect environment</Button>
      {open && <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-xl"><Body path={path} onDone={onDone} close={() => setOpen(false)} /></DialogContent>}
    </Dialog>
  );
}

function Body({ path, onDone, close }: { path: string; onDone: () => void; close: () => void }) {
  const plan = useLoad(() => api.get<Plan>(`${path}/disconnect`), [path]);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const [done, setDone] = useState<Done | null>(null);
  const p = plan.data;
  const send = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      setDone(await api.post<Done>(`${path}/disconnect`, { password, seen: p!.seen }));
    } catch (x) {
      setErr(x);
      plan.reload();
    } finally {
      setPassword("");
      setBusy(false);
    }
  };
  if (done) return <Finished done={done} close={() => { close(); onDone(); }} />;
  const nothing = p && !p.servers.length && !p.setUps.length && !p.connections.length;
  return (
    <>
      <DialogHeader>
        <DialogTitle>Disconnect {p?.name ?? "this environment"}?</DialogTitle>
        <DialogDescription>OpsX forgets how to reach it. Nothing on the servers, in Splunk or in AWS is changed or deleted.</DialogDescription>
      </DialogHeader>
      <ErrorBlock error={plan.error} what="what would be removed" />
      <ErrorBlock error={err} what="the result" />
      {!p && !plan.error && <LoadingBlock rows={4} />}
      {p && (
        <div className="space-y-4 text-sm">
          {nothing && <p>Nothing of it is left in OpsX{p.kept.length ? ", except what is listed below" : ""}. Disconnecting only ends this entry.</p>}
          <Part title="Removed from OpsX" items={[...p.servers.map((s) => <>Server <b className="font-medium">{s.name}</b></>), ...p.setUps.map((s) => <>{s.label} of {s.name}</>), ...p.connections.map((k) => <>Connection <b className="font-medium">{k.name}</b></>), ...(p.connections.length ? [<>The keys and tokens stored for them</>] : [])]} />
          <Part title="Goes with it" items={p.also.map((x) => <>{x.count.toLocaleString("en")} {x.what}</>)} />
          <Part title="Stays" items={[...p.kept.map((k) => <><b className="font-medium">{k.name}</b>: {k.why}</>), <>Audit log, Activity Log, finished operations, closed issues, customers and their baselines</>]} />
          {p.blockers.length > 0 ? (
            <div role="alert" className="rounded-lg border border-status-warn/50 bg-status-warn/5 p-3"><p className="font-medium">This has to be settled first</p><ul className="mt-1 list-disc pl-5">{p.blockers.map((b) => <li key={b}>{b}</li>)}</ul></div>
          ) : (
            <form className="flex flex-wrap items-end gap-3 border-t pt-4" onSubmit={(e) => void send(e)}>
              <label className="grid gap-1.5"><span className="font-medium">Your password</span><Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required className="w-60" /></label>
              <Button type="submit" variant="destructive" disabled={busy || !password}>{busy ? "Disconnecting…" : "Disconnect"}</Button>
              <p className="w-full text-xs text-muted-foreground">This can't be undone, but you can connect again any time with Add connection.</p>
            </form>
          )}
        </div>
      )}
    </>
  );
}

function Part({ title, items }: { title: string; items: ReactNode[] }) {
  if (!items.length) return null;
  return <section><h3 className="font-medium">{title}</h3><ul className="mt-1 list-disc space-y-0.5 pl-5 text-muted-foreground">{items.map((x, i) => <li key={i} className="break-words">{x}</li>)}</ul></section>;
}

function Finished({ done, close }: { done: Done; close: () => void }) {
  const [copied, setCopied] = useState(false);
  const { servers, splunk, aws } = done.outside;
  return (
    <>
      <DialogHeader>
        <DialogTitle>Disconnected</DialogTitle>
        <DialogDescription>Removed {done.removed.servers} server(s), {done.removed.setUps} set-up(s) and {done.removed.connections} connection(s) from OpsX. It no longer has any key or token for them.</DialogDescription>
      </DialogHeader>
      <div className="space-y-4 text-sm">
        {(servers.length > 0 || aws.length > 0) && <p>To connect again, click Add connection: it reuses what is still there. Only if you won't, and no other OpsX uses them, clean up outside too:</p>}
        {servers.length > 0 && (
          <section className="space-y-2">
            <h3 className="font-medium">On {servers.join(", ")}: OpsX's agents and SSH keys</h3>
            <pre className="max-h-32 overflow-auto rounded-lg border bg-card p-3 font-mono text-xs break-all whitespace-pre-wrap">{CLEAN}</pre>
            <Button type="button" size="sm" variant="outline" onClick={() => void navigator.clipboard.writeText(CLEAN).then(() => setCopied(true), () => undefined)}>{copied ? <Check aria-hidden /> : <Copy aria-hidden />} {copied ? "Copied" : "Copy"}</Button>
          </section>
        )}
        {splunk.length > 0 && <section><h3 className="font-medium">In Splunk on {splunk.join(", ")}</h3><p className="text-muted-foreground">Settings › Tokens: delete the tokens of opsx_reader. Then delete that user and the role opsx_reader.</p></section>}
        {aws.length > 0 && <section className="space-y-2"><h3 className="font-medium">In AWS account {aws.join(", ")}: OpsX's roles and documents</h3><p className="text-muted-foreground">In its CloudShell:</p><pre className="rounded-lg border bg-card p-3 font-mono text-xs">python3 ~/opsx-connect/connect.py --remove</pre></section>}
        <Button type="button" onClick={close}>Close</Button>
      </div>
    </>
  );
}
