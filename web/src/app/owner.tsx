import { useState, type FormEvent } from "react";
import { api } from "../api";
import { useLoad } from "../ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ErrorBlock, LoadingBlock } from "./page";

// Who an environment belongs to (ADR-0023): an existing customer, a new one, or shared. The same form while connecting
// (/api/enrollments/:id/owner) and later in Connections › Manage (/api/environments/servers/:id/owner).

type Mode = "existing" | "new" | "shared";

export function OwnerForm({ path, current, askControl, submit, onDone, onCancel }: { path: string; current: string | null; askControl?: boolean; submit: string; onDone: () => void; onCancel?: () => void }) {
  const customers = useLoad(() => api.get<Array<{ id: string; name: string }>>("/customers"), []);
  const list = customers.data;
  const [picked, setMode] = useState<Mode | null>(null);
  const [id, setId] = useState(current ?? "");
  const [name, setName] = useState("");
  const [requests, setRequests] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  if (!list) return customers.error ? <ErrorBlock error={customers.error} what="the customers" /> : <LoadingBlock rows={3} />;
  const mode: Mode = picked ?? (current ? "existing" : list.length ? "existing" : "new");
  const ready = mode === "shared" || (mode === "existing" ? !!id : !!name.trim());
  const send = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      await api.post(path, { ...(mode === "shared" ? { shared: true } : mode === "existing" ? { customerId: id } : { newCustomer: name.trim() }), ...(askControl ? { allowRequests: requests } : {}) });
      onDone();
    } catch (x) {
      setErr(x);
    } finally {
      setBusy(false);
    }
  };
  const radio = (m: Mode, label: string, off = false) => (
    <label className="flex min-h-8 items-center gap-2"><input type="radio" name={`owner-${path}`} checked={mode === m} disabled={off} onChange={() => setMode(m)} className="size-4 accent-primary" /> {label}</label>
  );
  return (
    <form className="space-y-3 text-sm" onSubmit={(e) => void send(e)}>
      <ErrorBlock error={err} what="the answer" />
      <fieldset className="space-y-1">
        <legend className="sr-only">Who it belongs to</legend>
        {radio("existing", list.length ? "An existing customer" : "An existing customer (there is none yet)", !list.length)}
        {mode === "existing" && (
          <select aria-label="Customer" value={id} onChange={(e) => setId(e.target.value)} required className="ml-6 h-9 max-w-[calc(100%-1.5rem)] rounded-md border bg-card px-2">
            <option value="" disabled>Choose a customer</option>
            {list.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        )}
        {radio("new", "A new customer")}
        {mode === "new" && (
          <div className="ml-6 space-y-1">
            <Input aria-label="Name of the new customer" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} placeholder="Customer name" required className="max-w-72" />
            <p className="text-xs text-muted-foreground">It starts in onboarding: evidence is collected, no alerts are sent until you go live.</p>
          </div>
        )}
        {radio("shared", "Shared: it belongs to no single customer")}
      </fieldset>
      {askControl && (
        <label className="flex items-start gap-2 border-t pt-3">
          <input type="checkbox" checked={requests} onChange={(e) => setRequests(e.target.checked)} className="mt-0.5 size-4 accent-primary" />
          <span>Engineers may request start, stop and restart of this Splunk. <span className="text-muted-foreground">Another person approves each request. Status and logs need no approval.</span></span>
        </label>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" disabled={busy || !ready}>{busy ? "Saving…" : submit}</Button>
        {onCancel && <Button type="button" size="sm" variant="ghost" onClick={onCancel}>Cancel</Button>}
      </div>
    </form>
  );
}
