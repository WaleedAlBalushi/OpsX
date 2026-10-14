import ServiceDelivery from './ServiceDelivery';
import CustomerResourceMetrics from './CustomerResourceMetrics';
import CustomerIngestion from './CustomerIngestion';
import InfrastructureCoverage from './InfrastructureCoverage';
import { useEffect, useState } from 'react';
import { getJson } from '../lib/api';
import type { Finding, AssuranceStatus } from '../lib/api';
import ThemeToggle from './ThemeToggle';
import './CustomersView.css';

interface Customer {
  id: string;
  name: string;
  status: string;
  environmentCount: number;
  serviceCount: number;
  componentCount: number;
}

interface Component {
  id: string;
  name: string;
  componentType: string;
  pipelineStage: string | null;
  inventoryStatus: string;
  lastObservedAt: string | null;
  lastEventAt: string | null;
}

interface Service {
  id: string;
  name: string;
  description: string | null;
  status: string;
  components: Component[];
}

interface Environment {
  id: string;
  name: string;
  classification: string;
  status: string;
  services: Service[];
}

interface CustomerDetails {
  id: string;
  name: string;
  status: string;
  environments: Environment[];
}

function health(items: Finding[]): AssuranceStatus | null {
  if (!items.length) return null;
  for (const status of ['CRITICAL', 'WARNING', 'UNKNOWN', 'HEALTHY'] as const) {
    if (items.some(item => item.status === status)) return status;
  }
  return null;
}

function Health({ status }: { status: AssuranceStatus | null }) {
  return (
    <span className={`cust-health ${status?.toLowerCase() ?? 'unmeasured'}`}>
      {status ?? 'NOT EVALUATED'}
    </span>
  );
}

function formatDate(value: string | null) {
  if (!value) return 'No observation';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Unavailable' : date.toLocaleString();
}

