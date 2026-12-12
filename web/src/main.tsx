import { StrictMode, useEffect } from "react";
import { createRoot } from "react-dom/client";
import {
  BrowserRouter,
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
  useParams,
} from "react-router-dom";
import "./app/app.css"; // first: declares the CSS layer order (old styles lowest)
import { AuthProvider, useAuth } from "./auth";
import { AppShell } from "./app/AppShell";
import { REDIRECTS } from "./app/nav";
import { HomePage } from "./app/pages/Home";
import { CustomerPage, CustomersPage } from "./app/pages/Customers";
import { TelemetryFleetPage, BlindSpotsPage, VolumeQualityPage } from "./app/pages/Telemetry";
import { SourceDetailPage } from "./app/pages/SourceDetail";
import { CapacityPage, IngestionPage } from "./app/pages/Ingestion";
import { BaselinesPage } from "./app/pages/Baselines";
import { AlarmsPage, SituationsPage } from "./app/pages/Investigations";
import { AlarmPage, SituationPage } from "./app/pages/InvestigationDetail";
import { EnvironmentPage, EnvironmentsPage } from "./app/pages/Splunk";
import { DiagnosticsPage, ForwardersPage, ScheduledSearchesPage, ServerPerformancePage } from "./app/pages/SplunkOps";
import { SearchStudioPage } from "./app/pages/SearchStudio";
import { SplunkConfigPage } from "./app/pages/SplunkConfig";
import { ServerFilesPage } from "./app/pages/ServerFiles";
import { RecoveryPage } from "./app/pages/Recovery";
import { ConnectPage } from "./app/pages/Connect";
import { ServersPage, ServerWorkspacePage } from "./app/pages/ServerWorkspace";
import { CustomerOnly, ForCustomer } from "./app/customer-route";
import { ArchitecturePage, AwsNetworkPage, DependenciesPage, FleetPage, FlowPage, ImpactPage } from "./app/pages/Topology";
import { AwsSection } from "./app/pages/Aws";
import { AwsInvestigationV3, AwsResourcePage } from "./app/pages/AwsResource";
import { ChangeShell, ChangesPage } from "./app/pages/Operations";
import { ChangeHistoryPage } from "./app/pages/ChangeHistory";
import { AccessHubPage } from "./app/pages/AccessHub";
import { AccountPage, AuditPage, EmailSignInPage, PlatformPage, UsersPage } from "./app/pages/Admin";
import { ReportsPage } from "./app/pages/Reports";
import { AllowedCommandsPage, ApiIntegrationsPage, PlaybooksPage, RunsApprovalsPage } from "./app/pages/Automation";
import { ServersAccessPage } from "./app/pages/ServersAccess";
import { WorkflowEditorPage, WorkflowsPage } from "./app/pages/Workflows";
import { ConnectionsPage, IntegrationsPage, NotificationsPage, OnboardingPage } from "./app/pages/Connections";
import { LabPage } from "./app/pages/Lab";
import { ChangePasswordScreen, LoginScreen, SetupScreen } from "./app/pages/Auth";
import { MailCallback } from "./pages/MailAccounts";
import { Pending } from "./pages/Pending";
import "./styles.css";
import "./console/console.css";

// A link opened before signing in (e.g. a change decision from an email) is reopened after sign-in.
// Only an in-app path is kept: it must start with one "/" (never "//" or a URL), so it can't lead off OpsX.
const RETURN_KEY = "opsx-return";
const safePath = (p: string | null) =>
  p &&
  /^\/(?!\/)[^\s\\]*$/.test(p) &&
  !p.startsWith("/login") &&
  !p.startsWith("/setup")
    ? p
    : null;
function rememberReturn() {
  const p = safePath(window.location.pathname + window.location.search);
  try {
    if (p && p !== "/") sessionStorage.setItem(RETURN_KEY, p);
  } catch {
    /* storage unavailable: the user lands on the home page */
  }
}
function ReturnAfterLogin() {
  const navigate = useNavigate();
  useEffect(() => {
    let p: string | null = null;
    try {
      p = safePath(sessionStorage.getItem(RETURN_KEY));
      sessionStorage.removeItem(RETURN_KEY);
    } catch {
      p = null;
    }
    // Signing in (or changing a temporary password) ends on a sign-in address: go to the remembered link, else Home.
    const here = window.location.pathname;
    if (p) navigate(p, { replace: true });
    else if (/^\/(login|setup)(\/|$)/.test(here)) navigate("/", { replace: true });
  }, []);
  return null;
}

// An old address keeps its query string (customer, window, filters) when it moves to its new home.
function Redirect({ to }: { to: string }) {
  const { search } = useLocation();
  const [path, q = ""] = to.split("?");
  const merged = new URLSearchParams(q);
  new URLSearchParams(search).forEach((v, k) => merged.set(k, v));
  const qs = merged.toString();
  return <Navigate to={`${path}${qs ? `?${qs}` : ""}`} replace />;
}

