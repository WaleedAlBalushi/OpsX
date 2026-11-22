import { Navigate, Outlet, useLocation } from "react-router-dom";
import { AppSidebar } from "@/components/app-sidebar";
import { DataState } from "@/components/opsx/data-state";
import { SiteHeader } from "@/components/site-header";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { ScopeProvider, useMe } from "@/lib/session";

const STAGE_ROUTE = {
  password_change: "/auth/password",
  mfa_enroll: "/auth/mfa/enroll",
  mfa_verify: "/auth/mfa",
} as const;

/** Signed-in layout: shadcn dashboard shell (inset sidebar + header). Sends unfinished sign-ins to their step. */
export function AppShell() {
  const { data: me, isLoading, error, refetch } = useMe();
  const location = useLocation();
  if (isLoading)
    return (
      <div className="p-8">
        <DataState kind="loading" rows={4} />
      </div>
    );
  if (error)
    return (
      <div className="p-8">
        <DataState kind="error" error={error} onRetry={() => void refetch()} />
      </div>
    );
  if (!me) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  if (me.stage !== "full") return <Navigate to={STAGE_ROUTE[me.stage]} replace />;

  return (
    <ScopeProvider>
      <SidebarProvider
        // Half-screen windows start with the sidebar collapsed to icons (docs/05-ui-specification.md §7).
        defaultOpen={window.innerWidth >= 1100}
        style={{ "--sidebar-width": "16rem", "--header-height": "3.25rem" } as React.CSSProperties}
      >
        <AppSidebar me={me} />
        <SidebarInset>
          <SiteHeader me={me} />
          <main id="main" className="@container/main flex flex-1 flex-col gap-6 p-4 lg:p-6">
            <Outlet />
          </main>
        </SidebarInset>
      </SidebarProvider>
    </ScopeProvider>
  );
}
