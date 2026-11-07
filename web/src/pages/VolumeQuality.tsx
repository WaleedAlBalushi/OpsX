import { Link } from "react-router-dom";
import { Activity } from "lucide-react";
import { api } from "../api";
import { Card, Legend, Tag, toneOfCondition } from "../console/deck";
import { Heading } from "../console/ui";
import { TimeChart } from "../console/TimeChart";
import { Bars, Topbar } from "../kit";
import { useScope } from "../scope";
import { Empty, ErrorNote, Loading, useLoad } from "../ui";
import { TELEMETRY_TABS } from "./Telemetry";

// Telemetry · Volume & Quality. Primary question: "Are logs arriving in normal amounts, on time and usable?"
// Owner API: GET /api/console/volume-quality. Recorded check results only.

interface Item {
  id: string;
  kind: string;
  subject: string;
  customer: string;
  condition: string | null;
  actual: string | null;
  explanation: string | null;
  expected_value: number | null;
  stale: boolean;
  history: Array<{
    at: string;
    condition: string;
    detail: Record<string, number | undefined> | null;
  }>;
}

function worstDelay(quality: Item[]): { text: string; over: boolean } {
  const v = quality
    .map((i) => ({ p: num(i.history.at(-1)?.detail?.p95Minutes ?? i.history.at(-1)?.detail?.p95), max: i.expected_value }))
    .filter((x): x is { p: number; max: number | null } => x.p !== null)
    .sort((a, b) => b.p - a.p)[0];
  return v ? { text: `${Math.round(v.p)} min`, over: v.max !== null && v.p > v.max } : { text: "—", over: false };
}
function parsingTotal(quality: Item[]): number | null {
  const all = quality.map((i) => (i.history.at(-1)?.detail as { parsing?: { timestamp?: number; breaking?: number } } | undefined)?.parsing).filter(Boolean);
  return all.length ? all.reduce((a, p) => a + (p!.timestamp ?? 0) + (p!.breaking ?? 0), 0) : null;
}

const num = (v: unknown) => (typeof v === "number" ? v : null);

