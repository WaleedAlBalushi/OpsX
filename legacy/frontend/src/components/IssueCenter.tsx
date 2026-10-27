import { useEffect, useMemo, useState } from 'react';
import { getJson } from '../lib/api';
import type { AssuranceStatus, Finding } from '../lib/api';

import './IssueCenter.css';

interface Props {
  findings: Finding[];
  onOpenFinding: (finding: Finding) => void;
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

interface ImpactResult {
  source: {
    id: string;
    name: string;
    componentType: string;
    pipelineStage: string | null;
  };
  affected: {
    id: string;
    name: string;
    componentType: string;
    pipelineStage: string | null;
  }[];
}

const priority: Record<AssuranceStatus, number> = {
  CRITICAL: 0,
  WARNING: 1,
  UNKNOWN: 2,
  HEALTHY: 3,
};

const eventPriority: Record<
  OperationalEvent['classification'],
  number
> = {
  CRITICAL: 0,
  WARNING: 1,
  INFO: 2,
  IGNORE: 3,
};

function titleFor(finding: Finding) {
  if (finding.checkType === 'SOURCE_FRESHNESS') {
    if (finding.status === 'CRITICAL') return 'Source stopped reporting';
    if (finding.status === 'UNKNOWN') return 'Source reporting unknown';
    return 'Source reporting';
  }

  if (finding.checkType === 'INGESTION_USAGE') {
    return 'Ingestion capacity';
  }

  if (finding.checkType === 'COMPONENT_HEALTH') {
    return 'Component operational health';
  }

  return finding.checkType.replaceAll('_', ' ');
}

function targetFor(finding: Finding) {
  return finding.component ?? finding.service ?? 'Service assurance';
}

function evidenceText(value: Record<string, unknown> | null) {
  if (!value || Object.keys(value).length === 0) return null;

  return Object.entries(value)
    .slice(0, 3)
    .map(([key, item]) => {
      const label = key
        .replace(/([A-Z])/g, ' $1')
        .replaceAll('_', ' ')
        .trim();

      return `${label}: ${String(item)}`;
    })
    .join(' · ');
}

export default function IssueCenter({
  findings,
  onOpenFinding,
}: Props) {
  const [events, setEvents] = useState<OperationalEvent[]>([]);
  const [impacts, setImpacts] = useState<Record<string, ImpactResult>>({});

  const issues = useMemo(
    () =>
      findings
        .filter((finding) => finding.status !== 'HEALTHY')
        .sort((a, b) => priority[a.status] - priority[b.status]),
    [findings],
  );

  useEffect(() => {
    const controller = new AbortController();

    async function loadEvents() {
      try {
        const result = await getJson<OperationalEvent[]>(
          '/operational-events',
          controller.signal,
        );

        setEvents(result);
      } catch {
        // Event enrichment is optional for the issue queue.
      }
    }

    void loadEvents();

    return () => controller.abort();
  }, []);

  useEffect(() => {
    const controller = new AbortController();

    const ids = [
      ...new Set(
        issues
          .map((finding) => finding.componentId)
          .filter((id): id is string => Boolean(id)),
      ),
    ];

    async function loadImpacts() {
      const results = await Promise.all(
        ids.map(async (id) => {
          try {
            const impact = await getJson<ImpactResult>(
              `/impact/${id}`,
              controller.signal,
            );

            return [id, impact] as const;
          } catch {
            return null;
          }
        }),
      );

      const next: Record<string, ImpactResult> = {};

      for (const result of results) {
        if (result) {
          next[result[0]] = result[1];
        }
      }

      setImpacts(next);
    }

    void loadImpacts();

    return () => controller.abort();
  }, [issues]);

  const eventByComponent = new Map<string, OperationalEvent>();

  for (const event of events) {
    if (!event.component || event.classification === 'IGNORE') continue;

    const existing = eventByComponent.get(event.component.id);

    if (
      !existing ||
      eventPriority[event.classification] <
        eventPriority[existing.classification]
    ) {
      eventByComponent.set(event.component.id, event);
    }
  }

  const critical = issues.filter(
    (finding) => finding.status === 'CRITICAL',
  ).length;

  const warning = issues.filter(
    (finding) => finding.status === 'WARNING',
  ).length;

  const unknown = issues.filter(
    (finding) => finding.status === 'UNKNOWN',
  ).length;

  return (
    <section className="section">
      <div className="section-heading">
        <div>
          <p className="eyebrow">INVESTIGATION QUEUE</p>
          <h2>Active issues</h2>
          <p className="muted">
            Prioritized operational findings requiring attention.
          </p>
        </div>

        <div className="issue-summary">
          <span className="critical">{critical} critical</span>
          <span className="warning">{warning} warning</span>
          <span className="unknown">{unknown} unknown</span>
        </div>
      </div>

      <div className="issue-list">
        {issues.map((finding) => {
          const event = finding.componentId
            ? eventByComponent.get(finding.componentId)
            : undefined;

          const impact = finding.componentId
            ? impacts[finding.componentId]
            : undefined;

          const expected = evidenceText(finding.expected);
          const actual = evidenceText(finding.actual);

          return (
            <article
              className={`issue-row ${finding.status.toLowerCase()}`}
              key={finding.id}
            >
              <div className="issue-main">
                <div className="issue-heading">
                  <div>
                    <span className="check-label">
                      {titleFor(finding)}
                    </span>

                    <h3>{targetFor(finding)}</h3>
                  </div>

                  <div className="issue-tags">
                    <span
                      className={`badge ${finding.status.toLowerCase()}`}
                    >
                      {finding.status}
                    </span>

                    <span className="issue-stage">
                      {finding.pipelineStage ??
                        (finding.componentId ? 'COMPONENT' : 'SERVICE')}
                    </span>
                  </div>
                </div>

                <p className="issue-reason">{finding.reason}</p>

                {(expected || actual) && (
                  <div className="issue-evidence">
                    {expected && (
                      <div>
                        <span>Expected</span>
                        <strong>{expected}</strong>
                      </div>
                    )}

                    {actual && (
                      <div>
                        <span>Actual</span>
                        <strong>{actual}</strong>
                      </div>
                    )}
                  </div>
                )}

                {event && (
                  <div className="issue-event">
                    <div>
                      <strong>
                        {event.externalCode ?? event.eventType}
                      </strong>

                      <span>{event.message}</span>
                    </div>

                    <span
                      className={`badge ${event.classification.toLowerCase()}`}
                    >
                      {event.classification}
                    </span>
                  </div>
                )}

                {impact && (
                  <div className="issue-impact">
                    <strong>Potential dependency impact</strong>

                    <span>
                      {impact.affected.length === 0
                        ? 'No mapped dependent components.'
                        : `${impact.affected.length} dependent component${
                            impact.affected.length === 1 ? '' : 's'
                          } · ${impact.affected
                            .slice(0, 4)
                            .map((item) => item.name)
                            .join(', ')}${
                            impact.affected.length > 4
                              ? ` +${impact.affected.length - 4} more`
                              : ''
                          }`}
                    </span>
                  </div>
                )}

                <div className="issue-context">
                  {finding.customer ?? 'Customer unavailable'}
                  {' → '}
                  {finding.environment ?? 'Environment unavailable'}
                  {' → '}
                  {finding.service ?? 'Service unavailable'}
                </div>
              </div>

              <button
                className="investigate-button"
                onClick={() => onOpenFinding(finding)}
              >
                Investigate →
              </button>
            </article>
          );
        })}
      </div>

      {issues.length === 0 && (
        <p className="empty-state">No active assurance issues.</p>
      )}

      <p className="diagram-note">
        Known-noise events are excluded. Dependency impact shows modeled
        exposure, not confirmed outage or root cause.
      </p>
    </section>
  );
}
