import { useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { api } from "../../api";
import { useLoad } from "../../ui";
import { STATE_WORD } from "../../console/ui";
import { sourceOf, sourcePath, type SourceType } from "../../console/SourceTable";
import { levelLabel } from "../../pages/LevelEditor";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { Legend, LineChart } from "../charts";
import { EmptyNote, ErrorBlock, Kpi, LinkTabs, LoadingBlock, MoreLink, Section, V3Page, KpiStrip } from "../page";
import { ago, agoText, StatusBadge, StatusIcon, toneOf, type Tone } from "../status";
import { useCrumb } from "../crumbs";
import { useAllTabs, useBlock, useReportFacts } from "../report/source";
import { sizeOfBytes } from "../../console/deck";
import { categoryOf, everyText, RHYTHM } from "../logtype-words";
import { factText, type HostProfile, type ProfileFact } from "./Telemetry";
import { LevelSheet, type LevelItem } from "./LevelSheet";
import { useAuth } from "../../auth";
import { Explain } from "../explain";

// Telemetry · Source detail (V3). Question: "Is this source delivering everything OpsX expects from it, and since when not?"
// A source is a host, an index or a sourcetype of one customer, with every expectation OpsX holds about it.
// Reads: GET /api/telemetry/sources/:customerId/:type/:name?hours=. Write: POST /api/delivery (a bounded, read-only
// Splunk search that stores a signed record). Tabs live in the URL.

interface Item {
  id: string;
  kind: string;
  subject: string;
  status: string;
  sensitivity: string | null;
  log_role: string | null;
  log_pattern: string | null;
  value: number | null;
  unit: string | null;
  condition: string | null;
  evidence: string | null;
  actual: string | null;
  explanation: string | null;
  source_time: string | null;
  evaluated_at: string | null;
  stale: boolean | null;
  issue_id: string | null;
}
interface Issue {
  id: string;
  title: string;
  condition: string;
  item_id: string;
  started_at: string;
  closed_at: string | null;
}
interface Proof {
  id: string;
  number: number;
  subject: string;
  window_from: string;
  window_to: string;
  created_at: string;
  verdict: string;
}
interface Detail {
  customer: { id: string; name: string; timezone: string };
  type: SourceType;
  name: string;
  hours: number;
  connections: Array<{ id: string; name: string }>;
  items: Item[];
  history: Array<{ id: string; at: string; condition: string }>;
  issues: Issue[];
  proofs: Proof[];
  deliverable: string[];
  seen: Array<{ subject: string; pattern: string | null }>;
  // Host only (older servers send neither).
  profile?: { value: HostProfile; observed_at: string; connection: string } | null;
  logTypes?: Array<{ subject: string; value: LearnedType; observed_at: string; connection: string }>;
  related: Array<{ kind: string; subject: string; condition: string | null }>;
  volume: { points: Array<{ start: string; count: number }> | null; band?: { low: number; high: number }; source?: string; error?: string };
}

// What discovery learned about one host + log type (server discovery.ts, fact logtype_pattern). Older facts lack the
// newer fields, so every one is optional.
interface LearnedType {
  pattern?: string;
  provisional?: boolean;
  why?: string;
  role?: string;
  hostTypes?: number | null;
  firstEvent?: string | null;
  lastEvent?: string | null;
  lastBucket?: string | null;
  events24h?: number;
  events14d?: number | null;
  bytes24h?: number | null;
  typicalGapSeconds?: number | null;
  limitMinutes?: number | null;
}

const TYPE_WORD = { host: "Host", index: "Index", sourcetype: "Sourcetype" } as const;
const KIND_WORD: Record<string, string> = {
  telemetry_host: "Host keeps reporting",
  telemetry_logtype: "Expected log type",
  telemetry_forwarder: "Forwarder connected",
  telemetry_index: "Index keeps receiving",
  telemetry_sourcetype: "Sourcetype keeps arriving",
  telemetry_volume: "Normal volume",
  telemetry_quality: "On time and well-formed",
  index_retention: "Retention",
  ingestion_allowance: "Index allowance",
  customer_allowance: "Customer allowance",
};
const TABS = [
  ["overview", "Overview"],
  ["logtypes", "Log types"],
  ["history", "Reporting history"],
  ["volume", "Volume & quality"],
  ["delivery", "Delivery"],
  ["issues", "Alarms & evidence"],
  ["related", "Related"],
] as const;
type Tab = (typeof TABS)[number][0];
const SILENCE = ["telemetry_host", "telemetry_logtype", "telemetry_index", "telemetry_sourcetype", "telemetry_forwarder"];
const ORDER = ["broken", "degraded", "unknown", "healthy", "proposed"];

const stateOf = (i: Item) => (i.status !== "approved" ? "proposed" : !i.condition || i.stale ? "unknown" : i.condition);
const toneOfState = (s: string): Tone => (s === "proposed" ? "info" : toneOf(s === "unknown" ? null : s));
const wordOf = (s: string) => (s === "proposed" ? "Proposed" : (STATE_WORD[s] ?? s));
const after = (subject: string) => subject.slice(subject.indexOf("/") + 1);
const typeOfLog = (subject: string) => after(subject).split("|")[1] ?? subject;
const labelOf = (i: Item) => (i.kind === "telemetry_logtype" ? typeOfLog(i.subject) : (KIND_WORD[i.kind] ?? i.kind));
// What a level means for this check, in one line: its silence limit (the level's, or longer for a periodic log type).
const LEVEL_MEANS = (i: Item) =>
  i.sensitivity === "not_watched"
    ? "not checked (customer request), listed as Not watched"
    : i.value != null
      ? `Not reporting after ${i.value >= 120 ? `${Math.round(i.value / 6) / 10} h` : `${i.value} min`} of silence`
      : "";
const levelItemOf = (i: Item, customer: string): LevelItem => ({
  id: i.id,
  name: i.kind === "telemetry_logtype" ? after(i.subject).replace("|", " · ") : after(i.subject),
  customer,
  sensitivity: i.sensitivity,
  value: i.value ?? 0,
  role: i.kind === "telemetry_logtype" ? ((i.log_role as "security" | "health" | null) ?? "security") : null,
});
const clock = (iso: string, tz: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: tz });
const dur = (ms: number) => {
  const m = Math.max(1, Math.round(ms / 60_000));
  return m < 60 ? `${m} min` : m < 1440 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${Math.floor(m / 1440)} d ${Math.floor((m % 1440) / 60)} h`;
};

// The answer first: what this source's state means, in one sentence.
function meaning(d: Detail, watched: Item[]): string {
  const word = TYPE_WORD[d.type].toLowerCase();
  if (watched.length === 0) return `OpsX has no approved expectation for this ${word} yet, so it doesn't judge it.`;
  const bad = watched.filter((i) => ["broken", "degraded"].includes(stateOf(i)));
  const unk = watched.filter((i) => stateOf(i) === "unknown");
  const main = watched.find((i) => i.kind === `telemetry_${d.type}`);
  const lost = bad.filter((i) => i.kind === "telemetry_logtype").map((i) => typeOfLog(i.subject));
  if (d.type === "host" && main && stateOf(main) === "healthy" && lost.length)
    return `The host still sends logs, but ${lost.length === 1 ? `${lost[0]} has` : `${lost.length} expected log types have`} stopped arriving. Visibility is partial.`;
  if (bad.length) return `${bad.length} of ${watched.length} checks on this ${word} are failing: ${bad.map((i) => KIND_WORD[i.kind] ?? i.kind).join(", ").toLowerCase()}.`;
  if (unk.length) return `OpsX can't evaluate ${unk.length} of ${watched.length} checks right now. That is not the same as healthy.`;
  const types = d.logTypes?.length ?? d.seen.length;
  // The host check only says "something arrives": with several log types and none expected, say what isn't checked.
  if (d.type === "host" && types > 1 && !watched.some((i) => i.kind === "telemetry_logtype"))
    return `The host is sending, but none of its ${types} log types is checked on its own yet, so one could stop unnoticed.`;
  return `Everything OpsX expects from this ${word} is arriving (${watched.length} check${watched.length === 1 ? "" : "s"}).`;
}

