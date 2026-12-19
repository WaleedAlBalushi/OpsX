import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, when } from "../../api";
import { useAuth } from "../../auth";
import { size } from "../../console/deck";
import { useLoad } from "../../ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { ErrorBlock, LoadingBlock } from "../page";
import { StatusIcon } from "../status";

// An optional index allowance (V3): a limit for one index, inside the customer allowance (CustomerAllowance.tsx). Admin and SOC lead save a new version directly (old one kept, audited);
// engineers request a change through change management. Owner APIs: GET /api/customers/:id/allowances,
// POST /api/customers/:id/baseline (kind ingestion_allowance). Non-modal sheet: CSP-safe (no injected <style>).

interface Version {
  id: string;
  index: string;
  value: number;
  version: number;
  provenance: string;
  note: string | null;
  decided_at: string | null;
  decided_by: string | null;
}
interface Data {
  customer: { id: string; name: string; timezone: string };
  current: Version[];
  proposed: Version[];
  history: Version[];
  indexes: string[];
}
export interface AllowanceTarget {
  customerId: string;
  index?: string;
  /** Measured use today, when the page knows it: warns about an instant breach. */
  used?: number | null;
}

const mibText = size;

export function AllowanceSheet({ target, onClose, onSaved }: { target: AllowanceTarget | null; onClose: () => void; onSaved: () => void }) {
  return (
    <Sheet open={!!target} onOpenChange={(o) => !o && onClose()} modal={false}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-lg">
        {target && <Editor key={`${target.customerId}|${target.index ?? ""}`} target={target} onSaved={onSaved} />}
      </SheetContent>
    </Sheet>
  );
}

