import SplunkFailurePanel from './SplunkFailurePanel';
import IndexIngestionPanel from './IndexIngestionPanel';
import { useEffect, useMemo, useState } from 'react';
import { RefreshCw, Filter } from 'lucide-react';
import { Link } from 'react-router-dom';
import {
  ResponsiveContainer, LineChart, Line,
  CartesianGrid, XAxis, YAxis, Tooltip, Legend
} from 'recharts';
import { getJson } from '../lib/api';
import './siem-analytics.css';
import './daily-host-report.css';

interface HostCoverage {
  sources: {
    customer: string;
    host: string;
    splunkIndex: string | null;
    reportingStatus: 'REPORTING' | 'NOT_REPORTING' | 'UNKNOWN';
    lastEventAt: string | null;
    issueId: string | null;
  }[];
}

interface CollectorHealth {
  integration: string;
  capability: string;
  status: string;
  attemptedAt: string;
  errorMessage: string | null;
}

interface Integration {
  id: string;
  name: string;
  indexName: string;
  licenseStatus: string;
  licenseMBToday: number | null;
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

const fmt = (value: string) =>
  new Date(value).toLocaleTimeString([], {
    hour: '2-digit', minute: '2-digit'
  });

export default function SiemAnalytics() {
  const [integrations, setIntegrations] = useState<Integration[]>([]);
  const [history, setHistory] = useState<Sample[]>([]);
  const [events, setEvents] = useState<Diagnostic[]>([]);
  const [hostCoverage, setHostCoverage] = useState<HostCoverage | null>(null);
  const [collectorHealth, setCollectorHealth] =
    useState<CollectorHealth[] | null>(null);

  const [selectedId, setSelectedId] = useState('');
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
      getJson<HostCoverage>(
        '/daily-host-report/current', controller.signal
      ).catch(() => null),
      getJson<CollectorHealth[]>(
        '/integration-health', controller.signal
      ).catch(() => null),
    ]).then(([operations, trends, diagnostics, coverage, health]) => {
      if (controller.signal.aborted) return;

      setIntegrations(operations.integrations);
      setHistory(trends.samples);
      setEvents(diagnostics.events);
      setHostCoverage(coverage);
      setCollectorHealth(health);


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

  // SPLUNK_CUSTOMER_COVERAGE_V1
  const customerSources = (hostCoverage?.sources ?? []).filter(
    source => source.splunkIndex === selected?.indexName
  );

  const notReporting = customerSources.filter(
    source => source.reportingStatus === 'NOT_REPORTING'
  );

  const unknownSources = customerSources.filter(
    source => source.reportingStatus === 'UNKNOWN'
  );

  const reporting = customerSources.filter(
    source => source.reportingStatus === 'REPORTING'
  );

  const collection = collectorHealth?.find(
    item => item.integration === selected?.name &&
      item.capability === 'COLLECT_OBSERVATIONS'
  );

  const collectionAge = collection
    ? Date.now() - new Date(collection.attemptedAt).getTime()
    : NaN;

  const collectionCurrent =
    Number.isFinite(collectionAge) &&
    collectionAge >= -60000 &&
    collectionAge <= 300000;

  const collectionStatus = !collectorHealth || !collection
    ? 'UNKNOWN'
    : !collectionCurrent
      ? 'STALE'
      : collection.status;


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

      if (item.metricKey === 'splunk_license_bytes_today')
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
            ['Licensed ingestion today',
              selected.licenseMBToday === null
                ? 'Unavailable'
                : `${selected.licenseMBToday.toFixed(2)} MB`],
            ['Platform errors / 15m', selected.errors15m ?? 'Unavailable'],
            ['Platform warnings / 15m', selected.warnings15m ?? 'Unavailable'],
            ['Platform samples / 15m',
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
              <h2>Customer log-source coverage</h2>
              <p>
                Expected sources and observed reporting state
                for the selected Splunk integration.
              </p>
            </div>
            <Link to="/host-report"
              style={{ color: 'var(--shell-accent)' }}>
              Open Host Reporting
            </Link>
          </div>

          <p className="sa-note">
            Connector collection: <strong>{collectionStatus}</strong>
            {' · '}
            Last checked:{' '}
            {collection?.attemptedAt
              ? new Date(collection.attemptedAt).toLocaleString()
              : 'Unavailable'}
          </p>

          {collectionCurrent &&
            collection?.status !== 'HEALTHY' &&
            collection?.errorMessage && (
              <p className="sa-error" role="alert">
                {collection.errorMessage}
              </p>
            )}

          {hostCoverage ? (
            <>
              <div style={{
                display: 'flex',
                gap: 20,
                flexWrap: 'wrap',
                margin: '18px 0'
              }}>
                <span>Expected: <strong>{customerSources.length}</strong></span>
                <span>Reporting: <strong>{reporting.length}</strong></span>
                <span>Not reporting: <strong>{notReporting.length}</strong></span>
                <span>Unknown: <strong>{unknownSources.length}</strong></span>
              </div>

              {notReporting.concat(unknownSources).length > 0 ? (
                <div style={{ overflowX: 'auto' }}>
                  <table className="hr-table">
                    <thead>
                      <tr>
                        <th>Host / source</th>
                        <th>Reporting state</th>
                        <th>Last event</th>
                        <th>Issue</th>
                      </tr>
                    </thead>
                    <tbody>
                      {notReporting.concat(unknownSources)
                        .slice(0, 8).map(source => (
                          <tr key={`${source.customer}:${source.host}`}>
                            <td>{source.host}</td>
                            <td>{source.reportingStatus.replace('_', ' ')}</td>
                            <td>
                              {source.lastEventAt
                                ? new Date(source.lastEventAt).toLocaleString()
                                : 'No evidence'}
                            </td>
                            <td>
                              {source.issueId
                                ? <Link to={`/tickets/${source.issueId}`}>
                                    #{source.issueId}
                                  </Link>
                                : '—'}
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="sa-empty">
                  {customerSources.length
                    ? 'No sources currently require attention.'
                    : 'No expected sources are mapped to this integration.'}
                </p>
              )}
            </>
          ) : (
            <p className="sa-empty">
              Customer reporting evidence is unavailable.
            </p>
          )}

          <p className="sa-note">
            Log-source status is not physical host availability.
            Missing or stale collection evidence is UNKNOWN.
          </p>
        </section>

        <IndexIngestionPanel integrationId={selectedId} />
        <SplunkFailurePanel integrationId={selectedId} />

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
            <p>Calendar-day licensed ingestion · MB · resets daily</p>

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
          shows repeated measurements of today's cumulative value,
          not new ingestion in each five-minute interval.
        </p>
      </>}
    </div>
  );
}
