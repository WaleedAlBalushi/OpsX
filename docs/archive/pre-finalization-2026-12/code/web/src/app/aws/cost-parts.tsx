import { capAll } from "../report/source";
import { useState } from "react";
import { Link } from "react-router-dom";
import { ChevronRight } from "lucide-react";
import { api } from "../../api";
import { useLoad } from "../../ui";
import type { Cost } from "../../pages/AwsCost";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { cn } from "@/lib/utils";
import { EmptyNote } from "../page";
import { agoText, StatusBadge, type Tone } from "../status";
import { BarList, Disclose } from "./kit";
import { Explain } from "../explain";

// AWS cost parts in the V3 language: where the money goes, increases with their evidence, how the figures reconcile,
// and the read-only billing policy. Same data as the old views (GET /api/aws/billing/:id/cost), which old pages keep.
// Every amount is AWS's own number or an OpsX sum of AWS numbers, labelled; nothing is estimated here.

const money = (v: number | null | undefined, unit = "USD") =>
  v === null || v === undefined || !Number.isFinite(v)
    ? "—"
    : `${v <= -0.005 ? "−" : ""}${unit === "USD" ? "$" : ""}${(Math.abs(v) < 0.005 ? 0 : Math.abs(v)).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${unit === "USD" ? "" : ` ${unit}`}`;
const qty = (q: number | null, unit: string | null) => (q === null ? "—" : `${q.toLocaleString(undefined, { maximumFractionDigits: 3 })} ${unit ?? ""}`.trim());
const monthName = (p: string) => new Date(`${p.slice(0, 7)}-01T00:00:00Z`).toLocaleDateString(undefined, { month: "long", year: "numeric", timeZone: "UTC" });

function Chip({ tone, children }: { tone: Tone; children: string }) {
  return <StatusBadge tone={tone} label={children} className="shrink-0" />;
}

// --- Where the money goes ----------------------------------------------------------------------------------------

