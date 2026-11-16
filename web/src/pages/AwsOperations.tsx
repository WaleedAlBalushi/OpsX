import { useState, type FormEvent } from "react";
import { Link, Navigate, useNavigate, useParams } from "react-router-dom";
import { api } from "../api";
import { useAuth } from "../auth";
import { Topbar } from "../kit";
import { usePortfolio } from "../portfolio";
import { ErrorNote, Loading, useLoad } from "../ui";
import { Heading, Panel, sinceAgo } from "../console/ui";
import {
  DataTable,
  Disclosure,
  EmptyState,
  useView,
  ViewTabs,
} from "../console/ds";
import {
  CoveragePanel,
  ReadGaps,
  ResourceExplorerView,
  type Gap,
} from "./AwsDiscovery";
import { AwsOverview } from "./AwsOverview";
import { AwsRegionsView } from "./AwsRegions";
import { OrgSuggestions, TagRulesCard } from "./AwsAccountsExtra";
import { ControlCenterSetup, OperationsView } from "./AwsControl";
import { BackupRecoveryWorkspace, TemplatesWorkspace } from "./AwsRecovery";
import { AwsTopologyView } from "./AwsTopology";
import { ActivityWorkspace } from "./AwsInvestigate";
import { AwsCostView } from "./AwsCost";
import { AwsSecurityView } from "./AwsSecurity";
import { TimeChart } from "../console/TimeChart";
import { Card, Go, Meter, Tag, type DeckTone } from "../console/deck";

// AWS Operations, Stage 4a: what exists in the authorized AWS accounts and what AWS itself reports about it.
// Read-only: OpsX never changes anything in AWS. Every number here was read from AWS by OpsX; nothing is sampled.
// Owner APIs: /api/aws/accounts, /api/aws/resources, /api/aws/metrics. Design: docs/AWS_ACCOUNT_INTELLIGENCE_PLAN.md.

// Nine workspaces (plan §14 + Cloud Operations). Old tab URLs redirect to where their content now lives.
export const AWS_TABS = [
  { label: "Overview", to: "/aws" },
  {
    label: "Resources & Infrastructure",
    short: "Resources",
    to: "/aws/resources",
  },
  { label: "Architecture & Topology", short: "Topology", to: "/aws/topology" },
  { label: "Security & IAM", short: "Security", to: "/aws/security" },
  { label: "Cost & Optimization", short: "Cost", to: "/aws/cost" },
  {
    label: "Activity & Investigations",
    short: "Activity",
    to: "/aws/activity",
  },
  {
    label: "Backup & Recovery",
    short: "Backup",
    to: "/aws/recovery",
  },
  {
    label: "Templates & Migration",
    short: "Templates",
    to: "/aws/templates",
  },
  {
    label: "Global Accounts & Regions",
    short: "Accounts & Regions",
    to: "/aws/accounts",
  },
];
const MOVED: Record<string, string> = {
  network: "/aws/resources?category=network",
  compute: "/aws/resources?view=compute",
  storage: "/aws/resources?view=storage",
  monitoring: "/aws/resources?view=alarms",
  changes: "/aws/activity",
};

interface Step {
  name: string;
  state: "ok" | "warn" | "fail" | "skip";
  detail: string;
  fix?: string;
}
interface Account {
  id: string;
  name: string;
  auth_mode: "default_chain" | "assume_role";
  regions: string[];
  expected_account_id: string | null;
  account_id: string | null;
  identity: string | null;
  doctor: Step[] | null;
  doctor_at: string | null;
  last_read: Record<string, { at: string; ok: boolean; error: string | null }>;
  status: string | null;
  customers: Array<{ id: string; name: string }>;
  instances: number;
  volumes: number;
  resources: number;
  region_mode: "all" | "list";
  enabled_regions: string[] | null;
  coverage: Record<string, number> | null;
  last_success: string | null;
}
interface Status {
  instanceStatus: string | null;
  systemStatus: string | null;
  ebsStatus: string | null;
  failing: string[];
  events: Array<{
    code: string | null;
    description: string | null;
    notBefore: string | null;
  }>;
}
interface Resource {
  id: string;
  account_id: string;
  account: string;
  aws_account: string | null;
  region: string;
  type: "ec2_instance" | "ebs_volume";
  resource_id: string;
  name: string | null;
  state: string | null;
  tags: Record<string, string>;
  config: Record<string, unknown>;
  status: Status | null;
  status_at: string | null;
  first_seen: string;
  observed_at: string;
  gone_at: string | null;
  fresh: boolean;
  latest: Record<string, { value: number; at: string }> | null;
}

const LATER: Record<
  string,
  { title: string; stage: string; question: string; needs: string[] }
> = {};

const num = (v: unknown) => (typeof v === "number" ? v : null);
const str = (v: unknown) => (typeof v === "string" ? v : null);
const bytes = (v: number | null) =>
  v === null
    ? "—"
    : v >= 1e9
      ? `${(v / 1e9).toFixed(1)} GB`
      : v >= 1e6
        ? `${(v / 1e6).toFixed(1)} MB`
        : v >= 1e3
          ? `${(v / 1e3).toFixed(0)} kB`
          : `${Math.round(v)} B`;