export function SourceDetailPage() {
  const { customerId = "", type = "host", name = "" } = useParams();
  const [params] = useSearchParams();
  const tab: Tab = (TABS.find(([k]) => k === params.get("tab"))?.[0] ?? "overview") as Tab;
  const [hours, setHours] = useState(24);
  const { data: d, error, reload } = useLoad(
    () => api.get<Detail>(`/telemetry/sources/${customerId}/${type}/${encodeURIComponent(name)}?hours=${hours}`),
    [customerId, type, name, hours],
  );
  const base = sourcePath(customerId, type as SourceType, name);
  useCrumb(name);
  const shown = TABS.filter(([k]) => k !== "logtypes" || type === "host");
  const watched = d?.items.filter((i) => i.status === "approved") ?? [];
  const worst = ORDER.find((o) => watched.some((i) => stateOf(i) === o)) ?? "unknown";
  // Levels are changed with the shared level editor (POST /baseline/:id/level: engineer and up, reason required,
  // versioned and audited). Viewers see the level, not the button.
  const role = useAuth().me?.user.role;
  const canLevel = !!role && role !== "viewer";
  const [levelFor, setLevelFor] = useState<LevelItem | null>(null);
  const editLevel = canLevel && d ? (i: Item) => setLevelFor(levelItemOf(i, d.customer.name)) : null;
  const main = watched.find((i) => i.kind === `telemetry_${type}`) ?? null;
  // A report holds every view of the source, whichever is open; Delivery check is a form, so its own proofs stay there.
  const all = useAllTabs();
  const bad = watched.filter((i) => ["broken", "degraded"].includes(stateOf(i)));
  const unseen = watched.filter((i) => stateOf(i) === "unknown");
  const alarms = d?.issues.filter((i) => !i.closed_at) ?? [];
  useReportFacts(
    d
      ? {
          title: `${TYPE_WORD[d.type]} ${name}`,
          kind: "Source report",
          resource: `${TYPE_WORD[d.type]} ${name}`,
          customerId: d.customer.id,
          customer: d.customer.name,
          timeZone: d.customer.timezone,
          period: `Last ${hours === 168 ? "7 days" : `${hours} hours`}: ${clock(new Date(Date.now() - hours * 3_600_000).toISOString(), d.customer.timezone)} to ${clock(new Date().toISOString(), d.customer.timezone)}`,
          filters: [],
          summary: { text: meaning(d, watched), s: watched.length ? toneOfState(worst) : "unk" },
          before: () => [
            {
              title: "Findings",
              blocks: [
                ...bad.map((i) => ({ k: "finding" as const, status: "confirmed" as const, text: `${labelOf(i)}: ${wordOf(stateOf(i)).toLowerCase()}. ${i.explanation ?? ""}`, basis: [i.actual, i.evaluated_at && `checked ${clock(i.evaluated_at, d.customer.timezone)}`].filter(Boolean).join(" · ") })),
                ...unseen.map((i) => ({ k: "finding" as const, status: "unknown" as const, text: `${labelOf(i)}: OpsX couldn't evaluate it, so it is unknown, not healthy.`, basis: i.actual ?? undefined })),
                ...alarms.slice(0, 5).map((i) => ({ k: "finding" as const, status: "confirmed" as const, text: `Open alarm: ${i.title}`, basis: `since ${clock(i.started_at, d.customer.timezone)}` })),
                ...(bad.length || alarms.length ? [{ k: "finding" as const, status: "unknown" as const, text: "Why it stopped isn't shown by these checks: the source, its forwarder or the network may have stopped. The problem's own report holds the investigation." }] : []),
              ],
            },
          ],
        }
      : null,
  );
  return (
    <V3Page>
      <div data-no-report className="flex flex-wrap items-start gap-4">
        <span aria-hidden className="flex size-12 shrink-0 items-center justify-center rounded-lg bg-primary/15 font-heading text-lg font-medium text-primary">
          {TYPE_WORD[type as SourceType]?.[0] ?? "S"}
        </span>
        <div className="min-w-0 flex-1 space-y-1">
          <div className="text-xs font-medium text-muted-foreground">
            <Link to="/telemetry" className="hover:text-foreground">Telemetry</Link> / Source
          </div>
          <h1 className="flex flex-wrap items-center gap-2 font-heading text-2xl font-medium text-foreground">
            <span className="min-w-0 font-mono break-all">{name}</span>
            {d && <StatusBadge tone={watched.length ? toneOfState(worst) : "unk"} label={watched.length ? wordOf(worst) : "Not checked"} />}
          </h1>
          {d && (type === "host" || type === "sourcetype") && (
            <p className="flex flex-wrap items-center gap-2 text-sm">
              <span className="text-muted-foreground">Reporting level</span>
              {main ? (
                <>
                  <span className="rounded-md border px-2 py-0.5 font-medium text-foreground" title={LEVEL_MEANS(main)}>{levelLabel(main.sensitivity)}</span>
                  <span className="text-xs text-muted-foreground">{LEVEL_MEANS(main)}</span>
                  {editLevel && <Button size="xs" variant="outline" onClick={() => editLevel(main)}>Edit level</Button>}
                </>
              ) : (
                <span className="text-muted-foreground">none: no approved {TYPE_WORD[type as SourceType].toLowerCase()} check{d.items.some((i) => i.kind === `telemetry_${type}` && i.status === "proposed") ? " (one is proposed, waiting for approval)" : ""}</span>
              )}
            </p>
          )}
          {d && (
            <p className="text-sm text-muted-foreground">
              {TYPE_WORD[d.type]} · <Link to={`/customers/${d.customer.id}/telemetry`} className="text-foreground hover:underline">{d.customer.name}</Link> ·{" "}
              {d.connections.length ? d.connections.map((c) => (/^splunk\b/i.test(c.name) ? c.name : `Splunk ${c.name}`)).join(", ") : "No Splunk connected"} · times in {d.customer.timezone}
            </p>
          )}
        </div>
        <div role="group" aria-label="Window" className="ox-segs h-8">
          {[6, 24, 168].map((h) => (
            <button key={h} type="button" aria-pressed={hours === h} onClick={() => setHours(h)} className="ox-seg h-full px-2.5 text-xs">
              {h === 168 ? "7 d" : `${h} h`}
            </button>
          ))}
        </div>
      </div>
      <LinkTabs label="Source views" tabs={shown.map(([k, label]) => ({ label, to: k === "overview" ? base : `${base}?tab=${k}`, active: tab === k }))} />
      <ErrorBlock error={error} what="this source" />
      {!d && !error && <LoadingBlock rows={8} />}
      {d && (
        <>
          <p data-no-report className="flex items-start gap-2 text-base text-foreground">
            <StatusIcon tone={watched.length ? toneOfState(worst) : "unk"} className="mt-1" />
            {meaning(d, watched)}
          </p>
          {(all || tab === "overview") && <Overview d={d} watched={watched} base={base} onLevel={editLevel} />}
          {(all ? type === "host" : tab === "logtypes") && <LogTypes d={d} onLevel={editLevel} />}
          {(all || tab === "history") && <History d={d} watched={watched} />}
          {(all || tab === "volume") && <Volume d={d} />}
          {tab === "delivery" && <Delivery d={d} onDone={reload} />}
          {(all || tab === "issues") && <Issues d={d} />}
          {(all || tab === "related") && <Related d={d} />}
        </>
      )}
      <LevelSheet item={levelFor} onClose={() => setLevelFor(null)} onSaved={() => { setLevelFor(null); reload(); }} />
    </V3Page>
  );
}

