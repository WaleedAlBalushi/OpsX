import { Link } from "react-router-dom";
import { api } from "../api";
import { useLoad } from "../ui";
import { Skeleton } from "../console/ds";
import { categoryOf, sourceOf, sourcePath, type SourceRow } from "../console/SourceTable";
import { since, sinceAgo } from "../console/ui";
import {
  Card,
  Go,
  MiniBars,
  Segments,
  StateStrip,
  Tag,
  type DeckTone,
  type SlotState,
} from "../console/deck";

// Customer · Telemetry: one summary card per Telemetry view, each read from that view's own API and each with a
// button to the full view. No calculation of its own beyond counting what those APIs return.

const SOURCE_KINDS = [
  "telemetry_index",
  "telemetry_host",
  "telemetry_sourcetype",
  "telemetry_logtype",
  "telemetry_forwarder",
];
const short = (subject: string) =>
  subject.slice(subject.indexOf("/") + 1).replace("|", " · ") || subject;
const dur = (m: number) =>
  m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
const hm = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });

interface Cell {
  host: string;
  type: string;
  state: string;
  actual: string | null;
  itemId: string | null;
}
interface Matrix {
  hosts: string[];
  types: string[];
  cells: Cell[];
}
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
  buckets: string[];
  rows: Array<{ id: string; cells: Record<string, string> }>;
  episodes: Episode[];
}
interface VqItem {
  id: string;
  kind: string;
  subject: string;
  condition: string | null;
  actual: string | null;
  explanation: string | null;
  stale: boolean;
  history: Array<{
    at: string;
    condition: string;
    detail: Record<string, number | undefined> | null;
  }>;
}
interface Proof {
  id: string;
  number: number;
  subject: string;
  verdict: string;
  created_at: string;
}
interface BlindItem {
  id: string;
  subject: string;
  evidence: string | null;
}
interface Blind {
  noCheck: BlindItem[];
  cannotEvaluate: BlindItem[];
  metrics: Array<{ what: string; why: string }>;
  integrationFailed: Array<{ at: string }>;
  workerGaps: Array<{ from: string }>;
}

const toneOf = (
  c: string | null | undefined,
  stale?: boolean | null,
): DeckTone =>
  !c || stale
    ? "unk"
    : c === "healthy"
      ? "ok"
      : c === "broken"
        ? "bad"
        : c === "degraded"
          ? "warn"
          : "unk";

function Fact({
  n,
  label,
  tone,
}: {
  n: number | string;
  label: string;
  tone?: DeckTone;
}) {
  return (
    <span>
      <b className={tone && n !== 0 ? `t-${tone}` : undefined}>{n}</b>
      {label}
    </span>
  );
}

const Wait = () => <Skeleton rows={3} />;
const Failed = () => <p className="dk-note">Couldn't read this view.</p>;

export function CustomerTelemetry({ customerId }: { customerId: string }) {
  const q = `customer=${customerId}`;
  return (
    <div className="dk-page">
      <div className="dk-grid3">
        <SourcesCard customerId={customerId} q={q} />
        <LogTypesCard customerId={customerId} q={q} />
        <HistoryCard customerId={customerId} q={q} />
        <VolumeCard customerId={customerId} q={q} />
        <DeliveryCard customerId={customerId} q={q} />
        <BlindCard customerId={customerId} q={q} />
      </div>
    </div>
  );
}

type P = { customerId: string; q: string };

