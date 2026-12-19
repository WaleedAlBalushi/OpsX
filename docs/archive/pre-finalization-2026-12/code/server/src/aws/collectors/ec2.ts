import {
  DescribeAddressesCommand,
  DescribeImagesCommand,
  DescribeInstancesCommand,
  DescribeNetworkAclsCommand,
  DescribeNetworkInterfacesCommand,
  DescribeSecurityGroupsCommand,
  DescribeSnapshotsCommand,
  DescribeVolumesCommand,
  EC2Client,
  type IpPermission,
} from "@aws-sdk/client-ec2";
import { normalizeInstance, normalizeVolume } from "../reads";
import {
  type AwsCollector,
  type LinkRow,
  type ResourceRow,
  iso,
  paged,
  tagsOf,
} from "./types";

// EC2 compute, storage and security-group collectors. Read-only Describe calls; public addresses are recorded only as
// "has one" (as in Stage 4a), never the address itself.

const dry = (send: () => Promise<unknown>) => send();

export const instances: AwsCollector = {
  id: "ec2.instances",
  title: "EC2 instances",
  service: "ec2",
  category: "compute",
  types: ["ec2_instance"],
  scope: "regional",
  actions: ["ec2:DescribeInstances"],
  intervalMin: 15,
  probe: (c) =>
    dry(() =>
      c
        .client(EC2Client)
        .send(new DescribeInstancesCommand({ DryRun: true, MaxResults: 5 })),
    ),
  async collect(c) {
    const ec2 = c.client(EC2Client);
    const r = await paged(async (t) => {
      const o = await ec2.send(
        new DescribeInstancesCommand({ MaxResults: 100, NextToken: t }),
      );
      return {
        items: (o.Reservations ?? []).flatMap((x) => x.Instances ?? []),
        next: o.NextToken,
      };
    });
    const rows: ResourceRow[] = [];
    const links: LinkRow[] = [];
    for (const i of r.items) {
      if (!i.InstanceId) continue;
      const n = normalizeInstance(i);
      const enis = (i.NetworkInterfaces ?? [])
        .map((e) => e.NetworkInterfaceId)
        .filter(Boolean) as string[];
      rows.push({
        type: "ec2_instance",
        id: n.id,
        name: n.name,
        state: n.state,
        tags: n.tags,
        config: {
          ...n.config,
          networkInterfaces: enis,
          iamProfile: i.IamInstanceProfile?.Arn ?? null,
        },
      });
      const ev = (field: string) => ({ call: "ec2:DescribeInstances", field });
      if (n.config.subnetId)
        links.push({
          fromType: "ec2_instance",
          fromId: n.id,
          relation: "in_subnet",
          toType: "subnet",
          toId: n.config.subnetId,
          evidence: ev("SubnetId"),
        });
      if (n.config.vpcId)
        links.push({
          fromType: "ec2_instance",
          fromId: n.id,
          relation: "in_vpc",
          toType: "vpc",
          toId: n.config.vpcId,
          evidence: ev("VpcId"),
        });
      for (const g of n.config.securityGroups)
        links.push({
          fromType: "ec2_instance",
          fromId: n.id,
          relation: "uses",
          toType: "security_group",
          toId: g,
          evidence: ev("SecurityGroups[].GroupId"),
        });
    }
    return { rows, links, complete: r.complete };
  },
};

