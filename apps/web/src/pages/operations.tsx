import {
  OPEN_STATUSES,
  type CatalogAction,
  type KillSwitchState,
  type OperationDetail,
  type OperationPolicyRow,
  type OperationPreview,
  type OperationRow,
  type OperationStatus,
  type OperatorSetup,
} from "@opsx/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Ban, Check, CirclePause, CirclePlay, Plus, ShieldCheck, Trash2, Wrench, X } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { Link, Route, Routes, useNavigate, useParams } from "react-router-dom";
import { toast } from "sonner";
import { DataState } from "@/components/opsx/data-state";
import { JsonBlock } from "@/components/opsx/json-block";
import { Kpi, KpiRow, PageHeader } from "@/components/opsx/page";
import { StatusText, type Tone } from "@/components/opsx/status";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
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
import { api, messageOf } from "@/lib/api";
import { formatAgo, formatTime } from "@/lib/format";
import { useCan, useMe } from "@/lib/session";
import { cn } from "@/lib/utils";

// Operations Studio (Phase 3b): what am I changing, is it approved, and did it work? Every change is a request:
// preview (OpsX's own read) → approvals → precheck → sent once → read-back → evidence. Accepted is never shown as done.

export const STATUS: Record<OperationStatus, { tone: Tone; word: string }> = {
  awaiting_approval: { tone: "warn", word: "Waiting for approval" },
  ready: { tone: "running", word: "Starting" },
  paused: { tone: "warn", word: "Paused by the kill switch" },
  executing: { tone: "running", word: "Sending to AWS" },
  verifying: { tone: "running", word: "Reading back" },
  succeeded: { tone: "ok", word: "Done, verified" },
  failed: { tone: "bad", word: "Failed" },
  unknown: { tone: "unknown", word: "Unknown: AWS may have acted" },
  rejected: { tone: "bad", word: "Rejected" },
  expired: { tone: "unknown", word: "Expired, not approved" },
  cancelled: { tone: "unknown", word: "Cancelled" },
};
const isOpen = (s: OperationStatus) => (OPEN_STATUSES as readonly string[]).includes(s);

const RISK: Record<string, string> = {
  low: "Low risk",
  medium: "Medium risk",
  high: "High risk",
  critical: "Critical risk",
};
export function RiskBadge({ risk }: { risk: string }) {
  return (
    <Badge
      variant={risk === "low" ? "secondary" : risk === "medium" ? "outline" : "destructive"}
      className="font-normal"
    >
      {RISK[risk] ?? risk}
    </Badge>
  );
}
const envWord = (e: string) => (e === "production" ? "Production" : "Non-production");
const show = (v: unknown) =>
  v === null || v === undefined ? "—" : typeof v === "object" ? JSON.stringify(v) : String(v);

function useCatalog() {
  return useQuery({
    queryKey: ["operations-catalog"],
    queryFn: () => api.get<CatalogAction[]>("/operations/catalog"),
    staleTime: 3_600_000,
  });
}
function useKillSwitch() {
  return useQuery({
    queryKey: ["kill-switch"],
    queryFn: () => api.get<KillSwitchState>("/operations/kill-switch"),
    refetchInterval: 30_000,
  });
}

export function OperationsPage() {
  return (
    <Routes>
      <Route index element={<OperationsHome />} />
      <Route path=":id" element={<OperationDetailPage />} />
    </Routes>
  );
}

// --- Home -------------------------------------------------------------------------------------------------------------

