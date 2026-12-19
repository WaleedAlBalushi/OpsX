import { capAll } from "../report/source";
import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../../api";
import { size } from "../../console/deck";
import { usePortfolio } from "../../portfolio";
import { useLoad } from "../../ui";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { downloadCsv } from "../export";
import { openReport } from "../report/generate";
import { ErrorBlock, LoadingBlock, Section, StatStrip } from "../page";
import { StatusIcon, type Tone } from "../status";
import { ExportMenu } from "./Telemetry";

// Ingestion analysis for one customer (final improvements part 2): what drives the volume, how it compares with earlier
// periods, which days were unusual, where the month is heading, and what to do about it. Every figure says whether it is
// measured (Splunk's licence usage log), estimated (a projection from measured days) or not attributed (Splunk squashed
// host or source). The customer allowance and the shared Splunk licence stay separate limits. Reads:
// GET /api/customers/:id/ingestion (allowance, 30 days) and GET /api/customers/:id/ingestion/breakdown (contributors).

interface Contributor { name: string; today: number; yesterday: number; weekAvg: number }
interface Breakdown {
  day: string;
  timezone: string;
  complete: boolean;
  errors: string[];
  totals: { today: number; yesterday: number; weekAvg: number };
  unattributed: { host: { today: number; weekAvg: number }; sourcetype: { today: number; weekAvg: number } };
  hosts: Contributor[];
  sourcetypes: Contributor[];
  indexes: Contributor[];
}
interface Usage {
  allowance: { mib: number } | null;
  today: { usedMib: number | null; hoursElapsed: number; projection: { value: number; confidence: string } | null };
  days: Array<{ day: string; mib: number | null }>;
  errors: string[];
  licences: Array<{ name: string; shared: boolean; quotaBytes: number | null; usedBytes: number | null }>;
}
type By = "sourcetypes" | "hosts" | "indexes";
const BY_LABEL: Record<By, string> = { sourcetypes: "Log type", hosts: "Host", indexes: "Index" };

const change = (now: number, then: number) => (then > 0 ? Math.round((now / then - 1) * 100) : null);
const signed = (n: number | null) => (n === null ? "new" : `${n > 0 ? "+" : n < 0 ? "−" : "±"}${Math.abs(n)}%`);
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2]! : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2) : null;
};

