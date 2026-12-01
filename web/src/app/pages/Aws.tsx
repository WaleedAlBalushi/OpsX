import { useState, type ReactNode } from "react";
import { Link, Navigate, useLocation, useParams, useSearchParams } from "react-router-dom";
import { ArrowRight, Cloud } from "lucide-react";
import { api } from "../../api";
import { fmtMoney, PathDiagram, type PathData, type QueueItem } from "../../console/ops";
import { usePageControls, useScope } from "../../scope";
import { useLoad } from "../../ui";
import { AccountsView, AwsPage, instanceView, MOVED, type Account, type Resource } from "../../pages/AwsOperations";
import { COV, ReadGaps, ResourceDrawer, type Gap } from "../../pages/AwsDiscovery";
import { Inventory } from "./AwsInventory";
import { ActivityWorkspace } from "../../pages/AwsInvestigate";
import { ControlCenterSetup, NextSteps, OperationsView, type NextStep } from "../../pages/AwsControl";
import { AwsCostV3 } from "./AwsCost";
import { BackupRecoveryWorkspace, TemplatesWorkspace } from "../../pages/AwsRecovery";
import { RegionsMap } from "./AwsRegions";
import { OrgSuggestions, TagRulesCard } from "../../pages/AwsAccountsExtra";
import { SecurityInvestigations } from "../../pages/AwsInvestigation";
import {
  EXPOSURE_INPUTS,
  Exposure,
  FINDING_INPUTS,
  Findings,
  Identities,
  inputs,
  Logging,
  NetworkAccess,
  readable,
  SecurityChanges,
  sourceState,
  SOURCES,
  VIEW_INPUTS,
  type Data as SecData,
} from "../../pages/AwsSecurity";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { BandBars } from "../charts";
import { EmptyNote, ErrorBlock, Kpi, LinkTabs, LoadingBlock, Meter, MoreLink, PageHeader, Section, SegmentBar, V3Page, KpiStrip, ViewTabs } from "../page";
import { agoText, StatusBadge, StatusIcon, type Tone } from "../status";

// Infrastructure & Cloud · AWS (V3). Read-only: OpsX never changes AWS from these views; every number was read from
// AWS by OpsX, nothing is sampled. Command Center: "What in this AWS account needs me now, and what is it touching?"
// (GET /api/aws/command-center). Explore: everything discovered, as an inventory, a map, compute and storage health,
// alarms and changes (GET /api/aws/accounts, /api/aws/resources, /api/aws/inventory). Security, cost, recovery,
// operations and accounts are still the existing views until their milestones.

const V3_TABS = new Set([undefined, "explore", "security", "cost", "accounts", "recovery", "operations"]);

export function AwsSection() {
  const { tab } = useParams();
  if (tab && MOVED[tab]) return <Navigate to={MOVED[tab]} replace />;
  if (!V3_TABS.has(tab)) return <AwsPage />;
  return <AwsV3 tab={tab} />;
}

// A sub-view kept in the address (?view=), as tabs under the AWS section tabs.
function useSubView<T extends string>(keys: readonly T[], param = "view"): [T, (k: T) => string] {
  const { pathname } = useLocation();
  const [params] = useSearchParams();
  const asked = params.get(param) as T | null;
  return [asked && keys.includes(asked) ? asked : keys[0]!, (k: T) => `${pathname}?${param}=${k}`];
}

