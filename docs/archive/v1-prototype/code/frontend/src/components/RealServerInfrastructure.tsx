import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ReactFlow, Background, Controls,
  Position, type Node
} from '@xyflow/react';
import {
  ResponsiveContainer, LineChart, Line,
  XAxis, YAxis, CartesianGrid, Tooltip, Legend
} from 'recharts';
import {
  Server, Activity, RefreshCw, ArrowUpRight
} from 'lucide-react';

import { getJson } from '../lib/api';
import '@xyflow/react/dist/style.css';
import './infrastructure-command.css';
import './real-server-infrastructure.css';

interface ServerItem {
  id: string;
  hostname: string;
  displayName: string;
  platform: string;
  scope: string;
  customer: string | null;
  environment: string | null;
  collectorType: string;
  status: string;
  collectionState: string;
  checks: {
    cpu: string;
    memory: string;
    disk: string;
  };
  cpuPct: number | null;
  memoryPct: number | null;
  diskPct: number | null;
  uptimeSeconds: number | null;
  observedAt: string | null;
  ageSeconds: number | null;
  evidenceSource: string | null;
}

interface InfrastructureResponse {
  summary: {
    total: number;
    healthy: number;
    warning: number;
    critical: number;
    stale: number;
    unknown: number;
  };
  servers: ServerItem[];
  note: string;
}

interface MetricSample {
  observedAt: string;
  cpuPct: number;
  memoryPct: number;
  diskPct: number;
  uptimeSeconds: number;
}

function Status({ value }: { value: string }) {
  return (
    <span className={`ic-status ${value.toLowerCase()}`}>
      {value.replaceAll('_', ' ')}
    </span>
  );
}

const timeLabel = (value: string) =>
  new Date(value).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit'
  });

