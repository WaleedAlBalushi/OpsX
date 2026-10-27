import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ReactFlow, Background, Controls,
  MarkerType, Position,
  type Node, type Edge
} from '@xyflow/react';
import {
  ResponsiveContainer, LineChart, Line,
  XAxis, YAxis, CartesianGrid, Tooltip
} from 'recharts';
import {
  Server, Database, Activity, RefreshCw,
  ArrowUpRight
} from 'lucide-react';

import { getJson } from '../lib/api';
import InternalAssuranceFindings from './InternalAssuranceFindings';
import '@xyflow/react/dist/style.css';
import './infrastructure-command.css';

interface Asset {
  id: string;
  name: string;
  assetType: string;
  platform: string;
  environment: string;
  status: string;
  cpuPct: number | null;
  memoryPct: number | null;
  running: boolean | null;
  dockerHealth: string | null;
  observedAt: string | null;
  ageSeconds: number | null;
}

interface LiveResponse {
  summary: {
    total: number;
    healthy: number;
    critical: number;
    stale: number;
    unverified: number;
  };
  assets: Asset[];
}

interface Sample {
  assetId: string;
  observedAt: string;
  cpuPct: number | null;
  memoryPct: number | null;
  running: boolean;
  healthStatus: string;
}

interface HistoryResponse {
  rangeHours: number;
  samples: Sample[];
}

const locations: Record<string, { x: number; y: number }> = {
  'opsx-api-1': { x: 0, y: 0 },
  'opsx-worker-1': { x: 0, y: 175 },
  'opsx-postgres-1': { x: 370, y: 0 },
  'opsx-splunk': { x: 370, y: 175 },
};

const relationships = [
  ['opsx-api-1', 'opsx-postgres-1', 'database'],
  ['opsx-worker-1', 'opsx-postgres-1', 'database'],
  ['opsx-worker-1', 'opsx-splunk', 'connector'],
];

function Status({ value }: { value: string }) {
  return (
    <span className={`ic-status ${value.toLowerCase()}`}>
      {value.replaceAll('_', ' ')}
    </span>
  );
}

function formatTime(value: string) {
  return new Date(value).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit'
  });
}

