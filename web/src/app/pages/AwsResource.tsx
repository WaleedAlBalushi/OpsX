import { useEffect, type ReactNode } from "react";
import { Link, useLocation, useParams, useSearchParams } from "react-router-dom";
import { ChevronRight, Network, RefreshCw } from "lucide-react";
import { api } from "../../api";
import { PathDiagram, type PathData, type QueueItem } from "../../console/ops";
import { usePageControls, useScope } from "../../scope";
import { useLoad } from "../../ui";
import { typeLabel } from "../../pages/AwsDiscovery";
import { NextSteps, ManagePanel, type NextStep } from "../../pages/AwsControl";
import { Monitoring, Security, Storage, Summary, type R360 } from "../../pages/AwsResource360";
import { NetworkPanel } from "../aws/network-rules";
import { ActivityV3, RelationsV3 } from "../aws/resource-parts";
import { ResourceWorkspace } from "../../pages/AwsResourceWorkspace";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { EmptyNote, ErrorBlock, LoadingBlock, PageHeader, Section, V3Page, MoreLink } from "../page";
import { agoText, StatusBadge, StatusIcon, type Tone } from "../status";
import { useCrumb } from "../crumbs";
import { FindingGroups, groupFindings, type IndicatorLike } from "../aws/findings";

// AWS Resource 360° and investigation (V3).
// Resource 360° (/aws/resource/:rowId): "What is this resource, how does it fit, is it healthy, what changed, and what
// can I do?" GET /api/aws/resource360/:rowId. One tab bar: the Workspace (relationship canvas, inspector, health,
// changes, cost, operations) and the evidence views (every field read from AWS, with its source). Operations open a
// preview first and go through approval; they are the existing components, unchanged.
// Investigation (/aws/investigate/:id): finding → impact → evidence → act → verify for one AWS problem.
// GET /api/aws/command-center. What AWS proves and what OpsX can't confirm stay separate.

const DECK: Record<string, Tone> = { ok: "ok", warn: "warn", bad: "bad", unk: "unk", info: "info", muted: "unk" };

function Tile({ label, value, sub, tone }: { label: string; value: ReactNode; sub?: ReactNode; tone?: Tone }) {
  return (
    <div className="rounded-lg border bg-card px-3 py-2">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={cn("truncate font-heading text-lg font-medium", tone === "bad" ? "text-status-bad" : tone === "warn" ? "text-status-warn" : "text-foreground")}>{value}</dd>
      {sub && <dd className="truncate text-xs text-muted-foreground">{sub}</dd>}
    </div>
  );
}

export function AwsResourcePage() {
  const { rowId } = useParams();
  const d = useLoad(() => api.get<R360>(`/aws/resource360/${rowId}`), [rowId]);
  const x = d.data;
  useCrumb(x?.resource.name);
  if (!x)
    return (
      <V3Page>
        <ErrorBlock error={d.error} what="this AWS resource" />
        {!d.error && <LoadingBlock rows={8} />}
      </V3Page>
    );
  return <Resource x={x} />;
}

