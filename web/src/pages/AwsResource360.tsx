import { useState, type ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import { api } from "../api";
import { ExplorerButtons } from "../app/pages/ConfigLinks";
import { Topbar, KeyValues } from "../kit";
import { ErrorNote, Loading, useLoad } from "../ui";
import { Heading, sinceAgo } from "../console/ui";
import {
  DataTable,
  Disclosure,
  EmptyState,
  useView,
  ViewTabs,
} from "../console/ds";
import { Card, Tag, type DeckTone } from "../console/deck";
import { typeLabel } from "./AwsDiscovery";
import { AWS_TABS, InstanceCharts } from "./AwsOperations";
import "./aws.css";
import { ResourceWorkspace } from "./AwsResourceWorkspace";
import { usePageControls } from "../scope";
import { ManagePanel } from "./AwsControl";
import { Explain } from "../app/explain";

// Resource 360° (plan §14): one page per AWS resource with everything OpsX knows about it. Owner API:
// GET /api/aws/resource360/:rowId. Each fact carries its source: read from AWS, OpsX analysis, inferred, or unknown
// (with the reason and the permission it needs). Nothing is filled in when a read is missing.

export type Source =
  | { kind: "aws"; call: string; field?: string; at?: string }
  | { kind: "opsx"; rule: string }
  | { kind: "inferred"; why: string }
  | { kind: "splunk"; call: string; at?: string }
  | { kind: "unknown"; why: string; needs?: string };

interface Ref {
  row: string | null;
  type: string;
  id: string;
  name: string;
  state: string | null;
  tone: DeckTone;
  health: string;
}
export type Rule = {
  protocol: string;
  from: number | null;
  to: number | null;
  cidrs: string[];
  ipv6: string[];
  prefixLists?: string[];
  groups?: Array<{ id: string | null; account: string | null }>;
  descriptions?: string[];
};
export interface R360 {
  resource: Ref & {
    region: string;
    tags: Record<string, string>;
    config: Record<string, any>;
    status: Record<string, any> | null;
    observedAt: string;
  };
  account: {
    id: string;
    name: string;
    awsAccount: string | null;
    identity: string | null;
  };
  arn: string | null;
  categoryLabel: string;
  firstSeen: string;
  goneAt: string | null;
  collector: { id: string; title: string; source: string };
  health: { tone: DeckTone; word: string; source: Source };
  network: null | {
    vpc: (Ref & { cidr: string | null; source: Source | null }) | null;
    subnet:
      | (Ref & {
          cidr: string | null;
          zone: string | null;
          source: Source | null;
        })
      | null;
    zone: string | null;
    privateIp: string | null;
    publicIp: string;
    elasticIp: Ref | null;
    tier: { tier: string; why: string; source: Source };
    routes: {
      table: Ref;
      routes: Array<{
        destination: string | null;
        target: string | null;
        targetType: string | null;
        state: string | null;
      }>;
      source: Source;
    } | null;
    nacl:
      | null
      | { missing: Source | null }
      | (Ref & {
          entries: Array<{
            rule: number | null;
            egress: boolean;
            action: string | null;
            protocol: string | null;
            cidr: string | null;
            from: number | null;
            to: number | null;
          }>;
          source: Source;
        });
    securityGroups: Array<
      Ref & { ingress: Rule[] | null; egress: Rule[] | null; source: Source }
    >;
    interfaces: Array<
      Ref & {
        privateIp: string | null;
        publicIp: boolean;
        sourceDestCheck: boolean | null;
      }
    >;
    interfacesSource: Source | null;
  };
  storage: null | {
    volumes: Array<
      Ref & {
        device: string | null;
        sizeGiB?: number | null;
        volumeType?: string | null;
        iops?: number | null;
        throughput?: number | null;
        encrypted?: boolean | null;
        snapshotId?: string | null;
        missing?: Source | null;
      }
    >;
    source: Source;
  };
  iam: null | {
    profile: string | null;
    profileSource: Source;
    role:
      | null
      | { missing: Source }
      | (Ref & {
          attached: Array<{ name: string; arn: string }>;
          inline: string[];
          trusted: string[];
          boundary: string | null;
          lastUsed: string | null;
          source: Source;
        });
    note: string;
  };
  monitoring: {
    alarms: Array<
      Ref & {
        metric: string | null;
        namespace: string | null;
        threshold: number | null;
        comparison: string | null;
        period: number | null;
        reason: string | null;
        since: string | null;
      }
    >;
    alarmsSource: Source;
    metrics: null | {
      available: string[];
      source: Source;
      notMeasured: Source;
    };
  };
  security: {
    indicators: Array<{
      id: string;
      severity: string;
      title: string;
      evidence: Array<{ source: string; detail: string }>;
      limits: string;
    }>;
    findings: Array<Ref & { severity: string; source: string }>;
    encryption: { encrypted: boolean | null; source: Source } | null;
  };
  relations: {
    direct: Array<{
      direction: "in" | "out";
      relation: string;
      layer: string;
      other: Ref;
      evidence: { call: string; field: string; detail?: string };
    }>;
    dependsOn: Array<Ref & { depth: number; via: string }>;
    impacted: Array<Ref & { depth: number; via: string }>;
    impactSource: Source;
  };
  opsx: null | {
    accountCustomers: Array<{ id: string; name: string }>;
    connections: Array<{
      connection: {
        id: string;
        name: string;
        kind: string;
        host: string;
        customer: string | null;
        customerId: string | null;
        status: string;
      };
      matched: string;
      through: string | null;
    }>;
    issues: Array<{
      id: string;
      title: string;
      condition: string;
      opened_at: string;
    }>;
    source: Source;
    // Memory and disk as Splunk reports them for its own server (CloudWatch has neither without an agent).
    splunkHost: null | {
      host: string;
      time: string | null;
      cpuPercent: number | null;
      memPercent: number | null;
      memUsedMb: number | null;
      memTotalMb: number | null;
      load1m: number | null;
      partitions: Array<{
        mount: string;
        capacityMb: number | null;
        availableMb: number | null;
        usedPercent: number | null;
      }>;
      matched: string;
      source: Source;
    };
  };
  gaps: Array<{ part: string; source: Source }>;
  activity: {
    changes: Array<{
      id: string;
      kind: string;
      at: string;
      source: string;
      fields: string[] | null;
      before: unknown;
      after: unknown;
    }>;
    events: Array<{
      event_id: string;
      event_time: string;
      event_name: string;
      event_source: string;
      actor: string | null;
      source_ip: string | null;
      outcome: string;
      error_code: string | null;
    }>;
    trailGap: string | null;
  };
  cost: null | {
    unit: string;
    services: Array<{ service: string; mtd: number; prevSame: number }>;
    window: { thisMonth: string; today: string; samePeriodEnd: string };
    lastRefresh: string | null;
    recommendations: Array<{
      action: string | null;
      savings: number | null;
      savingsPct: number | null;
      cost: number | null;
      current: string | null;
    }>;
    resourceLevel: Source;
    serviceSource: Source;
  };
  costConnected: boolean;
  backup: null | {
    readable: boolean;
    volumes: Array<{ volume: string; last: string | null; snapshots: number; snapshot_row: string | null; tested_at: string | null; tested_ok: boolean | null }>;
  };
  /** Filesystem use measured inside the server by the recovery agent (part 3); null without an agent. */
  filesystems?: null | {
    server: string;
    at: string | null;
    mounts: Array<{ mount: string; device: string | null; fstype: string | null; sizeBytes: number; usedBytes: number | null }>;
    source: Source;
  };
  customer: {
    id: string | null;
    name: string | null;
    how: "tag_rule" | "account" | "conflict" | "shared";
    rules: string[];
  };
}

// Where a fact comes from, always next to it.
export function Src({ s }: { s: Source | null | undefined }) {
  if (!s) return null;
  if (s.kind === "aws")
    return (
      <span
        className="aws-src aws-src-aws"
        title={`Read from AWS: ${s.call}${s.field ? ` · ${s.field}` : ""}${s.at ? ` · ${new Date(s.at).toLocaleString()}` : ""}`}
      >
        AWS · <span className="mono">{s.call}</span>
      </span>
    );
  if (s.kind === "opsx")
    return (
      <span className="aws-src aws-src-opsx" title={s.rule}>
        OpsX analysis
      </span>
    );
  if (s.kind === "splunk")
    return (
      <span
        className="aws-src aws-src-opsx"
        title={`Reported by Splunk on its own server: ${s.call}${s.at ? ` · ${new Date(s.at).toLocaleString()}` : ""}`}
      >
        Splunk-reported
      </span>
    );
  if (s.kind === "inferred")
    return (
      <span className="aws-src aws-src-inferred" title={s.why}>
        Inferred, not verified
      </span>
    );
  return (
    <span
      className="aws-src aws-src-unknown"
      title={`${s.why}${s.needs ? ` · needs ${s.needs}` : ""}`}
    >
      Unknown: {s.why}
      {s.needs ? (
        <>
          {" "}
          · needs <span className="mono">{s.needs}</span>
        </>
      ) : null}
    </span>
  );
}

const RefLink = ({ r }: { r: Ref }) =>
  r.row ? (
    <Link to={`/aws/resource/${r.row}`}>{r.name}</Link>
  ) : (
    <span title="Named by AWS, but its own record wasn't read">{r.name}</span>
  );

const portText = (r: {
  protocol: string | null;
  from: number | null;
  to: number | null;
}) =>
  r.protocol === "all" || r.protocol === "-1"
    ? "all traffic"
    : `${(r.protocol ?? "").toUpperCase()} ${r.from === r.to ? r.from : `${r.from}–${r.to}`}`;
const peers = (r: Rule) =>
  [
    ...(r.cidrs ?? []),
    ...(r.ipv6 ?? []),
    ...(r.prefixLists ?? []),
    ...(r.groups ?? []).map((g) => g.id ?? "group"),
  ].join(", ") || "—";
const open = (r: Rule) =>
  (r.cidrs ?? []).includes("0.0.0.0/0") || (r.ipv6 ?? []).includes("::/0");
const money = (v: number, unit: string) => `${v.toFixed(2)} ${unit}`;

export function AwsResource360Page() {
  const { rowId } = useParams();
  const d = useLoad(() => api.get<R360>(`/aws/resource360/${rowId}`), [rowId]);
  const x = d.data;
  return (
    <>
      <Topbar
        crumbs={[
          "AWS Operations",
          "Explore",
          x?.resource.name ?? "Resource",
        ]}
        tabs={AWS_TABS}
      />
      <ErrorNote error={d.error} />
      {!x && !d.error && <Loading />}
      {x && <Body x={x} />}
    </>
  );
}

export const TAB_LABEL: Record<string, string> = {
  summary: "Summary",
  network: "Network",
  storage: "Storage",
  security: "Security & IAM",
  monitoring: "Health & metrics",
  cost: "Cost",
  activity: "Activity",
  relations: "Dependencies",
  manage: "Manage",
};

function Body({ x }: { x: R360 }) {
  const r = x.resource;
  const keys = [
    "summary",
    ...(x.network ? ["network"] : []),
    ...(x.storage ? ["storage"] : []),
    "security",
    "monitoring",
    "cost",
    "activity",
    "relations",
    ...(r.row && ["ec2_instance", "ebs_volume", "ebs_snapshot", "ami", "security_group"].includes(r.type) ? ["manage"] : []),
  ] as const;
  const [view, setView] = useView(keys as unknown as readonly string[]);
  const label = typeLabel(r.type);
  // Deep links to an old tab (?view=…) open the details at that tab.
  const qs = new URLSearchParams(window.location.search);
  const mode = qs.get("mode") === "evidence" || (qs.get("view") && qs.get("mode") !== "workspace") || !r.row || x.goneAt ? "evidence" : "workspace";
  usePageControls(
    mode === "workspace"
      ? { time: true, customer: true }
      : { time: false, customer: false, note: "Evidence shows the stored AWS records with their own read times" },
  );
  return (
    <>
      {/* Phase 4 / ADR-0015: this instance's files and, if it runs a Splunk, that Splunk's configuration. */}
      {r.type === "ec2_instance" && (
        <div className="aws-filters" style={{ justifyContent: "flex-end" }}>
          <ExplorerButtons instanceId={r.id} legacy />
        </div>
      )}
      {mode === "workspace" ? (
        <ResourceWorkspace x={x} evidenceLink={`?mode=evidence`} />
      ) : (
      <section className="ws-details" id="details">
        <p className="ws2-evbar">
          <b>Evidence</b> · every field OpsX read from AWS, with its source ({keys.length} views)
          {r.row && !x.goneAt && <Link to="?mode=workspace"> · back to the workspace</Link>}
        </p>
      <Heading
        state={
          <Tag tone={x.goneAt ? "unk" : x.health.tone}>
            {x.goneAt ? "Deleted" : x.health.word}
          </Tag>
        }
        title={r.name}
        sub={
          <>
            {label}
            {r.config.instanceType ? ` · ${r.config.instanceType}` : ""} ·{" "}
            <span className="mono">{r.id}</span> · {r.region} · {x.account.name}
            {x.account.awsAccount ? ` (${x.account.awsAccount})` : ""}
          </>
        }
        actions={
          <>
            <Link className="btn btn-sm" to="/aws/explore">
              All resources
            </Link>
            {x.network && (
              <Link
                className="btn btn-sm"
                to={`/topology/aws?focus=${encodeURIComponent(`${r.type}:${r.id}`)}`}
              >
                Show in diagram
              </Link>
            )}
          </>
        }
      />
      <div className="dk-tiles">
        <span className="dk-tile">
          State<b>{r.state ?? "—"}</b>
          <Src s={x.health.source} />
        </span>
        {x.network && (
          <span className="dk-tile">
            Placement<b>{x.network.zone ?? r.region}</b>
            <span>
              {x.network.subnet
                ? `${x.network.subnet.name} · ${x.network.tier.tier}`
                : "no subnet"}
            </span>
          </span>
        )}
        {x.network?.privateIp && (
          <span className="dk-tile">
            Private IP<b>{x.network.privateIp}</b>
            <span>public address: {x.network.publicIp}</span>
          </span>
        )}
        {x.storage && (
          <span className="dk-tile">
            Volumes<b>{x.storage.volumes.length}</b>
            <span>
              {x.storage.volumes.reduce((m, v) => m + (v.sizeGiB ?? 0), 0)} GiB
              read
            </span>
          </span>
        )}
        <span className="dk-tile">
          Alarms
          <b
            className={
              x.monitoring.alarms.some((a) => a.state === "ALARM")
                ? "t-bad"
                : undefined
            }
          >
            {x.monitoring.alarmsSource.kind === "unknown"
              ? "Unknown"
              : `${x.monitoring.alarms.filter((a) => a.state === "ALARM").length} in alarm`}
          </b>
          <span>
            {x.monitoring.alarmsSource.kind === "unknown"
              ? "alarms not read"
              : `${x.monitoring.alarms.length} defined`}
          </span>
        </span>
        <span className="dk-tile">
          OpsX
          <b>
            {x.opsx?.connections.length
              ? x.opsx.connections.map((c) => c.connection.name).join(", ")
              : "not linked"}
          </b>
          <span>
            {x.opsx?.issues.length
              ? `${x.opsx.issues.length} open alarm${x.opsx.issues.length === 1 ? "" : "s"}`
              : "no open alarm"}
          </span>
        </span>
        <span className="dk-tile">
          Last read<b>{sinceAgo(r.observedAt)}</b>
          <span>first seen {sinceAgo(x.firstSeen)}</span>
        </span>
      </div>
      {x.gaps.length > 0 && (
        <p className="aws-topo-fresh" role="status">
          <Tag tone="warn">Incomplete</Tag>
          <span>
            Not read for this resource: {x.gaps.map((g) => g.part).join(", ")}.
            Shown as unknown, never filled in.{" "}
            <Link to="/aws/accounts?view=accounts">Permissions to add</Link>
          </span>
        </p>
      )}
      <ViewTabs
        label="Resource view"
        value={view}
        onChange={setView}
        options={keys.map((k) => ({
          key: k,
          label: TAB_LABEL[k] ?? k,
          note:
            k === "activity"
              ? x.activity.changes.length + x.activity.events.length
              : k === "relations"
                ? x.relations.impacted.length || undefined
                : k === "security"
                  ? x.security.indicators.length + x.security.findings.length ||
                    undefined
                  : undefined,
        }))}
      />
      {view === "summary" ? (
        <Summary x={x} />
      ) : view === "network" ? (
        <Network x={x} />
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
      </section>
      )}
    </>
  );
}

export function Summary({ x }: { x: R360 }) {
  const r = x.resource;
  const cfg = Object.entries(r.config).filter(
    ([, v]) => v !== null && v !== "" && typeof v !== "object",
  );
  return (
    <div className="dk-page">
      <div className="dk-row">
        <Card
          title="Identity and configuration"
          tag={
            <Src
              s={{ kind: "aws", call: x.collector.title, at: r.observedAt }}
            />
          }
        >
          <KeyValues
            rows={[
              ["Type", `${typeLabel(r.type)} (${x.categoryLabel})`],
              ["ID", <span className="mono">{r.id}</span>],
              ...(x.arn
                ? ([
                    ["ARN", <span className="mono aws-wrap">{x.arn}</span>],
                  ] as Array<[ReactNode, ReactNode]>)
                : []),
              [
                "Account",
                `${x.account.name}${x.account.awsAccount ? ` · ${x.account.awsAccount}` : ""}`,
              ],
              ["Region", r.region],
              ...cfg
                .slice(0, 18)
                .map(([k, v]) => [k, String(v)] as [ReactNode, ReactNode]),
            ]}
          />
          {Object.keys(r.tags).length > 0 && (
            <p className="dk-note">
              Tags:{" "}
              {Object.entries(r.tags)
                .map(([k, v]) => `${k}=${v}`)
                .join(" · ")}
            </p>
          )}
          <Disclosure
            title="Full configuration as read"
            note="JSON from the AWS read"
          >
            <pre className="aws-pre">
              {JSON.stringify({ config: r.config, status: r.status }, null, 2)}
            </pre>
          </Disclosure>
        </Card>
        {x.opsx?.splunkHost && (
          <Card
            title="Memory and disk"
            tag={<Src s={x.opsx.splunkHost.source} />}
          >
            <p className="dk-note"><Explain>{`CloudWatch has no memory or disk use without an agent. This instance runs Splunk, which reports its own host (${x.opsx.splunkHost.host}; matched because ${x.opsx.splunkHost.matched})${x.opsx.splunkHost.time ? `, read ${new Date(x.opsx.splunkHost.time).toLocaleString()}` : ""}.`}</Explain></p>
            <ul className="dk-lines">
              <li>
                <span>CPU</span>
                <span className="mono">
                  {x.opsx.splunkHost.cpuPercent != null
                    ? `${Math.round(x.opsx.splunkHost.cpuPercent)}%`
                    : "—"}
                </span>
              </li>
              <li>
                <span>Memory</span>
                <span className="mono">
                  {x.opsx.splunkHost.memPercent != null
                    ? `${x.opsx.splunkHost.memPercent}% of ${Math.round((x.opsx.splunkHost.memTotalMb ?? 0) / 1024)} GiB`
                    : "—"}
                </span>
              </li>
              {x.opsx.splunkHost.partitions.map((p) => (
                <li key={p.mount}>
                  <span>Disk {p.mount}</span>
                  <span className="mono">
                    {p.usedPercent != null
                      ? `${p.usedPercent}% of ${Math.round((p.capacityMb ?? 0) / 1024)} GiB`
                      : "—"}
                  </span>
                </li>
              ))}
            </ul>
          </Card>
        )}
        <Card title="In OpsX" tag={<Src s={x.opsx?.source} />}>
          <p>
            Customer:{" "}
            {x.customer.id ? (
              <Link to={`/customers/${x.customer.id}`}>
                {x.customer.name ?? "customer"}
              </Link>
            ) : (
              <b>
                {x.customer.how === "conflict" ? "conflict (shared)" : "shared"}
              </b>
            )}{" "}
            <span
              className="aws-src aws-src-opsx"
              title={x.customer.rules.join(" · ")}
            >
              {x.customer.how === "tag_rule"
                ? `tag rule ${x.customer.rules[0] ?? ""}`
                : x.customer.how === "account"
                  ? "the account's customer"
                  : x.customer.how === "conflict"
                    ? `rules disagree: ${x.customer.rules.join(", ")}`
                    : "no tag rule, account shared or unassigned"}
            </span>
          </p>
          {!x.opsx?.connections.length && !x.opsx?.accountCustomers.length ? (
            <p className="dk-note"><Explain>{"No OpsX connection points at this resource, and the account has no customer assigned."}</Explain></p>
          ) : null}
          <ul className="dk-lines aws-timeline">
            {x.opsx?.connections.map((c) => (
              <li key={c.connection.id + (c.through ?? "")}>
                <Tag tone={c.connection.status === "ok" ? "ok" : "warn"}>
                  {c.connection.kind}
                </Tag>
                <span>
                  <Link
                    to={
                      c.connection.kind === "splunk"
                        ? "/splunk"
                        : "/workflows/servers"
                    }
                  >
                    {c.connection.name}
                  </Link>
                  {c.connection.customer
                    ? ` · customer ${c.connection.customer}`
                    : " · shared"}
                  <span className="dk-note" style={{ display: "block" }}>
                    {c.through ? `Through ${c.through}: ` : ""}
                    {c.matched}
                  </span>
                </span>
              </li>
            ))}
            {x.opsx?.accountCustomers.map((c) => (
              <li key={c.id}>
                <Tag tone="info">customer</Tag>
                <Link to={`/customers/${c.id}`}>{c.name}</Link>
                <span className="dk-note">
                  assigned to the whole AWS account
                </span>
              </li>
            ))}
            {x.opsx?.issues.map((i) => (
              <li key={i.id}>
                <Tag tone={i.condition === "broken" ? "bad" : "warn"}>
                  issue
                </Tag>
                <Link to={`/issues/${i.id}`}>{i.title}</Link>
                <span>{sinceAgo(i.opened_at)}</span>
              </li>
            ))}
          </ul>
        </Card>
      </div>
      {(x.monitoring.alarms.some((a) => a.state === "ALARM") ||
        x.security.indicators.length > 0 ||
        x.relations.impacted.length > 0) && (
        <Card
          title="What matters"
          tag={<span className="dk-note">from the tabs above</span>}
          wide
        >
          <ul className="dk-lines aws-timeline">
            {x.monitoring.alarms
              .filter((a) => a.state === "ALARM")
              .map((a) => (
                <li key={a.id}>
                  <Tag tone="bad">Alarm</Tag>
                  <span>
                    <b>{a.name}</b> · {a.reason ?? ""}{" "}
                    <Src s={x.monitoring.alarmsSource} />
                  </span>
                </li>
              ))}
            {x.security.indicators.map((i) => (
              <li key={i.id}>
                <Tag tone={i.severity === "high" ? "bad" : "warn"}>
                  {i.severity}
                </Tag>
                <span>
                  <b>{i.title}</b> <Src s={{ kind: "opsx", rule: i.limits }} />
                </span>
              </li>
            ))}
            {x.relations.impacted.length > 0 && (
              <li>
                <Tag tone="info">Impact</Tag>
                <span>
                  {x.relations.impacted.length} resource(s) depend on this one
                  {x.opsx?.connections.some((c) => c.through)
                    ? ", including OpsX connections"
                    : ""}
                  . <Src s={x.relations.impactSource} />
                </span>
              </li>
            )}
          </ul>
        </Card>
      )}
    </div>
  );
}

export function Network({ x }: { x: R360 }) {
  const n = x.network!;
  return (
    <div className="dk-page">
      <div className="dk-row even">
        <Card title="Placement">
          <KeyValues
            rows={[
              [
                "VPC",
                n.vpc ? (
                  <>
                    <RefLink r={n.vpc} /> {n.vpc.cidr ?? ""}{" "}
                    <Src s={n.vpc.source} />
                  </>
                ) : (
                  "—"
                ),
              ],
              [
                "Subnet",
                n.subnet ? (
                  <>
                    <RefLink r={n.subnet} /> {n.subnet.cidr ?? ""}{" "}
                    <Src s={n.subnet.source} />
                  </>
                ) : (
                  "—"
                ),
              ],
              ["Availability Zone", n.zone ?? "—"],
              [
                "Public or private",
                <>
                  {n.tier.tier} <Src s={n.tier.source} />
                  <span className="dk-note" style={{ display: "block" }}>
                    {n.tier.why}
                  </span>
                </>,
              ],
              ["Private IP", n.privateIp ?? "—"],
              ["Public IP", n.publicIp],
              [
                "Elastic IP",
                n.elasticIp ? <RefLink r={n.elasticIp} /> : "none read",
              ],
            ]}
          />
        </Card>
        <Card
          title="Routes"
          tag={
            n.routes ? (
              <Src s={n.routes.source} />
            ) : (
              <Src
                s={n.tier.source.kind === "unknown" ? n.tier.source : null}
              />
            )
          }
        >
          {n.routes ? (
            <>
              <p className="dk-note">
                Route table <RefLink r={n.routes.table} />
              </p>
              <ul className="dk-lines aws-timeline">
                {n.routes.routes.map((rt, i) => (
                  <li key={i}>
                    <Tag tone={rt.state === "blackhole" ? "bad" : "info"}>
                      {rt.targetType?.replace(/_/g, " ") ?? "route"}
                    </Tag>
                    <span className="mono">
                      {rt.destination} → {rt.target}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="dk-note"><Explain>{"The route table wasn't read: how this resource reaches other networks is unknown."}</Explain></p>
          )}
        </Card>
      </div>
      <Card
        title="Security groups"
        tag={
          <span className="dk-note">
            rules as configured; a rule isn't proof of traffic
          </span>
        }
        wide
      >
        {n.securityGroups.length === 0 && (
          <p className="dk-note">No security group named in the AWS read.</p>
        )}
        {n.securityGroups.map((g) => (
          <div key={g.id} className="aws-sg">
            <p>
              <b>
                <RefLink r={g} />
              </b>{" "}
              <span className="mono dk-note">{g.id}</span> <Src s={g.source} />
            </p>
            {g.ingress && (
              <DataTable
                rows={[
                  ...g.ingress.map((x) => ({ ...x, dir: "Inbound" })),
                  ...(g.egress ?? []).map((x) => ({ ...x, dir: "Outbound" })),
                ]}
                rowKey={(x) => `${x.dir}${portText(x)}${peers(x)}`}
                pageSize={30}
                columns={[
                  { key: "d", head: "Direction", cell: (x) => x.dir },
                  { key: "p", head: "Ports", cell: (x) => portText(x) },
                  {
                    key: "f",
                    head: "Peer",
                    cell: (x) =>
                      open(x) ? (
                        <Tag tone="warn">{peers(x)}</Tag>
                      ) : (
                        <span className="mono">{peers(x)}</span>
                      ),
                  },
                  {
                    key: "s",
                    head: "Description",
                    cell: (x) => (x.descriptions ?? []).join("; "),
                  },
                ]}
              />
            )}
          </div>
        ))}
      </Card>
      <div className="dk-row even">
        <Card title="Network ACL">
          {n.nacl && "entries" in n.nacl ? (
            <>
              <p className="dk-note">
                <RefLink r={n.nacl} /> <Src s={n.nacl.source} />
              </p>
              <ul className="dk-lines aws-timeline">
                {n.nacl.entries
                  .filter((e) => !e.egress)
                  .map((e, i) => (
                    <li key={i}>
                      <Tag tone={e.action === "allow" ? "ok" : "bad"}>
                        {e.action}
                      </Tag>
                      <span className="mono">
                        #{e.rule} {e.cidr} {portText(e)}
                      </span>
                    </li>
                  ))}
              </ul>
            </>
          ) : (
            <Src
              s={
                n.nacl && "missing" in n.nacl
                  ? n.nacl.missing
                  : {
                      kind: "unknown",
                      why: "the subnet wasn't read, so its network ACL can't be matched",
                      needs: "ec2:DescribeSubnets, ec2:DescribeNetworkAcls",
                    }
              }
            />
          )}
        </Card>
        <Card title="Network interfaces" tag={<Src s={n.interfacesSource} />}>
          <ul className="dk-lines aws-timeline">
            {n.interfaces.map((e) => (
              <li key={e.id}>
                <Tag tone="info">ENI</Tag>
                <span>
                  <RefLink r={e} /> · {e.privateIp ?? ""}
                  {e.publicIp ? " · public address" : ""}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </div>
  );
}

export function Storage({ x }: { x: R360 }) {
  const s = x.storage!;
  return (
    <Card title="Attached EBS volumes" tag={<Src s={s.source} />} wide>
      <DataTable
        rows={s.volumes}
        rowKey={(v) => v.id}
        columns={[
          { key: "v", head: "Volume", cell: (v) => <RefLink r={v} /> },
          {
            key: "d",
            head: "Device",
            cell: (v) => <span className="mono">{v.device ?? "—"}</span>,
          },
          {
            key: "s",
            head: "Size",
            cell: (v) =>
              v.missing ? <Src s={v.missing} /> : `${v.sizeGiB ?? "?"} GiB`,
          },
          {
            key: "t",
            head: "Type",
            cell: (v) =>
              [
                v.volumeType,
                v.iops ? `${v.iops} IOPS` : null,
                v.throughput ? `${v.throughput} MiB/s` : null,
              ]
                .filter(Boolean)
                .join(" · ") || "—",
          },
          {
            key: "e",
            head: "Encrypted",
            cell: (v) =>
              v.encrypted === true ? (
                "yes"
              ) : v.encrypted === false ? (
                <Tag tone="warn">no</Tag>
              ) : (
                "—"
              ),
          },
          {
            key: "h",
            head: "State",
            cell: (v) => <Tag tone={v.tone}>{v.health}</Tag>,
          },
        ]}
      />
    </Card>
  );
}

export function Security({ x }: { x: R360 }) {
  const iam = x.iam;
  const role = iam?.role && "attached" in iam.role ? iam.role : null;
  return (
    <div className="dk-page">
      {iam && (
        <Card
          title="Identity (instance role)"
          tag={<Src s={role ? role.source : iam.profileSource} />}
          wide
        >
          {!iam.profile ? (
            <p className="dk-note">
              No instance profile: this instance has no AWS role.
            </p>
          ) : role ? (
            <KeyValues
              rows={[
                ["Role", <RefLink r={role} />],
                [
                  "Policies attached",
                  role.attached.map((p) => p.name).join(", ") || "none",
                ],
                ["Inline policies", role.inline.join(", ") || "none"],
                ["Trusted by", role.trusted.join(", ") || "—"],
                ["Permissions boundary", role.boundary ?? "none"],
                [
                  "Last used",
                  role.lastUsed ? sinceAgo(role.lastUsed) : "not reported",
                ],
              ]}
            />
          ) : (
            <p>
              <span className="mono">{iam.profile}</span>{" "}
              <Src
                s={iam.role && "missing" in iam.role ? iam.role.missing : null}
              />
            </p>
          )}
          <p className="dk-note">{iam.note}</p>
        </Card>
      )}
      <div className="dk-row even">
        <Card
          title="OpsX indicators"
          tag={<span className="dk-note">rules over AWS configuration</span>}
        >
          {x.security.indicators.length === 0 ? (
            <p className="dk-note"><Explain>{"No rule matched this resource's configuration as read. Unread parts are listed above the tabs."}</Explain></p>
          ) : (
            <ul className="dk-lines aws-timeline">
              {x.security.indicators.map((i) => (
                <li key={i.id}>
                  <Tag
                    tone={
                      i.severity === "high"
                        ? "bad"
                        : i.severity === "medium"
                          ? "warn"
                          : "info"
                    }
                  >
                    {i.severity}
                  </Tag>
                  <span>
                    <b>{i.title}</b>
                    <span className="dk-note" style={{ display: "block" }}>
                      {i.evidence
                        .map((e) => `${e.source}: ${e.detail}`)
                        .join(" · ")}
                      <em> Doesn't prove: {i.limits}</em>
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card
          title="AWS findings naming this resource"
          tag={
            <span className="dk-note">
              Security Hub, GuardDuty, Inspector, Access Analyzer
            </span>
          }
        >
          {x.security.findings.length === 0 ? (
            <p className="dk-note">
              None read. A service that isn't enabled or readable is shown on
              Security & IAM.
            </p>
          ) : (
            <ul className="dk-lines aws-timeline">
              {x.security.findings.map((f) => (
                <li key={f.id}>
                  <Tag
                    tone={
                      ["HIGH", "CRITICAL"].includes(f.severity) ? "bad" : "warn"
                    }
                  >
                    {f.severity}
                  </Tag>
                  <span>
                    <RefLink r={f} /> · {f.source}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
      {x.security.encryption && (
        <p>
          Encryption at rest:{" "}
          <b>
            {x.security.encryption.encrypted === null
              ? "unknown"
              : x.security.encryption.encrypted
                ? "on"
                : "off"}
          </b>{" "}
          <Src s={x.security.encryption.source} />
        </p>
      )}
    </div>
  );
}

export function Monitoring({ x }: { x: R360 }) {
  const r = x.resource;
  const m = x.monitoring;
  return (
    <div className="dk-page">
      <div className="dk-row even">
        <Card
          title="Health as AWS reports it"
          tag={<Src s={x.health.source} />}
        >
          <p>
            <Tag tone={x.health.tone}>{x.health.word}</Tag>
          </p>
          {r.status && (
            <KeyValues
              rows={Object.entries(r.status)
                .filter(([, v]) => v !== null && typeof v !== "object")
                .map(([k, v]) => [k, String(v)] as [ReactNode, ReactNode])}
            />
          )}
          <p className="dk-note"><Explain>{"An EC2 status check says nothing about whether the software on the instance (Splunk) works."}</Explain></p>
        </Card>
        <Card title="CloudWatch alarms" tag={<Src s={m.alarmsSource} />}>
          {m.alarmsSource.kind === "unknown" ? (
            <p className="dk-note">
              Alarms weren't read, so there may be alarms OpsX can't see.
            </p>
          ) : m.alarms.length === 0 ? (
            <p className="dk-note">
              No CloudWatch alarm watches this resource.
            </p>
          ) : (
            <ul className="dk-lines aws-timeline">
              {m.alarms.map((a) => (
                <li key={a.id}>
                  <Tag
                    tone={
                      a.state === "ALARM"
                        ? "bad"
                        : a.state === "OK"
                          ? "ok"
                          : "unk"
                    }
                  >
                    {a.state ?? "?"}
                  </Tag>
                  <span>
                    <RefLink r={a} /> · {a.metric}{" "}
                    {a.comparison?.replace(/([A-Z])/g, " $1").toLowerCase()}{" "}
                    {a.threshold}
                    {a.since ? ` · since ${sinceAgo(a.since)}` : ""}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
      {m.metrics && (
        <Card
          title="CloudWatch metrics"
          tag={<Src s={m.metrics.source} />}
          wide
        >
          <InstanceCharts
            r={{
              id: r.row ?? r.id,
              account_id: x.account.id,
              region: r.region,
              resource_id: r.id,
            }}
          />
          <p className="dk-note">
            Memory and disk: <Src s={m.metrics.notMeasured} />
          </p>
        </Card>
      )}
    </div>
  );
}

export function Cost({ x }: { x: R360 }) {
  if (!x.costConnected || !x.cost)
    return (
      <EmptyState title="No billing connection">
        Cost comes from Cost Explorer through a billing connection (Cost &
        Optimization). Until it's connected, no amount is shown.
      </EmptyState>
    );
  const c = x.cost;
  return (
    <div className="dk-page">
      <Card
        title="AWS service this resource is billed under"
        tag={<Src s={c.serviceSource} />}
        wide
      >
        {c.services.length === 0 ? (
          <p className="dk-note">
            AWS reported no cost this month or last month for the service that
            bills this type.
          </p>
        ) : (
          <DataTable
            rows={c.services}
            rowKey={(s) => s.service}
            columns={[
              {
                key: "s",
                head: "AWS service (whole account, all resources of it)",
                cell: (s) => s.service,
              },
              {
                key: "m",
                head: `Month to date (from ${c.window.thisMonth})`,
                cell: (s) => money(s.mtd, c.unit),
              },
              {
                key: "p",
                head: `Same days last month (to ${c.window.samePeriodEnd})`,
                cell: (s) => money(s.prevSame, c.unit),
              },
            ]}
          />
        )}
        <p className="dk-note">
          These are service totals, not this resource's cost. This resource
          alone: <Src s={c.resourceLevel} />
          {c.lastRefresh ? ` · Read ${sinceAgo(c.lastRefresh)}.` : ""}
        </p>
      </Card>
      <Card
        title="AWS savings recommendations for this resource"
        tag={
          <Src
            s={{
              kind: "aws",
              call: "cost-optimization-hub:ListRecommendations",
            }}
          />
        }
        wide
      >
        {c.recommendations.length === 0 ? (
          <p className="dk-note"><Explain>{"AWS has no recommendation for this resource (or Cost Optimization Hub isn't enabled)."}</Explain></p>
        ) : (
          <ul className="dk-lines aws-timeline">
            {c.recommendations.map((r, i) => (
              <li key={i}>
                <Tag tone="info">{r.action ?? "recommendation"}</Tag>
                <span>
                  {r.current ?? ""} · estimated saving {r.savings ?? "?"}{" "}
                  {c.unit} a month
                  {r.savingsPct ? ` (${Math.round(r.savingsPct)}%)` : ""}, AWS's
                  estimate
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

export function Activity({ x }: { x: R360 }) {
  const items = [
    ...x.activity.changes.map((c) => ({
      at: c.at,
      key: `c${c.id}`,
      kind: "change" as const,
      c,
    })),
    ...x.activity.events.map((e) => ({
      at: e.event_time,
      key: `e${e.event_id}`,
      kind: "event" as const,
      e,
    })),
  ].sort((a, b) => b.at.localeCompare(a.at));
  return (
    <>
      <ConfigHistory row={x.resource.row} />
      <p className="dk-note">
        <Link
          to={`/activity?resource=${encodeURIComponent(x.resource.id)}&days=90`}
        >
          Open this resource in the Activity Log
        </Link>{" "}
        to see everyone who viewed or changed it, including the actions taken
        through OpsX.
      </p>
      <Card
        title="What changed and who called what"
        tag={<span className="dk-note">newest first</span>}
        wide
      >
        {x.activity.trailGap && (
          <p className="dk-note">
            CloudTrail events:{" "}
            <Src
              s={{
                kind: "unknown",
                why: x.activity.trailGap,
                needs: "cloudtrail:LookupEvents",
              }}
            />
          </p>
        )}
        {items.length === 0 ? (
          <p className="dk-note"><Explain>{"No configuration change observed and no CloudTrail write event naming this resource in the kept history (90 days)."}</Explain></p>
        ) : (
          <ul className="dk-lines aws-timeline">
            {items.map((i) =>
              i.kind === "change" ? (
                <li key={i.key}>
                  <Tag
                    tone={
                      i.c.kind === "deleted"
                        ? "bad"
                        : i.c.kind === "created"
                          ? "ok"
                          : "info"
                    }
                  >
                    {i.c.kind}
                  </Tag>
                  <span>
                    <b>Configuration {i.c.kind}</b>
                    {i.c.fields?.length
                      ? `: ${i.c.fields.slice(0, 6).join(", ")}`
                      : ""}{" "}
                    <Src
                      s={{
                        kind: "opsx",
                        rule: "Difference between two AWS reads of this resource",
                      }}
                    />
                    {i.c.kind === "changed" && (
                      <Disclosure
                        title="Before and after"
                        note="as read from AWS"
                      >
                        <pre className="aws-pre">
                          {JSON.stringify(
                            { before: i.c.before, after: i.c.after },
                            null,
                            2,
                          )}
                        </pre>
                      </Disclosure>
                    )}
                  </span>
                  <span>{new Date(i.at).toLocaleString()}</span>
                </li>
              ) : (
                <li key={i.key}>
                  <Tag tone={i.e.outcome === "failed" ? "warn" : "info"}>
                    {i.e.outcome === "failed" ? "refused" : "API call"}
                  </Tag>
                  <span>
                    <b>{i.e.event_name}</b> by {i.e.actor ?? "unknown"}
                    {i.e.source_ip ? ` · from ${i.e.source_ip}` : ""}
                    {i.e.error_code ? ` · ${i.e.error_code}` : ""}{" "}
                    <Src s={{ kind: "aws", call: "cloudtrail:LookupEvents" }} />
                  </span>
                  <span>{new Date(i.at).toLocaleString()}</span>
                </li>
              ),
            )}
          </ul>
        )}
      </Card>
    </>
  );
}

export function Relations({ x }: { x: R360 }) {
  const rel = x.relations;
  const list = (
    items: Array<Ref & { depth: number; via: string }>,
    empty: string,
  ) =>
    items.length === 0 ? (
      <p className="dk-note">{empty}</p>
    ) : (
      <ul className="dk-lines aws-timeline">
        {items.map((i) => (
          <li key={`${i.type}:${i.id}`}>
            <Tag tone={i.tone}>{typeLabel(i.type)}</Tag>
            <span>
              <RefLink r={i} />
              <span className="dk-note">
                {" "}
                · {i.depth === 1 ? "direct" : `${i.depth} steps`} ·{" "}
                {i.via.replace(/_/g, " ")}
              </span>
            </span>
          </li>
        ))}
      </ul>
    );
  return (
    <div className="dk-page">
      <div className="dk-row even">
        <Card title="Potential blast radius" tag={<Src s={rel.impactSource} />}>
          {list(rel.impacted, "Nothing OpsX read depends on this resource.")}
          {x.opsx && x.opsx.connections.length > 0 && (
            <>
              <p className="dk-note">OpsX services reached:</p>
              <ul className="dk-lines aws-timeline">
                {x.opsx.connections.map((c) => (
                  <li key={c.connection.id + (c.through ?? "")}>
                    <Tag tone="info">{c.connection.kind}</Tag>
                    <span>
                      {c.connection.name}
                      {c.connection.customer
                        ? ` · ${c.connection.customer}`
                        : ""}
                      {c.through
                        ? ` · through ${c.through}`
                        : " · this resource"}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </Card>
        <Card title="Depends on">
          {list(rel.dependsOn, "No dependency read.")}
        </Card>
      </div>
      <Card
        title="Every relationship read from AWS"
        tag={
          <span className="dk-note">
            with the call and field each came from
          </span>
        }
        wide
      >
        <DataTable
          rows={rel.direct}
          rowKey={(l) =>
            `${l.direction}${l.relation}${l.other.type}${l.other.id}`
          }
          pageSize={40}
          columns={[
            {
              key: "r",
              head: "Relation",
              cell: (l) =>
                l.direction === "out"
                  ? `this ${l.relation.replace(/_/g, " ")}`
                  : `${l.relation.replace(/_/g, " ")} this`,
            },
            {
              key: "o",
              head: "Resource",
              cell: (l) => (
                <>
                  {typeLabel(l.other.type)} <RefLink r={l.other} />
                </>
              ),
            },
            {
              key: "e",
              head: "Evidence",
              cell: (l) => (
                <span className="mono">
                  {l.evidence.call} · {l.evidence.field}
                  {l.evidence.detail ? ` · ${l.evidence.detail}` : ""}
                </span>
              ),
            },
            {
              key: "l",
              head: "Layer",
              cell: (l) =>
                l.layer === "inferred" ? (
                  <Tag tone="unk">inferred</Tag>
                ) : (
                  "configured"
                ),
            },
          ]}
        />
      </Card>
    </div>
  );
}

// AWS Config's own history of this resource (older than OpsX's, when Config records it). Loaded on request: one
// read-only call (config:GetResourceConfigHistory), cached 10 minutes.
function ConfigHistory({ row }: { row: string | null }) {
  const [on, setOn] = useState(false);
  const d = useLoad(
    () =>
      on && row
        ? api.get<{
            state: string;
            why: string | null;
            items: Array<{
              at: string;
              status: string | null;
              config: string | null;
              events: string[];
              changed: string[];
            }>;
          }>(`/aws/resource360/${row}/config-history`)
        : Promise.resolve(null),
    [on, row],
  );
  return (
    <Card
      title="AWS Config history"
      tag={<Src s={{ kind: "aws", call: "config:GetResourceConfigHistory" }} />}
      wide
    >
      {!on ? (
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => setOn(true)}
        >
          Load AWS Config history
        </button>
      ) : d.error ? (
        <ErrorNote error={d.error} />
      ) : !d.data ? (
        <Loading />
      ) : d.data.state !== "complete" ? (
        <Src s={{ kind: "unknown", why: d.data.why ?? d.data.state }} />
      ) : d.data.items.length === 0 ? (
        <p className="dk-note">
          AWS Config has no configuration item for this resource.
        </p>
      ) : (
        <ul className="dk-lines aws-timeline">
          {d.data.items.map((it, i) => (
            <li key={i}>
              <Tag
                tone={
                  it.status === "ResourceDeleted"
                    ? "bad"
                    : it.status === "ResourceDiscovered"
                      ? "ok"
                      : "info"
                }
              >
                {it.status ?? "captured"}
              </Tag>
              <span>
                {it.changed.length
                  ? `Changed: ${it.changed.slice(0, 8).join(", ")}`
                  : i === d.data!.items.length - 1
                    ? "Oldest item read"
                    : "No field changed"}
                {it.config && (
                  <Disclosure
                    title="Configuration as AWS Config recorded it"
                    note="JSON"
                  >
                    <pre className="aws-pre">{it.config}</pre>
                  </Disclosure>
                )}
              </span>
              <span>{new Date(it.at).toLocaleString()}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
