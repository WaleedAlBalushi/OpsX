import { capAll } from "../report/source";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import { api } from "../../api";
import { useLoad } from "../../ui";
import { ref } from "../../pages/Situations";
import type { IssueData } from "../../pages/IssueWhy";
import { CLASS_WORD, impactDrawing } from "../../pages/Topology";
import { Canvas } from "../../topology/Canvas";
import type { Graph, ImpactEntry } from "../../topology/model";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ErrorBlock, LoadingBlock, Meter } from "../page";
import { PanelBlock, SidePanel } from "../panel";
import type { Problem } from "../problems";
import { agoText, StatusBadge, StatusIcon, toneOf, type Tone } from "../status";
import { CopyId } from "../table";
import { Explain } from "../explain";

// One problem in a side panel beside the Open alarms queue (pattern: Splunk ES finding side panel, Cloudscape split
// view): what happened, whose it is, expected vs observed, the probable cause (a hypothesis), who may be affected,
// recent changes, the alarms inside and how recovery is verified. Read only: GET /api/issues/:id for the root alarm.
// Acknowledging, assigning and confirming a cause stay on the full page, with their role checks and audit.

const cap = (s: string) => (s ? `${s[0]!.toUpperCase()}${s.slice(1)}` : s);
const at = (iso: string, tz: string | null) =>
  new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: tz ?? undefined });

