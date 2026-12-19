import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowLeft, ArrowUpRight, RefreshCw,
  Search, Ticket, AlertTriangle, Clock3,
} from 'lucide-react';
import { getJson } from '../lib/api';
import CustomerTicketActions from './CustomerTicketActions';
import './ticket-center.css';

type Issue = {
  id: string;
  customerId: string;
  environmentId: string;
  serviceId: string;
  componentId: string | null;
  customer: string;
  environment: string;
  service: string;
  component: string | null;
  checkType: string;
  state: string;
  severity: string;
  confidence: string;
  reason: string;
  acknowledgedBy: string | null;
  assignedTo: string | null;
  episode: number;
  openedAt: string;
  lastSeenAt: string;
  resolvedAt: string | null;
};

type HistoryEvent = {
  id: string;
  eventType: string;
  episode: number;
  previousState: string | null;
  newState: string | null;
  previousSeverity: string | null;
  newSeverity: string | null;
  reason: string;
  createdAt: string;
};

type Response = {
  summary: {
    open: number;
    critical: number;
    warning: number;
    resolved: number;
  };
  issues: Issue[];
};

function date(value: string | null) {
  return value ? new Date(value).toLocaleString() : '—';
}

function Pill({ value }: { value: string }) {
  return (
    <span className={`tc-pill ${value.toLowerCase()}`}>
      {value}
    </span>
  );
}

