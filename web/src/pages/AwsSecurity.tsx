import { useState } from "react";
import { SecurityInvestigations } from "./AwsInvestigation";
import { Link } from "react-router-dom";
import { api } from "../api";
import { ErrorNote, Loading, useLoad } from "../ui";
import { sinceAgo } from "../console/ui";
import { DataTable, EmptyState, useView, ViewTabs } from "../console/ds";
import { Card, Tag, type DeckTone } from "../console/deck";
import {
  COV,
  ReadGaps,
  ResourceDrawer,
  typeLabel,
  type AccountLite,
} from "./AwsDiscovery";
import { Explain } from "../app/explain";

// Security & IAM (B2): which identities, policies and controls exist, what is configured as exposed, and what AWS's
// own security services found. Every indicator names the AWS configuration it comes from and what it doesn't prove.
// OpsX never claims an identity's effective access from one policy.

interface Indicator {
  id: string;
  severity: "high" | "medium" | "low" | "info";
  title: string;
  resource: {
    row: string;
    type: string;
    id: string;
    name: string;
    region: string;
  } | null;
  evidence: Array<{ source: string; detail: string }>;
  limits: string;
  /** Plain words, class, response and the approved action (server finding-guide.ts, Phase 5 C3). */
  guide?: {
    class: "configuration" | "exposure_path" | "verified" | "unknown";
    plain: string;
    why: string;
    response: string;
    action: null | { kind: "security_group_rules"; label: string };
  };
}
export interface Data {
  indicators: Indicator[];
  findings: Array<{
    row: string;
    type: string;
    region: string;
    title: string;
    source: string;
    severity: string;
    resources: Array<{ type: string | null; id: string | null }>;
    firstSeen: string | null;
    lastSeen: string | null;
  }>;
  identity: {
    account: {
      rootMfa: boolean;
      rootAccessKeys: boolean;
      users: number | null;
      roles: number | null;
      passwordPolicy: Record<string, unknown> | null;
    } | null;
    users: Array<{
      row: string;
      name: string;
      created: string | null;
      groups: string[];
      attached: Array<{ name: string }>;
      inline: string[];
      boundary: string | null;
      console: boolean | null;
      mfa: number | null;
      keys: Array<{
        key: string;
        status: string;
        created: string | null;
      }> | null;
      keyUse: Array<{ key: string; lastUsed: string | null }> | null;
      passwordLastUsed: string | null;
    }>;
    roles: Array<{
      row: string;
      name: string;
      serviceLinked: boolean;
      trusted: string[];
      attached: Array<{ name: string }>;
      inline: string[];
      boundary: string | null;
      lastUsed: string | null;
    }>;
    groups: Array<{
      row: string;
      name: string;
      attached: Array<{ name: string }>;
      members: number;
    }>;
    policies: Array<{
      row: string;
      name: string;
      arn: string;
      attachments: number;
      updated: string | null;
    }>;
  };
  logging: {
    trails: Array<{
      row: string;
      name: string;
      region: string;
      state: string | null;
      multiRegion: boolean;
      logValidation: boolean;
      kms: boolean;
      lastDelivery: string | null;
    }>;
    recorders: Array<{
      row: string;
      region: string;
      state: string | null;
      rules: number;
      nonCompliant: string[];
    }>;
    keys: Array<{
      row: string;
      name: string;
      region: string;
      state: string | null;
      rotation: boolean | null;
    }>;
    waf: Array<{ row: string; name: string; region: string }>;
    buckets: Array<{
      row: string;
      name: string;
      region: string;
      publicByPolicy: boolean;
      blockPublicAcls: boolean;
      ignorePublicAcls: boolean;
      blockPublicPolicy: boolean;
      restrictPublicBuckets: boolean;
      encryption: string | null;
    }>;
    encryption: {
      volumes: number;
      volumesUnencrypted: number;
      databases: number;
      databasesUnencrypted: number;
    };
  };
  changes: Array<{
    key: string;
    at: string;
    source: "opsx_diff" | "cloudtrail";
    sourceLabel: string;
    title: string;
    type: string;
    resource: { row: string | null; id: string; name: string } | null;
    region: string;
    what: string[];
    risk: boolean;
    actor: string | null;
    outcome: string;
    affected: Array<{
      row: string | null;
      type: string;
      id: string;
      name: string;
      how: string;
    }>;
    reaches: Array<{
      name: string;
      kind: string;
      customer: string | null;
      through: string;
    }>;
  }>;
  networkAccess: Array<{
    row: string;
    id: string;
    name: string;
    region: string;
    vpcId: string | null;
    ingress: Array<{
      protocol: string | null;
      from: number | null;
      to: number | null;
      cidrs?: string[];
      ipv6?: string[];
      groups?: Array<{ id: string | null }>;
      descriptions?: string[];
    }>;
    open: string[];
    members: Array<{
      row: string | null;
      type: string;
      id: string;
      name: string;
      how: string;
    }>;
    unused: boolean;
  }>;
  coverage: Array<{
    region: string;
    collector: string;
    title: string;
    state: keyof typeof COV;
    missing_action: string | null;
    note: string | null;
    last_success: string | null;
  }>;
  regions: string[];
}