// The instance in OpsX's words: AWS's own state and status checks only. Never a statement about Splunk.
function instanceView(r: Resource): {
  tone: DeckTone;
  word: string;
  line: string;
} {
  if (r.gone_at)
    return {
      tone: "info",
      word: "Gone",
      line: `No longer listed by AWS since ${sinceAgo(r.gone_at)}.`,
    };
  if (!r.fresh)
    return {
      tone: "unk",
      word: "Evidence old",
      line: `Last read from AWS ${sinceAgo(r.observed_at)}. Its current state is unknown.`,
    };
  const s = r.status;
  if (r.state === "running") {
    if (!s)
      return {
        tone: "unk",
        word: "Running, checks unread",
        line: "Running. The status checks weren't read.",
      };
    if (
      s.instanceStatus === "impaired" ||
      s.systemStatus === "impaired" ||
      s.ebsStatus === "impaired"
    )
      return {
        tone: "bad",
        word: "Status check failing",
        line: `AWS reports a failing status check: ${s.failing.join(", ") || "impaired"}.`,
      };
    if (
      s.instanceStatus === "initializing" ||
      s.systemStatus === "initializing"
    )
      return {
        tone: "info",
        word: "Starting",
        line: "Running, status checks still initializing.",
      };
    if (s.instanceStatus === "ok" && s.systemStatus === "ok")
      return {
        tone: "ok",
        word: "Running, checks passed",
        line: "AWS reports the instance and its host system passing their status checks.",
      };
    return {
      tone: "unk",
      word: "Running, checks unclear",
      line: `Status: instance ${s.instanceStatus ?? "?"}, system ${s.systemStatus ?? "?"}.`,
    };
  }
  if (r.state === "stopped")
    return {
      tone: "info",
      word: "Stopped",
      line: "Stopped in AWS. OpsX doesn't judge whether that is expected yet (Stage 5).",
    };
  return {
    tone: "info",
    word: r.state ?? "Unknown",
    line: `AWS state: ${r.state ?? "unknown"}.`,
  };
}

function useAws() {
  const accounts = useLoad(() => api.get<Account[]>("/aws/accounts"));
  const resources = useLoad(() => api.get<Resource[]>("/aws/resources"));
  return {
    accounts,
    resources,
    reload: () => {
      accounts.reload();
      resources.reload();
    },
  };
}

export function AwsPage() {
  const { tab } = useParams();
  if (tab && MOVED[tab]) return <Navigate to={MOVED[tab]} replace />;
  return <AwsWorkspace tab={tab} />;
}

function AwsWorkspace({ tab }: { tab: string | undefined }) {
  const later = tab ? LATER[tab] : undefined;
  const { accounts, resources, reload } = useAws();
  const label =
    AWS_TABS.find((t) => t.to === (tab ? `/aws/${tab}` : "/aws"))?.label ??
    "Overview";
  const list = accounts.data ?? [];
  return (
    <>
      <Topbar crumbs={["AWS Operations", label]} tabs={AWS_TABS} />
      <ErrorNote error={accounts.error ?? resources.error} />
      {(!accounts.data || !resources.data) && !accounts.error && <Loading />}
      {accounts.data && resources.data && (
        <>
          {later ? (
            <>
              <Heading title={later.title} sub={later.question} />
              <Panel
                title={`Being built: stage ${later.stage}`}
                sub="Approved (docs/AWS_ACCOUNT_INTELLIGENCE_PLAN.md). Read-only. Nothing is shown until it is read from AWS."
              >
                <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>
                  {later.needs.map((n) => (
                    <li key={n}>{n}</li>
                  ))}
                </ul>
              </Panel>
            </>
          ) : tab === "accounts" ? (
            <GlobalWorkspace list={list} reload={reload} />
          ) : list.length === 0 ? (
            <>
              <Heading
                title={label === "Overview" ? "AWS Operations" : label}
                sub="What exists in the authorized AWS accounts and what AWS reports about it. Read-only."
              />
              <EmptyState
                title="No AWS account connected"
                action={
                  <Go to="/aws/accounts?view=accounts">
                    Connect an AWS account
                  </Go>
                }
              >
                OpsX shows no AWS numbers until it has read them from an
                authorized account. Splunk monitoring doesn't depend on this,
                and no customer is shown unhealthy because AWS isn't connected.
              </EmptyState>
            </>
          ) : tab === "topology" ? (
            <>
              <Heading
                title="Architecture & Topology"
                sub="Generated from the resources and relationships OpsX read from AWS. Click anything for its configuration and evidence."
              />
              <AwsTopologyView accounts={list} />
            </>
          ) : tab === "cost" ? (
            <>
              <Heading
                title="Cost & Optimization"
                sub="What the account costs, where the money goes, whether a budget is close, and where money may be wasted. AWS's own billing numbers, with their freshness."
              />
              <AwsCostView />
            </>
          ) : tab === "security" ? (
            <>
              <Heading
                title="Security & IAM"
                sub="Identities and policies, configured exposure, findings from AWS security services, logging and encryption. Each item names its AWS evidence."
              />
              <AwsSecurityView accounts={list} />
            </>
          ) : tab === "activity" ? (
            <>
              <Heading
                title="Activity & Investigations"
                sub="What changed in AWS, when, and who called which API: configuration differences between reads, and CloudTrail write events. Open a resource for its own timeline."
              />
              <ActivityWorkspace accounts={list} />
            </>
          ) : tab === "recovery" ? (
            <>
              <Heading
                title="Backup & Recovery"
                sub="Which resources are backed up, which backups were proven by a restore test, and the recovery plans for losing a Region. Backed up and recoverable are separate answers."
              />
              <BackupRecoveryWorkspace accounts={list} />
            </>
          ) : tab === "templates" ? (
            <>
              <Heading
                title="Templates & Migration"
                sub="Save an environment as a template, recreate it in another account or Region, and see what could move to another provider."
              />
              <TemplatesWorkspace accounts={list} />
            </>
          ) : tab === "resources" ? (
            <ResourcesWorkspace list={list} rows={resources.data} />
          ) : (
            <AwsOverview list={list} />
          )}
        </>
      )}
    </>
  );
}

