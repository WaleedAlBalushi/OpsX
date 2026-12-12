import { useBlock } from "../report/source";
import { ReportButton } from "../report/generate";
import { useMemo, useState, type ReactNode } from "react";
import { usePortfolio } from "../../portfolio";
import { useProblems } from "../problems-context";
import { splitOpen } from "../problems";
import { Panel } from "../ds";
import { PathView, Pulse, type Overview } from "./Home";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowRight, Download, X } from "lucide-react";
import { api } from "../../api";
import { useAuth } from "../../auth";
import { useInScope, useScope } from "../../scope";
import { useLoad } from "../../ui";
import { duration, readResult } from "../../facts";
import { levelLabel } from "../../pages/LevelEditor";
import { LevelSheet } from "./LevelSheet";
import {
  CATEGORY,
  categoryOf,
  groupSources,
  sourceOf,
  sourcePath,
  type Category,
  type SourceGroup,
  type SourceRow,
} from "../../console/SourceTable";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { LineChart } from "../charts";
import { EmptyNote, ErrorBlock, LoadingBlock, MoreLink, Section } from "../page";
import { ago, agoText, StatusBadge, StatusIcon, toneOf, type Tone } from "../status";
import { TelemetryFrame } from "./Telemetry";
import { telemetryHeadline } from "../problems";
import { Pager, SortHead, useTable } from "../table";

// Telemetry · Sources (V3). Question: "Is every expected source sending?"
// Reads: GET /api/telemetry (expected sources and their latest results), /baseline/visibility (proposals waiting),
// /telemetry/log-types (learned log types), /telemetry/history (12-hour strips), /telemetry/source/:id (detail).
// Writes, unchanged from old OpsX and each role-checked on the server: POST /baseline/visibility/approve (leads),
// /baseline/:id/approve (leads), /baseline/exceptions (engineers and leads, with a reason), level edits in LevelEditor.

interface Row extends SourceRow {
  customer_status: string;
  timezone: string;
  explanation: string | null;
  detail: ({ silentMinutes?: number; late?: boolean; hostSending?: boolean } & Record<string, unknown>) | null;
  maintenance?: boolean;
  sensitivity?: string | null;
  late_minutes?: number | null;
  note?: string | null;
}
interface Waiting {
  id: string;
  customer_id: string;
  customer_name: string;
  kind: string;
  subject: string;
  value: number;
  unit: string;
  note: string | null;
  sensitivity: string | null;
  exception_level?: string | null;
}
interface Learned {
  customer_id: string;
  subject: string;
  pattern: "steady" | "regular" | "mostly_steady" | "event_driven" | "learning";
  why: string | null;
  role: string | null;
  last_bucket: string | null;
}

const KIND: Record<string, string> = {
  telemetry_index: "Index",
  telemetry_host: "Host",
  telemetry_sourcetype: "Log type",
  telemetry_logtype: "Expected log type",
  telemetry_volume: "Volume within normal",
  telemetry_quality: "On time and well-formed",
  telemetry_forwarder: "Forwarder connected",
};
const SOURCE_WORD: Record<string, string> = {
  healthy: "Reporting",
  degraded: "Late or partial",
  broken: "Not reporting",
  unknown: "Can't evaluate",
};
// Checks about data that stops completely; the others are visibility gaps.
const SILENCE = ["telemetry_index", "telemetry_host", "telemetry_sourcetype"];
const CARD_KINDS = [...SILENCE, "telemetry_logtype", "telemetry_forwarder", "telemetry_volume", "telemetry_quality"];
const ORDER = ["broken", "degraded", "unknown", "healthy", "not_watched"];
const state = (r: Row) => (r.sensitivity === "not_watched" ? "not_watched" : !r.condition || r.stale ? "unknown" : r.condition);
// What a row shows: maintenance, never-seen and not-watched are told apart from plain Unknown.
const shown = (r: Row): { condition: string; label?: string } =>
  r.sensitivity === "not_watched"
    ? { condition: "unknown", label: "Not watched" }
    : r.maintenance
      ? { condition: "unknown", label: "Maintenance" }
      : !r.condition
        ? { condition: "unknown", label: "Never seen" }
        : { condition: state(r), label: SILENCE.includes(r.kind) ? SOURCE_WORD[state(r)] : undefined };
const nameOf = (r: { kind: string; subject: string }) =>
  r.kind === "telemetry_index" ? r.subject : r.subject.slice(r.subject.indexOf("/") + 1).replace("|", " · ");
const pairOf = (subject: string) => {
  const at = subject.indexOf("/");
  const value = subject.slice(at + 1);
  const bar = value.indexOf("|");
  return { index: subject.slice(0, at), host: value.slice(0, bar), sourcetype: value.slice(bar + 1) };
};
const parse = (kind: string, subject: string) => {
  const slash = subject.indexOf("/");
  const index = slash < 0 ? subject : subject.slice(0, slash);
  const rest = slash < 0 ? "" : subject.slice(slash + 1);
  const bar = rest.indexOf("|");
  return kind === "telemetry_logtype"
    ? { index, host: rest.slice(0, bar), type: rest.slice(bar + 1) }
    : kind === "telemetry_sourcetype"
      ? { index, host: "", type: rest }
      : kind === "telemetry_index"
        ? { index, host: "", type: "" }
        : { index, host: rest, type: "" };
};

