import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Link, Route, Routes } from "react-router-dom";
import { AppShell } from "@/components/app-shell";
import { DataState } from "@/components/opsx/data-state";
import { Button } from "@/components/ui/button";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ApiError } from "@/lib/api";
import { ThemeProvider } from "@/lib/theme";
import { AREAS } from "@/nav";
import { ActivityPage } from "@/pages/activity";
import { AdminPage } from "@/pages/admin";
import { LoginPage, MfaEnrollPage, MfaVerifyPage, PasswordChangePage, SetupPage } from "@/pages/auth";
import { CommandCenterPage } from "@/pages/command-center";
import { CostPage } from "@/pages/cost";
import { CustomersPage } from "@/pages/customers";
import { ExplorerPage } from "@/pages/explorer";
import { MonitoringPage } from "@/pages/monitoring";
import { OperationsPage } from "@/pages/operations";
import { SecurityPage } from "@/pages/security";
import { BackupPage } from "@/pages/backup";
import { TopologyPage } from "@/pages/topology";
import { PlannedAreaPage } from "@/pages/planned";
import "./index.css";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      retry: (count, e) => !(e instanceof ApiError && e.status >= 400 && e.status < 500) && count < 2,
      refetchOnWindowFocus: true,
    },
  },
});

const BUILT: Record<string, React.ReactNode> = {
  command: <CommandCenterPage />,
  activity: <ActivityPage />,
  customers: <CustomersPage />,
  admin: <AdminPage />,
  explorer: <ExplorerPage />,
  monitoring: <MonitoringPage />,
  cost: <CostPage />,
  operations: <OperationsPage />,
  security: <SecurityPage />,
  topology: <TopologyPage />,
  backup: <BackupPage />,
};

function NotFound() {
  return (
    <DataState
      kind="empty"
      title="This page doesn't exist"
      action={
        <Button asChild variant="outline" size="sm">
          <Link to="/">Back to Command Center</Link>
        </Button>
      }
    >
      The address may be mistyped, or the page moved.
    </DataState>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <TooltipProvider delayDuration={300}>
          <BrowserRouter>
            <Routes>
              <Route path="/login" element={<LoginPage />} />
              <Route path="/setup" element={<SetupPage />} />
              <Route path="/auth/password" element={<PasswordChangePage />} />
              <Route path="/auth/mfa/enroll" element={<MfaEnrollPage />} />
              <Route path="/auth/mfa" element={<MfaVerifyPage />} />
              <Route element={<AppShell />}>
                {AREAS.map((a) => (
                  <Route
                    key={a.id}
                    path={a.path === "/" ? "/" : `${a.path}/*`}
                    element={BUILT[a.id] ?? <PlannedAreaPage area={a} />}
                  />
                ))}
                <Route path="*" element={<NotFound />} />
              </Route>
            </Routes>
          </BrowserRouter>
          <Toaster position="bottom-right" />
        </TooltipProvider>
      </QueryClientProvider>
    </ThemeProvider>
  </StrictMode>,
);