// Resources & Infrastructure: every discovered resource (with Networking as a category), and the health views of
// compute, storage and CloudWatch alarms. Each resource opens its Resource 360° page; nothing is shown twice.
function ResourcesWorkspace({
  list,
  rows,
}: {
  list: Account[];
  rows: Resource[];
}) {
  const [view, setView] = useView([
    "inventory",
    "compute",
    "storage",
    "alarms",
    "operations",
  ] as const);
  const params = new URLSearchParams(window.location.search);
  const inst = rows.filter((r) => r.type === "ec2_instance");
  const vols = rows.filter((r) => r.type === "ebs_volume");
  return (
    <>
      <Heading
        title="Resources & Infrastructure"
        sub="Everything OpsX discovered in AWS, and how compute and storage are doing as AWS reports it. Open any resource for its full Resource 360° view."
      />
      <ViewTabs
        label="Resources view"
        value={view}
        onChange={setView}
        options={[
          { key: "inventory", label: "All resources" },
          {
            key: "compute",
            label: "Compute health",
            note: inst.filter((r) => !r.gone_at).length,
          },
          {
            key: "storage",
            label: "Storage",
            note: vols.filter((r) => !r.gone_at).length,
          },
          { key: "alarms", label: "CloudWatch alarms" },
          { key: "operations", label: "Operations" },
        ]}
      />
      {view === "inventory" ? (
        <ResourceExplorerView
          accounts={list}
          initialCategory={params.get("category") ?? undefined}
        />
      ) : view === "compute" ? (
        <ComputeView rows={inst} volumes={vols} />
      ) : view === "operations" ? (
        <OperationsView />
      ) : view === "storage" ? (
        <StorageView rows={vols} instances={inst} />
      ) : (
        <AlarmsView accounts={list} />
      )}
    </>
  );
}

// CloudWatch alarms as AWS evaluates them, worst first. Unread Regions are named above the list.
function AlarmsView({ accounts }: { accounts: Account[] }) {
  const nav = useNavigate();
  const d = useLoad(
    () =>
      api.get<{
        rows: Array<{
          id: string;
          name: string | null;
          resource_id: string;
          state: string | null;
          region: string;
          account: string;
        }>;
        gaps: Gap[];
      }>("/aws/inventory?type=cloudwatch_alarm"),
    [],
  );
  if (!accounts.length) return null;
  const order: Record<string, number> = {
    ALARM: 0,
    INSUFFICIENT_DATA: 1,
    OK: 2,
  };
  return (
    <>
      <ErrorNote error={d.error} />
      {d.data && (
        <ReadGaps
          gaps={d.data.gaps.filter((g) => g.collector === "cloudwatch.alarms")}
          what="The alarm list"
        />
      )}
      {!d.data && !d.error ? (
        <Loading />
      ) : (
        <DataTable
          rows={[...(d.data?.rows ?? [])].sort(
            (a, b) => (order[a.state ?? ""] ?? 3) - (order[b.state ?? ""] ?? 3),
          )}
          rowKey={(r) => r.id}
          onRow={(r) => nav(`/aws/resource/${r.id}`)}
          rowLabel={(r) => r.resource_id}
          empty={
            <EmptyState title="No CloudWatch alarm read">
              Either no alarm is defined, or alarms couldn't be read (named
              above). OpsX never creates alarms.
            </EmptyState>
          }
          columns={[
            {
              key: "s",
              head: "State",
              cell: (r) => (
                <Tag
                  tone={
                    r.state === "ALARM"
                      ? "bad"
                      : r.state === "OK"
                        ? "ok"
                        : "unk"
                  }
                >
                  {r.state ?? "?"}
                </Tag>
              ),
            },
            {
              key: "n",
              head: "Alarm",
              cell: (r) => r.name ?? r.resource_id,
              sort: (r) => r.resource_id,
            },
            { key: "r", head: "Region", cell: (r) => r.region },
            { key: "a", head: "Account", cell: (r) => r.account },
          ]}
        />
      )}
    </>
  );
}

