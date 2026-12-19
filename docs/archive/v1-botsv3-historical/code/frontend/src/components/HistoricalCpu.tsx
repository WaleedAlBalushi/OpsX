import { useEffect, useState } from 'react';
import { getJson } from '../lib/api';

interface CpuSummary {
  availability: 'AVAILABLE' | 'NO_DATA';
  interpretation: string;
  thresholds: { warning: number; critical: number };
  hosts: {
    integrationId: string;
    integrationName: string;
    componentId: string;
    host: string;
    samples: number;
    averageCpuPct: number;
    peakCpuPct: number;
    warningSamples: number;
    criticalSamples: number;
    windowStart: string;
    windowEnd: string;
  }[];
}

function utc(value: string) {
  return new Date(value).toISOString().replace('T', ' ').replace('.000Z', ' UTC');
}

export default function HistoricalCpu({ refreshKey }: { refreshKey: number }) {
  const [data, setData] = useState<CpuSummary | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    const timeout = window.setTimeout(() => controller.abort(), 10000);

    setLoading(true);
    setError('');

    getJson<CpuSummary>('/historical/cpu', controller.signal)
      .then(result => {
        if (active) setData(result);
      })
      .catch(cause => {
        if (active) {
          setError(controller.signal.aborted
            ? 'Request timed out. Use Refresh to retry.'
            : cause instanceof Error ? cause.message : 'Could not load CPU data.');
        }
      })
      .finally(() => {
        window.clearTimeout(timeout);
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [refreshKey]);

  return (
    <section className="section" aria-label="Historical CPU evidence">
      <div className="section-heading">
        <div>
          <p className="eyebrow">HISTORICAL LAB</p>
          <h2>CPU evidence</h2>
          <p className="muted">Imported observations · not live monitoring</p>
        </div>
        <span className="demo-label">Historical data</span>
      </div>

      {loading && <p role="status">Loading CPU evidence…</p>}
      {error && (
        <div className="error-banner" role="alert">
          {error}
          {data && <p>Previously loaded results remain below.</p>}
        </div>
      )}

      {data && (
        <>
          {data.hosts.length === 0 && (
            <p className="empty-state">No historical CPU evidence is available.</p>
          )}

          {data.hosts.map(host => (
            <article
              className="finding"
              key={`${host.integrationId}/${host.componentId}/${host.host}`}
            >
              <div className="finding-heading">
                <div>
                  <span className="check-label">{host.integrationName}</span>
                  <h3>{host.host}</h3>
                </div>
                <span>{host.samples} samples</span>
              </div>

              <div className="status-grid">
                <div className="status-card">
                  <span>Average CPU</span>
                  <strong>{host.averageCpuPct.toFixed(2)}%</strong>
                </div>
                <div className="status-card">
                  <span>Peak CPU</span>
                  <strong>{host.peakCpuPct.toFixed(2)}%</strong>
                </div>
                <div className="status-card warning">
                  <span>Warning samples</span>
                  <strong>{host.warningSamples}</strong>
                  <small>≥{data.thresholds.warning}% and &lt;{data.thresholds.critical}%</small>
                </div>
                <div className="status-card critical">
                  <span>Critical samples</span>
                  <strong>{host.criticalSamples}</strong>
                  <small>≥{data.thresholds.critical}%</small>
                </div>
              </div>

              <p className="muted">
                Window: {utc(host.windowStart)} → {utc(host.windowEnd)}
              </p>
            </article>
          ))}

          <p className="muted">Demo thresholds. {data.interpretation}</p>
        </>
      )}
    </section>
  );
}
