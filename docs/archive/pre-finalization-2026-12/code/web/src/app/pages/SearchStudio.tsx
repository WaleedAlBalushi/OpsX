import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { Ban, Braces, CheckCircle2, Play, Plus, Search as SearchIcon, ShieldCheck, Square } from "lucide-react";
import { api } from "../../api";
import { useAuth } from "../../auth";
import { useScope } from "../../scope";
import { useLoad } from "../../ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { SidePanel } from "../panel";
import { EmptyNote, ErrorBlock, FilterChips, LoadingBlock, PageHeader, Section, V3Page, ViewTabs } from "../page";
import { agoText, StatusBadge, type Tone } from "../status";
import { Explain } from "../explain";

// Platforms › Search studio (Phase 3, ADR-0012). One question per view:
// Search: "What does this search return on each Splunk, right now?" · Library: "Which searches can we reuse, and which
// are approved?" · Macros: "What are this Splunk's macros, and who may change them?" · Runs: "What was searched, where,
// by whom, and what came back?" · Access: "Who may search which Splunk?"
// Results from several Splunks are always shown apart, each labelled with its Splunk. This is not federated search.

type Role = "viewer" | "engineer" | "soc_lead" | "admin";
type RunState = "queued" | "running" | "done" | "failed" | "refused" | "timeout" | "cancelled" | "interrupted";
interface Target {
  id: string; name: string; customer_id: string | null; customer: string | null; status: string | null; run_roles: string[]; environment: string;
  macro_write: boolean; macro_username: string | null; configured: boolean; canRun: boolean;
}
interface Targets { limits: { maxTargets: number; maxRows: number; maxSeconds: number; maxWindowHours: number; retentionDays: number }; targets: Target[] }
interface Param { name: string; label: string; type: "text" | "token" | "number" | "choice"; required: boolean; default: string | null; options?: string[]; help?: string }
interface LibRow {
  id: string; kind: "search" | "shortcut"; name: string; description: string; current_version: number; approved_version: number | null;
  approved_at: string | null; approved_override?: boolean; created_by_name: string; approved_by_name: string | null; spl: string; params: Param[]; earliest: string;
  latest: string; version_by: string; version_by_name: string; last_run_at: string | null; updated_at: string;
}
interface Run {
  id: string; batch_id: string; search_id: string | null; search_version: number | null; search_name: string | null; connection_id: string | null;
  connection_name: string; spl: string; params: Record<string, string>; expanded: string | null; macros: Array<{ stanza: string; app: string; hash: string }>;
  warnings: string[]; commands: string[]; earliest: string; latest: string; max_rows: number; state: RunState; result_count: number | null;
  rows_kept: number | null; capped: boolean; duration_ms: number | null; error: string | null; requester: string; requested_by: string;
  requested_at: string; started_at: string | null; finished_at: string | null; situation_ref: string | null; has_results: boolean;
  fields?: string[] | null; results?: Array<Record<string, unknown>> | null; resultsHidden?: boolean;
}

const STATE_TONE: Record<RunState, Tone> = { queued: "info", running: "info", done: "ok", failed: "bad", refused: "warn", timeout: "bad", cancelled: "unk", interrupted: "unk" };
const STATE_WORD: Record<RunState, string> = { queued: "Queued", running: "Running", done: "Done", failed: "Failed", refused: "Refused", timeout: "Timed out", cancelled: "Cancelled", interrupted: "Interrupted" };
const OPEN: RunState[] = ["queued", "running"];
const RANGES = [
  { key: "-15m", label: "15 min", hours: 0.25 },
  { key: "-1h", label: "1 h", hours: 1 },
  { key: "-4h", label: "4 h", hours: 4 },
  { key: "-24h", label: "24 h", hours: 24 },
  { key: "-7d", label: "7 days", hours: 168 },
];
const fieldCls = "rounded-md border bg-transparent px-2 py-1.5 text-sm";
const monoCls = "w-full rounded-md border bg-transparent px-2 py-1.5 font-mono text-[13px] leading-relaxed";

function useRole() {
  const me = useAuth().me;
  const role = (me?.user.role ?? "viewer") as Role;
  return { role, userId: me?.user.id ?? "", engineer: role !== "viewer", lead: role === "soc_lead" || role === "admin", admin: role === "admin" };
}

export function SearchStudioPage() {
  const { pathname } = useLocation();
  const view = pathname.replace(/\/$/, "").split("/")[3] ?? "search";
  const t = useLoad(() => api.get<Targets>("/splunk/search/targets"), []);
  const titles: Record<string, string> = {
    search: "Search on one or several Splunks",
    library: "Search library",
    macros: "Splunk macros",
    runs: "Search runs",
    access: "Who may search where",
  };
  return (
    <V3Page>
      <PageHeader title={titles[view] ?? titles.search} sub="Read-only searches through each Splunk's own connection. Results stay separate per Splunk; nothing is merged across environments." />
      <ViewTabs />
      <ErrorBlock error={t.error} what="the Splunk list" />
      {!t.data && !t.error && <LoadingBlock rows={6} />}
      {t.data && t.data.targets.length === 0 && (
        <EmptyNote title="No Splunk connected" action={<Button asChild variant="outline"><Link to="/connections">Connections</Link></Button>}>
          Search studio runs on the Splunk connections OpsX already has. Add one in Settings › Connections first.
        </EmptyNote>
      )}
      {t.data && t.data.targets.length > 0 && (
        <>
          {view === "search" && <SearchView t={t.data} />}
          {view === "library" && <LibraryView />}
          {view === "macros" && <MacrosView t={t.data} />}
          {view === "runs" && <RunsView />}
          {view === "access" && <AccessView t={t.data} reload={t.reload} />}
        </>
      )}
    </V3Page>
  );
}

// ---- Search ----------------------------------------------------------------------------------------------------------

interface CheckResult { ok: boolean; rendered: string; expanded?: string; macros?: Array<{ stanza: string; app: string }>; warnings?: string[]; commands?: string[]; reason: string | null; layer: string | null }

