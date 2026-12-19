import type { MonitoringSummary } from "@opsx/contracts";
import { useQuery } from "@tanstack/react-query";
import { PlugZap } from "lucide-react";
import { Link } from "react-router-dom";
import { DataState } from "@/components/opsx/data-state";
import { CONDITION, ConditionText, EvidenceText } from "@/components/opsx/health";
import { Kpi, KpiRow, PageHeader } from "@/components/opsx/page";
import { StatusText } from "@/components/opsx/status";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api } from "@/lib/api";
import { formatAgo } from "@/lib/format";
import { resourceHref } from "@/pages/explorer";

// Monitoring & Health (Phase 2b): every EC2 instance OpsX reads, worst first, with condition and evidence quality as
// separate answers. Unknown is shown, never folded into healthy.

export function MonitoringPage() {
  const m = useQuery({
    queryKey: ["monitoring"],
    queryFn: () => api.get<MonitoringSummary>("/aws/monitoring"),
    refetchInterval: 60_000,
  });
  const header = <PageHeader title="Monitoring & Health" question="Is it healthy, and is the evidence fresh?" />;
  if (m.isLoading)
    return (
      <>
        {header}
        <DataState kind="loading" rows={6} />
      </>
    );
  if (m.error)
    return (
      <>
        {header}
        <DataState kind="error" error={m.error} onRetry={() => void m.refetch()} />
      </>
    );
  const d = m.data!;
  if (d.connections === 0)
    return (
      <>
        {header}
        <DataState
          kind="not-connected"
          title="Nothing is monitored yet"
          action={
            <Button asChild variant="outline" size="sm">
              <Link to="/customers">
                <PlugZap /> Connect an account
              </Link>
            </Button>
          }
        >
          OpsX judges health only from evidence it reads. With no AWS account connected, nothing is shown as healthy.
        </DataState>
      </>
    );
  const total = d.instances.length;
  return (
    <>
      {header}
      <KpiRow>
        <Kpi label="Broken" value={d.counts.broken} context="impaired status checks" />
        <Kpi label="Degraded" value={d.counts.degraded} context="scheduled events or alarms in ALARM" />
        <Kpi label="Unknown" value={d.counts.unknown} context="no fresh evidence: not judged healthy" />
        <Kpi
          label="Healthy"
          value={`${d.counts.healthy} of ${total}`}
          context={`${d.counts.not_running} not running`}
        />
      </KpiRow>
      <Card>
        <CardHeader>
          <CardTitle>EC2 instances</CardTitle>
          <CardDescription>
            Worst first. Status checks are read every 5 minutes in active Regions; older than 15 minutes is stale.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {!total ? (
            <DataState kind="empty" title="No EC2 instance read">
              The connected accounts have no instance in the Regions OpsX reads, or discovery hasn't completed yet.
            </DataState>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Instance</TableHead>
                  <TableHead>Condition</TableHead>
                  <TableHead className="hidden lg:table-cell">Why</TableHead>
                  <TableHead className="hidden md:table-cell">Customer</TableHead>
                  <TableHead className="hidden md:table-cell">Read</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {d.instances.map((i) => (
                  <TableRow key={`${i.connection_id}|${i.resource_id}`}>
                    <TableCell className="max-w-64">
                      <Link
                        to={resourceHref({
                          connection_id: i.connection_id,
                          region: i.region,
                          type: "ec2_instance",
                          resource_id: i.resource_id,
                        })}
                        className="block truncate font-medium hover:underline"
                      >
                        {i.name ?? i.resource_id}
                      </Link>
                      <div className="truncate font-mono text-xs text-muted-foreground">
                        {i.resource_id} · {i.instance_type ?? "?"} · {i.region}
                      </div>
                    </TableCell>
                    <TableCell>
                      <ConditionText condition={i.health.condition} />
                      <div>
                        <EvidenceText evidence={i.health.evidence} />
                      </div>
                    </TableCell>
                    <TableCell className="hidden max-w-96 text-sm text-muted-foreground lg:table-cell">
                      {i.health.reasons[0]}
                    </TableCell>
                    <TableCell className="hidden md:table-cell">
                      {i.tenant_name}
                      <div className="text-xs text-muted-foreground">{i.environment_name}</div>
                    </TableCell>
                    <TableCell className="hidden whitespace-nowrap text-muted-foreground md:table-cell">
                      {formatAgo(i.health.readAt)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>CloudWatch alarms not OK</CardTitle>
          <CardDescription>Your own alarm definitions, in the state AWS last reported.</CardDescription>
        </CardHeader>
        <CardContent>
          {!d.alarms.length ? (
            <DataState kind="empty" title="No alarm out of OK">
              Every alarm OpsX read is OK, or none is defined. Alarms are read with the rest of discovery.
            </DataState>
          ) : (
            <ul className="divide-y">
              {d.alarms.map((a) => (
                <li key={`${a.connection_id}|${a.region}|${a.name}`} className="grid gap-1 py-2.5">
                  <div className="flex items-start justify-between gap-3">
                    <span className="font-medium">{a.name}</span>
                    <StatusText tone={a.state === "ALARM" ? "bad" : "unknown"}>
                      {a.state === "ALARM" ? "In alarm" : "Insufficient data"}
                    </StatusText>
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {a.region}
                    {a.since ? ` · since ${formatAgo(a.since)}` : ""}
                    {a.reason ? ` · ${a.reason}` : ""}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
      <p className="text-xs text-muted-foreground">
        Conditions:{" "}
        {Object.values(CONDITION)
          .map((c) => c.word)
          .join(" · ")}
        . A condition is only given with fresh evidence.
      </p>
    </>
  );
}
