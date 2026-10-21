import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Download, RefreshCw, Search } from 'lucide-react';
import { getJson } from '../lib/api';
import './daily-host-report.css';

type ReportingStatus = 'REPORTING' | 'NOT_REPORTING' | 'UNKNOWN';

interface HostSource {
  customerId: string;
  customer: string;
  environment: string;
  componentId: string;
  host: string;
  splunkIndex: string | null;
  integrationName: string;
  reportingStatus: ReportingStatus;
  thresholdMinutes: number;
  ageMinutes: number | null;
  lastEventAt: string | null;
  lastObservedAt: string | null;
  integrationStatus: string;
  integrationCheckedAt: string | null;
  issueId: string | null;
  evidenceTrusted: boolean;
}

interface HostReport {
  generatedAt: string;
  source: string;
  note: string;
  summary: {
    expected: number;
    reporting: number;
    notReporting: number;
    unknown: number;
  };
  sources: HostSource[];
}

const formatTime = (value: string | null) =>
  value ? new Date(value).toLocaleString() : 'No evidence';

const formatAge = (value: number | null) => {
  if (value === null) return 'Unknown';
  if (value < 60) return `${value.toFixed(1)} min`;
  return `${(value / 60).toFixed(1)} hours`;
};

const statusLabel: Record<ReportingStatus, string> = {
  REPORTING: 'Reporting',
  NOT_REPORTING: 'Not reporting',
  UNKNOWN: 'Unknown',
};