export default function InfrastructureCommandCenter() {
  const [live, setLive] = useState<LiveResponse | null>(null);
  const [history, setHistory] = useState<HistoryResponse | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [error, setError] = useState('');

  useEffect(() => {
    const timer = window.setInterval(
      () => setRefresh(n => n + 1), 30000
    );
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const controller = new AbortController();

    Promise.all([
      getJson<LiveResponse>(
        '/internal-infrastructure', controller.signal
      ),
      getJson<HistoryResponse>(
        '/operations-visuals/infrastructure-history',
        controller.signal
      ),
    ]).then(([assets, measurements]) => {
      if (controller.signal.aborted) return;

      setLive(assets);
      setHistory(measurements);
      setSelectedId(id =>
        assets.assets.some(asset => asset.id === id)
          ? id : assets.assets[0]?.id ?? null
      );
      setError('');
    }).catch(() => {
      if (!controller.signal.aborted) {
        setError('Infrastructure telemetry unavailable.');
      }
    });

    return () => controller.abort();
  }, [refresh]);

  const graph = useMemo(() => {
    const assets = live?.assets ?? [];
    const ids = new Set(assets.map(asset => asset.id));

    const nodes: Node[] = assets.map((asset, index) => ({
      id: asset.id,
      position: locations[asset.id] ?? {
        x: 740, y: index * 100
      },
      data: {
        label: (
          <div className="ic-node-content">
            <strong>{asset.name}</strong>
            <small>{asset.assetType}</small>
            <span>{asset.status.replaceAll('_', ' ')}</span>
          </div>
        )
      },
      sourcePosition: Position.Right,
      targetPosition: Position.Left,
      style: {
        width: 225,
        padding: 12,
        borderRadius: 10,
        background: '#192a3d',
        color: '#ecf3fb',
        border: `2px solid ${
          asset.id === selectedId ? '#74dfc4'
          : ['CRITICAL', 'DOWN'].includes(asset.status)
            ? '#d97884'
          : asset.status === 'HEALTHY'
            ? '#489d84' : '#72849b'
        }`
      }
    }));

    const edges: Edge[] = relationships
      .filter(([source, target]) =>
        ids.has(source) && ids.has(target)
      )
      .map(([source, target, label]) => ({
        id: `${source}:${target}`,
        source,
        target,
        label,
        type: 'smoothstep',
        markerEnd: { type: MarkerType.ArrowClosed },
        style: { stroke: '#7189a4', strokeWidth: 2 },
        labelStyle: { fill: '#a9c0d6', fontSize: 11 }
      }));

    return { nodes, edges };
  }, [live, selectedId]);

  const selected = live?.assets.find(a => a.id === selectedId);
  const samples = (history?.samples ?? [])
    .filter(item => item.assetId === selectedId)
    .map(item => ({
      at: item.observedAt,
      cpu: item.cpuPct,
      ram: item.memoryPct
    }));

  return (
    <div className="ic">
      <header className="ic-header">
        <div>
          <span className="ic-kicker">
            SOC ENGINEERING / INTERNAL PLATFORM
          </span>
          <h1>Infrastructure Command Center</h1>
          <p>
            Container health, resource monitoring and platform architecture.
          </p>
        </div>
        <button onClick={() => setRefresh(n => n + 1)}>
          <RefreshCw size={16}/> Refresh
        </button>
      </header>

      {error && <p role="alert">{error}</p>}

      <div className="ic-summary">
        {[
          ['Monitored assets', live?.summary.total],
          ['Healthy', live?.summary.healthy],
          ['Critical / Down', live?.summary.critical],
          ['Stale', live?.summary.stale]
        ].map(([label, value]) => (
          <div className="ic-summary-item" key={label}>
            <span>{label}</span>
            <strong>{value ?? '—'}</strong>
          </div>
        ))}
      </div>

      <section className="ic-panel">
        <div className="ic-section-header">
          <div>
            <h2>Platform Architecture</h2>
            <p>Click an asset to investigate its monitoring history.</p>
          </div>
          <Activity size={20}/>
        </div>

        <div className="ic-diagram">
          <ReactFlow
            nodes={graph.nodes}
            edges={graph.edges}
            fitView
            minZoom={0.3}
            nodesDraggable={false}
            nodesConnectable={false}
            onNodeClick={(_, node) => setSelectedId(node.id)}
          >
            <Background color="#38506a" gap={24}/>
            <Controls showInteractive={false}/>
          </ReactFlow>
        </div>

        <p className="ic-note">
          Reference lab architecture, not discovered network topology.
          Connections represent modeled application dependencies.
          Status labels come from the latest Docker monitoring evidence.
        </p>
      </section>

      <section className="ic-panel">
        <div className="ic-section-header">
          <div>
            <h2>Monitored Assets</h2>
            <p>Select a component to view its resource charts.</p>
          </div>
          <Server size={19}/>
        </div>

        <div className="ic-assets">
          {(live?.assets ?? []).map(asset => (
            <button
              key={asset.id}
              className={`ic-asset ${
                selectedId === asset.id ? 'selected' : ''
              }`}
              onClick={() => setSelectedId(asset.id)}
            >
              {asset.assetType === 'DATABASE'
                ? <Database size={21}/>
                : <Server size={21}/>}

              <strong>{asset.name}</strong>
              <Status value={asset.status}/>
            </button>
          ))}
        </div>
      </section>

      {selected && (
        <section className="ic-panel">
          <div className="ic-section-header">
            <div>
              <span className="ic-kicker">SELECTED ASSET</span>
              <h2>{selected.name}</h2>
              <p>
                {selected.assetType} · {selected.environment}
                {' · '}{selected.platform}
              </p>
            </div>
            <Status value={selected.status}/>
          </div>

          <div className="ic-facts">
            <div>
              <span>CPU</span>
              <strong>
                {selected.cpuPct === null
                  ? 'Unknown'
                  : `${selected.cpuPct.toFixed(1)}%`}
              </strong>
            </div>
            <div>
              <span>RAM</span>
              <strong>
                {selected.memoryPct === null
                  ? 'Unknown'
                  : `${selected.memoryPct.toFixed(1)}%`}
              </strong>
            </div>
            <div>
              <span>Docker health</span>
              <strong>{selected.dockerHealth ?? 'Unknown'}</strong>
            </div>
            <div>
              <span>Sample age</span>
              <strong>
                {selected.ageSeconds === null
                  ? 'Unavailable'
                  : `${selected.ageSeconds}s`}
              </strong>
            </div>
          </div>

          <div className="ic-charts">
            {([
              ['cpu', 'CPU Utilization'],
              ['ram', 'Memory Utilization']
            ] as const).map(([key, title]) => (
              <div className="ic-chart" key={key}>
                <h3>{title}</h3>
                <p>Recorded samples · last 6 hours</p>

                {samples.some(point => point[key] !== null) ? (
                  <div className="ic-chart-area">
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={samples}>
                        <CartesianGrid strokeDasharray="3 3"
                          stroke="#35455b"/>
                        <XAxis dataKey="at"
                          tickFormatter={formatTime}
                          tick={{fontSize: 10}}
                          minTickGap={30}/>
                        <YAxis tick={{fontSize: 10}}
                          width={40} domain={[0, 'auto']}/>
                        <Tooltip
                          labelFormatter={value =>
                            new Date(String(value)).toLocaleString()
                          }
                        />
                        <Line
                          type="monotone"
                          dataKey={key}
                          name={title}
                          stroke={key === 'cpu' ? '#64dbbb' : '#74a7ec'}
                          strokeWidth={2}
                          dot={false}
                          connectNulls={false}
                          isAnimationActive={false}
                        />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                ) : (
                  <p className="ic-empty">
                    No recorded {title.toLowerCase()} samples
                    in the selected six-hour window.
                  </p>
                )}
              </div>
            ))}
          </div>

          <p className="ic-note">
            Latest readings may be stale. Historical charts represent
            recorded samples, not continuous uptime or service availability.
          </p>
        </section>
      )}

      <details className="ic-panel ic-details">
        <summary>Detailed Internal Assurance Findings</summary>
        <InternalAssuranceFindings/>
      </details>

      <Link className="ic-link" to="/platform/tickets">
        Investigate internal infrastructure tickets
        <ArrowUpRight size={16}/>
      </Link>
    </div>
  );
}
