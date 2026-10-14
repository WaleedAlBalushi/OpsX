import DeviceInvestigation from './DeviceInvestigation';
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowLeft, ArrowUpRight, Building2, Search,
  Server, RefreshCw, ChevronRight
} from 'lucide-react';
import { getJson } from '../lib/api';
import type { Finding } from '../lib/api';
import ServiceWorkspace from './ServiceWorkspace';
import './operations-v2.css';

type Customer = {
  id: string;
  name: string;
  status: string;
  environmentCount: number;
  serviceCount: number;
  componentCount: number;
};

type Device = {
  id: string;
  name: string;
  componentType: string;
  pipelineStage: string | null;
  inventoryStatus: string;
  lastObservedAt: string | null;
  lastEventAt: string | null;
};

type Service = {
  id: string;
  name: string;
  description: string | null;
  status: string;
  components: Device[];
};

type Environment = {
  id: string;
  name: string;
  classification: string;
  status: string;
  services: Service[];
};

type CustomerDetail = {
  id: string;
  name: string;
  status: string;
  environments: Environment[];
};

type ServiceContext = { env: Environment; service: Service };
type DeviceContext = { device: Device; env: Environment; service: Service };

function current(f: Finding) {
  const age = Date.now() - new Date(f.evaluatedAt).getTime();
  return Number.isFinite(age) && age >= -60000 && age <= 300000;
}

function status(items: Finding[]) {
  const recent = items.filter(current);
  if (recent.some(f => f.status === 'CRITICAL')) return 'CRITICAL';
  if (recent.some(f => f.status === 'WARNING')) return 'WARNING';
  if (!recent.length || recent.some(f => f.status === 'UNKNOWN'))
    return 'UNVERIFIED';
  return 'HEALTHY';
}

function Status({ value }: { value: string }) {
  return <span className={`op2-state ${value.toLowerCase()}`}>{value}</span>;
}

function date(value: string | null) {
  return value ? new Date(value).toLocaleString() : 'No measurement';
}

