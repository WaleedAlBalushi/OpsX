import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ArrowRight, ChevronLeft, ChevronRight, Plug, Plus } from "lucide-react";
import { api, when } from "../../api";
import { useAuth } from "../../auth";
import { crossingTime, size } from "../../console/deck";
import { typing, usePortfolio, type PortfolioRow } from "../../portfolio";
import { useScope } from "../../scope";
import { useLoad } from "../../ui";
import { AwsCustomerNote } from "../../pages/AwsOperations";
import { CustomerBaseline } from "./Baselines";
import { CustomerTelemetry } from "../../pages/CustomerTelemetry";
import { CustomerSplunkV3 } from "./Splunk";
import { CustomerIngestion } from "./Ingestion";
import { GapDoc, type GapCustomer } from "../../pages/Reports";
import { CustomerTopologyV3 } from "./Topology";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { Runway } from "../charts";
import { useProblems } from "../problems-context";
import {
  EmptyNote,
  ErrorBlock,
  HealthStrip,
  Initials,
  Kpi,
  LinkTabs,
  LoadingBlock,
  Meter,
  MoreLink,
  PageHeader,
  Section,
  SegmentBar,
  V3Page,
} from "../page";
import { ago, agoText, StatusBadge, StatusIcon, toneOf, type Tone } from "../status";

// Customers & Services (V3): the customer list and Customer 360°.
// List: GET /api/portfolio (via usePortfolio) + /api/console/overview (areas per customer). Add: POST /api/customers.
// Customer 360°: GET /api/customers/:id, /api/customers/:id/profile, /api/console/overview?customerId=,
// /api/ingestion/fleet?customerId=; settings: PATCH /api/customers/:id. Overview and Setup are rebuilt here; the
// Telemetry, Ingestion, Splunk, AWS, Topology and Evidence tabs reuse the existing views (class "legacy") until
// their own workspaces are rebuilt, so nothing is lost meanwhile.

interface Area {
  condition: string | null;
  note: string;
}
export interface MatrixRow {
  id: string;
  name: string;
  splunk: string | null;
  telemetry: Area;
  siem: Area;
  ingestion: Area;
  infrastructure?: Area;
  active: number;
}

const STATUSES = ["onboarding", "shadow", "live", "paused"];
const STATUS_NOTE: Record<string, string> = {
  onboarding: "Being set up: no alerts",
  shadow: "Checked in shadow: no alerts",
  live: "Live: alerts go out",
  paused: "Paused: not checked",
};
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const RANK = (c: string | null) => ["broken", "degraded", "unknown", "healthy"].indexOf(c ?? "unknown");

function useCanEdit() {
  const role = useAuth().me?.user.role;
  return role === "admin" || role === "soc_lead";
}

// ---------------------------------------------------------------------------------------------------------------
// Customer list

type SortKey = "worst" | "name" | "ingestion" | "evidence";

export function CustomersPage() {
  const canEdit = useCanEdit();
  const [adding, setAdding] = useState(false);
  const { rows, error, reload } = usePortfolio();
  const { byCustomer } = useProblems();
  const openOf = (id: string) => byCustomer.get(id)?.open ?? 0;
  const ov = useLoad(() => api.get<{ matrix: MatrixRow[] }>("/console/overview"));
  const [layout, setLayout] = useState<"cards" | "table" | null>(null);
  const [text, setText] = useState("");
  const [state, setState] = useState("all");
  const [sort, setSort] = useState<SortKey>("worst");
  const matrix = (id: string) => ov.data?.matrix.find((x) => x.id === id) ?? null;
  // A table by default (one row per customer, every area side by side); cards are one click away.
  const view = layout ?? "table";
  const q = text.trim().toLowerCase();
  const list = (rows ?? [])
    .filter((r) => state === "all" || (r.overall ?? "unknown") === state)
    .filter(
      (r) =>
        !q ||
        [r.name, r.code, r.ownerTeam ?? "", matrix(r.id)?.splunk ?? ""].some((x) => x.toLowerCase().includes(q)),
    )
    .sort((a, b) => {
      if (sort === "name") return a.name.localeCompare(b.name);
      if (sort === "ingestion")
        return (b.licence?.percent ?? -1) - (a.licence?.percent ?? -1) || a.name.localeCompare(b.name);
      if (sort === "evidence")
        return (a.lastEvidence ?? "").localeCompare(b.lastEvidence ?? "") || a.name.localeCompare(b.name);
      return RANK(a.overall) - RANK(b.overall) || openOf(b.id) - openOf(a.id) || a.name.localeCompare(b.name);
    });
  const counts = (["broken", "degraded", "unknown", "healthy"] as const)
    .map((k) => [k, (rows ?? []).filter((r) => (r.overall ?? "unknown") === k).length] as const)
    .filter(([, n]) => n > 0);
  const worst = rows?.length ? [...rows].sort((a, b) => RANK(a.overall) - RANK(b.overall))[0] : null;
  return (
    <V3Page>
      <PageHeader
        eyebrow="Customers & Services"
        title="Customers"
        tone={worst?.overall ? toneOf(worst.overall) : undefined}
        sub="Each customer's dedicated Splunk, judged from fresh evidence. Worst first. Press / to jump to one."
        actions={
          canEdit && (
            <Button size="sm" onClick={() => setAdding((a) => !a)}>
              <Plus /> {adding ? "Close" : "Add customer"}
            </Button>
          )
        }
      />
      {adding && (
        <NewCustomer
          onDone={() => {
            setAdding(false);
            reload();
          }}
        />
      )}
      <ErrorBlock error={error} what="the customer list" />
      {!rows && !error && <LoadingBlock rows={4} />}
      {rows && rows.length === 0 && (
        <EmptyNote
          title="No customers yet"
          action={
            canEdit &&
            !adding && (
              <Button size="sm" onClick={() => setAdding(true)}>
                Add your first customer
              </Button>
            )
          }
        >
          Add a customer, then connect their Splunk. Until then OpsX has nothing to check.
        </EmptyNote>
      )}
      {rows && rows.length > 0 && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <div role="group" aria-label="Filter by state" className="flex flex-wrap gap-1.5">
              <FilterChip on={state === "all"} onClick={() => setState("all")}>
                All {rows.length}
              </FilterChip>
              {counts.map(([k, n]) => (
                <FilterChip key={k} on={state === k} onClick={() => setState(state === k ? "all" : k)}>
                  <StatusIcon tone={toneOf(k)} className="size-3.5" /> {n} {k === "unknown" ? "Unknown" : cap(k)}
                </FilterChip>
              ))}
            </div>
            <div className="ml-auto flex flex-wrap items-center gap-2">
              <Input
                aria-label="Find a customer"
                placeholder="Find a customer or Splunk…"
                className="h-8 w-56"
                value={text}
                onChange={(e) => setText(e.target.value)}
              />
              <select
                aria-label="Sort"
                className="h-8 rounded-md border bg-transparent px-2 text-sm"
                value={sort}
                onChange={(e) => setSort(e.target.value as SortKey)}
              >
                <option value="worst">Worst first</option>
                <option value="ingestion">Highest ingestion</option>
                <option value="evidence">Oldest evidence</option>
                <option value="name">Name</option>
              </select>
              <div role="group" aria-label="Layout" className="flex h-8 rounded-md border p-0.5">
                {(["cards", "table"] as const).map((k) => (
                  <button
                    key={k}
                    type="button"
                    aria-pressed={view === k}
                    onClick={() => setLayout(k)}
                    className={cn(
                      "rounded px-2.5 text-xs text-muted-foreground",
                      view === k && "bg-accent text-foreground",
                    )}
                  >
                    {k === "cards" ? "Cards" : "Table"}
                  </button>
                ))}
              </div>
            </div>
          </div>
          {list.length === 0 ? (
            <EmptyNote title="No customer matches this filter" />
          ) : view === "table" ? (
            <CustomerTable rows={list} matrix={matrix} open={(id) => byCustomer.get(id) ?? null} />
          ) : (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 2xl:grid-cols-3">
              {list.map((r) => (
                <CustomerCard key={r.id} p={r} m={matrix(r.id)} open={byCustomer.get(r.id) ?? null} />
              ))}
            </div>
          )}
        </>
      )}
    </V3Page>
  );
}

