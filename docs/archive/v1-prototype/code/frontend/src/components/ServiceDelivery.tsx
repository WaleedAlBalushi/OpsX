import ServiceIncidentTimeline from './ServiceIncidentTimeline';
import PipelineProbesPanel from './PipelineProbesPanel';
import DeliveryEvidence from './DeliveryEvidence';
import { useEffect, useState } from 'react';
import { getJson } from '../lib/api';

interface Evaluation {
  component: string;
  checkType: string;
  status: string;
  reason: string;
  simulation: boolean;
}

interface Stage {
  stage: string;
  modeled: boolean;
  componentCount: number;
  status: string;
  evaluations: Evaluation[];
}

interface Delivery {
  siemConnectorEvidence?: {
    name: string;
    status: string;
    checkedAt: string | null;
    scope: string;
  }[];
  summaryStatus: string;
  monitoringCoverage: string;
  serviceChecks: {
    checkType: string;
    status: string;
    confidence: string;
    reason: string;
    usagePercent: number | null;
    simulated: boolean;
  }[];
  riskDrivers: {
    category: string;
    status: string;
    reason: string;
  }[];
  sourceDeliveryEvidence: {
    expected: number;
    reporting: number;
    overdue: number;
    unverified: number;
  };
  missingStages: string[];
  pipeline: Stage[];
}

const labels: Record<string, string> = {
  SOURCE: 'Sources',
  COLLECTOR: 'Collectors',
  TRANSPORT: 'VPN / Transport',
  SIEM: 'SIEM',
  PROCESSING: 'Processing',
};

export default function ServiceDelivery({
  environmentId,
  serviceId,
}: {
  environmentId: string;
  serviceId: string;
}) {
  const [data, setData] = useState<Delivery | null>(null);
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

    getJson<Delivery>(
      `/service-delivery/${environmentId}/${serviceId}`,
      controller.signal,
    ).then(result => {
      if (!controller.signal.aborted) {
        setData(result);
        setError('');
      }
    }).catch(() => {
      if (!controller.signal.aborted)
        setError('Unable to load service delivery assurance.');
    });

    return () => controller.abort();
  }, [environmentId, serviceId, tick]);

  return (
    <section className="infra-coverage">
      <div className="infra-coverage-heading">
        <div>
          <h3>End-to-End Service Assurance</h3>
          <p className="muted">
            Operational evidence across the managed service pipeline.
          </p>
        </div>
      </div>

      {error && <p role="alert">{error}</p>}

      {data && (
        <>
          <p>
            <strong>Service risk: {data.summaryStatus}</strong>
            {' · '}
            Monitoring coverage: {data.monitoringCoverage}
          </p>

          {data.serviceChecks.map(check => (
            <article className="infra-stage" key={check.checkType}>
              <span className="infra-stage-name">
                {check.checkType.replaceAll('_', ' ')}
              </span>

              <strong>{check.status}</strong>

              <p className="muted">{check.reason}</p>

              {check.usagePercent !== null && (
                <p>
                  Lab cap utilization:
                  {' '}{check.usagePercent.toFixed(1)}%
                </p>
              )}

              <small>
                Evidence: {check.confidence}
                {' · '}
                {check.simulated ? 'Simulation' : 'Observed'}
              </small>
            </article>
          ))}

          {data.riskDrivers.length > 0 && (
            <div>
              <h4>Why the service is at risk</h4>

              {data.riskDrivers.slice(0, 5).map((risk, index) => (
                <p className="muted" key={index}>
                  <strong>
                    {risk.status} ·
                    {' '}{risk.category.replaceAll('_', ' ')}
                  </strong>
                  {' — '}{risk.reason}
                </p>
              ))}
            </div>
          )}

          <p className="muted">
            Reporting sources: {data.sourceDeliveryEvidence.reporting}
            /{data.sourceDeliveryEvidence.expected} ·
            Overdue: {data.sourceDeliveryEvidence.overdue} ·
            Unverified: {data.sourceDeliveryEvidence.unverified}
          </p>

          {data.siemConnectorEvidence?.length ? (
            <div>
              <strong>Shared SIEM connector evidence</strong>
              {data.siemConnectorEvidence.map(item => (
                <p className="muted" key={item.name}>
                  {item.name}: {item.status} ·
                  Checked: {item.checkedAt
                    ? new Date(item.checkedAt).toLocaleString()
                    : 'Never'}
                </p>
              ))}
              <p className="muted">
                Connector reachability does not confirm
                end-to-end SIEM ingestion health.
              </p>
            </div>
          ) : null}

          <div className="infra-coverage-grid">
            {data.pipeline.map(stage => (
              <article
                className={`infra-stage ${stage.modeled ? 'modeled' : 'missing'}`}
                key={stage.stage}
              >
                <span className="infra-stage-name">
                  {labels[stage.stage] ?? stage.stage}
                </span>

                <strong>{stage.status}</strong>

                <span className="infra-stage-status">
                  {stage.componentCount} configured components
                </span>

                {stage.evaluations.slice(0, 8).map((item, index) => (
                  <p
                    key={`${item.component}-${item.checkType}-${index}`}
                    className="muted"
                    title={item.reason}
                  >
                    {item.component}: {item.status}
                    {item.simulation ? ' (lab)' : ''}
                  </p>
                ))}
              </article>
            ))}
          </div>

          {data.missingStages.length > 0 && (
            <p className="muted">
              Missing configured pipeline stages:
              {' '}{data.missingStages.join(', ')}
            </p>
          )}

          <ServiceIncidentTimeline
            environmentId={environmentId}
            serviceId={serviceId}
          />

          <DeliveryEvidence
            environmentId={environmentId}
            serviceId={serviceId}
          />

          <PipelineProbesPanel
            environmentId={environmentId}
            serviceId={serviceId}
          />

          <p className="infra-coverage-note">
            An at-risk service is not a confirmed outage.
            Unmonitored stages remain UNKNOWN.
          </p>
        </>
      )}

      {!data && !error && (
        <p className="muted">Loading service assurance...</p>
      )}
    </section>
  );
}
