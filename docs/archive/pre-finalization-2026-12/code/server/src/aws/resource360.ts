import type { Indicator } from "./exposure";
import { health, routeTableOf, tierOf, type Link, type Row } from "./topology";

// Resource 360° (plan §14): everything OpsX knows about one AWS resource, assembled once from the discovered graph.
// Pure: the controller loads rows, links, coverage and OpsX records. Every fact says where it comes from:
//   aws      read from AWS (call and field)
//   opsx     OpsX analysis over AWS facts (the rule is named)
//   inferred a suggestion, not proof
//   unknown  not read: the reason and the permission it needs
// Nothing is filled in when a read is missing.

export type Source =
  | { kind: "aws"; call: string; field?: string; at?: string }
  | { kind: "opsx"; rule: string }
  | { kind: "inferred"; why: string }
  // Another monitored system's own reading (Splunk introspection on its own server), never presented as AWS.
  | { kind: "splunk"; call: string; at?: string }
  | { kind: "unknown"; why: string; needs?: string };

export type Unread = (region: string, collector: string) => string | null;

export interface Ref {
  row: string | null; // null: named by AWS, but its own record wasn't read
  type: string;
  id: string;
  name: string;
  state: string | null;
  tone: string;
  health: string;
}

const ref = (r: Row): Ref => {
  const h = health(r);
  return {
    row: r.id || null,
    type: r.type,
    id: r.resource_id,
    name: r.name || r.resource_id,
    state: r.state,
    tone: h.tone,
    health: h.word,
  };
};
const named = (type: string, id: string): Ref => ({
  row: null,
  type,
  id,
  name: id,
  state: null,
  tone: "unk",
  health: "Not read",
});

// Which way a dependency runs for each AWS relation: "dependent" needs "dependency" to work. Relations that don't
// carry a dependency (in VPC, member of, allows from, monitors, created from) are left out of blast radius.
export function dependencyOf(
  l: Pick<Link, "relation" | "from_type" | "from_id" | "to_type" | "to_id">,
) {
  const from = { type: l.from_type, id: l.from_id };
  const to = { type: l.to_type, id: l.to_id };
  switch (l.relation) {
    case "in_subnet":
    case "uses":
    case "routes_to":
    case "forwards_to":
    case "targets":
    case "connects":
      return { dependent: from, dependency: to };
    case "attached_to": // a volume or interface attached to an instance: the instance needs it
      return { dependent: to, dependency: from };
    default:
      return null;
  }
}

const COLLECTOR_OF: Record<string, [string, string]> = {
  vpc: ["vpc.vpcs", "ec2:DescribeVpcs"],
  subnet: ["vpc.subnets", "ec2:DescribeSubnets"],
  route_table: ["vpc.route_tables", "ec2:DescribeRouteTables"],
  network_acl: ["vpc.network_acls", "ec2:DescribeNetworkAcls"],
  security_group: ["ec2.security_groups", "ec2:DescribeSecurityGroups"],
  network_interface: [
    "ec2.network_interfaces",
    "ec2:DescribeNetworkInterfaces",
  ],
  elastic_ip: ["ec2.elastic_ips", "ec2:DescribeAddresses"],
  ebs_volume: ["ec2.volumes", "ec2:DescribeVolumes"],
  ec2_instance: ["ec2.instances", "ec2:DescribeInstances"],
  iam_role: ["iam.authorization", "iam:GetAccountAuthorizationDetails"],
  cloudwatch_alarm: ["cloudwatch.alarms", "cloudwatch:DescribeAlarms"],
};
const unknownOf = (
  unread: Unread | undefined,
  region: string,
  type: string,
): Source | null => {
  const c = COLLECTOR_OF[type];
  if (!c) return null;
  const why = unread?.(c[1].startsWith("iam:") ? "global" : region, c[0]);
  return why ? { kind: "unknown", why, needs: c[1] } : null;
};

