import {
  AWS_TYPE_LABEL,
  type TopologyNode,
  type TopologyRegion,
  type TopologyTone,
  type TopologyView,
  type TopologyVpc,
} from "@opsx/contracts";
import { useQuery } from "@tanstack/react-query";
import { Globe } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { DataState } from "@/components/opsx/data-state";
import { PageHeader } from "@/components/opsx/page";
import { StatusText, type Tone } from "@/components/opsx/status";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api } from "@/lib/api";
import { formatAgo } from "@/lib/format";
import { resourceHref } from "@/pages/explorer";
import { ConnectionPicker } from "@/pages/security";

// Architecture & Topology (Phase 3c): how it is connected, drawn only from discovered resources and the links read
// from AWS (ported layout from OpsX v2 topology.ts): account → Region → VPC → Availability Zone → subnet → resources.
// What OpsX couldn't read is marked "details not read", never filled in; inferred links are labelled as such.

const TONE: Record<TopologyTone, Tone> = { ok: "ok", warn: "warn", bad: "bad", unk: "unknown", info: "info" };
const label = (t: string) => AWS_TYPE_LABEL[t] ?? t.replace(/_/g, " ");
const TIER: Record<string, string> = {
  public: "Public",
  private: "Private",
  isolated: "Isolated",
  unknown: "Public or private unknown",
};

function NodeChip({ n, connectionId }: { n: TopologyNode; connectionId: string }) {
  const [region, type, id] = n.row ? n.row.split("|") : [];
  const name = n.name || n.id;
  return (
    <div
      className="min-w-0 rounded-md border bg-background px-2 py-1.5 text-xs"
      title={n.missing ?? n.placed ?? n.health}
    >
      <div className="flex items-center justify-between gap-2">
        {region && type && id ? (
          <Link
            className="truncate font-medium hover:underline"
            to={resourceHref({ connection_id: connectionId, region, type, resource_id: id })}
          >
            {name}
          </Link>
        ) : (
          <span className="truncate font-medium">{name}</span>
        )}
        <StatusText tone={TONE[n.tone]} className="text-xs">
          {n.health}
        </StatusText>
      </div>
      <div className="truncate text-muted-foreground">
        {n.subtype ?? label(n.type)}
        {n.badges.length ? ` · ${n.badges.join(" · ")}` : ""}
      </div>
      {n.missing && <div className="text-status-warn">{n.missing}</div>}
      {n.children.length > 0 && (
        <div className="mt-1 grid gap-1 border-l pl-2">
          {n.children.map((c) => (
            <NodeChip key={c.key} n={c} connectionId={connectionId} />
          ))}
        </div>
      )}
    </div>
  );
}

function Vpc({ v, connectionId }: { v: TopologyVpc; connectionId: string }) {
  return (
    <div className="grid gap-3 rounded-lg border-2 border-dashed p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold">{v.name || v.id}</span>
        <span className="font-mono text-xs text-muted-foreground">{v.cidr ?? "CIDR not read"}</span>
        {v.isDefault && <Badge variant="secondary">default VPC</Badge>}
        {v.missing && <span className="text-xs text-status-warn">{v.missing}</span>}
      </div>
      {(v.edge.length > 0 || v.lbs.length > 0) && (
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {[...v.edge, ...v.lbs].map((n) => (
            <NodeChip key={n.key} n={n} connectionId={connectionId} />
          ))}
        </div>
      )}
      <div className="grid gap-3 lg:grid-cols-[repeat(auto-fit,minmax(16rem,1fr))]">
        {v.zones.map((z) => (
          <div key={z.zone} className="grid content-start gap-2 rounded-md bg-muted/40 p-2">
            <div className="text-xs font-medium text-muted-foreground">Availability Zone {z.zone}</div>
            {z.subnets.map((s) => (
              <div key={s.key} className="grid gap-1.5 rounded-md border bg-card p-2">
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <span className="truncate text-sm font-medium">{s.name || s.id}</span>
                  <Badge
                    variant={s.tier === "public" ? "outline" : "secondary"}
                    className="font-normal"
                    title={s.tierWhy}
                  >
                    {TIER[s.tier]}
                  </Badge>
                </div>
                <div className="font-mono text-xs text-muted-foreground">{s.cidr ?? "CIDR not read"}</div>
                {s.missing && <div className="text-xs text-status-warn">{s.missing}</div>}
                {s.nodes.map((n) => (
                  <NodeChip key={n.key} n={n} connectionId={connectionId} />
                ))}
                {!s.nodes.length && <div className="text-xs text-muted-foreground">Nothing read in this subnet</div>}
              </div>
            ))}
          </div>
        ))}
      </div>
      {v.attached.length > 0 && (
        <div className="grid gap-2">
          <div className="text-xs font-medium text-muted-foreground">In the VPC, across subnets</div>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {v.attached.map((n) => (
              <NodeChip key={n.key} n={n} connectionId={connectionId} />
            ))}
          </div>
        </div>
      )}
      {v.securityGroups.length > 0 && (
        <p className="text-xs text-muted-foreground">
          {v.securityGroups.length} security group(s): {v.securityGroups.map((g) => g.name || g.id).join(", ")}
        </p>
      )}
    </div>
  );
}