export function InstanceCharts({
  r,
}: {
  r: Pick<Resource, "id" | "account_id" | "region" | "resource_id">;
}) {
  const [hours, setHours] = useState(24);
  const { data, error } = useLoad(
    () =>
      api.get<{
        rows: Array<{ metric: string; at: string; value: number }>;
        source: string;
      }>(
        `/aws/metrics/${r.account_id}/${r.region}/${r.resource_id}?hours=${hours}`,
      ),
    [r.id, hours],
  );
  const series = (m: string) =>
    (data?.rows ?? [])
      .filter((x) => x.metric === m)
      .map((x) => ({ t: new Date(x.at).getTime(), v: x.value }));
  return (
    <>
      <span
        className="dk-toggle"
        role="group"
        aria-label="Window"
        style={{ alignSelf: "flex-end" }}
      >
        {[6, 24, 168].map((h) => (
          <button
            key={h}
            type="button"
            aria-pressed={hours === h}
            onClick={() => setHours(h)}
          >
            {h === 168 ? "7 d" : `${h} h`}
          </button>
        ))}
      </span>
      <ErrorNote error={error} />
      {data && series("cpu").length === 0 ? (
        <p className="dk-note">
          No CloudWatch points stored for this window yet. OpsX reads them every
          5 minutes; an empty chart is never drawn as zero.
        </p>
      ) : data ? (
        <>
          <TimeChart
            label="CPU utilization"
            unit="%"
            height={170}
            series={[
              {
                name: "CPU, average per 5 min",
                tone: "info",
                points: series("cpu"),
              },
            ]}
            limits={[{ value: 90, label: "90%", tone: "warn" }]}
          />
          <TimeChart
            label="Network"
            unit="bytes"
            height={150}
            series={[
              { name: "In, per 5 min", tone: "info", points: series("net_in") },
              {
                name: "Out, per 5 min",
                tone: "primary",
                dashed: true,
                points: series("net_out"),
              },
            ]}
          />
          <span className="dk-note">
            {data.source}. Gaps are periods without a point.
          </span>
        </>
      ) : (
        <Loading />
      )}
    </>
  );
}

function ComputeView({
  rows,
  volumes,
}: {
  rows: Resource[];
  volumes: Resource[];
}) {
  const shown = rows.filter((r) => !r.gone_at);
  return (
    <>
      <p className="dk-note">
        Each instance as AWS reports it, with CPU from CloudWatch. Open one for
        its Resource 360° view (network, storage, role, alarms, metrics, cost,
        activity and dependencies).
      </p>
      <div
        className="dk-srcs"
        style={{ gridTemplateColumns: "repeat(auto-fill, minmax(320px, 1fr))" }}
      >
        {shown.map((r) => {
          const v = instanceView(r);
          const cpu = r.latest?.cpu?.value ?? null;
          const vols =
            (r.config.volumes as Array<{ volumeId: string }> | undefined) ?? [];
          return (
            <article
              key={r.id}
              className={`dk-src${v.tone === "bad" ? " t-bad" : ""}`}
            >
              <span className="dk-cust-top">
                <span className="dk-src-id">
                  <strong
                    style={{
                      fontFamily: "var(--font)",
                      fontSize: 15,
                      fontWeight: 600,
                    }}
                  >
                    {r.name ?? "(no Name tag)"}
                  </strong>
                  <span className="dk-note mono">
                    {r.resource_id} · {r.region}
                  </span>
                </span>
                <Tag tone={v.tone}>{v.word}</Tag>
              </span>
              <span className="dk-cust-line">{v.line}</span>
              <span className="dk-facts">
                <span>
                  <b>{str(r.config.instanceType) ?? "—"}</b>Type
                </span>
                <span>
                  <b>{str(r.config.zone) ?? "—"}</b>Zone
                </span>
                <span>
                  <b>{vols.length}</b>Volumes
                </span>
              </span>
              <span className="dk-meter-row">
                <span>CPU</span>
                <Meter
                  percent={cpu}
                  tone={
                    cpu === null
                      ? "unk"
                      : cpu >= 90
                        ? "bad"
                        : cpu >= 75
                          ? "warn"
                          : "info"
                  }
                  label="CPU"
                />
                <span className="mono">
                  {cpu === null ? "—" : `${cpu.toFixed(0)}%`}
                </span>
              </span>
              <span className="dk-cust-row">
                <span>Network in / out, last 5 min</span>
                <span className="mono">
                  {bytes(r.latest?.net_in?.value ?? null)} /{" "}
                  {bytes(r.latest?.net_out?.value ?? null)}
                </span>
              </span>
              <span className="dk-cust-foot">
                <span className="dk-note">
                  Read {sinceAgo(r.observed_at)}
                  {r.status_at ? ` · checks ${sinceAgo(r.status_at)}` : ""}
                </span>
                <Link className="btn btn-sm dk-go" to={`/aws/resource/${r.id}`}>
                  Resource 360° <span aria-hidden="true">→</span>
                </Link>
              </span>
            </article>
          );
        })}
      </div>
      {shown.length === 0 && (
        <p className="dk-note">
          No instance stored. Check Accounts & Regions: if the inventory read
          failed or has not run, this says nothing about AWS.
        </p>
      )}
    </>
  );
}