const SEV: Record<string, [string, DeckTone]> = {
  high: ["High", "bad"],
  critical: ["Critical", "bad"],
  medium: ["Medium", "warn"],
  low: ["Low", "info"],
  info: ["Info", "unk"],
  informational: ["Info", "unk"],
  unknown: ["Unknown", "unk"],
};
const sev = (s: string) => SEV[s.toLowerCase()] ?? SEV.unknown!;
export const SOURCES: Array<[string, string]> = [
  ["iam.authorization", "IAM"],
  ["iam.credentials", "IAM sign-in and keys"],
  ["accessanalyzer.findings", "Access Analyzer"],
  ["securityhub.findings", "Security Hub"],
  ["guardduty.findings", "GuardDuty"],
  ["inspector.findings", "Inspector"],
  ["cloudtrail.trails", "CloudTrail trails"],
  ["config.recorders", "AWS Config"],
  ["kms.keys", "KMS"],
  ["s3.security", "S3 settings"],
];

// What each headline number is built from. A number is shown only for what was read: with no readable input it says
// "Unknown", and with some inputs missing it says so next to the number.
export const EXPOSURE_INPUTS = [
  "ec2.security_groups",
  "ec2.instances",
  "vpc.subnets",
  "vpc.route_tables",
  "vpc.network_acls",
  "ec2.volumes",
  "rds.databases",
  "s3.security",
  "iam.authorization",
  "iam.credentials",
  "cloudtrail.trails",
  "kms.keys",
];
export const FINDING_INPUTS = [
  "securityhub.findings",
  "guardduty.findings",
  "inspector.findings",
  "accessanalyzer.findings",
];
export const VIEW_INPUTS: Record<string, [string, string[]]> = {
  fix: ["The list of what to fix", [...EXPOSURE_INPUTS, ...FINDING_INPUTS]],
  investigations: ["The investigations", [...EXPOSURE_INPUTS, ...FINDING_INPUTS]],
  exposure: ["The indicator list", EXPOSURE_INPUTS],
  findings: ["The findings list", FINDING_INPUTS],
  identities: ["The identity lists", ["iam.authorization", "iam.credentials"]],
  network: [
    "The security group list",
    ["ec2.security_groups", "vpc.network_acls", "ec2.instances"],
  ],
  changes: [
    "The change list",
    [
      "cloudtrail.events",
      "ec2.security_groups",
      "iam.authorization",
      "vpc.network_acls",
    ],
  ],
  logging: [
    "The logging and encryption figures",
    [
      "cloudtrail.trails",
      "config.recorders",
      "kms.keys",
      "wafv2.web_acls",
      "s3.security",
      "ec2.volumes",
      "rds.databases",
    ],
  ],
};
export type Cov = keyof typeof COV;
export function sourceState(x: Data, id: string): Cov {
  const rows = x.coverage.filter((c) => c.collector === id);
  if (!rows.length) return "never";
  for (const s of [
    "denied",
    "failed",
    "not_enabled",
    "partial",
    "not_supported",
  ] as const)
    if (rows.some((r) => r.state === s)) return s;
  return rows.every((r) => r.state === "complete") ? "complete" : "never";
}
export const readable = (s: Cov) => s === "complete" || s === "partial";
// Readable inputs, inputs OpsX is blind to (no permission, failed, never read) and services that aren't on.
export function inputs(x: Data, ids: string[]) {
  const st = ids.map((id) => sourceState(x, id));
  return {
    read: st.filter(readable).length,
    blind: st.filter((s) => s === "denied" || s === "failed" || s === "never")
      .length,
    off: st.filter((s) => s === "not_enabled" || s === "not_supported").length,
    total: ids.length,
  };
}

