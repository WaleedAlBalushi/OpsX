import {
  AWS_TYPE_LABEL,
  type AwsConnectionRow,
  type ResourceDetail,
  type ResourceList,
  type ResourceListRow,
} from "@opsx/contracts";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ArrowLeft, ChevronLeft, ChevronRight, ExternalLink, PlugZap, Search } from "lucide-react";
import { useState } from "react";
import { Link, Route, Routes, useSearchParams } from "react-router-dom";
import { DataState } from "@/components/opsx/data-state";
import { ConditionText, EvidenceText } from "@/components/opsx/health";
import { Kpi, KpiRow, PageHeader } from "@/components/opsx/page";
import { StatusText } from "@/components/opsx/status";
import { TimeSeries } from "@/components/opsx/time-series";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api } from "@/lib/api";
import { formatAgo, formatTime } from "@/lib/format";
import { useCan } from "@/lib/session";
import { RequestChangeDialog } from "@/pages/operations";

// Infrastructure Explorer (Phase 2b): what discovery has read, where, and when. Nothing here is invented: an empty
// list means nothing was read, and the page says why.

export const typeLabel = (t: string) => AWS_TYPE_LABEL[t] ?? t.replace(/_/g, " ");

const RELATION: Record<string, string> = {
  in_vpc: "in VPC",
  in_subnet: "in subnet",
  attached_to: "attached to",
  uses: "uses",
  associated_with: "associated with",
  routes_to: "routes to",
  allows_from: "allows traffic from",
  forwards_to: "forwards to",
  targets: "targets",
  member_of: "member of",
  connects: "connects",
  created_from: "created from",
  monitors: "monitors",
};

export function resourceHref(r: Pick<ResourceListRow, "connection_id" | "region" | "type" | "resource_id">) {
  const q = new URLSearchParams({ connection: r.connection_id, region: r.region, type: r.type, id: r.resource_id });
  return `/explorer/resource?${q.toString()}`;
}

export function ExplorerPage() {
  return (
    <Routes>
      <Route index element={<ExplorerList />} />
      <Route path="resource" element={<ResourcePage />} />
    </Routes>
  );
}

const ALL = "__all";
const PAGE = 50;

