import { useEffect, useState } from 'react';
import { getJson } from '../lib/api';

interface Diagnostic {
  id: string;
  classification: string;
  component: string | null;
  message: string;
  observedAt: string;
  current: boolean;
  affectedSource: string | null;
}

interface Ticket {
  id: string;
  checkType: string;
  severity: string;
  reason: string;
  component: string | null;
}

interface Evidence {
  sourceDelivery: {
    expected: number;
    recent: number;
  };
  customerDiagnostics: Diagnostic[];
  sharedPlatformDiagnostics: Diagnostic[];
  openTickets: Ticket[];
  checks: {
    collector: string;
    transport: string;
    siem: string;
    processing: string;
  };
}

export default function DeliveryEvidence({
  environmentId,
  serviceId,
}: {
  environmentId: string;
  serviceId: string;
}) {
  const [data, setData] = useState<Evidence | null>(null);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const timer = window.setInterval(
      () => setTick(n => n + 1), 30000
    );
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const controller = new AbortController();

    getJson<Evidence>(
      `/service-evidence/${environmentId}/${serviceId}`,
      controller.signal
    ).then(result => {
      if (!controller.signal.aborted) {
        setData(result);
        setError('');
      }
    }).catch(() => {
      if (!controller.signal.aborted) {
        setError('Delivery evidence unavailable.');
      }
    });

    return () => controller.abort();
  }, [environmentId, serviceId, tick]);

  return (
    <div style={{ marginTop: 20 }}>
      <h4>Operational Evidence &amp; Customer Impact</h4>

      {error && <p role="alert">{error}</p>}

      {data && (
        <>
          <p className="muted">
            Recent indexed source evidence:
            {' '}{data.sourceDelivery.recent}/{data.sourceDelivery.expected}
          </p>

          <p className="muted">
            Collector: not directly instrumented ·
            VPN: not directly instrumented
          </p>

          <p className="muted">
            Processing: {data.checks.processing.replaceAll('_', ' ')}
          </p>

          <h4>Customer-specific SIEM / Processing Warnings</h4>

          {data.customerDiagnostics.length ? (
            data.customerDiagnostics.map(item => (
              <article
                key={item.id}
                style={{
                  padding: 12,
                  marginBottom: 8,
                  border: '1px solid var(--border, #334155)',
                  borderRadius: 8,
                }}
              >
                <strong>
                  {item.classification} · {item.affectedSource}
                </strong>

                <p style={{ overflowWrap: 'anywhere' }}>
                  {item.message}
                </p>

                <small>
                  {item.current ? 'Recent' : 'Historical (last 24h)'} ·
                  {' '}{new Date(item.observedAt).toLocaleString()}
                </small>
              </article>
            ))
          ) : (
            <p className="muted">
              No source-attributed SIEM warnings recorded in the last 24h.
            </p>
          )}

          <h4>Open Customer Assurance Tickets</h4>

          {data.openTickets.length ? (
            data.openTickets.map(ticket => (
              <p key={ticket.id}>
                <strong>
                  CUST-{ticket.id.padStart(4, '0')} ·
                  {' '}{ticket.severity}
                </strong>
                {' '}— {ticket.checkType.replaceAll('_', ' ')}
                {ticket.component ? ` · ${ticket.component}` : ''}
              </p>
            ))
          ) : (
            <p className="muted">
              No open customer assurance tickets.
            </p>
          )}

          <details>
            <summary>
              Shared Splunk Platform Diagnostics
              {' '}({data.sharedPlatformDiagnostics.length} shown)
            </summary>

            <p className="muted">
              These warnings have no verified customer assignment.
            </p>

            {data.sharedPlatformDiagnostics.map(item => (
              <p
                key={item.id}
                style={{ overflowWrap: 'anywhere' }}
              >
                {item.classification} ·
                {' '}{item.component ?? 'Splunk'}:
                {' '}{item.message}
              </p>
            ))}
          </details>

          <p className="muted">
            Customer-wide CRITICAL status can include ingestion-cap or
            infrastructure findings even when source delivery is healthy.
          </p>
        </>
      )}
    </div>
  );
}