export const volumes: AwsCollector = {
  id: "ec2.volumes",
  title: "EBS volumes",
  service: "ec2",
  category: "storage",
  types: ["ebs_volume"],
  scope: "regional",
  actions: ["ec2:DescribeVolumes"],
  intervalMin: 15,
  probe: (c) =>
    dry(() =>
      c
        .client(EC2Client)
        .send(new DescribeVolumesCommand({ DryRun: true, MaxResults: 5 })),
    ),
  async collect(c) {
    const ec2 = c.client(EC2Client);
    const r = await paged(async (t) => {
      const o = await ec2.send(
        new DescribeVolumesCommand({ MaxResults: 500, NextToken: t }),
      );
      return { items: o.Volumes ?? [], next: o.NextToken };
    });
    const rows: ResourceRow[] = [];
    const links: LinkRow[] = [];
    for (const v of r.items) {
      if (!v.VolumeId) continue;
      const n = normalizeVolume(v);
      rows.push({
        type: "ebs_volume",
        id: n.id,
        name: n.name,
        state: n.state,
        tags: n.tags,
        config: {
          ...n.config,
          snapshotId: v.SnapshotId || null,
          kmsKey: v.KmsKeyId ?? null,
        },
      });
      for (const a of n.config.attachments)
        links.push({
          fromType: "ebs_volume",
          fromId: n.id,
          relation: "attached_to",
          toType: "ec2_instance",
          toId: a.instanceId,
          evidence: {
            call: "ec2:DescribeVolumes",
            field: "Attachments[].InstanceId",
            detail: a.device ?? undefined,
          },
        });
    }
    return { rows, links, complete: r.complete };
  },
};

export const snapshots: AwsCollector = {
  id: "ec2.snapshots",
  title: "EBS snapshots (owned)",
  service: "ec2",
  category: "storage",
  types: ["ebs_snapshot"],
  scope: "regional",
  actions: ["ec2:DescribeSnapshots"],
  intervalMin: 60,
  probe: (c) =>
    dry(() =>
      c
        .client(EC2Client)
        .send(
          new DescribeSnapshotsCommand({
            DryRun: true,
            OwnerIds: ["self"],
            MaxResults: 5,
          }),
        ),
    ),
  async collect(c) {
    const ec2 = c.client(EC2Client);
    const r = await paged(async (t) => {
      const o = await ec2.send(
        new DescribeSnapshotsCommand({
          OwnerIds: ["self"],
          MaxResults: 1000,
          NextToken: t,
        }),
      );
      return { items: o.Snapshots ?? [], next: o.NextToken };
    });
    const rows: ResourceRow[] = [];
    const links: LinkRow[] = [];
    for (const s of r.items) {
      if (!s.SnapshotId) continue;
      const tags = tagsOf(s.Tags);
      rows.push({
        type: "ebs_snapshot",
        id: s.SnapshotId,
        name: tags.Name ?? null,
        state: s.State ?? null,
        tags,
        config: {
          volumeId: s.VolumeId ?? null,
          sizeGiB: s.VolumeSize ?? null,
          encrypted: s.Encrypted ?? null,
          startTime: iso(s.StartTime),
          description: s.Description?.slice(0, 200) ?? null,
          storageTier: s.StorageTier ?? null,
        },
      });
      if (s.VolumeId && s.VolumeId !== "vol-ffffffff")
        links.push({
          fromType: "ebs_snapshot",
          fromId: s.SnapshotId,
          relation: "created_from",
          toType: "ebs_volume",
          toId: s.VolumeId,
          evidence: { call: "ec2:DescribeSnapshots", field: "VolumeId" },
        });
    }
    return { rows, links, complete: r.complete };
  },
};

export const images: AwsCollector = {
  id: "ec2.images",
  title: "AMIs (owned)",
  service: "ec2",
  category: "compute",
  types: ["ami"],
  scope: "regional",
  actions: ["ec2:DescribeImages"],
  intervalMin: 60,
  probe: (c) =>
    dry(() =>
      c
        .client(EC2Client)
        .send(
          new DescribeImagesCommand({
            DryRun: true,
            Owners: ["self"],
            MaxResults: 5,
          }),
        ),
    ),
  async collect(c) {
    const ec2 = c.client(EC2Client);
    const r = await paged(async (t) => {
      const o = await ec2.send(
        new DescribeImagesCommand({
          Owners: ["self"],
          MaxResults: 1000,
          NextToken: t,
        }),
      );
      return { items: o.Images ?? [], next: o.NextToken };
    });
    const rows: ResourceRow[] = r.items
      .filter((i) => i.ImageId)
      .map((i) => {
        const tags = tagsOf(i.Tags);
        return {
          type: "ami",
          id: i.ImageId!,
          name: i.Name ?? tags.Name ?? null,
          state: i.State ?? null,
          tags,
          config: {
            architecture: i.Architecture ?? null,
            platform: i.PlatformDetails ?? null,
            created: i.CreationDate ?? null,
            public: i.Public ?? null,
            deprecation: i.DeprecationTime ?? null,
          },
        };
      });
    return { rows, links: [], complete: r.complete };
  },
};

