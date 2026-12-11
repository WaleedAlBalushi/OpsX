import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, ChevronRight, History } from "lucide-react";
import { api } from "../api";
import { useLoad } from "../ui";
import { duration } from "../facts";
import { WhyDetails } from "../pages/Why";
import { SIDE_LABEL, type CauseOption, type CauseSide, type SeenBeforeData } from "../pages/Known";
import type { IssueData } from "../pages/IssueWhy";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { BandBars, Legend } from "./charts";
import { ErrorBlock, LoadingBlock, Section } from "./page";
import { agoText, StatusPip, type PipState, type Tone } from "./status";
import { Explain } from "./explain";

// The parts of an investigation (alarm and situation pages) drawn in the V3 language. They replace the old embedded
// views (pages/IssueWhy, pages/Known, console/EvidenceTimeline), which the old pages keep. Same APIs, same words for
// what is and isn't proven: a match, a lined-up time or a shared server supports a hypothesis and never confirms one.

const at = (iso: string | null | undefined, tz?: string) =>
  iso ? new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", ...(tz ? { timeZone: tz } : {}) }) : "—";
const clock = (iso: string, tz?: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", ...(tz ? { timeZone: tz } : {}) });
const sref = (id: string) => `S-${id.slice(0, 4).toUpperCase()}`;

/** A segmented control for a chart's time window. */
function Windows<K extends string>({ label, value, onChange, options }: { label: string; value: K; onChange: (k: K) => void; options: Array<{ key: K; label: string }> }) {
  return (
    <div role="group" aria-label={label} className="flex gap-0.5 rounded-md border bg-card p-0.5">
      {options.map((o) => (
        <button
          key={o.key}
          type="button"
          aria-pressed={value === o.key}
          onClick={() => onChange(o.key)}
          className={cn("rounded px-2 py-0.5 text-xs text-muted-foreground transition-colors duration-(--dur-1) hover:text-foreground", value === o.key && "bg-accent font-medium text-foreground")}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Seen before: past verified problems with a confirmed cause

const SIDE_TONE: Record<CauseSide, string> = {
  ours: "border-status-warn/35 bg-status-warn/10 text-status-warn",
  customer: "border-status-info/35 bg-status-info/10 text-status-info",
  undetermined: "border-border bg-muted text-muted-foreground",
};

export function SeenBeforeV3({ data, framed }: { data?: SeenBeforeData | null; framed?: boolean }) {
  if (!data?.matches.length) return null;
  const list = (
    <div className="space-y-2">
      <ul className="space-y-2">
        {data.matches.map((m) => (
          <li key={m.situationId} className="rounded-lg border bg-card px-3 py-2.5 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <span className={cn("rounded-md border px-1.5 py-0.5 text-[11.5px] font-medium", SIDE_TONE[m.side])}>{SIDE_LABEL[m.side]}</span>
              <span className="font-medium text-foreground">{m.cause}</span>
              {m.strength !== "strong" && <span className="text-xs text-muted-foreground">possible match</span>}
            </div>
            {m.note && <p className="mt-1 text-muted-foreground">Done last time: {m.note}</p>}
            <p className="mt-1 text-xs text-muted-foreground">
              <Link to={`/issues/situations/${m.situationId}`} className="font-mono text-foreground hover:text-primary hover:underline">{sref(m.situationId)}</Link>
              {" · "}{new Date(m.closedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short" })} · fixed in {duration(m.minutes)} · {m.why}
            </p>
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted-foreground">Seen before is context. It doesn't prove this is the same cause.</p>
    </div>
  );
  if (!framed) return list;
  return (
    <div className="space-y-2">
      <h3 className="flex items-center gap-1.5 text-sm font-medium text-foreground">
        <History className="size-4 text-muted-foreground" aria-hidden />
        Seen before{data.repeats > 1 ? ` · ${data.repeats} times` : ""}
      </h3>
      {list}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Confirmed cause, after verified recovery

const SIDE_HINT: Record<CauseSide, string> = {
  customer: "their device, configuration, network or planned work. Tell the customer, with the evidence.",
  ours: "our collector, forwarder, network, Splunk, parsing, licence or OpsX. We fix it.",
  undetermined: "not clear whose side it was.",
};

export function CauseFormV3({
  situationId,
  causes,
  current,
  onSaved,
}: {
  situationId: string;
  causes: CauseOption[];
  current: { cause: string | null; side: string | null; note: string | null };
  onSaved: () => void;
}) {
  const [cause, setCause] = useState(current.cause ?? "");
  const [side, setSide] = useState<CauseSide>((current.side as CauseSide) ?? causes.find((c) => c.cause === current.cause)?.side ?? "undetermined");
  const [note, setNote] = useState(current.note ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const groups: CauseSide[] = ["customer", "ours", "undetermined"];
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.post(`/situations/${situationId}/cause`, { cause, side, note: note.trim() || undefined });
      onSaved();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-3 rounded-lg border bg-card p-3">
      <label className="block space-y-1 text-sm">
        <span className="font-medium text-foreground">Confirmed cause</span>
        <select
          value={cause}
          onChange={(e) => {
            setCause(e.target.value);
            const s = causes.find((c) => c.cause === e.target.value)?.side;
            if (s) setSide(s);
          }}
          className="h-9 w-full rounded-md border bg-transparent px-2 text-sm"
        >
          <option value="">Choose the cause…</option>
          {groups.map((g) => (
            <optgroup key={g} label={SIDE_LABEL[g]}>
              {causes.filter((c) => c.side === g).map((c) => <option key={c.cause}>{c.cause}</option>)}
            </optgroup>
          ))}
        </select>
      </label>
      <fieldset className="space-y-1.5">
        <legend className="mb-1 text-sm font-medium text-foreground">Whose side</legend>
        {groups.map((g) => (
          <label key={g} className={cn("flex cursor-pointer items-start gap-2 rounded-md border px-2.5 py-2 text-sm transition-colors", side === g ? "border-primary/60 bg-primary/5" : "hover:bg-accent")}>
            <input type="radio" className="mt-0.5 size-4 accent-(--primary)" name={`side-${situationId}`} checked={side === g} onChange={() => setSide(g)} />
            <span>
              <span className="font-medium text-foreground">{SIDE_LABEL[g]}</span>
              <span className="block text-xs text-muted-foreground">{SIDE_HINT[g]}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <label className="block space-y-1 text-sm">
        <span className="font-medium text-foreground">What was done</span>
        <span className="block text-xs text-muted-foreground">Optional. Shown next time, e.g. "sent the customer the gap times".</span>
        <Input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
      </label>
      <ErrorBlock error={error} what="the cause" />
      <Button size="sm" disabled={!cause || busy} onClick={save}>{busy ? "Saving…" : "Save confirmed cause"}</Button>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Cause and impact: found → where → what it carries → who is harmed

type MapNode = IssueData["map"]["cause"][number];
const NODE_PIP: Record<MapNode["tone"], PipState> = { bad: "broken", warn: "degraded", ok: "healthy", muted: "unknown" };
const EFFECT_CLS: Record<MapNode["tone"], string> = {
  bad: "border-status-bad/35 bg-status-bad/10 text-status-bad",
  warn: "border-status-warn/35 bg-status-warn/10 text-status-warn",
  ok: "border-status-ok/35 bg-status-ok/10 text-status-ok",
  muted: "border-border bg-muted text-muted-foreground",
};

export function CauseMapV3({ m }: { m: IssueData["map"] }) {
  const logs = m.server ? `/infrastructure/logs?server=${m.server.id}&range=1d` : undefined;
  const cols: Array<{ title: string; empty: string; nodes: Array<MapNode & { effect?: string; to?: string }> }> = [
    { title: "Found", empty: "No cause found on the data path", nodes: m.cause.map((n) => (n.label.startsWith("splunkd.log") ? { ...n, to: logs } : n)) },
    { title: "Where", empty: "No Splunk server linked", nodes: m.server ? [{ ...m.server, to: `/infrastructure/${m.server.id}` }] : [] },
    { title: "Carries", empty: "No index seen by discovery", nodes: m.carries },
    { title: "Who is harmed", empty: "No customer uses this server", nodes: m.harmed.map((h) => ({ ...h, to: `/customers/${h.id}` })) },
  ];
  return (
    <Section title="Cause and impact" description="Left to right, the way harm travels. Only links OpsX has evidence for.">
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-[1fr_auto_1fr_auto_1fr_auto_1fr] xl:gap-2">
        {cols.map((c, ci) => (
          <div key={c.title} className="contents">
            {ci > 0 && (
              <div aria-hidden className="hidden items-center justify-center text-muted-foreground/70 xl:flex">
                <ArrowRight className="size-4" />
              </div>
            )}
            <div className="min-w-0 space-y-2">
              <h3 className="text-xs font-medium text-muted-foreground">{c.title}</h3>
              {c.nodes.length === 0 && <p className="rounded-lg border border-dashed px-3 py-2.5 text-sm text-muted-foreground">{c.empty}</p>}
              {c.nodes.map((n, k) => {
                const body = (
                  <>
                    <span className="flex flex-wrap items-center gap-1.5">
                      <StatusPip state={NODE_PIP[n.tone]} className="scale-90" />
                      <span className="min-w-0 text-sm font-medium break-words text-foreground">{n.label}</span>
                      {n.effect && <span className={cn("rounded-md border px-1.5 py-px text-[11px] font-medium", EFFECT_CLS[n.tone])}>{n.effect}</span>}
                    </span>
                    <span className="mt-0.5 block text-xs break-words text-muted-foreground">{n.detail}</span>
                    {n.source && <span className="mt-1 block truncate font-mono text-[11px] text-muted-foreground/80" title={n.source}>{n.source}</span>}
                  </>
                );
                const cls = "block rounded-lg border bg-card px-3 py-2.5";
                return n.to ? (
                  <Link key={k} to={n.to} className={cn(cls, "transition-colors duration-(--dur-1) hover:border-primary/50 hover:bg-accent/50")}>{body}</Link>
                ) : (
                  <div key={k} className={cls}>{body}</div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
      <p className="mt-3 text-xs text-muted-foreground"><Explain>{"Confirmed: a failing check of that customer proves it. Affected now: it has its own open problem. Possible: it only shares the server; nothing proves harm."}</Explain></p>
    </Section>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Expected vs observed (alarm page)

interface Volume {
  points: Array<{ start: string; count: number }> | null;
  band?: { low: number; high: number };
  source?: string;
  error?: string;
}
type HistoryHours = "6" | "24" | "168";

export function ObservedV3({ d }: { d: IssueData }) {
  const i = d.issue;
  const tz = i.timezone ?? undefined;
  const isSource = !!i.kind?.startsWith("telemetry_");
  const [hh, setHh] = useState<HistoryHours>("24");
  const [vh, setVh] = useState<"3" | "6" | "24">("3");
  const other = useLoad(() => (hh === "24" ? Promise.resolve(null) : api.get<IssueData>(`/issues/${i.id}?hours=${hh}`)), [i.id, hh]);
  const history = hh === "24" ? d.history : (other.data?.history ?? d.history);
  const vol = useLoad(() => (isSource ? api.get<Volume>(`/issues/${i.id}/volume?hours=${vh}`) : Promise.resolve({ points: null } as Volume)), [i.id, vh]);
  const when = (iso: string) => (hh === "168" ? at(iso, tz) : clock(iso, tz));
  const historySwitch = (
    <Windows label="History shown" value={hh} onChange={setHh} options={[{ key: "6", label: "6 h" }, { key: "24", label: "24 h" }, { key: "168", label: "7 d" }]} />
  );
  const axis = (list: Array<{ evaluated_at: string }>): [string, string] | undefined => (list.length ? [when(list[0]!.evaluated_at), "now"] : undefined);

  if (i.kind === "ingestion_allowance" && i.expected_value) {
    const limit = i.expected_value;
    const pts = history.filter((h) => h.used_mib !== null);
    return (
      <Section title="Expected vs observed" description={`MiB used that customer day at each check · allowance ${limit} MiB/day (${tz ?? "UTC"})`} action={historySwitch}>
        {other.loading && hh !== "24" ? (
          <LoadingBlock rows={3} />
        ) : pts.length ? (
          <BandBars
            label="Daily usage at each check against the allowance"
            height={190}
            axis={axis(history)}
            lines={[{ value: limit, label: "Allowance", tone: "bad" }, { value: limit * 0.8, label: "80%", tone: "warn" }]}
            points={history.map((h) => ({
              key: h.evaluated_at,
              value: h.used_mib === null ? null : Math.round(h.used_mib * 100) / 100,
              tone: h.used_mib === null ? "unk" : h.used_mib >= limit ? "bad" : h.used_mib >= limit * 0.8 ? "warn" : "info",
              tip: `${when(h.evaluated_at)} · ${h.used_mib === null ? "not measured" : `${Math.round(h.used_mib * 100) / 100} MiB (${Math.round((h.used_mib / limit) * 100)}%)`}`,
            }))}
          />
        ) : (
          <p className="text-sm text-muted-foreground">No measured usage in this window.</p>
        )}
        {/* What makes up today's usage: the existing breakdown, folded. */}
        <div className="legacy mt-3"><WhyDetails detail={i.detail} /></div>
      </Section>
    );
  }
  if (isSource && vol.data?.points) {
    const band = vol.data.band ?? { low: 0, high: 0 };
    return (
      <Section
        title="Expected vs observed"
        description={`Events per 5 minutes, last ${vh} h. The band is the typical range of the 24 h before (10th to 90th percentile).`}
        action={<Windows label="Volume shown" value={vh} onChange={setVh} options={[{ key: "3", label: "3 h" }, { key: "6", label: "6 h" }, { key: "24", label: "24 h" }]} />}
      >
        <div className="space-y-2">
          <BandBars
            label="Events per 5 minutes against the typical range"
            height={190}
            axis={[`${vh} h ago`, "now"]}
            band={{ ...band, label: `Typical ${band.low}–${band.high} events per 5 min` }}
            points={vol.data.points.map((p) => ({
              key: p.start,
              value: p.count,
              tone: p.count === 0 || p.count < band.low ? "bad" : "info",
              tip: `${clock(p.start, tz)} · ${p.count} events${p.count < band.low ? " · below the typical range" : ""}`,
            }))}
          />
          <Legend items={[{ name: "In range", tone: "info", kind: "box" }, { name: "Below the typical range", tone: "bad", kind: "box" }, { name: "Typical range", tone: "ok", kind: "dash" }]} />
          {vol.data.source && <p className="truncate font-mono text-[11px] text-muted-foreground" title={vol.data.source}>{vol.data.source}</p>}
        </div>
      </Section>
    );
  }
  if (isSource && vol.loading)
    return (
      <Section title="Expected vs observed" description="Reading the live volume from Splunk. This can take up to half a minute.">
        <LoadingBlock rows={3} />
      </Section>
    );
  if (isSource) {
    const allowed = i.expected_value ?? 0;
    return (
      <Section title="Expected vs observed" description={`Minutes since the newest event at each check · allowed ${allowed} min`} action={historySwitch}>
        <div className="space-y-2">
            {vol.data?.error && <p className="text-sm text-status-warn">Live volume isn't available: {vol.data.error}</p>}
            {history.length ? (
              <BandBars
                label="Minutes of silence at each check"
                height={190}
                axis={axis(history)}
                lines={[{ value: allowed, label: "Allowed silence", tone: "bad" }]}
                points={history.map((h) => ({
                  key: h.evaluated_at,
                  value: h.silent_minutes,
                  tone: h.silent_minutes === null ? "unk" : h.silent_minutes > allowed ? "bad" : "ok",
                  tip: `${when(h.evaluated_at)} · ${h.silent_minutes === null ? "not measured" : `${h.silent_minutes} min since the newest event`}`,
                }))}
              />
            ) : (
              <p className="text-sm text-muted-foreground">No checks in this window.</p>
            )}
          </div>
      </Section>
    );
  }
  return (
    <Section title="Expected vs observed">
      <p className="text-sm">{i.explanation}</p>
    </Section>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Aligned evidence and before/after (situation page)

interface Lane {
  at: string;
  state: string;
}
interface Evidence {
  from: string;
  to: string;
  minutes: number;
  started: string;
  ended: string | null;
  lanes: { reach: Lane[]; own: Lane[]; related: Lane[] };
  lastGoodRead: string | null;
  events: Array<{ at: string; what: string; to: string }>;
  before: { total: number; healthy: number; actual: string | null } | null;
  after: { total: number; healthy: number; actual: string | null } | null;
  afterMinutes: number | null;
  verifiedBy: Array<{ at: string; condition: string }>;
  awsConnected: boolean;
}
const useEvidence = (issueId: string) => useLoad(() => api.get<Evidence>(`/issues/${issueId}/evidence`), [issueId]);

const CELL: Record<string, string> = {
  healthy: "bg-status-ok/75",
  degraded: "bg-status-warn/85",
  broken: "bg-status-bad/85",
  unknown: "bg-status-unknown/45",
  integration_failed: "bg-status-unknown/45",
};
const CELL_WORD: Record<string, string> = {
  healthy: "Healthy",
  degraded: "Degraded",
  broken: "Broken",
  unknown: "Unknown",
  integration_failed: "Couldn't read",
};
const HATCH = "repeating-linear-gradient(135deg, var(--color-border) 0 2px, transparent 2px 5px)";

function LaneRow({ label, lane, e }: { label: string; lane: Lane[]; e: Evidence }) {
  const from = new Date(e.from).getTime();
  const step = e.minutes * 60_000;
  const count = Math.max(1, Math.ceil((new Date(e.to).getTime() - from) / step));
  const cells: Array<string | undefined> = Array.from({ length: count });
  for (const p of lane) cells[Math.min(count - 1, Math.max(0, Math.floor((new Date(p.at).getTime() - from) / step)))] = p.state;
  const start = Math.min(100, Math.max(0, ((new Date(e.started).getTime() - from) / (count * step)) * 100));
  const bad = lane.filter((l) => l.state !== "healthy").length;
  return (
    <div className="grid grid-cols-1 items-center gap-1 sm:grid-cols-[11rem_minmax(0,1fr)] sm:gap-3">
      <span className="text-sm text-foreground">{label}</span>
      <div className="relative">
        <div
          role="img"
          aria-label={`${label}: ${lane.length ? `${bad} period${bad === 1 ? "" : "s"} not healthy` : "no evidence in this period"}`}
          className="grid h-5 gap-px"
          style={{ gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))` }}
        >
          {cells.map((c, i) => (
            <span
              key={i}
              title={`${at(new Date(from + i * step).toISOString())}: ${c ? (CELL_WORD[c] ?? c) : "No evidence"}`}
              className={cn("rounded-[2px]", c ? (CELL[c] ?? "bg-status-unknown/45") : "")}
              style={c ? undefined : { backgroundImage: HATCH }}
            />
          ))}
        </div>
        <span aria-hidden className="absolute -top-1 -bottom-1 w-0.5 rounded bg-primary" style={{ left: `${start}%` }} />
      </div>
    </div>
  );
}

export function EvidenceLanesV3({ issueId }: { issueId: string }) {
  const { data: e, error } = useEvidence(issueId);
  if (error) return <ErrorBlock error={error} what="the aligned evidence" />;
  if (!e) return <LoadingBlock rows={3} />;
  return (
    <Section title="Aligned evidence" description={`Every source on one time axis. Each square is ${e.minutes} min; the teal line marks the start.`}>
      <div className="space-y-2.5">
        <LaneRow label="OpsX could read Splunk" lane={e.lanes.reach} e={e} />
        <LaneRow label="This check" lane={e.lanes.own} e={e} />
        <LaneRow label="Related sources" lane={e.lanes.related} e={e} />
        {["EC2 status", "CloudWatch alarms", "AWS changes"].map((a) => (
          <div key={a} className="grid grid-cols-1 items-center gap-1 sm:grid-cols-[11rem_minmax(0,1fr)] sm:gap-3">
            <span className="text-sm text-muted-foreground">{a}</span>
            <span className="rounded-md border border-dashed px-2 py-0.5 text-xs text-muted-foreground">{e.awsConnected ? "Not collected yet" : "Not connected"}</span>
          </div>
        ))}
        <div className="grid grid-cols-1 gap-1 sm:grid-cols-[11rem_minmax(0,1fr)] sm:gap-3">
          <span />
          <div className="flex justify-between text-[11px] text-muted-foreground tabular-nums">
            <span>{at(e.from)}</span>
            <span>{at(e.to)}</span>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-1 text-xs text-muted-foreground">
          {(["healthy", "degraded", "broken", "unknown"] as const).map((s) => (
            <span key={s} className="inline-flex items-center gap-1.5"><span aria-hidden className={cn("size-2.5 rounded-[2px]", CELL[s])} />{CELL_WORD[s]}</span>
          ))}
          <span className="inline-flex items-center gap-1.5"><span aria-hidden className="size-2.5 rounded-[2px]" style={{ backgroundImage: HATCH }} />No evidence</span>
        </div>
        <p className="text-xs text-muted-foreground">
          Last successful read of Splunk: {agoText(e.lastGoodRead) ?? "none recorded"}. Lining up in time supports a hypothesis. It doesn't confirm a cause.
        </p>
        {e.events.length > 0 && (
          <Collapsible className="rounded-lg border bg-card">
            <CollapsibleTrigger className="group/ev flex w-full items-center gap-2 px-3 py-2 text-left text-sm transition-colors hover:bg-accent">
              <ChevronRight className="size-4 text-muted-foreground transition-transform duration-(--dur-2) group-data-[state=open]/ev:rotate-90" aria-hidden />
              <span className="flex-1 font-medium text-foreground">Events in this period</span>
              <span className="text-xs text-muted-foreground tabular-nums">{e.events.length}</span>
            </CollapsibleTrigger>
            <CollapsibleContent>
              <ul className="divide-y border-t">
                {e.events.map((v, i) => (
                  <li key={i} className="flex gap-3 px-3 py-1.5 text-sm">
                    <span className="w-28 shrink-0 text-muted-foreground tabular-nums">{at(v.at)}</span>
                    <Link className="min-w-0 hover:text-primary hover:underline" to={v.to}>{v.what}</Link>
                  </li>
                ))}
              </ul>
            </CollapsibleContent>
          </Collapsible>
        )}
      </div>
    </Section>
  );
}

function Share({ label, p, empty }: { label: string; p: Evidence["before"]; empty?: ReactNode }) {
  const pct = p?.total ? Math.round((p.healthy / p.total) * 100) : null;
  const tone: Tone = pct === null ? "unk" : pct === 100 ? "ok" : pct >= 90 ? "warn" : "bad";
  return (
    <div className="rounded-lg border bg-card px-3 py-2.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      {p?.total ? (
        <dd className="mt-0.5 space-y-1">
          <span className="font-heading text-lg font-medium text-foreground tabular-nums">
            {p.healthy}<span className="text-sm text-muted-foreground"> of {p.total} healthy</span>
          </span>
          <div className="h-1.5 overflow-hidden rounded-full bg-muted">
            <div className={cn("h-full rounded-full", tone === "ok" ? "bg-status-ok" : tone === "warn" ? "bg-status-warn" : "bg-status-bad")} style={{ width: `${pct}%` }} />
          </div>
          {p.actual && <span className="block text-xs text-muted-foreground">Latest: {p.actual}</span>}
        </dd>
      ) : (
        <dd className="mt-0.5 text-sm text-muted-foreground">{empty ?? "No checks in this period"}</dd>
      )}
    </div>
  );
}

export function BeforeAfterV3({ issueId, needed }: { issueId: string; needed: number }) {
  const { data: e, error } = useEvidence(issueId);
  if (error) return <ErrorBlock error={error} what="before and after" />;
  if (!e) return <LoadingBlock rows={2} />;
  const streak = e.verifiedBy.slice(0, needed);
  const healthy = streak.filter((x) => x.condition === "healthy").length;
  const relapsed = e.ended && e.after ? e.after.total - e.after.healthy : 0;
  return (
    <Section title="Before and after" description="The same check around the problem">
      <dl className="grid grid-cols-1 gap-3 md:grid-cols-3">
        <Share label="2 hours before it started" p={e.before} />
        <div className="rounded-lg border bg-card px-3 py-2.5">
          <dt className="text-xs text-muted-foreground">Checks that verified recovery</dt>
          <dd className="mt-0.5 text-sm">
            {e.ended ? (
              <>
                <span className="font-heading text-lg font-medium text-foreground tabular-nums">{healthy}<span className="text-sm text-muted-foreground"> of {streak.length} healthy</span></span>
                {streak.length > 0 && <span className="block text-xs text-muted-foreground">{at(streak[streak.length - 1]!.at)} to {at(streak[0]!.at)}</span>}
              </>
            ) : (
              <span className="text-muted-foreground">Not recovered yet</span>
            )}
          </dd>
        </div>
        <Share
          label="Since recovery"
          p={e.ended ? e.after : null}
          empty={!e.ended ? "Not recovered yet" : `No checks yet in the ${e.afterMinutes ?? 0} minutes since it closed. The next scheduled check adds one.`}
        />
      </dl>
      {relapsed > 0 && (
        <p className="mt-3 rounded-lg border border-status-warn/35 bg-status-warn/8 px-3 py-2 text-sm">
          {relapsed} check{relapsed > 1 ? "s" : ""} after recovery weren't healthy. Recovery was verified when it closed; if the condition fails again, OpsX opens a new problem rather than reopening this one.
        </p>
      )}
    </Section>
  );
}
