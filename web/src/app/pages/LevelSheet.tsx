import { useState, type FormEvent } from "react";
import { api, when } from "../../api";
import { useLoad } from "../../ui";
import { LEVELS, levelLabel } from "../../pages/LevelEditor";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import { ErrorBlock, LoadingBlock } from "../page";

// Reporting level editor (V3). Any engineer changes how long a source may be silent, with a reason; every change is a
// new version kept with who, when and why. For an expected log type, the role (security data or health) too.
// Owner APIs: POST /api/baseline/:id/level, GET /api/baseline/:id/history. Non-modal sheet: a modal one locks
// scrolling with an inline <style> that the CSP (style-src 'self') blocks.

export interface LevelItem {
  id: string;
  name: string;
  customer: string;
  sensitivity: string | null;
  value: number;
  /** Expected log types only. */
  role?: "security" | "health" | null;
}
interface Version {
  id: string;
  version: number;
  status: string;
  value: number;
  sensitivity: string | null;
  late_minutes: number | null;
  provenance: string;
  note: string | null;
  decided_at: string | null;
  decided_by: string | null;
}

export function LevelSheet({ item, onClose, onSaved }: { item: LevelItem | null; onClose: () => void; onSaved: () => void }) {
  return (
    <Sheet open={!!item} onOpenChange={(o) => !o && onClose()} modal={false}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-lg">{item && <Editor key={item.id} item={item} onSaved={onSaved} />}</SheetContent>
    </Sheet>
  );
}

function Editor({ item, onSaved }: { item: LevelItem; onSaved: () => void }) {
  const history = useLoad(() => api.get<Version[]>(`/baseline/${item.id}/history`), [item.id]);
  const [level, setLevel] = useState("");
  const [role, setRole] = useState(item.role ?? null);
  const roleChanged = !!item.role && role !== item.role;
  const [reason, setReason] = useState("");
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.post(`/baseline/${item.id}/level`, { level: level || item.sensitivity, reason, ...(item.role ? { role } : {}) });
      onSaved();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  const ok = (!!level || roleChanged) && reason.trim().length >= 5 && !busy;
  return (
    <>
      <SheetHeader>
        <SheetTitle>Reporting level</SheetTitle>
        <SheetDescription>
          <span className="font-mono">{item.name}</span> · {item.customer} · now <span className="font-medium text-foreground">{levelLabel(item.sensitivity)}</span>
          {item.sensitivity !== "not_watched" && ` (Not reporting after ${item.value} min)`}
        </SheetDescription>
      </SheetHeader>
      <form onSubmit={save} className="space-y-5 px-4">
        <fieldset className="space-y-2">
          <legend className="mb-2 text-sm font-medium text-foreground">New level</legend>
          {LEVELS.filter((l) => l.key !== item.sensitivity).map((l) => (
            <label key={l.key} className={cn("flex cursor-pointer items-start gap-2.5 rounded-lg border p-2.5 text-sm transition-colors hover:bg-accent", level === l.key && "border-primary bg-primary/8")}>
              <input type="radio" name="level" className="mt-1 accent-primary" value={l.key} checked={level === l.key} onChange={() => setLevel(l.key)} />
              <span>
                <span className="font-medium text-foreground">{l.label}</span>{" "}
                <span className="text-muted-foreground">
                  · {l.max ? `Not reporting after ${l.max >= 120 ? `${l.max / 60} h` : `${l.max} min`}` : "the check stops; stays listed as Not watched"}
                </span>
                <span className="block text-xs text-muted-foreground">{l.hint}</span>
              </span>
            </label>
          ))}
        </fieldset>
        {item.role && (
          <fieldset className="space-y-2">
            <legend className="mb-2 text-sm font-medium text-foreground">What this log type is</legend>
            {(
              [
                ["security", "Security data", "traffic, threats, logons: its loss weakens detections"],
                ["health", "Health", "system, status, heartbeat: the device is alive, nothing more"],
              ] as const
            ).map(([key, label, hint]) => (
              <label key={key} className={cn("flex cursor-pointer items-start gap-2.5 rounded-lg border p-2.5 text-sm hover:bg-accent", role === key && "border-primary bg-primary/8")}>
                <input type="radio" name="role" className="mt-1 accent-primary" checked={role === key} onChange={() => setRole(key)} />
                <span>
                  <span className="font-medium text-foreground">{label}</span>
                  <span className="block text-xs text-muted-foreground">{hint}</span>
                </span>
              </label>
            ))}
            <p className="text-xs text-muted-foreground">When every security log type of a host is missing, its security visibility is Broken, even if health logs still arrive.</p>
          </fieldset>
        )}
        <label className="grid gap-1.5 text-sm">
          <span className="font-medium text-foreground">
            Reason <span className="font-normal text-muted-foreground">· required, e.g. "Customer: test firewall only, email from Ahmed, 2 Nov"</span>
          </span>
          <textarea
            className="min-h-20 rounded-md border bg-transparent px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={500}
            required
            minLength={5}
          />
        </label>
        {level === "not_watched" && (
          <div className="rounded-lg border border-status-warn/40 bg-status-warn/8 px-3 py-2 text-sm">
            OpsX stops checking this source. It stays on the page and in reports as <span className="font-medium">Not watched (customer request)</span> and is never counted as covered. An open alarm
            closes as "not a verified recovery".
          </div>
        )}
        <ErrorBlock error={error} what="the level change" />
        <Button type="submit" disabled={!ok}>{busy ? "Saving…" : "Save"}</Button>
      </form>
      <div className="space-y-2 px-4 pt-2 pb-6">
        <h3 className="text-sm font-medium text-foreground">History</h3>
        <ErrorBlock error={history.error} what="the history" />
        {!history.data && !history.error && <LoadingBlock rows={2} />}
        <ol className="divide-y rounded-lg border text-sm">
          {history.data?.map((v) => (
            <li key={v.id} className="px-3 py-2">
              <span className="font-medium text-foreground">v{v.version}</span> · {levelLabel(v.sensitivity)}
              {v.sensitivity !== "not_watched" && ` · ${v.value} min`}
              {v.late_minutes ? ` · Late after ${v.late_minutes} min` : ""}
              <span className="block text-xs text-muted-foreground">
                {v.status === "approved" ? "current" : "earlier"} · {v.decided_by ?? (v.provenance === "learned" ? "learned by discovery" : "—")}
                {v.decided_at ? ` · ${when(v.decided_at)}` : ""}
              </span>
              {v.note && <span className="block text-xs text-muted-foreground">{v.note}</span>}
            </li>
          ))}
        </ol>
      </div>
    </>
  );
}
