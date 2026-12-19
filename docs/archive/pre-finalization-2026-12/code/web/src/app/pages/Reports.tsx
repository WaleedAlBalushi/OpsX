import { Link, useSearchParams } from "react-router-dom";
import { useEffect } from "react";
import { ArrowLeft, ArrowRight, FileText } from "lucide-react";
import { api } from "../../api";
import { TopbarOff } from "../../kit";
import { useInScope, useScope } from "../../scope";
import { customerParam } from "../../scope-url";
import { useLoad } from "../../ui";
import { Coverage } from "../../pages/Coverage";
import { AwsDoc, CATALOG, DailyReport, EvidenceDoc, HostDoc, IngestionDoc, type Customer, type ReportKey } from "../../pages/Reports";
import { GapDocV3, OperationsDocV3, ServiceDocV3 } from "../report-docs";
import { openReport } from "../report/generate";
import { useReportFacts } from "../report/source";
import { agoText } from "../status";
import { Button } from "@/components/ui/button";
import type { ReactNode } from "react";
import { EmptyNote, ErrorBlock, LoadingBlock, PageHeader, Section, V3Page } from "../page";
import type { Tone } from "../status";

function ReportsFrame({ title, tone, sub, actions, children }: { title: ReactNode; tone?: Tone; sub?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <V3Page>
      <PageHeader eyebrow="Reports & Evidence" title={title} tone={tone} sub={sub} actions={actions} />
      {children}
    </V3Page>
  );
}

// Reports & Evidence · Reports (V3). "Which report do I need, for whom, and over what period?" Choose a report, then
// its customer and period; every report says what was measured and what wasn't available. The service, gap and
// operational health documents are V3 (../report-docs.tsx); the others are the existing print-ready documents,
// embedded. Owner APIs: /api/customers, /api/changes, /api/situations, and each report's own /api/reports/... endpoint.