function Overview({ d, watched, base, onLevel }: { d: Detail; watched: Item[]; base: string; onLevel: ((i: Item) => void) | null }) {
  const main = watched.find((i) => i.kind === `telemetry_${d.type}`) ?? watched[0] ?? null;
  const newest = watched.map((i) => i.evaluated_at).filter((x): x is string => !!x).sort().pop() ?? null;
  const stale = watched.filter((i) => i.stale).length;
  const open = d.issues.filter((i) => !i.closed_at);
  const lastEvent = watched.map((i) => i.source_time).filter((x): x is string => !!x).sort().pop() ?? null;
  const logs = watched.filter((i) => i.kind === "telemetry_logtype");
  return (
    <>
      <KpiStrip>
        <Kpi label="Last event seen" value={lastEvent ? `${agoText(lastEvent)}` : "—"} note={lastEvent ? clock(lastEvent, d.customer.timezone) : (main?.actual ?? "no event time recorded")} />
        <Kpi
          label="Expectation"
          value={main?.value != null ? (/^min/.test(main.unit ?? "min") ? `${main.value} min` : `${main.value} ${main.unit}`) : "—"}
          note={main ? `${KIND_WORD[main.kind] ?? main.kind}${main.sensitivity ? ` · level ${levelLabel(main.sensitivity)}` : ""}` : "none approved"}
        />
        {d.type === "host" &&
          (logs.length ? (
            <Kpi
              label="Expected log types arriving"
              value={`${logs.filter((i) => stateOf(i) === "healthy").length}/${logs.length}`}
              tone={logs.some((i) => ["broken", "degraded"].includes(stateOf(i))) ? "bad" : undefined}
              note={`${(d.logTypes?.length ?? d.seen.length) - logs.length} more discovered, not checked`}
            />
          ) : (
            // Nothing expected is not "0 of 0 arriving": the host check may be fine while no log type is watched.
            <Kpi label="Log-type monitoring" value="Not set up" tone="unk" note={`${d.logTypes?.length ?? d.seen.length} log types discovered · ${d.items.filter((i) => i.kind === "telemetry_logtype" && i.status === "proposed").length} proposed`} />
          ))}
        <Kpi label="Evidence" value={newest ? `${agoText(newest)}` : "none"} tone={stale ? "warn" : undefined} note={stale ? `${stale} check${stale === 1 ? "" : "s"} stale` : "last check result"} />
        <Kpi label="Open alarms" value={open.length} tone={open.length ? "bad" : undefined} note={`${d.issues.length - open.length} closed`} />
      </KpiStrip>
      {d.type === "host" && <Profile d={d} />}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        <Section title="What OpsX expects from this source" description={`${watched.length} approved`} flush>
          <ExpectList d={d} items={d.items} onLevel={onLevel} />
        </Section>
        <Section title="Events received" description="5-minute counts, up to 24 h" action={<MoreLink to={`${base}?tab=volume`}>Volume & quality</MoreLink>}>
          <VolumeChart d={d} />
        </Section>
      </div>
      <Section title="Reporting history" description="One square per hour, worst result in it" action={<MoreLink to={`${base}?tab=history`}>Full history</MoreLink>}>
        <HistoryRows d={d} watched={watched} compact />
      </Section>
    </>
  );
}

