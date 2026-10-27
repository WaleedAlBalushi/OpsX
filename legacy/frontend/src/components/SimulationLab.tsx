import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Archive, Server, Network, Database, Activity,
  ArrowRight, RefreshCw, ExternalLink
} from 'lucide-react';
import {
  ResponsiveContainer, LineChart, Line,
  CartesianGrid, XAxis, YAxis, Tooltip, Legend
} from 'recharts';
import { getJson } from '../lib/api';
import './simulation-lab.css';

interface Scope {
  customerId: string;
  customer: string;
  environmentId: string;
  environment: string;
  serviceId: string;
  service: string;
}

interface Evidence {
  queueDepth?: number;
  oldestPendingSeconds?: number;
  paused?: boolean;
  workerRunning?: boolean;
  acceptedTotal?: number;
  deliveredTotal?: number;
  indexingVerified?: boolean;
}

interface Sample {
  customerId: string;
  environmentId: string;
  serviceId: string;
  stage: string;
  status: string;
  evidence: Evidence | null;
  evaluatedAt: string;
}

interface LabData {
  dataset: string;
  mode: string;
  scopes: Scope[];
  samples: Sample[];
}

interface Stage {
  stage: string;
  status: string;
  freshness: string;
  recordedStatus: string;
  reason: string;
  evaluatedAt: string;
  evidence: Evidence | null;
}

interface Incident {
  stages: Stage[];
  tickets: {
    id: string;
    state: string;
    severity: string;
    reason: string;
    stage: string | null;
  }[];
  history: {
    ticketId: string;
    eventType: string;
    newSeverity: string | null;
    reason: string;
    createdAt: string;
  }[];
}

const flow = [
  { name: 'BOTSv3', detail: 'Historical event replay', icon: Archive },
  { name: 'Collector', detail: 'Simulated collection queue', icon: Server },
  { name: 'VPN / Transport', detail: 'Simulated transport queue', icon: Network },
  { name: 'Splunk HEC', detail: 'Event delivery target', icon: Database },
  { name: 'OpsX', detail: 'Assurance and incident analysis', icon: Activity },
];

const keyOf = (s: Scope) => `${s.environmentId}/${s.serviceId}`;

const numberOf = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

const date = (value: string) => new Date(value).toLocaleString();

function Status({ value }: { value: string }) {
  return (
    <span className={`sl-status ${value.toLowerCase()}`}>
      {value.replaceAll('_', ' ')}
    </span>
  );
}

