import type { EnvironmentRow, HealthReport, TenantRow, VerificationRun } from "@opsx/contracts";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, PlugZap } from "lucide-react";
import { Link } from "react-router-dom";
import { DataState } from "@/components/opsx/data-state";
import { Kpi, KpiRow, PageHeader } from "@/components/opsx/page";
import { StatusText } from "@/components/opsx/status";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { api } from "@/lib/api";
import { formatAgo } from "@/lib/format";
import { AREAS } from "@/nav";

// Phase 1 Command Center: only facts OpsX actually has (customers, environments, evidence, its own health).
// No environment is connected yet, so infrastructure status is "not connected", never a green tile.

export function CommandCenterPage() {
  const tenants = useQuery({ queryKey: ["tenants"], queryFn: () => api.get<TenantRow[]>("/tenants") });
  const envs = useQuery({ queryKey: ["environments"], queryFn: () => api.get<EnvironmentRow[]>("/environments") });
  const runs = useQuery({ queryKey: ["verifications"], queryFn: () => api.get<VerificationRun[]>("/evidence/verifications") });
  const health = useQuery({ queryKey: ["health"], queryFn: () => api.get<HealthReport>("/health") });
  const lastRun = runs.data?.[0];
  const connected = envs.data?.filter((e) => e.connected).length ?? null;

  return (
    <>
      <PageHeader
        title="Command Center"
        question="What needs me now, across every customer, and what can't OpsX see?"
      />
      <KpiRow>
        <Kpi
          label="Customers"
          value={tenants.data ? tenants.data.length : null}
          missingReason={tenants.error ? "Couldn't load customers" : "Loading…"}
          context={tenants.data?.length ? `${tenants.data.filter((t) => t.status === "active").length} active` : "None added yet"}
        />
        <Kpi
          label="Environments connected"
          value={envs.data ? `${connected} of ${envs.data.length}` : null}
          missingReason={envs.error ? "Couldn't load environments" : "Loading…"}
          context="Connections to AWS and servers arrive in Phase 2"
        />
        <Kpi
          label="Evidence chains"
          value={
            lastRun ? (
              lastRun.status === "running" ? (
                <StatusText tone="running">Verifying</StatusText>
              ) : lastRun.status === "completed" && lastRun.broken_chains === 0 ? (
                <StatusText tone="ok" className="text-2xl">Intact</StatusText>
              ) : (
                <StatusText tone="bad" className="text-2xl">Check</StatusText>
              )
            ) : null
          }
          missingReason={runs.error ? "Couldn't load verifications" : "Not verified yet: start a run in Activity & Evidence"}
          context={lastRun ? `Last run ${formatAgo(lastRun.started_at)} · ${lastRun.events_checked} events` : ""}
        />
        <Kpi
          label="OpsX platform"
          value={
            health.data ? (
              <StatusText tone={health.data.status === "ok" ? "ok" : "warn"} className="text-2xl">
                {health.data.status === "ok" ? "Healthy" : "Degraded"}
              </StatusText>
            ) : null
          }
          missingReason={health.error ? "Health check failed" : "Checking…"}
          context={health.data ? health.data.checks.filter((c) => !c.ok).map((c) => c.name).join(", ") || "Database, job service and worker OK" : ""}
        />
      </KpiRow>

      <Card>
        <CardHeader>
          <CardTitle>Infrastructure attention queue</CardTitle>
          <CardDescription>Findings from monitoring, security and recovery, one item per root cause.</CardDescription>
        </CardHeader>
        <CardContent>
          <DataState
            kind="not-connected"
            title="No environment is connected yet"
            action={
              <Button asChild variant="outline" size="sm">
                <Link to="/customers">
                  <PlugZap /> Customers & environments
                </Link>
              </Button>
            }
          >
            OpsX shows findings only from evidence it has read. Until an environment is connected (AWS in Phase 2),
            there is nothing to judge, so nothing is shown as healthy.
          </DataState>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>What is built and what is planned</CardTitle>
          <CardDescription>Every area of OpsX Next and the phase that delivers it.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {AREAS.map((a) => (
            <Link
              key={a.id}
              to={a.path}
              className="group flex items-center gap-3 rounded-lg border p-3 transition-colors hover:bg-accent focus-visible:outline-2"
            >
              <a.icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium">{a.title}</div>
                <div className="text-xs text-muted-foreground">{a.built ? "Built in Phase 1" : `Planned · Phase ${a.phase}`}</div>
              </div>
              <ArrowRight className="size-4 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" aria-hidden />
            </Link>
          ))}
        </CardContent>
      </Card>
    </>
  );
}
