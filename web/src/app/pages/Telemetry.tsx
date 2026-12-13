import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ChevronDown, Download, FileSpreadsheet, ImageDown, Printer } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { CustomerName } from "../customer-name";
import { api } from "../../api";
import { TERMS } from "../../meaning";
import { usePortfolio } from "../../portfolio";
import { useScope } from "../../scope";
import { useLoad } from "../../ui";
import { sourceOf, sourcePath } from "../../console/SourceTable";
import { useCustomer } from "../../pages/Topology";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Pager, SortHead, useTable } from "../table";
import { cn } from "@/lib/utils";
import { BandBars, Legend, LineChart } from "../charts";
import { EmptyNote, ErrorBlock, LoadingBlock, MoreLink, PageHeader, Section, StatStrip, V3Page, FilterChips, ViewTabs } from "../page";
import { agoText, StatusBadge, StatusIcon, type Tone } from "../status";
import { Explain } from "../explain";
import { downloadCanvas, downloadCsv } from "../export";
import { openReport } from "../report/generate";
import { capAll, useBlock, useReportFacts } from "../report/source";
import { drawMatrix, MatrixLegend, StateMatrix, type MatrixState } from "../matrix";

// Telemetry workspace (V3): one frame (header + tabs) for every telemetry view. Here: the fleet overview, Matrix, History,
// Volume & quality, Blind spots. Sources is TelemetrySources.tsx, Delivery check is Delivery.tsx. Owner APIs: /api/telemetry/matrix, /telemetry/history, /console/volume-quality,
// /console/blindspots. Read only.

export function TelemetryFrame({
  title,
  tone,
  sub,
  actions,
  children,
}: {
  title: ReactNode;
  tone?: Tone;
  sub: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <V3Page>
      <PageHeader eyebrow="Customers & Services · Telemetry" title={title} tone={tone} sub={sub} actions={actions} />
      <ViewTabs />
      {children}
    </V3Page>
  );
}

