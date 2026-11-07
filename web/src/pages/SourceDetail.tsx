import { useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { api } from "../api";
import { ErrorNote, useLoad } from "../ui";
import { Topbar } from "../kit";
import { EmptyState, Skeleton } from "../console/ds";
import { TimeChart } from "../console/TimeChart";
import { sourceOf, sourcePath, type SourceType } from "../console/SourceTable";
import { sinceAgo } from "../console/ui";
import { levelLabel } from "./LevelEditor";
import {
  Card,
  Go,
  Legend,
  StateStrip,
  Tag,
  toneOfCondition,
  type DeckTone,
  type SlotState,
} from "../console/deck";

// Telemetry · Source detail. Primary question: "Is this source delivering everything OpsX expects from it, and since when not?"
// A source = a host, an index or a sourcetype of one customer, with every expectation OpsX holds about it.
// Owner API: GET /api/telemetry/sources/:customerId/:type/:name. Delivery checks reuse POST /api/delivery.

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
  related: Array<{ kind: string; subject: string; condition: string | null }>;
  volume: {
    points: Array<{ start: string; count: number }> | null;
    band?: { low: number; high: number };
    source?: string;
    error?: string;
  };
}

const TYPE_WORD = {
  host: "Host",
  index: "Index",
  sourcetype: "Sourcetype",
} as const;
const KIND_WORD: Record<string, string> = {
  telemetry_host: "Host keeps reporting",
  telemetry_logtype: "Expected log type",
  telemetry_forwarder: "Forwarder connected",
  telemetry_index: "Index keeps receiving",
  telemetry_sourcetype: "Sourcetype keeps arriving",
  telemetry_volume: "Normal volume",
  telemetry_quality: "On time and well-formed",
  index_retention: "Retention",
  ingestion_allowance: "Daily allowance",
};
const STATE_WORD: Record<string, string> = {
  healthy: "OK",
  degraded: "Late or partial",
  broken: "Failing",
  unknown: "No evidence",
};
const SLOT: Record<string, SlotState> = {
  healthy: "ok",
  degraded: "warn",
  broken: "bad",
  unknown: "unk",
};
const TABS = [
  ["overview", "Overview"],
  ["logtypes", "Log types"],
  ["history", "Reporting history"],
  ["volume", "Volume & quality"],
  ["delivery", "Delivery"],
  ["issues", "Issues & evidence"],
  ["related", "Related"],
] as const;
type Tab = (typeof TABS)[number][0];

const stateOf = (i: Item) =>
  i.status !== "approved"
    ? "proposed"
    : !i.condition || i.stale
      ? "unknown"
      : i.condition;
const toneOf = (s: string): DeckTone =>
  s === "proposed" ? "info" : toneOfCondition(s === "unknown" ? null : s);
const after = (subject: string) => subject.slice(subject.indexOf("/") + 1);
const typeOfLog = (subject: string) => after(subject).split("|")[1] ?? subject;
const clock = (iso: string, tz: string) =>
  new Date(iso).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: tz,
  });
const dur = (ms: number) => {
  const m = Math.max(1, Math.round(ms / 60_000));
  return m < 60
    ? `${m} min`
    : m < 1440
      ? `${Math.floor(m / 60)} h ${m % 60} min`
      : `${Math.floor(m / 1440)} d ${Math.floor((m % 1440) / 60)} h`;
};
const SILENCE = [
  "telemetry_host",
  "telemetry_logtype",
  "telemetry_index",
  "telemetry_sourcetype",
  "telemetry_forwarder",
];
const ORDER = ["broken", "degraded", "unknown", "healthy", "proposed"];