function RegionCard({ r, connectionId }: { r: TopologyRegion; connectionId: string }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          Region {r.region}
          {r.internet && (
            <Badge variant="outline" className="font-normal">
              <Globe /> Internet gateway present
            </Badge>
          )}
        </CardTitle>
        {r.other.count > 0 && (
          <CardDescription>
            Also read here, not drawn: {r.other.types.map((t) => `${t.n} ${label(t.type)}`).join(", ")}.
          </CardDescription>
        )}
      </CardHeader>
      <CardContent className="grid gap-4">
        {r.vpcs.map((v) => (
          <Vpc key={v.key} v={v} connectionId={connectionId} />
        ))}
        {[...r.connectivity, ...r.services].length > 0 && (
          <div className="grid gap-2">
            <div className="text-xs font-medium text-muted-foreground">Connectivity and services outside a VPC</div>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {[...r.connectivity, ...r.services].map((n) => (
                <NodeChip key={n.key} n={n} connectionId={connectionId} />
              ))}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export function TopologyPage() {
  const [connection, setConnection] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ["topology", connection],
    queryFn: () => api.get<TopologyView>(`/aws/topology${connection ? `?connection=${connection}` : ""}`),
    refetchInterval: 120_000,
  });
  const header = (
    <PageHeader
      title="Architecture & Topology"
      question="How is it connected, and what would a change affect?"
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
          Connect one in Customers & Integrations. The diagram is drawn only from what OpsX reads.
        </DataState>
      </>
    );
  const t = d.topology;
  return (
    <>
      {header}
      {d.unread.length > 0 && (
        <DataState kind="partial" title={`${d.unread.length} read(s) missing: parts of the diagram may be absent`}>
          {d.unread
            .slice(0, 6)
            .map((u) => `${u.collector} in ${u.region}: ${u.why}`)
            .join(" · ")}
          {d.unread.length > 6 ? ` · and ${d.unread.length - 6} more (connection's Coverage tab)` : ""}. A missing
          element is unknown, not absent.
        </DataState>
      )}
      {!t ? (
        <DataState kind="empty" title="Nothing read yet">
          The diagram appears once discovery has read this account. {d.readAt ? "" : "Run the connection doctor first."}
        </DataState>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            Built from OpsX's reads{d.readAt ? `, latest ${formatAgo(d.readAt)}` : ""}. Lines are configuration (routes,
            attachments, rules), not measured traffic.
          </p>
          {t.regions.map((r) => (
            <RegionCard key={r.region} r={r} connectionId={d.connectionId!} />
          ))}
          <Card>
            <CardHeader>
              <CardTitle>Connections read from AWS ({t.edges.length})</CardTitle>
              <CardDescription>
                Each names the API call and field it comes from. Inferred ones are suggestions, never working
                connections.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {!t.edges.length ? (
                <DataState kind="empty">No connection between the resources read.</DataState>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Connection</TableHead>
                      <TableHead className="hidden md:table-cell">Kind</TableHead>
                      <TableHead className="hidden lg:table-cell">Evidence</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {t.edges.slice(0, 200).map((e) => (
                      <TableRow key={e.id}>
                        <TableCell className="text-sm">
                          {e.label}
                          {e.layer === "inferred" && (
                            <Badge variant="outline" className="ml-2 font-normal">
                              inferred
                            </Badge>
                          )}
                        </TableCell>
                        <TableCell className="hidden md:table-cell">{e.kind}</TableCell>
                        <TableCell className="hidden font-mono text-xs text-muted-foreground lg:table-cell">
                          {e.evidence.map((v) => `${v.call} · ${v.field}`).join("; ")}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </>
  );
}
