import { useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import { api } from "../api";
import { useAuth } from "../auth";
import { Topbar } from "../kit";
import { usePortfolio } from "../portfolio";
import { ErrorNote, Loading, useLoad } from "../ui";
import { Heading, Panel, sinceAgo } from "../console/ui";
import { DataTable, Disclosure, EmptyState, useView, ViewTabs } from "../console/ds";
import { CoveragePanel, ResourceExplorerView } from "./AwsDiscovery";
import { AwsTopologyView } from "./AwsTopology";
import { AwsChangesView } from "./AwsChanges";
import { AwsCostView } from "./AwsCost";
import { AwsSecurityView } from "./AwsSecurity";
import { TimeChart } from "../console/TimeChart";
import {
  Card,
  Go,
  Legend,
  Meter,
  Segments,
  Tag,
  type DeckTone,
} from "../console/deck";

// AWS Operations, Stage 4a: what exists in the authorized AWS accounts and what AWS itself reports about it.
// Read-only: OpsX never changes anything in AWS. Every number here was read from AWS by OpsX; nothing is sampled.
// Owner APIs: /api/aws/accounts, /api/aws/resources, /api/aws/metrics. Design: docs/AWS_OPERATIONS_DESIGN.md.

export const AWS_TABS = [
  { label: "Overview", to: "/aws" },
  { label: "Resource Explorer", to: "/aws/resources" },
  { label: "Architecture & Topology", to: "/aws/topology" },
  { label: "Cost & Budgets", to: "/aws/cost" },
  { label: "Security & IAM", to: "/aws/security" },
  { label: "Networking", to: "/aws/network" },
  { label: "Infrastructure", to: "/aws/compute" },
  { label: "Monitoring", to: "/aws/monitoring" },
  { label: "Changes & History", to: "/aws/changes" },
  { label: "Accounts & Regions", to: "/aws/accounts" },
];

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
> = {
};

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
            <AccountsView list={list} reload={reload} />
          ) : list.length === 0 ? (
            <>
              <Heading
                title={label === "Overview" ? "AWS Operations" : label}
                sub="What exists in the authorized AWS accounts and what AWS reports about it. Read-only."
              />
              <EmptyState
                title="No AWS account connected"
                action={<Go to="/aws/accounts">Connect an AWS account</Go>}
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
                title="Cost & Budgets"
                sub="What the account costs, whether a budget is close, and where money may be wasted. AWS's own billing numbers, with their freshness."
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
          ) : tab === "changes" ? (
            <>
              <Heading
                title="Changes & History"
                sub="What changed in AWS, when, and who called which API. Configuration differences between reads, and CloudTrail write events."
              />
              <AwsChangesView accounts={list} />
            </>
          ) : tab === "resources" ? (
            <>
              <Heading
                title="Resource Explorer"
                sub="Every AWS resource OpsX discovered, with its configuration, relationships and the evidence each came from."
              />
              <ResourceExplorerView accounts={list} />
            </>
          ) : tab === "network" ? (
            <>
              <Heading
                title="Networking"
                sub="VPCs, subnets, route tables, gateways, security groups, network ACLs, endpoints, peering and VPN, as configured in AWS. Configured paths are not proof that traffic flows."
              />
              <ResourceExplorerView accounts={list} initialCategory="network" />
            </>
          ) : tab === "compute" ? (
            <InfrastructureView
              list={list}
              rows={resources.data.filter((r) => r.type === "ec2_instance")}
              volumes={resources.data.filter((r) => r.type === "ebs_volume")}
            />
          ) : tab === "storage" ? (
            <StorageView
              rows={resources.data.filter((r) => r.type === "ebs_volume")}
              instances={resources.data.filter(
                (r) => r.type === "ec2_instance",
              )}
            />
          ) : tab === "monitoring" ? (
            <MonitoringView
              list={list}
              rows={resources.data.filter(
                (r) => r.type === "ec2_instance" && !r.gone_at,
              )}
            />
          ) : (
            <OverviewView list={list} rows={resources.data} />
          )}
        </>
      )}
    </>
  );
}