// The answer first: what this source's state means, in one sentence.
function meaning(d: Detail, watched: Item[]): string {
  const word = TYPE_WORD[d.type].toLowerCase();
  if (watched.length === 0)
    return `OpsX has no approved expectation for this ${word} yet, so it doesn't judge it.`;
  const bad = watched.filter((i) =>
    ["broken", "degraded"].includes(stateOf(i)),
  );
  const unk = watched.filter((i) => stateOf(i) === "unknown");
  const main = watched.find((i) => i.kind === `telemetry_${d.type}`);
  const lost = bad
    .filter((i) => i.kind === "telemetry_logtype")
    .map((i) => typeOfLog(i.subject));
  if (d.type === "host" && main && stateOf(main) === "healthy" && lost.length)
    return `The host still sends logs, but ${lost.length === 1 ? `${lost[0]} has` : `${lost.length} expected log types have`} stopped arriving. Visibility is partial.`;
  if (bad.length)
    return `${bad.length} of ${watched.length} checks on this ${word} are failing: ${bad
      .map((i) => KIND_WORD[i.kind] ?? i.kind)
      .join(", ")
      .toLowerCase()}.`;
  if (unk.length)
    return `OpsX can't evaluate ${unk.length} of ${watched.length} checks right now. That is not the same as healthy.`;
  return `Everything OpsX expects from this ${word} is arriving (${watched.length} check${watched.length === 1 ? "" : "s"}).`;
}

export function SourceDetail() {
  const { customerId = "", type = "host", name = "" } = useParams();
  const [params, setParams] = useSearchParams();
  const tab: Tab = (TABS.find(([k]) => k === params.get("tab"))?.[0] ??
    "overview") as Tab;
  const [hours, setHours] = useState(24);
  const {
    data: d,
    error,
    reload,
  } = useLoad(
    () =>
      api.get<Detail>(
        `/telemetry/sources/${customerId}/${type}/${encodeURIComponent(name)}?hours=${hours}`,
      ),
    [customerId, type, name, hours],
  );
  const shown = TABS.filter(([k]) => k !== "logtypes" || type === "host");
  const go = (k: Tab) => {
    const p = new URLSearchParams(params);
    if (k === "overview") p.delete("tab");
    else p.set("tab", k);
    setParams(p, { replace: true });
  };
  const watched = d?.items.filter((i) => i.status === "approved") ?? [];
  const worst =
    ORDER.find((o) => watched.some((i) => stateOf(i) === o)) ?? "unknown";
  const tone = toneOf(worst);
  return (
    <>
      <Topbar
        crumbs={["Telemetry", "Sources", name]}
        tabs={shown.map(([k, label]) => ({
          label,
          to: `${sourcePath(customerId, type as SourceType, name)}${k === "overview" ? "" : `?tab=${k}`}`,
          active: tab === k,
        }))}
      />
      <ErrorNote error={error} />
      {!d && !error && <Skeleton rows={8} />}
      {d && (
        <div className="dk-page">
          <div className="dk-ident">
            <div>
              <span className="dk-avatar lg" aria-hidden="true">
                {TYPE_WORD[d.type][0]}
              </span>
              <div>
                <h1>
                  <span className="mono" style={{ fontSize: 24 }}>
                    {d.name}
                  </span>
                  <Tag tone={tone}>
                    {watched.length
                      ? (STATE_WORD[worst] ?? worst)
                      : "Not checked"}
                  </Tag>
                </h1>
                <p>
                  {TYPE_WORD[d.type]} ·{" "}
                  <Link to={`/customers/${d.customer.id}?tab=telemetry`}>
                    {d.customer.name}
                  </Link>{" "}
                  ·{" "}
                  {d.connections.length
                    ? d.connections
                        .map((c) =>
                          /^splunk\b/i.test(c.name)
                            ? c.name
                            : `Splunk ${c.name}`,
                        )
                        .join(", ")
                    : "No Splunk connected"}{" "}
                  · times in {d.customer.timezone}
                </p>
              </div>
            </div>
            <span className="dk-toggle" role="group" aria-label="Window">
              {[6, 24, 168].map((h) => (
                <button
                  key={h}
                  type="button"
                  aria-pressed={hours === h}
                  onClick={() => setHours(h)}
                >
                  {h === 168 ? "7 d" : `${h} h`}
                </button>
              ))}
            </span>
          </div>
          <p className="dk-sentence" style={{ fontSize: 15 }}>
            {meaning(d, watched)}
          </p>

          {tab === "overview" && <Overview d={d} watched={watched} go={go} />}
          {tab === "logtypes" && <LogTypes d={d} />}
          {tab === "history" && <History d={d} watched={watched} />}
          {tab === "volume" && <Volume d={d} />}
          {tab === "delivery" && <Delivery d={d} onDone={reload} />}
          {tab === "issues" && <Issues d={d} />}
          {tab === "related" && <Related d={d} />}
        </div>
      )}
    </>
  );
}

