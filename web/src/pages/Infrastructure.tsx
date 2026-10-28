import { Link } from "react-router-dom";
import { Server } from "lucide-react";
import { api } from "../api";
import { Badge, Empty, ErrorNote, Loading, PageHead, useLoad } from "../ui";
import { ago } from "./Baseline";

// Infrastructure. Primary question: "Are the servers behind the service healthy?"
// Owner API: GET /api/infrastructure. Today: the Splunk servers OpsX is connected to.

interface Partition {
  mount: string;
  capacityMb: number | null;
  availableMb: number | null;
  time: string | null;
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
  health: {
    condition: string;
    actual: string | null;
    explanation: string;
  } | null;
  health_at: string | null;
  resources: { hosts: Host[]; error?: string } | null;
  resources_at: string | null;
}

// Splunk's default minFreeSpace (server.conf): below this, searches stop. Default, not read from the server.
const SPLUNK_MIN_FREE_MB = 5000;
const gb = (mb: number | null) =>
  mb === null ? "—" : `${(mb / 1024).toFixed(1)} GB`;

function Bar({ percent, warn }: { percent: number; warn?: boolean }) {
  return (
    <span className="meter" role="img" aria-label={`${Math.round(percent)}%`}>
      <span
        className={`fill ${warn ? "bad" : percent >= 80 ? "warn" : "ok"}`}
        style={{ width: `${Math.min(100, Math.max(0, percent))}%` }}
      />
    </span>
  );
}

function Resources({ h }: { h: Host }) {
  const mem =
    h.memUsedMb !== null && h.memTotalMb
      ? (h.memUsedMb / h.memTotalMb) * 100
      : null;
  return (
    <div className="flush-table">
      <table>
        <thead>
          <tr>
            <th>{h.host}</th>
            <th>Now</th>
            <th style={{ width: "40%" }} />
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>CPU</td>
            <td>
              {h.cpuPercent === null ? "not reported" : `${h.cpuPercent}%`}
            </td>
            <td>{h.cpuPercent !== null && <Bar percent={h.cpuPercent} />}</td>
          </tr>
          <tr>
            <td>Memory</td>
            <td>
              {mem === null
                ? "not reported"
                : `${gb(h.memUsedMb)} of ${gb(h.memTotalMb)}`}
            </td>
            <td>{mem !== null && <Bar percent={mem} />}</td>
          </tr>
          <tr>
            <td>Load (1 min, per CPU)</td>
            <td>{h.load1m ?? "not reported"}</td>
            <td />
          </tr>
          {h.partitions.map((p) => {
            const used =
              p.capacityMb && p.availableMb !== null
                ? ((p.capacityMb - p.availableMb) / p.capacityMb) * 100
                : null;
            const low =
              p.availableMb !== null &&
              p.availableMb < SPLUNK_MIN_FREE_MB * 1.2;
            return (
              <tr key={p.mount}>
                <td>
                  Disk <span className="mono">{p.mount}</span>
                </td>
                <td>
                  {gb(p.availableMb)} free of {gb(p.capacityMb)}
                  {low && (
                    <div className="small" style={{ color: "var(--bad)" }}>
                      Near Splunk's 5 GB minimum — searches stop below it
                    </div>
                  )}
                </td>
                <td>{used !== null && <Bar percent={used} warn={low} />}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="small muted" style={{ padding: "8px 20px 0" }}>
        Measured by Splunk itself (_introspection, about every 10 min) ·{" "}
        {ago(h.time)}
      </p>
    </div>
  );
}

export function Infrastructure() {
  const { data, error } = useLoad(() => api.get<Conn[]>("/infrastructure"));
  return (
    <>
      <PageHead
        title="Infrastructure"
        sub="Are the servers behind the service healthy?"
      />
      <ErrorNote error={error} />
      {!data && !error && <Loading />}
      {data && data.length === 0 && (
        <Empty
          icon={<Server size={22} />}
          title="No servers connected"
          action={
            <Link className="btn" to="/connections">
              Add a connection
            </Link>
          }
        >
          Connect a Splunk server. OpsX reads its health report and its own CPU,
          memory and disk measurements.
        </Empty>
      )}
      {data?.map((k) => (
        <section key={k.id} className="card stack">
          <div className="page-head">
            <div>
              <h2>{k.name}</h2>
              <p className="muted small">
                Splunk ·{" "}
                <span className="mono">
                  {k.host}:{k.port}
                </span>{" "}
                · {k.customer_name ?? "shared"}
              </p>
            </div>
            <Badge value={k.health?.condition ?? "unknown"} />
          </div>
          <p className="small">
            <strong>Splunk health report:</strong>{" "}
            {k.health ? (
              <>
                {k.health.explanation}{" "}
                <span className="muted">· read {ago(k.health_at)}</span>
              </>
            ) : (
              <span className="muted">
                not read yet (every 5 min after the Connection Doctor passes).
              </span>
            )}
          </p>
          {k.resources?.error && (
            <div className="alert alert-warn small">
              Could not read CPU, memory and disk ({k.resources.error}). The
              OpsX role needs the <span className="mono">_introspection</span>{" "}
              index.
            </div>
          )}
          {!k.resources && (
            <p className="muted small">CPU, memory and disk: not read yet.</p>
          )}
          {k.resources?.hosts.map((h) => (
            <Resources key={h.host} h={h} />
          ))}
        </section>
      ))}
      {data && data.length > 0 && (
        <p className="muted small">
          Shows the Splunk servers OpsX is connected to. Other servers (without
          Splunk) need a cloud connector, which is not built yet.
        </p>
      )}
    </>
  );
}