// Infrastructure: compute and storage health from AWS (EC2 status checks, EBS), plus every compute, storage and
// database resource discovered.
function InfrastructureView({
  list,
  rows,
  volumes,
}: {
  list: Account[];
  rows: Resource[];
  volumes: Resource[];
}) {
  const [view, setView] = useView(["compute", "storage", "all"] as const);
  return (
    <>
      <ViewTabs
        label="Infrastructure"
        value={view}
        onChange={setView}
        options={[
          { key: "compute", label: "EC2 & compute", note: rows.filter((r) => !r.gone_at).length },
          { key: "storage", label: "Storage & EBS", note: volumes.filter((r) => !r.gone_at).length },
          { key: "all", label: "All compute, storage & databases" },
        ]}
      />
      {view === "compute" ? (
        <ComputeView rows={rows} volumes={volumes} />
      ) : view === "storage" ? (
        <StorageView rows={volumes} instances={rows} />
      ) : (
        <>
          <Heading title="Compute, storage & databases" sub="Instances, Auto Scaling, Lambda, AMIs, volumes, snapshots, S3 buckets (metadata) and RDS." />
          <ResourceExplorerView accounts={list} />
        </>
      )}
    </>
  );
}

// Per account and Region: when each part was last read and whether it worked.
function Freshness({ a }: { a: Account }) {
  return (
    <ul className="dk-lines">
      {a.regions.flatMap((region) =>
        (["inventory", "status", "metrics"] as const).map((part) => {
          const r = a.last_read?.[`${region}:${part}`];
          return (
            <li key={`${region}${part}`}>
              <Tag tone={!r ? "unk" : r.ok ? "ok" : "bad"}>
                {!r ? "Not read yet" : r.ok ? "Read" : "Failed"}
              </Tag>
              <span>
                {region} ·{" "}
                {part === "inventory"
                  ? "EC2 and EBS inventory (15 min)"
                  : part === "status"
                    ? "Status checks (5 min)"
                    : "CloudWatch metrics (5 min)"}
              </span>
              <span>
                {r ? `${sinceAgo(r.at)}${r.error ? ` · ${r.error}` : ""}` : ""}
              </span>
            </li>
          );
        }),
      )}
    </ul>
  );
}

// True once any Region of any account had a successful inventory read: before that, an empty list proves nothing.
const inventoryRead = (list: Account[]) => list.some((a) => Object.entries(a.last_read ?? {}).some(([k, v]) => k.endsWith(":inventory") && v.ok));

