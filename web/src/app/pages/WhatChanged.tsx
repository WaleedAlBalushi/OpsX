import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../../api";
import { useScope } from "../../scope";
import { useLoad } from "../../ui";
import { cn } from "@/lib/utils";
import { EmptyNote, ErrorBlock, LoadingBlock, PageHeader, Section, V3Page } from "../page";
import { localZone, Pager, useTable } from "../table";

// Command Center · What changed (V3). "What changed around the time something went wrong?" One timeline of
// monitoring, Splunk, AWS and OpsX events. A change at the same time isn't proof it caused anything.
// Owner API: GET /api/console/changed?hours=&customerId=.

interface Changed {
  hours: number;
  limit: number;
  awsConnected: boolean;
  rows: Array<{ at: string; source: string; what: string; detail: string | null; customer: string | null; to: string | null }>;
}

const dayOf = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
const timeOf = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
// A source word to a dot colour; unknown sources stay neutral.
const DOT: Record<string, string> = { Monitoring: "bg-status-warn", Splunk: "bg-status-info", AWS: "bg-primary", OpsX: "bg-muted-foreground" };

export function WhatChangedPage() {
  const { scope, hours } = useScope();
  const { data, error } = useLoad(() => api.get<Changed>(`/console/changed?hours=${hours}${scope ? `&customerId=${scope}` : ""}`), [scope, hours]);
  // The source filter lives in the address (?source=AWS), so another page can link straight to "AWS changes" and
  // Back keeps it.
  const [params, setParams] = useSearchParams();
  const source = params.get("source") ?? "";
  const setSource = (v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set("source", v);
    else next.delete("source");
    setParams(next, { replace: true });
  };
  const [text, setText] = useState("");
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of data?.rows ?? []) m.set(r.source, (m.get(r.source) ?? 0) + 1);
    return [...m].sort((a, b) => b[1] - a[1]);
  }, [data]);
  const q = text.trim().toLowerCase();
  const rows = useMemo(
    () => (data?.rows ?? []).filter((r) => (!source || r.source === source) && (!q || `${r.what} ${r.detail ?? ""} ${r.customer ?? ""}`.toLowerCase().includes(q))),
    [data, source, q],
  );
  // Newest first, 50 events a page (the page used to draw every event at once, about 6,000 px for a day).
  const table = useTable(rows, (r) => r.at, { resetOn: [source, q, scope, hours] });
  const days = useMemo(() => {
    const m = new Map<string, typeof rows>();
    for (const r of table.rows) m.set(dayOf(r.at), [...(m.get(dayOf(r.at)) ?? []), r]);
    return [...m];
  }, [table.rows]); // eslint-disable-line react-hooks/exhaustive-deps
  const perDay = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of rows) m.set(dayOf(r.at), (m.get(dayOf(r.at)) ?? 0) + 1);
    return m;
  }, [rows]);
  const span = hours === 168 ? "7 days" : `${hours} hours`;
  return (
    <V3Page>
      <PageHeader
                title={data ? `${data.rows.length}${data.rows.length >= data.limit ? "+" : ""} change${data.rows.length === 1 ? "" : "s"} in the last ${span}` : "What changed?"}
        sub="Monitoring, Splunk, AWS and OpsX events on one timeline. Something changing at the same time isn't proof it caused a problem."
      />
      <ErrorBlock error={error} what="what changed" />
      {!data && !error && <LoadingBlock rows={6} />}
      {data && (
        <>
          {!data.awsConnected && <p className="text-sm text-muted-foreground">AWS changes aren't included because no AWS account is connected.</p>}
          <div className="flex flex-wrap items-center gap-2">
            <div role="group" aria-label="Source" className="flex flex-wrap gap-1.5">
              <button type="button" aria-pressed={!source} onClick={() => setSource("")} className={cn("h-8 rounded-md border px-3 text-sm text-muted-foreground transition-colors hover:text-foreground", !source && "border-primary/60 bg-primary/10 text-foreground")}>
                All <span className="tabular-nums">{data.rows.length}</span>
              </button>
              {counts.map(([s, n]) => (
                <button key={s} type="button" aria-pressed={source === s} onClick={() => setSource(source === s ? "" : s)} className={cn("inline-flex h-8 items-center gap-1.5 rounded-md border px-3 text-sm text-muted-foreground transition-colors hover:text-foreground", source === s && "border-primary/60 bg-primary/10 text-foreground")}>
                  <span className={cn("size-2 rounded-full", DOT[s] ?? "bg-muted-foreground/50")} aria-hidden />
                  {s} <span className="tabular-nums">{n}</span>
                </button>
              ))}
            </div>
            <input type="search" aria-label="Search changes" placeholder="Search what, detail or customer" value={text} onChange={(e) => setText(e.target.value)} className="h-8 min-w-56 flex-1 rounded-md border bg-transparent px-3 text-sm" />
          </div>
          {rows.length === 0 ? (
            <EmptyNote title="Nothing recorded">Nothing changed in this period{source || q ? " that matches" : ""}. Choose a longer window at the top.</EmptyNote>
          ) : (
            days.map(([label, items]) => (
              <Section key={label} title={label} description={
                (perDay.get(label) ?? items.length) > items.length
                  ? `${items.length} of ${perDay.get(label)} events on this page`
                  : `${items.length} event${items.length === 1 ? "" : "s"}`
              } flush>
                <ol className="divide-y border-t">
                  {items.map((r, i) => {
                    const body = (
                      <>
                        <span className="font-mono text-xs text-muted-foreground tabular-nums">{timeOf(r.at)}</span>
                        <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                          <span className={cn("size-2 rounded-full", DOT[r.source] ?? "bg-muted-foreground/50")} aria-hidden />
                          {r.source}
                        </span>
                        <span className="min-w-0">
                          <span className="font-medium text-foreground">{r.what}</span>
                          {r.detail && <span className="block text-xs break-words text-muted-foreground">{r.detail}</span>}
                        </span>
                        <span className="text-right text-xs text-muted-foreground">{r.customer ?? ""}</span>
                      </>
                    );
                    const cls = "grid grid-cols-[48px_110px_1fr] items-start gap-3 px-5 py-2.5 text-sm md:grid-cols-[48px_110px_1fr_140px]";
                    return (
                      <li key={i}>
                        {r.to ? <Link to={r.to} className={cn(cls, "transition-colors hover:bg-accent")}>{body}</Link> : <div className={cls}>{body}</div>}
                      </li>
                    );
                  })}
                </ol>
              </Section>
            ))
          )}
          <Pager table={table} noun="events" />
          <p className="text-xs text-muted-foreground">
            Times in {localZone()}.
            {data.rows.length >= data.limit ? ` Showing the newest ${data.limit}. Choose a shorter window or a customer to see the rest.` : ""}
          </p>
        </>
      )}
    </V3Page>
  );
}