function ExplorerList() {
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState(params.get("q") ?? "");
  const [selected, setSelected] = useState<ResourceListRow | null>(null);
  const filter = (k: string) => params.get(k) ?? ALL;
  const offset = Number(params.get("offset") ?? 0);
  const set = (k: string, v: string | null) => {
    const next = new URLSearchParams(params);
    if (!v || v === ALL) next.delete(k);
    else next.set(k, v);
    next.delete("offset");
    setParams(next, { replace: true });
  };
  const query = new URLSearchParams();
  for (const k of ["type", "region", "category", "q"]) if (params.get(k)) query.set(k, params.get(k)!);
  query.set("limit", String(PAGE));
  query.set("offset", String(offset));

  const conns = useQuery({
    queryKey: ["aws-connections"],
    queryFn: () => api.get<AwsConnectionRow[]>("/aws/connections"),
  });
  const list = useQuery({
    queryKey: ["resources", query.toString()],
    queryFn: () => api.get<ResourceList>(`/aws/resources?${query.toString()}`),
    placeholderData: keepPreviousData,
  });

  const header = <PageHeader title="Infrastructure Explorer" question="What exists, where, and how is it doing?" />;
  if (conns.data && conns.data.length === 0)
    return (
      <>
        {header}
        <DataState
          kind="not-connected"
          title="No AWS account connected"
          action={
            <Button asChild variant="outline" size="sm">
              <Link to="/customers">
                <PlugZap /> Connect an account
              </Link>
            </Button>
          }
        >
          The Explorer shows only what OpsX has read. Connect an AWS account and pass its doctor first.
        </DataState>
      </>
    );

  const l = list.data;
  const neverRead = conns.data?.every((c) => !c.last_success);
  return (
    <>
      {header}
      <KpiRow>
        <Kpi
          label="Resources"
          value={l ? l.total : null}
          missingReason={list.error ? "Couldn't load" : "Loading…"}
          context="matching the filters, still present"
        />
        <Kpi label="Types" value={l ? l.facets.types.length : null} context="kinds of resource found" />
        <Kpi label="Regions" value={l ? l.facets.regions.length : null} context="with at least one resource" />
        <Kpi
          label="Oldest reading"
          value={l?.oldestRead ? formatAgo(l.oldestRead) : null}
          missingReason="Nothing read yet"
          context="the least recently confirmed resource"
        />
      </KpiRow>
      <Card>
        <CardHeader className="gap-3">
          <div className="flex flex-col gap-2 md:flex-row md:flex-wrap md:items-center">
            <form
              role="search"
              className="relative md:w-64"
              onSubmit={(e) => {
                e.preventDefault();
                set("q", q.trim() || null);
              }}
            >
              <Search className="absolute top-2.5 left-2.5 size-4 text-muted-foreground" aria-hidden />
              <Input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Name or ID"
                className="pl-8"
                aria-label="Search resources"
              />
            </form>
            <FacetSelect
              label="Type"
              all="All types"
              value={filter("type")}
              onChange={(v) => set("type", v)}
              options={l?.facets.types}
              render={typeLabel}
            />
            <FacetSelect
              label="Region"
              all="All Regions"
              value={filter("region")}
              onChange={(v) => set("region", v)}
              options={l?.facets.regions}
            />
            <FacetSelect
              label="Category"
              all="All categories"
              value={filter("category")}
              onChange={(v) => set("category", v)}
              options={l?.facets.categories}
            />
          </div>
        </CardHeader>
        <CardContent>
          {list.isLoading ? (
            <DataState kind="loading" rows={6} />
          ) : list.error ? (
            <DataState kind="error" error={list.error} onRetry={() => void list.refetch()} />
          ) : !l?.items.length ? (
            <DataState kind="empty" title={neverRead ? "Nothing read yet" : "No resource matches"}>
              {neverRead
                ? "Connections exist, but no discovery read has completed. Check each connection's doctor and coverage."
                : "Change or clear the filters."}
            </DataState>
          ) : (
            <>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Resource</TableHead>
                    <TableHead>Type</TableHead>
                    <TableHead className="hidden md:table-cell">Region</TableHead>
                    <TableHead>State</TableHead>
                    <TableHead className="hidden lg:table-cell">Customer</TableHead>
                    <TableHead className="hidden md:table-cell">Read</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {l.items.map((r) => (
                    <TableRow
                      key={`${r.connection_id}|${r.region}|${r.type}|${r.resource_id}`}
                      className="cursor-pointer"
                      onClick={() => setSelected(r)}
                    >
                      <TableCell className="max-w-72">
                        <button
                          type="button"
                          className="block max-w-full truncate text-left font-medium hover:underline"
                          onClick={() => setSelected(r)}
                        >
                          {r.name ?? r.resource_id}
                        </button>
                        {r.name && (
                          <div className="truncate font-mono text-xs text-muted-foreground">{r.resource_id}</div>
                        )}
                      </TableCell>
                      <TableCell>{typeLabel(r.type)}</TableCell>
                      <TableCell className="hidden font-mono text-xs md:table-cell">{r.region}</TableCell>
                      <TableCell>{r.state ?? <span className="text-muted-foreground">—</span>}</TableCell>
                      <TableCell className="hidden lg:table-cell">
                        {r.tenant_name}
                        <div className="text-xs text-muted-foreground">{r.environment_name}</div>
                      </TableCell>
                      <TableCell className="hidden whitespace-nowrap text-muted-foreground md:table-cell">
                        {formatAgo(r.observed_at)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              <div className="mt-4 flex items-center justify-between text-sm text-muted-foreground">
                <span>
                  {offset + 1}–{offset + l.items.length} of {l.total}
                </span>
                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={offset === 0}
                    onClick={() => setParams(withOffset(params, Math.max(0, offset - PAGE)))}
                  >
                    <ChevronLeft /> Previous
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={offset + PAGE >= l.total}
                    onClick={() => setParams(withOffset(params, offset + PAGE))}
                  >
                    Next <ChevronRight />
                  </Button>
                </div>
              </div>
            </>
          )}
        </CardContent>
      </Card>
      <ResourceSheet row={selected} onClose={() => setSelected(null)} />
    </>
  );
}

function withOffset(p: URLSearchParams, offset: number) {
  const next = new URLSearchParams(p);
  if (offset) next.set("offset", String(offset));
  else next.delete("offset");
  return next;
}

function FacetSelect(props: {
  label: string;
  all: string;
  value: string;
  onChange: (v: string) => void;
  options?: { key: string; n: number }[];
  render?: (k: string) => string;
}) {
  const show = props.render ?? ((k: string) => k);
  return (
    <Select value={props.value} onValueChange={props.onChange}>
      <SelectTrigger className="md:w-52" aria-label={props.label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>{props.all}</SelectItem>
        {(props.options ?? []).map((o) => (
          <SelectItem key={o.key} value={o.key}>
            {show(o.key)} · {o.n}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function ResourceSheet({ row, onClose }: { row: ResourceListRow | null; onClose: () => void }) {
  return (
    <Sheet open={!!row} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-full sm:max-w-md">
        {row && (
          <>
            <SheetHeader>
              <SheetTitle className="break-all">{row.name ?? row.resource_id}</SheetTitle>
              <SheetDescription>
                {typeLabel(row.type)} · {row.region} · {row.tenant_name}
              </SheetDescription>
            </SheetHeader>
            <div className="grid gap-4 px-4">
              <dl className="grid grid-cols-[8rem_1fr] gap-2 text-sm">
                <dt className="text-muted-foreground">ID</dt>
                <dd className="font-mono text-xs break-all">{row.resource_id}</dd>
                <dt className="text-muted-foreground">State</dt>
                <dd>{row.state ?? "—"}</dd>
                <dt className="text-muted-foreground">Account</dt>
                <dd className="font-mono text-xs">{row.aws_account_id}</dd>
                <dt className="text-muted-foreground">Environment</dt>
                <dd>{row.environment_name}</dd>
                <dt className="text-muted-foreground">Last confirmed</dt>
                <dd>{formatAgo(row.observed_at)}</dd>
              </dl>
              <Button asChild>
                <Link to={resourceHref(row)}>
                  <ExternalLink /> Open resource page
                </Link>
              </Button>
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

const fmtBytes = (v: number) =>
  v >= 1e9
    ? `${(v / 1e9).toFixed(1)}G`
    : v >= 1e6
      ? `${(v / 1e6).toFixed(1)}M`
      : v >= 1e3
        ? `${(v / 1e3).toFixed(0)}k`
        : v.toFixed(0);

function ResourcePage() {
  const [params] = useSearchParams();
  const can = useCan();
  const key = ["connection", "region", "type", "id"].map((k) => params.get(k) ?? "");
  const detail = useQuery({
    queryKey: ["resource", ...key],
    queryFn: () => api.get<ResourceDetail>(`/aws/resource?${params.toString()}`),
    refetchInterval: 60_000,
  });
  const back = (
    <Button asChild variant="ghost" size="sm" className="w-fit">
      <Link to="/explorer">
        <ArrowLeft /> Infrastructure Explorer
      </Link>
    </Button>
  );
  if (detail.isLoading) return <DataState kind="loading" rows={6} />;
  if (detail.error)
    return (
      <>
        {back}
        <DataState kind="error" error={detail.error} />
      </>
    );
  const d = detail.data!;
  const r = d.resource;
  const metric = (m: string) => d.metrics.find((x) => x.metric === m)?.points ?? [];
  return (
    <>
      {back}
      <PageHeader
        title={r.name ?? r.resource_id}
        question={`${typeLabel(r.type)} · ${r.region} · account ${r.aws_account_id} · ${r.tenant_name}`}
        actions={
          r.gone_at ? (
            <Badge variant="destructive">Gone since {formatTime(r.gone_at)}</Badge>
          ) : can({ kind: "operation.request", tenantId: r.tenant_id }) ? (
            <RequestChangeDialog
              target={{
                connectionId: r.connection_id,
                region: r.region,
                resourceType: r.type,
                resourceId: r.resource_id,
                name: r.name,
              }}
            />
          ) : undefined
        }
      />
      {d.coverage && d.coverage.state !== "complete" && (
        <DataState kind={d.coverage.state === "partial" ? "partial" : "stale"} title="This reading may be out of date">
          The last read of this resource type here ended as “{d.coverage.state.replace(/_/g, " ")}”
          {d.coverage.last_success ? `; last good read ${formatAgo(d.coverage.last_success)}` : ""}.{" "}
          {d.coverage.note ?? ""}
        </DataState>
      )}
      {d.health && (
        <Card>
          <CardHeader>
            <CardTitle className="flex flex-wrap items-center gap-3">
              Health <ConditionText condition={d.health.condition} /> <EvidenceText evidence={d.health.evidence} />
            </CardTitle>
            <CardDescription>
              Status checks {d.health.readAt ? `read ${formatAgo(d.health.readAt)}` : "never read"}.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-6">
            <ul className="list-disc space-y-1 pl-5 text-sm">
              {d.health.reasons.map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
            <div className="grid gap-6 lg:grid-cols-2">
              <TimeSeries
                label="CPU"
                unit="%"
                max={100}
                points={metric("cpu")}
                windowMs={86_400_000}
                gapMs={11 * 60_000}
              />
              <TimeSeries
                label="Network in"
                unit="B / 5 min"
                points={metric("net_in")}
                windowMs={86_400_000}
                gapMs={11 * 60_000}
                format={fmtBytes}
              />
              <TimeSeries
                label="Network out"
                unit="B / 5 min"
                points={metric("net_out")}
                windowMs={86_400_000}
                gapMs={11 * 60_000}
                format={fmtBytes}
              />
              <div className="self-center text-sm text-muted-foreground">
                Memory and disk use aren't in CloudWatch without the CloudWatch agent: OpsX doesn't show or guess them.
              </div>
            </div>
          </CardContent>
        </Card>
      )}
      <div className="grid grid-cols-1 gap-6 @5xl/main:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Configuration</CardTitle>
            <CardDescription>As AWS returned it, last confirmed {formatAgo(r.observed_at)}.</CardDescription>
          </CardHeader>
          <CardContent>
            <dl className="grid grid-cols-[minmax(8rem,auto)_1fr] gap-x-4 gap-y-2 text-sm">
              {Object.entries(r.config).map(([k, v]) => (
                <div key={k} className="contents">
                  <dt className="text-muted-foreground">{k}</dt>
                  <dd className="font-mono text-xs break-all">
                    {v === null || v === undefined ? "—" : typeof v === "object" ? JSON.stringify(v) : String(v)}
                  </dd>
                </div>
              ))}
            </dl>
            {Object.keys(r.tags).length > 0 && (
              <div className="mt-4 flex flex-wrap gap-1.5">
                {Object.entries(r.tags).map(([k, v]) => (
                  <Badge key={k} variant="secondary" className="font-normal">
                    {k}={v}
                  </Badge>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Relationships</CardTitle>
            <CardDescription>Only links read from AWS configuration; each names the call it came from.</CardDescription>
          </CardHeader>
          <CardContent>
            {!d.links.length ? (
              <DataState kind="empty">No relationship read for this resource.</DataState>
            ) : (
              <ul className="divide-y text-sm">
                {d.links.map((l, i) => (
                  <li
                    key={i}
                    className="flex items-start justify-between gap-3 py-2"
                    title={`${l.evidence.call} · ${l.evidence.field}`}
                  >
                    <div className="min-w-0">
                      <span className="text-muted-foreground">
                        {l.direction === "out"
                          ? (RELATION[l.relation] ?? l.relation)
                          : `${RELATION[l.relation] ?? l.relation} this, from`}
                      </span>{" "}
                      {l.known ? (
                        <Link
                          className="font-medium hover:underline"
                          to={resourceHref({
                            connection_id: r.connection_id,
                            region: r.region,
                            type: l.type,
                            resource_id: l.id,
                          })}
                        >
                          {l.name ?? l.id}
                        </Link>
                      ) : (
                        <span className="font-mono text-xs">{l.id}</span>
                      )}
                      <div className="text-xs text-muted-foreground">
                        {typeLabel(l.type)}
                        {!l.known && " · not read by OpsX"}
                        {l.layer === "inferred" && " · inferred"}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Changes seen</CardTitle>
          <CardDescription>
            Differences between OpsX's reads: confirmed changes, without who made them (see the API calls below).
          </CardDescription>
        </CardHeader>
        <CardContent>
          {!d.changes.length ? (
            <DataState kind="empty">No change seen since OpsX started reading this resource.</DataState>
          ) : (
            <ul className="divide-y text-sm">
              {d.changes.map((c, i) => (
                <li key={i} className="grid gap-1 py-2">
                  <div className="flex justify-between gap-2">
                    <StatusText tone={c.kind === "deleted" ? "bad" : c.kind === "created" ? "ok" : "info"}>
                      {c.kind}
                    </StatusText>
                    <span className="text-xs text-muted-foreground">{formatTime(c.detected_at)}</span>
                  </div>
                  {c.fields.length > 0 && (
                    <div className="font-mono text-xs text-muted-foreground">{c.fields.join(", ")}</div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Recent API calls naming this resource</CardTitle>
          <CardDescription>
            CloudTrail write events (last 90 days). An API call says who asked for what; it isn't proof of the resulting
            change.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {!d.apiCalls.length ? (
            <DataState kind="empty">
              No write call naming this resource has been read. CloudTrail is polled every 5–30 minutes; calls before
              the connection aren't read.
            </DataState>
          ) : (
            <ul className="divide-y text-sm">
              {d.apiCalls.map((c, i) => (
                <li key={i} className="grid gap-0.5 py-2">
                  <div className="flex justify-between gap-2">
                    <span className="font-mono text-xs">{c.event_name}</span>
                    <StatusText tone={c.outcome === "success" ? "ok" : "warn"}>
                      {c.outcome === "success" ? "Accepted" : `Refused · ${c.error_code ?? "error"}`}
                    </StatusText>
                  </div>
                  <div className="truncate text-xs text-muted-foreground" title={c.actor ?? ""}>
                    {formatTime(c.event_time)} · {c.actor ?? "actor not recorded"}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
      <details className="rounded-lg border p-4 text-sm">
        <summary className="cursor-pointer font-medium">Evidence: raw fields</summary>
        <dl className="mt-3 grid grid-cols-[10rem_1fr] gap-2">
          <dt className="text-muted-foreground">Read by</dt>
          <dd className="font-mono text-xs">{r.collector}</dd>
          <dt className="text-muted-foreground">ARN</dt>
          <dd className="font-mono text-xs break-all">{r.arn ?? "—"}</dd>
          <dt className="text-muted-foreground">Last confirmed</dt>
          <dd>{formatTime(r.observed_at)}</dd>
        </dl>
        <pre className="mt-3 max-h-80 overflow-auto rounded-md bg-muted/50 p-3 font-mono text-xs">
          {JSON.stringify({ config: r.config, status: r.status, tags: r.tags }, null, 2)}
        </pre>
      </details>
    </>
  );
}