export function AwsSecurityView({ accounts }: { accounts: AccountLite[] }) {
  const [account, setAccount] = useState(accounts[0]?.id ?? "");
  const [view, setView] = useView([
    "investigations",
    "exposure",
    "findings",
    "identities",
    "network",
    "changes",
    "logging",
  ] as const);
  const [open, setOpen] = useState<string | null>(null);
  const d = useLoad(
    () =>
      account
        ? api.get<Data>(`/aws/security?accountId=${account}`)
        : Promise.resolve(null),
    [account],
  );
  if (!accounts.length)
    return (
      <EmptyState title="No AWS account connected">
        Connect an account in Accounts & Regions.
      </EmptyState>
    );
  const x = d.data;
  const exp = x ? inputs(x, EXPOSURE_INPUTS) : null;
  const fin = x ? inputs(x, FINDING_INPUTS) : null;
  const iam = x ? sourceState(x, "iam.authorization") : "never";
  const trails = x ? sourceState(x, "cloudtrail.trails") : "never";
  const config = x ? sourceState(x, "config.recorders") : "never";
  return (
    <>
      {accounts.length > 1 && (
        <div className="aws-filters">
          <select
            value={account}
            onChange={(e) => setAccount(e.target.value)}
            aria-label="Account"
          >
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </div>
      )}
      <ErrorNote error={d.error} />
      {!x && !d.error && <Loading />}
      {x && (
        <>
          <SourcesLine x={x} />
          <div className="dk-tiles">
            <span className="dk-tile">
              Exposure indicators
              <b>
                {!exp!.read
                  ? "Unknown"
                  : `${x.indicators.filter((i) => i.severity === "high").length} high${exp!.blind ? " at least" : ""}`}
              </b>
              <span>
                {!exp!.read
                  ? "None of the configuration these rules check could be read"
                  : `${x.indicators.filter((i) => i.severity === "medium").length} medium · ${x.indicators.filter((i) => i.severity === "low").length} low · OpsX rules over configuration${exp!.blind ? ` · ${exp!.blind} of ${exp!.total} inputs not read` : ""}`}
              </span>
            </span>
            <span className="dk-tile">
              AWS security findings
              <b>
                {fin!.read
                  ? `${x.findings.filter((f) => ["HIGH", "CRITICAL"].includes(f.severity)).length} high or critical`
                  : fin!.blind
                    ? "Unknown"
                    : "No finding service enabled"}
              </b>
              <span>
                {fin!.read
                  ? `${x.findings.length} active, reported by ${fin!.read} of ${fin!.total} AWS services`
                  : "Security Hub, GuardDuty, Inspector, Access Analyzer"}
                {fin!.blind ? ` · ${fin!.blind} not readable` : ""}
                {fin!.off && fin!.read ? ` · ${fin!.off} not enabled` : ""}
              </span>
            </span>
            <span className="dk-tile">
              Identities
              <b>
                {readable(iam)
                  ? `${x.identity.users.length} users · ${x.identity.roles.filter((r) => !r.serviceLinked).length} roles`
                  : "Unknown"}
              </b>
              <span>
                {!readable(iam)
                  ? `IAM wasn't read (${COV[iam].word.toLowerCase()}): users and roles aren't counted`
                  : readable(sourceState(x, "iam.credentials"))
                    ? `${x.identity.users.filter((u) => u.console && !u.mfa).length} console users without MFA`
                    : "MFA and access keys not read"}
                {x.identity.account
                  ? ` · root MFA ${x.identity.account.rootMfa ? "on" : "off"}`
                  : ""}
              </span>
            </span>
            <span className="dk-tile">
              Audit logging
              <b>
                {!readable(trails)
                  ? "Unknown"
                  : x.logging.trails.some(
                        (t) => t.multiRegion && t.state === "logging",
                      )
                    ? "Multi-Region trail logging"
                    : x.logging.trails.length
                      ? "No multi-Region trail"
                      : "No trail exists"}
              </b>
              <span>
                {!readable(trails)
                  ? `Trails weren't read (${COV[trails].word.toLowerCase()}) · `
                  : ""}
                {x.logging.recorders.some((r) => r.state === "recording")
                  ? "AWS Config recording"
                  : readable(config) || config === "not_enabled"
                    ? "AWS Config not recording"
                    : `AWS Config not read (${COV[config].word.toLowerCase()})`}
              </span>
            </span>
          </div>
          <ViewTabs
            label="Security view"
            value={view}
            onChange={setView}
            options={[
              { key: "investigations", label: "Investigations" },
              {
                key: "exposure",
                label: "Exposure",
                note: exp!.read ? x.indicators.length : "?",
              },
              {
                key: "findings",
                label: "AWS findings",
                note: fin!.read ? x.findings.length : fin!.blind ? "?" : 0,
              },
              { key: "identities", label: "Identities & policies" },
              {
                key: "network",
                label: "Network access",
                note: readable(sourceState(x, "ec2.security_groups"))
                  ? x.networkAccess.length
                  : "?",
              },
              {
                key: "changes",
                label: "Security changes",
                note: x.changes.filter((c) => c.risk).length || undefined,
              },
              { key: "logging", label: "Logging & encryption" },
            ]}
          />
          <ReadGaps
            what={VIEW_INPUTS[view][0]}
            gaps={x.coverage.filter(
              (c) =>
                VIEW_INPUTS[view][1].includes(c.collector) &&
                !readable(c.state),
            )}
          />
          {view === "investigations" ? (
            <SecurityInvestigations account={account} />
          ) : view === "exposure" ? (
            exp!.read ? (
              <Exposure items={x.indicators} onOpen={setOpen} />
            ) : (
              <EmptyState title="Exposure unknown">
                None of the configuration these rules check could be read, so
                OpsX can't say whether anything is exposed.
              </EmptyState>
            )
          ) : view === "findings" ? (
            <Findings x={x} onOpen={setOpen} />
          ) : view === "network" ? (
            readable(sourceState(x, "ec2.security_groups")) ? (
              <NetworkAccess x={x} onOpen={setOpen} />
            ) : (
              <EmptyState title="Network access unknown">
                Security groups weren't read (
                {COV[sourceState(x, "ec2.security_groups")].word.toLowerCase()}
                ), so OpsX shows no rules rather than an empty list. It needs
                ec2:DescribeSecurityGroups.
              </EmptyState>
            )
          ) : view === "changes" ? (
            <SecurityChanges x={x} />
          ) : view === "identities" ? (
            readable(iam) ? (
              <Identities x={x} onOpen={setOpen} />
            ) : (
              <EmptyState title="Identities unknown">
                IAM wasn't read ({COV[iam].word.toLowerCase()}), so OpsX shows
                no users, roles, groups or policies rather than an empty list.
                It needs iam:GetAccountAuthorizationDetails.
              </EmptyState>
            )
          ) : (
            <Logging x={x} onOpen={setOpen} />
          )}
        </>
      )}
      {open && (
        <ResourceDrawer
          id={open}
          onClose={() => setOpen(null)}
          onOpen={setOpen}
        />
      )}
    </>
  );
}