function Kpi({
  label,
  value,
  note,
  tone,
}: {
  label: string;
  value: string;
  note?: string;
  tone?: DeckTone;
}) {
  return (
    <span>
      <span className="dk-label">{label}</span>
      <span
        className={`dk-value${tone && tone !== "info" ? ` t-${tone}` : ""}`}
      >
        {value}
      </span>
      {note && <span className="dk-note">{note}</span>}
    </span>
  );
}

function Overview({
  d,
  watched,
  go,
}: {
  d: Detail;
  watched: Item[];
  go: (k: Tab) => void;
}) {
  const main =
    watched.find((i) => i.kind === `telemetry_${d.type}`) ?? watched[0] ?? null;
  const newest =
    watched
      .map((i) => i.evaluated_at)
      .filter((x): x is string => !!x)
      .sort()
      .pop() ?? null;
  const stale = watched.filter((i) => i.stale).length;
  const open = d.issues.filter((i) => !i.closed_at);
  const lastEvent =
    watched
      .map((i) => i.source_time)
      .filter((x): x is string => !!x)
      .sort()
      .pop() ?? null;
  const logs = watched.filter((i) => i.kind === "telemetry_logtype");
  return (
    <>
      <div className="dk-kpis">
        <Kpi
          label="Last event seen"
          value={lastEvent ? sinceAgo(lastEvent) : "—"}
          note={
            lastEvent
              ? clock(lastEvent, d.customer.timezone)
              : (main?.actual ?? "no event time recorded")
          }
        />
        <Kpi
          label="Expectation"
          value={
            main?.value != null
              ? /^min/.test(main.unit ?? "min")
                ? `${main.value} min`
                : `${main.value} ${main.unit}`
              : "—"
          }
          note={
            main
              ? `${KIND_WORD[main.kind] ?? main.kind}${main.sensitivity ? ` · level ${levelLabel(main.sensitivity)}` : ""}`
              : "none approved"
          }
        />
        {d.type === "host" && (
          <Kpi
            label="Log types arriving"
            value={`${logs.filter((i) => stateOf(i) === "healthy").length}/${logs.length}`}
            tone={
              logs.some((i) => ["broken", "degraded"].includes(stateOf(i)))
                ? "bad"
                : undefined
            }
            note={`${d.seen.length} more seen, not expected`}
          />
        )}
        <Kpi
          label="Evidence"
          value={newest ? sinceAgo(newest) : "none"}
          note={
            stale
              ? `${stale} check${stale === 1 ? "" : "s"} stale`
              : "last check result"
          }
          tone={stale ? "warn" : undefined}
        />
        <Kpi
          label="Open problems"
          value={String(open.length)}
          tone={open.length ? "bad" : undefined}
          note={`${d.issues.length - open.length} closed`}
        />
      </div>
      <div className="dk-row">
        <Card
          title="What OpsX expects from this source"
          tag={<span className="dk-note">{watched.length} approved</span>}
        >
          <ExpectList d={d} items={d.items} />
        </Card>
        <Card
          title="Events received"
          tag={<span className="dk-note">5-min counts, up to 24 h</span>}
          action={
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => go("volume")}
            >
              Volume & quality →
            </button>
          }
        >
          <VolumeChart d={d} height={150} W={460} />
        </Card>
      </div>
      <Card
        title="Reporting history"
        action={
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => go("history")}
          >
            Full history →
          </button>
        }
      >
        <HistoryRows d={d} watched={watched} compact />
      </Card>
    </>
  );
}