export function ReportsPage() {
  const customers = useLoad(() => api.get<Customer[]>("/customers"));
  const changes = useLoad(() => api.get<{ requests: Array<{ id: string; number: number; title: string; stage: string; customer_id: string | null }> }>("/changes"));
  const situations = useLoad(() =>
    api.get<{ situations: Array<{ id: string; title: string; customer_id: string | null }>; resolved: Array<{ id: string; title: string; customer_id: string | null }> }>("/situations"),
  );
  const [params, setParams] = useSearchParams();
  const inScope = useInScope();
  const { scope } = useScope();
  const list = (customers.data ?? []).filter((c) => inScope(c.id, true));
  const requests = (changes.data?.requests ?? []).filter((r) => inScope(r.customer_id));
  const investigations = [...(situations.data?.situations ?? []), ...(situations.data?.resolved ?? [])].filter((x) => inScope(x.customer_id)).slice(0, 30);
  const key = params.get("report") as ReportKey | null;
  const entry = CATALOG.find((i) => i.key === key);
  const set = (p: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(p)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    setParams(next, { replace: true });
  };
  const customer = list.find((c) => c.id === (customerParam(params) ?? scope)) ?? (list.length === 1 ? list[0] : undefined);
  const period = Number(params.get("days")) === 30 ? 30 : 7;
  const proof = params.get("change");
  const ready = entry && (!entry.customer || customer) && (entry.key !== "evidence" || proof);
  useReportFacts(entry ? { title: entry.title, kind: entry.group, customerId: entry.customer ? customer?.id : undefined, customer: entry.customer ? customer?.name : undefined } : null, true);
  const groups = [...new Set(CATALOG.map((i) => i.group))];
  return (
    <ReportsFrame
      title={entry ? entry.title : "Reports"}
      sub={entry ? entry.sub : "Choose a report, then its customer and period. Every report says what was measured and what wasn't available."}
      actions={entry && <Button variant="outline" size="sm" onClick={() => set({ report: null, change: null })}><ArrowLeft /> All reports</Button>}
    >
      <ErrorBlock error={customers.error} what="customers" />
      {!customers.data && !customers.error && <LoadingBlock rows={6} />}
      {!entry && customers.data && (list.length === 0 ? (
        <EmptyNote title="No customers yet">Reports are built from check results. Add a customer and approve its baseline first.</EmptyNote>
      ) : (
        // One grouped list (was a column of near-empty cards, one group each): a report per row, what it covers and for
        // whom beside it. KPIs has its own menu entry, so it isn't repeated here.
        <div className="overflow-hidden rounded-xl border bg-card">
          {groups.map((g) => (
            <section key={g} aria-labelledby={`rg-${g}`}>
              <h2 id={`rg-${g}`} className="border-b bg-muted/30 px-4 py-1.5 text-xs font-medium text-muted-foreground">{g}</h2>
              <ul className="divide-y border-b last:border-b-0">
                {CATALOG.filter((i) => i.group === g).map((i) => (
                  <li key={i.key}>
                    <button
                      type="button"
                      onClick={() => set({ report: i.key })}
                      className="group/r grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 px-4 py-3 text-left transition-colors duration-(--dur-1) hover:bg-accent/50 focus-visible:bg-accent focus-visible:outline-none md:grid-cols-[auto_minmax(0,1fr)_11rem_auto]"
                    >
                      <FileText className="size-4 text-primary" aria-hidden />
                      <span className="min-w-0">
                        <span className="block text-sm font-medium text-foreground">{i.title}</span>
                        <span className="block truncate text-xs text-muted-foreground">{i.sub}</span>
                      </span>
                      <span className="hidden text-xs text-muted-foreground md:block">
                        {i.customer ? "Per customer" : "All customers"}
                        {i.period ? " · 7 or 30 days" : ""}
                      </span>
                      <span className="inline-flex items-center gap-1 text-sm text-primary">
                        Build <ArrowRight className="size-3.5 transition-transform duration-(--dur-1) group-hover/r:translate-x-0.5" aria-hidden />
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      ))}
      {!entry && customers.data && <MadeReports />}
      {entry && (
        <>
          <div data-no-report className="flex flex-wrap items-center gap-2">
            {entry.customer && (
              <select aria-label="Customer" value={customer?.id ?? ""} onChange={(e) => set({ customer: e.target.value })} className="h-9 rounded-md border bg-transparent px-2 text-sm">
                <option value="" disabled>Choose a customer</option>
                {list.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            )}
            {entry.period && (
              <div role="group" aria-label="Period" className="ox-segs h-8">
                {[7, 30].map((d) => (
                  <button key={d} type="button" aria-pressed={period === d} onClick={() => set({ days: String(d) })} className="ox-seg h-full">
                    {d} days
                  </button>
                ))}
              </div>
            )}
            {entry.key === "evidence" && (
              <select aria-label="Investigation or change" value={proof ?? ""} onChange={(e) => set({ change: e.target.value })} className="h-9 max-w-md rounded-md border bg-transparent px-2 text-sm">
                <option value="" disabled>Choose an investigation or change</option>
                {investigations.length > 0 && <optgroup label="Investigations">{investigations.map((x) => <option key={x.id} value={`s:${x.id}`}>{x.title}</option>)}</optgroup>}
                {requests.length > 0 && <optgroup label="Changes">{requests.map((r) => <option key={r.id} value={r.id}>CHG-{String(r.number).padStart(3, "0")} · {r.title}</option>)}</optgroup>}
              </select>
            )}
          </div>
          {!ready && <EmptyNote title={entry.key === "evidence" ? "Choose an investigation or a change" : "Choose a customer to build this report"} />}
          {ready && entry.key === "service" && customer && <ServiceDocV3 customer={customer} />}
          {ready && entry.key === "gaps" && customer && <GapDocV3 customer={customer} period={period} />}
          {ready && entry.key === "operations" && customer && <OperationsDocV3 customer={customer} period={period} />}
          {ready && !["service", "gaps", "operations"].includes(entry.key) && (
            <div className="legacy rp-doc">
              {entry.key === "daily" && customer && <DailyReport customer={customer} />}
              {entry.key === "ingestion" && <IngestionDoc />}
              {entry.key === "aws" && <AwsDoc />}
              {entry.key === "coverage" && (
                <TopbarOff.Provider value={true}>
                  <div className="stack"><Coverage /></div>
                </TopbarOff.Provider>
              )}
              {entry.key === "hosts" && <HostDoc />}
              {entry.key === "evidence" && proof && !proof.startsWith("s:") && <EvidenceDoc id={proof} />}
              {entry.key === "evidence" && proof?.startsWith("s:") && (
                <div className="v3">
                  <EmptyNote title="The investigation is its own evidence" action={<Button asChild size="sm"><Link to={`/issues/situations/${proof.slice(2)}?print=1`}>Open its report</Link></Button>}>
                    Its report holds every view: what happened, evidence, findings, impact and recovery.
                  </EmptyNote>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </ReportsFrame>
  );
}

// Every report made from any page (report/generate.tsx), recorded and signed when it was exported. ?doc=<id> opens one:
// the link a manager gets. Your own; a SOC lead or admin sees all of their customers'.
interface Made { id: string; ref: string; at: string; by: string; audience: "internal" | "customer"; title: string; customer: string | null }
function MadeReports() {
  const [params, setParams] = useSearchParams();
  const asked = params.get("doc");
  const { scope } = useScope();
  const list = useLoad(() => api.get<Made[]>(`/reports/documents${scope ? `?customerId=${scope}` : ""}`), [scope]);
  useEffect(() => {
    if (!asked) return;
    openReport({ stored: asked });
    const p = new URLSearchParams(params);
    p.delete("doc");
    setParams(p, { replace: true });
  }, [asked]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Section title="Made from your pages" description="Use Report on any page. What you export is recorded here with its signature." flush>
      <div className="px-5"><ErrorBlock error={list.error} what="recorded reports" /></div>
      {!list.data && !list.error && <div className="px-5"><LoadingBlock rows={3} /></div>}
      {list.data?.length === 0 && <div className="px-5"><EmptyNote title="No report recorded yet">Open a customer, a source or a problem and choose Report in the header.</EmptyNote></div>}
      {!!list.data?.length && (
        <ul className="divide-y border-t">
          {list.data.map((r) => (
            <li key={r.id}>
              <button type="button" onClick={() => openReport({ stored: r.id })} className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-5 py-2.5 text-left transition-colors hover:bg-accent/50 focus-visible:bg-accent focus-visible:outline-none md:grid-cols-[5.5rem_minmax(0,1fr)_7rem_auto]">
                <span className="hidden font-mono text-xs text-muted-foreground md:block">{r.ref}</span>
                <span className="min-w-0">
                  <span className="block truncate text-sm text-foreground">{r.title}</span>
                  <span className="block truncate text-xs text-muted-foreground">{r.customer ?? "All customers"} · {r.by}</span>
                </span>
                <span className="hidden text-xs text-muted-foreground md:block">{r.audience === "customer" ? "Customer copy" : "Internal"}</span>
                <span className="text-xs text-muted-foreground tabular-nums">{agoText(r.at)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
