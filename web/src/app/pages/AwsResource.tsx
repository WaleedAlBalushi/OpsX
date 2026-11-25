import { type ReactNode } from "react";
import { Link, useLocation, useParams, useSearchParams } from "react-router-dom";
import { ChevronRight, Network, RefreshCw } from "lucide-react";
import { api } from "../../api";
import { PathDiagram, type PathData, type QueueItem } from "../../console/ops";
import { usePageControls, useScope } from "../../scope";
import { useLoad } from "../../ui";
import { typeLabel } from "../../pages/AwsDiscovery";
import { NextSteps, ManagePanel, type NextStep } from "../../pages/AwsControl";
import { Activity, Cost, Monitoring, Network as NetworkView, Relations, Security, Storage, Summary, TAB_LABEL, type R360 } from "../../pages/AwsResource360";
import { ResourceWorkspace } from "../../pages/AwsResourceWorkspace";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { EmptyNote, ErrorBlock, LinkTabs, LoadingBlock, PageHeader, Section, V3Page } from "../page";
import { ago, agoText, StatusBadge, StatusIcon, type Tone } from "../status";

// AWS Resource 360° and investigation (V3).
// Resource 360° (/aws/resource/:rowId): "What is this resource, how does it fit, is it healthy, what changed, and what
// can I do?" GET /api/aws/resource360/:rowId. One tab bar: the Workspace (relationship canvas, inspector, health,
// changes, cost, operations) and the evidence views (every field read from AWS, with its source). Operations open a
// preview first and go through approval; they are the existing components, unchanged.
// Investigation (/aws/investigate/:id): finding → impact → evidence → act → verify for one AWS problem.
// GET /api/aws/command-center. What AWS proves and what OpsX can't confirm stay separate.

const DECK: Record<string, Tone> = { ok: "ok", warn: "warn", bad: "bad", unk: "unk", info: "info", muted: "unk" };

function Crumbs({ name }: { name?: string }) {
  return (
    <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
      <Link to="/aws" className="hover:text-foreground">AWS</Link>
      <ChevronRight className="size-3" />
      <Link to="/aws/explore" className="hover:text-foreground">Explore</Link>
      {name && (
        <>
          <ChevronRight className="size-3" />
          <span className="truncate text-foreground">{name}</span>
        </>
      )}
    </nav>
  );
}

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
  if (!x)
    return (
      <V3Page>
        <Crumbs />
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
    "cost",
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
      <Crumbs name={r.name} />
      <PageHeader
        eyebrow={`${typeLabel(r.type)}${r.config.instanceType ? ` · ${r.config.instanceType}` : ""} · ${x.network?.zone ?? r.region} · ${x.account.name}${x.account.awsAccount ? ` (${x.account.awsAccount})` : ""}`}
        title={r.name}
        tone={tone}
        sub={
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <StatusBadge tone={tone} label={x.goneAt ? "Deleted" : x.health.word} />
            <span className="font-mono text-xs">{r.id}</span>
            <span>· read {agoText(r.observedAt)}</span>
            <span>· {x.customer.name ? `customer ${x.customer.name}` : "no customer attributed"}</span>
            <span>· {x.opsx?.connections.length ? `monitored by OpsX (${x.opsx.connections.map((c) => c.connection.name).join(", ")})` : "not monitored by OpsX"}</span>
          </span>
        }
        actions={
          <>
            <Button variant="outline" size="sm" asChild><Link to="/aws/explore">All resources</Link></Button>
            {x.network && <Button variant="outline" size="sm" asChild><Link to={`/aws/explore?view=map&focus=${encodeURIComponent(`${r.type}:${r.id}`)}`}><Network /> Show in diagram</Link></Button>}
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
      <LinkTabs
        label="Resource views"
        tabs={views.map((k) => ({ label: `${k === "workspace" ? "Workspace" : (TAB_LABEL[k] ?? k)}${note(k) ? ` · ${note(k)}` : ""}`, to: `${pathname}?tab=${k}`, active: k === view }))}
      />
      {view !== "workspace" && view !== "manage" && <p className="text-xs text-muted-foreground">Evidence: every field OpsX read from AWS, each with its source. Nothing is filled in when a read is missing.</p>}
      <div className="legacy">
        {view === "workspace" ? (
          <ResourceWorkspace x={x} evidenceLink={`${pathname}?tab=summary`} bare />
        ) : view === "summary" ? (
          <Summary x={x} />
        ) : view === "network" ? (
          <NetworkView x={x} />
        ) : view === "storage" ? (
          <Storage x={x} />
        ) : view === "security" ? (
          <Security x={x} />
        ) : view === "monitoring" ? (
          <Monitoring x={x} />
        ) : view === "cost" ? (
          <Cost x={x} />
        ) : view === "activity" ? (
          <Activity x={x} />
        ) : view === "manage" && r.row ? (
          <ManagePanel rowId={r.row} />
        ) : (
          <Relations x={x} />
        )}
      </div>
    </V3Page>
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
  const crumbs = (
    <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
      <Link to="/aws" className="hover:text-foreground">AWS</Link>
      <ChevronRight className="size-3" />
      <Link to="/aws" className="hover:text-foreground">Command Center</Link>
      <ChevronRight className="size-3" />
      <span>Investigation</span>
    </nav>
  );
  if (!d.data || !q)
    return (
      <V3Page>
        {crumbs}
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
      {crumbs}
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
