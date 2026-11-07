import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { daysToFloor } from "../forecast";
import { LimitBar, Topbar } from "../kit";
import { useScope } from "../scope";
import { ErrorNote, Loading, useLoad } from "../ui";
import { Block, DataTable, Disclosure, Drawer, EmptyState, Skeleton, type Column } from "../console/ds";
import { TimeChart } from "../console/TimeChart";
import { Heading, Panel, since } from "../console/ui";
import { UsageWhyView, type UsageWhy } from "./Why";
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
    <Panel flush>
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

function RowDetail({ r }: { r: Row }) {
  const detail = useLoad(
    () => api.get<{ customer: { timezone: string }; allowances: Array<{ index: string; why: UsageWhy | null; whyError: string | null }> }>(`/telemetry/licence?customerId=${r.customerId}`),
    [r.customerId],
  );
  const why = detail.data?.allowances.find((a) => a.index === r.index);
  return (
    <>
      <dl className="inv-facts">
        <div><dt>Today</dt><dd>{mib(r.usedMib)} of {mib(r.allowedMib)}</dd></div>
        <div><dt>Estimated end of day</dt><dd>{r.projection ? `${mib(r.projection.value)} · ${r.projection.confidence} confidence` : "Needs 4 hours of today"}</dd></div>
        <div><dt>Median day</dt><dd>{r.normal === null ? `${r.needDays} more days of history needed` : mib(r.normal)}</dd></div>
        <div><dt>Last check</dt><dd>{r.evaluatedAt ? `${since(r.evaluatedAt)} ago` : "None"}</dd></div>
      </dl>
      <p className="small" style={{ margin: 0 }}>{r.explanation}</p>
      <div>
        <h3 className="tp-h">Daily use against the allowance</h3>
        <TimeChart
          label={`Daily use of ${r.index}, last 30 days`}
          unit="MiB"
          height={170}
          W={480}
          series={[{ name: "Used", points: r.days.map((d) => ({ t: new Date(`${d.day}T12:00:00Z`).getTime(), v: d.mib })) }]}
          limits={[{ value: r.allowedMib, label: "Allowance", tone: "bad" }]}
        />
      </div>
      <div>
        <h3 className="tp-h">Top contributors today</h3>
        {!detail.data && <Skeleton rows={3} />}
        {why?.why ? <UsageWhyView why={why.why} approvedMib={r.allowedMib} timeZone={detail.data!.customer.timezone} /> : detail.data && <p className="small muted" style={{ margin: 0 }}>{why?.whyError ?? "Splunk gave no breakdown for today."}</p>}
      </div>
    </>
  );
}

function RowDrawer({ r, onClose }: { r: Row; onClose: () => void }) {
  return (
    <Drawer
      title={`${r.customer} · ${r.index}`}
      sub="Daily ingestion"
      onClose={onClose}
      actions={<Link className="btn btn-sm" to="/ingestion/detail">Open customer detail</Link>}
    >
      <RowDetail r={r} />
    </Drawer>
  );
}

const SIGNAL_ORDER = { high: 0, low: 1, normal: 2, learning: 3 };

// Whether this allowance needs anything from the engineer, in one sentence.
function actionOf(r: Row): { text: string; tone?: "bad" | "warn" } {
  if ((r.percent ?? 0) >= 100) return { text: "Over the allowance today. Review the top contributors.", tone: "bad" };
  if (r.projection && r.projection.value > r.allowedMib) return { text: "May pass the allowance today at the current pace.", tone: "warn" };
  if (r.signal === "high") return { text: "Unusually high volume compared with a normal day.", tone: "warn" };
  if (r.signal === "low") return { text: "Unusually low volume. Check whether sources stopped.", tone: "warn" };
  if (r.usedMib === null) return { text: "Today's use isn't measured yet." };
  return { text: "No action needed." };
}

