import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowLeft, ArrowRight, Activity, Network,
  Server, Database, Radio, Cpu, RefreshCw,
  ExternalLink
} from 'lucide-react';
import {
  ReactFlow, Background, Controls, MiniMap,
  BackgroundVariant, MarkerType, Position,
  type Node, type Edge
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';

import { getJson } from '../lib/api';
import type { Finding, Topology } from '../lib/api';
import CustomerResourceMetrics from './CustomerResourceMetrics';
import CustomerIngestion from './CustomerIngestion';
import ServiceIncidentTimeline from './ServiceIncidentTimeline';
import DeliveryEvidence from './DeliveryEvidence';
import PipelineProbesPanel from './PipelineProbesPanel';
import OperationalEvents from './OperationalEvents';
import TroubleshootingGuide from './TroubleshootingGuide';
import './service-workspace.css';

type Tab = 'pipeline' | 'topology' | 'devices' |
  'monitoring' | 'incidents' | 'evidence';

interface Stage {
  stage: string;
  status: string;
  modeled: boolean;
  componentCount: number;
  evaluations: {
    component: string;
    checkType: string;
    status: string;
    reason: string;
    simulation: boolean;
  }[];
}

interface Delivery {
  customer: string;
  environment: string;
  service: string;
  summaryStatus: string;
  monitoringCoverage: string;
  pipeline: Stage[];
  missingStages: string[];
  riskDrivers: {
    category: string;
    status: string;
    reason: string;
  }[];
  sourceDeliveryEvidence: {
    expected: number;
    reporting: number;
    overdue: number;
    unverified: number;
  };
  serviceIndexEvidence?: {
    integrationName: string;
    indexName: string;
    status: string;
    confidence: string;
    reason: string;
    indexedEvents15m: number | null;
    lagP95Seconds: number | null;
    deliveryVerification: {
      status: string;
      sampled: number;
      confirmed: number;
      checkedAt: string | null;
      unverifiable: number;
    };
  } | null;
  serviceChecks: {
    checkType: string;
    status: string;
    reason: string;
    confidence: string;
  }[];
  siemConnectorEvidence?: {
    name: string;
    status: string;
    scope: string;
    checkedAt: string | null;
  }[];
}

const stages = ['SOURCE', 'COLLECTOR', 'TRANSPORT', 'SIEM', 'PROCESSING'];

const names: Record<string, string> = {
  SOURCE: 'Sources',
  COLLECTOR: 'Collectors',
  TRANSPORT: 'VPN / Transport',
  SIEM: 'SIEM / Indexer',
  PROCESSING: 'Processing',
};

const icons = [Radio, Server, Network, Database, Cpu];

function fresh(time: string) {
  const age = Date.now() - new Date(time).getTime();
  return Number.isFinite(age) && age >= -60000 && age <= 300000;
}

function health(items: Finding[]) {
  const recent = items.filter(item => fresh(item.evaluatedAt));
  if (!recent.length) return 'UNKNOWN';

  for (const status of ['CRITICAL', 'WARNING', 'UNKNOWN'] as const)
    if (recent.some(item => item.status === status)) return status;

  return 'HEALTHY';
}

function Pill({ value }: { value: string }) {
  return (
    <span className={`svc-pill ${value.toLowerCase()}`}>
      {value}
    </span>
  );
}

export default function ServiceWorkspace({
  customerId,
  environmentId,
  serviceId,
}: {
  customerId: string;
  environmentId: string;
  serviceId: string;
}) {
  const [tab, setTab] = useState<Tab>('pipeline');
  const [selectedStage, setSelectedStage] = useState('SOURCE');
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [delivery, setDelivery] = useState<Delivery | null>(null);
  const [topology, setTopology] = useState<Topology | null>(null);
  const [findings, setFindings] = useState<Finding[]>([]);
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    setSelectedNodeId(null);
    setSelectedStage('SOURCE');
    setTab('pipeline');
  }, [environmentId, serviceId]);

  useEffect(() => {
    const timer = window.setInterval(
      () => setRefresh(n => n + 1), 30000
    );
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);

    Promise.all([
      getJson<Delivery>(
        `/service-delivery/${environmentId}/${serviceId}`,
        controller.signal
      ),
      getJson<Topology>(
        `/topology/${environmentId}/${serviceId}`,
        controller.signal
      ),
      getJson<Finding[]>('/assurance', controller.signal),
    ]).then(([service, graph, allFindings]) => {
      if (controller.signal.aborted) return;

      setDelivery(service);
      setTopology(graph);
      setFindings(allFindings.filter(item =>
        item.environmentId === environmentId &&
        item.serviceId === serviceId
      ));
      setError('');
    }).catch(() => {
      if (!controller.signal.aborted)
        setError('Unable to refresh service information.');
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });

    return () => controller.abort();
  }, [environmentId, serviceId, refresh]);

  const graph = useMemo(() => {
    const counts: Record<string, number> = {};

    const nodes: Node[] = (topology?.nodes ?? []).map(component => {
      const stage = component.pipelineStage ?? 'OTHER';
      const col = stages.indexOf(stage);
      const row = counts[stage] ?? 0;
      counts[stage] = row + 1;

      const result = health(
        findings.filter(f => f.componentId === component.id)
      );

      const border = result === 'CRITICAL' ? '#e16d79'
        : result === 'WARNING' ? '#dbb36c'
        : result === 'HEALTHY' ? '#59c9ab'
        : '#66768e';

      return {
        id: component.id,
        position: {
          x: (col < 0 ? 5 : col) * 260,
          y: row * 128,
        },
        data: {
          label: (
            <div className="svc-node-label">
              <strong>{component.name}</strong>
              <small>{component.componentType}</small>
              <span>{result}</span>
            </div>
          ),
        },
        style: {
          background: '#162336',
          border: `1.5px solid ${border}`,
          borderRadius: 10,
          color: '#eaf1fa',
          width: 190,
          padding: 12,
          textAlign: 'left' as const,
        },
        sourcePosition: Position.Right,
        targetPosition: Position.Left,
      };
    });

    const ids = new Set(nodes.map(node => node.id));

    const edges: Edge[] = (topology?.edges ?? [])
      .filter(edge => ids.has(edge.source) && ids.has(edge.target))
      .map(edge => ({
        id: edge.id,
        // Upstream dependency appears to the left of its dependent.
        source: edge.target,
        target: edge.source,
        type: 'smoothstep',
        markerEnd: { type: MarkerType.ArrowClosed },
        style: { stroke: '#657e98', strokeWidth: 1.6 },
        label: 'required by',
        labelStyle: { fill: '#91a7be', fontSize: 10 },
      }));

    return { nodes, edges };
  }, [topology, findings]);

  const selectedNode = topology?.nodes.find(n => n.id === selectedNodeId);
  const selectedFindings = findings.filter(f => f.componentId === selectedNodeId);
  const activeStage = delivery?.pipeline.find(s => s.stage === selectedStage);
  const nodeCount = topology?.nodes.length ?? 0;

  const tabs: { key: Tab; label: string }[] = [
    { key: 'pipeline', label: 'Pipeline' },
    { key: 'topology', label: 'Topology' },
    { key: 'devices', label: 'Devices' },
    { key: 'monitoring', label: 'Monitoring' },
    { key: 'incidents', label: 'Incidents' },
    { key: 'evidence', label: 'Evidence' },
  ];

  return (
    <div className="svc-workspace">
      <Link to={`/customers/${customerId}`} className="svc-back">
        <ArrowLeft size={16}/> Customer workspace
      </Link>

      <div className="svc-heading">
        <div>
          <span className="svc-kicker">
            {delivery?.customer ?? 'CUSTOMER'} / SERVICE ASSURANCE
          </span>
          <h1>{delivery?.service ?? 'Service Investigation'}</h1>
          <p>{delivery?.environment ?? 'Loading environment'}</p>
        </div>

        <div className="svc-heading-actions">
          {delivery && <Pill value={delivery.summaryStatus}/>}
          <button onClick={() => setRefresh(n => n + 1)}>
            <RefreshCw size={16}/> Refresh
          </button>
        </div>
      </div>

      {error && <p className="svc-error" role="alert">{error}</p>}
      {loading && !delivery && <p>Loading service evidence...</p>}

      {delivery && topology && (
        <>
          <div className="svc-quick-stats">
            <div>
              <span>Mapped components</span>
              <strong>{nodeCount}</strong>
            </div>
            <div>
              <span>Source reporting</span>
              <strong>
                {delivery.sourceDeliveryEvidence.reporting}/
                {delivery.sourceDeliveryEvidence.expected}
              </strong>
            </div>
            <div>
              <span>Monitoring coverage</span>
              <strong className="svc-small-value">
                {delivery.monitoringCoverage.replaceAll('_', ' ')}
              </strong>
            </div>
          </div>

          <nav className="svc-tabs" aria-label="Service investigation">
            {tabs.map(item => (
              <button
                key={item.key}
                className={tab === item.key ? 'active' : ''}
                onClick={() => setTab(item.key)}
              >
                {item.label}
              </button>
            ))}
          </nav>

          {tab === 'pipeline' && (
            <>

              {delivery.serviceIndexEvidence && (
                <section className="svc-panel">
                  <div className="svc-panel-heading">
                    <div>
                      <span className="svc-kicker">
                        END-TO-END SIEM ASSURANCE
                      </span>
                      <h2>Customer index delivery</h2>
                      <p>
                        {delivery.serviceIndexEvidence.integrationName}
                        {' · '}
                        {delivery.serviceIndexEvidence.indexName}
                      </p>
                    </div>
                    <Pill value={delivery.serviceIndexEvidence.status}/>
                  </div>

                  <div className="svc-quick-stats">
                    <div>
                      <span>Indexed events / 15m</span>
                      <strong>
                        {delivery.serviceIndexEvidence.indexedEvents15m
                          ?? 'Unavailable'}
                      </strong>
                    </div>

                    <div>
                      <span>P95 indexing lag</span>
                      <strong>
                        {delivery.serviceIndexEvidence.lagP95Seconds === null
                          ? 'Unavailable'
                          : `${delivery.serviceIndexEvidence.lagP95Seconds.toFixed(1)}s`}
                      </strong>
                    </div>

                    <div>
                      <span>HEC → Searchable</span>
                      <strong>
                        {delivery.serviceIndexEvidence.deliveryVerification.status
                          === 'VERIFIED_SAMPLE'
                          ? `${delivery.serviceIndexEvidence.deliveryVerification.confirmed}/` +
                            delivery.serviceIndexEvidence.deliveryVerification.sampled
                          : delivery.serviceIndexEvidence.deliveryVerification.status.replaceAll('_', ' ')}
                      </strong>
                    </div>
                  </div>

                  <p>{delivery.serviceIndexEvidence.reason}</p>

                  <p className="svc-note">
                    Ingestion confidence:{' '}
                    {delivery.serviceIndexEvidence.confidence}.
                    Index measurements are from Splunk.
                    Delivery verification is sampled, not a guarantee of
                    zero loss. Customer CPU, RAM, disk and cloud-status
                    replay remains simulated historical evidence.
                  </p>

                  <Link to="/siem" className="svc-details-link">
                    Investigate SIEM operations <ExternalLink size={14}/>
                  </Link>
                </section>
              )}


              <section className="svc-panel">
                <div className="svc-panel-heading">
                  <div>
                    <h2>Log delivery pipeline</h2>
                    <p>Select a stage to see its assurance evidence.</p>
                  </div>
                  <Activity size={19}/>
                </div>

                <div className="svc-stage-flow">
                  {stages.map((stage, index) => {
                    const item = delivery.pipeline.find(s => s.stage === stage);
                    const Icon = icons[index];

                    return (
                      <div className="svc-stage-segment" key={stage}>
                        <button
                          className={`svc-stage ${selectedStage === stage ? 'selected' : ''}`}
                          onClick={() => setSelectedStage(stage)}
                        >
                          <Icon size={22}/>
                          <strong>{names[stage]}</strong>
                          <Pill value={item?.status ?? 'UNKNOWN'}/>
                          <small>{item?.componentCount ?? 0} components</small>
                          {stage === 'SIEM' && delivery.serviceIndexEvidence && (
                            <small>
                              Index ingestion: {delivery.serviceIndexEvidence.status}
                              {' · '}
                              {delivery.serviceIndexEvidence.indexedEvents15m ?? 'Unknown'}
                              {' events / 15m'}
                            </small>
                          )}
                        </button>
                        {index < stages.length - 1 &&
                          <ArrowRight className="svc-flow-arrow" size={18}/>}
                      </div>
                    );
                  })}
                </div>

                <p className="svc-note">
                  Logical pipeline model. Status is assurance evidence,
                  not independent proof of physical connectivity or VPN health.
                </p>
              </section>

              <section className="svc-panel">
                <div className="svc-panel-heading">
                  <div>
                    <span className="svc-kicker">SELECTED STAGE</span>
                    <h2>{names[selectedStage]}</h2>
                  </div>
                  <Pill value={activeStage?.status ?? 'UNKNOWN'}/>
                </div>

                {selectedStage === 'SIEM' &&
                  delivery.serviceIndexEvidence && (
                  <div className="svc-evaluation">
                    <strong>
                      {delivery.serviceIndexEvidence.indexName}
                    </strong>
                    <small>Verified index-ingestion evidence</small>
                    <Pill value={delivery.serviceIndexEvidence.status}/>
                    <p>{delivery.serviceIndexEvidence.reason}</p>
                    <p className="svc-note">
                      This measures indexed log activity.
                      It does not independently confirm SIEM server
                      availability, collector health or VPN health.
                    </p>
                  </div>
                )}

                {!activeStage?.modeled && (
                  <p className="svc-empty">This stage has no modeled components.</p>
                )}

                {activeStage?.modeled && activeStage.evaluations.length === 0 && (
                  <p className="svc-empty">No supporting assurance evaluations available.</p>
                )}

                {activeStage?.evaluations.map((item, index) => (
                  <div className="svc-evaluation" key={`${item.component}-${item.checkType}-${index}`}>
                    <div>
                      <strong>{item.component}</strong>
                      <small>{item.checkType.replaceAll('_', ' ')}</small>
                    </div>
                    <Pill value={item.status}/>
                    <p>{item.reason}</p>
                    {item.simulation && <small>Simulation evidence</small>}
                  </div>
                ))}
              </section>

              {delivery.riskDrivers.length > 0 && (
                <section className="svc-panel">
                  <h2>Primary risk drivers</h2>
                  {delivery.riskDrivers.slice(0, 4).map((risk, index) => (
                    <div className="svc-evaluation" key={index}>
                      <Pill value={risk.status}/>
                      <strong>{risk.category.replaceAll('_', ' ')}</strong>
                      <p>{risk.reason}</p>
                    </div>
                  ))}
                </section>
              )}
            </>
          )}

          {tab === 'topology' && (
            <section className="svc-panel">
              <div className="svc-panel-heading">
                <div>
                  <h2>Interactive dependency topology</h2>
                  <p>Click a component to inspect its relationships and findings.</p>
                </div>
                <Network size={19}/>
              </div>

              {graph.nodes.length > 0 ? (
                <div className="svc-topology-layout">
                  <div className="svc-graph">
                    <ReactFlow
                      nodes={graph.nodes}
                      edges={graph.edges}
                      fitView
                      fitViewOptions={{padding: 0.25}}
                      minZoom={0.15}
                      nodesDraggable={false}
                      nodesConnectable={false}
                      onNodeClick={(_, node) => setSelectedNodeId(node.id)}
                    >
                      <Background variant={BackgroundVariant.Dots}
                        gap={20} size={1} color="#40516a"/>
                      <Controls showInteractive={false}/>
                      <MiniMap pannable zoomable/>
                    </ReactFlow>
                  </div>

                  <aside className="svc-inspector">
                    {selectedNode ? (
                      <>
                        <span className="svc-kicker">COMPONENT INSPECTOR</span>
                        <h3>{selectedNode.name}</h3>
                        <p>{selectedNode.componentType}</p>
                        <Pill value={health(selectedFindings)}/>

                        <Link to={`/customers/${customerId}/devices/${selectedNode.id}`}
                          className="svc-details-link">
                          Open device details <ExternalLink size={14}/>
                        </Link>

                        <h4>Assurance findings</h4>
                        {selectedFindings.map(f => (
                          <div className="svc-inspector-finding" key={f.id}>
                            <Pill value={fresh(f.evaluatedAt) ? f.status : 'UNKNOWN'}/>
                            <strong>{f.checkType.replaceAll('_', ' ')}</strong>
                            <p>{f.reason}</p>

                            <details>
                              <summary>Technical evidence</summary>
                              <pre>{JSON.stringify({
                                expected: f.expected,
                                actual: f.actual,
                                confidence: f.confidence,
                                evaluatedAt: f.evaluatedAt,
                              }, null, 2)}</pre>
                            </details>

                            <TroubleshootingGuide findingKey={f.findingKey}/>
                          </div>
                        ))}

                        {!selectedFindings.length &&
                          <p>No assurance results available.</p>}

                        <OperationalEvents componentId={selectedNode.id}/>
                      </>
                    ) : (
                      <div className="svc-empty">
                        <Network size={30}/>
                        <p>Select a component on the graph to inspect its evidence.</p>
                      </div>
                    )}
                  </aside>
                </div>
              ) : <p className="svc-empty">No mapped topology nodes available.</p>}

              <p className="svc-note">
                Arrows show which upstream component is required by a
                downstream component. They do not confirm actual traffic flow.
              </p>
            </section>
          )}

          {tab === 'devices' && (
            <section className="svc-panel">
              <div className="svc-panel-heading">
                <h2>Service devices & components</h2>
                <span>{nodeCount} modeled components</span>
              </div>

              <div className="svc-device-grid">
                {topology.nodes.map(node => {
                  const related = findings.filter(f => f.componentId === node.id);

                  return (
                    <Link
                      to={`/customers/${customerId}/devices/${node.id}`}
                      className="svc-device"
                      key={node.id}
                    >
                      <Server size={20}/>
                      <strong>{node.name}</strong>
                      <span>{node.componentType}</span>
                      <small>{node.pipelineStage ?? 'Unclassified'}</small>
                      <Pill value={health(related)}/>
                      <span className="svc-device-link">Investigate device →</span>
                    </Link>
                  );
                })}
              </div>
            </section>
          )}

          {tab === 'monitoring' && (
            <div className="svc-tab-content">
              <CustomerResourceMetrics
                environmentId={environmentId}
                serviceId={serviceId}
              />
              <CustomerIngestion
                environmentId={environmentId}
                serviceId={serviceId}
              />
            </div>
          )}

          {tab === 'incidents' && (
            <div className="svc-tab-content">
              <Link to="/tickets" className="svc-details-link">
                Open customer issue queue <ExternalLink size={15}/>
              </Link>
              <ServiceIncidentTimeline
                environmentId={environmentId}
                serviceId={serviceId}
              />
            </div>
          )}

          {tab === 'evidence' && (
            <div className="svc-tab-content">
              <section className="svc-panel">
                <h2>Service assurance checks</h2>
                {delivery.serviceChecks.map(check => (
                  <div className="svc-evaluation" key={check.checkType}>
                    <Pill value={check.status}/>
                    <strong>{check.checkType.replaceAll('_', ' ')}</strong>
                    <p>{check.reason}</p>
                    <small>Confidence: {check.confidence}</small>
                  </div>
                ))}

                <h2>Shared SIEM connector evidence</h2>
                {delivery.siemConnectorEvidence?.map(item => (
                  <div className="svc-evaluation" key={item.name}>
                    <strong>{item.name}</strong>
                    <Pill value={item.status}/>
                    <p>Shared connector evidence — not confirmed customer pipeline health.</p>
                  </div>
                ))}
              </section>

              <DeliveryEvidence
                environmentId={environmentId}
                serviceId={serviceId}
              />
              <PipelineProbesPanel
                environmentId={environmentId}
                serviceId={serviceId}
              />
            </div>
          )}
        </>
      )}
    </div>
  );
}
