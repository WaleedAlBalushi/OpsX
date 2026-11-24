import type { ActivityRow, VerificationRun } from "@opsx/contracts";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link2, Play, Search } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { DataState } from "@/components/opsx/data-state";
import { PageHeader } from "@/components/opsx/page";
import { StatusText, type Tone } from "@/components/opsx/status";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api, messageOf } from "@/lib/api";
import { formatAgo, formatTime } from "@/lib/format";
import { useCan, useMe } from "@/lib/session";

interface Chain {
  tenant_id: string | null;
  tenant_name: string | null;
  events: number;
  head: string | null;
  updated_at: string;
}

const OUTCOME: Record<ActivityRow["outcome"], { tone: Tone; word: string }> = {
  succeeded: { tone: "ok", word: "Succeeded" },
  failed: { tone: "bad", word: "Failed" },
  denied: { tone: "warn", word: "Denied" },
};

export function ActivityPage() {
  return (
    <>
      <PageHeader title="Activity & Evidence" question="Who did what, and can we prove it?" />
      <div className="grid grid-cols-1 gap-6 @5xl/main:grid-cols-2">
        <ChainsCard />
        <VerificationsCard />
      </div>
      <TimelineCard />
    </>
  );
}

function ChainsCard() {
  const chains = useQuery({ queryKey: ["chains"], queryFn: () => api.get<Chain[]>("/activity/chains") });
  return (
    <Card>
      <CardHeader>
        <CardTitle>Evidence chains</CardTitle>
        <CardDescription>
          One hash chain per customer plus one for the organization. Editing or removing any record breaks every later
          link.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {chains.isLoading ? (
          <DataState kind="loading" rows={2} />
        ) : chains.error ? (
          <DataState kind="error" error={chains.error} onRetry={() => void chains.refetch()} />
        ) : !chains.data?.length ? (
          <DataState kind="empty">No evidence recorded in this scope yet.</DataState>
        ) : (
          <ul className="divide-y">
            {chains.data.map((c) => (
              <li key={c.tenant_id ?? "org"} className="flex items-center gap-3 py-2.5">
                <Link2 className="size-4 text-muted-foreground" aria-hidden />
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium">{c.tenant_name ?? "Organization"}</div>
                  <div className="truncate font-mono text-xs text-muted-foreground" title={c.head ?? ""}>
                    head {c.head ? `${c.head.slice(0, 16)}…` : "none"}
                  </div>
                </div>
                <div className="text-right text-sm tabular-nums">
                  {c.events} <span className="text-muted-foreground">events</span>
                  <div className="text-xs text-muted-foreground">{formatAgo(c.updated_at)}</div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function runTone(r: VerificationRun): { tone: Tone; word: string } {
  if (r.status === "running") return { tone: "running", word: "Running" };
  if (r.status === "failed") return { tone: "bad", word: "Run failed" };
  return r.broken_chains === 0
    ? { tone: "ok", word: "All chains intact" }
    : { tone: "bad", word: `${r.broken_chains} broken` };
}

function VerificationsCard() {
  const can = useCan();
  const { data: me } = useMe();
  const qc = useQueryClient();
  const orgWide = !!me?.bindings.some((b) => b.tenantId === null);
  const runs = useQuery({
    queryKey: ["verifications"],
    queryFn: () => api.get<VerificationRun[]>("/evidence/verifications"),
    refetchInterval: (q) => (q.state.data?.some((r) => r.status === "running") ? 2_000 : false),
  });
  const start = useMutation({
    mutationFn: () => api.post<{ id: string }>("/evidence/verifications"),
    onSuccess: async () => {
      toast.success("Verification started. It runs in the background and survives restarts.");
      await qc.invalidateQueries({ queryKey: ["verifications"] });
    },
    onError: (e) => toast.error(messageOf(e)),
  });
  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-4">
        <div className="space-y-1.5">
          <CardTitle>Chain verification</CardTitle>
          <CardDescription>
            A durable job re-computes every hash. It continues where it stopped if a worker restarts.
          </CardDescription>
        </div>
        {can({ kind: "evidence.verify" }) && (
          <Button size="sm" onClick={() => start.mutate()} disabled={start.isPending}>
            <Play /> Verify now
          </Button>
        )}
      </CardHeader>
      <CardContent>
        {!orgWide ? (
          <DataState kind="empty" title="Organization-level view">
            Verification runs cover every customer, so they are visible to people with an organization-wide role.
          </DataState>
        ) : runs.isLoading ? (
          <DataState kind="loading" rows={2} />
        ) : runs.error ? (
          <DataState kind="error" error={runs.error} onRetry={() => void runs.refetch()} />
        ) : !runs.data?.length ? (
          <DataState kind="empty" title="Never verified">
            The chains haven't been verified yet. A run checks every record and reports the first one that doesn't
            match.
          </DataState>
        ) : (
          <ul className="divide-y">
            {runs.data.slice(0, 6).map((r) => {
              const t = runTone(r);
              const error = r.result?.find((x) => x.error)?.error;
              return (
                <li key={r.id} className="flex items-start gap-3 py-2.5">
                  <div className="min-w-0 flex-1">
                    <StatusText tone={t.tone}>{t.word}</StatusText>
                    <div className="text-xs text-muted-foreground">
                      {formatTime(r.started_at)} · {r.requested_by ?? "system"}
                      {error && <span className="block text-status-bad">{error}</span>}
                    </div>
                  </div>
                  <div className="text-right text-sm tabular-nums">
                    {r.events_checked} <span className="text-muted-foreground">events</span>
                    <div className="text-xs text-muted-foreground">{r.chains} chains</div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function TimelineCard() {
  const [q, setQ] = useState("");
  const [search, setSearch] = useState("");
  const feed = useInfiniteQuery({
    queryKey: ["activity", search],
    initialPageParam: "",
    queryFn: ({ pageParam }) =>
      api.get<{ items: ActivityRow[]; next: string | null }>(
        `/activity?limit=50${pageParam ? `&before=${pageParam}` : ""}${search ? `&q=${encodeURIComponent(search)}` : ""}`,
      ),
    getNextPageParam: (p) => p.next ?? undefined,
  });
  const items = feed.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <Card>
      <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1.5">
          <CardTitle>Timeline</CardTitle>
          <CardDescription>
            Every recorded action in this scope, newest first. A record says only what its source can prove.
          </CardDescription>
        </div>
        <form
          role="search"
          className="relative w-full sm:w-64"
          onSubmit={(e) => {
            e.preventDefault();
            setSearch(q.trim());
          }}
        >
          <Search className="absolute top-2.5 left-2.5 size-4 text-muted-foreground" aria-hidden />
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search action or actor"
            className="pl-8"
            aria-label="Search activity"
          />
        </form>
      </CardHeader>
      <CardContent>
        {feed.isLoading ? (
          <DataState kind="loading" rows={5} />
        ) : feed.error ? (
          <DataState kind="error" error={feed.error} onRetry={() => void feed.refetch()} />
        ) : !items.length ? (
          <DataState kind="empty">
            {search ? `Nothing matches "${search}".` : "No activity recorded in this scope yet."}
          </DataState>
        ) : (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>When</TableHead>
                  <TableHead>Action</TableHead>
                  <TableHead className="hidden md:table-cell">Actor</TableHead>
                  <TableHead className="hidden lg:table-cell">Scope</TableHead>
                  <TableHead>Result</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((e) => (
                  <TableRow key={e.id}>
                    <TableCell className="whitespace-nowrap text-muted-foreground" title={formatTime(e.occurred_at)}>
                      {formatAgo(e.occurred_at)}
                    </TableCell>
                    <TableCell>
                      <span className="font-mono text-xs">{e.action}</span>
                      {e.target_type === "operation" && e.target_id ? (
                        <Link
                          className="block text-xs text-muted-foreground underline"
                          to={`/operations/${e.target_id}`}
                        >
                          operation: its steps and AWS calls
                        </Link>
                      ) : (
                        e.target_type && <div className="text-xs text-muted-foreground">{e.target_type}</div>
                      )}
                    </TableCell>
                    <TableCell className="hidden max-w-56 truncate md:table-cell">
                      {e.actor_label}
                      {e.actor_type !== "user" && (
                        <Badge variant="outline" className="ml-1.5">
                          {e.actor_type}
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell className="hidden lg:table-cell">{e.tenant_name ?? "Organization"}</TableCell>
                    <TableCell>
                      <StatusText tone={OUTCOME[e.outcome].tone}>{OUTCOME[e.outcome].word}</StatusText>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {feed.hasNextPage && (
              <div className="mt-4 flex justify-center">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void feed.fetchNextPage()}
                  disabled={feed.isFetchingNextPage}
                >
                  {feed.isFetchingNextPage ? "Loading…" : "Load older"}
                </Button>
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