export function VolumeQuality() {
  const { scope, hours, tick } = useScope();
  const { data, error } = useLoad(
    () =>
      api.get<{ items: Item[] }>(
        `/console/volume-quality?hours=${hours}${scope ? `&customerId=${scope}` : ""}`,
      ),
    [scope, hours, tick],
  );
  const volume = data?.items.filter((i) => i.kind === "telemetry_volume") ?? [];
  const quality =
    data?.items.filter((i) => i.kind === "telemetry_quality") ?? [];
  const span = hours === 168 ? "7 days" : `${hours} hours`;
  return (
    <>
      <Topbar
        crumbs={["Telemetry", "Volume & Quality"]}
        tabs={TELEMETRY_TABS}
      />
      <ErrorNote error={error} />
      <Heading
        title="Volume and quality"
        sub={`Compared with each source's own normal for that hour, last ${span}. A drop is not an outage until checked against when the source normally reports.`}
      />
      {!data && !error && <Loading />}
      {data && data.items.length === 0 && (
        <Empty icon={<Activity size={22} />} title="No volume or quality checks yet">
          Approve them in{" "}
          <Link to="/connections/baselines">Technical baselines</Link>.
        </Empty>
      )}
      {data && data.items.length > 0 && (
        <div className="dk-kpis" style={{ marginBottom: 16 }}>
          <span><span className="dk-label">Volume checks</span><span className="dk-value">{volume.length}</span><span className="dk-note">{volume.filter((i) => !i.stale && i.condition && i.condition !== "healthy").length} unusual now</span></span>
          <span><span className="dk-label">Worst indexing delay</span><span className={`dk-value${worstDelay(quality).over ? " t-bad" : ""}`}>{worstDelay(quality).text}</span><span className="dk-note">95th percentile, latest hour</span></span>
          <span><span className="dk-label">Timestamp or parsing problems</span><span className={`dk-value${parsingTotal(quality) ? " t-warn" : ""}`}>{parsingTotal(quality) ?? "—"}</span><span className="dk-note">events, latest check</span></span>
          <span><span className="dk-label">Not measured</span><span className="dk-value">{data.items.filter((i) => !i.condition || i.stale).length}</span><span className="dk-note">checks without a fresh result</span></span>
        </div>
      )}
      <div className="dk-page">
      {volume.map((i) => {
        const pts = i.history.map((h) => ({ t: new Date(h.at).getTime(), count: num(h.detail?.count), normal: num(h.detail?.normal) }));
        const normals = pts.map((p) => p.normal).filter((v): v is number => v !== null);
        const floor = (i.expected_value ?? 50) / 100;
        const low = pts.filter((p) => p.count !== null && p.normal && p.count < p.normal * floor).length;
        const high = pts.filter((p) => p.count !== null && p.normal && p.count > p.normal * 2).length;
        const measured = pts.filter((p) => p.count !== null).length;
        const hour = (t: number) => new Date(t).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
        const st = i.stale ? "unknown" : i.condition;
        return (
          <Card
            key={i.id}
            tone={st === "broken" ? "bad" : st === "degraded" ? "warn" : undefined}
            title={`${i.subject} · events per hour`}
            tag={<Tag tone={toneOfCondition(st)}>{!st || st === "unknown" ? "Not measured" : st === "healthy" ? "Normal volume" : "Unusual volume"}</Tag>}
          >
            <p className="dk-sentence">
              {measured === 0
                ? "No hour has been measured yet."
                : low
                  ? `Below ${Math.round(floor * 100)}% of its normal in ${low} of ${measured} measured hours. A drop is a reason to check the source, not proof it stopped.`
                  : high
                    ? `More than double its normal in ${high} of ${measured} measured hours. OpsX raises an alarm only on drops; a rise is shown for context.`
                    : `Within its normal range in all ${measured} measured hours.`}{" "}
              <span className="dk-note">{i.explanation ?? ""}</span>
            </p>
            <Bars
              points={pts.map((p) => ({
                label: hour(p.t),
                value: p.count,
                tone: p.count === null ? undefined : p.normal && p.count < p.normal * floor ? "bad" : p.normal && p.count > p.normal * 2 ? "warn" : "info",
                tip: p.normal ? `normal for this hour about ${Math.round(p.normal).toLocaleString("en-US")}` : "no normal learned yet",
              }))}
              unit="events"
              height={160}
              band={normals.length ? { low: Math.min(...normals), high: Math.max(...normals), label: "normal for these hours" } : undefined}
              axis={pts.length ? [hour(pts[0]!.t), hour(pts[pts.length - 1]!.t)] : undefined}
              ariaLabel={`Events per hour for ${i.subject}`}
            />
            <Legend items={[{ tone: "info", name: "Measured, normal" }, { tone: "bad", name: `Below ${Math.round(floor * 100)}% of normal (alarm)` }, { tone: "warn", name: "Above double normal (no alarm)" }, { tone: "limit", name: "Normal range (median of earlier days)" }]} />
            <span className="dk-note">{i.customer} · hourly check · last {span}. A missing bar means no measurement that hour, never zero events.</span>
          </Card>
        );
      })}
      {quality.map((i) => {
        const last = i.history.at(-1)?.detail ?? null;
        const parsing = (last as { parsing?: { timestamp?: number; breaking?: number } } | null)?.parsing ?? null;
        const st = i.stale ? "unknown" : i.condition;
        return (
          <Card
            key={i.id}
            tone={st === "broken" ? "bad" : st === "degraded" ? "warn" : undefined}
            title={`${i.subject} · on time and well-formed`}
            tag={<Tag tone={toneOfCondition(st)}>{!st || st === "unknown" ? "Not measured" : st === "healthy" ? "On time" : "Arriving late"}</Tag>}
          >
            <p className="dk-sentence">
              {i.explanation ?? "Not measured yet."}
            </p>
            <div className="dk-row" style={{ gridTemplateColumns: "minmax(0, 2fr) minmax(220px, 1fr)" }}>
              <div>
                <TimeChart
                  label={`Indexing delay for ${i.subject}`}
                  unit="min"
                  height={180}
                  series={[
                    { name: "Delay, 95th percentile", tone: "info", points: i.history.map((h) => ({ t: new Date(h.at).getTime(), v: num(h.detail?.p95Minutes ?? h.detail?.p95) })) },
                    { name: "Delay, median", tone: "primary", dashed: true, points: i.history.map((h) => ({ t: new Date(h.at).getTime(), v: num(h.detail?.p50Minutes) })) },
                  ]}
                  limits={i.expected_value ? [{ value: i.expected_value, label: `allowed ${i.expected_value} min`, tone: "bad" }] : []}
                />
                <span className="dk-note">Minutes between an event's own time and when Splunk indexed it. Late events can be missed by searches that run on event time.</span>
              </div>
              <div className="dk-tiles" style={{ gridTemplateColumns: "minmax(0, 1fr)", alignContent: "start" }}>
                <span className="dk-tile">Events sampled<b>{num(last?.count)?.toLocaleString("en-US") ?? "—"}</b></span>
                <span className="dk-tile">Bad timestamps<b className={num(parsing?.timestamp) ? "t-warn" : undefined}>{num(parsing?.timestamp) ?? "—"}</b><span>Splunk couldn't read the event time</span></span>
                <span className="dk-tile">Broken lines<b className={num(parsing?.breaking) ? "t-warn" : undefined}>{num(parsing?.breaking) ?? "—"}</b><span>events split or merged wrongly</span></span>
                <span className="dk-tile">Too old / in the future<b>{num(last?.old) ?? "—"} / {num(last?.future) ?? "—"}</b><span>event time far from index time</span></span>
              </div>
            </div>
          </Card>
        );
      })}
      </div>
    </>
  );
}
