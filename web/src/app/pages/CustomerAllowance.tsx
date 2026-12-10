import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, when } from "../../api";
import { useAuth } from "../../auth";
import { licencePercent, size, sizeOfBytes } from "../../console/deck";
import { useLoad } from "../../ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { Legend } from "../charts";
import { DayBars, EmptyNote, ErrorBlock, LoadingBlock, Meter, Section } from "../page";
import { agoText, StatusBadge, StatusIcon, toneOf, type Tone } from "../status";
import { Explain } from "../explain";

// Customer allowance (ADR-0025): "Is this customer within the daily ingestion its contract allows?" Three limits stay
// apart: the customer allowance (all the customer's data), each Splunk's licence (what Splunk enforces) and optional index
// allowances (inside the customer allowance, never added to it). Owner APIs: GET /api/customers/:id/ingestion,
// GET|POST /api/customers/:id/ingestion-scope, POST /api/customers/:id/baseline (kind customer_allowance).

interface Resource { connectionId: string; name: string; shared: boolean; indexes: string[] | null }
interface Ingestion {
  customer: { id: string; name: string; timezone: string; status: string };
  allowance: { id: string; mib: number; version: number; note: string | null; decidedAt: string | null; decidedBy: string | null } | null;
  history: Array<{ mib: number; version: number; status: string; note: string | null; decidedAt: string | null; decidedBy: string | null }>;
  check: { condition: string; evidence: string; explanation: string; evaluated_at: string; stale: boolean } | null;
  resources: Resource[];
  today: { day: string; usedMib: number | null; percent: number | null; hoursElapsed: number; projection: { value: number; confidence: string } | null; byIndex: Array<{ splunk: string; index: string; mib: number }> };
  days: Array<{ day: string; mib: number | null }>;
  errors: string[];
  violations: Array<{ day: string; used: number; allowed: number }>;
  licences: Array<{ id: string; name: string; shared: boolean; quotaBytes: number | null; usedBytes: number | null; error: string | null; observedAt: string | null }>;
  indexAllowances: Array<{ index: string; allowed: number }>;
}
interface ScopeData { shared: Array<{ connectionId: string; name: string; indexes: Array<{ index: string; owner: "this" | null }>; taken: number }> }

const whatCounts = (r: Resource) => (r.indexes === null ? "the whole Splunk (dedicated to this customer)" : `shared · ${r.indexes.join(", ")}`);

