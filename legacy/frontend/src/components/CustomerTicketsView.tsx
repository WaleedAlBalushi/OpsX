import CustomerTicketActions from './CustomerTicketActions';
import { useEffect, useState } from 'react';
import { getJson } from '../lib/api';
import ThemeToggle from './ThemeToggle';
import './InternalTicketsView.css';

interface Issue {
  id: string;
  customerId: string;
  customer: string;
  environment: string;
  service: string;
  component: string | null;
  checkType: string;
  state: 'OPEN' | 'RESOLVED';
  severity: 'WARNING' | 'CRITICAL';
  confidence: string;
  reason: string;
  acknowledgedBy: string | null;
  acknowledgedAt: string | null;
  assignedTo: string | null;
  episode: number;
  openedAt: string;
  lastSeenAt: string;
  resolvedAt: string | null;
}

interface HistoryEvent {
  id: string;
  episode: number;
  eventType: string;
  previousState: string | null;
  newState: string | null;
  reason: string;
  createdAt: string;
}

interface Response {
  summary: {
    open: number;
    critical: number;
    warning: number;
    resolved: number;
  };
  issues: Issue[];
}

type Filter = 'OPEN' | 'RESOLVED' | 'ALL';

function date(value: string | null) {
  return value ? new Date(value).toLocaleString() : '—';
}