export function BreakdownV3({ c }: { c: Cost }) {
  const u = c.summary.unit;
  const months = [...new Set(c.usage.map((x) => x.period))].sort().reverse();
  const [month, setMonth] = useState(months[0] ?? "");
  const rows = c.usage.filter((x) => x.period === month);
  const services = [...new Set(rows.map((x) => x.key.split(" / ")[0]!))]
    .map((svc) => ({ svc, items: rows.filter((x) => x.key.startsWith(`${svc} / `)) }))
    .map((g) => ({ ...g, total: g.items.reduce((m, x) => m + x.amount, 0) }))
    .filter((g) => Math.abs(g.total) >= 0.005)
    .sort((a, b) => b.total - a.total);
  const all = services.reduce((m, g) => m + Math.max(0, g.total), 0);
  const split = (dim: string) => c.months.filter((m) => m.dimension === dim && m.period === month && Math.abs(m.amount) >= 0.005).sort((a, b) => b.amount - a.amount);
  if (!c.usage.length)
    return (
      <EmptyNote title="Usage types not read yet">
        The next billing read adds them (one Cost Explorer request, grouped by service and usage type). Nothing is estimated meanwhile.
      </EmptyNote>
    );
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 text-sm">
          <span className="text-muted-foreground">Month</span>
          <select value={month} onChange={(e) => setMonth(e.target.value)} className="h-8 rounded-md border bg-transparent px-2 text-sm">
            {months.map((m) => <option key={m} value={m}>{monthName(m)}</option>)}
          </select>
        </label>
        <span className="text-sm text-muted-foreground">
          {services.length} service{services.length === 1 ? "" : "s"} · <span className="font-medium text-foreground tabular-nums">{money(all, u)}</span> unblended
        </span>
      </div>
      <ul className="space-y-2">
        {services.map((g, n) => {
          const items = g.items.filter((x) => Math.abs(x.amount) >= 0.005 || (x.quantity ?? 0) > 0).sort((a, b) => b.amount - a.amount);
          const share = all > 0 ? Math.max(0, g.total) / all : 0;
          // Said once for the service when every row is still AWS's estimate; per row only when they differ.
          const allEstimated = items.length > 0 && items.every((x) => x.estimated);
          return (
            <li key={g.svc}>
              <Collapsible defaultOpen={n === 0} className="rounded-xl border bg-card">
                <CollapsibleTrigger className="group/svc flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-accent/50">
                  <ChevronRight className="size-4 shrink-0 text-muted-foreground transition-transform duration-(--dur-2) group-data-[state=open]/svc:rotate-90" aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-foreground" title={g.svc}>{g.svc}</span>
                    <span className="mt-1 block h-1.5 max-w-xs overflow-hidden rounded-full bg-muted">
                      <span className="block h-full rounded-full bg-status-info" style={{ width: `${Math.max(1, share * 100)}%` }} />
                    </span>
                  </span>
                  <span className="text-right">
                    <span className="block text-sm font-medium tabular-nums">{money(g.total, u)}</span>
                    <span className="block text-xs text-muted-foreground tabular-nums">
                      {Math.round(share * 100)}% · {items.length} usage type{items.length === 1 ? "" : "s"}
                      {allEstimated && <span className="text-status-warn"> · AWS estimate</span>}
                    </span>
                  </span>
                </CollapsibleTrigger>
                <CollapsibleContent>
                  <div className="overflow-x-auto border-t">
                    <table className="w-full min-w-[640px] text-sm">
                      <thead>
                        <tr className="text-left text-xs text-muted-foreground">
                          <th className="py-2 pl-4 font-medium">Usage type</th>
                          <th className="py-2 font-medium">Quantity (AWS)</th>
                          <th className="py-2 text-right font-medium">Unblended</th>
                          <th className="py-2 text-right font-medium">Net unblended</th>
                          <th className="py-2 pr-4 text-right font-medium">Amortized</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y">
                        {items.slice(0, capAll(25)).map((x) => (
                          <tr key={x.key}>
                            <td className="max-w-80 py-1.5 pl-4">
                              <span className="block truncate font-mono text-xs" title={x.key.slice(g.svc.length + 3)}>{x.key.slice(g.svc.length + 3)}</span>
                              {x.estimated && !allEstimated && <span className="text-xs text-status-warn">AWS estimate</span>}
                            </td>
                            <td className="py-1.5 text-muted-foreground tabular-nums">{qty(x.quantity, x.quantityUnit)}</td>
                            <td className="py-1.5 text-right tabular-nums">{money(x.amount, u)}</td>
                            <td className="py-1.5 text-right text-muted-foreground tabular-nums">{money(x.costs?.NetUnblendedCost, u)}</td>
                            <td className="py-1.5 pr-4 text-right text-muted-foreground tabular-nums">{money(x.costs?.AmortizedCost, u)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {items.length > 25 && <p className="px-4 py-2 text-xs text-muted-foreground">{items.length - 25} smaller usage types not shown.</p>}
                  </div>
                </CollapsibleContent>
              </Collapsible>
            </li>
          );
        })}
      </ul>
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
        {(["region", "account", "record_type"] as const).map((dim) => (
          <div key={dim} className="rounded-xl border bg-card p-3">
            <h3 className="mb-2 px-2 text-sm font-medium text-foreground">{dim === "region" ? "By Region" : dim === "account" ? "By account" : "By charge type"}</h3>
            <BarList
              label={dim}
              empty="Not read for this month."
              items={split(dim).slice(0, 8).map((m) => ({ key: m.key, label: m.key, value: m.amount, text: money(m.amount, u), tone: m.amount < 0 ? "ok" : "info" }))}
            />
          </div>
        ))}
      </div>
      <p className="text-xs text-muted-foreground"><Explain>{"AWS Cost Explorer, monthly, grouped by service and usage type. A usage type is AWS's billing dimension (instance hours, GB-month of storage, data transfer). Cost per resource isn't read: it needs Cost Explorer's resource-level setting."}</Explain></p>
    </div>
  );
}

// --- Increases and their evidence --------------------------------------------------------------------------------

export function IncreasesV3({ c }: { c: Cost }) {
  const u = c.summary.unit;
  if (!c.explanations.length)
    return (
      <EmptyNote title="No clear increase">
        No service's last 7 days grew clearly against the 7 before (AWS's daily numbers). AWS anomalies, if any, are in the overview.
      </EmptyNote>
    );
  return (
    <ul className="space-y-3">
      {c.explanations.map((x) => {
        const diff = x.last7 - x.prev7;
        const pct = x.prev7 > 0 ? Math.round((diff / x.prev7) * 100) : null;
        return (
          <li key={x.service} className="rounded-xl border bg-card">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b px-4 py-3">
              <div className="min-w-0">
                <h3 className="text-sm font-medium text-foreground">{x.service}</h3>
                <p className="mt-0.5 text-sm text-muted-foreground">{x.verdict}</p>
              </div>
              <div className="text-right">
                <span className="block font-heading text-lg font-medium text-status-warn tabular-nums">+{money(diff, u)}{pct !== null ? ` (${pct}%)` : ""}</span>
                <span className="block text-xs text-muted-foreground tabular-nums">{money(x.last7, u)} vs {money(x.prev7, u)}, 7 days each</span>
              </div>
            </div>
            <div className="grid grid-cols-1 gap-4 p-4 lg:grid-cols-3">
              <section className="space-y-1.5">
                <h4 className="text-xs font-medium text-muted-foreground">AWS anomaly detection</h4>
                {x.awsAnomalies.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No anomaly for this service.</p>
                ) : (
                  <ul className="space-y-1.5">
                    {x.awsAnomalies.map((a, i) => (
                      <li key={i} className="text-sm">
                        <span className="text-foreground">From {a.start ?? "—"} · {money(a.impact, u)} above expected</span>
                        {a.causes.length > 0 && <span className="block text-xs text-muted-foreground">{a.causes.map((r) => [r.usageType, r.region].filter(Boolean).join(" · ")).join("; ")}</span>}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
              <section className="space-y-1.5">
                <h4 className="text-xs font-medium text-muted-foreground">Biggest usage types this month (AWS)</h4>
                {x.topUsage.length === 0 ? (
                  <p className="text-sm text-muted-foreground">Usage types not read yet.</p>
                ) : (
                  <ul className="space-y-1">
                    {x.topUsage.map((t) => (
                      <li key={t.usageType} className="flex items-baseline justify-between gap-3 text-sm">
                        <span className="min-w-0 truncate font-mono text-xs" title={t.usageType}>{t.usageType}</span>
                        <span className="shrink-0 text-right tabular-nums">
                          {money(t.amount, u)}
                          {t.quantity !== null && <span className="block text-xs text-muted-foreground">{qty(t.quantity, t.unit)}</span>}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
              <section className="space-y-1.5">
                <h4 className="text-xs font-medium text-muted-foreground">Resources OpsX saw change in the window</h4>
                {x.changesNear.length === 0 ? (
                  <p className="text-sm text-muted-foreground">None of the resource types this service bills was created, deleted or resized.</p>
                ) : (
                  <ul className="space-y-1.5">
                    {x.changesNear.map((ch) => (
                      <li key={`${ch.resource_id}${ch.at}`} className="flex items-start gap-2 text-sm">
                        <Chip tone={ch.kind === "created" ? "ok" : ch.kind === "deleted" ? "bad" : "info"}>{ch.kind}</Chip>
                        <span className="min-w-0">
                          {ch.row_id ? (
                            <Link to={`/aws/resource/${ch.row_id}`} className="break-words text-foreground hover:text-primary hover:underline">{ch.name || ch.resource_id}</Link>
                          ) : (
                            <span className="break-words">{ch.name || ch.resource_id}</span>
                          )}
                          <span className="block text-xs text-muted-foreground">
                            {new Date(ch.at).toLocaleDateString(undefined, { day: "numeric", month: "short" })}
                            {ch.fields?.length ? ` · ${ch.fields.slice(0, 4).join(", ")}` : ""}
                          </span>
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>
            <p className="border-t px-4 py-2 text-xs text-muted-foreground">Possible explanations near the increase, not proven causes.</p>
          </li>
        );
      })}
    </ul>
  );
}

// --- Reconcile the figures ---------------------------------------------------------------------------------------

export function ReconcileV3({ c }: { c: Cost }) {
  const r = c.reconcile;
  const u = c.summary.unit;
  const label = (id: string) => r.figures.find((f) => f.id === id)?.label ?? id;
  return (
    <div className="space-y-4">
      <ul className="grid grid-cols-1 gap-2 md:grid-cols-2 2xl:grid-cols-3">
        {r.figures.map((f) => (
          <li key={f.id} className="rounded-lg border bg-card px-3 py-2.5">
            <div className="flex items-start justify-between gap-3">
              <span className="text-sm font-medium text-foreground">{f.label}</span>
              <span className={cn("shrink-0 rounded px-1 py-px text-[11px] font-medium", f.kind === "aws" ? "bg-status-info/12 text-status-info" : "bg-accent text-muted-foreground")}>{f.kind === "aws" ? "AWS" : "OpsX sum"}</span>
            </div>
            <div className="mt-0.5 font-heading text-lg font-medium tabular-nums">{money(f.value, f.unit)}</div>
            <p className="text-xs text-muted-foreground">{f.definition}</p>
            <p className="mt-1 text-xs text-muted-foreground">
              {f.scope} · {f.period}
              {f.readAt && ` · read ${agoText(f.readAt)}`}
            </p>
            <p className="truncate font-mono text-[11px] text-muted-foreground/80" title={f.source}>{f.source}</p>
          </li>
        ))}
      </ul>
      <section className="space-y-2">
        <h3 className="text-sm font-medium text-foreground">Why the figures differ <span className="font-normal text-muted-foreground">· OpsX arithmetic over AWS's numbers</span></h3>
        {r.differences.length === 0 ? (
          <p className="text-sm text-muted-foreground">The figures agree to the cent.</p>
        ) : (
          <ul className="divide-y rounded-lg border bg-card">
            {r.differences.map((d) => {
              const done = Math.abs(d.remainder) < 0.01;
              return (
                <li key={d.between.join("|")} className="space-y-1 px-3 py-2.5 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <Chip tone={done ? "ok" : "warn"}>{done ? "Explained" : "Partly explained"}</Chip>
                    <span className="font-medium text-foreground">{label(d.between[0])} − {label(d.between[1])} = <span className="tabular-nums">{money(d.amount, u)}</span></span>
                  </div>
                  {d.explained.map((e) => (
                    <p key={e.part} className="text-muted-foreground"><span className="text-foreground">{e.part}</span>: <span className="tabular-nums">{money(e.amount, u)}</span> · {e.why}</p>
                  ))}
                  {!done && <p className="text-status-warn">Not explained by cost types: <span className="tabular-nums">{money(d.remainder, u)}</span></p>}
                  <p className="text-xs text-muted-foreground">{d.note}</p>
                </li>
              );
            })}
          </ul>
        )}
        <p className="text-xs text-muted-foreground tabular-nums">
          This month so far (AWS record types): credits {money(r.components.credits, u)} · refunds {money(r.components.refunds, u)} · tax {money(r.components.tax, u)} · discounts {money(r.components.discounts, u)}.
        </p>
      </section>
    </div>
  );
}

// --- Read-only billing policy ------------------------------------------------------------------------------------

export function PolicyCardV3() {
  const p = useLoad(() => api.get<{ document: unknown; lines: Array<{ action: string; why: string }> }>("/aws/billing/policy"), []);
  if (!p.data) return null;
  return (
    <Disclose title={<>Read-only billing policy <span className="font-normal text-muted-foreground">· {p.data.lines.length} actions</span></>}>
      <div className="space-y-3">
        <p className="text-muted-foreground">Attach it to the billing role. Cost Explorer actions are charged per request by AWS; the others are free reads.</p>
        <ul className="divide-y rounded-lg border">
          {p.data.lines.map((l) => (
            <li key={l.action} className="grid grid-cols-1 gap-0.5 px-3 py-1.5 sm:grid-cols-[minmax(0,16rem)_1fr] sm:gap-3">
              <span className="truncate font-mono text-xs text-foreground" title={l.action}>{l.action}</span>
              <span className="text-muted-foreground">{l.why}</span>
            </li>
          ))}
        </ul>
        <pre className="max-h-72 overflow-auto rounded-lg bg-muted/50 p-3 font-mono text-xs">{JSON.stringify(p.data.document, null, 2)}</pre>
      </div>
    </Disclose>
  );
}
