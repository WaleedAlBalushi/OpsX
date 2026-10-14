import CustomerTicketsView from './CustomerTicketsView';
import InternalIssueNotes from './InternalIssueNotes';
import { useEffect, useState } from 'react';
import { getJson } from '../lib/api';
import ThemeToggle from './ThemeToggle';
import './InternalTicketsView.css';

interface Issue {
  id: string;
  assetId: string;
  assetName: string;
  checkType: string;
  state: 'OPEN' | 'RESOLVED';
  severity: 'WARNING' | 'CRITICAL';
  reason: string;
  episode: number;
  acknowledgedBy: string | null;
  acknowledgedAt: string | null;
  assignedTo: string | null;
  openedAt: string;
  lastSeenAt: string;
  resolvedAt: string | null;
}

interface IssuesResponse {
  summary: {
    open: number;
    critical: number;
    warning: number;
    resolved: number;
  };
  issues: Issue[];
}

interface HistoryEvent {
  id: string;
  episode: number;
  eventType: string;
  previousState: string | null;
  newState: string | null;
  previousSeverity: string | null;
  newSeverity: string | null;
  reason: string;
  createdAt: string;
}

type Filter = 'OPEN' | 'RESOLVED' | 'ALL';

function date(value: string | null) {
  return value ? new Date(value).toLocaleString() : '—';
}