function exportCsv(report: HostReport) {
  const columns = [
    'Customer', 'Environment', 'Host', 'Splunk Index',
    'Status', 'Last Event', 'Last Collected', 'Age Minutes',
    'Threshold Minutes', 'Integration Status',
    'Issue ID', 'Generated At'
  ];

  // Protect spreadsheet users from formula injection.
  const escapeCell = (value: unknown) => {
    let text = value === null || value === undefined
      ? '' : String(value);

    if (/^[\s]*[=+\-@]/.test(text)) text = "'" + text;

    return `"${text.replace(/"/g, '""')}"`;
  };

  const rows = report.sources.map(s => [
    s.customer, s.environment, s.host, s.splunkIndex,
    s.reportingStatus, s.lastEventAt, s.lastObservedAt,
    s.ageMinutes, s.thresholdMinutes, s.integrationStatus,
    s.issueId, report.generatedAt,
  ]);

  const csv = '\uFEFF' + [columns, ...rows]
    .map(row => row.map(escapeCell).join(','))
    .join('\r\n');

  const url = URL.createObjectURL(
    new Blob([csv], { type: 'text/csv;charset=utf-8' })
  );

  const link = document.createElement('a');
  link.href = url;
  link.download = `opsx-live-host-report-${report.generatedAt.slice(0, 10)}.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function DailyHostReport() {
  const [report, setReport] = useState<HostReport | null>(null);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [customer, setCustomer] = useState('ALL');
  const [filter, setFilter] = useState('ATTENTION');
  const [query, setQuery] = useState('');

  useEffect(() => {
    const timer = window.setInterval(
      () => setRefresh(v => v + 1), 60000
    );
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const controller = new AbortController();

    getJson<HostReport>(
      '/daily-host-report/current', controller.signal
    ).then(data => {
      if (!controller.signal.aborted) {
        setReport(data);
        setError('');
      }
    }).catch(() => {
      if (!controller.signal.aborted)
        setError('Unable to refresh host reporting data.');
    });

    return () => controller.abort();
  }, [refresh]);

  const customers = useMemo(
    () => [...new Set(report?.sources.map(s => s.customer) ?? [])].sort(),
    [report]
  );

  const visible = useMemo(() => {
    const priority: Record<ReportingStatus, number> = {
      NOT_REPORTING: 0,
      UNKNOWN: 1,
      REPORTING: 2,
    };

    return (report?.sources ?? [])
      .filter(s => customer === 'ALL' || s.customer === customer)
      .filter(s => filter === 'ALL' ||
        (filter === 'ATTENTION'
          ? s.reportingStatus !== 'REPORTING'
          : s.reportingStatus === filter))
      .filter(s =>
        `${s.customer} ${s.host} ${s.splunkIndex}`
          .toLowerCase().includes(query.toLowerCase()))
      .sort((a, b) =>
        priority[a.reportingStatus] - priority[b.reportingStatus] ||
        a.customer.localeCompare(b.customer) ||
        a.host.localeCompare(b.host));
  }, [report, customer, filter, query]);

  const metrics = [
    ['Expected sources', report?.summary.expected ?? '—'],
    ['Reporting', report?.summary.reporting ?? '—'],
    ['Not reporting', report?.summary.notReporting ?? '—'],
    ['Unknown', report?.summary.unknown ?? '—'],
  ];

  return (
    <main className="hr-page">
      <header className="hr-header">
        <div>
          <span className="hr-kicker">SOC ENGINEERING / LOG SOURCE ASSURANCE</span>
          <h1>Host Reporting</h1>
          <p>
            Expected customer sources compared with the latest
            recorded Splunk reporting evidence.
          </p>
        </div>

        <div className="hr-actions">
          <button onClick={() => setRefresh(v => v + 1)}>
            <RefreshCw size={16}/> Refresh
          </button>
          <button
            onClick={() => report && exportCsv(report)}
            disabled={!report}
          >
            <Download size={16}/> Export CSV
          </button>
        </div>
      </header>

      {error && <p className="hr-error" role="alert">{error}</p>}

      {!report && !error && <p>Loading source reporting...</p>}

      {report && (
        <>
          <div className="hr-metrics">
            {metrics.map(([label, value]) => (
              <article className="hr-metric" key={label}>
                <span>{label}</span>
                <strong>{value}</strong>
              </article>
            ))}
          </div>

          <section className="hr-panel">
            <div className="hr-panel-head">
              <div>
                <h2>Expected host inventory</h2>
                <p>
                  {visible.length} matching sources · Last updated{' '}
                  {formatTime(report.generatedAt)}
                </p>
              </div>
            </div>

            <div className="hr-filters">
              <label>
                Customer
                <select value={customer}
                  onChange={e => setCustomer(e.target.value)}>
                  <option value="ALL">All customers</option>
                  {customers.map(name =>
                    <option key={name} value={name}>{name}</option>
                  )}
                </select>
              </label>

              <label>
                Reporting status
                <select value={filter}
                  onChange={e => setFilter(e.target.value)}>
                  <option value="ATTENTION">Needs attention</option>
                  <option value="ALL">All sources</option>
                  <option value="NOT_REPORTING">Not reporting</option>
                  <option value="UNKNOWN">Unknown</option>
                  <option value="REPORTING">Reporting</option>
                </select>
              </label>

              <label>
                Search hosts
                <div className="hr-search">
                  <Search size={16}/>
                  <input value={query}
                    onChange={e => setQuery(e.target.value)}
                    placeholder="Search customer or hostname"/>
                </div>
              </label>
            </div>

            <div className="hr-table-wrap">
              <table className="hr-table">
                <thead>
                  <tr>
                    <th>Customer / index</th>
                    <th>Source host</th>
                    <th>Status</th>
                    <th>Last event</th>
                    <th>Event age</th>
                    <th>Threshold</th>
                    <th>Issue</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map(s => (
                    <tr key={s.componentId}>
                      <td>
                        <strong>{s.customer}</strong>
                        <small>{s.splunkIndex ?? 'Unmapped'}</small>
                      </td>
                      <td className="hr-host">{s.host}</td>
                      <td>
                        <span className={`hr-status hr-${s.reportingStatus.toLowerCase().replace('_', '-')}`}>
                          {statusLabel[s.reportingStatus]}
                        </span>
                        {!s.evidenceTrusted &&
                          <small>Evidence unverified</small>}
                      </td>
                      <td>{formatTime(s.lastEventAt)}</td>
                      <td>{formatAge(s.ageMinutes)}</td>
                      <td>{s.thresholdMinutes} min</td>
                      <td>
                        {s.issueId
                          ? <Link to={`/tickets/${s.issueId}`}>
                              Issue #{s.issueId}
                            </Link>
                          : <span className="hr-muted">—</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>

              {!visible.length &&
                <p className="hr-empty">No sources match your filters.</p>}
            </div>

            <footer className="hr-footnote">
              Source: {report.source}. Event age is based on indexed
              replay timestamps; original BOTSv3 history is retained
              separately. A non-reporting source does not prove host
              downtime. UNKNOWN means evidence cannot support a verdict.
              Times displayed in your browser's local timezone.
            </footer>
          </section>
        </>
      )}
    </main>
  );
}