function ExpectList({ d, items, onLevel }: { d: Detail; items: Item[]; onLevel?: ((i: Item) => void) | null }) {
  if (items.length === 0) return <div className="px-5"><EmptyNote title="No expectation yet">Discovery proposes them in the customer's Setup.</EmptyNote></div>;
  const sorted = [...items].sort((a, b) => ORDER.indexOf(stateOf(a)) - ORDER.indexOf(stateOf(b)) || a.subject.localeCompare(b.subject));
  return (
    <ul className="divide-y">
      {sorted.map((i) => {
        const st = stateOf(i);
        return (
          <li key={i.id} className="flex items-start gap-3 px-5 py-2.5">
            <StatusBadge tone={toneOfState(st)} label={wordOf(st)} className="mt-0.5 shrink-0" />
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium text-foreground">{labelOf(i)}</span>
              <span className="block text-xs text-muted-foreground">
                {i.kind === "telemetry_logtype" ? `${i.log_role === "health" ? "health" : "security"} log · ` : ""}
                {i.status === "approved" && SILENCE.includes(i.kind) && i.sensitivity ? `level ${levelLabel(i.sensitivity)} · ` : ""}
                {i.explanation ?? i.actual ?? (st === "proposed" ? "waiting for approval, not judged" : "no result yet")}
              </span>
            </span>
            {onLevel && i.status === "approved" && SILENCE.includes(i.kind) && (
              <Button size="xs" variant="ghost" onClick={() => onLevel(i)} aria-label={`Edit level of ${labelOf(i)}`}>Level</Button>
            )}
            {i.issue_id ? (
              <Button asChild size="xs" variant="outline"><Link to={`/issues/${i.issue_id}`}>Alarm</Link></Button>
            ) : i.evaluated_at ? (
              <span className="text-xs text-muted-foreground tabular-nums">{ago(i.evaluated_at)}</span>
            ) : null}
          </li>
        );
      })}
      {d.type === "host" && d.seen.length > 0 && (
        <li className="px-5 py-2.5 text-xs text-muted-foreground">Seen on this host, not expected (never judged): {d.seen.map((s) => typeOfLog(s.subject)).join(", ")}</li>
      )}
    </ul>
  );
}

// What the host is. Each answer says whether the host reported it or OpsX inferred it, and from what.
function Profile({ d }: { d: Detail }) {
  const p = d.profile?.value;
  const row = (label: string, f: ProfileFact | null | undefined) => (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd>
        <span className={cn(!f && "text-muted-foreground")}>{factText(f)}</span>
        {f && <span className="block text-xs text-muted-foreground">{f.basis === "reported" ? "Reported by" : "Inferred from"} {f.evidence}</span>}
      </dd>
    </>
  );
  return (
    <Section title="Host profile" description={d.profile ? `From discovery on ${d.profile.connection}, ${agoText(d.profile.observed_at)}` : undefined}>
      {!p ? (
        <p className="text-sm text-muted-foreground"><Explain>{"Not learned yet: the next discovery (at most once a day) reads it. Until then the operating system, address and role are Unknown."}</Explain></p>
      ) : (
        <dl className="grid grid-cols-[120px_1fr] gap-x-4 gap-y-2 text-sm md:grid-cols-[120px_1fr_120px_1fr]">
          {row("Operating system", p.os)}
          {row("Version", p.version)}
          {row("Address", p.ip)}
          {row("Type", p.type)}
          <dt className="text-muted-foreground">Role</dt>
          <dd>{p.roles.length ? p.roles.map((r) => r.value).join(", ") : <span className="text-muted-foreground">Unknown</span>}{p.roles.length > 0 && <span className="block text-xs text-muted-foreground">Inferred from its log types</span>}</dd>
          <dt className="text-muted-foreground">Seen</dt>
          <dd>
            {p.firstSeen ? clock(p.firstSeen, d.customer.timezone) : "—"} → {p.lastSeen ? clock(p.lastSeen, d.customer.timezone) : "—"}
            <span className="block text-xs text-muted-foreground">first and last event in the last 14 days</span>
          </dd>
          <dt className="text-muted-foreground">Customer · Splunk</dt>
          <dd>{d.customer.name} · {d.profile!.connection}</dd>
          <dt className="text-muted-foreground">Indexes</dt>
          <dd className="font-mono text-xs">{p.indexes.join(", ") || "—"}</dd>
        </dl>
      )}
    </Section>
  );
}

