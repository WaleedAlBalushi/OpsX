import { useState, type ReactNode } from "react";
import { Link, Navigate, useLocation, useParams, useSearchParams } from "react-router-dom";
import { ArrowRight, ChevronRight, Cloud } from "lucide-react";
import { api } from "../../api";
import { fmtMoney, PathDiagram, type PathData, type QueueItem } from "../../console/ops";
import { usePageControls, useScope } from "../../scope";
import { useLoad } from "../../ui";
import { AccountsView, instanceView, MOVED, type Account, type Resource } from "../../pages/AwsOperations";
import { COV, ReadGaps, ResourceDrawer, type Gap } from "../../pages/AwsDiscovery";
import { Inventory } from "./AwsInventory";
import { AwsTopologyView } from "../../pages/AwsTopology";
import { ControlCenterSetup, NextSteps, OperationsView, type NextStep } from "../../pages/AwsControl";
import { AwsCostV3 } from "./AwsCost";
import { TemplatesWorkspace } from "../../pages/AwsRecovery";
import { RegionsMap } from "./AwsRegions";
import { OrgAccountsV3, TagRulesV3 } from "../aws/admin-parts";
import {
  EXPOSURE_INPUTS,
  FINDING_INPUTS,
  Findings,
  Identities,
  inputs,
  Logging,
  NetworkAccess,
  readable,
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
import { AddConnection } from "../add-connection";
import { agoText, StatusBadge, StatusIcon, type Tone } from "../status";
import { Disclose, HowTo, Panel, Ring, Stack, Switch, Tile, TileRow } from "../aws/kit";
import { FindingGroups, groupFindings } from "../aws/findings";
import { CloudBar, useCloudAccount } from "../cloud";
import { Explain } from "../explain";
import { MatrixLegend, StateMatrix, type MatrixState } from "../matrix";

// Infrastructure & Cloud · AWS (V3). Read-only: OpsX never changes AWS from these views; every number was read from
// AWS by OpsX, nothing is sampled. Command Center: "What in this AWS account needs me now, and what is it touching?"
// (GET /api/aws/command-center). Explore: everything discovered, as an inventory, a map, compute and storage health,
// alarms and changes (GET /api/aws/accounts, /api/aws/resources, /api/aws/inventory). Security, cost, recovery,
// operations and accounts are still the existing views until their milestones.

const V3_TABS = new Set([undefined, "explore", "security", "cost", "accounts", "recovery", "operations"]);

export function AwsSection() {
  const { tab } = useParams();
  if (tab && MOVED[tab]) return <Navigate to={MOVED[tab]} replace />;
  // The new workspace never falls back into an old page: an unknown AWS address opens the Overview. (The old pages
  // stay reachable only under /classic/aws for side-by-side comparison until the owner accepts the rebuild.)
  if (!V3_TABS.has(tab)) return <Navigate to="/aws" replace />;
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
        eyebrow={pathname.startsWith("/aws/operations") ? "Operations" : "Infrastructure & Cloud · AWS"}
        title={title}
        tone={tone}
        sub={sub}
        actions={actions}
      />
      {/* The AWS views come from the registry (nav.ts); AWS operations is its own sidebar entry, so it shows no AWS tab
          row and no cloud selectors. */}
      {!/^\/aws\/operations/.test(pathname) && <CloudBar />}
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
  const title = TITLE[tab ?? ""] ?? "AWS overview";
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
          <EmptyNote title="No cloud account connected" action={<AddConnection />}>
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
  ) : tab === "operations" ? (
    <OperationsV3 list={list} />
  ) : (
    <CommandCenter list={list} />
  );
}

const TITLE: Record<string, string> = {
  explore: "Resources",
  security: "Security",
  cost: "Cost",
  recovery: "Recovery",
  operations: "Operations",
  accounts: "Accounts",
};

// ---------------------------------------------------------------------------------------------------------------
// Security: identities and policies, configured exposure, AWS findings, network access, changes, logging. Each item
// names its AWS evidence; a source OpsX couldn't read is named, never shown as clean. GET /api/aws/security.

// Every source the Security page depends on, once each: configuration, AWS security services and the extra sources
// (e.g. AWS Config) listed under SOURCES.
const SEEN = [...new Set([...EXPOSURE_INPUTS, ...FINDING_INPUTS, ...SOURCES.map(([id]) => id)])];
const SOURCE_NAME = new Map(SOURCES);
// "ec2.security_groups" → "EC2 security groups" for sources SOURCES has no name for.
const sourceWord = (id: string) => {
  const [svc, what = ""] = id.split(".");
  return `${svc!.length <= 3 ? svc!.toUpperCase() : svc![0]!.toUpperCase() + svc!.slice(1)} ${what.replace(/_/g, " ")}`.trim();
};

const SEC_VIEWS = ["fix", "findings", "identities", "network", "logging"] as const;
type SecView = (typeof SEC_VIEWS)[number];
const SEC_LABEL: Record<SecView, string> = {
  fix: "What to fix",
  findings: "AWS findings",
  identities: "Identities",
  network: "Network",
  logging: "Logging",
};
// Old views land on their new place: investigations and the indicator list are "What to fix", changes sit beside it.
const SEC_OLD: Record<string, SecView> = { investigations: "fix", exposure: "fix", changes: "fix" };