function SourcesCard({ customerId, q }: P) {
  const { data, error } = useLoad(
    () => api.get<SourceRow[]>("/telemetry"),
    [customerId],
  );
  const rows =
    data?.filter(
      (r) => r.customer_id === customerId && SOURCE_KINDS.includes(r.kind),
    ) ?? [];
  const n = (c: string) => rows.filter((r) => categoryOf(r) === c).length;
  const bad = n("not_reporting") + n("missing");
  const unknown = n("unknown");
  const stale = rows.filter((r) => r.stale).length;
  const newest =
    rows
      .map((r) => r.evaluated_at)
      .filter((x): x is string => !!x)
      .sort()
      .pop() ?? null;
  const hosts = new Set(
    rows.filter((r) => r.kind === "telemetry_host").map((r) => r.subject),
  ).size;
  const indexes = rows.filter((r) => r.kind === "telemetry_index").length;
  const problems = rows
    .filter((r) => categoryOf(r) !== "reporting")
    .slice(0, 3);
  return (
    <Card
      title="Source reporting"
      tone={bad ? "bad" : undefined}
      tag={
        data && (
          <Tag
            tone={bad ? "bad" : unknown ? "unk" : rows.length ? "ok" : "unk"}
          >
            {bad
              ? `${bad} not reporting`
              : unknown
                ? `${unknown} can't evaluate`
                : rows.length
                  ? "All reporting"
                  : "Nothing expected"}
          </Tag>
        )
      }
    >
      {error ? (
        <Failed />
      ) : !data ? (
        <Wait />
      ) : (
        <>
          <p className="dk-sentence">
            {rows.length === 0
              ? "No sources are expected yet. Approve the ones discovery found in Setup."
              : `OpsX checks ${rows.length} expectations on ${hosts} host${hosts === 1 ? "" : "s"} and ${indexes} index${indexes === 1 ? "" : "es"}.`}
          </p>
          <span className="dk-facts">
            <Fact n={n("reporting")} label="Reporting" tone="ok" />
            <Fact n={bad} label="Not reporting" tone="bad" />
            <Fact n={unknown} label="Can't evaluate" tone="unk" />
          </span>
          <Segments
            label="Sources"
            parts={[
              { value: n("reporting"), tone: "ok", name: "reporting" },
              { value: bad, tone: "bad", name: "not reporting" },
              { value: unknown, tone: "unk", name: "cannot evaluate" },
            ]}
          />
          {problems.length > 0 && (
            <ul className="dk-lines">
              {problems.map((r) => (
                <li key={r.id}>
                  <Tag tone={toneOf(r.condition, r.stale)}>
                    {categoryOf(r) === "unknown" ? "No evidence" : "Stopped"}
                  </Tag>
                  <Link
                    to={sourceOf(r) ? sourcePath(customerId, sourceOf(r)!.type, sourceOf(r)!.name) : `/telemetry?${q}`}
                  >
                    {short(r.subject)}
                  </Link>
                </li>
              ))}
            </ul>
          )}
          <span className="dk-card-foot">
            <span className="dk-note">
              {newest
                ? `Evidence checked ${sinceAgo(newest)}`
                : "Not checked yet"}
              {stale ? ` · ${stale} stale` : ""}
            </span>
            <Go to={`/telemetry?${q}`}>View sources</Go>
          </span>
        </>
      )}
    </Card>
  );
}

