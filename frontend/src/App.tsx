import InternalInfrastructureView from './components/InternalInfrastructureView';
import InventoryView from './components/InventoryView';
import CustomersView from './components/CustomersView';
import ThemeToggle from './components/ThemeToggle';
import ChangeApprovalWizard from './components/ChangeApprovalWizard';
import OperationalTimeline from './components/OperationalTimeline';
import IssueCenter from './components/IssueCenter';
import DashboardInsights from './components/DashboardInsights';
import ServiceView from './components/ServiceView';
import { useEffect, useState } from 'react';
import { getJson } from './lib/api';
import type {
  AssuranceStatus,
  Finding,
  Overview,
} from './lib/api';

const statusLabels: Record<AssuranceStatus, string> = {
  HEALTHY: 'Healthy',
  WARNING: 'Warning',
  CRITICAL: 'Critical',
  UNKNOWN: 'Unknown',
};

const priority: Record<AssuranceStatus, number> = {
  CRITICAL: 0,
  WARNING: 1,
  UNKNOWN: 2,
  HEALTHY: 3,
};

const checkLabels: Record<string, string> = {
  SOURCE_FRESHNESS: 'Source reporting',
  INGESTION_USAGE: 'Ingestion usage',
  COMPONENT_HEALTH: 'Component health',
};

function scopeKey(finding: Finding) {
  return JSON.stringify([
    finding.customer,
    finding.environment,
    finding.service,
  ]);
}

function formatTime(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? 'Unavailable'
    : date.toLocaleString();
}

function StatusBadge({ status }: { status: AssuranceStatus }) {
  return (
    <span className={`badge ${status.toLowerCase()}`}>
      {statusLabels[status]}
    </span>
  );
}

