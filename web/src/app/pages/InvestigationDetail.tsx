import { useEffect, useState, type ReactNode } from "react";
import { Link, useLocation, useParams, useSearchParams } from "react-router-dom";
import { ChevronRight, Download, Network, FileText, RefreshCw, Wrench } from "lucide-react";
import { RelatedPanel, SavedEvidence, type Evidence } from "./ConfigLinks";
import { api } from "../../api";
import { useAuth } from "../../auth";
import { useLoad } from "../../ui";
import { firstSentence, readResult } from "../../facts";
import { healthMeaningOf } from "../../meaning";
import { SIDE_LABEL, type CauseOption, type CauseSide, type SeenBeforeData } from "../../pages/Known";
import type { IssueData } from "../../pages/IssueWhy";
import { LEVEL_LABEL, ref, type Situation } from "../../pages/Situations";
import { downloadCsv } from "../../pages/Reports";
import { LineChart } from "../charts";
import { BeforeAfterV3, CauseFormV3, CauseMapV3, EvidenceLanesV3, ObservedV3, SeenBeforeV3 } from "../investigation-parts";
import { ImpactSection } from "./Topology";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { EmptyNote, ErrorBlock, LinkTabs, LoadingBlock, Meter, PageHeader, Section, V3Page, MoreLink } from "../page";
import { ago, agoText, StatusBadge, StatusIcon, toneOf, type Tone } from "../status";
import { useCrumb } from "../crumbs";
import { openReport } from "../report/generate";
import type { Block } from "../report/model";
import { useAllTabs, useReportFacts, type ReportFacts } from "../report/source";

// Investigation detail pages (V3).
// Alarm (/issues/:id): "Why is this not Healthy, what did OpsX already check, and what next?" GET /api/issues/:id.
// Situation (/issues/situations/:id): "What is the probable root cause of these alarms, what does it harm, what was
// ruled out, and has it recovered?" GET /api/situations/:id, /api/issues/:root, /api/issues/:root/volume.
// Writes (engineers and up): acknowledge, assign, merge, split, notes, confirmed cause, re-run the read-only
// investigation. Causes come from explicit rules, never AI, and stay hypotheses until an engineer confirms them.
// Evidence lanes, before/after, cause map, seen before and the cause form are V3 parts (../investigation-parts.tsx);
// the impact diagram is the Topology Impact view's own section.

const at = (iso: string | null | undefined, tz?: string) =>
  iso ? new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", ...(tz ? { timeZone: tz } : {}) }) : "—";
const cap = (s: string) => (s ? `${s[0]!.toUpperCase()}${s.slice(1)}` : s);
const EVIDENCE: Record<string, string> = {
  fresh: "Fresh",
  stale: "Stale",
  empty: "Empty result",
  integration_failed: "Integration failed",
  not_configured: "Not configured",
  never_observed: "Never observed",
};
const STEP_TONE: Record<string, Tone> = { fail: "bad", warn: "warn", ok: "ok", skip: "unk" };
const STEP_WORD: Record<string, string> = { fail: "Supports the problem", warn: "Worth a look", ok: "Not observed", skip: "Couldn't check" };

function Fig({ label, value, note }: { label: string; value: ReactNode; note?: string }) {
  return (
    <div className="rounded-lg border px-3 py-2">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="font-heading text-lg font-medium text-foreground tabular-nums">{value}</dd>
      {note && <dd className="text-xs text-muted-foreground">{note}</dd>}
    </div>
  );
}

/** A read-only check OpsX ran: what it found, in one line; detail and the query fold out. */
function Finding({ name, state, word, short, more, query }: { name: string; state: string; word?: string; short: string; more?: ReactNode; query?: string }) {
  const tone = STEP_TONE[state] ?? "unk";
  const body = (
    <span className="flex min-w-0 flex-1 items-start gap-2.5 text-left">
      <StatusIcon tone={tone} className="mt-0.5" />
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-baseline gap-x-2">
          <span className="text-sm font-medium text-foreground">{name}</span>
          <span className="text-xs text-muted-foreground">{word ?? STEP_WORD[state] ?? state}</span>
        </span>
        <span className="block text-sm text-muted-foreground">{short}</span>
      </span>
    </span>
  );
  if (!more && !query) return <li className="px-5 py-2.5">{body}</li>;
  return (
    <li>
      <Collapsible>
        <CollapsibleTrigger className="group/f flex w-full items-start gap-2 px-5 py-2.5 transition-colors hover:bg-accent">
          {body}
          <ChevronRight className="mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform duration-(--dur-2) group-data-[state=open]/f:rotate-90" />
        </CollapsibleTrigger>
        <CollapsibleContent>
          <div className="space-y-2 px-5 pb-3 pl-12 text-sm">
            {more && <div className="text-muted-foreground">{more}</div>}
            {query && <code className="block overflow-x-auto rounded-md bg-muted/50 p-2 font-mono text-xs whitespace-pre-wrap">{query}</code>}
          </div>
        </CollapsibleContent>
      </Collapsible>
    </li>
  );
}

/**
 * The first page of a problem's report: what is confirmed, what is only suspected, what nobody knows, the impact and
 * what to check next. Each line says which of the three it is, and nothing is worked out here that OpsX didn't record.
 */
function problemFacts(s: Detail, r: RootIssue | null): ReportFacts {
  const a = s.analysis;
  const tz = r?.issue.timezone ?? undefined;
  const inv = r?.issue.investigation ?? null;
  const failed = (inv?.steps ?? []).filter((x) => x.state === "fail" && !x.offPath);
  const blind = (inv?.steps ?? []).filter((x) => x.state === "skip");
  const findings: Block[] = [
    { k: "finding", status: "confirmed", text: r?.issue.explanation ?? s.title, basis: `First failed check ${at(r?.firstFailed ?? s.opened_at, tz)}${r?.lastEvent ? ` · last event received ${at(r.lastEvent, tz)}` : ""}` },
    ...failed.map((x): Block => ({ k: "finding", status: "confirmed", text: `${x.name}: ${firstSentence(x.detail)}`, basis: `Read-only check, ran ${at(inv!.ranAt, tz)}` })),
    s.cause
      ? { k: "finding", status: "confirmed", text: `Cause: ${s.cause}`, basis: "Confirmed by an engineer" }
      : { k: "finding", status: "suspected", text: `Cause: ${a.cause ? cap(a.cause) : "not worked out yet"}`, basis: a.cause ? "From explicit rules on the evidence below, not proven" : undefined },
    ...(a.unknown ?? []).map((u): Block => ({ k: "finding", status: "unknown", text: u })),
    ...blind.map((x): Block => ({ k: "finding", status: "unknown", text: `${x.name}: couldn't be checked`, basis: firstSentence(x.detail) })),
  ];
  return {
    title: s.title,
    kind: "Problem report",
    customerId: s.customer_id,
    customer: s.customer_name ?? null,
    resource: r?.issue.subject?.replace("|", " · ") ?? s.connection_name ?? null,
    timeZone: tz,
    period: `${at(s.opened_at, tz)} to ${s.closed_at ? `${at(s.closed_at, tz)} (recovery verified)` : "now, still open"}`,
    filters: [],
    summary: { text: s.closed_at ? "Recovered, verified by healthy checks" : `Open for ${ago(s.opened_at)}: ${s.members.length} alarm${s.members.length === 1 ? "" : "s"}`, s: s.closed_at ? "ok" : toneOf(s.condition), sub: ref(s.id) },
    before: () => [
      { title: "Findings", blocks: findings },
      ...(inv?.next?.length && !s.closed_at ? [{ title: "Recommended next checks", note: "Suggested by the playbook that ran. Not done yet.", blocks: [{ k: "list" as const, items: inv.next }] }] : []),
    ],
  };
}

