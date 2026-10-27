import { useEffect, useState } from 'react';
import { getJson } from '../lib/api';

interface Signal {
  category: string;
  eventCount: number;
  lastSeenAt: string;
  sampleMessage: string;
  sampleHost: string | null;
  sampleComponent: string | null;
}

interface FailureData {
  scope: string;
  summary: { categories: number; events: number };
  signals: Signal[];
  note: string;
}

const information: Record<string, {
  title: string;
  action: string;
}> = {
  DATA_LOSS: {
    title: 'Possible log truncation',
    action: 'Review event-size limits and verify whether incoming logs were truncated.',
  },
  LICENSE: {
    title: 'Splunk license warning',
    action: 'Inspect license usage and enforcement before determining customer impact.',
  },
  INDEXING: {
    title: 'Indexing or queue failure',
    action: 'Inspect indexing queues, disk capacity and ingestion error details.',
  },
  DELIVERY: {
    title: 'Event-forwarding interruption',
    action: 'Inspect forwarding connections, queues and downstream availability.',
  },
};

export default function SplunkFailurePanel({
  integrationId
}: {
  integrationId: string;
}) {
  const [data, setData] = useState<FailureData | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!integrationId) {
      setData(null);
      return;
    }

    const controller = new AbortController();

    const load = () => {
      getJson<FailureData>(
        '/siem-operations/failures?integrationId=' +
          encodeURIComponent(integrationId),
        controller.signal
      ).then(result => {
        if (!controller.signal.aborted) {
          setData(result);
          setError('');
        }
      }).catch(() => {
        if (!controller.signal.aborted) {
          setError('Unable to load Splunk failure signals.');
        }
      });
    };

    setData(null);
    load();

    const timer = window.setInterval(load, 60000);
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [integrationId]);

  return (
    <section className="sa-panel">
      <div className="sa-section-head">
        <div>
          <h2>Splunk operational failure signals</h2>
          <p>
            Shared server diagnostics · Last 24 hours ·
            Deduplicated across lab integrations
          </p>
        </div>
        <strong>
          {data ? `${data.summary.events} events` : '—'}
        </strong>
      </div>

      {error && <p className="sa-error" role="alert">{error}</p>}

      {!data && !error &&
        <p className="sa-empty">Loading operational evidence...</p>}

      {data?.signals.length === 0 && (
        <p className="sa-empty">
          No matching high-signal failure patterns observed in the
          last 24 hours. This does not mean Splunk is error-free.
        </p>
      )}

      {data?.signals.map(signal => {
        const info = information[signal.category] ?? {
          title: 'Other operational signal',
          action: 'Review the original Splunk log for impact.',
        };

        return (
          <details key={signal.category} className="sa-event">
            <summary>
              <span className="sa-event-level warning">
                WARNING
              </span>
              <strong>{info.title}</strong>
              <span>{signal.eventCount} event(s)</span>
              <time>
                {new Date(signal.lastSeenAt).toLocaleString()}
              </time>
            </summary>

            <p>{info.action}</p>
            <p>{signal.sampleMessage}</p>
            <small>
              Source host: {signal.sampleHost ?? 'Not provided'}
              {' · '}
              Component: {signal.sampleComponent ?? 'Not provided'}
            </small>
          </details>
        );
      })}

      <p className="sa-note">
        These are observed Splunk platform diagnostics, not
        automatically confirmed incidents or customer outages.
        A shared server warning must be correlated with
        customer-specific ingestion evidence before attribution.
      </p>
    </section>
  );
}
