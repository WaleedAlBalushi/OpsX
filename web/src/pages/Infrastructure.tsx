import { daysToFloor } from "../forecast";
import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Server } from "lucide-react";
import { siemVerdict } from "../facts";
import { api } from "../api";
import { Empty, ErrorNote, Loading, PageHead, useLoad } from "../ui";
import { useInScope } from "../scope";
import {
  Bars,
  KeyValues,
  Progress,
  Section,
  Segmented,
  StateBadge,
  timeLabel,
  Topbar,
  Verdict,
} from "../kit";
import { ago } from "./Baseline";

// Infrastructure area: Servers · Server why? · Dependency map.

export const INFRA_TABS = [
  { label: "Environments", to: "/siem" },
  { label: "Server Performance", to: "/siem/performance" },
  { label: "Splunk Diagnostics", to: "/siem/diagnostics" },
  { label: "Scheduled Searches", to: "/siem/searches" },
  { label: "Topology", to: "/siem/topology" },
];
const TABS = INFRA_TABS;

// Splunk's default minFreeSpace (server.conf): below it, searches stop. Default — not read from the server.
const SPLUNK_MIN_FREE_MB = 5000;
const gb = (mb: number | null | undefined) =>
  mb == null ? "—" : `${(mb / 1024).toFixed(1)} GB`;

interface Partition {
  mount: string;
  capacityMb: number | null;
  availableMb: number | null;
}
interface Host {
  host: string;
  time: string | null;
  cpuPercent: number | null;
  memUsedMb: number | null;
  memTotalMb: number | null;
  load1m: number | null;
  partitions: Partition[];
}
interface Conn {
  id: string;
  name: string;
  host: string;
  port: number;
  status: string;
  customer_id: string | null;
  customer_name: string | null;
  health: { condition: string; explanation: string } | null;
  health_at: string | null;
  resources: { hosts: Host[]; error?: string } | null;
  resources_at: string | null;
}

const memPct = (h?: Host) =>
  h?.memUsedMb != null && h.memTotalMb
    ? (h.memUsedMb / h.memTotalMb) * 100
    : null;
const rootDisk = (h?: Host) =>
  h?.partitions.find((p) => p.mount === "/") ?? h?.partitions[0];
const lowDisk = (p?: Partition) =>
  p?.availableMb != null && p.availableMb < SPLUNK_MIN_FREE_MB * 1.2;

// --- Servers: "Are the servers that carry customer data healthy?" -------------------------------

