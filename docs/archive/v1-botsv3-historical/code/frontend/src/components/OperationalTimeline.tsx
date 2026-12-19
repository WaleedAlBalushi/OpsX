import { useEffect, useMemo, useState } from 'react';
import { getJson } from '../lib/api';
import type { Finding } from '../lib/api';

import './OperationalTimeline.css';

interface Props {
  findings: Finding[];
}

interface OperationalEvent {
  id: string;
  integration: string;
  eventType: string;
  externalCode: string | null;
  message: string;
  classification: 'IGNORE' | 'INFO' | 'WARNING' | 'CRITICAL';
  reason: string;
  component: {
    id: string;
    name: string;
  } | null;
  observedAt: string;
}

interface TimelineItem {
  id: string;
  timestamp: string;
  target: string;
  title: string;
  detail: string;
  severity: 'CRITICAL' | 'WARNING' | 'UNKNOWN' | 'INFO';
}

export default function OperationalTimeline({
  findings,
}: Props) {
  const [events, setEvents] = useState<OperationalEvent[]>([]);

  useEffect(() => {
    const controller = new AbortController();

    async function load() {
      try {
        const result = await getJson<OperationalEvent[]>(
          '/operational-events',
          controller.signal,
        );

        setEvents(result);
      } catch {
        // Timeline can still show assurance activity.
      }
    }

    void load();

    return () => controller.abort();
  }, []);

  const items = useMemo<TimelineItem[]>(() => {
    const assuranceItems: TimelineItem[] = findings
      .filter((finding) => finding.status !== 'HEALTHY')
      .map((finding) => ({
        id: `finding-${finding.id}`,
        timestamp:
          finding.observedAt ??
          finding.evaluatedAt,
        target:
          finding.component ??
          finding.service ??
          'Service',
        title:
          finding.checkType === 'SOURCE_FRESHNESS'
            ? 'Source reporting issue'
            : finding.checkType === 'INGESTION_USAGE'
              ? 'Ingestion capacity warning'
              : finding.checkType === 'COMPONENT_HEALTH'
                ? 'Component health issue'
                : finding.checkType.replaceAll('_', ' '),
        detail: finding.reason,
        severity:
          finding.status === 'HEALTHY'
            ? 'INFO'
            : finding.status,
      }));

    const eventItems: TimelineItem[] = events
      .filter(
        (event) =>
          event.classification !== 'IGNORE',
      )
      .map((event) => ({
        id: `event-${event.id}`,
        timestamp: event.observedAt,
        target:
          event.component?.name ??
          event.integration,
        title:
          event.externalCode ??
          event.eventType,
        detail: event.message,
        severity:
          event.classification === 'IGNORE'
            ? 'INFO'
            : event.classification,
      }));

    return [...assuranceItems, ...eventItems]
      .sort(
        (a, b) =>
          Date.parse(b.timestamp) -
          Date.parse(a.timestamp),
      )
      .slice(0, 10);
  }, [findings, events]);

  return (
    <section className="section">
      <div className="section-heading">
        <div>
          <p className="eyebrow">
            OPERATIONAL ACTIVITY
          </p>

          <h2>Recent activity</h2>

          <p className="muted">
            Latest assurance findings and operational events.
          </p>
        </div>
      </div>

      <div className="timeline">
        {items.map((item) => (
          <article
            className="timeline-item"
            key={item.id}
          >
            <div
              className={`timeline-dot ${item.severity.toLowerCase()}`}
            />

            <div className="timeline-time">
              {new Date(
                item.timestamp,
              ).toLocaleTimeString([], {
                hour: '2-digit',
                minute: '2-digit',
              })}
            </div>

            <div className="timeline-content">
              <div className="timeline-heading">
                <strong>{item.target}</strong>

                <span
                  className={`badge ${item.severity.toLowerCase()}`}
                >
                  {item.severity}
                </span>
              </div>

              <span className="timeline-title">
                {item.title}
              </span>

              <p>{item.detail}</p>
            </div>
          </article>
        ))}

        {items.length === 0 && (
          <p className="empty-state">
            No recent operational activity.
          </p>
        )}
      </div>
    </section>
  );
}
