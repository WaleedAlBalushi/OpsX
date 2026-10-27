import { useEffect, useState } from 'react';
import { getJson } from '../lib/api';
import ThemeToggle from './ThemeToggle';
import './InventoryView.css';

interface Scope {
  customerId: string;
  customer: string;
  environment: string;
  service: string;
}

interface Resource {
  id: string;
  name: string;
  resourceKind: string;
  componentType: string | null;
  pipelineStage: string | null;
  integration: string;
  mappingStatus: 'MAPPED' | 'UNMAPPED' | 'UNSCOPED';
  active: boolean;
  lastEventAt: string | null;
  lastDiscoveredAt: string | null;
  scopes: Scope[];
}

interface Inventory {
  summary: {
    discovered: number;
    mapped: number;
    unmapped: number;
    unscoped: number;
  };
  resources: Resource[];
}

function date(value: string | null) {
  return value ? new Date(value).toLocaleString() : 'Not available';
}

export default function InventoryView({ onBack }: { onBack: () => void }) {
  const [data, setData] = useState<Inventory | null>(null);
  const [customer, setCustomer] = useState('all');
  const [filter, setFilter] = useState('ALL');
  const [search, setSearch] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [error, setError] = useState('');

  useEffect(() => {
    const timer = window.setInterval(() => setRefresh(n => n + 1), 30000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const controller = new AbortController();

    getJson<Inventory>('/inventory', controller.signal)
      .then(result => {
        if (!controller.signal.aborted) {
          setData(result);
          setError('');
        }
      })
      .catch(e => {
        if (!controller.signal.aborted) setError(String(e));
      });

    return () => controller.abort();
  }, [refresh]);

  const customers = [...new Map(
    (data?.resources ?? []).flatMap(r =>
      r.scopes.map(s => [s.customerId, s.customer] as const)
    )
  ).entries()].sort((a, b) => a[1].localeCompare(b[1]));

  const resources = (data?.resources ?? []).filter(r => {
    const matchesCustomer =
      customer === 'all' ||
      (customer === 'unassigned'
        ? r.scopes.length === 0
        : r.scopes.some(s => s.customerId === customer));

    return matchesCustomer &&
      (filter === 'ALL' || r.mappingStatus === filter) &&
      r.name.toLowerCase().includes(search.toLowerCase());
  });

  return (
    <div className="app">
      <header className="topbar">
        <span className="brand">Ops<span>X</span></span>
        <span className="product-name">Asset Intelligence</span>
        <div className="topbar-actions">
          <button onClick={onBack}>Overview</button>
          <ThemeToggle />
        </div>
      </header>

      <main className="inv-page">
        <div className="inv-heading">
          <div>
            <p className="eyebrow">SOC ENGINEERING / LIVE INVENTORY</p>
            <h1>Assets & Infrastructure</h1>
            <p className="muted">
              Discovered assets, customer ownership and telemetry evidence.
            </p>
          </div>
          <button onClick={() => setRefresh(n => n + 1)}>
            Refresh
          </button>
        </div>

        {error && <p role="alert">{error}</p>}

        <div className="inv-stats">
          {[
            ['Discovered', data?.summary.discovered],
            ['Mapped', data?.summary.mapped],
            ['Unmapped', data?.summary.unmapped],
            ['Unscoped', data?.summary.unscoped]
          ].map(([label, value]) => (
            <article key={label}>
              <span>{label}</span>
              <strong>{value ?? '—'}</strong>
            </article>
          ))}
        </div>

        <div className="inv-toolbar">
          <select value={customer} onChange={e => setCustomer(e.target.value)}
            aria-label="Filter customer">
            <option value="all">All customers</option>
            {customers.map(([id, name]) =>
              <option key={id} value={id}>{name}</option>
            )}
            <option value="unassigned">No assigned customer</option>
          </select>

          <select value={filter} onChange={e => setFilter(e.target.value)}
            aria-label="Filter mapping status">
            <option value="ALL">All resources</option>
            <option value="MAPPED">Mapped</option>
            <option value="UNMAPPED">Unmapped</option>
            <option value="UNSCOPED">Unscoped</option>
          </select>

          <input value={search} onChange={e => setSearch(e.target.value)}
            placeholder="Search assets..." aria-label="Search assets" />
        </div>

        <h2>Resource Inventory <span className="inv-count">{resources.length}</span></h2>

        <div className="inv-grid">
          {resources.map(r => (
            <article className="inv-card" key={r.id}>
              <div className="inv-card-top">
                <span className="inv-type">{r.componentType ?? r.resourceKind}</span>
                <span className={`inv-state ${r.mappingStatus.toLowerCase()}`}>
                  {r.mappingStatus}
                </span>
              </div>

              <h3>{r.name}</h3>
              <p className="inv-provider">{r.integration}</p>

              <div className="inv-fields">
                <span>Customer</span>
                <strong>{r.scopes.map(s => s.customer).join(', ') || 'Unassigned'}</strong>

                <span>Service</span>
                <strong>{[...new Set(r.scopes.map(s => s.service))].join(', ') || 'Unassigned'}</strong>

                <span>Pipeline stage</span>
                <strong>{r.pipelineStage ?? 'Not classified'}</strong>

                <span>Last source event</span>
                <strong>{date(r.lastEventAt)}</strong>

                <span>Last discovery</span>
                <strong>{date(r.lastDiscoveredAt)}</strong>
              </div>
            </article>
          ))}
        </div>

        {!data && !error && <p className="muted">Loading inventory...</p>}
        {data && resources.length === 0 && <p className="muted">No matching resources.</p>}
      </main>
    </div>
  );
}