export default function CustomerWorkspace() {
  const { customerId, environmentId, serviceId, deviceId } = useParams();

  const [customers, setCustomers] = useState<Customer[]>([]);
  const [detail, setDetail] = useState<CustomerDetail | null>(null);
  const [findings, setFindings] = useState<Finding[]>([]);
  const [search, setSearch] = useState('');
  const [tab, setTab] = useState<'services'|'devices'|'issues'>('services');
  const [tick, setTick] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    setTab('services');
  }, [customerId]);

  useEffect(() => {
    const timer = window.setInterval(() => setTick(v => v + 1), 30000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);

    Promise.all([
      getJson<Finding[]>('/assurance', controller.signal),
      customerId
        ? getJson<CustomerDetail>(`/customers/${customerId}`, controller.signal)
        : getJson<Customer[]>('/customers', controller.signal)
    ]).then(([items, response]) => {
      if (controller.signal.aborted) return;
      setFindings(items);
      if (customerId) setDetail(response as CustomerDetail);
      else {
        setCustomers(response as Customer[]);
        setDetail(null);
      }
      setError('');
    }).catch(() => {
      if (!controller.signal.aborted) setError('Customer information unavailable.');
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });

    return () => controller.abort();
  }, [customerId, tick]);

  const customerFindings = findings.filter(f => f.customerId === customerId);
  const services: ServiceContext[] = (detail?.environments ?? [])
    .flatMap(env => env.services.map(service => ({env, service})));

  const deviceMap = new Map<string, DeviceContext>();
  for (const {env, service} of services)
    for (const device of service.components)
      if (!deviceMap.has(device.id))
        deviceMap.set(device.id, {device, env, service});
  const devices = [...deviceMap.values()];

  if (customerId && environmentId && serviceId) {
    return <ServiceWorkspace
      customerId={customerId}
      environmentId={environmentId}
      serviceId={serviceId}
    />;
  }

  if (!customerId) {
    const filtered = customers.filter(c =>
      c.name.toLowerCase().includes(search.toLowerCase())
    );

    return <div className="op2">
      <header className="op2-heading">
        <div>
          <span className="op2-kicker">SOC ENGINEERING / CUSTOMER OPERATIONS</span>
          <h1>Managed Customers</h1>
          <p>Open a customer to investigate services, devices and operational issues.</p>
        </div>
        <button onClick={() => setTick(v => v + 1)}><RefreshCw size={16}/> Refresh</button>
      </header>

      <div className="op2-search">
        <Search size={18}/>
        <input placeholder="Search customers…" value={search}
          onChange={e => setSearch(e.target.value)}/>
      </div>

      {error && <p className="op2-error" role="alert">{error}</p>}
      {loading && <p className="op2-empty">Loading customer portfolio…</p>}

      <div className="op2-customer-grid">
        {filtered.map(customer => {
          const findingsForCustomer = findings.filter(f => f.customerId === customer.id);
          return <Link key={customer.id}
            to={`/customers/${customer.id}`} className="op2-customer">
            <div className="op2-customer-top">
              <span className="op2-avatar"><Building2 size={20}/></span>
              <Status value={status(findingsForCustomer)}/>
            </div>
            <h2>{customer.name}</h2>
            <p>{customer.status} CUSTOMER</p>
            <div className="op2-customer-stats">
              <span><strong>{customer.environmentCount}</strong> Environments</span>
              <span><strong>{customer.serviceCount}</strong> Services</span>
              <span><strong>{customer.componentCount}</strong> Devices</span>
            </div>
            <div className="op2-customer-action">Open workspace <ArrowUpRight size={16}/></div>
          </Link>;
        })}
      </div>
      {!loading && filtered.length === 0 && !error &&
        <p className="op2-empty">No matching customers.</p>}
    </div>;
  }

  if (!detail)
    return <div className="op2">
      <Link to="/customers" className="op2-back"><ArrowLeft size={16}/> Customers</Link>
      <p className="op2-empty">{error || 'Loading customer workspace…'}</p>
    </div>;

  if (deviceId) {
    return <DeviceInvestigation
      customerId={customerId}
      deviceId={deviceId}
    />;
  }

  const activeIssues = customerFindings
    .filter(f => current(f) && ['CRITICAL','WARNING'].includes(f.status))
    .sort((a,b) => a.status === b.status ? 0 : a.status === 'CRITICAL' ? -1 : 1);

  return <div className="op2">
    <Link to="/customers" className="op2-back">
      <ArrowLeft size={16}/> All customers
    </Link>

    <header className="op2-heading">
      <div>
        <span className="op2-kicker">CUSTOMER WORKSPACE / {detail.status}</span>
        <h1>{detail.name}</h1>
        <p>Dedicated workspace for service delivery, assets and assurance.</p>
      </div>
      <Status value={status(customerFindings)}/>
    </header>

    <div className="op2-metrics op2-metrics-three">
      <div className="op2-metric">
        <span>Environments</span><strong>{detail.environments.length}</strong>
      </div>
      <div className="op2-metric">
        <span>Managed services</span><strong>{services.length}</strong>
      </div>
      <div className="op2-metric">
        <span>Linked devices</span><strong>{devices.length}</strong>
      </div>
    </div>

    <nav className="op2-tabs" aria-label="Customer details">
      {([
        ['services','Services'],
        ['devices','Devices'],
        ['issues','Assurance issues']
      ] as const).map(([key,label]) =>
        <button key={key} className={tab === key ? 'active' : ''}
          onClick={() => setTab(key)}>{label}</button>
      )}
    </nav>

    {tab === 'services' && <section className="op2-panel">
      <div className="op2-panel-head"><h2>Managed services</h2>
        <span>{services.length} services</span></div>
      {services.map(({env,service}) => {
        const related = customerFindings.filter(f =>
          f.environmentId === env.id && f.serviceId === service.id
        );
        return <Link className="op2-row" key={`${env.id}/${service.id}`}
          to={`/customers/${customerId}/services/${env.id}/${service.id}`}>
          <span className="op2-avatar"><Server size={18}/></span>
          <div className="op2-row-main">
            <strong>{service.name}</strong>
            <small>{env.name} · {env.classification} · {service.components.length} devices</small>
          </div>
          <Status value={status(related)}/>
          <ChevronRight size={17}/>
        </Link>;
      })}
      {services.length === 0 && <p className="op2-empty">No managed services linked.</p>}
    </section>}

    {tab === 'devices' && <section className="op2-panel">
      <div className="op2-panel-head"><h2>Devices & components</h2>
        <span>{devices.length} devices</span></div>
      {devices.map(({device,env}) => <Link className="op2-row" key={device.id}
        to={`/customers/${customerId}/devices/${device.id}`}>
        <span className="op2-avatar"><Server size={18}/></span>
        <div className="op2-row-main">
          <strong>{device.name}</strong>
          <small>{device.componentType} · {env.name}</small>
        </div>
        <Status value={status(customerFindings.filter(f => f.componentId === device.id))}/>
        <ChevronRight size={17}/>
      </Link>)}
    </section>}

    {tab === 'issues' && <section className="op2-panel">
      <div className="op2-panel-head">
        <div><h2>Current assurance problems</h2>
          <p>Fresh warning and critical findings for this customer</p></div>
        <Link to="/tickets">All tickets <ArrowUpRight size={14}/></Link>
      </div>
      {activeIssues.map(f => <div className="op2-finding" key={f.id}>
        <Status value={f.status}/>
        <strong>{f.component ?? f.service ?? f.checkType.replaceAll('_', ' ')}</strong>
        <p>{f.reason}</p>
        {f.environmentId && f.serviceId &&
          <Link to={`/customers/${customerId}/services/${f.environmentId}/${f.serviceId}`}>
            Investigate service <ArrowUpRight size={13}/>
          </Link>}
      </div>)}
      {activeIssues.length === 0 &&
        <p className="op2-empty">No fresh warning or critical findings. Unknown or stale evidence may still exist.</p>}
    </section>}
  </div>;
}
