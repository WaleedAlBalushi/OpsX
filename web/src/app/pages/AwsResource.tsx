import { useEffect, useState } from "react";
import { Link, useLocation, useParams, useSearchParams } from "react-router-dom";
import { History, Network, RefreshCw, ShieldAlert, Workflow, Wrench } from "lucide-react";
import { api } from "../../api";
import { PathDiagram, type PathData, type QueueItem } from "../../console/ops";
import { usePageControls } from "../../scope";
import { useLoad } from "../../ui";
import { typeLabel } from "../../pages/AwsDiscovery";
import { NextSteps, ManagePanel, type NextStep } from "../../pages/AwsControl";
import { Security, type R360, type Rule } from "../../pages/AwsResource360";
import { NetworkPanel } from "../aws/network-rules";
import { ActivityV3, RelationsV3 } from "../aws/resource-parts";
import { ResourceWorkspace } from "../../pages/AwsResourceWorkspace";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { EmptyNote, ErrorBlock, LoadingBlock, PageHeader, Section, V3Page, MoreLink } from "../page";
import { Box, Drawer, Facts, Glyph, TwoStacks } from "../workspace";
import { Attention, ConfigBox, concernsOf, HealthBox, IdentityBox, lookOfType, OpsxBox, Signals, StorageBox } from "../aws/resource-boxes";
import { agoText, StatusBadge, StatusIcon, type Tone } from "../status";
import { useCrumb } from "../crumbs";
import { PowerActions, usePower } from "../aws/instance-power";

// AWS Resource 360° and investigation (V3).
// Resource 360° (/aws/resource/:rowId): "What is this resource, how does it fit, is it healthy, what changed, and what
// can I do?" GET /api/aws/resource360/:rowId. One tab bar: the Workspace (relationship canvas, inspector, health,
// changes, cost, operations) and the evidence views (every field read from AWS, with its source). Operations open a
// preview first and go through approval; they are the existing components, unchanged.
// Investigation (/aws/investigate/:id): finding → impact → evidence → act → verify for one AWS problem.
// GET /api/aws/command-center. What AWS proves and what OpsX can't confirm stay separate.

const DECK: Record<string, Tone> = { ok: "ok", warn: "warn", bad: "bad", unk: "unk", info: "info", muted: "unk" };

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
  return <Resource x={x} reload={d.reload} />;
}

function Resource({ x: stored, reload }: { x: R360; reload: () => void }) {
  const power = usePower(stored, reload);
  // AWS's own answer wins over what discovery stored, everywhere on the page, until the next read catches up.
  const x: R360 = power?.behind
    ? { ...stored, resource: { ...stored.resource, state: power.state }, health: { ...stored.health, tone: power.state === "stopped" ? "unk" : "info", word: `${power.word} now` } }
    : stored;
  const { pathname } = useLocation();
  const [params] = useSearchParams();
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
  usePageControls(view === "workspace" ? { time: true, customer: false } : { time: false, customer: false, note: "evidence shows the stored AWS records with their own read times" });
  const owner = x.customer as { id: string | null; name: string | null; how?: string; kind?: string; note?: string };
  const tone: Tone = x.goneAt ? "unk" : (DECK[x.health.tone] ?? "unk");
  const note = (k: string) =>
    k === "activity" ? x.activity.changes.length + x.activity.events.length || undefined : k === "relations" ? x.relations.impacted.length || undefined : k === "security" ? x.security.indicators.length + x.security.findings.length || undefined : undefined;
  return (
    <V3Page>
      <PageHeader
        identity={`${typeLabel(r.type)}${r.config.instanceType ? ` · ${r.config.instanceType}` : ""} · ${x.network?.zone ?? r.region} · ${x.account.name}${x.account.awsAccount ? ` (${x.account.awsAccount})` : ""}`}
        title={<span className="flex min-w-0 items-center gap-3"><Glyph icon={lookOfType(r.type).icon} accent={lookOfType(r.type).accent} size="lg" /><span className="min-w-0 break-words">{r.name}</span></span>}
        // A stopped instance isn't "Unknown": its state is known and stands right below, without a verdict on health.
        tone={tone === "unk" && r.state === "stopped" ? "info" : tone}
        sub={
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <StatusBadge tone={tone} label={x.goneAt ? "Deleted" : x.health.word} />
            <span className="font-mono text-xs">{r.id}</span>
            <span>· read {agoText(r.observedAt)}</span>
            {/* whose resource this is, and only from evidence: a customer's, shared, internal or unassigned. */}
            <span title={owner.note}>
              ·{" "}
              {owner.id && owner.name ? (
                <>owned by <Link to={`/customers/${owner.id}/environment`} className="hover:text-foreground hover:underline">{owner.name}</Link></>
              ) : owner.kind === "internal" ? (
                "internal (the provider's own)"
              ) : owner.kind === "shared" ? (
                "shared by several customers"
              ) : owner.how === "evidence_conflict" || owner.how === "conflict" ? (
                "owner unclear"
              ) : (
                "unassigned"
              )}
            </span>
            <span>· {x.opsx?.connections.length ? `monitored by OpsX (${x.opsx.connections.map((c) => c.connection.name).join(", ")})` : "not monitored by OpsX"}</span>
          </span>
        }
        below={power && <PowerActions p={power} />}
        actions={
          <>
            <Button variant="outline" size="sm" asChild><Link to="/aws/explore">All resources</Link></Button>
            {x.network && <Button variant="outline" size="sm" asChild><Link to={`/topology/aws?focus=${encodeURIComponent(`${r.type}:${r.id}`)}`}><Network /> Show in diagram</Link></Button>}
          </>
        }
      />
      <Signals x={x} concerns={concernsOf(x)} />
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
          <div className="legacy"><ResourceWorkspace x={x} /></div>
        </>
      ) : (
        <OnePage x={x} asked={asked} canManage={views.includes("manage")} power={!!power} canvas={canWork ? `${pathname}?tab=workspace` : null} note={note} />
      )}
    </V3Page>
  );
}

