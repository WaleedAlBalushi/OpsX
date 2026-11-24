import { ROLE_LABEL, ROLES, type HealthReport, type Role } from "@opsx/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, Plus, UserX, X } from "lucide-react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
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
import { formatAgo } from "@/lib/format";
import { useCan, useMe } from "@/lib/session";
import { KillSwitchCard } from "@/pages/operations";

interface UserRow {
  id: string;
  name: string;
  email: string;
  status: "active" | "disabled";
  mfa: boolean;
  must_change_password: boolean;
  last_login_at: string | null;
  bindings: { id: string; role: Role; tenant_id: string | null; tenant_name: string | null }[];
}

export function AdminPage() {
  const can = useCan();
  return (
    <>
      <PageHeader
        title="Administration & Settings"
        question="Who can do what, and is OpsX itself healthy?"
        actions={can({ kind: "user.manage" }) && <NewUserDialog />}
      />
      {can({ kind: "user.manage" }) ? (
        <UsersCard />
      ) : (
        <Card>
          <CardContent>
            <DataState kind="empty" title="User management needs the Platform Admin role">
              Ask a Platform Admin to add people or change roles.
            </DataState>
          </CardContent>
        </Card>
      )}
      <KillSwitchCard />
      <PlatformCard />
    </>
  );
}

