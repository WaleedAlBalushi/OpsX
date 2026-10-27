import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowUpRight, Activity, Building2, RefreshCw,
  AlertTriangle, Ticket, Server, ChevronRight
} from 'lucide-react';
import { getJson } from '../lib/api';
import type { Finding, Overview } from '../lib/api';
import './operations-v2.css';

type Issue = {
  id: string;
  customer: string;
  severity: string;
  reason: string;
  state: string;
};

type Data = {
  overview: Overview;
  findings: Finding[];
  issues: Issue[];
};

const fresh = (value: string) => {
  const age = Date.now() - new Date(value).getTime();
  return Number.isFinite(age) && age >= -60000 && age <= 300000;
};

const priority = (status: string) =>
  status === 'CRITICAL' ? 0 : status === 'WARNING' ? 1 : 2;

function findingLink(f: Finding) {
  if (f.customerId && f.environmentId && f.serviceId)
    return `/customers/${f.customerId}/services/${f.environmentId}/${f.serviceId}`;
  return f.customerId ? `/customers/${f.customerId}` : '/tickets';
}

export default function OperationsOverview() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const timer = window.setInterval(() => setTick(v => v + 1), 30000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const controller = new AbortController();

    Promise.all([
      getJson<Overview>('/overview', controller.signal),
      getJson<Finding[]>('/assurance', controller.signal),
      getJson<{ issues: Issue[] }>('/customer-issues', controller.signal),
    ]).then(([overview, findings, issues]) => {
      if (controller.signal.aborted) return;
      setData({ overview, findings, issues: issues.issues });
      setError('');
    }).catch(() => {
      if (!controller.signal.aborted)
        setError('Unable to refresh the operational overview.');
    });

    return () => controller.abort();
  }, [tick]);

  const findings = data?.findings ?? [];
  const critical = findings.filter(f => fresh(f.evaluatedAt) && f.status === 'CRITICAL');
  const warning = findings.filter(f => fresh(f.evaluatedAt) && f.status === 'WARNING');
  const unverified = findings.filter(f =>
    !fresh(f.evaluatedAt) || f.status === 'UNKNOWN'
  );

  const priorityFindings = [...critical, ...warning]
    .sort((a, b) => priority(a.status) - priority(b.status))
    .slice(0, 6);

  const openTickets = (data?.issues ?? [])
    .filter(issue => issue.state === 'OPEN')
    .sort((a, b) => priority(a.severity) - priority(b.severity));

  const stages = ['SOURCE', 'COLLECTOR', 'TRANSPORT', 'SIEM', 'PROCESSING'];

  return (
    <div className="op2">
      <header className="op2-heading">
        <div>
          <span className="op2-kicker">SOC ENGINEERING / LIVE ASSURANCE</span>
          <h1>Operations Command Center</h1>
          <p>Operational priorities across monitored customer environments.</p>
        </div>
        <button onClick={() => setTick(v => v + 1)}>
          <RefreshCw size={16} /> Refresh
        </button>
      </header>

      {error && <p className="op2-error" role="alert">{error}</p>}
      {!data && !error && <p className="op2-panel">Loading operational data…</p>}

      {data && <>
        <div className="op2-metrics">
          <Link to="/tickets" className="op2-metric">
            <span><Ticket size={17}/> Open customer tickets</span>
            <strong>{openTickets.length}</strong>
            <small>Investigate issue queue <ArrowUpRight size={13}/></small>
          </Link>
          <Link to="/customers" className="op2-metric">
            <span><AlertTriangle size={17}/> Critical checks</span>
            <strong>{critical.length}</strong>
            <small>Fresh assurance findings</small>
          </Link>
          <Link to="/customers" className="op2-metric">
            <span><Activity size={17}/> Warnings</span>
            <strong>{warning.length}</strong>
            <small>Require operational review</small>
          </Link>
          <Link to="/customers" className="op2-metric">
            <span><Server size={17}/> Unverified</span>
            <strong>{unverified.length}</strong>
            <small>Unknown or stale evidence</small>
          </Link>
        </div>

        <div className="op2-main-grid">
          <section className="op2-panel">
            <div className="op2-panel-head">
              <div>
                <h2>Priority investigations</h2>
                <p>Fresh critical and warning findings</p>
              </div>
              <Link to="/tickets">Issue queue <ArrowUpRight size={14}/></Link>
            </div>

            {priorityFindings.length === 0 &&
              <p className="op2-empty">No fresh critical or warning findings. Unverified checks are not considered healthy.</p>}

            {priorityFindings.map(f => (
              <Link className="op2-row" key={f.id} to={findingLink(f)}>
                <span className={`op2-dot ${f.status.toLowerCase()}`}/>
                <div className="op2-row-main">
                  <strong>{f.component ?? f.service ?? f.checkType.replaceAll('_', ' ')}</strong>
                  <small>{f.customer ?? 'Unscoped'} / {f.service ?? 'Service'}</small>
                  <span>{f.reason}</span>
                </div>
                <span className={`op2-state ${f.status.toLowerCase()}`}>{f.status}</span>
                <ChevronRight size={16}/>
              </Link>
            ))}
          </section>

          <section className="op2-panel">
            <div className="op2-panel-head">
              <div>
                <h2>Customer footprint</h2>
                <p>Configured platform inventory</p>
              </div>
              <Building2 size={18}/>
            </div>
            <div className="op2-footprint">
              <div><strong>{data.overview.customers}</strong><span>Customers</span></div>
              <div><strong>{data.overview.environments}</strong><span>Environments</span></div>
              <div><strong>{data.overview.components}</strong><span>Components</span></div>
              <div><strong>{data.overview.integrations}</strong><span>Integrations</span></div>
            </div>
            <Link className="op2-panel-action" to="/customers">
              Explore customer environments <ArrowUpRight size={15}/>
            </Link>
          </section>
        </div>

        <section className="op2-panel">
          <div className="op2-panel-head">
            <div>
              <h2>Log delivery assurance</h2>
              <p>Latest monitored findings across all customer pipeline stages</p>
            </div>
            <Link to="/customers">Explore services <ArrowUpRight size={14}/></Link>
          </div>
          <div className="op2-pipeline">
            {stages.map((stage, index) => {
              const items = findings.filter(f => f.pipelineStage === stage);
              const active = items.filter(f => fresh(f.evaluatedAt));
              const faults = active.filter(f =>
                f.status === 'CRITICAL' || f.status === 'WARNING'
              );
              return (
                <div className="op2-pipeline-step" key={stage}>
                  <span className="op2-pipeline-number">0{index + 1}</span>
                  <strong>{stage === 'TRANSPORT' ? 'VPN / Transport' : stage}</strong>
                  <small>{!active.length ? 'Not verified' : `${faults.length} active warnings / critical`}</small>
                </div>
              );
            })}
          </div>
          <p className="op2-footnote">Aggregated assurance indicators, not independent proof of connectivity or production availability.</p>
        </section>
      </>}
    </div>
  );
}
