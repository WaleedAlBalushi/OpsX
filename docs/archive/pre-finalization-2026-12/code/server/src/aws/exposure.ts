import {
  portText,
  routeTableOf,
  tierOf,
  type Row,
  type Unread,
} from "./topology";
import { guideFor, type Guide } from "./finding-guide";

// B2 exposure and hygiene indicators (plan §8.2). Deterministic rules over what OpsX read from AWS. Each indicator
// cites the exact configuration it comes from and says what it does NOT prove. No indicator claims effective access,
// exploitation or traffic: "configured as reachable" needs public address + route + NACL + security group together,
// and still says nothing about the host itself.

export type Severity = "high" | "medium" | "low" | "info";
export interface Indicator {
  id: string;
  severity: Severity;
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
  guide?: Guide;
}

const OPEN = (r: { cidrs?: string[]; ipv6?: string[] }) =>
  (r.cidrs ?? []).includes("0.0.0.0/0") || (r.ipv6 ?? []).includes("::/0");
const SENSITIVE = new Set([
  22, 3389, 3306, 5432, 1433, 1521, 27017, 6379, 9200, 8089, 2049, 445, 23,
]);
const covers = (
  r: { protocol: string | null; from: number | null; to: number | null },
  port: number,
) =>
  r.protocol === "all" ||
  (r.from !== null && r.to !== null && port >= r.from && port <= r.to);
const res = (r: Row) => ({
  row: r.id,
  type: r.type,
  id: r.resource_id,
  name: r.name || r.resource_id,
  region: r.region,
});
const DAY = 86_400_000;

// Does the subnet's network ACL let inbound traffic from anywhere reach this port? First matching rule wins.
export function naclAllows(
  acl: Row | undefined,
  port: number,
  protocol: string | null,
): boolean | null {
  if (!acl) return null;
  const entries: Array<{
    rule: number | null;
    egress: boolean;
    action: string | null;
    protocol: string | null;
    cidr: string | null;
    from: number | null;
    to: number | null;
  }> = acl.config.entries ?? [];
  for (const e of entries
    .filter((x) => !x.egress)
    .sort((a, b) => (a.rule ?? 0) - (b.rule ?? 0))) {
    if (e.cidr !== "0.0.0.0/0" && e.cidr !== "::/0") continue;
    const protoOk =
      e.protocol === "all" ||
      e.protocol === "-1" ||
      e.protocol === protocol ||
      (protocol === "tcp" && e.protocol === "6") ||
      (protocol === "udp" && e.protocol === "17");
    const portOk =
      e.from === null || (port >= e.from && port <= (e.to ?? e.from));
    if (protoOk && portOk) return e.action === "allow";
  }
  return false;
}