function ExpectList({ d, items }: { d: Detail; items: Item[] }) {
  if (items.length === 0)
    return (
      <p className="dk-note">
        No expectation yet. Discovery proposes them in Setup.
      </p>
    );
  const sorted = [...items].sort(
    (a, b) =>
      ORDER.indexOf(stateOf(a)) - ORDER.indexOf(stateOf(b)) ||
      a.subject.localeCompare(b.subject),
  );
  return (
    <ul className="dk-expect">
      {sorted.map((i) => {
        const st = stateOf(i);
        return (
          <li key={i.id}>
            <Tag tone={toneOf(st)}>
              {st === "proposed" ? "Proposed" : (STATE_WORD[st] ?? st)}
            </Tag>
            <span className="dk-expect-what">
              <strong>
                {i.kind === "telemetry_logtype"
                  ? typeOfLog(i.subject)
                  : (KIND_WORD[i.kind] ?? i.kind)}
              </strong>
              <span className="dk-note">
                {i.kind === "telemetry_logtype"
                  ? `${i.log_role === "health" ? "health" : "security"} log · `
                  : ""}
                {i.explanation ??
                  i.actual ??
                  (st === "proposed"
                    ? "waiting for approval, not judged"
                    : "no result yet")}
              </span>
            </span>
            <span className="dk-expect-end">
              {i.issue_id ? (
                <Link className="btn btn-sm" to={`/issues/${i.issue_id}`}>
                  Issue →
                </Link>
              ) : i.evaluated_at ? (
                <span className="dk-note">{sinceAgo(i.evaluated_at)}</span>
              ) : null}
            </span>
          </li>
        );
      })}
      {d.type === "host" && d.seen.length > 0 && (
        <li className="dk-expect-seen">
          <span className="dk-note">
            Seen on this host, not expected (never judged):{" "}
            {d.seen.map((s) => typeOfLog(s.subject)).join(", ")}
          </span>
        </li>
      )}
    </ul>
  );
}