function Resource({ x }: { x: R360 }) {
  const { pathname } = useLocation();
  const [params] = useSearchParams();
  const { scope, customer } = useScope();
  const r = x.resource;
  const canWork = !!r.row && !x.goneAt;
  const views = [
    ...(canWork ? ["workspace"] : []),
    "summary",
    ...(x.network ? ["network"] : []),
    ...(x.storage ? ["storage"] : []),
    "security",
    "monitoring",
    "activity",
    "relations",
    ...(r.row && ["ec2_instance", "ebs_volume", "ebs_snapshot", "ami", "security_group"].includes(r.type) ? ["manage"] : []),
  ];
  // Old links: ?mode=evidence opens the summary, ?view=… a given evidence view; otherwise the workspace when there is one.
  const asked = params.get("tab") ?? params.get("view") ?? (params.get("mode") === "evidence" ? "summary" : null);
  const view = asked && views.includes(asked) ? asked : views[0]!;
  usePageControls(view === "workspace" ? { time: true, customer: true } : { time: false, customer: false, note: "evidence shows the stored AWS records with their own read times" });
  const tone: Tone = x.goneAt ? "unk" : (DECK[x.health.tone] ?? "unk");
  const inAlarm = x.monitoring.alarms.filter((a) => a.state === "ALARM").length;
  const note = (k: string) =>
    k === "activity" ? x.activity.changes.length + x.activity.events.length || undefined : k === "relations" ? x.relations.impacted.length || undefined : k === "security" ? x.security.indicators.length + x.security.findings.length || undefined : undefined;
  return (
    <V3Page>
      <PageHeader
        eyebrow={`${typeLabel(r.type)}${r.config.instanceType ? ` · ${r.config.instanceType}` : ""} · ${x.network?.zone ?? r.region} · ${x.account.name}${x.account.awsAccount ? ` (${x.account.awsAccount})` : ""}`}
        title={r.name}
        tone={tone}
        sub={
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <StatusBadge tone={tone} label={x.goneAt ? "Deleted" : x.health.word} />
            <span className="font-mono text-xs">{r.id}</span>
            <span>· read {agoText(r.observedAt)}</span>
            <span title={(x.customer as { note?: string }).note}>
              · {x.customer.name ? `customer ${x.customer.name}` : (x.customer as { how?: string }).how === "evidence_conflict" ? "customer unclear" : "no customer attributed"}
            </span>
            <span>· {x.opsx?.connections.length ? `monitored by OpsX (${x.opsx.connections.map((c) => c.connection.name).join(", ")})` : "not monitored by OpsX"}</span>
          </span>
        }
        actions={
          <>
            <Button variant="outline" size="sm" asChild><Link to="/aws/explore">All resources</Link></Button>
            {x.network && <Button variant="outline" size="sm" asChild><Link to={`/topology/aws?focus=${encodeURIComponent(`${r.type}:${r.id}`)}`}><Network /> Show in diagram</Link></Button>}
          </>
        }
      />
      <dl className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Tile label="State" value={r.state ?? "—"} sub={x.health.source.kind === "aws" ? `AWS · ${x.health.source.call}` : x.health.source.kind === "unknown" ? `Unknown: ${x.health.source.why}` : "OpsX analysis"} />
        {x.network && <Tile label="Placement" value={x.network.zone ?? r.region} sub={x.network.subnet ? `${x.network.subnet.name} · ${x.network.tier.tier}` : "no subnet"} />}
        {x.network?.privateIp && <Tile label="Private IP" value={x.network.privateIp} sub={`public address: ${x.network.publicIp}`} />}
        {x.storage && <Tile label="Volumes" value={x.storage.volumes.length} sub={`${x.storage.volumes.reduce((m, v) => m + (v.sizeGiB ?? 0), 0)} GiB read`} />}
        <Tile label="Alarms" value={x.monitoring.alarmsSource.kind === "unknown" ? "Unknown" : `${inAlarm} in alarm`} tone={inAlarm ? "bad" : undefined} sub={x.monitoring.alarmsSource.kind === "unknown" ? "alarms not read" : `${x.monitoring.alarms.length} defined`} />
        <Tile label="Open problems in OpsX" value={x.opsx?.issues.length ?? 0} tone={x.opsx?.issues.length ? "bad" : undefined} sub={x.opsx?.issues[0]?.title ?? "none"} />
      </dl>
      {scope && x.customer.id !== scope && (
        <p className="flex items-start gap-2 rounded-lg border border-status-warn/40 bg-status-warn/8 px-3 py-2 text-sm">
          <StatusIcon tone="warn" className="mt-0.5" />
          You filtered on {customer?.name ?? "a customer"}, but this resource is {x.customer.name ? `attributed to ${x.customer.name}` : "not attributed to any customer"}.
        </p>
      )}
      {x.gaps.length > 0 && (
        <p className="flex items-start gap-2 rounded-lg border border-status-warn/40 bg-status-warn/8 px-3 py-2 text-sm">
          <StatusIcon tone="warn" className="mt-0.5" />
          <span>
            Not read for this resource: {x.gaps.map((g) => g.part).join(", ")}. Shown as unknown, never filled in.{" "}
            <Link to="/aws/accounts?view=accounts" className="text-primary hover:underline">What access is missing</Link>
          </span>
        </p>
      )}
      {(x.customer as { how?: string; note?: string }).how === "evidence_conflict" && (
        <p className="flex items-start gap-2 rounded-lg border border-status-warn/40 bg-status-warn/8 px-3 py-2 text-sm">
          <StatusIcon tone="warn" className="mt-0.5" />
          <span>Customer unclear: {(x.customer as { note?: string }).note}</span>
        </p>
      )}
      {asked === "workspace" ? (
        // The relationship canvas, full width (kept for those who use it; the page below is the default).
        <>
          <Link to={pathname} className="text-sm text-primary hover:underline">← Back to the resource</Link>
          <div className="legacy"><ResourceWorkspace x={x} evidenceLink={`${pathname}?tab=summary`} bare /></div>
        </>
      ) : (
        <OnePage x={x} asked={asked} canManage={views.includes("manage")} canvas={canWork ? `${pathname}?tab=workspace` : null} note={note} />
      )}
    </V3Page>
  );
}