function AwsFrame({ title, tone, sub, actions, children }: { title: ReactNode; tone?: Tone; sub?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  const { pathname } = useLocation();
  return (
    <V3Page>
      <PageHeader
        eyebrow={pathname.startsWith("/aws/recovery") ? "Backup & Recovery · AWS" : pathname.startsWith("/aws/operations") ? "Operations" : "Infrastructure & Cloud · AWS"}
        title={title}
        tone={tone}
        sub={sub}
        actions={actions}
      />
      {/* The AWS views come from the registry (nav.ts); Backup & DR and AWS operations are their own sidebar entries,
          so they show no AWS tab row. */}
      <ViewTabs />
      {children}
    </V3Page>
  );
}

function AwsV3({ tab }: { tab: string | undefined }) {
  // Only the Command Center follows the global time window and customer filter; Explore shows the whole account.
  usePageControls(tab ? { time: false, customer: false, note: "this AWS section shows the whole account, with its own periods" } : { time: true, customer: true });
  const accounts = useLoad(() => api.get<Account[]>("/aws/accounts"));
  const resources = useLoad(() => api.get<Resource[]>("/aws/resources"));
  const list = accounts.data ?? [];
  const loading = (!accounts.data || !resources.data) && !accounts.error && !resources.error;
  const title = TITLE[tab ?? ""] ?? "AWS Command Center";
  // The operations queue holds Splunk service operations too (ADR-0011), so it opens even without an AWS account.
  if (tab === "operations" && accounts.data) return <OperationsV3 list={list} />;
  // Accounts & Regions is where an account gets connected, so it opens even with none.
  if (tab === "accounts" && accounts.data) return <AccountsV3 list={list} reload={() => { accounts.reload(); resources.reload(); }} />;
  if (accounts.error || resources.error || loading || list.length === 0)
    return (
      <AwsFrame title={title} sub="What exists in the authorized AWS accounts and what AWS reports about it. Read-only.">
        <ErrorBlock error={accounts.error ?? resources.error} what="AWS" />
        {loading && <LoadingBlock rows={6} />}
        {!loading && accounts.data && list.length === 0 && (
          <EmptyNote title="No AWS account connected" action={<Button asChild size="sm"><Link to="/aws/accounts?view=accounts">Connect an AWS account</Link></Button>}>
            OpsX shows no AWS numbers until it has read them from an authorized account. Splunk monitoring doesn't depend on this, and no customer is shown unhealthy because AWS isn't connected.
          </EmptyNote>
        )}
      </AwsFrame>
    );
  return tab === "explore" ? (
    <Explore list={list} rows={resources.data ?? []} />
  ) : tab === "security" ? (
    <SecurityV3 list={list} />
  ) : tab === "cost" ? (
    // Phase 5: Cloud Financial Intelligence, rebuilt in place (app/pages/AwsCost.tsx).
    <AwsCostV3 Frame={AwsFrame} />
  ) : tab === "recovery" ? (
    <AwsFrame title="Recovery" sub="What is protected, what isn't, and what can actually be recovered. Backed up and recovery verified are separate answers.">
      <div className="legacy"><BackupRecoveryWorkspace accounts={list} /></div>
    </AwsFrame>
  ) : tab === "operations" ? (
    <OperationsV3 list={list} />
  ) : (
    <CommandCenter list={list} />
  );
}

const TITLE: Record<string, string> = {
  explore: "Explore",
  security: "Security",
  cost: "Cost",
  recovery: "Recovery",
  operations: "Operations",
  accounts: "Accounts & Regions",
};

// ---------------------------------------------------------------------------------------------------------------
// Security: identities and policies, configured exposure, AWS findings, network access, changes, logging. Each item
// names its AWS evidence; a source OpsX couldn't read is named, never shown as clean. GET /api/aws/security.

const SEC_VIEWS = ["fix", "investigations", "exposure", "findings", "identities", "network", "changes", "logging"] as const;
type SecView = (typeof SEC_VIEWS)[number];
const SEC_LABEL: Record<SecView, string> = {
  fix: "What to fix",
  investigations: "Investigations",
  exposure: "Exposure",
  findings: "AWS findings",
  identities: "Identities & policies",
  network: "Network access",
  changes: "Security changes",
  logging: "Logging & encryption",
};

function SecurityV3({ list }: { list: Account[] }) {
  const [account, setAccount] = useState(list[0]?.id ?? "");
  const [view, to] = useSubView(SEC_VIEWS);
  const [open, setOpen] = useState<string | null>(null);
  const d = useLoad(() => (account ? api.get<SecData>(`/aws/security?accountId=${account}`) : Promise.resolve(null)), [account]);
  const x = d.data;
  const exp = x ? inputs(x, EXPOSURE_INPUTS) : null;
  const fin = x ? inputs(x, FINDING_INPUTS) : null;
  const iam = x ? sourceState(x, "iam.authorization") : "never";
  const trails = x ? sourceState(x, "cloudtrail.trails") : "never";
  const config = x ? sourceState(x, "config.recorders") : "never";
  const sg = x ? sourceState(x, "ec2.security_groups") : "never";
  const high = x?.indicators.filter((i) => i.severity === "high").length ?? 0;
  const critical = x?.findings.filter((f) => ["HIGH", "CRITICAL"].includes(f.severity)).length ?? 0;
  const multiRegion = !!x?.logging.trails.some((t) => t.multiRegion && t.state === "logging");
  const note: Partial<Record<SecView, string | number>> = x
    ? {
        exposure: exp!.read ? x.indicators.length : "?",
        findings: fin!.read ? x.findings.length : fin!.blind ? "?" : 0,
        network: readable(sg) ? x.networkAccess.length : "?",
        changes: x.changes.filter((c) => c.risk).length || undefined,
      }
    : {};
  return (
    <AwsFrame
      title={
        !x
          ? "Security"
          : // A source OpsX couldn't read is unknown, never zero.
            `${!exp!.read ? "Exposure unknown" : `${high} high exposure indicator${high === 1 ? "" : "s"}`} · ${fin!.read ? `${critical} high or critical finding${critical === 1 ? "" : "s"}` : fin!.blind ? "AWS findings unknown" : "no finding service enabled"}`
      }
      tone={!x ? undefined : high || critical ? "bad" : exp!.blind || fin!.blind ? "unk" : "ok"}
      sub="Identities and policies, configured exposure, findings from AWS security services, logging and encryption. Each item names its AWS evidence and what it doesn't prove."
      actions={
        list.length > 1 && (
          <select aria-label="AWS account" value={account} onChange={(e) => setAccount(e.target.value)} className="h-9 rounded-md border bg-transparent px-2 text-sm">
            {list.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        )
      }
    >
      <ErrorBlock error={d.error} what="AWS security" />
      {!x && !d.error && <LoadingBlock rows={6} />}
      {x && (
        <>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm">
            {SOURCES.map(([id, label]) => {
              const s = sourceState(x, id);
              const c = COV[s];
              return (
                <span key={id} title={c.means} className="inline-flex items-center gap-1.5">
                  <StatusBadge tone={(c.tone === "info" ? "info" : c.tone === "ok" ? "ok" : c.tone === "warn" ? "warn" : c.tone === "bad" ? "bad" : "unk") as Tone} label={c.word} />
                  <span className="text-muted-foreground">{label}</span>
                </span>
              );
            })}
            <Link to="/aws/accounts?view=accounts" className="text-primary hover:underline">Coverage details</Link>
          </div>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Kpi
              label="Exposure indicators"
              value={!exp!.read ? "Unknown" : `${high} high${exp!.blind ? "+" : ""}`}
              tone={!exp!.read ? "unk" : high ? "bad" : "ok"}
              note={!exp!.read ? "none of the configuration these rules check could be read" : `${x.indicators.filter((i) => i.severity === "medium").length} medium · ${x.indicators.filter((i) => i.severity === "low").length} low${exp!.blind ? ` · ${exp!.blind} of ${exp!.total} inputs not read` : ""}`}
              to={to("exposure")}
            />
            <Kpi
              label="AWS security findings"
              value={fin!.read ? `${critical} high/critical` : fin!.blind ? "Unknown" : "Not enabled"}
              tone={fin!.read ? (critical ? "bad" : "ok") : "unk"}
              note={`${fin!.read ? `${x.findings.length} active, from ${fin!.read} of ${fin!.total} services` : "Security Hub, GuardDuty, Inspector, Access Analyzer"}${fin!.blind ? ` · ${fin!.blind} not readable` : ""}${fin!.off && fin!.read ? ` · ${fin!.off} not enabled` : ""}`}
              to={to("findings")}
            />
            <Kpi
              label="Identities"
              value={readable(iam) ? `${x.identity.users.length} users` : "Unknown"}
              unit={readable(iam) ? `${x.identity.roles.filter((r) => !r.serviceLinked).length} roles` : undefined}
              tone={!readable(iam) ? "unk" : x.identity.users.some((u) => u.console && !u.mfa) || x.identity.account?.rootMfa === false ? "warn" : "ok"}
              note={`${!readable(iam) ? `IAM wasn't read (${COV[iam].word.toLowerCase()})` : readable(sourceState(x, "iam.credentials")) ? `${x.identity.users.filter((u) => u.console && !u.mfa).length} console users without MFA` : "MFA and access keys not read"}${x.identity.account ? ` · root MFA ${x.identity.account.rootMfa ? "on" : "off"}` : ""}`}
              to={to("identities")}
            />
            <Kpi
              label="Audit logging"
              value={!readable(trails) ? "Unknown" : multiRegion ? "Multi-Region" : x.logging.trails.length ? "No multi-Region" : "No trail"}
              tone={!readable(trails) ? "unk" : multiRegion ? "ok" : "warn"}
              note={`${!readable(trails) ? `trails not read (${COV[trails].word.toLowerCase()}) · ` : ""}${x.logging.recorders.some((r) => r.state === "recording") ? "AWS Config recording" : readable(config) || config === "not_enabled" ? "AWS Config not recording" : `AWS Config not read (${COV[config].word.toLowerCase()})`}`}
              to={to("logging")}
            />
          </div>
          <LinkTabs variant="pills" label="Security views" tabs={SEC_VIEWS.map((k) => ({ label: `${SEC_LABEL[k]}${note[k] !== undefined ? ` · ${note[k]}` : ""}`, to: to(k), active: k === view }))} />
          <div className="legacy flex flex-col gap-3">
            <ReadGaps what={VIEW_INPUTS[view]![0]} gaps={x.coverage.filter((c) => VIEW_INPUTS[view]![1].includes(c.collector) && !readable(c.state))} />
            {view === "fix" ? (
              <WhatToFix x={x} blind={exp!.blind} />
            ) : view === "investigations" ? (
              <SecurityInvestigations account={account} />
            ) : view === "exposure" ? (
              exp!.read ? <Exposure items={x.indicators} onOpen={setOpen} /> : <EmptyNote title="Exposure unknown">None of the configuration these rules check could be read, so OpsX can't say whether anything is exposed.</EmptyNote>
            ) : view === "findings" ? (
              <Findings x={x} onOpen={setOpen} />
            ) : view === "network" ? (
              readable(sg) ? <NetworkAccess x={x} onOpen={setOpen} /> : <EmptyNote title="Network access unknown">Security groups weren't read ({COV[sg].word.toLowerCase()}), so OpsX shows no rules rather than an empty list. It needs ec2:DescribeSecurityGroups.</EmptyNote>
            ) : view === "changes" ? (
              <SecurityChanges x={x} />
            ) : view === "identities" ? (
              readable(iam) ? <Identities x={x} onOpen={setOpen} /> : <EmptyNote title="Identities unknown">IAM wasn't read ({COV[iam].word.toLowerCase()}), so OpsX shows no users, roles, groups or policies rather than an empty list. It needs iam:GetAccountAuthorizationDetails.</EmptyNote>
            ) : (
              <Logging x={x} onOpen={setOpen} />
            )}
          </div>
        </>
      )}
      {open && <div className="legacy"><ResourceDrawer id={open} onClose={() => setOpen(null)} onOpen={setOpen} /></div>}
    </AwsFrame>
  );
}

// Security › What to fix (Phase 5 C3, PHASE5_AWS_REVIEW.md §5.6): one card per risk, worst first. What is wrong in
// plain words, where, why it matters, how sure OpsX is, what to do, and the approved action that can help. The AWS
// evidence (API names, fields) stays one click down. Sources OpsX couldn't read are named as unknown, never as safe.
const CLASS_WORD: Record<string, [string, string]> = {
  configuration: ["Confirmed configuration", "AWS settings say so; read from AWS."],
  exposure_path: ["Exposure path in configuration", "Rule, address and route all allow it. OpsX didn't test a connection."],
  verified: ["Verified by OpsX", "OpsX tested it."],
  unknown: ["Unknown", "The input wasn't read."],
};
const SEV_TONE: Record<string, Tone> = { high: "bad", medium: "warn", low: "info", info: "unk" };
function WhatToFix({ x, blind }: { x: SecData; blind: number }) {
  const [all, setAll] = useState(false);
  const items = x.indicators.filter((i) => all || i.severity === "high" || i.severity === "medium");
  // A reachable instance's rule lives on its security group: link the card to that group's actions.
  const sgRow = (title: string) => {
    const sg = title.match(/\b(sg-[0-9a-f]+)\b/)?.[1];
    return sg ? x.indicators.find((i) => i.resource?.type === "security_group" && i.resource.id === sg)?.resource?.row ?? null : null;
  };
  return (
    <div className="space-y-3">
      {blind > 0 && (
        <p className="flex items-start gap-2 rounded-lg border border-dashed px-3 py-2 text-sm">
          <StatusIcon tone="unk" className="mt-0.5" />
          {blind} input{blind === 1 ? "" : "s"} for these checks couldn't be read, so this list may be incomplete. Missing access is not a finding: it's listed under Accounts.
        </p>
      )}
      {x.findings.length > 0 && (
        <p className="text-sm text-muted-foreground">
          AWS's own security services also report {x.findings.length} finding{x.findings.length === 1 ? "" : "s"}: see AWS findings.
        </p>
      )}
      {items.length === 0 ? (
        <EmptyNote title="Nothing high or medium">No high or medium risk in what OpsX could read.</EmptyNote>
      ) : (
        <ul className="space-y-3">
          {items.map((i) => {
            const g = i.guide;
            const cls = CLASS_WORD[g?.class ?? "configuration"]!;
            const row = i.resource?.type === "security_group" ? i.resource.row : sgRow(i.title);
            return (
              <li key={i.id} className="rounded-xl border bg-card p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusBadge tone={SEV_TONE[i.severity] ?? "unk"} label={i.severity === "high" ? "High" : i.severity === "medium" ? "Medium" : i.severity === "low" ? "Low" : "Info"} />
                      <span className="text-xs text-muted-foreground" title={cls[1]}>{cls[0]}</span>
                    </div>
                    <p className="font-medium">{g?.plain ?? i.title}</p>
                    {i.resource && (
                      <p className="text-sm text-muted-foreground">
                        <Link to={`/aws/resource/${i.resource.row}`} className="text-primary hover:underline">{i.resource.name || i.resource.id}</Link> · {i.resource.region}
                      </p>
                    )}
                  </div>
                  {g?.action && row && (
                    <Button asChild size="sm" variant="outline">
                      <Link to={`/aws/resource/${row}?tab=manage`}>{g.action.label}</Link>
                    </Button>
                  )}
                </div>
                {g?.why && <p className="mt-2 text-sm"><span className="text-muted-foreground">Why it matters: </span>{g.why}</p>}
                {g?.response && <p className="mt-1 text-sm"><span className="text-muted-foreground">What to do: </span>{g.response}</p>}
                <details className="mt-2 text-sm">
                  <summary className="cursor-pointer text-muted-foreground select-none">Evidence</summary>
                  <div className="mt-2 space-y-1 rounded-lg border bg-background px-3 py-2">
                    <p>{i.title}</p>
                    <ul className="space-y-0.5 font-mono text-xs text-muted-foreground">
                      {i.evidence.map((e) => (
                        <li key={`${e.source}${e.detail}`}>
                          {e.source}: {e.detail}
                        </li>
                      ))}
                    </ul>
                    <p className="text-xs text-muted-foreground">Doesn't prove: {i.limits}</p>
                  </div>
                </details>
              </li>
            );
          })}
        </ul>
      )}
      {!all && x.indicators.some((i) => i.severity === "low" || i.severity === "info") && (
        <Button variant="ghost" size="sm" onClick={() => setAll(true)}>
          Show {x.indicators.filter((i) => i.severity === "low" || i.severity === "info").length} low and info items
        </Button>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Accounts & Regions, Operations

function AccountsV3({ list, reload }: { list: Account[]; reload: () => void }) {
  const [view, to] = useSubView(list.length ? (["regions", "accounts"] as const) : (["accounts"] as const));
  return (
    <AwsFrame
      title="Accounts & Regions"
      sub="Where your AWS accounts run and how OpsX reads them. For every Region: enabled in the account, monitored by OpsX, and affected by an AWS service event, shown separately. Read-only."
    >
      <LinkTabs variant="pills"
        label="Accounts views"
        tabs={[
          ...(list.length ? [{ label: "Regions map", to: to("regions" as never), active: view === "regions" }] : []),
          { label: `Accounts & access · ${list.length}`, to: to("accounts" as never), active: view === "accounts" },
        ]}
      />
      {view === "regions" ? (
        <RegionsMap />
      ) : (
        <>
          {list.map((a) => (
            <AccountHealth key={a.id} a={a} />
          ))}
          <details open={list.length === 0 || undefined} className="rounded-xl border bg-card">
            <summary className="cursor-pointer px-5 py-3.5 font-heading text-base font-medium select-none">
              {list.length ? "Advanced: connection set-up, Doctor, every read by Region, IAM policy, tag rules, control set-up" : "Connect an AWS account"}
            </summary>
            <div className="legacy flex flex-col gap-4 border-t px-5 py-4">
              <AccountsView list={list} reload={reload} />
              {list.length > 0 && (
                <div className="dk-page">
                  <TagRulesCard accounts={list} />
                  <ControlCenterSetup accounts={list} />
                  <OrgSuggestions registered={list.map((a) => a.account_id)} />
                </div>
              )}
            </div>
          </details>
        </>
      )}
    </AwsFrame>
  );
}

// Accounts › one card per account (Phase 5 C5, PHASE5_AWS_REVIEW.md §5.8): is it connected, who is OpsX there, what
// does it cover, and what needs someone, grouped by cause with who can fix it. An SCP is never "add an IAM
// permission" (denial causes come from AWS's own error text, server aws/denial.ts). GET /api/aws/accounts/:id/coverage.
interface CovRow {
  region: string;
  collector: string;
  state: string;
  error: string | null;
  missing_action: string | null;
  last_success: string | null;
  denial: { cause: string; label: string; fix: string; iamFixes: boolean } | null;
}
const WHO_FIXES: Record<string, string> = {
  missing_allow: "You: add the action to the OpsX read-only IAM policy (Advanced › IAM policy)",
  explicit_identity: "An IAM administrator: remove or narrow the Deny",
  scp: "Your AWS Organizations administrators (an SCP; IAM can't override it)",
  rcp: "Your AWS Organizations administrators (an RCP)",
  boundary: "An IAM administrator: change the permissions boundary",
  session: "Whoever set the session policy for the OpsX role",
  resource_policy: "The resource's owner",
  endpoint_policy: "The network team (VPC endpoint policy)",
  not_enabled: "Nobody, unless you want this service read: then enable it in AWS",
  unknown: "Check IAM, SCPs and boundaries before changing anything",
  failed: "OpsX retries by itself; if it keeps failing, see the error",
};
const COV_STATES: Array<[string, string, string]> = [
  ["complete", "Complete", "bg-status-ok"],
  ["partial", "Partial", "bg-status-warn/70"],
  ["denied", "Denied", "bg-status-bad"],
  ["failed", "Failed", "bg-status-bad/60"],
  ["not_enabled", "Not enabled", "bg-muted-foreground/40"],
  ["never", "Not read yet", "bg-muted"],
];
function AccountHealth({ a }: { a: Account }) {
  const c = useLoad(() => api.get<{ rows: CovRow[] }>(`/aws/accounts/${a.id}/coverage`), [a.id]);
  const rows = c.data?.rows ?? [];
  const count = (s: string) => rows.filter((r) => r.state === s).length;
  const total = rows.length;
  const needs = rows.filter((r) => r.state === "denied" || r.state === "failed" || r.state === "not_enabled");
  const groups = new Map<string, { label: string; fix: string; who: string; items: CovRow[] }>();
  for (const r of needs) {
    const key = r.state === "failed" ? "failed" : (r.denial?.cause ?? "unknown");
    const g = groups.get(key) ?? {
      label: r.state === "failed" ? "Read failed" : (r.denial?.label ?? "Refused, cause not stated"),
      fix: r.state === "failed" ? (r.error ?? "") : (r.denial?.fix ?? ""),
      who: WHO_FIXES[key] ?? WHO_FIXES.unknown!,
      items: [],
    };
    g.items.push(r);
    groups.set(key, g);
  }
  // Worst first: what someone must act on (denials) before what is only informational (not enabled).
  const ordered = [...groups.entries()].sort(([k1], [k2]) => Number(k1 === "not_enabled") - Number(k2 === "not_enabled"));
  const identity = a.doctor?.find((s) => s.name === "Identity");
  const ok = a.status === "ok" || a.status === "partial";
  return (
    <Section
      title={`${a.name}${a.account_id ? ` · ${a.account_id}` : ""}`}
      description={`${a.region_mode === "all" ? "All enabled Regions" : `${a.regions.length} Region${a.regions.length === 1 ? "" : "s"}: ${a.regions.join(", ")}`} · ${a.resources} resources · last full read ${agoText(a.last_success) ?? "never"} · ${a.customers.length ? `customer${a.customers.length === 1 ? "" : "s"}: ${a.customers.map((x) => x.name).join(", ")}` : "no customer"}`}
      action={<StatusBadge tone={ok ? (needs.some((r) => r.state !== "not_enabled") ? "warn" : "ok") : "bad"} label={ok ? "Connected" : "Not connected"} />}
    >
      <div className="space-y-4">
        <p className="text-sm text-muted-foreground">
          {identity ? `${identity.state === "ok" ? "Identity verified" : "Identity check failed"}: ${identity.detail}` : "Identity not checked yet: run the Doctor (Advanced)."}
        </p>
        <ErrorBlock error={c.error} what="this account's coverage" />
        {!c.data && !c.error && <LoadingBlock rows={2} />}
        {c.data && total > 0 && (
          <div className="space-y-1.5">
            <p className="text-sm">
              Discovery coverage: <span className="font-medium">{count("complete")} complete</span>
              {count("denied") ? `, ${count("denied")} denied` : ""}
              {count("failed") ? `, ${count("failed")} failed` : ""}
              {count("not_enabled") ? `, ${count("not_enabled")} not enabled` : ""}
              {count("partial") ? `, ${count("partial")} partial` : ""}
              {count("never") ? `, ${count("never")} not read yet` : ""} <span className="text-muted-foreground">of {total} reads</span>
            </p>
            <div className="flex h-2.5 overflow-hidden rounded-full bg-muted" role="img" aria-label={`Coverage: ${COV_STATES.map(([s, l]) => `${count(s)} ${l.toLowerCase()}`).join(", ")}`}>
              {COV_STATES.map(([s, l, cls]) => (count(s) ? <span key={s} className={cls} style={{ width: `${(count(s) / total) * 100}%` }} title={`${count(s)} ${l.toLowerCase()}`} /> : null))}
            </div>
          </div>
        )}
        {ordered.length > 0 && (
          <div className="space-y-2">
            <p className="text-sm font-medium">Needs action</p>
            <ul className="space-y-2">
              {ordered.map(([k, g]) => (
                <li key={k} className="rounded-lg border bg-background px-3 py-2.5 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium">
                      {g.label} · {g.items.length} read{g.items.length === 1 ? "" : "s"}
                    </span>
                    <StatusBadge tone={k === "not_enabled" ? "unk" : k === "missing_allow" ? "warn" : "bad"} label={k === "not_enabled" ? "Informational" : k === "missing_allow" ? "You can fix" : "Someone else fixes"} />
                  </div>
                  <p className="mt-1 text-muted-foreground">Who: {g.who}</p>
                  {g.fix && <p className="text-muted-foreground">{g.fix}</p>}
                  <details className="mt-1">
                    <summary className="cursor-pointer text-muted-foreground select-none">Which reads</summary>
                    <ul className="mt-1 space-y-0.5 font-mono text-xs text-muted-foreground">
                      {g.items.map((r) => (
                        <li key={`${r.region}/${r.collector}`}>
                          {r.collector} · {r.region}
                          {r.missing_action ? ` · needs ${r.missing_action}` : ""}
                        </li>
                      ))}
                    </ul>
                  </details>
                </li>
              ))}
            </ul>
          </div>
        )}
        {c.data && total > 0 && ordered.length === 0 && <p className="text-sm text-muted-foreground">Every read is complete. Nothing needs action.</p>}
      </div>
    </Section>
  );
}

function OperationsV3({ list }: { list: Account[] }) {
  const [area, to] = useSubView(["queue", "templates"] as const, "area");
  return (
    <AwsFrame title="Operations" sub="Every change OpsX makes in AWS and to Splunk services: what waits for approval, what is running, what was verified. Plus AWS templates, cloning and portability.">
      <LinkTabs
        label="Operations area"
        tabs={[
          { label: "Operations queue", to: to("queue"), active: area === "queue" },
          { label: "Templates & migration", to: to("templates"), active: area === "templates" },
        ]}
      />
      <div className="legacy">{area === "queue" ? <OperationsView /> : <TemplatesWorkspace accounts={list} />}</div>
    </AwsFrame>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Command Center

type Item = QueueItem & { path?: PathData; next?: NextStep[] };
interface CC {
  account: { id: string; name: string; awsAccount: string | null; regions: string[] };
  notAttributed?: boolean;
  scope: { customerId: string | null; owners: Array<{ id: string; name: string }>; shared: boolean };
  freshness: { lastSuccess: string | null; collectorAlive: boolean };
  figures: Array<{ key: string; value: string; of?: string; sub: string }>;
  queue: Item[];
  instances: Array<{ row: string; name: string; state: string | null; checks: string; type: string | null; zone: string | null }>;
  backup: { readable: boolean; volumes: number; none: number; untested: number; verified: number };
  alarms: { readable: boolean; total: number; insufficient: number };
  cost: null | {
    unit: string;
    mtd: number;
    prevSame: number;
    budget: { name: string; limit: number | null; actual: number | null; forecast: number | null } | null;
    top: Array<{ service: string; mtd: number }>;
    increases: Array<{ service: string }>;
    lastRefresh: string | null;
    days: Array<{ day: string; amount: number; estimated: boolean }>;
  };
  timeline: Array<{ at: string; title: string; row: string | null; who: string | null; call: string | null; failed: boolean; source: string }>;
  trailReadable: boolean;
  hours: number;
}
const KIND_WORD: Record<string, string> = { health: "Health", exposure: "Exposure", backup: "Backups", visibility: "Visibility", finding: "AWS findings", cost: "Cost", hygiene: "Hygiene" };
const CERT: Record<string, string> = { fact: "AWS reports it", configured: "Configured exposure", potential: "Potential exposure", unknown: "Unknown, not safe" };
const SERVICE: Record<string, string> = {
  "Amazon Elastic Compute Cloud - Compute": "EC2 compute",
  "EC2 - Other": "EC2 other (EBS, transfer)",
  "Amazon Virtual Private Cloud": "VPC (public IPv4)",
};

function CommandCenter({ list }: { list: Account[] }) {
  const { scope: customerId, customer, hours } = useScope();
  const [sp, setSp] = useSearchParams();
  const account = sp.get("account") ?? list[0]?.id ?? "";
  const d = useLoad(() => api.get<CC>(`/aws/command-center?accountId=${account}&hours=${hours}${customerId ? `&customerId=${customerId}` : ""}`), [account, hours, customerId]);
  const x = d.data;
  const picker =
    list.length > 1 ? (
      <select aria-label="AWS account" value={account} onChange={(e) => setSp({ account: e.target.value }, { replace: true })} className="h-9 rounded-md border bg-transparent px-2 text-sm">
        {list.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
      </select>
    ) : undefined;
  if (d.error || !x)
    return (
      <AwsFrame title="AWS Command Center" actions={picker}>
        <ErrorBlock error={d.error} what="the AWS Command Center" />
        {!d.error && <LoadingBlock rows={8} />}
      </AwsFrame>
    );
  if (x.notAttributed)
    return (
      <AwsFrame title="AWS Command Center" actions={picker}>
        <EmptyNote title={`This AWS account isn't attributed to ${customer?.name ?? "the selected customer"}`}>
          AWS data here is per account. {x.scope.owners.length ? `It belongs to ${x.scope.owners.map((o) => o.name).join(", ")}.` : "No customer is linked to it."} Choose All customers at the top to see it, or link the account to a customer in Accounts & Access.
        </EmptyNote>
      </AwsFrame>
    );
  const main = x.queue.filter((q) => q.kind !== "hygiene");
  const hygiene = x.queue.filter((q) => q.kind === "hygiene");
  const lead = main[0];
  const rest = main.slice(1);
  const visible = x.figures.find((f) => f.key === "visibility");
  const inv = (q: Item) => `/aws/investigate/${encodeURIComponent(q.id)}?account=${x.account.id}`;
  const running = x.instances.filter((i) => i.state === "running").length;
  const failingChecks = x.instances.filter((i) => i.state === "running" && i.checks === "failing").length;
  return (
    <AwsFrame
      title={lead ? `${main.length} situation${main.length === 1 ? "" : "s"} need${main.length === 1 ? "s" : ""} attention` : "Nothing needs attention in what OpsX can see"}
      tone={lead ? lead.tone : "ok"}
      sub={
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <Cloud className="size-4" />
          <span className="font-medium text-foreground">{x.account.name}</span>
          <span>· {x.account.awsAccount ?? "account ID not read"}</span>
          <span>· {x.account.regions.join(", ")}</span>
          <span>· read {x.freshness.lastSuccess ? `${agoText(x.freshness.lastSuccess)}` : "never"}</span>
          {visible && <Link to="/aws/accounts?view=accounts" className="text-primary hover:underline">· {visible.value} of {visible.of} checks visible</Link>}
          {!x.freshness.collectorAlive && <span className="font-medium text-status-warn">· collector not running: figures may be old</span>}
          {customerId && x.scope.shared && <span className="font-medium text-status-warn">· account shared by {x.scope.owners.map((o) => o.name).join(", ") || "no customer"}: figures cover the whole account</span>}
        </span>
      }
      actions={picker}
    >
      <KpiStrip>
        <Kpi label="Situations" value={main.length} tone={lead ? lead.tone : "ok"} note={hygiene.length ? `plus ${hygiene.length} hygiene rule${hygiene.length === 1 ? "" : "s"}` : "worst first below"} />
        <Kpi label="Instances running" value={running} unit={`of ${x.instances.length}`} tone={failingChecks ? "bad" : "ok"} note={failingChecks ? `${failingChecks} failing status checks` : "status checks from AWS"} to="/aws/explore?view=compute" />
        <Kpi label="Proven recoverable" value={x.backup.readable ? x.backup.verified : "—"} unit={x.backup.readable ? `of ${x.backup.volumes} volumes` : undefined} tone={!x.backup.readable ? "unk" : x.backup.none ? "warn" : "ok"} note={x.backup.readable ? `${x.backup.none} without a snapshot` : "snapshots can't be read"} />
        <Kpi label="Spend this month" value={x.cost ? fmtMoney(x.cost.mtd, x.cost.unit) : "—"} tone={x.cost ? undefined : "unk"} note={x.cost ? "used so far, before credits" : "no billing connection"} to="/aws/cost" />
      </KpiStrip>

      {lead ? (
        <section aria-labelledby="aws-lead" className={cn("v3-fade grid grid-cols-1 overflow-hidden rounded-xl border border-l-4 bg-card lg:grid-cols-[minmax(0,1fr)_300px]", lead.tone === "bad" ? "border-l-status-bad" : lead.tone === "warn" ? "border-l-status-warn" : "border-l-status-unknown")}>
          <div className="space-y-3 p-5">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <StatusBadge tone={lead.tone} label={lead.tone === "bad" ? "Most urgent" : lead.tone === "warn" ? "Needs attention" : "To check"} />
              <Badge variant="outline">{CERT[lead.certainty] ?? lead.certainty}</Badge>
              <span className="text-muted-foreground">{KIND_WORD[lead.kind] ?? lead.kind} · source: {lead.source}</span>
            </div>
            <h2 id="aws-lead" className="font-heading text-xl font-medium text-foreground">{lead.title}</h2>
            <p className="text-sm text-foreground/90">{lead.why}</p>
            <LeadVisual q={lead} />
            <p className="text-sm">
              {lead.limits ? <><span className="font-medium">What OpsX can't confirm:</span> <span className="text-muted-foreground">{lead.limits}</span></> : <><span className="font-medium">Verified when:</span> <span className="text-muted-foreground">{lead.verify}</span></>}
            </p>
          </div>
          <aside aria-label="Next actions" className="space-y-3 border-t bg-muted/20 p-5 lg:border-t-0 lg:border-l">
            <h3 className="text-sm font-medium">Next actions</h3>
            {lead.next?.length ? (
              <div className="legacy"><NextSteps steps={lead.next.slice(0, 3)} compact /></div>
            ) : lead.action ? (
              <Button asChild size="sm"><Link to={lead.action.link}>{lead.action.label}</Link></Button>
            ) : (
              <p className="text-sm text-muted-foreground">No action OpsX can take for this; see the investigation.</p>
            )}
            <Link to={inv(lead)} className="group/inv block rounded-lg border bg-card p-3 text-sm transition-[border-color,translate] duration-(--dur-1) hover:-translate-y-0.5 hover:border-primary/50">
              <span className="flex items-center gap-1 font-medium text-primary">Open the investigation <ArrowRight className="size-3.5 transition-transform group-hover/inv:translate-x-0.5" /></span>
              <span className="block text-xs text-muted-foreground">evidence, what's proven, what isn't</span>
            </Link>
            <p className="text-xs text-muted-foreground">After any change: {lead.verify}</p>
          </aside>
        </section>
      ) : (
        <Section title="Nothing needs attention" className="border-status-ok/40">
          <p className="text-sm text-muted-foreground">{visible ? `${visible.value} of ${visible.of} checks are visible; parts OpsX can't read stay unknown, not safe.` : "Parts OpsX can't read stay unknown, not safe."}</p>
        </Section>
      )}

      {(rest.length > 0 || hygiene.length > 0) && (
        <nav aria-label="Other situations" className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {rest.map((q, i) => (
            <Link key={q.id} to={inv(q)} className={cn("flex flex-col gap-1 rounded-xl border border-l-4 bg-card p-3 text-sm transition-[border-color,box-shadow,translate] duration-(--dur-1) hover:-translate-y-0.5 hover:shadow-md", q.tone === "bad" ? "border-l-status-bad" : q.tone === "warn" ? "border-l-status-warn" : "border-l-status-unknown")}>
              <span className="text-xs text-muted-foreground">{i + 2} · {KIND_WORD[q.kind] ?? q.kind}</span>
              <span className="font-medium text-foreground">{q.title}</span>
              <span className="text-xs text-muted-foreground">{q.affected.length ? `${q.affected.length} affected · ` : ""}{CERT[q.certainty] ?? q.certainty}</span>
            </Link>
          ))}
          {hygiene.length > 0 && (
            <Link to="/aws/security" className="flex flex-col gap-1 rounded-xl border border-l-4 border-l-status-unknown bg-card p-3 text-sm transition-[border-color,box-shadow,translate] duration-(--dur-1) hover:-translate-y-0.5 hover:shadow-md">
              <span className="text-xs text-muted-foreground">Hygiene · lower priority</span>
              <span className="font-medium text-foreground">{hygiene.length} configuration rule{hygiene.length === 1 ? "" : "s"} matched</span>
              <span className="line-clamp-2 text-xs text-muted-foreground">{hygiene.map((h) => h.title).join(" · ")}</span>
            </Link>
          )}
        </nav>
      )}

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        <Section title="Spend this month" action={<MoreLink to="/aws/cost">Cost</MoreLink>}>
          {!x.cost ? (
            <p className="text-sm text-muted-foreground">No billing connection: spend is unknown.</p>
          ) : (
            <div className="space-y-3">
              <p className="font-heading text-2xl font-medium tabular-nums">
                {fmtMoney(x.cost.mtd, x.cost.unit)}
                <span className="ml-2 text-sm font-normal text-muted-foreground">
                  used so far, before credits · same point last month {fmtMoney(x.cost.prevSame, x.cost.unit)}
                </span>
              </p>
              <BandBars
                label="Spend per day"
                height={90}
                points={x.cost.days.map((dd) => ({ key: dd.day, value: dd.amount, tone: dd.estimated ? "unk" : "info", tip: `${dd.day}: ${fmtMoney(dd.amount, x.cost!.unit)}${dd.estimated ? " (estimated by AWS)" : ""}` }))}
                axis={[x.cost.days[0]?.day ?? "", x.cost.days.at(-1)?.day ?? ""]}
              />
              <p className="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
                <span className="inline-flex items-center gap-1"><span className="size-2 rounded-sm bg-status-info" />Spend per day, as billed</span>
                <span className="inline-flex items-center gap-1"><span className="size-2 rounded-sm bg-status-unknown" />Estimated by AWS, not final</span>
              </p>
              {x.cost.budget?.limit ? (
                <div className="space-y-1">
                  <div className="relative">
                    <Meter percent={((x.cost.budget.actual ?? 0) / x.cost.budget.limit) * 100} tone={(x.cost.budget.actual ?? 0) > x.cost.budget.limit ? "bad" : x.cost.budget.forecast && x.cost.budget.forecast > x.cost.budget.limit ? "warn" : "info"} label="Budget used" />
                    {x.cost.budget.forecast != null && (
                      <span aria-hidden title={`Forecast ${fmtMoney(x.cost.budget.forecast, x.cost.unit)}`} className="absolute -top-1 h-3.5 w-0.5 rounded bg-foreground/80" style={{ left: `${Math.min(100, (x.cost.budget.forecast / x.cost.budget.limit) * 100)}%` }} />
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {x.cost.budget.name}: {fmtMoney(x.cost.budget.actual ?? 0, x.cost.unit)} of {fmtMoney(x.cost.budget.limit, x.cost.unit)}
                    {x.cost.budget.forecast != null ? ` · AWS forecasts ${fmtMoney(x.cost.budget.forecast, x.cost.unit)} by month end (the mark)` : " · no forecast from AWS"}
                  </p>
                </div>
              ) : null}
              <p className="text-xs text-muted-foreground">
                Biggest: {x.cost.top.slice(0, 2).map((s) => `${SERVICE[s.service] ?? s.service} ${fmtMoney(s.mtd, x.cost!.unit)}`).join(" · ")}. Account-wide: AWS bills per service, not per resource.
              </p>
            </div>
          )}
        </Section>
        <Section title="Availability" description={x.alarms.readable ? `${x.alarms.total} CloudWatch alarm${x.alarms.total === 1 ? "" : "s"} defined` : "CloudWatch alarms can't be read"} action={<MoreLink to="/aws/explore?view=compute">Compute health</MoreLink>} flush>
          <ul className="divide-y border-t">
            {x.instances.slice(0, 8).map((i) => {
              const tone: Tone = i.state !== "running" ? "unk" : i.checks === "failing" ? "bad" : i.checks === "passing" ? "ok" : "info";
              return (
                <li key={i.row}>
                  <Link to={`/aws/resource/${i.row}`} className="flex items-center gap-3 px-5 py-2 text-sm transition-colors hover:bg-accent">
                    <StatusIcon tone={tone} />
                    <span className="min-w-0 flex-1 truncate font-medium">{i.name}</span>
                    <span className="text-xs text-muted-foreground">{i.type ?? ""}{i.zone ? ` · ${i.zone}` : ""}</span>
                    <span className="w-28 text-right text-xs text-muted-foreground">{i.state === "running" ? (i.checks === "passing" ? "checks passing" : i.checks === "failing" ? "checks failing" : "checks not read") : (i.state ?? "unknown")}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
          {x.instances.length > 8 && <div className="px-5 pt-2"><MoreLink to="/aws/explore?view=compute">All {x.instances.length} instances</MoreLink></div>}
        </Section>
        <Section title="Recovery" action={<MoreLink to="/aws/recovery">Recovery</MoreLink>}>
          {!x.backup.readable ? (
            <p className="text-sm text-muted-foreground">Snapshots can't be read, so recoverability is unknown.</p>
          ) : (
            <div className="space-y-3">
              <p className="font-heading text-2xl font-medium tabular-nums">{x.backup.verified}<span className="ml-2 text-sm font-normal text-muted-foreground">of {x.backup.volumes} volumes proven recoverable</span></p>
              <SegmentBar
                label="Volumes by recoverability"
                parts={[
                  { value: x.backup.verified, tone: "ok", name: "restore-tested" },
                  { value: x.backup.untested, tone: "unk", name: "backed up only" },
                  { value: x.backup.none, tone: "bad", name: "no snapshot" },
                ]}
              />
              <p className="text-xs text-muted-foreground">Backed up and recovery verified are separate answers: only a restore test proves recovery.</p>
            </div>
          )}
        </Section>
        <Section title={`What changed · last ${x.hours >= 168 ? "7 days" : `${x.hours} h`}`} action={<MoreLink to={`/activity?platform=aws&days=${Math.max(1, Math.round(x.hours / 24))}`}>Activity log</MoreLink>}>
          {x.timeline.length === 0 ? (
            <p className="text-sm text-muted-foreground">{x.trailReadable ? "No configuration change and no CloudTrail write call in this window." : "No configuration change seen. CloudTrail can't be read, so other calls are unknown."}</p>
          ) : (
            <ol className="relative space-y-3 border-l pl-4">
              {x.timeline.slice(0, 6).map((t, k) => (
                <li key={k} className="relative text-sm">
                  <span aria-hidden className={cn("absolute top-1.5 -left-[21px] size-2.5 rounded-full border-2 border-card", t.failed ? "bg-status-bad" : "bg-status-info")} />
                  {t.row ? <Link to={`/aws/resource/${t.row}`} className="hover:underline">{t.title}</Link> : <span>{t.title}</span>}
                  <span className="block text-xs text-muted-foreground">
                    {agoText(t.at)} · {t.who ? `by ${t.who}` : "who: not recorded"}{t.call ? ` · ${t.call}` : ""}{t.failed ? " · refused by AWS" : ""}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </Section>
      </div>
    </AwsFrame>
  );
}

// The lead situation drawn as what it touches: the network path for an exposure, the refused checks for a visibility
// gap, otherwise the affected resources or the evidence.
function LeadVisual({ q }: { q: Item }) {
  if (q.path && q.path.instances.length)
    return (
      <div className="legacy overflow-x-auto rounded-lg border p-3">
        <PathDiagram path={q.path} />
      </div>
    );
  if (q.kind === "visibility")
    return (
      <ul className="space-y-1.5 text-sm">
        {q.causes.map((c, i) => (
          <li key={i} className="flex flex-wrap gap-x-2">
            <span className="font-medium">{c.name}</span>
            <span className={/SCP|explicit|boundary|session/i.test(c.detail ?? "") ? "text-status-bad" : "text-muted-foreground"}>{c.detail}</span>
          </li>
        ))}
      </ul>
    );
  if (q.affected.length)
    return (
      <div className="flex flex-wrap gap-1.5">
        {q.affected.slice(0, 12).map((a, i) =>
          a.row ? (
            <Link key={i} to={`/aws/resource/${a.row}`} title={a.detail} className="rounded-md border px-2 py-1 text-xs transition-colors hover:border-primary/50 hover:bg-accent">{a.name}</Link>
          ) : (
            <span key={i} title={a.detail} className="rounded-md border px-2 py-1 text-xs">{a.name}</span>
          ),
        )}
        {q.affected.length > 12 && <span className="px-1 py-1 text-xs text-muted-foreground">+{q.affected.length - 12} more in the investigation</span>}
      </div>
    );
  return q.evidence.length ? (
    <details className="text-sm">
      <summary className="cursor-pointer text-muted-foreground hover:text-foreground">Evidence ({q.evidence.length})</summary>
      <ul className="mt-2 space-y-1">
        {q.evidence.map((e, i) => <li key={i}><code className="font-mono text-xs">{e.source}</code> {e.detail}</li>)}
      </ul>
    </details>
  ) : null;
}

// ---------------------------------------------------------------------------------------------------------------
// Explore

const VIEWS = [
  { key: "inventory", label: "Inventory" },
  { key: "compute", label: "Compute health" },
  { key: "storage", label: "Storage" },
  { key: "alarms", label: "Alarms" },
  { key: "changes", label: "Changes" },
] as const;
const num = (v: unknown) => (typeof v === "number" ? v : null);
const str = (v: unknown) => (typeof v === "string" ? v : null);
const bytes = (v: number | null) => (v === null ? "—" : v >= 1e9 ? `${(v / 1e9).toFixed(1)} GB` : v >= 1e6 ? `${(v / 1e6).toFixed(1)} MB` : v >= 1e3 ? `${(v / 1e3).toFixed(0)} kB` : `${Math.round(v)} B`);
const meterTone = (v: number | null): Tone => (v === null ? "unk" : v >= 90 ? "bad" : v >= 75 ? "warn" : "info");

function Explore({ list, rows }: { list: Account[]; rows: Resource[] }) {
  const { pathname } = useLocation();
  const [params] = useSearchParams();
  const asked = params.get("view");
  const view = asked === "map" || VIEWS.some((v) => v.key === asked) ? asked! : "inventory";
  const inst = rows.filter((r) => r.type === "ec2_instance");
  const vols = rows.filter((r) => r.type === "ebs_volume");
  const count: Record<string, number | undefined> = {
    inventory: rows.filter((r) => !r.gone_at).length,
    compute: inst.filter((r) => !r.gone_at).length,
    storage: vols.filter((r) => !r.gone_at).length,
  };
  const failing = inst.filter((r) => !r.gone_at && instanceView(r).tone === "bad").length;
  return (
    <AwsFrame
      title="Explore"
      tone={failing ? "bad" : undefined}
      sub="Everything OpsX discovered in AWS: a searchable inventory, health by type, alarms and changes (the network map is in Map). Open any resource for its Resource 360°."
    >
      <LinkTabs variant="pills" label="Explore views" tabs={VIEWS.map((v) => ({ label: count[v.key] !== undefined ? `${v.label} · ${count[v.key]}` : v.label, to: `${pathname}?view=${v.key}`, active: v.key === view }))} />
      {view === "inventory" ? (
        <Inventory accounts={list} initialCategory={params.get("category") ?? undefined} />
      ) : view === "map" ? (
        // The AWS network map moved to Map › Topology › AWS network (one home for every diagram); old links land there.
        <Navigate to={`/topology/aws${((q) => (q ? `?${q}` : ""))(new URLSearchParams([...params].filter(([k]) => k !== "view")).toString())}`} replace />
      ) : view === "compute" ? (
        <Compute rows={inst} />
      ) : view === "storage" ? (
        <Storage rows={vols} instances={inst} />
      ) : view === "changes" ? (
        <div className="legacy"><ActivityWorkspace accounts={list} /></div>
      ) : (
        <Alarms />
      )}
    </AwsFrame>
  );
}

function Compute({ rows }: { rows: Resource[] }) {
  const shown = rows.filter((r) => !r.gone_at);
  const views = shown.map((r) => instanceView(r));
  const running = shown.filter((r) => r.state === "running").length;
  return (
    <>
      <KpiStrip>
        <Kpi label="Instances" value={shown.length} note={`${running} running`} />
        <Kpi label="Status checks failing" value={views.filter((v) => v.tone === "bad").length} tone={views.some((v) => v.tone === "bad") ? "bad" : "ok"} note="as AWS reports them" />
        <Kpi label="Evidence old or unread" value={views.filter((v) => v.tone === "unk").length} tone={views.some((v) => v.tone === "unk") ? "unk" : undefined} note="current state unknown" />
      </KpiStrip>
      <p className="text-sm text-muted-foreground">Each instance as AWS reports it, with CPU from CloudWatch. Open one for its Resource 360° (network, storage, role, alarms, metrics, cost, activity, dependencies).</p>
      {shown.length === 0 ? (
        <EmptyNote title="No instance stored">Check Accounts & Regions: if the inventory read failed or hasn't run, this says nothing about AWS.</EmptyNote>
      ) : (
        <ul className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,380px),1fr))] gap-4">
          {shown.map((r, i) => {
            const v = views[i]!;
            const tone = v.tone as Tone;
            const cpu = r.latest?.cpu?.value ?? null;
            const vols = (r.config.volumes as Array<{ volumeId: string }> | undefined) ?? [];
            return (
              <li key={r.id} className={cn("flex flex-col gap-3 rounded-xl border border-l-4 bg-card p-4 transition-[border-color,box-shadow,translate] duration-(--dur-1) ease-(--ease-out) hover:-translate-y-0.5 hover:shadow-md", tone === "bad" ? "border-l-status-bad" : tone === "ok" ? "border-l-status-ok" : tone === "unk" ? "border-l-status-unknown" : "border-l-status-info")}>
                <div className="flex items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <Link to={`/aws/resource/${r.id}`} className="block truncate font-heading text-base font-medium hover:underline">{r.name ?? "(no Name tag)"}</Link>
                    <div className="truncate font-mono text-xs text-muted-foreground">{r.resource_id} · {r.region}</div>
                  </div>
                  <StatusBadge tone={tone} label={v.word} />
                </div>
                <p className="text-sm text-foreground/90">{v.line}</p>
                <dl className="grid grid-cols-3 gap-2 text-sm">
                  <div><dt className="text-xs text-muted-foreground">Type</dt><dd>{str(r.config.instanceType) ?? "—"}</dd></div>
                  <div><dt className="text-xs text-muted-foreground">Zone</dt><dd>{str(r.config.zone) ?? "—"}</dd></div>
                  <div><dt className="text-xs text-muted-foreground">Volumes</dt><dd className="tabular-nums">{vols.length}</dd></div>
                </dl>
                <div className="grid grid-cols-[40px_1fr_44px] items-center gap-2 text-sm">
                  <span className="text-muted-foreground">CPU</span>
                  <Meter percent={cpu} tone={meterTone(cpu)} label="CPU" />
                  <span className="text-right tabular-nums">{cpu === null ? "—" : `${cpu.toFixed(0)}%`}</span>
                </div>
                <div className="flex justify-between gap-2 text-xs text-muted-foreground">
                  <span>Network in / out, last 5 min</span>
                  <span className="tabular-nums">{bytes(r.latest?.net_in?.value ?? null)} / {bytes(r.latest?.net_out?.value ?? null)}</span>
                </div>
                <div className="mt-auto flex items-center justify-between gap-2 border-t pt-3">
                  <span className="text-xs text-muted-foreground">Read {agoText(r.observed_at)}{r.status_at ? ` · checks ${agoText(r.status_at)}` : ""}</span>
                  <Button asChild size="sm" variant="outline"><Link to={`/aws/resource/${r.id}`}>Resource 360°</Link></Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

function Storage({ rows, instances }: { rows: Resource[]; instances: Resource[] }) {
  const live = rows.filter((r) => !r.gone_at);
  const [text, setText] = useState("");
  const name = (id: string) => instances.find((i) => i.resource_id === id)?.name ?? id;
  const instanceRow = (id: string) => instances.find((i) => i.resource_id === id)?.id ?? null;
  const total = live.reduce((a, r) => a + (num(r.config.sizeGiB) ?? 0), 0);
  const atts = (r: Resource) => (r.config.attachments as Array<{ instanceId: string; device: string | null }> | undefined) ?? [];
  const q = text.trim().toLowerCase();
  const shown = live.filter((r) => !q || `${r.resource_id} ${r.name ?? ""} ${atts(r).map((a) => name(a.instanceId)).join(" ")}`.toLowerCase().includes(q));
  return (
    <>
      <KpiStrip>
        <Kpi label="Volumes" value={live.length} note={`${total} GiB provisioned`} />
        <Kpi label="Attached" value={live.filter((r) => r.state === "in-use").length} note="in use" />
        <Kpi label="Not attached" value={live.filter((r) => r.state === "available").length} tone={live.some((r) => r.state === "available") ? "warn" : undefined} note="available, paid for, unused" />
        <Kpi label="Not encrypted" value={live.filter((r) => r.config.encrypted === false).length} note="a fact, not a verdict" />
      </KpiStrip>
      <Section title="Volumes" description="Size, type and what each is attached to, as AWS reports them. Space used inside the filesystem needs the CloudWatch Agent." action={<Input type="search" aria-label="Search volume or instance" placeholder="Search volume or instance" className="h-8 w-56" value={text} onChange={(e) => setText(e.target.value)} />} flush>
        {live.length === 0 ? (
          <div className="px-5"><EmptyNote title="No volume stored">If the inventory read failed or hasn't run, this says nothing about AWS.</EmptyNote></div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-5">Volume</TableHead>
                <TableHead>State</TableHead>
                <TableHead className="text-right">Size</TableHead>
                <TableHead>Type</TableHead>
                <TableHead>Attached to</TableHead>
                <TableHead>Encrypted</TableHead>
                <TableHead>Zone</TableHead>
                <TableHead className="pr-5">Read</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="pl-5">
                    <Link to={`/aws/resource/${r.id}`} className="font-mono text-xs hover:underline">{r.resource_id}</Link>
                    {r.name && <div className="text-xs text-muted-foreground">{r.name}</div>}
                  </TableCell>
                  <TableCell>
                    <StatusBadge tone={r.state === "in-use" ? "ok" : r.state === "available" ? "warn" : r.state === "error" ? "bad" : "unk"} label={r.state === "in-use" ? "Attached" : r.state === "available" ? "Not attached" : (r.state ?? "Unknown")} />
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{num(r.config.sizeGiB) ?? "—"} GiB</TableCell>
                  <TableCell className="text-sm">{`${str(r.config.volumeType) ?? "—"}${num(r.config.iops) ? ` · ${num(r.config.iops)} IOPS` : ""}${num(r.config.throughput) ? ` · ${num(r.config.throughput)} MiB/s` : ""}`}</TableCell>
                  <TableCell className="text-sm">
                    {atts(r).map((a) => (
                      <Link key={a.instanceId} to={instanceRow(a.instanceId) ? `/aws/resource/${instanceRow(a.instanceId)}` : "/aws/explore?view=compute"} className="block hover:underline">
                        {name(a.instanceId)} <span className="text-muted-foreground">{a.device ?? ""}</span>
                      </Link>
                    ))}
                  </TableCell>
                  <TableCell className="text-sm">{r.config.encrypted === true ? "Yes" : r.config.encrypted === false ? "No" : "—"}</TableCell>
                  <TableCell className="text-sm">{str(r.config.zone) ?? "—"}</TableCell>
                  <TableCell className="pr-5 text-sm text-muted-foreground">{agoText(r.observed_at)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Section>
    </>
  );
}

// CloudWatch alarms as AWS evaluates them, worst first. Unread Regions are named above the list.
function Alarms() {
  const d = useLoad(() => api.get<{ rows: Array<{ id: string; name: string | null; resource_id: string; state: string | null; region: string; account: string }>; gaps: Gap[] }>("/aws/inventory?type=cloudwatch_alarm"), []);
  const [text, setText] = useState("");
  const order: Record<string, number> = { ALARM: 0, INSUFFICIENT_DATA: 1, OK: 2 };
  const rows = [...(d.data?.rows ?? [])].sort((a, b) => (order[a.state ?? ""] ?? 3) - (order[b.state ?? ""] ?? 3));
  const q = text.trim().toLowerCase();
  const shown = rows.filter((r) => !q || `${r.name ?? ""} ${r.resource_id}`.toLowerCase().includes(q));
  const firing = rows.filter((r) => r.state === "ALARM").length;
  const noData = rows.filter((r) => r.state === "INSUFFICIENT_DATA").length;
  return (
    <>
      <ErrorBlock error={d.error} what="CloudWatch alarms" />
      {!d.data && !d.error && <LoadingBlock rows={4} />}
      {d.data && (
        <>
          <div className="legacy"><ReadGaps gaps={d.data.gaps.filter((g) => g.collector === "cloudwatch.alarms")} what="The alarm list" /></div>
          <KpiStrip>
            <Kpi label="In alarm" value={firing} tone={firing ? "bad" : "ok"} note="AWS evaluates them, not OpsX" />
            <Kpi label="Not enough data" value={noData} tone={noData ? "unk" : undefined} note="the metric has no recent points" />
            <Kpi label="Alarms read" value={rows.length} note="OpsX never creates alarms" />
          </KpiStrip>
          <Section title="CloudWatch alarms" description="Worst first. Open one for its Resource 360°." action={<Input type="search" aria-label="Search alarms" placeholder="Search" className="h-8 w-48" value={text} onChange={(e) => setText(e.target.value)} />} flush>
            {rows.length === 0 ? (
              <div className="px-5"><EmptyNote title="No CloudWatch alarm read">Either no alarm is defined, or alarms couldn't be read (named above). OpsX never creates alarms.</EmptyNote></div>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-5">State</TableHead>
                    <TableHead>Alarm</TableHead>
                    <TableHead>Region</TableHead>
                    <TableHead className="pr-5">Account</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {shown.map((r) => (
                    <TableRow key={r.id}>
                      <TableCell className="pl-5"><StatusBadge tone={r.state === "ALARM" ? "bad" : r.state === "OK" ? "ok" : "unk"} label={r.state === "INSUFFICIENT_DATA" ? "Not enough data" : (r.state ?? "?")} /></TableCell>
                      <TableCell><Link to={`/aws/resource/${r.id}`} className="hover:underline">{r.name ?? r.resource_id}</Link></TableCell>
                      <TableCell className="text-sm">{r.region}</TableCell>
                      <TableCell className="pr-5 text-sm">{r.account}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </Section>
        </>
      )}
    </>
  );
}