export interface OpsxLink {
  connection: {
    id: string;
    name: string;
    kind: string;
    host: string;
    customer: string | null;
    customerId: string | null;
    status: string;
  };
  matched: string; // which AWS field matched which OpsX setting
}
export interface OpsxContext {
  connections: Array<{
    id: string;
    name: string;
    kind: string;
    host: string;
    customer_id: string | null;
    customer: string | null;
    status: string;
  }>;
  accountCustomers: Array<{ id: string; name: string }>;
  issues: Array<{
    id: string;
    title: string;
    condition: string;
    connection_id: string | null;
    customer_id: string | null;
    opened_at: string;
  }>;
  // Splunk's own host readings per Splunk connection (discovered_facts "host_metrics").
  hostMetrics?: Record<string, { observedAt: string; hosts: SplunkHost[] }>;
}

export interface SplunkHost {
  host: string;
  time: string | null;
  cpuPercent: number | null;
  memUsedMb: number | null;
  memTotalMb: number | null;
  load1m: number | null;
  partitions: Array<{
    mount: string;
    capacityMb: number | null;
    availableMb: number | null;
  }>;
}

// Memory and disk for an instance that is a Splunk server: CloudWatch has neither without an agent, Splunk reports
// both for its own host. The host is chosen only when it is unambiguous: Splunk reports one host, or one host's name
// is this instance's private DNS name or Name tag. Otherwise nothing is shown.
export function splunkHostOf(
  r: Row,
  conn: { id: string; kind: string },
  ctx: OpsxContext,
): { host: SplunkHost; rule: string; observedAt: string } | null {
  if (conn.kind !== "splunk") return null;
  const m = ctx.hostMetrics?.[conn.id];
  if (!m?.hosts.length) return null;
  if (m.hosts.length === 1)
    return {
      host: m.hosts[0]!,
      rule: "the only host this Splunk reports",
      observedAt: m.observedAt,
    };
  // EC2's default hostname is "ip-" + the private IP with dashes (the IP-name format); the Name tag and ID also count.
  const ipName =
    typeof r.config.privateIp === "string"
      ? `ip-${r.config.privateIp.replace(/\./g, "-")}`
      : null;
  const names = [ipName, r.name, r.resource_id]
    .filter((x): x is string => typeof x === "string" && !!x)
    .map((x) => x.toLowerCase().split(".")[0]!);
  const hit = m.hosts.filter((h) =>
    names.includes((h.host ?? "").toLowerCase().split(".")[0]!),
  );
  return hit.length === 1
    ? {
        host: hit[0]!,
        rule: `Splunk host name ${hit[0]!.host} = this instance's name or default EC2 hostname`,
        observedAt: m.observedAt,
      }
    : null;
}

// An OpsX connection points at this instance when its host is the instance's private IP or ID (ec2:DescribeInstances).
export function opsxMatches(r: Row, rows: Row[], ctx: OpsxContext): OpsxLink[] {
  if (r.type !== "ec2_instance") return [];
  const ips = new Set<string>(
    [
      r.config.privateIp,
      ...rows
        .filter(
          (e) =>
            e.type === "network_interface" &&
            e.config.attachedInstance === r.resource_id,
        )
        .map((e) => e.config.privateIp),
    ].filter(Boolean),
  );
  const out: OpsxLink[] = [];
  for (const c of ctx.connections) {
    const host = c.host.trim().toLowerCase();
    const why = ips.has(host)
      ? `OpsX connection host ${c.host} = this instance's private IP (ec2:DescribeInstances PrivateIpAddress)`
      : host === r.resource_id
        ? `OpsX connection target ${c.host} = this instance ID`
        : null;
    if (why)
      out.push({
        connection: {
          id: c.id,
          name: c.name,
          kind: c.kind,
          host: c.host,
          customer: c.customer,
          customerId: c.customer_id,
          status: c.status,
        },
        matched: why,
      });
  }
  return out;
}

