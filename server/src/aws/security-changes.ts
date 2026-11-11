import { opsxMatches, type OpsxContext } from "./resource360";
import type { Link, Row } from "./topology";

// Security configuration changes and their resource impact (plan §14 priority 5). Pure. A change is an AWS fact
// (OpsX saw the configuration differ between reads, or CloudTrail recorded the API call); its impact is OpsX analysis
// over discovered relationships: which resources use the changed control, and which OpsX services they back.

export const SECURITY_TYPES = new Set([
  "security_group",
  "network_acl",
  "route_table",
  "internet_gateway",
  "iam_role",
  "iam_user",
  "iam_group",
  "iam_policy",
  "iam_account",
  "iam_credentials",
  "kms_key",
  "s3_bucket_security",
  "cloudtrail_trail",
  "config_recorder",
  "waf_web_acl",
]);

// CloudTrail write events that change access, identity, encryption or audit logging.
export const SECURITY_EVENT =
  /^(Authorize|Revoke)SecurityGroup|^(Create|Delete|Replace)NetworkAcl|NetworkAclEntry|^(Create|Delete|Replace)Route$|^(Attach|Detach)(Role|User|Group)Policy$|^(Put|Delete)(Role|User|Group)Policy$|^(Create|Delete)Policy(Version)?$|^SetDefaultPolicyVersion$|^UpdateAssumeRolePolicy$|^(Create|Delete|Update)AccessKey$|^(Create|Update|Delete)LoginProfile$|^(Deactivate|Delete|Enable)(Virtual)?MFADevice$|^(Create|Delete)(User|Role)$|^(Add|Remove)(User|Role)(To|From)(Group|InstanceProfile)$|^(StopLogging|StartLogging|DeleteTrail|UpdateTrail|PutEventSelectors)$|^(Stop|Delete)ConfigurationRecorder$|^(DisableKey|ScheduleKeyDeletion|DisableKeyRotation|PutKeyPolicy)$|^(Put|Delete)Bucket(Policy|Acl|Encryption)$|^(Put|Delete)PublicAccessBlock$|^(DisableSecurityHub|DeleteDetector|UpdateDetector|DisableOrganizationAdminAccount)$|^AssociateIamInstanceProfile$|^ReplaceIamInstanceProfileAssociation$/;

interface RuleLike {
  protocol: string | null;
  from: number | null;
  to: number | null;
  cidrs?: string[];
  ipv6?: string[];
}
const ruleKey = (r: RuleLike) =>
  `${r.protocol}|${r.from}|${r.to}|${[...(r.cidrs ?? []), ...(r.ipv6 ?? [])].sort().join(",")}`;
const ports = (r: RuleLike) =>
  r.protocol === "all"
    ? "all traffic"
    : `${String(r.protocol).toUpperCase()} ${r.from === r.to ? r.from : `${r.from}–${r.to}`}`;
const isOpen = (r: RuleLike) =>
  (r.cidrs ?? []).includes("0.0.0.0/0") || (r.ipv6 ?? []).includes("::/0");

// What changed in a security group's rules, in words, from the before / after OpsX read.
export function ruleDelta(
  before: any,
  after: any,
): Array<{ text: string; risk: boolean }> {
  const out: Array<{ text: string; risk: boolean }> = [];
  for (const dir of ["ingress", "egress"] as const) {
    const b: RuleLike[] = before?.config?.[dir] ?? before?.[dir] ?? [];
    const a: RuleLike[] = after?.config?.[dir] ?? after?.[dir] ?? [];
    const bk = new Set(b.map(ruleKey));
    const ak = new Set(a.map(ruleKey));
    for (const r of a.filter((x) => !bk.has(ruleKey(x))))
      out.push({
        text: `${dir === "ingress" ? "Inbound" : "Outbound"} rule added: ${ports(r)} from ${[...(r.cidrs ?? []), ...(r.ipv6 ?? [])].join(", ") || "a group"}`,
        risk: dir === "ingress" && isOpen(r),
      });
    for (const r of b.filter((x) => !ak.has(ruleKey(x))))
      out.push({
        text: `${dir === "ingress" ? "Inbound" : "Outbound"} rule removed: ${ports(r)} from ${[...(r.cidrs ?? []), ...(r.ipv6 ?? [])].join(", ") || "a group"}`,
        risk: false,
      });
  }
  return out;
}