export default function RealServerInfrastructure() {
  const [data, setData] = useState<InfrastructureResponse | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [history, setHistory] = useState<MetricSample[]>([]);
  const [tick, setTick] = useState(0);
  const [error, setError] = useState('');

  useEffect(() => {
    const timer = window.setInterval(
      () => setTick(n => n + 1), 30000
    );
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const controller = new AbortController();

    getJson<InfrastructureResponse>(
      '/real-servers', controller.signal
    ).then(result => {
      if (controller.signal.aborted) return;

      setData(result);
      setSelectedId(old =>
        result.servers.some(s => s.id === old)
          ? old
          : result.servers[0]?.id ?? null
      );
      setError('');
    }).catch(() => {
      if (!controller.signal.aborted)
        setError('Real server telemetry unavailable.');
    });

    return () => controller.abort();
  }, [tick]);

  useEffect(() => {
    if (!selectedId) {
      setHistory([]);
      return;
    }

    const controller = new AbortController();

    getJson<{ samples: MetricSample[] }>(
      `/real-servers/${selectedId}/history`,
      controller.signal
    ).then(result => {
      if (!controller.signal.aborted)
        setHistory(result.samples);
    }).catch(() => {
      if (!controller.signal.aborted)
        setHistory([]);
    });

    return () => controller.abort();
  }, [selectedId, tick]);

  const selected = data?.servers.find(s => s.id === selectedId);

  const graph = useMemo(() => {
    const nodes: Node[] = (data?.servers ?? []).map((s, index) => ({
      id: s.id,
      position: {
        x: (index % 3) * 310,
        y: Math.floor(index / 3) * 155,
      },
      sourcePosition: Position.Right,
      targetPosition: Position.Left,
      data: {
        label: (
          <div className="ic-node-content">
            <strong>{s.displayName}</strong>
            <small>
              {s.customer ?? 'Lab / unassigned'}
              {' · '}{s.platform}
            </small>
            <Status value={s.status}/>
          </div>
        ),
      },
      style: {
        width: 245,
        padding: 13,
        borderRadius: 10,
        background: '#192a3d',
        color: '#ecf3fb',
        border: '2px solid ' +
          (s.status === 'CRITICAL' ? '#da7885'
            : s.status === 'WARNING' ? '#d5ae68'
            : s.status === 'HEALTHY' ? '#56c8a7'
            : '#708199')
      },
    }));

    return { nodes };
  }, [data]);

  const summaries = [
    ['Monitored servers', data?.summary.total],
    ['Healthy', data?.summary.healthy],
    ['Warning / Critical',
      data ? data.summary.warning + data.summary.critical : null],
    ['Unverified / Stale',
      data ? data.summary.unknown + data.summary.stale : null],
  ];

  return (
    <div className="ic real-infra">
      <header className="ic-header">
        <div>
          <span className="ic-kicker">
            SOC ENGINEERING / CUSTOMER INFRASTRUCTURE
          </span>
          <h1>Server Infrastructure</h1>
          <p>
            Real host CPU, memory, disk, uptime and monitoring freshness.
          </p>
        </div>

        <button onClick={() => setTick(n => n + 1)}>
          <RefreshCw size={16}/> Refresh
        </button>
      </header>

      {error && <p className="real-error">{error}</p>}

      <div className="ic-summary">
        {summaries.map(([label, value]) => (
          <div className="ic-summary-item" key={String(label)}>
            <span>{label}</span>
            <strong>{value ?? '—'}</strong>
          </div>
        ))}
      </div>

      <section className="ic-panel">
        <div className="ic-section-header">
          <div>
            <h2>Monitored Server Inventory</h2>
            <p>
              Click a server to investigate live resource evidence.
              No network links are invented.
            </p>
          </div>
          <Server size={20}/>
        </div>

        <div className="ic-diagram">
          <ReactFlow
            nodes={graph.nodes}
            edges={[]}
            fitView
            nodesDraggable={false}
            nodesConnectable={false}
            onNodeClick={(_, node) => setSelectedId(node.id)}
          >
            <Background color="#38506a" gap={24}/>
            <Controls showInteractive={false}/>
          </ReactFlow>
        </div>

        <p className="ic-note">
          This view represents monitored hosts, not the containers running
          OpsX. LAB assets are clearly separated from actual customer assets.
        </p>
      </section>

      <section className="ic-panel">
        <div className="ic-section-header">
          <h2>Servers</h2>
          <Activity size={19}/>
        </div>

        <div className="ic-assets">
          {(data?.servers ?? []).map(server => (
            <button
              key={server.id}
              onClick={() => setSelectedId(server.id)}
              className={`ic-asset ${
                selectedId === server.id ? 'selected' : ''
              }`}
            >
              <Server size={22}/>
              <strong>{server.displayName}</strong>
              <small>
                {server.customer ?? 'Lab / Unassigned'}
                {' · '}{server.platform}
              </small>
              <Status value={server.status}/>
            </button>
          ))}
        </div>

        {data?.servers.length === 0 && (
          <p className="ic-empty">
            No real server collectors have reported yet.
          </p>
        )}
      </section>

      {selected && (
        <section className="ic-panel">
          <div className="ic-section-header">
            <div>
              <span className="ic-kicker">
                SELECTED MONITORED HOST
              </span>
              <h2>{selected.displayName}</h2>
              <p>
                {selected.scope} · {selected.platform}
                {' · '}Collector: {selected.collectorType}
              </p>
            </div>
            <Status value={selected.status}/>
          </div>

          <div className="ic-facts">
            {([
              ['CPU', selected.cpuPct, selected.checks.cpu],
              ['RAM', selected.memoryPct, selected.checks.memory],
              ['Disk /', selected.diskPct, selected.checks.disk],
            ] as const).map(([name, value, status]) => (
              <div key={name}>
                <span>{name}</span>
                <strong>
                  {value === null
                    ? 'Unverified'
                    : `${value.toFixed(1)}%`}
                </strong>
                <Status value={status}/>
              </div>
            ))}

            <div>
              <span>Uptime</span>
              <strong>
                {selected.uptimeSeconds === null
                  ? 'Unverified'
                  : `${(selected.uptimeSeconds / 3600).toFixed(1)}h`}
              </strong>
              <small>Linux environment uptime</small>
            </div>
          </div>

          <div className="real-measurement">
            <strong>
              Collection status:
              {' '}{selected.collectionState.replaceAll('_', ' ')}
            </strong>
            <p>
              Last sample: {selected.observedAt
                ? new Date(selected.observedAt).toLocaleString()
                : 'No evidence'}
              {' · '}Age: {selected.ageSeconds ?? '—'} seconds
            </p>
            <small>
              Evidence source: {selected.evidenceSource ?? 'Unknown'}.
              Stale measurements are UNKNOWN, not proof of host downtime.
            </small>
          </div>

          <div className="ic-charts">
            <div className="ic-chart">
              <h3>CPU & Memory History</h3>
              <p>Real Linux measurements · Last 6 hours</p>
              <div className="ic-chart-area">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={history}>
                    <CartesianGrid strokeDasharray="3 3"
                      stroke="#35455b"/>
                    <XAxis dataKey="observedAt"
                      tickFormatter={timeLabel}
                      tick={{fontSize: 10}}/>
                    <YAxis domain={[0, 100]} unit="%"/>
                    <Tooltip
                      labelFormatter={v =>
                        new Date(String(v)).toLocaleString()
                      }
                    />
                    <Legend/>
                    <Line dataKey="cpuPct" name="CPU"
                      stroke="#64dbbb" dot={false}
                      isAnimationActive={false}/>
                    <Line dataKey="memoryPct" name="RAM"
                      stroke="#74a7ec" dot={false}
                      isAnimationActive={false}/>
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="ic-chart">
              <h3>Disk Utilization</h3>
              <p>Root filesystem · Last 6 hours</p>
              <div className="ic-chart-area">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={history}>
                    <CartesianGrid strokeDasharray="3 3"
                      stroke="#35455b"/>
                    <XAxis dataKey="observedAt"
                      tickFormatter={timeLabel}
                      tick={{fontSize: 10}}/>
                    <YAxis domain={[0, 100]} unit="%"/>
                    <Tooltip
                      labelFormatter={v =>
                        new Date(String(v)).toLocaleString()
                      }
                    />
                    <Line dataKey="diskPct" name="Disk"
                      stroke="#e3b77a" dot={false}
                      isAnimationActive={false}/>
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>
        </section>
      )}

      <Link to="/platform/internal" className="ic-link">
        View OpsX internal platform health
        <ArrowUpRight size={16}/>
      </Link>
    </div>
  );
}