function LogTypesCard({ customerId, q }: P) {
  const { data, error } = useLoad(
    () => api.get<Matrix>(`/telemetry/matrix?customerId=${customerId}`),
    [customerId],
  );
  const expected =
    data?.cells.filter(
      (c) => !["seen", "waiting_approval"].includes(c.state),
    ) ?? [];
  const k = (s: string) => expected.filter((c) => c.state === s).length;
  const lost = expected.filter((c) => c.state === "lost");
  const waiting =
    data?.cells.filter((c) => c.state === "waiting_approval").length ?? 0;
  return (
    <Card
      title="Expected log types"
      tone={lost.length ? "bad" : undefined}
      tag={
        data && (
          <Tag
            tone={
              lost.length
                ? "bad"
                : k("cannot_evaluate")
                  ? "unk"
                  : expected.length
                    ? "ok"
                    : "unk"
            }
          >
            {lost.length
              ? `${lost.length} missing`
              : expected.length
                ? `${k("reporting")} of ${expected.length} arriving`
                : "None expected"}
          </Tag>
        )
      }
    >
      {error ? (
        <Failed />
      ) : !data ? (
        <Wait />
      ) : (
        <>
          <p className="dk-sentence">
            {expected.length === 0
              ? "No host is expected to send specific log types yet."
              : `${expected.length} host and log type pairs are expected across ${new Set(expected.map((c) => c.host)).size} hosts.`}
          </p>
          <span className="dk-facts">
            <Fact n={k("reporting")} label="Arriving" tone="ok" />
            <Fact n={lost.length} label="Missing" tone="bad" />
            <Fact
              n={k("cannot_evaluate") + k("no_check")}
              label="No result"
              tone="unk"
            />
          </span>
          <Segments
            label="Expected log types"
            parts={[
              { value: k("reporting"), tone: "ok", name: "arriving" },
              { value: lost.length, tone: "bad", name: "missing" },
              {
                value: k("cannot_evaluate") + k("no_check"),
                tone: "unk",
                name: "no result",
              },
            ]}
          />
          {lost.length > 0 && (
            <ul className="dk-lines">
              {lost.slice(0, 3).map((c) => (
                <li key={`${c.host}|${c.type}`}>
                  <Tag tone="bad">Missing</Tag>
                  <Link to={sourcePath(customerId, "host", c.host)}>{c.host} · {c.type}
                  </Link>
                </li>
              ))}
            </ul>
          )}
          <span className="dk-card-foot">
            <span className="dk-note">
              {waiting
                ? `${waiting} more waiting for approval`
                : "Only approved pairs are judged"}
            </span>
            <Go to={`/telemetry/matrix?${q}`}>View matrix</Go>
          </span>
        </>
      )}
    </Card>
  );
}

const SLOT: Record<string, SlotState> = {
  healthy: "ok",
  degraded: "warn",
  broken: "bad",
  unknown: "unk",
};
const WORSE: SlotState[] = ["bad", "warn", "unk", "ok", "none"];

function HistoryCard({ customerId, q }: P) {
  const { data, error } = useLoad(
    () =>
      api.get<History>(`/telemetry/history?customerId=${customerId}&hours=24`),
    [customerId],
  );
  const failed = data?.episodes.filter((e) => e.state === "failed") ?? [];
  const longest = failed.reduce<Episode | null>(
    (a, e) => (!a || e.minutes > a.minutes ? e : a),
    null,
  );
  const open = failed.filter((e) => !e.to);
  const slots = (data?.buckets ?? []).map((b) => {
    const states = (data?.rows ?? []).map(
      (r) => SLOT[r.cells[b] ?? ""] ?? "none",
    );
    const worst = WORSE.find((w) => states.includes(w)) ?? "none";
    return {
      key: b,
      state: worst,
      title: `${hm(b)}: ${worst === "none" ? "no check result" : worst === "ok" ? "every source reporting" : worst === "unk" ? "some sources couldn't be evaluated" : "a source wasn't reporting"}`,
    };
  });
  return (
    <Card
      title="Reporting history"
      tone={open.length ? "bad" : undefined}
      tag={
        data && (
          <Tag tone={open.length ? "bad" : failed.length ? "warn" : "ok"}>
            {open.length
              ? `${open.length} ongoing`
              : failed.length
                ? `${failed.length} interruption${failed.length === 1 ? "" : "s"}`
                : "No interruption seen"}
          </Tag>
        )
      }
    >
      {error ? (
        <Failed />
      ) : !data ? (
        <Wait />
      ) : (
        <>
          <p className="dk-sentence">
            {longest
              ? `Longest gap: OpsX saw nothing from ${short(longest.subject)} from ${hm(longest.from)}${longest.to ? ` to ${hm(longest.to)}` : " until now"} (${dur(longest.minutes)}).`
              : data.rows.length
                ? "In the last 24 h OpsX saw every checked source report within its usual rhythm."
                : "No source has a check result in the last 24 h."}
          </p>
          <span className="dk-facts">
            <Fact n={failed.length} label="Interruptions" tone="bad" />
            <Fact n={longest ? dur(longest.minutes) : "—"} label="Longest" />
            <Fact
              n={data.episodes.filter((e) => e.state === "unknown").length}
              label="Periods unchecked"
              tone="unk"
            />
          </span>
          <StateStrip
            slots={slots}
            label="Last 24 hours, worst source per hour"
          />
          <span className="dk-axis">
            <span>24 h ago</span>
            <span>hourly · worst source</span>
            <span>now</span>
          </span>
          <span className="dk-card-foot">
            <span className="dk-note">
              A gap means no logs reached Splunk, not that the device was down.
            </span>
            <Go to={`/telemetry/history?${q}`}>View history</Go>
          </span>
        </>
      )}
    </Card>
  );
}

