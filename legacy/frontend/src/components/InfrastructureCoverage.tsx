import { useEffect, useState } from 'react';
import { getJson } from '../lib/api';
import './InfrastructureCoverage.css';

interface Stage {
  stage: string;
  componentCount: number;
  modelStatus: string;
  monitoringStatus: string;
  evaluatedCount: number;
  healthyCount: number;
  warningCount: number;
  criticalCount: number;
  unknownCount: number;
}

interface CoverageResponse {
  services: {
    environmentId: string;
    serviceId: string;
    stages: Stage[];
  }[];
}

const labels: Record<string, string> = {
  SOURCE: 'Log Sources',
  COLLECTOR: 'Collectors',
  TRANSPORT: 'VPN / Transport',
  SIEM: 'SIEM',
  PROCESSING: 'Processing',
};

export default function InfrastructureCoverage({
  environmentId,
  serviceId,
}: {
  environmentId: string;
  serviceId: string;
}) {
  const [stages, setStages] = useState<Stage[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();

    async function load() {
      try {
        const data = await getJson<CoverageResponse>(
          '/infrastructure/coverage',
          controller.signal,
        );

        if (controller.signal.aborted) return;

        const service = data.services.find(
          s => s.environmentId === environmentId &&
               s.serviceId === serviceId
        );

        setStages(service?.stages ?? []);
        setError('');
      } catch {
        if (!controller.signal.aborted) {
          setError('Infrastructure coverage unavailable.');
        }
      }
    }

    void load();

    const timer = window.setInterval(() => void load(), 30000);

    return () => {
      window.clearInterval(timer);
      controller.abort();
    };
  }, [environmentId, serviceId]);

  return (
    <section className="infra-coverage">
      <div className="infra-coverage-heading">
        <div>
          <h3>Service Infrastructure Coverage</h3>
          <p className="muted">
            Configured components across operational stages.
          </p>
        </div>
      </div>

      {error && <p role="alert">{error}</p>}

      <div className="infra-coverage-grid">
        {(stages ?? []).map(stage => {
          const modeled = stage.componentCount > 0;

          return (
            <article
              key={stage.stage}
              className={`infra-stage ${modeled ? 'modeled' : 'missing'}`}
            >
              <span className="infra-stage-name">
                {labels[stage.stage] ?? stage.stage}
              </span>

              <strong>{stage.componentCount} components</strong>

              <span className="infra-stage-status">
                {modeled
                  ? `Monitoring: ${stage.monitoringStatus}`
                  : 'Not modeled'}
              </span>

              {modeled && (
                <div className="infra-stage-details">
                  <p>
                    Evaluated: {stage.evaluatedCount}/{stage.componentCount}
                  </p>
                  <p>
                    Healthy: {stage.healthyCount} ·
                    Warning: {stage.warningCount} ·
                    Critical: {stage.criticalCount} ·
                    Unknown: {stage.unknownCount}
                  </p>
                </div>
              )}
            </article>
          );
        })}
      </div>

      {stages === null && !error && (
        <p className="muted">Loading infrastructure coverage...</p>
      )}

      {stages?.length === 0 && (
        <p className="muted">No active infrastructure coverage model found.</p>
      )}

      <p className="infra-coverage-note">
        Configuration status does not indicate operational health.
      </p>
    </section>
  );
}
