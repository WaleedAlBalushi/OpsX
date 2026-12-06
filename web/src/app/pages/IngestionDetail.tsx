import { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../../api";
import { readResult } from "../../facts";
import { dayForecast } from "../../forecast";
import { usePortfolio } from "../../portfolio";
import { useScope } from "../../scope";
import { useLoad } from "../../ui";
import type { Allowance as LicenceAllowance } from "../../pages/LicenceView";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { Legend } from "../charts";
import { EmptyNote, ErrorBlock, Kpi, LoadingBlock, Meter, Section, KpiStrip } from "../page";
import { ago, agoText, StatusBadge, StatusIcon, type Tone } from "../status";
import { size } from "../../console/deck";
import { AllowanceSheet, type AllowanceTarget } from "./AllowanceSheet";
import { CustomerAllowancePanel, CustomerAllowanceSheet } from "./CustomerAllowance";
import { IngestionFrame } from "./Ingestion";

// Ingestion & licensing · Customer detail (V3). Without a customer: every customer's use today against its customer
// allowance, and the ones without one. With a customer (header select): the customer allowance (CustomerAllowancePanel,
// GET /api/customers/:id/ingestion), then each optional index allowance over 7 or 30 days with any day's hours, from
// /api/telemetry/licence?customerId=. Changes go through CustomerAllowanceSheet and AllowanceSheet (role rules there).

interface Licence {
  customer: { id: string; name: string; timezone: string };
  allowances: LicenceAllowance[];
}

const HOUR = 3_600_000;
const mibText = size;
const condTone = (c: string | null | undefined): Tone => (c === "broken" ? "bad" : c === "degraded" ? "warn" : c === "healthy" ? "ok" : "unk");
const longDay = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });

export function IngestionDetailPage() {
  const { scope } = useScope();
  return scope ? <CustomerDetail key={scope} customerId={scope} /> : <Summary />;
}

