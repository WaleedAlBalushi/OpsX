import IngestionGauge from './IngestionGauge';
import { useEffect, useMemo, useState } from 'react';
import { getJson } from '../lib/api';
import type {
  AssuranceStatus,
  Finding,
  Overview,
} from '../lib/api';

import './DashboardInsights.css';

interface Props {
  overview: Overview;
  findings: Finding[];
}

interface IntegrationHealth {
  id: string;
  integration: string;
  capability: string;
  status: string;
  attemptedAt: string;
  completedAt: string | null;
  succeededAt: string | null;
  errorMessage: string | null;
}

const priority: Record<AssuranceStatus, number> = {
  CRITICAL: 4,
  WARNING: 3,
  UNKNOWN: 2,
  HEALTHY: 1,
};

const stageDefinitions = [
  {
    key: 'SOURCE',
    title: 'Sources',
    description: 'Hosts / log sources',
  },
  {
    key: 'COLLECTOR',
    title: 'Collector',
    description: 'Collection layer',
  },
  {
    key: 'TRANSPORT',
    title: 'Transport',
    description: 'VPN / network path',
  },
  {
    key: 'SIEM',
    title: 'SIEM',
    description: 'Indexer / platform',
  },
];

function worstStatus(findings: Finding[]): AssuranceStatus {
  if (findings.length === 0) return 'UNKNOWN';

  return findings.reduce<AssuranceStatus>(
    (worst, finding) =>
      priority[finding.status] > priority[worst]
        ? finding.status
        : worst,
    'HEALTHY',
  );
}

function StatusDot({ status }: { status: AssuranceStatus }) {
  return (
    <span
      className={`diagram-status-dot ${status.toLowerCase()}`}
      title={status}
    />
  );
}

