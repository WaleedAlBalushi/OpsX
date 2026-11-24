import {
  CLASSIFICATIONS,
  ENVIRONMENT_KIND_LABEL,
  ENVIRONMENT_KINDS,
  type AwsConnectionRow,
  type EnvironmentRow,
  type TenantRow,
} from "@opsx/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link, Route, Routes } from "react-router-dom";
import { toast } from "sonner";
import { AwsConnectionPage, AwsConnectionsCard, CONN_TONE } from "@/pages/aws-connection";
import { DataState } from "@/components/opsx/data-state";
import { PageHeader } from "@/components/opsx/page";
import { StatusText } from "@/components/opsx/status";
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
import { api, fieldErrors, messageOf } from "@/lib/api";
import { formatTime } from "@/lib/format";
import { useCan, useMe } from "@/lib/session";

const CLASS_LABEL = { production: "Production", non_production: "Non-production", lab: "Lab" } as const;

export function CustomersPage() {
  return (
    <Routes>
      <Route index element={<CustomersOverview />} />
      <Route path="aws/:id" element={<AwsConnectionPage />} />
    </Routes>
  );
}

function CustomersOverview() {
  const can = useCan();
  const tenants = useQuery({ queryKey: ["tenants"], queryFn: () => api.get<TenantRow[]>("/tenants") });
  const envs = useQuery({ queryKey: ["environments"], queryFn: () => api.get<EnvironmentRow[]>("/environments") });
  const conns = useQuery({
    queryKey: ["aws-connections"],
    queryFn: () => api.get<AwsConnectionRow[]>("/aws/connections"),
  });
  const manageableTenants = (tenants.data ?? []).filter((t) => can({ kind: "environment.manage", tenantId: t.id }));

  return (
    <>
      <PageHeader
        title="Customers & Integrations"
        question="Which customers and environments do we run, and are they connected?"
        actions={can({ kind: "tenant.create" }) && <NewTenantDialog />}
      />

      <Card>
        <CardHeader>
          <CardTitle>Customers</CardTitle>
          <CardDescription>
            Each customer is an isolated tenant: its data, evidence and permissions never mix with another's.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {tenants.isLoading ? (
            <DataState kind="loading" />
          ) : tenants.error ? (
            <DataState kind="error" error={tenants.error} onRetry={() => void tenants.refetch()} />
          ) : !tenants.data?.length ? (
            <DataState kind="empty" title="No customers yet">
              {can({ kind: "tenant.create" })
                ? "Add the first customer to start organizing environments and evidence."
                : "No customer is assigned to you yet. Ask a Platform Admin for access."}
            </DataState>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Name</TableHead>
                  <TableHead>Slug</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Environments</TableHead>
                  <TableHead className="hidden md:table-cell">Added</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {tenants.data.map((t) => (
                  <TableRow key={t.id}>
                    <TableCell className="font-medium">{t.name}</TableCell>
                    <TableCell className="font-mono text-xs">{t.slug}</TableCell>
                    <TableCell>
                      <StatusText tone={t.status === "active" ? "ok" : "warn"}>
                        {t.status === "active" ? "Active" : "Suspended"}
                      </StatusText>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{t.environments}</TableCell>
                    <TableCell className="hidden text-muted-foreground md:table-cell">
                      {formatTime(t.created_at)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-start justify-between gap-4">
          <div className="space-y-1.5">
            <CardTitle>Environments</CardTitle>
            <CardDescription>
              AWS accounts, Azure subscriptions, on-premises sites and shared platforms. AWS accounts connect below;
              other kinds connect in later phases.
            </CardDescription>
          </div>
          {manageableTenants.length > 0 && <NewEnvironmentDialog tenants={manageableTenants} />}
        </CardHeader>
        <CardContent>
          {envs.isLoading ? (
            <DataState kind="loading" />
          ) : envs.error ? (
            <DataState kind="error" error={envs.error} onRetry={() => void envs.refetch()} />
          ) : !envs.data?.length ? (
            <DataState kind="empty" title="No environments yet">
              Register where each customer's workloads run. OpsX reads nothing from an environment until it is
              connected.
            </DataState>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Environment</TableHead>
                  <TableHead>Customer</TableHead>
                  <TableHead>Kind</TableHead>
                  <TableHead>Class</TableHead>
                  <TableHead>Connection</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {envs.data.map((e) => (
                  <TableRow key={e.id}>
                    <TableCell>
                      <div className="font-medium">{e.name}</div>
                      {e.external_ref && (
                        <div className="font-mono text-xs text-muted-foreground">{e.external_ref}</div>
                      )}
                    </TableCell>
                    <TableCell>{e.tenant_name}</TableCell>
                    <TableCell>{ENVIRONMENT_KIND_LABEL[e.kind]}</TableCell>
                    <TableCell>
                      <Badge variant={e.classification === "production" ? "default" : "secondary"}>
                        {CLASS_LABEL[e.classification]}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <ConnectionCell env={e} conns={conns.data ?? []} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <AwsConnectionsCard />
    </>
  );
}

function ConnectionCell({ env, conns }: { env: EnvironmentRow; conns: AwsConnectionRow[] }) {
  const c = conns.find((x) => x.environment_id === env.id);
  if (!c) return <StatusText tone="unknown">Not connected</StatusText>;
  return (
    <Link to={`/customers/aws/${c.id}`} className="hover:underline">
      <StatusText tone={CONN_TONE[c.status].tone}>{CONN_TONE[c.status].word}</StatusText>
    </Link>
  );
}

function NewTenantDialog() {
  const [open, setOpen] = useState(false);
  const qc = useQueryClient();
  const create = useMutation({
    mutationFn: (b: { name: string; slug: string }) => api.post<TenantRow>("/tenants", b),
    onSuccess: async (t) => {
      toast.success(`Customer ${t.name} added`);
      setOpen(false);
      await qc.invalidateQueries();
    },
  });
  const errors = fieldErrors(create.error);
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    create.mutate({ name: String(f.get("name")), slug: String(f.get("slug")) });
  };
  return (
    <Dialog open={open} onOpenChange={(o) => (setOpen(o), create.reset())}>
      <DialogTrigger asChild>
        <Button>
          <Plus /> Add customer
        </Button>
      </DialogTrigger>
      <DialogContent>
        <form onSubmit={submit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>Add customer</DialogTitle>
            <DialogDescription>A new isolated tenant. You can grant people access to it afterwards.</DialogDescription>
          </DialogHeader>
          {create.error && !Object.keys(errors).length && (
            <p className="text-sm text-status-bad">{messageOf(create.error)}</p>
          )}
          <div className="grid gap-2">
            <Label htmlFor="t-name">Name</Label>
            <Input id="t-name" name="name" required aria-invalid={!!errors.name} />
            {errors.name && <p className="text-sm text-status-bad">{errors.name}</p>}
          </div>
          <div className="grid gap-2">
            <Label htmlFor="t-slug">Short ID</Label>
            <Input
              id="t-slug"
              name="slug"
              required
              pattern="[a-z0-9][a-z0-9-]*[a-z0-9]"
              placeholder="aster-finance"
              aria-invalid={!!errors.slug}
            />
            <p className="text-xs text-muted-foreground">
              {errors.slug ?? "Lower-case letters, digits and dashes. Used in storage paths; can't change later."}
            </p>
          </div>
          <DialogFooter>
            <Button type="submit" disabled={create.isPending}>
              Add customer
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function NewEnvironmentDialog({ tenants }: { tenants: TenantRow[] }) {
  const [open, setOpen] = useState(false);
  const { data: me } = useMe();
  const qc = useQueryClient();
  const [tenantId, setTenantId] = useState(tenants[0]?.id ?? "");
  const [kind, setKind] = useState<(typeof ENVIRONMENT_KINDS)[number]>("aws_account");
  const [classification, setClassification] = useState<(typeof CLASSIFICATIONS)[number]>("production");
  const create = useMutation({
    mutationFn: (b: Record<string, string>) => api.post<EnvironmentRow>("/environments", b),
    onSuccess: async (e) => {
      toast.success(`Environment ${e.name} registered`);
      setOpen(false);
      await qc.invalidateQueries();
    },
  });
  const errors = fieldErrors(create.error);
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    create.mutate({
      tenantId,
      kind,
      classification,
      name: String(f.get("name")),
      externalRef: String(f.get("externalRef") ?? ""),
    });
  };
  if (!me) return null;
  return (
    <Dialog open={open} onOpenChange={(o) => (setOpen(o), create.reset())}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          <Plus /> Add environment
        </Button>
      </DialogTrigger>
      <DialogContent>
        <form onSubmit={submit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>Add environment</DialogTitle>
            <DialogDescription>
              Registers where a customer's workloads run. No credentials are stored at this step.
            </DialogDescription>
          </DialogHeader>
          {create.error && !Object.keys(errors).length && (
            <p className="text-sm text-status-bad">{messageOf(create.error)}</p>
          )}
          <div className="grid gap-2">
            <Label>Customer</Label>
            <Select value={tenantId} onValueChange={setTenantId}>
              <SelectTrigger className="w-full" aria-label="Customer">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {tenants.map((t) => (
                  <SelectItem key={t.id} value={t.id}>
                    {t.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="e-name">Name</Label>
            <Input id="e-name" name="name" required placeholder="aster-production" aria-invalid={!!errors.name} />
            {errors.name && <p className="text-sm text-status-bad">{errors.name}</p>}
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="grid gap-2">
              <Label>Kind</Label>
              <Select value={kind} onValueChange={(v) => setKind(v as typeof kind)}>
                <SelectTrigger className="w-full" aria-label="Kind">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {ENVIRONMENT_KINDS.map((k) => (
                    <SelectItem key={k} value={k}>
                      {ENVIRONMENT_KIND_LABEL[k]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label>Class</Label>
              <Select value={classification} onValueChange={(v) => setClassification(v as typeof classification)}>
                <SelectTrigger className="w-full" aria-label="Class">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {CLASSIFICATIONS.map((c) => (
                    <SelectItem key={c} value={c}>
                      {CLASS_LABEL[c]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="e-ref">Reference (optional)</Label>
            <Input id="e-ref" name="externalRef" placeholder="AWS account ID, site code…" />
            <p className="text-xs text-muted-foreground">
              Production is the safe default: changes there will need approval.
            </p>
          </div>
          <DialogFooter>
            <Button type="submit" disabled={create.isPending || !tenantId}>
              Add environment
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
