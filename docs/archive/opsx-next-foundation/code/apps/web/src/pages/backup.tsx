import type { BackupOverview, IntegrityReport, RecoveryPointDetail, RecoveryPointRow } from "@opsx/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Copy, Download, Plus, ShieldCheck, Trash2 } from "lucide-react";
import { useState } from "react";
import { Link, Route, Routes, useNavigate, useParams } from "react-router-dom";
import { toast } from "sonner";
import { DataState } from "@/components/opsx/data-state";
import { Kpi, KpiRow, PageHeader } from "@/components/opsx/page";
import { StatusText, type Tone } from "@/components/opsx/status";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api, messageOf } from "@/lib/api";
import { formatAgo, formatTime } from "@/lib/format";
import { useCan, useMe } from "@/lib/session";

// Backup & Recovery (Phase 4a): what is protected, and what is proven recoverable. Four separate answers, never merged:
// backed up (written and signed), integrity checked (every chunk read back and matched), restore-tested (restored on a
// test server, Phase 4c) and verified (the application proven working after a restore).

const fmtBytes = (b: number | string | null) => {
  const n = Number(b ?? 0);
  return n >= 1e9
    ? `${(n / 1e9).toFixed(1)} GB`
    : n >= 1e6
      ? `${(n / 1e6).toFixed(1)} MB`
      : n >= 1e3
        ? `${(n / 1e3).toFixed(1)} kB`
        : `${n} B`;
};
const STATUS: Record<RecoveryPointRow["status"], { tone: Tone; word: string }> = {
  running: { tone: "running", word: "Backing up" },
  complete: { tone: "ok", word: "Backed up" },
  incomplete: { tone: "warn", word: "Incomplete: not usable" },
  failed: { tone: "bad", word: "Failed" },
};
const integrity = (r: Pick<RecoveryPointRow, "integrity_ok" | "integrity_at">): { tone: Tone; word: string } =>
  r.integrity_ok === null
    ? { tone: "unknown", word: "Not checked" }
    : r.integrity_ok
      ? { tone: "ok", word: `Intact · ${formatAgo(r.integrity_at)}` }
      : { tone: "bad", word: "Problems found" };

export function BackupPage() {
  return (
    <Routes>
      <Route index element={<Overview />} />
      <Route path=":id" element={<RecoveryPointPage />} />
    </Routes>
  );
}