export default function InternalTicketsView({
  onBack,
}: {
  onBack: () => void;
}) {
  const [ticketScope, setTicketScope] =
    useState<'internal' | 'customer'>('internal');
  const [data, setData] = useState<IssuesResponse | null>(null);
  const [filter, setFilter] = useState<Filter>('OPEN');
  const [selected, setSelected] = useState<string | null>(null);
  const [history, setHistory] = useState<HistoryEvent[]>([]);
  const [operator, setOperator] = useState('');
  const [assignee, setAssignee] = useState('');
  const [actionBusy, setActionBusy] = useState(false);
  const [actionMessage, setActionMessage] = useState('');

  const [error, setError] = useState('');
  const [historyError, setHistoryError] = useState('');
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    const timer = window.setInterval(
      () => setRefresh(n => n + 1),
      30000,
    );
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const controller = new AbortController();

    async function load() {
      try {
        const result = await getJson<IssuesResponse>(
          '/internal-infrastructure/issues',
          controller.signal,
        );
        if (!controller.signal.aborted) {
          setData(result);
          setError('');
        }
      } catch {
        if (!controller.signal.aborted) {
          setError('Unable to refresh SOC tickets.');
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
          `/internal-infrastructure/issues/${selected}/history`,
          controller.signal,
        );
        if (!controller.signal.aborted) {
          setHistory(result);
          setHistoryError('');
        }
      } catch {
        if (!controller.signal.aborted) {
          setHistoryError('Unable to load issue history.');
        }
      }
    }

    void loadHistory();
    return () => controller.abort();
  }, [selected, refresh]);


  async function ticketAction(
    id: string,
    action: 'acknowledge' | 'assign',
    name: string,
  ) {
    if (!name.trim()) {
      setActionMessage('Enter an operator name first.');
      return;
    }

    setActionBusy(true);
    setActionMessage('');

    try {
      const response = await fetch(
        `/api/internal-infrastructure/issues/${id}/${action}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(
            action === 'acknowledge'
              ? { operator: name.trim() }
              : { assignee: name.trim() }
          ),
        }
      );

      if (!response.ok) {
        const body = await response.json().catch(() => null);
        const message = body?.message;
        throw new Error(
          Array.isArray(message)
            ? message.join(', ')
            : typeof message === 'string'
              ? message
              : `Request failed: ${response.status}`
        );
      }

      setActionMessage(
        action === 'acknowledge'
          ? 'Ticket acknowledged successfully.'
          : 'Ticket assigned successfully.'
      );

      setRefresh(n => n + 1);

    } catch (error) {
      setActionMessage(
        error instanceof Error ? error.message : 'Action failed.'
      );
    } finally {
      setActionBusy(false);
    }
  }

  if (ticketScope === 'customer') {
    return (
      <CustomerTicketsView
        onBack={() => setTicketScope('internal')}
      />
    );
  }

  const issues = (data?.issues ?? []).filter(issue =>
    filter === 'ALL' || issue.state === filter
  );

  return (
    <div className="app">
      <header className="topbar">
        <span className="brand">Ops<span>X</span></span>
        <span className="product-name">SOC Tickets</span>
        <div className="topbar-actions">
          <button
            type="button"
            onClick={() => setTicketScope('customer')}
          >
            Customer Tickets
          </button>
          <button onClick={onBack}>Infrastructure</button>
          <ThemeToggle />
        </div>
      </header>

      <main className="soc-tickets">
        <div className="soc-tickets-heading">
          <div>
            <p className="eyebrow">SOC ENGINEERING / ISSUE MANAGEMENT</p>
            <h1>Operational Tickets</h1>
            <p className="muted">
              Automatically generated from internal infrastructure assurance.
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
          <h2>Issue Queue</h2>
          <div className="soc-ticket-filters">
            {(['OPEN', 'RESOLVED', 'ALL'] as const).map(item => (
              <button
                key={item}
                type="button"
                className={filter === item ? 'selected' : ''}
                onClick={() => setFilter(item)}
              >
                {item === 'ALL' ? 'All' : item === 'OPEN' ? 'Open' : 'Resolved'}
              </button>
            ))}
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
                onClick={() =>
                  setSelected(current =>
                    current === issue.id ? null : issue.id
                  )
                }
              >
                <div className="soc-ticket-title">
                  <div>
                    <span className="soc-ticket-id">
                      SOC-{issue.id.padStart(4, '0')}
                    </span>
                    <h3>{issue.assetName}</h3>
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
                  <span>Opened: {date(issue.openedAt)}</span>
                  <span>Last seen: {date(issue.lastSeenAt)}</span>
                  <span>Episode: {issue.episode}</span>
                  {issue.resolvedAt && (
                    <span>Resolved: {date(issue.resolvedAt)}</span>
                  )}
                </div>

                <span className="soc-ticket-action">
                  {selected === issue.id ? 'Hide history ↑' : 'View history →'}
                </span>
              </button>

              {selected === issue.id && (
                <div className="soc-ticket-ownership">
                  <div className="soc-ticket-ownership-summary">
                    <span>
                      Acknowledged by:
                      <strong> {issue.acknowledgedBy ?? 'Nobody'}</strong>
                    </span>
                    <span>
                      Assigned to:
                      <strong> {issue.assignedTo ?? 'Unassigned'}</strong>
                    </span>
                  </div>

                  {issue.state === 'OPEN' && (
                    <div className="soc-ticket-action-grid">
                      {!issue.acknowledgedAt && (
                        <div className="soc-ticket-action-form">
                          <label htmlFor={`operator-${issue.id}`}>
                            Acknowledge Ticket
                          </label>
                          <input
                            id={`operator-${issue.id}`}
                            value={operator}
                            onChange={e => setOperator(e.target.value)}
                            placeholder="Operator name"
                          />
                          <button
                            type="button"
                            disabled={actionBusy || !operator.trim()}
                            onClick={() =>
                              void ticketAction(
                                issue.id, 'acknowledge', operator
                              )
                            }
                          >
                            Acknowledge
                          </button>
                        </div>
                      )}

                      <div className="soc-ticket-action-form">
                        <label htmlFor={`assignee-${issue.id}`}>
                          Assign Ticket
                        </label>
                        <input
                          id={`assignee-${issue.id}`}
                          value={assignee}
                          onChange={e => setAssignee(e.target.value)}
                          placeholder="Engineer name"
                        />
                        <button
                          type="button"
                          disabled={actionBusy || !assignee.trim()}
                          onClick={() =>
                            void ticketAction(
                              issue.id, 'assign', assignee
                            )
                          }
                        >
                          Assign
                        </button>
                      </div>
                    </div>
                  )}

                  {actionMessage && (
                    <p role="status">{actionMessage}</p>
                  )}
                </div>
              )}

              {selected === issue.id && (
                <InternalIssueNotes
                  issueId={issue.id}
                  onChanged={() => setRefresh(n => n + 1)}
                />
              )}

              {selected === issue.id && (
                <div className="soc-ticket-history">
                  <h4>Issue History</h4>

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
                      <small>
                        {event.previousState ?? 'NEW'}
                        {' → '}
                        {event.newState ?? 'UNKNOWN'}
                      </small>
                    </div>
                  ))}

                  {!historyError && history.length === 0 && (
                    <p className="muted">Loading history...</p>
                  )}
                </div>
              )}
            </article>
          ))}
        </div>

        {data && issues.length === 0 && (
          <p className="soc-ticket-empty">
            No tickets match the selected filter.
          </p>
        )}

        {!data && !error && (
          <p className="muted">Loading tickets...</p>
        )}

        <p className="soc-ticket-note">
          Tickets are generated and resolved automatically.
          This view currently covers internal SOC infrastructure only.
        </p>
      </main>
    </div>
  );
}
