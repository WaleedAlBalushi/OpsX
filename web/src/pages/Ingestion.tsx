import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { daysToFloor } from "../forecast";
import { Topbar } from "../kit";
import { useScope } from "../scope";
import { ErrorNote, Loading, useLoad } from "../ui";
import { Heading, Metric, Panel, Pill, since } from "../console/ui";
import { INGESTION_TABS } from "./ingestion-tabs";

// Ingestion & Licensing. Owner API: /api/ingestion/fleet. Two different limits stay apart: the allowance the customer
// was approved, and the capacity of the Splunk licence. Neither is ever derived from the other.

interface Row {
  id: string;
  customerId: string;
  customer: string;
  index: string;
  allowedMib: number;
  usedMib: number | null;
  percent: number | null;
  condition: string;
  explanation: string;
  evaluatedAt: string | null;
  hoursElapsed: number;
  projection: { value: number; confidence: "low" | "medium" } | null;
  signal: "learning" | "normal" | "high" | "low";
  normal: number | null;
  needDays: number;
  days: Array<{ day: string; mib: number | null }>;
}
interface Capacity {
  id: string;
  name: string;
  customer: string | null;
  customerId: string | null;
  quotaBytes: number | null;
  usedBytes: number | null;
  error: string | null;
  observedAt: string | null;
}
interface Fleet {
  allowances: Row[];
  capacity: Capacity[];
}

const mib = (v: number | null) =>
  v === null ? "—" : v >= 1024 ? `${(v / 1024).toFixed(2)} GiB` : `${Math.round(v)} MiB`;
const gib = (b: number) => `${(b / 1024 ** 3).toFixed(1)} GiB`;

const SIGNAL: Record<Row["signal"], string> = {
  learning: "Learning",
  normal: "Normal",
  high: "Unusually high",
  low: "Unusually low",
};

function Spark({ r }: { r: Row }) {
  const days = r.days.slice(-30);
  const top = Math.max(r.allowedMib, ...days.map((d) => d.mib ?? 0)) || 1;
  const w = 4;
  const h = 24;
  return (
    <svg className="spark" width={30 * (w + 1)} height={h} role="img" aria-label={`Last ${days.length} days of use`}>
      {days.map((d, i) =>
        d.mib === null ? null : (
          <rect
            key={d.day}
            x={i * (w + 1)}
            y={h - Math.max(1, (d.mib / top) * h)}
            width={w}
            height={Math.max(1, (d.mib / top) * h)}
            className={d.mib > r.allowedMib ? "over" : undefined}
          >
            <title>{`${d.day}: ${mib(d.mib)}`}</title>
          </rect>
        ),
      )}
    </svg>
  );
}