export function IngestionAnalysis({ customerId }: { customerId: string }) {
  const usage = useLoad(() => api.get<Usage>(`/customers/${customerId}/ingestion`), [customerId]);
  const split = useLoad(() => api.get<Breakdown>(`/customers/${customerId}/ingestion/breakdown`), [customerId]);
  const { rows: portfolio } = usePortfolio();
  const [by, setBy] = useState<By>("sourcetypes");
  const [term, setTerm] = useState("");
  const [all, setAll] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const name = portfolio?.find((r) => r.id === customerId)?.name ?? "this customer";
  const u = usage.data;
  const b = split.data;
  // Measured complete days (today is partial and kept apart).
  const past = (u?.days ?? []).slice(0, -1).filter((d): d is { day: string; mib: number } => d.mib !== null);
  const last7 = past.slice(-7);
  const prev7 = past.slice(-14, -7);
  const avg = (l: Array<{ mib: number }>) => (l.length ? l.reduce((n, d) => n + d.mib, 0) / l.length : null);
  const a7 = avg(last7);
  const p7 = avg(prev7);
  const total30 = past.reduce((n, d) => n + d.mib, 0);
  const med = median(past.map((d) => d.mib));
  const unusual = med ? past.filter((d) => d.mib > med * 1.5 || d.mib < med * 0.5).map((d) => ({ ...d, high: d.mib > med })) : [];
  const allow = u?.allowance?.mib ?? null;
  const overDays = allow ? past.filter((d) => d.mib > allow).length : 0;
  // Month estimate: measured days of this month so far + the recent daily average for the days left. An estimate.
  const nowDay = new Date();
  const monthDays = new Date(nowDay.getFullYear(), nowDay.getMonth() + 1, 0).getDate();
  const monthKey = (b?.day ?? u?.days.at(-1)?.day ?? "").slice(0, 7);
  const monthSoFar = past.filter((d) => d.day.startsWith(monthKey));
  const monthMeasured = monthSoFar.reduce((n, d) => n + d.mib, 0) + (u?.today.usedMib ?? 0);
  const leftDays = Math.max(0, monthDays - monthSoFar.length - 1) + (u?.today.projection ? 1 - Math.min(1, (u.today.hoursElapsed ?? 0) / 24) : 0);
  const monthEstimate = a7 !== null ? monthMeasured + a7 * leftDays : null;
  const shared = (u?.licences ?? []).filter((l) => l.shared && l.quotaBytes);
  const list = (b?.[by] ?? []).filter((c) => !term.trim() || c.name.toLowerCase().includes(term.trim().toLowerCase()));
  const shown = all ? list : list.slice(0, capAll(12));
  const unattributed = by === "hosts" ? b?.unattributed.host : by === "sourcetypes" ? b?.unattributed.sourcetype : null;
  const todayTotal = b?.totals.today ?? 0;
  // Recommendations come only from measured evidence above; each names its evidence.
  const recs: Array<{ tone: Tone; text: string; to?: string }> = [];
  if (u && allow && u.today.projection && u.today.projection.value > allow)
    recs.push({ tone: "warn", text: `At today's pace the day may end near ${size(u.today.projection.value)}, over the ${size(allow)} allowance (estimate, ${u.today.projection.confidence} confidence). Review the largest log types below before the day ends.` });
  for (const c of (b?.sourcetypes ?? []).slice(0, 10)) {
    const ch = change(c.today, c.yesterday);
    if (todayTotal && c.today / todayTotal >= 0.1 && ch !== null && ch >= 50)
      recs.push({ tone: "warn", text: `${c.name} grew ${signed(ch)} against the same hours yesterday (${size(c.today)} vs ${size(c.yesterday)}) and is ${Math.round((c.today / todayTotal) * 100)}% of today. Check for a new source, a noisy setting or a duplicate input.` });
  }
  for (const c of (b?.hosts ?? []).filter((h) => h.weekAvg > 1 && h.today === 0 && h.yesterday > 0).slice(0, 5))
    recs.push({ tone: "bad", text: `${c.name} sent ${size(c.weekAvg)} on an average day last week but nothing today so far. It may have stopped: check its history.`, to: `/customers/${customerId}/telemetry?mode=history` });
  if (overDays) recs.push({ tone: "warn", text: `${overDays} of the last ${past.length} measured days were over the allowance. Agree a new allowance with the customer, or reduce the largest contributors.` });
  if (b && b.unattributed.sourcetype.today > todayTotal * 0.2 && todayTotal > 0)
    recs.push({ tone: "unk", text: `${Math.round((b.unattributed.sourcetype.today / todayTotal) * 100)}% of today isn't attributed by Splunk (squashed licence entries). Raise squash_threshold on the licence manager to see more.` });
  for (const l of shared) if (l.usedBytes !== null && l.quotaBytes && l.usedBytes / l.quotaBytes >= 0.8) recs.push({ tone: "warn", text: `The shared Splunk licence on ${l.name} is at ${Math.round((l.usedBytes / l.quotaBytes) * 100)}% for all its customers. Its capacity is separate from this customer's allowance.` });
  const meta = {
    title: "Ingestion analysis",
    scope: name,
    filters: `${BY_LABEL[by]}${term.trim() ? ` · search "${term.trim()}"` : ""}`,
    legend: ["Measured: Splunk's licence usage log. Estimated: projections from measured days. Not attributed: entries Splunk squashed (no host or source).", `Customer day: ${b?.timezone ?? ""}.`],
  };
  const csv = () =>
    downloadCsv(meta, ["Group", "Name", "Today MiB (measured)", "Same hours yesterday MiB", "Change %", "Average day, previous 7 days MiB", "Share of today %"], [
      ...(["sourcetypes", "hosts", "indexes"] as By[]).flatMap((k) => (b?.[k] ?? []).map((c) => [BY_LABEL[k], c.name, c.today.toFixed(3), c.yesterday.toFixed(3), change(c.today, c.yesterday) ?? "", c.weekAvg.toFixed(3), todayTotal ? ((c.today / todayTotal) * 100).toFixed(1) : ""])),
      ...past.map((d) => ["Day", d.day, d.mib.toFixed(3), "", "", "", ""]),
    ]);
  const err = usage.error ?? split.error;
  // Unread data is unknown, never 0 (core rule): with a Splunk part unreadable, no total, comparison or advice is shown.
  const known = !!b && !!u && b.complete && u.errors.length === 0;
  const unknown = (note: string) => ({ value: "—", note });
  return (
    <div ref={box} className="flex flex-col gap-5">
      <Section
        title="Analysis"
        description={`What drives ${name}'s volume and how it compares. Measured from Splunk's licence usage log; estimates say so.`}
        action={<ExportMenu onCsv={b || u ? csv : undefined} onPrint={() => openReport({ root: box.current, own: { title: meta.title, filters: meta.filters ? [meta.filters] : [] } })} />}
      >
        <ErrorBlock error={err} what="the ingestion analysis" />
        {(!u || !b) && !err && <LoadingBlock rows={4} />}
        {u && b && (
          <div className="flex flex-col gap-4">
            {(!b.complete || u.errors.length > 0) && (
              <p className="flex items-start gap-2 rounded-lg border border-status-warn/40 bg-status-warn/5 px-3 py-2 text-sm">
                <StatusIcon tone="unk" className="mt-0.5" />
                Not every Splunk part could be read, so totals below are incomplete, never smaller numbers that look real. {[...new Set([...b.errors, ...u.errors])].slice(0, 3).join(" · ")}
              </p>
            )}
            <StatStrip
              className="lg:grid-cols-5"
              items={!known ? [
                { label: "Today so far", ...unknown("unknown: a Splunk part can't be read") },
                { label: "Average day, last 7", ...unknown("unknown") },
                { label: "Last 30 days", ...unknown("unknown") },
                { label: "This month", ...unknown("no estimate without complete data") },
                { label: "Days over allowance", ...unknown(allow ? "unknown" : "no allowance set") },
              ] : [
                { label: "Today so far", value: size(b.totals.today), note: `${signed(change(b.totals.today, b.totals.yesterday))} vs same hours yesterday · measured` },
                { label: "Average day, last 7", value: a7 === null ? "—" : size(a7), note: p7 && a7 !== null ? `${signed(change(a7, p7))} vs the 7 days before` : "needs 14 measured days to compare" },
                { label: "Last 30 days", value: size(total30), note: `${past.length} measured days · median ${med === null ? "—" : size(med)}` },
                { label: "This month", value: monthEstimate === null ? "—" : `≈ ${size(monthEstimate)}`, note: `estimate: ${size(monthMeasured)} measured + recent average for the rest` },
                { label: "Days over allowance", value: allow ? overDays : "—", tone: overDays ? "warn" : undefined, note: allow ? `of ${past.length} measured, allowance ${size(allow)}` : "no allowance set" },
              ]}
            />
            <div className="grid gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
              <div className="flex min-w-0 flex-col gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <div role="group" aria-label="Group by" className="inline-flex h-8 rounded-md border p-0.5">
                    {(["sourcetypes", "hosts", "indexes"] as By[]).map((k) => (
                      <button key={k} type="button" aria-pressed={by === k} onClick={() => { setBy(k); setAll(false); }} className="ox-seg h-7 px-3 text-xs">
                        {k === "indexes" ? "Indexes" : `${BY_LABEL[k]}s`}
                      </button>
                    ))}
                  </div>
                  <Input type="search" aria-label={`Search ${BY_LABEL[by].toLowerCase()}s`} placeholder={`Search ${by === "indexes" ? "indexes" : `${BY_LABEL[by].toLowerCase()}s`}`} className="ml-auto h-8 w-48" value={term} onChange={(e) => setTerm(e.target.value)} />
                </div>
                <div className="overflow-x-auto rounded-xl border bg-card">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="pl-4">{BY_LABEL[by]}</TableHead>
                        <TableHead className="text-right">Today</TableHead>
                        <TableHead className="text-right">Same hours yesterday</TableHead>
                        <TableHead className="text-right">Change</TableHead>
                        <TableHead className="text-right">Avg day, prev 7</TableHead>
                        <TableHead className="pr-4">Share of today</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {shown.map((c) => {
                        const ch = change(c.today, c.yesterday);
                        const share = todayTotal ? c.today / todayTotal : 0;
                        const hot = share >= 0.1 && ch !== null && ch >= 50;
                        return (
                          <TableRow key={c.name}>
                            <TableCell className="max-w-64 pl-4"><span className="block truncate font-mono text-xs" title={c.name}>{c.name}</span></TableCell>
                            <TableCell className="text-right tabular-nums">{size(c.today)}</TableCell>
                            <TableCell className="text-right text-muted-foreground tabular-nums">{size(c.yesterday)}</TableCell>
                            <TableCell className={cn("text-right tabular-nums", hot ? "font-medium text-status-warn" : ch !== null && ch <= -50 ? "text-status-info" : "text-muted-foreground")}>{c.today || c.yesterday ? signed(ch) : "—"}</TableCell>
                            <TableCell className="text-right text-muted-foreground tabular-nums">{size(c.weekAvg)}</TableCell>
                            <TableCell className="pr-4">
                              <span className="flex items-center gap-2">
                                <span className="h-1.5 w-20 overflow-hidden rounded-full bg-muted"><span className="block h-full bg-status-info" style={{ width: `${Math.round(share * 100)}%` }} /></span>
                                <span className="text-xs tabular-nums text-muted-foreground">{Math.round(share * 100)}%</span>
                              </span>
                            </TableCell>
                          </TableRow>
                        );
                      })}
                      {unattributed && unattributed.today > 0 && (
                        <TableRow>
                          <TableCell className="pl-4 text-xs text-muted-foreground italic" title="Splunk squashed these licence entries: it kept the bytes but not the host or source">Not attributed by Splunk</TableCell>
                          <TableCell className="text-right tabular-nums">{size(unattributed.today)}</TableCell>
                          <TableCell />
                          <TableCell />
                          <TableCell className="text-right text-muted-foreground tabular-nums">{size(unattributed.weekAvg)}</TableCell>
                          <TableCell className="pr-4 text-xs text-muted-foreground">{todayTotal ? `${Math.round((unattributed.today / todayTotal) * 100)}%` : ""}</TableCell>
                        </TableRow>
                      )}
                    </TableBody>
                  </Table>
                  {list.length === 0 && <p className="px-4 py-3 text-sm text-muted-foreground">{term ? "Nothing matches." : !known ? "Unknown while a Splunk part can't be read." : "Nothing measured in the last 8 days."}</p>}
                </div>
                {list.length > 12 && (
                  <button type="button" onClick={() => setAll(!all)} className="self-start text-sm text-primary hover:underline">{all ? "Show the top 12" : `Show all ${list.length}`}</button>
                )}
              </div>
              <div className="flex min-w-0 flex-col gap-4">
                <div>
                  <h3 className="mb-2 text-sm font-medium text-foreground">What to look at</h3>
                  {!known ? (
                    <p className="flex items-center gap-2 text-sm text-muted-foreground"><StatusIcon tone="unk" /> Nothing can be judged until every part of the customer's data is read.</p>
                  ) : recs.length ? (
                    <ul className="space-y-2">
                      {recs.slice(0, capAll(6)).map((r) => (
                        <li key={r.text} className="flex items-start gap-2 text-sm">
                          <StatusIcon tone={r.tone} className="mt-0.5" />
                          <span>{r.text} {r.to && <Link to={r.to} className="text-primary hover:underline">Open</Link>}</span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="flex items-center gap-2 text-sm text-muted-foreground"><StatusIcon tone="ok" /> Nothing unusual in the measured data.</p>
                  )}
                </div>
                <div>
                  <h3 className="mb-2 text-sm font-medium text-foreground">Unusual days · last 30</h3>
                  {!known ? (
                    <p className="text-sm text-muted-foreground">Unknown while a Splunk part can't be read.</p>
                  ) : med === null ? (
                    <p className="text-sm text-muted-foreground">Not enough measured days.</p>
                  ) : unusual.length === 0 ? (
                    <p className="text-sm text-muted-foreground">Every measured day was within half to one and a half times the median ({size(med)}).</p>
                  ) : (
                    <ul className="space-y-1 text-sm">
                      {unusual.slice(-8).reverse().map((d) => (
                        <li key={d.day} className="flex justify-between gap-3">
                          <span className="font-mono text-xs">{d.day}</span>
                          <span className={cn("tabular-nums", d.high ? "text-status-warn" : "text-status-info")}>{size(d.mib)} · {d.high ? "high" : "low"} ({signed(change(d.mib, med))} vs median)</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}
      </Section>
    </div>
  );
}
