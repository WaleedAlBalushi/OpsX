import { useCallback, useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { api } from "../../api";
import { TERMS } from "../../meaning";
import { usePortfolio } from "../../portfolio";
import { useScope } from "../../scope";
import { useLoad } from "../../ui";
import { sourceOf, sourcePath } from "../../console/SourceTable";
import { useCustomer } from "../../pages/Topology";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { BandBars, Legend, LineChart } from "../charts";
import { EmptyNote, ErrorBlock, LoadingBlock, MoreLink, PageHeader, Section, StatStrip, V3Page, FilterChips, ViewTabs } from "../page";
import { agoText, StatusBadge, StatusIcon, type Tone } from "../status";
import { Explain } from "../explain";

// Telemetry workspace (V3): one frame (header + tabs) for every telemetry view. Rebuilt here: Matrix, History,
// Volume & quality, Blind spots. Sources (the main list with its approval actions) is the existing view inside
// the frame until milestone 2c. Owner APIs: /api/telemetry/matrix, /telemetry/history, /console/volume-quality,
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
const CELL: Record<Cell["state"], { word: string; means: string; cls: string; mark: string }> = {
  lost: { word: "Not reporting", means: "Expected and approved, and it stopped.", cls: "bg-status-bad text-white", mark: "✕" },
  cannot_evaluate: { word: "Cannot evaluate", means: "Expected, but OpsX has no fresh evidence right now.", cls: "bg-status-unknown/50 text-foreground", mark: "?" },
  reporting: { word: "Reporting", means: "Expected, approved and arriving.", cls: "bg-status-ok/70 text-white", mark: "" },
  no_check: { word: "Approved, no result yet", means: "Expected, but no check has run yet.", cls: "border border-status-ok/60 bg-transparent", mark: "" },
  waiting_approval: { word: "Waiting for approval", means: "Discovery proposed it. Not checked until approved.", cls: "border border-dashed border-status-info bg-transparent", mark: "" },
  host_check: { word: "Watched by the host check", means: "The host's only log type: its host check already says if it stops.", cls: "border border-muted-foreground/50 bg-transparent", mark: "H" },
  learning: { word: "Still learning", means: "Fewer than 2 days seen: no rhythm to judge it by yet. Not checked.", cls: "bg-muted text-muted-foreground", mark: "…" },
  seen: { word: "Seen, not expected", means: "This host sends it, but nobody decided it is expected (event-driven log types stay here: silence proves nothing).", cls: "bg-muted", mark: "" },
};
// "Windows (inferred)": the basis is always visible, so a guess never reads as a fact.
export const factText = (f: ProfileFact | null | undefined) => (f ? `${f.value}${f.basis === "inferred" ? " (inferred)" : ""}` : "Unknown");
const PROBLEM = new Set(["lost", "cannot_evaluate"]);
// Sent by the host, but nothing judges it yet (the host check covers a host's only log type, so that one is checked).
const UNCHECKED = new Set(["no_check", "waiting_approval", "seen", "learning"]);

export function MatrixPage() {
  const [id, set] = useCustomer();
  const { data, error } = useLoad(() => (id ? api.get<Matrix>(`/telemetry/matrix?customerId=${id}`) : Promise.resolve(null)), [id]);
  const [sel, setSel] = useState<Cell | null>(null);
  const [col, setCol] = useState<string | null>(null);
  const [role, setRole] = useState("");
  const [index, setIndex] = useState("");
  const [focus, setFocus] = useState("");
  const [term, setTerm] = useState("");
  const pick = useCallback((c: Cell | null, t: string | null) => {
    setSel(c);
    setCol(t);
  }, []);
  const cells = useMemo(() => (data?.cells ?? []).filter((c) => (!role || c.role === role) && (!index || c.index === index)), [data, role, index]);
  const map = useMemo(() => {
    const m = new Map<string, Cell[]>();
    for (const c of cells) m.set(`${c.host}|${c.type}`, [...(m.get(`${c.host}|${c.type}`) ?? []), c]);
    return m;
  }, [cells]);
  const hostCells = (h: string) => cells.filter((c) => c.host === h);
  const hosts = (data?.hosts ?? []).filter((h) => {
    const mine = hostCells(h);
    if (!mine.length || !h.toLowerCase().includes(term.trim().toLowerCase())) return false;
    if (focus === "lost") return mine.some((c) => c.state === "lost");
    if (focus === "unknown") return mine.some((c) => c.state === "cannot_evaluate");
    if (focus === "unchecked") return mine.some((c) => UNCHECKED.has(c.state));
    return true;
  });
  const types = (data?.types ?? []).filter((t) => cells.some((c) => c.type === t && hosts.includes(c.host)));
  const indexes = [...new Set((data?.cells ?? []).map((c) => c.index))].sort();
  const lostHosts = new Set(cells.filter((c) => c.state === "lost").map((c) => c.host));
  const unknownHosts = new Set(cells.filter((c) => c.state === "cannot_evaluate").map((c) => c.host));
  const unchecked = new Set(cells.filter((c) => UNCHECKED.has(c.state)).map((c) => c.host));
  const column = col ? cells.filter((c) => c.type === col) : [];
  const mon = data?.monitoring;
  // No approved log type: "nothing lost" would claim something OpsX never checked.
  const notSetUp = !!data && (mon ? mon.approved === 0 : !(data.cells ?? []).some((c) => c.itemId && c.state !== "waiting_approval"));
  const missingHosts = (data?.hostStates ?? []).filter((h) => h.state === "missing");
  const title = !data
    ? "Host and log type matrix"
    : notSetUp
      ? "Log-type monitoring isn't set up for this customer"
      : lostHosts.size
        ? `${lostHosts.size} host${lostHosts.size > 1 ? "s" : ""} lost an expected log type`
        : `No host lost an expected log type (${mon?.approved ?? ""} watched)`;
  return (
    <TelemetryFrame
      title={title}
      tone={data ? (lostHosts.size ? "bad" : notSetUp ? "unk" : "ok") : undefined}
      sub={
        notSetUp
          ? `No log type is approved yet, so OpsX can't say whether any host lost one. ${mon ? `${mon.proposed} proposed, waiting for approval · ${mon.learning} still learning · ${mon.hostCheck} watched by their host check.` : ""}`
          : "Rows are hosts, columns are log types. A blank square means the host doesn't send that log type, which isn't a failure."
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
        <p className="text-sm text-muted-foreground">
          Hosts OpsX knows for this customer: <span className="font-medium text-foreground">{data.hostSummary.known}</span> · reporting {data.hostSummary.reporting} · missing{" "}
          <span className={cn(data.hostSummary.missing && "font-medium text-status-bad")}>{data.hostSummary.missing}</span> · can't evaluate {data.hostSummary.unknown} · not watched {data.hostSummary.notWatched}.
          {" "}The matrix lists hosts with log types in the last 14 days.
        </p>
      )}
      {data && data.cells.length === 0 && <EmptyNote title="No log types learned yet">They appear after discovery has run on this customer's Splunk.</EmptyNote>}
      {data && data.cells.length > 0 && (
        <>
          <FilterChips
            label="Show hosts"
            value={focus}
            onChange={setFocus}
            options={[
              { key: "", label: "All hosts", count: new Set(cells.map((c) => c.host)).size },
              { key: "lost", label: "Not reporting a log type", count: lostHosts.size, tone: lostHosts.size ? "bad" : undefined },
              { key: "unknown", label: "Can't evaluate", count: unknownHosts.size, tone: unknownHosts.size ? "unk" : undefined },
              { key: "unchecked", label: "Unchecked log types", count: unchecked.size, tone: unchecked.size ? "info" : undefined },
            ]}
          />
          <div className="flex flex-wrap items-center gap-2">
            <Input type="search" aria-label="Search hosts" placeholder="Search hosts" className="h-8 w-56" value={term} onChange={(e) => setTerm(e.target.value)} />
            {indexes.length > 1 && (
              <select aria-label="Index" className="h-8 rounded-md border bg-transparent px-2 text-sm" value={index} onChange={(e) => setIndex(e.target.value)}>
                <option value="">Index: all</option>
                {indexes.map((i) => (
                  <option key={i}>{i}</option>
                ))}
              </select>
            )}
            <select aria-label="Log role" className="h-8 rounded-md border bg-transparent px-2 text-sm" value={role} onChange={(e) => setRole(e.target.value)}>
              <option value="">Role: all</option>
              <option value="security">Security logs</option>
              <option value="health">Health logs</option>
            </select>
            <span className="text-xs text-muted-foreground">
              {hosts.length} hosts · {types.length} log types
              {data.totalHosts > data.hosts.length ? ` · the ${data.hosts.length} needing attention first, of ${data.totalHosts}` : ""}
              {data.totalTypes > data.types.length ? ` · ${data.types.length} of ${data.totalTypes} log types shown (the ones needing attention first); each host's page lists all` : ""}
            </span>
          </div>
          <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_300px]">
            <div className="flex min-w-0 flex-col gap-3">
            <div className="overflow-auto rounded-xl border bg-card">
              <table className="w-full text-xs">
                <thead>
                  <tr>
                    <th className="sticky left-0 z-10 min-w-48 border-b bg-card px-3 py-2 text-left font-medium text-muted-foreground">Host</th>
                    {types.map((t) => (
                      <th key={t} className="h-44 border-b px-0.5 align-bottom">
                        <button
                          type="button"
                          title={`${t}: show this log type across hosts`}
                          onClick={() => pick(null, t)}
                          className={cn("mx-auto block max-h-40 truncate pb-1 text-left font-normal text-muted-foreground hover:text-foreground [writing-mode:vertical-rl] rotate-180", col === t && "font-medium text-primary")}
                        >
                          {t}
                        </button>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {hosts.map((h) => {
                    const mine = hostCells(h);
                    const lost = mine.filter((x) => x.state === "lost").length;
                    const expected = mine.filter((x) => ["reporting", "lost", "cannot_evaluate", "no_check"].includes(x.state)).length;
                    const ok = mine.filter((x) => x.state === "reporting").length;
                    const p = data.profiles?.[h];
                    return (
                      <tr key={h} className={cn(lost > 0 && "bg-status-bad/5")}>
                        <td className="sticky left-0 z-10 max-w-56 border-b bg-card px-3 py-1" title={h}>
                          <Link to={sourcePath(id!, "host", h)} className="block truncate text-foreground hover:underline">{h}</Link>
                          <span className="block truncate text-[11px] text-muted-foreground" title={p?.os ? `${p.os.basis === "inferred" ? "Inferred from" : "Reported by"} ${p.os.evidence}` : "No evidence of the operating system"}>
                            {factText(p?.os)} · {expected ? `${ok}/${expected} expected reporting` : "no log type expected"}
                          </span>
                          {lost > 0 && <span className="text-[11px] text-status-bad">{lost} missing</span>}
                        </td>
                        {types.map((t) => {
                          const list = map.get(`${h}|${t}`) ?? [];
                          const c = list.find((x) => x.state === "lost") ?? list.find((x) => x.state === "cannot_evaluate") ?? list[0];
                          if (!c) return <td key={t} className="border-b px-0.5" aria-label={`${h} doesn't send ${t}`} />;
                          const health = c.state === "lost" && c.role === "health";
                          return (
                            <td key={t} className="border-b px-0.5 py-1 text-center">
                              <button
                                type="button"
                                onClick={() => pick(c, null)}
                                title={`${t}: ${CELL[c.state].word}`}
                                aria-label={`${h}, ${t}: ${CELL[c.state].word}${c.state === "lost" ? (health ? ", health log" : ", security log") : ""}${c.pattern === "event_driven" ? ", event-driven" : ""}`}
                                className={cn(
                                  "mx-auto flex size-5 items-center justify-center rounded text-[10px] leading-none font-bold",
                                  CELL[c.state].cls,
                                  health && "bg-status-warn",
                                  sel === c && "ring-2 ring-primary ring-offset-1 ring-offset-card",
                                )}
                              >
                                {CELL[c.state].mark}
                              </button>
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
              <div aria-label="What each square means" className="flex flex-wrap gap-x-5 gap-y-2 rounded-xl border bg-sidebar px-4 py-3">
                <ul className="contents text-xs">
                  {(["lost", "reporting", "cannot_evaluate", "no_check", "waiting_approval", "host_check", "learning", "seen"] as const).map((k) => (
                    <li key={k} className="flex items-center gap-2 text-xs" title={CELL[k].means}>
                      <span aria-hidden className={cn("flex size-4 shrink-0 items-center justify-center rounded text-[9px] font-bold", CELL[k].cls)}>{CELL[k].mark}</span>
                      <span>
                        <span className="font-medium text-foreground">{CELL[k].word}</span>
                        
                      </span>
                    </li>
                  ))}
                  <li className="flex items-center gap-2 text-xs">
                    <span aria-hidden className="flex size-4 shrink-0 items-center justify-center rounded bg-status-warn text-[9px] font-bold text-white">✕</span>
                    <span><span className="font-medium text-foreground">Health log stopped</span></span>
                  </li>
                  <li className="flex items-center gap-2 text-xs">
                    <span aria-hidden className="size-4 shrink-0 rounded border border-dashed border-border" />
                    <span><span className="font-medium text-foreground">Blank</span></span>
                  </li>
                </ul>
              </div>
            </div>
            <div className="flex flex-col gap-4">
              <Inspector sel={sel} col={col} column={column} id={id!} profile={sel ? data.profiles?.[sel.host] : undefined} />
              {missingHosts.length > 0 && (
                <Section title="Hosts missing" description="Their host check says they stopped sending. Hosts silent for over 14 days have no row in the matrix.">
                  <ul className="space-y-1 text-sm">
                    {missingHosts.map((h) => (
                      <li key={h.host}><Link to={sourcePath(id!, "host", h.host)} className="truncate text-foreground hover:underline">{h.host}</Link></li>
                    ))}
                  </ul>
                </Section>
              )}
            </div>
          </div>
        </>
      )}
    </TelemetryFrame>
  );
}

function Inspector({ sel, col, column, id, profile }: { sel: Cell | null; col: string | null; column: Cell[]; id: string; profile?: HostProfile }) {
  if (sel)
    return (
      <Section title={`${sel.host} · ${sel.type}`} className={sel.state === "lost" ? "border-status-bad/40" : undefined} action={<MoreLink to={`${sourcePath(id, "host", sel.host)}?tab=logtypes`}>Source</MoreLink>}>
        <p className="text-sm"><span className="font-medium text-foreground">{CELL[sel.state].word}.</span> <span className="text-muted-foreground">{CELL[sel.state].means}</span></p>
        <dl className="mt-3 grid grid-cols-[110px_1fr] gap-x-3 gap-y-1.5 text-sm">
          <dt className="text-muted-foreground">Latest result</dt><dd>{sel.actual ?? "—"}</dd>
          <dt className="text-muted-foreground">Index</dt><dd className="font-mono text-xs">{sel.index}</dd>
          <dt className="text-muted-foreground">Host OS</dt><dd>{factText(profile?.os)}</dd>
          <dt className="text-muted-foreground">Role</dt><dd>{sel.role === "health" ? "Health log (device alive)" : sel.role === "security" ? "Security log" : "not set"}</dd>
          <dt className="text-muted-foreground">Pattern</dt><dd>{(sel.pattern ?? "not learned yet").replace("_", " ")}{sel.provisional ? " · provisional (under 7 days)" : ""}</dd>
        </dl>
        {sel.pattern === "event_driven" && <p className="mt-2 text-xs text-muted-foreground">{TERMS.eventDriven}</p>}
      </Section>
    );
  if (col)
    return (
      <Section title={`${col} across hosts`}>
        <div className="grid grid-cols-3 gap-2 text-center">
          {(["reporting", "lost", "cannot_evaluate"] as const).map((k) => {
            const n = column.filter((c) => c.state === k).length;
            return (
              <div key={k} className="rounded-lg border px-2 py-2">
                <div className={cn("font-heading text-xl tabular-nums", k === "lost" && n ? "text-status-bad" : "text-foreground")}>{n}</div>
                <div className="text-[11px] text-muted-foreground">{CELL[k].word}</div>
              </div>
            );
          })}
        </div>
        <ul className="mt-3 space-y-1 text-sm">
          {column.filter((c) => PROBLEM.has(c.state)).map((c) => (
            <li key={c.host} className="flex justify-between gap-2">
              <Link to={sourcePath(id, "host", c.host)} className="truncate hover:underline">{c.host}</Link>
              <span className="text-xs text-muted-foreground">{CELL[c.state].word}</span>
            </li>
          ))}
        </ul>
      </Section>
    );
  return (
    <Section title="Inspector">
      <p className="text-sm text-muted-foreground">Select a square to see its evidence, a column name for that log type across hosts, or a host name to open the host.</p>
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

export function HistoryPage() {
  const [id, set] = useCustomer();
  const { hours } = useScope();
  const { data, error } = useLoad(() => (id ? api.get<History>(`/telemetry/history?customerId=${id}&hours=${hours}`) : Promise.resolve(null)), [id, hours]);
  const [all, setAll] = useState(false);
  const rows = (data?.rows ?? []).filter((r) => all || r.bad > 0);
  const span = hours === 168 ? "7 days" : `${hours} hours`;
  const failed = data?.episodes.filter((e) => e.state === "failed") ?? [];
  const unknown = data?.episodes.filter((e) => e.state === "unknown") ?? [];
  const longest = failed.length ? failed.reduce((x, e) => (e.minutes > x.minutes ? e : x)) : null;
  const ticks = data && data.buckets.length ? [0, 0.5, 1].map((f) => data.buckets[Math.min(data.buckets.length - 1, Math.round(f * (data.buckets.length - 1)))]!) : [];
  return (
    <TelemetryFrame
      title={data ? (failed.length ? `${failed.length} reporting interruption${failed.length > 1 ? "s" : ""} in the last ${span}` : `No reporting interruption in the last ${span}`) : "Reporting history"}
      tone={data ? (failed.some((e) => !e.to) ? "bad" : failed.length ? "warn" : "ok") : undefined}
      sub="When approved hosts and log types stopped, for how long, and when OpsX couldn't tell. Uses the header's time window."
    >
      <ErrorBlock error={error} what="the reporting history" />
      {!id && <NeedCustomer onPick={set} />}
      {id && !data && !error && <LoadingBlock rows={6} />}
      {data && data.total === 0 && (
        <EmptyNote title="No approved host or log type checks yet" action={<Button asChild size="sm" variant="outline"><Link to="/connections/baselines">Review what discovery found</Link></Button>} />
      )}
      {data && data.total > 0 && (
        <>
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
          <Section title="What OpsX observed" description="From each check's own results, newest first." flush>
            {data.episodes.length === 0 ? (
              <div className="px-5">
                <EmptyNote title={`Every approved source reported within its limit for the last ${span}`}>
                  {data.total} sources checked. Grey squares below are periods without a stored check result: OpsX makes no claim about them.
                </EmptyNote>
              </div>
            ) : (
              <ul className="divide-y">
                {[...failed, ...unknown]
                  .sort((x, y) => y.from.localeCompare(x.from))
                  .slice(0, 15)
                  .map((e) => {
                    const src = sourceOf(e);
                    return (
                      <li key={`${e.id}${e.from}`} className="flex items-start gap-3 px-5 py-2.5">
                        <StatusBadge tone={e.state === "unknown" ? "unk" : !e.to ? "bad" : "ok"} label={e.state === "unknown" ? "Unknown" : !e.to ? "Ongoing" : "Recovered"} className="mt-0.5" />
                        <span className="min-w-0 flex-1 text-sm">{story(e)}</span>
                        {src && id && <MoreLink to={sourcePath(id, src.type, src.name)}>Source</MoreLink>}
                      </li>
                    );
                  })}
              </ul>
            )}
          </Section>
          <Section
            title="Timeline"
            description={`Each square is ${data.minutes >= 60 ? `${data.minutes / 60} hour${data.minutes > 60 ? "s" : ""}` : `${data.minutes} minutes`} and shows the worst result in it.`}
            action={
              <label className="flex items-center gap-2 text-sm text-muted-foreground">
                <input type="checkbox" className="accent-primary" checked={all} onChange={(e) => setAll(e.target.checked)} /> Show all {data.total} sources
              </label>
            }
          >
            {rows.length === 0 ? (
              <p className="text-sm text-muted-foreground">No source had a problem. Tick "Show all" to see every source.</p>
            ) : (
              <div className="space-y-1">
                {rows.map((r) => {
                  const src = sourceOf(r);
                  return (
                    <div key={r.id} className="grid grid-cols-[minmax(120px,240px)_1fr] items-center gap-3">
                      <span className="truncate text-xs" title={r.subject}>
                        {src && id ? <Link to={sourcePath(id, src.type, src.name)} className="hover:underline">{nameOf(r.kind, r.subject)}</Link> : nameOf(r.kind, r.subject)}
                        {r.pattern === "event_driven" && <span className="text-muted-foreground" title={TERMS.eventDriven}> · event-driven</span>}
                      </span>
                      <div
                        className="grid h-4 gap-px"
                        style={{ gridTemplateColumns: `repeat(${data.buckets.length}, minmax(0, 1fr))` }}
                        role="img"
                        aria-label={`${nameOf(r.kind, r.subject)}: ${data.buckets.filter((b) => r.cells[b] && r.cells[b] !== "healthy").length} periods with a problem or no evaluation`}
                      >
                        {data.buckets.map((b) => (
                          <span key={b} className={cn("rounded-[1px]", HEAT[r.cells[b] ?? ""] ?? "bg-muted")} title={`${clock(b)}: ${HEAT_WORD[r.cells[b] ?? ""] ?? "No check ran"}`} />
                        ))}
                      </div>
                    </div>
                  );
                })}
                <div className="grid grid-cols-[minmax(120px,240px)_1fr] gap-3 pt-1">
                  <span />
                  <div className="flex justify-between text-[11px] text-muted-foreground">{ticks.map((t, i) => <span key={i}>{clock(t)}</span>)}</div>
                </div>
              </div>
            )}
            <div className="mt-4 flex flex-wrap gap-3 text-xs text-muted-foreground">
              {[["bg-status-ok/70", "Reporting: logs arrived"], ["bg-status-warn/80", "Late or partial"], ["bg-status-bad", "No logs reached Splunk"], ["bg-status-unknown/50", "Can't evaluate: no usable evidence"], ["bg-muted", "No check result: no claim either way"]].map(([c, w]) => (
                <span key={w} className="inline-flex items-center gap-1.5"><span className={cn("h-3 w-3.5 rounded-[2px]", c)} />{w}</span>
              ))}
            </div>
          </Section>
        </>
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
  customer: string;
  condition: string | null;
  actual: string | null;
  explanation: string | null;
  expected_value: number | null;
  stale: boolean;
  history: Array<{ at: string; condition: string; detail: Record<string, number | undefined> | null }>;
}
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
  return (
    <TelemetryFrame
      title={data ? (unusual ? `${unusual} source${unusual > 1 ? "s" : ""} with unusual volume` : "Volume and quality within normal") : "Volume and quality"}
      tone={data ? (unusual ? "warn" : "ok") : undefined}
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
            { label: "Not measured", value: data.items.filter((i) => !i.condition || i.stale).length, note: "checks without a fresh result" },
          ]}
        />
      )}
      {volume.map((i) => {
        const pts = i.history.map((h) => ({ t: new Date(h.at).getTime(), count: num(h.detail?.count), normal: num(h.detail?.normal) }));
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
            description={`${i.customer} · hourly check · last ${span}. A missing bar means no measurement that hour, never zero events.`}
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
                tip: `${clock(new Date(p.t).toISOString())}: ${p.count === null ? "not measured" : `${p.count.toLocaleString("en-US")} events`}${p.normal ? `, normal about ${Math.round(p.normal).toLocaleString("en-US")}` : ", no normal learned yet"}`,
              }))}
              band={normals.length ? { low: Math.min(...normals), high: Math.max(...normals), label: "normal for these hours" } : undefined}
              axis={pts.length ? [clock(new Date(pts[0]!.t).toISOString()), clock(new Date(pts[pts.length - 1]!.t).toISOString())] : undefined}
            />
            <div className="mt-2">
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
      {quality.map((i) => {
        const last = i.history.at(-1)?.detail ?? null;
        const parsing = parsingOf(last);
        const st = i.stale ? "unknown" : i.condition;
        return (
          <Section
            key={i.id}
            title={`${i.subject} · on time and well-formed`}
            description={i.customer}
            action={<StatusBadge condition={st} label={!st || st === "unknown" ? "Not measured" : st === "healthy" ? "On time" : "Arriving late"} />}
            className={st === "broken" ? "border-status-bad/40" : st === "degraded" ? "border-status-warn/40" : undefined}
          >
            <p className="mb-3 text-sm">{i.explanation ?? "Not measured yet."}</p>
            <div className="grid gap-4 lg:grid-cols-[1fr_240px]">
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
  metrics: Array<{ connectionId: string; connection: string; customer: string | null; what: string; why: string }>;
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
    {list.slice(0, n).map((i) => (
      <li key={i.id} className="truncate">
        <span className="font-mono text-xs text-foreground">{i.subject}</span>
        <span className="text-muted-foreground"> · {i.customer}{i.evidence ? ` · ${i.evidence.replace("_", " ")}` : ""}{i.evaluatedAt ? ` · last check ${agoText(i.evaluatedAt)}` : ""}</span>
      </li>
    ))}
    {list.length > n && <li className="text-muted-foreground">{list.length - n} more</li>}
  </ul>
);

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
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <Category title="Approved, but nothing is checking it" count={data.noCheck.length} why="Someone expects it, but no check result exists yet." fix="Wait one check cycle, then look at the item in Baselines." to="/connections/baselines">
              {items(data.noCheck)}
            </Category>
            <Category title="Checks without current evidence" count={data.cannotEvaluate.length} why="The check runs, but its evidence is missing, old or failed, so the result is Unknown." fix={reasons.map((r) => FIX_EVIDENCE[r] ?? "").filter(Boolean).join(" ") || FIX_EVIDENCE.stale!} to="/connections/manage">
              {items(data.cannotEvaluate)}
            </Category>
            <Category title="Measurements Splunk doesn't give OpsX" count={data.metrics.length} why="A permission, a failed read, or a feature this Splunk doesn't expose." fix="Give the OpsX role in Splunk the capability named below, then run the Connection Doctor." to="/connections/manage">
              <ul className="space-y-1 text-sm">
                {data.metrics.map((m, i) => (
                  <li key={i}><span className="font-medium text-foreground">{m.what}</span> on {m.connection}: <span className="text-muted-foreground">{m.why}</span></li>
                ))}
              </ul>
            </Category>
            <Category title="Periods OpsX wasn't checking" count={data.workerGaps.length + data.integrationFailed.length} why="Last 7 days. Whatever happened then isn't in OpsX's evidence." fix="Check the OpsX worker and connections in Platform health." to="/admin/platform">
              <ul className="space-y-1 text-sm">
                {data.workerGaps.slice(0, 6).map((g) => <li key={g.from}>Worker stopped {clock(g.from)} to {clock(g.to)} <span className="text-muted-foreground">· {g.minutes} min</span></li>)}
                {data.integrationFailed.slice(0, 6).map((f) => <li key={f.customer + f.at}>Couldn't read {f.customer}'s Splunk around {clock(f.at)} <span className="text-muted-foreground">· {f.items} checks</span></li>)}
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
                {data.recorded.slice(0, 6).map((r) => <li key={r.id}>{r.name} <span className="text-muted-foreground">· {r.kind.replace("_", " ")} · {r.customer ?? "shared"}</span></li>)}
              </ul>
            </Category>
          </div>
        </>
      )}
    </TelemetryFrame>
  );
}