export function buildResource360(
  target: Row,
  rows: Row[],
  links: Link[],
  opts: { unread?: Unread; indicators?: Indicator[]; opsx?: OpsxContext },
) {
  const { unread } = opts;
  const find = (type: string, id: string) =>
    rows.find((x) => x.type === type && x.resource_id === id);
  const refOf = (type: string, id: string) => {
    const x = find(type, id);
    return x ? ref(x) : named(type, id);
  };
  const gaps: Array<{ part: string; source: Source }> = [];
  const gap = (part: string, type: string) => {
    const u = unknownOf(unread, target.region, type);
    if (u) gaps.push({ part, source: u });
    return u;
  };
  const r = target;
  const isInstance = r.type === "ec2_instance";

  // --- Network placement (instances and anything else with a VPC / subnet) ---------------------------------------
  let network: Record<string, unknown> | null = null;
  if (r.config.vpcId || r.config.subnetId) {
    const vpc = r.config.vpcId ? find("vpc", r.config.vpcId) : undefined;
    const subnet = r.config.subnetId
      ? find("subnet", r.config.subnetId)
      : undefined;
    const tables = rows.filter(
      (t) => t.type === "route_table" && t.config.vpcId === r.config.vpcId,
    );
    const rt = subnet ? routeTableOf(subnet, tables) : null;
    const tier = subnet ? tierOf(rt) : null;
    const nacl = subnet
      ? rows.find(
          (n) =>
            n.type === "network_acl" &&
            (n.config.subnets ?? []).includes(subnet.resource_id),
        )
      : undefined;
    const sgIds: string[] = r.config.securityGroups ?? [];
    const enis = isInstance
      ? rows.filter(
          (e) =>
            e.type === "network_interface" &&
            e.config.attachedInstance === r.resource_id,
        )
      : [];
    const eip = rows.find(
      (x) =>
        x.type === "elastic_ip" &&
        (x.config.instanceId === r.resource_id ||
          enis.some((e) => e.resource_id === x.config.networkInterfaceId)),
    );
    network = {
      vpc: r.config.vpcId
        ? {
            ...refOf("vpc", r.config.vpcId),
            cidr: vpc?.config.cidr ?? null,
            source: vpc
              ? { kind: "aws", call: "ec2:DescribeVpcs" }
              : gap("VPC details", "vpc"),
          }
        : null,
      subnet: r.config.subnetId
        ? {
            ...refOf("subnet", r.config.subnetId),
            cidr: subnet?.config.cidr ?? null,
            zone: subnet?.config.zone ?? r.config.zone ?? null,
            source: subnet
              ? { kind: "aws", call: "ec2:DescribeSubnets" }
              : gap("Subnet details", "subnet"),
          }
        : null,
      zone: r.config.zone ?? null,
      privateIp: r.config.privateIp ?? null,
      publicIp: r.config.hasPublicIp ? "yes (address not stored)" : "no",
      elasticIp: eip ? ref(eip) : null,
      tier: tier
        ? {
            tier: tier.tier,
            why: tier.why,
            source: rt
              ? ({
                  kind: "opsx",
                  rule: "Public = default route to an internet gateway in the subnet's route table",
                } as Source)
              : (gap("Route table", "route_table") ?? {
                  kind: "unknown",
                  why: "no route table found",
                }),
          }
        : {
            tier: "unknown",
            why: "The subnet wasn't read.",
            source: gap("Subnet tier", "subnet") ?? {
              kind: "unknown",
              why: "subnet not read",
            },
          },
      routes: rt
        ? {
            table: ref(rt),
            routes: rt.config.routes ?? [],
            source: {
              kind: "aws",
              call: "ec2:DescribeRouteTables",
              field: "Routes[]",
            } as Source,
          }
        : null,
      nacl: nacl
        ? {
            ...ref(nacl),
            entries: nacl.config.entries ?? [],
            source: { kind: "aws", call: "ec2:DescribeNetworkAcls" } as Source,
          }
        : subnet
          ? { missing: gap("Network ACL", "network_acl") }
          : null,
      securityGroups: sgIds.map((id) => {
        const g = find("security_group", id);
        return g
          ? {
              ...ref(g),
              ingress: g.config.ingress ?? [],
              egress: g.config.egress ?? [],
              source: {
                kind: "aws",
                call: "ec2:DescribeSecurityGroups",
                field: "IpPermissions[]",
              } as Source,
            }
          : {
              ...named("security_group", id),
              ingress: null,
              egress: null,
              source:
                gap("Security group rules", "security_group") ??
                ({
                  kind: "unknown",
                  why: "group not in the last read",
                } as Source),
            };
      }),
      interfaces: enis.map((e) => ({
        ...ref(e),
        privateIp: e.config.privateIp ?? null,
        publicIp: !!e.config.hasPublicIp,
        sourceDestCheck: e.config.sourceDestCheck ?? null,
      })),
      interfacesSource: enis.length
        ? ({ kind: "aws", call: "ec2:DescribeNetworkInterfaces" } as Source)
        : isInstance
          ? gap("Network interfaces", "network_interface")
          : null,
    };
  }

  // --- Storage -----------------------------------------------------------------------------------------------------
  let storage: Record<string, unknown> | null = null;
  if (isInstance) {
    const declared: Array<{ volumeId: string; device: string | null }> =
      r.config.volumes ?? [];
    const vols = rows.filter(
      (v) =>
        v.type === "ebs_volume" &&
        (v.config.attachments ?? []).some(
          (a: { instanceId: string }) => a.instanceId === r.resource_id,
        ),
    );
    const ids = new Set([
      ...declared.map((d) => d.volumeId),
      ...vols.map((v) => v.resource_id),
    ]);
    storage = {
      volumes: [...ids].map((id) => {
        const v =
          vols.find((x) => x.resource_id === id) ?? find("ebs_volume", id);
        const att = v?.config.attachments?.find(
          (a: { instanceId: string }) => a.instanceId === r.resource_id,
        );
        const dev =
          att?.device ??
          declared.find((d) => d.volumeId === id)?.device ??
          null;
        return v
          ? {
              ...ref(v),
              device: dev,
              sizeGiB: v.config.sizeGiB ?? null,
              volumeType: v.config.volumeType ?? null,
              iops: v.config.iops ?? null,
              throughput: v.config.throughput ?? null,
              encrypted: v.config.encrypted ?? null,
              kmsKey: v.config.kmsKey ?? null,
              snapshotId: v.config.snapshotId ?? null,
              deleteOnTermination: att?.deleteOnTermination ?? null,
            }
          : {
              ...named("ebs_volume", id),
              device: dev,
              missing: gap("Volume details", "ebs_volume"),
            };
      }),
      source: {
        kind: "aws",
        call: "ec2:DescribeVolumes",
        field: "Attachments[]",
      } as Source,
    };
  }

  // --- Identity and access ------------------------------------------------------------------------------------------
  let iam: Record<string, unknown> | null = null;
  if (isInstance) {
    const profile: string | null = r.config.iamProfile ?? null;
    const role = profile
      ? rows.find(
          (x) =>
            x.type === "iam_role" &&
            (x.config.instanceProfiles ?? []).includes(profile),
        )
      : undefined;
    iam = {
      profile,
      profileSource: {
        kind: "aws",
        call: "ec2:DescribeInstances",
        field: "IamInstanceProfile.Arn",
      } as Source,
      role: role
        ? {
            ...ref(role),
            attached: role.config.attached ?? [],
            inline: (role.config.inline ?? []).map(
              (p: { name: string }) => p.name,
            ),
            trusted: role.config.trustedPrincipals ?? [],
            boundary: role.config.boundary ?? null,
            lastUsed: role.status?.lastUsed ?? null,
            source: {
              kind: "aws",
              call: "iam:GetAccountAuthorizationDetails",
              field: "RoleDetailList[]",
            } as Source,
          }
        : profile
          ? {
              missing:
                gap("Instance role and its policies", "iam_role") ??
                ({
                  kind: "unknown",
                  why: "No role with this instance profile in the last IAM read.",
                } as Source),
            }
          : null,
      note: "Policies are shown as attached. Effective access isn't computed (SCPs, boundaries, resource and session policies, explicit denies).",
    };
  }

  // --- Monitoring: alarms on this resource; metric charts are loaded by the page -----------------------------------
  const alarmLinks = links.filter(
    (l) =>
      l.relation === "monitors" &&
      l.to_type === r.type &&
      l.to_id === r.resource_id,
  );
  const alarms = alarmLinks
    .map((l) => find("cloudwatch_alarm", l.from_id))
    .filter((x): x is Row => !!x)
    .map((a) => ({
      ...ref(a),
      metric: a.config.metric,
      namespace: a.config.namespace,
      threshold: a.config.threshold,
      comparison: a.config.comparison,
      period: a.config.period,
      reason: a.status?.reason ?? null,
      since: a.status?.since ?? null,
    }));
  const monitoring = {
    alarms,
    alarmsSource: (unknownOf(unread, r.region, "cloudwatch_alarm") ?? {
      kind: "aws",
      call: "cloudwatch:DescribeAlarms",
    }) as Source,
    metrics: isInstance
      ? {
          available: [
            "CPU utilization",
            "Network in / out",
            "Status check failed",
          ],
          source: {
            kind: "aws",
            call: "cloudwatch:GetMetricData",
            field: "AWS/EC2, 5-minute period",
          } as Source,
          notMeasured: {
            kind: "unknown",
            why: "Memory and disk use inside the instance aren't published by EC2. They need the CloudWatch Agent on the instance (OpsX doesn't install anything).",
            needs: "CloudWatch Agent (CWAgent namespace)",
          } as Source,
        }
      : null,
  };

  // --- Security: OpsX indicators and AWS findings naming this resource ------------------------------------------
  const security = {
    indicators: (opts.indicators ?? []).filter(
      (i) =>
        i.resource?.row === r.id ||
        (i.resource?.type === r.type && i.resource?.id === r.resource_id),
    ),
    findings: rows
      .filter((f) =>
        [
          "securityhub_finding",
          "guardduty_finding",
          "inspector_finding",
          "access_analyzer_finding",
        ].includes(f.type),
      )
      .filter((f) =>
        JSON.stringify(f.config.resources ?? f.config.resource ?? "").includes(
          r.resource_id,
        ),
      )
      .map((f) => ({
        ...ref(f),
        severity: String(f.config.severity ?? "").toUpperCase() || "UNKNOWN",
        source: f.config.source ?? f.type,
      })),
    encryption:
      r.type === "ebs_volume" || r.type === "rds_instance"
        ? {
            encrypted: r.config.encrypted ?? null,
            source: {
              kind: "aws",
              call:
                r.type === "ebs_volume"
                  ? "ec2:DescribeVolumes"
                  : "rds:DescribeDBInstances",
              field: "Encrypted",
            } as Source,
          }
        : null,
  };

  // --- Relationships: direct links both ways, and dependency / blast radius over the graph ------------------------
  const key = (t: string, id: string) => `${t}:${id}`;
  const deps = links.map((l) => ({ l, d: dependencyOf(l) })).filter((x) => x.d);
  const walk = (
    start: string,
    dir: "dependents" | "dependencies",
    maxDepth: number,
  ) => {
    const seen = new Map<
      string,
      { depth: number; via: string; evidence: Link["evidence"] }
    >();
    let frontier = [start];
    for (
      let depth = 1;
      depth <= maxDepth && frontier.length && seen.size < 200;
      depth++
    ) {
      const next: string[] = [];
      for (const k of frontier)
        for (const { l, d } of deps) {
          const a = key(d!.dependent.type, d!.dependent.id);
          const b = key(d!.dependency.type, d!.dependency.id);
          const [hit, other] = dir === "dependents" ? [b, a] : [a, b];
          if (hit !== k || other === start || seen.has(other)) continue;
          seen.set(other, { depth, via: l.relation, evidence: l.evidence });
          next.push(other);
        }
      frontier = next;
    }
    return [...seen].map(([k, v]) => {
      const i = k.indexOf(":");
      return { ...refOf(k.slice(0, i), k.slice(i + 1)), ...v };
    });
  };
  const self = key(r.type, r.resource_id);
  const impacted = walk(self, "dependents", 4);
  const dependsOn = walk(self, "dependencies", 2);

  // --- OpsX: customers, Splunk / server connections and issues reached through this resource ---------------------
  const ctx = opts.opsx;
  const direct = ctx ? opsxMatches(r, rows, ctx) : [];
  const reached = ctx
    ? impacted
        .filter((x) => x.type === "ec2_instance")
        .flatMap((x) => {
          const row = find("ec2_instance", x.id);
          return row
            ? opsxMatches(row, rows, ctx).map((m) => ({
                ...m,
                through: x.name,
              }))
            : [];
        })
    : [];
  const conns = [
    ...direct.map((m) => ({ ...m, through: null as string | null })),
    ...reached,
  ];
  const connIds = new Set(conns.map((c) => c.connection.id));
  const reading = ctx
    ? (direct.map((m) => splunkHostOf(r, m.connection, ctx)).find((x) => x) ??
      null)
    : null;
  const opsx = ctx
    ? {
        accountCustomers: ctx.accountCustomers,
        connections: conns,
        // Memory and disk as Splunk reports them for this server (see splunkHostOf).
        splunkHost: reading
          ? {
              ...reading.host,
              memPercent:
                reading.host.memUsedMb != null && reading.host.memTotalMb
                  ? Math.round(
                      (reading.host.memUsedMb / reading.host.memTotalMb) * 100,
                    )
                  : null,
              partitions: reading.host.partitions.map((p) => ({
                ...p,
                usedPercent:
                  p.capacityMb && p.availableMb != null
                    ? Math.round(
                        ((p.capacityMb - p.availableMb) / p.capacityMb) * 100,
                      )
                    : null,
              })),
              matched: reading.rule,
              source: {
                kind: "splunk",
                call: "index=_introspection component=Hostwide / Partitions (last 30 min)",
                at: reading.observedAt,
              } as Source,
            }
          : null,
        issues: ctx.issues.filter(
          (i) => i.connection_id && connIds.has(i.connection_id),
        ),
        source: {
          kind: "opsx",
          rule: "Matched by private IP or instance ID against OpsX connections; customers from the account assignment and the connection",
        } as Source,
      }
    : null;

  return {
    resource: {
      ...ref(r),
      region: r.region,
      tags: r.tags,
      config: r.config,
      status: r.status,
      observedAt: r.observed_at,
    },
    health: {
      ...health(r),
      source: {
        kind: "aws",
        call: isInstance
          ? "ec2:DescribeInstances + DescribeInstanceStatus"
          : "describe call of this type",
        at: r.observed_at,
      } as Source,
    },
    network,
    storage,
    iam,
    monitoring,
    security,
    relations: {
      direct: links
        .filter(
          (l) =>
            (l.from_type === r.type && l.from_id === r.resource_id) ||
            (l.to_type === r.type && l.to_id === r.resource_id),
        )
        .map((l) => {
          const out = l.from_type === r.type && l.from_id === r.resource_id;
          return {
            direction: out ? "out" : "in",
            relation: l.relation,
            layer: l.layer,
            other: out
              ? refOf(l.to_type, l.to_id)
              : refOf(l.from_type, l.from_id),
            evidence: l.evidence,
          };
        }),
      dependsOn,
      impacted,
      impactSource: {
        kind: "opsx",
        rule: "Blast radius: resources that depend on this one through AWS relations (in subnet, uses, attached, routes to, forwards to, targets, connects), up to 4 steps. Potential impact, not a prediction.",
      } as Source,
    },
    opsx,
    gaps,
  };
}
