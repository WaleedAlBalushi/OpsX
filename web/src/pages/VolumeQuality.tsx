import { Link } from "react-router-dom";
import { Activity } from "lucide-react";
import { api } from "../api";
import { Block } from "../console/ds";
import { Heading, Pill } from "../console/ui";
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
  stale: boolean;
  history: Array<{
    at: string;
    condition: string;
    detail: Record<string, number | undefined> | null;
  }>;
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
      {volume.map((i) => {
        const pts = i.history.map((h) => ({ t: new Date(h.at).getTime(), count: num(h.detail?.count), normal: num(h.detail?.normal) }));
        const normals = pts.map((p) => p.normal).filter((v): v is number => v !== null);
        const low = pts.filter((p) => p.count !== null && p.normal && p.count < p.normal * 0.5).length;
        const measured = pts.filter((p) => p.count !== null).length;
        const hour = (t: number) => new Date(t).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
        return (
          <Block
            key={i.id}
            title={`${i.subject} · ${low ? `below normal in ${low} of ${measured} hours` : measured ? "volume within its normal range" : "no measured hours yet"}`}
            note={`${i.customer} · events per hour, from the hourly check · last ${span}`}
            actions={<Pill state={i.stale ? "unknown" : i.condition} />}
          >
            <div className="ds-group-card" style={{ padding: "10px 14px" }}>
              <Bars
                points={pts.map((p) => ({
                  label: hour(p.t),
                  value: p.count,
                  tone: p.count === null ? undefined : p.normal && p.count < p.normal * 0.5 ? "warn" : "info",
                  tip: p.normal ? `normal for this hour about ${Math.round(p.normal).toLocaleString("en-US")}` : "no normal learned yet",
                }))}
                unit="events"
                height={150}
                band={normals.length ? { low: Math.min(...normals), high: Math.max(...normals), label: "normal range in this period" } : undefined}
                axis={pts.length ? [hour(pts[0]!.t), hour(pts[pts.length - 1]!.t)] : undefined}
                ariaLabel={`Events per hour for ${i.subject}`}
              />
              <p className="small muted" style={{ margin: "6px 0 0" }}>
                Orange: under half of the normal for that hour. Gap: no measurement that hour. {i.explanation ?? i.actual}
              </p>
            </div>
          </Block>
        );
      })}
      {quality.map((i) => (
        <Block
          key={i.id}
          title={`${i.subject} · indexing delay`}
          note={`${i.customer} · minutes between an event's own time and when Splunk indexed it, 95th percentile`}
          actions={<Pill state={i.stale ? "unknown" : i.condition} />}
        >
          <div className="ds-group-card" style={{ padding: "10px 14px" }}>
          <TimeChart
            label={`Indexing delay for ${i.subject}`}
            unit="min"
            height={180}
            series={[
              {
                name: "Delay (p95)",
                points: i.history.map((h) => ({
                  t: new Date(h.at).getTime(),
                  v: num(h.detail?.p95Minutes ?? h.detail?.p95),
                })),
              },
            ]}
          />
          <p className="small muted">{i.explanation ?? i.actual}</p>
          </div>
        </Block>
      ))}
    </>
  );
}
