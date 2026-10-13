import { useEffect, useState } from 'react';
import { getJson } from '../lib/api';

interface Stage {
  stage: string;
  status: string;
  freshness: string;
  reason: string;
  evaluatedAt: string;
  evidence: {
    queueDepth?: number;
    oldestPendingSeconds?: number;
    paused?: boolean;
    deliveredTotal?: number;
    workerRunning?: boolean;
  } | null;
}

interface Ticket {
  id: string;
  state: string;
  severity: string;
  reason: string;
  stage: string | null;
}

interface Event {
  ticketId: string;
  eventType: string;
  newState: string | null;
  newSeverity: string | null;
  reason: string;
  createdAt: string;
}

interface Incident {
  customer: string;
  stages: Stage[];
  tickets: Ticket[];
  history: Event[];
}

export default function ServiceIncidentTimeline({
  environmentId,
  serviceId,
}: {
  environmentId: string;
  serviceId: string;
}) {
  const [data, setData] = useState<Incident | null>(null);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    const timer = window.setInterval(
      () => setRefresh(value => value + 1),
      30000,
    );
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const controller = new AbortController();

    getJson<Incident>(
      `/service-incidents/${environmentId}/${serviceId}`,
      controller.signal,
    ).then(result => {
      if (!controller.signal.aborted) {
        setData(result);
        setError('');
      }
    }).catch(() => {
      if (!controller.signal.aborted) {
        setError('Unable to load pipeline incident history.');
      }
    });

    return () => controller.abort();
  }, [environmentId, serviceId, refresh]);

  return (
    <section
      className="section"
      style={{
        marginTop: 20,
        padding: 16,
        border: '1px solid #52617855',
        borderRadius: 12,
      }}
    >
      <h3>BOTSv3 Pipeline — Live Evidence &amp; Incidents</h3>
      <p className="muted">
        Customer-specific simulated Collector and VPN delivery,
        automatic tickets, and incident history.
      </p>

      {error && <p role="alert">{error}</p>}

      {data && (
        <>
          {data.stages.length === 0 && (
            <p className="muted">
              Waiting for BOTSv3 queue assurance measurements.
            </p>
          )}

          <div className="infra-coverage-grid">
            {data.stages.map(stage => (
              <article className="infra-stage" key={stage.stage}>
                <h4>{stage.stage === 'TRANSPORT'
                  ? 'VPN / Transport'
                  : 'Collector'}</h4>

                <span className={`badge ${stage.status.toLowerCase()}`}>
                  {stage.freshness === 'STALE'
                    ? 'UNKNOWN · STALE'
                    : stage.status}
                </span>

                <p>{stage.reason}</p>

                <p className="muted">
                  Queue: {stage.evidence?.queueDepth ?? '—'} events
                  {' · '}
                  Oldest: {stage.evidence?.oldestPendingSeconds ?? '—'}s
                </p>

                <p className="muted">
                  Paused: {stage.evidence?.paused === true ? 'Yes' : 'No'}
                  {' · '}
                  Delivered: {stage.evidence?.deliveredTotal ?? '—'}
                </p>

                <small>
                  Evaluated: {new Date(stage.evaluatedAt).toLocaleString()}
                </small>
              </article>
            ))}
          </div>

          <h4>Related Customer Tickets</h4>

          {data.tickets.length === 0 && (
            <p className="muted">No pipeline tickets recorded.</p>
          )}

          {data.tickets.map(ticket => (
            <article key={ticket.id} style={{ marginBottom: 12 }}>
              <strong>
                CUST-{ticket.id.padStart(4, '0')}
                {' · '}{ticket.state}
                {' · '}{ticket.severity}
              </strong>
              <p className="muted">{ticket.reason}</p>
            </article>
          ))}

          <h4>Failure &amp; Recovery History</h4>

          {data.history.length === 0 && (
            <p className="muted">No incident history recorded.</p>
          )}

          {data.history.map((event, index) => (
            <div
              key={`${event.ticketId}-${index}`}
              style={{
                padding: '10px 0',
                borderBottom: '1px solid #52617844',
              }}
            >
              <strong>
                CUST-{event.ticketId.padStart(4, '0')}
                {' · '}{event.eventType}
                {event.newSeverity
                  ? ` · ${event.newSeverity}`
                  : ''}
              </strong>

              <p className="muted">{event.reason}</p>

              <small>
                {new Date(event.createdAt).toLocaleString()}
              </small>
            </div>
          ))}
        </>
      )}
    </section>
  );
}