function UsersCard() {
  const qc = useQueryClient();
  const { data: me } = useMe();
  const users = useQuery({ queryKey: ["users"], queryFn: () => api.get<UserRow[]>("/users") });
  const revoke = useMutation({
    mutationFn: (id: string) => api.del(`/role-bindings/${id}`),
    onSuccess: async () => {
      toast.success("Role removed");
      await qc.invalidateQueries();
    },
    onError: (e) => toast.error(messageOf(e)),
  });
  const disable = useMutation({
    mutationFn: (id: string) => api.post(`/users/${id}/disable`),
    onSuccess: async () => {
      toast.success("User disabled; their sessions ended");
      await qc.invalidateQueries({ queryKey: ["users"] });
    },
    onError: (e) => toast.error(messageOf(e)),
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle>People and roles</CardTitle>
        <CardDescription>
          A role is organization-wide or limited to one customer. Nobody sees a customer they have no role for.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {users.isLoading ? (
          <DataState kind="loading" />
        ) : users.error ? (
          <DataState kind="error" error={users.error} onRetry={() => void users.refetch()} />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Person</TableHead>
                <TableHead>Roles</TableHead>
                <TableHead className="hidden md:table-cell">Sign-in</TableHead>
                <TableHead className="w-0" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {users.data!.map((u) => (
                <TableRow key={u.id}>
                  <TableCell>
                    <div className="font-medium">{u.name}</div>
                    <div className="text-xs text-muted-foreground">{u.email}</div>
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {u.bindings.length === 0 && (
                        <span className="text-sm text-muted-foreground">No role: sees nothing</span>
                      )}
                      {u.bindings.map((b) => (
                        <Badge key={b.id} variant="secondary" className="gap-1 pr-1">
                          {ROLE_LABEL[b.role]} · {b.tenant_name ?? "All customers"}
                          <button
                            type="button"
                            className="rounded-sm p-0.5 hover:bg-background"
                            aria-label={`Remove ${ROLE_LABEL[b.role]} from ${u.name}`}
                            onClick={() => revoke.mutate(b.id)}
                          >
                            <X className="size-3" />
                          </button>
                        </Badge>
                      ))}
                      {u.status === "active" && <GrantDialog user={u} />}
                    </div>
                  </TableCell>
                  <TableCell className="hidden md:table-cell">
                    {u.status === "disabled" ? (
                      <StatusText tone="bad">Disabled</StatusText>
                    ) : !u.mfa ? (
                      <StatusText tone="warn">MFA not set up</StatusText>
                    ) : (
                      <StatusText tone="ok">MFA on</StatusText>
                    )}
                    <div className="text-xs text-muted-foreground">last sign-in {formatAgo(u.last_login_at)}</div>
                  </TableCell>
                  <TableCell>
                    {u.status === "active" && u.id !== me?.user.id && (
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`Disable ${u.name}`}
                        title="Disable and end all sessions"
                        onClick={() => {
                          if (window.confirm(`Disable ${u.name}? Their sessions end immediately.`))
                            disable.mutate(u.id);
                        }}
                      >
                        <UserX />
                      </Button>
                    )}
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

function GrantDialog({ user }: { user: UserRow }) {
  const [open, setOpen] = useState(false);
  const { data: me } = useMe();
  const qc = useQueryClient();
  const [role, setRole] = useState<Role>("engineer");
  const [scope, setScope] = useState<string>(me?.tenants[0]?.id ?? "org");
  const grant = useMutation({
    mutationFn: () => api.post("/role-bindings", { userId: user.id, role, tenantId: scope === "org" ? null : scope }),
    onSuccess: async () => {
      toast.success(`${ROLE_LABEL[role]} granted to ${user.name}`);
      setOpen(false);
      await qc.invalidateQueries();
    },
  });
  return (
    <Dialog open={open} onOpenChange={(o) => (setOpen(o), grant.reset())}>
      <DialogTrigger asChild>
        <Button variant="ghost" size="sm" className="h-6 px-2 text-xs">
          <Plus className="size-3" /> Role
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Grant a role to {user.name}</DialogTitle>
          <DialogDescription>
            Organization-wide roles see every customer. Prefer a customer-scoped role where it is enough.
          </DialogDescription>
        </DialogHeader>
        {grant.error && <p className="text-sm text-status-bad">{messageOf(grant.error)}</p>}
        <div className="grid gap-4">
          <div className="grid gap-2">
            <Label>Role</Label>
            <Select value={role} onValueChange={(v) => setRole(v as Role)}>
              <SelectTrigger className="w-full" aria-label="Role">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ROLES.map((r) => (
                  <SelectItem key={r} value={r}>
                    {ROLE_LABEL[r]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-2">
            <Label>Scope</Label>
            <Select value={scope} onValueChange={setScope}>
              <SelectTrigger className="w-full" aria-label="Scope">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="org">All customers (organization-wide)</SelectItem>
                {me?.tenants.map((t) => (
                  <SelectItem key={t.id} value={t.id}>
                    {t.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
        <DialogFooter>
          <Button onClick={() => grant.mutate()} disabled={grant.isPending}>
            Grant role
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function NewUserDialog() {
  const [open, setOpen] = useState(false);
  const qc = useQueryClient();
  const create = useMutation({
    mutationFn: (b: { name: string; email: string }) =>
      api.post<{ id: string; email: string; oneTimePassword: string }>("/users", b),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["users"] });
    },
  });
  const errors = fieldErrors(create.error);
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    create.mutate({ name: String(f.get("name")), email: String(f.get("email")) });
  };
  return (
    <Dialog open={open} onOpenChange={(o) => (setOpen(o), create.reset())}>
      <DialogTrigger asChild>
        <Button>
          <Plus /> Add person
        </Button>
      </DialogTrigger>
      <DialogContent>
        {create.data ? (
          <div className="grid gap-4">
            <DialogHeader>
              <DialogTitle>Account created</DialogTitle>
              <DialogDescription>
                Give {create.data.email} this one-time password through a safe channel. It is shown only now; they must
                change it and set up MFA at first sign-in. Grant a role next, or they will see nothing.
              </DialogDescription>
            </DialogHeader>
            <div className="flex items-center gap-2 rounded-lg border bg-muted/50 p-3">
              <code className="flex-1 font-mono text-sm select-all">{create.data.oneTimePassword}</code>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Copy one-time password"
                onClick={() =>
                  void navigator.clipboard?.writeText(create.data!.oneTimePassword).then(() => toast.success("Copied"))
                }
              >
                <Copy />
              </Button>
            </div>
            <DialogFooter>
              <Button onClick={() => setOpen(false)}>Done</Button>
            </DialogFooter>
          </div>
        ) : (
          <form onSubmit={submit} className="grid gap-4">
            <DialogHeader>
              <DialogTitle>Add person</DialogTitle>
              <DialogDescription>They get a one-time password and no role until you grant one.</DialogDescription>
            </DialogHeader>
            {create.error && !Object.keys(errors).length && (
              <p className="text-sm text-status-bad">{messageOf(create.error)}</p>
            )}
            <div className="grid gap-2">
              <Label htmlFor="u-name">Name</Label>
              <Input id="u-name" name="name" required aria-invalid={!!errors.name} />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="u-email">Email</Label>
              <Input id="u-email" name="email" type="email" required aria-invalid={!!errors.email} />
              {errors.email && <p className="text-sm text-status-bad">{errors.email}</p>}
            </div>
            <DialogFooter>
              <Button type="submit" disabled={create.isPending}>
                Create account
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

function PlatformCard() {
  const health = useQuery({
    queryKey: ["health"],
    queryFn: () => api.get<HealthReport>("/health"),
    refetchInterval: 30_000,
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle>OpsX platform</CardTitle>
        <CardDescription>OpsX's own components. Customer monitoring never depends on this page.</CardDescription>
      </CardHeader>
      <CardContent>
        {health.isLoading ? (
          <DataState kind="loading" rows={3} />
        ) : health.error ? (
          <DataState kind="error" error={health.error} onRetry={() => void health.refetch()} />
        ) : (
          <ul className="divide-y">
            {health.data!.checks.map((c) => (
              <li key={c.name} className="flex items-start justify-between gap-4 py-2.5">
                <div>
                  <div className="text-sm font-medium capitalize">{c.name}</div>
                  <div className="text-xs text-muted-foreground">{c.detail}</div>
                </div>
                <StatusText tone={c.ok ? "ok" : "bad"}>{c.ok ? "OK" : "Problem"}</StatusText>
              </li>
            ))}
            <li className="flex justify-between py-2.5 text-sm">
              <span className="text-muted-foreground">Version</span>
              <span className="font-mono">{health.data!.version}</span>
            </li>
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
