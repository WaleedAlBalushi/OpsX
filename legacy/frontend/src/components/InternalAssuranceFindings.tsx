import { useEffect, useState } from 'react';
import { getJson } from '../lib/api';
import './InternalAssuranceFindings.css';

type Status = 'CRITICAL' | 'WARNING' | 'UNKNOWN' | 'HEALTHY';

interface Finding {
  assetId: string;
  assetName: string;
  checkType: string;
  status: Status;
  reason: string;
  actualValue: string | null;
  unit: string | null;
  observedAt: string | null;
  evaluatedAt: string;
  statusSince: string;
}

interface AssuranceData {
  summary: Record<Status extends never ? never : 'critical' | 'warning' | 'unknown' | 'healthy', number>;
  findings: Finding[];
}

const names: Record<string, string> = {
  MONITORING_FRESHNESS: 'Monitoring Freshness',
  AVAILABILITY: 'Availability',
  DOCKER_HEALTH: 'Docker Health',
  CPU_UTILIZATION: 'CPU Utilization',
  MEMORY_UTILIZATION: 'Memory Utilization',
};

export default function InternalAssuranceFindings() {
  const [data, setData] = useState<AssuranceData | null>(null);
  const [error, setError] = useState('');
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    const controller = new AbortController();

    async function load() {
      try {
        const result = await getJson<AssuranceData>(
          '/internal-infrastructure/assurance',
          controller.signal
        );
        if (!controller.signal.aborted) {
          setData(result);
          setError('');
        }
      } catch {
        if (!controller.signal.aborted) {
          setError('Unable to refresh assurance findings.');
        }
      }
    }

    void load();
    const timer = window.setInterval(() => void load(), 30000);

    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, []);

  const findings = data?.findings ?? [];
  const visible = showAll
    ? findings
    : findings.filter(f => f.status !== 'HEALTHY');

  const latestEvaluation = findings.reduce(
    (latest, f) => Math.max(latest, new Date(f.evaluatedAt).getTime()),
    0
  );

  const evaluationStale =
    latestEvaluation > 0 &&
    (Date.now() - latestEvaluation) > 180000;

  return (
    <section className="soc-assurance">
      <div className="soc-assurance-header">
        <div>
          <h2>Infrastructure Assurance</h2>
          <p>
            Automatically evaluated infrastructure health checks.
          </p>
        </div>

        <button type="button" onClick={() => setShowAll(!showAll)}>
          {showAll ? 'Show Active Findings' : 'Show All Checks'}
        </button>
      </div>

      {error && <p role="alert">{error}</p>}
      {evaluationStale && (
        <p className="soc-assurance-alert" role="alert">
          Assurance evaluations are older than 3 minutes.
          Results may be outdated.
        </p>
      )}

      <div className="soc-assurance-stats">
        {(['critical', 'warning', 'unknown', 'healthy'] as const).map(
          status => (
            <div className={`soc-assurance-stat ${status}`} key={status}>
              <span>{status.toUpperCase()}</span>
              <strong>{data?.summary[status] ?? '—'}</strong>
            </div>
          )
        )}
      </div>

      <div className="soc-assurance-list">
        {visible.map(finding => (
          <article
            className="soc-assurance-finding"
            key={`${finding.assetId}-${finding.checkType}`}
          >
            <div className="soc-assurance-finding-top">
              <div>
                <strong>{finding.assetName}</strong>
                <span>
                  {names[finding.checkType] ?? finding.checkType}
                </span>
              </div>

              <span
                className={`soc-assurance-badge ${finding.status.toLowerCase()}`}
              >
                {finding.status}
              </span>
            </div>

            <p>{finding.reason}</p>

            <small>
              Since {new Date(finding.statusSince).toLocaleString()}
              {' · '}
              Evaluated {new Date(finding.evaluatedAt).toLocaleString()}
            </small>
          </article>
        ))}

        {data && visible.length === 0 && (
          <p className="soc-assurance-empty">
            No active infrastructure findings.
          </p>
        )}

        {!data && !error && (
          <p>Loading assurance checks...</p>
        )}
      </div>

      <p className="soc-assurance-note">
        UNKNOWN indicates insufficient verification, not a confirmed failure.
        These findings cover internal SOC infrastructure only.
      </p>
    </section>
  );
}