export interface Affected {
  row: string | null;
  type: string;
  id: string;
  name: string;
  how: string;
}

// The resources a security control applies to, from discovered relationships and configuration.
export function affectedBy(
  type: string,
  id: string,
  rows: Row[],
  links: Link[],
): Affected[] {
  const find = (t: string, i: string) =>
    rows.find((r) => r.type === t && r.resource_id === i);
  const a = (
    r: Row | undefined,
    t: string,
    i: string,
    how: string,
  ): Affected => ({
    row: r?.id || null,
    type: t,
    id: i,
    name: r?.name || i,
    how,
  });
  const inSubnets = (subnets: string[], how: string) =>
    rows
      .filter(
        (r) => r.type === "ec2_instance" && subnets.includes(r.config.subnetId),
      )
      .map((r) => a(r, r.type, r.resource_id, how));
  switch (type) {
    case "security_group":
      return links
        .filter(
          (l) =>
            l.relation === "uses" &&
            l.to_type === "security_group" &&
            l.to_id === id &&
            l.from_type !== "network_interface",
        )
        .map((l) =>
          a(
            find(l.from_type, l.from_id),
            l.from_type,
            l.from_id,
            `uses this group (${l.evidence.call})`,
          ),
        );
    case "network_acl": {
      const n = find("network_acl", id);
      return inSubnets(
        n?.config.subnets ?? [],
        "in a subnet this network ACL governs (ec2:DescribeNetworkAcls Associations)",
      );
    }
    case "route_table": {
      const t = find("route_table", id);
      const subnets: string[] = t?.config.main
        ? rows
            .filter(
              (s) =>
                s.type === "subnet" &&
                s.config.vpcId === t.config.vpcId &&
                !rows.some(
                  (o) =>
                    o.type === "route_table" &&
                    (o.config.subnets ?? []).includes(s.resource_id),
                ),
            )
            .map((s) => s.resource_id)
        : (t?.config.subnets ?? []);
      return inSubnets(subnets, "in a subnet that uses this route table");
    }
    case "iam_role": {
      const role =
        find("iam_role", id) ??
        rows.find((r) => r.type === "iam_role" && r.name === id);
      const profiles: string[] = role?.config.instanceProfiles ?? [];
      return rows
        .filter(
          (r) =>
            r.type === "ec2_instance" && profiles.includes(r.config.iamProfile),
        )
        .map((r) =>
          a(r, r.type, r.resource_id, "runs with this role (instance profile)"),
        );
    }
    case "iam_policy":
      return links
        .filter(
          (l) =>
            l.relation === "uses" &&
            l.to_type === "iam_policy" &&
            l.to_id === id,
        )
        .map((l) =>
          a(
            find(l.from_type, l.from_id),
            l.from_type,
            l.from_id,
            "has this policy attached",
          ),
        );
    case "kms_key": {
      const k = find("kms_key", id);
      return rows
        .filter(
          (r) =>
            (r.type === "ebs_volume" || r.type === "rds_instance") &&
            r.config.kmsKey &&
            (r.config.kmsKey === k?.config.arn ||
              String(r.config.kmsKey).endsWith(id)),
        )
        .map((r) => a(r, r.type, r.resource_id, "encrypted with this key"));
    }
    case "s3_bucket_security":
      return [a(find("s3_bucket", id), "s3_bucket", id, "the bucket itself")];
    default:
      return [];
  }
}