function OverviewView({ list, rows }: { list: Account[]; rows: Resource[] }) {
  if (!inventoryRead(list))
    return (
      <>
        <Heading title="No AWS evidence read yet" sub="An account is registered, but OpsX hasn't read its inventory successfully. Nothing here is a statement about the instances." />
        <EmptyState title={list.some((a) => a.status === "failed") ? "The Connection Doctor failed" : "Run the Connection Doctor"} action={<Go to="/aws/accounts">Accounts & Regions</Go>}>
          OpsX reads EC2, EBS and CloudWatch only after the doctor passes. Until then AWS health is unknown, never healthy.
        </EmptyState>
      </>
    );
  const inst = rows.filter((r) => r.type === "ec2_instance" && !r.gone_at);
  const vols = rows.filter((r) => r.type === "ebs_volume" && !r.gone_at);
  const views = inst.map(instanceView);
  const failing = views.filter((v) => v.tone === "bad").length;
  const old = views.filter((v) => v.tone === "unk").length;
  const running = inst.filter((r) => r.state === "running").length;
  const loose = vols.filter((v) => v.state === "available").length;
  const regions = [...new Set(list.flatMap((a) => a.regions))];
  return (
    <>
      <Heading
        title={
          failing
            ? `${failing} instance${failing === 1 ? "" : "s"} with a failing AWS status check`
            : old
              ? `${old} instance${old === 1 ? "" : "s"} without current AWS evidence`
              : `${running} of ${inst.length} instances running, status checks passing`
        }
        sub="As AWS reports it: instance state and status checks, volumes and CloudWatch metrics. An EC2 status check says nothing about whether Splunk works."
      />
      <div className="dk-page">
        <div className="dk-kpis">
          <span>
            <span className="dk-label">Accounts</span>
            <span className="dk-value">{list.length}</span>
            <span className="dk-note">{regions.join(", ")}</span>
          </span>
          <span>
            <span className="dk-label">EC2 instances</span>
            <span className="dk-value">{inst.length}</span>
            <span className="dk-note">{running} running</span>
          </span>
          <span>
            <span className="dk-label">Failing status checks</span>
            <span className={`dk-value${failing ? " t-bad" : ""}`}>
              {failing}
            </span>
            <span className="dk-note">instance or system check</span>
          </span>
          <span>
            <span className="dk-label">EBS volumes</span>
            <span className="dk-value">{vols.length}</span>
            <span className="dk-note">{loose} not attached</span>
          </span>
          <span>
            <span className="dk-label">Evidence</span>
            <span className={`dk-value${old ? " t-warn" : ""}`}>
              {old ? `${old} old` : "current"}
            </span>
            <span className="dk-note">read in the last 20 min</span>
          </span>
        </div>
        <div className="dk-row">
          <Card
            title="Instances"
            action={<Go to="/aws/compute">EC2 & Compute</Go>}
          >
            <Segments
              label="Instances"
              parts={[
                {
                  value: views.filter((v) => v.tone === "ok").length,
                  tone: "ok",
                  name: "running, checks passed",
                },
                { value: failing, tone: "bad", name: "status check failing" },
                {
                  value: views.filter((v) => v.tone === "info").length,
                  tone: "info",
                  name: "stopped or starting",
                },
                { value: old, tone: "unk", name: "no current evidence" },
              ]}
            />
            <Legend
              items={[
                { tone: "ok", name: "Running, checks passed" },
                { tone: "bad", name: "Check failing" },
                { tone: "info", name: "Stopped or starting" },
                { tone: "unk", name: "No current evidence" },
              ]}
            />
            <ul className="dk-lines">
              {inst.slice(0, 8).map((r) => {
                const v = instanceView(r);
                const cpu = r.latest?.cpu?.value;
                return (
                  <li key={r.id}>
                    <Tag tone={v.tone}>{v.word}</Tag>
                    <Link to={`/aws/compute?id=${r.resource_id}`}>
                      {r.name ?? r.resource_id}
                    </Link>
                    <span>
                      {cpu !== undefined
                        ? `CPU ${cpu.toFixed(1)}%`
                        : "no CPU point"}{" "}
                      · {str(r.config.instanceType) ?? ""}
                    </span>
                  </li>
                );
              })}
            </ul>
          </Card>
          <Card
            title="Evidence collection"
            action={<Go to="/aws/accounts">Accounts & Regions</Go>}
          >
            {list.map((a) => (
              <div key={a.id} className="dk-cust-checks">
                <span className="dk-cust-row">
                  <span>
                    <strong style={{ color: "var(--fg)" }}>{a.name}</strong> ·{" "}
                    {a.account_id ?? "account not confirmed"}
                  </span>
                  <span>
                    {a.doctor_at
                      ? `doctor ${sinceAgo(a.doctor_at)}`
                      : "doctor not run"}
                  </span>
                </span>
                <Freshness a={a} />
              </div>
            ))}
            <span className="dk-note">
              Memory and disk space inside the instance need the CloudWatch
              Agent and aren't read in Stage 4a.
            </span>
          </Card>
        </div>
      </div>
    </>
  );
}

