import type {
  AwsConnectionRow,
  AwsDoctorReport,
  AwsSetupKit,
  CoverageRow,
  CoverageState,
  EnvironmentRow,
  LedgerRow,
  RegionRow,
} from "@opsx/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Plus, RefreshCw, Stethoscope } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { toast } from "sonner";
import { DataState } from "@/components/opsx/data-state";
import { JsonBlock } from "@/components/opsx/json-block";
import { Kpi, KpiRow, PageHeader } from "@/components/opsx/page";
import { OperatorRolesCard } from "@/pages/operations";
import { StatusText, type Tone } from "@/components/opsx/status";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { api, fieldErrors, messageOf } from "@/lib/api";
import { formatAgo } from "@/lib/format";
import { useCan } from "@/lib/session";

// AWS connections (Phase 2a): connect an AWS-account environment, deploy the generated role, run the doctor, then
// watch coverage, Region classes and OpsX's own API usage. Every number here was read or measured, never estimated
// without saying so.

export const CONN_TONE: Record<AwsConnectionRow["status"], { tone: Tone; word: string }> = {
  pending: { tone: "unknown", word: "Not verified" },
  ok: { tone: "ok", word: "Connected" },
  partial: { tone: "warn", word: "Partly readable" },
  failed: { tone: "bad", word: "Can't connect" },
};

const COV_TONE: Record<CoverageState, { tone: Tone; word: string }> = {
  complete: { tone: "ok", word: "Read" },
  partial: { tone: "warn", word: "Partly read" },
  denied: { tone: "bad", word: "Denied" },
  not_enabled: { tone: "unknown", word: "Not enabled" },
  not_supported: { tone: "unknown", word: "Not offered" },
  failed: { tone: "bad", word: "Failed" },
  budget_paused: { tone: "warn", word: "Budget pause" },
  never: { tone: "unknown", word: "Not read yet" },
};

const ACTIVITY_LABEL: Record<RegionRow["activity"], string> = {
  active: "Active · read at full rate",
  quiet: "Quiet · read less often",
  empty: "Empty · read twice a day",
  unknown: "Unknown · not fully read yet",
};

