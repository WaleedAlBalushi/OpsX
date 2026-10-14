import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowLeft, Cpu, HardDrive, MemoryStick,
  Ticket, RefreshCw, Activity
} from 'lucide-react';
import {
  ResponsiveContainer, LineChart, Line,
  CartesianGrid, XAxis, YAxis, Tooltip
} from 'recharts';
import { getJson } from '../lib/api';
import './device-investigation.css';

interface Finding {
  id: string;
  checkType: string;
  status: string;
  reason: string;
  confidence: string;
  expected: unknown;
  actual: unknown;
  evaluatedAt: string;
}

interface Measurement {
  metricKey: string;
  value: number;
  unit: string | null;
  mount: string;
  observedAt: string;
  metadata: Record<string, unknown>;
}

interface Issue {
  id: string;
  state: string;
  severity: string;
  checkType: string;
  reason: string;
  openedAt: string;
  lastSeenAt: string;
}

interface Response {
  device: {
    id: string;
    name: string;
    componentType: string;
    pipelineStage: string | null;
    environment: string;
    service: string;
    simulation: boolean;
  };
  findings: Finding[];
  history: Measurement[];
  issues: Issue[];
  note: string;
}

const metricLabels: Record<string, string> = {
  cpu_active_pct: 'CPU Utilization',
  memory_used_pct: 'Memory Utilization',
  disk_used_pct: 'Disk Utilization',
  ec2_status_check_failed_max: 'EC2 Status Checks',
  unhealthy_target_count_max: 'Unhealthy LB Targets',
};

const fmt = (date: string) => new Date(date).toLocaleString();

function fresh(time: string) {
  const age = Date.now() - new Date(time).getTime();
  return Number.isFinite(age) && age >= -60000 && age <= 300000;
}

function Health({ value }: { value: string }) {
  return <span className={`di-health ${value.toLowerCase()}`}>{value}</span>;
}