function Summary() {
  const { rows, error, reload } = usePortfolio();
  const { setScope } = useScope();
  const list = [...(rows ?? [])].sort((a, b) => (b.licence?.percent ?? -1) - (a.licence?.percent ?? -1) || a.name.localeCompare(b.name));
  const measured = list.filter((r) => r.licence?.percent != null);
  const over = measured.filter((r) => r.licence!.condition === "broken").length;
  const near = measured.filter((r) => r.licence!.condition === "degraded").length;
  const none = list.filter((r) => r.licence?.scope !== "customer").length;
  const [sheetFor, setSheetFor] = useState<string | null>(null);
  return (
    <IngestionFrame
      title={!rows ? "Customer detail" : !measured.length ? "Today's use isn't known yet" : over ? `${over} customer${over > 1 ? "s" : ""} over the allowance` : near ? `${near} close to the limit` : "Every customer inside the allowance"}
      tone={!rows ? undefined : !measured.length ? "unk" : over ? "bad" : near ? "warn" : "ok"}
      sub="Pick a customer to see each day and hour against its allowance. The day starts at the customer's midnight."
    >
      <ErrorBlock error={error} what="customers" />
      {!rows && !error && <LoadingBlock rows={6} />}
      {rows && rows.length === 0 && <EmptyNote title="No customers yet">Add a customer and connect their Splunk first.</EmptyNote>}
      {rows && rows.length > 0 && (
        <>
          <KpiStrip>
            <Kpi label="Over the allowance" value={over} tone={over ? "bad" : "ok"} note={`${measured.length} of ${rows.length} measured now`} />
            <Kpi label="Close to the limit" value={near} tone={near ? "warn" : undefined} note="80% or more" />
            <Kpi label="No customer allowance" value={none} tone={none ? "unk" : undefined} note="all data can't be judged" />
          </KpiStrip>
          <Section title="Every customer today" description="Closest to the limit first · from each customer's own Splunk licence log." flush>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-5">Customer · index</TableHead>
                  <TableHead className="w-64">Used today</TableHead>
                  <TableHead>Condition</TableHead>
                  <TableHead className="pr-5 text-right">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {list.map((r) => {
                  const l = r.licence;
                  return (
                    <TableRow key={r.id}>
                      <TableCell className="pl-5">
                        <span className="block font-medium text-foreground">{r.name}</span>
                        <span className="block text-xs text-muted-foreground">{!l ? "no allowance" : l.scope === "customer" ? "all data · customer allowance" : `index ${l.index} · no customer allowance`}</span>
                      </TableCell>
                      <TableCell>
                        {l?.usedMib != null ? (
                          <div className="space-y-1">
                            <Meter percent={l.percent} tone={condTone(l.condition) === "ok" ? "info" : condTone(l.condition)} label={`${r.name} used today`} />
                            <span className="text-xs text-muted-foreground">{mibText(l.usedMib)} of {mibText(l.approvedMib)}{l.percent != null ? ` · ${Math.round(l.percent)}%` : ""}</span>
                          </div>
                        ) : (
                          <span className="text-xs text-muted-foreground">{l ? "Not known now (last result older than 15 min)" : "—"}</span>
                        )}
                      </TableCell>
                      <TableCell>{l ? <StatusBadge condition={l.condition} /> : <StatusBadge tone="unk" label="Can't be judged" />}</TableCell>
                      <TableCell className="pr-5 text-right">
                        <div className="flex justify-end gap-2">
                          <Button size="sm" variant={l?.scope === "customer" ? "outline" : "default"} onClick={() => setSheetFor(r.id)}>
                            {l?.scope === "customer" ? "Change allowance" : "Set allowance"}
                          </Button>
                          {l && <Button size="sm" variant="ghost" onClick={() => setScope(r.id, "push")}>Days & hours →</Button>}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </Section>
        </>
      )}
      <CustomerAllowanceSheet open={sheetFor !== null} customerId={sheetFor ?? ""} onClose={() => setSheetFor(null)} onSaved={reload} />
    </IngestionFrame>
  );
}

// The customer allowance (all the customer's data, ADR-0025) first; optional index allowances, by day and hour, below it.
function CustomerDetail({ customerId }: { customerId: string }) {
  const { data, error, reload } = useLoad(() => api.get<Licence>(`/telemetry/licence?customerId=${customerId}`), [customerId]);
  const { rows, reload: reloadPortfolio } = usePortfolio();
  const [editing, setEditing] = useState<AllowanceTarget | null>(null);
  const me = rows?.find((r) => r.id === customerId);
  const l = me?.licence?.scope === "customer" ? me.licence : null;
  return (
    <IngestionFrame
      title={me ? `${me.name} · ingestion against the allowance` : "Customer detail"}
      tone={l ? condTone(l.condition) : me ? "unk" : undefined}
      sub={data ? `The day resets at 00:00 ${data.customer.timezone}. The customer allowance covers all its data; index allowances are optional limits inside it. Splunk's licence is a separate limit.` : "Loading the customer's licence log…"}
    >
      <CustomerAllowancePanel customerId={customerId} />
      <h2 className="pt-2 font-heading text-base font-semibold">
        Index allowances <span className="text-sm font-normal text-muted-foreground">· optional, inside the customer allowance, never added to it</span>
      </h2>
      <ErrorBlock error={error} what="the index allowances" />
      {!data && !error && <LoadingBlock rows={3} />}
      {data && data.allowances.length === 0 && (
        <p className="text-sm text-muted-foreground">
          None set. Add one only when the contract limits a single index.{" "}
          <button type="button" className="text-foreground underline-offset-2 hover:underline" onClick={() => setEditing({ customerId })}>Add an index allowance</button>
        </p>
      )}
      {data?.allowances.map((a) => (
        <AllowanceDetail key={a.itemId} a={a} customer={data.customer.name} onEdit={(used) => setEditing({ customerId, index: a.index, used })} />
      ))}
      {data && data.allowances.length > 0 && (
        <p className="text-sm text-muted-foreground">
          Another index to limit?{" "}
          <button type="button" className="text-foreground underline-offset-2 hover:underline" onClick={() => setEditing({ customerId })}>
            Add an index allowance
          </button>
          {" · "}
          <Link to={`/ingestion?customer=${customerId}`} className="text-foreground underline-offset-2 hover:underline">Today's analysis</Link>
        </p>
      )}
      <AllowanceSheet target={editing} onClose={() => setEditing(null)} onSaved={() => { reload(); reloadPortfolio(); }} />
    </IngestionFrame>
  );
}

function AllowanceDetail({ a, customer, onEdit }: { a: LicenceAllowance; customer: string; onEdit: (used: number | null) => void }) {
  const [span, setSpan] = useState<7 | 30>(30);
  const days = a.days.slice(-span);
  const today = a.days[a.days.length - 1];
  const [pick, setPick] = useState<string | null>(null);
  const picked = pick && days.some((d) => d.day === pick) ? pick : today?.day;
  const measured = a.days.filter((d) => d.mib !== null);
  const over = measured.filter((d) => d.mib! >= a.approvedMib).length;
  const used = a.latest?.detail?.usedMib ?? today?.mib ?? null;
  const percent = a.latest?.detail?.percent ?? (used !== null ? (used / a.approvedMib) * 100 : null);
  const pace = a.approvedMib / 24;
  const todayHours = a.hours.filter((h) => h.day === today?.day);
  const forecast = dayForecast(used, todayHours.length ? (Date.now() - Math.min(...todayHours.map((h) => new Date(h.start).getTime()))) / HOUR : 0);
  const tone = condTone(a.latest?.condition);
  const verdict = a.latest
    ? readResult({ kind: "ingestion_allowance", condition: a.latest.condition, detail: a.latest.detail as Record<string, unknown>, value: a.approvedMib, explanation: a.latest.explanation }).verdict
    : "Today's use isn't measured yet";
  const fmtHour = (t: number) => new Intl.DateTimeFormat("en-GB", { timeZone: a.timeZone, hour: "2-digit", minute: "2-digit" }).format(t);
  // The picked day's hours in the customer's time zone; an hour without a licence-log entry stays a gap.
  const dayHours = a.hours.filter((h) => h.day === picked);
  const hourBars: Bar[] = [];
  if (dayHours.length) {
    const first = Math.min(...dayHours.map((h) => new Date(h.start).getTime()));
    const byStart = new Map(dayHours.map((h) => [new Date(h.start).getTime(), h.mib]));
    const end = picked === today?.day ? Date.now() : first + 24 * HOUR;
    for (let t = first; t < end; t += HOUR) {
      const v = byStart.get(t) ?? null;
      hourBars.push({ key: String(t), label: `${fmtHour(t)}–${fmtHour(t + HOUR)}`, value: v, tone: v === null ? "unk" : v > pace ? "warn" : "info" });
    }
  }
  const pickedTotal = a.days.find((d) => d.day === picked)?.mib ?? null;
  const top = a.why?.sourcetypes ?? [];
  return (
    <>
      <Section
        title={`${customer} · ${a.index}`}
        description={a.latest ? `checked ${agoText(a.latest.evaluated_at)}` : "not checked yet"}
        action={
          <div className="flex items-center gap-2">
            <StatusBadge condition={a.latest?.condition ?? "unknown"} />
            <Button size="sm" variant="outline" onClick={() => onEdit(used)}>Edit limit</Button>
          </div>
        }
        className={tone === "bad" ? "border-status-bad/40" : tone === "warn" ? "border-status-warn/40" : undefined}
      >
        <div className="space-y-4">
          <p className="flex items-start gap-2 text-base font-medium text-foreground">
            <StatusIcon tone={tone} className="mt-1" />
            {verdict}
          </p>
          <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Fig label="Used today" value={mibText(used)} sub={`of ${mibText(a.approvedMib)}${percent !== null ? ` · ${Math.round(percent)}%` : ""}`} tone={tone === "bad" || tone === "warn" ? tone : undefined} />
            <Fig label="Estimate for today" value={forecast === null ? "—" : mibText(forecast)} sub={forecast === null ? "needs more of today" : forecast > a.approvedMib ? "over the allowance at this pace" : "at this pace · not a measurement"} tone={forecast !== null && forecast > a.approvedMib ? "warn" : undefined} />
            <Fig label="Days over the allowance" value={`${over} of ${measured.length}`} sub="last 30 days with data" tone={over ? "warn" : undefined} />
            <Fig label="Days without data" value={String(a.days.filter((d) => d.mib === null).length)} sub="a gap, never zero" />
          </dl>
          {used !== null && <Meter percent={percent} tone={tone === "ok" ? "info" : tone} label={`${mibText(used)} of ${mibText(a.approvedMib)} today`} />}
        </div>
      </Section>
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
        <Section
          className="xl:col-span-2"
          title="Daily ingestion"
          description={`Per customer day · pick a day for its hours · allowance ${mibText(a.approvedMib)}`}
          action={
            <div role="group" aria-label="Days shown" className="flex h-8 rounded-md border p-0.5">
              {([7, 30] as const).map((k) => (
                <button key={k} type="button" aria-pressed={span === k} onClick={() => setSpan(k)} className={cn("rounded px-2.5 text-xs text-muted-foreground", span === k && "bg-accent text-foreground")}>
                  {k} d
                </button>
              ))}
            </div>
          }
        >
          {a.error ? (
            <p className="flex items-start gap-2 text-sm"><StatusIcon tone="warn" className="mt-0.5" /> Couldn't read the licence log: {a.error}</p>
          ) : (
            <div className="space-y-4">
              <PickBars
                label="MiB per day"
                bars={days.map((d) => ({
                  key: d.day,
                  label: `${longDay(d.day)}${d.day === today?.day ? " (today so far)" : ""}`,
                  value: d.mib,
                  tone: d.mib === null ? "unk" : d.mib >= a.approvedMib ? "bad" : d.mib >= a.approvedMib * 0.8 ? "warn" : "info",
                }))}
                lines={[{ value: a.approvedMib, tone: "bad", label: "Allowance" }, { value: a.approvedMib * 0.8, tone: "warn", label: "80%" }]}
                picked={picked}
                onPick={setPick}
                axis={[longDay(days[0]?.day ?? ""), "today"]}
              />
              <Legend items={[{ tone: "info", name: "Under 80%" }, { tone: "warn", name: "80% or more" }, { tone: "bad", name: "Over the allowance" }, { tone: "bad", name: "Allowance", kind: "limit" }, { tone: "warn", name: "80%", kind: "dash" }]} />
              <div>
                <h3 className="text-sm font-medium text-foreground">
                  {picked ? longDay(picked) : "—"} by hour
                  <span className="font-normal text-muted-foreground"> · {pickedTotal === null ? "no data" : `${mibText(pickedTotal)} that day`} · dashed line: even pace {mibText(pace)}/h</span>
                </h3>
                {hourBars.length ? (
                  <PickBars label={`MiB per hour on ${picked}`} bars={hourBars} lines={[{ value: pace, tone: "unk", label: "Even pace" }]} small axis={[hourBars[0]!.label.split("–")[0]!, picked === today?.day ? "now" : hourBars[hourBars.length - 1]!.label.split("–")[1]!]} />
                ) : (
                  <p className="mt-2 text-sm text-muted-foreground">No licence-log entries for this day.</p>
                )}
              </div>
            </div>
          )}
        </Section>
        <Section title="What makes up today" description="By sourcetype, against the same time yesterday. Shown every day, not only when at risk." flush>
          {!a.why ? (
            <p className="px-5 text-sm text-muted-foreground">{a.whyError ? `Couldn't read the breakdown: ${a.whyError}` : "No usage recorded yet today."}</p>
          ) : (
            <div className="space-y-3">
              <p className="px-5 text-sm">{a.why.summary}</p>
              <ul className="divide-y border-t">
                {top.slice(0, 8).map((c) => (
                  <li key={c.name} className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 px-5 py-2 text-sm">
                    <span className="truncate font-mono text-xs" title={c.name}>{c.name}</span>
                    <span className="tabular-nums">{mibText(c.todayMib)}</span>
                    <Meter percent={c.sharePercent} tone="info" label={`${c.name} share of today`} />
                    <span className="text-xs text-muted-foreground tabular-nums">{c.sharePercent}% · yesterday {mibText(c.yesterdayMib)}</span>
                  </li>
                ))}
              </ul>
              {a.latest && a.latest.condition !== "healthy" && <div className="px-5"><Link to="/issues" className="text-sm text-foreground underline-offset-2 hover:underline">Open alarms →</Link></div>}
            </div>
          )}
        </Section>
      </div>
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

interface Bar {
  key: string;
  label: string;
  value: number | null;
  tone: Tone;
}
const FILL: Record<Tone, string> = { ok: "bg-status-ok", warn: "bg-status-warn", bad: "bg-status-bad", info: "bg-status-info", unk: "bg-muted" };
const LINE: Record<Tone, string> = { ok: "border-status-ok", warn: "border-status-warn", bad: "border-status-bad", info: "border-status-info", unk: "border-muted-foreground" };

/** Bars that can be picked with mouse or keyboard; a missing value is a hatched gap, never a zero bar. */
function PickBars({ bars, lines, picked, onPick, label, axis, small }: { bars: Bar[]; lines: Array<{ value: number; tone: Tone; label: string }>; picked?: string; onPick?: (key: string) => void; label: string; axis: [string, string]; small?: boolean }) {
  const max = Math.max(1, ...bars.map((b) => b.value ?? 0), ...lines.map((l) => l.value)) * 1.08;
  const pct = (v: number) => `${Math.min(100, (v / max) * 100)}%`;
  return (
    <div className="mt-2" role="group" aria-label={label}>
      <div className={cn("relative flex items-end gap-[2px] border-b", small ? "h-28" : "h-48")}>
        {lines.map((l) => (
          <div key={l.label} aria-hidden className={cn("pointer-events-none absolute inset-x-0 z-10 border-t-2 border-dashed", LINE[l.tone])} style={{ bottom: pct(l.value) }}>
            <span className="absolute right-0 -translate-y-full text-[10px] text-muted-foreground">{l.label}</span>
          </div>
        ))}
        {bars.map((b) => {
          const tip = `${b.label}: ${b.value === null ? "no licence-log entry" : mibText(b.value)}`;
          const body =
            b.value === null ? (
              <span className="block h-1/3 w-full rounded-sm border border-dashed border-border" />
            ) : (
              <span className={cn("v3-grow-y block w-full rounded-sm transition-[height] duration-(--dur-2)", FILL[b.tone])} style={{ height: pct(b.value) }} />
            );
          return onPick ? (
            <button key={b.key} type="button" title={tip} aria-label={tip} aria-pressed={picked === b.key} onClick={() => onPick(b.key)} className={cn("flex h-full min-w-0 flex-1 items-end rounded-sm outline-offset-1 hover:bg-accent/60", picked === b.key && "bg-accent ring-1 ring-primary/50")}>
              {body}
            </button>
          ) : (
            <span key={b.key} title={tip} className="flex h-full min-w-0 flex-1 items-end">{body}</span>
          );
        })}
      </div>
      <div className="mt-1 flex justify-between text-xs text-muted-foreground">
        <span>{axis[0]}</span>
        <span>{axis[1]}</span>
      </div>
    </div>
  );
}