function StorageView({
  rows,
  instances,
}: {
  rows: Resource[];
  instances: Resource[];
}) {
  const live = rows.filter((r) => !r.gone_at);
  const name = (id: string) =>
    instances.find((i) => i.resource_id === id)?.name ?? id;
  const instanceRow = (id: string) =>
    instances.find((i) => i.resource_id === id)?.id ?? null;
  const total = live.reduce((a, r) => a + (num(r.config.sizeGiB) ?? 0), 0);
  return (
    <>
      <p className="dk-note">
        Volumes, size, type and what they're attached to, as AWS reports them.
        Space used inside the filesystem needs the CloudWatch Agent.
      </p>
      <div className="dk-page">
        <div className="dk-kpis">
          <span>
            <span className="dk-label">Volumes</span>
            <span className="dk-value">{live.length}</span>
            <span className="dk-note">{total} GiB provisioned</span>
          </span>
          <span>
            <span className="dk-label">Attached</span>
            <span className="dk-value">
              {live.filter((r) => r.state === "in-use").length}
            </span>
            <span className="dk-note">in use</span>
          </span>
          <span>
            <span className="dk-label">Not attached</span>
            <span className="dk-value">
              {live.filter((r) => r.state === "available").length}
            </span>
            <span className="dk-note">available, paid for, unused</span>
          </span>
          <span>
            <span className="dk-label">Not encrypted</span>
            <span className="dk-value">
              {live.filter((r) => r.config.encrypted === false).length}
            </span>
            <span className="dk-note">a fact, not a verdict</span>
          </span>
        </div>
        <Card title="Volumes">
          <DataTable
            rows={live}
            rowKey={(r) => r.id}
            rowLabel={(r) => r.resource_id}
            search={(r) =>
              `${r.resource_id} ${r.name ?? ""} ${(r.config.attachments as Array<{ instanceId: string }> | undefined)?.map((a) => name(a.instanceId)).join(" ") ?? ""}`
            }
            searchLabel="Search volume or instance"
            columns={[
              {
                key: "id",
                head: "Volume",
                sort: (r) => r.resource_id,
                cell: (r) => (
                  <>
                    <span className="mono">{r.resource_id}</span>
                    {r.name ? <div className="dk-note">{r.name}</div> : null}
                  </>
                ),
              },
              {
                key: "state",
                head: "State",
                sort: (r) => r.state ?? "",
                cell: (r) => (
                  <Tag
                    tone={
                      r.state === "in-use"
                        ? "ok"
                        : r.state === "available"
                          ? "info"
                          : r.state === "error"
                            ? "bad"
                            : "unk"
                    }
                  >
                    {r.state === "in-use"
                      ? "Attached"
                      : r.state === "available"
                        ? "Not attached"
                        : (r.state ?? "Unknown")}
                  </Tag>
                ),
              },
              {
                key: "size",
                head: "Size",
                align: "right",
                sort: (r) => num(r.config.sizeGiB) ?? -1,
                cell: (r) => `${num(r.config.sizeGiB) ?? "—"} GiB`,
              },
              {
                key: "type",
                head: "Type",
                sort: (r) => str(r.config.volumeType) ?? "",
                cell: (r) =>
                  `${str(r.config.volumeType) ?? "—"}${num(r.config.iops) ? ` · ${num(r.config.iops)} IOPS` : ""}${num(r.config.throughput) ? ` · ${num(r.config.throughput)} MiB/s` : ""}`,
              },
              {
                key: "att",
                head: "Attached to",
                cell: (r) =>
                  (
                    (r.config.attachments as Array<{
                      instanceId: string;
                      device: string | null;
                    }>) ?? []
                  ).map((a) => (
                    <Link
                      key={a.instanceId}
                      to={
                        instanceRow(a.instanceId)
                          ? `/aws/resource/${instanceRow(a.instanceId)}`
                          : "/aws/resources?view=compute"
                      }
                    >
                      {name(a.instanceId)} {a.device ?? ""}
                    </Link>
                  )),
              },
              {
                key: "enc",
                head: "Encrypted",
                sort: (r) => String(r.config.encrypted),
                cell: (r) =>
                  r.config.encrypted === true
                    ? "Yes"
                    : r.config.encrypted === false
                      ? "No"
                      : "—",
              },
              {
                key: "zone",
                head: "Zone",
                sort: (r) => str(r.config.zone) ?? "",
                cell: (r) => str(r.config.zone) ?? "—",
              },
              {
                key: "read",
                head: "Read",
                sort: (r) => r.observed_at,
                cell: (r) => sinceAgo(r.observed_at),
              },
            ]}
          />
        </Card>
      </div>
    </>
  );
}