const num = (v: unknown) => (typeof v === "number" ? v : null);

function VolumeCard({ customerId, q }: P) {
  const { data, error } = useLoad(
    () =>
      api.get<{ items: VqItem[] }>(
        `/console/volume-quality?hours=24&customerId=${customerId}`,
      ),
    [customerId],
  );
  const volume = data?.items.filter((i) => i.kind === "telemetry_volume") ?? [];
  const quality =
    data?.items.filter((i) => i.kind === "telemetry_quality") ?? [];
  const off = [...volume, ...quality].filter(
    (i) => i.condition && i.condition !== "healthy" && !i.stale,
  );
  const unchecked = [...volume, ...quality].filter(
    (i) => !i.condition || i.stale,
  ).length;
  const first = volume[0];
  const pts = (first?.history ?? [])
    .slice(-24)
    .map((h) => ({
      key: h.at,
      value: num(h.detail?.count),
      normal: num(h.detail?.normal),
      title: `${hm(h.at)}: ${num(h.detail?.count) ?? "not measured"} events${num(h.detail?.normal) !== null ? `, normal ${num(h.detail?.normal)}` : ""}`,
    }));
  const delay =
    quality
      .map((i) =>
        num(
          i.history.at(-1)?.detail?.p95Minutes ?? i.history.at(-1)?.detail?.p95,
        ),
      )
      .find((v) => v !== null) ?? null;
  return (
    <Card
      title="Volume & quality"
      tone={off.length ? "warn" : undefined}
      tag={
        data && (
          <Tag
            tone={
              off.length
                ? "warn"
                : unchecked
                  ? "unk"
                  : volume.length + quality.length
                    ? "ok"
                    : "unk"
            }
          >
            {off.length
              ? `${off.length} unusual`
              : unchecked
                ? "Not measured yet"
                : volume.length + quality.length
                  ? "Normal"
                  : "No checks"}
          </Tag>
        )
      }
    >
      {error ? (
        <Failed />
      ) : !data ? (
        <Wait />
      ) : volume.length + quality.length === 0 ? (
        <>
          <p className="dk-sentence">
            No volume or quality check is approved for this customer.
          </p>
          <span className="dk-card-foot">
            <span />
            <Go to={`/telemetry/volume?${q}`}>View analysis</Go>
          </span>
        </>
      ) : (
        <>
          <p className="dk-sentence">
            {off[0]?.explanation ??
              first?.explanation ??
              first?.actual ??
              "Waiting for the first measurement."}
          </p>
          <span className="dk-facts">
            <Fact n={volume.length} label="Volume checks" />
            <Fact n={off.length} label="Unusual now" tone="warn" />
            <Fact
              n={delay === null ? "—" : `${Math.round(delay)} min`}
              label="Index delay p95"
            />
          </span>
          {pts.filter((p) => p.value !== null).length >= 6 ? (
            <>
              <MiniBars
                points={pts}
                label={`${short(first!.subject)} event count per check against its normal`}
              />
              <span className="dk-axis">
                <span>{short(first!.subject)} · events per check</span>
                <span>- - normal</span>
              </span>
            </>
          ) : (
            <p className="dk-note">
              {pts.filter((p) => p.value !== null).length} measurement(s) so
              far: too few for a trend. Missing points are never shown as zero.
            </p>
          )}
          <span className="dk-card-foot">
            <span className="dk-note">
              {quality.length
                ? `${quality.length} quality check${quality.length === 1 ? "" : "s"}`
                : "No quality check"}
            </span>
            <Go to={`/telemetry/volume?${q}`}>View analysis</Go>
          </span>
        </>
      )}
    </Card>
  );
}