export function indicators(
  rows: Row[],
  now = Date.now(),
  unread?: Unread,
): Indicator[] {
  const by = (t: string) => rows.filter((r) => r.type === t);
  const out: Indicator[] = [];
  const sgs = new Map(by("security_group").map((g) => [g.resource_id, g]));
  const subnets = new Map(by("subnet").map((s) => [s.resource_id, s]));
  const tables = by("route_table");
  const acls = by("network_acl");

  // 1. Security groups open to the internet.
  for (const g of sgs.values()) {
    const open = (g.config.ingress ?? []).filter(OPEN);
    if (!open.length) continue;
    const sensitive = open.some(
      (r: any) =>
        r.protocol === "all" || [...SENSITIVE].some((p) => covers(r, p)),
    );
    out.push({
      id: `sg-open:${g.resource_id}`,
      severity: sensitive ? "high" : "medium",
      title: `Security group allows ${open.map(portText).join(", ")} from the internet`,
      resource: res(g),
      evidence: open.map((r: any) => ({
        source: "ec2:DescribeSecurityGroups",
        detail: `IpPermissions: ${portText(r)} from ${[...(r.cidrs ?? []), ...(r.ipv6 ?? [])].filter((c: string) => c === "0.0.0.0/0" || c === "::/0").join(", ")}`,
      })),
      limits:
        "A rule permits traffic; it doesn't prove anything listens on that port, or that a route and NACL let traffic reach it.",
    });
  }

  // 2. Instances configured as reachable from the internet: public address, subnet routed to an internet gateway,
  // NACL allowing it, and a security-group rule open to the internet on the same port.
  const eips = by("elastic_ip");
  for (const i of by("ec2_instance").filter((x) => x.state === "running")) {
    const hasEip = eips.some((e) => e.config.instanceId === i.resource_id);
    if (!i.config.hasPublicIp && !hasEip) continue;
    const subnet = subnets.get(i.config.subnetId);
    if (!subnet) continue;
    const tier = tierOf(
      routeTableOf(
        subnet,
        tables.filter((t) => t.config.vpcId === subnet.config.vpcId),
      ),
    );
    if (tier.tier !== "public") continue;
    const acl = acls.find((a) =>
      (a.config.subnets ?? []).includes(subnet.resource_id),
    );
    const reach: string[] = [];
    for (const gid of i.config.securityGroups ?? []) {
      const g = sgs.get(gid);
      for (const r of (g?.config.ingress ?? []).filter(OPEN)) {
        const port = r.protocol === "all" ? 22 : (r.from ?? 0);
        const nacl = naclAllows(
          acl,
          port,
          r.protocol === "all" ? "tcp" : r.protocol,
        );
        if (nacl !== false)
          reach.push(
            `${portText(r)} (security group ${gid}${nacl === null ? ", NACL not read" : ""})`,
          );
      }
    }
    if (!reach.length) continue;
    out.push({
      id: `reachable:${i.resource_id}`,
      severity: reach.some((x) => /all traffic|TCP (22|3389)\b/.test(x))
        ? "high"
        : "medium",
      title: `Instance configured as reachable from the internet on ${reach.join(", ")}`,
      resource: res(i),
      evidence: [
        {
          source: "ec2:DescribeInstances",
          detail: hasEip
            ? "Elastic IP associated"
            : "Public IP address assigned",
        },
        { source: "ec2:DescribeRouteTables", detail: tier.why },
        {
          source: "ec2:DescribeNetworkAcls",
          detail: acl
            ? `${acl.resource_id} allows inbound from 0.0.0.0/0 on these ports (inbound rules only)`
            : "No network ACL read for the subnet",
        },
        { source: "ec2:DescribeSecurityGroups", detail: reach.join("; ") },
      ],
      limits:
        "Configuration only: it doesn't prove a service answers on the port, or that it was reached. Return traffic (NACL egress) and host firewalls aren't evaluated.",
    });
  }

  // 3. Databases marked publicly accessible.
  for (const d of by("rds_instance").filter(
    (x) => x.config.publiclyAccessible,
  )) {
    const open = (d.config.securityGroups ?? []).some((gid: string) =>
      (sgs.get(gid)?.config.ingress ?? []).some(OPEN),
    );
    out.push({
      id: `rds-public:${d.resource_id}`,
      severity: open ? "high" : "medium",
      title: `Database is publicly accessible${open ? " and a security group allows the internet" : ""}`,
      resource: res(d),
      evidence: [
        {
          source: "rds:DescribeDBInstances",
          detail: "PubliclyAccessible = true",
        },
        ...(open
          ? [
              {
                source: "ec2:DescribeSecurityGroups",
                detail: "A security group of the database allows 0.0.0.0/0",
              },
            ]
          : []),
      ],
      limits:
        "Publicly accessible means AWS gives it a public DNS address; whether it is reachable also depends on the subnet route and NACL.",
    });
  }

  // 4. S3 buckets: public by policy, or without a full public access block.
  for (const b of by("s3_bucket_security")) {
    const c = b.config;
    const fullBlock =
      c.blockPublicAcls &&
      c.ignorePublicAcls &&
      c.blockPublicPolicy &&
      c.restrictPublicBuckets;
    if (c.publicByPolicy)
      out.push({
        id: `s3-public:${b.resource_id}`,
        severity: "high",
        title: "Bucket is public through its bucket policy",
        resource: res(b),
        evidence: [
          {
            source: "s3:GetBucketPolicyStatus",
            detail: "PolicyStatus.IsPublic = true",
          },
        ],
        limits:
          "AWS's own policy evaluation for this bucket. An account-level public access block (not read) may still stop access.",
      });
    else if (!fullBlock)
      out.push({
        id: `s3-block:${b.resource_id}`,
        severity: "low",
        title: "Bucket doesn't block all public access",
        resource: res(b),
        evidence: [
          {
            source: "s3:GetBucketPublicAccessBlock",
            detail: `BlockPublicAcls ${c.blockPublicAcls}, IgnorePublicAcls ${c.ignorePublicAcls}, BlockPublicPolicy ${c.blockPublicPolicy}, RestrictPublicBuckets ${c.restrictPublicBuckets}`,
          },
        ],
        limits:
          "Not public today by policy; a later ACL or policy could make it public. The account-level block isn't read.",
      });
    if (!c.encryption)
      out.push({
        id: `s3-enc:${b.resource_id}`,
        severity: "info",
        title: "Bucket has no default encryption setting read",
        resource: res(b),
        evidence: [
          {
            source: "s3:GetEncryptionConfiguration",
            detail: "No default encryption returned",
          },
        ],
        limits:
          "Since 2023 AWS encrypts new objects by default (SSE-S3); this reflects the bucket setting only.",
      });
  }

  // 5. Encryption at rest.
  for (const v of by("ebs_volume").filter((x) => x.config.encrypted === false))
    out.push({
      id: `ebs-enc:${v.resource_id}`,
      severity: "low",
      title: "EBS volume isn't encrypted",
      resource: res(v),
      evidence: [
        { source: "ec2:DescribeVolumes", detail: "Encrypted = false" },
      ],
      limits: "Encryption at rest only; says nothing about access.",
    });
  for (const d of by("rds_instance").filter(
    (x) => x.config.encrypted === false,
  ))
    out.push({
      id: `rds-enc:${d.resource_id}`,
      severity: "medium",
      title: "Database storage isn't encrypted",
      resource: res(d),
      evidence: [
        {
          source: "rds:DescribeDBInstances",
          detail: "StorageEncrypted = false",
        },
      ],
      limits: "Encryption at rest only.",
    });

  // 6. Identity hygiene (facts, not effective access).
  const acct = by("iam_account")[0];
  if (acct) {
    if (!acct.config.rootMfa)
      out.push({
        id: "root-mfa",
        severity: "high",
        title: "Root user has no MFA",
        resource: res(acct),
        evidence: [
          { source: "iam:GetAccountSummary", detail: "AccountMFAEnabled = 0" },
        ],
        limits: "Account setting as AWS reports it.",
      });
    if (acct.config.rootAccessKeys)
      out.push({
        id: "root-keys",
        severity: "high",
        title: "Root user has access keys",
        resource: res(acct),
        evidence: [
          {
            source: "iam:GetAccountSummary",
            detail: "AccountAccessKeysPresent ≥ 1",
          },
        ],
        limits: "Keys exist; their use isn't shown here.",
      });
    if (!acct.config.passwordPolicy)
      out.push({
        id: "pw-policy",
        severity: "low",
        title: "No account password policy",
        resource: res(acct),
        evidence: [
          { source: "iam:GetAccountPasswordPolicy", detail: "NoSuchEntity" },
        ],
        limits: "Applies to IAM users with console passwords.",
      });
  }
  for (const u of by("iam_credentials")) {
    if (u.config.consolePassword && !u.config.mfaDevices)
      out.push({
        id: `user-mfa:${u.resource_id}`,
        severity: "medium",
        title: "User can sign in to the console without MFA",
        resource: res(u),
        evidence: [
          {
            source: "iam:GetLoginProfile / iam:ListMFADevices",
            detail: "Console password set, 0 MFA devices",
          },
        ],
        limits:
          "An MFA requirement could still be enforced by a policy condition (not evaluated).",
      });
    for (const k of (u.config.keys ?? []) as Array<{
      key: string;
      status: string;
      created: string | null;
    }>) {
      if (k.status !== "Active") continue;
      const age = k.created ? (now - Date.parse(k.created)) / DAY : null;
      const last =
        (
          (u.status?.keys ?? []) as Array<{
            key: string;
            lastUsed: string | null;
          }>
        ).find((x) => x.key === k.key)?.lastUsed ?? null;
      const idle = last ? (now - Date.parse(last)) / DAY : age;
      if (age !== null && age > 90)
        out.push({
          id: `key-age:${u.resource_id}:${k.key}`,
          severity: "low",
          title: `Access key ${k.key} is ${Math.floor(age)} days old`,
          resource: res(u),
          evidence: [
            { source: "iam:ListAccessKeys", detail: `Created ${k.created}` },
          ],
          limits: "Age only.",
        });
      if (idle !== null && idle > 90)
        out.push({
          id: `key-idle:${u.resource_id}:${k.key}`,
          severity: "low",
          title: `Active access key ${k.key} unused for ${Math.floor(idle)} days`,
          resource: res(u),
          evidence: [
            {
              source: "iam:GetAccessKeyLastUsed",
              detail: last ? `Last used ${last}` : "Never used",
            },
          ],
          limits:
            "Unused keys are a risk if leaked; it doesn't mean they were.",
        });
    }
  }
  for (const x of [...by("iam_user"), ...by("iam_group"), ...by("iam_role")]) {
    const admin = (
      (x.config.attached ?? []) as Array<{ name: string; arn: string }>
    ).find((p) => p.arn?.endsWith(":policy/AdministratorAccess"));
    if (admin && !x.config.serviceLinked)
      out.push({
        id: `admin:${x.type}:${x.resource_id}`,
        severity: "info",
        title: `AWS managed policy AdministratorAccess is attached to ${x.type.replace("iam_", "")} ${x.name || x.resource_id}`,
        resource: res(x),
        evidence: [
          {
            source: "iam:GetAccountAuthorizationDetails",
            detail: "AttachedManagedPolicies: AdministratorAccess",
          },
        ],
        limits:
          "Attachment only. Effective access also depends on SCPs, permission boundaries, session policies and explicit denies, which OpsX doesn't evaluate.",
      });
    if (
      x.type === "iam_role" &&
      (x.config.trustedPrincipals ?? []).includes("*")
    )
      out.push({
        id: `trust-any:${x.resource_id}`,
        severity: "high",
        title: "Role trust policy allows any principal (*)",
        resource: res(x),
        evidence: [
          {
            source: "iam:GetAccountAuthorizationDetails",
            detail: "AssumeRolePolicyDocument Principal: *",
          },
        ],
        limits:
          "Conditions in the trust policy (not evaluated) may restrict it.",
      });
  }

  // 7. Logging and detection posture.
  const regions = [
    ...new Set(rows.filter((r) => r.region !== "global").map((r) => r.region)),
  ];
  const trailsAll = by("cloudtrail_trail");
  // A denied or failed trail read is not proof that no trail exists.
  if (
    regions.length &&
    !regions.some((r) => unread?.(r, "cloudtrail.trails")) &&
    !trailsAll.some((t) => t.config.multiRegion && t.state === "logging")
  )
    out.push({
      id: "no-trail",
      severity: "medium",
      title: "No multi-Region CloudTrail trail is logging",
      resource: null,
      evidence: [
        {
          source: "cloudtrail:DescribeTrails / GetTrailStatus",
          detail: trailsAll.length
            ? `${trailsAll.length} trail(s), none multi-Region and logging`
            : "No trail",
        },
      ],
      limits:
        "Event history (90 days) still exists; a trail keeps a longer, tamper-evident record.",
    });
  for (const k of by("kms_key").filter(
    (x) => x.config.manager === "CUSTOMER" && x.config.rotation === false,
  ))
    out.push({
      id: `kms-rot:${k.resource_id}`,
      severity: "info",
      title: "Customer managed KMS key without automatic rotation",
      resource: res(k),
      evidence: [
        {
          source: "kms:GetKeyRotationStatus",
          detail: "KeyRotationEnabled = false",
        },
      ],
      limits: "Rotation policy is an organisational choice.",
    });

  const order: Record<Severity, number> = {
    high: 0,
    medium: 1,
    low: 2,
    info: 3,
  };
  // Plain words, class, response and the approved action that can help (stage C3, finding-guide.ts).
  return out
    .map((i) => ({ ...i, guide: guideFor(i) }))
    .sort(
      (a, b) =>
        order[a.severity] - order[b.severity] || a.title.localeCompare(b.title),
    );
}