export function IngestionOverview({ customerId, embedded }: { customerId?: string; embedded?: boolean }) {
  const { scope } = useScope();
  const only = customerId ?? scope;
  const { data, error } = useLoad(
    () => api.get<Fleet>(`/ingestion/fleet${only ? `?customerId=${only}` : ""}`),
    [only],
  );
  const [sel, setSel] = useState<string | null>(null);
  const [layout, setLayout] = useState<"cards" | "table">("cards");
  const close = useCallback(() => setSel(null), []);
  const rows = [...(data?.allowances ?? [])].sort((a, b) => (b.percent ?? -1) - (a.percent ?? -1));
  const over = rows.filter((r) => (r.percent ?? 0) >= 100).length;
  const passing = rows.filter((r) => r.projection && r.projection.value > r.allowedMib && (r.percent ?? 0) < 100).length;
  const abnormal = rows.filter((r) => r.signal === "high" || r.signal === "low").length;
  const selected = rows.find((r) => r.id === sel);
  const columns: Array<Column<Row>> = [
    { key: "who", head: "Customer · index", sort: (r) => r.customer, cell: (r) => <>{r.customer}<span className="muted"> · {r.index}</span></> },
    {
      key: "use",
      head: "Today against allowance",
      sort: (r) => r.percent ?? -1,
      cell: (r) => (
        <span className="ing-use">
          {r.usedMib === null ? (
            <span className="muted small">Not measured today</span>
          ) : (
            <LimitBar value={r.usedMib} limit={r.allowedMib} direction="max" label={`${mib(r.usedMib)} of ${mib(r.allowedMib)}`} compact tone={(r.percent ?? 0) >= 100 ? "bad" : (r.percent ?? 0) >= 80 ? "warn" : "info"} />
          )}
          <span className="small">{mib(r.usedMib)} of {mib(r.allowedMib)}</span>
        </span>
      ),
    },
    { key: "pct", head: "Used", align: "right", sort: (r) => r.percent ?? -1, cell: (r) => (r.percent === null ? "—" : `${Math.round(r.percent)}%`) },
    { key: "est", head: "End of day estimate", align: "right", sort: (r) => r.projection?.value ?? -1, cell: (r) => (r.projection ? `≈ ${mib(r.projection.value)}` : <span className="muted small">Too early</span>) },
    { key: "normal", head: "Against normal", sort: (r) => SIGNAL_ORDER[r.signal], cell: (r) => <span className={r.signal === "high" || r.signal === "low" ? "tone-warn" : "muted"}>{SIGNAL[r.signal]}</span> },
    { key: "trend", head: "30 days", cell: (r) => <Spark r={r} /> },
  ];
  return (
    <>
      <Topbar crumbs={["Ingestion & Licensing", "All Customers"]} tabs={INGESTION_TABS} />
      {embedded ? (
        <h2 className="ds-embed-title">Ingestion today</h2>
      ) : (
      <Heading
        title={over ? `${over} over allowance today` : passing ? `${passing} may pass their allowance today` : abnormal ? `${abnormal} with unusual volume` : data ? "Ingestion within limits" : "Ingestion & Licensing"}
        sub="Customer allowance is what was approved. Splunk licence capacity is what Splunk may index. They're separate limits."
        actions={
          rows.length > 0 && rows.length <= 9 && (
            <span className="ds-quick" role="group" aria-label="Layout">
              {(["cards", "table"] as const).map((m) => (
                <button key={m} type="button" className={layout === m ? "on" : undefined} aria-pressed={layout === m} onClick={() => setLayout(m)}>
                  {m === "cards" ? "Cards" : "Table"}
                </button>
              ))}
            </span>
          )
        }
      />
      )}
      <ErrorNote error={error} />
      {!data && !error && <Skeleton />}
      {data && (
        <>
          {rows.length > 0 && rows.length <= 9 && layout === "cards" ? (
            <div className="ds-envs">
              {rows.map((r) => (
                <button key={r.id} type="button" className="ds-env" onClick={() => setSel(r.id)}>
                  <h3>{r.customer} <span className="muted" style={{ fontWeight: 400 }}>· {r.index}</span></h3>
                  <span className={`ds-env-meaning${actionOf(r).tone ? ` tone-${actionOf(r).tone}` : ""}`}>{actionOf(r).text}</span>
                  {r.usedMib !== null && (
                    <LimitBar value={r.usedMib} limit={r.allowedMib} direction="max" label={`${mib(r.usedMib)} of ${mib(r.allowedMib)}`} compact tone={(r.percent ?? 0) >= 100 ? "bad" : (r.percent ?? 0) >= 80 ? "warn" : "info"} />
                  )}
                  <dl>
                    <dt>Today</dt>
                    <dd>{r.usedMib === null ? "Not measured" : `${mib(r.usedMib)} of ${mib(r.allowedMib)} · ${Math.round(r.percent ?? 0)}%`}</dd>
                    <dt>End of day</dt>
                    <dd>{r.projection ? `≈ ${mib(r.projection.value)}, ${r.projection.confidence} confidence` : "Too early to estimate"}</dd>
                    <dt>Against normal</dt>
                    <dd>{SIGNAL[r.signal]}{r.normal !== null ? ` · median ${mib(r.normal)}` : ""}</dd>
                  </dl>
                </button>
              ))}
            </div>
          ) : (
          <DataTable
            rows={rows}
            columns={columns}
            rowKey={(r) => r.id}
            rowLabel={(r) => `${r.customer} ${r.index}`}
            onRow={(r) => setSel(r.id)}
            selected={sel}
            search={(r) => `${r.customer} ${r.index}`}
            searchLabel="Search customer or index"
            pageSize={15}
            empty={
              <EmptyState title="No allowance approved yet" action={<Link className="btn btn-sm" to="/ingestion/detail">Add an allowance</Link>}>
                OpsX can only compare usage once a daily allowance is approved.
              </EmptyState>
            }
          />
          )}
          <Disclosure title="Splunk licence capacity" note={`${data.capacity.filter((k) => k.quotaBytes !== null).length} of ${data.capacity.length} read`}>
            <CapacityPanel capacity={data.capacity} />
          </Disclosure>
          {selected && <RowDrawer r={selected} onClose={close} />}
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
              <div key={r.id} className="stack" style={{ gap: 2 }}>
                <span>At the current measured pace, <strong>{r.customer}</strong> may exceed today's approved allowance for {r.index}.</span>
                <span className="small muted">
                  Estimate {mib(r.projection!.value)} against {mib(r.allowedMib)}, {r.projection!.confidence} confidence, from {Math.floor(r.hoursElapsed)} hours of today. Based on the pace so far, not on history.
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
              <div key={k.id} className="stack" style={{ gap: 2 }}>
                <span><strong>{k.name}</strong> has used {Math.round((k.usedBytes! / k.quotaBytes!) * 100)}% of its licensed daily volume.</span>
                <span className="small muted">{gib(k.usedBytes!)} of {gib(k.quotaBytes!)} today, read from Splunk's licenser.</span>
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
                      ? `At the measured trend, free space on ${e.mount} reaches Splunk's floor in about ${Math.round(e.days)} days (${e.free?.toFixed(1)} GB free now, from ${e.points} points).`
                      : `No warning: free space on ${e.mount} isn't clearly falling (${e.free?.toFixed(1)} GB free, ${e.points} points). Free space alone says nothing about disk performance.`)}
                </span>
              </div>
            ))}
          </Panel>
        </div>
      )}
    </>
  );
}
