import { useEffect, useMemo, useState } from 'react';
import {
  Activity, Database, RefreshCw, RadioTower,
  ArrowRight, ShieldCheck, Filter
} from 'lucide-react';
import {
  ResponsiveContainer, LineChart, Line,
  CartesianGrid, XAxis, YAxis, Tooltip, Legend
} from 'recharts';
import { getJson } from '../lib/api';
import './siem-analytics.css';

interface Integration {
  id: string;
  name: string;
  indexName: string;
  licenseStatus: string;
  licenseMB24h: number | null;
  diagnosticsStatus: string;
  logSamples15m: number | null;
  errors15m: number | null;
  warnings15m: number | null;
  measuredAt: string | null;
}

interface Sample {
  integrationId: string;
  metricKey: string;
  value: number;
  observedAt: string;
}

interface Diagnostic {
  id: string;
  integration: string;
  code: string;
  classification: string;
  message: string;
  logLevel: string;
  component: string | null;
  observedAt: string;
}

interface Trend {
  time: string;
  errors: number | null;
  warnings: number | null;
  license: number | null;
}

const steps = [
  {
    name: 'Splunk',
    detail: 'Indexed data and platform logs',
    icon: Database,
  },
  {
    name: 'Connector',
    detail: 'Read-only Splunk searches',
    icon: RadioTower,
  },
  {
    name: 'Observations',
    detail: 'Normalized metrics and events',
    icon: Activity,
  },
  {
    name: 'OpsX Assurance',
    detail: 'Operational evidence and checks',
    icon: ShieldCheck,
  },
];

const fmt = (value: string) =>
  new Date(value).toLocaleTimeString([], {
    hour: '2-digit', minute: '2-digit'
  });