export default function App() {
  const [data, setData] = useState<{
    overview: Overview;
    findings: Finding[];
    fetchedAt: string;
  } | null>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [changeApprovalOpen, setChangeApprovalOpen] = useState(false);
  const [selectedScope, setSelectedScope] = useState<string | null>(null);
  const [selectedComponentId, setSelectedComponentId] = useState<string | null>(null);
  const [showHealthy, setShowHealthy] = useState(false);
  const [activePage, setActivePage] = useState<'overview' | 'customers' | 'inventory' | 'internal'>('overview');

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    const timeout = window.setTimeout(() => controller.abort(), 10000);

    setLoading(true);
    setError('');

    async function load() {
      try {
        const [overview, findings] = await Promise.all([
          getJson<Overview>('/overview', controller.signal),
          getJson<Finding[]>('/assurance', controller.signal),
        ]);

        if (!active) return;

        setData({
          overview,
          findings,
          fetchedAt: new Date().toISOString(),
        });
      } catch (cause) {
        if (!active) return;

        setError(
          controller.signal.aborted
            ? 'The request timed out. Check the API and database.'
            : cause instanceof Error
              ? cause.message
              : 'Could not load operational data.',
        );
      } finally {
        window.clearTimeout(timeout);
        if (active) setLoading(false);
      }
    }

    void load();

    return () => {
      active = false;
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [refresh]);

  const groups = new Map<string, Finding[]>();

  for (const finding of data?.findings ?? []) {
    const key = scopeKey(finding);
    const group = groups.get(key) ?? [];
    group.push(finding);
    groups.set(key, group);
  }

  const visibleFindings = (data?.findings ?? [])
    .filter((finding) =>
      selectedScope === null || scopeKey(finding) === selectedScope,
    )
    .filter((finding) => showHealthy || finding.status !== 'HEALTHY')
    .sort((a, b) => priority[a.status] - priority[b.status]);

  const summaryCards = data
    ? [
        ['CRITICAL', data.overview.assurance.critical],
        ['WARNING', data.overview.assurance.warning],
        ['UNKNOWN', data.overview.assurance.unknown],
        ['HEALTHY', data.overview.assurance.healthy],
      ] as const
    : [];

  const selectedGroup = selectedScope
    ? groups.get(selectedScope)?.[0]
    : null;

  if (activePage === 'internal') {
    return <InternalInfrastructureView onBack={() => setActivePage('overview')} />;
  }

  if (activePage === 'inventory') {
    return <InventoryView onBack={() => setActivePage('overview')} />;
  }

  if (activePage === 'customers') {
    return <CustomersView onBack={() => setActivePage('overview')} />;
  }

  if (selectedGroup?.environmentId && selectedGroup.serviceId) {
    return (
      <ServiceView
        key={`${selectedGroup.environmentId}/${selectedGroup.serviceId}`}
        environmentId={selectedGroup.environmentId}
        serviceId={selectedGroup.serviceId}
        initialSelectedComponentId={selectedComponentId}
        onBack={() => {
          setSelectedScope(null);
          setSelectedComponentId(null);
          setRefresh((value) => value + 1);
        }}
      />
    );
  }

  return (
    <div className="app">
      <header className="topbar">
        <a className="brand" href="/">Ops<span>X</span></a>
        <span className="product-name">Operational Assurance</span>
        <div className="topbar-actions">
          <button
            className="change-approval-button"
            onClick={() => setChangeApprovalOpen(true)}
          >
            Change Approval
          </button>

          <ThemeToggle />
          <button type="button" onClick={() => setActivePage("customers")}>Customers</button>
          <button type="button" onClick={() => setActivePage("inventory")}>Assets & Infrastructure</button>
          <button type="button" onClick={() => setActivePage("internal")}>Internal SOC</button>
          <span className="demo-label">Simulation lab</span>
        </div>
      </header>

      {changeApprovalOpen && (
        <ChangeApprovalWizard
          findings={data?.findings ?? []}
          onClose={() => setChangeApprovalOpen(false)}
        />
      )}

      <main>
        <div className="page-heading">
          <div>
            <p className="eyebrow">OPERATIONS OVERVIEW</p>
            <h1>What needs attention?</h1>
            <p className="muted">
              Inspect customer services and the findings behind them.
            </p>
          </div>

          <button
            className="refresh-button"
            disabled={loading}
            onClick={() => setRefresh((value) => value + 1)}
          >
            {loading ? 'Loading…' : 'Refresh'}
          </button>
        </div>

        {error && (
          <div className="error-banner" role="alert">
            <strong>Data could not be refreshed.</strong> {error}
            {data && <p>Previously loaded results remain below.</p>}
          </div>
        )}

        {!data && loading && (
          <p role="status" className="empty-state">
            Loading operational data…
          </p>
        )}

        {data && (
          <>
            <div className="inventory-line">
              <span>{data.overview.customers} customers</span>
              <span>{data.overview.environments} environments</span>
              <span>{data.overview.components} components</span>
              <span>{data.overview.integrations} enabled integrations</span>
            </div>

            <section className="status-grid" aria-label="Assurance check counts">
              {summaryCards.map(([status, count]) => (
                <article
                  className={`status-card ${status.toLowerCase()}`}
                  key={status}
                >
                  <span>{statusLabels[status]}</span>
                  <strong>{count}</strong>
                  <small>assurance checks</small>
                </article>
              ))}
            </section>

            <DashboardInsights
              overview={data.overview}
              findings={data.findings}
            />

            <div className="dashboard-workbench">
              <IssueCenter
                findings={data.findings}
                onOpenFinding={(finding) => {
                  setSelectedComponentId(finding.componentId);
                  setSelectedScope(scopeKey(finding));
                }}
              />

              <OperationalTimeline
                findings={data.findings}
              />
            </div>

            <section className="section">
              <div className="section-heading">
                <div>
                  <h2>Customer services</h2>
                  <p className="muted">
                    Services represented in the latest assurance results.
                  </p>
                </div>
                {selectedScope !== null && (
                  <button onClick={() => setSelectedScope(null)}>
                    Show all services
                  </button>
                )}
              </div>

              <div className="service-grid">
                {[...groups.entries()].map(([key, findings]) => {
                  const first = findings[0];
                  const count = (status: AssuranceStatus) =>
                    findings.filter((item) => item.status === status).length;

                  return (
                    <button
                      className={`service-card ${
                        selectedScope === key ? 'selected' : ''
                      }`}
                      key={key}
                      aria-pressed={selectedScope === key}
                      onClick={() =>
                        setSelectedScope((current) => current === key ? null : key)
                      }
                    >
                      <span className="service-customer">
                        {first.customer ?? 'Customer unavailable'}
                      </span>
                      <strong>{first.service ?? 'Service unavailable'}</strong>
                      <span className="muted">
                        {first.environment ?? 'Environment unavailable'}
                      </span>
                      <div className="service-counts">
                        <span>{count('CRITICAL')} critical</span>
                        <span>{count('WARNING')} warning</span>
                        <span>{count('UNKNOWN')} unknown</span>
                        <span>{count('HEALTHY')} healthy</span>
                      </div>
                      <span className="service-action">Open service →</span>
                    </button>
                  );
                })}
              </div>

              {groups.size === 0 && (
                <p className="empty-state">
                  No assurance results are available. Health is unknown.
                </p>
              )}
            </section>

            <section className="section">
              <div className="section-heading">
                <div>
                  <h2>{showHealthy ? 'Assurance findings' : 'Needs attention'}</h2>
                  <p className="muted">
                    {selectedScope ? 'Selected service' : 'All services'}
                    {' · '}{visibleFindings.length} findings
                  </p>
                </div>
                <label className="checkbox-label">
                  <input
                    type="checkbox"
                    checked={showHealthy}
                    onChange={(event) => setShowHealthy(event.target.checked)}
                  />
                  Include healthy
                </label>
              </div>

              <div className="findings">
                {visibleFindings.map((finding) => (
                  <article className="finding" key={finding.id}>
                    <div className="finding-heading">
                      <div>
                        <span className="check-label">
                          {checkLabels[finding.checkType] ?? finding.checkType}
                        </span>
                        <h3>
                          {finding.component ?? finding.service ?? 'Service check'}
                        </h3>
                      </div>
                      <StatusBadge status={finding.status} />
                    </div>

                    <p className="finding-reason">{finding.reason}</p>

                    <div className="finding-context">
                      {finding.customer ?? 'Customer unavailable'}
                      {' / '}
                      {finding.environment ?? 'Environment unavailable'}
                      {' / '}
                      {finding.service ?? 'Service unavailable'}
                    </div>

                    <div className="finding-footer">
                      <span>Evidence confidence: {finding.confidence}</span>
                      <span>Evaluated: {formatTime(finding.evaluatedAt)}</span>
                    </div>
                  </article>
                ))}
              </div>

              {visibleFindings.length === 0 && (
                <p className="empty-state">No findings match this view.</p>
              )}
            </section>

            <footer className="page-footer">
              Retrieved: {formatTime(data.fetchedAt)}.
              {' '}Evaluation times are shown on each finding.
            </footer>
          </>
        )}
      </main>
    </div>
  );
}