export const networkInterfaces: AwsCollector = {
  id: "ec2.network_interfaces",
  title: "Network interfaces",
  service: "ec2",
  category: "network",
  types: ["network_interface"],
  scope: "regional",
  actions: ["ec2:DescribeNetworkInterfaces"],
  intervalMin: 15,
  probe: (c) =>
    dry(() =>
      c
        .client(EC2Client)
        .send(
          new DescribeNetworkInterfacesCommand({ DryRun: true, MaxResults: 5 }),
        ),
    ),
  async collect(c) {
    const ec2 = c.client(EC2Client);
    const r = await paged(async (t) => {
      const o = await ec2.send(
        new DescribeNetworkInterfacesCommand({
          MaxResults: 1000,
          NextToken: t,
        }),
      );
      return { items: o.NetworkInterfaces ?? [], next: o.NextToken };
    });
    const rows: ResourceRow[] = [];
    const links: LinkRow[] = [];
    for (const e of r.items) {
      const id = e.NetworkInterfaceId;
      if (!id) continue;
      const tags = tagsOf(e.TagSet);
      rows.push({
        type: "network_interface",
        id,
        name: tags.Name ?? null,
        state: e.Status ?? null,
        tags,
        config: {
          interfaceType: e.InterfaceType ?? null,
          description: e.Description?.slice(0, 200) ?? null,
          requesterManaged: e.RequesterManaged ?? false,
          zone: e.AvailabilityZone ?? null,
          vpcId: e.VpcId ?? null,
          subnetId: e.SubnetId ?? null,
          privateIp: e.PrivateIpAddress ?? null,
          hasPublicIp: !!e.Association?.PublicIp,
          securityGroups: (e.Groups ?? [])
            .map((g) => g.GroupId)
            .filter(Boolean),
          attachedInstance: e.Attachment?.InstanceId ?? null,
          sourceDestCheck: e.SourceDestCheck ?? null,
        },
      });
      const ev = (field: string) => ({
        call: "ec2:DescribeNetworkInterfaces",
        field,
      });
      if (e.SubnetId)
        links.push({
          fromType: "network_interface",
          fromId: id,
          relation: "in_subnet",
          toType: "subnet",
          toId: e.SubnetId,
          evidence: ev("SubnetId"),
        });
      if (e.Attachment?.InstanceId)
        links.push({
          fromType: "network_interface",
          fromId: id,
          relation: "attached_to",
          toType: "ec2_instance",
          toId: e.Attachment.InstanceId,
          evidence: ev("Attachment.InstanceId"),
        });
      for (const g of e.Groups ?? [])
        if (g.GroupId)
          links.push({
            fromType: "network_interface",
            fromId: id,
            relation: "uses",
            toType: "security_group",
            toId: g.GroupId,
            evidence: ev("Groups[].GroupId"),
          });
    }
    return { rows, links, complete: r.complete };
  },
};