function FilterChip({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cn(
        "inline-flex h-7 items-center gap-1 rounded-full border px-2.5 text-xs text-muted-foreground transition-colors hover:text-foreground",
        on && "border-primary/60 bg-primary/10 text-foreground",
      )}
    >
      {children}
    </button>
  );
}

// The headline under the name: the worst open problem, else the first area that is not healthy, else the checks.
function cardLine(m: MatrixRow | null, p: PortfolioRow): string {
  if (p.issues.worst) return p.issues.worst.title;
  const bad = m && [m.telemetry, m.siem, m.infrastructure, m.ingestion].find((a) => a?.condition && a.condition !== "healthy" && a.note);
  if (bad) return bad.note;
  if (p.checks.total > 0) return `All ${p.checks.total - p.checks.unknown} checks with evidence pass.`;
  return "No checks have run yet.";
}

function CustomerCard({ p, m, open }: { p: PortfolioRow; m: MatrixRow | null; open: { open: number; broken: number } | null }) {
  const tone = p.overall ? toneOf(p.overall) : "unk";
  const ck = p.checks;
  const failing = Math.max(0, ck.total - ck.healthy - ck.unknown);
  const lic = p.licence;
  const licTone: Tone = lic?.percent == null ? "unk" : lic.percent >= 100 ? "bad" : lic.percent >= 80 ? "warn" : "info";
  return (
    <article
      aria-label={p.name}
      className={cn(
        "flex flex-col gap-4 rounded-xl border bg-card p-4 transition-[border-color,box-shadow,translate] duration-(--dur-1) ease-(--ease-out) hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-md",
        tone === "bad" && "border-status-bad/40",
        tone === "warn" && "border-status-warn/40",
      )}
    >
      <div className="flex items-start gap-3">
        <Initials name={p.name} />
        <div className="min-w-0 flex-1">
          <Link to={`/customers/${p.id}`} title={p.name} className="block truncate font-heading text-base font-medium text-foreground hover:underline">
            {p.name}
          </Link>
          <div className="truncate text-xs text-muted-foreground">
            {m?.splunk ? (/^splunk\b/i.test(m.splunk) ? m.splunk : `Splunk ${m.splunk}`) : "No Splunk connected"} · {cap(p.status)}
          </div>
        </div>
        <StatusBadge condition={p.overall} />
      </div>
      <p className="line-clamp-2 min-h-10 text-sm text-foreground/90">{cardLine(m, p)}</p>
      {ck.total > 0 && (
        <div className="space-y-1.5">
          <div className="flex justify-between text-xs text-muted-foreground">
            <span>Checks</span>
            <span className="tabular-nums">
              {ck.healthy} of {ck.total} pass
            </span>
          </div>
          <SegmentBar
            label="Checks"
            parts={[
              { value: ck.healthy, tone: "ok", name: "pass" },
              { value: failing, tone: "bad", name: "failing" },
              { value: ck.unknown, tone: "unk", name: "no evidence" },
            ]}
          />
        </div>
      )}
      <dl className="grid grid-cols-2 gap-2 text-xs">
        {(
          [
            ["Telemetry", m?.telemetry],
            ["Splunk health", m?.siem],
            ["Splunk servers", m?.infrastructure],
          ] as const
        ).map(([name, a]) => (
          <div key={name} className="space-y-1 rounded-lg border px-2.5 py-2" title={a?.note || undefined}>
            <dt className="text-muted-foreground">{name}</dt>
            <dd>
              <StatusBadge condition={a?.condition ?? null} />
            </dd>
          </div>
        ))}
        {/* One definition of open problems everywhere (app/problems.ts): the sidebar, the header picker, this card,
            the Command Center and Investigations agree. Shared problems are not this customer's. */}
        <div
          title="Open problems owned by this customer: situations plus alarms not grouped yet, active or recovering. Shared problems are not included."
          className="relative space-y-1 rounded-lg border px-2.5 py-2 transition-colors hover:border-primary/50"
        >
          <dt className="text-muted-foreground">
            <Link to={`/issues?customer=${p.id}`} className="after:absolute after:inset-0 focus-visible:underline">
              Open problems
            </Link>
          </dt>
          <dd className={cn("font-heading text-lg tabular-nums", open?.open ? "text-status-bad" : "text-foreground")}>
            {open ? open.open : "—"}
            {open?.broken ? <span className="block font-sans text-xs text-muted-foreground">{open.broken} broken</span> : null}
          </dd>
        </div>
      </dl>
      <div className="space-y-1.5">
        <div className="flex justify-between gap-2 text-xs text-muted-foreground">
          <span className="truncate">Ingestion today{lic ? ` · ${lic.index}` : ""}</span>
          <span className="tabular-nums">
            {lic ? (lic.usedMib == null ? "not read" : `${size(lic.usedMib)} of ${size(lic.approvedMib)}`) : "No allowance set"}
          </span>
        </div>
        {lic && <Meter percent={lic.percent} tone={licTone} label="Ingestion of allowance" />}
      </div>
      {p.days.length > 0 && (
        <div className="space-y-1.5">
          <div className="flex justify-between text-xs text-muted-foreground">
            <span>Last 30 days</span>
            <span>share of checks passing</span>
          </div>
          <HealthStrip days={p.days} label="Last 30 days" />
        </div>
      )}
      <div className="mt-auto flex items-center justify-between gap-2 border-t pt-3">
        <span className="text-xs text-muted-foreground">
          {p.lastEvidence ? `Evidence ${agoText(p.lastEvidence)}` : "No evidence yet"}
        </span>
        <Button asChild size="sm" variant="outline">
          <Link to={`/customers/${p.id}`}>
            Open customer <ArrowRight />
          </Link>
        </Button>
      </div>
    </article>
  );
}