export function AwsConnectionsCard() {
  const can = useCan();
  const conns = useQuery({
    queryKey: ["aws-connections"],
    queryFn: () => api.get<AwsConnectionRow[]>("/aws/connections"),
  });
  const envs = useQuery({ queryKey: ["environments"], queryFn: () => api.get<EnvironmentRow[]>("/environments") });
  const connectable = (envs.data ?? []).filter(
    (e) =>
      e.kind === "aws_account" &&
      !conns.data?.some((c) => c.environment_id === e.id) &&
      can({ kind: "environment.manage", tenantId: e.tenant_id }),
  );
  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-4">
        <div className="space-y-1.5">
          <CardTitle>AWS connections</CardTitle>
          <CardDescription>
            Read-only: OpsX assumes a role you deploy, with an external ID unique to each connection. Every AWS call it
            makes is counted.
          </CardDescription>
        </div>
        {connectable.length > 0 && <ConnectDialog environments={connectable} />}
      </CardHeader>
      <CardContent>
        {conns.isLoading ? (
          <DataState kind="loading" rows={2} />
        ) : conns.error ? (
          <DataState kind="error" error={conns.error} onRetry={() => void conns.refetch()} />
        ) : !conns.data?.length ? (
          <DataState kind="not-connected" title="No AWS account connected">
            Add an environment of kind “AWS account”, then connect it here. OpsX reads nothing until its doctor passes.
          </DataState>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Environment</TableHead>
                <TableHead>Account</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="hidden md:table-cell text-right">Resources</TableHead>
                <TableHead className="hidden lg:table-cell text-right">AWS calls today</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {conns.data.map((c) => (
                <TableRow key={c.id}>
                  <TableCell>
                    <Link to={`/customers/aws/${c.id}`} className="font-medium underline-offset-4 hover:underline">
                      {c.environment_name}
                    </Link>
                    <div className="text-xs text-muted-foreground">{c.tenant_name}</div>
                  </TableCell>
                  <TableCell className="font-mono text-xs">{c.aws_account_id}</TableCell>
                  <TableCell>
                    <StatusText tone={CONN_TONE[c.status].tone}>{CONN_TONE[c.status].word}</StatusText>
                    <div className="text-xs text-muted-foreground">read {formatAgo(c.last_success)}</div>
                  </TableCell>
                  <TableCell className="hidden md:table-cell text-right tabular-nums">
                    {c.last_success ? c.resources : "—"}
                  </TableCell>
                  <TableCell className="hidden lg:table-cell text-right tabular-nums">
                    {c.calls_today}{" "}
                    <span className="text-xs text-muted-foreground">(est. ${Number(c.usd_today).toFixed(4)})</span>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

function ConnectDialog({ environments }: { environments: EnvironmentRow[] }) {
  const [open, setOpen] = useState(false);
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [envId, setEnvId] = useState(environments[0]?.id ?? "");
  const [mode, setMode] = useState<"list" | "all">("list");
  const env = environments.find((e) => e.id === envId);
  const create = useMutation({
    mutationFn: (b: Record<string, unknown>) => api.post<AwsConnectionRow>("/aws/connections", b),
    onSuccess: async (c) => {
      await qc.invalidateQueries({ queryKey: ["aws-connections"] });
      setOpen(false);
      navigate(`/customers/aws/${c.id}`);
    },
  });
  const errors = fieldErrors(create.error);
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const home = String(f.get("homeRegion")).trim();
    create.mutate({
      environmentId: envId,
      awsAccountId: String(f.get("awsAccountId")).trim(),
      roleName: String(f.get("roleName")).trim() || "OpsX-ReadOnly",
      homeRegion: home,
      regionMode: mode,
      regions:
        mode === "list"
          ? String(f.get("regions") ?? "")
              .split(/[\s,]+/)
              .filter(Boolean)
          : [],
    });
  };
  return (
    <Dialog open={open} onOpenChange={(o) => (setOpen(o), create.reset())}>
      <DialogTrigger asChild>
        <Button size="sm">
          <Plus /> Connect AWS
        </Button>
      </DialogTrigger>
      <DialogContent>
        <form onSubmit={submit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>Connect an AWS account</DialogTitle>
            <DialogDescription>
              No credentials are entered here. OpsX generates the role and external ID for your administrator to deploy.
            </DialogDescription>
          </DialogHeader>
          {create.error && !Object.keys(errors).length && (
            <p className="text-sm text-status-bad">{messageOf(create.error)}</p>
          )}
          <div className="grid gap-2">
            <Label>Environment</Label>
            <Select value={envId} onValueChange={setEnvId}>
              <SelectTrigger className="w-full" aria-label="Environment">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {environments.map((e) => (
                  <SelectItem key={e.id} value={e.id}>
                    {e.name} · {e.tenant_name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="grid gap-2">
              <Label htmlFor="acct">AWS account ID</Label>
              <Input
                id="acct"
                name="awsAccountId"
                required
                inputMode="numeric"
                pattern="\d{12}"
                defaultValue={/^\d{12}$/.test(env?.external_ref ?? "") ? env!.external_ref! : ""}
                key={envId}
                aria-invalid={!!errors.awsAccountId}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="role">Role name</Label>
              <Input id="role" name="roleName" defaultValue="OpsX-ReadOnly" />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="grid gap-2">
              <Label htmlFor="home">Home Region</Label>
              <Input
                id="home"
                name="homeRegion"
                required
                defaultValue="eu-north-1"
                aria-invalid={!!errors.homeRegion}
              />
            </div>
            <div className="grid gap-2">
              <Label>Regions read</Label>
              <Select value={mode} onValueChange={(v) => setMode(v as "list" | "all")}>
                <SelectTrigger className="w-full" aria-label="Regions read">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="list">Listed Regions</SelectItem>
                  <SelectItem value="all">All enabled Regions</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          {mode === "list" && (
            <div className="grid gap-2">
              <Label htmlFor="regions">Other Regions (optional)</Label>
              <Input id="regions" name="regions" placeholder="eu-west-1, us-east-1" />
              <p className="text-xs text-muted-foreground">
                The home Region is always read. Empty Regions are read twice a day only.
              </p>
            </div>
          )}
          <DialogFooter>
            <Button type="submit" disabled={create.isPending || !envId}>
              Create connection
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

interface Detail {
  connection: AwsConnectionRow;
  coverage: CoverageRow[];
  regions: RegionRow[];
  ledger: LedgerRow[];
  types: { type: string; region: string; n: number }[];
}

export function AwsConnectionPage() {
  const { id = "" } = useParams();
  const can = useCan();
  const qc = useQueryClient();
  const detail = useQuery({
    queryKey: ["aws-connection", id],
    queryFn: () => api.get<Detail>(`/aws/connections/${id}`),
    refetchInterval: 30_000,
  });
  const doctor = useMutation({
    mutationFn: () => api.post<AwsDoctorReport>(`/aws/connections/${id}/doctor`),
    onSuccess: async (r) => {
      toast[r.status === "failed" ? "error" : "success"](
        r.status === "ok"
          ? "Doctor passed: discovery started."
          : r.status === "partial"
            ? "Connected with gaps: see the doctor steps."
            : "Doctor failed: see the steps.",
      );
      await qc.invalidateQueries({ queryKey: ["aws-connection", id] });
      await qc.invalidateQueries({ queryKey: ["aws-setup", id] });
    },
    onError: (e) => toast.error(messageOf(e)),
  });
  const refresh = useMutation({
    mutationFn: () => api.post(`/aws/connections/${id}/refresh`),
    onSuccess: () => toast.success("Refresh queued: every collector reads again now."),
    onError: (e) => toast.error(messageOf(e)),
  });

  if (detail.isLoading) return <DataState kind="loading" rows={6} />;
  if (detail.error) return <DataState kind="error" error={detail.error} onRetry={() => void detail.refetch()} />;
  const d = detail.data!;
  const c = d.connection;
  const manage = can({ kind: "environment.manage", tenantId: c.tenant_id });
  const counts = d.coverage.reduce<Record<string, number>>((m, r) => ((m[r.state] = (m[r.state] ?? 0) + 1), m), {});
  const total = d.coverage.length;
  const readable = (counts.complete ?? 0) + (counts.partial ?? 0);
  const callsToday = c.calls_today;

  return (
    <>
      <Button asChild variant="ghost" size="sm" className="w-fit">
        <Link to="/customers">
          <ArrowLeft /> Customers & Integrations
        </Link>
      </Button>
      <PageHeader
        title={`${c.environment_name} · AWS ${c.aws_account_id}`}
        question="What can OpsX read in this account, how fresh is it, and what does reading it cost?"
        actions={
          <>
            {manage && (
              <Button variant="outline" onClick={() => doctor.mutate()} disabled={doctor.isPending}>
                <Stethoscope /> {doctor.isPending ? "Checking…" : "Run doctor"}
              </Button>
            )}
            {(c.status === "ok" || c.status === "partial") && (
              <Button onClick={() => refresh.mutate()} disabled={refresh.isPending}>
                <RefreshCw /> Refresh now
              </Button>
            )}
          </>
        }
      />
      <KpiRow>
        <Kpi
          label="Connection"
          value={
            <StatusText tone={CONN_TONE[c.status].tone} className="text-2xl">
              {CONN_TONE[c.status].word}
            </StatusText>
          }
          context={c.last_doctor_at ? `Doctor ${formatAgo(c.last_doctor_at)}` : "Doctor never run"}
        />
        <Kpi
          label="Coverage"
          value={total ? `${readable} of ${total}` : null}
          missingReason={
            c.status === "failed"
              ? "Nothing is read until the doctor passes: see its failed step"
              : "Run the doctor to list what OpsX will read"
          }
          context={`${counts.denied ?? 0} denied · ${counts.never ?? 0} not read yet · ${counts.not_enabled ?? 0} not enabled`}
        />
        <Kpi
          label="Resources"
          value={c.last_success ? c.resources : null}
          missingReason="Nothing read yet"
          context={`Last successful read ${formatAgo(c.last_success)}`}
        />
        <Kpi
          label="AWS calls today"
          value={callsToday}
          context={`Est. $${Number(c.usd_today).toFixed(4)} of $${Number(c.budget_usd_per_day).toFixed(2)} daily budget · ${c.budget_calls_per_day} call cap`}
        />
      </KpiRow>
      <Tabs defaultValue={c.status === "pending" || c.status === "failed" ? "setup" : "coverage"}>
        <TabsList>
          <TabsTrigger value="setup">Setup</TabsTrigger>
          <TabsTrigger value="doctor">Doctor</TabsTrigger>
          <TabsTrigger value="coverage">Coverage</TabsTrigger>
          <TabsTrigger value="regions">Regions</TabsTrigger>
          <TabsTrigger value="usage">API usage</TabsTrigger>
        </TabsList>
        <TabsContent value="setup" className="grid gap-6">
          <BillingSettings conn={c} manage={manage} />
          <SetupTab id={id} />
          <OperatorRolesCard connectionId={id} manage={manage} />
        </TabsContent>
        <TabsContent value="doctor">
          <DoctorTab report={c.last_doctor} />
        </TabsContent>
        <TabsContent value="coverage">
          <CoverageTab rows={d.coverage} types={d.types} />
        </TabsContent>
        <TabsContent value="regions">
          <RegionsTab rows={d.regions} />
        </TabsContent>
        <TabsContent value="usage">
          <UsageTab rows={d.ledger} />
        </TabsContent>
      </Tabs>
    </>
  );
}

function BillingSettings({ conn, manage }: { conn: AwsConnectionRow; manage: boolean }) {
  const qc = useQueryClient();
  const [cap, setCap] = useState(String(conn.ce_requests_per_day));
  const save = useMutation({
    mutationFn: (b: { billingEnabled?: boolean; ceRequestsPerDay?: number }) =>
      api.patch<AwsConnectionRow>(`/aws/connections/${conn.id}`, b),
    onSuccess: async (r) => {
      toast.success(
        r.billing_enabled
          ? "Cost reading is on. Redeploy the role template below: it now includes three billing read permissions."
          : "Cost reading is off. Its permissions can be removed from the role.",
      );
      await qc.invalidateQueries({ queryKey: ["aws-connection", conn.id] });
      await qc.invalidateQueries({ queryKey: ["aws-setup", conn.id] });
    },
    onError: (e) => toast.error(messageOf(e)),
  });
  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-4">
        <div className="space-y-1.5">
          <CardTitle className="flex items-center gap-2">
            Cost reading{" "}
            <StatusText tone={conn.billing_enabled ? "ok" : "unknown"}>
              {conn.billing_enabled ? "On" : "Off"}
            </StatusText>
          </CardTitle>
          <CardDescription>
            Reads daily cost, credits, AWS's forecast and budgets once a day. Needs ce:GetCostAndUsage,
            ce:GetCostForecast and budgets:ViewBudget. Cost Explorer charges $0.01 per request; OpsX never exceeds the
            daily cap.
            {conn.billing_refreshed_at ? ` Last read ${formatAgo(conn.billing_refreshed_at)}.` : ""}
          </CardDescription>
        </div>
        {manage && (
          <Button
            variant={conn.billing_enabled ? "outline" : "default"}
            disabled={save.isPending}
            onClick={() => save.mutate({ billingEnabled: !conn.billing_enabled })}
          >
            {conn.billing_enabled ? "Turn off" : "Turn on"}
          </Button>
        )}
      </CardHeader>
      {manage && conn.billing_enabled && (
        <CardContent>
          <form
            className="flex flex-wrap items-end gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              save.mutate({ ceRequestsPerDay: Number(cap) });
            }}
          >
            <div className="grid gap-2">
              <Label htmlFor="ce-cap">Cost Explorer requests per day</Label>
              <Input
                id="ce-cap"
                type="number"
                min={0}
                max={100}
                value={cap}
                onChange={(e) => setCap(e.target.value)}
                className="w-32"
              />
            </div>
            <Button
              type="submit"
              variant="outline"
              disabled={save.isPending || Number(cap) === conn.ce_requests_per_day}
            >
              Save cap
            </Button>
            <p className="text-xs text-muted-foreground">
              A daily refresh uses about 3 requests; the rest allows manual refreshes.
            </p>
          </form>
        </CardContent>
      )}
    </Card>
  );
}

function SetupTab({ id }: { id: string }) {
  const kit = useQuery({
    queryKey: ["aws-setup", id],
    queryFn: () => api.get<AwsSetupKit>(`/aws/connections/${id}/setup`),
  });
  if (kit.isLoading) return <DataState kind="loading" rows={4} />;
  if (kit.error) return <DataState kind="error" error={kit.error} />;
  const k = kit.data!;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Deploy the read-only role</CardTitle>
        <CardDescription>
          Your AWS administrator deploys this in account {k.roleArn.split(":")[4]}. OpsX never creates or changes it.
          Then run the doctor.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-6">
        <dl className="grid gap-2 text-sm sm:grid-cols-[10rem_1fr]">
          <dt className="text-muted-foreground">Role</dt>
          <dd className="font-mono text-xs break-all">{k.roleArn}</dd>
          <dt className="text-muted-foreground">External ID</dt>
          <dd className="font-mono text-xs break-all">{k.externalId}</dd>
          <dt className="text-muted-foreground">Trusted identity</dt>
          <dd className="font-mono text-xs break-all">{k.baseIdentity ?? "unknown until the doctor runs once"}</dd>
        </dl>
        {k.note && (
          <DataState kind="partial" title="One more step">
            {k.note}
          </DataState>
        )}
        {k.cloudFormation != null && (
          <JsonBlock
            title="CloudFormation template (role + policy)"
            value={k.cloudFormation}
            file="opsx-readonly-role.json"
          />
        )}
        {k.trustPolicy != null && (
          <JsonBlock title="Trust policy" value={k.trustPolicy} file="opsx-trust-policy.json" />
        )}
        <JsonBlock
          title="Permissions policy (generated, read-only)"
          value={k.permissionsPolicy}
          file="opsx-readonly-policy.json"
        />
      </CardContent>
    </Card>
  );
}

const STEP_TONE = { ok: "ok", warn: "warn", fail: "bad", skip: "unknown" } as const;

function DoctorTab({ report }: { report: AwsDoctorReport | null }) {
  if (!report)
    return (
      <Card>
        <CardContent>
          <DataState kind="empty" title="Doctor never run">
            Deploy the role, then run the doctor. It checks every step and names the fix.
          </DataState>
        </CardContent>
      </Card>
    );
  return (
    <Card>
      <CardHeader>
        <CardTitle>Connection doctor</CardTitle>
        <CardDescription>
          Checked {formatAgo(report.checkedAt)} · {report.identity ?? "role not assumed"}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="divide-y">
          {report.steps.map((s, i) => (
            <li key={`${s.name}-${i}`} className="grid gap-1 py-2.5">
              <div className="flex items-start justify-between gap-3">
                <span className="text-sm font-medium">{s.name}</span>
                <StatusText tone={STEP_TONE[s.state]}>
                  {s.state === "ok" ? "OK" : s.state === "warn" ? "Gap" : s.state === "fail" ? "Failed" : "Skipped"}
                </StatusText>
              </div>
              <p className="text-xs break-words text-muted-foreground">{s.detail}</p>
              {s.fix && <p className="text-xs">Fix: {s.fix}</p>}
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

function CoverageTab({ rows, types }: { rows: CoverageRow[]; types: Detail["types"] }) {
  if (!rows.length)
    return (
      <Card>
        <CardContent>
          <DataState kind="not-connected" title="Nothing to read yet">
            The coverage list appears once the doctor has run.
          </DataState>
        </CardContent>
      </Card>
    );
  const regions = [...new Set(rows.map((r) => r.region))];
  const byCollector = [...new Set(rows.map((r) => r.collector))];
  return (
    <div className="grid gap-6">
      <Card>
        <CardHeader>
          <CardTitle>Coverage</CardTitle>
          <CardDescription>
            Each collector in each Region. Denied and not enabled are unknowns, never zero.
          </CardDescription>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Collector</TableHead>
                {regions.map((r) => (
                  <TableHead key={r}>{r === "global" ? "Global" : r}</TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {byCollector.map((col) => (
                <TableRow key={col}>
                  <TableCell className="font-medium">{rows.find((r) => r.collector === col)?.title}</TableCell>
                  {regions.map((region) => {
                    const r = rows.find((x) => x.collector === col && x.region === region);
                    if (!r)
                      return (
                        <TableCell key={region} className="text-muted-foreground">
                          —
                        </TableCell>
                      );
                    const t = COV_TONE[r.state];
                    return (
                      <TableCell
                        key={region}
                        title={[r.missing_action && `Missing: ${r.missing_action}`, r.note, r.error]
                          .filter(Boolean)
                          .join("\n")}
                      >
                        <StatusText tone={t.tone}>
                          {t.word}
                          {r.count !== null && (r.state === "complete" || r.state === "partial") ? ` · ${r.count}` : ""}
                        </StatusText>
                        {r.missing_action && (
                          <div className="font-mono text-[11px] text-muted-foreground">{r.missing_action}</div>
                        )}
                      </TableCell>
                    );
                  })}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>What was found</CardTitle>
          <CardDescription>Resources by type and Region, from the last complete reads.</CardDescription>
        </CardHeader>
        <CardContent>
          {!types.length ? (
            <DataState kind="empty">No resource read yet.</DataState>
          ) : (
            <div className="flex flex-wrap gap-2">
              {types.map((t) => (
                <Badge key={`${t.type}-${t.region}`} variant="secondary" className="font-normal">
                  {t.type.replace(/_/g, " ")} · {t.region} · <span className="tabular-nums">{t.n}</span>
                </Badge>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function RegionsTab({ rows }: { rows: RegionRow[] }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Regions</CardTitle>
        <CardDescription>
          Empty Regions are read twice a day, quiet ones less often; a change makes a Region active again.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {!rows.length ? (
          <DataState kind="empty">Classified after the first full read.</DataState>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Region</TableHead>
                <TableHead>Class</TableHead>
                <TableHead className="text-right">Workload resources</TableHead>
                <TableHead>Last change seen</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.region}>
                  <TableCell className="font-mono text-xs">{r.region}</TableCell>
                  <TableCell>{ACTIVITY_LABEL[r.activity]}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.workload_count ?? "—"}</TableCell>
                  <TableCell className="text-muted-foreground">
                    {r.last_change_at ? formatAgo(r.last_change_at) : "none seen"}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

function UsageTab({ rows }: { rows: LedgerRow[] }) {
  const days = [...new Set(rows.map((r) => r.day))];
  const total = rows.reduce((s, r) => s + r.calls, 0);
  const usd = rows.reduce((s, r) => s + Number(r.est_usd), 0);
  return (
    <Card>
      <CardHeader>
        <CardTitle>OpsX's own AWS API usage</CardTitle>
        <CardDescription>
          Measured: every call OpsX made in the last 7 days ({total} calls, est. ${usd.toFixed(4)}). Prices are AWS list
          prices per call; logging costs these calls cause in your account (CloudTrail copies, GuardDuty) are not
          included.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {!rows.length ? (
          <DataState kind="empty">No AWS call made yet.</DataState>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Day (UTC)</TableHead>
                <TableHead>Call</TableHead>
                <TableHead className="text-right">Calls</TableHead>
                <TableHead className="hidden md:table-cell text-right">Errors</TableHead>
                <TableHead className="text-right">Est. cost</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.slice(0, 60).map((r) => (
                <TableRow key={`${r.day}-${r.service}-${r.operation}`}>
                  <TableCell className="whitespace-nowrap">{r.day === days[0] ? "Today" : r.day}</TableCell>
                  <TableCell className="font-mono text-xs">
                    {r.service}:{r.operation}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{r.calls}</TableCell>
                  <TableCell className="hidden md:table-cell text-right tabular-nums">{r.errors}</TableCell>
                  <TableCell className="text-right tabular-nums">${Number(r.est_usd).toFixed(4)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}