// Global Accounts & Regions: where the accounts are (map of Regions) and how OpsX reads them (accounts, Doctor,
// coverage, permissions, scope).
function GlobalWorkspace({
  list,
  reload,
}: {
  list: Account[];
  reload: () => void;
}) {
  const [view, setView] = useView(["regions", "accounts"] as const);
  return (
    <>
      <Heading
        title="Global Accounts & Regions"
        sub="Where your AWS accounts run and how OpsX reads them. For every Region: enabled in the account, monitored by OpsX, and affected by an AWS service event, shown separately. Read-only."
      />
      <ViewTabs
        label="Global view"
        value={list.length ? view : "accounts"}
        onChange={setView}
        options={[
          { key: "regions", label: "Regions map" },
          { key: "accounts", label: "Accounts & access", note: list.length },
        ]}
      />
      {view === "regions" && list.length ? (
        <AwsRegionsView />
      ) : (
        <>
          <AccountsView list={list} reload={reload} />
          {list.length > 0 && (
            <div className="dk-page" style={{ marginTop: 16 }}>
              <TagRulesCard accounts={list} />
              <ControlCenterSetup accounts={list} />
              <OrgSuggestions registered={list.map((a) => a.account_id)} />
            </div>
          )}
        </>
      )}
    </>
  );
}