function LogTypes({ d }: { d: Detail }) {
  const logs = d.items.filter((i) => i.kind === "telemetry_logtype");
  const ok = logs.filter((i) => stateOf(i) === "healthy").length;
  const lost = logs.filter((i) =>
    ["broken", "degraded"].includes(stateOf(i)),
  ).length;
  return (
    <div className="dk-row">
      <Card
        title="Expected log types"
        tag={
          <Tag tone={lost ? "bad" : logs.length ? "ok" : "unk"}>
            {logs.length ? `${ok} of ${logs.length} arriving` : "None expected"}
          </Tag>
        }
      >
        {logs.length ? (
          <ExpectList d={d} items={logs} />
        ) : (
          <p className="dk-note">
            No log type is expected from this host. Only hosts with two or more
            steady log types get them proposed.
          </p>
        )}
      </Card>
      <Card title="Seen, not expected">
        {d.seen.length ? (
          <ul className="dk-lines">
            {d.seen.map((s) => (
              <li key={s.subject}>
                <Tag tone="info">{s.pattern ?? "seen"}</Tag>
                <span className="mono">{typeOfLog(s.subject)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="dk-note">
            Every log type discovery saw on this host is expected or ignored.
          </p>
        )}
        <span className="dk-note">
          Event-driven or still-learning log types are listed, never judged by
          silence.
        </span>
      </Card>
    </div>
  );
}

// Per check, one slot per hour. Hatched = no stored result in that hour (OpsX wasn't checking), not "no logs".
function HistoryRows({
  d,
  watched,
  compact,
}: {
  d: Detail;
  watched: Item[];
  compact?: boolean;
}) {
  const hours = d.hours;
  const end = Math.floor(Date.now() / 3_600_000) * 3_600_000;
  const buckets = Array.from({ length: hours }, (_, i) =>
    new Date(end - (hours - 1 - i) * 3_600_000).toISOString(),
  );
  const at = new Map(
    d.history.map((h) => [
      `${h.id}|${new Date(h.at).toISOString()}`,
      h.condition,
    ]),
  );
  const list = compact
    ? watched.filter((i) => i.kind.startsWith("telemetry_")).slice(0, 6)
    : watched;
  if (list.length === 0)
    return <p className="dk-note">No approved check, so no history.</p>;
  return (
    <div className="dk-hist">
      {list.map((i) => (
        <div key={i.id} className="dk-hist-row">
          <span className="dk-hist-name" title={i.subject}>
            {i.kind === "telemetry_logtype"
              ? typeOfLog(i.subject)
              : (KIND_WORD[i.kind] ?? i.kind)}
          </span>
          <StateStrip
            label={i.subject}
            slots={buckets.map((b) => {
              const c = at.get(`${i.id}|${b}`);
              return {
                key: b,
                state: c ? (SLOT[c] ?? "unk") : "none",
                title: `${clock(b, d.customer.timezone)}: ${c ? (STATE_WORD[c] ?? c) : "no check result"}`,
              };
            })}
          />
        </div>
      ))}
      <span className="dk-axis">
        <span>{hours === 168 ? "7 days ago" : `${hours} h ago`}</span>
        <span>one slot per hour · worst result in it</span>
        <span>now</span>
      </span>
      <Legend
        items={[
          { tone: "ok", name: "Reporting" },
          { tone: "warn", name: "Late or partial" },
          { tone: "bad", name: "Not reporting" },
          { tone: "unk", name: "Couldn't evaluate" },
        ]}
      />
    </div>
  );
}

function History({ d, watched }: { d: Detail; watched: Item[] }) {
  const tz = d.customer.timezone;
  const gaps = d.issues.filter(
    (i) =>
      SILENCE.includes(d.items.find((x) => x.id === i.item_id)?.kind ?? "") &&
      (Date.now() - new Date(i.started_at).getTime() <= d.hours * 3_600_000 ||
        !i.closed_at),
  );
  return (
    <>
      <Card
        title={`Reporting interruptions, last ${d.hours === 168 ? "7 days" : `${d.hours} h`}`}
        tag={
          <Tag
            tone={
              gaps.some((g) => !g.closed_at)
                ? "bad"
                : gaps.length
                  ? "warn"
                  : "ok"
            }
          >
            {gaps.length ? `${gaps.length} recorded` : "None recorded"}
          </Tag>
        }
      >
        {gaps.length ? (
          <ul className="dk-lines dk-story">
            {gaps.map((g) => {
              const item = d.items.find((i) => i.id === g.item_id);
              const what = item
                ? item.kind === "telemetry_logtype"
                  ? `${d.name} · ${typeOfLog(item.subject)}`
                  : `${d.name} (${(KIND_WORD[item.kind] ?? "").toLowerCase()})`
                : d.name;
              const end = g.closed_at
                ? new Date(g.closed_at).getTime()
                : Date.now();
              return (
                <li key={g.id}>
                  <Tag tone={g.closed_at ? "ok" : "bad"}>
                    {g.closed_at ? "Recovered" : "Ongoing"}
                  </Tag>
                  <span>
                    OpsX saw no logs from {what} reach Splunk from{" "}
                    {clock(g.started_at, tz)}
                    {g.closed_at
                      ? ` until ${clock(g.closed_at, tz)}`
                      : " until now"}
                    : {dur(end - new Date(g.started_at).getTime())}.
                  </span>
                  <Link to={`/issues/${g.id}`}>Evidence →</Link>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="dk-sentence">
            OpsX recorded no interruption for this source in the window. Every
            check result it stored says the source reported within its limit.
          </p>
        )}
        <span className="dk-note">
          A gap means no logs reached Splunk in that time. It doesn't prove the
          device was down: the forwarder, the network or the source itself may
          have stopped.
        </span>
      </Card>
      <Card title="Check by check, hour by hour">
        <HistoryRows d={d} watched={watched} />
      </Card>
    </>
  );
}

function VolumeChart({
  d,
  height = 220,
  W,
}: {
  d: Detail;
  height?: number;
  W?: number;
}) {
  const v = d.volume;
  if (v.error)
    return (
      <p className="dk-note">
        Splunk couldn't be read for this chart: {v.error}
      </p>
    );
  if (!v.points)
    return <p className="dk-note">No volume read for this source type.</p>;
  return (
    <>
      <TimeChart
        label={`Events from ${d.name}`}
        unit="events"
        height={height}
        W={W}
        series={[
          {
            name: "Events per 5 min",
            tone: "info",
            points: v.points.map((p) => ({
              t: new Date(p.start).getTime(),
              v: p.count,
            })),
          },
        ]}
        limits={
          v.band
            ? [
                { value: v.band.high, label: "usual high", tone: "muted" },
                { value: v.band.low, label: "usual low", tone: "muted" },
              ]
            : []
        }
      />
      <span className="dk-note">
        Usual range = 10th–90th percentile of the 24 h before the window.{" "}
        {v.source ? `Search: ${v.source}` : ""}
      </span>
    </>
  );
}

function Volume({ d }: { d: Detail }) {
  const checks = d.items.filter((i) =>
    ["telemetry_volume", "telemetry_quality"].includes(i.kind),
  );
  return (
    <div className="dk-row">
      <Card
        title="Events received"
        tag={
          <span className="dk-note">
            5-min counts, last {Math.min(d.hours, 24)} h
          </span>
        }
      >
        <VolumeChart d={d} />
      </Card>
      <Card title="Volume and quality checks">
        {checks.length ? (
          <ExpectList d={d} items={checks} />
        ) : (
          <p className="dk-note">
            Volume and quality are checked per index.
            {d.type !== "index" &&
              d.related.some((r) => r.kind === "telemetry_index") && (
                <>
                  {" "}
                  See{" "}
                  {d.related
                    .filter((r) => r.kind === "telemetry_index")
                    .map((r) => (
                      <Link
                        key={r.subject}
                        to={sourcePath(d.customer.id, "index", r.subject)}
                      >
                        {r.subject}{" "}
                      </Link>
                    ))}
                </>
              )}
          </p>
        )}
      </Card>
    </div>
  );
}

const proofTone = (v: string): DeckTone =>
  /^No events/.test(v)
    ? "bad"
    : /gap\(s\)/.test(v)
      ? "warn"
      : /^Yes/.test(v)
        ? "ok"
        : "unk";
const proofWord = (v: string) =>
  /^No events/.test(v)
    ? "Nothing received"
    : /gap\(s\)/.test(v)
      ? "Partial"
      : /^Yes/.test(v)
        ? "Verified"
        : "Unclear";
const local = (t: number) => {
  const x = new Date(t - new Date(t).getTimezoneOffset() * 60_000);
  return x.toISOString().slice(0, 16);
};

// A manual, read-only, bounded check: what Splunk holds for this source in a chosen period (at most 31 days).
function Delivery({ d, onDone }: { d: Detail; onDone: () => void }) {
  const now = Date.now();
  const [subject, setSubject] = useState(d.deliverable[0] ?? "");
  const [from, setFrom] = useState(local(now - 3_600_000));
  const [to, setTo] = useState(local(now));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const [res, setRes] = useState<{
    id: string;
    number: number;
    result: { verdict: string };
  } | null>(null);
  const run = async () => {
    setBusy(true);
    setErr(null);
    try {
      setRes(
        await api.post(`/delivery`, {
          customerId: d.customer.id,
          kind: d.type,
          subject,
          from: new Date(from).toISOString(),
          to: new Date(to).toISOString(),
        }),
      );
      onDone();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="dk-row">
      <Card
        title="Verify delivery"
        tag={
          <span className="dk-note">
            read-only · bounded search · signed record
          </span>
        }
      >
        {d.deliverable.length === 0 ? (
          <p className="dk-note">
            Discovery hasn't seen this source on the customer's Splunk, so there
            is nothing OpsX can search for it.
          </p>
        ) : (
          <>
            <p className="dk-sentence">
              Did this source's logs reach Splunk in a period you choose? Use it
              for evidence in a customer meeting.
            </p>
            <div className="dk-form">
              {d.deliverable.length > 1 && (
                <label>
                  Source
                  <select
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                  >
                    {d.deliverable.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label>
                From
                <input
                  type="datetime-local"
                  value={from}
                  onChange={(e) => setFrom(e.target.value)}
                />
              </label>
              <label>
                To
                <input
                  type="datetime-local"
                  value={to}
                  onChange={(e) => setTo(e.target.value)}
                />
              </label>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={busy || !subject}
                onClick={run}
              >
                {busy ? "Checking…" : "Verify delivery"}
              </button>
            </div>
            <span className="dk-note">
              Times in your browser's time zone. At most 31 days, never in the
              future.
            </span>
            <ErrorNote error={err} />
            {res && (
              <div className={`dk-result t-${proofTone(res.result.verdict)}`}>
                <Tag tone={proofTone(res.result.verdict)}>
                  {proofWord(res.result.verdict)}
                </Tag>
                <p className="dk-sentence">{res.result.verdict}</p>
                <Go to={`/telemetry/delivery?customer=${d.customer.id}`}>
                  Open signed record #{res.number}
                </Go>
              </div>
            )}
          </>
        )}
      </Card>
      <Card
        title="Earlier verifications"
        tag={<span className="dk-note">{d.proofs.length}</span>}
      >
        {d.proofs.length ? (
          <ul className="dk-lines dk-story">
            {d.proofs.map((p) => (
              <li key={p.id}>
                <Tag tone={proofTone(p.verdict)}>{proofWord(p.verdict)}</Tag>
                <span>
                  #{p.number} · {clock(p.window_from, d.customer.timezone)} –{" "}
                  {clock(p.window_to, d.customer.timezone)}
                </span>
                <span>{sinceAgo(p.created_at)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="dk-note">
            No verification has been run for this source.
          </p>
        )}
        <span className="dk-note">
          "Verified" = Splunk holds events with no gap longer than the usual
          rhythm. "Partial" = events with gaps. "Nothing received" = no events
          in the window.
        </span>
      </Card>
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
      <li key={i.id}>
        <Tag tone={i.closed_at ? "ok" : toneOfCondition(i.condition)}>
          {i.closed_at ? "Closed" : "Open"}
        </Tag>
        <Link to={`/issues/${i.id}`}>
          {i.title}
          {item?.kind === "telemetry_logtype"
            ? ` · ${typeOfLog(item.subject)}`
            : ""}
        </Link>
        <span>{clock(i.started_at, tz)}</span>
      </li>
    );
  };
  return (
    <>
      <div className="dk-row even">
        <Card title="Open problems" tone={open.length ? "bad" : undefined}>
          {open.length ? (
            <ul className="dk-lines dk-story">{open.map(row)}</ul>
          ) : (
            <p className="dk-sentence">No open problem on this source.</p>
          )}
        </Card>
        <Card
          title="Earlier problems"
          tag={<span className="dk-note">last 20</span>}
        >
          {closed.length ? (
            <ul className="dk-lines dk-story">{closed.map(row)}</ul>
          ) : (
            <p className="dk-note">None recorded.</p>
          )}
        </Card>
      </div>
      <Card title="Latest evidence per check">
        <table className="dk-table">
          <thead>
            <tr>
              <th>Check</th>
              <th>Result</th>
              <th>Measured</th>
              <th>Evidence</th>
              <th>Checked</th>
            </tr>
          </thead>
          <tbody>
            {d.items
              .filter((i) => i.status === "approved")
              .map((i) => (
                <tr key={i.id}>
                  <td>
                    {i.kind === "telemetry_logtype"
                      ? typeOfLog(i.subject)
                      : (KIND_WORD[i.kind] ?? i.kind)}
                    <div className="dk-note mono">{i.subject}</div>
                  </td>
                  <td>
                    <Tag tone={toneOf(stateOf(i))}>
                      {STATE_WORD[stateOf(i)] ?? stateOf(i)}
                    </Tag>
                  </td>
                  <td className="small">{i.actual ?? "—"}</td>
                  <td className="small">
                    {i.evidence?.replace("_", " ") ?? "—"}
                    {i.stale ? " · stale" : ""}
                  </td>
                  <td className="small">
                    {i.evaluated_at ? sinceAgo(i.evaluated_at) : "never"}
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
      </Card>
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
    <div className="dk-grid3">
      {groups.map(([title, list]) => (
        <Card
          key={title}
          title={title}
          tag={<span className="dk-note">{list.length}</span>}
        >
          {list.length ? (
            <ul className="dk-lines">
              {list.map((r) => {
                const s = sourceOf(r);
                const st = r.condition ?? "unknown";
                return (
                  <li key={r.kind + r.subject}>
                    <Tag tone={toneOfCondition(r.condition)}>
                      {STATE_WORD[st] ?? st}
                    </Tag>
                    {s ? (
                      <Link to={sourcePath(d.customer.id, s.type, s.name)}>
                        {s.name}
                      </Link>
                    ) : (
                      <span>{r.subject}</span>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="dk-note">None recorded in OpsX's expectations.</p>
          )}
        </Card>
      ))}
      <Card title="Splunk environment">
        <ul className="dk-lines">
          {d.connections.map((c) => (
            <li key={c.id}>
              <Link to={`/infrastructure/${c.id}`}>{c.name}</Link>
            </li>
          ))}
        </ul>
        <span className="dk-note">
          Relationships come from approved expectations, not from inferred
          topology links.
        </span>
        <Go to={`/topology?customer=${d.customer.id}`}>Open topology</Go>
      </Card>
    </div>
  );
}
