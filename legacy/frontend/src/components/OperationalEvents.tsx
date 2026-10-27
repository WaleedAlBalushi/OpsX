import { useEffect, useState } from 'react';
import { getJson } from '../lib/api';

interface OperationalEvent {
  id: string;
  integration: string;
  eventType: string;
  externalCode: string | null;
  message: string;
  classification: 'IGNORE' | 'INFO' | 'WARNING' | 'CRITICAL';
  reason: string;
  component: { id: string; name: string } | null;
  observedAt: string;
}

export default function OperationalEvents({
  componentId,
}: {
  componentId: string;
}) {
  const [events, setEvents] = useState<OperationalEvent[] | null>(null);
  const [error, setError] = useState('');
  const [showNoise, setShowNoise] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const [fetchedAt, setFetchedAt] = useState('');

  useEffect(() => {
    let active = true;
    let busy = false;
    let controller: AbortController | null = null;

    async function load() {
      if (busy) return;
      busy = true;
      const request = new AbortController();
      controller = request;
      const timeout = window.setTimeout(() => request.abort(), 10000);
      if (active) setLoading(true);

      try {
        const result = await getJson<OperationalEvent[]>(
          '/operational-events',
          request.signal,
        );

        if (active) {
          setEvents(result.filter((event) => event.component?.id === componentId));
          setFetchedAt(new Date().toISOString());
          setError('');
        }
      } catch (cause) {
        if (active) {
          setError(
            request.signal.aborted
              ? 'Event refresh timed out.'
              : cause instanceof Error ? cause.message : 'Cannot load events.',
          );
        }
      } finally {
        window.clearTimeout(timeout);
        busy = false;
        if (active) setLoading(false);
      }
    }

    void load();
    const interval = window.setInterval(() => void load(), 30000);

    return () => {
      active = false;
      controller?.abort();
      window.clearInterval(interval);
    };
  }, [componentId, refresh]);

  const groups = new Map<string, {
    event: OperationalEvent;
    count: number;
    firstSeen: string;
    lastSeen: string;
  }>();

  for (const event of events ?? []) {
    if (!showNoise && event.classification === 'IGNORE') continue;

    const key = JSON.stringify([
      event.integration,
      event.component?.id,
      event.eventType,
      event.externalCode,
      event.classification,
      event.message,
      event.reason,
    ]);

    const existing = groups.get(key);

    if (existing) {
      existing.count++;
      if (Date.parse(event.observedAt) < Date.parse(existing.firstSeen)) {
        existing.firstSeen = event.observedAt;
      }
      if (Date.parse(event.observedAt) > Date.parse(existing.lastSeen)) {
        existing.lastSeen = event.observedAt;
      }
    } else {
      groups.set(key, {
        event,
        count: 1,
        firstSeen: event.observedAt,
        lastSeen: event.observedAt,
      });
    }
  }

  const priority = { CRITICAL: 0, WARNING: 1, INFO: 2, IGNORE: 3 };
  const sorted = [...groups.entries()].sort(([, a], [, b]) =>
    priority[a.event.classification] - priority[b.event.classification] ||
    Date.parse(b.lastSeen) - Date.parse(a.lastSeen),
  );

  return (
    <section className="section">
      <div className="section-heading">
        <div>
          <h2>Related operational events</h2>
          <p className="muted">
            Events mapped to this component. Event severity is separate from
            its operational-state check.
          </p>
        </div>
        <button
          disabled={loading}
          onClick={() => setRefresh((value) => value + 1)}
        >
          {loading ? 'Loading…' : 'Refresh events'}
        </button>
      </div>

      <label className="checkbox-label">
        <input
          type="checkbox"
          checked={showNoise}
          onChange={(event) => setShowNoise(event.target.checked)}
        />
        Include known noise
      </label>

      {error && (
        <div className="error-banner" role="alert">
          {error} {events !== null && 'Previously loaded events remain below.'}
        </div>
      )}

      {events === null && loading && (
        <p role="status" className="muted">Loading component events…</p>
      )}

      <div className="findings event-list">
        {sorted.map(([key, group]) => (
          <article className="finding" key={key}>
            <div className="finding-heading">
              <div>
                <span className="check-label">{group.event.eventType}</span>
                <h3>{group.event.externalCode ?? 'Operational event'}</h3>
              </div>
              <span className={`badge ${group.event.classification.toLowerCase()}`}>
                {group.event.classification}
              </span>
            </div>

            <p>{group.event.message}</p>
            <p className="muted">Classification reason: {group.event.reason}</p>

            <div className="finding-footer">
              <span>{group.event.integration}</span>
              <span>{group.count} occurrences in this response</span>
              <span>Latest: {new Date(group.lastSeen).toLocaleString()}</span>
            </div>

            <details className="event-timing">
              <summary>Time range in this response</summary>
              <p className="muted">
                {new Date(group.firstSeen).toLocaleString()}
                {' — '}
                {new Date(group.lastSeen).toLocaleString()}
              </p>
            </details>
          </article>
        ))}
      </div>

      {events !== null && sorted.length === 0 && (
        <p className="empty-state">
          No matching component events in the returned sample.
          This does not establish that the component is healthy.
        </p>
      )}

      <p className="diagram-note">
        The API returns the latest 50 events across all integrations.
        These groups cover only matching events within that response,
        not the full history. Events without a component mapping are excluded.
        {fetchedAt && ` Retrieved: ${new Date(fetchedAt).toLocaleString()}.`}
      </p>
    </section>
  );
}