function CapacityPanel({ capacity }: { capacity: Capacity[] }) {
  return (
    <Panel
      title="Splunk licence capacity"
      sub="The licensed daily volume of each Splunk, read from Splunk. It isn't a customer's allowance."
      flush
    >
      <table>
        <thead>
          <tr>
            <th>Splunk</th>
            <th>Customer</th>
            <th>Licensed per day</th>
            <th>Used today</th>
            <th>Read</th>
          </tr>
        </thead>
        <tbody>
          {capacity.map((k) => (
            <tr key={k.id}>
              <td>{k.name}</td>
              <td>{k.customer ?? "Shared"}</td>
              <td>{k.quotaBytes !== null ? gib(k.quotaBytes) : "Not available"}</td>
              <td>
                {k.usedBytes !== null ? gib(k.usedBytes) : "Not available"}
                {k.usedBytes !== null && k.quotaBytes ? ` · ${Math.round((k.usedBytes / k.quotaBytes) * 100)}%` : ""}
              </td>
              <td className="muted small">{k.error ?? (k.observedAt ? since(k.observedAt) : "—")}</td>
            </tr>
          ))}
          {capacity.length === 0 && (
            <tr>
              <td colSpan={5} className="muted small">
                No Splunk connected.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </Panel>
  );
}

export function IngestionOverview({ customerId }: { customerId?: string }) {
  const { scope } = useScope();
  const only = customerId ?? scope;
  const { data, error } = useLoad(
    () => api.get<Fleet>(`/ingestion/fleet${only ? `?customerId=${only}` : ""}`),
    [only],
  );
  const rows = [...(data?.allowances ?? [])].sort((a, b) => (b.percent ?? -1) - (a.percent ?? -1));
  const measured = rows.filter((r) => r.percent !== null);
  const abnormal = rows.filter((r) => r.signal === "high" || r.signal === "low");
  const passing = rows.filter((r) => r.projection && r.projection.value > r.allowedMib && (r.percent ?? 0) < 100);
  return (
    <>
      <Topbar crumbs={["Ingestion & Licensing", "All Customers"]} tabs={INGESTION_TABS} />
      <Heading
        title="Ingestion & Licensing"
        sub="Who is near a limit, who is abnormal, and whether the number can be trusted. Allowance and Splunk licence capacity are separate limits."
      />
      <ErrorNote error={error} />
      {!data && !error && <Loading />}
      {data && (
        <>
          <div className="cx-metrics">
            <Metric label="Allowances measured today" value={`${measured.length} of ${rows.length}`} />
            <Metric label="Over allowance" value={rows.filter((r) => (r.percent ?? 0) >= 100).length} state={rows.some((r) => (r.percent ?? 0) >= 100) ? "broken" : undefined} />
            <Metric label="May pass it today" value={passing.length} note="estimate at the current pace" state={passing.length ? "degraded" : undefined} />
            <Metric label="Abnormal volume" value={abnormal.length} note="against the median day" state={abnormal.length ? "degraded" : undefined} />
          </div>
          <Panel title="Allowances today" sub="Closest to the limit first. Measured from Splunk's licence usage log by OpsX's checks." flush>
            <table>
              <thead>
                <tr>
                  <th>Customer</th>
                  <th>Index</th>
                  <th>Today</th>
                  <th>Allowance</th>
                  <th>Used</th>
                  <th>Estimated end of day</th>
                  <th>Against normal</th>
                  <th>30 days</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <Link to={`/customers/${r.customerId}?tab=ingestion`}>{r.customer}</Link>
                    </td>
                    <td>{r.index}</td>
                    <td>{mib(r.usedMib)}</td>
                    <td>{mib(r.allowedMib)}</td>
                    <td>
                      <Pill state={r.condition} label={r.percent === null ? "Unknown" : `${Math.round(r.percent)}%`} />
                    </td>
                    <td>
                      {r.projection ? (
                        <>
                          {mib(r.projection.value)}{" "}
                          <span className="muted small">
                            estimate · {r.projection.confidence} confidence · {Math.floor(r.hoursElapsed)} h measured
                          </span>
                        </>
                      ) : (
                        <span className="muted small">Needs 4 h of today</span>
                      )}
                    </td>
                    <td>
                      {SIGNAL[r.signal]}{" "}
                      <span className="muted small">
                        {r.signal === "learning"
                          ? r.needDays
                            ? `${r.needDays} more day${r.needDays === 1 ? "" : "s"} of history`
                            : "waiting for today's estimate"
                          : `median day ${mib(r.normal)}`}
                      </span>
                    </td>
                    <td>
                      <Spark r={r} />
                    </td>
                  </tr>
                ))}
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={8} className="muted small">
                      No allowance approved yet. Add one in <Link to="/ingestion/detail">Customer Detail</Link>.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </Panel>
          <CapacityPanel capacity={data.capacity} />
          <p className="muted small">
            Contributing hosts and log types for one customer are in{" "}
            <Link to="/ingestion/detail">Customer Detail</Link>.
          </p>
        </>
      )}
    </>
  );
}

interface DiskHistory {
  name: string;
  history: { disks: Array<{ time: string; host: string; mount: string; availableMb: number | null }> } | null;
  historyError: string | null;
}
interface Environment {
  id: string;
  name: string;
  days: number | null;
  free: number | null;
  mount: string | null;
  points: number;
  note: string | null;
}

const FLOOR_GB = 5000 / 1024; // Splunk stops indexing near 5 GB free by default.

