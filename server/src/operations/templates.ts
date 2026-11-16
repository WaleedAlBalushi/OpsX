// Infrastructure templates (Phase 3): a CloudFormation template generated from what OpsX discovered in one VPC.
// Pure. Templates recreate infrastructure; backups preserve data; cloning combines both. What can't be expressed
// safely is listed as a manual step, never guessed. No secret values: no user data, passwords or keys are read.

export interface Row {
  type: string;
  resource_id: string;
  name: string | null;
  state: string | null;
  tags: Record<string, string>;
  config: Record<string, any>;
}
export interface Manual {
  resource: string;
  why: string;
}
export interface Built {
  body: Record<string, unknown>;
  parameters: Record<string, { default: string; description: string }>;
  manual: Manual[];
  resources: Array<{ type: string; id: string; logical: string }>;
  bytes: number;
}

export const MAX_TEMPLATE_BYTES = 51_200;
const SUPPORTED = new Set([
  "vpc",
  "subnet",
  "route_table",
  "internet_gateway",
  "security_group",
  "ec2_instance",
]);
const UNSUPPORTED_WHY: Record<string, string> = {
  nat_gateway:
    "NAT gateways need an Elastic IP and cost money while they exist; add one in the destination if private subnets need internet access.",
  vpc_endpoint:
    "Endpoints depend on service names and policies of the destination Region; recreate them there.",
  vpc_peering:
    "Peering connects to another VPC that the destination must agree to.",
  tgw_attachment:
    "Transit gateways are shared network infrastructure; attach the new VPC by hand.",
  vpn_connection: "VPNs need the other side (customer gateway) reconfigured.",
  vpn_gateway: "VPNs need the other side (customer gateway) reconfigured.",
  load_balancer:
    "Load balancers aren't in templates yet; recreate with their listeners and certificates.",
  rds_instance: "Databases move as data (snapshot restore), not as a template.",
  efs_file_system: "File systems move as data (AWS Backup or DataSync).",
  elastic_ip:
    "Public addresses can't move between accounts or Regions; the new resources get new ones.",
};

const skipTag = (k: string) => k.startsWith("aws:");
const tags = (t: Record<string, string>, extra: Record<string, string> = {}) =>
  Object.entries({ ...t, ...extra })
    .filter(([k]) => !skipTag(k))
    .slice(0, 50)
    .map(([Key, Value]) => ({ Key, Value }));