// the resource as open boxes in two independent columns, so a short box never leaves a gap beside
// a long one. What needs attention comes first, in four layers (what, why, what to do, evidence). Network, storage, how it
// connects and what changed on the left; health, actions, identity, security, OpsX and the configuration on the right.
// Raw AWS records and the full security evidence open in drawers. An old ?tab= link scrolls to its box.
/** A security group's page shows its own rules in "Permitted traffic" (the network read lists the groups of an instance). */
function ownRules(x: R360): NonNullable<R360["network"]> {
  const n = x.network!;
  const r = x.resource;
  if (r.type !== "security_group" || n.securityGroups.length) return n;
  const c = r.config as { ingress?: Rule[] | null; egress?: Rule[] | null };
  return { ...n, securityGroups: [{ row: r.row, type: r.type, id: r.id, name: r.name, state: r.state, tone: r.tone, health: r.health, ingress: c.ingress ?? null, egress: c.egress ?? null,
    source: { kind: "aws", call: "ec2:DescribeSecurityGroups", field: "IpPermissions" } }] };
}

function OnePage({ x, asked, canManage, power, canvas, note }: { x: R360; asked: string | null; canManage: boolean; power: boolean; canvas: string | null; note: (k: string) => number | undefined }) {
  const r = x.resource;
  const [sec, setSec] = useState(false);
  useEffect(() => {
    if (asked) document.getElementById(`r360-${asked}`)?.scrollIntoView({ block: "start" });
  }, [asked]);
  const concerns = concernsOf(x);
  const enc = x.security.encryption;
  return (
    <div className="space-y-5">
      <Attention items={concerns} />
      <TwoStacks
        left={
          <>
            {x.network && (
              <Box id="r360-network" icon={Network} accent="network" title="Network" sub="Where it sits and what traffic its configuration permits">
                <NetworkPanel n={ownRules(x)} />
              </Box>
            )}
            <div id="r360-storage" className="scroll-mt-20 empty:hidden"><StorageBox x={x} /></div>
            <Box id="r360-relations" icon={Workflow} accent="neutral" title="How it connects" sub={note("relations") ? `${note("relations")} thing${note("relations") === 1 ? "" : "s"} depend on it` : "What it uses and what uses it, each link with its evidence"}
              action={canvas ? <Button asChild size="sm" variant="ghost"><Link to={canvas}>Open canvas</Link></Button> : undefined}>
              <RelationsV3 x={x} />
            </Box>
            <Box id="r360-activity" icon={History} accent="neutral" title="What changed" sub="Configuration changes first; AWS API calls on it below" action={<MoreLink to="/activity">Activity log</MoreLink>}>
              <ActivityV3 x={x} />
            </Box>
          </>
        }
        right={
          <>
            <div id="r360-monitoring" className="scroll-mt-20"><HealthBox x={x} /></div>
            <Box id="r360-manage" icon={Wrench} accent="compute" title="Actions" sub={power ? "Start, stop and reboot are at the top. Everything is previewed, approved and read back" : "Previewed, approved where policy says, verified by reading AWS again"}>
              {canManage && r.row ? <div className="legacy"><ManagePanel rowId={r.row} /></div> : <p className="text-sm text-muted-foreground">OpsX has no approved operation for this resource type.</p>}
            </Box>
            <IdentityBox x={x} />
            <Box id="r360-security" icon={ShieldAlert} accent="security" title="Security" sub="OpsX rules over the configuration, and AWS security services"
              action={<Button size="sm" variant="ghost" onClick={() => setSec(true)}>Evidence</Button>}>
              <Facts cols={enc ? 3 : 2} items={[
                { label: "OpsX indicators", value: x.security.indicators.length || "None", tone: x.security.indicators.length ? "warn" : undefined },
                { label: "AWS findings", value: x.security.findings.length || "None", tone: x.security.findings.length ? "warn" : undefined },
                ...(enc ? [{ label: "Encryption at rest", value: enc.encrypted === null ? "Not read" : enc.encrypted ? "On" : "Off", tone: (enc.encrypted === false ? "warn" : undefined) as Tone | undefined }] : []),
              ]} />
            </Box>
            <OpsxBox x={x} />
            <ConfigBox x={x} />
          </>
        }
      />
      <Drawer open={sec} onOpenChange={setSec} title="Security evidence" description="Every rule, finding and source for this resource" size="xl">
        <div className="legacy"><Security x={x} /></div>
      </Drawer>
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
