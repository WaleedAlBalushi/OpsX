import {
  AWS_TYPE_LABEL,
  type ConnectionChoice,
  type IndicatorView,
  type SecurityOverview,
  type SecurityRow,
} from "@opsx/contracts";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { DataState } from "@/components/opsx/data-state";
import { Kpi, KpiRow, PageHeader } from "@/components/opsx/page";
import { StatusText, type Tone } from "@/components/opsx/status";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { api } from "@/lib/api";
import { formatAgo } from "@/lib/format";
import { resourceHref } from "@/pages/explorer";
import { useState } from "react";

// Security & IAM (Phase 3c): what is exposed or over-privileged, and who can do what. Every item is a configuration
// OpsX read, cited; nothing claims effective access or exploitation. What OpsX couldn't read is listed, never zero.

const label = (t: string) => AWS_TYPE_LABEL[t] ?? t.replace(/_/g, " ");
const SEV_TONE: Record<string, Tone> = { high: "bad", critical: "bad", medium: "warn", low: "info", info: "unknown" };

export function ConnectionPicker({
  connections,
  value,
  onChange,
}: {
  connections: ConnectionChoice[];
  value: string | null;
  onChange: (id: string) => void;
}) {
  if (connections.length < 2) return null;
  return (
    <Select value={value ?? undefined} onValueChange={onChange}>
      <SelectTrigger className="w-72 max-w-full" aria-label="AWS account">
        <SelectValue placeholder="AWS account" />
      </SelectTrigger>
      <SelectContent>
        {connections.map((c) => (
          <SelectItem key={c.id} value={c.id}>
            {c.tenant_name} · {c.environment_name} ({c.aws_account_id})
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function SecurityPage() {
  const [connection, setConnection] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ["security", connection],
    queryFn: () => api.get<SecurityOverview>(`/aws/security${connection ? `?connection=${connection}` : ""}`),
    refetchInterval: 60_000,
  });
  const header = (
    <PageHeader
      title="Security & IAM"
      question="What is exposed or over-privileged, and who can do what?"
      actions={
        q.data && (
          <ConnectionPicker connections={q.data.connections} value={q.data.connectionId} onChange={setConnection} />
        )
      }
    />
  );
  if (q.isLoading)
    return (
      <>
        {header}
        <DataState kind="loading" rows={6} />
      </>
    );
  if (q.error)
    return (
      <>
        {header}
        <DataState kind="error" error={q.error} onRetry={() => void q.refetch()} />
      </>
    );
  const d = q.data!;
  if (!d.connectionId)
    return (
      <>
        {header}
        <DataState kind="not-connected" title="No AWS account is connected">
          Connect one in Customers & Integrations. OpsX shows only what it has read, so nothing here means nothing read,
          not nothing wrong.
        </DataState>
      </>
    );
  const gaps = d.coverage.filter((c) => c.state !== "complete");
  const high = d.exposure.filter((x) => x.severity === "high").length;
  const sev = (r: SecurityRow) => String(r.config.severity ?? "").toLowerCase();
  const urgent = d.findings.filter((f) => ["high", "critical"].includes(sev(f))).length;
  const trails = d.posture.filter((p) => p.type === "cloudtrail_trail");
  const users = d.identities.filter((r) => r.type === "iam_user").length;
  const roles = d.identities.filter((r) => r.type === "iam_role").length;
  const neverRead = !d.coverage.some((c) => c.last_success);
  // A count is shown only when the read behind it succeeded at least once; otherwise "not read", never 0.
  const read = (...collectors: string[]) => d.coverage.some((c) => collectors.includes(c.collector) && c.last_success);
  const findingsRead = read(
    "guardduty.findings",
    "securityhub.findings",
    "inspector.findings",
    "accessanalyzer.findings",
  );
  return (
    <>
      {header}
      {gaps.length > 0 && (
        <DataState kind="partial" title={`${gaps.length} security read(s) not complete`}>
          {neverRead
            ? "Nothing on this page has been read yet: run the connection doctor, and redeploy the read-only role from the Setup tab (it now includes the security reads)."
            : "Missing reads mean unknown, not clean. See the Coverage tab for each one and the permission it needs."}
        </DataState>
      )}
      <KpiRow>
        <Kpi
          label="Exposure"
          value={neverRead ? null : `${high} high`}
          missingReason="Not read yet"
          context={`${d.exposure.length} indicator(s) from configuration OpsX read`}
        />
        <Kpi
          label="AWS findings"
          value={findingsRead ? `${urgent} high` : null}
          missingReason="No finding service read yet (see Coverage)"
          context={`${d.findings.length} open finding(s) from GuardDuty, Security Hub, Inspector, Access Analyzer`}
        />
        <Kpi
          label="Identities"
          value={read("iam.authorization") ? `${users} users · ${roles} roles` : null}
          missingReason="IAM not read yet (see Coverage)"
          context="IAM, as AWS reports it"
        />
        <Kpi
          label="CloudTrail trails"
          value={read("cloudtrail.trails") ? trails.length : null}
          missingReason="Trails not read yet (see Coverage)"
          context={
            d.readAt
              ? `Last read ${formatAgo(d.readAt)}`
              : "Event history (90 days) exists without a trail; a trail keeps it longer"
          }
        />
      </KpiRow>
      <Tabs defaultValue="exposure">
        <TabsList className="h-auto flex-wrap">
          <TabsTrigger value="exposure">Exposure ({d.exposure.length})</TabsTrigger>
          <TabsTrigger value="findings">AWS findings ({d.findings.length})</TabsTrigger>
          <TabsTrigger value="identities">Identities ({d.identities.length})</TabsTrigger>
          <TabsTrigger value="posture">Posture ({d.posture.length})</TabsTrigger>
          <TabsTrigger value="coverage">
            Coverage{gaps.length ? ` (${gaps.length} ${gaps.length === 1 ? "gap" : "gaps"})` : ""}
          </TabsTrigger>
        </TabsList>
        <TabsContent value="exposure">
          <ExposureList items={d.exposure} connectionId={d.connectionId} />
        </TabsContent>
        <TabsContent value="findings">
          <RowsTable
            rows={d.findings}
            connectionId={d.connectionId}
            empty="No open finding read. If GuardDuty, Security Hub or Inspector aren't enabled, the Coverage tab says so."
            severity
          />
        </TabsContent>
        <TabsContent value="identities">
          <RowsTable rows={d.identities} connectionId={d.connectionId} empty="No IAM identity read yet." />
        </TabsContent>
        <TabsContent value="posture">
          <RowsTable
            rows={d.posture}
            connectionId={d.connectionId}
            empty="No trail, Config recorder, KMS key, WAF ACL or bucket security setting read yet."
          />
        </TabsContent>
        <TabsContent value="coverage">
          <Card className="py-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Read</TableHead>
                  <TableHead>Region</TableHead>
                  <TableHead>State</TableHead>
                  <TableHead className="hidden md:table-cell">Last good read</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {d.coverage.map((c) => (
                  <TableRow key={`${c.collector}|${c.region}`}>
                    <TableCell>{c.title}</TableCell>
                    <TableCell>{c.region}</TableCell>
                    <TableCell>
                      <StatusText
                        tone={
                          c.state === "complete"
                            ? "ok"
                            : c.state === "denied" || c.state === "failed"
                              ? "bad"
                              : "unknown"
                        }
                      >
                        {c.state.replace(/_/g, " ")}
                        {c.missing_action ? ` · needs ${c.missing_action}` : ""}
                      </StatusText>
                    </TableCell>
                    <TableCell className="hidden text-sm text-muted-foreground md:table-cell">
                      {formatAgo(c.last_success)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>
        </TabsContent>
      </Tabs>
    </>
  );
}

function ExposureList({ items, connectionId }: { items: IndicatorView[]; connectionId: string }) {
  if (!items.length)
    return (
      <DataState kind="empty" title="No exposure indicator">
        Nothing in the configuration OpsX read matches an exposure rule. This covers what was read only; see Coverage
        for what wasn't.
      </DataState>
    );
  return (
    <div className="grid gap-3">
      {items.map((x) => (
        <Card key={x.id} className="gap-3 py-4">
          <CardHeader>
            <CardTitle className="flex flex-wrap items-center gap-2 text-base">
              <StatusText tone={SEV_TONE[x.severity] ?? "unknown"}>{x.severity}</StatusText> {x.title}
            </CardTitle>
            {x.resource && (
              <CardDescription>
                <Link
                  className="underline"
                  to={resourceHref({
                    connection_id: connectionId,
                    region: x.resource.region,
                    type: x.resource.type,
                    resource_id: x.resource.id,
                  })}
                >
                  {x.resource.name}
                </Link>{" "}
                · {label(x.resource.type)} · {x.resource.region}
              </CardDescription>
            )}
          </CardHeader>
          <CardContent className="grid gap-2 text-sm">
            <ul className="grid gap-1">
              {x.evidence.map((e, i) => (
                <li key={i} className="break-words">
                  <span className="font-mono text-xs">{e.source}</span>{" "}
                  <span className="text-muted-foreground">· {e.detail}</span>
                </li>
              ))}
            </ul>
            <p className="text-xs text-muted-foreground">What this doesn't prove: {x.limits}</p>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

function RowsTable({
  rows,
  connectionId,
  empty,
  severity,
}: {
  rows: SecurityRow[];
  connectionId: string;
  empty: string;
  severity?: boolean;
}) {
  if (!rows.length) return <DataState kind="empty">{empty}</DataState>;
  return (
    <Card className="py-0">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Name</TableHead>
            <TableHead className="hidden md:table-cell">Kind</TableHead>
            <TableHead>{severity ? "Severity" : "State"}</TableHead>
            <TableHead className="hidden lg:table-cell">Read</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r) => {
            const s = String(r.config.severity ?? "").toLowerCase();
            return (
              <TableRow key={`${r.type}|${r.region}|${r.resource_id}`}>
                <TableCell className="max-w-[28rem]">
                  <Link
                    className="font-medium hover:underline"
                    to={resourceHref({
                      connection_id: connectionId,
                      region: r.region,
                      type: r.type,
                      resource_id: r.resource_id,
                    })}
                  >
                    {r.name ?? r.resource_id}
                  </Link>
                  <details className="text-xs text-muted-foreground">
                    <summary className="cursor-pointer">Configuration read</summary>
                    <pre className="mt-1 max-h-60 overflow-auto rounded bg-muted/50 p-2 font-mono whitespace-pre-wrap">
                      {JSON.stringify(r.config, null, 2)}
                    </pre>
                  </details>
                </TableCell>
                <TableCell className="hidden md:table-cell">
                  <Badge variant="secondary" className="font-normal">
                    {label(r.type)}
                  </Badge>
                  <div className="text-xs text-muted-foreground">{r.region}</div>
                </TableCell>
                <TableCell>
                  {severity ? (
                    <StatusText tone={SEV_TONE[s] ?? "unknown"}>{s || "not given"}</StatusText>
                  ) : (
                    (r.state ?? "—")
                  )}
                </TableCell>
                <TableCell className="hidden text-sm text-muted-foreground lg:table-cell">
                  {formatAgo(r.observed_at)}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </Card>
  );
}