export const elasticIps: AwsCollector = {
  id: "ec2.elastic_ips",
  title: "Elastic IP addresses",
  service: "ec2",
  category: "network",
  types: ["elastic_ip"],
  scope: "regional",
  actions: ["ec2:DescribeAddresses"],
  intervalMin: 15,
  probe: (c) =>
    dry(() =>
      c.client(EC2Client).send(new DescribeAddressesCommand({ DryRun: true })),
    ),
  async collect(c) {
    // DescribeAddresses has no paging: one call returns all addresses in the Region.
    const o = await c.client(EC2Client).send(new DescribeAddressesCommand({}));
    const rows: ResourceRow[] = [];
    const links: LinkRow[] = [];
    for (const a of o.Addresses ?? []) {
      const id = a.AllocationId ?? a.PublicIp;
      if (!id) continue;
      const tags = tagsOf(a.Tags);
      rows.push({
        type: "elastic_ip",
        id,
        name: tags.Name ?? null,
        state: a.AssociationId ? "associated" : "unassociated",
        tags,
        config: {
          domain: a.Domain ?? null,
          instanceId: a.InstanceId ?? null,
          networkInterfaceId: a.NetworkInterfaceId ?? null,
          borderGroup: a.NetworkBorderGroup ?? null,
        },
      });
      if (a.NetworkInterfaceId)
        links.push({
          fromType: "elastic_ip",
          fromId: id,
          relation: "attached_to",
          toType: "network_interface",
          toId: a.NetworkInterfaceId,
          evidence: {
            call: "ec2:DescribeAddresses",
            field: "NetworkInterfaceId",
          },
        });
      else if (a.InstanceId)
        links.push({
          fromType: "elastic_ip",
          fromId: id,
          relation: "attached_to",
          toType: "ec2_instance",
          toId: a.InstanceId,
          evidence: { call: "ec2:DescribeAddresses", field: "InstanceId" },
        });
    }
    return { rows, links, complete: true };
  },
};

// One security-group rule in OpsX's shape: what it allows, from or to where, nothing else.
export function rulesOf(perms: IpPermission[] | undefined) {
  return (perms ?? []).map((p) => ({
    protocol: p.IpProtocol === "-1" ? "all" : (p.IpProtocol ?? null),
    from: p.FromPort ?? null,
    to: p.ToPort ?? null,
    cidrs: (p.IpRanges ?? []).map((x) => x.CidrIp).filter(Boolean) as string[],
    ipv6: (p.Ipv6Ranges ?? [])
      .map((x) => x.CidrIpv6)
      .filter(Boolean) as string[],
    prefixLists: (p.PrefixListIds ?? [])
      .map((x) => x.PrefixListId)
      .filter(Boolean) as string[],
    groups: (p.UserIdGroupPairs ?? []).map((x) => ({
      id: x.GroupId ?? null,
      account: x.UserId ?? null,
    })),
    descriptions: [
      ...(p.IpRanges ?? []).map((x) => x.Description),
      ...(p.Ipv6Ranges ?? []).map((x) => x.Description),
      ...(p.UserIdGroupPairs ?? []).map((x) => x.Description),
    ]
      .filter(Boolean)
      .map((d) => String(d).slice(0, 120)),
  }));
}

