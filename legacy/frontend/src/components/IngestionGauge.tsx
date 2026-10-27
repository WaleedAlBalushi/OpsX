import type { Finding } from '../lib/api';

interface Props {
  findings: Finding[];
}

function numberValue(
  value: Record<string, unknown> | null,
  key: string,
): number | null {
  const raw = value?.[key];

  return typeof raw === 'number'
    ? raw
    : null;
}

export default function IngestionGauge({
  findings,
}: Props) {
  const estimates = findings
    .filter(item => item.checkType === 'INGESTION_ESTIMATE')
    .sort((a, b) => (a.customer ?? '').localeCompare(b.customer ?? ''));

  if (estimates.length > 0) {
    return (
      <article className="diagram-panel ingestion-panel">
        <div className="diagram-panel-heading">
          <div>
            <span className="diagram-kicker">CUSTOMER CAPACITY</span>
            <h3>Simulated Ingestion Assurance</h3>
          </div>
        </div>

        <p className="muted">
          Rolling 24-hour raw-size estimates compared with
          configured simulation caps, not licensed ingestion.
        </p>

        <div className="ingestion-values">
          {estimates.map(item => {
            const percent = item.actual?.usagePercent;
            return (
              <span key={item.id}>
                <strong>{item.customer ?? 'Unknown customer'}</strong>
                <span className={`badge ${item.status.toLowerCase()}`}>
                  {item.status}
                </span>
                <strong>
                  {typeof percent === 'number'
                    ? `${percent.toFixed(1)}%`
                    : 'Unknown'}
                </strong>
                <small>Lab capacity estimate</small>
              </span>
            );
          })}
        </div>

        <p className="diagram-note">
          View Customers for per-source evidence and package details.
        </p>
      </article>
    );
  }

  const finding = findings.find(
    (item) =>
      item.checkType === 'INGESTION_USAGE',
  );

  if (!finding) {
    return (
      <article className="diagram-panel">
        <span className="diagram-kicker">
          CAPACITY
        </span>

        <h3>Ingestion / license usage</h3>

        <p className="muted">
          No ingestion assurance data available.
        </p>
      </article>
    );
  }

  const limit =
    numberValue(
      finding.expected,
      'limitGbPerDay',
    ) ??
    numberValue(
      finding.expected,
      'limit_gb_per_day',
    );

  const warning =
    numberValue(
      finding.expected,
      'warningPercent',
    ) ??
    numberValue(
      finding.expected,
      'warning_percent',
    );

  const actual =
    numberValue(
      finding.actual,
      'actualGbPerDay',
    ) ??
    numberValue(
      finding.actual,
      'actual_gb_per_day',
    );

  const usage =
    numberValue(
      finding.actual,
      'usagePercent',
    ) ??
    numberValue(
      finding.actual,
      'usage_percent',
    ) ??
    (
      actual !== null &&
      limit !== null &&
      limit > 0
        ? (actual / limit) * 100
        : null
    );

  const displayPercent =
    usage !== null
      ? Math.min(
          Math.max(usage, 0),
          100,
        )
      : 0;

  return (
    <article className="diagram-panel ingestion-panel">
      <div className="diagram-panel-heading">
        <div>
          <span className="diagram-kicker">
            CAPACITY / LICENSE
          </span>

          <h3>Ingestion usage</h3>
        </div>

        <span
          className={`badge ${finding.status.toLowerCase()}`}
        >
          {finding.status}
        </span>
      </div>

      <div className="ingestion-summary">
        <div>
          <strong>
            {usage !== null
              ? `${usage.toFixed(1)}%`
              : 'Unknown'}
          </strong>

          <span>package utilization</span>
        </div>

        <div className="ingestion-values">
          <span>
            Actual
            <strong>
              {actual !== null
                ? `${actual} GB/day`
                : 'Unknown'}
            </strong>
          </span>

          <span>
            Limit
            <strong>
              {limit !== null
                ? `${limit} GB/day`
                : 'Unknown'}
            </strong>
          </span>

          <span>
            Warning
            <strong>
              {warning !== null
                ? `${warning}%`
                : 'Not defined'}
            </strong>
          </span>
        </div>
      </div>

      <div className="ingestion-track">
        <div
          className={`ingestion-fill ${finding.status.toLowerCase()}`}
          style={{
            width: `${displayPercent}%`,
          }}
        />
      </div>

      <div className="ingestion-scale">
        <span>0%</span>

        {warning !== null && (
          <span>
            warning {warning}%
          </span>
        )}

        <span>100%</span>
      </div>

      <p className="ingestion-reason">
        {finding.reason}
      </p>

      <p className="diagram-note">
        This is service-level assurance.
        Approaching the package limit does not
        by itself mean ingestion has stopped.
      </p>
    </article>
  );
}
