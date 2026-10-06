import { useEffect, useState } from 'react';
import { getJson } from '../lib/api';
import './HistoricalInfrastructure.css';

type State = 'REPORTING' | 'OVERDUE' | 'UNKNOWN';

interface Source {
  host: string;
  reportingState: State;
  lastEventAt: string | null;
  ageMinutes: number | null;
  reason: string;
}

interface Group {
  integrationId: string;
  integrationName: string;
  baselineLabel: string;
  evaluatedAt: string;
  maxAgeMinutes: number;
  counts: {
    expected: number;
    reporting: number;
    overdue: number;
    unknown: number;
  };
  sources: Source[];
}

interface Summary { groups: Group[] }

const labels: Record<State, string> = {
  REPORTING: 'Reporting',
  OVERDUE: 'Overdue',
  UNKNOWN: 'Unknown',
};
const priority: Record<State, number> = {
  OVERDUE: 0, UNKNOWN: 1, REPORTING: 2,
};

function utc(value: string) {
  return new Date(value).toISOString().replace('T', ' ').replace('Z', ' UTC');
}

function age(minutes: number | null) {
  if (minutes === null) return 'Unknown';
  if (minutes < 1) return `${Math.round(minutes * 60)} sec`;
  return `${minutes.toFixed(1)} min`;
}

export default function HistoricalSources({
  refreshKey,
}: { refreshKey: number }) {
  const [data, setData] = useState<Summary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('ALL');

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    const timeout = window.setTimeout(() => controller.abort(), 10000);
    setLoading(true);
    setError('');

    getJson<Summary>('/historical/sources', controller.signal)
      .then(result => { if (active) setData(result); })
      .catch(cause => {
        if (active) setError(controller.signal.aborted
          ? 'Request timed out. Use Refresh to retry.'
          : cause instanceof Error ? cause.message : 'Could not load source reporting.');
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
    <section className="infra" aria-label="Historical source reporting">
      <header className="infra-heading">
        <div>
          <span className="infra-eyebrow">SOURCE REPORTING</span>
          <h2>Are expected sources sending logs?</h2>
          <p>Historical evidence compared with a demo inventory</p>
        </div>
        <span className="infra-tag">Historical · not live</span>
      </header>

      {loading && <p role="status">Loading source reporting…</p>}
      {error && (
        <p className="infra-error" role="alert">
          {error} {data && 'Previously loaded data is shown.'}
        </p>
      )}

      {data?.groups.length === 0 && (
        <p className="infra-empty">No demo baseline configured. Reporting status is unknown.</p>
      )}

      {data?.groups.map(group => {
        const visible = group.sources
          .filter(source => filter === 'ALL' || source.reportingState === filter)
          .sort((a, b) =>
            priority[a.reportingState] - priority[b.reportingState] ||
            (b.ageMinutes ?? -1) - (a.ageMinutes ?? -1));

        return (
          <div key={group.integrationId}>
            <p className="infra-note">
              {group.baselineLabel} · Evaluated: {utc(group.evaluatedAt)}
              {' · '}Allowed age: {group.maxAgeMinutes} minutes
            </p>

            <div className="infra-tiles">
              {[
                ['Expected', group.counts.expected, 'Sources in demo inventory'],
                ['Reporting', group.counts.reporting, 'Within the allowed age'],
                ['Overdue', group.counts.overdue, 'Exceeded the allowed age'],
                ['Unknown', group.counts.unknown, 'Insufficient evidence'],
              ].map(([label, count, note]) => (
                <div
                  key={label}
                  className={`infra-tile ${label === 'Overdue' && Number(count) > 0 ? 'infra-attention' : ''}`}
                >
                  <span>{label}</span>
                  <strong>{count}</strong>
                  <small>{note}</small>
                </div>
              ))}
            </div>

            <div className="infra-toolbar">
              <div className="infra-tabs" role="group" aria-label="Filter reporting status">
                {['ALL', 'OVERDUE', 'UNKNOWN', 'REPORTING'].map(state => (
                  <button
                    key={state}
                    aria-pressed={filter === state}
                    className={filter === state ? 'is-active' : ''}
                    onClick={() => setFilter(state)}
                  >
                    {state === 'ALL' ? 'All sources' : labels[state as State]}
                  </button>
                ))}
              </div>
              <span>{visible.length} sources</span>
            </div>

            <div className="infra-scroll" tabIndex={0} aria-label="Source reporting results">
              <table className="infra-table">
                <thead>
                  <tr>
                    <th scope="col">Source</th>
                    <th scope="col">Reporting status</th>
                    <th scope="col">Last event · UTC</th>
                    <th scope="col">Age at evaluation</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map(source => (
                    <tr key={source.host}>
                      <td>
                        <strong>{source.host}</strong>
                        <details className="infra-details">
                          <summary>Why?</summary>
                          <p>{source.reason}</p>
                          <p>{group.integrationName}</p>
                        </details>
                      </td>
                      <td>
                        <span className={`infra-pill ${source.reportingState === 'OVERDUE' ? 'has-failures' : ''}`}>
                          {labels[source.reportingState]}
                        </span>
                      </td>
                      <td>{source.lastEventAt ? utc(source.lastEventAt) : 'No evidence'}</td>
                      <td className="infra-number">{age(source.ageMinutes)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!visible.length && <p className="infra-empty">No sources match this filter.</p>}
            </div>
          </div>
        );
      })}

      <p className="infra-note">
        Overdue logs do not prove a server is down. This demo checks the Splunk host
        identity; it does not verify every expected log type from that host.
      </p>
    </section>
  );
}
