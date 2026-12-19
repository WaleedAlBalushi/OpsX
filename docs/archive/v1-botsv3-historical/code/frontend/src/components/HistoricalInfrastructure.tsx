import { useEffect, useState } from 'react';
import { getJson } from '../lib/api';
import './HistoricalInfrastructure.css';

interface Resource {
  integrationId: string;
  integrationName: string;
  componentId: string;
  resourceType: string;
  resource: string;
  metric: string;
  unit: string;
  samples: number;
  average: number;
  minimum: number;
  maximum: number;
  windowStart: string;
  windowEnd: string;
  samplesWithFailures: number;
}
interface Summary { resources: Resource[] }

const labels: Record<string, string> = {
  cpu_active_pct: 'CPU usage',
  memory_used_pct: 'Memory usage',
  disk_used_pct: 'Disk usage',
  ec2_status_check_failed_max: 'EC2 status checks',
  unhealthy_target_count_max: 'Unhealthy targets',
};

function category(row: Resource) {
  if (row.metric === 'cpu_active_pct') return 'CPU';
  if (row.metric === 'memory_used_pct') return 'Memory';
  if (row.metric === 'disk_used_pct') return 'Disk';
  return 'AWS';
}

function dimension(text: string, key: string) {
  return text.match(new RegExp(`${key}=\\[([^\\]]+)\\]`))?.[1];
}

function resourceName(row: Resource) {
  const lb = dimension(row.resource, 'LoadBalancer');
  if (lb) {
    const zone = dimension(row.resource, 'AvailabilityZone');
    return `${lb.split('/')[1] ?? lb}${zone ? ` · ${zone}` : ''}`;
  }
  const instance = dimension(row.resource, 'InstanceId');
  if (instance) return instance;
  const group = dimension(row.resource, 'AutoScalingGroupName');
  if (group) return `${group} · group`;
  return row.resource;
}

function timestamp(value: string) {
  return new Date(value).toISOString().replace('T', ' ').replace('.000Z', ' UTC');
}

function value(number: number, unit: string) {
  return `${number.toLocaleString(undefined, { maximumFractionDigits: 2 })}${unit === '%' ? '%' : ''}`;
}

export default function HistoricalInfrastructure({
  refreshKey,
}: { refreshKey: number }) {
  const [data, setData] = useState<Summary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [tab, setTab] = useState('All');

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    const timeout = window.setTimeout(() => controller.abort(), 10000);
    setLoading(true);
    setError('');

    getJson<Summary>('/historical/infrastructure', controller.signal)
      .then(result => { if (active) setData(result); })
      .catch(cause => {
        if (active) setError(controller.signal.aborted
          ? 'Request timed out. Use Refresh to retry.'
          : cause instanceof Error ? cause.message : 'Could not load infrastructure.');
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

  const rows = data?.resources ?? [];
  const failures = rows.filter(row => row.samplesWithFailures > 0);
  const total = rows.reduce((sum, row) => sum + row.samples, 0);
  const visible = rows
    .filter(row => tab === 'All' || category(row) === tab)
    .sort((a, b) =>
      b.samplesWithFailures - a.samplesWithFailures ||
      resourceName(a).localeCompare(resourceName(b)) ||
      a.metric.localeCompare(b.metric));

  const tiles = ['CPU', 'Memory', 'Disk'].map(name => {
    const matching = rows.filter(row => category(row) === name);
    return {
      name,
      value: matching.length
        ? value(Math.max(...matching.map(row => row.maximum)), '%')
        : '—',
      note: matching.length ? 'Highest recorded usage' : 'No evidence',
    };
  });

  return (
    <section className="infra">
      <header className="infra-heading">
        <div>
          <span className="infra-eyebrow">INFRASTRUCTURE</span>
          <h2>Server & cloud evidence</h2>
          <p>Historical lab · {total.toLocaleString()} stored observations</p>
        </div>
        <span className="infra-tag">Historical · not live</span>
      </header>

      {loading && <p role="status">Loading infrastructure…</p>}
      {error && (
        <p className="infra-error" role="alert">
          {error} {data && 'Previously loaded data is shown.'}
        </p>
      )}

      {data && (
        <>
          <div className="infra-tiles">
            {tiles.map(tile => (
              <div className="infra-tile" key={tile.name}>
                <span>{tile.name}</span>
                <strong>{tile.value}</strong>
                <small>{tile.note}</small>
              </div>
            ))}
            <div className={`infra-tile ${failures.length ? 'infra-attention' : ''}`}>
              <span>AWS failure evidence</span>
              <strong>{rows.some(row => category(row) === 'AWS') ? failures.length : '—'}</strong>
              <small>Metric scopes with recorded failures</small>
            </div>
          </div>

          <div className="infra-toolbar">
            <div className="infra-tabs" role="group" aria-label="Filter metrics">
              {['All', 'CPU', 'Memory', 'Disk', 'AWS'].map(name => (
                <button
                  key={name}
                  aria-pressed={tab === name}
                  className={tab === name ? 'is-active' : ''}
                  onClick={() => setTab(name)}
                >{name}</button>
              ))}
            </div>
            <span>{visible.length} metric rows</span>
          </div>

          <div className="infra-scroll" tabIndex={0} aria-label="Infrastructure results">
            <table className="infra-table">
              <thead>
                <tr>
                  <th scope="col">Resource</th>
                  <th scope="col">Metric</th>
                  <th scope="col">Average</th>
                  <th scope="col">Peak</th>
                  <th scope="col">Evidence</th>
                </tr>
              </thead>
              <tbody>
                {visible.map(row => {
                  const aws = category(row) === 'AWS';
                  return (
                    <tr key={`${row.integrationId}/${row.componentId}/${row.metric}/${row.unit}`}>
                      <td>
                        <strong>{resourceName(row)}</strong>
                        <details className="infra-details">
                          <summary>Details</summary>
                          <div>
                            <p>{row.resource}</p>
                            <p>{row.integrationName}</p>
                            <p>From: {timestamp(row.windowStart)}</p>
                            <p>To: {timestamp(row.windowEnd)}</p>
                            <p>{row.samples} stored samples</p>
                          </div>
                        </details>
                      </td>
                      <td>{labels[row.metric] ?? row.metric}</td>
                      <td className="infra-number">{aws ? '—' : value(row.average, row.unit)}</td>
                      <td className="infra-number">{value(row.maximum, row.unit)}</td>
                      <td>
                        {aws ? (
                          <>
                            <span className={`infra-pill ${row.samplesWithFailures ? 'has-failures' : ''}`}>
                              {row.samplesWithFailures ? 'Failures recorded' : 'No failures recorded'}
                            </span>
                            <small className="infra-evidence">
                              {row.samplesWithFailures} / {row.samples} samples
                            </small>
                          </>
                        ) : (
                          <span className="infra-evidence">{row.samples} readings</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {!visible.length && <p className="infra-empty">No evidence available for this selection.</p>}
          </div>

          <p className="infra-note">
            Values describe the recorded window, not current health. AWS counts can cover
            overlapping group and instance scopes; failure samples are not separate incidents.
          </p>
        </>
      )}
    </section>
  );
}
