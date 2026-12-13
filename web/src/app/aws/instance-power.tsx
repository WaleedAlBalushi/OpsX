// Start, stop and reboot beside an EC2 instance's name and state. The buttons follow the state AWS reports now (read
// when the page opens, again after every operation and while the instance is changing), the person's role, the policy and
// the account's change connection. Each one opens the same preview, approval and read-back as every other operation.
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Loader2, Play, RotateCw, Square } from "lucide-react";
import { api } from "../../api";
import { useAuth } from "../../auth";
import { useLoad } from "../../ui";
import { OperationDrawer, RequestDrawer, STATUS_WORD, type Catalog } from "../../pages/AwsControl";
import type { R360 } from "../../pages/AwsResource360";
import { Button } from "@/components/ui/button";

const STATE_WORD: Record<string, string> = { running: "Running", stopped: "Stopped", pending: "Starting", stopping: "Stopping", "shutting-down": "Terminating", terminated: "Terminated" };
/** What makes sense in a state. A state OpsX doesn't know hides nothing: the preview reads it again and decides. */
const OFFER: Record<string, string[]> = { running: ["ec2.stop", "ec2.reboot"], stopped: ["ec2.start"], pending: [], stopping: [], "shutting-down": [], terminated: [] };
const ALL = ["ec2.start", "ec2.stop", "ec2.reboot"];
const ICON: Record<string, typeof Play> = { "ec2.start": Play, "ec2.stop": Square, "ec2.reboot": RotateCw };

/** The instance's state now and what may be done with it. Null for other resources and for people who only read. */
export function usePower(x: R360, reload: () => void) {
  const r = x.resource;
  const role = useAuth().me?.user.role;
  const on = r.type === "ec2_instance" && !!r.row && !x.goneAt && !!role && role !== "viewer";
  const load = (live: boolean) => () => (on ? api.get<Catalog>(`/aws/operations/catalog?resourceRow=${r.row}${live ? "&live=1" : ""}`) : Promise.resolve(null));
  // The stored answer first, so the buttons are there at once; AWS's own answer replaces it.
  const stored = useLoad(load(false), [r.row, on]);
  const now = useLoad(load(true), [r.row, on]);
  const cat = now.data ?? stored.data ?? null;
  const state = cat?.state?.value ?? null;
  const moving = !!state && ["pending", "stopping", "shutting-down"].includes(state);
  const running = !!cat?.busy && cat.busy.status !== "pending_approval";
  useEffect(() => {
    if (!moving && !running) return;
    const t = setInterval(now.reload, 5_000);
    return () => clearInterval(t);
  }, [moving, running]); // eslint-disable-line react-hooks/exhaustive-deps
  // The rest of the page shows what discovery stored; it reads the instance again after an operation.
  const behind = !!cat?.state?.live && state !== r.state;
  useEffect(() => {
    if (!behind) return;
    const t = setInterval(reload, 20_000);
    return () => clearInterval(t);
  }, [behind]); // eslint-disable-line react-hooks/exhaustive-deps
  return cat && on ? { row: r.row!, cat, state, moving, behind, word: state ? (STATE_WORD[state] ?? state) : null, refresh: () => (now.reload(), reload()) } : null;
}
export type Power = NonNullable<ReturnType<typeof usePower>>;

export function PowerActions({ p }: { p: Power }) {
  const admin = useAuth().me?.user.role === "admin";
  const [ask, setAsk] = useState<Catalog["actions"][number] | null>(null);
  const [op, setOp] = useState<string | null>(null);
  const offered = (p.state && OFFER[p.state]) || ALL;
  const acts = offered.flatMap((id) => p.cat.actions.find((a) => a.id === id) ?? []);
  const why = [...new Set(acts.map((a) => a.unavailable).filter((w): w is string => !!w))];
  const busy = p.cat.busy;
  return (
    <div className="space-y-1.5 pt-1.5" data-no-report>
      <div role="group" aria-label="Instance power" className="flex flex-wrap items-center gap-2">
        {busy ? (
          <Button type="button" size="sm" variant="outline" onClick={() => setOp(busy.id)}>
            {busy.status !== "pending_approval" && <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />}
            Operation #{busy.number}: {(STATUS_WORD(busy.status) ?? busy.status).toLowerCase()}
          </Button>
        ) : p.moving ? (
          <span role="status" className="inline-flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden /> {p.word}, read from AWS every 5 seconds
          </span>
        ) : (
          acts.map((a) => {
            const Icon = ICON[a.id]!;
            return (
              <Button key={a.id} type="button" size="sm" variant={a.id === "ec2.start" ? "default" : "outline"} disabled={!!a.unavailable} title={a.unavailable ?? a.policy.reason} onClick={() => setAsk(a)}>
                <Icon aria-hidden /> {a.label}
              </Button>
            );
          })
        )}
      </div>
      {!busy && why.map((w) => (
        <p key={w} className="text-[13px] text-muted-foreground">
          {w} {admin && /enables management/.test(w) && <Link to="/aws/accounts?panel=enable" className="text-primary hover:underline">Enable management</Link>}
        </p>
      ))}
      {p.cat.state?.error && <p className="text-[13px] text-status-warn">{p.cat.state.error} Shown as last stored.</p>}
      {(ask || op) && (
        <div className="legacy">
          {ask && (
            <RequestDrawer target={{ resourceRow: p.row }} action={ask} autoPreview onClose={() => setAsk(null)}
              onCreated={(id) => { setAsk(null); setOp(id); p.refresh(); }} />
          )}
          {op && <OperationDrawer id={op} onClose={() => { setOp(null); p.refresh(); }} />}
        </div>
      )}
    </div>
  );
}
