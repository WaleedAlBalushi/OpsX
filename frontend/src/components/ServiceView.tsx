import ThemeToggle from './ThemeToggle';
import TroubleshootingGuide from './TroubleshootingGuide';
import OperationalEvents from './OperationalEvents';
import { useEffect, useState } from 'react';
import { getJson } from '../lib/api';
import type { Finding } from '../lib/api';

type DetailedFinding = Finding & {
  environmentId: string | null;
  serviceId: string | null;
  componentId: string | null;
  expected: Record<string, unknown> | null;
  actual: Record<string, unknown> | null;
};

interface Topology {
  customer: string;
  environment: string;
  service: string;
  nodes: {
    id: string;
    name: string;
    componentType: string;
    pipelineStage: string | null;
  }[];
  edges: {
    id: string;
    source: string;
    target: string;
    relationship: string;
  }[];
}

interface Props {
  environmentId: string;
  serviceId: string;
  initialSelectedComponentId?: string | null;
  onBack: () => void;
}

const stageNames: Record<string, string> = {
  SOURCE: 'Sources',
  COLLECTOR: 'Collectors',
  TRANSPORT: 'Transport / VPN',
  SIEM: 'SIEM / Indexer',
  PROCESSING: 'Processing',
  OTHER: 'Other',
};

function formatTime(value: string) {
  return new Date(value).toLocaleString();
}

function Evidence({
  title,
  value,
}: {
  title: string;
  value: Record<string, unknown> | null;
}) {
  return (
    <div className="evidence-box">
      <h4>{title}</h4>
      {value && Object.keys(value).length > 0 ? (
        <pre>{JSON.stringify(value, null, 2)}</pre>
      ) : (
        <p className="muted">Not recorded for this check.</p>
      )}
    </div>
  );
}

function FindingCard({ finding }: { finding: DetailedFinding }) {
  return (
    <article className="finding">
      <div className="finding-heading">
        <h3>{finding.checkType.replaceAll('_', ' ')}</h3>
        <span className={`badge ${finding.status.toLowerCase()}`}>
          {finding.status}
        </span>
      </div>
      <p>{finding.reason}</p>
      <div className="evidence-grid">
        <Evidence title="Expected" value={finding.expected} />
        <Evidence title="Actual" value={finding.actual} />
      </div>
      <div className="finding-footer">
        <span>Evidence confidence: {finding.confidence}</span>
        <span>Evaluated: {formatTime(finding.evaluatedAt)}</span>
      </div>
      <TroubleshootingGuide findingKey={finding.findingKey} />
    </article>
  );
}