function CustomerTable({
  rows,
  matrix,
  open,
}: {
  rows: PortfolioRow[];
  matrix: (id: string) => MatrixRow | null;
  open: (id: string) => { open: number; broken: number } | null;
}) {
  return (
    <div className="rounded-xl border bg-card">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="pl-4">Customer</TableHead>
            <TableHead>Splunk</TableHead>
            <TableHead>Overall</TableHead>
            <TableHead>Telemetry</TableHead>
            <TableHead>Splunk health</TableHead>
            <TableHead>Splunk servers</TableHead>
            <TableHead className="w-40">Ingestion</TableHead>
            <TableHead className="text-right" title="Owned by the customer; shared problems are not included">Open problems</TableHead>
            <TableHead className="pr-4">Last evidence</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r) => {
            const m = matrix(r.id);
            return (
              <TableRow key={r.id}>
                <TableCell className="pl-4">
                  <Link to={`/customers/${r.id}`} className="font-medium hover:underline">
                    {r.name}
                  </Link>
                  <div className="text-xs text-muted-foreground">{cap(r.status)}</div>
                </TableCell>
                <TableCell className="text-sm">{m?.splunk ?? "Not connected"}</TableCell>
                <TableCell>
                  <StatusBadge condition={r.overall} />
                </TableCell>
                <TableCell>
                  <StatusBadge condition={m?.telemetry.condition ?? null} />
                </TableCell>
                <TableCell>
                  <StatusBadge condition={m?.siem.condition ?? null} />
                </TableCell>
                <TableCell>
                  <StatusBadge condition={m?.infrastructure?.condition ?? null} />
                </TableCell>
                <TableCell>
                  {r.licence?.percent != null ? (
                    <div className="space-y-1">
                      <span className="text-xs tabular-nums">{Math.round(r.licence.percent)}%</span>
                      <Meter
                        percent={r.licence.percent}
                        tone={r.licence.percent >= 100 ? "bad" : r.licence.percent >= 80 ? "warn" : "info"}
                        label="Ingestion of allowance"
                      />
                    </div>
                  ) : (
                    <StatusBadge condition={m?.ingestion.condition ?? null} />
                  )}
                </TableCell>
                <TableCell className="text-right tabular-nums">{open(r.id)?.open ?? "—"}</TableCell>
                <TableCell className="pr-4 text-sm text-muted-foreground">
                  {r.lastEvidence ? `${agoText(r.lastEvidence)}` : "never"}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}

function NewCustomer({ onDone }: { onDone: () => void }) {
  const [f, setF] = useState({ name: "", code: "", ownerTeam: "", status: "onboarding" });
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.post("/customers", f);
      setF({ name: "", code: "", ownerTeam: "", status: "onboarding" });
      onDone();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Section title="Add customer" description="Who you are monitoring. Connect their Splunk next.">
      <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Name">
          <Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required />
        </Field>
        <Field label="Code" hint="short id, e.g. cedar">
          <Input
            value={f.code}
            onChange={(e) => setF({ ...f, code: e.target.value })}
            pattern="[A-Za-z0-9][A-Za-z0-9-]*"
            required
          />
        </Field>
        <Field label="Owner team">
          <Input value={f.ownerTeam} onChange={(e) => setF({ ...f, ownerTeam: e.target.value })} />
        </Field>
        <Field label="Status" hint={STATUS_NOTE[f.status]}>
          <select
            className="h-9 w-full rounded-md border bg-transparent px-2 text-sm"
            value={f.status}
            onChange={(e) => setF({ ...f, status: e.target.value })}
          >
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {cap(s)}
              </option>
            ))}
          </select>
        </Field>
        <div className="sm:col-span-2 lg:col-span-4">
          <ErrorBlock error={error} what="the new customer" />
        </div>
        <div>
          <Button type="submit" disabled={busy}>
            {busy ? "Adding…" : "Add customer"}
          </Button>
        </div>
      </form>
    </Section>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="grid gap-1.5 text-sm">
      <span className="font-medium text-foreground">
        {label} {hint && <span className="font-normal text-muted-foreground">· {hint}</span>}
      </span>
      {children}
    </label>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Customer 360°

interface CustomerRecord {
  id: string;
  name: string;
  code: string;
  status: string;
  owner_team: string | null;
  notes: string | null;
  timezone: string;
  created_at: string;
  connections: Array<{ id: string; name: string; kind: string; status: string; last_test_at: string | null }>;
}