export function Infrastructure() {
  const inScope = useInScope();
  const all = useLoad(() => api.get<Conn[]>("/infrastructure"));
  const error = all.error;
  const data = all.data?.filter((k) => inScope(k.customer_id));
  const [sel, setSel] = useState<string | null>(null);
  const picked = data?.find((k) => k.id === sel) ?? data?.[0];
  const hosts = (k: Conn) => k.resources?.hosts ?? [];
  const cond = (k: Conn) => k.health?.condition ?? "unknown";
  return (
    <>
      <Topbar crumbs={["SIEM & Infrastructure", "Server Performance"]} tabs={TABS} />
      <PageHead
        title="Servers"
        sub="Are the servers that carry customer data healthy? Click a server."
      />
      <ErrorNote error={error} />
      {!data && !error && <Loading />}
      {data && data.length === 0 && (
        <Empty
          icon={<Server size={22} />}
          title="No servers connected"
          action={
            <Link className="btn" to="/connections/manage">
              Add a connection
            </Link>
          }
        >
          Connect a Splunk server. OpsX reads its health report and its own CPU,
          memory and disk measurements.
        </Empty>
      )}
      {data && data.length > 0 && (
        <>
          <Verdict
            state={
              data.some((k) => hosts(k).some((h) => h.partitions.some(lowDisk)))
                ? "broken"
                : data.every((k) => cond(k) === "healthy")
                  ? "healthy"
                  : data.some((k) => cond(k) === "unknown")
                    ? "unknown"
                    : "degraded"
            }
            meta={[`${data.length} Splunk servers OpsX reads`]}
            title={(() => {
              const low = data.filter((k) =>
                hosts(k).some((h) => h.partitions.some(lowDisk)),
              ).length;
              const notOk = data.filter((k) => cond(k) !== "healthy").length;
              return low
                ? `${low} server${low > 1 ? "s" : ""} low on disk`
                : notOk
                  ? `${notOk} of ${data.length} servers not healthy`
                  : `All ${data.length} servers healthy`;
            })()}
            facts={[
              {
                label: "Healthy",
                value: `${data.filter((k) => cond(k) === "healthy").length} of ${data.length}`,
                note: "health report all green",
              },
              {
                label: "Low disk",
                value: String(
                  data.filter((k) =>
                    hosts(k).some((h) => h.partitions.some(lowDisk)),
                  ).length,
                ),
                note: "near Splunk's 5 GB search minimum",
              },
              {
                label: "No resource readings",
                value: String(data.filter((k) => !hosts(k).length).length),
                note: "CPU, memory, disk not reported",
              },
            ]}
          />
          <div className="split">
            <Section className="main-col">
              <div className="flush-table">
                <table>
                  <thead>
                    <tr>
                      <th>Server</th>
                      <th>Serves</th>
                      <th>CPU</th>
                      <th>Memory</th>
                      <th>Disk free</th>
                      <th>Access</th>
                      <th>State</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.map((k) => {
                      const h = hosts(k)[0];
                      const m = memPct(h);
                      const d = rootDisk(h);
                      return (
                        <tr
                          key={k.id}
                          className={`select-row${picked?.id === k.id ? " on" : ""}`}
                          onClick={() => setSel(k.id)}
                        >
                          <td>
                            <button
                              type="button"
                              className="linkbtn"
                              onClick={() => setSel(k.id)}
                            >
                              {k.name}
                            </button>
                            <div className="muted small mono">
                              {h?.host ?? k.host}
                            </div>
                          </td>
                          <td className="small">
                            {k.customer_name ?? "shared"}
                          </td>
                          <td className="small">
                            {h?.cpuPercent != null ? `${h.cpuPercent}%` : "—"}
                          </td>
                          <td className="small">
                            {m !== null ? `${Math.round(m)}%` : "—"}
                          </td>
                          <td
                            className={`small ${lowDisk(d) ? "tone-bad" : ""}`}
                          >
                            {gb(d?.availableMb)}
                          </td>
                          <td>
                            <StateBadge
                              value={k.status}
                              label={
                                k.status === "ok"
                                  ? "Verified"
                                  : k.status.replace("_", " ")
                              }
                            />
                          </td>
                          <td>
                            <StateBadge value={cond(k)} />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Section>
            {picked && (
              <Section
                className="side-col"
                title={picked.name}
                sub={`Splunk · ${picked.customer_name ?? "shared"} · ${picked.host}:${picked.port}`}
                actions={<StateBadge value={cond(picked)} />}
              >
                <p className="small">
                  {picked.health?.explanation ?? "Health report not read yet."}
                </p>
                {hosts(picked).map((h) => (
                  <KeyValues
                    key={h.host}
                    rows={[
                      ["Host", <span className="mono">{h.host}</span>],
                      [
                        "CPU",
                        h.cpuPercent != null
                          ? `${h.cpuPercent}%`
                          : "not reported",
                      ],
                      [
                        "Memory",
                        memPct(h) !== null
                          ? `${gb(h.memUsedMb)} of ${gb(h.memTotalMb)}`
                          : "not reported",
                      ],
                      ["Load (1 min, per CPU)", h.load1m ?? "not reported"],
                      ...h.partitions.map(
                        (p) =>
                          [
                            `Disk ${p.mount}`,
                            `${gb(p.availableMb)} free of ${gb(p.capacityMb)}`,
                          ] as [string, string],
                      ),
                      ["Measured", ago(h.time)],
                    ]}
                  />
                ))}
                {picked.resources?.error && (
                  <div className="alert alert-warn small">
                    {picked.resources.error}
                  </div>
                )}
                <div className="row" style={{ gap: 8 }}>
                  <Link
                    className="btn btn-sm btn-primary"
                    to={`/infrastructure/${picked.id}`}
                  >
                    Why? CPU · RAM · disk →
                  </Link>
                  <Link className="btn btn-sm" to="/siem/topology">
                    See on the map
                  </Link>
                  <Link
                    className="btn btn-sm"
                    to={`/changes/new?title=${encodeURIComponent(`Change on ${picked.name}`)}`}
                  >
                    Request a change
                  </Link>
                </div>
              </Section>
            )}
          </div>
          <p className="muted small">
            Measured by Splunk itself (_introspection, about every 10 min) and
            Splunk's health report, read every 5 min. Servers without Splunk
            need a cloud connector, which is not built yet.
          </p>
        </>
      )}
    </>
  );
}

// --- Server why?: "Why is this server under pressure?" ------------------------------------------

interface ServerData {
  processes: Array<{
    process: string;
    cpuPercent: number | null;
    memMb: number | null;
  }> | null;
  processesError: string | null;
  indexes: Array<{
    subject: string;
    size_mb: number | null;
    max_mb: number | null;
  }>;
  id: string;
  name: string;
  host: string;
  health: {
    value: {
      condition: string;
      explanation: string;
      notGreen?: Array<{ name: string; health: string; reasons: string[] }>;
    };
    observed_at: string;
  } | null;
  metrics: { value: { hosts: Host[] }; observed_at: string } | null;
  history: {
    resources: Array<{
      time: string;
      host: string;
      cpuPercent: number | null;
      memPercent: number | null;
    }>;
    disks: Array<{
      time: string;
      host: string;
      mount: string;
      availableMb: number | null;
      capacityMb: number | null;
    }>;
  } | null;
  historyError: string | null;
  conclusion: string | null;
  issues: Array<{
    id: string;
    title: string;
    condition: string;
    closed_at: string | null;
  }>;
}

type Metric = "cpu" | "memory" | "disk";

// The window in 10-minute slots (hourly for 7 days); slots without a reading stay null (drawn hatched).
function slots<T extends { time: string }>(
  rows: T[],
  value: (r: T) => number | null,
  hours = 24,
) {
  const step = hours > 48 ? 3_600_000 : 600_000;
  const end = Math.floor(Date.now() / step) * step;
  const out = [];
  for (let t = end - hours * 3_600_000 + step; t <= end; t += step) {
    const r = rows.find(
      (x) => Math.abs(new Date(x.time).getTime() - t) < step / 2,
    );
    out.push({ t, value: r ? value(r) : null });
  }
  return out;
}

// Who uses the resource: processes for CPU / memory (last 10 min), customer indexes by size for disk.
function TopConsumers({ d, metric }: { d: ServerData; metric: Metric }) {
  if (metric === "disk") {
    const top = Math.max(1, ...d.indexes.map((i) => i.size_mb ?? 0));
    return (
      <Section
        title="Top disk users"
        sub="Customer indexes by size · from Splunk index settings (internal indexes not included)"
      >
        {d.indexes.length === 0 && (
          <p className="muted small">
            No index sizes read yet — run discovery.
          </p>
        )}
        {d.indexes.map((i) => (
          <div key={i.subject} className="toprow">
            <span className="mono">{i.subject}</span>
            <Progress percent={((i.size_mb ?? 0) / top) * 100} />
            <span className="small">
              {i.size_mb == null
                ? "—"
                : i.size_mb < 1024
                  ? `${Math.round(i.size_mb)} MB`
                  : `${(i.size_mb / 1024).toFixed(2)} GB`}
            </span>
            <span className="small muted">
              {i.max_mb ? `max ${(i.max_mb / 1024).toFixed(0)} GB` : ""}
            </span>
          </div>
        ))}
      </Section>
    );
  }
  const key = metric === "cpu" ? "cpuPercent" : "memMb";
  const list = [...(d.processes ?? [])].sort(
    (a, b) => (b[key] ?? 0) - (a[key] ?? 0),
  );
  const top = Math.max(1, ...list.map((p) => p[key] ?? 0));
  return (
    <Section
      title={`Top processes by ${metric === "cpu" ? "CPU" : "memory"}`}
      sub="Average over the last 10 min · Splunk _introspection (PerProcess)"
    >
      {d.processesError && (
        <p className="small tone-warn">Not readable: {d.processesError}</p>
      )}
      {!d.processesError && list.length === 0 && (
        <p className="muted small">
          No per-process readings in the last 10 min.
        </p>
      )}
      {list.map((p) => (
        <div key={p.process} className="toprow">
          <span className="mono">{p.process}</span>
          <Progress
            percent={((p[key] ?? 0) / top) * 100}
            tone={
              metric === "cpu" && (p.cpuPercent ?? 0) > 80 ? "warn" : "info"
            }
          />
          <span className="small">
            {metric === "cpu"
              ? `${p.cpuPercent ?? "—"}%`
              : p.memMb == null
                ? "—"
                : `${p.memMb} MB`}
          </span>
          <span />
        </div>
      ))}
    </Section>
  );
}

export function ServerWhy() {
  const { id = "" } = useParams();
  const [hours, setHours] = useState<"6" | "24" | "168">("24");
  const { data, error } = useLoad(
    () => api.get<ServerData>(`/infrastructure/${id}?hours=${hours}`),
    [id, hours],
  );
  const [metric, setMetric] = useState<Metric>("disk");
  if (error) return <ErrorNote error={error} />;
  if (!data) return <Loading />;
  const now = data.metrics?.value.hosts[0];
  const host = now?.host ?? data.history?.resources[0]?.host;
  const res = (data.history?.resources ?? []).filter((r) => r.host === host);
  const mount = rootDisk(now)?.mount ?? "/";
  const disks = (data.history?.disks ?? []).filter(
    (d) => d.host === host && d.mount === mount,
  );
  const series =
    metric === "cpu"
      ? slots(res, (r) => r.cpuPercent, Number(hours))
      : metric === "memory"
        ? slots(res, (r) => r.memPercent, Number(hours))
        : slots(
            disks,
            (d) =>
              d.availableMb == null
                ? null
                : Math.round((d.availableMb / 1024) * 10) / 10,
            Number(hours),
          );
  const span = hours === "168" ? "7 d" : `${hours} h`;
  const diskDays =
    metric === "disk"
      ? daysToFloor(series, SPLUNK_MIN_FREE_MB / 1024)
      : null;
  const nowText =
    metric === "cpu"
      ? now?.cpuPercent != null
        ? `${now.cpuPercent}%`
        : "—"
      : metric === "memory"
        ? memPct(now) !== null
          ? `${Math.round(memPct(now)!)}%`
          : "—"
        : gb(rootDisk(now)?.availableMb);
  const notGreen = data.health?.value.notGreen ?? [];
  return (
    <>
      <Topbar crumbs={["SIEM & Infrastructure", "Server"]} tabs={TABS} />
      <Verdict
        state={data.health?.value.condition ?? "unknown"}
        meta={[
          <span className="mono" key="h">
            {host ?? data.host}
          </span>,
          "CPU, memory and disk as Splunk records them",
        ]}
        title={`${data.name}: ${siemVerdict(data.health?.value.condition ?? "unknown", notGreen)}`}
        facts={[
          {
            label: "CPU now",
            value: now?.cpuPercent != null ? `${now.cpuPercent}%` : "—",
          },
          {
            label: "Memory now",
            value: memPct(now) !== null ? `${Math.round(memPct(now)!)}%` : "—",
          },
          {
            label: `Disk free ${mount}`,
            value: gb(rootDisk(now)?.availableMb),
            note: "searches stop below 5 GB",
          },
        ]}
      >
        {data.conclusion && (
          <p className="cause">
            <strong>What OpsX found:</strong> {data.conclusion}
          </p>
        )}
        <Segmented
          label="Metric"
          value={metric}
          onChange={setMetric}
          options={[
            { key: "cpu", label: "CPU" },
            { key: "memory", label: "Memory" },
            { key: "disk", label: "Disk" },
          ]}
        />
      </Verdict>
      <div className="split">
        <div className="main-col stack">
          <Section
            title={`${metric === "disk" ? `Disk free on ${mount}` : metric === "cpu" ? "CPU used" : "Memory used"} · now ${nowText}`}
            sub={`Last ${span} in ${hours === "168" ? "1-hour" : "10-minute"} steps · hatched = no reading`}
            actions={
              <span className="row" style={{ gap: 8, alignItems: "center" }}>
                <Segmented
                  label="Time shown"
                  value={hours}
                  onChange={setHours}
                  options={[
                    { key: "6", label: "6 h" },
                    { key: "24", label: "24 h" },
                    { key: "168", label: "7 d" },
                  ]}
                />
                <StateBadge value={data.health?.value.condition ?? "unknown"} />
              </span>
            }
          >
            {data.historyError ? (
              <div className="alert alert-warn small">
                Could not read the history: {data.historyError}
              </div>
            ) : (
              <Bars
                points={series.map((s) => ({
                  label:
                    hours === "168"
                      ? `${new Date(s.t).toLocaleDateString("en-GB", { day: "numeric", month: "short" })} ${timeLabel(new Date(s.t).toISOString())}`
                      : timeLabel(new Date(s.t).toISOString()),
                  value: s.value,
                  tone:
                    s.value === null
                      ? undefined
                      : metric === "disk"
                        ? s.value * 1024 < SPLUNK_MIN_FREE_MB * 1.2
                          ? "bad"
                          : "info"
                        : s.value >= 90
                          ? "bad"
                          : s.value >= 80
                            ? "warn"
                            : "info",
                }))}
                max={metric === "disk" ? undefined : 100}
                unit={metric === "disk" ? "GB" : "%"}
                height={220}
                lines={
                  metric === "disk"
                    ? [
                        {
                          value: SPLUNK_MIN_FREE_MB / 1024,
                          label: "Splunk stops searches (5 GB default)",
                          tone: "bad",
                        },
                      ]
                    : [{ value: 90, label: "90%", tone: "warn" }]
                }
                axis={[
                  `-${span}`,
                  hours === "168" ? "-3.5 d" : `-${Number(hours) / 2} h`,
                  "now",
                ]}
                ariaLabel={`${metric} over the last ${span}`}
              />
            )}
          </Section>
          {diskDays !== null && (
            <div className="alert alert-warn small">
              Estimate: at the trend shown, {mount} reaches Splunk's minimum free
              space in about {Math.round(diskDays)} day
              {Math.round(diskDays) === 1 ? "" : "s"}. A straight-line estimate
              from this chart, not a measurement.
            </div>
          )}
          <TopConsumers d={data} metric={metric} />
        </div>
        <Section className="side-col" title="What OpsX checked">
          <KeyValues
            rows={[
              [
                "Splunk health report",
                <StateBadge
                  value={data.health?.value.condition ?? "unknown"}
                />,
              ],
              [
                "Red / yellow features",
                notGreen.length
                  ? notGreen.map((f) => f.name).join(", ")
                  : "none",
              ],
              ["Disk free", `${gb(rootDisk(now)?.availableMb)} on ${mount}`],
              [
                "CPU now",
                now?.cpuPercent != null ? `${now.cpuPercent}%` : "not reported",
              ],
              [
                "Memory now",
                memPct(now) !== null
                  ? `${Math.round(memPct(now)!)}%`
                  : "not reported",
              ],
              ["Read", data.health ? ago(data.health.observed_at) : "—"],
            ]}
          />
          {notGreen.map((f) => (
            <p key={f.name} className="small">
              <StateBadge
                value={f.health === "red" ? "broken" : "degraded"}
                label={f.health}
              />{" "}
              {f.name}
              {f.reasons[0] && <span className="muted"> — {f.reasons[0]}</span>}
            </p>
          ))}
          {data.issues.map((i) => (
            <Link
              key={i.id}
              className="why-link"
              to={`/issues/${i.id}`}
              style={{ width: "fit-content" }}
            >
              {i.closed_at ? "Resolved" : "Open"} issue: {i.title} →
            </Link>
          ))}
          <Link
            className="btn btn-sm"
            to={`/changes/new?title=${encodeURIComponent(`Change on ${data.name}`)}`}
          >
            Request a change
          </Link>
        </Section>
      </div>
      <p className="muted small">
        Sources: Splunk _introspection (Hostwide, Partitions) and
        server/health/splunkd. The 5 GB line is Splunk's default minFreeSpace,
        not read from this server.
      </p>
    </>
  );
}

// --- Dependency map: "Who depends on what — and how do we know?" ---------------------------------

interface MapData {
  customers: Array<{
    id: string;
    name: string;
    status: string;
    condition: string | null;
  }>;
  connections: Array<{
    id: string;
    name: string;
    customer_id: string | null;
    status: string;
    health: string | null;
  }>;
  indexes: Array<{
    connection_id: string;
    subject: string;
    events: number;
    customer_id: string | null;
    condition: string | null;
  }>;
  monitors: Array<{ connection_id: string; subject: string }>;
}

const STROKE: Record<string, string> = {
  healthy: "var(--ok)",
  degraded: "var(--warn)",
  broken: "var(--bad)",
};

export function DependencyMap() {
  const inScope = useInScope();
  const all = useLoad(() => api.get<MapData>("/map"));
  const error = all.error;
  // One customer: their boxes, the indexes they send to, and the servers carrying them (own or shared).
  const data = all.data && {
    ...all.data,
    customers: all.data.customers.filter((c) => inScope(c.id, true)),
    indexes: all.data.indexes.filter((x) => inScope(x.customer_id, true)),
    connections: all.data.connections.filter((k) => inScope(k.customer_id)),
  };
  const [sel, setSel] = useState<string | null>(null);
  if (error) return <ErrorNote error={error} />;
  if (!data) return <Loading />;
  // Four columns, left to right in the direction data travels: customer → index → Splunk → OpsX.
  const colX = [20, 250, 480, 720];
  const W = 190;
  const H = 52;
  const gapY = 18;
  const y = (i: number) => 50 + i * (H + gapY);
  const idx = data.indexes;
  const rows = Math.max(
    data.customers.length,
    idx.length,
    data.connections.length,
    1,
  );
  const height = y(rows) + 20;
  const pos = new Map<string, { x: number; y: number }>();
  data.customers.forEach((c, i) =>
    pos.set(`c:${c.id}`, { x: colX[0], y: y(i) }),
  );
  idx.forEach((x, i) =>
    pos.set(`i:${x.connection_id}:${x.subject}`, { x: colX[1], y: y(i) }),
  );
  data.connections.forEach((k, i) =>
    pos.set(`k:${k.id}`, { x: colX[2], y: y(i) }),
  );
  pos.set("opsx", {
    x: colX[3],
    y: y(Math.floor((data.connections.length - 1) / 2)),
  });

  type Edge = {
    from: string;
    to: string;
    kind: "data" | "read" | "monitor";
    label: string;
  };
  const edges: Edge[] = [
    ...idx
      .filter((x) => x.customer_id)
      .map((x) => ({
        from: `c:${x.customer_id}`,
        to: `i:${x.connection_id}:${x.subject}`,
        kind: "data" as const,
        label: "sends to",
      })),
    ...idx.map((x) => ({
      from: `i:${x.connection_id}:${x.subject}`,
      to: `k:${x.connection_id}`,
      kind: "data" as const,
      label: "stored in",
    })),
    ...data.connections.map((k) => ({
      from: `k:${k.id}`,
      to: "opsx",
      kind: "read" as const,
      label: "read by OpsX (REST 8089)",
    })),
    ...data.monitors.flatMap((m) =>
      idx
        .filter((x) => x.subject === m.subject)
        .map((x) => ({
          from: `k:${m.connection_id}`,
          to: `i:${x.connection_id}:${x.subject}`,
          kind: "monitor" as const,
          label: "monitors licence of",
        })),
    ),
  ];
  const path = (e: Edge) => {
    const a = pos.get(e.from);
    const b = pos.get(e.to);
    if (!a || !b) return "";
    const back = b.x < a.x;
    const x1 = back ? a.x : a.x + W;
    const x2 = back ? b.x + W : b.x;
    const y1 = a.y + H / 2;
    const y2 = b.y + H / 2;
    const mid = (x1 + x2) / 2;
    return `M${x1},${y1} C${mid},${y1} ${mid},${y2} ${x2},${y2}`;
  };
  const Node = ({
    id,
    title,
    sub,
    condition,
  }: {
    id: string;
    title: string;
    sub: string;
    condition: string | null;
  }) => {
    const p = pos.get(id)!;
    return (
      <g
        className={`node${sel === id ? " on" : ""}`}
        transform={`translate(${p.x},${p.y})`}
        onClick={() => setSel(sel === id ? null : id)}
        style={{ cursor: "pointer" }}
        role="button"
        tabIndex={0}
        aria-label={`${title}, ${condition ?? "not checked"}`}
        onKeyDown={(e) =>
          (e.key === "Enter" || e.key === " ") && setSel(sel === id ? null : id)
        }
      >
        <rect width={W} height={H} rx={10} />
        <circle
          cx={14}
          cy={H / 2}
          r={5}
          fill={STROKE[condition ?? ""] ?? "var(--muted-fg)"}
        />
        <text x={26} y={22} fontSize={13} fontWeight={600}>
          {title.length > 22 ? `${title.slice(0, 21)}…` : title}
        </text>
        <text x={26} y={39} className="sub">
          {sub}
        </text>
      </g>
    );
  };
  const related = sel
    ? edges.filter((e) => e.from === sel || e.to === sel)
    : [];
  const nameOf = (key: string) =>
    key === "opsx"
      ? "OpsX"
      : key.startsWith("c:")
        ? data.customers.find((c) => `c:${c.id}` === key)?.name
        : key.startsWith("k:")
          ? data.connections.find((k) => `k:${k.id}` === key)?.name
          : key.split(":").slice(2).join(":");
  return (
    <>
      <Topbar crumbs={["SIEM & Infrastructure", "Topology"]} tabs={TABS} />
      <PageHead
        title="Dependency Map"
        sub="Who depends on what — and how we know. Click a box to see its links."
      />
      <div className="split">
        <Section className="main-col" style={{ overflowX: "auto" }}>
          <svg
            className="diagram"
            viewBox={`0 0 ${colX[3] + W + 20} ${height}`}
            style={{ minWidth: 620 }}
            role="img"
            aria-label="Dependency map: customers send data to indexes, stored on Splunk servers, read by OpsX"
          >
            {["Customer", "Index (data)", "Splunk server", "OpsX"].map(
              (t, i) => (
                <text key={t} x={colX[i]} y={24} className="col">
                  {t}
                </text>
              ),
            )}
            {edges.map((e, i) => (
              <path
                key={i}
                d={path(e)}
                className={`edge${e.kind === "read" ? " read" : ""}`}
                style={{
                  stroke:
                    e.kind === "monitor"
                      ? "var(--shadow)"
                      : sel && (e.from === sel || e.to === sel)
                        ? "var(--primary)"
                        : undefined,
                  strokeWidth:
                    sel && (e.from === sel || e.to === sel) ? 2 : 1.2,
                  strokeDasharray: e.kind === "monitor" ? "2 4" : undefined,
                }}
              >
                <title>{`${nameOf(e.from)} ${e.label} ${nameOf(e.to)}`}</title>
              </path>
            ))}
            {data.customers.map((c) => (
              <Node
                key={c.id}
                id={`c:${c.id}`}
                title={c.name}
                sub={`${c.status} · ${c.condition ?? "not checked"}`}
                condition={c.condition}
              />
            ))}
            {idx.map((x) => (
              <Node
                key={`${x.connection_id}:${x.subject}`}
                id={`i:${x.connection_id}:${x.subject}`}
                title={x.subject}
                sub={`${Math.round(x.events).toLocaleString("en-US")} events / 24 h`}
                condition={x.condition}
              />
            ))}
            {data.connections.map((k) => (
              <Node
                key={k.id}
                id={`k:${k.id}`}
                title={k.name}
                sub={`health ${k.health ?? "unknown"}`}
                condition={k.health}
              />
            ))}
            {data.connections.length > 0 && (
              <Node id="opsx" title="OpsX" sub="reads only" condition={null} />
            )}
          </svg>
          <div className="legend">
            <span>── data flow (from discovery)</span>
            <span>- - - read by OpsX over Splunk REST</span>
            <span style={{ color: "var(--shadow)" }}>
              ··· central monitor reports licence use
            </span>
            <span>
              dot = latest check: green healthy · amber degraded · red broken ·
              grey unknown / not checked
            </span>
          </div>
        </Section>
        <Section
          className="side-col"
          title={sel ? nameOf(sel) : "Links"}
          sub={sel ? "How this connects, and the evidence" : "Click a box"}
        >
          {sel ? (
            related.length ? (
              related.map((e, i) => (
                <p key={i} className="small">
                  <strong>{nameOf(e.from)}</strong> {e.label}{" "}
                  <strong>{nameOf(e.to)}</strong>
                  <span className="muted">
                    {" "}
                    ·{" "}
                    {e.kind === "read"
                      ? "Connection Doctor and checks every 5 min"
                      : e.kind === "monitor"
                        ? "monitor records found by discovery"
                        : "index activity found by discovery (24 h)"}
                  </span>
                </p>
              ))
            ) : (
              <p className="muted small">No links recorded.</p>
            )
          ) : (
            <p className="muted small">
              Links come only from discovery and connections — nothing is drawn
              that OpsX has not seen. Hosts behind each index are on Telemetry ›
              Sources.
            </p>
          )}
        </Section>
      </div>
    </>
  );
}