function exportCsv(rows: Row[]) {
  const q = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const lines = [
    ["Source", "Kind", "Index", "Customer", "Condition", "Latest", "Threshold (min)", "Checked at"].map(q).join(","),
    ...rows.map((r) =>
      [nameOf(r), KIND[r.kind], r.subject.split("/")[0], r.customer_name, shown(r).label ?? state(r), r.actual, r.value, r.evaluated_at]
        .map(q)
        .join(","),
    ),
  ];
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv" }));
  a.download = `opsx-host-reporting-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
}

type View = "sources" | "logtypes" | "quality";

export function TelemetrySourcesPage() {
  const inScope = useInScope();
  const all = useLoad(() => api.get<Row[]>("/telemetry"));
  // Home's "Where the data stops" and "Signal pulse" panels, on the same data (design language: one shape per kind).
  const { scope: pathScope, hours: pathHours, tick: pathTick } = useScope();
  const ovPath = useLoad(() => api.get<Overview>(`/console/overview?hours=${pathHours}${pathScope ? `&customerId=${pathScope}` : ""}`), [pathScope, pathHours, pathTick]);
  const { rows: portfolioRows } = usePortfolio();
  const problemRows = useProblems().rows;
  const ownProblems = splitOpen(problemRows ?? [], pathScope).own;
  const data = all.data?.filter((r) => inScope(r.customer_id, true));
  const [params, setParams] = useSearchParams();
  const view = (["sources", "logtypes", "quality"].includes(params.get("view") ?? "") ? params.get("view") : "sources") as View;
  const setView = (v: View) => {
    const p = new URLSearchParams(params);
    if (v === "sources") p.delete("view");
    else p.set("view", v);
    setParams(p, { replace: true });
  };
  const [category, setCategory] = useState<Category | "">("");
  const [layout, setLayout] = useState<"cards" | "table" | null>(null);
  const [editing, setEditing] = useState<Row | null>(null);
  const rows = data ?? [];
  const logTypes = rows.filter((r) => r.kind === "telemetry_logtype");
  const gaps = rows
    .filter((r) => r.kind.startsWith("telemetry_") && !SILENCE.includes(r.kind) && r.kind !== "telemetry_logtype")
    .sort((a, b) => ORDER.indexOf(state(a)) - ORDER.indexOf(state(b)) || a.subject.localeCompare(b.subject));
  const sources = rows
    .filter((r) => SILENCE.includes(r.kind))
    .sort((a, b) => ORDER.indexOf(state(a)) - ORDER.indexOf(state(b)) || a.subject.localeCompare(b.subject));
  const n = (s: string) => sources.filter((r) => state(r) === s).length;
  const watched = sources.filter((r) => state(r) !== "not_watched");
  // A host can report while its security logs, volume, data quality or forwarder have failed: the headline never hides
  // that, so it agrees with the customer's Telemetry state (the worst of every telemetry check, as on Customers).
  const logTypeProblems = logTypes.filter((r) => state(r) === "broken" || state(r) === "degraded").length;
  const gapProblems = gaps.filter((r) => state(r) === "broken" || state(r) === "degraded").length;
  const tz = sources[0]?.timezone;
  const monitored = rows.filter((r) => ["telemetry_index", "telemetry_host", "telemetry_sourcetype", "telemetry_logtype", "telemetry_forwarder"].includes(r.kind));
  // A silent sourcetype is a log type missing (as the condition chips count it, console/SourceTable categoryOf), not
  // a source "not reporting": the title and the chips used to disagree (2 not reporting vs 0, 25 Nov lab).
  const nSource = (s: string) => sources.filter((r) => r.kind !== "telemetry_sourcetype" && state(r) === s).length;
  const typesSilent = sources.filter((r) => r.kind === "telemetry_sourcetype" && (state(r) === "broken" || state(r) === "degraded")).length;
  const headline = telemetryHeadline({
    notReporting: nSource("broken"),
    late: nSource("degraded"),
    unknown: n("unknown"),
    watched: watched.length,
    logTypes: logTypeProblems + typesSilent,
    gaps: gapProblems,
  });
  const judged = [...sources, ...logTypes, ...gaps].map(state).filter((s) => s !== "not_watched");
  const tone: Tone | undefined = !data || !judged.length
    ? undefined
    : judged.includes("broken")
      ? "bad"
      : judged.includes("degraded")
        ? "warn"
        : judged.includes("unknown")
          ? "unk"
          : "ok";
  const newest = rows.map((r) => r.evaluated_at).filter((x): x is string => !!x).sort().at(-1) ?? null;
  const { customer } = useScope();
  // Cards read well for a handful of sources; past two dozen a sortable table scans faster (redesign: no card walls).
  const view2 = layout ?? "cards"; // cards by default (owner); the table is one click away
  return (
    <TelemetryFrame
      title={data && sources.length ? headline : "Telemetry sources"}
      tone={tone}
      sub={`Scope: ${customer ? `${customer.name}'s own sources` : "every customer's sources"} (${watched.length} sources, ${monitored.length} checks) · newest check ${agoText(newest) ?? "none yet"}. A source (host, index or log type) can have several checks. Late means later than its usual rhythm; not reporting means silent past its limit. A stopped log isn't a stopped host.${tz ? ` Times in ${tz}.` : ""}`}
      actions={
        sources.length > 0 && (
          <Button size="sm" variant="outline" onClick={() => exportCsv(sources)}>
            <Download /> Export CSV
          </Button>
        )
      }
    >
      <ErrorBlock error={all.error} what="telemetry sources" />
      {!data && !all.error && <LoadingBlock rows={6} />}
      {ovPath.data && portfolioRows && (
        <div className="grid grid-cols-12 gap-[22px]">
          <Panel className="col-span-12 xl:col-span-7" title="Where the data stops" sub="source → collection → Splunk → OpsX">
            <PathView
              rows={ovPath.data.matrix.filter((m) => !pathScope || m.id === pathScope)}
              envOf={(id) => ovPath.data?.environments.find((e) => e.customerId === id) ?? null}
              portfolio={portfolioRows}
              problems={ownProblems}
            />
          </Panel>
          <Panel className="col-span-12 xl:col-span-5" title="Signal pulse" sub="stops and recoveries in the last hour">
            <Pulse events={ovPath.data.activity} brokenSteady={ownProblems.some((p) => p.condition === "broken" && p.state === "active")} />
          </Panel>
        </div>
      )}
      {data && sources.length > 0 && <ApprovalHint />}
      {data && <Decisions onDone={all.reload} />}
      {data && sources.length === 0 && (
        <EmptyNote title="No expected sources yet" action={<Button asChild size="sm" variant="outline"><Link to="/connections/baselines">Review what discovery found</Link></Button>}>
          Run discovery on a customer's Splunk, then approve its hosts and log types. OpsX checks only what you approve.
        </EmptyNote>
      )}
      {data && (sources.length > 0 || logTypes.length > 0) && (
        <>
          <div role="tablist" aria-label="Source views" className="ox-segs">
            {(
              [
                ["sources", "Sources", null],
                ["logtypes", "Expected log types", logTypes.length],
                ["quality", "Volume and quality gaps", gaps.length],
              ] as const
            ).map(([k, label, count]) => (
              <button
                key={k}
                type="button"
                role="tab"
                aria-selected={view === k}
                onClick={() => setView(k)}
                className="ox-seg gap-1.5"
              >
                {label}
                {count !== null && <Badge variant="outline" className="h-5 px-1.5 text-[11px]">{count}</Badge>}
              </button>
            ))}
          </div>
          {view === "sources" && (
            <>
              {/* Filter by condition: one chip row (was four big cards). Counts are checks, not sources: hosts, indexes,
                  log types, expected log types and forwarders each count, so they add up to more than "N sources". */}
              <div role="group" aria-label={`Filter ${monitored.length} checks by condition`} className="flex flex-wrap items-center gap-1.5">
                <span className="mr-1 text-xs text-muted-foreground">{monitored.length} checks:</span>
                {(Object.keys(CATEGORY) as Category[]).map((k) => {
                  const count = monitored.filter((r) => categoryOf(r) === k).length;
                  const t: Tone = k === "reporting" ? "ok" : k === "unknown" ? "unk" : "bad";
                  return (
                    <button
                      key={k}
                      type="button"
                      aria-pressed={category === k}
                      onClick={() => setCategory(category === k ? "" : k)}
                      title={category === k ? "Showing only these · click to clear" : "Show only these"}
                      className={cn("ox-chip", !count && "opacity-60")}
                    >
                      <StatusIcon tone={t} className="size-3.5" />
                      {CATEGORY[k]}
                      <span className={cn("tabular-nums font-medium", count && t === "bad" ? "text-status-bad" : count && t === "unk" ? "text-status-unknown" : "text-foreground")}>{count}</span>
                    </button>
                  );
                })}
              </div>
              <div className="flex justify-end">
                <div role="group" aria-label="Layout" className="ox-segs h-8">
                  {(["cards", "table"] as const).map((k) => (
                    <button key={k} type="button" aria-pressed={view2 === k} onClick={() => setLayout(k)} className="ox-seg h-full px-2.5 text-xs">
                      {k === "cards" ? "Cards" : "Table"}
                    </button>
                  ))}
                </div>
              </div>
              {view2 === "cards" ? (
                <SourceCards rows={rows.filter((r) => CARD_KINDS.includes(r.kind) && (!category || categoryOf(r) === category))} />
              ) : (
                <SourcesTable rows={rows} category={category} onCategory={setCategory} onEdit={(id) => setEditing(rows.find((r) => r.id === id) ?? null)} />
              )}
            </>
          )}
          {view === "logtypes" && <ExpectedLogTypes rows={logTypes} onEdit={setEditing} />}
          {view === "quality" && <Gaps rows={gaps} />}
        </>
      )}
      <LevelSheet
        item={
          editing
            ? {
                id: editing.id,
                name: nameOf(editing),
                customer: editing.customer_name,
                sensitivity: editing.sensitivity ?? null,
                value: editing.value,
                role: editing.kind === "telemetry_logtype" ? ((editing.log_role as "security" | "health" | null) ?? "security") : null,
              }
            : null
        }
        onClose={() => setEditing(null)}
        onSaved={() => {
          setEditing(null);
          all.reload();
        }}
      />
    </TelemetryFrame>
  );
}

