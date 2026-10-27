import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { RefreshCw } from 'lucide-react';
import {
  ResponsiveContainer, BarChart, Bar, LineChart, Line,
  XAxis, YAxis, CartesianGrid, Tooltip, Legend
} from 'recharts';
import { getJson } from '../lib/api';
import './siem-analytics.css';

interface CustomerLicense {
  customerId: string;
  customer: string;
  limitGbDay: number | null;
  limitSource: string | null;
  attributedMBToday: number | null;
  earliestObservedAt: string | null;
  latestObservedAt: string | null;
  expectedHosts: number;
  attributedHosts: number;
  sharedHosts: number;
  attributionStatus: string;
  licenseAssurance: {
    status: string;
    usagePercent: number | null;
    reason: string;
  };
}

interface LicenseResponse {
  measurement: string;
  note: string;
  customers: CustomerLicense[];
}

interface LicenseHistory {
  samples: {
    customerId: string;
    customer: string;
    bucketStart: string;
    attributedMB: number;
  }[];
}

const formatMB = (value: number | null) =>
  value === null ? 'Unavailable' : `${value.toFixed(3)} MB`;

const formatObserved = (value: string | null) => {
  if (!value) return 'Unavailable';

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Unavailable';

  return date.toLocaleString();
};

export default function LicenseDashboard() {
  const [data, setData] = useState<LicenseResponse | null>(null);
  const [history, setHistory] = useState<LicenseHistory | null>(null);
  const [historyError, setHistoryError] = useState('');

  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Automatic licensing dashboard refresh
  useEffect(() => {
    const timer = window.setInterval(
      () => setRefresh(v => v + 1), 60000
    );
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const controller = new AbortController();

    setLoading(true);

    getJson<LicenseResponse>(
      '/license-attribution', controller.signal
    ).then(result => {
      if (controller.signal.aborted) return;
      setData(result);
      setError('');
    }).catch(() => {
      if (!controller.signal.aborted)
        setError('Unable to load licensing measurements.');
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });

    getJson<LicenseHistory>(
      '/license-attribution/history', controller.signal
    ).then(result => {
      if (!controller.signal.aborted) {
        setHistory(result);
        setHistoryError('');
      }
    }).catch(() => {
      if (!controller.signal.aborted)
        setHistoryError('Historical measurements unavailable.');
    });

    return () => controller.abort();
  }, [refresh]);

  const customers = data?.customers ?? [];

  const rows = customers.map(c => ({
    customer: c.customer,
    usageMB: c.attributedMBToday,
    limitMB: c.limitGbDay === null ? null : c.limitGbDay * 1000,
    measuredHosts: c.attributedHosts,
    missingHosts: Math.max(0, c.expectedHosts - c.attributedHosts),
  }));

  // Five-minute buckets: missing evidence stays null, never zero.
  const historyCustomers = customers.filter(c =>
    history?.samples.some(h => h.customerId === c.customerId)
  );

  const buckets = new Map<number, Record<string, string | number | null>>();
  const end = Math.floor(Date.now() / 300000);

  for (let i = end - 72; i <= end; i++) {
    const row: Record<string, string | number | null> = {
      time: new Date(i * 300000).toISOString(),
    };
    for (const c of historyCustomers) row[c.customerId] = null;
    buckets.set(i, row);
  }

  for (const sample of history?.samples ?? []) {
    const bucket = Math.floor(
      new Date(sample.bucketStart).getTime() / 300000
    );
    const row = buckets.get(bucket);
    if (row) row[sample.customerId] = sample.attributedMB;
  }

  const historyRows = [...buckets.values()];
  const lineColors = [
    '#67d8bb', '#e6ba70', '#b7a0f5', '#f0808a', '#7dbbea'
  ];

  const alerts = customers.filter(c =>
    ['CRITICAL', 'WARNING'].includes(c.licenseAssurance.status)
  ).length;

  const incomplete = customers.filter(c =>
    c.attributionStatus !== 'COMPLETE' ||
    c.sharedHosts > 0 ||
    c.licenseAssurance.status === 'UNKNOWN'
  ).length;

  return (
    <div className="sa">
      <header className="sa-heading">
        <div>
          <span className="sa-kicker">
            SOC ENGINEERING / LICENSING
          </span>
          <h1>License & Ingestion</h1>
          <p>
            Customer ingestion limits, measured licence usage,
            and attribution coverage.
          </p>
        </div>

        <button onClick={() => setRefresh(v => v + 1)}>
          <RefreshCw size={16}/> Refresh
        </button>
      </header>

      <p className="sa-note">
        BOTSv3 development lab · Licence limits are test values.
        Customer usage is partially attributed and may exclude
        unassigned licensed ingestion.
      </p>

      {error && <p className="sa-error" role="alert">{error}</p>}
      {loading && <p>Loading licensing evidence...</p>}

      {data && (
        <>
          <div className="sa-metrics">
            {[
              ['Customers monitored', customers.length],
              ['Customers with alerts', alerts],
              ['Partial / unknown attribution', incomplete],
              ['Configured licence limits',
                customers.filter(c => c.limitGbDay !== null).length],
            ].map(([label, value]) => (
              <article className="sa-metric" key={label}>
                <span>{label}</span>
                <strong>{value}</strong>
              </article>
            ))}
          </div>

          {!customers.length && (
            <section className="sa-panel">
              No customer licensing measurements are available.
            </section>
          )}

          <section className="sa-panel">
            <h2>Customer licensed ingestion history</h2>
            <p>
              Last 6 hours · recorded cumulative daily licence usage · MB
            </p>

            {historyError && <p className="sa-error">{historyError}</p>}

            {historyCustomers.length > 0 ? (
              <div className="sa-chart">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={historyRows}>
                    <CartesianGrid strokeDasharray="3 3"
                      stroke="var(--shell-border)" />
                    <XAxis dataKey="time"
                      tickFormatter={v =>
                        new Date(v).toLocaleTimeString([], {
                          hour: '2-digit', minute: '2-digit'
                        })
                      }
                      minTickGap={30}
                      tick={{fontSize:11}} />
                    <YAxis tick={{fontSize:11}} unit=" MB" />
                    <Tooltip
                      labelFormatter={v =>
                        new Date(String(v)).toLocaleString()
                      }
                      formatter={v =>
                        `${Number(v).toFixed(3)} MB`
                      } />
                    <Legend />
                    {historyCustomers.map((c, i) => (
                      <Line key={c.customerId}
                        name={c.customer}
                        dataKey={c.customerId}
                        stroke={lineColors[i % lineColors.length]}
                        type="linear"
                        strokeWidth={2}
                        dot={false}
                        connectNulls={false}
                        isAnimationActive={false} />
                    ))}
                  </LineChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <p className="sa-empty">
                No historical licensing measurements available.
              </p>
            )}

            <p className="sa-note">
              Source: Splunk host licence observations.
              Partial attribution. Each point is a snapshot of
              today's accumulated licensed bytes, not ingestion
              during that five-minute period.
            </p>
          </section>

          {!!customers.length && (
            <div className="sa-charts">
              <section className="sa-panel">
                <h2>Attributed licence usage vs test limit</h2>
                <p>Attributed licensed ingestion today vs lab-configured limit · MB</p>

                <div className="sa-chart">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={rows} layout="vertical"
                      margin={{top:8,right:10,bottom:8,left:8}}>
                      <CartesianGrid strokeDasharray="3 3"
                        stroke="var(--shell-border)" />
                      <XAxis type="number" unit=" MB" />
                      <YAxis type="category" dataKey="customer"
                        width={105} tick={{fontSize:11}} />
                      <Tooltip formatter={value =>
                        `${Number(value).toFixed(3)} MB`} />
                      <Legend />
                      <Bar dataKey="usageMB" name="Attributed usage"
                        fill="#67d8bb" isAnimationActive={false} />
                      <Bar dataKey="limitMB" name="Configured limit"
                        fill="#e6ba70" isAnimationActive={false} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </section>

              <section className="sa-panel">
                <h2>Host attribution coverage</h2>
                <p>Hosts with attributed evidence vs expected hosts · count</p>

                <div className="sa-chart">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={rows} layout="vertical"
                      margin={{top:8,right:10,bottom:8,left:8}}>
                      <CartesianGrid strokeDasharray="3 3"
                        stroke="var(--shell-border)" />
                      <XAxis type="number" allowDecimals={false} />
                      <YAxis type="category" dataKey="customer"
                        width={105} tick={{fontSize:11}} />
                      <Tooltip />
                      <Legend />
                      <Bar dataKey="measuredHosts" stackId="hosts"
                        name="Attributed hosts" fill="#67d8bb"
                        isAnimationActive={false} />
                      <Bar dataKey="missingHosts" stackId="hosts"
                        name="Not attributed" fill="#8698b0"
                        isAnimationActive={false} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </section>
            </div>
          )}

          {!!customers.length && (
            <section className="sa-panel">
              <h2>Customer licensing details</h2>
              <div style={{overflowX:'auto'}}>
                <table style={{width:'100%',textAlign:'left',borderSpacing:12}}>
                  <thead>
                    <tr>
                      <th>Customer</th>
                      <th>Measured</th>
                      <th>Limit</th>
                      <th>Status</th>
                      <th>Coverage</th>
                      <th>Last recorded</th>
                    </tr>
                  </thead>
                  <tbody>
                    {customers.map(c => (
                      <tr key={c.customerId}>
                        <td>
                          <Link to={`/customers/${c.customerId}`}>
                            {c.customer}
                          </Link>
                        </td>
                        <td>{formatMB(c.attributedMBToday)}</td>
                        <td>
                          {c.limitGbDay === null
                            ? 'Not configured'
                            : `${c.limitGbDay} GB/day`}
                        </td>
                        <td>
                          <span
                            className={`sa-event-level ${c.licenseAssurance.status.toLowerCase()}`}
                            title={c.licenseAssurance.reason}
                          >
                            {c.licenseAssurance.status}
                          </span>
                        </td>
                        <td>
                          {c.attributedHosts}/{c.expectedHosts}
                          {' · '}{c.attributionStatus}
                        </td>
                        <td title="When OpsX recorded the latest host licensing observation">
                          {formatObserved(c.latestObservedAt)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p><Link to="/tickets">View customer issues →</Link></p>
            </section>
          )}

          <p className="sa-note">
            Source: {data.measurement}. {data.note}
            {' '}Customer values are lower-bound measurements,
            not confirmed total consumption.
            Test limits are lab-only. The current API does not provide
            a measurement timestamp, so freshness is unverified.
            Missing values must not be interpreted as zero.
          </p>
        </>
      )}
    </div>
  );
}