// Early warnings across limits. An estimate appears only when the history supports one. Otherwise the row says what's missing.
export function IngestionCapacity() {
  const { scope } = useScope();
  const { data, error } = useLoad(
    () => api.get<Fleet>(`/ingestion/fleet${scope ? `?customerId=${scope}` : ""}`),
    [scope],
  );
  const [envs, setEnvs] = useState<Environment[] | null>(null);
  const ids = data?.capacity.map((k) => k.id).join() ?? "";
  useEffect(() => {
    if (!data) return;
    let live = true;
    (async () => {
      const out: Environment[] = [];
      // One at a time: each reads 7 days from a Splunk.
      for (const k of data.capacity) {
        try {
          const d = await api.get<DiskHistory>(`/infrastructure/${k.id}?hours=168`);
          const groups = new Map<string, Array<{ t: number; value: number | null }>>();
          for (const p of d.history?.disks ?? []) {
            const key = `${p.host} ${p.mount}`;
            groups.set(key, [
              ...(groups.get(key) ?? []),
              { t: new Date(p.time).getTime(), value: p.availableMb === null ? null : p.availableMb / 1024 },
            ]);
          }
          if (!groups.size) {
            out.push({ id: k.id, name: k.name, days: null, free: null, mount: null, points: 0, note: d.historyError ?? "No disk history from this Splunk." });
            continue;
          }
          const ranked = [...groups].map(([mount, pts]) => ({
            mount,
            pts,
            free: pts[pts.length - 1]?.value ?? null,
            days: daysToFloor(pts, FLOOR_GB),
          }));
          ranked.sort((a, b) => (a.days ?? 1e9) - (b.days ?? 1e9) || (a.free ?? 1e9) - (b.free ?? 1e9));
          const top = ranked[0]!;
          out.push({ id: k.id, name: k.name, days: top.days, free: top.free, mount: top.mount, points: top.pts.length, note: null });
        } catch (e) {
          out.push({ id: k.id, name: k.name, days: null, free: null, mount: null, points: 0, note: (e as Error).message });
        }
        if (live) setEnvs([...out]);
      }
      if (live) setEnvs(out);
    })();
    return () => {
      live = false;
    };
  }, [ids]); // eslint-disable-line react-hooks/exhaustive-deps
  const passing = (data?.allowances ?? []).filter((r) => r.projection && r.projection.value > r.allowedMib);
  const licence = (data?.capacity ?? []).filter((k) => k.quotaBytes && k.usedBytes !== null && k.usedBytes / k.quotaBytes >= 0.8);
  return (
    <>
      <Topbar crumbs={["Ingestion & Licensing", "Capacity Warnings"]} tabs={INGESTION_TABS} />
      <Heading
        title="Capacity early warnings"
        sub="Limits being approached before they fail. Every estimate needs real history, and each row says when it doesn't have enough."
      />
      <ErrorNote error={error} />
      {!data && !error && <Loading />}
      {data && (
        <div className="cx-grid2">
          <Panel title="Daily allowance" sub="At the current pace. Needs 4 hours of today">
            {passing.length === 0 && <p className="muted small" style={{ margin: 0 }}>No allowance is on course to be passed today.</p>}
            {passing.map((r) => (
              <div key={r.id} className="tp-row small">
                <strong>{r.customer} · {r.index}</strong>
                <span className="muted">
                  {mib(r.projection!.value)} against {mib(r.allowedMib)} · estimate, {r.projection!.confidence} confidence
                </span>
              </div>
            ))}
          </Panel>
          <Panel title="Splunk licence" sub="Warns from 80% of licensed volume">
            {licence.length === 0 && (
              <p className="muted small" style={{ margin: 0 }}>
                {data.capacity.some((k) => k.quotaBytes !== null)
                  ? "No Splunk is near its licensed volume."
                  : "Licence capacity isn't available from any connected Splunk yet."}
              </p>
            )}
            {licence.map((k) => (
              <div key={k.id} className="tp-row small">
                <strong>{k.name}</strong>
                <span className="muted">{gib(k.usedBytes!)} of {gib(k.quotaBytes!)} today</span>
              </div>
            ))}
          </Panel>
          <Panel title="Splunk disk" sub="Days until free space reaches Splunk's 5 GB floor. Needs 3 days, 12 points and a clear falling trend">
            {!envs && <Loading />}
            {envs?.length === 0 && <p className="muted small" style={{ margin: 0 }}>No Splunk connected.</p>}
            {envs?.map((e) => (
              <div key={e.id} className="tp-row small">
                <Link to={`/infrastructure/${e.id}`}>{e.name}</Link>
                <span className="muted">
                  {e.note ??
                    (e.days !== null
                      ? `About ${Math.round(e.days)} days · ${e.mount} · ${e.free?.toFixed(1)} GB free · estimate from ${e.points} points`
                      : `No estimate: no clear falling trend in ${e.points} points · ${e.free?.toFixed(1)} GB free on ${e.mount}`)}
                </span>
              </div>
            ))}
          </Panel>
        </div>
      )}
    </>
  );
}