export default function CustomerTicketsView({
  onBack,
}: {
  onBack: () => void;
}) {
  const [data, setData] = useState<Response | null>(null);
  const [filter, setFilter] = useState<Filter>('OPEN');
  const [customer, setCustomer] = useState('ALL');
  const [selected, setSelected] = useState<string | null>(null);
  const [history, setHistory] = useState<HistoryEvent[]>([]);
  const [error, setError] = useState('');
  const [historyError, setHistoryError] = useState('');
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    const timer = window.setInterval(
      () => setRefresh(n => n + 1),
      30000
    );

    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const controller = new AbortController();

    async function load() {
      try {
        const result = await getJson<Response>(
          '/customer-issues',
          controller.signal
        );

        if (!controller.signal.aborted) {
          setData(result);
          setError('');
        }
      } catch {
        if (!controller.signal.aborted) {
          setError('Unable to load customer tickets.');
        }
      }
    }

    void load();

    return () => controller.abort();
  }, [refresh]);

  useEffect(() => {
    if (!selected) {
      setHistory([]);
      setHistoryError('');
      return;
    }

    const controller = new AbortController();

    async function loadHistory() {
      try {
        const result = await getJson<HistoryEvent[]>(
          `/customer-issues/${selected}/history`,
          controller.signal
        );

        if (!controller.signal.aborted) {
          setHistory(result);
          setHistoryError('');
        }
      } catch {
        if (!controller.signal.aborted) {
          setHistoryError('Unable to load ticket history.');
        }
      }
    }

    void loadHistory();

    return () => controller.abort();
  }, [selected, refresh]);

  const customerOptions = [
    ...new Set((data?.issues ?? []).map(i => i.customer)),
  ].sort();

  const issues = (data?.issues ?? []).filter(issue =>
    (filter === 'ALL' || issue.state === filter) &&
    (customer === 'ALL' || issue.customer === customer)
  );

  return (
    <div className="app">
      <header className="topbar">
        <span className="brand">Ops<span>X</span></span>
        <span className="product-name">Customer SOC Tickets</span>

        <div className="topbar-actions">
          <button onClick={onBack}>Internal Tickets</button>
          <ThemeToggle />
        </div>
      </header>

      <main className="soc-tickets">
        <div className="soc-tickets-heading">
          <div>
            <p className="eyebrow">
              SOC ENGINEERING / CUSTOMER ASSURANCE
            </p>

            <h1>Customer Operational Tickets</h1>

            <p className="muted">
              Persistent issues generated from customer assurance findings.
            </p>
          </div>

          <button onClick={() => setRefresh(n => n + 1)}>
            Refresh
          </button>
        </div>

        <div className="soc-ticket-stats">
          {([
            ['Open', data?.summary.open],
            ['Critical', data?.summary.critical],
            ['Warning', data?.summary.warning],
            ['Resolved', data?.summary.resolved],
          ] as const).map(([label, count]) => (
            <article key={label}>
              <span>{label}</span>
              <strong>{count ?? '—'}</strong>
            </article>
          ))}
        </div>

        <div className="soc-tickets-toolbar">
          <h2>Customer Issue Queue</h2>

          <div className="soc-ticket-filters">
            {(['OPEN', 'RESOLVED', 'ALL'] as const).map(item => (
              <button
                key={item}
                className={filter === item ? 'selected' : ''}
                onClick={() => setFilter(item)}
              >
                {item}
              </button>
            ))}

            <select
              aria-label="Filter customer"
              value={customer}
              onChange={e => setCustomer(e.target.value)}
            >
              <option value="ALL">All customers</option>
              {customerOptions.map(name => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {error && <p role="alert">{error}</p>}

        <div className="soc-ticket-list">
          {issues.map(issue => (
            <article className="soc-ticket" key={issue.id}>
              <button
                type="button"
                className="soc-ticket-button"
                aria-expanded={selected === issue.id}
                onClick={() => setSelected(current =>
                  current === issue.id ? null : issue.id
                )}
              >
                <div className="soc-ticket-title">
                  <div>
                    <span className="soc-ticket-id">
                      CUST-{issue.id.padStart(4, '0')}
                    </span>

                    <h3>{issue.customer}</h3>

                    <span className="soc-ticket-check">
                      {issue.checkType.replaceAll('_', ' ')}
                    </span>
                  </div>

                  <div className="soc-ticket-badges">
                    <span className={`soc-ticket-pill ${issue.severity.toLowerCase()}`}>
                      {issue.severity}
                    </span>

                    <span className={`soc-ticket-pill ${issue.state.toLowerCase()}`}>
                      {issue.state}
                    </span>
                  </div>
                </div>

                <p>{issue.reason}</p>

                <div className="soc-ticket-meta">
                  <span>{issue.environment}</span>
                  <span>{issue.service}</span>
                  <span>{issue.component ?? 'Service level'}</span>
                  <span>Confidence: {issue.confidence}</span>
                  <span>Opened: {date(issue.openedAt)}</span>
                  <span>Episode: {issue.episode}</span>
                </div>

                <span className="soc-ticket-action">
                  {selected === issue.id
                    ? 'Hide history ↑'
                    : 'View history →'}
                </span>
              </button>

              {selected === issue.id && (
                <CustomerTicketActions
                  id={issue.id}
                  state={issue.state}
                  acknowledgedBy={issue.acknowledgedBy}
                  assignedTo={issue.assignedTo}
                  onChanged={() => setRefresh(n => n + 1)}
                />
              )}

              {selected === issue.id && (
                <div className="soc-ticket-history">
                  <h4>Ticket History</h4>

                  {historyError && (
                    <p role="alert">{historyError}</p>
                  )}

                  {history.map(event => (
                    <div className="soc-ticket-event" key={event.id}>
                      <div>
                        <strong>{event.eventType}</strong>
                        <span>Episode {event.episode}</span>
                        <time>{date(event.createdAt)}</time>
                      </div>

                      <p>{event.reason}</p>
                    </div>
                  ))}

                  {!historyError && history.length === 0 && (
                    <p className="muted">No history available.</p>
                  )}
                </div>
              )}
            </article>
          ))}
        </div>

        {data && issues.length === 0 && (
          <p className="soc-ticket-empty">
            No tickets match the selected filters.
          </p>
        )}

        {!data && !error && (
          <p className="muted">Loading customer tickets...</p>
        )}

        <p className="soc-ticket-note">
          Tickets track observed assurance transitions.
          UNKNOWN evidence does not automatically resolve an issue.
          This customer-ticket view is read-only for now.
        </p>
      </main>
    </div>
  );
}