// One customer at a time (matrix, history). The header's customer filter picks it; this is the fallback.
function CustomerPick({ id, onChange }: { id: string | null; onChange: (id: string) => void }) {
  const { rows } = usePortfolio();
  if (!rows?.length) return null;
  return (
    <select
      aria-label="Customer"
      className="h-8 rounded-md border bg-transparent px-2 text-sm"
      value={id ?? ""}
      onChange={(e) => e.target.value && onChange(e.target.value)}
    >
      {!id && <option value="">Choose a customer…</option>}
      {rows.map((r) => (
        <option key={r.id} value={r.id}>
          {r.name}
        </option>
      ))}
    </select>
  );
}
function NeedCustomer({ onPick }: { onPick: (id: string) => void }) {
  const { rows } = usePortfolio();
  return rows?.length === 0 ? (
    <EmptyNote title="No customers yet" action={<Button asChild size="sm"><Link to="/connections">Register a customer</Link></Button>}>
      Register a customer and connect its Splunk.
    </EmptyNote>
  ) : (
    <EmptyNote title="Choose a customer" action={<CustomerPick id={null} onChange={onPick} />}>
      This view shows one customer at a time.
    </EmptyNote>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Matrix: hosts × log types

interface Cell {
  index: string;
  host: string;
  type: string;
  state: "reporting" | "lost" | "cannot_evaluate" | "no_check" | "waiting_approval" | "host_check" | "learning" | "seen";
  pattern: string | null;
  provisional?: boolean;
  role: string | null;
  actual: string | null;
  itemId: string | null;
}
export interface ProfileFact { value: string; basis: "reported" | "inferred"; evidence: string }
export interface HostProfile { os: ProfileFact | null; version: ProfileFact | null; ip: ProfileFact | null; type: ProfileFact | null; roles: ProfileFact[]; indexes: string[]; types: string[]; firstSeen: string | null; lastSeen: string | null }
interface Matrix {
  totalHosts: number;
  totalTypes: number;
  hosts: string[];
  types: string[];
  cells: Cell[];
  // Older servers don't send these: each is optional.
  profiles?: Record<string, HostProfile>;
  hostStates?: Array<{ host: string; state: "reporting" | "missing" | "unknown" | "not_watched" }>;
  hostSummary?: { known: number; reporting: number; missing: number; unknown: number; notWatched: number };
  monitoring?: { approved: number; proposed: number; learning: number; hostCheck: number; provisional: number };
}
const CELL: Record<string, MatrixState> = {
  lost: { word: "Not reporting", means: "Expected and approved, and it stopped.", cls: "bg-status-bad text-white", mark: "✕" },
  lost_health: { word: "Health log stopped", means: "An approved health log (the device is alive) stopped.", cls: "bg-status-warn text-white", mark: "✕" },
  cannot_evaluate: { word: "Can't evaluate", means: "Expected, but OpsX has no fresh evidence right now: unknown, not fine.", cls: "bg-status-unknown/60 text-foreground", mark: "?" },
  reporting: { word: "Reporting", means: "Expected, approved and arriving.", cls: "bg-status-ok/75 text-white", mark: "✓" },
  no_check: { word: "Approved, no result yet", means: "Expected, but no check has run yet.", cls: "border-[1.5px] border-status-ok/70 bg-transparent", mark: "" },
  waiting_approval: { word: "Waiting for approval", means: "Discovery proposed it. Not checked until approved.", cls: "border-[1.5px] border-dashed border-status-info bg-transparent", mark: "" },
  host_check: { word: "Watched by the host check", means: "The host's only log type: its host check already says if it stops.", cls: "border-[1.5px] border-muted-foreground/50 bg-transparent text-muted-foreground", mark: "H" },
  learning: { word: "Still learning", means: "Fewer than 2 days seen: no rhythm to judge it by yet. Not checked.", cls: "bg-muted text-muted-foreground", mark: "…" },
  seen: { word: "Seen, not expected", means: "This host sends it, but nobody decided it is expected (event-driven log types stay here: silence proves nothing).", cls: "bg-muted", mark: "" },
};
const CELL_ORDER = ["lost", "lost_health", "cannot_evaluate", "reporting", "no_check", "waiting_approval", "host_check", "learning", "seen"];
const CELL_COLOR: Record<string, string> = { lost: "#dc2626", lost_health: "#d97706", cannot_evaluate: "#9ca3af", reporting: "#16a34a", no_check: "#bbf7d0", waiting_approval: "#bfdbfe", host_check: "#e5e7eb", learning: "#f3f4f6", seen: "#f3f4f6" };
const stateOf = (c: Cell) => (c.state === "lost" && c.role === "health" ? "lost_health" : c.state);
// "Windows (inferred)": the basis is always visible, so a guess never reads as a fact.
export const factText = (f: ProfileFact | null | undefined) => (f ? `${f.value}${f.basis === "inferred" ? " (inferred)" : ""}` : "Unknown");
const PROBLEM = new Set(["lost", "cannot_evaluate"]);
// Sent by the host, but nothing judges it yet (the host check covers a host's only log type, so that one is checked).
const UNCHECKED = new Set(["no_check", "waiting_approval", "seen", "learning"]);
const SEL = "h-8 rounded-md border bg-transparent px-2 text-sm";

export function MatrixPage() {
  const [id, set] = useCustomer();
  const { rows: portfolio } = usePortfolio();
  const { data, error } = useLoad(() => (id ? api.get<Matrix>(`/telemetry/matrix?customerId=${id}`) : Promise.resolve(null)), [id]);
  const [sel, setSel] = useState<{ row: string | null; col: string | null }>({ row: null, col: null });
  const [role, setRole] = useState("");
  const [index, setIndex] = useState("");
  const [focus, setFocus] = useState("");
  const [term, setTerm] = useState("");
  const [group, setGroup] = useState<"" | "os" | "state">("");
  const [order, setOrder] = useState<"attention" | "name" | "types">("attention");
  const cells = useMemo(() => (data?.cells ?? []).filter((c) => (!role || c.role === role) && (!index || c.index === index)), [data, role, index]);
  const byKey = useMemo(() => {
    const m = new Map<string, Cell>();
    for (const c of cells) {
      const k = `${c.host}|${c.type}`;
      const cur = m.get(k);
      // One square per host and log type: the worst of its indexes.
      if (!cur || (c.state === "lost" && cur.state !== "lost") || (c.state === "cannot_evaluate" && !PROBLEM.has(cur.state))) m.set(k, c);
    }
    return m;
  }, [cells]);
  const byHost = useMemo(() => {
    const m = new Map<string, Cell[]>();
    for (const c of byKey.values()) m.set(c.host, [...(m.get(c.host) ?? []), c]);
    return m;
  }, [byKey]);
  const q = term.trim().toLowerCase();
  const hostState = (h: string) => {
    const mine = byHost.get(h) ?? [];
    return mine.some((c) => c.state === "lost") ? "Not reporting a log type" : mine.some((c) => c.state === "cannot_evaluate") ? "Can't evaluate" : mine.some((c) => UNCHECKED.has(c.state)) ? "Has unchecked log types" : "Reporting";
  };
  const hosts = (data?.hosts ?? [])
    .filter((h) => {
      const mine = byHost.get(h) ?? [];
      if (!mine.length) return false;
      if (q && !h.toLowerCase().includes(q) && !mine.some((c) => c.type.toLowerCase().includes(q))) return false;
      if (focus === "lost") return mine.some((c) => c.state === "lost");
      if (focus === "unknown") return mine.some((c) => c.state === "cannot_evaluate");
      if (focus === "unchecked") return mine.some((c) => UNCHECKED.has(c.state));
      if (focus === "ok") return mine.every((c) => !PROBLEM.has(c.state));
      return true;
    })
    .map((h, i) => ({ h, i }))
    .sort((a, b) => (order === "name" ? a.h.localeCompare(b.h) : order === "types" ? (byHost.get(b.h)?.length ?? 0) - (byHost.get(a.h)?.length ?? 0) || a.i - b.i : a.i - b.i))
    .map((x) => x.h);
  const groupOf = (h: string) => (group === "os" ? factText(data?.profiles?.[h]?.os) : group === "state" ? hostState(h) : undefined);
  if (group) hosts.sort((a, b) => (groupOf(a) ?? "").localeCompare(groupOf(b) ?? "") || 0);
  const shownHosts = new Set(hosts);
  const types = (data?.types ?? []).filter((t) => (!q || hosts.length ? true : t.toLowerCase().includes(q)) && hosts.some((h) => byKey.has(`${h}|${t}`)));
  const indexes = [...new Set((data?.cells ?? []).map((c) => c.index))].sort();
  const all = [...byKey.values()];
  const lostHosts = new Set(all.filter((c) => c.state === "lost").map((c) => c.host));
  const unknownHosts = new Set(all.filter((c) => c.state === "cannot_evaluate").map((c) => c.host));
  const unchecked = new Set(all.filter((c) => UNCHECKED.has(c.state)).map((c) => c.host));
  const okHosts = [...byHost.keys()].filter((h) => !(byHost.get(h) ?? []).some((c) => PROBLEM.has(c.state)));
  const mon = data?.monitoring;
  // No approved log type: "nothing lost" would claim something OpsX never checked.
  const notSetUp = !!data && (mon ? mon.approved === 0 : !(data.cells ?? []).some((c) => c.itemId && c.state !== "waiting_approval"));
  const missingHosts = (data?.hostStates ?? []).filter((h) => h.state === "missing");
  const customer = portfolio?.find((r) => r.id === id)?.name ?? "this customer";
  const filters = [focus && `Hosts: ${({ lost: "not reporting a log type", unknown: "can't evaluate", unchecked: "unchecked log types", ok: "no problem" } as Record<string, string>)[focus]}`, index && `Index: ${index}`, role && `Role: ${role}`, q && `Search: "${term.trim()}"`].filter(Boolean).join(" · ");
  const meta = { title: "Host and log type matrix", scope: customer, filters, legend: CELL_ORDER.map((k) => `${CELL[k]!.word}: ${CELL[k]!.means}`).concat("Blank (·): the host doesn't send that log type, which isn't a failure.") };
  const csv = () =>
    downloadCsv(
      meta,
      ["Host", "Operating system", "Index", "Log type", "State", "Meaning", "Latest result", "Pattern", "Role"],
      hosts.flatMap((h) =>
        types.flatMap((t) => {
          const c = byKey.get(`${h}|${t}`);
          return c ? [[h, factText(data?.profiles?.[h]?.os), c.index, t, CELL[stateOf(c)]!.word, CELL[stateOf(c)]!.means, c.actual ?? "", c.pattern ?? "", c.role ?? ""]] : [];
        }),
      ),
    );
  const png = () =>
    downloadCanvas(
      drawMatrix({
        title: `Host and log type matrix · ${customer}`,
        meta: `Filters: ${filters || "none"} · ${hosts.length} hosts × ${types.length} log types · exported ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC`,
        rows: hosts.map((h) => ({ key: h, label: h })),
        cols: types.map((t) => ({ key: t, label: t })),
        cellAt: (h, t) => {
          const c = byKey.get(`${h}|${t}`);
          return c ? stateOf(c) : null;
        },
        colors: CELL_COLOR,
        words: Object.fromEntries(CELL_ORDER.map((k) => [k, CELL[k]!.word])),
      }),
      meta,
    );
  const title = !data
    ? "Host and log type matrix"
    : notSetUp
      ? "Log-type monitoring isn't set up for this customer"
      : lostHosts.size
        ? `${lostHosts.size} host${lostHosts.size > 1 ? "s" : ""} lost an expected log type`
        : unknownHosts.size
          ? `${unknownHosts.size} host${unknownHosts.size > 1 ? "s" : ""} can't be evaluated right now`
          : `No host lost an expected log type (${mon?.approved ?? ""} watched)`;
  useReportFacts(data ? { title: "Host and log type matrix", kind: "Telemetry", filters: filters ? [filters] : [], summary: { text: title, s: lostHosts.size ? "bad" : notSetUp || unknownHosts.size ? "unk" : "ok", sub: `${hosts.length} hosts by ${types.length} log types` } } : null);
  // No fresh evidence is Unknown, never "nothing lost" in green (core rule).
  return (
    <TelemetryFrame
      title={title}
      tone={data ? (lostHosts.size ? "bad" : notSetUp || unknownHosts.size ? "unk" : "ok") : undefined}
      sub={
        notSetUp
          ? `No log type is approved yet, so OpsX can't say whether any host lost one. ${mon ? `${mon.proposed} proposed, waiting for approval · ${mon.learning} still learning · ${mon.hostCheck} watched by their host check.` : ""}`
          : "Rows are hosts, columns are log types. Select a square for its evidence, a column for that log type across hosts, a host for everything it sends."
      }
    >
      <ErrorBlock error={error} what="the matrix" />
      {!id && <NeedCustomer onPick={set} />}
      {id && !data && !error && <LoadingBlock rows={8} />}
      {data && notSetUp && mon && mon.proposed > 0 && (
        <EmptyNote title={`${mon.proposed} log type${mon.proposed > 1 ? "s" : ""} proposed`} action={<Button asChild size="sm"><Link to={`/customers/${id}/telemetry?mode=baselines`}>Review and approve</Link></Button>}>
          Discovery learned their rhythm{mon.provisional ? ` (${mon.provisional} from fewer than 7 days, marked provisional)` : ""}. Approve them, one by one or all at once, to start checking.
        </EmptyNote>
      )}
      {data?.hostSummary && (
        <StatStrip
          className="lg:grid-cols-5"
          items={[
            { label: "Hosts known", value: data.hostSummary.known, note: `${data.totalHosts} with log types in 14 days` },
            { label: "Reporting", value: data.hostSummary.reporting, tone: data.hostSummary.reporting ? "ok" : undefined, note: "host check healthy" },
            { label: "Hosts missing", value: data.hostSummary.missing, tone: data.hostSummary.missing ? "bad" : undefined, note: "host check says they stopped" },
            { label: "Lost a log type", value: lostHosts.size, tone: lostHosts.size ? "bad" : undefined, note: `${all.filter((c) => c.state === "lost").length} log types not reporting` },
            { label: "Can't evaluate", value: data.hostSummary.unknown + unknownHosts.size, tone: data.hostSummary.unknown + unknownHosts.size ? "unk" : undefined, note: "no fresh evidence: unknown, not fine" },
          ]}
        />
      )}
      {data && data.cells.length === 0 && <EmptyNote title="No log types learned yet">They appear after discovery has run on this customer's Splunk.</EmptyNote>}
      {data && data.cells.length > 0 && (
        <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_320px]">
          <div className="flex min-w-0 flex-col gap-3">
            <FilterChips
              label="Show hosts"
              value={focus}
              onChange={setFocus}
              options={[
                { key: "", label: "All hosts", count: byHost.size },
                { key: "lost", label: "Not reporting a log type", count: lostHosts.size, tone: lostHosts.size ? "bad" : undefined },
                { key: "unknown", label: "Can't evaluate", count: unknownHosts.size, tone: unknownHosts.size ? "unk" : undefined },
                { key: "unchecked", label: "Unchecked log types", count: unchecked.size, tone: unchecked.size ? "info" : undefined },
                { key: "ok", label: "No problem", count: okHosts.length },
              ]}
            />
            <StateMatrix
              label={`Hosts by log type for ${customer}`}
              rowHead={`${hosts.length} host${hosts.length === 1 ? "" : "s"} · ${types.length} log type${types.length === 1 ? "" : "s"}`}
              rows={hosts.map((h) => {
                const mine = byHost.get(h) ?? [];
                const expected = mine.filter((x) => ["reporting", "lost", "cannot_evaluate", "no_check"].includes(x.state)).length;
                const ok = mine.filter((x) => x.state === "reporting").length;
                const lost = mine.filter((x) => x.state === "lost").length;
                return {
                  key: h,
                  label: h,
                  problem: lost > 0,
                  group: groupOf(h),
                  sub: (
                    <>
                      {factText(data.profiles?.[h]?.os)} · {expected ? `${ok}/${expected} reporting` : "none expected"}
                      {lost > 0 && <span className="text-status-bad"> · {lost} missing</span>}
                    </>
                  ),
                };
              })}
              cols={types.map((t) => ({ key: t, label: t }))}
              cellAt={(h, t) => {
                const c = byKey.get(`${h}|${t}`);
                return c ? stateOf(c) : null;
              }}
              states={CELL}
              notApplicable="not sent by this host"
              sel={sel}
              onCell={(row, col) => setSel({ row, col })}
              onCol={(col) => setSel({ row: null, col })}
              onRow={(row) => setSel({ row, col: null })}
              toolbar={
                <>
                  <Input type="search" aria-label="Search hosts or log types" placeholder="Search hosts or log types" className="h-8 w-60" value={term} onChange={(e) => setTerm(e.target.value)} />
                  {indexes.length > 1 && (
                    <select aria-label="Index" className={SEL} value={index} onChange={(e) => setIndex(e.target.value)}>
                      <option value="">Index: all</option>
                      {indexes.map((i) => (
                        <option key={i}>{i}</option>
                      ))}
                    </select>
                  )}
                  <select aria-label="Log role" className={SEL} value={role} onChange={(e) => setRole(e.target.value)}>
                    <option value="">Role: all</option>
                    <option value="security">Security logs</option>
                    <option value="health">Health logs</option>
                  </select>
                  <select aria-label="Group hosts" className={SEL} value={group} onChange={(e) => setGroup(e.target.value as typeof group)}>
                    <option value="">No grouping</option>
                    <option value="os">Group by operating system</option>
                    <option value="state">Group by state</option>
                  </select>
                  <select aria-label="Sort hosts" className={SEL} value={order} onChange={(e) => setOrder(e.target.value as typeof order)}>
                    <option value="attention">Needing attention first</option>
                    <option value="name">Name A–Z</option>
                    <option value="types">Most log types</option>
                  </select>
                  <ExportMenu onCsv={csv} onPng={png} onPrint={() => openReport({ own: { title: meta.title, filters: meta.filters ? [meta.filters] : [] } })} />
                </>
              }
            />
            {(data.totalHosts > data.hosts.length || data.totalTypes > data.types.length) && (
              <p className="text-xs text-muted-foreground">
                {data.totalHosts > data.hosts.length ? `The ${data.hosts.length} hosts needing attention first, of ${data.totalHosts}. ` : ""}
                {data.totalTypes > data.types.length ? `${data.types.length} of ${data.totalTypes} log types (the ones needing attention first); each host's page lists all.` : ""}
              </p>
            )}
            <MatrixLegend states={CELL} order={CELL_ORDER} notApplicable="Not sent by this host (not a failure)" />
          </div>
          <div className="flex flex-col gap-4 xl:sticky xl:top-4">
            <Inspector sel={sel} cell={sel.row && sel.col ? (byKey.get(`${sel.row}|${sel.col}`) ?? null) : null} cells={all.filter((c) => shownHosts.has(c.host))} id={id!} profiles={data.profiles} onPick={(row, col) => setSel({ row, col })} />
            <MissingHosts hosts={missingHosts.map((h) => h.host)} id={id!} />
          </div>
        </div>
      )}
    </TelemetryFrame>
  );
}

/** CSV, PNG and print in one small menu. Only the formats a view supports are offered. */
export function ExportMenu({ onCsv, onPng, onPrint }: { onCsv?: () => void; onPng?: () => void; onPrint?: () => void }) {
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button size="sm" variant="outline" className="no-print"><Download /> Export</Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="v3 w-52">
        {onCsv && <DropdownMenuItem onSelect={onCsv}><FileSpreadsheet /> CSV (filters kept)</DropdownMenuItem>}
        {onPng && <DropdownMenuItem onSelect={onPng}><ImageDown /> PNG image</DropdownMenuItem>}
        {onPrint && <DropdownMenuItem onSelect={onPrint}><Printer /> PDF report</DropdownMenuItem>}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function MissingHosts({ hosts, id }: { hosts: string[]; id: string }) {
  const [all, setAll] = useState(false);
  if (!hosts.length) return null;
  const shown = all ? hosts : hosts.slice(0, capAll(8));
  return (
    <Section
      title={`${hosts.length} host${hosts.length > 1 ? "s" : ""} missing`}
      description="Their host check says they stopped sending. Hosts silent for over 14 days have no row in the matrix."
      className="border-status-bad/30"
    >
      <ul className="space-y-1 text-sm">
        {shown.map((h) => (
          <li key={h} className="flex min-w-0 items-center gap-2">
            <StatusIcon tone="bad" />
            <Link to={sourcePath(id, "host", h)} className="truncate text-foreground hover:underline" title={h}>{h}</Link>
          </li>
        ))}
      </ul>
      {hosts.length > 8 && <Button size="sm" variant="ghost" className="mt-2 -ml-2" onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${hosts.length}`}</Button>}
    </Section>
  );
}

function Inspector({ sel, cell, cells, id, profiles, onPick }: { sel: { row: string | null; col: string | null }; cell: Cell | null; cells: Cell[]; id: string; profiles?: Record<string, HostProfile>; onPick: (row: string | null, col: string | null) => void }) {
  const dl = (rows: Array<[string, ReactNode]>) => (
    <dl className="grid grid-cols-[104px_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-sm">
      {rows.map(([k, v]) => [<dt key={`${k}t`} className="text-muted-foreground">{k}</dt>, <dd key={`${k}d`} className="min-w-0 break-words">{v}</dd>])}
    </dl>
  );
  if (cell) {
    const st = CELL[stateOf(cell)]!;
    const profile = profiles?.[cell.host];
    return (
      <Section title="Selected square" description={`${cell.host} · ${cell.type}`} className={cell.state === "lost" ? "border-status-bad/40" : undefined} action={<MoreLink to={`${sourcePath(id, "host", cell.host)}?tab=logtypes`}>Host</MoreLink>}>
        <p className="mb-3 flex items-start gap-2 text-sm">
          <span aria-hidden className={cn("mt-0.5 grid size-4 shrink-0 place-items-center rounded-[4px] text-[9px] font-semibold", st.cls)}>{st.mark}</span>
          <span><span className="font-medium text-foreground">{st.word}.</span> <span className="text-muted-foreground">{st.means}</span></span>
        </p>
        {dl([
          ["Latest result", cell.actual ?? "—"],
          ["Index", <span className="font-mono text-xs">{cell.index}</span>],
          ["Host OS", <span title={profile?.os ? `${profile.os.basis === "inferred" ? "Inferred from" : "Reported by"} ${profile.os.evidence}` : "No evidence of the operating system"}>{factText(profile?.os)}</span>],
          ["Role", cell.role === "health" ? "Health log (device alive)" : cell.role === "security" ? "Security log" : "not set"],
          ["Pattern", `${(cell.pattern ?? "not learned yet").replace("_", " ")}${cell.provisional ? " · provisional (under 7 days)" : ""}`],
        ])}
        {cell.pattern === "event_driven" && <p className="mt-2 text-xs text-muted-foreground">{TERMS.eventDriven}</p>}
      </Section>
    );
  }
  if (sel.row) {
    const mine = cells.filter((c) => c.host === sel.row).sort((a, b) => Number(PROBLEM.has(b.state)) - Number(PROBLEM.has(a.state)) || a.type.localeCompare(b.type));
    const p = profiles?.[sel.row];
    return (
      <Section title={sel.row} description="Everything this host sends" action={<MoreLink to={sourcePath(id, "host", sel.row)}>Host</MoreLink>}>
        {dl([
          ["OS", factText(p?.os)],
          ["Version", factText(p?.version)],
          ["IP", factText(p?.ip)],
          ["Last seen", p?.lastSeen ? agoText(p.lastSeen) : "—"],
        ])}
        <ul className="mt-3 max-h-72 space-y-1 overflow-auto text-sm">
          {mine.map((c) => {
            const st = CELL[stateOf(c)]!;
            return (
              <li key={c.type}>
                <button type="button" onClick={() => onPick(c.host, c.type)} className="flex w-full min-w-0 items-center gap-2 rounded px-1 py-0.5 text-left hover:bg-accent">
                  <span aria-hidden className={cn("grid size-3.5 shrink-0 place-items-center rounded-[3px] text-[8px] font-semibold", st.cls)}>{st.mark}</span>
                  <span className="truncate" title={c.type}>{c.type}</span>
                  <span className="ml-auto shrink-0 text-xs text-muted-foreground">{st.word}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </Section>
    );
  }
  if (sel.col) {
    const column = cells.filter((c) => c.type === sel.col);
    return (
      <Section title={sel.col} description="This log type across hosts">
        <div className="grid grid-cols-3 gap-2 text-center">
          {(["reporting", "lost", "cannot_evaluate"] as const).map((k) => {
            const n = column.filter((c) => c.state === k).length;
            return (
              <div key={k} className="rounded-lg border bg-card px-2 py-2">
                <div className={cn("font-heading text-xl tabular-nums", k === "lost" && n ? "text-status-bad" : "text-foreground")}>{n}</div>
                <div className="text-[11px] text-muted-foreground">{CELL[k]!.word}</div>
              </div>
            );
          })}
        </div>
        <ul className="mt-3 max-h-72 space-y-1 overflow-auto text-sm">
          {column
            .sort((a, b) => Number(PROBLEM.has(b.state)) - Number(PROBLEM.has(a.state)) || a.host.localeCompare(b.host))
            .map((c) => (
              <li key={c.host}>
                <button type="button" onClick={() => onPick(c.host, c.type)} className="flex w-full min-w-0 items-center gap-2 rounded px-1 py-0.5 text-left hover:bg-accent">
                  <span className="truncate" title={c.host}>{c.host}</span>
                  <span className="ml-auto shrink-0 text-xs text-muted-foreground">{CELL[stateOf(c)]!.word}</span>
                </button>
              </li>
            ))}
        </ul>
      </Section>
    );
  }
  const worst = cells.filter((c) => c.state === "lost").slice(0, 5);
  return (
    <Section screenOnly title="Inspector" description="Select a square, a log type or a host">
      {worst.length ? (
        <>
          <p className="mb-2 text-sm text-muted-foreground">Start here: log types that stopped.</p>
          <ul className="space-y-1 text-sm">
            {worst.map((c) => (
              <li key={`${c.host}|${c.type}`}>
                <button type="button" onClick={() => onPick(c.host, c.type)} className="flex w-full min-w-0 items-center gap-2 rounded px-1 py-0.5 text-left hover:bg-accent">
                  <StatusIcon tone="bad" />
                  <span className="truncate" title={`${c.host} · ${c.type}`}>{c.host} · {c.type}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="text-sm text-muted-foreground">No expected log type has stopped. Select a square for its evidence.</p>
      )}
    </Section>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// History: interruptions over time

interface Episode {
  id: string;
  subject: string;
  kind: string;
  state: "failed" | "unknown";
  worst: string;
  from: string;
  to: string | null;
  minutes: number;
}
interface History {
  hours: number;
  minutes: number;
  buckets: string[];
  total: number;
  rows: Array<{ id: string; kind: string; subject: string; pattern: string | null; cells: Record<string, string>; bad: number }>;
  episodes: Episode[];
}
const nameOf = (kind: string, subject: string) => {
  const v = subject.slice(subject.indexOf("/") + 1);
  return kind === "telemetry_logtype" ? v.replace("|", " · ") : v;
};
const clock = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const hm = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
const sameDay = (a: string, b: string) => new Date(a).toDateString() === new Date(b).toDateString();
const dur = (m: number) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`);
function story(e: Episode) {
  const what = nameOf(e.kind, e.subject);
  const end = e.to ? (sameDay(e.from, e.to) ? hm(e.to) : clock(e.to)) : null;
  if (e.state === "unknown")
    return end
      ? `OpsX couldn't evaluate ${what} from ${clock(e.from)} to ${end} (${dur(e.minutes)}). Whether logs arrived then is not known.`
      : `OpsX can't evaluate ${what} since ${clock(e.from)} (${dur(e.minutes)} so far). Whether logs arrive is not known.`;
  if (e.worst !== "broken")
    return end
      ? `${what} arrived later than its usual rhythm from ${clock(e.from)} to ${end} (${dur(e.minutes)}).`
      : `${what} has arrived later than its usual rhythm since ${clock(e.from)} (${dur(e.minutes)} so far).`;
  return end
    ? `OpsX saw no ${what} logs reach Splunk from ${clock(e.from)} until ${end}. The gap lasted ${dur(e.minutes)}.`
    : `OpsX has seen no ${what} logs reach Splunk since ${clock(e.from)} (${dur(e.minutes)} so far).`;
}
const coverage = (h: History) => {
  const all = h.rows.length * h.buckets.length;
  const seen = h.rows.reduce((a, r) => a + h.buckets.filter((b) => r.cells[b]).length, 0);
  return all ? Math.round((seen / all) * 100) : 0;
};
const HEAT: Record<string, string> = {
  healthy: "bg-status-ok/70",
  degraded: "bg-status-warn/80",
  broken: "bg-status-bad",
  unknown: "bg-status-unknown/50",
};
const HEAT_WORD: Record<string, string> = {
  healthy: "Reporting",
  degraded: "Late or partial",
  broken: "Not reporting",
  unknown: "Can't evaluate",
};

const HEAT_COLOR: Record<string, string> = { healthy: "#16a34a", degraded: "#d97706", broken: "#dc2626", unknown: "#9ca3af" };
const PAGE = 10;

/** Repeated interruptions of one source, kept together: the individual periods stay one click away. */
interface Story {
  id: string;
  kind: string;
  subject: string;
  name: string;
  host: string;
  type: string | null;
  list: Episode[];
  ongoing: boolean;
  minutes: number;
  worst: "broken" | "degraded" | "unknown";
  last: string;
}
const hostOf = (kind: string, subject: string) => {
  const v = subject.slice(subject.indexOf("/") + 1);
  return kind === "telemetry_logtype" ? v.slice(0, v.indexOf("|")) : v;
};
const typeOf = (kind: string, subject: string) => (kind === "telemetry_logtype" ? subject.slice(subject.indexOf("|") + 1) : null);

export function HistoryPage() {
  const [id, set] = useCustomer();
  const { hours, setHours } = useScope();
  const { rows: portfolio } = usePortfolio();
  const { data, error } = useLoad(() => (id ? api.get<History>(`/telemetry/history?customerId=${id}&hours=${hours}`) : Promise.resolve(null)), [id, hours]);
  const [term, setTerm] = useState("");
  const [status, setStatus] = useState<"" | "ongoing" | "recovered" | "unknown">("");
  const [sev, setSev] = useState<"" | "broken" | "degraded">("");
  const [what, setWhat] = useState<"" | "host" | "logtype">("");
  const [limit, setLimit] = useState(PAGE);
  const [open, setOpen] = useState<string | null>(null);
  const [allRows, setAllRows] = useState(false);
  const span = hours === 168 ? "7 days" : `${hours} hours`;
  const customer = portfolio?.find((r) => r.id === id)?.name ?? "this customer";
  const q = term.trim().toLowerCase();
  const stories = useMemo(() => {
    const m = new Map<string, Story>();
    for (const e of data?.episodes ?? []) {
      const s =
        m.get(e.id) ??
        ({ id: e.id, kind: e.kind, subject: e.subject, name: nameOf(e.kind, e.subject), host: hostOf(e.kind, e.subject), type: typeOf(e.kind, e.subject), list: [], ongoing: false, minutes: 0, worst: "unknown", last: e.from } as Story);
      s.list.push(e);
      s.ongoing ||= !e.to;
      s.minutes += e.minutes;
      if (e.state === "failed") s.worst = e.worst === "broken" || s.worst === "broken" ? "broken" : "degraded";
      if (e.from > s.last) s.last = e.from;
      m.set(e.id, s);
    }
    // Most relevant first: still ongoing, then worst, then the most time lost.
    const rank = (s: Story) => (s.ongoing ? 4 : 0) + (s.worst === "broken" ? 2 : s.worst === "degraded" ? 1 : 0);
    return [...m.values()].sort((a, b) => rank(b) - rank(a) || b.minutes - a.minutes || b.last.localeCompare(a.last));
  }, [data]);
  const shownStories = stories.filter((s) => {
    if (q && !s.name.toLowerCase().includes(q)) return false;
    if (what && (what === "host") !== (s.kind === "telemetry_host")) return false;
    if (sev && s.worst !== sev) return false;
    if (status === "ongoing" && !s.ongoing) return false;
    if (status === "recovered" && (s.ongoing || s.worst === "unknown")) return false;
    if (status === "unknown" && s.worst !== "unknown") return false;
    return true;
  });
  const failed = data?.episodes.filter((e) => e.state === "failed") ?? [];
  const unknown = data?.episodes.filter((e) => e.state === "unknown") ?? [];
  const lanes = useBlock(() => ({
    k: "lanes",
    label: `Worst result per ${data && data.minutes >= 60 ? `${data.minutes / 60 === 1 ? "hour" : `${data.minutes / 60} hours`}` : `${data?.minutes ?? 0} minutes`}`,
    times: data?.buckets ?? [],
    rows: rows.map((r) => ({ label: nameOf(r.kind, r.subject), cells: (data?.buckets ?? []).map((b) => ({ healthy: "ok", degraded: "warn", broken: "bad", unknown: "unk" } as Record<string, Tone>)[r.cells[b] ?? ""] ?? null) })),
    legend: [{ name: HEAT_WORD.healthy ?? "Reporting", s: "ok" }, { name: HEAT_WORD.degraded ?? "Late", s: "warn" }, { name: HEAT_WORD.broken ?? "Not reporting", s: "bad" }, { name: HEAT_WORD.unknown ?? "Couldn't evaluate", s: "unk" }],
    na: "No check result",
  }));
  const longest = failed.length ? failed.reduce((x, e) => (e.minutes > x.minutes ? e : x)) : null;
  const ticks = data && data.buckets.length ? [0, 0.25, 0.5, 0.75, 1].map((f) => data.buckets[Math.min(data.buckets.length - 1, Math.round(f * (data.buckets.length - 1)))]!) : [];
  // The timeline follows the list: the sources in view (and every source only on request).
  const inView = new Set(shownStories.slice(0, capAll(limit)).map((s) => s.id));
  const rows = (data?.rows ?? []).filter((r) => (allRows ? !q || nameOf(r.kind, r.subject).toLowerCase().includes(q) : inView.has(r.id)));
  const filters = [q && `Search: "${term.trim()}"`, what && `Kind: ${what === "host" ? "hosts" : "log types"}`, sev && `Severity: ${sev}`, status && `Status: ${status}`].filter(Boolean).join(" · ");
  const meta = { title: `Reporting history, last ${span}`, scope: customer, filters, legend: ["Interruption: no logs reached Splunk (Broken) or they arrived late (Degraded).", "Can't evaluate: no usable evidence; whether logs arrived is not known."] };
  const csv = () =>
    downloadCsv(
      meta,
      ["Source", "Host", "Log type", "State", "Worst", "From (UTC)", "To (UTC)", "Minutes", "What OpsX observed"],
      shownStories.flatMap((s) => s.list.map((e) => [s.name, s.host, s.type ?? "", e.state === "unknown" ? "Can't evaluate" : e.to ? "Recovered" : "Ongoing", e.worst, e.from, e.to ?? "", e.minutes, story(e)])),
    );
  return (
    <TelemetryFrame
      title={data ? (failed.length ? `${failed.length} reporting interruption${failed.length > 1 ? "s" : ""} in the last ${span}` : `No reporting interruption in the last ${span}`) : "Reporting history"}
      tone={data ? (failed.some((e) => !e.to) ? "bad" : failed.length ? "warn" : "ok") : undefined}
      sub="When approved hosts and log types stopped, for how long, and when OpsX couldn't tell. Repeated interruptions of one source are grouped; open one for every period."
      actions={
        <div className="flex items-center gap-2">
          <select aria-label="Time range" className={SEL} value={hours} onChange={(e) => setHours(Number(e.target.value))}>
            <option value={6}>Last 6 hours</option>
            <option value={24}>Last 24 hours</option>
            <option value={168}>Last 7 days</option>
          </select>
          {data && data.total > 0 && <ExportMenu onCsv={csv} onPrint={() => openReport({ own: { title: meta.title, filters: meta.filters ? [meta.filters] : [] } })} />}
        </div>
      }
    >
      <ErrorBlock error={error} what="the reporting history" />
      {!id && <NeedCustomer onPick={set} />}
      {id && !data && !error && <LoadingBlock rows={6} />}
      {data && data.total === 0 && (
        <EmptyNote title="No approved host or log type checks yet" action={<Button asChild size="sm" variant="outline"><Link to={`/customers/${id}/telemetry?mode=baselines`}>Review what discovery found</Link></Button>} />
      )}
      {data && data.total > 0 && (
        <div className="flex flex-col gap-5">
          <StatStrip
            className="lg:grid-cols-5"
            items={[
              { label: "Interruptions", value: failed.length, tone: failed.length ? "bad" : "ok", note: `${failed.filter((e) => !e.to).length} still ongoing` },
              { label: "Sources affected", value: new Set(failed.map((e) => e.id)).size, unit: `of ${data.total}` },
              { label: "Longest gap", value: longest ? dur(longest.minutes) : "—", note: longest ? nameOf(longest.kind, longest.subject) : "no gap seen" },
              { label: "Couldn't evaluate", value: unknown.length, tone: unknown.length ? "warn" : undefined, note: "periods without a usable result" },
              { label: "Checked", value: `${coverage(data)}%`, note: "of periods have a check result" },
            ]}
          />
          <Section
            title="Sources with interruptions"
            description={stories.length ? `${shownStories.length} of ${stories.length} source${stories.length > 1 ? "s" : ""} · ongoing and worst first` : undefined}
            flush
          >
            <div className="no-print flex flex-wrap items-center gap-2 px-5 pb-3">
              <Input type="search" aria-label="Search host or log type" placeholder="Search host or log type" className="h-8 w-56" value={term} onChange={(e) => { setTerm(e.target.value); setLimit(PAGE); }} />
              <select aria-label="Kind" className={SEL} value={what} onChange={(e) => setWhat(e.target.value as typeof what)}>
                <option value="">Hosts and log types</option>
                <option value="host">Hosts</option>
                <option value="logtype">Log types</option>
              </select>
              <select aria-label="Status" className={SEL} value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
                <option value="">Any status</option>
                <option value="ongoing">Still ongoing</option>
                <option value="recovered">Recovered</option>
                <option value="unknown">Couldn't evaluate</option>
              </select>
              <select aria-label="Severity" className={SEL} value={sev} onChange={(e) => setSev(e.target.value as typeof sev)}>
                <option value="">Any severity</option>
                <option value="broken">No logs (Broken)</option>
                <option value="degraded">Late (Degraded)</option>
              </select>
            </div>
            {data.episodes.length === 0 ? (
              <div className="px-5">
                <EmptyNote title={`Every approved source reported within its limit for the last ${span}`}>
                  {data.total} sources checked. Grey squares in the timeline are periods without a stored check result: OpsX makes no claim about them.
                </EmptyNote>
              </div>
            ) : shownStories.length === 0 ? (
              <p className="px-5 pb-2 text-sm text-muted-foreground">Nothing matches these filters.</p>
            ) : (
              <ul className="divide-y border-t">
                {shownStories.slice(0, capAll(limit)).map((s) => {
                  const src = sourceOf(s);
                  const isOpen = open === s.id;
                  const tone: Tone = s.worst === "unknown" ? "unk" : s.ongoing ? "bad" : "ok";
                  return (
                    <li key={s.id}>
                      <button type="button" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : s.id)} className="grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 px-5 py-2.5 text-left hover:bg-accent/50">
                        <StatusBadge tone={tone} label={s.worst === "unknown" ? "Unknown" : s.ongoing ? "Ongoing" : "Recovered"} />
                        <span className="min-w-0">
                          <span className="block truncate text-sm font-medium text-foreground" title={s.name}>{s.name}</span>
                          <span className="block truncate text-xs text-muted-foreground">
                            {s.list.length > 1 ? `${s.list.length} ${s.worst === "unknown" ? "periods" : "interruptions"}` : s.worst === "unknown" ? "1 period" : "1 interruption"} · {dur(s.minutes)} in total · last {clock(s.last)}
                            {s.worst === "degraded" ? " · late, not silent" : ""}
                          </span>
                        </span>
                        <ChevronDown className={cn("size-4 text-muted-foreground transition-transform duration-(--dur-1)", isOpen && "rotate-180")} aria-hidden />
                      </button>
                      {isOpen && (
                        <div className="space-y-2 bg-card/50 px-5 pt-1 pb-3">
                          <ol className="space-y-1.5 border-l pl-4">
                            {s.list.map((e) => (
                              <li key={e.from} className="relative text-sm">
                                <span aria-hidden className={cn("absolute top-1.5 -left-[21px] size-2 rounded-full", e.state === "unknown" ? "bg-status-unknown" : e.worst === "broken" ? "bg-status-bad" : "bg-status-warn")} />
                                {story(e)}
                              </li>
                            ))}
                          </ol>
                          {src && id && <MoreLink to={sourcePath(id, src.type, src.name)}>Investigate this source</MoreLink>}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            {shownStories.length > limit && (
              <div className="no-print border-t px-5 pt-2">
                <Button size="sm" variant="ghost" className="-ml-2" onClick={() => setLimit(limit + PAGE * 2)}>Show {Math.min(PAGE * 2, shownStories.length - limit)} more of {shownStories.length - limit}</Button>
              </div>
            )}
          </Section>
          <Section
            title="Timeline"
            description={`One row per source in the list above. Each square is ${data.minutes >= 60 ? `${data.minutes / 60} hour${data.minutes > 60 ? "s" : ""}` : `${data.minutes} minutes`}: the worst result in it. Select a row to open its interruptions.`}
            action={
              <label className="no-print flex items-center gap-2 text-sm text-muted-foreground">
                <input type="checkbox" checked={allRows} onChange={(e) => setAllRows(e.target.checked)} /> Every source ({data.total})
              </label>
            }
          >
            {rows.length === 0 ? (
              <p className="text-sm text-muted-foreground">No source in view had a problem. Tick "Every source" to see them all.</p>
            ) : (
              <div ref={lanes} className={cn("space-y-0.5", allRows && "max-h-[50vh] overflow-auto pr-1")}>
                {rows.map((r) => {
                  const name = nameOf(r.kind, r.subject);
                  return (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => setOpen(open === r.id ? null : r.id)}
                      className={cn("grid w-full grid-cols-[minmax(120px,220px)_minmax(0,1fr)] items-center gap-3 rounded px-1 py-0.5 text-left hover:bg-accent/50", open === r.id && "bg-primary/10")}
                    >
                      <span className="truncate text-xs text-foreground" title={r.subject}>
                        {name}
                        {r.pattern === "event_driven" && <span className="text-muted-foreground" title={TERMS.eventDriven}> · event-driven</span>}
                      </span>
                      <span
                        className="grid h-3 gap-px"
                        style={{ gridTemplateColumns: `repeat(${data.buckets.length}, minmax(0, 1fr))` }}
                        role="img"
                        aria-label={`${name}: ${data.buckets.filter((b) => r.cells[b] && r.cells[b] !== "healthy").length} periods with a problem or no evaluation`}
                      >
                        {data.buckets.map((b) => (
                          <span key={b} className={cn("rounded-[1px]", HEAT[r.cells[b] ?? ""] ?? "bg-muted")} title={`${clock(b)}: ${HEAT_WORD[r.cells[b] ?? ""] ?? "No check ran"}`} />
                        ))}
                      </span>
                    </button>
                  );
                })}
                <div className="grid grid-cols-[minmax(120px,220px)_minmax(0,1fr)] gap-3 px-1 pt-1">
                  <span />
                  <div className="flex justify-between text-[11px] text-muted-foreground tabular-nums">{ticks.map((t, i) => <span key={i} className={i % 2 ? "max-sm:hidden" : undefined}>{clock(t)}</span>)}</div>
                </div>
              </div>
            )}
            <div data-no-report className="mt-3 flex flex-wrap gap-3 text-xs text-muted-foreground">
              {Object.entries(HEAT_COLOR).map(([k]) => (
                <span key={k} className="inline-flex items-center gap-1.5"><span className={cn("h-3 w-3.5 rounded-[2px]", HEAT[k])} />{HEAT_WORD[k]}</span>
              ))}
              <span className="inline-flex items-center gap-1.5"><span className="h-3 w-3.5 rounded-[2px] bg-muted" />No check result: no claim either way</span>
            </div>
          </Section>
        </div>
      )}
    </TelemetryFrame>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Volume & quality

interface VqItem {
  id: string;
  kind: string;
  subject: string;
  customer_id: string;
  customer: string;
  condition: string | null;
  actual: string | null;
  explanation: string | null;
  expected_value: number | null;
  stale: boolean;
  history: Array<{ at: string; condition: string; detail: Record<string, number | undefined> | null; why?: string | null; backfilled?: boolean }>;
  /** Hours without a measurement, by reason. Absent from a server older than 3.2. */
  gaps?: Array<{ why: string; hours: number }>;
}
/** "4 hours without a measurement: Splunk didn't answer in 1, reason not recorded for 3" */
const gapText = (i: VqItem) => {
  const n = i.gaps?.reduce((a, g) => a + g.hours, 0) ?? 0;
  if (!n) return null;
  const why = i.gaps!.map((g) => (g.why === "Not measured" ? `reason not recorded for ${g.hours}` : `${g.why} in ${g.hours}`)).join(", ");
  return `${n} hour${n === 1 ? "" : "s"} without a measurement: ${why}.`;
};
const num = (v: unknown) => (typeof v === "number" ? v : null);
type Parsing = { timestamp?: number; breaking?: number };
const parsingOf = (d: unknown) => (d as { parsing?: Parsing } | null | undefined)?.parsing ?? null;

export function VolumeQualityPage() {
  const { scope, hours, tick } = useScope();
  const { data, error } = useLoad(() => api.get<{ items: VqItem[] }>(`/console/volume-quality?hours=${hours}${scope ? `&customerId=${scope}` : ""}`), [scope, hours, tick]);
  const volume = data?.items.filter((i) => i.kind === "telemetry_volume") ?? [];
  const quality = data?.items.filter((i) => i.kind === "telemetry_quality") ?? [];
  const span = hours === 168 ? "7 days" : `${hours} hours`;
  const worstDelay = quality
    .map((i) => ({ p: num(i.history.at(-1)?.detail?.p95Minutes ?? i.history.at(-1)?.detail?.p95), max: i.expected_value }))
    .filter((x): x is { p: number; max: number | null } => x.p !== null)
    .sort((a, b) => b.p - a.p)[0];
  const parse = quality.map((i) => parsingOf(i.history.at(-1)?.detail)).filter((p): p is Parsing => !!p);
  const parsingTotal = parse.length ? parse.reduce((a, p) => a + (p.timestamp ?? 0) + (p.breaking ?? 0), 0) : null;
  // Unusual = a verdict of Degraded or Broken. Unknown (still learning, stale) is "not measured", not unusual:
  // the old page counted it as unusual, so its headline contradicted its own card.
  const unusual = volume.filter((i) => !i.stale && (i.condition === "degraded" || i.condition === "broken")).length;
  // Nothing measured is not "within normal".
  const judged = data?.items.filter((i) => !i.stale && i.condition && i.condition !== "unknown").length ?? 0;
  // many customers mean many charts. Past four, only what needs a look is drawn (unusual or not measured);
  // the rest is one click away. Charts sit two to a row on wide screens.
  const [every, setEvery] = useState(false);
  const flagged = (i: VqItem) => i.stale || i.condition !== "healthy";
  const trim = (l: VqItem[]) => (every || l.length <= 4 ? l : l.filter(flagged));
  const hidden = volume.length + quality.length - trim(volume).length - trim(quality).length;
  return (
    <TelemetryFrame
      title={!data || !data.items.length ? "Volume and quality" : unusual ? `${unusual} source${unusual > 1 ? "s" : ""} with unusual volume` : judged ? (judged < data.items.length ? `Within normal where measured: ${judged} of ${data.items.length} checks` : "Volume and quality within normal") : "Volume and quality: not measured now"}
      tone={!data || !data.items.length ? undefined : unusual ? "warn" : judged === data.items.length ? "ok" : "unk"}
      sub={`Each source compared with its own normal for that hour, last ${span}. A drop is a reason to check, not proof of an outage.`}
    >
      <ErrorBlock error={error} what="volume and quality" />
      {!data && !error && <LoadingBlock rows={6} />}
      {data && data.items.length === 0 && (
        <EmptyNote title="No volume or quality checks yet" action={<Button asChild size="sm" variant="outline"><Link to="/connections/baselines">Baselines</Link></Button>}>
          Approve them in Baselines.
        </EmptyNote>
      )}
      {data && data.items.length > 0 && (
        <StatStrip
          items={[
            { label: "Volume checks", value: volume.length, note: `${unusual} unusual now`, tone: unusual ? "warn" : undefined },
            { label: "Worst indexing delay", value: worstDelay ? `${Math.round(worstDelay.p)} min` : "—", tone: worstDelay?.max != null && worstDelay.p > worstDelay.max ? "bad" : undefined, note: "95th percentile, latest hour" },
            { label: "Timestamp or parsing problems", value: parsingTotal ?? "—", tone: parsingTotal ? "warn" : undefined, note: "events, latest check" },
            { label: "Not measured", value: data.items.length - judged, tone: judged < data.items.length ? "unk" : undefined, note: "checks without a fresh result" },
          ]}
        />
      )}
      {(hidden > 0 || every) && (
        <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          {every ? "Every check is drawn." : `${hidden} check${hidden > 1 ? "s" : ""} within normal ${hidden > 1 ? "are" : "is"} not drawn.`}
          <Button size="sm" variant="ghost" onClick={() => setEvery(!every)}>{every ? "Show only what needs a look" : "Show every check"}</Button>
        </p>
      )}
      <div className="grid gap-4 2xl:grid-cols-2">
      {trim(volume).map((i) => {
        const pts = i.history.map((h) => ({ t: new Date(h.at).getTime(), count: num(h.detail?.count), normal: num(h.detail?.normal), why: h.why, filled: h.backfilled }));
        const normals = pts.map((p) => p.normal).filter((v): v is number => v !== null);
        const floor = (i.expected_value ?? 50) / 100;
        const low = pts.filter((p) => p.count !== null && p.normal && p.count < p.normal * floor).length;
        const high = pts.filter((p) => p.count !== null && p.normal && p.count > p.normal * 2).length;
        const measured = pts.filter((p) => p.count !== null).length;
        const st = i.stale ? "unknown" : i.condition;
        return (
          <Section
            key={i.id}
            title={`${i.subject} · events per hour`}
            description={<><CustomerName id={i.customer_id} name={i.customer} section="telemetry?mode=volume" /> · hourly check · last {span}. A flat line is an hour with zero events, a dashed outline an hour nobody measured.</>}
            action={<StatusBadge condition={st} label={!st || st === "unknown" ? "Not measured" : st === "healthy" ? "Normal volume" : "Unusual volume"} />}
            className={st === "broken" ? "border-status-bad/40" : st === "degraded" ? "border-status-warn/40" : undefined}
          >
            <p className="mb-3 text-sm">
              {measured === 0
                ? "No hour has been measured yet."
                : low
                  ? `Below ${Math.round(floor * 100)}% of its normal in ${low} of ${measured} measured hours. A drop is a reason to check the source, not proof it stopped.`
                  : high
                    ? `More than double its normal in ${high} of ${measured} measured hours. OpsX raises an alarm only on drops; a rise is shown for context.`
                    : `Within its normal range in all ${measured} measured hours.`}{" "}
              <span className="text-muted-foreground">{i.explanation ?? ""}</span>
            </p>
            <BandBars
              label={`Events per hour for ${i.subject}`}
              points={pts.map((p) => ({
                key: String(p.t),
                value: p.count,
                tone: p.count === null ? "unk" : p.normal && p.count < p.normal * floor ? "bad" : p.normal && p.count > p.normal * 2 ? "warn" : "info",
                tip: `${clock(new Date(p.t).toISOString())}: ${p.count === null ? `not measured${p.why && p.why !== "Not measured" ? `, ${p.why}` : ""}` : `${p.count.toLocaleString("en-US")} events${p.filled ? " (read later, after a gap)" : ""}`}${p.normal ? `, normal about ${Math.round(p.normal).toLocaleString("en-US")}` : ", no normal learned yet"}`,
              }))}
              band={normals.length ? { low: Math.min(...normals), high: Math.max(...normals), label: "normal for these hours" } : undefined}
              axis={pts.length ? [clock(new Date(pts[0]!.t).toISOString()), clock(new Date(pts[pts.length - 1]!.t).toISOString())] : undefined}
            />
            <div className="mt-2">
              {gapText(i) && <p className="mb-1.5 text-xs text-muted-foreground">{gapText(i)} OpsX fills in up to 8 days back once Splunk answers again.</p>}
              <Legend
                items={[
                  { tone: "info", name: "Measured, normal" },
                  { tone: "bad", name: `Below ${Math.round(floor * 100)}% of normal (alarm)` },
                  { tone: "warn", name: "Above double normal (no alarm)" },
                  { tone: "ok", name: "Normal range (median of earlier days)" },
                ]}
              />
            </div>
          </Section>
        );
      })}
      {trim(quality).map((i) => {
        const last = i.history.at(-1)?.detail ?? null;
        const parsing = parsingOf(last);
        const st = i.stale ? "unknown" : i.condition;
        return (
          <Section
            key={i.id}
            title={`${i.subject} · on time and well-formed`}
            description={<CustomerName id={i.customer_id} name={i.customer} section="telemetry?mode=volume" />}
            action={<StatusBadge condition={st} label={!st || st === "unknown" ? "Not measured" : st === "healthy" ? "On time" : "Arriving late"} />}
            className={st === "broken" ? "border-status-bad/40" : st === "degraded" ? "border-status-warn/40" : undefined}
          >
            <p className="mb-3 text-sm">{i.explanation ?? "Not measured yet."}</p>
            <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_200px]">
              <div className="space-y-1">
                <LineChart
                  label={`Indexing delay for ${i.subject}`}
                  unit="min"
                  series={[
                    { name: "Delay, 95th percentile", tone: "info", points: i.history.map((h) => ({ t: new Date(h.at).getTime(), v: num(h.detail?.p95Minutes ?? h.detail?.p95) })) },
                    { name: "Delay, median", tone: "primary", dashed: true, points: i.history.map((h) => ({ t: new Date(h.at).getTime(), v: num(h.detail?.p50Minutes) })) },
                  ]}
                  limits={i.expected_value ? [{ value: i.expected_value, label: `allowed ${i.expected_value} min`, tone: "bad" }] : []}
                />
                {gapText(i) && <p className="text-xs text-muted-foreground">{gapText(i)} Delay is measured as events arrive and can't be filled in later.</p>}
                <p className="text-xs text-muted-foreground"><Explain>{"Minutes between an event's own time and when Splunk indexed it. Late events can be missed by searches that run on event time."}</Explain></p>
              </div>
              <dl className="grid grid-cols-2 gap-2 lg:grid-cols-1">
                {[
                  ["Events sampled", num(last?.count)?.toLocaleString("en-US") ?? "—", ""],
                  ["Bad timestamps", String(num(parsing?.timestamp) ?? "—"), "Splunk couldn't read the event time"],
                  ["Broken lines", String(num(parsing?.breaking) ?? "—"), "events split or merged wrongly"],
                  ["Too old / in the future", `${num(last?.old) ?? "—"} / ${num(last?.future) ?? "—"}`, "event time far from index time"],
                ].map(([k, v, s]) => (
                  <div key={k} className="rounded-lg border px-3 py-2">
                    <dt className="text-xs text-muted-foreground">{k}</dt>
                    <dd className={cn("font-heading text-lg tabular-nums", k !== "Events sampled" && v !== "—" && v !== "0" && !v.startsWith("—") ? "text-status-warn" : "text-foreground")}>{v}</dd>
                    {s && <dd className="text-[11px] text-muted-foreground">{s}</dd>}
                  </div>
                ))}
              </dl>
            </div>
          </Section>
        );
      })}
      </div>
    </TelemetryFrame>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Blind spots: what OpsX can't verify right now

interface BlindItem {
  id: string;
  customerId: string;
  customer: string;
  kind: string;
  subject: string;
  evidence: string | null;
  evaluatedAt: string | null;
  explanation: string | null;
}
interface Blind {
  noCheck: BlindItem[];
  cannotEvaluate: BlindItem[];
  waiting: BlindItem[];
  metrics: Array<{ connectionId: string; connection: string; customerId: string | null; customer: string | null; what: string; why: string }>;
  recorded: Array<{ id: string; name: string; kind: string; customer_id: string | null; customer: string | null }>;
  workerGaps: Array<{ from: string; to: string; minutes: number }>;
  integrationFailed: Array<{ customer: string; at: string; items: number }>;
}
const FIX_EVIDENCE: Record<string, string> = {
  integration_failed: "Run the Connection Doctor for this customer's Splunk.",
  stale: "Check the OpsX worker in Platform health. Results stopped arriving.",
  empty: "Splunk answered with nothing. Check the index and the OpsX role's access to it.",
  never_observed: "Discovery never saw it. Check that it still exists, or remove the expectation.",
};

function Category({ title, count, why, fix, to, counted = true, children }: { title: string; count: number; why: string; fix: string; to?: string; counted?: boolean; children?: ReactNode }) {
  return (
    <Section
      title={title}
      description={why}
      action={<span className={cn("font-heading text-2xl tabular-nums", count && counted ? "text-status-warn" : "text-muted-foreground")}>{count}</span>}
      className={count && counted ? "border-status-warn/30" : undefined}
    >
      {count > 0 ? (
        <div className="space-y-3">
          <p className="rounded-lg bg-accent px-3 py-2 text-sm">
            <span className="font-medium text-foreground">To restore visibility:</span> <span className="text-muted-foreground">{fix}</span>{" "}
            {to && <Link to={to} className="text-primary hover:underline">Open</Link>}
          </p>
          {children}
        </div>
      ) : (
        <p className="flex items-center gap-2 text-sm text-muted-foreground"><StatusIcon tone="ok" /> Nothing here.</p>
      )}
    </Section>
  );
}
const items = (list: BlindItem[], n = 6) => (
  <ul className="space-y-1 text-sm">
    {list.slice(0, capAll(n)).map((i) => (
      <li key={i.id} className="truncate">
        <span className="font-mono text-xs text-foreground">{i.subject}</span>
        <span className="text-muted-foreground"> · <CustomerName id={i.customerId} name={i.customer} section="telemetry?mode=blindspots" className="hover:underline" />{i.evidence ? ` · ${i.evidence.replace("_", " ")}` : ""}{i.evaluatedAt ? ` · last check ${agoText(i.evaluatedAt)}` : ""}</span>
      </li>
    ))}
    {list.length > n && <li className="text-muted-foreground">{list.length - n} more</li>}
  </ul>
);

// Which customers the blind spots belong to, most first: the fleet question the category cards can't answer with many
// customers. Each opens that customer's own Blind spots.
export function blindByCustomer(d: Pick<Blind, "noCheck" | "cannotEvaluate" | "waiting" | "metrics">) {
  const m = new Map<string, { id: string; name: string; noCheck: number; cannot: number; metrics: number; waiting: number }>();
  const add = (list: Array<{ customerId: string | null; customer: string | null }>, k: "noCheck" | "cannot" | "metrics" | "waiting") => {
    for (const i of list) {
      if (!i.customerId) continue; // a shared Splunk's gap is nobody's row; it stays in its category below
      const r = m.get(i.customerId) ?? { id: i.customerId, name: i.customer ?? "Customer", noCheck: 0, cannot: 0, metrics: 0, waiting: 0 };
      r[k]++;
      m.set(i.customerId, r);
    }
  };
  add(d.noCheck, "noCheck");
  add(d.cannotEvaluate, "cannot");
  add(d.metrics, "metrics");
  add(d.waiting, "waiting");
  const blind = (r: { noCheck: number; cannot: number; metrics: number }) => r.noCheck + r.cannot + r.metrics;
  return [...m.values()].sort((a, b) => blind(b) - blind(a) || b.waiting - a.waiting || a.name.localeCompare(b.name));
}

function BlindByCustomer({ data }: { data: Blind }) {
  const [all, setAll] = useState(false);
  const rows = blindByCustomer(data);
  if (rows.length < 2) return null;
  const n = (v: number) => <TableCell className={cn("text-right tabular-nums", !v && "text-muted-foreground")}>{v || "—"}</TableCell>;
  return (
    <Section title="By customer" description="Most unverified first. Open a customer for its own blind spots." flush>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="pl-5">Customer</TableHead>
            <TableHead className="text-right">Nothing checks it</TableHead>
            <TableHead className="text-right">No current evidence</TableHead>
            <TableHead className="text-right">Splunk doesn't give</TableHead>
            <TableHead className="pr-5 text-right">Waiting for a decision</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.slice(0, capAll(all ? undefined : 10)).map((r) => (
            <TableRow key={r.id}>
              <TableCell className="pl-5"><CustomerName id={r.id} name={r.name} section="telemetry?mode=blindspots" className="font-medium text-foreground hover:underline" /></TableCell>
              {n(r.noCheck)}
              {n(r.cannot)}
              {n(r.metrics)}
              <TableCell className={cn("pr-5 text-right tabular-nums", !r.waiting && "text-muted-foreground")}>{r.waiting || "—"}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {rows.length > 10 && <div className="px-5 pt-3"><Button size="sm" variant="ghost" onClick={() => setAll(!all)}>{all ? "Show ten" : `Show all ${rows.length}`}</Button></div>}
    </Section>
  );
}

export function BlindSpotsPage() {
  const { scope } = useScope();
  const { data, error } = useLoad(() => api.get<Blind>(`/console/blindspots${scope ? `?customerId=${scope}` : ""}`), [scope]);
  const total = data ? data.noCheck.length + data.cannotEvaluate.length + data.metrics.length + data.workerGaps.length : 0;
  const reasons = data ? [...new Set(data.cannotEvaluate.map((i) => i.evidence ?? "stale"))] : [];
  return (
    <TelemetryFrame
      title={data ? (total ? `${total} thing${total > 1 ? "s" : ""} OpsX can't verify right now` : "OpsX can verify everything it expects") : "Blind spots"}
      tone={data ? (total ? "warn" : "ok") : undefined}
      sub="A blind spot is something important OpsX can't verify now. A source OpsX saw stop isn't a blind spot: it was detected, and it is an alarm."
    >
      <ErrorBlock error={error} what="blind spots" />
      {!data && !error && <LoadingBlock rows={6} />}
      {data && (
        <>
          <BlindByCustomer data={data} />
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <Category title="Approved, but nothing is checking it" count={data.noCheck.length} why="Someone expects it, but no check result exists yet." fix="Wait one check cycle, then look at the item in Baselines." to="/connections/baselines">
              {items(data.noCheck)}
            </Category>
            <Category title="Checks without current evidence" count={data.cannotEvaluate.length} why="The check runs, but its evidence is missing, old or failed, so the result is Unknown." fix={reasons.map((r) => FIX_EVIDENCE[r] ?? "").filter(Boolean).join(" ") || FIX_EVIDENCE.stale!} to="/connections/manage">
              {items(data.cannotEvaluate)}
            </Category>
            <Category title="Measurements Splunk doesn't give OpsX" count={data.metrics.length} why="A permission, a failed read, or a feature this Splunk doesn't expose." fix="Give the OpsX role in Splunk the capability named below, then run the Connection Doctor." to="/connections/manage">
              <ul className="space-y-1 text-sm">
                {data.metrics.slice(0, capAll(8)).map((m, i) => (
                  <li key={i}><span className="font-medium text-foreground">{m.what}</span> on {m.connection}: <span className="text-muted-foreground">{m.why}</span></li>
                ))}
                {data.metrics.length > 8 && <li className="text-muted-foreground">{data.metrics.length - 8} more{scope ? "" : "; open a customer for its own"}</li>}
              </ul>
            </Category>
            <Category title="Periods OpsX wasn't checking" count={data.workerGaps.length + data.integrationFailed.length} why="Last 7 days. Whatever happened then isn't in OpsX's evidence." fix="Check the OpsX worker and connections in Platform health." to="/admin/platform">
              <ul className="space-y-1 text-sm">
                {data.workerGaps.slice(0, capAll(6)).map((g) => <li key={g.from}>Worker stopped {clock(g.from)} to {clock(g.to)} <span className="text-muted-foreground">· {g.minutes} min</span></li>)}
                {data.integrationFailed.slice(0, capAll(6)).map((f) => <li key={f.customer + f.at}>Couldn't read {f.customer}'s Splunk around {clock(f.at)} <span className="text-muted-foreground">· {f.items} checks</span></li>)}
              </ul>
            </Category>
          </div>
          <div className="space-y-2">
            <h2 className="font-heading text-lg font-medium text-foreground">Known, but not monitored</h2>
            <p className="text-sm text-muted-foreground">Not counted as blind spots: these were never meant to be checked by OpsX yet.</p>
          </div>
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <Category title="Waiting for a decision" counted={false} count={data.waiting.length} why="Discovery proposed them. They're checked once someone approves them." fix="Approve or ignore them." to="/connections/baselines">
              {items(data.waiting)}
            </Category>
            <Category title="Recorded components" counted={false} count={data.recorded.length} why={TERMS.configured} fix="No integration exists for these yet. They're shown for context on the topology." to="/topology/architecture">
              <ul className="space-y-1 text-sm">
                {data.recorded.slice(0, capAll(6)).map((r) => <li key={r.id}>{r.name} <span className="text-muted-foreground">· {r.kind.replace("_", " ")} · {r.customer ?? "shared"}</span></li>)}
              </ul>
            </Category>
          </div>
        </>
      )}
    </TelemetryFrame>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Fleet: the global Telemetry page is an overview to prioritise from, one row per customer. The matrix,
// history and delivery check are per customer: they open in the customer's workspace. Built for 100 customers: a
// sortable table with search, a filter by state and pages, never a card per source.

interface FleetRow {
  id: string;
  name: string;
  status: string;
  hosts: number;
  hosts_ok: number;
  hosts_bad: number;
  hosts_blind: number;
  types: number;
  types_ok: number;
  types_bad: number;
  types_blind: number;
  proposed: number;
  last_at: string | null;
  missing_hosts: string[];
  missing_types: string[];
}
const fleetState = (r: FleetRow): { tone: Tone; word: string; rank: number } =>
  r.hosts + r.types === 0
    ? { tone: "unk", word: r.proposed ? "Waiting for approval" : "Not set up", rank: 1 }
    : r.hosts_bad + r.types_bad
      ? { tone: "bad", word: "Missing data", rank: 3 }
      : r.hosts_blind + r.types_blind
        ? { tone: "unk", word: "Can't evaluate", rank: 2 }
        : { tone: "ok", word: "Reporting", rank: 0 };
const ORDER_FOCUS: Record<string, string> = { "": "All customers", bad: "Missing data", unk: "Can't evaluate or not set up", ok: "Reporting" };

export function TelemetryFleetPage({ mode }: { mode?: "matrix" | "history" | "delivery" }) {
  const { scope } = useScope();
  const navigate = useNavigate();
  // A customer chosen in the header: the per-customer views open in its workspace (overview → investigation).
  // An address that says "all customers" wins over the header's previous choice (it is applied a moment later).
  const askedAll = new URLSearchParams(useLocation().search).get("customer") === "all";
  // Only an old per-customer address (/telemetry/matrix, history, delivery) moves into the customer's workspace; the
  // overview itself stays the fleet summary and the header's customer narrows it.
  useEffect(() => {
    if (mode && scope && !askedAll) navigate(`/customers/${scope}/telemetry?mode=${mode}`, { replace: true });
  }, [scope, mode, navigate, askedAll]);
  const { data, error } = useLoad(() => api.get<FleetRow[]>("/telemetry/fleet"), []);
  const [term, setTerm] = useState("");
  const [focus, setFocus] = useState("");
  const rows = (data ?? []).filter((r) => !scope || r.id === scope);
  const from = { label: "Telemetry · all customers", to: "/telemetry" };
  const q = term.trim().toLowerCase();
  const list = rows.filter((r) => (!q || r.name.toLowerCase().includes(q) || r.missing_hosts.some((h) => h.toLowerCase().includes(q))) && (!focus || fleetState(r).tone === focus));
  const t = useTable(list, (r, k) => (k === "name" ? r.name.toLowerCase() : k === "state" ? fleetState(r).rank * 1e6 + r.hosts_bad + r.types_bad : k === "hosts" ? r.hosts_bad : k === "types" ? r.types_bad : k === "last" ? (r.last_at ?? "") : 0), {
    size: 25,
    initial: { key: "state", dir: "desc" },
    resetOn: [q, focus],
  });
  const sum = (f: (r: FleetRow) => number) => rows.reduce((n, r) => n + f(r), 0);
  const attention = rows.filter((r) => fleetState(r).tone === "bad").length;
  const blind = rows.filter((r) => fleetState(r).tone === "unk").length;
  const target = mode ?? "matrix";
  const word = { matrix: "matrix", history: "reporting history", delivery: "delivery check" }[target];
  const meta = { title: "Telemetry across customers", scope: "All customers", filters: [q && `Search: "${term.trim()}"`, focus && `State: ${ORDER_FOCUS[focus]}`].filter(Boolean).join(" · "), legend: ["Missing: an approved host or log type's latest result is Degraded or Broken.", "Can't evaluate: no fresh result (stale, absent or Unknown), never counted as fine."] };
  return (
    <TelemetryFrame
      title={!data ? "Telemetry across customers" : attention ? `${attention} customer${attention > 1 ? "s" : ""} missing data` : blind ? `No missing data · ${blind} customer${blind > 1 ? "s" : ""} not fully evaluated` : "Every customer is reporting"}
      tone={data ? (attention ? "bad" : blind ? "unk" : "ok") : undefined}
      sub={mode ? `The ${word} is per customer: choose one below, or pick a customer in the header.` : "One row per customer, from recorded check results. Open a customer for its sources, matrix, history and delivery check."}
      actions={data && rows.length > 0 ? <ExportMenu onCsv={() => downloadCsv(meta, ["Customer", "State", "Hosts", "Hosts reporting", "Hosts missing", "Hosts can't evaluate", "Log types", "Log types reporting", "Log types lost", "Log types can't evaluate", "Waiting for approval", "Last result (UTC)", "Missing hosts (first 5)", "Lost log types (first 5)"], t.sorted.map((r) => [r.name, fleetState(r).word, r.hosts, r.hosts_ok, r.hosts_bad, r.hosts_blind, r.types, r.types_ok, r.types_bad, r.types_blind, r.proposed, r.last_at ?? "", r.missing_hosts.join("; "), r.missing_types.join("; ")]))} onPrint={() => openReport({ own: { title: meta.title, filters: meta.filters ? [meta.filters] : [] } })} /> : undefined}
    >
      <ErrorBlock error={error} what="telemetry across customers" />
      {!data && !error && <LoadingBlock rows={6} />}
      {data && rows.length === 0 && <NeedCustomer onPick={(cid) => navigate(`/customers/${cid}/telemetry`)} />}
      {data && rows.length > 0 && (
        <div className="flex flex-col gap-4">
          <StatStrip
            className="lg:grid-cols-5"
            items={[
              { label: "Customers", value: rows.length, note: `${rows.filter((r) => r.hosts + r.types > 0).length} with approved checks` },
              { label: "Need attention", value: attention, tone: attention ? "bad" : "ok", note: "a host or log type missing" },
              { label: "Hosts missing", value: sum((r) => r.hosts_bad), tone: sum((r) => r.hosts_bad) ? "bad" : undefined, note: `of ${sum((r) => r.hosts)} watched hosts` },
              { label: "Log types lost", value: sum((r) => r.types_bad), tone: sum((r) => r.types_bad) ? "bad" : undefined, note: `of ${sum((r) => r.types)} watched log types` },
              { label: "Can't evaluate", value: sum((r) => r.hosts_blind + r.types_blind), tone: sum((r) => r.hosts_blind + r.types_blind) ? "unk" : undefined, note: "no fresh result: unknown, not fine" },
            ]}
          />
          <div className="no-print flex flex-wrap items-center gap-2">
            <FilterChips
              label="Show customers"
              value={focus}
              onChange={setFocus}
              options={(["", "bad", "unk", "ok"] as const).map((k) => ({ key: k, label: ORDER_FOCUS[k]!, count: k ? rows.filter((r) => fleetState(r).tone === k).length : rows.length, tone: k === "bad" ? "bad" : k === "unk" ? "unk" : undefined }))}
            />
            <Input type="search" aria-label="Search customers or hosts" placeholder="Search customers or hosts" className="ml-auto h-8 w-60" value={term} onChange={(e) => setTerm(e.target.value)} />
          </div>
          <div className="overflow-x-auto rounded-xl border bg-card">
            <Table>
              <TableHeader>
                <TableRow>
                  <SortHead table={t} k="name" className="pl-4">Customer</SortHead>
                  <SortHead table={t} k="state" first="desc">State</SortHead>
                  <SortHead table={t} k="hosts" first="desc">Hosts</SortHead>
                  <SortHead table={t} k="types" first="desc">Log types</SortHead>
                  <TableHead>Missing now</TableHead>
                  <SortHead table={t} k="last" first="desc">Last result</SortHead>
                  <TableHead className="pr-4 text-right">Investigate</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {t.rows.map((r) => {
                  const st = fleetState(r);
                  const missing = [...r.missing_hosts, ...r.missing_types];
                  const more = r.hosts_bad + r.types_bad - missing.length;
                  return (
                    <TableRow key={r.id} className={cn(st.tone === "bad" && "bg-status-bad/[0.03]")}>
                      <TableCell className="max-w-64 pl-4">
                        <Link to={`/customers/${r.id}/telemetry${mode ? `?mode=${mode}` : ""}`} state={{ from }} className="block truncate font-medium text-foreground hover:underline" title={r.name}>{r.name}</Link>
                        <span className="block text-xs text-muted-foreground">{r.status === "live" ? "Live" : `${r.status} · no alerts`}{r.proposed ? ` · ${r.proposed} waiting for approval` : ""}</span>
                      </TableCell>
                      <TableCell><StatusBadge tone={st.tone} label={st.word} /></TableCell>
                      <TableCell className="min-w-36">
                        <FleetBar ok={r.hosts_ok} bad={r.hosts_bad} blind={r.hosts_blind} what="hosts" />
                      </TableCell>
                      <TableCell className="min-w-36">
                        <FleetBar ok={r.types_ok} bad={r.types_bad} blind={r.types_blind} what="log types" />
                      </TableCell>
                      <TableCell className="max-w-72 whitespace-normal">
                        {missing.length ? (
                          <span className="line-clamp-2 text-xs text-foreground" title={missing.join(", ")}>
                            {missing.join(", ")}
                            {more > 0 ? <span className="text-muted-foreground"> and {more} more</span> : null}
                          </span>
                        ) : (
                          <span className="text-xs text-muted-foreground">—</span>
                        )}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground tabular-nums">{r.last_at ? agoText(r.last_at) : "never"}</TableCell>
                      <TableCell className="pr-4 text-right">
                        <span className="inline-flex gap-1">
                          {(["matrix", "history", "delivery"] as const).map((m) => (
                            <Button key={m} asChild size="xs" variant={m === target && mode ? "default" : "ghost"}>
                              <Link to={`/customers/${r.id}/telemetry?mode=${m}`} state={{ from }}>{m === "matrix" ? "Matrix" : m === "history" ? "History" : "Delivery"}</Link>
                            </Button>
                          ))}
                        </span>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
            {t.rows.length === 0 && <p className="px-4 py-3 text-sm text-muted-foreground">No customer matches these filters.</p>}
          </div>
          <Pager table={t} noun="customers" />
        </div>
      )}
    </TelemetryFrame>
  );
}

function FleetBar({ ok, bad, blind, what }: { ok: number; bad: number; blind: number; what: string }) {
  const total = ok + bad + blind;
  if (!total) return <span className="text-xs text-muted-foreground">none approved</span>;
  return (
    <span className="flex flex-col gap-1" title={`${ok} reporting · ${bad} missing · ${blind} can't evaluate`}>
      <span className="text-xs tabular-nums">
        <span className="text-foreground">{ok}/{total}</span> <span className="text-muted-foreground">{what} reporting</span>
        {bad > 0 && <span className="text-status-bad"> · {bad} missing</span>}
      </span>
      <span role="img" aria-label={`${ok} reporting, ${bad} missing, ${blind} can't evaluate`} className="flex h-1.5 w-32 overflow-hidden rounded-full bg-muted">
        {ok > 0 && <span className="bg-status-ok" style={{ width: `${(ok / total) * 100}%` }} />}
        {bad > 0 && <span className="bg-status-bad" style={{ width: `${(bad / total) * 100}%` }} />}
        {blind > 0 && <span className="bg-status-unknown" style={{ width: `${(blind / total) * 100}%` }} />}
      </span>
    </span>
  );
}