function InstanceCharts({ r }: { r: Resource }) {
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
  const params = new URLSearchParams(window.location.search);
  const [sel, setSel] = useState<string | null>(params.get("id"));
  const shown = rows.filter((r) => !r.gone_at);
  const pick = rows.find((r) => r.resource_id === sel) ?? null;
  return (
    <>
      <Heading
        title="EC2 & Compute"
        sub="Each instance as AWS reports it, with CPU and network from CloudWatch. Select one for its charts and volumes."
      />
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
              className={`dk-src${v.tone === "bad" ? " t-bad" : ""}${pick?.id === r.id ? " on" : ""}`}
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
                <button
                  type="button"
                  className="btn btn-sm dk-go"
                  onClick={() => setSel(r.resource_id)}
                >
                  Show metrics <span aria-hidden="true">→</span>
                </button>
              </span>
            </article>
          );
        })}
      </div>
      {shown.length === 0 && (
        <p className="dk-note">
          No instance stored. Check Accounts & Regions: if the inventory read failed or has not run, this says nothing about AWS.
        </p>
      )}
      {pick && (
        <Card
          title={`${pick.name ?? pick.resource_id} · CloudWatch`}
          tag={
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setSel(null)}
            >
              Close
            </button>
          }
        >
          <div className="dk-row">
            <div>
              <InstanceCharts r={pick} />
            </div>
            <div
              className="dk-tiles"
              style={{
                gridTemplateColumns: "minmax(0, 1fr)",
                alignContent: "start",
              }}
            >
              <span className="dk-tile">
                Status checks
                <b>
                  {pick.status
                    ? `${pick.status.instanceStatus ?? "—"} / ${pick.status.systemStatus ?? "—"}`
                    : "not read"}
                </b>
                <span>instance / system</span>
              </span>
              <span className="dk-tile">
                VPC · subnet
                <b className="mono" style={{ fontSize: 13 }}>
                  {str(pick.config.vpcId) ?? "—"} ·{" "}
                  {str(pick.config.subnetId) ?? "—"}
                </b>
              </span>
              <span className="dk-tile">
                Private IP
                <b className="mono" style={{ fontSize: 13 }}>
                  {str(pick.config.privateIp) ?? "—"}
                </b>
                <span>
                  {pick.config.hasPublicIp
                    ? "also has a public address"
                    : "no public address"}
                </span>
              </span>
              <span className="dk-tile">
                Detailed monitoring<b>{str(pick.config.monitoring) ?? "—"}</b>
                <span>disabled = 5-min metrics</span>
              </span>
              <span className="dk-tile">
                Volumes
                <b>
                  {(
                    (pick.config.volumes as Array<{
                      volumeId: string;
                      device: string | null;
                    }>) ?? []
                  )
                    .map((v) => {
                      const vol = volumes.find(
                        (x) => x.resource_id === v.volumeId,
                      );
                      return `${v.device ?? ""} ${vol ? `${num(vol.config.sizeGiB) ?? "?"} GiB ${str(vol.config.volumeType) ?? ""}` : v.volumeId}`;
                    })
                    .join(" · ") || "none"}
                </b>
              </span>
              {(pick.status?.events ?? []).length > 0 && (
                <span className="dk-tile">
                  Scheduled AWS events
                  <b className="t-warn">
                    {pick.status!.events.map((e) => e.code).join(", ")}
                  </b>
                  <span>{pick.status!.events[0]?.description ?? ""}</span>
                </span>
              )}
            </div>
          </div>
        </Card>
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
  const total = live.reduce((a, r) => a + (num(r.config.sizeGiB) ?? 0), 0);
  return (
    <>
      <Heading
        title="Storage & EBS"
        sub="Volumes, size, type and what they're attached to, as AWS reports them. Space used inside the filesystem needs the CloudWatch Agent."
      />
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
                      to={`/aws/compute?id=${a.instanceId}`}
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

function MonitoringView({ list, rows }: { list: Account[]; rows: Resource[] }) {
  const running = rows.filter((r) => r.state === "running");
  return (
    <>
      <Heading
        title="Cloud Monitoring"
        sub="What OpsX reads from CloudWatch and when. CPU and network per instance; memory and filesystem need the CloudWatch Agent."
      />
      <div className="dk-page">
        <div className="dk-row">
          <Card title="Evidence collection per Region">
            {list.map((a) => (
              <div key={a.id}>
                <strong>{a.name}</strong>
                <Freshness a={a} />
              </div>
            ))}
          </Card>
          <Card title="What is and isn't read">
            <ul className="dk-lines">
              <li>
                <Tag tone="ok">Read</Tag>
                <span>
                  CPUUtilization, NetworkIn, NetworkOut, StatusCheckFailed
                  (AWS/EC2, 5-min period)
                </span>
              </li>
              <li>
                <Tag tone="unk">Not read</Tag>
                <span>
                  Memory and filesystem use: need the CloudWatch Agent
                </span>
              </li>
              <li>
                <Tag tone="unk">Not read</Tag>
                <span>
                  CloudWatch alarms and AWS Health: Stage 5 (alarms permission
                  is only tested by the doctor)
                </span>
              </li>
            </ul>
          </Card>
        </div>
        {running.map((r) => (
          <Card
            key={r.id}
            title={`${r.name ?? r.resource_id} · ${r.region}`}
            tag={<span className="dk-note mono">{r.resource_id}</span>}
          >
            <InstanceCharts r={r} />
          </Card>
        ))}
        {running.length === 0 && (
          <p className="dk-note">No running instance, so no metrics to show.</p>
        )}
      </div>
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
      <Heading
        title="Accounts & Regions"
        sub="Each AWS account OpsX may read, how it signs in, and the Doctor result. Read-only: OpsX never changes anything in AWS."
      />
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
                {a.doctor.filter((s) => !s.name.startsWith("Coverage · ")).map((s) => (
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
                        <span className="dk-note" style={{ display: "block" }}>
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
                        <Tag tone={s.state === "ok" ? "ok" : "warn"}>{s.state === "ok" ? "OK" : "Missing"}</Tag>
                        <span>
                          <strong>{s.name.slice("Coverage · ".length)}</strong> {s.detail}
                          {s.fix ? (
                            <span className="dk-note" style={{ display: "block" }}>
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
                Queued: the aws-collector reads every service on its next cycle (within a minute), then the pages update.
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
            onChange={(e) => setF({ ...f, regionMode: e.target.value as "all" | "list" })}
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
  const { data } = useLoad(() => api.get<Account[]>("/aws/accounts"));
  const linked = (data ?? []).filter((a) =>
    a.customers.some((c) => c.id === customerId),
  );
  if (!data) return <Loading />;
  if (!linked.length)
    return (
      <EmptyState
        title="AWS: not connected for this customer"
        action={<Go to="/aws/accounts">AWS accounts</Go>}
      >
        No AWS account is linked to this customer. That doesn't make the
        customer unhealthy: OpsX simply has no AWS evidence for it.
      </EmptyState>
    );
  return (
    <Card
      title="AWS accounts linked to this customer"
      tag={
        <span className="dk-note">
          AWS doesn't change this customer's health yet (Stage 5)
        </span>
      }
    >
      <ul className="dk-lines">
        {linked.map((a) => (
          <li key={a.id}>
            <Tag tone={a.status === "ok" ? "ok" : a.status ? "warn" : "unk"}>
              {a.status === "ok"
                ? "Connected"
                : a.status
                  ? "Partial"
                  : "Not checked"}
            </Tag>
            <span>
              {a.name} · {a.regions.join(", ")}
            </span>
            <span>
              {a.instances} instances · {a.volumes} volumes
            </span>
          </li>
        ))}
      </ul>
      <Go to="/aws/compute">EC2 & Compute</Go>
    </Card>
  );
}