// ---------------------------------------------------------------------------------------------------------------
// One alarm

export function AlarmPage() {
  const { id = "" } = useParams();
  const role = useAuth().me?.user.role;
  const canAct = role === "admin" || role === "soc_lead" || role === "engineer";
  const { data, error, reload } = useLoad(() => api.get<IssueData>(`/issues/${id}`), [id]);
  useCrumb(data?.label);
  useReportFacts(
    data
      ? {
          title: data.issue.title,
          kind: "Alarm report",
          customerId: data.issue.customer_id,
          customer: data.issue.customer_name ?? null,
          resource: data.issue.subject?.replace("|", " · ") ?? null,
          timeZone: data.issue.timezone ?? undefined,
          period: `${at(data.issue.opened_at, data.issue.timezone ?? undefined)} to ${data.issue.closed_at ? `${at(data.issue.closed_at, data.issue.timezone ?? undefined)} (recovery verified)` : "now, still open"}`,
          filters: [],
          before: () => [
            {
              title: "Findings",
              blocks: [
                { k: "finding", status: "confirmed", text: data.issue.explanation, basis: `First failed check ${at(data.firstFailed ?? data.issue.opened_at, data.issue.timezone ?? undefined)}` },
                ...(data.issue.investigation?.conclusion ? [{ k: "finding" as const, status: "suspected" as const, text: data.issue.investigation.conclusion, basis: `Automatic read-only investigation, ran ${at(data.issue.investigation.ranAt, data.issue.timezone ?? undefined)}` }] : []),
                ...(data.issue.evidence !== "fresh" ? [{ k: "finding" as const, status: "unknown" as const, text: `The latest evidence is not fresh (${data.issue.evidence.replace(/_/g, " ")}), so the current state may differ.` }] : []),
              ],
            },
          ],
        }
      : null,
  );
  const [busy, setBusy] = useState(false);
  const [actError, setActError] = useState<unknown>(null);
  if (error) return <V3Page><ErrorBlock error={error} what="this alarm" /></V3Page>;
  if (!data) return <V3Page><LoadingBlock rows={8} /></V3Page>;
  const i = data.issue;
  const inv = i.investigation;
  const tz = i.timezone ?? undefined;
  const closed = !!i.closed_at;
  const tone: Tone = closed ? "ok" : i.healthy_streak > 0 ? "info" : toneOf(i.condition);
  const stateLabel = closed ? "Verified recovery" : i.healthy_streak > 0 ? "Recovering" : undefined;
  const grouped = data.situation && data.situation.members > 1 ? data.situation : null;
  const reading = readResult({
    kind: i.kind,
    condition: closed ? "healthy" : i.condition,
    evidence: i.evidence,
    detail: i.detail as Record<string, unknown>,
    value: i.expected_value,
    late_minutes: i.late_minutes,
    explanation: i.explanation,
  });
  // Problems first, then what to look at, then what was ruled out.
  const ORDER: Record<string, number> = { fail: 0, warn: 1, skip: 2, ok: 3 };
  const steps = [...(inv?.steps ?? [])]
    .sort((a, b) => ORDER[a.offPath ? "warn" : a.state]! - ORDER[b.offPath ? "warn" : b.state]!)
    .map((st) => {
      // Splunk's own log: only patterns on the data path can explain missing data; the rest is folded.
      if (st.name === "Splunk's own log" && inv?.log) {
        const top = inv.log.top;
        const on = top.filter((p) => p.onPath);
        const off = top.filter((p) => p.onPath === false);
        return {
          name: st.name,
          state: on.length ? "warn" : "ok",
          short: on.length
            ? `${on.length} error pattern${on.length > 1 ? "s" : ""} on the data path near the start: ${on.map((p) => p.area).join(", ")}`
            : top.length
              ? `Nothing on the data path. ${off.length} unrelated pattern${off.length > 1 ? "s" : ""} (${[...new Set(off.map((p) => p.area))].join(", ")}).`
              : "No errors near the start.",
          more: top.length ? (
            <div className="space-y-1.5">
              {top.map((p) => (
                <div key={p.id}>
                  <span className="font-medium text-foreground">{p.area} · {p.component} ×{p.count}</span>
                  {p.onPath === false && <span> · not on the data path</span>}
                  <div className="font-mono text-xs">{p.pattern}</div>
                </div>
              ))}
              {inv.log.connectionId && <Link className="text-primary hover:underline" to={`/splunk/${inv.log.connectionId}?tab=diagnostics&range=1d`}>Open Splunk logs →</Link>}
            </div>
          ) : undefined,
          query: st.query,
        };
      }
      const short = firstSentence(st.detail);
      return {
        name: st.name,
        // A finding that cannot explain this problem is worth a look, never "the problem".
        state: st.offPath && st.state === "fail" ? "warn" : st.state,
        word: st.offPath ? "Unrelated" : undefined,
        short: st.offPath ? `${short} Not on the data path.` : short,
        more: st.detail.length > short.length + 2 ? st.detail : undefined,
        query: st.query,
      };
    });
  const act = async (path: string) => {
    setBusy(true);
    setActError(null);
    try {
      await api.post(path);
      reload();
    } catch (e) {
      setActError(e);
    } finally {
      setBusy(false);
    }
  };
  const change = `/changes/new?${new URLSearchParams({ issueId: i.id, title: i.title, ...(i.customer_id ? { customerId: i.customer_id } : {}) })}`;
  const impactLink = i.customer_id ? `/topology/impact?customer=${i.customer_id}&issue=${i.id}` : "/topology";
  const timeline: Array<{ what: string; when: string; tone?: Tone }> = [
    { what: "Last event seen", when: at(data.lastEvent, tz), tone: "bad" },
    { what: "First failed check", when: at(data.firstFailed, tz), tone: "warn" },
    { what: "Detected by OpsX", when: at(i.opened_at, tz), tone: "bad" },
    { what: "Investigation done", when: at(inv?.ranAt ?? null, tz), tone: "info" },
    ...(i.notified_at ? [{ what: "Leads notified", when: at(i.notified_at, tz) }] : []),
    ...(i.acknowledged_at ? [{ what: "Acknowledged", when: at(i.acknowledged_at, tz), tone: "info" as Tone }] : []),
    // The expectation was changed while this alarm was open (e.g. a new licence limit).
    ...data.events
      .filter((e) => e.action === "issue.expectation_changed")
      .map((e) => ({ what: `Expected value changed ${e.detail?.from ?? "?"} → ${e.detail?.to ?? "?"}${i.unit ? ` ${i.unit}` : ""} · ${e.actor_label}`, when: at(e.at, tz) })),
    { what: "Verified recovery", when: closed ? at(i.closed_at, tz) : i.healthy_streak ? `${i.healthy_streak} of 3 checks` : "—", tone: closed ? ("ok" as Tone) : undefined },
  ];
  const limitPct = reading.limit ? Math.min(100, (reading.limit.value / Math.max(reading.limit.scale ?? Math.max(reading.limit.value, reading.limit.limit) * 1.1, 1e-9)) * 100) : null;
  return (
    <V3Page>
      <PageHeader
        eyebrow={`${i.customer_name ?? `Shared · ${i.connection_name ?? "Splunk"}`} · ${data.label}`}
        title={reading.verdict}
        tone={tone}
        sub={
          <>
            {i.subject && <span className="font-mono">{i.subject.replace("|", " · ")}</span>}
            {i.subject ? " · " : ""}Evidence {(EVIDENCE[i.evidence] ?? i.evidence).toLowerCase()} · last checked {at(i.last_seen_at, tz)}
          </>
        }
        actions={
          canAct && (
            <>
              {grouped ? (
                <Button asChild><Link to={`/issues/situations/${grouped.id}`}>Open situation ({grouped.members} alarms)</Link></Button>
              ) : (
                !i.acknowledged_at && !closed && <Button disabled={busy} onClick={() => act(`/situations/${i.id}/acknowledge`)}>Acknowledge</Button>
              )}
              {grouped && !i.acknowledged_at && !closed && <Button variant="outline" disabled={busy} onClick={() => act(`/situations/${i.id}/acknowledge`)}>Acknowledge</Button>}
              <Button variant="outline" asChild><Link to={change}><Wrench /> Request a change</Link></Button>
              <Button variant="outline" asChild><Link to={impactLink}><Network /> See the impact</Link></Button>
            </>
          )
        }
      />
      <ErrorBlock error={actError} what="the action" />
      <Section title={<span className="flex items-center gap-2"><StatusBadge condition={closed ? "healthy" : i.condition} tone={tone} label={stateLabel} /> What OpsX measured</span>}>
        <div className="space-y-4">
          {reading.facts.length > 0 && (
            <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {reading.facts.map((f) => <Fig key={f.label} label={f.label} value={f.value} note={f.note} />)}
            </dl>
          )}
          {reading.limit && limitPct !== null && (
            <div className="space-y-1">
              <div className="relative">
                <Meter percent={limitPct} tone={closed ? "ok" : tone === "unk" ? "unk" : tone === "info" ? "info" : tone} label={reading.limit.label} />
                {/* The approved limit, so a bar past it reads as past it whatever the scale. */}
                <span
                  aria-hidden
                  title={`Limit ${reading.limit.limit} ${reading.limit.unit}`}
                  className="absolute -top-1 h-3.5 w-0.5 rounded bg-foreground/80"
                  style={{ left: `${Math.min(100, (reading.limit.limit / (reading.limit.scale ?? Math.max(reading.limit.value, reading.limit.limit) * 1.1)) * 100)}%` }}
                />
              </div>
              <p className="text-xs text-muted-foreground">{reading.limit.label} · the mark is the approved limit</p>
            </div>
          )}
          {!closed && (grouped?.cause || inv) && (
            <div className="rounded-xl border border-hypothesis/35 bg-hypothesis/8 px-3.5 py-3 text-sm">
              <div className="mb-1 inline-flex rounded-md border border-hypothesis/35 bg-hypothesis/10 px-1.5 py-0.5 text-[11.5px] font-medium text-hypothesis">Probable cause · not confirmed</div>
              {grouped?.cause ? `${cap(grouped.cause)}.` : firstSentence(inv!.conclusion)}
            </div>
          )}
          {grouped && (
            <p className="text-sm text-muted-foreground">
              One of {grouped.members} alarms in <Link to={`/issues/situations/${grouped.id}`} className="text-foreground hover:underline">{grouped.title}</Link>
              {grouped.root_issue_id === i.id ? " · this alarm is its probable root cause" : ""}
            </p>
          )}
          {!closed && data.situation?.seen_before ? (
            <SeenBeforeV3 data={data.situation.seen_before as SeenBeforeData} framed />
          ) : null}
        </div>
      </Section>
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
        <div className="flex min-w-0 flex-col gap-5 xl:col-span-2">
          <Section
            title="What OpsX checked"
            description={inv ? `Automatic investigation "${inv.title}" · read-only · ran ${at(inv.ranAt, tz)}` : "Not investigated yet"}
            action={canAct && <Button size="sm" variant="outline" disabled={busy} onClick={() => act(`/issues/${i.id}/investigate`)}><RefreshCw className={cn(busy && "animate-spin")} /> {busy ? "Running…" : "Re-run"}</Button>}
            flush
          >
            {steps.length ? (
              <ul className="divide-y border-t">{steps.map((s) => <Finding key={s.name} {...s} />)}</ul>
            ) : (
              <p className="px-5 text-sm text-muted-foreground">No steps recorded.</p>
            )}
            <p className="px-5 pt-3 text-xs text-muted-foreground">Not observed means the check didn't find it in the period it read. It doesn't prove it can't happen.</p>
          </Section>
          <ObservedV3 d={data} />
        </div>
        <div className="flex min-w-0 flex-col gap-5">
          <Section title="Impact" description={data.sameCause > 0 ? `${data.sameCause} more alarm${data.sameCause === 1 ? "" : "s"} in the same situation` : undefined}>
            {data.impact.length ? (
              <ul className="space-y-2 text-sm">
                {data.impact.map((m) => (
                  <li key={m.who} className="flex items-start justify-between gap-3">
                    <span className="min-w-0">{m.who}</span>
                    <span className={cn("text-right text-xs", m.effect === "harmed" || m.effect === "broken" ? "text-status-bad" : m.effect === "at risk" ? "text-status-warn" : "text-muted-foreground")}>
                      {m.effect} · {m.note}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">No other check depends on this one.</p>
            )}
          </Section>
          {/* IA restructure S4: what is related, from the investigation this alarm belongs to. */}
          {data.situation?.id && <RelatedPanel situationId={data.situation.id} />}
          <Section title="Timeline">
            <ol className="relative space-y-3 border-l pl-4">
              {timeline.map((e) => (
                <li key={e.what} className="relative text-sm">
                  <span aria-hidden className={cn("absolute top-1.5 -left-[21px] size-2.5 rounded-full border-2 border-card", e.tone === "bad" ? "bg-status-bad" : e.tone === "warn" ? "bg-status-warn" : e.tone === "ok" ? "bg-status-ok" : e.tone === "info" ? "bg-status-info" : "bg-muted-foreground/60")} />
                  <span className="block text-foreground">{e.what}</span>
                  <span className="text-xs text-muted-foreground tabular-nums">{e.when}</span>
                </li>
              ))}
            </ol>
          </Section>
          <Section title="Suggested next checks">
            {inv?.next?.length ? (
              <ol className="list-decimal space-y-1 pl-5 text-sm">{inv.next.map((n) => <li key={n}>{n}</li>)}</ol>
            ) : (
              <p className="text-sm text-muted-foreground">Run the investigation to get suggestions.</p>
            )}
          </Section>
        </div>
      </div>
      {data.map && <CauseMapV3 m={data.map} />}
    </V3Page>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// One situation

interface Detail extends Situation {
  merged_into: string | null;
  /** Operations taken for this problem (a Splunk restart from its Control view, ADR-0011). */
  actions?: Array<{ id: string; number: number; action: string; target_kind: string; resource_name: string | null; status: string; requested_at: string; finished_at: string | null; error: string | null; requester: string }>;
  /** Searches run from this problem in Search studio (ADR-0012). */
  /** Configuration and file excerpts saved from the explorers (Phase 4). */
  evidence?: Evidence[];
  searches?: Array<{ id: string; batch_id: string; search_name: string | null; connection_name: string; state: string; result_count: number | null; requested_at: string; finished_at: string | null; requester: string }>;
  others: Array<{ id: string; title: string }>;
  causes: CauseOption[];
}
interface RootIssue {
  issue: {
    id: string;
    title: string;
    explanation: string;
    evidence: string;
    expected_value: number | null;
    unit: string | null;
    kind: string | null;
    subject: string | null;
    timezone?: string | null;
    healthy_streak: number;
    recovery_needed: number;
    notified_at: string | null;
    closed_at: string | null;
    investigation: {
      title: string;
      ranAt?: string;
      conclusion?: string;
      next?: string[];
      steps: Array<{ name: string; state: "ok" | "warn" | "fail" | "skip"; detail: string; query?: string; offPath?: boolean }>;
    } | null;
  };
  lastEvent: string | null;
  firstFailed: string | null;
  map: IssueData["map"];
  changes: Array<{ id: string; title: string; status: string; requested_at: string }>;
}
interface VolumeData {
  points: Array<{ start: string; count: number }> | null;
  band?: { low: number; high: number };
  source?: string;
}
const VIEWS = [
  { key: "understand", label: "Understand", q: "What happened?" },
  { key: "evidence", label: "Evidence", q: "What proves the problem exists?" },
  { key: "investigate", label: "Investigate", q: "What might be causing it?" },
  { key: "impact", label: "Impact", q: "What is affected?" },
  { key: "recovery", label: "Recovery", q: "Has the failed condition recovered?" },
] as const;

export function SituationPage() {
  const { id = "" } = useParams();
  const { pathname } = useLocation();
  const [params] = useSearchParams();
  const role = useAuth().me?.user.role;
  const canAct = role === "admin" || role === "soc_lead" || role === "engineer";
  const { data: s, error, reload } = useLoad(() => api.get<Detail>(`/situations/${id}`), [id]);
  useCrumb(s?.title);
  const rootId = s?.root_issue_id ?? s?.members[0]?.id ?? null;
  const root = useLoad(() => (rootId ? api.get<RootIssue>(`/issues/${rootId}`) : Promise.resolve(null)), [rootId]);
  const volume = useLoad(() => (rootId ? api.get<VolumeData>(`/issues/${rootId}/volume?hours=24`) : Promise.resolve({ points: null } as VolumeData)), [rootId]);
  const [picked, setPicked] = useState<string[]>([]);
  const [splitError, setSplitError] = useState<unknown>(null);
  const asked = params.get("tab") ?? params.get("view");
  const view = VIEWS.some((v) => v.key === asked) ? asked! : "understand";
  // A report holds every view, so it loses nothing. ?print=1 opens it as soon as the problem is read.
  const all = useAllTabs();
  const ready = !!s && !!root.data;
  const asked1 = params.get("print") === "1";
  useEffect(() => {
    if (asked1 && ready) openReport();
  }, [asked1, ready]);
  useReportFacts(s ? problemFacts(s, root.data ?? null) : null);
  if (!s)
    return (
      <V3Page>
          <ErrorBlock error={error} what="this situation" />
        {!error && <LoadingBlock rows={8} />}
      </V3Page>
    );
  const a = s.analysis;
  const open = s.members.filter((m) => !m.closed_at);
  const r = root.data;
  const inv = r?.issue.investigation ?? null;
  const needed = r?.issue.recovery_needed ?? 3;
  const streak = r?.issue.healthy_streak ?? 0;
  const stage = s.closed_at ? 3 : streak > 0 ? 2 : inv ? 1 : 0;
  const show = (k: string) => all || view === k;
  const split = async () => {
    setSplitError(null);
    try {
      await api.post<{ id: string }>(`/situations/${s.id}/split`, { issueIds: picked });
      setPicked([]);
      reload();
    } catch (err) {
      setSplitError(err);
    }
  };
  const timeline = [
    { t: r?.lastEvent, what: "Last event received", tone: "bad" as Tone },
    { t: r?.firstFailed, what: "First failed check", tone: "warn" as Tone },
    { t: s.opened_at, what: "Problem opened and grouped", tone: "bad" as Tone },
    { t: inv?.ranAt, what: `Playbook finished: ${inv?.title ?? ""}`, tone: "info" as Tone },
    { t: r?.issue.notified_at, what: "Team notified", tone: undefined },
    { t: s.acknowledged_at, what: `Acknowledged by ${s.acknowledged_by_name ?? "an engineer"}`, tone: "info" as Tone },
    ...(r?.changes ?? []).map((c) => ({ t: c.requested_at, what: `Change requested: ${c.title}`, tone: "info" as Tone })),
    ...s.notes.map((n) => ({ t: n.created_at, what: `${n.author ?? "Note"}: ${n.text}`, tone: undefined })),
    { t: s.closed_at, what: "Recovery verified", tone: "ok" as Tone },
  ]
    .filter((e): e is { t: string; what: string; tone: Tone | undefined } => !!e.t)
    .sort((x, y) => new Date(x.t).getTime() - new Date(y.t).getTime());
  const exportCsv = () =>
    downloadCsv(`investigation-${ref(s.id)}.csv`, [
      ...s.members.map((m) => ({ type: "alarm", name: m.title, state: m.condition, at: m.opened_at, detail: m.closed_at ? `closed ${m.closed_at}` : "open" })),
      ...(inv?.steps ?? []).map((st) => ({ type: "finding", name: st.name, state: st.state, at: inv?.ranAt ?? "", detail: st.detail })),
      ...timeline.map((e) => ({ type: "timeline", name: e.what, state: "", at: e.t, detail: "" })),
    ]);
  const topologyLink = s.customer_id ? `/topology/impact?customer=${s.customer_id}${rootId ? `&issue=${rootId}` : ""}` : "/topology";
  const changeLink = `/changes/new?${new URLSearchParams({ issueId: rootId ?? "", title: s.title, ...(s.customer_id ? { customerId: s.customer_id } : {}) })}`;
  const resource = r?.issue.subject?.replace("|", " · ") ?? s.title;
  // What supports it never repeats what happened: the explanation is already shown above.
  const confirms = (a.evidence ?? []).filter((e) => !e.startsWith("Checked, nothing found") && e !== r?.issue.explanation).slice(0, 3);
  const next = inv?.next?.slice(0, 3) ?? [];
  // A Splunk health problem is said in plain words first. The Splunk wording stays below it.
  const plain = !r?.issue.kind ? healthMeaningOf(r?.issue.explanation ?? s.title) : null;
  const points = volume.data?.points ?? null;
  const tone: Tone = s.closed_at ? "ok" : toneOf(s.condition);
  const tabTo = (k: string) => `${pathname}?tab=${k}`;
  return (
    <V3Page>
      <PageHeader
        eyebrow={`${s.customer_name ?? s.connection_name ?? "Shared Splunk"} · ${ref(s.id)} · ${LEVEL_LABEL[a.level ?? s.root_level ?? ""] ?? "Level not known"}`}
        title={s.title}
        tone={tone}
        sub={`${resource} · ${s.closed_at ? `started ${at(s.opened_at)}, recovered ${at(s.closed_at)}` : `open for ${ago(s.opened_at)}`} · ${s.members.length} alarm${s.members.length === 1 ? "" : "s"}`}
        actions={
          <>
            {!s.closed_at && rootId && canAct && <Button variant="outline" size="sm" asChild><Link to={changeLink}><Wrench /> Request a change</Link></Button>}
            <Button variant="outline" size="sm" asChild><Link to={topologyLink}><Network /> Topology</Link></Button>
            <Button variant="outline" size="sm" onClick={exportCsv}><Download /> CSV</Button>
            <Button variant="outline" size="sm" onClick={() => openReport()}><FileText /> Report</Button>
          </>
        }
      />
      {s.merged_into && (
        <p className="rounded-lg border px-4 py-2 text-sm">Merged into <Link className="text-primary hover:underline" to={`/issues/situations/${s.merged_into}`}>{ref(s.merged_into)}</Link>.</p>
      )}
      {s.closed_at && !s.merged_into && a.closedBy !== "verified" && (
        <div className="flex gap-2 rounded-lg border border-status-warn/40 bg-status-warn/8 px-4 py-2 text-sm">
          <StatusIcon tone="warn" className="mt-0.5" />
          <span>Closed, <strong>not a verified recovery</strong>: {a.closedBy === "removed" ? "its alarms were removed with their connection." : "its checks are no longer watched."}</span>
        </div>
      )}
      <div data-no-report>
        <LinkTabs label="Investigation views" tabs={VIEWS.map((v) => ({ label: v.key === "recovery" ? `Recovery · ${s.closed_at ? "verified" : `${streak} of ${needed}`}` : v.label, to: tabTo(v.key), active: v.key === view }))} />
        <p className="mt-2 text-sm text-muted-foreground">{VIEWS.find((v) => v.key === view)?.q} These are views of one problem; open them in any order.</p>
      </div>

      {show("understand") && (
        <div data-no-report className="grid grid-cols-1 gap-5 xl:grid-cols-3">
          <div className="grid min-w-0 grid-cols-1 gap-5 md:grid-cols-2 xl:col-span-2">
            <Section title="What happened?">
              <div className="space-y-3 text-sm">
                {plain && <p className="font-medium text-foreground">{plain}. No effect on data arriving has been shown unless the evidence says so.</p>}
                <p>{r?.issue.explanation ?? s.title}</p>
                <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
                  {(
                    [
                      ["Customer", s.customer_id ? <Link className="hover:underline" to={`/customers/${s.customer_id}`}>{s.customer_name}</Link> : (s.connection_name ?? "Shared Splunk")],
                      ["Affected", resource],
                      ["Started", at(r?.firstFailed ?? s.opened_at)],
                      ["Last event received", r?.lastEvent ? at(r.lastEvent) : null],
                      ["Approved limit", r?.issue.expected_value != null ? `${r.issue.expected_value} ${r.issue.unit ?? ""}` : null],
                      ["Evidence", r?.issue.evidence ? (EVIDENCE[r.issue.evidence] ?? r.issue.evidence) : null],
                    ] as Array<[string, ReactNode]>
                  )
                    .filter(([, v]) => v != null)
                    .map(([k, v]) => (
                      <div key={k} className="contents">
                        <dt className="text-muted-foreground">{k}</dt>
                        <dd className="min-w-0 break-words">{v}</dd>
                      </div>
                    ))}
                </dl>
              </div>
            </Section>
            <Section title="What supports it?">
              <div className="space-y-3 text-sm">
                {confirms.length ? <ul className="list-disc space-y-1 pl-5">{confirms.map((e) => <li key={e}>{firstSentence(e)}</li>)}</ul> : <p className="text-muted-foreground">The failed check itself. No further supporting observation recorded.</p>}
                <div className={cn("rounded-xl border px-3.5 py-3", s.cause ? "border-status-ok/35 bg-status-ok/8" : "border-hypothesis/35 bg-hypothesis/8")}>
                  <div className={cn("mb-1 inline-flex rounded-md border px-1.5 py-0.5 text-[11.5px] font-medium", s.cause ? "border-status-ok/35 text-status-ok" : "border-hypothesis/35 bg-hypothesis/10 text-hypothesis")}>{s.cause ? "Cause · confirmed by an engineer" : "Suspected cause · not proven"}</div>
                  {s.cause ?? (a.cause ? cap(a.cause) : "Not worked out yet")}
                </div>
              </div>
            </Section>
            <Section title="What remains unknown?">
              {(a.unknown ?? []).length ? <ul className="list-disc space-y-1 pl-5 text-sm">{(a.unknown ?? []).map((u) => <li key={u}>{u}</li>)}</ul> : <p className="text-sm text-muted-foreground">Nothing flagged. That doesn't mean everything is known.</p>}
            </Section>
            <Section title="What should I check next?">
              <div className="space-y-3">
                {next.length ? <ol className="list-decimal space-y-1 pl-5 text-sm">{next.map((n) => <li key={n}>{n}</li>)}</ol> : <p className="text-sm text-muted-foreground">No suggested check yet. Start with the findings.</p>}
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" asChild><Link to={tabTo("investigate")}>See the findings</Link></Button>
                  <Button size="sm" variant="outline" asChild><Link to={tabTo("evidence")}>See the evidence</Link></Button>
                </div>
              </div>
            </Section>
          </div>
          <div><WorkOnIt s={s} reload={reload} /></div>
        </div>
      )}

      {show("evidence") && (
        <div className="flex flex-col gap-5">
          <SavedEvidence items={s.evidence ?? []} />
          {(points?.length ?? 0) > 0 && (
            <Section title="Events received around the start" description={`Events per 5 minutes · ${volume.data?.source ?? "Splunk"}`}>
              <LineChart
                label="Events received over 24 hours, with the problem start marked"
                unit="events"
                height={200}
                series={[{ name: "Events", tone: "primary", points: (points ?? []).map((p) => ({ t: new Date(p.start).getTime(), v: p.count })) }]}
                marker={{ t: new Date(r?.lastEvent ?? s.opened_at).getTime(), label: "Stopped" }}
                limits={volume.data?.band ? [{ value: volume.data.band.low, label: "Normal low", tone: "unk" }] : []}
              />
            </Section>
          )}
          {rootId && <EvidenceLanesV3 issueId={rootId} />}
          <Section
            title={`Alarms (${s.members.length})`}
            description="Each alarm keeps its own full evidence."
            action={canAct && open.length > 1 && !s.closed_at && <Button size="sm" variant="outline" disabled={!picked.length || picked.length === open.length} onClick={split}>Split {picked.length || ""} into a new situation</Button>}
            flush
          >
            <div className="px-5"><ErrorBlock error={splitError} what="the split" /></div>
            <Table>
              <TableHeader>
                <TableRow>
                  {canAct && open.length > 1 && !s.closed_at && <TableHead className="w-10 pl-5"><span className="sr-only">Pick</span></TableHead>}
                  <TableHead className={cn(!(canAct && open.length > 1 && !s.closed_at) && "pl-5")}>Alarm</TableHead>
                  <TableHead>Role</TableHead>
                  <TableHead>Condition</TableHead>
                  <TableHead className="pr-5">Opened</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {s.members.map((m) => (
                  <TableRow key={m.id} data-state={picked.includes(m.id) ? "selected" : undefined}>
                    {canAct && open.length > 1 && !s.closed_at && (
                      <TableCell className="pl-5">
                        {!m.closed_at && (
                          <input type="checkbox" className="size-4 accent-(--primary)" aria-label={`Pick ${m.title}`} checked={picked.includes(m.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, m.id] : picked.filter((x) => x !== m.id))} />
                        )}
                      </TableCell>
                    )}
                    <TableCell className={cn("max-w-96 whitespace-normal", !(canAct && open.length > 1 && !s.closed_at) && "pl-5")}>
                      <Link to={`/issues/${m.id}`} className="hover:underline">{m.title}</Link>
                      {m.pinned && <span className="text-xs text-muted-foreground"> · placed by a person</span>}
                    </TableCell>
                    <TableCell className="text-sm">{m.id === s.root_issue_id ? "Probable root cause" : (a.chain?.find((c) => c.issueId === m.id)?.levelLabel ?? "Effect")}</TableCell>
                    <TableCell><StatusBadge condition={m.closed_at ? "healthy" : m.condition} /></TableCell>
                    <TableCell className="pr-5 text-sm tabular-nums">{at(m.opened_at)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Section>
        </div>
      )}

      {show("investigate") && (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
          <div className="flex min-w-0 flex-col gap-5 xl:col-span-2">
            <Section title="Automated findings" description={inv ? `Automatic investigation "${inv.title}", read-only, ran ${at(inv.ranAt)}` : "Not investigated yet"} flush>
              {inv?.steps?.length ? (
                <ul className="divide-y border-t">
                  {inv.steps.map((st) => {
                    const short = firstSentence(st.detail);
                    return <Finding key={st.name} name={st.name} state={st.offPath && st.state === "fail" ? "warn" : st.state} word={st.offPath ? "Not on the data path" : undefined} short={short} more={st.detail.length > short.length + 2 ? st.detail : undefined} query={st.query} />;
                  })}
                </ul>
              ) : (
                <p className="px-5 text-sm text-muted-foreground">No automated checks ran for this problem.</p>
              )}
              <p className="px-5 pt-3 text-xs text-muted-foreground">Not observed means the check didn't find it in the queried period. It doesn't prove it can't happen.</p>
            </Section>
            <Section title="Known problems" description={a.seenBefore ? "Context, not proof of this cause" : "None matched"}>
              {a.seenBefore?.matches.length ? <SeenBeforeV3 data={a.seenBefore} /> : <p className="text-sm text-muted-foreground">OpsX has not seen this problem before.</p>}
            </Section>
            <RelatedPanel situationId={s.id} />
            <Section title="Changes" description="Linked, or within 2 hours of the start">
              {(r?.changes.length ?? 0) + (a.changes?.length ?? 0) === 0 ? (
                <p className="text-sm text-muted-foreground">No change recorded near this problem.</p>
              ) : (
                <ul className="space-y-1.5 text-sm">
                  {(r?.changes ?? []).map((c) => (
                    <li key={c.id} className="flex justify-between gap-3"><Link to="/changes" className="hover:underline">{c.title}</Link><span className="text-muted-foreground">{c.status}</span></li>
                  ))}
                  {(a.changes ?? []).map((c) => (
                    <li key={c.title + c.when} className="flex justify-between gap-3"><span className="font-medium">{c.title}</span><span className="text-muted-foreground">{c.note}</span></li>
                  ))}
                </ul>
              )}
            </Section>
          </div>
          <div className="flex min-w-0 flex-col gap-5">
            <Section
              title="Hypothesis"
              description={s.cause ? "Confirmed by an engineer" : "From explicit rules, never AI. Not proven"}
              className={s.cause ? "border-status-ok/35" : "border-hypothesis/35 bg-[color-mix(in_oklab,var(--shadow)_7%,var(--canvas))]"}
            >
              <div className="space-y-2 text-sm">
                <p className="font-medium text-foreground">{s.cause ?? (a.cause ? cap(a.cause) : "Not worked out yet")}</p>
                {s.cause && a.cause && <p className="text-muted-foreground">OpsX's view: {a.cause}</p>}
                {confirms.length > 0 && <ul className="list-disc space-y-1 pl-5">{confirms.map((e) => <li key={e}>{firstSentence(e)}</li>)}</ul>}
              </div>
            </Section>
            {(a.unknown ?? []).length > 0 && (
              <Section title="Can't be seen from here">
                <ul className="list-disc space-y-1 pl-5 text-sm">{(a.unknown ?? []).map((u) => <li key={u}>{u}</li>)}</ul>
              </Section>
            )}
            <Section title="Timeline" description={`${timeline.length} events, including notes`}>
              <ol className="relative space-y-3 border-l pl-4">
                {timeline.map((e, n) => (
                  <li key={n} className="relative text-sm">
                    <span aria-hidden className={cn("absolute top-1.5 -left-[21px] size-2.5 rounded-full border-2 border-card", e.tone === "bad" ? "bg-status-bad" : e.tone === "warn" ? "bg-status-warn" : e.tone === "ok" ? "bg-status-ok" : e.tone === "info" ? "bg-status-info" : "bg-muted-foreground/60")} />
                    <span className="block text-foreground">{e.what}</span>
                    <span className="text-xs text-muted-foreground tabular-nums">{at(e.t)}</span>
                  </li>
                ))}
              </ol>
            </Section>
          </div>
        </div>
      )}

      {show("impact") && (
        <div className="flex flex-col gap-5">
          {r?.map ? <CauseMapV3 m={r.map} /> : <Chain s={s} />}
          {s.customer_id && rootId && !s.closed_at && <ImpactSection customerId={s.customer_id} issue={rootId} node={null} compact />}
          {a.potential?.total ? <p className="text-sm text-muted-foreground">{a.potential.total} more possibly affected: {a.potential.why}</p> : null}
        </div>
      )}

      {show("recovery") && (
        <div className="flex flex-col gap-5">
          <Section title={s.closed_at ? "Monitoring recovery verified" : stage === 2 ? "Recovering" : "Not recovering yet"}>
            <div className="space-y-3 text-sm">
              <p>
                {s.closed_at
                  ? `Verified ${at(s.closed_at)}: ${needed} consecutive healthy checks passed.`
                  : `${streak} of ${needed} consecutive healthy checks completed. ${needed - streak} more ${needed - streak === 1 ? "is" : "are"} needed to verify recovery.`}
              </p>
              <Meter percent={((s.closed_at ? needed : streak) / needed) * 100} tone="ok" label={`${s.closed_at ? needed : streak} of ${needed} healthy checks`} />
              <p className="text-xs text-muted-foreground">Verified means the monitoring condition recovered. It doesn't mean the cause was found or removed for good.</p>
            </div>
          </Section>
          <ol className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {[
              ["Detected", "OpsX observed a failed monitoring condition."],
              ["Investigating", "The condition needs attention or is being examined."],
              ["Recovering", "Healthy checks are adding up, but not enough yet."],
              ["Verified", "The required healthy checks passed. Monitoring recovered."],
            ].map(([x, d], n) => (
              <li key={x} className={cn("rounded-xl border p-3 text-sm transition-colors", n < stage && "border-status-ok/40", n === stage && "border-primary bg-primary/5")}>
                <span className="flex items-center gap-2 font-medium text-foreground">
                  <StatusIcon tone={n < stage ? "ok" : n === stage ? "info" : "unk"} /> {x}
                </span>
                <span className="block text-xs text-muted-foreground">{n < stage ? "Done" : n === stage ? "Current stage" : "Not reached"}</span>
                <span className="mt-1 block text-muted-foreground">{d}</span>
              </li>
            ))}
          </ol>
          <Section
            title="Actions taken"
            description="Operations requested for this problem. A verified action is not recovery: recovery still needs the healthy checks above."
            action={
              s.connection_id ? (
                <Button asChild size="sm" variant="outline">
                  <Link to={`/splunk/${s.connection_id}?tab=control&situation=${s.id}`}>Splunk control</Link>
                </Button>
              ) : undefined
            }
          >
            {(s.actions ?? []).length === 0 ? (
              <p className="text-sm text-muted-foreground">No action was taken from this problem.</p>
            ) : (
              <ul className="flex flex-col divide-y text-sm">
                {s.actions!.map((a) => (
                  <li key={a.id} className="flex flex-wrap items-center gap-2 py-2">
                    <StatusBadge tone={a.status === "succeeded" ? "ok" : a.status === "failed" ? "bad" : a.status === "pending_approval" ? "warn" : "unk"} label={a.status.replace(/_/g, " ")} />
                    <span className="font-medium">{a.action}</span>
                    <span className="text-muted-foreground">{a.resource_name} · #{a.number} · {a.requester} · {at(a.requested_at)}</span>
                    {a.error && <span className="w-full text-xs text-muted-foreground">{a.error}</span>}
                  </li>
                ))}
              </ul>
            )}
          </Section>
          <Section
            title="Searches run"
            description="Searches started from this problem in Search studio, per Splunk. They show someone looked, not what caused it."
            action={
              <Button asChild size="sm" variant="outline">
                <Link to={`/splunk/search?${s.connection_id ? `connection=${s.connection_id}&` : ""}situation=${s.id}`}>Search studio</Link>
              </Button>
            }
          >
            {(s.searches ?? []).length === 0 ? (
              <p className="text-sm text-muted-foreground">No search was run from this problem.</p>
            ) : (
              <ul className="flex flex-col divide-y text-sm">
                {s.searches!.map((r) => (
                  <li key={r.id} className="flex flex-wrap items-center gap-2 py-2">
                    <StatusBadge tone={r.state === "done" ? "ok" : r.state === "failed" || r.state === "timeout" ? "bad" : r.state === "refused" ? "warn" : "unk"} label={r.state} />
                    <Link className="font-medium hover:text-primary" to={`/splunk/search?batch=${r.batch_id}`}>{r.search_name ?? "Ad-hoc search"}</Link>
                    <span className="text-muted-foreground">{r.connection_name} · {r.state === "done" ? `${r.result_count ?? 0} results · ` : ""}{r.requester} · {at(r.requested_at)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Section>
          {rootId && <BeforeAfterV3 issueId={rootId} needed={needed} />}
        </div>
      )}
    </V3Page>
  );
}

// Left to right in the direction harm travels: probable root cause → alarms it explains → checks it can reach next.
function Chain({ s }: { s: Detail }) {
  const [root, ...effects] = s.analysis.chain ?? [];
  const potential = s.analysis.potential;
  const node = (title: string, detail: string, tone: Tone, to?: string, chip?: string | null) => {
    const body = (
      <>
        <span className="flex items-center gap-2"><StatusIcon tone={tone} /><span className="text-sm font-medium text-foreground">{title}</span></span>
        <span className="block text-xs text-muted-foreground">{detail}{chip ? ` · ${chip}` : ""}</span>
      </>
    );
    return to ? (
      <Link key={title + detail} to={to} className="block rounded-lg border p-2.5 transition-[border-color,translate] duration-(--dur-1) hover:-translate-y-0.5 hover:border-primary/50">{body}</Link>
    ) : (
      <div key={title + detail} className="rounded-lg border border-dashed p-2.5">{body}</div>
    );
  };
  return (
    <Section title="Causal chain" description="Left to right, the way harm travels. Only links OpsX has evidence for; dashed = no alarm yet.">
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <div className="space-y-2">
          <div className="text-xs font-medium text-muted-foreground">Probable root cause</div>
          {root ? node(root.title, `${root.levelLabel} · ${root.condition} since ${at(root.openedAt)}`, toneOf(root.condition), `/issues/${root.issueId}`, LEVEL_LABEL[s.analysis.level ?? root.level]) : <EmptyNote title="Not worked out yet" />}
        </div>
        <div className="space-y-2">
          <div className="text-xs font-medium text-muted-foreground">Effects ({effects.length})</div>
          {effects.length === 0 && <p className="text-sm text-muted-foreground">No other alarm on this path: a single alarm.</p>}
          {effects.slice(0, 8).map((c) => node(c.title, `${c.levelLabel} · ${c.condition} since ${at(c.openedAt)}`, toneOf(c.condition), `/issues/${c.issueId}`, c.link))}
          {effects.length > 8 && <p className="text-xs text-muted-foreground">+{effects.length - 8} more in the Evidence view</p>}
        </div>
        <div className="space-y-2">
          <div className="text-xs font-medium text-muted-foreground">Potentially affected ({potential?.total ?? 0})</div>
          {!potential?.total && <p className="text-sm text-muted-foreground">{s.analysis.level === "access" || s.analysis.level === "opsx" ? "Not known: OpsX cannot read this Splunk." : "No other check on this path."}</p>}
          {potential?.top.map((p) => node(p.what, p.note, "unk", undefined, "no alarm yet"))}
          {potential && potential.total > potential.top.length && <p className="text-xs text-muted-foreground">+{potential.total - potential.top.length} more</p>}
        </div>
      </div>
    </Section>
  );
}

function WorkOnIt({ s, reload }: { s: Detail; reload: () => void }) {
  const role = useAuth().me?.user.role;
  const canAct = role === "admin" || role === "soc_lead" || role === "engineer";
  const people = useLoad(() => api.get<Array<{ id: string; name: string; role: string }>>("/people"));
  const [note, setNote] = useState("");
  const [other, setOther] = useState("");
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const act = async (path: string, body?: Record<string, unknown>) => {
    setError(null);
    setBusy(true);
    try {
      await api.post(path, body);
      reload();
      return true;
    } catch (err) {
      setError(err);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const open = !s.closed_at;
  return (
    <Section title="Work on it" description="Acknowledged is not recovered.">
      <div className="space-y-3 text-sm">
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
          <dt className="text-muted-foreground">Taken by</dt>
          <dd>{s.assigned_to_name ?? (s.acknowledged_at ? `Acknowledged by ${s.acknowledged_by_name ?? "an engineer"}` : "Nobody yet")}</dd>
          <dt className="text-muted-foreground">Confirmed cause</dt>
          <dd>{s.cause ? `${s.cause} · ${SIDE_LABEL[(s.cause_side as CauseSide) ?? "undetermined"]}${s.cause_by_name ? ` · ${s.cause_by_name}` : ""}` : open ? "after recovery" : "not recorded"}</dd>
        </dl>
        <ErrorBlock error={error} what="the action" />
        {canAct && open && (
          <div className="space-y-2">
            <div className="flex flex-wrap gap-2">
              {!s.acknowledged_at && <Button size="sm" disabled={busy} onClick={() => act(`/situations/${s.id}/acknowledge`)}>Acknowledge</Button>}
              <select
                aria-label="Assign to"
                value={s.assigned_to ?? ""}
                disabled={busy}
                onChange={(e) => act(`/situations/${s.id}/assign`, { userId: e.target.value || undefined })}
                className="h-8 min-w-0 flex-1 rounded-md border bg-transparent px-2 text-sm"
              >
                <option value="">Assign to…</option>
                {people.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </div>
            {s.others.length > 0 && (
              <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (other) act(`/situations/${s.id}/merge`, { otherId: other }); }}>
                <select aria-label="Merge another situation into this one" value={other} onChange={(e) => setOther(e.target.value)} className="h-8 min-w-0 flex-1 rounded-md border bg-transparent px-2 text-sm">
                  <option value="">Same problem as…</option>
                  {s.others.map((o) => <option key={o.id} value={o.id}>{ref(o.id)} · {o.title}</option>)}
                </select>
                <Button size="sm" variant="outline" disabled={!other || busy}>Merge</Button>
              </form>
            )}
          </div>
        )}
        {canAct && !open && !s.merged_into && s.analysis.closedBy === "verified" && (
          <CauseFormV3
            key={`${s.cause}|${s.cause_side}|${s.cause_note}`}
            situationId={s.id}
            causes={s.causes}
            current={{ cause: s.cause, side: s.cause_side ?? null, note: s.cause_note ?? null }}
            onSaved={reload}
          />
        )}
        {canAct && (
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (note.trim()) act(`/situations/${s.id}/notes`, { text: note }).then((ok) => ok && setNote("")); }}>
            <Input aria-label="Note" placeholder="Add a note…" value={note} maxLength={2000} onChange={(e) => setNote(e.target.value)} className="h-8" />
            <Button size="sm" variant="outline" disabled={!note.trim() || busy}>Note</Button>
          </form>
        )}
        {s.notes.length > 0 && (
          <ul className="space-y-2 border-t pt-3">
            {s.notes.map((n, k) => (
              <li key={k} className="text-sm">
                <span className="text-xs text-muted-foreground">{n.author ?? "—"} · {agoText(n.created_at)}</span>
                <span className="block">{n.text}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Section>
  );
}