// /infrastructure/:id was a Splunk environment's address; the workspace is /splunk/:id (filters and view kept).
function ToSplunk() {
  const { id = "" } = useParams();
  const { search } = useLocation();
  return <Navigate to={`/splunk/${encodeURIComponent(id)}${search}`} replace />;
}

function Routed() {
  const { me, needsSetup, ready } = useAuth();
  if (!ready)
    return (
      <p className="muted" style={{ padding: 24 }}>
        Loading…
      </p>
    );

  if (!me) {
    rememberReturn();
    return (
      <Routes>
        <Route
          path="/setup"
          element={needsSetup ? <SetupScreen /> : <Navigate to="/login" replace />}
        />
        <Route
          path="/login"
          element={needsSetup ? <Navigate to="/setup" replace /> : <LoginScreen />}
        />
        <Route
          path="*"
          element={<Navigate to={needsSetup ? "/setup" : "/login"} replace />}
        />
      </Routes>
    );
  }

  if (me.stage !== "full") {
    return (
      <Routes>
        <Route path="/login/password" element={<ChangePasswordScreen forced />} />
        <Route
          path="*"
          element={<Navigate to="/login/password" replace />}
        />
      </Routes>
    );
  }

  const role = me.user.role;
  const admin = role === "admin";
  const lead = admin || role === "soc_lead";
  return (
    <AppShell>
      <ReturnAfterLogin />
      <Routes>
        {/* Old addresses → their one home (nav.ts REDIRECTS; the query string is kept). */}
        {REDIRECTS.map(([from, to]) => (
          <Route key={from} path={from} element={<Redirect to={to} />} />
        ))}
        {/* Left by ReturnAfterLogin above; without these, "/:area" below shows "Page not found". */}
        <Route path="/login/*" element={null} />
        <Route path="/setup" element={null} />
        <Route path="/" element={<HomePage />} />
        <Route path="/issues" element={<ForCustomer section="problems"><AlarmsPage /></ForCustomer>} />
        <Route path="/issues/situations" element={<ForCustomer section="problems" mode="situations"><SituationsPage /></ForCustomer>} />
        <Route path="/issues/situations/:id" element={<SituationPage />} />
        <Route path="/issues/:id" element={<AlarmPage />} />
        <Route path="/customers" element={<ForCustomer section=""><CustomersPage /></ForCustomer>} />
        <Route path="/customers/:id" element={<CustomerPage />} />
        {/* Customer workspace sections. */}
        <Route path="/customers/:id/:section" element={<CustomerPage />} />
        {/* a customer's server or Splunk, inside that customer's workspace (its one address). */}
        <Route path="/customers/:id/environment/:kind/:rid" element={<CustomerPage />} />
        <Route path="/telemetry" element={<TelemetryFleetPage />} />
        <Route path="/ingestion" element={<ForCustomer section="telemetry" mode="ingestion"><IngestionPage /></ForCustomer>} />
        <Route path="/ingestion/detail" element={<CustomerOnly section="telemetry" mode="ingestion" overview="/ingestion" />} />
        <Route path="/ingestion/capacity" element={<ForCustomer section="telemetry" mode="ingestion"><CapacityPage /></ForCustomer>} />
        <Route path="/telemetry/source/:customerId/:type/:name" element={<SourceDetailPage />} />
        <Route path="/workflows" element={<WorkflowsPage />} />
        <Route path="/workflows/servers" element={<ServersAccessPage />} />
        <Route path="/workflows/commands" element={<AllowedCommandsPage />} />
        <Route path="/workflows/integrations" element={<ApiIntegrationsPage />} />
        <Route path="/workflows/activity" element={<RunsApprovalsPage />} />
        <Route path="/workflows/:id" element={<WorkflowEditorPage />} />
        <Route path="/telemetry/matrix" element={<TelemetryFleetPage mode="matrix" />} />
        <Route path="/telemetry/history" element={<TelemetryFleetPage mode="history" />} />
        <Route path="/telemetry/blindspots" element={<ForCustomer section="telemetry" mode="blindspots"><BlindSpotsPage /></ForCustomer>} />
        <Route path="/splunk/forwarders" element={<ForCustomer section="environment"><ForwardersPage /></ForCustomer>} />
        <Route path="/aws" element={<AwsSection />} />
        <Route path="/aws/:tab" element={<AwsSection />} />
        <Route path="/aws/resource/:rowId" element={<AwsResourcePage />} />
        <Route path="/aws/investigate/:id" element={<AwsInvestigationV3 />} />
        <Route path="/telemetry/volume" element={<ForCustomer section="telemetry" mode="volume"><VolumeQualityPage /></ForCustomer>} />
        <Route path="/telemetry/delivery" element={<TelemetryFleetPage mode="delivery" />} />
        <Route path="/splunk" element={<ForCustomer section="environment"><EnvironmentsPage /></ForCustomer>} />
        <Route path="/splunk/performance" element={<ForCustomer section="environment"><ServerPerformancePage /></ForCustomer>} />
        <Route path="/splunk/diagnostics" element={<ForCustomer section="environment"><DiagnosticsPage /></ForCustomer>} />
        <Route path="/splunk/searches" element={<ForCustomer section="environment"><ScheduledSearchesPage /></ForCustomer>} />
        <Route path="/splunk/search" element={<SearchStudioPage />} />
        <Route path="/splunk/search/:view" element={<SearchStudioPage />} />
        <Route path="/splunk/config" element={<SplunkConfigPage />} />
        <Route path="/splunk/config/:view" element={<SplunkConfigPage />} />
        {/* Server workspace; the static /servers/files routes below still win over :id. */}
        <Route path="/servers" element={<ForCustomer section="environment"><ServersPage /></ForCustomer>} />
        <Route path="/servers/:id" element={<ServerWorkspacePage />} />
        <Route path="/servers/:id/:section" element={<ServerWorkspacePage />} />
        <Route path="/servers/files" element={<ServerFilesPage />} />
        <Route path="/servers/files/:view" element={<ServerFilesPage />} />
        {/* Environment recovery (ADR-0016): readiness of every server; one server's discovery and set-up. */}
        {/* Add connection (ADR-0021): the list, and one connection live. */}
        <Route path="/connect" element={<ConnectPage />} />
        <Route path="/connect/:id" element={<ConnectPage />} />
        <Route path="/recovery" element={<RecoveryPage />} />
        <Route path="/recovery/:id" element={<RecoveryPage />} />
        <Route path="/topology" element={<FleetPage />} />
        <Route path="/topology/architecture" element={<ForCustomer section="map"><ArchitecturePage /></ForCustomer>} />
        <Route path="/topology/relationships" element={<DependenciesPage />} />
        <Route path="/topology/impact" element={<ForCustomer section="map"><ImpactPage /></ForCustomer>} />
        <Route path="/topology/flow" element={<ForCustomer section="map"><FlowPage /></ForCustomer>} />
        <Route path="/topology/aws" element={<AwsNetworkPage />} />
        {/* One Splunk environment's workspace; its old address forwards. */}
        <Route path="/splunk/:id" element={<EnvironmentPage />} />
        <Route path="/infrastructure/:id" element={<ToSplunk />} />
        <Route path="/reports" element={<ReportsPage />} />
        <Route path="/settings/playbooks" element={<PlaybooksPage />} />
        {/* Change History: every change made in OpsX, recorded centrally; change requests keep their own pages. */}
        <Route path="/changes" element={<ForCustomer section="changes"><ChangeHistoryPage /></ForCustomer>} />
        <Route path="/changes/requests" element={<ForCustomer section="changes"><ChangesPage section="pending" /></ForCustomer>} />
        <Route path="/changes/scheduled" element={<ForCustomer section="changes" mode="scheduled"><ChangesPage section="scheduled" /></ForCustomer>} />
        <Route path="/changes/history" element={<ForCustomer section="changes" mode="history"><ChangesPage section="history" /></ForCustomer>} />
        <Route path="/changes/new" element={<ChangeShell page="form" />} />
        <Route path="/changes/:id" element={<ChangeShell page="detail" />} />
        <Route path="/changes/:id/edit" element={<ChangeShell page="form" />} />
        <Route path="/changes/decide/:token" element={<ChangeShell page="decide" />} />
        <Route path="/lab" element={<LabPage />} />
        <Route path="/settings/access" element={<AccessHubPage />} />
        <Route path="/connections" element={<OnboardingPage />} />
        <Route path="/connections/integrations" element={<IntegrationsPage />} />
        <Route path="/connections/notifications" element={<NotificationsPage />} />
        <Route path="/connections/manage" element={<ConnectionsPage />} />
        <Route path="/connections/baselines" element={<ForCustomer section="telemetry" mode="baselines"><BaselinesPage /></ForCustomer>} />
        <Route path="/account" element={<AccountPage />} />
        <Route path="/account/mail/callback" element={<MailCallback />} />
        {admin && <Route path="/admin/users" element={<UsersPage />} />}
        {admin && <Route path="/admin/email" element={<EmailSignInPage />} />}
        {lead && <Route path="/admin/audit" element={<AuditPage />} />}
        {lead && <Route path="/admin/platform" element={<PlatformPage />} />}
        <Route path="/:area" element={<Pending />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </AppShell>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <AuthProvider>
        <Routed />
      </AuthProvider>
    </BrowserRouter>
  </StrictMode>,
);