export function buildTemplate(
  vpcId: string,
  all: Row[],
  sourceRegion: string,
): Built {
  const inVpc = (r: Row) =>
    (r.type === "vpc" && r.resource_id === vpcId) ||
    r.config?.vpcId === vpcId ||
    (r.type === "internet_gateway" && (r.config?.vpcs ?? []).includes(vpcId));
  const rows = all.filter(inVpc);
  const vpc = rows.find((r) => r.type === "vpc");
  if (!vpc) throw new Error("That VPC isn't in what OpsX discovered.");

  const manual: Manual[] = [];
  const used = new Set<string>();
  const logical = new Map<string, string>();
  const L = (r: Row, kind: string) => {
    const key = `${r.type}:${r.resource_id}`;
    if (logical.has(key)) return logical.get(key)!;
    const base = `${kind}${(r.name ?? r.resource_id).replace(/[^A-Za-z0-9]/g, "").slice(0, 40) || "X"}`;
    let n = base;
    for (let i = 2; used.has(n); i++) n = `${base}${i}`;
    used.add(n);
    logical.set(key, n);
    return n;
  };
  const ref = (type: string, id: string) => logical.get(`${type}:${id}`);
  const R: Record<string, any> = {};
  const P: Built["parameters"] = {
    KeyName: {
      default: "",
      description: "Existing EC2 key pair in the destination (empty: none).",
    },
  };

  for (const r of rows)
    if (!SUPPORTED.has(r.type))
      manual.push({
        resource: `${r.type} ${r.name ?? r.resource_id}`,
        why: UNSUPPORTED_WHY[r.type] ?? "Not supported in templates yet.",
      });

  // VPC
  const V = L(vpc, "Vpc");
  P.VpcCidr = {
    default: String(vpc.config.cidr ?? "10.0.0.0/16"),
    description: "VPC address range.",
  };
  R[V] = {
    Type: "AWS::EC2::VPC",
    Properties: {
      CidrBlock: { Ref: "VpcCidr" },
      EnableDnsSupport: true,
      EnableDnsHostnames: true,
      Tags: tags(vpc.tags),
    },
  };
  if ((vpc.config.cidrs ?? []).length > 1 || (vpc.config.ipv6 ?? []).length)
    manual.push({
      resource: `VPC ${vpc.name ?? vpcId}`,
      why: "Secondary IPv4 ranges and IPv6 aren't in the template; add them if subnets use them.",
    });

  // Subnets: Availability Zones by position (the first zone used becomes the destination's first zone, and so on).
  const subnets = rows.filter((r) => r.type === "subnet");
  const zones = [...new Set(subnets.map((s) => String(s.config.zone)))].sort();
  for (const s of subnets) {
    const n = L(s, "Subnet");
    R[n] = {
      Type: "AWS::EC2::Subnet",
      Properties: {
        VpcId: { Ref: V },
        CidrBlock: s.config.cidr,
        AvailabilityZone: {
          "Fn::Select": [
            zones.indexOf(String(s.config.zone)),
            { "Fn::GetAZs": "" },
          ],
        },
        MapPublicIpOnLaunch: !!s.config.mapPublicIpOnLaunch,
        Tags: tags(s.tags),
      },
    };
  }
  if (zones.length)
    manual.push({
      resource: "Availability Zones",
      why: `Zones map by position (${zones.join(", ")} → the destination's first ${zones.length}). Check the destination has that many.`,
    });

  // Internet gateway (only when a route uses it)
  const routeTables = rows.filter((r) => r.type === "route_table");
  const igws = rows.filter((r) => r.type === "internet_gateway");
  const usedIgw = igws.filter((g) =>
    routeTables.some((t) =>
      (t.config.routes ?? []).some((x: any) => x.target === g.resource_id),
    ),
  );
  for (const g of usedIgw) {
    const n = L(g, "Igw");
    R[n] = {
      Type: "AWS::EC2::InternetGateway",
      Properties: { Tags: tags(g.tags) },
    };
    R[`${n}Attach`] = {
      Type: "AWS::EC2::VPCGatewayAttachment",
      Properties: { VpcId: { Ref: V }, InternetGatewayId: { Ref: n } },
    };
  }

  // Route tables. The main table can't be set by CloudFormation: subnets that used it get an explicit copy.
  const explicit = new Set(routeTables.flatMap((t) => t.config.subnets ?? []));
  for (const t of routeTables) {
    const n = L(t, t.config.main ? "MainRoutes" : "Routes");
    R[n] = {
      Type: "AWS::EC2::RouteTable",
      Properties: { VpcId: { Ref: V }, Tags: tags(t.tags) },
    };
    (t.config.routes ?? []).forEach((x: any, i: number) => {
      if (x.targetType === "local" || !x.destination) return;
      if (
        x.targetType === "internet_gateway" &&
        ref("internet_gateway", x.target)
      ) {
        const igw = ref("internet_gateway", x.target)!;
        const key = x.destination.includes(":")
          ? "DestinationIpv6CidrBlock"
          : "DestinationCidrBlock";
        R[`${n}Route${i}`] = {
          Type: "AWS::EC2::Route",
          DependsOn: `${igw}Attach`,
          Properties: {
            RouteTableId: { Ref: n },
            [key]: x.destination,
            GatewayId: { Ref: igw },
          },
        };
      } else
        manual.push({
          resource: `route ${x.destination} in ${t.name ?? t.resource_id}`,
          why: `Goes to a ${x.targetType ?? "target"} that isn't in the template.`,
        });
    });
    const assoc = t.config.main
      ? subnets
          .filter((s) => !explicit.has(s.resource_id))
          .map((s) => s.resource_id)
      : (t.config.subnets ?? []);
    for (const sid of assoc) {
      const sn = ref("subnet", sid);
      if (sn)
        R[`${n}${sn}`] = {
          Type: "AWS::EC2::SubnetRouteTableAssociation",
          Properties: { RouteTableId: { Ref: n }, SubnetId: { Ref: sn } },
        };
    }
  }

  // Security groups: CIDR rules inline; rules naming another group as separate resources (no circular references).
  const sgs = rows.filter((r) => r.type === "security_group");
  for (const g of sgs) L(g, "Sg");
  for (const g of sgs) {
    const n = ref("security_group", g.resource_id)!;
    const inline = (rules: any[], dir: "in" | "out") =>
      rules.flatMap((x: any) => {
        const base = {
          IpProtocol: x.protocol === "all" ? "-1" : x.protocol,
          ...(x.protocol === "all" ? {} : { FromPort: x.from, ToPort: x.to }),
        };
        (x.prefixLists ?? []).forEach((p: string) =>
          manual.push({
            resource: `${g.name ?? g.resource_id} rule using ${p}`,
            why: "Prefix lists are Region-specific; add the rule by hand.",
          }),
        );
        (x.groups ?? []).forEach((ref2: any, i: number) => {
          const other = ref("security_group", ref2.id);
          if (!other) {
            manual.push({
              resource: `${g.name ?? g.resource_id} rule from group ${ref2.id}`,
              why: "The other group isn't in this VPC.",
            });
            return;
          }
          R[
            `${n}${dir === "in" ? "From" : "To"}${other}${i}${x.from ?? "all"}`
          ] = {
            Type:
              dir === "in"
                ? "AWS::EC2::SecurityGroupIngress"
                : "AWS::EC2::SecurityGroupEgress",
            Properties: {
              GroupId: { Ref: n },
              ...base,
              ...(dir === "in"
                ? { SourceSecurityGroupId: { Ref: other } }
                : { DestinationSecurityGroupId: { Ref: other } }),
            },
          };
        });
        return [
          ...(x.cidrs ?? []).map((c: string) => ({ ...base, CidrIp: c })),
          ...(x.ipv6 ?? []).map((c: string) => ({ ...base, CidrIpv6: c })),
        ];
      });
    R[n] = {
      Type: "AWS::EC2::SecurityGroup",
      Properties: {
        GroupDescription: String(
          g.config.description ?? `Copy of ${g.name ?? g.resource_id}`,
        ).slice(0, 255),
        VpcId: { Ref: V },
        SecurityGroupIngress: inline(g.config.ingress ?? [], "in"),
        SecurityGroupEgress: inline(g.config.egress ?? [], "out"),
        Tags: tags(g.tags, {
          "opsx:copied-from": `${g.resource_id}${g.name ? ` (${g.name})` : ""}`,
        }),
      },
    };
  }

  // Instances: image and type are parameters (cloning replaces the image with a copied one). Attached data volumes
  // come with an image made by "Create machine image", so they aren't separate resources.
  for (const i of rows.filter(
    (r) => r.type === "ec2_instance" && r.state !== "terminated",
  )) {
    const n = L(i, "Instance");
    P[`Ami${n}`] = {
      default: String(i.config.imageId ?? ""),
      description: `Image for ${i.name ?? i.resource_id} (the source image only exists in ${sourceRegion} of the source account).`,
    };
    P[`Type${n}`] = {
      default: String(i.config.instanceType ?? "t3.micro"),
      description: `Instance type for ${i.name ?? i.resource_id}.`,
    };
    const sn = ref("subnet", i.config.subnetId);
    if (!sn)
      manual.push({
        resource: `instance ${i.name ?? i.resource_id}`,
        why: "Its subnet isn't in the template.",
      });
    R[n] = {
      Type: "AWS::EC2::Instance",
      Properties: {
        ImageId: { Ref: `Ami${n}` },
        InstanceType: { Ref: `Type${n}` },
        ...(sn ? { SubnetId: { Ref: sn } } : {}),
        SecurityGroupIds: (i.config.securityGroups ?? [])
          .map((g: any) =>
            ref("security_group", typeof g === "string" ? g : g.id),
          )
          .filter(Boolean)
          .map((x: string) => ({ Ref: x })),
        KeyName: {
          "Fn::If": ["HasKey", { Ref: "KeyName" }, { Ref: "AWS::NoValue" }],
        },
        Tags: tags(i.tags, { "opsx:copied-from": i.resource_id }),
      },
    };
    if (i.config.iamProfile)
      manual.push({
        resource: `instance ${i.name ?? i.resource_id}`,
        why: "Its IAM instance profile isn't copied (IAM is never generated); attach an equivalent role.",
      });
    manual.push({
      resource: `instance ${i.name ?? i.resource_id}`,
      why: "Private IP addresses, Elastic IPs, DNS names and secrets on the machine aren't carried over; check application settings that name them.",
    });
  }

  const body = {
    AWSTemplateFormatVersion: "2010-09-09",
    Description: `OpsX template of ${vpc.name ?? vpcId} (${sourceRegion}), generated from discovered configuration.`,
    Parameters: Object.fromEntries(
      Object.entries(P).map(([k, v]) => [
        k,
        { Type: "String", Default: v.default, Description: v.description },
      ]),
    ),
    Conditions: {
      HasKey: { "Fn::Not": [{ "Fn::Equals": [{ Ref: "KeyName" }, ""] }] },
    },
    Resources: R,
    Outputs: { VpcId: { Value: { Ref: V } } },
  };
  return {
    body,
    parameters: P,
    manual,
    resources: [...logical.entries()].map(([k, v]) => {
      const [type, id] = k.split(":");
      return { type: type!, id: id!, logical: v };
    }),
    bytes: Buffer.byteLength(JSON.stringify(body)),
  };
}

// What differs between two versions, resource by resource.
export function diffTemplates(a: Record<string, any>, b: Record<string, any>) {
  const ra = (a.Resources ?? {}) as Record<string, unknown>;
  const rb = (b.Resources ?? {}) as Record<string, unknown>;
  const keys = [...new Set([...Object.keys(ra), ...Object.keys(rb)])].sort();
  return keys
    .map((k) => ({
      logical: k,
      change: !(k in ra)
        ? "added"
        : !(k in rb)
          ? "removed"
          : JSON.stringify(ra[k]) !== JSON.stringify(rb[k])
            ? "changed"
            : null,
    }))
    .filter((x) => x.change) as Array<{
    logical: string;
    change: "added" | "removed" | "changed";
  }>;
}
