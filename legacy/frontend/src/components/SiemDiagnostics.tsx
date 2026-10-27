
import { useEffect, useState } from 'react';
import { getJson } from '../lib/api';

interface Diagnostic {
  id: string;
  integration: string;
  code: string;
  classification: string;
  message: string;
  logLevel: string;
  component: string | null;
  observedAt: string;
}

export default function SiemDiagnostics() {
  const [events, setEvents] = useState<Diagnostic[]>([]);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    let controller: AbortController | null = null;

    async function load() {
      controller?.abort();
      const request = new AbortController();
      controller = request;

      try {
        const result = await getJson<{ events: Diagnostic[] }>(
          '/siem-operations/diagnostics', request.signal
        );
        if (active && !request.signal.aborted) {
          setEvents(result.events);
          setError('');
        }
      } catch {
        if (active && !request.signal.aborted) {
          setError('Unable to load Splunk diagnostics.');
        }
      }
    }

    void load();
    const timer = window.setInterval(() => void load(), 30000);
    return () => {
      active = false;
      controller?.abort();
      window.clearInterval(timer);
    };
  }, []);

  return (
    <section>
      <div className="soc-infra-section">
        <div>
          <h2>Recent SIEM Diagnostics</h2>
          <p className="muted">
            Deduplicated events collected from Splunk internal logs.
          </p>
        </div>
      </div>

      {error && <p role="alert">{error}</p>}

      <div className="soc-infra-grid">
        {events.map(event => (
          <article className="soc-asset" key={event.id}>
            <div className="soc-asset-header">
              <strong>{event.logLevel}</strong>
              <span>{event.classification}</span>
            </div>

            <h3>{event.component ?? event.integration}</h3>
            <p style={{ overflowWrap: 'anywhere', whiteSpace: 'pre-wrap' }}>
              {event.message}
            </p>

            <p className="muted">
              {new Date(event.observedAt).toLocaleString()}
            </p>
          </article>
        ))}
      </div>

      {!events.length && !error && (
        <p className="muted">
          No recent diagnostic events recorded.
        </p>
      )}

      <p className="soc-infra-disclaimer">
        Internal diagnostic messages are evidence, not confirmed incidents.
      </p>
    </section>
  );
}