function OperationsHome() {
  const me = useMe().data;
  const can = useCan();
  const catalog = useCatalog();
  const kill = useKillSwitch();
  const list = useQuery({
    queryKey: ["operations"],
    queryFn: () => api.get<OperationRow[]>("/operations"),
    refetchInterval: 10_000,
  });
  const rows = list.data ?? [];
  const label = (id: string) => catalog.data?.find((a) => a.id === id)?.label ?? id;
  const mine = (o: OperationRow) =>
    o.status === "awaiting_approval" &&
    o.requested_by !== me?.user.id &&
    can({ kind: "operation.approve", tenantId: o.tenant_id });
  const toApprove = rows.filter(mine);
  const open = rows.filter((o) => isOpen(o.status));
  const day = Date.now() - 86_400_000;
  const recent = rows.filter((o) => o.finished_at && new Date(o.finished_at).getTime() > day);
  const canManagePolicies = me?.tenants.some((t) => can({ kind: "operation.policy.manage", tenantId: t.id })) ?? false;
  // Opens on "Needs my approval" when something waits for you (decided once the list has loaded), until you pick a tab.
  const [tab, setTab] = useState<string | null>(null);

  return (
    <>
      <PageHeader
        title="Operations Studio"
        question="What am I changing, is it approved, and did it work?"
        actions={
          <Button asChild variant="outline">
            <Link to="/explorer">
              <Wrench /> Change a resource
            </Link>
          </Button>
        }
      />
      {kill.data?.paused && (
        <Alert>
          <CirclePause />
          <AlertTitle>Operations are paused (kill switch)</AlertTitle>
          <AlertDescription>
            Nothing is sent to AWS until a Platform Admin resumes them.{" "}
            {kill.data.reason ? `Reason: ${kill.data.reason}. ` : ""}
            {kill.data.pausedBy ? `Paused by ${kill.data.pausedBy} ${formatAgo(kill.data.pausedAt)}.` : ""}
          </AlertDescription>
        </Alert>
      )}
      <KpiRow>
        <Kpi
          label="Waiting for you"
          value={list.data ? toApprove.length : null}
          missingReason="Loading"
          context="Requests you can approve or reject"
        />
        <Kpi
          label="In progress"
          value={list.data ? open.length : null}
          missingReason="Loading"
          context="Waiting, paused, sending or reading back"
        />
        <Kpi
          label="Verified in 24 h"
          value={list.data ? recent.filter((o) => o.status === "succeeded").length : null}
          missingReason="Loading"
          context="Only a read-back counts as done"
        />
        <Kpi
          label="Not done in 24 h"
          value={list.data ? recent.filter((o) => o.status !== "succeeded").length : null}
          missingReason="Loading"
          context="Failed, unknown, rejected, expired or cancelled"
        />
      </KpiRow>
      <Tabs value={tab ?? (toApprove.length ? "approve" : "open")} onValueChange={setTab}>
        <TabsList className="h-auto flex-wrap">
          <TabsTrigger value="approve">Needs my approval{toApprove.length ? ` (${toApprove.length})` : ""}</TabsTrigger>
          <TabsTrigger value="open">In progress</TabsTrigger>
          <TabsTrigger value="history">History</TabsTrigger>
          <TabsTrigger value="policies">Policies</TabsTrigger>
        </TabsList>
        <TabsContent value="approve">
          <OperationsTable query={list} rows={toApprove} label={label} empty="Nothing waits for your approval." />
        </TabsContent>
        <TabsContent value="open">
          <OperationsTable query={list} rows={open} label={label} empty="No change is in progress." />
        </TabsContent>
        <TabsContent value="history">
          <OperationsTable
            query={list}
            rows={rows}
            label={label}
            empty="No change has been requested yet. Start from a resource in the Infrastructure Explorer."
          />
        </TabsContent>
        <TabsContent value="policies">
          <PoliciesCard manage={canManagePolicies} label={label} />
        </TabsContent>
      </Tabs>
    </>
  );
}

