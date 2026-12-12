import { Link } from "react-router-dom";
import { KeyValues } from "../kit";
import { sinceAgo } from "../console/ui";
import { Card, Tag, type DeckTone } from "../console/deck";
import "./aws.css";
import { Explain } from "../app/explain";

// Resource 360°: one page per AWS resource with everything OpsX knows about it. Owner API:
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
  /** Filesystem use measured inside the server by the recovery agent; null without an agent. */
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