function Editor({ target, onSaved }: { target: AllowanceTarget; onSaved: () => void }) {
  const role = useAuth().me?.user.role;
  const canSave = role === "admin" || role === "soc_lead";
  const { data, error, reload } = useLoad(() => api.get<Data>(`/customers/${target.customerId}/allowances`), [target.customerId]);
  const [index, setIndex] = useState(target.index ?? "");
  const [amount, setAmount] = useState("");
  const [unit, setUnit] = useState<"MiB" | "GiB">("MiB");
  const [note, setNote] = useState("");
  const [saveError, setSaveError] = useState<unknown>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Default index: the given one, else the first allowance, else the first discovered index.
  useEffect(() => {
    if (!data || index) return;
    setIndex(data.current[0]?.index ?? data.indexes[0] ?? "");
  }, [data, index]);
  const current = data?.current.find((v) => v.index === index) ?? null;
  useEffect(() => {
    if (!current) return setAmount("");
    const gb = current.value >= 1024 && current.value % 1024 === 0;
    setUnit(gb ? "GiB" : "MiB");
    setAmount(String(gb ? current.value / 1024 : current.value));
  }, [current?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const value = Number(amount) * (unit === "GiB" ? 1024 : 1);
  const valid = Number.isFinite(value) && value > 0 && value <= 1e9 && !!index;
  const changed = !current || Math.abs(current.value - value) > 1e-9;
  const indexes = [...new Set([...(data?.current.map((v) => v.index) ?? []), ...(data?.indexes ?? [])])];
  const history = (data?.history ?? []).filter((v) => v.index === index);
  const used = index === (target.index ?? index) ? target.used : null;
  const overToday = valid && used != null && used >= value;
  const save = async () => {
    setBusy(true);
    setSaveError(null);
    try {
      await api.post(`/customers/${target.customerId}/baseline`, { kind: "ingestion_allowance", subject: index, value, note: note.trim() });
      setSaved(`Saved: ${mibText(value)} per day for ${index}.`);
      setNote("");
      reload();
      onSaved();
    } catch (e) {
      setSaveError(e);
    } finally {
      setBusy(false);
    }
  };
  const request = `/changes/new?${new URLSearchParams({
    title: `Change the index allowance of ${data?.customer.name ?? "customer"} (${index}) to ${valid ? mibText(value) : "…"}`,
  })}`;
  return (
    <>
      <SheetHeader>
        <SheetTitle>Index allowance</SheetTitle>
        <SheetDescription>
          {data?.customer.name ?? "…"} · the day resets at 00:00 {data?.customer.timezone ?? ""}. An optional limit for one index, inside the customer allowance. It is not Splunk's licence.
        </SheetDescription>
      </SheetHeader>
      <div className="space-y-4 px-4 pb-6">
        <ErrorBlock error={error} what="the allowances" />
        {!data && !error && <LoadingBlock rows={3} />}
        {data &&
          (indexes.length === 0 ? (
            <p className="text-sm text-muted-foreground">No index found for this customer yet. Connect their Splunk and run discovery first.</p>
          ) : (
            <>
              <label className="grid gap-1.5 text-sm">
                <span className="font-medium text-foreground">Index</span>
                <select className="h-9 rounded-md border bg-transparent px-2 text-sm disabled:opacity-60" value={index} onChange={(e) => setIndex(e.target.value)} disabled={!!target.index}>
                  {indexes.map((i) => (
                    <option key={i} value={i}>
                      {i}
                      {data.current.some((v) => v.index === i) ? "" : " · no allowance yet"}
                    </option>
                  ))}
                </select>
              </label>
              <label className="grid gap-1.5 text-sm">
                <span className="font-medium text-foreground">
                  Daily limit <span className="font-normal text-muted-foreground">· {current ? `now ${mibText(current.value)} (v${current.version})` : "none approved yet"}</span>
                </span>
                <span className="flex gap-2">
                  <Input type="number" min={0} step="any" value={amount} onChange={(e) => setAmount(e.target.value)} aria-label="Daily limit" className="flex-1" />
                  <select className="h-9 rounded-md border bg-transparent px-2 text-sm" value={unit} onChange={(e) => setUnit(e.target.value as "MiB" | "GiB")} aria-label="Unit">
                    <option>MiB</option>
                    <option>GiB</option>
                  </select>
                </span>
              </label>
              <label className="grid gap-1.5 text-sm">
                <span className="font-medium text-foreground">
                  Source / reason <span className="font-normal text-muted-foreground">· required, e.g. contract amendment #3, signed 30 Oct</span>
                </span>
                <Input value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
              </label>
              {overToday && (
                <div className="flex gap-2 rounded-lg border border-status-warn/40 bg-status-warn/8 px-3 py-2 text-sm">
                  <StatusIcon tone="warn" className="mt-0.5" />
                  <span>Today's measured use ({mibText(used!)}) is already at or over {mibText(value)}, so this customer will show Broken at the next check.</span>
                </div>
              )}
              {data.proposed.some((v) => v.index === index) && <p className="text-xs text-muted-foreground">A value proposed by discovery is waiting for approval; saving replaces it.</p>}
              <ErrorBlock error={saveError} what="the allowance" />
              {saved && (
                <div className="flex gap-2 rounded-lg border border-status-ok/40 bg-status-ok/8 px-3 py-2 text-sm">
                  <StatusIcon tone="ok" className="mt-0.5" />
                  <span>{saved} The next check (within 5 min) uses it. An open "over allowance" alarm closes after 3 healthy checks in a row.</span>
                </div>
              )}
              {canSave ? (
                <div className="space-y-1">
                  <Button disabled={!valid || !changed || !note.trim() || busy} onClick={save}>
                    {busy ? "Saving…" : current ? "Save new limit" : "Add allowance"}
                  </Button>
                  <p className="text-xs text-muted-foreground">Saved as a new version; the old one stays in the history and the audit log.</p>
                </div>
              ) : (
                <div className="space-y-1">
                  <Button asChild><Link to={request}>Request change</Link></Button>
                  <p className="text-xs text-muted-foreground">Only an admin or SOC lead can change an approved allowance. A change request goes through approval.</p>
                </div>
              )}
            </>
          ))}
        {data && (
          <div className="space-y-2">
            <h3 className="text-sm font-medium text-foreground">History · {index || "—"}</h3>
            {!current && history.length === 0 ? (
              <p className="text-sm text-muted-foreground">No allowance yet.</p>
            ) : (
              <ol className="divide-y rounded-lg border text-sm">
                {[...(current ? [current] : []), ...history].map((v) => (
                  <li key={v.id} className="grid grid-cols-[64px_90px_1fr] gap-2 px-3 py-2">
                    <span className="font-mono text-xs">v{v.version}{v === current ? " · now" : ""}</span>
                    <span className="font-mono text-xs">{mibText(v.value)}</span>
                    <span className="text-xs">
                      {v.note ?? (v.provenance === "learned" ? "learned by discovery" : "—")}
                      <span className="block text-muted-foreground">{v.decided_by ?? (v.provenance === "learned" ? "approved" : "—")} · {when(v.decided_at)}</span>
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </div>
        )}
      </div>
    </>
  );
}