export default function ServiceView({
  environmentId,
  serviceId,
  initialSelectedComponentId = null,
  onBack,
}: Props) {
  const [data, setData] = useState<{
    topology: Topology;
    findings: DetailedFinding[];
    fetchedAt: string;
  } | null>(null);

  const [selected, setSelected] = useState<string | null>(
    initialSelectedComponentId,
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    let active = true;
    let busy = false;
    let controller: AbortController | null = null;

    async function load() {
      if (busy) return;
      busy = true;
      const request = new AbortController();
      controller = request;
      const timeout = window.setTimeout(() => request.abort(), 10000);
      if (active) setLoading(true);

      try {
        const [topology, findings] = await Promise.all([
          getJson<Topology>(
            `/topology/${environmentId}/${serviceId}`,
            request.signal,
          ),
          getJson<DetailedFinding[]>('/assurance', request.signal),
        ]);

        if (active) {
          setData({
            topology,
            findings: findings.filter(
              (item) =>
                item.environmentId === environmentId &&
                item.serviceId === serviceId,
            ),
            fetchedAt: new Date().toISOString(),
          });
          setError('');
        }
      } catch (cause) {
        if (active) {
          setError(
            request.signal.aborted
              ? 'Request timed out.'
              : cause instanceof Error ? cause.message : 'Request failed.',
          );
        }
      } finally {
        window.clearTimeout(timeout);
        busy = false;
        if (active) setLoading(false);
      }
    }

    void load();
    const interval = window.setInterval(() => void load(), 30000);

    return () => {
      active = false;
      controller?.abort();
      window.clearInterval(interval);
    };
  }, [environmentId, serviceId, refresh]);

  const nodes = data?.topology.nodes ?? [];
  const edges = data?.topology.edges ?? [];
  const findings = data?.findings ?? [];
  const selectedNode = nodes.find((node) => node.id === selected);

  const stages = ['SOURCE', 'COLLECTOR', 'TRANSPORT', 'SIEM', 'PROCESSING'];
  for (const node of nodes) {
    const stage = node.pipelineStage ?? 'OTHER';
    if (!stages.includes(stage)) stages.push(stage);
  }

  const positions = new Map<string, { x: number; y: number }>();
  let largestColumn = 1;

  stages.forEach((stage, column) => {
    const columnNodes = nodes.filter(
      (node) => (node.pipelineStage ?? 'OTHER') === stage,
    );
    largestColumn = Math.max(largestColumn, columnNodes.length);
    columnNodes.forEach((node, row) => {
      positions.set(node.id, {
        x: column * 220 + 16,
        y: row * 132 + 64,
      });
    });
  });

  const affected = new Set<string>();
  if (selected) {
    const visited = new Set([selected]);
    const queue = [selected];

    while (queue.length > 0) {
      const current = queue.shift()!;
      for (const edge of edges) {
        if (
          edge.relationship === 'DEPENDS_ON' &&
          edge.target === current &&
          !visited.has(edge.source)
        ) {
          visited.add(edge.source);
          affected.add(edge.source);
          queue.push(edge.source);
        }
      }
    }
  }

  const affectedNames = nodes
    .filter((node) => affected.has(node.id))
    .map((node) => node.name);

  const width = stages.length * 220;
  const height = largestColumn * 132 + 88;
  const olderResults = findings.some(
    (item) => Date.now() - new Date(item.evaluatedAt).getTime() > 180000,
  );

  return (
    <div className="app">
      <header className="topbar">
        <span className="brand">Ops<span>X</span></span>
        <span className="product-name">Service investigation</span>
        <ThemeToggle />
          <span className="demo-label">Simulation lab</span>
      </header>

      <main>
        <button onClick={onBack}>← Overview</button>

        <div className="page-heading service-heading">
          <div>
            <p className="eyebrow">{data?.topology.customer ?? 'CUSTOMER SERVICE'}</p>
            <h1>{data?.topology.service ?? 'Loading service…'}</h1>
            <p className="muted">{data?.topology.environment}</p>
          </div>
          <button
            disabled={loading}
            onClick={() => setRefresh((value) => value + 1)}
          >
            {loading ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>

        {error && (
          <div className="error-banner" role="alert">
            {error} {data && 'Previously retrieved results remain below.'}
          </div>
        )}

        {data && (
          <>
            <p className="muted">
              Auto-refresh: 30 seconds · Retrieved: {formatTime(data.fetchedAt)}
            </p>

            {olderResults && (
              <div className="age-banner" role="status">
                Some checks were evaluated over three minutes ago.
                Their displayed states are historical; check the worker and collection health.
              </div>
            )}

            <section className="section">
              <h2>Pipeline dependencies</h2>
              <p className="muted">
                Click a component to investigate. Arrows mean “depends on.”
                Colours show the latest reported assurance checks.
              </p>

              <div className="diagram-scroll">
                <div className="diagram-canvas" style={{ width, height }}>
                  {stages.map((stage, index) => (
                    <div
                      key={stage}
                      className="diagram-column"
                      style={{ left: index * 220, width: 220, height }}
                    >
                      <span>{stageNames[stage] ?? stage}</span>
                      {!nodes.some(
                        (node) => (node.pipelineStage ?? 'OTHER') === stage,
                      ) && <p className="unmodeled">No modeled component</p>}
                    </div>
                  ))}

                  <svg
                    width={width}
                    height={height}
                    className="diagram-edges"
                    aria-hidden="true"
                  >
                    <defs>
                      <marker
                        id="dependency-arrow"
                        viewBox="0 0 10 10"
                        refX="9"
                        refY="5"
                        markerWidth="6"
                        markerHeight="6"
                        orient="auto-start-reverse"
                      >
                        <path d="M 0 0 L 10 5 L 0 10 z" fill="#8498b5" />
                      </marker>
                    </defs>

                    {edges.map((edge) => {
                      const source = positions.get(edge.source);
                      const target = positions.get(edge.target);
                      if (!source || !target) return null;

                      const forward = target.x > source.x;
                      const x1 = source.x + (forward ? 184 : 0);
                      const x2 = target.x + (forward ? 0 : 184);
                      const y1 = source.y + 48;
                      const y2 = target.y + 48;
                      const bend = forward ? 35 : -35;
                      const highlighted =
                        affected.has(edge.source) &&
                        (edge.target === selected || affected.has(edge.target));

                      return (
                        <path
                          key={edge.id}
                          d={`M ${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}`}
                          fill="none"
                          stroke={highlighted ? '#72dfc0' : '#8498b5'}
                          strokeWidth={highlighted ? 3 : 2}
                          markerEnd="url(#dependency-arrow)"
                        />
                      );
                    })}
                  </svg>

                  {nodes.map((node) => {
                    const position = positions.get(node.id)!;
                    const checks = findings.filter(
                      (item) => item.componentId === node.id,
                    );
                    const status = (
                      ['CRITICAL', 'WARNING', 'UNKNOWN', 'HEALTHY'] as const
                    ).find((value) =>
                      checks.some((item) => item.status === value),
                    ) ?? 'UNKNOWN';

                    const linked = edges.some(
                      (edge) => edge.source === node.id || edge.target === node.id,
                    );

                    return (
                      <button
                        key={node.id}
                        className={`diagram-node ${status.toLowerCase()} ${
                          selected === node.id ? 'node-selected' : ''
                        } ${affected.has(node.id) ? 'node-affected' : ''}`}
                        style={{ left: position.x, top: position.y }}
                        onClick={() => setSelected(node.id)}
                        aria-pressed={selected === node.id}
                      >
                        <strong>{node.name}</strong>
                        <span>{checks.length ? status : 'UNKNOWN · no check'}</span>
                        <small>
                          {affected.has(node.id)
                            ? 'Potentially affected'
                            : linked ? node.componentType : 'No mapped connection'}
                        </small>
                      </button>
                    );
                  })}
                </div>
              </div>

              <p className="diagram-note">
                Only connections between components in this service’s active
                baseline are shown. An unconnected node has no mapped connection
                in this view; it does not mean the component is offline.
              </p>
            </section>

            <section className="section">
              {selectedNode ? (
                <>
                  <div className="section-heading">
                    <h2>{selectedNode.name}</h2>
                    <button onClick={() => setSelected(null)}>Clear selection</button>
                  </div>

                  <OperationalEvents
                    key={selectedNode.id}
                    componentId={selectedNode.id}
                  />

                  <div className="impact-summary">
                    <strong>Potential dependency impact within this view</strong>
                    <p>
                      {affectedNames.length
                        ? affectedNames.join(', ')
                        : 'No mapped dependents in this view.'}
                    </p>
                    <small>Dependency impact does not prove an outage or root cause.</small>
                  </div>

                  <div className="findings">
                    {findings
                      .filter((item) => item.componentId === selected)
                      .map((item) => <FindingCard key={item.id} finding={item} />)}
                  </div>

                  {!findings.some((item) => item.componentId === selected) && (
                    <p className="empty-state">
                      No assurance result is available. Health is unknown.
                    </p>
                  )}
                </>
              ) : (
                <p className="empty-state">
                  Select a component in the diagram to inspect its evidence.
                </p>
              )}
            </section>

            <section className="section">
              <div className="section-heading"><h2>Service-level checks</h2></div>
              <div className="findings">
                {findings
                  .filter((item) => item.componentId === null)
                  .map((item) => <FindingCard key={item.id} finding={item} />)}
              </div>
            </section>
          </>
        )}
      </main>
    </div>
  );
}