// Security (owner review 1 Dec): risks grouped by kind with the resources they affect, severity and confidence at a
// glance, why / response / evidence in place; recent security changes and what OpsX can't see beside them. The
// identity, network, logging and AWS-findings lists are one switch away. GET /api/aws/security.
function SecurityV3({ list }: { list: Account[] }) {
  const account = useCloudAccount(list)[0]?.id ?? "";
  const { pathname } = useLocation();
  const [params] = useSearchParams();
  const asked = params.get("view") ?? "";
  const view: SecView = (SEC_VIEWS as readonly string[]).includes(asked) ? (asked as SecView) : (SEC_OLD[asked] ?? "fix");
  const [sev, setSev] = useState<string>("");
  const [open, setOpen] = useState<string | null>(null);
  const d = useLoad(() => (account ? api.get<SecData>(`/aws/security?accountId=${account}`) : Promise.resolve(null)), [account]);
  const x = d.data;
  const exp = x ? inputs(x, EXPOSURE_INPUTS) : null;
  const fin = x ? inputs(x, FINDING_INPUTS) : null;
  const seen = x ? inputs(x, SEEN) : null;
  const count = (s: string) => x?.indicators.filter((i) => i.severity === s).length ?? 0;
  const high = count("high");
  const medium = count("medium");
  const groups = x ? groupFindings(x.indicators.filter((i) => (sev ? i.severity === sev : i.severity === "high" || i.severity === "medium"))) : [];
  // The unread list uses the same sources the "What OpsX can see" tile counts, so the two numbers always agree.
  const unread = x ? SEEN.filter((id) => !readable(sourceState(x, id))).map((id) => [id, SOURCE_NAME.get(id) ?? sourceWord(id)] as const) : [];
  const risky = x ? x.changes.filter((c) => c.risk) : [];
  const to = (k: SecView) => `${pathname}${k === "fix" ? "" : `?view=${k}`}`;
  return (
    <AwsFrame
      title={!x ? "Security" : !exp!.read ? "Exposure unknown" : high ? `${high} high-risk issue${high === 1 ? "" : "s"} to fix` : medium ? `${medium} medium-risk issue${medium === 1 ? "" : "s"}` : "No high or medium risk found"}
      tone={!x ? undefined : !exp!.read ? "unk" : high ? "bad" : medium ? "warn" : "ok"}
      sub={x ? `${exp!.read} of ${exp!.total} configuration sources read${fin!.read ? ` · AWS security services: ${fin!.read} of ${fin!.total}` : fin!.blind ? " · AWS security services not readable (no permission or not read)" : " · no AWS security service enabled"}` : undefined}
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <Switch label="Security views" options={SEC_VIEWS.map((k) => ({ label: SEC_LABEL[k], to: to(k), active: k === view, count: k === "findings" && x && fin!.read ? x.findings.length : undefined }))} />
        </div>
      }
    >
      <ErrorBlock error={d.error} what="AWS security" />
      {!x && !d.error && <LoadingBlock rows={6} />}
      {x && view === "fix" && (
        <>
          <TileRow>
            {(["high", "medium", "low"] as const).map((s) => (
              <button key={s} type="button" aria-pressed={sev === s} onClick={() => setSev(sev === s ? "" : s)} className="text-left">
                <Tile
                  label={`${s[0]!.toUpperCase()}${s.slice(1)} risk`}
                  value={exp!.read ? count(s) + (s === "low" ? count("info") : 0) : "?"}
                  tone={count(s) ? (s === "high" ? "bad" : s === "medium" ? "warn" : "info") : undefined}
                  foot={sev === s ? "showing only these · click to clear" : s === "low" ? "with info items · click to list" : "click to list only these"}
                  className={cn(sev === s && "border-primary/60")}
                />
              </button>
            ))}
            <Tile label="What OpsX can see" value={`${seen!.read} of ${seen!.total}`} foot={unread.length ? `${unread.length} source${unread.length === 1 ? "" : "s"} not read: unknown, not safe` : "every source read"}>
              <Stack
                label="Security sources read"
                parts={[
                  { name: "Read", value: seen!.read, tone: "ok" },
                  { name: "Not enabled", value: seen!.off, tone: "unk" },
                  { name: "Not readable", value: seen!.blind, tone: "bad" },
                ]}
              />
            </Tile>
          </TileRow>
          <div className="grid gap-5 xl:grid-cols-12">
            <Panel className="xl:col-span-8" title={sev ? `${sev[0]!.toUpperCase()}${sev.slice(1)} risks` : "What to fix"} note="One row per kind of risk with every resource it affects. Open a row for why it matters, what to do and the AWS evidence.">
              <FindingGroups groups={groups} all={x.indicators} empty={exp!.read ? "Nothing at this level in what OpsX could read." : "The configuration these checks need couldn't be read, so OpsX can't say."} />
            </Panel>
            <div className="min-w-0 space-y-5 xl:col-span-4">
              <Panel title="Security changes · 30 days" note={risky.length ? `${risky.length} that widen access` : "None that widen access"}>
                {x.changes.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No security configuration change recorded.</p>
                ) : (
                  <ul className="space-y-2 text-sm">
                    {x.changes.slice(0, 6).map((c) => (
                      <li key={c.key} className="flex items-start gap-2">
                        <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", c.risk ? "bg-status-warn" : "bg-muted-foreground/50")} aria-hidden />
                        <span className="min-w-0">
                          {c.resource?.row ? <Link to={`/aws/resource/${c.resource.row}`} className="font-medium hover:underline">{c.title}</Link> : <span className="font-medium">{c.title}</span>}
                          <span className="block text-xs text-muted-foreground">{agoText(c.at)}{c.actor ? ` · ${c.actor.split("/").pop()}` : ""}</span>
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </Panel>
              {unread.length > 0 && (
                <Panel title="Not visible to OpsX" note="Unknown, not safe. Accounts lists why and who can fix it." action={<MoreLink to="/aws/accounts">Accounts</MoreLink>}>
                  <ul className="flex flex-wrap gap-1.5">
                    {unread.map(([id, label]) => (
                      <li key={id} className="rounded-full border px-2.5 py-0.5 text-xs text-muted-foreground" title={COV[sourceState(x, id)].means}>
                        {label} · {COV[sourceState(x, id)].word.toLowerCase()}
                      </li>
                    ))}
                  </ul>
                </Panel>
              )}
            </div>
          </div>
        </>
      )}
      {x && view !== "fix" && (
        <Panel title={SEC_LABEL[view]}>
          <div className="legacy flex flex-col gap-3">
            <ReadGaps what={VIEW_INPUTS[view]![0]} gaps={x.coverage.filter((c) => VIEW_INPUTS[view]![1].includes(c.collector) && !readable(c.state))} />
            {view === "findings" ? (
              <Findings x={x} onOpen={setOpen} />
            ) : view === "network" ? (
              <NetworkAccess x={x} onOpen={setOpen} />
            ) : view === "identities" ? (
              <Identities x={x} onOpen={setOpen} />
            ) : (
              <Logging x={x} onOpen={setOpen} />
            )}
          </div>
        </Panel>
      )}
      {open && <div className="legacy"><ResourceDrawer id={open} onClose={() => setOpen(null)} onOpen={setOpen} /></div>}
    </AwsFrame>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Accounts (owner review 1 Dec): one account at a time, in five short areas instead of one long page. Overview: is it
// healthy and what needs someone. Connection: how OpsX reaches it, the Doctor, connecting another account. Coverage &
// permissions: what OpsX can read, gaps grouped by cause with who fixes them, the full matrix on demand.
// Administration: IAM policy, customer tag rules, control set-up. Regions: the map. An SCP is never "add an IAM
// permission" (causes come from AWS's own error text, server aws/denial.ts).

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
  missing_allow: "You: add the action to the OpsX read-only IAM policy",
  explicit_identity: "An IAM administrator: remove or narrow the Deny",
  scp: "Your AWS Organizations administrators: an SCP, which IAM can't override",
  rcp: "Your AWS Organizations administrators (an RCP)",
  boundary: "An IAM administrator: change the permissions boundary",
  session: "Whoever set the session policy for the OpsX role",
  resource_policy: "The resource's owner",
  endpoint_policy: "The network team (VPC endpoint policy)",
  not_enabled: "Nobody, unless you want this service read: then enable it in AWS",
  unknown: "Check IAM, SCPs and boundaries before changing anything",
  failed: "OpsX retries by itself; if it keeps failing, see the error",
  temporary: "Nobody: OpsX retries on its own schedule",
  plan_required: "Your AWS account owner, only if AWS Health data is wanted: it needs a Business or Enterprise support plan (OpsX never changes it)",
};
// Part 2 (owner, 11 Dec): one account workspace in three areas instead of five tabs. Overview answers "is it
// connected, what does it cover, what needs action" with the Doctor's summary and the problems first. Coverage &
// permissions groups the reads by service category with a Region matrix, search and filters, and the evidence of each
// failed read (AWS's own words, the cause and who fixes it). Connection & settings holds everything that changes the
// connection: settings and collectors, Regions, the IAM policy, tag rules, organization accounts and Control set-up.
const ACC_AREAS = ["overview", "coverage", "settings"] as const;
type AccArea = (typeof ACC_AREAS)[number];
const ACC_LABEL: Record<AccArea, string> = { overview: "Overview", coverage: "Coverage & permissions", settings: "Connection & settings" };
const ACC_OLD: Record<string, AccArea> = { connection: "overview", admin: "settings", regions: "settings" };
const CATEGORY: Record<string, string> = {
  vpc: "Networking", route53: "Networking", cloudfront: "Networking", elb: "Networking", apigateway: "Networking",
  ec2: "Compute", autoscaling: "Compute", lambda: "Compute", ecs: "Compute", eks: "Compute",
  s3: "Storage", efs: "Storage", backup: "Storage",
  rds: "Databases", dynamodb: "Databases",
  iam: "Security", accessanalyzer: "Security", securityhub: "Security", guardduty: "Security", inspector: "Security", kms: "Security", wafv2: "Security",
  cloudwatch: "Monitoring", cloudtrail: "Monitoring", health: "Monitoring", config: "Monitoring",
  organizations: "Account", re: "Account",
};
const CATEGORIES = ["Networking", "Compute", "Storage", "Databases", "Security", "Monitoring", "Account", "Other"];
const categoryOf = (collector: string) => CATEGORY[collector.split(".")[0]!] ?? "Other";
// How a read's state counts: what needs someone, what is fine, what is off by design.
const COV_MATRIX: Record<string, MatrixState> = {
  complete: { word: "Read in full", means: COV.complete.means, cls: "bg-status-ok/75 text-white", mark: "✓" },
  partial: { word: "Partial", means: COV.partial.means, cls: "bg-status-warn text-white", mark: "~" },
  denied: { word: "Refused", means: COV.denied.means, cls: "bg-status-bad text-white", mark: "✕" },
  failed: { word: "Read failed", means: COV.failed.means, cls: "bg-status-bad/70 text-white", mark: "!" },
  not_enabled: { word: "Not enabled / not available", means: COV.not_enabled.means, cls: "border-[1.5px] border-dashed border-muted-foreground/60 bg-transparent", mark: "" },
  not_supported: { word: "Region not available", means: COV.not_supported.means, cls: "bg-muted", mark: "" },
  never: { word: "Not read yet", means: COV.never.means, cls: "bg-status-unknown/50", mark: "?" },
};
const COV_TONE: Record<string, Tone> = { complete: "ok", partial: "warn", denied: "bad", failed: "bad", not_enabled: "unk", not_supported: "unk", never: "unk" };
const COV_ORDER = ["denied", "failed", "partial", "never", "not_enabled", "not_supported", "complete"];
const worstOf = (states: string[]) => COV_ORDER.find((s) => states.includes(s)) ?? states[0] ?? "never";

function useCoverage(id: string | undefined) {
  const c = useLoad(() => (id ? api.get<{ rows: CovRow[] }>(`/aws/accounts/${id}/coverage`) : Promise.resolve({ rows: [] as CovRow[] })), [id]);
  const rows = c.data?.rows ?? [];
  const count = (s: string) => rows.filter((r) => r.state === s).length;
  const needs = rows.filter((r) => r.state === "denied" || r.state === "failed" || r.state === "not_enabled");
  const groups = new Map<string, { label: string; fix: string; who: string; items: CovRow[] }>();
  for (const r of needs) {
    const key = r.denial?.cause ?? (r.state === "failed" ? "failed" : "unknown");
    const g = groups.get(key) ?? {
      label: r.denial?.label ?? (r.state === "failed" ? "Read failed" : "Refused, cause not stated"),
      fix: r.denial?.fix ?? r.error ?? "",
      who: WHO_FIXES[key] ?? WHO_FIXES.unknown!,
      items: [],
    };
    g.items.push(r);
    groups.set(key, g);
  }
  // Worst first: what someone must act on, then what only informs (not enabled, a support plan, temporary).
  const info = (k: string) => ["not_enabled", "plan_required", "temporary"].includes(k);
  const causes = [...groups.entries()].sort(([a], [b]) => Number(info(a)) - Number(info(b)));
  return { c, rows, count, causes, total: rows.length, toFix: needs.filter((r) => !info(r.denial?.cause ?? (r.state === "failed" ? "failed" : "unknown"))).length };
}

function AccountsV3({ list, reload }: { list: Account[]; reload: () => void }) {
  const { pathname } = useLocation();
  const [params] = useSearchParams();
  const asked = params.get("area") ?? (params.get("view") === "regions" ? "regions" : "");
  const area: AccArea = (ACC_AREAS as readonly string[]).includes(asked) ? (asked as AccArea) : (ACC_OLD[asked] ?? "overview");
  const [a] = useCloudAccount(list);
  const cov = useCoverage(a?.id);
  const to = (k: AccArea) => {
    const p = new URLSearchParams(params);
    p.delete("view");
    if (k === "overview") p.delete("area");
    else p.set("area", k);
    const s = p.toString();
    return `${pathname}${s ? `?${s}` : ""}`;
  };
  if (!a)
    return (
      <AwsFrame title="Connect an AWS account" tone="unk" sub="OpsX reads AWS through a read-only role. Nothing is shown until an account is connected and its Doctor passes.">
        <Panel title="Connect an account" note="Use the one connection command from Add connection, or the form below.">
          <div className="legacy">
            <AccountsView list={list} reload={reload} />
          </div>
        </Panel>
      </AwsFrame>
    );
  const ok = a.status === "ok" || a.status === "partial";
  return (
    <AwsFrame
      title={!ok ? `${a.name} is not connected` : cov.toFix ? `${a.name}: ${cov.toFix} read${cov.toFix === 1 ? "" : "s"} need action` : `${a.name} is connected and readable`}
      tone={!ok ? "bad" : cov.toFix ? "warn" : "ok"}
      sub={`AWS account ${a.account_id ?? "not read"} · ${a.region_mode === "all" ? "all enabled Regions" : a.regions.join(", ")} · last successful collection ${agoText(a.last_success) ?? "never"}`}
      actions={<Switch label="Account areas" options={ACC_AREAS.map((k) => ({ label: ACC_LABEL[k], to: to(k), active: k === area, count: k === "coverage" && cov.toFix ? cov.toFix : undefined }))} />}
    >
      {area === "overview" && <AccountOverview a={a} cov={cov} to={to} reload={reload} />}
      {area === "coverage" && <AccountCoverage a={a} cov={cov} to={to} />}
      {area === "settings" && <AccountSettings a={a} list={list} reload={reload} />}
    </AwsFrame>
  );
}

type Cov = ReturnType<typeof useCoverage>;

function CoverageRing({ cov, size = 72 }: { cov: Cov; size?: number }) {
  return (
    <Ring size={size} parts={[{ value: cov.count("complete"), tone: "ok" }, { value: cov.count("partial"), tone: "warn" }, { value: cov.count("denied") + cov.count("failed"), tone: "bad" }, { value: cov.count("not_enabled") + cov.count("never"), tone: "unk" }]}>
      <span className="text-sm font-medium tabular-nums">{cov.total ? `${Math.round((cov.count("complete") / cov.total) * 100)}%` : "—"}</span>
    </Ring>
  );
}

const causeBadge = (k: string): [Tone, string] =>
  k === "missing_allow" ? ["warn", "You can fix: IAM"] : k === "temporary" ? ["unk", "Retries by itself"] : k === "not_enabled" || k === "plan_required" ? ["unk", "Informational"] : ["bad", "Someone else fixes"];

/** Problems first, each with AWS's own words one click away. */
function Causes({ cov, compact }: { cov: Cov; compact?: boolean }) {
  return (
    <ul className="divide-y overflow-hidden rounded-xl border bg-card">
      {cov.causes.map(([k, g]) => {
        const [tone, word] = causeBadge(k);
        return (
          <li key={k}>
            <details className="group">
              <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 hover:bg-accent/40 [&::-webkit-details-marker]:hidden">
                <ChevronRight className="size-4 shrink-0 text-muted-foreground transition-transform duration-(--dur-1) group-open:rotate-90" aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{g.label}</span>
                  <span className="block truncate text-sm text-muted-foreground">{[...new Set(g.items.map((r) => r.collector))].slice(0, 4).join(", ")}{g.items.length > 4 ? "…" : ""}</span>
                </span>
                <span className="tabular-nums text-sm text-muted-foreground">{g.items.length} read{g.items.length === 1 ? "" : "s"}</span>
                <StatusBadge tone={tone} label={word} />
              </summary>
              <div className="space-y-2 border-t bg-background/40 px-4 py-3 text-sm">
                <p><span className="font-medium">Who fixes it:</span> {g.who}.</p>
                {g.fix && <p className="text-muted-foreground">{g.fix}</p>}
                <ul className="space-y-1.5">
                  {g.items.slice(0, compact ? 6 : 50).map((r) => (
                    <li key={`${r.region}/${r.collector}`} className="rounded-lg border bg-card px-3 py-2">
                      <span className="font-mono text-xs">{r.collector}</span> <span className="text-xs text-muted-foreground">· {r.region}{r.missing_action ? ` · needs ${r.missing_action}` : ""} · last success {agoText(r.last_success) ?? "never"}</span>
                      {r.error && <span className="mt-1 block font-mono text-[11px] break-words text-muted-foreground" title="AWS's own error">{r.error}</span>}
                    </li>
                  ))}
                </ul>
              </div>
            </details>
          </li>
        );
      })}
    </ul>
  );
}

function AccountOverview({ a, cov, to, reload }: { a: Account; cov: Cov; to: (k: AccArea) => string; reload: () => void }) {
  const ok = a.status === "ok" || a.status === "partial";
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const steps = a.doctor ?? [];
  const n = (s: string) => steps.filter((x) => x.state === s).length;
  const failing = steps.filter((s) => s.state === "fail" || s.state === "warn");
  const servers = useLoad(() => api.get<Array<{ aws_instance_id: string | null; customer_name: string | null; tags: Record<string, string> }>>("/servers").catch(() => []), []);
  const owners = new Map<string, number>();
  for (const s of servers.data ?? []) if (s.aws_instance_id) owners.set(s.customer_name ?? (s.tags?.["opsx:owner"] === "opsx" ? "OpsX itself" : "Shared"), (owners.get(s.customer_name ?? "Shared") ?? 0) + 1);
  const run = async () => {
    setBusy(true);
    setErr(null);
    try {
      await api.post(`/aws/accounts/${a.id}/doctor`);
      reload();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <TileRow>
        <Tile label="Connection" value={ok ? "Connected" : "Not connected"} tone={ok ? "ok" : "bad"} foot={`${a.auth_mode === "default_chain" ? "instance role" : "assumed role"} · ${a.account_id ?? "account not read"}`} />
        <Tile label="Coverage" value={cov.total ? `${cov.count("complete")} of ${cov.total}` : "—"} tone={cov.toFix ? "warn" : undefined} foot={cov.toFix ? `${cov.toFix} need action` : "reads complete or off by design"} to={to("coverage")}>
          {cov.total > 0 && <CoverageRing cov={cov} size={48} />}
        </Tile>
        <Tile label="Regions" value={a.region_mode === "all" ? "All enabled" : a.regions.length} foot={a.region_mode === "all" ? "every Region the account enables" : a.regions.join(", ")} to={to("settings")} />
        <Tile label="Resources" value={a.resources} foot={`${a.instances} instance${a.instances === 1 ? "" : "s"} · ${a.volumes} volume${a.volumes === 1 ? "" : "s"} · collected ${agoText(a.last_success) ?? "never"}`} to="/aws/explore" />
      </TileRow>
      <div className="grid gap-5 xl:grid-cols-12">
        <div className="min-w-0 space-y-5 xl:col-span-8">
          <Panel title="Needs attention" note={cov.causes.length ? "Grouped by cause. Open one for AWS's own error and who fixes it." : undefined} action={cov.causes.length ? <MoreLink to={to("coverage")}>Coverage</MoreLink> : undefined}>
            <ErrorBlock error={cov.c.error} what="this account's coverage" />
            {!cov.c.data && !cov.c.error ? <LoadingBlock rows={2} /> : cov.causes.length === 0 ? <p className="text-sm text-muted-foreground">Nothing: every read is complete.</p> : <Causes cov={cov} compact />}
          </Panel>
          <Panel
            title="Connection checks"
            note={a.doctor_at ? `Doctor run ${agoText(a.doctor_at)}${Date.now() - new Date(a.doctor_at).getTime() > 7 * 864e5 ? " · over a week old" : ""}` : "Doctor not run yet"}
            action={<Button size="sm" variant="outline" disabled={busy} onClick={() => void run()}>{busy ? "Checking…" : "Run the Doctor"}</Button>}
          >
            <ErrorBlock error={err} what="the Doctor" />
            {steps.length === 0 ? (
              <p className="text-sm text-muted-foreground">Run the Doctor to check credentials, identity, account and each read.</p>
            ) : (
              <>
                <dl className="mb-3 grid grid-cols-4 overflow-hidden rounded-lg border bg-card text-center">
                  {([["ok", "Passed", "ok"], ["fail", "Failed", "bad"], ["warn", "Warnings", "warn"], ["skip", "Skipped / off", "unk"]] as const).map(([k, l, t]) => (
                    <div key={k} className="px-2 py-2 shadow-[1px_0_0_var(--border)]">
                      <dt className="text-xs text-muted-foreground">{l}</dt>
                      <dd className={cn("font-heading text-lg tabular-nums", n(k) && t !== "ok" ? (t === "bad" ? "text-status-bad" : t === "warn" ? "text-status-warn" : "") : "")}>{n(k)}</dd>
                    </div>
                  ))}
                </dl>
                {failing.length > 0 && (
                  <ul className="mb-3 space-y-2">
                    {failing.map((s) => (
                      <li key={s.name} className={cn("rounded-lg border px-3 py-2 text-sm", s.state === "warn" ? "border-status-warn/30 bg-status-warn/5" : "border-status-bad/30 bg-status-bad/5")}>
                        <span className="flex items-start gap-2 font-medium"><StatusIcon tone={s.state === "warn" ? "warn" : "bad"} className="mt-0.5" />{s.name}</span>
                        <span className="mt-0.5 block text-muted-foreground">{s.fix ?? s.detail}</span>
                        {s.fix && s.detail && (
                          <details className="mt-1">
                            <summary className="cursor-pointer text-xs text-muted-foreground hover:text-foreground">AWS response</summary>
                            <p className="mt-1 font-mono text-xs break-all text-muted-foreground">{s.detail}</p>
                          </details>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
                <Disclose title={`All ${steps.length} checks`}>
                  <ul className="space-y-1">
                    {steps.map((s) => (
                      <li key={s.name} className="flex items-start gap-2">
                        <StatusIcon tone={s.state === "ok" ? "ok" : s.state === "skip" ? "unk" : s.state === "warn" ? "warn" : "bad"} className="mt-0.5" />
                        <span className="min-w-0"><span className="font-medium">{s.name}</span> <span className="text-muted-foreground">{s.detail}</span></span>
                      </li>
                    ))}
                  </ul>
                </Disclose>
              </>
            )}
          </Panel>
        </div>
        <div className="min-w-0 space-y-5 xl:col-span-4">
          <Panel title="Identity">
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
              <dt className="text-muted-foreground">Account</dt>
              <dd className="font-mono">{a.account_id ?? "not read"}{a.expected_account_id && a.account_id && a.expected_account_id !== a.account_id ? " (doesn't match the registered one)" : ""}</dd>
              <dt className="text-muted-foreground">Sign-in</dt>
              <dd>{a.auth_mode === "default_chain" ? "Instance role (no stored keys)" : "Assumed role"}</dd>
              <dt className="text-muted-foreground">Identity</dt>
              <dd className="font-mono text-xs break-all">{a.identity ?? "not read"}</dd>
            </dl>
          </Panel>
          <Panel title="Ownership" note="Who the resources in this account belong to" action={<MoreLink to={to("settings")}>Tag rules</MoreLink>}>
            <p className="text-sm">
              {a.customers.length ? <>Default owner: {a.customers.map((c, i) => <span key={c.id}>{i ? ", " : ""}<Link to={`/customers/${c.id}`} className="font-medium hover:underline">{c.name}</Link></span>)}</> : "No default owner: resources are shared or unattributed until a tag rule or a registered server says otherwise."}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              {a.customers.length === 1
                ? "The account link only sets the default. A resource claimed by a tag rule or a registered server keeps that owner, so other customers' servers and OpsX's own stay theirs."
                : "With several or no linked customers, only tag rules and registered servers attribute resources."}
            </p>
            {owners.size > 0 && (
              <ul className="mt-3 space-y-1 text-sm">
                {[...owners].sort((x, y) => y[1] - x[1]).map(([o, k]) => (
                  <li key={o} className="flex justify-between gap-2"><span className="truncate">{o}</span><span className="tabular-nums text-muted-foreground">{k} registered server{k === 1 ? "" : "s"}</span></li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
      </div>
    </>
  );
}

function AccountCoverage({ a, cov, to }: { a: Account; cov: Cov; to: (k: AccArea) => string }) {
  const [cat, setCat] = useState("");
  const [state, setState] = useState("");
  const [term, setTerm] = useState("");
  const [sel, setSel] = useState<{ row: string | null; col: string | null }>({ row: null, col: null });
  const q = term.trim().toLowerCase();
  const rows = cov.rows.filter((r) => (!cat || categoryOf(r.collector) === cat) && (!q || `${r.collector} ${r.region}`.toLowerCase().includes(q)) && (!state || (state === "gap" ? ["denied", "failed", "partial"].includes(r.state) : state === "off" ? ["not_enabled", "not_supported"].includes(r.state) : r.state === state)));
  const regions = [...new Set(cov.rows.map((r) => r.region))].sort((x, y) => (x === "global" ? -1 : y === "global" ? 1 : x.localeCompare(y)));
  const collectors = [...new Set(rows.map((r) => r.collector))].sort((x, y) => CATEGORIES.indexOf(categoryOf(x)) - CATEGORIES.indexOf(categoryOf(y)) || x.localeCompare(y));
  const at = new Map(cov.rows.map((r) => [`${r.collector}|${r.region}`, r]));
  const picked = sel.row && sel.col ? at.get(`${sel.row}|${sel.col}`) : null;
  const catCount = (c: string) => cov.rows.filter((r) => categoryOf(r.collector) === c);
  return (
    <>
      <ErrorBlock error={cov.c.error} what="this account's coverage" />
      {!cov.c.data && !cov.c.error && <LoadingBlock rows={4} />}
      {cov.c.data && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 2xl:grid-cols-7">
            {CATEGORIES.filter((c) => catCount(c).length).map((c) => {
              const list = catCount(c);
              const done = list.filter((r) => r.state === "complete").length;
              const gaps = list.filter((r) => ["denied", "failed"].includes(r.state)).length;
              return (
                <button key={c} type="button" aria-pressed={cat === c} onClick={() => setCat(cat === c ? "" : c)} className={cn("rounded-xl border bg-card px-3 py-2.5 text-left transition-colors hover:border-primary/50", cat === c && "border-primary/60 bg-primary/5")}>
                  <span className="block text-xs text-muted-foreground">{c}</span>
                  <span className="block font-heading text-lg tabular-nums">{done}/{list.length}</span>
                  <span className={cn("block text-xs", gaps ? "text-status-bad" : "text-muted-foreground")}>{gaps ? `${gaps} refused or failed` : "no gap"}</span>
                </button>
              );
            })}
          </div>
          <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
            <Panel title="Coverage by Region" note={`${collectors.length} read${collectors.length === 1 ? "" : "s"} × ${regions.length} Region${regions.length === 1 ? "" : "s"}`}>
              <StateMatrix
                label={`AWS coverage for ${a.name}`}
                rowHead="Read (collector)"
                rows={collectors.map((c) => {
                  const mine = cov.rows.filter((r) => r.collector === c);
                  return { key: c, label: c, group: categoryOf(c), problem: mine.some((r) => r.state === "denied" || r.state === "failed"), sub: `${mine.filter((r) => r.state === "complete").length}/${mine.length} complete` };
                })}
                cols={regions.map((r) => ({ key: r, label: r }))}
                cellAt={(c, r) => at.get(`${c}|${r}`)?.state ?? null}
                states={COV_MATRIX}
                notApplicable="not collected in this Region"
                sel={sel}
                onCell={(row, col) => setSel({ row, col })}
                onRow={(row) => setSel({ row, col: null })}
                onCol={(col) => setSel({ row: null, col })}
                toolbar={
                  <>
                    <Input type="search" aria-label="Search reads" placeholder="Search reads or Regions" className="h-8 w-52" value={term} onChange={(e) => setTerm(e.target.value)} />
                    <select aria-label="State" className="h-8 rounded-md border bg-transparent px-2 text-sm" value={state} onChange={(e) => setState(e.target.value)}>
                      <option value="">Any state</option>
                      <option value="gap">Refused, failed or partial</option>
                      <option value="complete">Complete</option>
                      <option value="off">Not enabled or not available</option>
                      <option value="never">Not read yet</option>
                    </select>
                    {cat && <Button size="sm" variant="ghost" onClick={() => setCat("")}>{cat} · clear</Button>}
                  </>
                }
              />
              <div className="mt-3"><MatrixLegend states={COV_MATRIX} order={COV_ORDER} notApplicable="Not collected in this Region" /></div>
            </Panel>
            <div className="min-w-0 space-y-5 xl:sticky xl:top-4 xl:self-start">
              <Panel title={picked ? `${picked.collector} · ${picked.region}` : sel.row ?? "Selected read"}>
                {picked ? (
                  <div className="space-y-2 text-sm">
                    <StatusBadge tone={COV_TONE[picked.state] ?? "unk"} label={COV[picked.state as keyof typeof COV]?.word ?? picked.state} />
                    <p className="text-muted-foreground">{COV[picked.state as keyof typeof COV]?.means}</p>
                    {picked.denial && <p><span className="font-medium">{picked.denial.label}.</span> {picked.denial.fix}</p>}
                    {picked.missing_action && <p>Needs <span className="font-mono text-xs">{picked.missing_action}</span></p>}
                    <p className="text-xs text-muted-foreground">Last success {agoText(picked.last_success) ?? "never"}</p>
                    {picked.error && <pre className="max-h-40 overflow-auto rounded-md bg-muted/50 p-2 font-mono text-[11px] whitespace-pre-wrap">{picked.error}</pre>}
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground">Select a square for that read's state, AWS's own error and who fixes it.</p>
                )}
              </Panel>
              <Panel title="Gaps by cause" action={<MoreLink to={to("settings")}>IAM policy</MoreLink>}>
                {cov.causes.length ? <Causes cov={cov} compact /> : <p className="text-sm text-muted-foreground">No gaps.</p>}
              </Panel>
            </div>
          </div>
        </>
      )}
    </>
  );
}

function AccountSettings({ a, list, reload }: { a: Account; list: Account[]; reload: () => void }) {
  const p = useLoad(() => api.get<{ document: unknown; lines: Array<{ action: string; why: string }> | string[]; regions: string[] | null }>(`/aws/accounts/${a.id}/policy`), [a.id]);
  const [copied, setCopied] = useState(false);
  const doc = p.data ? JSON.stringify(p.data.document, null, 2) : "";
  return (
    <>
      <Panel title="Connection, Regions and collectors" note="Change how OpsX signs in, which Regions it reads and which reads are on. Then run the Doctor from Overview.">
        <div className="legacy">
          <AccountsView list={list} reload={reload} />
        </div>
      </Panel>
      <div className="grid gap-5 xl:grid-cols-12">
        <Panel
          className="xl:col-span-6"
          title="Read-only IAM policy"
          note="Exactly the reads switched on, for the Regions in scope. OpsX never changes IAM: an administrator applies it."
          action={p.data ? <Button size="sm" variant="outline" onClick={() => { void navigator.clipboard?.writeText(doc).then(() => setCopied(true)); }}>{copied ? "Copied" : "Copy JSON"}</Button> : undefined}
        >
          <ErrorBlock error={p.error} what="the IAM policy" />
          {!p.data && !p.error && <LoadingBlock rows={2} />}
          {p.data && (
            <Disclose title="Show the policy document">
              <pre className="max-h-96 overflow-auto rounded-lg bg-background p-3 font-mono text-xs">{doc}</pre>
            </Disclose>
          )}
        </Panel>
        <OrgAccountsV3 className="xl:col-span-6" registered={list.map((x) => x.account_id)} />
      </div>
      <TagRulesV3 accounts={list} />
      <Disclose title="Regions on the map">
        <RegionsMap />
      </Disclose>
      <div className="legacy dk-page flex flex-col gap-4">
        <ControlCenterSetup accounts={list} />
      </div>
    </>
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
  const account = useCloudAccount(list)[0]?.id ?? "";
  const d = useLoad(() => api.get<CC>(`/aws/command-center?accountId=${account}&hours=${hours}${customerId ? `&customerId=${customerId}` : ""}`), [account, hours, customerId]);
  const x = d.data;
  if (d.error || !x)
    return (
      <AwsFrame title="AWS overview">
        <ErrorBlock error={d.error} what="the AWS overview" />
        {!d.error && <LoadingBlock rows={8} />}
      </AwsFrame>
    );
  if (x.notAttributed)
    return (
      <AwsFrame title="AWS overview">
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
  // No data is not Healthy: an empty list only means "fine" when AWS was read and is still being read.
  const unknown = !x.freshness.lastSuccess || visible?.value === "0" ? "OpsX hasn't read this account yet" : !x.freshness.collectorAlive ? "OpsX isn't reading this account now" : null;
  const inv = (q: Item) => `/aws/investigate/${encodeURIComponent(q.id)}?account=${x.account.id}`;
  const running = x.instances.filter((i) => i.state === "running").length;
  const failingChecks = x.instances.filter((i) => i.state === "running" && i.checks === "failing").length;
  return (
    <AwsFrame
      title={lead ? `${main.length} situation${main.length === 1 ? "" : "s"} need${main.length === 1 ? "s" : ""} attention` : unknown ? `State unknown: ${unknown}` : "Nothing needs attention in what OpsX can see"}
      tone={lead ? lead.tone : unknown ? "unk" : "ok"}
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

    >
      <KpiStrip>
        <Kpi label="Situations" value={!lead && unknown ? "—" : main.length} tone={lead ? lead.tone : unknown ? "unk" : "ok"} note={hygiene.length ? `plus ${hygiene.length} hygiene rule${hygiene.length === 1 ? "" : "s"}` : lead ? "worst first below" : unknown ? "not known yet" : "none found"} />
        <Kpi label="Instances running" value={running} unit={`of ${x.instances.length}`} tone={failingChecks ? "bad" : unknown ? "unk" : "ok"} note={unknown ? "not confirmed" : failingChecks ? `${failingChecks} failing status checks` : "status checks from AWS"} to="/aws/explore?view=compute" />
        <Kpi label="Proven recoverable" value={x.backup.readable ? x.backup.verified : "—"} unit={x.backup.readable ? `of ${x.backup.volumes} volumes` : undefined} tone={!x.backup.readable || unknown ? "unk" : x.backup.none ? "warn" : "ok"} note={x.backup.readable ? `${x.backup.none} without a snapshot` : "snapshots can't be read"} />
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
      ) : unknown ? (
        <Section title={unknown}>
          <p className="text-sm text-muted-foreground">So nothing here means safe yet. <Link to="/aws/accounts?view=accounts" className="text-primary hover:underline">See what OpsX can read</Link></p>
        </Section>
      ) : (
        <Section title="Nothing needs attention" className="border-status-ok/40">
          <p className="text-sm text-muted-foreground"><Explain>{visible ? `${visible.value} of ${visible.of} checks are visible; parts OpsX can't read stay unknown, not safe.` : "Parts OpsX can't read stay unknown, not safe."}</Explain></p>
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
        <Section title="Recoverability" action={<MoreLink to="/aws/explore?view=storage">Volumes and snapshots</MoreLink>}>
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
  { key: "inventory", label: "List" },
  { key: "map", label: "Map" },
  { key: "compute", label: "Compute" },
  { key: "storage", label: "Storage" },
  { key: "alarms", label: "Alarms" },
] as const;
const num = (v: unknown) => (typeof v === "number" ? v : null);
const str = (v: unknown) => (typeof v === "string" ? v : null);
const bytes = (v: number | null) => (v === null ? "—" : v >= 1e9 ? `${(v / 1e9).toFixed(1)} GB` : v >= 1e6 ? `${(v / 1e6).toFixed(1)} MB` : v >= 1e3 ? `${(v / 1e3).toFixed(0)} kB` : `${Math.round(v)} B`);
const meterTone = (v: number | null): Tone => (v === null ? "unk" : v >= 90 ? "bad" : v >= 75 ? "warn" : "info");

function Explore({ list, rows }: { list: Account[]; rows: Resource[] }) {
  const { pathname } = useLocation();
  const [params] = useSearchParams();
  const asked = params.get("view");
  // Old "changes" links: AWS activity now lives in the Activity log (routine agent calls hidden).
  if (asked === "changes") return <Navigate to="/activity?platform=aws" replace />;
  const view = VIEWS.some((v) => v.key === asked) ? asked! : "inventory";
  const inst = rows.filter((r) => r.type === "ec2_instance");
  const vols = rows.filter((r) => r.type === "ebs_volume");
  const count: Record<string, number | undefined> = {
    compute: inst.filter((r) => !r.gone_at).length,
    storage: vols.filter((r) => !r.gone_at).length,
  };
  const failing = inst.filter((r) => !r.gone_at && instanceView(r).tone === "bad").length;
  const alive = rows.filter((r) => !r.gone_at);
  return (
    <AwsFrame
      title={failing ? `${failing} instance${failing === 1 ? "" : "s"} failing status checks` : "Resources"}
      tone={failing ? "bad" : undefined}
      sub="Everything OpsX discovered: list, map, health by type and alarms. Open a resource for its investigation page."
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <Switch label="Resource views" options={VIEWS.map((v) => ({ label: v.label, to: `${pathname}${v.key === "inventory" ? "" : `?view=${v.key}`}`, active: v.key === view, count: count[v.key] }))} />
          <Button asChild variant="outline" size="sm"><Link to="/activity?platform=aws">AWS activity</Link></Button>
        </div>
      }
    >
      {view === "inventory" ? (
        <Inventory accounts={list} initialCategory={params.get("category") ?? undefined} />
      ) : view === "map" ? (
        // The same diagram as Fleet map › AWS network, in place: a resource has one home and you don't leave AWS.
        <Panel title="How it is connected" note={`${alive.length} resources · select a node for its details; "Open" goes to its investigation page.`}>
          <div className="legacy">
            <AwsTopologyView accounts={list} />
          </div>
        </Panel>
      ) : view === "compute" ? (
        <Compute rows={inst} />
      ) : view === "storage" ? (
        <Storage rows={vols} instances={inst} />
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
      <p className="text-sm text-muted-foreground"><Explain>{"Each instance as AWS reports it, with CPU from CloudWatch. Open one for its Resource 360\u00b0 (network, storage, role, alarms, metrics, cost, activity, dependencies)."}</Explain></p>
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
