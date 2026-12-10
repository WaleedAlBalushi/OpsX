import { daysToFloor } from "../forecast";
import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Server } from "lucide-react";
import { siemVerdict } from "../facts";
import { useView, ViewTabs } from "../console/ds";
import { CustomerSplunkEnv, type Env as EnvRow } from "./Environments";
import { TelemetrySiem } from "./Telemetry";
import { api } from "../api";
import { Empty, ErrorNote, Loading, PageHead, useLoad } from "../ui";
import { useInScope } from "../scope";
import {
  TopbarOff,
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
import { Explain } from "../app/explain";

// Infrastructure area: Servers · Server why? · Dependency map.

export const INFRA_TABS = [
  { label: "Environments", to: "/splunk" },
  { label: "Server Performance", to: "/splunk/performance" },
  { label: "Splunk Diagnostics", to: "/splunk/diagnostics" },
  { label: "Scheduled Searches", to: "/splunk/searches" },
  { label: "Forwarders", to: "/splunk/forwarders" },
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
      <Topbar crumbs={["Splunk Operations", "Server Performance"]} tabs={TABS} />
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
                  <Link className="btn btn-sm" to="/topology">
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
          <p className="muted small"><Explain>{"Measured by Splunk itself (_introspection, about every 10 min) and Splunk's health report, read every 5 min. Servers without Splunk need a cloud connector, which is not built yet."}</Explain></p>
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
  const [view, setView] = useView(["overview", "performance", "health"] as const);
  const envs = useLoad(() => api.get<{ environments: EnvRow[] }>("/console/overview"), [id]);
  const env = envs.data?.environments.find((e) => e.id === id) ?? null;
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
      <Topbar crumbs={["Splunk Operations", "Environments", data.name]} tabs={TABS} />
      <div className="dk-ident" style={{ marginBottom: 12 }}>
        <div>
          <span className="dk-avatar lg" aria-hidden="true">S</span>
          <div>
            <h1>{data.name}</h1>
            <p>Splunk environment · <span className="mono">{host ?? data.host}</span>{env?.lastRead ? ` · read ${ago(env.lastRead)}` : ""}</p>
          </div>
        </div>
        <ViewTabs
          label="Environment views"
          value={view}
          onChange={setView}
          options={[
            { key: "overview", label: "Overview" },
            { key: "performance", label: "Performance" },
            { key: "health", label: "Health & queues" },
          ]}
        />
      </div>
      {view === "overview" && (env ? <div className="dk-page"><CustomerSplunkEnv e={env} here /></div> : envs.error ? <ErrorNote error={envs.error} /> : <Loading />)}
      {view === "health" && (
        <TopbarOff.Provider value={true}>
          <TelemetrySiem only={id} />
        </TopbarOff.Provider>
      )}
      {view === "performance" && (<>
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
      <p className="muted small"><Explain>{"Sources: Splunk _introspection (Hostwide, Partitions) and server/health/splunkd. The 5 GB line is Splunk's default minFreeSpace, not read from this server."}</Explain></p>
      </>)}
    </>
  );
}

// --- Dependency map: "Who depends on what — and how do we know?" ---------------------------------