export default function DashboardInsights({
  overview,
  findings,
}: Props) {
  const [integrationHealth, setIntegrationHealth] =
    useState<IntegrationHealth[]>([]);

  const [integrationError, setIntegrationError] =
    useState('');

  useEffect(() => {
    let active = true;
    let controller: AbortController | null = null;

    async function load() {
      const request = new AbortController();
      controller = request;

      try {
        const result = await getJson<IntegrationHealth[]>(
          '/integration-health',
          request.signal,
        );

        if (active) {
          setIntegrationHealth(result);
          setIntegrationError('');
        }
      } catch (error) {
        if (active && !request.signal.aborted) {
          setIntegrationError(
            error instanceof Error
              ? error.message
              : 'Could not load integration health.',
          );
        }
      }
    }

    void load();

    const interval = window.setInterval(
      () => void load(),
      30000,
    );

    return () => {
      active = false;
      controller?.abort();
      window.clearInterval(interval);
    };
  }, []);

  const total =
    overview.assurance.healthy +
    overview.assurance.warning +
    overview.assurance.critical +
    overview.assurance.unknown;

  const healthPercent =
    total > 0
      ? Math.round(
          (overview.assurance.healthy / total) * 100,
        )
      : 0;

  const distributionStyle = useMemo(() => {
    if (total === 0) {
      return {
        background:
          'conic-gradient(#4b5b70 0deg 360deg)',
      };
    }

    const critical =
      (overview.assurance.critical / total) * 360;

    const warning =
      critical +
      (overview.assurance.warning / total) * 360;

    const unknown =
      warning +
      (overview.assurance.unknown / total) * 360;

    return {
      background: `conic-gradient(
        #ff6572 0deg ${critical}deg,
        #e6ae45 ${critical}deg ${warning}deg,
        #91a0b7 ${warning}deg ${unknown}deg,
        #43c99a ${unknown}deg 360deg
      )`,
    };
  }, [overview, total]);

  const stageStates = stageDefinitions.map((stage) => {
    const stageFindings = findings.filter(
      (finding) => finding.pipelineStage === stage.key,
    );

    return {
      ...stage,
      findings: stageFindings,
      status: worstStatus(stageFindings),
    };
  });

  const serviceFindings = findings.filter(
    (finding) => finding.componentId === null,
  );

  const serviceStatus = worstStatus(serviceFindings);

  return (
    <section className="section">
      <div className="section-heading">
        <div>
          <h2>Operational picture</h2>
          <p className="muted">
            Live assurance, dependency stages and collection health.
          </p>
        </div>
      </div>

      <div className="dashboard-diagram-grid">
        <article className="diagram-panel">
          <div className="diagram-panel-heading">
            <div>
              <span className="diagram-kicker">
                ASSURANCE
              </span>
              <h3>Health distribution</h3>
            </div>
          </div>

          <div className="donut-layout">
            <div
              className="health-donut"
              style={distributionStyle}
              aria-label={`${healthPercent}% healthy`}
            >
              <div className="health-donut-center">
                <strong>{healthPercent}%</strong>
                <span>healthy</span>
              </div>
            </div>

            <div className="donut-legend">
              <div>
                <StatusDot status="CRITICAL" />
                <span>Critical</span>
                <strong>
                  {overview.assurance.critical}
                </strong>
              </div>

              <div>
                <StatusDot status="WARNING" />
                <span>Warning</span>
                <strong>
                  {overview.assurance.warning}
                </strong>
              </div>

              <div>
                <StatusDot status="UNKNOWN" />
                <span>Unknown</span>
                <strong>
                  {overview.assurance.unknown}
                </strong>
              </div>

              <div>
                <StatusDot status="HEALTHY" />
                <span>Healthy</span>
                <strong>
                  {overview.assurance.healthy}
                </strong>
              </div>
            </div>
          </div>
        </article>

        <article className="diagram-panel operational-path-panel">
          <div className="diagram-panel-heading">
            <div>
              <span className="diagram-kicker">
                MANAGED PIPELINE
              </span>
              <h3>Operational path</h3>
            </div>

            <span
              className={`badge ${serviceStatus.toLowerCase()}`}
            >
              Service {serviceStatus}
            </span>
          </div>

          <div className="mini-pipeline">
            {stageStates.map((stage, index) => (
              <div
                className="mini-pipeline-group"
                key={stage.key}
              >
                <div
                  className={`mini-stage ${stage.status.toLowerCase()}`}
                >
                  <StatusDot status={stage.status} />

                  <strong>{stage.title}</strong>

                  <span>
                    {stage.description}
                  </span>

                  <small>
                    {stage.findings.length
                      ? `${stage.findings.length} check${
                          stage.findings.length === 1
                            ? ''
                            : 's'
                        }`
                      : 'No current check'}
                  </small>
                </div>

                {index < stageStates.length - 1 && (
                  <div className="pipeline-arrow">
                    →
                  </div>
                )}
              </div>
            ))}
          </div>

          <div className="pipeline-service-strip">
            <span>Service-level assurance</span>

            {serviceFindings.length > 0 ? (
              serviceFindings.map((finding) => (
                <span
                  key={finding.id}
                  className="service-check-pill"
                >
                  <StatusDot status={finding.status} />

                  {finding.checkType.replaceAll(
                    '_',
                    ' ',
                  )}
                </span>
              ))
            ) : (
              <span className="muted">
                No service-level checks
              </span>
            )}
          </div>
        </article>

        <IngestionGauge
          findings={findings}
        />

        <article className="diagram-panel integration-panel">
          <div className="diagram-panel-heading">
            <div>
              <span className="diagram-kicker">
                DATA COLLECTION
              </span>
              <h3>Integration health</h3>
            </div>
          </div>

          {integrationError && (
            <p className="integration-error">
              {integrationError}
            </p>
          )}

          <div className="integration-flow">
            {integrationHealth.map((item) => {
              const healthy =
                item.status === 'HEALTHY';

              return (
                <div
                  className="integration-flow-row"
                  key={item.id}
                >
                  <div className="integration-node">
                    <small>Integration</small>
                    <strong>
                      {item.integration}
                    </strong>
                  </div>

                  <div className="integration-arrow">
                    →
                  </div>

                  <div className="integration-node">
                    <small>Capability</small>
                    <strong>
                      {item.capability.replaceAll(
                        '_',
                        ' ',
                      )}
                    </strong>
                  </div>

                  <div className="integration-arrow">
                    →
                  </div>

                  <div
                    className={`integration-result ${
                      healthy
                        ? 'healthy'
                        : 'critical'
                    }`}
                  >
                    <StatusDot
                      status={
                        healthy
                          ? 'HEALTHY'
                          : 'CRITICAL'
                      }
                    />

                    <strong>
                      {item.status}
                    </strong>

                    {item.errorMessage && (
                      <small>
                        {item.errorMessage}
                      </small>
                    )}
                  </div>
                </div>
              );
            })}

            {!integrationError &&
              integrationHealth.length === 0 && (
                <p className="empty-state">
                  No integration-health result is available.
                </p>
              )}
          </div>
        </article>
      </div>
    </section>
  );
}
