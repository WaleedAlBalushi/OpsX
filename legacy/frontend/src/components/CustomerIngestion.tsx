import { useEffect, useState } from 'react';
import { getJson } from '../lib/api';

interface Usage {
  environmentId: string;
  serviceId: string;
  expectedSources: number;
  measuredSources: number;
  status: string;
  estimatedGB24h: number | null;
  events24h: number | null;
  estimatedPackageStatus: string;
  packageLimitGbDay: number | null;
  estimatedPackageUsagePercent: number | null;
  lastMeasuredAt: string | null;
}

export default function CustomerIngestion({
  environmentId,
  serviceId,
}: {
  environmentId: string;
  serviceId: string;
}) {
  const [usage, setUsage] = useState<Usage | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();

    async function load() {
      try {
        const response = await getJson<{ services: Usage[] }>(
          '/customer-ingestion',
          controller.signal
        );

        if (controller.signal.aborted) return;

        setUsage(response.services.find(
          s => s.environmentId === environmentId &&
               s.serviceId === serviceId
        ) ?? null);

        setError('');
      } catch {
        if (!controller.signal.aborted) {
          setError('Ingestion telemetry unavailable');
        }
      }
    }

    void load();
    const timer = window.setInterval(() => void load(), 30000);

    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [environmentId, serviceId]);

  return (
    <section className="infra-coverage">
      <h3>Live Ingestion Telemetry</h3>
      <p className="muted">
        Rolling 24-hour volume estimated from Splunk event payloads.
      </p>

      {error && <p role="alert">{error}</p>}

      {usage && (
        <div className="infra-coverage-grid">
          <article className="infra-stage modeled">
            <span className="infra-stage-name">Estimated raw volume</span>
            <strong>
              {usage.estimatedGB24h === null
                ? 'Unknown'
                : `${(usage.estimatedGB24h * 1000).toFixed(2)} MB`}
            </strong>
          </article>

          <article className="infra-stage modeled">
            <span className="infra-stage-name">Events / 24h</span>
            <strong>{usage.events24h?.toLocaleString() ?? 'Unknown'}</strong>
          </article>

          <article className="infra-stage modeled">
            <span className="infra-stage-name">Source coverage</span>
            <strong>
              {usage.measuredSources}/{usage.expectedSources}
            </strong>
          </article>

          <article className="infra-stage">
            <span className="infra-stage-name">
              Simulated 24h volume cap
            </span>
            <strong>
              {usage.packageLimitGbDay === null
                ? 'Not configured'
                : `${usage.packageLimitGbDay} GB/day`}
            </strong>
          </article>
          <article className="infra-stage">
            <span className="infra-stage-name">
              Simulated cap status
            </span>
            <strong>{usage.estimatedPackageStatus}</strong>
          </article>
          <article className="infra-stage">
            <span className="infra-stage-name">
              Estimated package usage
            </span>
            <strong>
              {usage.estimatedPackageUsagePercent === null
                ? 'Unknown'
                : `${usage.estimatedPackageUsagePercent.toFixed(3)}%`}
            </strong>
          </article>
          <article className="infra-stage">
            <span className="infra-stage-name">Measurement status</span>
            <strong>{usage.status}</strong>
          </article>
        </div>
      )}

      {!usage && !error && (
        <p className="muted">Waiting for Splunk ingestion measurements...</p>
      )}

      <p className="infra-coverage-note">
        Simulated customer attribution. Estimated size is not
        Splunk's official license consumption.
      </p>
    </section>
  );
}