function SearchView({ t }: { t: Targets }) {
  const { engineer, role } = useRole();
  const [params, setParams] = useSearchParams();
  const lib = useLoad(() => api.get<LibRow[]>("/splunk/search/library"), []);
  const searches = (lib.data ?? []).filter((s) => s.kind === "search");
  const shortcuts = (lib.data ?? []).filter((s) => s.kind === "shortcut");
  const searchId = params.get("search") ?? "";
  const chosen = searches.find((s) => s.id === searchId) ?? null;
  // The exact version that will run (the approved one may differ from the newest draft, parameters included).
  const detail = useLoad(() => (searchId ? api.get<SearchDetail>(`/splunk/search/library/${searchId}`) : Promise.resolve(null)), [searchId]);
  const [useCurrent, setUseCurrent] = useState(false);
  const [spl, setSpl] = useState("");
  const [values, setValues] = useState<Record<string, string>>({});
  const [earliest, setEarliest] = useState("-1h");
  const [maxRows, setMaxRows] = useState(1000);
  const runnable = t.targets.filter((x) => x.canRun);
  const preset = params.get("connection");
  // The customer chosen in the header (S5): that customer's Splunks come first and are ticked; any other Splunk is
  // there to tick by hand. Permissions don't change: a Splunk your role can't search stays off.
  const { scope } = useScope();
  const ownFirst = (fromScope: string | null) => {
    if (preset && runnable.some((x) => x.id === preset)) return [preset];
    const own = fromScope ? runnable.filter((x) => x.customer_id === fromScope).map((x) => x.id) : [];
    if (own.length) return own.slice(0, t.limits.maxTargets);
    return runnable.length === 1 ? [runnable[0]!.id] : [];
  };
  const [picked, setPicked] = useState<string[]>(() => ownFirst(scope));
  useEffect(() => setPicked(ownFirst(scope)), [scope]); // eslint-disable-line react-hooks/exhaustive-deps
  const listed = scope ? [...t.targets.filter((x) => x.customer_id === scope), ...t.targets.filter((x) => x.customer_id !== scope)] : t.targets;
  const ownCount = scope ? t.targets.filter((x) => x.customer_id === scope).length : 0;
  const [check, setCheck] = useState<CheckResult | null>(null);
  const [busy, setBusy] = useState<"check" | "run" | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const batch = params.get("batch");
  const situation = params.get("situation");

  const version = chosen ? (useCurrent || !chosen.approved_version ? chosen.current_version : chosen.approved_version) : null;
  const ver = detail.data?.id === searchId ? (detail.data.versions.find((v) => v.version === version) ?? null) : null;

  // A library search brings its own time range and parameter defaults (from the version that will run).
  useEffect(() => {
    if (!ver) return;
    setEarliest(ver.earliest);
    setValues(Object.fromEntries((ver.params ?? []).map((p) => [p.name, p.default ?? ""])));
    setCheck(null);
  }, [searchId, ver?.version]); // eslint-disable-line react-hooks/exhaustive-deps

  const versionApproved = !!chosen && version === chosen.approved_version;
  const multiBlocked = picked.length > 1 && (!chosen || !versionApproved);
  const ranges = RANGES.filter((r) => r.hours <= t.limits.maxWindowHours);
  const body = () => ({
    ...(chosen ? { searchId: chosen.id, version: useCurrent ? "current" : "approved", params: values } : { spl }),
    earliest, latest: "now", maxRows, situationRef: situation || undefined,
  });
  const setParam = (k: string, v: string | null) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next);
  };
  const doCheck = async () => {
    setBusy("check");
    setErr(null);
    try {
      setCheck(await api.post<CheckResult>("/splunk/search/check", { ...body(), connectionId: picked[0] }));
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(null);
    }
  };
  const doRun = async () => {
    setBusy("run");
    setErr(null);
    try {
      const r = await api.post<{ batchId: string }>("/splunk/search/runs", { ...body(), targets: picked });
      setParam("batch", r.batchId);
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(null);
    }
  };
  const insert = (text: string) => {
    const el = area.current;
    const at = el?.selectionStart ?? spl.length;
    setSpl(spl.slice(0, at) + text + spl.slice(el?.selectionEnd ?? at));
  };
  const ready = engineer && picked.length > 0 && (chosen ? true : spl.trim().length > 0) && !multiBlocked;

  if (!engineer)
    return (
      <EmptyNote title="Viewers don't run searches">
        Engineers and above run searches, on the Splunks an admin allows for their role. You can browse the Library and see who may search where.
      </EmptyNote>
    );
  return (
    <div className="flex flex-col gap-[22px]">
      <div className="grid grid-cols-12 gap-[22px]">
        <Section className="col-span-12 xl:col-span-8" title="Search" description={chosen ? `OpsX search · v${version}${versionApproved ? " (approved)" : " (draft)"}` : "Ad-hoc SPL: read commands only, checked by Splunk's parser before it runs."}>
          <div className="flex flex-col gap-3">
            <label className="flex flex-col gap-1 text-sm">
              <span className="font-medium">From the library</span>
              <select className={cn(fieldCls, "h-9")} value={searchId} onChange={(e) => setParam("search", e.target.value || null)}>
                <option value="">Ad-hoc SPL (not saved)</option>
                {searches.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}{s.approved_version ? ` · approved v${s.approved_version}` : " · draft"}</option>
                ))}
              </select>
            </label>
            {chosen ? (
              <>
                {chosen.approved_version && chosen.current_version > chosen.approved_version && (
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={useCurrent} onChange={(e) => setUseCurrent(e.target.checked)} />
                    Use the newest draft (v{chosen.current_version}) instead of the approved v{chosen.approved_version}: one Splunk only
                  </label>
                )}
                <ErrorBlock error={detail.error} what="the search version" />
                {!ver && !detail.error && <LoadingBlock rows={2} />}
                {ver && <pre className="max-h-48 overflow-auto rounded-md border bg-card p-2 font-mono text-[13px] whitespace-pre-wrap">{ver.spl}</pre>}
                {ver && ver.params.length > 0 && (
                  <div className="grid gap-3 sm:grid-cols-2">
                    {ver.params.map((p) => (
                      <label key={p.name} className="flex flex-col gap-1 text-sm">
                        <span className="font-medium">{p.label}{p.required ? "" : " (optional)"}</span>
                        {p.type === "choice" ? (
                          <select className={cn(fieldCls, "h-9")} value={values[p.name] ?? ""} onChange={(e) => setValues({ ...values, [p.name]: e.target.value })}>
                            <option value="">Choose…</option>
                            {p.options?.map((o) => <option key={o}>{o}</option>)}
                          </select>
                        ) : (
                          <Input value={values[p.name] ?? ""} onChange={(e) => setValues({ ...values, [p.name]: e.target.value })} inputMode={p.type === "number" ? "decimal" : undefined} spellCheck={false} />
                        )}
                        <span className="text-xs text-muted-foreground">{p.help ?? { text: "Inserted as a quoted string.", token: "Letters, digits and _ . : * - / only.", number: "A number.", choice: "One of the listed values." }[p.type]}</span>
                      </label>
                    ))}
                  </div>
                )}
              </>
            ) : (
              <>
                <textarea ref={area} rows={6} value={spl} onChange={(e) => setSpl(e.target.value)} spellCheck={false} maxLength={20000} aria-label="SPL" placeholder="index=_internal sourcetype=splunkd log_level=ERROR | stats count by component" className={monoCls} />
                {shortcuts.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 text-sm">
                    <span className="text-muted-foreground">Insert an OpsX shortcut:</span>
                    {shortcuts.map((s) => (
                      <Button key={s.id} size="sm" variant="outline" title={s.spl} onClick={() => insert(s.spl)}>
                        <Braces /> {s.name}
                      </Button>
                    ))}
                  </div>
                )}
                <p className="text-xs text-muted-foreground"><Explain>{"Splunk macros (`name`) are expanded by OpsX with each Splunk's own definitions, then checked. OpsX shortcuts are plain text, not Splunk macros."}</Explain></p>
              </>
            )}
            <div className="flex flex-wrap items-end gap-4">
              <div className="flex flex-col gap-1 text-sm">
                <span className="font-medium">Time range (until now)</span>
                <FilterChips label="Time range" value={earliest} onChange={(k) => k && setEarliest(k)} options={ranges.map((r) => ({ key: r.key, label: r.label, count: 0 }))} />
                {!ranges.some((r) => r.key === earliest) && <span className="text-xs text-muted-foreground">From {earliest} (the search's own range)</span>}
              </div>
              <label className="flex flex-col gap-1 text-sm">
                <span className="font-medium">Rows to keep</span>
                <select className={cn(fieldCls, "h-9")} value={maxRows} onChange={(e) => setMaxRows(Number(e.target.value))}>
                  {[100, 1000, 5000].filter((n) => n <= t.limits.maxRows).map((n) => <option key={n} value={n}>{n.toLocaleString()}</option>)}
                </select>
              </label>
            </div>
            <p className="text-xs text-muted-foreground">
              Your role: at most {t.limits.maxWindowHours >= 168 ? "7 days" : `${t.limits.maxWindowHours} h`} per search{role === "engineer" ? "; join, transaction, append and similar heavy commands need a SOC lead" : ""}. Each search stops after {t.limits.maxSeconds} s.
            </p>
          </div>
        </Section>

        <Section className="col-span-12 xl:col-span-4" title="Where" description={`Up to ${t.limits.maxTargets} Splunks. Each one runs and answers on its own.`}>
          <ul className="flex flex-col gap-1.5">
            {listed.map((x, i) => (
              <li key={x.id}>
                {scope && i === ownCount && <p className="mt-2 mb-1 text-xs text-muted-foreground">{ownCount ? "Other Splunks: tick them yourself" : "This customer has no Splunk here. Other Splunks:"}</p>}
                <label className={cn("flex items-start gap-2 rounded-lg border bg-card px-3 py-2 text-sm", !x.canRun && "opacity-60")}>
                  <input
                    type="checkbox"
                    className="mt-1"
                    disabled={!x.canRun}
                    checked={picked.includes(x.id)}
                    onChange={(e) => setPicked(e.target.checked ? [...picked, x.id].slice(0, t.limits.maxTargets) : picked.filter((p) => p !== x.id))}
                  />
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{x.name}</span>
                    <span className="block text-xs text-muted-foreground">
                      {x.customer ?? "Shared"} · {x.environment}
                      {!x.canRun && " · your role can't search here"}
                      {x.status && x.status !== "ok" && x.status !== "partial" ? ` · connection ${x.status}` : ""}
                    </span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
          {runnable.length === 0 && <p className="mt-2 text-sm text-muted-foreground">No Splunk allows your role yet. An admin sets it in the Access view.</p>}
          {multiBlocked && (
            <p className="mt-2 text-sm text-status-warn">
              {chosen ? "Only an approved version runs on several Splunks at once." : "Ad-hoc SPL runs on one Splunk at a time. Save it in the Library and have it approved to run it on several."}
            </p>
          )}
          {situation && <p className="mt-2 text-xs text-muted-foreground">Runs will be listed on the situation you came from.</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            <Button variant="outline" disabled={!ready || busy !== null} onClick={() => void doCheck()} title={`Checks on ${t.targets.find((x) => x.id === picked[0])?.name ?? "the first Splunk"} without running`}>
              <ShieldCheck /> {busy === "check" ? "Checking…" : "Check"}
            </Button>
            <Button disabled={!ready || busy !== null} onClick={() => void doRun()}>
              <Play /> {busy === "run" ? "Starting…" : picked.length > 1 ? `Run on ${picked.length} Splunks` : "Run"}
            </Button>
          </div>
          <ErrorBlock error={err} what="the search" />
        </Section>
      </div>

      {check && <CheckBlock c={check} on={t.targets.find((x) => x.id === picked[0])?.name ?? ""} />}
      {batch && <BatchView batchId={batch} />}
    </div>
  );
}

function CheckBlock({ c, on }: { c: CheckResult; on: string }) {
  return (
    <Section title={c.ok ? "Check passed" : "Check refused"} description={`On ${on}, without running. ${c.ok ? "This is exactly what would run." : ""}`}>
      <div className="flex flex-col gap-2 text-sm">
        {!c.ok && <p role="alert" className="rounded-lg border border-status-bad/30 bg-status-bad/8 px-3 py-2">{c.reason}</p>}
        {c.expanded && <pre className="max-h-48 overflow-auto rounded-md border bg-card p-2 font-mono text-[13px] whitespace-pre-wrap">{c.expanded}</pre>}
        {c.macros && c.macros.length > 0 && <p className="text-muted-foreground">Macros used: {c.macros.map((m) => `${m.stanza} (${m.app})`).join(", ")}</p>}
        {c.commands && c.commands.length > 0 && <p className="text-muted-foreground">Commands Splunk parsed: {c.commands.join(", ")}</p>}
        {c.warnings?.map((w) => <p key={w} className="text-status-warn">{w}</p>)}
      </div>
    </Section>
  );
}

function BatchView({ batchId }: { batchId: string }) {
  const { userId, lead } = useRole();
  const b = useLoad(() => api.get<Run[]>(`/splunk/search/runs/batch/${batchId}`), [batchId]);
  const open = (b.data ?? []).some((r) => OPEN.includes(r.state));
  const [cancelErr, setCancelErr] = useState<unknown>(null);
  useEffect(() => {
    if (!open) return;
    const id = setInterval(() => b.reload(), 2000);
    return () => clearInterval(id);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const cancel = async () => {
    setCancelErr(null);
    try {
      await api.post(`/splunk/search/runs/batch/${batchId}/cancel`);
      b.reload();
    } catch (e) {
      setCancelErr(e);
    }
  };
  if (b.error) return <ErrorBlock error={b.error} what="the results" />;
  if (!b.data) return <LoadingBlock rows={4} />;
  const first = b.data[0]!;
  const mine = first.requested_by === userId;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-heading text-lg font-medium">
          Results · {first.search_name ? `${first.search_name} v${first.search_version}` : "Ad-hoc"} · {first.earliest} to {first.latest}
        </h2>
        {open && (mine || lead) && (
          <Button size="sm" variant="outline" onClick={() => void cancel()}>
            <Square /> Cancel the rest
          </Button>
        )}
      </div>
      <ErrorBlock error={cancelErr} what="cancelling" />
      {b.data.map((r) => <RunCard key={r.id} r={r} />)}
    </div>
  );
}

function RunCard({ r }: { r: Run }) {
  const [page, setPage] = useState(0);
  const per = 100;
  const rows = r.results ?? [];
  const fields = r.fields ?? [];
  const stale = r.finished_at && Date.now() - Date.parse(r.finished_at) > 15 * 60_000;
  return (
    <Section
      title={<span className="flex flex-wrap items-center gap-2">{r.connection_name} <StatusBadge tone={STATE_TONE[r.state]} label={STATE_WORD[r.state]} /></span>}
      description={
        r.finished_at
          ? `Read ${agoText(r.finished_at)}${stale ? " · older than 15 minutes, so not current" : ""}${r.duration_ms != null ? ` · ${(r.duration_ms / 1000).toFixed(1)} s` : ""}`
          : r.state === "running" ? "Running on Splunk…" : "Waiting for a free search slot on this Splunk…"
      }
    >
      <div className="flex flex-col gap-2 text-sm">
        {r.error && <p role={r.state === "done" ? undefined : "alert"} className={cn(r.state === "done" ? "text-muted-foreground" : "rounded-lg border border-status-bad/30 bg-status-bad/8 px-3 py-2")}>{r.error}</p>}
        {r.state === "done" && (
          <p>
            <b>{(r.result_count ?? 0).toLocaleString()}</b> result{r.result_count === 1 ? "" : "s"} from Splunk
            {r.capped ? ` · ${r.rows_kept?.toLocaleString()} kept (row or size limit)` : ""}
          </p>
        )}
        {r.warnings.map((w) => <p key={w} className="text-status-warn">{w}</p>)}
        {r.macros.length > 0 && <p className="text-xs text-muted-foreground">Macros on this Splunk: {r.macros.map((m) => `${m.stanza} (${m.app}, ${m.hash.slice(0, 8)})`).join(", ")}</p>}
        {r.expanded && (
          <details className="text-xs">
            <summary className="cursor-pointer text-muted-foreground">What ran</summary>
            <pre className="mt-1 max-h-40 overflow-auto rounded-md border bg-card p-2 font-mono whitespace-pre-wrap">{r.expanded}</pre>
          </details>
        )}
        {r.resultsHidden && <p className="text-muted-foreground">Results are shown only to people whose role may search this Splunk.</p>}
        {r.state === "done" && !r.resultsHidden && rows.length === 0 && <p className="text-muted-foreground">{r.has_results || r.results ? "No results." : "Results were cleared (kept 7 days)."}</p>}
        {rows.length > 0 && (
          <>
            <div className="max-h-[480px] overflow-auto rounded-lg border">
              <Table>
                <TableHeader>
                  <TableRow>{fields.map((f) => <TableHead key={f} className="font-mono text-xs">{f}</TableHead>)}</TableRow>
                </TableHeader>
                <TableBody>
                  {rows.slice(page * per, page * per + per).map((x, i) => (
                    <TableRow key={i}>
                      {fields.map((f) => (
                        <TableCell key={f} className="max-w-[420px] truncate font-mono text-xs" title={cell(x[f])}>{cell(x[f])}</TableCell>
                      ))}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            {rows.length > per && (
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <Button size="sm" variant="outline" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</Button>
                Rows {page * per + 1}–{Math.min(rows.length, page * per + per)} of {rows.length.toLocaleString()}
                <Button size="sm" variant="outline" disabled={(page + 1) * per >= rows.length} onClick={() => setPage(page + 1)}>Next</Button>
              </div>
            )}
          </>
        )}
      </div>
    </Section>
  );
}
const cell = (v: unknown) => (v == null ? "" : Array.isArray(v) ? v.join(", ") : typeof v === "object" ? JSON.stringify(v) : String(v));

// ---- Library ---------------------------------------------------------------------------------------------------------

function LibraryView() {
  const { engineer, lead, admin, userId } = useRole();
  const lib = useLoad(() => api.get<LibRow[]>("/splunk/search/library"), []);
  const [kind, setKind] = useState("");
  const [text, setText] = useState("");
  const [editing, setEditing] = useState<LibRow | "search" | "shortcut" | null>(null);
  const [viewing, setViewing] = useState<string | null>(null);
  const rows = (lib.data ?? []).filter((r) => (!kind || r.kind === kind) && (!text || `${r.name} ${r.description} ${r.spl}`.toLowerCase().includes(text.toLowerCase())));
  const waiting = (lib.data ?? []).filter((r) => r.kind === "search" && r.approved_version !== r.current_version).length;
  return (
    <Section
      title="OpsX searches and shortcuts"
      description="Saved in OpsX, not in Splunk. Every save is a new version; a SOC lead (not the author) approves a version before it runs on several Splunks."
      action={engineer ? (
        <div className="flex gap-2">
          <Button size="sm" onClick={() => setEditing("search")}><Plus /> New search</Button>
          <Button size="sm" variant="outline" onClick={() => setEditing("shortcut")}><Braces /> New shortcut</Button>
        </div>
      ) : undefined}
    >
      <ErrorBlock error={lib.error} what="the library" />
      {!lib.data && !lib.error && <LoadingBlock rows={4} />}
      {lib.data && (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <FilterChips
              label="Kind"
              value={kind}
              onChange={setKind}
              options={[
                { key: "search", label: "Searches", count: lib.data.filter((r) => r.kind === "search").length },
                { key: "shortcut", label: "OpsX shortcuts", count: lib.data.filter((r) => r.kind === "shortcut").length },
              ]}
            />
            <Input className="h-8 max-w-60" placeholder="Filter" value={text} onChange={(e) => setText(e.target.value)} aria-label="Filter the library" />
            {waiting > 0 && <span className="text-sm text-status-warn">{waiting} waiting for approval</span>}
          </div>
          {lib.data.length === 0 ? (
            <EmptyNote title="Nothing saved yet">Save a search you run often, with parameters for what changes (host, index, level). Shortcuts are snippets you insert into ad-hoc SPL.</EmptyNote>
          ) : rows.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing matches the filter.</p>
          ) : (
            <div className="grid gap-3 md:grid-cols-2 2xl:grid-cols-3">
              {rows.map((r) => (
                <div key={r.id} className="flex flex-col gap-2 rounded-xl border bg-card p-3">
                  <div className="flex items-start justify-between gap-2">
                    <button type="button" className="min-w-0 text-left font-medium hover:text-primary" onClick={() => setViewing(r.id)}>
                      <span className="block truncate">{r.name}</span>
                    </button>
                    {r.kind === "shortcut" ? (
                      <StatusBadge tone="info" label="OpsX shortcut" />
                    ) : r.approved_version === r.current_version ? (
                      <StatusBadge tone="ok" label={`Approved v${r.approved_version}${r.approved_override ? " · admin override" : ""}`} />
                    ) : (
                      <StatusBadge tone="warn" label={r.approved_version ? `v${r.current_version} draft · v${r.approved_version} approved` : `Draft v${r.current_version}`} />
                    )}
                  </div>
                  {r.description && <p className="line-clamp-2 text-sm text-muted-foreground">{r.description}</p>}
                  <pre className="line-clamp-3 overflow-hidden rounded-md bg-sidebar p-2 font-mono text-xs whitespace-pre-wrap">{r.spl}</pre>
                  <p className="text-xs text-muted-foreground">
                    v{r.current_version} by {r.version_by_name} · {r.params.length} parameter{r.params.length === 1 ? "" : "s"} · {r.last_run_at ? `last run ${agoText(r.last_run_at)}` : "never run"}
                  </p>
                  <div className="mt-auto flex flex-wrap gap-2">
                    {r.kind === "search" && engineer && (
                      <Button asChild size="sm"><Link to={`/splunk/search?search=${r.id}`}><SearchIcon /> Open in Search</Link></Button>
                    )}
                    {engineer && <Button size="sm" variant="outline" onClick={() => setEditing(r)}>Edit</Button>}
                    {r.kind === "search" && lead && r.approved_version !== r.current_version && (r.version_by !== userId || admin) && (
                      <ApproveButton id={r.id} version={r.current_version} own={r.version_by === userId} onDone={lib.reload} />
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
      {editing && <EditorPanel row={typeof editing === "string" ? null : editing} kind={typeof editing === "string" ? editing : editing.kind} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); lib.reload(); }} />}
      {viewing && <VersionsPanel id={viewing} onClose={() => setViewing(null)} onChanged={lib.reload} />}
    </Section>
  );
}

/** Approve a version. Your own version (admins only) goes through an explicit Admin Override with a reason (ADR-0013). */
function ApproveButton({ id, version, own = false, onDone }: { id: string; version: number; own?: boolean; onDone: () => void }) {
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [confirm, setConfirm] = useState(false);
  const send = async () => {
    setBusy(true);
    setErr(null);
    try {
      await api.post(`/splunk/search/library/${id}/approve`, own ? { version, override: true, reason: reason.trim() } : { version });
      onDone();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };
  if (own && open)
    return (
      <div className="flex w-full flex-col gap-2 rounded-lg border border-status-warn/40 bg-status-warn/5 p-2 text-sm">
        <p className="text-xs text-muted-foreground"><Explain>{"Your own version: recorded as an Admin Override, not an independent approval. It runs on several Splunks only in permitted environments (lab by default)."}</Explain></p>
        <Input placeholder="Reason (at least 10 characters)" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} />
        <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} /> I approve my own v{version} with Admin Override</label>
        <div className="flex gap-2">
          <Button size="sm" disabled={busy || !confirm || reason.trim().length < 10} onClick={() => void send()}>Approve with Admin Override</Button>
          <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
        </div>
        <ErrorBlock error={err} what="the approval" />
      </div>
    );
  return (
    <>
      <Button size="sm" variant="outline" disabled={busy} onClick={() => (own ? setOpen(true) : void send())}>
        <CheckCircle2 /> {own ? `Approve v${version} (Admin Override)` : `Approve v${version}`}
      </Button>
      <ErrorBlock error={err} what="the approval" />
    </>
  );
}

function EditorPanel({ row, kind, onClose, onSaved }: { row: LibRow | null; kind: "search" | "shortcut"; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(row?.name ?? "");
  const [description, setDescription] = useState(row?.description ?? "");
  const [spl, setSpl] = useState(row?.spl ?? "");
  const [earliest, setEarliest] = useState(row?.earliest ?? "-1h");
  const [params, setParams] = useState<Param[]>(row?.params ?? []);
  const [note, setNote] = useState("");
  const [err, setErr] = useState<unknown>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const used = useMemo(() => [...new Set([...spl.matchAll(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g)].map((m) => m[1]!))], [spl]);
  const missing = used.filter((u) => !params.some((p) => p.name === u));
  const setP = (i: number, patch: Partial<Param>) => setParams(params.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      const payload = { kind, name, description, spl, params, earliest, latest: "now", note: note || undefined };
      const r = row ? await api.post<{ warnings: string[] }>(`/splunk/search/library/${row.id}/versions`, payload) : await api.post<{ warnings: string[] }>("/splunk/search/library", payload);
      if (r.warnings.length) setWarnings(r.warnings);
      onSaved();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <SidePanel open onClose={onClose} title={row ? `Edit ${row.name}` : kind === "search" ? "New OpsX search" : "New OpsX shortcut"} description={row ? `Saving makes v${row.current_version + 1}. ${row.approved_version ? `v${row.approved_version} stays approved until someone approves the new one.` : ""}` : kind === "shortcut" ? "A text snippet for the editor. It's not a Splunk macro and runs nothing by itself." : "Use {{name}} where a value changes, and declare it below."}>
      <div className="flex flex-col gap-3 text-sm">
        <label className="flex flex-col gap-1"><span className="font-medium">Name</span><Input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} /></label>
        <label className="flex flex-col gap-1"><span className="font-medium">What it answers</span><textarea rows={2} className={fieldCls} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={1000} /></label>
        <label className="flex flex-col gap-1"><span className="font-medium">SPL</span><textarea rows={7} className={monoCls} value={spl} onChange={(e) => setSpl(e.target.value)} spellCheck={false} maxLength={20000} /></label>
        {kind === "search" && (
          <>
            <div className="flex flex-col gap-1">
              <span className="font-medium">Default time range</span>
              <FilterChips label="Default time range" value={earliest} onChange={(k) => k && setEarliest(k)} options={RANGES.map((r) => ({ key: r.key, label: r.label, count: 0 }))} />
            </div>
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <span className="font-medium">Parameters</span>
                <Button size="sm" variant="outline" onClick={() => setParams([...params, { name: missing[0] ?? "", label: "", type: "token", required: true, default: null }])}><Plus /> Add</Button>
              </div>
              {missing.length > 0 && <p className="text-status-warn">Used but not declared: {missing.map((m) => `{{${m}}}`).join(", ")}</p>}
              {params.map((p, i) => (
                <div key={i} className="grid grid-cols-2 gap-2 rounded-lg border bg-card p-2 sm:grid-cols-4">
                  <Input aria-label="Parameter name" placeholder="name" value={p.name} onChange={(e) => setP(i, { name: e.target.value })} className="font-mono" />
                  <Input aria-label="Label" placeholder="Label" value={p.label} onChange={(e) => setP(i, { label: e.target.value })} />
                  <select aria-label="Type" className={cn(fieldCls, "h-9")} value={p.type} onChange={(e) => setP(i, { type: e.target.value as Param["type"] })}>
                    <option value="token">token</option><option value="text">text (quoted)</option><option value="number">number</option><option value="choice">choice</option>
                  </select>
                  <Input aria-label="Default" placeholder="default (optional)" value={p.default ?? ""} onChange={(e) => setP(i, { default: e.target.value || null })} />
                  {p.type === "choice" && (
                    <Input className="col-span-2 sm:col-span-3" aria-label="Options" placeholder="options, comma separated" value={(p.options ?? []).join(",")} onChange={(e) => setP(i, { options: e.target.value.split(",").map((s) => s.trim()).filter(Boolean) })} />
                  )}
                  <div className="col-span-2 flex items-center gap-3 sm:col-span-1">
                    <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={p.required} onChange={(e) => setP(i, { required: e.target.checked })} /> required</label>
                    <Button size="sm" variant="ghost" onClick={() => setParams(params.filter((_, j) => j !== i))}>Remove</Button>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
        <label className="flex flex-col gap-1"><span className="font-medium">What changed (optional)</span><Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} /></label>
        {warnings.map((w) => <p key={w} className="text-status-warn">{w}</p>)}
        <ErrorBlock error={err} what="saving" />
        <div className="flex gap-2">
          <Button disabled={busy || !name.trim() || !spl.trim()} onClick={() => void save()}>{busy ? "Saving…" : row ? `Save v${row.current_version + 1}` : "Save"}</Button>
          <Button variant="outline" onClick={onClose}>Close</Button>
        </div>
      </div>
    </SidePanel>
  );
}

interface SearchDetail extends Omit<LibRow, "spl" | "params"> {
  archived: boolean;
  created_by: string;
  versions: Array<{ version: number; spl: string; params: Param[]; earliest: string; latest: string; note: string | null; created_at: string; created_by: string; created_by_name: string }>;
}
function VersionsPanel({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const { lead, admin, userId } = useRole();
  const s = useLoad(() => api.get<SearchDetail>(`/splunk/search/library/${id}`), [id]);
  const [err, setErr] = useState<unknown>(null);
  const archive = async () => {
    setErr(null);
    try {
      await api.post(`/splunk/search/library/${id}/archive`);
      onChanged();
      onClose();
    } catch (e) {
      setErr(e);
    }
  };
  const d = s.data;
  return (
    <SidePanel open onClose={onClose} title={d?.name ?? "Search"} description={d ? `${d.kind === "shortcut" ? "OpsX shortcut" : "OpsX search"} · created by ${d.created_by_name}${d.approved_version ? ` · v${d.approved_version} approved by ${d.approved_by_name} ${agoText(d.approved_at)}` : ""}` : undefined}>
      <ErrorBlock error={s.error} what="the search" />
      {!d && !s.error && <LoadingBlock rows={4} />}
      {d && (
        <div className="flex flex-col gap-3 text-sm">
          {d.description && <p>{d.description}</p>}
          {d.versions.map((v) => (
            <div key={v.version} className="rounded-xl border bg-card p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium">v{v.version}{v.version === d.approved_version ? " · approved" : ""}</span>
                <span className="text-xs text-muted-foreground">{v.created_by_name} · {agoText(v.created_at)}</span>
              </div>
              {v.note && <p className="text-xs text-muted-foreground">{v.note}</p>}
              <pre className="mt-2 max-h-48 overflow-auto rounded-md bg-sidebar p-2 font-mono text-xs whitespace-pre-wrap">{v.spl}</pre>
              <p className="mt-1 text-xs text-muted-foreground">{v.earliest} to {v.latest}{v.params.length ? ` · ${v.params.map((p) => `${p.name} (${p.type})`).join(", ")}` : ""}</p>
              {d.kind === "search" && lead && v.version !== d.approved_version && (v.created_by !== userId || admin) && (
                <div className="mt-2"><ApproveButton id={d.id} version={v.version} own={v.created_by === userId} onDone={() => { s.reload(); onChanged(); }} /></div>
              )}
              {d.kind === "search" && lead && !admin && v.created_by === userId && v.version !== d.approved_version && <p className="mt-1 text-xs text-muted-foreground">You wrote this version, so another SOC lead or admin approves it.</p>}
            </div>
          ))}
          <ErrorBlock error={err} what="archiving" />
          {!d.archived && (d.created_by === userId || lead) && <div><Button size="sm" variant="outline" onClick={() => void archive()}><Ban /> Archive</Button></div>}
        </div>
      )}
    </SidePanel>
  );
}

// ---- Macros ----------------------------------------------------------------------------------------------------------

interface Macro {
  stanza: string; name: string; arity: number; app: string; owner: string; sharing: string; args: string[]; definition: string; iseval: boolean;
  disabled: boolean; validation: string | null; errormsg: string | null; description: string | null; readPerms: string[]; writePerms: string[];
  canWrite: boolean; updated: string | null; hash: string;
}
interface Policy { decision: "allow" | "approve" | "deny"; approvals: number; reason: string }
interface MacroList {
  splunk: { id: string; name: string; environment: string }; readAt: string; error: string | null; macros: Macro[];
  changes: { enabled: boolean; actions: Array<{ id: string; label: string; verb: string; risk: string; policy: Policy }> };
}

function MacrosView({ t }: { t: Targets }) {
  const { admin, engineer } = useRole();
  const [params, setParams] = useSearchParams();
  const readable = t.targets.filter((x) => x.canRun || admin);
  const id = params.get("connection") && readable.some((x) => x.id === params.get("connection")) ? params.get("connection")! : (readable[0]?.id ?? "");
  const m = useLoad(() => (id ? api.get<MacroList>(`/splunk/search/macros/${id}`) : Promise.resolve(null)), [id]);
  const [text, setText] = useState("");
  const [app, setApp] = useState("");
  const [editing, setEditing] = useState<{ verb: string; macro: Macro | null } | null>(null);
  if (!engineer) return <EmptyNote title="Engineers and above read macros">Macros are read from each Splunk on request, by people whose role may search it.</EmptyNote>;
  if (!readable.length) return <EmptyNote title="No Splunk allows your role">An admin allows roles per Splunk in the Access view; macros are read on the Splunks you may search.</EmptyNote>;
  const d = m.data;
  const apps = d ? [...new Set(d.macros.map((x) => x.app))].sort() : [];
  const rows = (d?.macros ?? []).filter((x) => (!app || x.app === app) && (!text || `${x.stanza} ${x.definition} ${x.description ?? ""}`.toLowerCase().includes(text.toLowerCase())));
  const stale = d && Date.now() - Date.parse(d.readAt) > 15 * 60_000;
  return (
    <Section
      title="Native Splunk macros"
      description={d ? `Read from ${d.splunk.name} ${agoText(d.readAt)}${stale ? " · older than 15 minutes, so not current" : ""}. Ownership and permissions are Splunk's; OpsX shows them and never changes them.` : "Read from Splunk on request."}
      action={
        <div className="flex flex-wrap items-center gap-2">
          <select aria-label="Splunk" className={cn(fieldCls, "h-8")} value={id} onChange={(e) => setParams({ connection: e.target.value })}>
            {readable.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
          <Button size="sm" variant="outline" onClick={m.reload}>Read again</Button>
          {d?.changes.enabled && <Button size="sm" onClick={() => setEditing({ verb: "create", macro: null })}><Plus /> New macro</Button>}
        </div>
      }
    >
      <ErrorBlock error={m.error} what="the macros" />
      {!d && !m.error && <LoadingBlock rows={5} />}
      {d && (
        <div className="flex flex-col gap-3">
          {d.error && <p role="alert" className="rounded-lg border border-status-warn/40 bg-status-warn/10 px-3 py-2 text-sm">Splunk didn't list its macros: {d.error}. The list below is empty because it couldn't be read, not because there are none.</p>}
          {!d.changes.enabled && <p className="text-sm text-muted-foreground"><Explain>{"Read-only here: no macro-change token is stored for this Splunk. An admin can add one in the Access view (owner decision, ADR-0012)."}</Explain></p>}
          {!d.error && (
            <div className="flex flex-wrap items-center gap-3">
              <Input className="h-8 max-w-60" placeholder="Filter" value={text} onChange={(e) => setText(e.target.value)} aria-label="Filter macros" />
              <select aria-label="App" className={cn(fieldCls, "h-8")} value={app} onChange={(e) => setApp(e.target.value)}>
                <option value="">All apps ({d.macros.length})</option>
                {apps.map((a) => <option key={a} value={a}>{a}</option>)}
              </select>
            </div>
          )}
          {!d.error && d.macros.length === 0 && <p className="text-sm text-muted-foreground">This Splunk has no macros OpsX's account can read.</p>}
          <div className="grid gap-3 lg:grid-cols-2">
            {rows.map((x) => (
              <div key={`${x.app}/${x.owner}/${x.stanza}`} className={cn("flex flex-col gap-1.5 rounded-xl border bg-card p-3 text-sm", x.disabled && "opacity-70")}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono font-medium">`{x.stanza}`</span>
                  <span className="flex gap-1">
                    {x.disabled && <StatusBadge tone="unk" label="Disabled" />}
                    {x.iseval && <StatusBadge tone="warn" label="Eval macro" />}
                  </span>
                </div>
                {x.description && <p className="text-muted-foreground">{x.description}</p>}
                <pre className="max-h-32 overflow-auto rounded-md bg-sidebar p-2 font-mono text-xs whitespace-pre-wrap">{x.definition}</pre>
                <p className="text-xs text-muted-foreground">
                  App {x.app} · owner {x.owner} · shared {x.sharing || "?"}{x.args.length ? ` · args ${x.args.join(", ")}` : ""}
                  {" · "}read {x.readPerms.join(", ") || "—"} · write {x.writePerms.join(", ") || "—"}
                  {x.validation ? " · has a validation rule" : ""}
                </p>
                {d.changes.enabled && !x.iseval && (
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" variant="outline" onClick={() => setEditing({ verb: "update", macro: x })}>Change</Button>
                    <Button size="sm" variant="outline" onClick={() => setEditing({ verb: x.disabled ? "enable" : "disable", macro: x })}>{x.disabled ? "Enable" : "Disable"}</Button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
      {editing && d && <MacroPanel splunkId={id} list={d} verb={editing.verb} macro={editing.macro} onClose={() => setEditing(null)} />}
    </Section>
  );
}

interface MacroPreview {
  action: string; label: string; risk: string; target: { splunk: string; environment: string; app: string; owner: string; stanza: string };
  current: Macro | null; state_hash: string; precondition: string | null; diff: Array<{ field: string; before: string | null; after: string }>; policy: Policy;
}
function MacroPanel({ splunkId, list, verb, macro, onClose }: { splunkId: string; list: MacroList; verb: string; macro: Macro | null; onClose: () => void }) {
  const navigate = useNavigate();
  const action = list.changes.actions.find((a) => a.verb === verb)!;
  const [app, setApp] = useState(macro?.app ?? "search");
  const [stanza, setStanza] = useState(macro?.stanza ?? "");
  const [definition, setDefinition] = useState(macro?.definition ?? "");
  const [args, setArgs] = useState((macro?.args ?? []).join(", "));
  const [description, setDescription] = useState(macro?.description ?? "");
  const [note, setNote] = useState("");
  const [preview, setPreview] = useState<MacroPreview | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const key = useMemo(() => crypto.randomUUID(), []);
  const body = () => ({
    action: action.id, app, owner: macro?.owner, stanza: stanza.trim(),
    ...(verb === "create" || verb === "update" ? { definition, args: args.split(",").map((s) => s.trim()).filter(Boolean), description, validation: macro?.validation ?? "", errormsg: macro?.errormsg ?? "" } : {}),
  });
  const doPreview = async () => {
    setBusy(true);
    setErr(null);
    try {
      setPreview(await api.post<MacroPreview>(`/splunk/search/macros/${splunkId}/preview`, body()));
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };
  const request = async () => {
    if (!preview) return;
    setBusy(true);
    setErr(null);
    try {
      await api.post(`/splunk/search/macros/${splunkId}/operations`, { ...body(), stateHash: preview.state_hash, idempotencyKey: key, note: note.trim() || undefined });
      navigate("/aws/operations");
    } catch (e) {
      setErr(e);
      setBusy(false);
    }
  };
  const editable = verb === "create" || verb === "update";
  return (
    <SidePanel open onClose={onClose} title={`${action.label}${macro ? `: ${macro.stanza}` : ""}`} description={`On ${list.splunk.name} (${list.splunk.environment}). Previewed now; nothing changes until someone else approves it and OpsX reads the result back.`}>
      <div className="flex flex-col gap-3 text-sm">
        {editable && (
          <>
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="flex flex-col gap-1"><span className="font-medium">App</span><Input value={app} onChange={(e) => { setApp(e.target.value); setPreview(null); }} disabled={verb !== "create"} /></label>
              <label className="flex flex-col gap-1"><span className="font-medium">Name (with (n) for n arguments)</span><Input className="font-mono" value={stanza} onChange={(e) => { setStanza(e.target.value); setPreview(null); }} disabled={verb !== "create"} placeholder="my_macro(1)" /></label>
            </div>
            <label className="flex flex-col gap-1"><span className="font-medium">Arguments (comma separated)</span><Input className="font-mono" value={args} onChange={(e) => { setArgs(e.target.value); setPreview(null); }} /></label>
            <label className="flex flex-col gap-1"><span className="font-medium">Definition (use $arg$)</span><textarea rows={5} className={monoCls} value={definition} onChange={(e) => { setDefinition(e.target.value); setPreview(null); }} spellCheck={false} maxLength={10000} /></label>
            <label className="flex flex-col gap-1"><span className="font-medium">Description</span><Input value={description} onChange={(e) => { setDescription(e.target.value); setPreview(null); }} maxLength={500} /></label>
          </>
        )}
        {verb === "create" && <p className="text-xs text-muted-foreground">Created in the app as shared with that app (owner "nobody"). Splunk's default permissions apply; change them in Splunk.</p>}
        {!preview && <div><Button variant="outline" disabled={busy || (editable && (!stanza.trim() || !definition.trim()))} onClick={() => void doPreview()}>{busy ? "Reading…" : "Preview"}</Button></div>}
        {preview && (
          <>
            <div className="rounded-xl border bg-card p-3">
              <div className="text-xs text-muted-foreground">Target</div>
              <div className="font-mono font-medium">`{preview.target.stanza}`</div>
              <div className="text-muted-foreground">{preview.target.splunk} · app {preview.target.app} · owner {preview.target.owner} · {preview.target.environment}</div>
            </div>
            {preview.precondition ? (
              <p role="alert" className="rounded-lg border border-status-bad/30 bg-status-bad/8 px-3 py-2">{preview.precondition}</p>
            ) : preview.diff.length === 0 ? (
              <p className="text-muted-foreground">Nothing would change.</p>
            ) : (
              preview.diff.map((c) => (
                <div key={c.field}>
                  <div className="font-medium">{c.field}</div>
                  {c.before !== null && <pre className="rounded-md bg-status-bad/8 p-2 font-mono text-xs whitespace-pre-wrap line-through decoration-status-bad/60">{c.before || "(empty)"}</pre>}
                  <pre className="mt-1 rounded-md bg-status-ok/10 p-2 font-mono text-xs whitespace-pre-wrap">{c.after || "(empty)"}</pre>
                </div>
              ))
            )}
            <p className={cn(preview.policy.decision === "deny" ? "text-status-bad" : "text-muted-foreground")}><b className="text-foreground">Risk {preview.risk}.</b> {preview.policy.reason}</p>
            <label className="flex flex-col gap-1"><span className="font-medium">Why (shown to approvers)</span><textarea rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} className={fieldCls} /></label>
            <div className="flex gap-2">
              <Button disabled={busy || !!preview.precondition || preview.policy.decision === "deny" || preview.diff.length === 0} onClick={() => void request()}>
                {busy ? "Requesting…" : "Request (goes for approval)"}
              </Button>
              <Button variant="outline" onClick={() => setPreview(null)}>Edit again</Button>
            </div>
          </>
        )}
        <ErrorBlock error={err} what="the macro change" />
      </div>
    </SidePanel>
  );
}

// ---- Runs ------------------------------------------------------------------------------------------------------------

function RunsView() {
  const { engineer } = useRole();
  const [mine, setMine] = useState(false);
  const r = useLoad(() => (engineer ? api.get<Run[]>(`/splunk/search/runs${mine ? "?mine=true" : ""}`) : Promise.resolve([] as Run[])), [mine, engineer]);
  if (!engineer) return <EmptyNote title="Engineers and above see search runs">Runs record what was searched, where and by whom.</EmptyNote>;
  const batches = new Map<string, Run[]>();
  for (const x of r.data ?? []) batches.set(x.batch_id, [...(batches.get(x.batch_id) ?? []), x]);
  return (
    <Section
      title="Recent runs"
      description="Newest first, 200 at most. Each row is one batch; each Splunk in it answered separately. Results are kept 7 days, the record of the run stays."
      action={<label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} /> Only mine</label>}
    >
      <ErrorBlock error={r.error} what="the runs" />
      {!r.data && !r.error && <LoadingBlock rows={5} />}
      {r.data && r.data.length === 0 && <EmptyNote title="No searches run yet">Runs appear here once someone runs a search in the Search view.</EmptyNote>}
      <ul className="flex flex-col gap-2">
        {[...batches.entries()].map(([id, runs]) => {
          const f = runs[0]!;
          return (
            <li key={id}>
              <Link to={`/splunk/search?batch=${id}${f.search_id ? `&search=${f.search_id}` : ""}`} className="flex flex-col gap-1.5 rounded-xl border bg-card p-3 text-sm hover:border-primary/50">
                <span className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">{f.search_name ? `${f.search_name} v${f.search_version}` : <span className="font-mono text-xs">{f.spl.slice(0, 90)}{f.spl.length > 90 ? "…" : ""}</span>}</span>
                  <span className="text-xs text-muted-foreground">{f.requester} · {agoText(f.requested_at)} · {f.earliest} to {f.latest}</span>
                </span>
                <span className="flex flex-wrap gap-1.5">
                  {runs.map((x) => (
                    <StatusBadge key={x.id} tone={STATE_TONE[x.state]} label={`${x.connection_name}: ${STATE_WORD[x.state]}${x.state === "done" ? ` · ${x.result_count ?? 0}` : ""}`} />
                  ))}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </Section>
  );
}

// ---- Access ----------------------------------------------------------------------------------------------------------

function AccessView({ t, reload }: { t: Targets; reload: () => void }) {
  const { admin } = useRole();
  return (
    <Section title="Who may search which Splunk" description="Separate from seeing a Splunk: nobody runs searches on it until an admin allows roles here. Viewers never run searches. Seeing results needs the same permission.">
      <div className="grid gap-3 lg:grid-cols-2">
        {t.targets.map((x) => <AccessCard key={x.id} x={x} admin={admin} onDone={reload} />)}
      </div>
    </Section>
  );
}

function AccessCard({ x, admin, onDone }: { x: Target; admin: boolean; onDone: () => void }) {
  const [roles, setRoles] = useState(x.run_roles);
  const [env, setEnv] = useState(x.environment);
  const [token, setToken] = useState("");
  const [user, setUser] = useState("");
  const [showToken, setShowToken] = useState(false);
  const [check, setCheck] = useState<{ ok: boolean; username?: string; roles?: string[]; adminAllObjects?: boolean; error?: string } | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const dirty = roles.slice().sort().join() !== x.run_roles.slice().sort().join() || env !== x.environment;
  const act = async (f: () => Promise<unknown>) => {
    setBusy(true);
    setErr(null);
    try {
      await f();
      onDone();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-2 rounded-xl border bg-card p-3 text-sm">
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium">{x.name}</span>
        <span className="text-xs text-muted-foreground">{x.customer ?? "Shared"}</span>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-muted-foreground">May run searches:</span>
        {(["engineer", "soc_lead", "admin"] as const).map((r) => (
          <label key={r} className="flex items-center gap-1">
            <input type="checkbox" disabled={!admin} checked={roles.includes(r)} onChange={(e) => setRoles(e.target.checked ? [...roles, r] : roles.filter((y) => y !== r))} />
            {r.replace("_", " ")}
          </label>
        ))}
        {!roles.length && <span className="text-xs text-muted-foreground">(nobody)</span>}
      </div>
      <label className="flex items-center gap-2">
        <span className="text-muted-foreground">Environment (for macro-change risk):</span>
        <select disabled={!admin} className={cn(fieldCls, "h-8")} value={env} onChange={(e) => setEnv(e.target.value)}>
          {["production", "staging", "test", "lab"].map((e) => <option key={e}>{e}</option>)}
        </select>
      </label>
      {admin && dirty && <div><Button size="sm" disabled={busy} onClick={() => void act(() => api.put(`/splunk/search/access/${x.id}`, { runRoles: roles, environment: env }))}>Save access</Button></div>}
      <div className="border-t pt-2">
        <p>
          Macro changes: {x.macro_write ? <b>token stored{x.macro_username ? ` (${x.macro_username})` : ""}</b> : <span className="text-muted-foreground">off (no token)</span>}
        </p>
        {admin && (
          <div className="mt-1 flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => setShowToken(!showToken)}>{x.macro_write ? "Replace token" : "Add token"}</Button>
            {x.macro_write && (
              <>
                <Button size="sm" variant="outline" disabled={busy} onClick={async () => { setErr(null); try { setCheck(await api.post(`/splunk/search/access/${x.id}/macro-token/check`)); } catch (e) { setErr(e); } }}>Check token</Button>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => void act(() => api.del(`/splunk/search/access/${x.id}/macro-token`))}>Remove token</Button>
              </>
            )}
          </div>
        )}
        {showToken && admin && (
          <div className="mt-2 flex flex-col gap-2">
            <p className="text-xs text-muted-foreground"><Explain>{"A separate Splunk token, never the read connector's. Splunk requires admin_all_objects to add a macro stanza through its REST API, so store one only if the owner agrees. It's encrypted, never shown again and never logged."}</Explain></p>
            <Input type="password" autoComplete="off" placeholder="Splunk authentication token" value={token} onChange={(e) => setToken(e.target.value)} />
            <Input placeholder="Splunk user it belongs to (optional, for the record)" value={user} onChange={(e) => setUser(e.target.value)} />
            <div><Button size="sm" disabled={busy || !token.trim()} onClick={() => void act(async () => { await api.put(`/splunk/search/access/${x.id}/macro-token`, { token, username: user || undefined }); setToken(""); setShowToken(false); })}>Store token</Button></div>
          </div>
        )}
        {check && (
          <p className={cn("mt-1 text-xs", check.ok ? "text-muted-foreground" : "text-status-bad")}>
            {check.ok ? `Splunk user ${check.username} · roles ${check.roles?.join(", ")} · ${check.adminAllObjects ? "has admin_all_objects (can create)" : "no admin_all_objects: creating macros will be refused"}` : check.error}
          </p>
        )}
      </div>
      <ErrorBlock error={err} what="the access change" />
    </div>
  );
}