// A verification says what Splunk holds for a source in a window. "Yes" with no gap is verified; gaps are partial.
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

function DeliveryCard({ customerId, q }: P) {
  const { data, error } = useLoad(
    () => api.get<Proof[]>(`/delivery?customerId=${customerId}`),
    [customerId],
  );
  const list = data ?? [];
  return (
    <Card
      title="Delivery verification"
      tag={
        data && (
          <Tag tone={list.length ? proofTone(list[0]!.verdict) : "info"}>
            {list.length ? `Last: ${proofWord(list[0]!.verdict)}` : "None yet"}
          </Tag>
        )
      }
    >
      {error ? (
        <Failed />
      ) : !data ? (
        <Wait />
      ) : (
        <>
          <p className="dk-sentence">
            Check whether a source's logs reached Splunk in a chosen period,
            with a signed record you can show the customer.
          </p>
          {list.length ? (
            <ul className="dk-lines">
              {list.slice(0, 3).map((p) => (
                <li key={p.id}>
                  <Tag tone={proofTone(p.verdict)}>{proofWord(p.verdict)}</Tag>
                  <Link to={`/telemetry/delivery?${q}`}>
                    #{p.number} {short(p.subject)}
                  </Link>
                  <span>{sinceAgo(p.created_at)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="dk-note">
              No verification has been run for this customer.
            </p>
          )}
          <span className="dk-card-foot">
            <span className="dk-note">Read-only, bounded search</span>
            <Go to={`/telemetry/delivery?${q}`}>Verify delivery</Go>
          </span>
        </>
      )}
    </Card>
  );
}

function BlindCard({ customerId, q }: P) {
  const { data, error } = useLoad(
    () => api.get<Blind>(`/console/blindspots?customerId=${customerId}`),
    [customerId],
  );
  const parts = data
    ? [
        {
          n: data.cannotEvaluate.length,
          why: "checks run but their evidence is missing or old",
        },
        {
          n: data.noCheck.length,
          why: "approved items have no check result yet",
        },
        {
          n: data.metrics.length,
          why: "Splunk doesn't give OpsX some measurements",
        },
        {
          n: data.integrationFailed.length + data.workerGaps.length,
          why: "OpsX wasn't able to check for a while",
        },
      ]
    : [];
  const total = parts.reduce((a, p) => a + p.n, 0);
  const main = [...parts].sort((a, b) => b.n - a.n)[0];
  return (
    <Card
      title="Blind spots"
      tone={total ? "warn" : undefined}
      tag={
        data && (
          <Tag tone={total ? "warn" : "ok"}>
            {total ? `${total} can't be verified` : "None"}
          </Tag>
        )
      }
    >
      {error ? (
        <Failed />
      ) : !data ? (
        <Wait />
      ) : (
        <>
          <p className="dk-sentence">
            {total
              ? `Main reason: ${main!.why} (${main!.n}).`
              : "OpsX can verify everything it is expected to check for this customer."}
          </p>
          <span className="dk-facts">
            <Fact
              n={data.cannotEvaluate.length}
              label="No current evidence"
              tone="unk"
            />
            <Fact n={data.noCheck.length} label="No result yet" tone="unk" />
            <Fact n={data.metrics.length} label="Not readable" tone="unk" />
          </span>
          <span className="dk-card-foot">
            <span className="dk-note">
              Something OpsX can't see is never counted as healthy.
            </span>
            <Go to={`/telemetry/blindspots?${q}`}>Review blind spots</Go>
          </span>
        </>
      )}
    </Card>
  );
}
