import { Link } from "react-router-dom";
import { Activity } from "lucide-react";
import { api } from "../api";
import { Heading, Panel, Pill } from "../console/ui";
import { TimeChart } from "../console/TimeChart";
import { Topbar } from "../kit";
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
      {volume.map((i) => (
        <Panel
          key={i.id}
          title={`Volume · ${i.subject}`}
          sub={`${i.customer} · events in the last full hour · recorded by the hourly check`}
          actions={<Pill state={i.stale ? "unknown" : i.condition} />}
        >
          <TimeChart
            label={`Hourly events for ${i.subject}, with the normal volume`}
            unit="events"
            series={[
              {
                name: "Events",
                points: i.history.map((h) => ({
                  t: new Date(h.at).getTime(),
                  v: num(h.detail?.count),
                })),
              },
              {
                name: "Normal",
                tone: "info",
                dashed: true,
                points: i.history.map((h) => ({
                  t: new Date(h.at).getTime(),
                  v: num(h.detail?.normal),
                })),
              },
            ]}
          />
          <p className="small muted">{i.explanation ?? i.actual}</p>
        </Panel>
      ))}
      {quality.map((i) => (
        <Panel
          key={i.id}
          title={`Delay and data quality · ${i.subject}`}
          sub={`${i.customer} · minutes between event time and indexed time`}
          actions={<Pill state={i.stale ? "unknown" : i.condition} />}
        >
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
        </Panel>
      ))}
    </>
  );
}