function AccountsView({
  list,
  reload,
}: {
  list: Account[];
  reload: () => void;
}) {
  const role = useAuth().me?.user.role;
  const admin = role === "admin";
  const canTest = admin || role === "soc_lead" || role === "engineer";
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const [read, setRead] = useState<Record<string, unknown> | null>(null);
  const act = async (id: string, what: "doctor" | "refresh" | "remove") => {
    if (
      what === "remove" &&
      !window.confirm(
        "Remove this AWS account from OpsX? Its stored inventory and metrics go too. Nothing changes in AWS.",
      )
    )
      return;
    setBusy(id + what);
    setErr(null);
    try {
      if (what === "remove") await api.del(`/aws/accounts/${id}`);
      else if (what === "refresh")
        setRead(await api.post(`/aws/accounts/${id}/refresh`));
      else await api.post(`/aws/accounts/${id}/doctor`);
      reload();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(null);
    }
  };
  return (
    <>
      <ErrorNote error={err} />
      <div className="dk-page">
        {list.map((a) => (
          <Card
            key={a.id}
            title={a.name}
            tag={
              <Tag
                tone={
                  a.status === "ok"
                    ? "ok"
                    : a.status === "partial"
                      ? "warn"
                      : a.status === "failed"
                        ? "bad"
                        : "unk"
                }
              >
                {a.status === "ok"
                  ? "Doctor passed"
                  : a.status === "partial"
                    ? "Some permissions missing"
                    : a.status === "failed"
                      ? "Doctor failed"
                      : "Doctor not run"}
              </Tag>
            }
          >
            <div className="dk-tiles">
              <span className="dk-tile">
                Account<b className="mono">{a.account_id ?? "not confirmed"}</b>
                <span>
                  {a.expected_account_id
                    ? `registered ${a.expected_account_id}`
                    : "no account ID registered"}
                </span>
              </span>
              <span className="dk-tile">
                Signs in with
                <b>
                  {a.auth_mode === "assume_role"
                    ? "Assumed role"
                    : "Instance role / default chain"}
                </b>
                <span>{a.identity ?? "identity not checked"}</span>
              </span>
              <span className="dk-tile">
                Regions
                <b>
                  {a.region_mode === "all"
                    ? a.enabled_regions
                      ? `All enabled (${a.enabled_regions.length})`
                      : "All enabled"
                    : a.regions.join(", ")}
                </b>
                <span>home {a.regions[0]}</span>
              </span>
              <span className="dk-tile">
                Customers
                <b>
                  {a.customers.length
                    ? a.customers.map((c) => c.name).join(", ")
                    : "none linked"}
                </b>
              </span>
              <span className="dk-tile">
                Discovered
                <b>{a.resources} resources</b>
                <span>
                  {a.instances} instances · {a.volumes} volumes
                </span>
              </span>
            </div>
            {a.doctor && (
              <ul className="dk-lines dk-story">
                {a.doctor
                  .filter((s) => !s.name.startsWith("Coverage · "))
                  .map((s) => (
                    <li key={s.name}>
                      <Tag
                        tone={
                          s.state === "ok"
                            ? "ok"
                            : s.state === "warn"
                              ? "warn"
                              : s.state === "fail"
                                ? "bad"
                                : "unk"
                        }
                      >
                        {s.state === "ok"
                          ? "OK"
                          : s.state === "warn"
                            ? "Missing"
                            : s.state === "fail"
                              ? "Failed"
                              : "Skipped"}
                      </Tag>
                      <span>
                        <strong>{s.name}</strong> {s.detail}
                        {s.fix ? (
                          <span
                            className="dk-note"
                            style={{ display: "block" }}
                          >
                            Fix: {s.fix}
                          </span>
                        ) : null}
                      </span>
                    </li>
                  ))}
              </ul>
            )}
            {a.doctor?.some((s) => s.name.startsWith("Coverage · ")) && (
              <Disclosure
                title="Doctor: permission per service"
                note={`${a.doctor.filter((s) => s.name.startsWith("Coverage · ") && s.state === "ok").length} of ${a.doctor.filter((s) => s.name.startsWith("Coverage · ")).length} allowed`}
              >
                <ul className="dk-lines">
                  {a.doctor
                    .filter((s) => s.name.startsWith("Coverage · "))
                    .map((s) => (
                      <li key={s.name}>
                        <Tag tone={s.state === "ok" ? "ok" : "warn"}>
                          {s.state === "ok" ? "OK" : "Missing"}
                        </Tag>
                        <span>
                          <strong>{s.name.slice("Coverage · ".length)}</strong>{" "}
                          {s.detail}
                          {s.fix ? (
                            <span
                              className="dk-note"
                              style={{ display: "block" }}
                            >
                              Fix: {s.fix}
                            </span>
                          ) : null}
                        </span>
                      </li>
                    ))}
                </ul>
              </Disclosure>
            )}
            <CoveragePanel account={a} admin={admin} onChanged={reload} />
            <span className="dk-cust-foot">
              <span className="dk-note">
                {a.doctor_at
                  ? `Doctor ran ${sinceAgo(a.doctor_at)}`
                  : "Run the doctor before OpsX reads anything"}
              </span>
              <span style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                {canTest && (
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    disabled={!!busy}
                    onClick={() => act(a.id, "doctor")}
                  >
                    {busy === a.id + "doctor"
                      ? "Checking…"
                      : "Run Connection Doctor"}
                  </button>
                )}
                {canTest && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={
                      !!busy || !["ok", "partial"].includes(a.status ?? "")
                    }
                    onClick={() => act(a.id, "refresh")}
                  >
                    {busy === a.id + "refresh" ? "Reading…" : "Read now"}
                  </button>
                )}
                {admin && (
                  <button
                    type="button"
                    className="btn btn-sm btn-danger"
                    disabled={!!busy}
                    onClick={() => act(a.id, "remove")}
                  >
                    Remove
                  </button>
                )}
              </span>
            </span>
            {read && busy === null && (
              <p className="dk-note" style={{ margin: 0 }}>
                Queued: the aws-collector reads every service on its next cycle
                (within a minute), then the pages update.
              </p>
            )}
          </Card>
        ))}
        {admin ? (
          <NewAccount onDone={reload} />
        ) : (
          list.length === 0 && (
            <EmptyState title="No AWS account connected">
              An admin connects an account here.
            </EmptyState>
          )
        )}
      </div>
    </>
  );
}