export const securityGroups: AwsCollector = {
  id: "ec2.security_groups",
  title: "Security groups",
  service: "ec2",
  category: "network",
  types: ["security_group"],
  scope: "regional",
  actions: ["ec2:DescribeSecurityGroups"],
  intervalMin: 15,
  probe: (c) =>
    dry(() =>
      c
        .client(EC2Client)
        .send(
          new DescribeSecurityGroupsCommand({ DryRun: true, MaxResults: 5 }),
        ),
    ),
  async collect(c) {
    const ec2 = c.client(EC2Client);
    const r = await paged(async (t) => {
      const o = await ec2.send(
        new DescribeSecurityGroupsCommand({ MaxResults: 1000, NextToken: t }),
      );
      return { items: o.SecurityGroups ?? [], next: o.NextToken };
    });
    const rows: ResourceRow[] = [];
    const links: LinkRow[] = [];
    for (const g of r.items) {
      if (!g.GroupId) continue;
      const tags = tagsOf(g.Tags);
      const ingress = rulesOf(g.IpPermissions);
      const egress = rulesOf(g.IpPermissionsEgress);
      rows.push({
        type: "security_group",
        id: g.GroupId,
        name: g.GroupName ?? tags.Name ?? null,
        state: null,
        tags,
        config: {
          vpcId: g.VpcId ?? null,
          description: g.Description?.slice(0, 200) ?? null,
          ingress,
          egress,
        },
      });
      if (g.VpcId)
        links.push({
          fromType: "security_group",
          fromId: g.GroupId,
          relation: "in_vpc",
          toType: "vpc",
          toId: g.VpcId,
          evidence: { call: "ec2:DescribeSecurityGroups", field: "VpcId" },
        });
      // A rule naming another group is a configured permission, not proof of traffic.
      for (const rule of ingress)
        for (const ref of rule.groups)
          if (ref.id && ref.id !== g.GroupId)
            links.push({
              fromType: "security_group",
              fromId: g.GroupId,
              relation: "allows_from",
              toType: "security_group",
              toId: ref.id,
              evidence: {
                call: "ec2:DescribeSecurityGroups",
                field: "IpPermissions[].UserIdGroupPairs",
                detail: `${rule.protocol ?? "?"} ${rule.from ?? "*"}-${rule.to ?? "*"}`,
              },
            });
    }
    return { rows, links, complete: r.complete };
  },
};

export const networkAcls: AwsCollector = {
  id: "vpc.network_acls",
  title: "Network ACLs",
  service: "ec2",
  category: "network",
  types: ["network_acl"],
  scope: "regional",
  actions: ["ec2:DescribeNetworkAcls"],
  intervalMin: 15,
  probe: (c) =>
    dry(() =>
      c
        .client(EC2Client)
        .send(new DescribeNetworkAclsCommand({ DryRun: true, MaxResults: 5 })),
    ),
  async collect(c) {
    const ec2 = c.client(EC2Client);
    const r = await paged(async (t) => {
      const o = await ec2.send(
        new DescribeNetworkAclsCommand({ MaxResults: 1000, NextToken: t }),
      );
      return { items: o.NetworkAcls ?? [], next: o.NextToken };
    });
    const rows: ResourceRow[] = [];
    const links: LinkRow[] = [];
    for (const n of r.items) {
      if (!n.NetworkAclId) continue;
      const tags = tagsOf(n.Tags);
      rows.push({
        type: "network_acl",
        id: n.NetworkAclId,
        name: tags.Name ?? null,
        state: null,
        tags,
        config: {
          vpcId: n.VpcId ?? null,
          isDefault: n.IsDefault ?? false,
          entries: (n.Entries ?? [])
            .map((e) => ({
              rule: e.RuleNumber ?? null,
              egress: e.Egress ?? false,
              action: e.RuleAction ?? null,
              protocol: e.Protocol === "-1" ? "all" : (e.Protocol ?? null),
              cidr: e.CidrBlock ?? e.Ipv6CidrBlock ?? null,
              from: e.PortRange?.From ?? null,
              to: e.PortRange?.To ?? null,
            }))
            .sort(
              (a, b) =>
                Number(a.egress) - Number(b.egress) ||
                (a.rule ?? 0) - (b.rule ?? 0),
            ),
          subnets: (n.Associations ?? [])
            .map((a) => a.SubnetId)
            .filter(Boolean),
        },
      });
      if (n.VpcId)
        links.push({
          fromType: "network_acl",
          fromId: n.NetworkAclId,
          relation: "in_vpc",
          toType: "vpc",
          toId: n.VpcId,
          evidence: { call: "ec2:DescribeNetworkAcls", field: "VpcId" },
        });
      for (const a of n.Associations ?? [])
        if (a.SubnetId)
          links.push({
            fromType: "network_acl",
            fromId: n.NetworkAclId,
            relation: "associated_with",
            toType: "subnet",
            toId: a.SubnetId,
            evidence: {
              call: "ec2:DescribeNetworkAcls",
              field: "Associations[].SubnetId",
            },
          });
    }
    return { rows, links, complete: r.complete };
  },
};