export default function TicketCenter() {
  const { id } = useParams();
  const [data, setData] = useState<Response | null>(null);
  const [history, setHistory] = useState<HistoryEvent[]>([]);
  const [filter, setFilter] = useState('OPEN');
  const [customer, setCustomer] = useState('ALL');
  const [severity, setSeverity] = useState('ALL');
  const [search, setSearch] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [error, setError] = useState('');
  const [historyError, setHistoryError] = useState('');

  useEffect(() => {
    const timer = window.setInterval(
      () => setRefresh(n => n + 1), 30000
    );
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const controller = new AbortController();

    getJson<Response>('/customer-issues', controller.signal)
      .then(result => {
        if (!controller.signal.aborted) {
          setData(result);
          setError('');
        }
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setError('Unable to refresh customer tickets.');
      });

    return () => controller.abort();
  }, [refresh]);

  useEffect(() => {
    if (!id) {
      setHistory([]);
      return;
    }

    const controller = new AbortController();

    getJson<HistoryEvent[]>(
      `/customer-issues/${id}/history`,
      controller.signal
    ).then(result => {
      if (!controller.signal.aborted) {
        setHistory(result);
        setHistoryError('');
      }
    }).catch(() => {
      if (!controller.signal.aborted)
        setHistoryError('Unable to load ticket history.');
    });

    return () => controller.abort();
  }, [id, refresh]);

  const issues = data?.issues ?? [];
  const selected = issues.find(i => i.id === id);
  const customerOptions = [...new Set(issues.map(i => i.customer))].sort();

  const visible = issues.filter(issue => {
    const query = search.toLowerCase();

    return (
      (filter === 'ALL' || issue.state === filter) &&
      (severity === 'ALL' || issue.severity === severity) &&
      (customer === 'ALL' || issue.customer === customer) &&
      (
        issue.id.includes(query) ||
        issue.customer.toLowerCase().includes(query) ||
        issue.reason.toLowerCase().includes(query) ||
        (issue.component ?? '').toLowerCase().includes(query)
      )
    );
  });

  return (
    <div className="tc">
      {id && (
        <Link className="tc-back" to="/tickets">
          <ArrowLeft size={16}/> All tickets
        </Link>
      )}

      <header className="tc-heading">
        <div>
          <span className="tc-kicker">SOC ENGINEERING / INVESTIGATIONS</span>
          <h1>{id ? `CUST-${id.padStart(4, '0')}` : 'Customer Ticket Center'}</h1>
          <p>
            {id
              ? 'Operational incident investigation and audit history.'
              : 'Customer assurance issues, ownership and investigation.'}
          </p>
        </div>
        <button onClick={() => setRefresh(n => n + 1)}>
          <RefreshCw size={16}/> Refresh
        </button>
      </header>

      {error && <p role="alert">{error}</p>}

      {!id && (
        <>
          <div className="tc-stats">
            {([
              ['Open', data?.summary.open],
              ['Critical', data?.summary.critical],
              ['Warning', data?.summary.warning],
              ['Resolved', data?.summary.resolved],
            ] as const).map(([label, count]) => (
              <div key={label}>
                <span>{label}</span>
                <strong>{count ?? '—'}</strong>
              </div>
            ))}
          </div>

          <section className="tc-panel">
            <div className="tc-filters">
              <label className="tc-search">
                <Search size={17}/>
                <input
                  placeholder="Search tickets, customers or devices"
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                />
              </label>

              <select aria-label="State" value={filter}
                onChange={e => setFilter(e.target.value)}>
                <option value="OPEN">Open</option>
                <option value="RESOLVED">Resolved</option>
                <option value="ALL">All states</option>
              </select>

              <select aria-label="Severity" value={severity}
                onChange={e => setSeverity(e.target.value)}>
                <option value="ALL">All severities</option>
                <option value="CRITICAL">Critical</option>
                <option value="WARNING">Warning</option>
              </select>

              <select aria-label="Customer" value={customer}
                onChange={e => setCustomer(e.target.value)}>
                <option value="ALL">All customers</option>
                {customerOptions.map(name => (
                  <option key={name} value={name}>{name}</option>
                ))}
              </select>
            </div>

            {visible.map(issue => (
              <Link className="tc-ticket" key={issue.id}
                to={`/tickets/${issue.id}`}>
                <Ticket size={20}/>
                <div className="tc-ticket-main">
                  <strong>
                    CUST-{issue.id.padStart(4, '0')} · {issue.customer}
                  </strong>
                  <small>
                    {issue.component ?? issue.service} ·
                    {' '}{issue.checkType.replaceAll('_', ' ')}
                  </small>
                  <p>{issue.reason}</p>
                </div>
                <Pill value={issue.severity}/>
                <Pill value={issue.state}/>
                <ArrowUpRight size={17}/>
              </Link>
            ))}

            {!data && !error && <p>Loading tickets...</p>}
            {data && visible.length === 0 &&
              <p className="tc-empty">No tickets match your filters.</p>}
          </section>
        </>
      )}

      {id && selected && (
        <>
          <div className="tc-incident-head">
            <div>
              <h2>{selected.customer}</h2>
              <p>{selected.checkType.replaceAll('_', ' ')}</p>
            </div>
            <Pill value={selected.severity}/>
            <Pill value={selected.state}/>
          </div>

          <div className="tc-detail-grid">
            <div className="tc-main-column">
              <section className="tc-panel">
                <h2><AlertTriangle size={18}/> Incident summary</h2>
                <p>{selected.reason}</p>
                <div className="tc-facts">
                  <span>Environment</span><strong>{selected.environment}</strong>
                  <span>Service</span><strong>{selected.service}</strong>
                  <span>Component</span><strong>{selected.component ?? 'Service level'}</strong>
                  <span>Confidence</span><strong>{selected.confidence}</strong>
                  <span>Episode</span><strong>{selected.episode}</strong>
                  <span>Opened</span><strong>{date(selected.openedAt)}</strong>
                  <span>Last seen</span><strong>{date(selected.lastSeenAt)}</strong>
                </div>

                {selected.environmentId && selected.serviceId &&
                  <Link className="tc-context-link" to={
                    `/customers/${selected.customerId}/services/${selected.environmentId}/${selected.serviceId}`
                  }>
                    Open affected service <ArrowUpRight size={15}/>
                  </Link>}

                {selected.componentId &&
                  <Link className="tc-context-link" to={
                    `/customers/${selected.customerId}/devices/${selected.componentId}`
                  }>
                    Open affected device <ArrowUpRight size={15}/>
                  </Link>}
              </section>

              <section className="tc-panel">
                <h2><Clock3 size={18}/> Incident timeline</h2>

                {historyError && <p role="alert">{historyError}</p>}

                {history.map(event => (
                  <div className="tc-event" key={event.id}>
                    <div className="tc-event-head">
                      <strong>{event.eventType}</strong>
                      <small>{date(event.createdAt)}</small>
                    </div>
                    <span>Episode {event.episode}</span>
                    <p>{event.reason}</p>
                  </div>
                ))}

                {!history.length && !historyError &&
                  <p className="tc-empty">No history recorded.</p>}
              </section>
            </div>

            <aside className="tc-panel tc-actions">
              <h2>Engineer actions & notes</h2>
              <CustomerTicketActions
                id={selected.id}
                state={selected.state}
                acknowledgedBy={selected.acknowledgedBy}
                assignedTo={selected.assignedTo}
                onChanged={() => setRefresh(n => n + 1)}
              />
            </aside>
          </div>
        </>
      )}

      {id && data && !selected &&
        <p className="tc-panel">Ticket not found in the current issue list.</p>}
    </div>
  );
}
