import RealServerInfrastructure from './components/RealServerInfrastructure';
import SimulationLab from './components/SimulationLab';
import SiemAnalytics from './components/SiemAnalytics';
import LicenseDashboard from './components/LicenseDashboard';
import InfrastructureCommandCenter from './components/InfrastructureCommandCenter';
import TicketCenter from './components/TicketCenter';
import { useEffect, useState } from 'react';
import {
  BrowserRouter, NavLink, Navigate,
  Outlet, Route, Routes, useLocation, useNavigate,
} from 'react-router-dom';
import {
  LayoutDashboard, Building2, Server,
  Ticket, Activity, Database, Shield, BarChart3,
  PanelLeftClose, PanelLeftOpen, Menu,
  X, GitBranch, Workflow, ChevronRight,
} from 'lucide-react';

import OperationsOverview from './components/OperationsOverview';
import CustomerWorkspace from './components/CustomerWorkspace';
import InventoryView from './components/InventoryView';
import InternalInfrastructureView from './components/InternalInfrastructureView';
import InternalTicketsView from './components/InternalTicketsView';
import CustomerTicketsView from './components/CustomerTicketsView';
import SiemOperations from './components/SiemOperations';
import SiemDiagnostics from './components/SiemDiagnostics';
import ChangeApprovalWizard from './components/ChangeApprovalWizard';
import ThemeToggle from './components/ThemeToggle';

import { getJson } from './lib/api';
import type { Finding } from './lib/api';
import DailyHostReport from './components/DailyHostReport';
import { ClipboardList } from 'lucide-react';
import './workspace.css';

const navigation = [
  {
    heading: 'WORKSPACE',
    items: [
      { to: '/', label: 'Overview', icon: LayoutDashboard },
      { to: '/customers', label: 'Customers', icon: Building2 },
      { to: '/assets', label: 'Assets & Devices', icon: Server },
      { to: '/tickets', label: 'Customer Issues', icon: Ticket },
      { to: '/host-report', label: 'Host Reporting', icon: ClipboardList },
    ],
  },
  {
    heading: 'SOC ENGINEERING',
    items: [
      { to: '/platform', label: 'Infrastructure', icon: Activity },
      { to: '/platform/internal', label: 'OpsX Platform Health', icon: Server },
      { to: '/platform/tickets', label: 'Internal Issues', icon: Shield },
      { to: '/siem', label: 'SIEM Operations', icon: Database },
      { to: '/licensing', label: 'License & Ingestion', icon: BarChart3 },
      
    ],
  },
];

function SIEMPage() {
  return <SiemAnalytics />;
}

function AssetsRoute() {
  const navigate = useNavigate();
  return <InventoryView onBack={() => navigate('/')} />;
}

function PlatformRoute() {
  return <RealServerInfrastructure />;
}

function InternalTicketsRoute() {
  const navigate = useNavigate();
  return <InternalTicketsView onBack={() => navigate('/platform/internal')} />;
}

function CustomerTicketsRoute() {
  const navigate = useNavigate();
  return <CustomerTicketsView onBack={() => navigate('/')} />;
}