function Overview() {
  const q = useQuery({
    queryKey: ["backup"],
    queryFn: () => api.get<BackupOverview>("/backup"),
    refetchInterval: 30_000,
  });
  const navigate = useNavigate();
  const header = <PageHeader title="Backup & Recovery" question="What is protected, and what is proven recoverable?" />;
  if (q.isLoading)
    return (
      <>
        {header}
        <DataState kind="loading" rows={5} />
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
  const complete = d.recoveryPoints.filter((r) => r.status === "complete");
  const checked = complete.filter((r) => r.integrity_ok !== null);
  return (
    <>
      {header}
      <KpiRow>
        <Kpi
          label="Backed up"
          value={complete.length}
          context={`${d.recoveryPoints.length - complete.length} not complete · ${d.workloads.length} workload(s)`}
        />
        <Kpi
          label="Integrity checked"
          value={checked.length ? `${checked.filter((r) => r.integrity_ok).length} of ${complete.length}` : null}
          missingReason="No check run yet: open a recovery point"
          context="Every chunk read back and matched to the signed manifest"
        />
        <Kpi
          label="Restore-tested"
          value={complete.some((r) => r.restore_tested_at) ? complete.filter((r) => r.restore_tested_at).length : null}
          missingReason="Nothing restore-tested yet (restore rehearsal comes in Phase 4c)"
          context="Backed up isn't recoverable until a restore proves it"
        />
        <Kpi
          label="Copies verified"
          value={complete.reduce((s, r) => s + r.copies_verified, 0)}
          context="Sent to a destination and checked there"
        />
      </KpiRow>
      <Card>
        <CardHeader>
          <CardTitle>Recovery points</CardTitle>
          <CardDescription>
            Each one is a signed manifest and encrypted chunks. Open one to check, copy or download it.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {!d.recoveryPoints.length ? (
            <DataState kind="empty" title="No recovery point yet">
              Backups from a server arrive with the SSM channel (Phase 4b). Add the workload below so it is ready.
            </DataState>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Recovery point</TableHead>
                  <TableHead className="hidden md:table-cell">Customer</TableHead>
                  <TableHead>Backed up</TableHead>
                  <TableHead className="hidden lg:table-cell">Integrity</TableHead>
                  <TableHead className="hidden lg:table-cell">Restore-tested</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {d.recoveryPoints.map((r) => (
                  <TableRow key={r.id} className="cursor-pointer" onClick={() => navigate(`/backup/${r.id}`)}>
                    <TableCell>
                      <Link
                        to={`/backup/${r.id}`}
                        className="font-medium hover:underline"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {r.workload_name ?? r.label}
                      </Link>
                      {r.provenance !== "real" && (
                        <Badge variant="outline" className="ml-2 font-normal">
                          {r.provenance}
                        </Badge>
                      )}
                      <div className="text-xs text-muted-foreground">
                        {formatTime(r.created_at)} · {r.files ?? "—"} files · {fmtBytes(r.bytes)}
                      </div>
                    </TableCell>
                    <TableCell className="hidden md:table-cell">{r.tenant_name}</TableCell>
                    <TableCell>
                      <StatusText tone={STATUS[r.status].tone}>{STATUS[r.status].word}</StatusText>
                    </TableCell>
                    <TableCell className="hidden lg:table-cell">
                      <StatusText tone={integrity(r).tone}>{integrity(r).word}</StatusText>
                    </TableCell>
                    <TableCell className="hidden lg:table-cell">
                      <StatusText tone={r.restore_tested_at ? "ok" : "unknown"}>
                        {r.restore_tested_at ? formatAgo(r.restore_tested_at) : "Not tested"}
                      </StatusText>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
      <div className="grid grid-cols-1 gap-6 @5xl/main:grid-cols-2">
        <DestinationsCard d={d} />
        <WorkloadsCard d={d} />
      </div>
    </>
  );
}

function TenantSelect({ value, onChange, id }: { value: string; onChange: (v: string) => void; id: string }) {
  const me = useMe().data;
  const can = useCan();
  const tenants = (me?.tenants ?? []).filter((t) => can({ kind: "environment.manage", tenantId: t.id }));
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger id={id} className="w-full">
        <SelectValue placeholder="Customer" />
      </SelectTrigger>
      <SelectContent>
        {tenants.map((t) => (
          <SelectItem key={t.id} value={t.id}>
            {t.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function useManager() {
  const me = useMe().data;
  const can = useCan();
  return (me?.tenants ?? []).some((t) => can({ kind: "environment.manage", tenantId: t.id }));
}

function DestinationsCard({ d }: { d: BackupOverview }) {
  const qc = useQueryClient();
  const can = useCan();
  const manager = useManager();
  const [f, setF] = useState({
    tenantId: "",
    name: "",
    kind: "folder",
    folder: "",
    bucket: "",
    prefix: "opsx",
    region: "eu-north-1",
  });
  const add = useMutation({
    mutationFn: () =>
      api.post(
        "/backup/destinations",
        f.kind === "folder"
          ? { tenantId: f.tenantId, name: f.name, kind: "folder", folder: f.folder }
          : { tenantId: f.tenantId, name: f.name, kind: "s3", bucket: f.bucket, prefix: f.prefix, region: f.region },
      ),
    onSuccess: async () => {
      toast.success("Destination added and recorded.");
      setF((x) => ({ ...x, name: "", folder: "", bucket: "" }));
      await qc.invalidateQueries({ queryKey: ["backup"] });
    },
    onError: (e) => toast.error(messageOf(e)),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.del(`/backup/destinations/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["backup"] }),
    onError: (e) => toast.error(messageOf(e)),
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle>Destinations</CardTitle>
        <CardDescription>
          Where a copy can be sent: a folder on the OpsX host (any host folder bound as OPSX_EXPORT_DIR) or an S3 bucket
          you choose. Every copy is checked at the destination. You can also download any recovery point as a .tar.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        {!d.destinations.length ? (
          <DataState kind="empty">No destination yet.</DataState>
        ) : (
          <ul className="divide-y text-sm">
            {d.destinations.map((x) => (
              <li key={x.id} className="flex items-center justify-between gap-2 py-2">
                <div className="min-w-0">
                  <div className="font-medium">{x.name}</div>
                  <div className="truncate font-mono text-xs text-muted-foreground">
                    {x.kind === "folder"
                      ? `exports/${x.config.folder}`
                      : `s3://${x.config.bucket}/${x.config.prefix ?? ""} (${x.config.region})`}{" "}
                    · {x.tenant_name}
                  </div>
                </div>
                {can({ kind: "environment.manage", tenantId: x.tenant_id }) && (
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Remove ${x.name}`}
                    onClick={() => remove.mutate(x.id)}
                  >
                    <Trash2 />
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
        {manager && (
          <form
            className="grid gap-3 sm:grid-cols-2"
            onSubmit={(e) => {
              e.preventDefault();
              add.mutate();
            }}
          >
            <div className="grid gap-2">
              <Label htmlFor="dest-tenant">Customer</Label>
              <TenantSelect
                id="dest-tenant"
                value={f.tenantId}
                onChange={(v) => setF((x) => ({ ...x, tenantId: v }))}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="dest-kind">Kind</Label>
              <Select value={f.kind} onValueChange={(v) => setF((x) => ({ ...x, kind: v }))}>
                <SelectTrigger id="dest-kind" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="folder">Folder on the OpsX host</SelectItem>
                  <SelectItem value="s3">S3 bucket</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="dest-name">Name</Label>
              <Input
                id="dest-name"
                required
                maxLength={80}
                value={f.name}
                onChange={(e) => setF((x) => ({ ...x, name: e.target.value }))}
                placeholder="office NAS"
              />
            </div>
            {f.kind === "folder" ? (
              <div className="grid gap-2">
                <Label htmlFor="dest-folder">Folder name</Label>
                <Input
                  id="dest-folder"
                  required
                  value={f.folder}
                  onChange={(e) => setF((x) => ({ ...x, folder: e.target.value }))}
                  placeholder="aster-backups"
                />
              </div>
            ) : (
              <>
                <div className="grid gap-2">
                  <Label htmlFor="dest-bucket">Bucket</Label>
                  <Input
                    id="dest-bucket"
                    required
                    value={f.bucket}
                    onChange={(e) => setF((x) => ({ ...x, bucket: e.target.value }))}
                    placeholder="aster-backups"
                  />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="dest-prefix">Prefix</Label>
                  <Input
                    id="dest-prefix"
                    value={f.prefix}
                    onChange={(e) => setF((x) => ({ ...x, prefix: e.target.value }))}
                  />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="dest-region">Region</Label>
                  <Input
                    id="dest-region"
                    required
                    value={f.region}
                    onChange={(e) => setF((x) => ({ ...x, region: e.target.value }))}
                  />
                </div>
              </>
            )}
            <Button type="submit" className="sm:col-span-2 sm:w-fit" disabled={!f.tenantId || !f.name || add.isPending}>
              <Plus /> Add destination
            </Button>
            {f.kind === "s3" && (
              <p className="text-xs text-muted-foreground sm:col-span-2">
                S3 copies use OpsX's own AWS identity: the bucket's policy must allow it to write. Not tested against a
                real bucket yet.
              </p>
            )}
          </form>
        )}
      </CardContent>
    </Card>
  );
}

function WorkloadsCard({ d }: { d: BackupOverview }) {
  const qc = useQueryClient();
  const manager = useManager();
  const [f, setF] = useState({ tenantId: "", name: "", adapter: "splunk-enterprise", paths: "/opt/splunk/etc" });
  const add = useMutation({
    mutationFn: () =>
      api.post("/backup/workloads", {
        tenantId: f.tenantId,
        name: f.name,
        adapter: f.adapter,
        paths: f.paths
          .split(/[\n,]/)
          .map((p) => p.trim())
          .filter(Boolean),
      }),
    onSuccess: async () => {
      toast.success("Workload added and recorded.");
      setF((x) => ({ ...x, name: "" }));
      await qc.invalidateQueries({ queryKey: ["backup"] });
    },
    onError: (e) => toast.error(messageOf(e)),
  });
  const now = useMutation({
    mutationFn: (id: string) => api.post(`/backup/workloads/${id}/backup`),
    onError: (e) => toast.error(messageOf(e)),
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle>Workloads</CardTitle>
        <CardDescription>
          What is protected and which paths. Taking a backup from a server needs the SSM channel (Phase 4b).
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        {!d.workloads.length ? (
          <DataState kind="empty">No workload yet.</DataState>
        ) : (
          <ul className="divide-y text-sm">
            {d.workloads.map((w) => (
              <li key={w.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <div className="min-w-0">
                  <div className="font-medium">
                    {w.name}{" "}
                    <span className="text-xs text-muted-foreground">
                      · {w.adapter} · {w.tenant_name}
                    </span>
                  </div>
                  <div className="truncate font-mono text-xs text-muted-foreground">
                    {w.paths.join(", ") || "no paths"}
                  </div>
                  <div className="text-xs text-muted-foreground">Last backup {formatAgo(w.last_backup_at)}</div>
                </div>
                <Button variant="outline" size="sm" disabled={now.isPending} onClick={() => now.mutate(w.id)}>
                  Back up now
                </Button>
              </li>
            ))}
          </ul>
        )}
        {manager && (
          <form
            className="grid gap-3 sm:grid-cols-2"
            onSubmit={(e) => {
              e.preventDefault();
              add.mutate();
            }}
          >
            <div className="grid gap-2">
              <Label htmlFor="wl-tenant">Customer</Label>
              <TenantSelect id="wl-tenant" value={f.tenantId} onChange={(v) => setF((x) => ({ ...x, tenantId: v }))} />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="wl-adapter">Application</Label>
              <Select value={f.adapter} onValueChange={(v) => setF((x) => ({ ...x, adapter: v }))}>
                <SelectTrigger id="wl-adapter" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="splunk-enterprise">Splunk Enterprise</SelectItem>
                  <SelectItem value="files">Files</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="wl-name">Name</Label>
              <Input
                id="wl-name"
                required
                value={f.name}
                onChange={(e) => setF((x) => ({ ...x, name: e.target.value }))}
                placeholder="lab Splunk 01"
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="wl-paths">Paths (comma-separated)</Label>
              <Input id="wl-paths" value={f.paths} onChange={(e) => setF((x) => ({ ...x, paths: e.target.value }))} />
            </div>
            <Button type="submit" className="sm:col-span-2 sm:w-fit" disabled={!f.tenantId || !f.name || add.isPending}>
              <Plus /> Add workload
            </Button>
          </form>
        )}
      </CardContent>
    </Card>
  );
}

function RecoveryPointPage() {
  const { id = "" } = useParams();
  const qc = useQueryClient();
  const can = useCan();
  const q = useQuery({
    queryKey: ["recovery-point", id],
    queryFn: () => api.get<RecoveryPointDetail>(`/backup/recovery-points/${id}`),
  });
  const overview = useQuery({ queryKey: ["backup"], queryFn: () => api.get<BackupOverview>("/backup") });
  const [dest, setDest] = useState("");
  const verify = useMutation({
    mutationFn: () => api.post<IntegrityReport>(`/backup/recovery-points/${id}/verify`),
    onSuccess: async (r) => {
      toast[r.ok ? "success" : "error"](
        r.ok
          ? `Intact: ${r.checkedChunks} chunk(s) read back and matched.`
          : `${r.problems.length} problem(s) found: see below.`,
      );
      await qc.invalidateQueries({ queryKey: ["recovery-point", id] });
      await qc.invalidateQueries({ queryKey: ["backup"] });
    },
    onError: (e) => toast.error(messageOf(e)),
  });
  const copy = useMutation({
    mutationFn: () =>
      api.post<{ ok: boolean; error: string | null }>(`/backup/recovery-points/${id}/copy`, { destinationId: dest }),
    onSuccess: async (r) => {
      toast[r.ok ? "success" : "error"](
        r.ok ? "Copied and checked at the destination." : (r.error ?? "The copy failed."),
      );
      await qc.invalidateQueries({ queryKey: ["recovery-point", id] });
    },
    onError: (e) => toast.error(messageOf(e)),
  });
  const back = (
    <Button asChild variant="ghost" size="sm" className="w-fit">
      <Link to="/backup">
        <ArrowLeft /> Backup & Recovery
      </Link>
    </Button>
  );
  if (q.isLoading) return <DataState kind="loading" rows={6} />;
  if (q.error)
    return (
      <>
        {back}
        <DataState kind="error" error={q.error} />
      </>
    );
  const r = q.data!;
  const manage = can({ kind: "environment.manage", tenantId: r.tenant_id });
  const destinations = (overview.data?.destinations ?? []).filter((x) => x.tenant_id === r.tenant_id);
  const ig = integrity(r);
  return (
    <>
      {back}
      <PageHeader
        title={r.workload_name ?? r.label}
        question={`${r.tenant_name} · ${formatTime(r.created_at)} · ${r.files ?? "—"} files · ${fmtBytes(r.bytes)}${r.provenance !== "real" ? ` · ${r.provenance}` : ""}`}
        actions={
          r.status === "complete" && (
            <>
              <Button variant="outline" disabled={verify.isPending} onClick={() => verify.mutate()}>
                <ShieldCheck /> {verify.isPending ? "Checking…" : "Check integrity"}
              </Button>
              {manage && (
                <Button asChild variant="outline">
                  <a href={`/api/v1/backup/recovery-points/${r.id}/download`}>
                    <Download /> Download .tar
                  </a>
                </Button>
              )}
            </>
          )
        }
      />
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {[
          {
            k: "Backed up",
            tone: STATUS[r.status].tone,
            v: r.completed_at ? formatTime(r.completed_at) : STATUS[r.status].word,
          },
          { k: "Integrity", tone: ig.tone, v: ig.word },
          {
            k: "Restore-tested",
            tone: r.restore_tested_at ? ("ok" as Tone) : ("unknown" as Tone),
            v: r.restore_tested_at ? formatTime(r.restore_tested_at) : "Not tested",
          },
          {
            k: "Verified working",
            tone: r.verified_at ? ("ok" as Tone) : ("unknown" as Tone),
            v: r.verified_at ? formatTime(r.verified_at) : "Not verified",
          },
        ].map((s) => (
          <div key={s.k} className="rounded-lg border p-3">
            <div className="text-xs text-muted-foreground uppercase">{s.k}</div>
            <StatusText tone={s.tone}>{s.v}</StatusText>
          </div>
        ))}
      </div>
      {r.error && (
        <DataState kind="partial" title="Why it isn't complete">
          {r.error}
        </DataState>
      )}
      {r.integrity && !r.integrity.ok && (
        <Card>
          <CardHeader>
            <CardTitle>Integrity problems</CardTitle>
            <CardDescription>
              Found by the last check ({formatAgo(r.integrity_at)}). Don't restore from this point until they are
              understood.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="divide-y text-sm">
              {r.integrity.problems.map((p, i) => (
                <li key={i} className="py-2">
                  <StatusText tone="bad">{p.issue.replace("_", " ")}</StatusText>{" "}
                  <span className="font-mono text-xs">{p.path ?? "manifest"}</span>
                  <p className="text-muted-foreground">{p.detail}</p>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
      <div className="grid grid-cols-1 gap-6 @5xl/main:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Files ({r.inventory.length})</CardTitle>
            <CardDescription>From the signed manifest. SHA-256 of each file's content.</CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="max-h-96 divide-y overflow-auto text-sm">
              {r.inventory.map((f) => (
                <li key={f.path} className="grid gap-0.5 py-2">
                  <span className="font-mono text-xs break-all">{f.path}</span>
                  <span className="text-xs text-muted-foreground">
                    {f.kind} · {fmtBytes(f.bytes)} · {f.chunks} chunk(s) · {f.sha256.slice(0, 16)}…
                  </span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Copies</CardTitle>
            <CardDescription>Sent to a destination and checked there, chunk by chunk.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4">
            {!r.copies.length ? (
              <DataState kind="empty">No copy sent yet.</DataState>
            ) : (
              <ul className="divide-y text-sm">
                {r.copies.map((c) => (
                  <li key={c.id} className="flex flex-wrap justify-between gap-2 py-2">
                    <span>{c.destination_name}</span>
                    <StatusText tone={c.status === "verified" ? "ok" : c.status === "failed" ? "bad" : "running"}>
                      {c.status === "verified"
                        ? `Copied and checked · ${formatAgo(c.finished_at)}`
                        : c.status === "failed"
                          ? `Failed: ${c.error ?? ""}`
                          : "Copying"}
                    </StatusText>
                  </li>
                ))}
              </ul>
            )}
            {manage && r.status === "complete" && (
              <div className="flex flex-wrap items-end gap-2">
                <div className="grid min-w-48 flex-1 gap-2">
                  <Label htmlFor="copy-dest">Send a copy to</Label>
                  <Select value={dest} onValueChange={setDest}>
                    <SelectTrigger id="copy-dest" className="w-full">
                      <SelectValue
                        placeholder={destinations.length ? "Choose a destination" : "Add a destination first"}
                      />
                    </SelectTrigger>
                    <SelectContent>
                      {destinations.map((x) => (
                        <SelectItem key={x.id} value={x.id}>
                          {x.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <Button disabled={!dest || copy.isPending} onClick={() => copy.mutate()}>
                  <Copy /> {copy.isPending ? "Copying…" : "Copy"}
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
      <details className="rounded-lg border p-4 text-sm">
        <summary className="cursor-pointer font-medium">Evidence: manifest details</summary>
        <dl className="mt-3 grid grid-cols-[10rem_1fr] gap-2">
          <dt className="text-muted-foreground">Signature</dt>
          <dd className="font-mono text-xs">{r.signature ? `${r.signature.alg} · key ${r.signature.kid}` : "—"}</dd>
          <dt className="text-muted-foreground">Application</dt>
          <dd>
            {r.application
              ? `${r.application.adapter}${r.application.version ? ` ${r.application.version}` : ""}`
              : "—"}
          </dd>
          <dt className="text-muted-foreground">Source</dt>
          <dd>{r.source ? `${r.source.kind} · ${r.source.ref}` : "—"}</dd>
          <dt className="text-muted-foreground">Consistency</dt>
          <dd>{r.consistency ? `${r.consistency.method} · ${formatTime(r.consistency.capturedAt)}` : "—"}</dd>
          <dt className="text-muted-foreground">Stored in</dt>
          <dd className="font-mono text-xs">{r.store}</dd>
        </dl>
      </details>
    </>
  );
}
