import { useEffect, useState } from 'react';
import { getJson } from '../lib/api';

interface Metric {
  key: string;
  name: string;
  value: number | string | null;
  unit: string | null;
  mount: string | null;
  status: string;
  evidence: string;
  observedAt: string | null;
}

interface Component {
  id: string;
  name: string;
  componentType: string;
  pipelineStage: string | null;
  metrics: Metric[];
}

interface Response {
  components: Component[];
}

export default function CustomerResourceMetrics({
  environmentId,
  serviceId,
}: {
  environmentId: string;
  serviceId: string;
}) {
  const [data, setData] = useState<Response | null>(null);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    const timer = window.setInterval(
      () => setRefresh(n => n + 1), 30000
    );
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const controller = new AbortController();

    getJson<Response>(
      `/infrastructure/resource-metrics/${environmentId}/${serviceId}`,
      controller.signal,
    ).then(result => {
      if (!controller.signal.aborted) {
        setData(result);
        setError('');
      }
    }).catch(() => {
      if (!controller.signal.aborted)
        setError('Resource telemetry unavailable.');
    });

    return () => controller.abort();
  }, [environmentId, serviceId, refresh]);

  const measured = data?.components.filter(c => c.metrics.length > 0) ?? [];

  return (
    <section className="cust-service">
      <div className="cust-section-title">
        <div>
          <h3>Infrastructure Resource Monitoring</h3>
          <p className="muted">
            CPU, RAM, disk, availability and load balancer evidence.
          </p>
        </div>
      </div>

      {error && <p role="alert">{error}</p>}

      <div className="cust-devices">
        {measured.map(component => (
          <article className="cust-device" key={component.id}>
            <h4>{component.name}</h4>
            <p className="muted">
              {component.componentType} ·
              {component.pipelineStage ?? 'Unclassified'}
            </p>

            <div className="cust-device-evidence">
              {component.metrics.map((metric, index) => (
                <div
                  key={`${metric.key}-${metric.mount ?? index}`}
                  style={{ gridColumn: '1 / -1', marginBottom: 12 }}
                >
                  <strong>{metric.name}</strong>
                  {metric.mount && <span> · {metric.mount}</span>}

                  <p>
                    {typeof metric.value === 'number'
                      ? metric.value.toFixed(2)
                      : metric.value ?? 'Unknown'}
                    {metric.unit ? ` ${metric.unit}` : ''}
                  </p>

                  <span className={`badge ${metric.status.toLowerCase()}`}>
                    {metric.status}
                  </span>

                  <p className="muted">
                    {metric.evidence.replaceAll('_', ' ')}
                  </p>

                  <small>
                    Observed: {metric.observedAt
                      ? new Date(metric.observedAt).toLocaleString()
                      : 'Never'}
                  </small>
                </div>
              ))}
            </div>
          </article>
        ))}
      </div>

      {data && measured.length === 0 && (
        <p className="muted">
          No resource measurements mapped to this service yet.
        </p>
      )}

      {!data && !error && <p className="muted">Loading measurements...</p>}

      <p className="muted">
        Historical evidence cannot establish current host health.
        Load balancer target warnings do not automatically mean an outage.
      </p>
    </section>
  );
}