export function securityChanges(input: {
  changes: Array<{
    id: string;
    type: string;
    resource_id: string;
    name: string | null;
    kind: string;
    at: string;
    region: string;
    fields: string[] | null;
    before: any;
    after: any;
    row_id: string | null;
  }>;
  events: Array<{
    event_id: string;
    event_time: string;
    event_name: string;
    event_source: string;
    actor: string | null;
    outcome: string;
    error_code: string | null;
    resources: Array<{ type?: string; name: string }>;
    region: string;
  }>;
  rows: Row[];
  links: Link[];
  opsx?: OpsxContext;
}) {
  const reach = (affected: Affected[]) => {
    if (!input.opsx) return [];
    const seen = new Map<
      string,
      { name: string; kind: string; customer: string | null; through: string }
    >();
    for (const x of affected) {
      const inst =
        x.type === "ec2_instance"
          ? input.rows.find(
              (r) => r.type === "ec2_instance" && r.resource_id === x.id,
            )
          : undefined;
      if (!inst) continue;
      for (const m of opsxMatches(inst, input.rows, input.opsx))
        seen.set(m.connection.id, {
          name: m.connection.name,
          kind: m.connection.kind,
          customer: m.connection.customer,
          through: x.name,
        });
    }
    return [...seen.values()];
  };
  const fromChanges = input.changes
    .filter((c) => SECURITY_TYPES.has(c.type))
    .map((c) => {
      const affected = affectedBy(
        c.type,
        c.resource_id,
        input.rows,
        input.links,
      );
      const delta =
        c.type === "security_group" && c.kind === "changed"
          ? ruleDelta(c.before, c.after)
          : [];
      return {
        key: `c${c.id}`,
        at: c.at,
        source: "opsx_diff" as const,
        sourceLabel: "Configuration difference between two AWS reads",
        title: `${c.name || c.resource_id}: ${c.kind}`,
        type: c.type,
        resource: {
          row: c.row_id,
          id: c.resource_id,
          name: c.name || c.resource_id,
        },
        region: c.region,
        what: delta.length
          ? delta.map((d) => d.text)
          : (c.fields ?? []).slice(0, 8),
        risk: delta.some((d) => d.risk),
        actor: null as string | null,
        outcome: "success",
        affected,
        reaches: reach(affected),
      };
    });
  const fromEvents = input.events
    .filter((e) => SECURITY_EVENT.test(e.event_name))
    .map((e) => {
      const named = e.resources
        .map((r) =>
          input.rows.find(
            (x) =>
              SECURITY_TYPES.has(x.type) &&
              (x.resource_id === r.name ||
                x.resource_id === r.name.split("/").pop() ||
                x.name === r.name),
          ),
        )
        .filter((x): x is Row => !!x);
      const affected = named.flatMap((n) =>
        affectedBy(n.type, n.resource_id, input.rows, input.links),
      );
      return {
        key: `e${e.event_id}`,
        at: e.event_time,
        source: "cloudtrail" as const,
        sourceLabel: "CloudTrail write event (cloudtrail:LookupEvents)",
        title: `${e.event_name}${e.outcome === "failed" ? " (refused)" : ""}`,
        type: named[0]?.type ?? e.event_source.split(".")[0] ?? "",
        resource: named[0]
          ? {
              row: named[0].id || null,
              id: named[0].resource_id,
              name: named[0].name || named[0].resource_id,
            }
          : e.resources[0]
            ? { row: null, id: e.resources[0].name, name: e.resources[0].name }
            : null,
        region: e.region,
        what: e.error_code ? [e.error_code] : [],
        risk:
          /^(StopLogging|DeleteTrail|Stop|DeleteConfigurationRecorder|DisableKey|ScheduleKeyDeletion|DeletePublicAccessBlock|DisableSecurityHub|DeleteDetector|CreateAccessKey|Deactivate)/.test(
            e.event_name,
          ) && e.outcome === "success",
        actor: e.actor,
        outcome: e.outcome,
        affected,
        reaches: reach(affected),
      };
    });
  return [...fromChanges, ...fromEvents].sort((a, b) =>
    String(b.at).localeCompare(String(a.at)),
  );
}

// Network access: every security group with its rules, what uses it, and whether it opens anything to the internet.
export function networkAccess(rows: Row[], links: Link[]) {
  return rows
    .filter((r) => r.type === "security_group")
    .map((g) => {
      const members = affectedBy("security_group", g.resource_id, rows, links);
      const ingress: RuleLike[] = g.config.ingress ?? [];
      return {
        row: g.id,
        id: g.resource_id,
        name: g.name || g.resource_id,
        region: g.region,
        vpcId: g.config.vpcId ?? null,
        ingress,
        egress: g.config.egress ?? [],
        open: ingress.filter(isOpen).map(ports),
        members,
        unused: members.length === 0,
      };
    })
    .sort(
      (a, b) =>
        b.open.length - a.open.length || b.members.length - a.members.length,
    );
}