export function ProblemPanel({ problem, onClose }: { problem: Problem | null; onClose: () => void }) {
  const root = problem?.rootAlarmId ?? null;
  const d = useLoad(() => (root ? api.get<IssueData>(`/issues/${root}`) : Promise.resolve(null)), [root]);
  const data = d.data && d.data.issue.id === root ? d.data : null; // never the previous problem's detail
  const r = problem;
  const tone: Tone = !r ? "unk" : r.state === "resolved" ? "ok" : r.state === "recovering" ? "info" : toneOf(r.condition);
  return (
    <SidePanel
      open={!!r}
      onClose={onClose}
      title={r?.title ?? ""}
      report={
        r
          ? {
              title: r.title,
              kind: "Problem summary",
              customerId: r.customerId ?? null,
              customer: r.customerId ? r.customer : null,
              resource: data?.issue.subject?.replace("|", " · ") ?? r.area,
              timeZone: data?.issue.timezone ?? undefined,
              period: data ? `${at(data.issue.opened_at, data.issue.timezone)} to now` : undefined,
              filters: [],
              summary: { text: data?.issue.explanation ?? r.title, s: tone === "info" ? "warn" : tone },
            }
          : undefined
      }
      description={
        r && (
          <span className="flex flex-wrap items-center gap-1.5">
            <StatusBadge condition={r.condition} tone={tone} label={r.state === "resolved" ? "Recovered" : r.state === "recovering" ? "Recovering" : undefined} />
            {r.source === "aws" ? (
              <Badge variant="outline" className="text-[11px]" title="Counted once, with the AWS conditions">AWS</Badge>
            ) : !r.customerId ? (
              <Badge variant="outline" className="text-[11px]" title="Not owned by one customer">Shared</Badge>
            ) : null}
            <span>{r.customer} · {r.area}{r.situationId ? ` · ${ref(r.situationId)}` : " · single alarm"}</span>
          </span>
        )
      }
    >
      {r && (
        <>
          <div className="flex flex-wrap gap-2">
            <Button asChild size="sm">
              <Link to={r.to}>Open the full investigation <ArrowRight /></Link>
            </Button>
            {r.customerId && r.rootAlarmId && (
              <Button asChild size="sm" variant="outline">
                <Link to={`/topology/impact?customer=${r.customerId}&issue=${r.rootAlarmId}`}>Impact on the map</Link>
              </Button>
            )}
          </div>
          <p data-no-report className="text-xs text-muted-foreground"><Explain>{"Acknowledge, assign and confirm a cause on the full investigation page (role checked, recorded in the audit log)."}</Explain></p>

          <ErrorBlock error={d.error} what="this problem's detail" />
          {!data && !d.error && root && <LoadingBlock rows={4} />}

          {data && (
            <PanelBlock title="What happened">
              <p className="text-sm text-foreground">{data.issue.explanation}</p>
              <p className="text-xs text-muted-foreground">
                {data.label} · opened {agoText(data.issue.opened_at)} · last checked {agoText(data.issue.last_seen_at) ?? "—"}
                {data.issue.evidence !== "fresh" ? ` · evidence: ${data.issue.evidence.replace(/_/g, " ")}` : ""}
              </p>
            </PanelBlock>
          )}

          {data && (data.issue.expected_value !== null || data.lastEvent || data.firstFailed) && (
            <PanelBlock title="Expected vs observed">
              <dl className="grid grid-cols-2 gap-2 text-sm">
                <Fact label="Expected" value={data.issue.expected_value !== null ? `${data.issue.expected_value} ${data.issue.unit ?? ""}`.trim() : "—"} />
                <Fact label="Last event seen" value={data.lastEvent ? at(data.lastEvent, data.issue.timezone) : "none in the window"} sub={data.lastEvent ? agoText(data.lastEvent) ?? undefined : undefined} />
                <Fact label="First failed check" value={data.firstFailed ? at(data.firstFailed, data.issue.timezone) : "—"} sub={data.firstFailed ? agoText(data.firstFailed) ?? undefined : undefined} />
                <Fact label="Checked as" value={data.label} />
              </dl>
              <p className="text-xs text-muted-foreground">Times in {data.issue.timezone ?? "UTC"} (the customer's zone).</p>
            </PanelBlock>
          )}

          {data && (data.issue.subject || data.issue.connection_name || data.issue.customer_name) && (
            <PanelBlock title="Where">
              <dl className="grid gap-1.5 text-sm">
                {data.issue.customer_name && <Row label="Customer" value={data.issue.customer_name} />}
                {data.issue.connection_name &&
                  (data.issue.connection_id ? (
                    <div className="flex items-start justify-between gap-3">
                      <dt className="text-muted-foreground">Splunk</dt>
                      <dd className="min-w-0 truncate text-right">
                        <Link to={`/splunk/${data.issue.connection_id}`} className="text-primary hover:underline">{data.issue.connection_name}</Link>
                      </dd>
                    </div>
                  ) : (
                    <Row label="Splunk" value={data.issue.connection_name} />
                  ))}
                {data.issue.subject && (
                  <div className="flex items-start justify-between gap-3">
                    <dt className="text-muted-foreground">Checked item</dt>
                    <dd className="min-w-0"><CopyId value={data.issue.subject} label="item" /></dd>
                  </div>
                )}
              </dl>
            </PanelBlock>
          )}

          {/* Part 4: what OpsX's automatic investigation found, here wherever the problem is listed (no Playbooks page). */}
          {data?.issue.investigation?.conclusion && (
            <PanelBlock title="What OpsX checked by itself">
              <p className="text-sm text-foreground">{data.issue.investigation.conclusion}</p>
              <p className="text-xs text-muted-foreground">
                Automatic investigation "{data.issue.investigation.title}", read-only, ran {agoText(data.issue.investigation.ranAt) ?? "—"}. The steps and their evidence are on the full investigation.
              </p>
            </PanelBlock>
          )}

          {(r.cause || data?.issue.investigation?.next?.length) && (
            <PanelBlock title="Probable cause and next checks">
              {r.cause && (
                <div className="rounded-lg bg-muted/40 px-3 py-2 text-sm">
                  <div className="text-xs text-muted-foreground">{r.cause.confirmed ? "Cause, confirmed by an engineer" : "Probable cause, a hypothesis until an engineer confirms it"}</div>
                  {cap(r.cause.text)}
                </div>
              )}
              {data?.issue.investigation?.next?.length ? (
                <ol className="list-decimal space-y-1 pl-5 text-sm">
                  {data.issue.investigation.next.slice(0, 4).map((s, i) => <li key={i}>{s}</li>)}
                </ol>
              ) : null}
            </PanelBlock>
          )}

          {r.customerId && r.rootAlarmId ? (
            <ProblemMap customerId={r.customerId} issueId={r.rootAlarmId} />
          ) : (
            <PanelBlock title="Related infrastructure">
              <p className="text-sm text-muted-foreground">
                {r.source === "aws"
                  ? "An AWS account-level alarm: its resources are on the AWS map, not on a customer's topology."
                  : "Shared, so not on one customer's topology. Open the full investigation for what it touches."}
              </p>
            </PanelBlock>
          )}

          {data && data.impact.length > 0 && (
            <PanelBlock title={`May be affected (${data.impact.length})`}>
              <ul className="divide-y rounded-lg border text-sm">
                {data.impact.slice(0, capAll(6)).map((x, i) => (
                  <li key={i} className="flex items-center justify-between gap-3 px-3 py-1.5">
                    <span className="min-w-0 truncate">{x.who}</span>
                    <span className="shrink-0 text-xs text-muted-foreground">{x.effect} · {x.note}</span>
                  </li>
                ))}
              </ul>
            </PanelBlock>
          )}

          {data && (
            <PanelBlock title="Recent changes">
              {data.changes.length ? (
                <ul className="space-y-1 text-sm">
                  {data.changes.slice(0, capAll(4)).map((c) => (
                    <li key={c.id}>
                      <Link to={`/changes/${c.id}`} className="hover:underline">{c.title}</Link>
                      <span className="text-xs text-muted-foreground"> · {c.status.replace(/_/g, " ")} · {agoText(c.requested_at)}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">No change request is recorded around this problem. Changes made outside OpsX can't show here.</p>
              )}
            </PanelBlock>
          )}

          {r.alarms.length > 1 && <Alarms alarms={r.alarms} />}

          {r.recovery && r.state !== "resolved" && (
            <PanelBlock title="How recovery is verified">
              <div className="flex justify-between text-sm">
                <span>Consecutive healthy checks</span>
                <span className="tabular-nums">{r.recovery.streak} of {r.recovery.needed}</span>
              </div>
              <Meter percent={Math.min(100, (r.recovery.streak / Math.max(1, r.recovery.needed)) * 100)} tone="ok" label="Healthy checks toward verified recovery" />
              <p className="text-xs text-muted-foreground">Acknowledged is not recovered: it closes only after {r.recovery.needed} healthy checks in a row on fresh evidence.</p>
            </PanelBlock>
          )}
        </>
      )}
    </SidePanel>
  );
}

// What the problem touches, drawn from the topology model (GET /api/topology/customers/:id and its /impact?issue=):
// the start, confirmed problems, what may be affected and what evidence says is fine. Only links OpsX recorded or
// observed are followed; a nearby problem isn't proof of cause. Hover a box for its card; the full map is one click.
function ProblemMap({ customerId, issueId }: { customerId: string; issueId: string }) {
  const graph = useLoad(() => api.get<Graph>(`/topology/customers/${customerId}`), [customerId]);
  const impact = useLoad(() => api.get<{ start: string | null; entries: ImpactEntry[] }>(`/topology/customers/${customerId}/impact?issue=${issueId}`), [customerId, issueId]);
  const [sel, setSel] = useState<string | null>(null);
  const start = impact.data?.start ?? null;
  const entries = useMemo(() => impact.data?.entries ?? [], [impact.data]);
  const drawing = useMemo(() => (graph.data && start ? impactDrawing(graph.data, start, entries) : null), [graph.data, start, entries]);
  const count = (c: ImpactEntry["class"]) => entries.filter((e) => e.class === c).length;
  return (
    <PanelBlock
      title="Related infrastructure"
      action={
        <Link to={`/topology/impact?customer=${customerId}&issue=${issueId}`} className="text-xs text-primary hover:underline">
          Full impact map
        </Link>
      }
    >
      {graph.error || impact.error ? (
        <ErrorBlock error={graph.error ?? impact.error} what="the topology" />
      ) : !graph.data || !impact.data ? (
        <LoadingBlock rows={3} />
      ) : !drawing ? (
        <p className="text-sm text-muted-foreground">This problem isn't tied to a resource on the topology, so OpsX can't show what it touches.</p>
      ) : (
        <>
          <p className="text-xs text-muted-foreground">
            {count("confirmed")} {CLASS_WORD.confirmed.toLowerCase()} · {count("possible")} {CLASS_WORD.possible.toLowerCase()} · {count("clear")}{" "}
            {CLASS_WORD.clear.toLowerCase()} · follows recorded and observed links only
          </p>
          <div className="legacy overflow-hidden rounded-lg border">
            <Canvas label="Resources this problem touches" nodes={drawing.items} links={drawing.links} positions={drawing.positions} selected={sel} onSelect={setSel} height={260} wheelZoom={false} />
          </div>
        </>
      )}
    </PanelBlock>
  );
}

function Alarms({ alarms }: { alarms: Problem["alarms"] }) {
  const [all, setAll] = useState(false);
  const shown = all ? alarms : alarms.slice(0, capAll(6));
  return (
    <PanelBlock title={`Alarms in this problem (${alarms.length})`}>
      <ul className="space-y-1 text-sm">
        {shown.map((a) => (
          <li key={a.id} className="flex items-center gap-2">
            <StatusIcon tone={a.closed_at ? "ok" : toneOf(a.condition)} />
            <Link to={`/issues/${a.id}`} className="min-w-0 truncate hover:underline">{a.title}</Link>
          </li>
        ))}
      </ul>
      {alarms.length > 6 && (
        <button type="button" onClick={() => setAll((x) => !x)} className="text-xs text-primary hover:underline">
          {all ? "Show fewer" : `Show all ${alarms.length}`}
        </button>
      )}
    </PanelBlock>
  );
}

function Fact({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-lg border px-3 py-2">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="font-medium text-foreground">{value}</dd>
      {sub && <dd className="text-xs text-muted-foreground">{sub}</dd>}
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right text-foreground">{value}</dd>
    </div>
  );
}