function NewAccount({ onDone }: { onDone: () => void }) {
  const { rows } = usePortfolio();
  const [f, setF] = useState({
    name: "",
    mode: "default_chain" as "default_chain" | "assume_role",
    regions: "eu-north-1",
    regionMode: "all" as "all" | "list",
    expected: "",
    roleArn: "",
    externalId: "",
    customers: [] as string[],
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      await api.post("/aws/accounts", {
        name: f.name,
        authMode: f.mode,
        regions: f.regions.split(/[\s,]+/).filter(Boolean),
        regionMode: f.regionMode,
        expectedAccountId: f.expected || undefined,
        ...(f.mode === "assume_role"
          ? { roleArn: f.roleArn, externalId: f.externalId || undefined }
          : {}),
        customerIds: f.customers,
      });
      setF({ ...f, name: "", expected: "", roleArn: "", externalId: "" });
      onDone();
    } catch (x) {
      setErr(x);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card
      title="Connect an AWS account"
      tag={
        <span className="dk-note">read-only · temporary credentials only</span>
      }
    >
      <form className="dk-form" onSubmit={submit}>
        <label>
          Name
          <input
            required
            value={f.name}
            onChange={(e) => setF({ ...f, name: e.target.value })}
            placeholder="AWS lab (Stockholm)"
          />
        </label>
        <label>
          Account ID
          <input
            value={f.expected}
            onChange={(e) => setF({ ...f, expected: e.target.value.trim() })}
            placeholder="12 digits"
            inputMode="numeric"
          />
        </label>
        <label>
          Regions to read
          <select
            value={f.regionMode}
            onChange={(e) =>
              setF({ ...f, regionMode: e.target.value as "all" | "list" })
            }
          >
            <option value="all">All Regions enabled in the account</option>
            <option value="list">Only the Regions listed</option>
          </select>
        </label>
        <label>
          {f.regionMode === "all" ? "Home Region" : "Regions (first = home)"}
          <input
            required
            value={f.regions}
            onChange={(e) => setF({ ...f, regions: e.target.value })}
            placeholder="eu-north-1"
          />
        </label>
        <label>
          Signs in with
          <select
            value={f.mode}
            onChange={(e) =>
              setF({ ...f, mode: e.target.value as typeof f.mode })
            }
          >
            <option value="default_chain">
              Instance role (default credential chain)
            </option>
            <option value="assume_role">
              Assume a role in another account
            </option>
          </select>
        </label>
        {f.mode === "assume_role" && (
          <>
            <label>
              Role ARN
              <input
                required
                value={f.roleArn}
                onChange={(e) => setF({ ...f, roleArn: e.target.value.trim() })}
                placeholder="arn:aws:iam::123456789012:role/OpsXReadOnly"
              />
            </label>
            <label>
              External ID
              <input
                value={f.externalId}
                onChange={(e) => setF({ ...f, externalId: e.target.value })}
                type="password"
                autoComplete="off"
              />
            </label>
          </>
        )}
        {rows && rows.length > 0 && (
          <label>
            Customers
            <select
              multiple
              value={f.customers}
              onChange={(e) =>
                setF({
                  ...f,
                  customers: [...e.target.selectedOptions].map((o) => o.value),
                })
              }
              style={{ minHeight: 64 }}
            >
              {rows.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <button className="btn btn-primary btn-sm" disabled={busy}>
          {busy ? "Saving…" : "Connect"}
        </button>
      </form>
      <ErrorNote error={err} />
      <span className="dk-note">
        The role needs only Describe / Get / List permissions: after connecting,
        copy the exact policy from the account's coverage section. The role ARN
        and external ID are encrypted and never shown again. Nothing is read
        until the Connection Doctor passes. OpsX never enables a Region or an
        AWS service.
      </span>
    </Card>
  );
}

// Customer · AWS: which linked accounts exist. AWS never changes the customer's health in Stage 4a.
export function AwsCustomerNote({ customerId }: { customerId?: string }) {
  const d = useLoad(
    () =>
      api.get<{
        accounts: Array<{ id: string; name: string; shared: boolean }>;
        byTag: Array<{
          row: string;
          type: string;
          id: string;
          name: string | null;
          region: string;
          rule: string;
        }>;
        rules: Array<{ id: string; tag: string; account: string | null }>;
      }>(`/aws/customers/${customerId}/resources`),
    [customerId],
  );
  if (d.error) return <ErrorNote error={d.error} />;
  if (!d.data) return <Loading />;
  const x = d.data;
  if (!x.accounts.length && !x.byTag.length)
    return (
      <EmptyState
        title="AWS: nothing linked to this customer"
        action={
          <Go to="/aws/accounts?view=accounts">AWS accounts and tag rules</Go>
        }
      >
        No AWS account is assigned to this customer and no tag rule gives it
        resources. That doesn't make the customer unhealthy: OpsX simply has no
        AWS evidence for it.
      </EmptyState>
    );
  return (
    <div className="dk-page">
      {x.accounts.length > 0 && (
        <Card title="AWS accounts assigned to this customer">
          <ul className="dk-lines">
            {x.accounts.map((a) => (
              <li key={a.id}>
                <Tag tone="info">{a.shared ? "Shared" : "Customer's"}</Tag>
                <span>{a.name}</span>
                <span className="dk-note">
                  {a.shared
                    ? "assigned to several customers: resources follow tag rules"
                    : "every resource without another tag rule"}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <Card
        title="AWS resources by tag rule"
        tag={
          <span className="dk-note">
            {x.rules.map((r) => r.tag).join(" · ") || "no rule"}
          </span>
        }
        wide
      >
        {x.byTag.length === 0 ? (
          <p className="dk-note">
            No discovered resource matches this customer's tag rules.
          </p>
        ) : (
          <DataTable
            rows={x.byTag}
            rowKey={(r) => r.row}
            pageSize={25}
            columns={[
              {
                key: "n",
                head: "Resource",
                cell: (r) => (
                  <Link to={`/aws/resource/${r.row}`}>{r.name ?? r.id}</Link>
                ),
                sort: (r) => r.name ?? r.id,
              },
              {
                key: "t",
                head: "Type",
                cell: (r) => r.type.replace(/_/g, " "),
                sort: (r) => r.type,
              },
              { key: "g", head: "Region", cell: (r) => r.region },
              {
                key: "u",
                head: "Rule",
                cell: (r) => <span className="mono">{r.rule}</span>,
              },
            ]}
          />
        )}
      </Card>
    </div>
  );
}