export default function DeviceInvestigation({
  customerId,
  deviceId,
}: {
  customerId: string;
  deviceId: string;
}) {
  const [data, setData] = useState<Response | null>(null);
  const [tab, setTab] = useState<'overview'|'metrics'|'issues'|'evidence'>('overview');
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const timer = window.setInterval(() => setTick(n => n + 1), 30000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const controller = new AbortController();

    getJson<Response>(
      `/device-investigation/${customerId}/${deviceId}`,
      controller.signal
    ).then(result => {
      if (!controller.signal.aborted) {
        setData(result);
        setError('');
      }
    }).catch(() => {
      if (!controller.signal.aborted)
        setError('Unable to load device investigation.');
    });

    return () => controller.abort();
  }, [customerId, deviceId, tick]);

  const findings = data?.findings ?? [];
  const current = findings.filter(f => fresh(f.evaluatedAt));

  const overall = current.some(f => f.status === 'CRITICAL') ? 'CRITICAL'
    : current.some(f => f.status === 'WARNING') ? 'WARNING'
    : !current.length || current.some(f => f.status === 'UNKNOWN')
      ? 'UNKNOWN' : 'HEALTHY';

  const groups = new Map<string, Measurement[]>();

  for (const measurement of data?.history ?? []) {
    const key = `${measurement.metricKey}::${measurement.mount}`;
    groups.set(key, [...(groups.get(key) ?? []), measurement]);
  }

  const metrics = [...groups.entries()];
  const openIssues = data?.issues.filter(i => i.state === 'OPEN') ?? [];

  return <div className="di">
    <Link to={`/customers/${customerId}`} className="di-back">
      <ArrowLeft size={16}/> Customer workspace
    </Link>

    <header className="di-heading">
      <div>
        <span className="di-kicker">DEVICE INVESTIGATION</span>
        <h1>{data?.device.name ?? 'Loading device...'}</h1>
        <p>
          {data?.device.componentType ?? 'Component'}
          {' · '}{data?.device.environment ?? ''}
          {data?.device.simulation ? ' · SIMULATION' : ''}
        </p>
      </div>
      <div className="di-actions">
        {data && <Health value={overall}/>}
        <button onClick={() => setTick(n => n + 1)}>
          <RefreshCw size={16}/> Refresh
        </button>
      </div>
    </header>

    {error && <p role="alert">{error}</p>}

    {data && <>
      <div className="di-summary">
        <div>
          <Activity size={19}/>
          <span>Assurance checks</span>
          <strong>{findings.length}</strong>
        </div>
        <div>
          <Ticket size={19}/>
          <span>Open tickets</span>
          <strong>{openIssues.length}</strong>
        </div>
        <div>
          <Cpu size={19}/>
          <span>Recorded metric series</span>
          <strong>{metrics.length}</strong>
        </div>
      </div>

      <nav className="di-tabs" aria-label="Device investigation">
        {(['overview','metrics','issues','evidence'] as const).map(t =>
          <button key={t} className={tab === t ? 'active' : ''}
            onClick={() => setTab(t)}>
            {t.charAt(0).toUpperCase() + t.slice(1)}
          </button>
        )}
      </nav>

      {tab === 'overview' && <div className="di-grid">
        <section className="di-panel">
          <h2>Device information</h2>
          <div className="di-facts">
            <span>Component type</span><strong>{data.device.componentType}</strong>
            <span>Pipeline stage</span><strong>{data.device.pipelineStage ?? 'Unclassified'}</strong>
            <span>Environment</span><strong>{data.device.environment}</strong>
            <span>Service</span><strong>{data.device.service}</strong>
            <span>Evidence mode</span><strong>{data.device.simulation ? 'Simulated' : 'Not marked simulated'}</strong>
          </div>
        </section>

        <section className="di-panel">
          <h2>Latest assurance</h2>
          {findings.slice(0,6).map(f =>
            <div className="di-line" key={f.id}>
              <div>
                <strong>{f.checkType.replaceAll('_',' ')}</strong>
                <small>{fresh(f.evaluatedAt) ? fmt(f.evaluatedAt) : 'Historical / stale'}</small>
              </div>
              <Health value={fresh(f.evaluatedAt) ? f.status : 'UNKNOWN'}/>
            </div>
          )}
          {!findings.length && <p>No assurance measurements recorded.</p>}
        </section>
      </div>}

      {tab === 'metrics' && <section className="di-panel">
        <h2>Resource telemetry history</h2>
        <p className="di-note">
          Last 24 hours of recorded numeric observations.
          BOTSv3 resource replay is simulated, not live production monitoring.
        </p>

        {metrics.length === 0 &&
          <p className="di-empty">No recent numeric metric history is available for this device.</p>}

        <div className="di-charts">
          {metrics.map(([key, points]) => {
            const first = points[0];
            const title = metricLabels[first.metricKey] ?? first.metricKey;
            const label = first.mount ? `${title} · ${first.mount}` : title;
            const simulated = points.some(p =>
              p.metadata?.simulation === true ||
              String(p.metadata?.source ?? '').includes('replay')
            );
            const values = points.map(p => ({
              time: p.observedAt,
              value: p.value
            }));

            return <article className="di-chart" key={key}>
              <div className="di-chart-heading">
                <div>
                  <strong>{label}</strong>
                  <small>{simulated ? 'Simulated replay' : 'Recorded observations'}</small>
                </div>
                {first.metricKey === 'memory_used_pct'
                  ? <MemoryStick size={18}/>
                  : first.metricKey === 'disk_used_pct'
                    ? <HardDrive size={18}/>
                    : <Cpu size={18}/>}
              </div>
              <div className="di-chart-area">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={values}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#34465a"/>
                    <XAxis dataKey="time"
                      tickFormatter={value => new Date(String(value)).toLocaleTimeString()}
                      tick={{fontSize:10}} minTickGap={35}/>
                    <YAxis domain={['auto','auto']} tick={{fontSize:10}} width={42}/>
                    <Tooltip labelFormatter={value => fmt(String(value))}/>
                    <Line dataKey="value" type="monotone"
                      stroke="#67d6bc" strokeWidth={2}
                      dot={values.length < 12}
                      isAnimationActive={false}/>
                  </LineChart>
                </ResponsiveContainer>
              </div>
              <small>{points.length} recorded samples · {first.unit ?? 'value'}</small>
            </article>;
          })}
        </div>
      </section>}

      {tab === 'issues' && <section className="di-panel">
        <h2>Device-related tickets</h2>
        {data.issues.map(issue =>
          <div className="di-issue" key={issue.id}>
            <div className="di-issue-heading">
              <strong>CUST-{issue.id.padStart(4,'0')}</strong>
              <Health value={issue.severity}/>
              <span>{issue.state}</span>
            </div>
            <h3>{issue.checkType.replaceAll('_',' ')}</h3>
            <p>{issue.reason}</p>
            <small>Last updated: {fmt(issue.lastSeenAt)}</small>
          </div>
        )}
        {!data.issues.length && <p className="di-empty">No tickets linked to this device.</p>}
        <Link className="di-link" to="/tickets">Open ticket center →</Link>
      </section>}

      {tab === 'evidence' && <section className="di-panel">
        <h2>Expected vs Actual — Technical Evidence</h2>
        {findings.map(f =>
          <details className="di-evidence" key={f.id}>
            <summary>
              {f.checkType.replaceAll('_',' ')}
              <Health value={fresh(f.evaluatedAt) ? f.status : 'UNKNOWN'}/>
            </summary>
            <p>{f.reason}</p>
            <small>Confidence: {f.confidence} · Evaluated: {fmt(f.evaluatedAt)}</small>
            <h3>Expected</h3>
            <pre>{JSON.stringify(f.expected, null, 2) ?? 'Not recorded'}</pre>
            <h3>Actual</h3>
            <pre>{JSON.stringify(f.actual, null, 2) ?? 'Not recorded'}</pre>
          </details>
        )}
        {!findings.length && <p>No technical assurance evidence recorded.</p>}
      </section>}

      <p className="di-note">{data.note}</p>
    </>}
  </div>;
}