// "OpsX checks only what you approve", dismissible once per browser (stored locally; the page works without it).
function ApprovalHint() {
  const [hidden, setHidden] = useState(() => {
    try {
      return localStorage.getItem("opsx-hint-approval") === "1";
    } catch {
      return false;
    }
  });
  if (hidden) return null;
  return (
    <div role="note" className="flex items-center gap-3 rounded-lg border border-status-info/30 bg-status-info/8 px-4 py-2.5 text-sm">
      <StatusIcon tone="info" />
      <span className="flex-1">OpsX checks only what you approve. Discovery proposes sources, and you decide what is expected.</span>
      <Button
        size="sm"
        variant="ghost"
        onClick={() => {
          setHidden(true);
          try {
            localStorage.setItem("opsx-hint-approval", "1");
          } catch {
            /* without storage the note returns next time */
          }
        }}
      >
        Got it
      </Button>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Decisions: proposals from discovery and exceptions, waiting for a person

function Decisions({ onDone }: { onDone: () => void }) {
  const role = useAuth().me?.user.role;
  const lead = role === "admin" || role === "soc_lead";
  const canDecide = lead || role === "engineer";
  const { scope } = useScope();
  const w = useLoad(() => api.get<Waiting[]>(`/baseline/visibility${scope ? `?customerId=${scope}` : ""}`), [scope]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const all = w.data ?? [];
  const exceptions = all.filter((x) => x.exception_level);
  const list = all.filter((x) => !x.exception_level);
  if (w.error) return <ErrorBlock error={w.error} what="the checks waiting for a decision" />;
  if (!all.length) return null;
  const done = () => {
    w.reload();
    onDone();
  };
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setErr(null);
    try {
      await fn();
      done();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };
  const customers = [...new Set(all.map((x) => x.customer_name))];
  // Expected log types grouped by log type: one decision can cover the same log type on many hosts.
  const byType = new Map<string, Waiting[]>();
  for (const x of list.filter((x) => x.kind === "telemetry_logtype")) {
    const st = x.subject.slice(x.subject.indexOf("|") + 1);
    byType.set(st, [...(byType.get(st) ?? []), x]);
  }
  return (
    <Collapsible>
      <Section
        className="border-status-info/40"
        title={`${all.length} check${all.length > 1 ? "s" : ""} waiting for your decision`}
        description={`Discovery proposes. Nothing is checked until someone approves it. ${customers.join(", ")}`}
        action={
          <CollapsibleTrigger asChild>
            <Button variant="outline" size="sm">Review</Button>
          </CollapsibleTrigger>
        }
      >
        <CollapsibleContent className="space-y-4">
          {list.length > 0 && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-3">
                <span className="text-sm font-medium text-foreground">
                  {list.length} telemetry check{list.length > 1 ? "s" : ""} waiting for approval
                </span>
                {lead ? (
                  <Button size="sm" className="ml-auto" disabled={busy} onClick={() => run(() => api.post("/baseline/visibility/approve", { customerId: scope ?? undefined }))}>
                    {busy ? "Approving…" : `Approve all ${list.length}`}
                  </Button>
                ) : (
                  <span className="ml-auto text-sm text-muted-foreground">A SOC lead or admin approves them</span>
                )}
              </div>
              {byType.size > 0 && (
                <div className="rounded-lg border">
                  <div className="border-b px-3 py-2 text-xs text-muted-foreground">Expected log types, by log type (event-driven ones are never proposed)</div>
                  <ul className="divide-y">
                    {[...byType.entries()].map(([st, xs]) => (
                      <li key={st} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
                        <span className="font-mono text-xs text-foreground">{st}</span>
                        <span className="min-w-0 flex-1 truncate text-muted-foreground">
                          on {xs.map((x) => x.subject.slice(x.subject.indexOf("/") + 1, x.subject.indexOf("|"))).join(", ")}
                        </span>
                        {lead && (
                          <Button size="sm" variant="outline" disabled={busy} onClick={() => run(async () => { for (const x of xs) await api.post(`/baseline/${x.id}/approve`, {}); })}>
                            Approve {xs.length > 1 ? `these ${xs.length}` : "this one"}
                          </Button>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <details className="rounded-lg border px-3 py-2 text-sm">
                <summary className="cursor-pointer text-muted-foreground">Review what will be approved</summary>
                <ul className="mt-2 space-y-1">
                  {list.map((x) => (
                    <li key={x.id}>
                      <span className="font-medium text-foreground">{x.customer_name}</span> · {KIND[x.kind]} · <span className="font-mono text-xs">{x.subject.replace("|", " · ")}</span> ·{" "}
                      {x.sensitivity ? `Level ${levelLabel(x.sensitivity)}, ${x.value} min` : `${x.value} ${x.unit}`}
                      {x.note && <span className="text-muted-foreground"> — {x.note}</span>}
                    </li>
                  ))}
                </ul>
              </details>
            </div>
          )}
          {exceptions.length > 0 && (
            <div className="space-y-2">
              <div className="text-sm">
                <span className="font-medium text-foreground">{exceptions.length} exception{exceptions.length > 1 ? "s" : ""} need a decision.</span>{" "}
                <span className="text-muted-foreground">The device's level is kept unless a person approves an exception. Never part of "Approve all".</span>
              </div>
              {canDecide ? <ExceptionDecisions items={exceptions} onDone={done} /> : <p className="text-sm text-muted-foreground">An engineer, SOC lead or admin decides them.</p>}
            </div>
          )}
          <ErrorBlock error={err} what="the decision" />
        </CollapsibleContent>
      </Section>
    </Collapsible>
  );
}

// Devices whose normal pauses don't fit their level: keep the level (the device must meet it) or approve a documented
// exception. Pick one or several, one decision and one reason (each source is still versioned and audited on its own).
function ExceptionDecisions({ items, onDone }: { items: Waiting[]; onDone: () => void }) {
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [reason, setReason] = useState("");
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const chosen = items.filter((x) => picked.has(x.id));
  const allPicked = chosen.length === items.length;
  const toggle = (id: string) =>
    setPicked((p) => {
      const n = new Set(p);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const decide = async (decision: "keep" | "exception") => {
    setBusy(true);
    setErr(null);
    try {
      await api.post("/baseline/exceptions", { ids: chosen.map((x) => x.id), decision, reason });
      setPicked(new Set());
      setReason("");
      onDone();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };
  const ok = chosen.length > 0 && reason.trim().length >= 5 && !busy;
  return (
    <div className="space-y-2 rounded-lg border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="accent-primary" checked={allPicked} onChange={() => setPicked(allPicked ? new Set() : new Set(items.map((x) => x.id)))} /> Select all
        </label>
        <span className="text-sm text-muted-foreground">{chosen.length} selected</span>
        <Input
          aria-label="Reason for the selected sources"
          placeholder="Reason (required, 5+ characters), e.g. bursty lab data, or ticket 1234"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          className="h-8 min-w-60 flex-1"
        />
        <Button size="sm" disabled={!ok} onClick={() => decide("keep")}>Keep device level ({chosen.length})</Button>
        <Button size="sm" variant="outline" disabled={!ok} onClick={() => decide("exception")}>Approve exception ({chosen.length})</Button>
      </div>
      <ErrorBlock error={err} what="the exception decision" />
      <ul className="divide-y">
        {items.map((x) => (
          <li key={x.id} className="flex items-start gap-2 py-2 text-sm">
            <input type="checkbox" className="mt-1 accent-primary" aria-label={`Select ${x.subject}`} checked={picked.has(x.id)} onChange={() => toggle(x.id)} />
            <span className="min-w-0 break-words">
              <span className="font-medium text-foreground">{x.customer_name}</span> · {KIND[x.kind]} · <span className="font-mono text-xs">{x.subject}</span> ·{" "}
              <span className="font-medium text-foreground">{levelLabel(x.sensitivity)} → exception {levelLabel(x.exception_level ?? null)}</span>
              {x.note && (
                <details className="text-muted-foreground">
                  <summary className="cursor-pointer">Why</summary>
                  {x.note}
                </details>
              )}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Sources as cards: one card per host, index or sourcetype, with all its checks

type GroupBy = "condition" | "customer" | "index" | "type";
const TYPE_WORD = { host: "Host", index: "Index", sourcetype: "Sourcetype" } as const;
const SLOT: Record<string, Tone> = { healthy: "ok", degraded: "warn", broken: "bad", unknown: "unk" };
const WORSE: Array<Tone | "none"> = ["bad", "warn", "unk", "ok", "none"];
interface History {
  buckets: string[];
  rows: Array<{ id: string; cells: Record<string, string> }>;
}
// A source whose own check passes is still receiving data: a failing log type, volume or delay check is named as such,
// never as "Not reporting".
function wordOf(g: SourceGroup): string {
  // A silent sourcetype is a log type missing, as the page title and the condition chips count it.
  if (g.type === "sourcetype" && (g.state === "broken" || g.state === "degraded")) return "Log type missing";
  const failing = g.members.filter((m) => !m.stale && (m.condition === "broken" || m.condition === "degraded"));
  if (g.main && g.main.condition === "healthy" && !g.main.stale && failing.length) {
    if (failing.some((m) => m.kind === "telemetry_logtype")) return "Log type missing";
    if (failing.some((m) => m.kind === "telemetry_quality")) return "Arriving late";
    if (failing.some((m) => m.kind === "telemetry_volume")) return "Unusual volume";
  }
  return SOURCE_WORD[g.state] ?? g.state;
}

function SourceCards({ rows }: { rows: SourceRow[] }) {
  const groups = useMemo(() => groupSources(rows), [rows]);
  const [by, setBy] = useState<GroupBy>("condition");
  const customers = [...new Set(groups.map((g) => g.customerId))].slice(0, 8);
  // Hourly reporting history, one read per customer (the same API as History).
  const { data: hist } = useLoad(
    () => Promise.all(customers.map((c) => api.get<History>(`/telemetry/history?customerId=${c}&hours=24`).catch(() => null))),
    [customers.join(",")],
  );
  const cells = new Map<string, Record<string, string>>();
  hist?.forEach((h) => h?.rows.forEach((r) => cells.set(r.id, r.cells)));
  const buckets = hist?.find((h) => h)?.buckets ?? [];
  const sections = new Map<string, SourceGroup[]>();
  for (const g of groups) {
    const k = by === "condition" ? wordOf(g) : by === "customer" ? g.customerName : by === "index" ? g.indexes.join(", ") || "No index" : TYPE_WORD[g.type];
    sections.set(k, [...(sections.get(k) ?? []), g]);
  }
  const data = useBlock(() =>
    [...sections.entries()].map(([title, list]) => ({
      k: "table" as const,
      head: [`Source (${title.toLowerCase()}, ${list.length})`, "Kind", "Latest", "Checks passing", "Last check"],
      rows: list.map((g) => [
        { t: g.name, sub: [g.customerName, g.indexes.join(", ")].filter(Boolean).join(" · "), s: toneOf(g.state === "unknown" ? null : g.state) },
        TYPE_WORD[g.type],
        g.main?.actual ?? g.members.find((m) => m.actual)?.actual ?? "No result yet",
        `${g.members.filter((m) => m.condition === "healthy" && !m.stale).length} of ${g.members.length}`,
        g.main?.evaluated_at ? (agoText(g.main.evaluated_at) ?? "") : "Not checked",
      ]),
    })),
  );
  if (!groups.length) return <EmptyNote title="No source in this category" />;
  return (
    <div ref={data} data-section="Sources" className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
        <span>{groups.length} sources · one card per host, index or sourcetype, with all its checks</span>
        <label className="flex items-center gap-2">
          Group by
          <select className="h-8 rounded-md border bg-transparent px-2 text-sm text-foreground" value={by} onChange={(e) => setBy(e.target.value as GroupBy)}>
            <option value="condition">Condition</option>
            <option value="customer">Customer</option>
            <option value="index">Index</option>
            <option value="type">Source type</option>
          </select>
        </label>
      </div>
      {[...sections.entries()].map(([title, list]) => (
        <section key={title} className="space-y-2">
          <h2 className="font-heading text-base font-medium text-foreground">
            {title} <span className="text-sm text-muted-foreground">{list.length}</span>
          </h2>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,340px),1fr))] gap-3">
            {list.map((g) => (
              <SourceCard key={g.key} g={g} buckets={buckets} cells={cells} />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

function SourceCard({ g, buckets, cells }: { g: SourceGroup; buckets: string[]; cells: Map<string, Record<string, string>> }) {
  const tone: Tone = g.type === "host" && g.logTypes.missing > 0 && g.state !== "broken" ? "warn" : toneOf(g.state === "unknown" ? null : g.state);
  const slots = buckets.slice(-12).map((b) => {
    const states: Array<Tone | "none"> = g.members.map((m) => SLOT[cells.get(m.id)?.[b] ?? ""] ?? "none");
    const worst = WORSE.find((x) => states.includes(x)) ?? "none";
    return { b, worst };
  });
  const level = g.main ? levelLabel((g.main as SourceRow & { sensitivity?: string | null }).sensitivity ?? null) : null;
  const passing = g.members.filter((m) => m.condition === "healthy" && !m.stale).length;
  const failing = g.members.filter((m) => !m.stale && (m.condition === "broken" || m.condition === "degraded")).length;
  const facts =
    g.type === "host"
      ? [
          ["Expected log types", g.logTypes.expected, undefined],
          ["Arriving", g.logTypes.reporting, g.logTypes.reporting ? "ok" : undefined],
          ["Not arriving", g.logTypes.missing, g.logTypes.missing ? "bad" : undefined],
        ]
      : [
          ["Checks", g.members.length, undefined],
          ["Passing", passing, "ok"],
          ["Late or not reporting", failing, failing ? "bad" : undefined],
        ];
  return (
    <article aria-label={`${TYPE_WORD[g.type]} ${g.name}`} className={cn("flex flex-col gap-3 rounded-xl border bg-card p-4", tone === "bad" && "border-status-bad/40", tone === "warn" && "border-status-warn/40")}>
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className="truncate font-mono text-sm font-medium text-foreground" title={g.name}>{g.name}</div>
          <div className="truncate text-xs text-muted-foreground">
            {TYPE_WORD[g.type]} · {g.customerName}
            {g.indexes.length ? ` · ${g.indexes.join(", ")}` : ""}
          </div>
        </div>
        <StatusBadge tone={tone} label={wordOf(g)} />
      </div>
      <p className="line-clamp-2 text-sm text-foreground/90">{g.main?.actual ?? g.members.find((m) => m.actual)?.actual ?? "No result yet"}</p>
      {/* One line of figures, not three boxes inside the card. */}
      <dl className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
        {facts.map(([label, value, t]) => (
          <div key={label as string} className="flex items-baseline gap-1.5">
            <dd className={cn("font-medium tabular-nums", t === "ok" ? "text-status-ok" : t === "bad" ? "text-status-bad" : "text-foreground")}>{value}</dd>
            <dt className="text-xs text-muted-foreground">{(value === 1 ? (label as string).replace(/s$/, "") : (label as string)).toLowerCase()}</dt>
          </div>
        ))}
      </dl>
      {slots.length > 0 && g.members.some((m) => cells.has(m.id)) && (
        <div className="space-y-1">
          <div role="img" aria-label="Last 12 hours, worst result per hour" className="flex h-3 gap-px">
            {slots.map((s) => (
              <span
                key={s.b}
                title={`${new Date(s.b).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}: ${s.worst === "none" ? "no check result" : s.worst === "ok" ? "reporting" : s.worst === "unk" ? "couldn't evaluate" : "not reporting"}`}
                className={cn("flex-1 rounded-[1px]", s.worst === "ok" ? "bg-status-ok/70" : s.worst === "warn" ? "bg-status-warn/80" : s.worst === "bad" ? "bg-status-bad" : s.worst === "unk" ? "bg-status-unknown/50" : "bg-muted")}
              />
            ))}
          </div>
          <div className="flex justify-between text-[10px] text-muted-foreground"><span>12 h ago</span><span>hourly</span><span>now</span></div>
        </div>
      )}
      <div className="mt-auto flex items-center justify-between gap-2 border-t pt-2.5">
        <span className="text-xs text-muted-foreground">
          {level ? `Level ${level} · ` : ""}
          {g.main?.evaluated_at ? `checked ${agoText(g.main.evaluated_at)}` : "not checked yet"}
        </span>
        <MoreLink to={sourcePath(g.customerId, g.type, g.name)}>Details</MoreLink>
      </div>
    </article>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Sources as a table: search, condition, type, index and customer filters, 20 per page, a side panel per row

const TYPE: Record<string, string> = {
  telemetry_index: "Index",
  telemetry_host: "Host",
  telemetry_sourcetype: "Log type",
  telemetry_logtype: "Host + log type",
  telemetry_forwarder: "Forwarder",
};
const stateOf = (r: SourceRow) => (!r.condition || r.stale ? "unknown" : r.condition);
const PAGE = 20;

function SourcesTable({ rows, category, onCategory, onEdit }: { rows: Row[]; category: Category | ""; onCategory: (c: Category | "") => void; onEdit: (id: string) => void }) {
  const [term, setTerm] = useState("");
  const [type, setType] = useState("");
  const [index, setIndex] = useState("");
  const [customer, setCustomer] = useState("");
  const [sel, setSel] = useState<string | null>(null);
  const base = rows.filter((r) => TYPE[r.kind]);
  const list = useMemo(
    () =>
      base
        .filter((r) => !category || categoryOf(r) === category)
        .filter((r) => !type || TYPE[r.kind] === type)
        .filter((r) => !index || parse(r.kind, r.subject).index === index)
        .filter((r) => !customer || r.customer_name === customer)
        .filter((r) => !term.trim() || `${r.subject} ${r.customer_name}`.toLowerCase().includes(term.trim().toLowerCase()))
        .sort((a, b) => a.subject.localeCompare(b.subject)),
    [rows, category, type, index, customer, term], // eslint-disable-line react-hooks/exhaustive-deps
  );
  // Worst first by default; every column sorts (the shared table block, app/table.tsx).
  const table = useTable(
    list,
    (r, k) => {
      const p = parse(r.kind, r.subject);
      return k === "condition" ? ORDER.indexOf(stateOf(r)) : k === "source" ? p.host || p.type || p.index : k === "type" ? TYPE[r.kind] : k === "index" ? p.index : r.evaluated_at;
    },
    { size: PAGE, initial: { key: "condition", dir: "asc" }, resetOn: [category, type, index, customer, term] },
  );
  const opts = (f: (r: Row) => string) => [...new Set(base.map(f))].sort();
  const selected = base.find((r) => r.id === sel) ?? null;
  const select = (label: string, value: string, set: (v: string) => void, values: string[]) => (
    <select aria-label={label} className="h-8 rounded-md border bg-transparent px-2 text-sm" value={value} onChange={(e) => set(e.target.value)}>
      <option value="">{label}: all</option>
      {values.map((v) => <option key={v}>{v}</option>)}
    </select>
  );
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Input type="search" aria-label="Search host, index or log type" placeholder="Search host, index or log type" className="h-8 w-64" value={term} onChange={(e) => setTerm(e.target.value)} />
        <select aria-label="Condition" className="h-8 rounded-md border bg-transparent px-2 text-sm" value={category} onChange={(e) => onCategory(e.target.value as Category | "")}>
          <option value="">Condition: all</option>
          {(Object.keys(CATEGORY) as Category[]).map((k) => <option key={k} value={k}>{CATEGORY[k]}</option>)}
        </select>
        {select("Type", type, setType, opts((r) => TYPE[r.kind]!))}
        {select("Index", index, setIndex, opts((r) => parse(r.kind, r.subject).index))}
        {select("Customer", customer, setCustomer, opts((r) => r.customer_name))}
        <span className="text-xs text-muted-foreground">{list.length} of {base.length}</span>
      </div>
      <div className="rounded-xl border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <SortHead table={table} k="source" className="pl-4">Source</SortHead>
              <SortHead table={table} k="condition">Condition</SortHead>
              <SortHead table={table} k="checked" first="desc">Last result</SortHead>
              <SortHead table={table} k="type">Type</SortHead>
              <SortHead table={table} k="index" className="pr-4">Index</SortHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {table.rows.map((r) => {
              const p = parse(r.kind, r.subject);
              return (
                <TableRow key={r.id} className={cn("cursor-pointer", sel === r.id && "bg-accent")} onClick={() => setSel(r.id)} aria-label={`${r.subject}, ${SOURCE_WORD[stateOf(r)]}`}>
                  <TableCell className="pl-4">
                    <button type="button" className="text-left hover:underline" onClick={() => setSel(r.id)}>
                      {p.host || p.type || p.index}
                      {p.host && p.type && <span className="text-muted-foreground"> · {p.type}</span>}
                    </button>
                    <div className="text-xs text-muted-foreground">{r.customer_name}</div>
                  </TableCell>
                  <TableCell><StatusBadge condition={stateOf(r)} label={SOURCE_WORD[stateOf(r)]} /></TableCell>
                  <TableCell className="max-w-80 text-sm">
                    <span className="block truncate" title={r.actual ?? undefined}>{r.actual ?? "—"}</span>
                    <span className="block text-xs text-muted-foreground">{r.evaluated_at ? `checked ${agoText(r.evaluated_at)}` : "never checked"}</span>
                  </TableCell>
                  <TableCell className="text-sm text-muted-foreground">{TYPE[r.kind]}</TableCell>
                  <TableCell className="pr-4 font-mono text-xs text-muted-foreground">{p.index}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
        {list.length === 0 && <div className="p-4"><EmptyNote title="No source matches these filters" /></div>}
      </div>
      <Pager table={table} noun="sources" />
      <SourcePanel row={selected} rows={base} onClose={() => setSel(null)} onEdit={onEdit} />
    </div>
  );
}

interface Detail {
  history: Array<{ at: string; condition: string; silent_minutes: number | null }>;
  gaps: Array<{ id: string; title: string; condition: string; started_at: string; closed_at: string | null }>;
  points: Array<{ start: string; count: number }> | null;
  error?: string;
}
interface LearnedType {
  customer_id: string;
  subject: string;
  pattern: string | null;
  last_bucket: string | null;
}

// A row's evidence in a side panel. Non-modal: a modal sheet locks scrolling with an inline <style> the CSP blocks.
function SourcePanel({ row, rows, onClose, onEdit }: { row: Row | null; rows: Row[]; onClose: () => void; onEdit: (id: string) => void }) {
  const { hours } = useScope();
  const detail = useLoad(() => (row ? api.get<Detail>(`/telemetry/source/${row.id}?hours=${hours}`) : Promise.resolve(null)), [row?.id, hours]);
  const learned = useLoad(() => api.get<LearnedType[]>("/telemetry/log-types"));
  const p = row ? parse(row.kind, row.subject) : null;
  const types = row && p?.host ? (learned.data ?? []).filter((l) => l.customer_id === row.customer_id && l.subject.startsWith(`${p.index}/${p.host}|`)) : [];
  const watched = (subject: string) => rows.find((r) => r.kind === "telemetry_logtype" && r.subject === subject);
  const missing = types.filter((t) => { const w = watched(t.subject); return w && ["broken", "degraded"].includes(stateOf(w)); }).length;
  const alive = types.some((t) => { const w = watched(t.subject); return !w || stateOf(w) === "healthy"; });
  const src = row ? sourceOf(row) : null;
  return (
    <Sheet open={!!row} onOpenChange={(o) => !o && onClose()} modal={false}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-lg">
        {row && p && (
          <>
            <SheetHeader>
              <SheetTitle className="font-mono">{p.host || p.type || p.index}</SheetTitle>
              <SheetDescription>{TYPE[row.kind]} · {row.customer_name}</SheetDescription>
            </SheetHeader>
            <div className="space-y-5 px-4 pb-6">
              <div className="flex flex-wrap gap-2">
                {row.issue_id && <Button asChild size="sm"><Link to={`/issues/${row.issue_id}`}>Open the alarm</Link></Button>}
                <ReportButton target="panel" own={{ title: `${TYPE[row.kind]} ${p.host || p.type || p.index}`, kind: "Source summary", customerId: row.customer_id, customer: row.customer_name, resource: row.subject.replace("|", " · "), timeZone: row.timezone, period: `Last ${hours === 168 ? "7 days" : `${hours} hours`}`, filters: [], summary: { text: `${SOURCE_WORD[stateOf(row)] ?? stateOf(row)}: ${row.actual ?? "no result yet"}`, s: toneOf(stateOf(row) === "unknown" ? null : stateOf(row)) } }} />
                <Button size="sm" variant="outline" onClick={() => onEdit(row.id)}>Change limit</Button>
                {src && <Button asChild size="sm" variant="outline"><Link to={sourcePath(row.customer_id, src.type, src.name)}>Source details <ArrowRight /></Link></Button>}
              </div>
              {missing > 0 && alive && (
                <div className="rounded-lg border border-status-warn/40 bg-status-warn/8 px-3 py-2 text-sm">
                  <span className="font-medium text-foreground">Partial security visibility.</span> This host still sends other logs, but {missing} expected log type{missing > 1 ? "s are" : " is"} missing.
                </div>
              )}
              <dl className="grid grid-cols-2 gap-2 text-sm">
                <div className="rounded-lg border px-3 py-2"><dt className="text-xs text-muted-foreground">Condition</dt><dd className="mt-1"><StatusBadge condition={stateOf(row)} /></dd></div>
                <div className="rounded-lg border px-3 py-2"><dt className="text-xs text-muted-foreground">Measured</dt><dd className="font-medium">{row.actual ?? "—"}</dd></div>
                <div className="rounded-lg border px-3 py-2"><dt className="text-xs text-muted-foreground">Expected interval</dt><dd className="font-medium">{row.value} {row.unit ?? "min"}</dd></div>
                <div className="rounded-lg border px-3 py-2"><dt className="text-xs text-muted-foreground">Index</dt><dd className="font-mono text-xs">{p.index}</dd></div>
              </dl>
              <div className="space-y-2">
                <h3 className="text-sm font-medium text-foreground">Events received</h3>
                {detail.error ? (
                  <ErrorBlock error={detail.error} what="the events" />
                ) : !detail.data ? (
                  <LoadingBlock rows={2} />
                ) : detail.data.error ? (
                  <p className="text-sm text-muted-foreground">Couldn't read Splunk: {detail.data.error}</p>
                ) : (
                  <LineChart label={`Events received from ${row.subject}`} unit="events" series={[{ name: "Events", tone: "info", points: (detail.data.points ?? []).map((x) => ({ t: new Date(x.start).getTime(), v: x.count })) }]} />
                )}
              </div>
              {types.length > 0 && (
                <div className="space-y-2">
                  <h3 className="text-sm font-medium text-foreground">Log types on this host</h3>
                  <ul className="divide-y rounded-lg border text-sm">
                    {types.map((t) => {
                      const w = watched(t.subject);
                      return (
                        <li key={t.subject} className="flex items-center gap-2 px-3 py-2">
                          <span className="min-w-0 flex-1 truncate font-mono text-xs">{t.subject.slice(t.subject.indexOf("|") + 1)}</span>
                          <span className="text-xs text-muted-foreground">{(t.pattern ?? "—").replace("_", " ")} · {t.last_bucket ? `${agoText(t.last_bucket)}` : "—"}</span>
                          {w ? <StatusBadge condition={stateOf(w)} /> : <span className="text-xs text-muted-foreground">{t.pattern === "event_driven" ? "Silence proves nothing" : "Not monitored"}</span>}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
              <div className="space-y-2">
                <h3 className="text-sm font-medium text-foreground">Reporting gaps</h3>
                {detail.data?.gaps.length ? (
                  <ul className="divide-y rounded-lg border text-sm">
                    {detail.data.gaps.map((g) => (
                      <li key={g.id}>
                        <Link to={`/issues/${g.id}`} className="flex justify-between px-3 py-2 hover:bg-accent">
                          <span>{new Date(g.started_at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</span>
                          <span className="text-muted-foreground">{g.closed_at ? "Closed" : "Open"}</span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-muted-foreground">No gap recorded.</p>
                )}
              </div>
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Expected log types: "Is each host still sending all the security data it should?"

const PATTERN: Record<string, string> = {
  event_driven: "event-driven · silence proves nothing",
  learning: "still learning",
  steady: "steady · not approved",
  regular: "regular batch · not approved",
  mostly_steady: "mostly steady · not approved",
};
const patternText = (l: { pattern: string; why: string | null }) => (l.pattern === "learning" && l.why ? `still learning · ${l.why}` : (PATTERN[l.pattern] ?? l.pattern));
// One host's state from its approved log types: Broken = security visibility lost (or the host sends nothing),
// Degraded = partial reporting or late, Healthy = every approved log type arriving.
function hostState(rows: Row[]): { condition: string; label: string } {
  const st = rows.map(state);
  if (st.includes("broken")) return { condition: "broken", label: rows.some((r) => r.detail?.hostSending === false) ? "Sends nothing" : "Security lost" };
  if (st.includes("degraded")) return { condition: "degraded", label: rows.some((r) => state(r) === "degraded" && !r.detail?.late) ? "Partial reporting" : "Late" };
  if (st.includes("unknown")) return { condition: "unknown", label: "Unknown" };
  if (st.every((x) => x === "not_watched")) return { condition: "unknown", label: "Not watched" };
  return { condition: "healthy", label: "All arriving" };
}

function ExpectedLogTypes({ rows, onEdit }: { rows: Row[]; onEdit: (r: Row) => void }) {
  const inScope = useInScope();
  const learned = useLoad(() => api.get<Learned[]>("/telemetry/log-types"));
  const approved = new Set(rows.map((r) => `${r.customer_id}|${r.subject}`));
  const hosts = new Map<string, { rows: Row[]; other: Learned[] }>();
  const keyOf = (customer: string, subject: string) => {
    const p = pairOf(subject);
    return `${customer}|${p.index}/${p.host}`;
  };
  for (const r of rows) {
    const k = keyOf(r.customer_id, r.subject);
    hosts.set(k, { rows: [...(hosts.get(k)?.rows ?? []), r], other: hosts.get(k)?.other ?? [] });
  }
  // Learned but not watched: shown next to the host's watched log types, so nothing is silently left out.
  const unwatched = new Map<string, Learned[]>();
  for (const l of learned.data ?? []) {
    if (!inScope(l.customer_id) || approved.has(`${l.customer_id}|${l.subject}`)) continue;
    const k = keyOf(l.customer_id, l.subject);
    const h = hosts.get(k);
    if (h) h.other.push(l);
    else unwatched.set(k, [...(unwatched.get(k) ?? []), l]);
  }
  const notWatched = [...unwatched.values()].flat();
  const byPattern = (p: string) => notWatched.filter((l) => l.pattern === p).length;
  const list = [...hosts.entries()]
    .map(([k, h]) => ({ k, ...h, st: hostState(h.rows) }))
    .sort((a, b) => ORDER.indexOf(a.st.condition) - ORDER.indexOf(b.st.condition) || a.k.localeCompare(b.k));
  if (learned.error) return <ErrorBlock error={learned.error} what="learned log types" />;
  if (!list.length && !unwatched.size) return <EmptyNote title="No expected log types approved yet">Approve them in Baselines or from the decisions above.</EmptyNote>;
  const lost = list.filter((h) => h.st.condition === "broken").length;
  const partial = list.filter((h) => h.st.condition === "degraded").length;
  const attention = list.filter((h) => h.st.condition !== "healthy");
  const healthy = list.filter((h) => h.st.condition === "healthy");
  const table = (items: typeof list) => (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className="pl-5">Host</TableHead>
          <TableHead>Customer</TableHead>
          <TableHead>Security visibility</TableHead>
          <TableHead>Log types</TableHead>
          <TableHead className="pr-5" />
        </TableRow>
      </TableHeader>
      <TableBody>
        {items.map((h) => {
          const first = h.rows[0]!;
          const p = pairOf(first.subject);
          const issue = h.rows.find((r) => r.issue_id)?.issue_id;
          return (
            <TableRow key={h.k}>
              <TableCell className="pl-5"><span className="font-mono text-xs">{p.host}</span><div className="text-xs text-muted-foreground">{p.index}</div></TableCell>
              <TableCell className="text-sm">{first.customer_name}</TableCell>
              <TableCell><StatusBadge condition={h.st.condition} label={h.st.label} /></TableCell>
              <TableCell className="whitespace-normal">
                <div className="flex flex-wrap gap-1.5">
                  {h.rows.map((r) => {
                    const st = state(r);
                    const silent = r.detail?.silentMinutes;
                    const word = st === "not_watched" ? "not watched" : st === "healthy" ? "arriving" : st === "unknown" ? "unknown" : r.detail?.late ? `late ${duration(Number(silent ?? 0))}` : `missing ${duration(Number(silent ?? 0))}`;
                    const t: Tone = st === "not_watched" ? "unk" : toneOf(st);
                    return (
                      <button
                        key={r.id}
                        type="button"
                        onClick={() => onEdit(r)}
                        title={`${r.log_role === "health" ? "Health" : "Security"} log · ${r.log_pattern ?? "approved"} · Not reporting after ${r.value} min. Click to edit level or role.`}
                        className={cn(
                          "rounded-full px-2 py-0.5 text-xs ring-1 ring-inset hover:opacity-80",
                          t === "ok" ? "bg-status-ok/12 text-status-ok ring-status-ok/25" : t === "bad" ? "bg-status-bad/12 text-status-bad ring-status-bad/25" : t === "warn" ? "bg-status-warn/12 text-status-warn ring-status-warn/25" : "bg-muted text-muted-foreground ring-border",
                        )}
                      >
                        {pairOf(r.subject).sourcetype} · {word}{r.log_role === "health" ? " · health" : ""}
                      </button>
                    );
                  })}
                  {h.other.map((l) => (
                    <span key={l.subject} title={l.why ?? undefined} className="rounded-full border border-dashed px-2 py-0.5 text-xs text-muted-foreground">
                      {pairOf(l.subject).sourcetype} · {patternText(l)}
                    </span>
                  ))}
                </div>
              </TableCell>
              <TableCell className="pr-5">
                {h.st.condition !== "healthy" && issue && <Link to={`/issues/${issue}`} className="text-sm whitespace-nowrap text-primary hover:underline">Why? →</Link>}
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
  return (
    <Section
      flush
      title={lost || partial ? [lost && `${lost} host${lost > 1 ? "s" : ""} lost security data`, partial && `${partial} host${partial > 1 ? "s" : ""} partly reporting`].filter(Boolean).join(" · ") : list.length ? `Expected log types arriving on all ${list.length} hosts` : "No expected log types approved yet"}
      description="A host can keep reporting while its traffic or threat logs have stopped. Event-driven log types are listed, never judged by silence. Click a log type to edit its level or role."
    >
      {attention.length > 0 && table(attention)}
      {healthy.length > 0 &&
        (attention.length ? (
          <Fold title={`Hosts with every expected log type arriving (${healthy.length})`}>{table(healthy)}</Fold>
        ) : (
          table(healthy)
        ))}
      {unwatched.size > 0 && (
        <Fold
          title={`${unwatched.size} ${list.length ? "more " : ""}host${unwatched.size > 1 ? "s" : ""} learned, none of their log types watched yet — ${[
            byPattern("steady") + byPattern("regular") + byPattern("mostly_steady") && `${byPattern("steady") + byPattern("regular") + byPattern("mostly_steady")} with a reliable pattern, not approved`,
            byPattern("event_driven") && `${byPattern("event_driven")} event-driven (never proposed)`,
            byPattern("learning") && `${byPattern("learning")} still learning (7 days of history needed)`,
          ]
            .filter(Boolean)
            .join(" · ")}`}
        >
          <Table>
            <TableHeader>
              <TableRow><TableHead className="pl-5">Host</TableHead><TableHead className="pr-5">Log types and why they are not watched</TableHead></TableRow>
            </TableHeader>
            <TableBody>
              {[...unwatched.entries()]
                .sort((a, b) => a[0].localeCompare(b[0]))
                .map(([k, ls]) => {
                  const p = pairOf(ls[0]!.subject);
                  return (
                    <TableRow key={k}>
                      <TableCell className="pl-5"><span className="font-mono text-xs">{p.host}</span><div className="text-xs text-muted-foreground">{p.index}</div></TableCell>
                      <TableCell className="pr-5 whitespace-normal">
                        <div className="flex flex-wrap gap-1.5">
                          {ls.map((l) => <span key={l.subject} title={l.why ?? undefined} className="rounded-full border border-dashed px-2 py-0.5 text-xs text-muted-foreground">{pairOf(l.subject).sourcetype} · {patternText(l)}</span>)}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
            </TableBody>
          </Table>
        </Fold>
      )}
    </Section>
  );
}

function Fold({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="border-t">
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="flex w-full items-center gap-2 px-5 py-2.5 text-left text-sm text-muted-foreground hover:text-foreground">
        {open ? <X className="size-3.5" /> : <ArrowRight className="size-3.5" />} {title}
      </button>
      {open && children}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Volume and quality gaps: data still arrives, but too little, late, mis-timed or unparsed, or a forwarder lost

function LimitBar({ value, limit, direction, scale, tone }: { value: number; limit: number; direction: "max" | "min"; scale?: number; tone: Tone }) {
  const end = (scale ?? Math.max(value, limit) * 1.25) || 1;
  const bad = direction === "max" ? value > limit : value < limit;
  return (
    <div className="relative mt-1 h-1.5 w-full rounded-full bg-muted" role="img" aria-label={`${value} against a ${direction === "max" ? "maximum" : "minimum"} of ${limit}`}>
      <div className={cn("absolute inset-y-0 left-0 rounded-full", tone === "ok" ? "bg-status-ok" : tone === "unk" ? "bg-status-unknown" : bad ? "bg-status-bad" : "bg-status-info")} style={{ width: `${Math.min(100, (value / end) * 100)}%` }} />
      <div className="absolute -inset-y-0.5 w-0.5 bg-foreground/70" style={{ left: `${Math.min(100, (limit / end) * 100)}%` }} />
    </div>
  );
}

function Gaps({ rows }: { rows: Row[] }) {
  return (
    <Section flush title="Visibility gaps" description="Data still arrives, but too little, too late, mis-timed or unparsed, or a forwarder lost.">
      {rows.length === 0 ? (
        <div className="px-5">
          <EmptyNote title="No volume, data-quality or forwarder checks approved yet">
            Discovery proposes them (volume once an index has 3 days of history). Approve them here or on the customer's Setup tab.
          </EmptyNote>
        </div>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="pl-5">Check</TableHead>
              <TableHead>Condition</TableHead>
              <TableHead className="w-80">Measured</TableHead>
              <TableHead className="pr-5" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => {
              const st = state(r);
              const rd = readResult({ ...r, condition: st });
              const s = shown(r);
              return (
                <TableRow key={r.id}>
                  <TableCell className="pl-5"><span className="font-mono text-xs">{r.subject}</span><div className="text-xs text-muted-foreground">{KIND[r.kind]} · {r.customer_name}</div></TableCell>
                  <TableCell><StatusBadge condition={s.condition} label={s.label} /></TableCell>
                  <TableCell className="whitespace-normal">
                    <div className="text-sm font-medium text-foreground">{r.condition ? rd.verdict : "Not checked yet"}</div>
                    {rd.limit && <LimitBar {...rd.limit} tone={st === "healthy" ? "ok" : st === "unknown" ? "unk" : "bad"} />}
                    <div className="mt-1 text-xs text-muted-foreground">{[rd.limit?.label, r.evaluated_at && `checked ${agoText(r.evaluated_at)}`].filter(Boolean).join(" · ")}</div>
                  </TableCell>
                  <TableCell className="pr-5">
                    {st !== "healthy" && <Link to={r.issue_id ? `/issues/${r.issue_id}` : "/issues"} className="text-sm whitespace-nowrap text-primary hover:underline">Why? →</Link>}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
    </Section>
  );
}