const TABS = [
  ["profile", "Overview"],
  ["telemetry", "Telemetry"],
  ["ingestion", "Ingestion"],
  ["siem", "Splunk"],
  ["aws", "AWS"],
  ["topology", "Topology"],
  ["evidence", "Evidence"],
  ["setup", "Setup"],
] as const;
type Tab = (typeof TABS)[number][0];

export function CustomerPage() {
  const { id = "" } = useParams();
  const canEdit = useCanEdit();
  const customer = useLoad(() => api.get<CustomerRecord>(`/customers/${id}`), [id]);
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { rows: all, reload: reloadPortfolio } = usePortfolio();
  // Opening a customer makes it the customer shown on every page (header → Clear undoes it).
  const { setScope } = useScope();
  useEffect(() => setScope(id), [id, setScope]);
  const order = all ?? [];
  const at = order.findIndex((x) => x.id === id);
  const me = at >= 0 ? order[at] : null;
  const prev = at > 0 ? order[at - 1] : order[order.length - 1];
  const next = at >= 0 ? order[(at + 1) % order.length] : order[0];
  const asked = params.get("tab") === "baseline" ? "setup" : params.get("tab");
  const tab: Tab = (TABS.find(([k]) => k === asked)?.[0] ?? "profile") as Tab;
  const keep = (to: string) => `/customers/${to}${tab !== "profile" ? `?tab=${tab}` : ""}`;
  // "[" and "]" go to the previous / next customer and keep the open tab.
  useEffect(() => {
    if (order.length < 2) return;
    const onKey = (e: KeyboardEvent) => {
      if (typing(e) || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "[" && prev) navigate(keep(prev.id));
      if (e.key === "]" && next) navigate(keep(next.id));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  if (customer.error)
    return (
      <V3Page>
        <ErrorBlock error={customer.error} what="this customer" />
      </V3Page>
    );
  // While the next customer loads, the previous one's record must not show under the new one's state.
  const c = customer.data?.id === id ? customer.data : null;
  if (!c)
    return (
      <V3Page>
        <LoadingBlock rows={6} />
      </V3Page>
    );
  const splunks = c.connections.filter((k) => k.kind === "splunk");
  return (
    <V3Page>
      <div className="flex flex-wrap items-start gap-4">
        <Initials name={c.name} className="size-12 text-base" />
        <div className="min-w-0 flex-1 space-y-1">
          <div className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
            <Link to="/customers" className="hover:text-foreground">
              Customers
            </Link>{" "}
            / Customer 360°
          </div>
          <h1 className="flex flex-wrap items-center gap-2 font-heading text-2xl font-medium text-foreground md:text-[28px]">
            {c.name}
            <StatusBadge condition={me?.overall ?? null} />
          </h1>
          <p className="text-sm text-muted-foreground">
            {splunks.map((k) => k.name).join(", ") || "No Splunk connected"} · {cap(c.status)} ({STATUS_NOTE[c.status] ?? c.status})
            {c.owner_team ? ` · owner ${c.owner_team}` : ""} · day starts in {c.timezone}
          </p>
        </div>
        {order.length > 1 && prev && next && (
          <div className="flex items-center gap-1" role="group" aria-label="Go through customers">
            <Button asChild variant="outline" size="icon-sm" title={`Previous: ${prev.name} ( [ )`}>
              <Link to={keep(prev.id)} aria-label={`Previous customer: ${prev.name}`}>
                <ChevronLeft />
              </Link>
            </Button>
            <Button asChild variant="outline" size="icon-sm" title={`Next: ${next.name} ( ] )`}>
              <Link to={keep(next.id)} aria-label={`Next customer: ${next.name}`}>
                <ChevronRight />
              </Link>
            </Button>
          </div>
        )}
      </div>
      {/* One page per customer (redesign, decision 2): Overview links into each section for this customer, Setup holds
          its settings. The other views stay reachable by their old ?tab= address (shown here only while open), so no
          link breaks and nothing is lost; they are no longer seven copies of whole workspaces in the tab row. */}
      <LinkTabs
        label="Customer areas"
        tabs={TABS.filter(([key]) => key === "profile" || key === "setup" || key === tab).map(([key, label]) => ({
          label,
          to: key === "profile" ? `/customers/${id}` : `/customers/${id}?tab=${key}`,
          active: tab === key,
        }))}
      />
      {tab === "profile" && <Overview customerId={id} />}
      {tab === "setup" && (
        <Setup
          c={c}
          canEdit={canEdit}
          onChanged={() => {
            customer.reload();
            reloadPortfolio();
          }}
        />
      )}
      {tab === "ingestion" && <CustomerIngestion customerId={id} />}
      {tab === "siem" && <CustomerSplunkV3 customerId={id} />}
      {tab === "topology" && <CustomerTopologyV3 customerId={id} />}
      {tab !== "profile" && tab !== "setup" && tab !== "ingestion" && tab !== "siem" && tab !== "topology" && (
        <div className="legacy flex flex-col gap-4">
          {tab === "telemetry" && <CustomerTelemetry customerId={id} />}
          {tab === "aws" && <AwsCustomerNote customerId={id} />}
          {tab === "evidence" && (
            <>
              <div className="v3 flex flex-wrap gap-2">
                <Button asChild variant="outline" size="sm">
                  <Link to="/telemetry/delivery">Delivery check</Link>
                </Button>
                <Button asChild variant="outline" size="sm">
                  <Link to="/reports">All reports</Link>
                </Button>
              </div>
              <GapDoc customer={c as unknown as GapCustomer} />
            </>
          )}
        </div>
      )}
    </V3Page>
  );
}

// --- Overview tab -------------------------------------------------------------------------------------------------

const EVIDENCE: Record<string, string> = {
  fresh: "Fresh",
  stale: "Stale",
  empty: "Empty result",
  integration_failed: "Integration failed",
  not_configured: "Not configured",
  never_observed: "Never observed",
};
interface Profile {
  customer: { id: string; name: string; status: string; timezone: string };
  areas: Record<"service" | "telemetry" | "infrastructure", { total: number; healthy: number; condition: string | null }>;
  items: Array<{
    id: string;
    area: string;
    kind: string;
    label: string;
    subject: string;
    value: number;
    unit: string;
    connection_name: string | null;
    state: string;
    evidence: string | null;
    actual: string | null;
    explanation: string | null;
    evaluated_at: string | null;
    issue_id: string | null;
  }>;
  connections: Array<{ id: string; name: string; kind: string; status: string; health: string | null }>;
  openIssues: number;
  areaDays: Array<{ area: string; day: string; healthy: number; total: number }>;
  verifiedRecoveries: number;
}
interface Env {
  id: string;
  name: string;
  reachable: boolean;
  health: string;
  healthNote: string | null;
  lastRead: string | null;
  resources: { cpuPercent: number | null; memPercent: number | null; disk: { mount: string; usedPercent: number | null } | null } | null;
}
interface Allowance {
  id: string;
  index: string;
  allowedMib: number;
  usedMib: number | null;
  percent: number | null;
  hoursElapsed: number;
  projection: { value: number; confidence: string } | null;
  normal: number | null;
}
const ORDER = ["broken", "degraded", "unknown", "healthy", "none"];
const AREA_ROWS: Array<[string, string]> = [
  ["telemetry", "Telemetry"],
  ["service", "Ingestion & SIEM"],
  ["infrastructure", "Infrastructure"],
];
const usageTone = (v: number | null | undefined): Tone => (v == null ? "unk" : v >= 95 ? "bad" : v >= 85 ? "warn" : "ok");

function Overview({ customerId }: { customerId: string }) {
  const prof = useLoad(() => api.get<Profile>(`/customers/${customerId}/profile`), [customerId]);
  // Open problems use the shared definition (app/problems.ts), so this tile matches the card, header and queues.
  const mine = useProblems().byCustomer.get(customerId) ?? { open: 0, broken: 0 };
  const problemsReady = useProblems().rows !== null;
  const ov = useLoad(
    () =>
      api.get<{
        environments: Env[];
        activity: Array<{ key: string; at: string; kind: string; title: string; condition: string; to: string }>;
      }>(`/console/overview?hours=168&customerId=${customerId}`),
    [customerId],
  );
  const fleet = useLoad(
    () =>
      api.get<{ allowances: Allowance[]; capacity: Array<{ customerId: string | null; quotaBytes: number | null }> }>(
        `/ingestion/fleet?customerId=${customerId}`,
      ),
    [customerId],
  );
  const [showHealthy, setShowHealthy] = useState(false);
  if (prof.error) return <ErrorBlock error={prof.error} what="this customer's profile" />;
  const data = prof.data;
  if (!data) return <LoadingBlock rows={6} />;

  const id = data.customer.id;
  const items = [...data.items].sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state));
  const envs = ov.data?.environments ?? [];
  const allowances = [...(fleet.data?.allowances ?? [])].sort(
    (a, b) =>
      (b.projection?.value ?? b.usedMib ?? 0) / b.allowedMib - (a.projection?.value ?? a.usedMib ?? 0) / a.allowedMib,
  );
  const top = allowances[0];
  const licenceMib = (fleet.data?.capacity.find((k) => k.quotaBytes)?.quotaBytes ?? null) as number | null;
  const t = data.areas.telemetry;
  const sources = items.filter((i) => i.area === "telemetry");
  const searches = items.filter((i) => i.kind === "scheduled_search");
  const okOf = (l: typeof items) => l.filter((i) => i.state === "healthy").length;
  const badOf = (l: typeof items) => l.filter((i) => i.state === "broken" || i.state === "degraded").length;
  const toneList = (l: typeof items): Tone =>
    !l.length ? "unk" : l.some((i) => i.state === "broken") ? "bad" : badOf(l) ? "warn" : l.some((i) => i.state === "unknown") ? "unk" : "ok";
  const attention = items.filter((i) => ["broken", "degraded", "unknown"].includes(i.state));
  const estPct = top?.projection ? Math.round((top.projection.value / top.allowedMib) * 100) : null;
  const estTone: Tone = !top ? "unk" : (top.percent ?? 0) >= 100 ? "bad" : (estPct ?? 0) > 100 ? "warn" : "ok";
  const cross = top ? crossingTime(top.usedMib, top.projection?.value ?? null, top.allowedMib, top.hoursElapsed) : null;
  const healthyEnvs = envs.filter((e) => e.reachable && e.health === "healthy").length;
  const last30 = Array.from({ length: 30 }, (_, n) =>
    new Intl.DateTimeFormat("en-CA", { timeZone: data.customer.timezone }).format(new Date(Date.now() - (29 - n) * 86_400_000)),
  );
  const strip = (area: string) =>
    last30.map((day) => {
      const r = data.areaDays.find((x) => x.area === area && x.day === day);
      return { day, value: r && r.total ? Math.round((r.healthy / r.total) * 1000) / 10 : null };
    });
  const evaluated = data.items.filter((i) => i.state !== "none");
  const fresh = evaluated.filter((i) => i.evidence === "fresh");
  const n = (s: string) => evaluated.filter((i) => i.state === s).length;
  const conns = data.connections.filter((k) => k.kind === "splunk");
  const stages: Array<{ title: string; value: string; tone?: Tone }> = [
    { title: "Customer", value: `${data.customer.name} · ${cap(data.customer.status)}` },
    { title: "Expectations", value: `${data.items.length} approved` },
    { title: "Components", value: conns.length ? conns.map((k) => k.name).join(", ") : "no SIEM connected", tone: conns.length ? undefined : "bad" },
    { title: "Evidence", value: `${fresh.length} of ${evaluated.length} verifiable now`, tone: fresh.length < evaluated.length ? "warn" : undefined },
    {
      title: "Results",
      value: `${n("healthy")} healthy · ${n("broken") + n("degraded")} not · ${n("unknown")} unknown`,
      tone: n("broken") ? "bad" : n("degraded") || n("unknown") ? "warn" : undefined,
    },
    { title: "Situation", value: mine.open ? `${mine.open} open problem${mine.open === 1 ? "" : "s"}` : "none open", tone: mine.open ? "bad" : undefined },
    {
      title: "Recovery",
      value: data.verifiedRecoveries ? `${data.verifiedRecoveries} verified · 7 d` : mine.open ? "not verified yet" : "nothing to recover",
    },
  ];
  const shown = showHealthy ? items : items.filter((i) => i.state !== "healthy");
  const path = [
    {
      kind: "Sources",
      value: sources.length ? `${okOf(sources)}/${sources.length}` : "—",
      state: sources.length ? `${badOf(sources)} not healthy` : "none approved",
      tone: toneList(sources),
      to: `/telemetry?customer=${id}`,
    },
    ...(envs.length
      ? envs.map((e) => ({
          kind: "Splunk",
          value: e.name,
          state: e.reachable ? (e.health === "healthy" ? "Healthy" : (e.healthNote ?? e.health)) : "Integration unavailable",
          tone: (e.reachable ? toneOf(e.health) : "unk") as Tone,
          to: `/infrastructure/${e.id}`,
        }))
      : [{ kind: "Splunk", value: "—", state: "Not connected", tone: "unk" as Tone, to: "/connections" }]),
    {
      kind: "Scheduled searches",
      value: searches.length ? `${okOf(searches)}/${searches.length}` : "—",
      state: searches.length ? `${badOf(searches)} failing` : "none approved",
      tone: toneList(searches),
      to: "/splunk/searches",
    },
  ];

  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <Kpi
          label="Telemetry checks"
          to={`/telemetry?customer=${id}`}
          value={t.total ? `${t.healthy}/${t.total}` : "—"}
          unit="healthy"
          tone={!t.total ? "unk" : t.healthy === t.total ? "ok" : "warn"}
          note={attention.find((i) => i.area === "telemetry")?.label ?? (t.total ? "All reporting" : "No approved checks")}
        />
        <Kpi
          label="Ingestion by midnight"
          to={`/ingestion?customer=${id}`}
          value={estPct !== null ? `${estPct}%` : "—"}
          unit={estPct !== null ? "of allowance" : top ? "too early" : "no allowance"}
          tone={estTone}
          note={top ? `${size(top.usedMib)} of ${size(top.allowedMib)} so far · ${top.index}` : "Approve an allowance to compare"}
        />
        <Kpi
          label="Splunk health"
          to={`/splunk?customer=${id}`}
          value={envs.length ? `${healthyEnvs}/${envs.length}` : "—"}
          unit="healthy"
          tone={!envs.length ? "unk" : healthyEnvs === envs.length ? "ok" : envs.some((e) => !e.reachable) ? "unk" : "warn"}
          note={envs.some((e) => !e.reachable) ? "Integration unavailable" : envs.map((e) => e.name).join(", ") || "Not connected"}
        />
        <Kpi
          label="Open problems"
          to={`/issues?customer=${customerId}`}
          value={problemsReady ? mine.open : "—"}
          tone={!problemsReady ? "unk" : mine.broken ? "bad" : mine.open ? "warn" : "ok"}
          note={
            problemsReady
              ? `This customer's own, active or recovering · ${data.openIssues} open alarm${data.openIssues === 1 ? "" : "s"} · shared problems not included`
              : "Reading…"
          }
        />
        <Kpi
          // The server counts closed alarms (issues), not problems: a source that flaps closes an alarm every time,
          // so this can be thousands. Said plainly.
          label="Alarms recovered"
          to={`/issues?customer=${id}`}
          value={data.verifiedRecoveries}
          unit="in 7 days"
          note="each closed by fresh healthy checks; a flapping source counts every time"
        />
      </div>
      {/* Every other view of this customer is one click into its own section, already scoped to them. */}
      <nav aria-label="This customer in other sections" className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
        <span className="text-xs text-muted-foreground">For {data.customer.name}:</span>
        <MoreLink to={`/telemetry?customer=${id}`}>Telemetry</MoreLink>
        <MoreLink to={`/ingestion?customer=${id}`}>Ingestion</MoreLink>
        <MoreLink to={`/splunk?customer=${id}`}>Splunk</MoreLink>
        <MoreLink to={`/aws?customer=${id}`}>AWS</MoreLink>
        <MoreLink to={`/topology/architecture?customer=${id}`}>Map</MoreLink>
        <MoreLink to={`/customers/${id}?tab=evidence`}>Evidence report</MoreLink>
      </nav>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
        <Section
          className="xl:col-span-2"
          title="Data path"
          description="Where this customer's telemetry goes, and the state of each step."
          action={<MoreLink to={`/customers/${id}?tab=topology`}>Topology</MoreLink>}
        >
          <ol className="flex flex-col gap-2 md:flex-row md:items-stretch">
            {path.map((node, i) => (
              <li key={`${node.kind}${i}`} className="flex flex-1 flex-col items-stretch gap-2 md:flex-row md:items-center">
                <Link
                  to={node.to}
                  className={cn(
                    "flex flex-1 flex-col gap-1 rounded-lg border p-3 transition-colors hover:bg-accent",
                    node.tone === "bad" && "border-status-bad/40",
                    node.tone === "warn" && "border-status-warn/40",
                  )}
                >
                  <span className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                    {node.kind}
                    <StatusIcon tone={node.tone} />
                  </span>
                  <b className="truncate font-heading text-base font-medium text-foreground">{node.value}</b>
                  <span className="line-clamp-2 text-xs text-muted-foreground">{node.state}</span>
                </Link>
                {i < path.length - 1 && (
                  <ArrowRight aria-hidden className="mx-auto size-4 shrink-0 rotate-90 text-muted-foreground md:rotate-0" />
                )}
              </li>
            ))}
          </ol>
        </Section>
        <Section
          title="Ingestion today"
          action={<MoreLink to={`/ingestion?customer=${id}`}>Details</MoreLink>}
          description={
            top ? (
              <StatusBadge tone={estTone} label={estTone === "bad" ? "Over allowance" : estTone === "warn" ? (cross ? `May pass ≈ ${cross}` : "May pass") : "Within allowance"} />
            ) : undefined
          }
        >
          {fleet.error ? (
            <ErrorBlock error={fleet.error} what="ingestion" />
          ) : !fleet.data ? (
            <LoadingBlock rows={2} />
          ) : !top ? (
            <p className="text-sm text-muted-foreground">No daily allowance is approved for this customer, so usage isn't compared with anything.</p>
          ) : (
            <div className="space-y-3">
              <div className="font-heading text-3xl font-medium tabular-nums text-foreground">
                {size(top.usedMib)} <span className="text-sm text-muted-foreground">of {size(top.allowedMib)}</span>
              </div>
              <Runway used={top.usedMib} estimate={top.projection?.value ?? null} allowance={top.allowedMib} licence={licenceMib ? licenceMib / 1024 / 1024 : null} format={size} />
              <dl className="grid grid-cols-2 gap-2 text-sm">
                <div className="rounded-lg border px-3 py-2">
                  <dt className="text-xs text-muted-foreground">By midnight</dt>
                  <dd className={cn("font-medium", estTone === "warn" && "text-status-warn", estTone === "bad" && "text-status-bad")}>
                    {top.projection ? size(top.projection.value) : "too early"}
                  </dd>
                </div>
                <div className="rounded-lg border px-3 py-2">
                  <dt className="text-xs text-muted-foreground">Median day</dt>
                  <dd className="font-medium">{top.normal !== null ? size(top.normal) : "learning"}</dd>
                </div>
              </dl>
              <p className="text-xs text-muted-foreground">The allowance is set in OpsX. The Splunk licence limit is separate.</p>
            </div>
          )}
        </Section>
      </div>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        <Section title="Last 30 days" description="Share of healthy checks per day" action={<MoreLink to={`/customers/${id}?tab=evidence`}>Evidence</MoreLink>}>
          <div className="space-y-3">
            {AREA_ROWS.map(([k, label]) => {
              const days = strip(k);
              const today = days[days.length - 1]?.value;
              return (
                <div key={k} className="grid grid-cols-[120px_1fr_44px] items-center gap-3 text-sm">
                  <span className="text-muted-foreground">{label}</span>
                  <HealthStrip days={days} label={label} />
                  <span className="text-right tabular-nums">{today == null ? "—" : `${Math.round(today)}%`}</span>
                </div>
              );
            })}
            <div className="flex flex-wrap gap-3 pt-1 text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-1"><span className="size-2 rounded-sm bg-status-ok/80" />All healthy</span>
              <span className="inline-flex items-center gap-1"><span className="size-2 rounded-sm bg-status-warn/80" />Some failed</span>
              <span className="inline-flex items-center gap-1"><span className="size-2 rounded-sm bg-status-bad/80" />Under 90%</span>
              <span className="inline-flex items-center gap-1"><span className="size-2 rounded-sm bg-muted" />No checks</span>
            </div>
          </div>
        </Section>
        <Section title="Splunk servers" description="A dash means no fresh reading from Splunk, not zero." action={<MoreLink to="/splunk/performance">Server performance</MoreLink>} flush>
          {!ov.data ? (
            <div className="px-5"><LoadingBlock rows={2} /></div>
          ) : envs.length === 0 ? (
            <div className="px-5"><EmptyNote title="No Splunk connected for this customer" /></div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-5">Environment</TableHead>
                  <TableHead>CPU</TableHead>
                  <TableHead>Memory</TableHead>
                  <TableHead className="pr-5">Fullest disk</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {envs.map((e) => (
                  <TableRow key={e.id}>
                    <TableCell className="pl-5">
                      <Link to={`/infrastructure/${e.id}`} className="font-medium hover:underline">{e.name}</Link>
                      <div className="mt-1"><StatusBadge condition={e.reachable ? e.health : "unknown"} label={e.reachable ? undefined : "Integration unavailable"} /></div>
                    </TableCell>
                    {[e.resources?.cpuPercent, e.resources?.memPercent, e.resources?.disk?.usedPercent].map((v, i) => (
                      <TableCell key={i} className={cn("w-28", i === 2 && "pr-5")}>
                        <div className="space-y-1">
                          <span className="text-sm tabular-nums">{v == null ? "—" : `${Math.round(v)}%`}</span>
                          <Meter percent={v ?? null} tone={usageTone(v)} label="use" />
                        </div>
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Section>
      </div>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        <Section title="Needs attention" action={<MoreLink to="/issues">Investigations</MoreLink>} flush>
          {attention.length === 0 ? (
            <div className="px-5">
              <EmptyNote title={items.length ? "Every check is healthy" : "Nothing checked yet"}>
                {items.length
                  ? `${items.length} approved expectations with fresh evidence · ${data.verifiedRecoveries} verified recover${data.verifiedRecoveries === 1 ? "y" : "ies"} in 7 days`
                  : "Approve expectations in Setup to start checking."}
              </EmptyNote>
            </div>
          ) : (
            <ul className="divide-y">
              {attention.slice(0, 6).map((i) => (
                <li key={i.id}>
                  <Link to={i.issue_id ? `/issues/${i.issue_id}` : "/issues"} className="flex items-start gap-3 px-5 py-2.5 hover:bg-accent">
                    <StatusIcon tone={toneOf(i.state)} className="mt-0.5" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-foreground">{i.label}</span>
                      <span className="block truncate text-xs text-muted-foreground">{i.actual ?? i.explanation ?? i.subject}</span>
                    </span>
                    <span className="text-xs text-muted-foreground tabular-nums">{i.evaluated_at ? ago(i.evaluated_at) : ""}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Section>
        <Section title="Recent activity" description="Last 7 days" action={<MoreLink to="/issues/changed">What changed</MoreLink>} flush>
          {!ov.data ? (
            <div className="px-5"><LoadingBlock rows={3} /></div>
          ) : ov.data.activity.length === 0 ? (
            <div className="px-5"><EmptyNote title="Nothing changed">No problem opened or closed in the last 7 days.</EmptyNote></div>
          ) : (
            <ul className="divide-y">
              {ov.data.activity.slice(0, 6).map((e) => (
                <li key={e.key}>
                  <Link to={e.to} className="flex items-start gap-3 px-5 py-2.5 hover:bg-accent">
                    <StatusIcon tone={e.kind === "recovered" ? "ok" : e.kind === "review" ? "unk" : toneOf(e.condition)} className="mt-0.5" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm text-foreground">{e.title}</span>
                      <span className="block text-xs text-muted-foreground">
                        {e.kind === "recovered" ? "Verified recovered" : e.kind === "opened" ? "Opened" : e.kind === "review" ? "Waiting for review" : "Connection failure"}
                      </span>
                    </span>
                    <span className="text-xs text-muted-foreground tabular-nums">{ago(e.at)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>

      <Collapsible>
        <Section
          title="How this customer is checked"
          description={`${stages.length} stages, from connection to verified recovery`}
          action={
            <CollapsibleTrigger asChild>
              <Button variant="ghost" size="sm">Show</Button>
            </CollapsibleTrigger>
          }
        >
          <CollapsibleContent>
            <ol className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">
              {stages.map((st, i) => (
                <li key={st.title} className={cn("rounded-lg border p-3", st.tone === "bad" && "border-status-bad/40", st.tone === "warn" && "border-status-warn/40")}>
                  <span className="text-xs text-muted-foreground tabular-nums">{String(i + 1).padStart(2, "0")}</span>
                  <div className="text-sm font-medium text-foreground">{st.title}</div>
                  <div className={cn("text-xs", st.tone === "bad" ? "text-status-bad" : st.tone === "warn" ? "text-status-warn" : "text-muted-foreground")}>{st.value}</div>
                </li>
              ))}
            </ol>
          </CollapsibleContent>
        </Section>
      </Collapsible>

      <Section
        title="Expectations"
        description="Condition and evidence are two separate answers: a check is Healthy only with fresh evidence."
        action={
          <label className="flex items-center gap-2 text-sm text-muted-foreground">
            <input type="checkbox" className="accent-primary" checked={showHealthy} onChange={(e) => setShowHealthy(e.target.checked)} />
            Show healthy ({items.filter((i) => i.state === "healthy").length})
          </label>
        }
        flush
      >
        {shown.length === 0 ? (
          <div className="px-5">
            <EmptyNote title={items.length ? "Every expectation is Healthy with fresh evidence" : "No approved expectations yet"}>
              {items.length ? undefined : "Approve what is expected in the Setup tab."}
            </EmptyNote>
          </div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-5">Expectation</TableHead>
                <TableHead>Condition</TableHead>
                <TableHead>Evidence</TableHead>
                <TableHead>Latest</TableHead>
                <TableHead>Source</TableHead>
                <TableHead className="pr-5" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((i) => (
                <TableRow key={i.id}>
                  <TableCell className="max-w-72 pl-5 whitespace-normal">
                    <div className="text-sm text-foreground">{i.label}</div>
                    <div className="truncate font-mono text-xs text-muted-foreground">{i.subject}</div>
                  </TableCell>
                  <TableCell>
                    <StatusBadge condition={i.state === "none" ? null : i.state} label={i.state === "none" ? "Not checked" : undefined} />
                  </TableCell>
                  <TableCell className="text-sm">
                    {i.evidence ? (EVIDENCE[i.evidence] ?? i.evidence) : "—"}
                    <div className="text-xs text-muted-foreground">
                      {i.evaluated_at ? `checked ${agoText(i.evaluated_at)}` : i.state === "none" ? "change detection only" : "waiting"}
                    </div>
                  </TableCell>
                  <TableCell className="max-w-64 text-sm whitespace-normal">{i.actual ?? `expected ${i.value} ${i.unit}`}</TableCell>
                  <TableCell className="text-sm text-muted-foreground">{i.connection_name ?? "entered manually"}</TableCell>
                  <TableCell className="pr-5">
                    {["broken", "degraded", "unknown"].includes(i.state) && (
                      <Link to={i.issue_id ? `/issues/${i.issue_id}` : "/issues"} className="text-sm whitespace-nowrap text-primary hover:underline">
                        Why? →
                      </Link>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Section>
    </div>
  );
}

// --- Setup tab ----------------------------------------------------------------------------------------------------

const ZONES = ["UTC", ...Intl.supportedValuesOf("timeZone").filter((z) => z !== "UTC")];

function Setup({ c, canEdit, onChanged }: { c: CustomerRecord; canEdit: boolean; onChanged: () => void }) {
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const save = async (patch: Record<string, string>) => {
    setError(null);
    setBusy(true);
    try {
      await api.patch(`/customers/${c.id}`, patch);
      onChanged();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Section title="Customer settings" description="Alerts go out only while the customer is Live.">
          {canEdit ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Status" hint={STATUS_NOTE[c.status]}>
                <select
                  className="h-9 w-full rounded-md border bg-transparent px-2 text-sm"
                  value={c.status}
                  disabled={busy}
                  onChange={(e) => save({ status: e.target.value })}
                >
                  {STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {cap(s)}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Day starts in" hint="daily allowances reset at midnight here">
                <select
                  className="h-9 w-full rounded-md border bg-transparent px-2 text-sm"
                  value={c.timezone}
                  disabled={busy}
                  onChange={(e) => save({ timezone: e.target.value })}
                >
                  {ZONES.includes(c.timezone) ? null : <option>{c.timezone}</option>}
                  {ZONES.map((z) => (
                    <option key={z}>{z}</option>
                  ))}
                </select>
              </Field>
              <div className="sm:col-span-2">
                <ErrorBlock error={error} what="the change" />
              </div>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              {cap(c.status)} · day starts in {c.timezone}. Only a SOC lead or an administrator can change these.
            </p>
          )}
        </Section>
        <Section title="Connections" description="Where OpsX reads this customer's evidence." action={<MoreLink to="/connections/manage">Manage</MoreLink>}>
          {c.connections.length === 0 ? (
            <EmptyNote
              title="Not connected"
              action={
                <Button asChild size="sm" variant="outline">
                  <Link to="/connections/manage">
                    <Plug /> Add a connection
                  </Link>
                </Button>
              }
            >
              No evidence source for this customer, so everything stays Unknown.
            </EmptyNote>
          ) : (
            <ul className="divide-y rounded-lg border">
              {c.connections.map((k) => (
                <li key={k.id} className="flex items-center gap-3 px-3 py-2.5">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-foreground">{k.name}</span>
                    <span className="text-xs text-muted-foreground">
                      {k.kind} · tested {when(k.last_test_at)}
                    </span>
                  </span>
                  <Badge variant="outline" className={cn(k.status === "ok" ? "text-status-ok" : k.status === "failed" ? "text-status-bad" : "text-muted-foreground")}>
                    {k.status}
                  </Badge>
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>
      <CustomerBaseline customerId={c.id} customerName={c.name} canEdit={canEdit} />
    </div>
  );
}
