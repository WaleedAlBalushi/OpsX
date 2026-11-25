import { Link, useSearchParams } from "react-router-dom";
import { ArrowLeft, ArrowRight, FileText, Printer } from "lucide-react";
import { api } from "../../api";
import { TopbarOff } from "../../kit";
import { useInScope, useScope } from "../../scope";
import { customerParam } from "../../scope-url";
import { useLoad } from "../../ui";
import { Coverage } from "../../pages/Coverage";
import { AwsDoc, CATALOG, DailyReport, EvidenceDoc, GapDoc, HostDoc, IngestionDoc, OperationsDoc, ServiceDoc, type Customer, type ReportKey } from "../../pages/Reports";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { EmptyNote, ErrorBlock, LoadingBlock } from "../page";
import { ReportsFrame } from "./Kpis";

// Reports & Evidence · Reports (V3). "Which report do I need, for whom, and over what period?" Choose a report, then
// its customer and period; every report says what was measured and what wasn't available. The report documents are
// print-ready and stay as they are (embedded). Owner APIs: /api/customers, /api/changes, /api/situations, and each
// report's own /api/reports/... endpoint.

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
        <div className="flex flex-col gap-6">
          {groups.map((g) => (
            <section key={g} className="space-y-2">
              <h2 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{g}</h2>
              <ul className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
                {CATALOG.filter((i) => i.group === g).map((i) => (
                  <li key={i.key}>
                    <button
                      type="button"
                      onClick={() => set({ report: i.key })}
                      className="group/r flex h-full w-full flex-col gap-2 rounded-xl border bg-card p-4 text-left transition-[border-color,box-shadow,translate] duration-(--dur-1) ease-(--ease-out) hover:-translate-y-0.5 hover:border-primary/50 hover:shadow-md"
                    >
                      <span className="flex items-center gap-2 font-heading text-base font-medium text-foreground"><FileText className="size-4 text-primary" /> {i.title}</span>
                      <span className="text-sm text-muted-foreground">{i.sub}</span>
                      <span className="mt-auto flex items-center justify-between pt-2 text-xs text-muted-foreground">
                        <span>{i.customer ? "per customer" : "all customers"}{i.period ? " · 7 or 30 days" : ""}</span>
                        <span className="inline-flex items-center gap-1 text-primary">Build <ArrowRight className="size-3.5 transition-transform group-hover/r:translate-x-0.5" /></span>
                      </span>
                    </button>
                  </li>
                ))}
                {g === groups.at(-1) && (
                  <li>
                    <Link to="/reports/kpis" className="group/r flex h-full flex-col gap-2 rounded-xl border bg-card p-4 transition-[border-color,box-shadow,translate] duration-(--dur-1) hover:-translate-y-0.5 hover:border-primary/50 hover:shadow-md">
                      <span className="flex items-center gap-2 font-heading text-base font-medium"><FileText className="size-4 text-primary" /> KPIs</span>
                      <span className="text-sm text-muted-foreground">Detection and recovery times, with each formula and its limits</span>
                      <span className="mt-auto flex items-center justify-between pt-2 text-xs text-muted-foreground"><span>all customers</span><span className="inline-flex items-center gap-1 text-primary">Open <ArrowRight className="size-3.5" /></span></span>
                    </Link>
                  </li>
                )}
              </ul>
            </section>
          ))}
        </div>
      ))}
      {entry && (
        <>
          <div className="flex flex-wrap items-center gap-2 print:hidden">
            {entry.customer && (
              <select aria-label="Customer" value={customer?.id ?? ""} onChange={(e) => set({ customer: e.target.value })} className="h-9 rounded-md border bg-transparent px-2 text-sm">
                <option value="" disabled>Choose a customer</option>
                {list.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            )}
            {entry.period && (
              <div role="group" aria-label="Period" className="flex h-9 rounded-md border p-0.5">
                {[7, 30].map((d) => (
                  <button key={d} type="button" aria-pressed={period === d} onClick={() => set({ days: String(d) })} className={cn("rounded px-3 text-sm text-muted-foreground transition-colors hover:text-foreground", period === d && "bg-accent text-foreground")}>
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
            {ready && <Button variant="outline" size="sm" className="ml-auto" onClick={() => window.print()}><Printer /> Print</Button>}
          </div>
          {!ready && <EmptyNote title={entry.key === "evidence" ? "Choose an investigation or a change" : "Choose a customer to build this report"} />}
          {ready && (
            <div className="legacy rp-doc">
              {entry.key === "service" && customer && <ServiceDoc customer={customer} />}
              {entry.key === "daily" && customer && <DailyReport customer={customer} />}
              {entry.key === "gaps" && customer && <GapDoc customer={customer} period={period} />}
              {entry.key === "operations" && customer && <OperationsDoc customer={customer} period={period} />}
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
                  <EmptyNote title="The investigation is its own evidence" action={<Button asChild size="sm"><Link to={`/issues/situations/${proof.slice(2)}?print=1`}>Open it ready to print</Link></Button>}>
                    It prints every step: what happened, evidence, findings, impact and recovery. CSV export is on the page.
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