export function CustomerAllowancePanel({ customerId, compact }: { customerId: string; compact?: boolean }) {
  const role = useAuth().me?.user.role;
  const { data, error, reload } = useLoad(() => api.get<Ingestion>(`/customers/${customerId}/ingestion`), [customerId]);
  const [editing, setEditing] = useState(false);
  const sheet = <CustomerAllowanceSheet open={editing} customerId={customerId} onClose={() => setEditing(false)} onSaved={reload} />;
  const editButton = (label: string) => role && role !== "viewer" && <Button size="sm" variant="outline" onClick={() => setEditing(true)}>{label}</Button>;
  if (error) return <ErrorBlock error={error} what="the customer allowance" />;
  if (!data) return <LoadingBlock rows={4} />;
  if (!data.resources.length)
    return (
      <>
        <EmptyNote title="No Splunk data belongs to this customer yet" action={editButton("Choose what counts")}>
          Connect the customer's own Splunk, or assign its indexes on a shared Splunk. Until then nothing is counted.
        </EmptyNote>
        {sheet}
      </>
    );
  const a = data.allowance;
  const t = data.today;
  const unknown = data.errors.length > 0;
  const check = data.check;
  const tone: Tone = !a ? "unk" : !check || check.stale ? "unk" : toneOf(check.condition);
  const label = !a ? "Not set" : !check ? "Not checked yet" : check.stale ? "Stale" : check.condition === "broken" ? "Over the allowance" : check.condition === "degraded" ? "Near the allowance" : check.condition === "healthy" ? "Within allowance" : "Unknown";
  const remaining = a && t.usedMib !== null ? a.mib - t.usedMib : null;
  return (
    <>
      <Section
        title={`${data.customer.name} — customer allowance, all data`}
        description={`Today (${t.day}, ${data.customer.timezone}) across ${data.resources.length} Splunk part${data.resources.length > 1 ? "s" : ""}, from Splunk's licence usage log.`}
        action={<div className="flex items-center gap-2"><StatusBadge tone={tone} label={label} />{editButton(a ? "Change" : "Set allowance")}</div>}
        className={tone === "bad" ? "border-status-bad/40" : tone === "warn" ? "border-status-warn/40" : undefined}
      >
        <div className="space-y-4">
          {unknown && (
            <div className="flex gap-2 rounded-lg border border-status-warn/40 bg-status-warn/8 px-3 py-2 text-sm">
              <StatusIcon tone="unk" className="mt-0.5" />
              <span>Not all of this customer's Splunk data could be read, so today's total is unknown (never a smaller number). {data.errors.join(" · ")}</span>
            </div>
          )}
          {!a && (
            <p className="text-sm text-muted-foreground">No customer allowance is set, so nothing is judged. Use the history below to compare with the contract's daily total.</p>
          )}
          <dl className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            <Fig label="Used today" value={size(t.usedMib)} sub={t.usedMib === null ? (unknown ? "unknown" : "no licence-log entry yet") : `${Math.floor(t.hoursElapsed)} h into the day`} />
            <Fig label="Customer allowance" value={a ? size(a.mib) : "—"} sub={a ? `per day · v${a.version}` : "not set"} />
            <Fig label="Remaining today" value={remaining === null ? "—" : remaining >= 0 ? size(remaining) : `−${size(-remaining)}`} tone={remaining !== null && remaining < 0 ? "bad" : undefined} sub={remaining !== null && remaining < 0 ? "over the allowance" : "before the limit"} />
            <Fig label="Used" value={t.percent === null ? "—" : `${Math.round(t.percent)}%`} tone={t.percent === null ? undefined : t.percent >= 100 ? "bad" : t.percent >= 80 ? "warn" : undefined} sub="of the allowance" />
            <Fig label="End of day estimate" value={t.projection ? `≈ ${size(t.projection.value)}` : "—"} tone={a && t.projection && t.projection.value > a.mib ? "warn" : undefined} sub={t.projection ? `${t.projection.confidence} confidence, pace so far` : "needs 4 hours of today"} />
          </dl>
          {t.percent !== null && <Meter percent={Math.min(100, t.percent)} tone={t.percent >= 100 ? "bad" : t.percent >= 80 ? "warn" : "info"} label="Share of the allowance used today" />}
          {check && <p className="text-xs text-muted-foreground">Last check {agoText(check.evaluated_at)}: {check.explanation}</p>}
        </div>
      </Section>
      <div className={cn("grid grid-cols-1 gap-5", !compact && "xl:grid-cols-3")}>
        <Section className={compact ? undefined : "xl:col-span-2"} title="Last 30 days, all data" description={a ? `Bars over the line are over today's allowance of ${size(a.mib)}` : "No allowance line: none is set"}>
          {data.days.length ? (
            <>
              <DayBars days={data.days.map((d) => ({ day: d.day, value: d.mib }))} limit={a?.mib ?? null} today={{ used: t.usedMib, estimate: t.projection?.value ?? null }} format={size} />
              <div className="mt-2"><Legend items={[{ tone: "info", name: "Measured per day" }, { tone: "info", name: "Today, estimate (light)" }, ...(a ? [{ tone: "bad" as const, name: "Customer allowance", kind: "limit" as const }] : [])]} /></div>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">{unknown ? "History is unavailable while a Splunk can't be read." : "No licence-log entries in the last 30 days."}</p>
          )}
        </Section>
        <Section title="Violations" description="Days a check found the total over the allowance in force · 90 days">
          {!a && !data.violations.length ? (
            <p className="text-sm text-muted-foreground">None recorded: no allowance has been set.</p>
          ) : data.violations.length === 0 ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground"><StatusIcon tone="ok" /> No day over the allowance.</p>
          ) : (
            <ul className="space-y-1.5 text-sm">
              {data.violations.slice(0, compact ? 5 : 12).map((v) => (
                <li key={v.day} className="flex justify-between gap-3"><span className="font-mono text-xs">{v.day}</span><span className="tabular-nums">{size(v.used)} of {size(v.allowed)}</span></li>
              ))}
            </ul>
          )}
        </Section>
      </div>
      {!compact && (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
          <Section title="Today by index" description="What makes up today's total. Index allowances, if any, sit inside the customer allowance." flush>
            {t.byIndex.length === 0 ? (
              <p className="px-5 text-sm text-muted-foreground">{unknown ? "Unavailable while a Splunk can't be read." : "Nothing counted yet today."}</p>
            ) : (
              <Table>
                <TableHeader><TableRow><TableHead className="pl-5">Index</TableHead><TableHead>Splunk</TableHead><TableHead className="text-right">Today</TableHead><TableHead className="pr-5 text-right">Index allowance</TableHead></TableRow></TableHeader>
                <TableBody>
                  {t.byIndex.slice(0, 10).map((x) => {
                    const own = data.indexAllowances.find((i) => i.index === x.index);
                    return (
                      <TableRow key={`${x.splunk}/${x.index}`}>
                        <TableCell className="pl-5 font-mono text-xs">{x.index}</TableCell>
                        <TableCell className="max-w-40 truncate text-xs text-muted-foreground" title={x.splunk}>{x.splunk}</TableCell>
                        <TableCell className="text-right tabular-nums">{size(x.mib)}</TableCell>
                        <TableCell className="pr-5 text-right text-xs text-muted-foreground">{own ? size(own.allowed) : "none (optional)"}</TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
          </Section>
          <Section title="Splunk licence" description="What each Splunk is licensed for. A separate limit from the customer allowance; on a shared Splunk it covers other customers too.">
            <ul className="space-y-3 text-sm">
              {data.licences.map((k) => (
                <li key={k.id}>
                  <span className="font-medium text-foreground">{k.name}</span>
                  <span className="text-muted-foreground">{k.shared ? " · shared" : " · dedicated"}</span>
                  <span className="block text-xs text-muted-foreground">
                    {k.quotaBytes !== null
                      ? `${sizeOfBytes(k.quotaBytes)} licensed per day${k.usedBytes !== null ? ` · ${sizeOfBytes(k.usedBytes)} used (${licencePercent(k.usedBytes, k.quotaBytes)})` : ""} · read ${k.observedAt ? agoText(k.observedAt) : "—"}`
                      : k.error?.includes("license_read")
                        ? "Not readable: OpsX's Splunk account lacks license_read. Onboarding & doctor shows a one-line fix for the Splunk server."
                        : (k.error ?? "Not available")}
                  </span>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-xs text-muted-foreground"><Explain>{"Splunk's licence day ends at midnight on the licence server's clock, so its \"used\" can differ from the customer's day above. On a shared Splunk it includes other customers."}</Explain></p>
            <p className="mt-1 text-xs text-muted-foreground">What counts for this customer: {data.resources.map((r) => `${r.name} (${whatCounts(r)})`).join("; ")}.</p>
          </Section>
        </div>
      )}
      {sheet}
    </>
  );
}

function Fig({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: Tone }) {
  return (
    <div className="rounded-lg border px-3 py-2">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={cn("font-heading text-xl font-medium tabular-nums", tone === "warn" ? "text-status-warn" : tone === "bad" ? "text-status-bad" : "text-foreground")}>{value}</dd>
      {sub && <dd className="text-xs text-muted-foreground">{sub}</dd>}
    </div>
  );
}

const mibText = size;

/** Set the customer allowance and choose what counts (indexes on a shared Splunk). Admin and SOC lead save; others request. */
export function CustomerAllowanceSheet({ open, customerId, onClose, onSaved }: { open: boolean; customerId: string; onClose: () => void; onSaved: () => void }) {
  return (
    <Sheet open={open} onOpenChange={(o) => !o && onClose()} modal={false}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-lg">{open && <Editor customerId={customerId} onSaved={onSaved} />}</SheetContent>
    </Sheet>
  );
}

function Editor({ customerId, onSaved }: { customerId: string; onSaved: () => void }) {
  const role = useAuth().me?.user.role;
  const lead = role === "admin" || role === "soc_lead";
  const ing = useLoad(() => api.get<Ingestion>(`/customers/${customerId}/ingestion`), [customerId]);
  const scope = useLoad(() => api.get<ScopeData>(`/customers/${customerId}/ingestion-scope`), [customerId]);
  const current = ing.data?.allowance ?? null;
  const [amount, setAmount] = useState("");
  const [unit, setUnit] = useState<"MiB" | "GiB">("GiB");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const [saved, setSaved] = useState<string | null>(null);
  useEffect(() => {
    if (!current) return;
    const gb = current.mib >= 1024 && current.mib % 1024 === 0;
    setUnit(gb ? "GiB" : "MiB");
    setAmount(String(gb ? current.mib / 1024 : current.mib));
  }, [current?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const value = Number(amount) * (unit === "GiB" ? 1024 : 1);
  const valid = amount.trim() !== "" && Number.isFinite(value) && value > 0 && value <= 1e9;
  const changed = !current || Math.abs(current.mib - value) > 1e-9;
  const run = async (fn: () => Promise<unknown>, done?: string) => {
    setBusy(true);
    setErr(null);
    try {
      await fn();
      if (done) setSaved(done);
      ing.reload();
      scope.reload();
      onSaved();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };
  const save = () =>
    run(async () => {
      await api.post(`/customers/${customerId}/baseline`, { kind: "customer_allowance", subject: "customer", value, note: note.trim() });
      setNote("");
    }, `Saved: ${mibText(value)} per day for all of this customer's data. The next check (within 5 min) uses it.`);
  const request = `/changes/new?${new URLSearchParams({ title: `Change the customer ingestion allowance of ${ing.data?.customer.name ?? "customer"} to ${valid ? mibText(value) : "…"} per day` })}`;
  return (
    <>
      <SheetHeader>
        <SheetTitle>Customer ingestion allowance</SheetTitle>
        <SheetDescription>
          {ing.data?.customer.name ?? "…"} · the contract's daily total for all of the customer's data. The day resets at 00:00 {ing.data?.customer.timezone ?? ""}. It is not the Splunk licence.
        </SheetDescription>
      </SheetHeader>
      <div className="space-y-5 px-4 pb-6">
        <ErrorBlock error={ing.error} what="the allowance" />
        {!ing.data && !ing.error && <LoadingBlock rows={3} />}
        {ing.data && (
          <div className="space-y-4">
            <label className="grid gap-1.5 text-sm">
              <span className="font-medium text-foreground">Daily total <span className="font-normal text-muted-foreground">· {current ? `now ${mibText(current.mib)} (v${current.version})` : "none set yet"}</span></span>
              <span className="flex gap-2">
                <Input type="number" min={0} step="any" value={amount} onChange={(e) => setAmount(e.target.value)} aria-label="Daily total" className="flex-1" disabled={!lead} />
                <select className="h-9 rounded-md border bg-transparent px-2 text-sm" value={unit} onChange={(e) => setUnit(e.target.value as "MiB" | "GiB")} aria-label="Unit" disabled={!lead}>
                  <option>GiB</option>
                  <option>MiB</option>
                </select>
              </span>
            </label>
            <label className="grid gap-1.5 text-sm">
              <span className="font-medium text-foreground">Source <span className="font-normal text-muted-foreground">· required, e.g. contract #12, schedule B</span></span>
              <Input value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} disabled={!lead} />
            </label>
            {valid && ing.data.today.usedMib !== null && ing.data.today.usedMib >= value && (
              <div className="flex gap-2 rounded-lg border border-status-warn/40 bg-status-warn/8 px-3 py-2 text-sm">
                <StatusIcon tone="warn" className="mt-0.5" />
                <span>Today's measured use ({mibText(ing.data.today.usedMib)}) is already at or over {mibText(value)}, so this customer will show Broken at the next check.</span>
              </div>
            )}
            <ErrorBlock error={err} what="the change" />
            {saved && (
              <div className="flex gap-2 rounded-lg border border-status-ok/40 bg-status-ok/8 px-3 py-2 text-sm"><StatusIcon tone="ok" className="mt-0.5" /><span>{saved}</span></div>
            )}
            {lead ? (
              <div className="space-y-1">
                <Button disabled={!valid || !changed || !note.trim() || busy} onClick={save}>{busy ? "Saving…" : current ? "Save new allowance" : "Set allowance"}</Button>
                <p className="text-xs text-muted-foreground">Saved as a new version; the old one stays in the history and the audit log.</p>
              </div>
            ) : (
              <div className="space-y-1">
                <Button asChild><Link to={request}>Request change</Link></Button>
                <p className="text-xs text-muted-foreground">Only an admin or SOC lead sets the allowance. A change request goes through approval.</p>
              </div>
            )}
          </div>
        )}
        <div className="space-y-2">
          <h3 className="text-sm font-medium text-foreground">What counts</h3>
          {ing.data && (
            <ul className="space-y-1 text-sm">
              {ing.data.resources.length === 0 && <li className="text-muted-foreground">Nothing yet.</li>}
              {ing.data.resources.map((r) => (
                <li key={r.connectionId}><span className="font-medium">{r.name}</span> <span className="text-muted-foreground">· {whatCounts(r)}</span></li>
              ))}
            </ul>
          )}
          <ErrorBlock error={scope.error} what="shared Splunks" />
          {scope.data && scope.data.shared.length > 0 && (
            <div className="space-y-3 rounded-lg border p-3">
              <p className="text-xs text-muted-foreground"><Explain>{"Shared Splunk: tick the indexes that hold this customer's data. An index belongs to one customer at most, so nothing is counted twice. OpsX never guesses this."}</Explain></p>
              {scope.data.shared.map((s) => (
                <fieldset key={s.connectionId} className="space-y-1.5">
                  <legend className="text-sm font-medium">{s.name}{s.taken > 0 && <span className="font-normal text-muted-foreground"> · {s.taken} index{s.taken > 1 ? "es" : ""} assigned to other customers</span>}</legend>
                  {s.indexes.map((i) => (
                    <label key={i.index} className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={i.owner === "this"}
                        disabled={!lead || busy}
                        onChange={(e) => run(() => api.post(`/customers/${customerId}/ingestion-scope`, { connectionId: s.connectionId, index: i.index, assigned: e.target.checked }))}
                      />
                      <span className="font-mono text-xs">{i.index}</span>
                    </label>
                  ))}
                </fieldset>
              ))}
            </div>
          )}
          {scope.data && scope.data.shared.length === 0 && <p className="text-xs text-muted-foreground">No shared Splunk is connected. A customer's own Splunk counts whole.</p>}
        </div>
        {ing.data && ing.data.history.length > 0 && (
          <div className="space-y-2">
            <h3 className="text-sm font-medium text-foreground">History</h3>
            <ol className="divide-y rounded-lg border text-sm">
              {ing.data.history.map((v) => (
                <li key={v.version} className="grid grid-cols-[64px_90px_1fr] gap-2 px-3 py-2">
                  <span className="font-mono text-xs">v{v.version}{v.status === "approved" ? " · now" : ""}</span>
                  <span className="font-mono text-xs">{mibText(v.mib)}</span>
                  <span className="text-xs">{v.note ?? "—"}<span className="block text-muted-foreground">{v.decidedBy ?? "—"} · {when(v.decidedAt)}</span></span>
                </li>
              ))}
            </ol>
          </div>
        )}
      </div>
    </>
  );
}
