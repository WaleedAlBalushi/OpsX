import SiemDiagnostics from './SiemDiagnostics';
import SiemOperations from './SiemOperations';
import InternalTicketsView from './InternalTicketsView';
import InternalAssuranceFindings from './InternalAssuranceFindings';
import { useEffect, useState } from 'react';
import { getJson } from '../lib/api';
import ThemeToggle from './ThemeToggle';
import './InternalInfrastructureView.css';

interface Asset {
  id: string;
  name: string;
  assetType: string;
  platform: string;
  environment: string;
  status: string;
  running: boolean | null;
  dockerHealth: string | null;
  cpuPct: number | null;
  memoryUsedBytes: number | null;
  memoryLimitBytes: number | null;
  memoryPct: number | null;
  observedAt: string | null;
  ageSeconds: number | null;
}

interface Response {
  summary: {
    total: number;
    healthy: number;
    unverified: number;
    critical: number;
    stale: number;
  };
  assets: Asset[];
}

const statusLabels: Record<string, string> = {
  HEALTHY: 'Healthy',
  RUNNING_UNVERIFIED: 'Running · Unverified',
  CRITICAL: 'Critical',
  DOWN: 'Down',
  STALE: 'Stale Data',
  UNKNOWN: 'Unknown',
};

function memory(bytes: number | null) {
  if (bytes === null) return 'N/A';
  return `${(bytes / 1024 ** 3).toFixed(2)} GiB`;
}

function utilization(value: number | null) {
  if (value === null) return 'N/A';
  return `${value.toFixed(1)}%`;
}

function Bar({ value, warning = 80 }: {
  value: number | null;
  warning?: number;
}) {
  const level = value === null ? 'unknown'
    : value >= 90 ? 'critical'
    : value >= warning ? 'warning'
    : 'normal';

  return (
    <div
      className={`soc-meter ${level}`}
      role="meter"
      aria-label="Utilization"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={value === null ? undefined : Math.min(100, value)}
    >
      <span style={{ width: `${Math.max(0, Math.min(100, value ?? 0))}%` }} />
    </div>
  );
}

export default function InternalInfrastructureView({
  onBack,
}: {
  onBack: () => void;
}) {
  const [data, setData] = useState<Response | null>(null);
  const [tab, setTab] = useState<'monitoring' | 'tickets'>('monitoring');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setRefresh(n => n + 1);
    }, 30000);

    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const controller = new AbortController();

    async function load() {
      setLoading(true);

      try {
        const result = await getJson<Response>(
          '/internal-infrastructure',
          controller.signal,
        );

        if (!controller.signal.aborted) {
          setData(result);
          setError('');
        }
      } catch (e) {
        if (!controller.signal.aborted) {
          setError(
            e instanceof Error ? e.message : 'Monitoring unavailable'
          );
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }

    void load();

    return () => controller.abort();
  }, [refresh]);

  const summary = data?.summary;

  if (tab === 'tickets') {
    return <InternalTicketsView onBack={() => setTab('monitoring')} />;
  }

  return (
    <div className="app">
      <header className="topbar">
        <span className="brand">Ops<span>X</span></span>
        <span className="product-name">Internal SOC Infrastructure</span>

        <div className="topbar-actions">
          <button onClick={() => setTab("tickets")}>SOC Tickets</button>
          <button onClick={onBack}>Overview</button>
          <ThemeToggle />
        </div>
      </header>

      <main className="soc-infra">
        <div className="soc-infra-heading">
          <div>
            <p className="eyebrow">SOC ENGINEERING / PLATFORM OPERATIONS</p>
            <h1>Internal Infrastructure</h1>
            <p className="muted">
              Live health and resource utilization of SOC platform services.
            </p>
          </div>

          <button
            disabled={loading}
            onClick={() => setRefresh(n => n + 1)}
          >
            {loading ? 'Refreshing...' : 'Refresh'}
          </button>
        </div>

        {error && (
          <p className="soc-infra-error" role="alert">
            {error} {data && 'Showing last retrieved data.'}
          </p>
        )}

        <div className="soc-infra-stats">
          {[
            ['Monitored Assets', summary?.total],
            ['Healthy', summary?.healthy],
            ['Running / Unverified', summary?.unverified],
            ['Critical / Down', summary?.critical],
          ].map(([label, value]) => (
            <article key={label}>
              <span>{label}</span>
              <strong>{value ?? '—'}</strong>
            </article>
          ))}
        </div>

        <InternalAssuranceFindings />
        <SiemDiagnostics />

        <SiemOperations />

        <div className="soc-infra-section">
          <div>
            <h2>Infrastructure Health</h2>
            <p className="muted">
              Monitoring samples refresh every 60 seconds.
              Dashboard refreshes every 30 seconds.
            </p>
          </div>
          <span className="soc-infra-counter">
            {data?.assets.length ?? 0} assets
            {summary?.stale ? ` · ${summary.stale} stale` : ''}
          </span>
        </div>

        <div className="soc-infra-grid">
          {data?.assets.map(asset => (
            <article className="soc-asset" key={asset.id}>
              <div className="soc-asset-header">
                <div className="soc-asset-symbol">
                  {asset.assetType === 'SIEM' ? '◈'
                    : asset.assetType === 'DATABASE' ? '▤'
                    : asset.assetType === 'WORKER' ? '⚙'
                    : '▣'}
                </div>

                <span className={`soc-asset-status ${asset.status.toLowerCase()}`}>
                  <i />
                  {statusLabels[asset.status] ?? asset.status}
                </span>
              </div>

              <h3>{asset.name}</h3>
              <p className="soc-asset-type">
                {asset.assetType} · {asset.platform} · {asset.environment}
              </p>

              <div className="soc-resource">
                <div className="soc-resource-label">
                  <span>CPU Utilization</span>
                  <strong>{utilization(asset.cpuPct)}</strong>
                </div>
                <Bar value={asset.cpuPct} />
              </div>

              <div className="soc-resource">
                <div className="soc-resource-label">
                  <span>Memory Usage</span>
                  <strong>{memory(asset.memoryUsedBytes)}</strong>
                </div>
                <Bar value={asset.memoryPct} />
                <span className="soc-resource-note">
                  {asset.memoryPct === null ? 'N/A' : `${asset.memoryPct.toFixed(1)}%`}
                  {' '}of container memory limit
                </span>
              </div>

              <div className="soc-asset-footer">
                <div>
                  <span>Docker Health</span>
                  <strong>{asset.dockerHealth ?? 'Unavailable'}</strong>
                </div>

                <div>
                  <span>Last Observed</span>
                  <strong>
                    {asset.observedAt
                      ? new Date(asset.observedAt).toLocaleTimeString()
                      : 'Never'}
                  </strong>
                </div>
              </div>
            </article>
          ))}
        </div>

        {!data && !error && (
          <p className="muted">Loading infrastructure...</p>
        )}

        <p className="soc-infra-disclaimer">
          Live Docker telemetry · LAB environment.
          Running without a health check does not establish service health.
        </p>
      </main>
    </div>
  );
}