// Every log type discovery learned on this host, with its rhythm and evidence, and whether OpsX checks it.
function LogTypes({ d, onLevel }: { d: Detail; onLevel: ((i: Item) => void) | null }) {
  const logs = d.items.filter((i) => i.kind === "telemetry_logtype");
  const ok = logs.filter((i) => stateOf(i) === "healthy").length;
  const lost = logs.filter((i) => ["broken", "degraded"].includes(stateOf(i))).length;
  const learned = d.logTypes ?? d.seen.map((s) => ({ subject: s.subject, value: { pattern: s.pattern ?? undefined } as LearnedType, observed_at: "", connection: "" }));
  const itemOf = new Map(logs.map((i) => [i.subject, i]));
  const statusOf = (subject: string, v: LearnedType): { tone: Tone; word: string } => {
    const i = itemOf.get(subject);
    if (i) return { tone: toneOfState(stateOf(i)), word: i.status === "proposed" ? "Proposed, waiting for approval" : wordOf(stateOf(i)) };
    if (v.hostTypes === 1) return { tone: "info", word: "Watched by the host check" };
    if (v.pattern === "learning") return { tone: "unk", word: "Still learning · not checked" };
    if (v.pattern === "event_driven") return { tone: "unk", word: "Not checked · silence proves nothing" };
    return { tone: "unk", word: "Not checked · not proposed" };
  };
  const proposed = logs.filter((i) => i.status === "proposed").length;
  return (
    <div className="flex flex-col gap-5">
      <p className="text-sm text-muted-foreground">
        {logs.length - proposed ? `${ok} of ${logs.length - proposed} expected log types arriving${lost ? ` · ${lost} missing` : ""}.` : "No log type of this host is expected yet, so none is checked."}{" "}
        {proposed ? `${proposed} proposed, waiting for approval. ` : ""}A host that still sends one log type isn't proof the others arrive: each expected one is checked on its own.
      </p>
      {proposed > 0 && (
        <div><Button asChild size="sm"><Link to={`/customers/${d.customer.id}/telemetry?mode=baselines`}>Review proposals (approve one or all)</Link></Button></div>
      )}
      <Section title={`Log types on this host (${learned.length})`} description="Learned from 14 days of hourly counts and the last 24 h. Each rhythm gets its own silence limit; event-driven ones are never judged by silence." flush>
        {learned.length === 0 ? (
          <div className="px-5"><EmptyNote title="No log type learned yet">Discovery reads them at most once a day.</EmptyNote></div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-5">Log type</TableHead>
                <TableHead>Rhythm</TableHead>
                <TableHead>First · last event</TableHead>
                <TableHead className="text-right">Events 24 h</TableHead>
                <TableHead className="text-right">Volume 24 h</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="pr-5">Level</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {[...learned].sort((a, b) => typeOfLog(a.subject).localeCompare(typeOfLog(b.subject))).map(({ subject, value: v }) => {
                const st = statusOf(subject, v);
                const t = typeOfLog(subject);
                return (
                  <TableRow key={subject}>
                    <TableCell className="pl-5 align-top">
                      <span className="block font-medium text-foreground">{categoryOf(t)}</span>
                      <span className="block font-mono text-xs text-muted-foreground">{t}</span>
                      <span className="block text-xs text-muted-foreground">{v.role === "health" ? "health log" : "security log"}</span>
                    </TableCell>
                    <TableCell className="max-w-64 align-top text-sm whitespace-normal">
                      {RHYTHM[v.pattern ?? ""] ?? "Not learned yet"}
                      {v.provisional && <span className="text-xs text-status-warn"> · provisional</span>}
                      <span className="block text-xs text-muted-foreground">{[everyText(v.typicalGapSeconds), v.limitMinutes ? `not reporting after ${v.limitMinutes} min` : null].filter(Boolean).join(" · ") || "—"}</span>
                      {v.why && <span className="block text-xs text-muted-foreground" title="Evidence">{v.why}</span>}
                    </TableCell>
                    <TableCell className="align-top text-xs whitespace-nowrap">
                      {v.firstEvent ? clock(v.firstEvent, d.customer.timezone) : "—"}
                      <span className="block">{v.lastEvent ?? v.lastBucket ? clock((v.lastEvent ?? v.lastBucket)!, d.customer.timezone) : "—"}</span>
                    </TableCell>
                    <TableCell className="text-right align-top tabular-nums">{v.events24h != null ? v.events24h.toLocaleString("en-US") : "—"}</TableCell>
                    <TableCell className="text-right align-top tabular-nums" title={v.bytes24h == null ? "No licence-log line for this host and log type (Splunk may have combined small values)" : undefined}>{v.bytes24h != null ? sizeOfBytes(v.bytes24h) : "—"}</TableCell>
                    <TableCell className="align-top"><StatusBadge tone={st.tone} label={st.word} /></TableCell>
                    <TableCell className="pr-5 align-top text-sm">
                      {(() => {
                        const i = itemOf.get(subject);
                        // Only an approved expectation has a level of its own; the others are not checked on their own.
                        if (!i || i.status !== "approved") return <span className="text-xs text-muted-foreground">—</span>;
                        return (
                          <span className="flex flex-col items-start gap-1">
                            <span title={LEVEL_MEANS(i)}>{levelLabel(i.sensitivity)}</span>
                            {onLevel && <Button size="xs" variant="outline" onClick={() => onLevel(i)}>Edit level</Button>}
                          </span>
                        );
                      })()}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </Section>
    </div>
  );
}

const SLOT: Record<string, string> = { healthy: "bg-status-ok/70", degraded: "bg-status-warn/80", broken: "bg-status-bad", unknown: "bg-status-unknown/50" };

// Per check, one square per hour. Grey = no stored result in that hour (OpsX wasn't checking), not "no logs".
function HistoryRows({ d, watched, compact }: { d: Detail; watched: Item[]; compact?: boolean }) {
  const hours = d.hours;
  const end = Math.floor(Date.now() / 3_600_000) * 3_600_000;
  const buckets = Array.from({ length: hours }, (_, i) => new Date(end - (hours - 1 - i) * 3_600_000).toISOString());
  const at = new Map(d.history.map((h) => [`${h.id}|${new Date(h.at).toISOString()}`, h.condition]));
  const list = compact ? watched.filter((i) => i.kind.startsWith("telemetry_")).slice(0, 6) : watched;
  const data = useBlock(() =>
    compact && d.hours === hours && watched.length <= 6
      ? null // The full history follows with the same rows.
      : {
          k: "lanes",
          label: `Hourly results, last ${hours === 168 ? "7 days" : `${hours} hours`} (worst result in each hour)`,
          times: buckets,
          rows: list.map((i) => ({ label: labelOf(i), cells: buckets.map((b) => { const c = at.get(`${i.id}|${b}`); return c ? toneOfState(c) : null; }) })),
          legend: [{ name: "Reporting", s: "ok" }, { name: "Late or partial", s: "warn" }, { name: "Not reporting", s: "bad" }, { name: "Couldn't evaluate", s: "unk" }],
        },
  );
  if (list.length === 0) return <p className="text-sm text-muted-foreground">No approved check, so no history.</p>;
  return (
    <div ref={data} className="space-y-1.5">
      {list.map((i) => (
        <div key={i.id} className="grid grid-cols-[minmax(110px,200px)_1fr] items-center gap-3">
          <span className="truncate text-xs" title={i.subject}>{labelOf(i)}</span>
          <div role="img" aria-label={`${labelOf(i)}: hourly results`} className="grid h-4 gap-px" style={{ gridTemplateColumns: `repeat(${buckets.length}, minmax(0, 1fr))` }}>
            {buckets.map((b) => {
              const c = at.get(`${i.id}|${b}`);
              return <span key={b} className={cn("rounded-[1px]", c ? (SLOT[c] ?? "bg-status-unknown/50") : "bg-muted")} title={`${clock(b, d.customer.timezone)}: ${c ? (STATE_WORD[c] ?? c) : "no check result"}`} />;
            })}
          </div>
        </div>
      ))}
      <div className="grid grid-cols-[minmax(110px,200px)_1fr] gap-3 pt-1">
        <span />
        <div className="flex justify-between text-[11px] text-muted-foreground">
          <span>{hours === 168 ? "7 days ago" : `${hours} h ago`}</span>
          <span>one square per hour · worst result</span>
          <span>now</span>
        </div>
      </div>
      <Legend items={[{ tone: "ok", name: "Reporting" }, { tone: "warn", name: "Late or partial" }, { tone: "bad", name: "Not reporting" }, { tone: "unk", name: "Couldn't evaluate" }]} />
    </div>
  );
}

function History({ d, watched }: { d: Detail; watched: Item[] }) {
  const tz = d.customer.timezone;
  const gaps = d.issues.filter(
    (i) => SILENCE.includes(d.items.find((x) => x.id === i.item_id)?.kind ?? "") && (Date.now() - new Date(i.started_at).getTime() <= d.hours * 3_600_000 || !i.closed_at),
  );
  return (
    <>
      <Section
        title={`Reporting interruptions, last ${d.hours === 168 ? "7 days" : `${d.hours} h`}`}
        description="A gap means no logs reached Splunk in that time. It doesn't prove the device was down: the forwarder, the network or the source itself may have stopped."
        action={<StatusBadge tone={gaps.some((g) => !g.closed_at) ? "bad" : gaps.length ? "warn" : "ok"} label={gaps.length ? `${gaps.length} recorded` : "None recorded"} />}
        flush
      >
        {gaps.length ? (
          <ul className="divide-y">
            {gaps.map((g) => {
              const item = d.items.find((i) => i.id === g.item_id);
              const what = item ? (item.kind === "telemetry_logtype" ? `${d.name} · ${typeOfLog(item.subject)}` : `${d.name} (${(KIND_WORD[item.kind] ?? "").toLowerCase()})`) : d.name;
              const endAt = g.closed_at ? new Date(g.closed_at).getTime() : Date.now();
              return (
                <li key={g.id} className="flex items-start gap-3 px-5 py-2.5 text-sm">
                  <StatusBadge tone={g.closed_at ? "ok" : "bad"} label={g.closed_at ? "Recovered" : "Ongoing"} className="mt-0.5 shrink-0" />
                  <span className="min-w-0 flex-1">
                    OpsX saw no logs from {what} reach Splunk from {clock(g.started_at, tz)}
                    {g.closed_at ? ` until ${clock(g.closed_at, tz)}` : " until now"}: {dur(endAt - new Date(g.started_at).getTime())}.
                  </span>
                  <MoreLink to={`/issues/${g.id}`}>Evidence</MoreLink>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="px-5 text-sm text-muted-foreground"><Explain>{"OpsX recorded no interruption for this source in the window. Every check result it stored says the source reported within its limit."}</Explain></p>
        )}
      </Section>
      <Section title="Check by check, hour by hour">
        <HistoryRows d={d} watched={watched} />
      </Section>
    </>
  );
}

function VolumeChart({ d }: { d: Detail }) {
  const v = d.volume;
  if (v.error) return <p className="text-sm text-muted-foreground">Splunk couldn't be read for this chart: {v.error}</p>;
  if (!v.points) return <p className="text-sm text-muted-foreground">No volume read for this source type.</p>;
  return (
    <div className="space-y-1">
      <LineChart
        label={`Events from ${d.name}`}
        unit="events"
        series={[{ name: "Events per 5 min", tone: "info", points: v.points.map((p) => ({ t: new Date(p.start).getTime(), v: p.count })) }]}
        limits={v.band ? [{ value: v.band.high, label: "usual high", tone: "unk" }, { value: v.band.low, label: "usual low", tone: "unk" }] : []}
      />
      <p className="text-xs text-muted-foreground">Usual range = 10th–90th percentile of the 24 h before the window. {v.source ? `Search: ${v.source}` : ""}</p>
    </div>
  );
}

function Volume({ d }: { d: Detail }) {
  const checks = d.items.filter((i) => ["telemetry_volume", "telemetry_quality"].includes(i.kind));
  const indexes = d.related.filter((r) => r.kind === "telemetry_index");
  return (
    <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
      <Section title="Events received" description={`5-minute counts, last ${Math.min(d.hours, 24)} h`}>
        <VolumeChart d={d} />
      </Section>
      <Section title="Volume and quality checks" flush>
        {checks.length ? (
          <ExpectList d={d} items={checks} />
        ) : (
          <p className="px-5 text-sm text-muted-foreground">
            Volume and quality are checked per index.
            {d.type !== "index" && indexes.length > 0 && (
              <>
                {" "}See{" "}
                {indexes.map((r) => (
                  <Link key={r.subject} className="text-primary hover:underline" to={sourcePath(d.customer.id, "index", r.subject)}>{r.subject} </Link>
                ))}
              </>
            )}
          </p>
        )}
      </Section>
    </div>
  );
}

const proofTone = (v: string): Tone => (/^No events/.test(v) ? "bad" : /gap\(s\)/.test(v) ? "warn" : /^Yes/.test(v) ? "ok" : "unk");
const proofWord = (v: string) => (/^No events/.test(v) ? "Nothing received" : /gap\(s\)/.test(v) ? "Partial" : /^Yes/.test(v) ? "Verified" : "Unclear");
const local = (t: number) => new Date(t - new Date(t).getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

// A manual, bounded check: what Splunk holds for this source in a chosen period (at most 31 days). The search is
// read-only on Splunk; OpsX stores the result as a signed record.
function Delivery({ d, onDone }: { d: Detail; onDone: () => void }) {
  const now = Date.now();
  const [subject, setSubject] = useState(d.deliverable[0] ?? "");
  const [from, setFrom] = useState(local(now - 3_600_000));
  const [to, setTo] = useState(local(now));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const [res, setRes] = useState<{ id: string; number: number; result: { verdict: string } } | null>(null);
  const run = async () => {
    setBusy(true);
    setErr(null);
    try {
      setRes(await api.post(`/delivery`, { customerId: d.customer.id, kind: d.type, subject, from: new Date(from).toISOString(), to: new Date(to).toISOString() }));
      onDone();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
      <Section title="Verify delivery" description="Read-only, bounded search · stored as a signed record">
        {d.deliverable.length === 0 ? (
          <EmptyNote title="Nothing to search">Discovery hasn't seen this source on the customer's Splunk, so there is nothing OpsX can search for it.</EmptyNote>
        ) : (
          <div className="space-y-3">
            <p className="text-sm">Did this source's logs reach Splunk in a period you choose? Use it as evidence in a customer meeting.</p>
            <div className="flex flex-wrap items-end gap-2">
              {d.deliverable.length > 1 && (
                <label className="grid gap-1 text-xs text-muted-foreground">
                  Source
                  <select className="h-8 rounded-md border bg-transparent px-2 text-sm text-foreground" value={subject} onChange={(e) => setSubject(e.target.value)}>
                    {d.deliverable.map((s) => <option key={s} value={s}>{s}</option>)}
                  </select>
                </label>
              )}
              <label className="grid gap-1 text-xs text-muted-foreground">
                From
                <Input type="datetime-local" className="h-8" value={from} onChange={(e) => setFrom(e.target.value)} />
              </label>
              <label className="grid gap-1 text-xs text-muted-foreground">
                To
                <Input type="datetime-local" className="h-8" value={to} onChange={(e) => setTo(e.target.value)} />
              </label>
              <Button size="sm" disabled={busy || !subject} onClick={run}>{busy ? "Checking…" : "Verify delivery"}</Button>
            </div>
            <p className="text-xs text-muted-foreground">
              Times in your browser's time zone. At most 31 days, never in the future.{" "}
              <Link to={`/telemetry/delivery?customer=${d.customer.id}&kind=${d.type}&subject=${encodeURIComponent(subject)}`} className="text-primary hover:underline">
                Full delivery check (customer's time zone, gaps and late data)
              </Link>
            </p>
            <ErrorBlock error={err} what="the delivery check" />
            {res && (
              <div className={cn("space-y-2 rounded-lg border p-3", proofTone(res.result.verdict) === "bad" && "border-status-bad/40", proofTone(res.result.verdict) === "warn" && "border-status-warn/40")}>
                <StatusBadge tone={proofTone(res.result.verdict)} label={proofWord(res.result.verdict)} />
                <p className="text-sm">{res.result.verdict}</p>
                <MoreLink to={`/telemetry/delivery?customer=${d.customer.id}`}>Open signed record #{res.number}</MoreLink>
              </div>
            )}
          </div>
        )}
      </Section>
      <Section title="Earlier verifications" description={'"Verified" = events with no gap longer than the usual rhythm. "Partial" = events with gaps. "Nothing received" = no events.'} action={<span className="text-sm text-muted-foreground">{d.proofs.length}</span>} flush>
        {d.proofs.length ? (
          <ul className="divide-y">
            {d.proofs.map((p) => (
              <li key={p.id} className="flex items-center gap-3 px-5 py-2.5 text-sm">
                <StatusBadge tone={proofTone(p.verdict)} label={proofWord(p.verdict)} />
                <span className="min-w-0 flex-1">#{p.number} · {clock(p.window_from, d.customer.timezone)} – {clock(p.window_to, d.customer.timezone)}</span>
                <span className="text-xs text-muted-foreground">{agoText(p.created_at)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="px-5 text-sm text-muted-foreground">No verification has been run for this source.</p>
        )}
      </Section>
    </div>
  );
}

function Issues({ d }: { d: Detail }) {
  const open = d.issues.filter((i) => !i.closed_at);
  const closed = d.issues.filter((i) => i.closed_at);
  const tz = d.customer.timezone;
  const row = (i: Issue) => {
    const item = d.items.find((x) => x.id === i.item_id);
    return (
      <li key={i.id} className="flex items-center gap-3 px-5 py-2.5 text-sm">
        <StatusBadge tone={i.closed_at ? "ok" : toneOf(i.condition)} label={i.closed_at ? "Closed" : "Open"} />
        <Link to={`/issues/${i.id}`} className="min-w-0 flex-1 truncate hover:underline">
          {i.title}
          {item?.kind === "telemetry_logtype" ? ` · ${typeOfLog(item.subject)}` : ""}
        </Link>
        <span className="text-xs text-muted-foreground">{clock(i.started_at, tz)}</span>
      </li>
    );
  };
  return (
    <>
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        <Section title="Open alarms" className={open.length ? "border-status-bad/40" : undefined} flush>
          {open.length ? <ul className="divide-y">{open.map(row)}</ul> : <p className="px-5 text-sm text-muted-foreground">No open alarm on this source.</p>}
        </Section>
        <Section title="Earlier alarms" description="Last 20" flush>
          {closed.length ? <ul className="divide-y">{closed.map(row)}</ul> : <p className="px-5 text-sm text-muted-foreground">None recorded.</p>}
        </Section>
      </div>
      <Section title="Latest evidence per check" flush>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="pl-5">Check</TableHead>
              <TableHead>Result</TableHead>
              <TableHead>Measured</TableHead>
              <TableHead>Evidence</TableHead>
              <TableHead className="pr-5">Checked</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {d.items
              .filter((i) => i.status === "approved")
              .map((i) => (
                <TableRow key={i.id}>
                  <TableCell className="pl-5"><div className="text-sm">{labelOf(i)}</div><div className="font-mono text-xs text-muted-foreground">{i.subject}</div></TableCell>
                  <TableCell><StatusBadge tone={toneOfState(stateOf(i))} label={wordOf(stateOf(i))} /></TableCell>
                  <TableCell className="max-w-72 text-sm whitespace-normal">{i.actual ?? "—"}</TableCell>
                  <TableCell className="text-sm">{i.evidence?.replace("_", " ") ?? "—"}{i.stale ? " · stale" : ""}</TableCell>
                  <TableCell className="pr-5 text-sm text-muted-foreground">{i.evaluated_at ? `${agoText(i.evaluated_at)}` : "never"}</TableCell>
                </TableRow>
              ))}
          </TableBody>
        </Table>
      </Section>
    </>
  );
}

function Related({ d }: { d: Detail }) {
  const groups: Array<[string, typeof d.related]> = [
    ["Indexes", d.related.filter((r) => r.kind === "telemetry_index")],
    ["Hosts", d.related.filter((r) => r.kind === "telemetry_host")],
    ["Sourcetypes", d.related.filter((r) => r.kind === "telemetry_sourcetype")],
  ];
  return (
    <div className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-4">
      {groups.map(([title, list]) => (
        <Section key={title} title={title} action={<span className="text-sm text-muted-foreground">{list.length}</span>}>
          {list.length ? (
            <ul className="space-y-1.5">
              {list.map((r) => {
                const s = sourceOf(r);
                return (
                  <li key={r.kind + r.subject} className="flex items-center gap-2 text-sm">
                    <StatusBadge condition={r.condition ?? "unknown"} />
                    {s ? <Link className="truncate font-mono text-xs hover:underline" to={sourcePath(d.customer.id, s.type, s.name)}>{s.name}</Link> : <span className="truncate">{r.subject}</span>}
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">None recorded in OpsX's expectations.</p>
          )}
        </Section>
      ))}
      <Section title="Splunk environment" action={<MoreLink to={`/topology?customer=${d.customer.id}`}>Topology</MoreLink>}>
        <ul className="space-y-1.5 text-sm">
          {d.connections.map((c) => (
            <li key={c.id}><Link to={`/splunk/${c.id}`} className="hover:underline">{c.name}</Link></li>
          ))}
        </ul>
        <p className="mt-2 text-xs text-muted-foreground">Relationships come from approved expectations, not from inferred topology links.</p>
      </Section>
    </div>
  );
}