function Shell() {
  const location = useLocation();
  const [collapsed, setCollapsed] = useState(
    () => localStorage.getItem('opsx-sidebar') === 'collapsed'
  );
  const [mobileOpen, setMobileOpen] = useState(false);
  const [approvalOpen, setApprovalOpen] = useState(false);
  const [approvalFindings, setApprovalFindings] = useState<Finding[]>([]);
  const [approvalError, setApprovalError] = useState('');

  useEffect(() => {
    localStorage.setItem(
      'opsx-sidebar',
      collapsed ? 'collapsed' : 'expanded'
    );
  }, [collapsed]);

  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!approvalOpen) return;

    const controller = new AbortController();

    getJson<Finding[]>('/assurance', controller.signal)
      .then(data => {
        if (!controller.signal.aborted) {
          setApprovalFindings(data);
          setApprovalError('');
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setApprovalError(
            'Current assurance context could not be loaded.'
          );
        }
      });

    return () => controller.abort();
  }, [approvalOpen]);

  const current = navigation
    .flatMap(group => group.items)
    .find(item => item.to === location.pathname);

  const pageName = current?.label ?? 'OpsX Workspace';

  return (
    <div className={`opsx-frame ${collapsed ? 'sidebar-collapsed' : ''}`}>
      {mobileOpen && (
        <button
          className="opsx-scrim"
          aria-label="Close navigation"
          onClick={() => setMobileOpen(false)}
        />
      )}

      <aside className={`opsx-sidebar ${mobileOpen ? 'mobile-open' : ''}`}>
        <div className="opsx-sidebar-head">
          <div className="opsx-logo-icon">
            <Shield size={21} strokeWidth={2.4} />
          </div>

          {!collapsed && (
            <div className="opsx-logo-text">
              <strong>Ops<span>X</span></strong>
              <small>SOC Engineering</small>
            </div>
          )}

          <button
            className="opsx-collapse"
            aria-label="Toggle sidebar"
            onClick={() => setCollapsed(value => !value)}
          >
            {collapsed
              ? <PanelLeftOpen size={18} />
              : <PanelLeftClose size={18} />}
          </button>
        </div>

        <nav className="opsx-navigation" aria-label="Main navigation">
          {navigation.map(group => (
            <div className="opsx-nav-group" key={group.heading}>
              {!collapsed && (
                <div className="opsx-nav-heading">{group.heading}</div>
              )}

              {group.items.map(item => {
                const Icon = item.icon;

                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.to === '/'}
                    title={item.label}
                    className={({ isActive }) =>
                      `opsx-nav-link ${isActive ? 'active' : ''}`
                    }
                  >
                    <Icon size={18} strokeWidth={1.9} />
                    {!collapsed && <span>{item.label}</span>}
                    {!collapsed && <ChevronRight
                      className="opsx-nav-chevron"
                      size={14}
                    />}
                  </NavLink>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="opsx-sidebar-footer">
          <span className="opsx-lab-dot" />
          {!collapsed && (
            <div>
              <strong>OpsX Development</strong>
              <small>BOTSv3 development environment</small>
            </div>
          )}
        </div>
      </aside>

      <div className="opsx-workspace">
        <header className="opsx-toolbar">
          <div className="opsx-toolbar-left">
            <button
              className="opsx-mobile-menu"
              aria-label="Open navigation"
              onClick={() => setMobileOpen(true)}
            >
              {mobileOpen ? <X size={19} /> : <Menu size={19} />}
            </button>

            <div className="opsx-breadcrumb">
              <span>Workspace</span>
              <ChevronRight size={15} />
              <strong>{pageName}</strong>
            </div>
          </div>

          <div className="opsx-toolbar-actions">
            <button
              className="opsx-approval-button"
              onClick={() => setApprovalOpen(true)}
            >
              <GitBranch size={16} />
              <span>Change Approval</span>
            </button>
            <ThemeToggle />
          </div>
        </header>

        <div className="opsx-page-viewport">
          <div className="opsx-page-context">
            <div className="opsx-context-icon">
              <Workflow size={16} />
            </div>
            <span>Operational Assurance Platform</span>
            <span className="opsx-context-separator">/</span>
            <strong>{pageName}</strong>
          </div>

          <div className="opsx-stage">
            <Outlet />
          </div>
        </div>
      </div>

      {approvalOpen && (
        <ChangeApprovalWizard
          findings={approvalFindings}
          onClose={() => setApprovalOpen(false)}
        />
      )}

      {approvalOpen && approvalError && (
        <div className="opsx-approval-warning" role="alert">
          {approvalError}
        </div>
      )}
    </div>
  );
}

export default function Workspace() {
  return (
    <BrowserRouter>
      <Routes>
        <Route element={<Shell />}>
          <Route path="/" element={<OperationsOverview />} />
          <Route path="/customers" element={<CustomerWorkspace />} />
          <Route path="/customers/:customerId" element={<CustomerWorkspace />} />
          <Route path="/customers/:customerId/devices/:deviceId" element={<CustomerWorkspace />} />
          <Route path="/customers/:customerId/services/:environmentId/:serviceId" element={<CustomerWorkspace />} />
          <Route path="/assets" element={<AssetsRoute />} />
          <Route path="/tickets" element={<TicketCenter />} />
          <Route path="/host-report" element={<DailyHostReport />} />
          <Route path="/tickets/:id" element={<TicketCenter />} />
          <Route path="/platform" element={<PlatformRoute />} />
          <Route path="/platform/internal" element={<InfrastructureCommandCenter />} />
          <Route path="/platform/tickets" element={<InternalTicketsRoute />} />
          <Route path="/siem" element={<SIEMPage />} />
          <Route path="/licensing" element={<LicenseDashboard />} />
          <Route path="/simulation-lab" element={<SimulationLab />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}