export default function CustomersView({ onBack }: { onBack: () => void }) {
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [findings, setFindings] = useState<Finding[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [details, setDetails] = useState<CustomerDetails | null>(null);
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');
  const [detailError, setDetailError] = useState('');
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const timer = window.setInterval(() => setTick(n => n + 1), 30000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const controller = new AbortController();

    async function load() {
      try {
        const [list, results] = await Promise.all([
          getJson<Customer[]>('/customers', controller.signal),
          getJson<Finding[]>('/assurance', controller.signal),
        ]);
        if (controller.signal.aborted) return;
        setCustomers(list);
        setFindings(results);
        setError('');
      } catch (e) {
        if (!controller.signal.aborted) {
          setError(e instanceof Error ? e.message : 'Could not load customers.');
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }

    void load();
    return () => controller.abort();
  }, [tick]);

  useEffect(() => {
    if (!selectedId) {
      setDetails(null);
      setDetailError('');
      return;
    }

    const controller = new AbortController();

    async function load() {
      try {
        const data = await getJson<CustomerDetails>(
          `/customers/${selectedId}`,
          controller.signal,
        );
        if (controller.signal.aborted) return;
        setDetails(data);
        setDetailError('');
      } catch (e) {
        if (!controller.signal.aborted) {
          setDetailError(e instanceof Error ? e.message : 'Could not load customer.');
        }
      }
    }

    void load();
    return () => controller.abort();
  }, [selectedId, tick]);

  const filtered = customers.filter(c =>
    c.name.toLowerCase().includes(search.toLowerCase())
  );

  const relevantFindings = (customerId: string) =>
    findings.filter(f => f.customerId === customerId);

  const totalComponents = customers.reduce(
    (sum, customer) => sum + customer.componentCount, 0
  );

  return (
    <div className="app">
      <header className="topbar">
        <span className="brand">Ops<span>X</span></span>
        <span className="product-name">Customer Operations</span>
        <div className="topbar-actions">
          <button onClick={onBack}>Overview</button>
          <ThemeToggle />
        </div>
      </header>

      <main className="cust-page">
        <div className="cust-heading">
          <div>
            <p className="eyebrow">SOC ENGINEERING / CUSTOMER OPERATIONS</p>
            <h1>{details ? details.name : 'Managed Customers'}</h1>
            <p className="muted">
              Live inventory, monitored services, reporting sources and assurance.
            </p>
          </div>
          <div className="cust-heading-actions">
            {selectedId && (
              <button onClick={() => {
                setSelectedId(null);
                setDetails(null);
              }}>
                ← All customers
              </button>
            )}
            <button onClick={() => setTick(n => n + 1)}>Refresh</button>
          </div>
        </div>

        {error && <p className="cust-error" role="alert">{error}</p>}

        {!selectedId && (
          <>
            <div className="cust-stats">
              <article><span>Managed customers</span><strong>{customers.length}</strong></article>
              <article><span>Environments</span><strong>{customers.reduce((n,c) => n+c.environmentCount,0)}</strong></article>
              <article><span>Linked components</span><strong>{totalComponents}</strong></article>
              <article><span>Active findings</span><strong>{findings.filter(f => f.status === 'CRITICAL' || f.status === 'WARNING').length}</strong></article>
            </div>

            <div className="cust-section-title">
              <div>
                <h2>Customer portfolio</h2>
                <p className="muted">Select a customer to inspect their operations.</p>
              </div>
              <input
                aria-label="Search customers"
                placeholder="Search customers..."
                value={search}
                onChange={e => setSearch(e.target.value)}
              />
            </div>

            <div className="cust-grid">
              {filtered.map(customer => {
                const items = relevantFindings(customer.id);
                return (
                  <button
                    key={customer.id}
                    className="cust-card"
                    onClick={() => {
                      setDetails(null);
                      setSelectedId(customer.id);
                    }}
                  >
                    <div className="cust-card-top">
                      <span className="cust-avatar">{customer.name.slice(0, 2).toUpperCase()}</span>
                      <Health status={health(items)} />
                    </div>
                    <h3>{customer.name}</h3>
                    <span className="cust-subtitle">{customer.status} CUSTOMER</span>
                    <div className="cust-card-metrics">
                      <div><strong>{customer.environmentCount}</strong><small>Environments</small></div>
                      <div><strong>{customer.serviceCount}</strong><small>Services</small></div>
                      <div><strong>{customer.componentCount}</strong><small>Components</small></div>
                    </div>
                    <div className="cust-card-footer">
                      <span>{items.filter(f => f.status === 'CRITICAL').length} critical findings</span>
                      <span>Open customer →</span>
                    </div>
                  </button>
                );
              })}
            </div>

            {loading && <p className="muted">Loading customers...</p>}
            {!loading && !filtered.length && <p className="muted">No matching customers.</p>}
          </>
        )}

        {selectedId && (
          <>
            {detailError && <p className="cust-error" role="alert">{detailError}</p>}
            {!details && !detailError && <p className="muted">Loading customer inventory...</p>}

            {details && (
              <>
                <div className="cust-detail-summary">
                  <Health status={health(relevantFindings(details.id))} />
                  <span>{details.status} CUSTOMER</span>
                  <span>Auto-refresh every 30 seconds</span>
                </div>

                {details.environments.map(environment => (
                  <section className="cust-environment" key={environment.id}>
                    <div className="cust-section-title">
                      <div>
                        <p className="eyebrow">{environment.classification} ENVIRONMENT</p>
                        <h2>{environment.name}</h2>
                      </div>
                      <span className="cust-environment-status">{environment.status}</span>
                    </div>

                    {environment.services.map(service => {
                      const serviceFindings = findings.filter(f =>
                        f.customerId === details.id &&
                        f.environmentId === environment.id &&
                        f.serviceId === service.id
                      );

                      return (
                        <article className="cust-service" key={service.id}>
                          <div className="cust-service-heading">
                            <div>
                              <p className="eyebrow">MANAGED SERVICE</p>
                              <h3>{service.name}</h3>
                              <p className="muted">{service.description}</p>
                            </div>
                            <Health status={health(serviceFindings)} />
                          </div>

                          <ServiceDelivery
                            environmentId={environment.id}
                            serviceId={service.id}
                          />

                          <InfrastructureCoverage
                            environmentId={environment.id}
                            serviceId={service.id}
                          />

                          <CustomerResourceMetrics
                            environmentId={environment.id}
                            serviceId={service.id}
                          />

                          <CustomerIngestion
                            environmentId={environment.id}
                            serviceId={service.id}
                          />

                          <div className="cust-section-title">
                            <div>
                              <h3>Devices &amp; components</h3>
                              <p className="muted">
                                {service.components.length} components linked to this service
                              </p>
                            </div>
                          </div>

                          <div className="cust-devices">
                            {service.components.map(component => {
                              const componentFindings = serviceFindings.filter(
                                f => f.componentId === component.id
                              );
                              return (
                                <article className="cust-device" key={component.id}>
                                  <div className="cust-device-top">
                                    <span className="cust-device-icon">▣</span>
                                    <Health status={health(componentFindings)} />
                                  </div>
                                  <h4>{component.name}</h4>
                                  <p>{component.componentType} · {component.pipelineStage ?? 'Unclassified'}</p>
                                  <div className="cust-device-evidence">
                                    <span>Latest source event</span>
                                    <strong>{formatDate(component.lastEventAt)}</strong>
                                    <span>Latest observation</span>
                                    <strong>{formatDate(component.lastObservedAt)}</strong>
                                  </div>
                                  {componentFindings
                                    .filter(f => f.status !== 'HEALTHY')
                                    .slice(0, 1)
                                    .map(f => <p className="cust-device-reason" key={f.id}>{f.reason}</p>)}
                                </article>
                              );
                            })}
                          </div>

                          {!service.components.length && (
                            <p className="cust-empty">
                              No components linked through an active service baseline.
                            </p>
                          )}
                        </article>
                      );
                    })}
                  </section>
                ))}
              </>
            )}
          </>
        )}
      </main>
    </div>
  );
}