// Phase 5 rebuild, stage C2 (PHASE5_AWS_REVIEW.md §4): one page instead of ten tabs. What matters first (risks, what
// changed, actions), then the network as boxes (part 2: placement, one permitted-traffic table, routes, ACL,
// interfaces), how it connects beside health and metrics, storage, and every raw field on demand. No cost here: cost
// analysis lives in Cloud › Cost. The sections are the same
// components as before, so nothing is lost; an old ?tab= link opens and scrolls to its section.
function OnePage({ x, asked, canManage, canvas, note }: { x: R360; asked: string | null; canManage: boolean; canvas: string | null; note: (k: string) => number | undefined }) {
  const r = x.resource;
  const open = (k: string) => asked === k;
  useEffect(() => {
    if (asked) document.getElementById(`r360-${asked}`)?.scrollIntoView({ block: "start" });
  }, [asked]);
  const Fold = ({ id, title, sub, children }: { id: string; title: string; sub?: ReactNode; children: ReactNode }) => (
    <details id={`r360-${id}`} open={open(id) || undefined} className="group scroll-mt-20 rounded-[14px] border bg-sidebar">
      <summary className="flex cursor-pointer list-none items-center gap-3 rounded-[14px] px-5 py-3.5 transition-colors select-none hover:bg-accent/40 [&::-webkit-details-marker]:hidden">
        <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground transition-transform duration-(--dur-2) group-open:rotate-90" />
        <span className="flex-1 font-heading text-base font-medium">{title}</span>
        <span className="truncate text-sm text-muted-foreground">{sub}</span>
      </summary>
      <div className="legacy border-t px-5 py-4">{children}</div>
    </details>
  );
  return (
    <div className="space-y-[22px]">
      <div className="grid gap-[22px] xl:grid-cols-12">
        <div className="min-w-0 space-y-[22px] xl:col-span-8">
          <div id="r360-security">
            <Section title="Risks" description={note("security") ? `${note("security")} security indicator${note("security") === 1 ? "" : "s"} or findings` : "No security indicator for this resource"}>
              {/* The same grouped rows as AWS › Security; the full security evidence opens below. */}
              <FindingGroups groups={groupFindings(x.security.indicators as unknown as IndicatorLike[])} all={x.security.indicators as unknown as IndicatorLike[]} empty="No security indicator for this resource in what OpsX could read." />
              {x.security.findings.length > 0 && <p className="mt-2 text-sm text-muted-foreground">Plus {x.security.findings.length} finding{x.security.findings.length === 1 ? "" : "s"} from AWS security services (security detail below).</p>}
              <details className="mt-3">
                <summary className="cursor-pointer text-sm text-muted-foreground select-none">Security detail: every rule, finding and source</summary>
                <div className="legacy mt-2"><Security x={x} /></div>
              </details>
            </Section>
          </div>
          <div id="r360-activity">
            <Section title="What changed" description="Configuration changes first; AWS API calls on it below." action={<MoreLink to="/activity">Activity log</MoreLink>}>
              <ActivityV3 x={x} />
            </Section>
          </div>
        </div>
        <div className="min-w-0 space-y-[22px] xl:col-span-4">
          <div id="r360-manage">
            <Section title="Actions" description="Each one is previewed, approved where policy says, and verified by reading AWS again.">
              {canManage && r.row ? <div className="legacy"><ManagePanel rowId={r.row} /></div> : <p className="text-sm text-muted-foreground">OpsX has no approved operation for this resource type.</p>}
            </Section>
          </div>
          {canvas && (
            <Section title="Relationship canvas" description="Every link around this resource on one canvas, with its inspector.">
              <Button asChild variant="outline" size="sm"><Link to={canvas}>Open the canvas</Link></Button>
            </Section>
          )}
        </div>
      </div>
      {x.network && (
        <div id="r360-network" className="scroll-mt-20">
          <Section title="Network" description="Where it sits and what traffic its configuration permits">
            <NetworkPanel n={x.network} />
          </Section>
        </div>
      )}
      <div className="grid gap-[22px] xl:grid-cols-2">
        <div id="r360-relations" className="min-w-0 scroll-mt-20">
          <Section title="How it connects" description={note("relations") ? `${note("relations")} thing${note("relations") === 1 ? "" : "s"} depend on it` : "What it uses and what uses it, each link with its evidence"}>
            <RelationsV3 x={x} />
          </Section>
        </div>
        <div id="r360-monitoring" className="min-w-0 scroll-mt-20">
          <Section title="Health and metrics" description={`${x.monitoring.alarms.length} alarm${x.monitoring.alarms.length === 1 ? "" : "s"} defined · CloudWatch`}>
            <div className="legacy"><Monitoring x={x} /></div>
          </Section>
        </div>
      </div>
      {x.storage && (
        <div id="r360-storage" className="scroll-mt-20">
          <Section title="Storage" description={`${x.storage.volumes.length} volume${x.storage.volumes.length === 1 ? "" : "s"} attached`}>
            <div className="legacy"><Storage x={x} /></div>
          </Section>
        </div>
      )}
      <Fold id="summary" title="Evidence: every field read from AWS" sub="with its source and read time">
        <Summary x={x} />
      </Fold>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Investigation

type Item = QueueItem & { path?: PathData; next?: NextStep[] };
interface CC {
  account: { id: string; name: string };
  queue: Item[];
  notAttributed?: boolean;
}
const CERT: Record<string, [string, string]> = {
  fact: ["Fact reported by AWS", "Read directly from AWS."],
  configured: ["Configured exposure, confirmed path", "AWS configuration allows it along a path OpsX could follow (rule, address, route). Nothing proves it is used or exploited."],
  potential: ["Potential exposure", "A rule allows it, but OpsX couldn't confirm a path to it (address or route not read)."],
  unknown: ["Unknown", "OpsX can't see this part. It is neither good nor bad until it can be read."],
};
const SEV: Record<string, string> = { bad: "High", warn: "Medium", unk: "To check" };
const STEPS = [
  ["finding", "Finding"],
  ["impact", "Impact"],
  ["evidence", "Evidence"],
  ["act", "Act"],
  ["verify", "Verify"],
] as const;

export function AwsInvestigationV3() {
  usePageControls({ time: false, customer: false, note: "an investigation covers the whole AWS account" });
  const { id } = useParams();
  const [sp] = useSearchParams();
  const account = sp.get("account");
  const accounts = useLoad(() => api.get<Array<{ id: string; name: string }>>("/aws/accounts"), []);
  const acc = account ?? accounts.data?.[0]?.id ?? null;
  const d = useLoad(() => (acc ? api.get<CC>(`/aws/command-center?accountId=${acc}&hours=168`) : Promise.resolve(null)), [acc]);
  const q = d.data?.queue.find((x) => x.id === decodeURIComponent(id ?? ""));
  useCrumb(q?.title ?? (d.data ? "No longer open" : null));
  if (!d.data || !q)
    return (
      <V3Page>
        <ErrorBlock error={d.error ?? accounts.error} what="the investigation" />
        {!d.data && !d.error && <LoadingBlock rows={8} />}
        {d.data && !q && (
          <EmptyNote title="This problem is no longer open" action={<Button asChild size="sm" variant="outline"><Link to="/aws">Back to the Command Center</Link></Button>}>
            OpsX doesn't see it in the latest read: it was fixed, or the resource changed. Its history is in the Activity Log.
          </EmptyNote>
        )}
      </V3Page>
    );
  const [cw, cwhy] = CERT[q.certainty] ?? [q.certainty, ""];
  const bySource = new Map<string, string[]>();
  for (const e of q.evidence) bySource.set(e.source, [...(bySource.get(e.source) ?? []), e.detail]);
  return (
    <V3Page>
      <section id="inv-finding" className={cn("space-y-3 rounded-xl border border-l-4 bg-card p-5", q.tone === "bad" ? "border-l-status-bad" : q.tone === "warn" ? "border-l-status-warn" : "border-l-status-unknown")}>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <StatusBadge tone={q.tone} label={`Severity: ${SEV[q.tone] ?? q.tone}`} />
          <Badge variant="outline" title={cwhy}>{cw}</Badge>
          <span className="text-muted-foreground">{d.data.account.name} · source: {q.source}</span>
        </div>
        <h1 className="font-heading text-2xl font-medium text-foreground md:text-[28px]">{q.title}</h1>
        <p className="text-sm text-foreground/90">{q.why}</p>
      </section>
      <nav aria-label="Investigation steps" className="v3-noscrollbar -mx-1 flex gap-1 overflow-x-auto px-1">
        {STEPS.map(([k, l], i) => (
          <a key={k} href={`#inv-${k}`} className="flex shrink-0 items-center gap-2 rounded-full border px-3 py-1 text-sm text-muted-foreground transition-colors hover:border-primary/50 hover:text-foreground">
            <span className="flex size-5 items-center justify-center rounded-full bg-muted text-xs tabular-nums">{i + 1}</span>
            {l}
          </a>
        ))}
      </nav>
      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="flex min-w-0 flex-col gap-5">
          <Section title="Impact" className="scroll-mt-20" description={q.affected.length ? `${q.affected.length} affected` : undefined}>
            <div id="inv-impact" className="space-y-4">
              {q.path && q.path.instances.length > 0 && (
                <div className="legacy overflow-x-auto rounded-lg border p-3"><PathDiagram path={q.path} max={12} /></div>
              )}
              {q.affected.length > 0 && (
                <ul className="divide-y rounded-lg border text-sm">
                  {q.affected.map((a, i) => (
                    <li key={i} className="flex flex-wrap items-baseline justify-between gap-2 px-3 py-2">
                      {a.row ? <Link to={`/aws/resource/${a.row}`} className="font-medium hover:underline">{a.name}</Link> : <span className="font-medium">{a.name}</span>}
                      <span className="text-xs text-muted-foreground">{a.detail}</span>
                    </li>
                  ))}
                </ul>
              )}
              {q.causes.length > 0 && (
                <div className="space-y-2">
                  <h3 className="text-sm font-medium">{q.kind === "exposure" ? "Caused by" : q.kind === "visibility" ? "Refused checks" : "Details"} ({q.causes.length})</h3>
                  <ul className="divide-y rounded-lg border text-sm">
                    {q.causes.map((c, i) => (
                      <li key={i} className="flex flex-wrap items-baseline justify-between gap-2 px-3 py-2">
                        {c.row ? <Link to={`/aws/resource/${c.row}`} className="font-medium hover:underline">{c.name}</Link> : <span className="font-medium">{c.name}</span>}
                        <span className={cn("text-xs", /SCP|explicit|boundary|session/i.test(c.detail ?? "") ? "text-status-bad" : "text-muted-foreground")}>{c.detail}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {!q.path?.instances.length && !q.affected.length && !q.causes.length && <p className="text-sm text-muted-foreground">No resource is named for this problem.</p>}
            </div>
          </Section>
          <Section title="Evidence">
            <div id="inv-evidence" className="space-y-4">
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div className="space-y-2 rounded-lg border p-3">
                  <h3 className="flex items-center gap-2 text-sm font-medium"><StatusIcon tone="ok" /> What AWS proves</h3>
                  {bySource.size ? (
                    <ul className="space-y-1.5 text-sm">
                      {[...bySource.entries()].map(([src, ds]) => (
                        <li key={src}>
                          <span className="font-medium">{ds.length} record{ds.length === 1 ? "" : "s"} from {src}</span>
                          <span className="block text-xs text-muted-foreground">{ds[0]}{ds.length > 1 ? ` (+${ds.length - 1} more below)` : ""}</span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-sm text-muted-foreground">{q.source}.</p>
                  )}
                </div>
                <div className="space-y-2 rounded-lg border p-3">
                  <h3 className="flex items-center gap-2 text-sm font-medium"><StatusIcon tone="unk" /> What OpsX can't confirm</h3>
                  <p className="text-sm">{cwhy}</p>
                  {q.limits && <p className="text-sm text-muted-foreground">{q.limits}</p>}
                </div>
              </div>
              {q.evidence.length > 0 && (
                <details className="text-sm">
                  <summary className="cursor-pointer text-muted-foreground hover:text-foreground">All {q.evidence.length} evidence records, as read</summary>
                  <ul className="mt-2 space-y-1">
                    {q.evidence.map((e, i) => <li key={i}><code className="font-mono text-xs">{e.source}</code> {e.detail}</li>)}
                  </ul>
                </details>
              )}
            </div>
          </Section>
        </div>
        <div className="flex min-w-0 flex-col gap-5 xl:sticky xl:top-20">
          <Section title="Act" description="Every step opens a preview first: current state, impact, approval. The read-only role never changes anything.">
            <div id="inv-act">
              {q.next?.length ? (
                <div className="legacy"><NextSteps steps={q.next} /></div>
              ) : q.action ? (
                <Button asChild size="sm"><Link to={q.action.link}>{q.action.label}</Link></Button>
              ) : (
                <p className="text-sm text-muted-foreground">No operation OpsX can run for this.</p>
              )}
            </div>
          </Section>
          <Section title="Verify">
            <div id="inv-verify" className="space-y-3 text-sm">
              <p>{q.verify}</p>
              <Button size="sm" variant="outline" onClick={d.reload}><RefreshCw /> Re-check with the latest read</Button>
            </div>
          </Section>
        </div>
      </div>
    </V3Page>
  );
}