function OperationsTable({
  query,
  rows,
  label,
  empty,
}: {
  query: { isLoading: boolean; error: unknown; refetch: () => unknown };
  rows: OperationRow[];
  label: (id: string) => string;
  empty: string;
}) {
  const navigate = useNavigate();
  if (query.isLoading) return <DataState kind="loading" rows={4} />;
  if (query.error) return <DataState kind="error" error={query.error} onRetry={() => void query.refetch()} />;
  if (!rows.length) return <DataState kind="empty">{empty}</DataState>;
  return (
    <Card className="py-0">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="w-16">#</TableHead>
            <TableHead>Change</TableHead>
            <TableHead className="hidden md:table-cell">Customer</TableHead>
            <TableHead>Status</TableHead>
            <TableHead className="hidden lg:table-cell">Approvals</TableHead>
            <TableHead className="hidden lg:table-cell">Requested</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((o) => (
            <TableRow key={o.id} className="cursor-pointer" onClick={() => navigate(`/operations/${o.id}`)}>
              <TableCell className="tabular-nums text-muted-foreground">
                <Link to={`/operations/${o.id}`} className="hover:underline" onClick={(e) => e.stopPropagation()}>
                  {o.number}
                </Link>
              </TableCell>
              <TableCell>
                <div className="font-medium">{label(o.action)}</div>
                <div className="truncate text-xs text-muted-foreground">
                  {o.resource_name ?? o.resource_id} · {o.region}
                </div>
              </TableCell>
              <TableCell className="hidden md:table-cell">{o.tenant_name}</TableCell>
              <TableCell>
                <StatusText tone={STATUS[o.status].tone}>{STATUS[o.status].word}</StatusText>
              </TableCell>
              <TableCell className="hidden tabular-nums lg:table-cell">
                {o.approvals_required ? `${o.approvals} of ${o.approvals_required}` : "Not needed"}
              </TableCell>
              <TableCell className="hidden text-sm text-muted-foreground lg:table-cell">
                {o.requested_by_name} · {formatAgo(o.created_at)}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Card>
  );
}

// --- One operation ----------------------------------------------------------------------------------------------------

type StepState = "done" | "current" | "failed" | "todo" | "skipped";

/** The path every change takes, derived from what the workflow recorded (never assumed). */
function stagesOf(o: OperationDetail): { name: string; state: StepState; detail: string }[] {
  const has = (n: string) => o.steps.some((s) => s.name === n);
  const final = !isOpen(o.status);
  const approvals: StepState =
    o.approvals_required === 0
      ? "skipped"
      : o.status === "rejected"
        ? "failed"
        : o.status === "awaiting_approval"
          ? "current"
          : o.status === "expired" || (o.status === "cancelled" && !o.approved_at)
            ? "failed"
            : o.approved_at || has("approved")
              ? "done"
              : "todo";
  const prechecked = has("prechecked");
  const sent = has("sent") || o.sent_at !== null;
  const preState: StepState = prechecked
    ? "done"
    : o.status === "paused"
      ? "current"
      : final && !sent && approvals !== "failed"
        ? "failed"
        : "todo";
  const sentState: StepState = has("sent")
    ? "done"
    : o.status === "executing"
      ? "current"
      : o.status === "unknown" && !has("sent")
        ? "failed"
        : final && prechecked
          ? "failed"
          : "todo";
  const readState: StepState =
    o.status === "succeeded" ? "done" : o.status === "verifying" ? "current" : has("sent") && final ? "failed" : "todo";
  return [
    { name: "Requested", state: "done", detail: `${o.requested_by_name} · ${formatTime(o.created_at)}` },
    {
      name: "Approved",
      state: approvals,
      detail:
        o.approvals_required === 0
          ? "Not needed for this risk and environment"
          : `${o.approvals} of ${o.approvals_required}${o.security_admin_required ? " (one a Security Admin)" : ""}`,
    },
    {
      name: "Prechecked",
      state: preState,
      detail: o.status === "paused" ? "Paused by the kill switch" : "As previewed, locked, policy still holds",
    },
    { name: "Sent once", state: sentState, detail: o.sent_at ? formatTime(o.sent_at) : "Through the Operator role" },
    {
      name: "Verified by read-back",
      state: readState,
      detail: o.status === "succeeded" && o.finished_at ? formatTime(o.finished_at) : "Only this decides success",
    },
  ];
}

const STEP_STYLE: Record<StepState, string> = {
  done: "border-status-ok text-status-ok",
  current: "border-status-info text-status-info",
  failed: "border-status-bad text-status-bad",
  todo: "border-border text-muted-foreground",
  skipped: "border-dashed border-border text-muted-foreground",
};
const STEP_WORD: Record<StepState, string> = {
  done: "done",
  current: "now",
  failed: "stopped here",
  todo: "not yet",
  skipped: "skipped",
};

function Stepper({ o }: { o: OperationDetail }) {
  const ended = !isOpen(o.status);
  return (
    <ol className="grid grid-cols-1 gap-2 sm:grid-cols-5" aria-label="Progress">
      {stagesOf(o).map((s, i) => (
        <li key={s.name} className={cn("rounded-lg border-2 p-3", STEP_STYLE[s.state])}>
          <div className="text-xs font-medium tracking-wide uppercase">
            {i + 1}. {ended && s.state === "todo" ? "not reached" : STEP_WORD[s.state]}
          </div>
          <div className="mt-1 font-medium text-foreground">{s.name}</div>
          <div className="text-xs text-muted-foreground">{s.detail}</div>
        </li>
      ))}
    </ol>
  );
}

function OperationDetailPage() {
  const { id = "" } = useParams();
  const catalog = useCatalog();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["operation", id],
    queryFn: () => api.get<OperationDetail>(`/operations/${id}`),
    refetchInterval: (query) => (query.state.data && !isOpen(query.state.data.status) ? false : 3_000),
  });
  const [note, setNote] = useState("");
  const act = useMutation({
    mutationFn: (what: "approve" | "reject" | "cancel") =>
      api.post<{ recorded?: boolean; delivered?: boolean }>(
        `/operations/${id}/${what}`,
        what === "cancel" ? {} : { note: note || undefined },
      ),
    onSuccess: async (r, what) => {
      toast.success(
        what === "cancel"
          ? "Cancel requested: nothing will be sent."
          : r.delivered === false
            ? "Recorded. The job service didn't confirm; the change re-reads its approvals within 5 minutes."
            : what === "approve"
              ? "Approved and recorded."
              : "Rejected and recorded: nothing will be sent.",
      );
      setNote("");
      await qc.invalidateQueries({ queryKey: ["operation", id] });
      await qc.invalidateQueries({ queryKey: ["operations"] });
    },
    onError: (e) => toast.error(messageOf(e)),
  });
  const back = (
    <Button asChild variant="ghost" size="sm" className="w-fit">
      <Link to="/operations">
        <ArrowLeft /> Operations Studio
      </Link>
    </Button>
  );
  if (q.isLoading) return <DataState kind="loading" rows={6} />;
  if (q.error)
    return (
      <>
        {back}
        <DataState kind="error" error={q.error} onRetry={() => void q.refetch()} />
      </>
    );
  const o = q.data!;
  const label = catalog.data?.find((a) => a.id === o.action)?.label ?? o.action;
  const st = STATUS[o.status];
  return (
    <>
      {back}
      <PageHeader
        title={`#${o.number} · ${label}`}
        question={`${o.resource_name ?? o.resource_id} · ${o.region} · ${o.environment_name} · ${o.tenant_name}`}
        actions={
          o.can.cancel ? (
            <Button variant="outline" disabled={act.isPending} onClick={() => act.mutate("cancel")}>
              <Ban /> Cancel request
            </Button>
          ) : undefined
        }
      />
      <div className="flex flex-wrap items-center gap-3">
        <StatusText tone={st.tone} className="text-base">
          {st.word}
        </StatusText>
        <RiskBadge risk={o.risk} />
        <Badge variant="outline" className="font-normal">
          {envWord(o.environment)}
        </Badge>
        <span className="text-sm text-muted-foreground">Updated {formatAgo(o.updated_at)}</span>
      </div>
      {o.error && (
        <Alert variant={o.status === "unknown" ? "default" : "destructive"}>
          <AlertTitle>{o.status === "unknown" ? "Result unknown" : "What stopped it"}</AlertTitle>
          <AlertDescription>{o.error}</AlertDescription>
        </Alert>
      )}
      <Stepper o={o} />
      {o.can.approve && (
        <Card>
          <CardHeader>
            <CardTitle>Your decision</CardTitle>
            <CardDescription>
              You didn't request this change, so you may approve it. Read the change and the warnings below first.
              Nothing is sent before the required approvals are in, and the resource is checked again right before
              sending.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3">
            <Label htmlFor="decision-note">Note (optional, recorded)</Label>
            <Input
              id="decision-note"
              value={note}
              maxLength={500}
              onChange={(e) => setNote(e.target.value)}
              placeholder="e.g. inside the agreed maintenance window"
            />
            <div className="flex flex-wrap gap-2">
              <Button disabled={act.isPending} onClick={() => act.mutate("approve")}>
                <Check /> Approve
              </Button>
              <Button variant="outline" disabled={act.isPending} onClick={() => act.mutate("reject")}>
                <X /> Reject
              </Button>
            </div>
          </CardContent>
        </Card>
      )}
      <div className="grid grid-cols-1 gap-6 @5xl/main:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>The change</CardTitle>
            <CardDescription>From OpsX's own read when it was previewed.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4">
            <PlanView plan={o.plan} />
            {Object.keys(o.input).length > 0 && (
              <div className="text-sm">
                <span className="text-muted-foreground">Input: </span>
                <span className="font-mono text-xs">{JSON.stringify(o.input)}</span>
              </div>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Authorization</CardTitle>
            <CardDescription>Who may do this, and who had to agree.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3 text-sm">
            <p>{o.decision.reason}</p>
            <p className="text-muted-foreground">Environment: {o.environment_reason}.</p>
            {o.decisions.length ? (
              <ul className="divide-y">
                {o.decisions.map((d) => (
                  <li key={d.user_id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <StatusText tone={d.decision === "approve" ? "ok" : "bad"}>
                      {d.decision === "approve" ? "Approved" : "Rejected"} by {d.name}
                    </StatusText>
                    <span className="text-xs text-muted-foreground">{formatTime(d.decided_at)}</span>
                    {d.note && <p className="w-full text-muted-foreground">“{d.note}”</p>}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground">
                {o.approvals_required ? "No decision yet." : "No approval was needed; the change is still recorded."}
              </p>
            )}
          </CardContent>
        </Card>
      </div>
      <div className="grid grid-cols-1 gap-6 @5xl/main:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Before and after</CardTitle>
            <CardDescription>
              Before: read right before sending. After: the read-back that decided the result.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-2">
            <StateBox title="Before" value={o.before_state} />
            <StateBox
              title="After (read-back)"
              value={o.after_state}
              empty={o.status === "succeeded" ? "—" : "Not read back"}
            />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>What happened</CardTitle>
            <CardDescription>Each step as the workflow recorded it.</CardDescription>
          </CardHeader>
          <CardContent>
            {!o.steps.length ? (
              <DataState kind="empty">No step recorded yet.</DataState>
            ) : (
              <ol className="divide-y text-sm">
                {o.steps.map((s, i) => (
                  <li key={i} className="grid gap-0.5 py-2">
                    <div className="flex justify-between gap-2">
                      <span className="font-medium">{s.name.replace(/_/g, " ")}</span>
                      <span className="text-xs text-muted-foreground">{formatTime(s.at)}</span>
                    </div>
                    {s.detail && <p className="text-muted-foreground">{s.detail}</p>}
                  </li>
                ))}
              </ol>
            )}
          </CardContent>
        </Card>
      </div>
      <Card>
        <CardHeader>
          <CardTitle>AWS API calls of this operation</CardTitle>
          <CardDescription>
            CloudTrail events made by session opsx-op-{o.number}, read by OpsX's CloudTrail poll (every 5–30 minutes).
            They show what AWS received; the read-back above shows the result.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {!o.cloudtrail.length ? (
            <DataState kind="empty">
              {o.sent_at
                ? "None read yet. CloudTrail delivers events within about 15 minutes, then OpsX's next poll reads them."
                : "Nothing was sent to AWS."}
            </DataState>
          ) : (
            <ul className="divide-y text-sm">
              {o.cloudtrail.map((c, i) => (
                <li key={i} className="flex flex-wrap justify-between gap-2 py-2">
                  <span className="font-mono text-xs">{c.event_name}</span>
                  <StatusText tone={c.outcome === "success" ? "ok" : "warn"}>
                    {c.outcome === "success" ? "Accepted" : `Refused · ${c.error_code ?? "error"}`}
                  </StatusText>
                  <span className="w-full text-xs text-muted-foreground">
                    {formatTime(c.event_time)} · {c.region}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
      <details className="rounded-lg border p-4 text-sm">
        <summary className="cursor-pointer font-medium">Evidence: raw record</summary>
        <pre className="mt-3 max-h-80 overflow-auto rounded-md bg-muted/50 p-3 font-mono text-xs">
          {JSON.stringify(
            {
              id: o.id,
              number: o.number,
              action: o.action,
              input: o.input,
              decision: o.decision,
              result: o.result,
              before: o.before_state,
              after: o.after_state,
            },
            null,
            2,
          )}
        </pre>
      </details>
    </>
  );
}

function StateBox({
  title,
  value,
  empty = "Not read",
}: {
  title: string;
  value: Record<string, unknown> | null;
  empty?: string;
}) {
  return (
    <div className="min-w-0 space-y-1">
      <p className="text-xs font-medium text-muted-foreground uppercase">{title}</p>
      {value ? (
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
          {Object.entries(value).map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-muted-foreground">{k}</dt>
              <dd className="font-mono text-xs break-all">{show(v)}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="text-sm text-muted-foreground">{empty}</p>
      )}
    </div>
  );
}

function PlanView({ plan }: { plan: OperationPreview["plan"] }) {
  return (
    <div className="grid gap-3 text-sm">
      {plan.changes.length ? (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>What</TableHead>
              <TableHead>Now</TableHead>
              <TableHead>After</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {plan.changes.map((c) => (
              <TableRow key={c.field}>
                <TableCell>{c.field}</TableCell>
                <TableCell className="font-mono text-xs">{show(c.from)}</TableCell>
                <TableCell className="font-mono text-xs">{show(c.to)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      ) : (
        <p className="text-muted-foreground">No change: the resource already looks like this.</p>
      )}
      {plan.warnings.length > 0 && (
        <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
          {plan.warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
      {plan.cost && (
        <p>
          <span className="text-muted-foreground">Cost: </span>
          {plan.cost}
        </p>
      )}
    </div>
  );
}

// --- Request a change (from a resource) -------------------------------------------------------------------------------

export function RequestChangeDialog({
  target,
  trigger,
}: {
  target: { connectionId: string; region: string; resourceType: string; resourceId: string; name: string | null };
  trigger?: ReactNode;
}) {
  const navigate = useNavigate();
  const catalog = useCatalog();
  const kill = useKillSwitch();
  const [open, setOpen] = useState(false);
  const [action, setAction] = useState("");
  const [values, setValues] = useState<Record<string, unknown>>({});
  const [preview, setPreview] = useState<OperationPreview | null>(null);
  const actions = useMemo(
    () => (catalog.data ?? []).filter((a) => a.resourceTypes.includes(target.resourceType)),
    [catalog.data, target.resourceType],
  );
  const def = actions.find((a) => a.id === action);
  // Idempotency: one key per preview, so a double click never makes two changes.
  const key = useMemo(() => (preview ? `ui-${preview.id}` : ""), [preview]);

  const reset = () => {
    setAction("");
    setValues({});
    setPreview(null);
  };
  const doPreview = useMutation({
    mutationFn: () =>
      api.post<OperationPreview>("/operations/preview", {
        connectionId: target.connectionId,
        region: target.region,
        resourceType: target.resourceType,
        resourceId: target.resourceId,
        action,
        input: inputOf(def, values),
      }),
    onSuccess: setPreview,
    onError: (e) => toast.error(messageOf(e)),
  });
  const doRequest = useMutation({
    mutationFn: () =>
      api.post<{ id: string; number: number; status: string }>("/operations", {
        previewId: preview!.id,
        idempotencyKey: key,
      }),
    onSuccess: (r) => {
      toast.success(`Change #${r.number} requested.`);
      setOpen(false);
      reset();
      navigate(`/operations/${r.id}`);
    },
    onError: (e) => toast.error(messageOf(e)),
  });

  if (!actions.length && !catalog.isLoading) return null;
  const blocked = preview && (preview.decision.decision === "deny" || preview.operatorMissing);
  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        setOpen(v);
        if (!v) reset();
      }}
    >
      <DialogTrigger asChild>
        {trigger ?? (
          <Button variant="outline">
            <Wrench /> Change…
          </Button>
        )}
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{preview ? `Preview: ${preview.label}` : "Change this resource"}</DialogTitle>
          <DialogDescription>
            {target.name ?? target.resourceId} · {target.region}. OpsX reads the resource now, shows what would change
            and who must agree; nothing is sent before you request it and the required approvals are in.
          </DialogDescription>
        </DialogHeader>
        {kill.data?.paused && (
          <Alert>
            <CirclePause />
            <AlertTitle>Operations are paused</AlertTitle>
            <AlertDescription>
              You can still request; it waits until a Platform Admin resumes operations.
            </AlertDescription>
          </Alert>
        )}
        {!preview ? (
          <form
            className="grid gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (action) doPreview.mutate();
            }}
          >
            <div className="grid gap-2">
              <Label htmlFor="op-action">Action</Label>
              <Select
                value={action}
                onValueChange={(v) => {
                  setAction(v);
                  setValues({});
                }}
              >
                <SelectTrigger id="op-action" className="w-full">
                  <SelectValue placeholder="Choose what to do" />
                </SelectTrigger>
                <SelectContent>
                  {actions.map((a) => (
                    <SelectItem key={a.id} value={a.id}>
                      {a.label} · {RISK[a.risk]?.toLowerCase()}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {def?.fields.map((f) => (
              <FieldInput
                key={f.key}
                field={f}
                value={values[f.key]}
                onChange={(v) => setValues((s) => ({ ...s, [f.key]: v }))}
              />
            ))}
            <DialogFooter>
              <Button type="submit" disabled={!action || doPreview.isPending}>
                {doPreview.isPending ? "Reading the resource…" : "Preview"}
              </Button>
            </DialogFooter>
          </form>
        ) : (
          <div className="grid gap-4">
            <div className="flex flex-wrap items-center gap-2">
              <RiskBadge risk={preview.risk} />
              <Badge variant="outline" className="font-normal">
                {envWord(preview.environment)}
              </Badge>
              <span className="text-xs text-muted-foreground">{preview.environmentReason}</span>
            </div>
            <PlanView plan={preview.plan} />
            <Alert variant={preview.decision.decision === "deny" ? "destructive" : "default"}>
              <ShieldCheck />
              <AlertTitle>
                {preview.decision.decision === "deny"
                  ? "Not allowed"
                  : preview.decision.approvals
                    ? `Needs ${preview.decision.approvals === 2 ? "two approvers" : "one approver"} (not you)`
                    : "No approval needed; it is recorded"}
              </AlertTitle>
              <AlertDescription>{preview.decision.reason}</AlertDescription>
            </Alert>
            {preview.operatorMissing && (
              <DataState kind="not-connected" title="OpsX can't make this change here yet">
                The Operator role for this action isn't enabled on the connection. A Tenant Admin deploys it and checks
                it in the connection's Setup tab.
              </DataState>
            )}
            <p className="text-xs text-muted-foreground">
              Preview valid until {formatTime(preview.expiresAt)}. Right before sending, OpsX reads the resource again:
              if anything changed, nothing is sent.
            </p>
            <DialogFooter className="gap-2">
              <Button variant="outline" onClick={() => setPreview(null)}>
                Back
              </Button>
              <Button disabled={!!blocked || doRequest.isPending} onClick={() => doRequest.mutate()}>
                {doRequest.isPending
                  ? "Requesting…"
                  : preview.decision.approvals
                    ? "Request approval"
                    : "Request change"}
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function inputOf(def: CatalogAction | undefined, values: Record<string, unknown>): Record<string, unknown> {
  if (!def) return {};
  const out: Record<string, unknown> = {};
  for (const f of def.fields) {
    const v = values[f.key];
    if (v === undefined || v === "") continue;
    out[f.key] = f.type === "number" ? Number(v) : v;
  }
  return out;
}

function FieldInput({
  field,
  value,
  onChange,
}: {
  field: CatalogAction["fields"][number];
  value: unknown;
  onChange: (v: unknown) => void;
}) {
  const id = `op-field-${field.key}`;
  if (field.type === "bool")
    return (
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          className="size-4"
          checked={value === true}
          onChange={(e) => onChange(e.target.checked)}
        />
        {field.label}
      </label>
    );
  if (field.type === "tags") {
    const tags = (value as Array<{ key: string; value: string }>) ?? [{ key: "", value: "" }];
    const set = (i: number, k: "key" | "value", v: string) =>
      onChange(tags.map((t, j) => (j === i ? { ...t, [k]: v } : t)));
    return (
      <fieldset className="grid gap-2">
        <legend className="mb-1 text-sm font-medium">{field.label}</legend>
        {tags.map((t, i) => (
          <div key={i} className="grid grid-cols-[1fr_1fr_auto] gap-2">
            <Input
              aria-label={`Tag ${i + 1} key`}
              placeholder="Key"
              value={t.key}
              onChange={(e) => set(i, "key", e.target.value)}
            />
            <Input
              aria-label={`Tag ${i + 1} value`}
              placeholder="Value"
              value={t.value}
              onChange={(e) => set(i, "value", e.target.value)}
            />
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Remove tag"
              onClick={() => onChange(tags.filter((_, j) => j !== i))}
            >
              <X />
            </Button>
          </div>
        ))}
        {tags.length < 10 && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="w-fit"
            onClick={() => onChange([...tags, { key: "", value: "" }])}
          >
            <Plus /> Tag
          </Button>
        )}
      </fieldset>
    );
  }
  return (
    <div className="grid gap-2">
      <Label htmlFor={id}>
        {field.label}
        {field.required ? "" : " (optional)"}
      </Label>
      <Input
        id={id}
        type={field.type === "number" ? "number" : "text"}
        required={field.required}
        placeholder={field.placeholder}
        value={(value as string | undefined) ?? ""}
        onChange={(e) => onChange(e.target.value)}
      />
      {field.help && <p className="text-xs text-muted-foreground">{field.help}</p>}
    </div>
  );
}

// --- Policies (Security Admin) ----------------------------------------------------------------------------------------

const EFFECT: Record<string, { tone: Tone; word: string }> = {
  allow: { tone: "ok", word: "Allow" },
  approve: { tone: "warn", word: "Needs approval" },
  deny: { tone: "bad", word: "Deny" },
};
const ANY = "__any";

function PoliciesCard({ manage, label }: { manage: boolean; label: (id: string) => string }) {
  const qc = useQueryClient();
  const me = useMe().data;
  const can = useCan();
  const catalog = useCatalog();
  const policies = useQuery({
    queryKey: ["operation-policies"],
    queryFn: () => api.get<OperationPolicyRow[]>("/operations/policies"),
  });
  const tenants = (me?.tenants ?? []).filter((t) => can({ kind: "operation.policy.manage", tenantId: t.id }));
  const [form, setForm] = useState({ tenantId: "", effect: "allow", action: ANY, environment: ANY, note: "" });
  const add = useMutation({
    mutationFn: () =>
      api.post("/operations/policies", {
        tenantId: form.tenantId,
        effect: form.effect,
        actions: form.action === ANY ? [] : [form.action],
        environment: form.environment === ANY ? null : form.environment,
        note: form.note,
      }),
    onSuccess: async () => {
      toast.success("Policy added and recorded.");
      setForm((f) => ({ ...f, note: "" }));
      await qc.invalidateQueries({ queryKey: ["operation-policies"] });
    },
    onError: (e) => toast.error(messageOf(e)),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.del(`/operations/policies/${id}`),
    onSuccess: async () => {
      toast.success("Policy removed and recorded.");
      await qc.invalidateQueries({ queryKey: ["operation-policies"] });
    },
    onError: (e) => toast.error(messageOf(e)),
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle>Who may change what</CardTitle>
        <CardDescription>
          Deny beats needs-approval beats allow; with no matching policy a change is denied. On top, production changes
          of medium risk always need one approver, high risk two (approval matrix). Engineers request; nobody approves
          their own request.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-6">
        {policies.isLoading ? (
          <DataState kind="loading" rows={3} />
        ) : policies.error ? (
          <DataState kind="error" error={policies.error} />
        ) : !policies.data!.length ? (
          <DataState kind="empty" title="No policy yet">
            Every change is denied until a Security Admin adds one.
          </DataState>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Customer</TableHead>
                <TableHead>Effect</TableHead>
                <TableHead>Applies to</TableHead>
                <TableHead className="hidden md:table-cell">Note</TableHead>
                {manage && <TableHead className="w-12" />}
              </TableRow>
            </TableHeader>
            <TableBody>
              {policies.data!.map((p) => (
                <TableRow key={p.id}>
                  <TableCell>{p.tenant_name}</TableCell>
                  <TableCell>
                    <StatusText tone={EFFECT[p.effect]!.tone}>{EFFECT[p.effect]!.word}</StatusText>
                  </TableCell>
                  <TableCell className="text-sm">
                    {p.actions.length ? p.actions.map(label).join(", ") : "Every action"}
                    {p.environment ? ` · ${envWord(p.environment).toLowerCase()} only` : ""}
                    {p.region ? ` · ${p.region}` : ""}
                  </TableCell>
                  <TableCell className="hidden text-sm text-muted-foreground md:table-cell">{p.note}</TableCell>
                  {manage && (
                    <TableCell>
                      {can({ kind: "operation.policy.manage", tenantId: p.tenant_id }) && (
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label="Remove policy"
                          disabled={remove.isPending}
                          onClick={() => remove.mutate(p.id)}
                        >
                          <Trash2 />
                        </Button>
                      )}
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        {manage && tenants.length > 0 && (
          <form
            className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5 lg:items-end"
            onSubmit={(e) => {
              e.preventDefault();
              add.mutate();
            }}
          >
            <div className="grid gap-2">
              <Label htmlFor="pol-tenant">Customer</Label>
              <Select value={form.tenantId} onValueChange={(v) => setForm((f) => ({ ...f, tenantId: v }))}>
                <SelectTrigger id="pol-tenant" className="w-full">
                  <SelectValue placeholder="Choose" />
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
              <Label htmlFor="pol-effect">Effect</Label>
              <Select value={form.effect} onValueChange={(v) => setForm((f) => ({ ...f, effect: v }))}>
                <SelectTrigger id="pol-effect" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="allow">Allow</SelectItem>
                  <SelectItem value="approve">Needs approval</SelectItem>
                  <SelectItem value="deny">Deny</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="pol-action">Action</Label>
              <Select value={form.action} onValueChange={(v) => setForm((f) => ({ ...f, action: v }))}>
                <SelectTrigger id="pol-action" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ANY}>Every action</SelectItem>
                  {(catalog.data ?? []).map((a) => (
                    <SelectItem key={a.id} value={a.id}>
                      {a.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="pol-env">Environment</Label>
              <Select value={form.environment} onValueChange={(v) => setForm((f) => ({ ...f, environment: v }))}>
                <SelectTrigger id="pol-env" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ANY}>Any</SelectItem>
                  <SelectItem value="production">Production</SelectItem>
                  <SelectItem value="non_production">Non-production</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2 sm:col-span-2 lg:col-span-4">
              <Label htmlFor="pol-note">Why (recorded)</Label>
              <Input
                id="pol-note"
                required
                maxLength={300}
                value={form.note}
                onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))}
                placeholder="e.g. Engineers may run routine changes in lab"
              />
            </div>
            <Button type="submit" disabled={!form.tenantId || !form.note || add.isPending}>
              <Plus /> Add policy
            </Button>
          </form>
        )}
        {!manage && <p className="text-sm text-muted-foreground">Only a Security Admin adds or removes policies.</p>}
      </CardContent>
    </Card>
  );
}

// --- Kill switch (Administration) -------------------------------------------------------------------------------------

export function KillSwitchCard() {
  const qc = useQueryClient();
  const can = useCan();
  const kill = useKillSwitch();
  const [reason, setReason] = useState("");
  const set = useMutation({
    mutationFn: (paused: boolean) =>
      api.put<KillSwitchState>("/operations/kill-switch", { paused, reason: paused ? reason || undefined : undefined }),
    onSuccess: async (s) => {
      toast.success(
        s.paused ? "Operations paused: nothing is sent to AWS." : "Operations resumed: waiting changes continue.",
      );
      setReason("");
      await qc.invalidateQueries({ queryKey: ["kill-switch"] });
      await qc.invalidateQueries({ queryKey: ["operations"] });
    },
    onError: (e) => toast.error(messageOf(e)),
  });
  if (!can({ kind: "operations.kill_switch" })) return null;
  const k = kill.data;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          Operations kill switch{" "}
          {k && <StatusText tone={k.paused ? "warn" : "ok"}>{k.paused ? "Paused" : "Running"}</StatusText>}
        </CardTitle>
        <CardDescription>
          Pausing stops OpsX from sending any change to any AWS account, at once. Changes already sent are followed to
          their read-back; waiting ones continue when you resume. Both are recorded.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {kill.isLoading ? (
          <DataState kind="loading" rows={1} />
        ) : kill.error ? (
          <DataState kind="error" error={kill.error} />
        ) : k!.paused ? (
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-sm text-muted-foreground">
              Paused {k!.pausedBy ? `by ${k!.pausedBy} ` : ""}
              {formatAgo(k!.pausedAt)}
              {k!.reason ? `: ${k!.reason}` : ""}.
            </p>
            <Button disabled={set.isPending} onClick={() => set.mutate(false)}>
              <CirclePlay /> Resume operations
            </Button>
          </div>
        ) : (
          <form
            className="flex flex-wrap items-end gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              set.mutate(true);
            }}
          >
            <div className="grid min-w-60 flex-1 gap-2">
              <Label htmlFor="kill-reason">Reason (recorded)</Label>
              <Input
                id="kill-reason"
                maxLength={500}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="e.g. incident in progress"
              />
            </div>
            <Button type="submit" variant="destructive" disabled={set.isPending}>
              <CirclePause /> Pause all operations
            </Button>
          </form>
        )}
      </CardContent>
    </Card>
  );
}

// --- Operator roles (connection Setup tab) ----------------------------------------------------------------------------

export function OperatorRolesCard({ connectionId, manage }: { connectionId: string; manage: boolean }) {
  const qc = useQueryClient();
  const setup = useQuery({
    queryKey: ["operator-setup", connectionId],
    queryFn: () => api.get<OperatorSetup>(`/operations/operator/${connectionId}`),
  });
  const [tiers, setTiers] = useState<string[] | null>(null);
  const check = useMutation({
    mutationFn: (t: string[]) =>
      api.post<{ enabled: string[]; check: OperatorSetup["check"] }>(`/operations/operator/${connectionId}`, {
        tiers: t,
      }),
    onSuccess: async (r, asked) => {
      if (!asked.length) toast.success("Changes are off for this connection.");
      else if (r.enabled.length === asked.length) toast.success("Every role checked and enabled.");
      else toast.error("Some roles failed the check and stay off: see below.");
      setTiers(null);
      await qc.invalidateQueries({ queryKey: ["operator-setup", connectionId] });
    },
    onError: (e) => toast.error(messageOf(e)),
  });
  if (setup.isLoading) return <DataState kind="loading" rows={3} />;
  if (setup.error) return <DataState kind="error" error={setup.error} />;
  const s = setup.data!;
  const chosen = tiers ?? s.tiers.filter((t) => t.enabled).map((t) => t.tier);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Let OpsX make approved changes (Operator roles)</CardTitle>
        <CardDescription>
          Off until your AWS administrator deploys these roles and OpsX checks them. Each allows only its tier's actions
          in this connection's Regions, and denies any IAM change to OpsX's own roles and any change to CloudTrail.
          Nothing here deletes or terminates.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-6">
        <ul className="divide-y text-sm">
          {s.tiers.map((t) => {
            const c = s.check?.find((x) => x.tier === t.tier);
            return (
              <li key={t.tier} className="grid gap-1 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="flex items-center gap-2 font-medium">
                    {manage && (
                      <input
                        type="checkbox"
                        className="size-4"
                        checked={chosen.includes(t.tier)}
                        onChange={(e) =>
                          setTiers(e.target.checked ? [...chosen, t.tier] : chosen.filter((x) => x !== t.tier))
                        }
                      />
                    )}
                    {t.label}
                  </label>
                  <StatusText tone={t.enabled ? "ok" : c && !c.ok ? "bad" : "unknown"}>
                    {t.enabled ? "Enabled" : c && !c.ok ? "Check failed" : "Off"}
                  </StatusText>
                </div>
                <div className="font-mono text-xs break-all text-muted-foreground">{t.roleArn}</div>
                {c?.error && <p className="text-xs text-status-bad">{c.error}</p>}
              </li>
            );
          })}
        </ul>
        {s.checkedAt && (
          <p className="text-xs text-muted-foreground">
            Last checked {formatAgo(s.checkedAt)} by assuming each role once (no change made).
          </p>
        )}
        {manage && (
          <div className="flex flex-wrap gap-2">
            <Button disabled={check.isPending || !s.cloudFormation} onClick={() => check.mutate(chosen)}>
              <ShieldCheck /> {check.isPending ? "Checking…" : "Check and save"}
            </Button>
            {!s.cloudFormation && <p className="self-center text-sm text-muted-foreground">{s.note}</p>}
          </div>
        )}
        {s.cloudFormation != null && (
          <JsonBlock
            title="CloudFormation template (Operator roles)"
            value={s.cloudFormation}
            file="opsx-operator-roles.json"
          />
        )}
        <JsonBlock
          title="Demo instance (throwaway t3.micro, Environment=lab)"
          value={s.demoInstance}
          file="opsx-demo-instance.json"
        />
      </CardContent>
    </Card>
  );
}