export default function SimulationLab() {
  const [data, setData] = useState<LabData | null>(null);
  const [selectedKey, setSelectedKey] = useState('');
  const [incident, setIncident] = useState<Incident | null>(null);
  const [selectedStage, setSelectedStage] = useState(1);
  const [refresh, setRefresh] = useState(0);
  const [error, setError] = useState('');
  const [incidentError, setIncidentError] = useState('');

  useEffect(() => {
    const timer = window.setInterval(
      () => setRefresh(n => n + 1), 30000
    );
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const controller = new AbortController();

    getJson<LabData>('/simulation-lab', controller.signal)
      .then(result => {
        if (controller.signal.aborted) return;
        setData(result);
        setSelectedKey(current =>
          result.scopes.some(s => keyOf(s) === current)
            ? current
            : result.scopes[0] ? keyOf(result.scopes[0]) : ''
        );
        setError('');
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setError('Unable to load simulation history.');
      });

    return () => controller.abort();
  }, [refresh]);

  const selected = data?.scopes.find(s => keyOf(s) === selectedKey);

  useEffect(() => {
    if (!selected) {
      setIncident(null);
      return;
    }

    const controller = new AbortController();

    getJson<Incident>(
      `/service-incidents/${selected.environmentId}/${selected.serviceId}`,
      controller.signal
    ).then(result => {
      if (controller.signal.aborted) return;
      setIncident(result);
      setIncidentError('');
    }).catch(() => {
      if (!controller.signal.aborted)
        setIncidentError('Unable to load incident evidence.');
    });

    return () => controller.abort();
  }, [selected?.environmentId, selected?.serviceId, refresh]);

  const stages = incident?.stages ?? [];
  const collector = stages.find(s => s.stage === 'COLLECTOR');
  const transport = stages.find(s => s.stage === 'TRANSPORT');

  const chartData = useMemo(() => {
    if (!selected || !data) return [];

    const buckets = new Map<number, {
      time: string;
      collector: number | null;
      transport: number | null;
      delivered: number | null;
    }>();

    for (const item of data.samples) {
      if (item.customerId !== selected.customerId ||
          item.environmentId !== selected.environmentId ||
          item.serviceId !== selected.serviceId) continue;

      const time = new Date(item.evaluatedAt).getTime();
      if (!Number.isFinite(time)) continue;

      const bucket = Math.floor(time / 300000) * 300000;
      const row = buckets.get(bucket) ?? {
        time: new Date(bucket).toISOString(),
        collector: null,
        transport: null,
        delivered: null,
      };

      if (item.stage === 'COLLECTOR')
        row.collector = numberOf(item.evidence?.queueDepth);

      if (item.stage === 'TRANSPORT') {
        row.transport = numberOf(item.evidence?.queueDepth);
        row.delivered = numberOf(item.evidence?.deliveredTotal);
      }

      buckets.set(bucket, row);
    }

    return [...buckets.entries()]
      .sort(([a], [b]) => a - b)
      .map(([, value]) => value);
  }, [data, selected]);

  const focusedStage = selectedStage === 1
    ? collector : selectedStage === 2 ? transport : null;

  const queue = (stage?: Stage) =>
    numberOf(stage?.evidence?.queueDepth);

  const transportEvidence = transport?.evidence ?? collector?.evidence;

  return (
    <div className="sl">
      <header className="sl-heading">
        <div>
          <span className="sl-kicker">SOC ENGINEERING / SIMULATION</span>
          <h1>BOTSv3 Simulation Lab</h1>
          <p>Customer-specific replay, collector and transport assurance.</p>
        </div>
        <button onClick={() => setRefresh(v => v + 1)}>
          <RefreshCw size={16}/> Refresh
        </button>
      </header>

      {error && <p role="alert">{error}</p>}

      <div className="sl-selector">
        <label htmlFor="lab-customer">Simulated customer service</label>
        <select id="lab-customer" value={selectedKey}
          onChange={e => {
            setSelectedKey(e.target.value);
            setIncident(null);
          }}>
          {(data?.scopes ?? []).map(scope =>
            <option value={keyOf(scope)} key={keyOf(scope)}>
              {scope.customer} · {scope.service} · {scope.environment}
            </option>
          )}
        </select>
      </div>

      {!data && !error && <p>Loading simulation data...</p>}
      {data && data.scopes.length === 0 &&
        <section className="sl-panel">
          No active BOTSv3 simulated services were found.
          Check the simulation baselines and queue assurance worker.
        </section>}

      {selected && <>
        <div className="sl-metrics">
          {[
            ['Collector queue', queue(collector), 'pending events'],
            ['VPN queue', queue(transport), 'pending events'],
            ['Delivered to HEC',
              numberOf(transportEvidence?.deliveredTotal),
              'cumulative counter'],
            ['Worker',
              transportEvidence?.workerRunning === true ? 'Running'
                : transportEvidence?.workerRunning === false ? 'Stopped'
                : 'Unverified',
              'last observed'],
          ].map(([label, value, detail]) => (
            <div className="sl-metric" key={String(label)}>
              <span>{label}</span>
              <strong>{value ?? 'Unknown'}</strong>
              <small>{detail}</small>
            </div>
          ))}
        </div>

        <section className="sl-panel">
          <div className="sl-section-head">
            <div>
              <h2>Replay & delivery pipeline</h2>
              <p>Click a stage to inspect recorded evidence.</p>
            </div>
            <Activity size={18}/>
          </div>

          <div className="sl-flow">
            {flow.map((item, index) => {
              const Icon = item.icon;
              const stage = index === 1 ? collector
                : index === 2 ? transport : null;

              return (
                <div className="sl-flow-segment" key={item.name}>
                  <button
                    className={`sl-flow-node ${selectedStage === index ? 'selected' : ''}`}
                    onClick={() => setSelectedStage(index)}
                  >
                    <Icon size={20}/>
                    <strong>{item.name}</strong>
                    {stage && <Status value={stage.status}/>}
                  </button>
                  {index < flow.length - 1 &&
                    <ArrowRight size={17} className="sl-arrow"/>}
                </div>
              );
            })}
          </div>

          <div className="sl-inspector">
            <div>
              <strong>{flow[selectedStage].name}</strong>
              <p>{flow[selectedStage].detail}</p>
            </div>

            {focusedStage ? (
              <div className="sl-inspector-evidence">
                <Status value={focusedStage.status}/>
                <span>Queue: {queue(focusedStage) ?? 'Unknown'}</span>
                <span>
                  Oldest pending:
                  {' '}{focusedStage.evidence?.oldestPendingSeconds ?? 'Unknown'}s
                </span>
                <span>
                  Paused:
                  {' '}{focusedStage.evidence?.paused === true ? 'Yes'
                    : focusedStage.evidence?.paused === false ? 'No' : 'Unknown'}
                </span>
                <p>{focusedStage.reason}</p>
                <small>Measured: {date(focusedStage.evaluatedAt)}</small>
              </div>
            ) : (
              <p className="sl-note">
                This stage provides pipeline context. Only Collector and
                Transport have independently recorded queue measurements
                in this view.
              </p>
            )}
          </div>

          <p className="sl-note">
            Logical simulated transport, not a physical VPN tunnel.
            Delivery to Splunk HEC does not independently confirm indexing.
          </p>
        </section>

        <section className="sl-panel">
          <h2>Queue backlog history</h2>
          <p className="sl-note">
            Actual BOTSv3 queue assurance samples, last six hours.
            Missing samples are not treated as zero.
          </p>

          {chartData.length ? (
            <div className="sl-chart">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#3b4c60"/>
                  <XAxis dataKey="time" minTickGap={28}
                    tickFormatter={v => new Date(String(v)).toLocaleTimeString()}
                    tick={{fontSize:10}}/>
                  <YAxis width={48} tick={{fontSize:10}}/>
                  <Tooltip labelFormatter={v => date(String(v))}/>
                  <Legend/>
                  <Line dataKey="collector" name="Collector pending"
                    stroke="#6bdcc3" strokeWidth={2}
                    type="linear" connectNulls={false}
                    dot={chartData.length < 15} isAnimationActive={false}/>
                  <Line dataKey="transport" name="Transport pending"
                    stroke="#f0bc75" strokeWidth={2}
                    type="linear" connectNulls={false}
                    dot={chartData.length < 15} isAnimationActive={false}/>
                </LineChart>
              </ResponsiveContainer>
            </div>
          ) : <p className="sl-empty">No recorded queue history in the last six hours.</p>}
        </section>

        <section className="sl-panel">
          <h2>HEC delivery counter history</h2>
          <p className="sl-note">
            Cumulative events handed to HEC, not confirmed indexed events or
            a per-minute ingestion rate.
          </p>

          {chartData.some(r => r.delivered !== null) ? (
            <div className="sl-chart sl-chart-small">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#3b4c60"/>
                  <XAxis dataKey="time" minTickGap={28}
                    tickFormatter={v => new Date(String(v)).toLocaleTimeString()}
                    tick={{fontSize:10}}/>
                  <YAxis tick={{fontSize:10}} width={58}/>
                  <Tooltip labelFormatter={v => date(String(v))}/>
                  <Line dataKey="delivered" name="HEC deliveries"
                    type="linear" stroke="#86aafa" strokeWidth={2}
                    connectNulls={false} dot={false}
                    isAnimationActive={false}/>
                </LineChart>
              </ResponsiveContainer>
            </div>
          ) : <p className="sl-empty">No delivery counter history available.</p>}
        </section>

        <section className="sl-panel">
          <div className="sl-section-head">
            <div>
              <h2>Failure & recovery timeline</h2>
              <p>Related customer pipeline-monitoring ticket transitions.</p>
            </div>
            <Link to="/tickets">
              Open tickets <ExternalLink size={14}/>
            </Link>
          </div>

          {incidentError && <p role="alert">{incidentError}</p>}

          {incident?.history.map((event, index) =>
            <div className="sl-event" key={`${event.ticketId}-${index}`}>
              <span className="sl-event-dot"/>
              <div>
                <strong>{event.eventType}</strong>
                <small>
                  CUST-{event.ticketId.padStart(4, '0')} ·
                  {' '}{date(event.createdAt)}
                </small>
                <p>{event.reason}</p>
              </div>
            </div>
          )}

          {incident && !incident.history.length &&
            <p className="sl-empty">No related incident transitions recorded.</p>}

          <p className="sl-note">
            Pipeline-monitoring tickets may also contain other probes.
            This history is not exclusively attributed to queue assurance.
          </p>
        </section>

        <Link className="sl-link" to={
          `/customers/${selected.customerId}/services/${selected.environmentId}/${selected.serviceId}`
        }>
          Open full service investigation <ExternalLink size={15}/>
        </Link>
      </>}
    </div>
  );
}