export default function SiemAnalytics() {
  const [integrations, setIntegrations] = useState<Integration[]>([]);
  const [history, setHistory] = useState<Sample[]>([]);
  const [events, setEvents] = useState<Diagnostic[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [selectedStep, setSelectedStep] = useState(0);
  const [showNoise, setShowNoise] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [error, setError] = useState('');
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    const timer = window.setInterval(
      () => setRefresh(v => v + 1), 30000
    );
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const controller = new AbortController();

    Promise.all([
      getJson<{ integrations: Integration[] }>(
        '/siem-operations', controller.signal
      ),
      getJson<{ samples: Sample[] }>(
        '/siem-operations/history', controller.signal
      ),
      getJson<{ events: Diagnostic[] }>(
        '/siem-operations/diagnostics', controller.signal
      ),
    ]).then(([operations, trends, diagnostics]) => {
      if (controller.signal.aborted) return;

      setIntegrations(operations.integrations);
      setHistory(trends.samples);
      setEvents(diagnostics.events);

      setSelectedId(current =>
        operations.integrations.some(i => i.id === current)
          ? current
          : operations.integrations[0]?.id ?? ''
      );

      setError('');
      setLoaded(true);
    }).catch(() => {
      if (!controller.signal.aborted)
        setError('Unable to refresh SIEM analytics.');
    });

    return () => controller.abort();
  }, [refresh]);

  const selected = integrations.find(i => i.id === selectedId);

  const trends = useMemo(() => {
    const buckets = new Map<number, Trend>();
    const end = Math.floor(Date.now() / 300000);
    const start = end - 72;

    // Continuous buckets preserve gaps in monitoring evidence.
    for (let bucket = start; bucket <= end; bucket++) {
      buckets.set(bucket, {
        time: new Date(bucket * 300000).toISOString(),
        errors: null,
        warnings: null,
        license: null,
      });
    }

    for (const item of history) {
      if (item.integrationId !== selectedId) continue;

      const bucket = Math.floor(
        new Date(item.observedAt).getTime() / 300000
      );
      const row = buckets.get(bucket);
      if (!row) continue;

      if (item.metricKey === 'splunk_internal_errors_15m')
        row.errors = item.value;

      if (item.metricKey === 'splunk_internal_warnings_15m')
        row.warnings = item.value;

      if (item.metricKey === 'splunk_license_bytes_24h')
        row.license = item.value / 1_000_000;
    }

    return [...buckets.values()];
  }, [history, selectedId]);

  const hasDiagnostics = trends.some(
    r => r.errors !== null || r.warnings !== null
  );
  const hasLicense = trends.some(r => r.license !== null);

  const filteredEvents = events.filter(e =>
    e.integration === selected?.name &&
    (showNoise || e.classification !== 'IGNORE')
  );

  return (
    <div className="sa">
      <header className="sa-heading">
        <div>
          <span className="sa-kicker">SOC ENGINEERING / SIEM OPERATIONS</span>
          <h1>SIEM Analytics</h1>
          <p>
            Splunk operational telemetry, diagnostic trends and connector evidence.
          </p>
        </div>
        <button onClick={() => setRefresh(v => v + 1)}>
          <RefreshCw size={16}/> Refresh
        </button>
      </header>

      {error && <p className="sa-error" role="alert">{error}</p>}
      {!loaded && !error && <p>Loading SIEM analytics...</p>}

      <div className="sa-selector">
        <label htmlFor="sa-integration">Splunk integration</label>
        <select
          id="sa-integration"
          value={selectedId}
          onChange={e => setSelectedId(e.target.value)}
        >
          {integrations.map(i =>
            <option key={i.id} value={i.id}>
              {i.name} · {i.indexName || 'Index unspecified'}
            </option>
          )}
        </select>
      </div>

      {loaded && !selected && (
        <section className="sa-panel">
          No enabled Splunk integration is configured.
        </section>
      )}

      {selected && <>
        <div className="sa-metrics">
          {[
            ['Reported license / 24h',
              selected.licenseMB24h === null
                ? 'Unavailable'
                : `${selected.licenseMB24h.toFixed(2)} MB`],
            ['Errors / 15m', selected.errors15m ?? 'Unavailable'],
            ['Warnings / 15m', selected.warnings15m ?? 'Unavailable'],
            ['Diagnostic samples / 15m',
              selected.logSamples15m ?? 'Unavailable'],
          ].map(([label, value]) =>
            <article key={label} className="sa-metric">
              <span>{label}</span>
              <strong>{value}</strong>
            </article>
          )}
        </div>

        <section className="sa-panel">
          <div className="sa-section-head">
            <div>
              <h2>Operational data flow</h2>
              <p>Click a stage to understand where the evidence comes from.</p>
            </div>
            <Activity size={19}/>
          </div>

          <div className="sa-flow">
            {steps.map((step, index) => {
              const Icon = step.icon;
              return (
                <div className="sa-flow-segment" key={step.name}>
                  <button
                    className={`sa-flow-node ${selectedStep === index ? 'selected' : ''}`}
                    onClick={() => setSelectedStep(index)}
                    aria-pressed={selectedStep === index}
                  >
                    <Icon size={22}/>
                    <strong>{step.name}</strong>
                  </button>
                  {index < steps.length - 1 &&
                    <ArrowRight size={17} className="sa-arrow"/>}
                </div>
              );
            })}
          </div>

          <div className="sa-flow-explainer">
            <strong>{steps[selectedStep].name}</strong>
            <span>{steps[selectedStep].detail}</span>
          </div>

          <p className="sa-note">
            Logical monitoring-data flow, not a discovered network route.
            Connector reachability does not prove that every event
            has been indexed or processed.
          </p>
        </section>

        <div className="sa-charts">
          <section className="sa-panel">
            <h2>Splunk platform diagnostics</h2>
            <p>Sampled rolling 15-minute counts · last 6 hours</p>

            {hasDiagnostics ? (
              <div className="sa-chart">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={trends}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#39495e"/>
                    <XAxis dataKey="time" tickFormatter={fmt}
                      tick={{fontSize:10}} minTickGap={30}/>
                    <YAxis tick={{fontSize:10}} width={40}
                      domain={[0,'auto']}/>
                    <Tooltip labelFormatter={value => new Date(String(value)).toLocaleString()}/>
                    <Legend/>
                    <Line name="Errors" dataKey="errors" type="monotone"
                      stroke="#f0808a" strokeWidth={2}
                      dot={false} connectNulls={false}
                      isAnimationActive={false}/>
                    <Line name="Warnings" dataKey="warnings" type="monotone"
                      stroke="#e6ba70" strokeWidth={2}
                      dot={false} connectNulls={false}
                      isAnimationActive={false}/>
                  </LineChart>
                </ResponsiveContainer>
              </div>
            ) : <p className="sa-empty">
              No recorded diagnostic trend samples in the last 6 hours.
            </p>}
          </section>

          <section className="sa-panel">
            <h2>Reported license usage</h2>
            <p>Sampled rolling 24-hour index usage · MB</p>

            {hasLicense ? (
              <div className="sa-chart">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={trends}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#39495e"/>
                    <XAxis dataKey="time" tickFormatter={fmt}
                      tick={{fontSize:10}} minTickGap={30}/>
                    <YAxis tick={{fontSize:10}} width={45}
                      domain={[0,'auto']}/>
                    <Tooltip labelFormatter={value => new Date(String(value)).toLocaleString()}/>
                    <Line name="License usage (MB)" dataKey="license"
                      type="monotone" stroke="#67d8bb"
                      strokeWidth={2} dot={false}
                      connectNulls={false} isAnimationActive={false}/>
                  </LineChart>
                </ResponsiveContainer>
              </div>
            ) : <p className="sa-empty">
              Splunk license-usage history is unavailable.
            </p>}
          </section>
        </div>

        <section className="sa-panel">
          <div className="sa-section-head">
            <div>
              <h2>Operational diagnostics</h2>
              <p>Recent classified events from Splunk internal logs</p>
            </div>
            <Filter size={19}/>
          </div>

          <label className="sa-filter">
            <input
              type="checkbox"
              checked={showNoise}
              onChange={e => setShowNoise(e.target.checked)}
            />
            Include ignored noise
          </label>

          {filteredEvents.map(event => (
            <details key={event.id} className="sa-event">
              <summary>
                <span className={`sa-event-level ${event.classification.toLowerCase()}`}>
                  {event.classification}
                </span>
                <strong>{event.component ?? event.code}</strong>
                <time>{new Date(event.observedAt).toLocaleString()}</time>
              </summary>
              <p>{event.message}</p>
              <small>{event.integration} · {event.logLevel}</small>
            </details>
          ))}

          {!filteredEvents.length && (
            <p className="sa-empty">
              No matching diagnostic events are available.
            </p>
          )}
        </section>

        <p className="sa-note">
          Splunk _internal diagnostics are platform-level observations,
          not customer-specific confirmed incidents. The license chart
          shows repeated measurements of a rolling 24-hour value,
          not new ingestion in each five-minute interval.
        </p>
      </>}
    </div>
  );
}