// Which security sources OpsX could read: a source without permission or not enabled is named, never shown as clean.
function SourcesLine({ x }: { x: Data }) {
  const state = (id: string) => sourceState(x, id);
  return (
    <p className="aws-topo-fresh" style={{ flexWrap: "wrap" }}>
      {SOURCES.map(([id, label]) => {
        const s = state(id);
        return (
          <span
            key={id}
            title={COV[s].means}
            style={{
              display: "inline-flex",
              gap: 4,
              alignItems: "center",
              marginRight: 10,
            }}
          >
            <Tag tone={COV[s].tone}>{COV[s].word}</Tag> {label}
          </span>
        );
      })}
      <Link to="/aws/accounts?view=accounts">Coverage details</Link>
    </p>
  );
}

export function Exposure({
  items,
  onOpen,
}: {
  items: Indicator[];
  onOpen: (row: string) => void;
}) {
  if (!items.length)
    return (
      <EmptyState title="No indicator">
        No rule matched what OpsX read. Sources that couldn't be read are named
        above: they aren't counted as clean.
      </EmptyState>
    );
  return (
    <Card
      title="Exposure and hygiene"
      tag={
        <span className="dk-note">
          OpsX rules over AWS configuration · each with its evidence
        </span>
      }
      wide
    >
      <ul className="dk-lines aws-timeline">
        {items.map((i) => (
          <li key={i.id}>
            <Tag tone={sev(i.severity)[1]}>{sev(i.severity)[0]}</Tag>
            <span>
              <b>{i.title}</b>
              {i.resource && (
                <>
                  {" · "}
                  <button
                    type="button"
                    className="aws-link"
                    onClick={() => onOpen(i.resource!.row)}
                  >
                    {typeLabel(i.resource.type)} {i.resource.name}
                  </button>
                  <span className="dk-note"> · {i.resource.region}</span>
                </>
              )}
              <span className="dk-note" style={{ display: "block" }}>
                {i.evidence.map((e, k) => (
                  <span key={k} style={{ display: "block" }}>
                    <span className="mono">{e.source}</span>: {e.detail}
                  </span>
                ))}
                <em>Doesn't prove: {i.limits}</em>
              </span>
            </span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

export function Findings({ x, onOpen }: { x: Data; onOpen: (row: string) => void }) {
  if (!x.findings.length)
    return (
      <EmptyState title="No active finding read">
        Either the enabled services report nothing at medium or above, or a
        service isn't enabled or readable (see the sources line above). OpsX
        never enables Security Hub, GuardDuty, Inspector or Access Analyzer.
      </EmptyState>
    );
  return (
    <DataTable
      rows={x.findings}
      rowKey={(f) => f.row}
      onRow={(f) => onOpen(f.row)}
      pageSize={25}
      quick={{
        label: "Source",
        get: (f) => f.source,
        options: [...new Set(x.findings.map((f) => f.source))].map((s) => ({
          value: s,
          label: s,
        })),
      }}
      filters={[{ key: "sev", label: "Severity", get: (f) => f.severity }]}
      columns={[
        {
          key: "s",
          head: "Severity",
          cell: (f) => (
            <Tag tone={sev(f.severity)[1]}>{sev(f.severity)[0]}</Tag>
          ),
          sort: (f) =>
            ["CRITICAL", "HIGH", "MEDIUM", "LOW"].indexOf(f.severity),
        },
        {
          key: "t",
          head: "Finding",
          cell: (f) => f.title,
          sort: (f) => f.title,
        },
        { key: "src", head: "Source", cell: (f) => f.source },
        {
          key: "r",
          head: "Resource",
          cell: (f) => (
            <span className="mono">
              {f.resources
                .map((r) => r.id)
                .filter(Boolean)
                .slice(0, 2)
                .join(", ") || "—"}
            </span>
          ),
        },
        { key: "reg", head: "Region", cell: (f) => f.region },
        {
          key: "l",
          head: "Last seen",
          cell: (f) => (f.lastSeen ? sinceAgo(f.lastSeen) : "—"),
          sort: (f) => f.lastSeen ?? "",
        },
      ]}
    />
  );
}

export function Identities({ x, onOpen }: { x: Data; onOpen: (row: string) => void }) {
  const [tab, setTab] = useState<"users" | "roles" | "groups" | "policies">(
    "users",
  );
  const id = x.identity;
  const keyAge = (iso: string | null) =>
    iso ? `${Math.floor((Date.now() - Date.parse(iso)) / 86_400_000)} d` : "—";
  return (
    <>
      <p className="dk-note"><Explain>{"Attached policies are shown as written. OpsX doesn't compute effective access: SCPs, permission boundaries, resource policies, session policies and explicit denies all change it. Open a policy for its document."}</Explain></p>
      {id.account && (
        <div className="dk-tiles">
          <span className="dk-tile">
            Root user<b>MFA {id.account.rootMfa ? "on" : "off"}</b>
            <span>
              {id.account.rootAccessKeys ? "has access keys" : "no access keys"}
            </span>
          </span>
          <span className="dk-tile">
            Password policy
            <b>
              {id.account.passwordPolicy
                ? `min ${String(id.account.passwordPolicy.minLength ?? "?")} characters`
                : "none set"}
            </b>
          </span>
        </div>
      )}
      <div
        className="seg"
        role="tablist"
        aria-label="Identity type"
        style={{ margin: "8px 0" }}
      >
        {(["users", "roles", "groups", "policies"] as const).map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={tab === t}
            className={tab === t ? "active" : undefined}
            onClick={() => setTab(t)}
          >
            {t[0]!.toUpperCase() + t.slice(1)}{" "}
            <span className="count">{id[t].length}</span>
          </button>
        ))}
      </div>
      {tab === "users" ? (
        <DataTable
          rows={id.users}
          rowKey={(u) => u.row}
          onRow={(u) => onOpen(u.row)}
          columns={[
            {
              key: "n",
              head: "User",
              cell: (u) => u.name,
              sort: (u) => u.name,
            },
            {
              key: "c",
              head: "Console",
              cell: (u) =>
                u.console === null ? (
                  "—"
                ) : u.console ? (
                  u.mfa ? (
                    "yes · MFA"
                  ) : (
                    <Tag tone="warn">yes · no MFA</Tag>
                  )
                ) : (
                  "no"
                ),
            },
            {
              key: "k",
              head: "Access keys",
              cell: (u) =>
                u.keys === null
                  ? "not read"
                  : u.keys
                      .filter((k) => k.status === "Active")
                      .map(
                        (k) =>
                          `${k.key} (${keyAge(k.created)}, used ${(u.keyUse ?? []).find((x) => x.key === k.key)?.lastUsed ? sinceAgo((u.keyUse ?? []).find((x) => x.key === k.key)!.lastUsed!) : "never"})`,
                      )
                      .join("; ") || "none",
            },
            {
              key: "g",
              head: "Groups",
              cell: (u) => (u.groups ?? []).join(", ") || "—",
            },
            {
              key: "p",
              head: "Policies attached",
              cell: (u) =>
                [
                  ...(u.attached ?? []).map((p) => p.name),
                  ...(u.inline ?? []).map((p) => `${p} (inline)`),
                ].join(", ") || "—",
            },
          ]}
        />
      ) : tab === "roles" ? (
        <DataTable
          rows={id.roles}
          rowKey={(r) => r.row}
          onRow={(r) => onOpen(r.row)}
          filters={[
            {
              key: "sl",
              label: "Kind",
              get: (r) => (r.serviceLinked ? "service-linked" : "role"),
              options: [
                { value: "role", label: "Roles" },
                { value: "service-linked", label: "Service-linked" },
              ],
            },
          ]}
          columns={[
            {
              key: "n",
              head: "Role",
              cell: (r) => r.name,
              sort: (r) => r.name,
            },
            {
              key: "t",
              head: "Can be assumed by (trust policy)",
              // Plain text, so the shared table wraps a long list at its commas and keeps the role name readable.
              cell: (r) =>
                [...(r.trusted ?? []).slice(0, 3), ...((r.trusted?.length ?? 0) > 3 ? [`+${r.trusted!.length - 3} more`] : [])].join(", ") || "—",
            },
            {
              key: "p",
              head: "Policies attached",
              cell: (r) =>
                [
                  ...(r.attached ?? []).map((p) => p.name),
                  ...(r.inline ?? []).map((p) => `${p} (inline)`),
                ].join(", ") || "—",
            },
            {
              key: "l",
              head: "Last used",
              cell: (r) =>
                r.lastUsed ? sinceAgo(r.lastUsed) : "never / unknown",
              sort: (r) => r.lastUsed ?? "",
            },
          ]}
        />
      ) : tab === "groups" ? (
        <DataTable
          rows={id.groups}
          rowKey={(g) => g.row}
          onRow={(g) => onOpen(g.row)}
          columns={[
            { key: "n", head: "Group", cell: (g) => g.name },
            { key: "m", head: "Users", align: "right", cell: (g) => g.members },
            {
              key: "p",
              head: "Policies attached",
              cell: (g) =>
                (g.attached ?? []).map((p) => p.name).join(", ") || "—",
            },
          ]}
        />
      ) : (
        <DataTable
          rows={id.policies}
          rowKey={(p) => p.row}
          onRow={(p) => onOpen(p.row)}
          columns={[
            {
              key: "n",
              head: "Customer managed policy",
              cell: (p) => p.name,
              sort: (p) => p.name,
            },
            {
              key: "a",
              head: "Attached to",
              align: "right",
              cell: (p) => p.attachments,
              sort: (p) => p.attachments,
            },
            {
              key: "u",
              head: "Updated",
              cell: (p) => (p.updated ? sinceAgo(p.updated) : "—"),
            },
          ]}
        />
      )}
    </>
  );
}

export function Logging({ x, onOpen }: { x: Data; onOpen: (row: string) => void }) {
  const l = x.logging;
  return (
    <div className="dk-page">
      <Card title="CloudTrail trails">
        {l.trails.length ? (
          <ul className="dk-lines aws-timeline">
            {l.trails.map((t) => (
              <li key={t.row}>
                <Tag tone={t.state === "logging" ? "ok" : "bad"}>
                  {t.state ?? "unknown"}
                </Tag>
                <span>
                  <button
                    type="button"
                    className="aws-link"
                    onClick={() => onOpen(t.row)}
                  >
                    {t.name}
                  </button>
                  <span className="dk-note">
                    {" "}
                    ·{" "}
                    {t.multiRegion
                      ? "multi-Region"
                      : `single Region (${t.region})`}{" "}
                    · log validation {t.logValidation ? "on" : "off"} ·{" "}
                    {t.kms ? "KMS encrypted" : "S3 default encryption"}
                    {t.lastDelivery
                      ? ` · last delivery ${sinceAgo(t.lastDelivery)}`
                      : ""}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="dk-note">
            No trail read. Event history (90 days) is still read for Changes &
            History.
          </p>
        )}
      </Card>
      <Card title="AWS Config">
        {l.recorders.length ? (
          <ul className="dk-lines aws-timeline">
            {l.recorders.map((r) => (
              <li key={r.row}>
                <Tag tone={r.state === "recording" ? "ok" : "warn"}>
                  {r.state}
                </Tag>
                <span>
                  {r.region} · {r.rules} rules · {r.nonCompliant.length}{" "}
                  non-compliant
                  {r.nonCompliant.length ? (
                    <span className="dk-note" style={{ display: "block" }}>
                      {r.nonCompliant.slice(0, 8).join(", ")}
                    </span>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="dk-note">
            AWS Config isn't recording or wasn't readable. OpsX never turns it
            on (it is paid).
          </p>
        )}
      </Card>
      <Card title="Encryption at rest">
        <ul className="dk-lines">
          <li>
            <span>EBS volumes</span>
            <span>
              {l.encryption.volumes - l.encryption.volumesUnencrypted} of{" "}
              {l.encryption.volumes} encrypted
            </span>
          </li>
          <li>
            <span>RDS databases</span>
            <span>
              {l.encryption.databases - l.encryption.databasesUnencrypted} of{" "}
              {l.encryption.databases} encrypted
            </span>
          </li>
          <li>
            <span>Customer managed KMS keys</span>
            <span>
              {l.keys.length} ·{" "}
              {l.keys.filter((k) => k.rotation === false).length} without
              automatic rotation
            </span>
          </li>
          <li>
            <span>WAF web ACLs (Regional)</span>
            <span>{l.waf.length}</span>
          </li>
        </ul>
      </Card>
      <Card title="S3 bucket access settings" wide>
        <DataTable
          rows={l.buckets}
          rowKey={(b) => b.row}
          onRow={(b) => onOpen(b.row)}
          empty={<p className="dk-note">No bucket settings read.</p>}
          columns={[
            {
              key: "n",
              head: "Bucket",
              cell: (b) => b.name,
              sort: (b) => b.name,
            },
            { key: "r", head: "Region", cell: (b) => b.region },
            {
              key: "p",
              head: "Public by policy",
              cell: (b) =>
                b.publicByPolicy ? <Tag tone="bad">yes</Tag> : "no",
            },
            {
              key: "b",
              head: "Public access block",
              cell: (b) =>
                b.blockPublicAcls &&
                b.ignorePublicAcls &&
                b.blockPublicPolicy &&
                b.restrictPublicBuckets ? (
                  "all four on"
                ) : (
                  <Tag tone="warn">partly off</Tag>
                ),
            },
            {
              key: "e",
              head: "Default encryption",
              cell: (b) => b.encryption ?? "none read",
            },
          ]}
        />
      </Card>
    </div>
  );
}

// Every security group: who can reach it (its inbound rules) and what uses it. Rules are configuration, not traffic.
export function NetworkAccess({
  x,
  onOpen,
}: {
  x: Data;
  onOpen: (row: string) => void;
}) {
  const ports = (r: Data["networkAccess"][number]["ingress"][number]) =>
    r.protocol === "all"
      ? "all traffic"
      : `${String(r.protocol).toUpperCase()} ${r.from === r.to ? r.from : `${r.from}–${r.to}`}`;
  const peers = (r: Data["networkAccess"][number]["ingress"][number]) =>
    [
      ...(r.cidrs ?? []),
      ...(r.ipv6 ?? []),
      ...(r.groups ?? []).map((g) => g.id ?? "group"),
    ].join(", ") || "—";
  return (
    <DataTable
      rows={x.networkAccess}
      rowKey={(g) => g.row}
      onRow={(g) => onOpen(g.row)}
      rowLabel={(g) => g.name}
      search={(g) =>
        `${g.name} ${g.id} ${g.members.map((m) => m.name).join(" ")}`
      }
      searchLabel="Search group or member"
      pageSize={25}
      columns={[
        {
          key: "g",
          head: "Security group",
          cell: (g) => (
            <>
              <b>{g.name}</b> <span className="mono dk-note">{g.id}</span>
              <span className="dk-note" style={{ display: "block" }}>
                {g.region}
                {g.vpcId ? ` · ${g.vpcId}` : ""}
              </span>
            </>
          ),
          sort: (g) => g.name,
        },
        {
          key: "i",
          head: "Inbound (who can connect)",
          cell: (g) =>
            g.ingress.length === 0 ? (
              <span className="dk-note">no inbound rule</span>
            ) : (
              <span style={{ display: "grid", gap: 2 }}>
                {g.ingress.slice(0, 6).map((r, i) => {
                  const open =
                    (r.cidrs ?? []).includes("0.0.0.0/0") ||
                    (r.ipv6 ?? []).includes("::/0");
                  return (
                    <span key={i}>
                      {open ? (
                        <Tag tone="warn">{ports(r)} from anywhere</Tag>
                      ) : (
                        <span className="mono">
                          {ports(r)} ← {peers(r)}
                        </span>
                      )}
                    </span>
                  );
                })}
                {g.ingress.length > 6 && (
                  <span className="dk-note">+{g.ingress.length - 6} more</span>
                )}
              </span>
            ),
        },
        {
          key: "m",
          head: "Used by",
          cell: (g) =>
            g.unused ? (
              <span className="dk-note">nothing OpsX read uses it</span>
            ) : (
              <span style={{ display: "grid", gap: 2 }}>
                {g.members.slice(0, 5).map((m) => (
                  <span key={`${m.type}${m.id}`}>
                    {m.row ? (
                      <Link to={`/aws/resource/${m.row}`}>{m.name}</Link>
                    ) : (
                      m.name
                    )}{" "}
                    <span className="dk-note">{typeLabel(m.type)}</span>
                  </span>
                ))}
                {g.members.length > 5 && (
                  <span className="dk-note">+{g.members.length - 5} more</span>
                )}
              </span>
            ),
          sort: (g) => g.members.length,
        },
      ]}
    />
  );
}

// Changes to access, identity, encryption and audit logging, with what each one affects. The change is AWS's (a
// configuration difference between reads, or a CloudTrail call); the impact is OpsX analysis over relationships.
export function SecurityChanges({ x }: { x: Data }) {
  if (!x.changes.length)
    return (
      <EmptyState title="No security change in 30 days">
        No configuration difference on a security control and no
        security-related CloudTrail write event in the last 30 days. Sources
        that couldn't be read are named above: they aren't counted as "no
        change".
      </EmptyState>
    );
  return (
    <Card
      title="Security changes, newest first"
      tag={<span className="dk-note">last 30 days</span>}
      wide
    >
      <ul className="dk-lines aws-timeline">
        {x.changes.map((c) => (
          <li key={c.key}>
            <Tag
              tone={c.risk ? "bad" : c.outcome === "failed" ? "warn" : "info"}
            >
              {c.risk
                ? "Weakens a control"
                : c.source === "cloudtrail"
                  ? c.outcome === "failed"
                    ? "Refused call"
                    : "API call"
                  : "Config change"}
            </Tag>
            <span>
              <b>{c.title}</b>
              {c.resource && (
                <>
                  {" · "}
                  {c.resource.row ? (
                    <Link to={`/aws/resource/${c.resource.row}`}>
                      {c.resource.name}
                    </Link>
                  ) : (
                    c.resource.name
                  )}{" "}
                  <span className="dk-note">{typeLabel(c.type)}</span>
                </>
              )}
              {c.actor && <span className="dk-note"> · by {c.actor}</span>}
              {c.what.map((w) => (
                <span key={w} className="dk-note" style={{ display: "block" }}>
                  {w}
                </span>
              ))}
              <span className="dk-note" style={{ display: "block" }}>
                <span
                  className={
                    c.source === "cloudtrail"
                      ? "aws-src aws-src-aws"
                      : "aws-src aws-src-opsx"
                  }
                >
                  {c.sourceLabel}
                </span>
                {c.affected.length > 0 && (
                  <>
                    {" "}
                    Affects {c.affected.length}:{" "}
                    {c.affected
                      .slice(0, 4)
                      .map((a) => a.name)
                      .join(", ")}
                    {c.affected.length > 4 ? "…" : ""}{" "}
                    <span className="aws-src aws-src-opsx">OpsX analysis</span>
                  </>
                )}
                {c.reaches.length > 0 && (
                  <>
                    {" "}
                    · OpsX services behind them:{" "}
                    {c.reaches
                      .map(
                        (r) =>
                          `${r.name}${r.customer ? ` (${r.customer})` : ""}`,
                      )
                      .join(", ")}
                  </>
                )}
              </span>
            </span>
            <span>{new Date(c.at).toLocaleString()}</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}
