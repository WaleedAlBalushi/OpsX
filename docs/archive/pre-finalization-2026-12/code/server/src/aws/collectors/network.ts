import {
  DescribeCustomerGatewaysCommand,
  DescribeEgressOnlyInternetGatewaysCommand,
  DescribeInternetGatewaysCommand,
  DescribeNatGatewaysCommand,
  DescribeRouteTablesCommand,
  DescribeSubnetsCommand,
  DescribeTransitGatewayAttachmentsCommand,
  DescribeTransitGatewaysCommand,
  DescribeVpcEndpointsCommand,
  DescribeVpcPeeringConnectionsCommand,
  DescribeVpcsCommand,
  DescribeVpnConnectionsCommand,
  DescribeVpnGatewaysCommand,
  EC2Client,
  type Route,
} from "@aws-sdk/client-ec2";
import {
  type AwsCollector,
  type LinkRow,
  type ResourceRow,
  iso,
  paged,
  tagsOf,
} from "./types";

// VPC collectors: the network skeleton the architecture diagram is drawn from. Read-only Describe calls.

const ec2 = (c: Parameters<AwsCollector["collect"]>[0]) => c.client(EC2Client);

export const vpcs: AwsCollector = {
  id: "vpc.vpcs",
  title: "VPCs",
  service: "ec2",
  category: "network",
  types: ["vpc"],
  scope: "regional",
  actions: ["ec2:DescribeVpcs"],
  intervalMin: 15,
  probe: (c) =>
    ec2(c).send(new DescribeVpcsCommand({ DryRun: true, MaxResults: 5 })),
  async collect(c) {
    const r = await paged(async (t) => {
      const o = await ec2(c).send(
        new DescribeVpcsCommand({ MaxResults: 1000, NextToken: t }),
      );
      return { items: o.Vpcs ?? [], next: o.NextToken };
    });
    const rows: ResourceRow[] = r.items
      .filter((v) => v.VpcId)
      .map((v) => {
        const tags = tagsOf(v.Tags);
        return {
          type: "vpc",
          id: v.VpcId!,
          name: tags.Name ?? null,
          state: v.State ?? null,
          tags,
          config: {
            cidr: v.CidrBlock ?? null,
            cidrs: (v.CidrBlockAssociationSet ?? [])
              .map((x) => x.CidrBlock)
              .filter(Boolean),
            ipv6: (v.Ipv6CidrBlockAssociationSet ?? [])
              .map((x) => x.Ipv6CidrBlock)
              .filter(Boolean),
            isDefault: v.IsDefault ?? false,
            tenancy: v.InstanceTenancy ?? null,
          },
        };
      });
    return { rows, links: [], complete: r.complete };
  },
};

export const subnets: AwsCollector = {
  id: "vpc.subnets",
  title: "Subnets",
  service: "ec2",
  category: "network",
  types: ["subnet"],
  scope: "regional",
  actions: ["ec2:DescribeSubnets"],
  intervalMin: 15,
  probe: (c) =>
    ec2(c).send(new DescribeSubnetsCommand({ DryRun: true, MaxResults: 5 })),
  async collect(c) {
    const r = await paged(async (t) => {
      const o = await ec2(c).send(
        new DescribeSubnetsCommand({ MaxResults: 1000, NextToken: t }),
      );
      return { items: o.Subnets ?? [], next: o.NextToken };
    });
    const rows: ResourceRow[] = [];
    const links: LinkRow[] = [];
    for (const s of r.items) {
      if (!s.SubnetId) continue;
      const tags = tagsOf(s.Tags);
      rows.push({
        type: "subnet",
        id: s.SubnetId,
        name: tags.Name ?? null,
        state: s.State ?? null,
        tags,
        config: {
          vpcId: s.VpcId ?? null,
          cidr: s.CidrBlock ?? null,
          zone: s.AvailabilityZone ?? null,
          zoneId: s.AvailabilityZoneId ?? null,
          mapPublicIpOnLaunch: s.MapPublicIpOnLaunch ?? false,
          defaultForAz: s.DefaultForAz ?? false,
        },
        // Changes all the time: kept, but not a configuration change.
        status: { availableIps: s.AvailableIpAddressCount ?? null },
      });
      if (s.VpcId)
        links.push({
          fromType: "subnet",
          fromId: s.SubnetId,
          relation: "in_vpc",
          toType: "vpc",
          toId: s.VpcId,
          evidence: { call: "ec2:DescribeSubnets", field: "VpcId" },
        });
    }
    return { rows, links, complete: r.complete };
  },
};

// The target of a route as [type, id], or null for local / unknown targets.
export function routeTarget(rt: Route): [string, string] | null {
  if (rt.GatewayId === "local") return null;
  if (rt.GatewayId?.startsWith("igw-"))
    return ["internet_gateway", rt.GatewayId];
  if (rt.GatewayId?.startsWith("vgw-")) return ["vpn_gateway", rt.GatewayId];
  if (rt.GatewayId?.startsWith("vpce-")) return ["vpc_endpoint", rt.GatewayId];
  if (rt.NatGatewayId) return ["nat_gateway", rt.NatGatewayId];
  if (rt.TransitGatewayId) return ["transit_gateway", rt.TransitGatewayId];
  if (rt.VpcPeeringConnectionId)
    return ["vpc_peering", rt.VpcPeeringConnectionId];
  if (rt.EgressOnlyInternetGatewayId)
    return ["egress_only_igw", rt.EgressOnlyInternetGatewayId];
  if (rt.NetworkInterfaceId)
    return ["network_interface", rt.NetworkInterfaceId];
  if (rt.InstanceId) return ["ec2_instance", rt.InstanceId];
  if (rt.GatewayId) return ["gateway", rt.GatewayId];
  return null;
}

export const routeTables: AwsCollector = {
  id: "vpc.route_tables",
  title: "Route tables",
  service: "ec2",
  category: "network",
  types: ["route_table"],
  scope: "regional",
  actions: ["ec2:DescribeRouteTables"],
  intervalMin: 15,
  probe: (c) =>
    ec2(c).send(
      new DescribeRouteTablesCommand({ DryRun: true, MaxResults: 5 }),
    ),
  async collect(c) {
    const r = await paged(async (t) => {
      const o = await ec2(c).send(
        new DescribeRouteTablesCommand({ MaxResults: 100, NextToken: t }),
      );
      return { items: o.RouteTables ?? [], next: o.NextToken };
    });
    const rows: ResourceRow[] = [];
    const links: LinkRow[] = [];
    for (const t of r.items) {
      const id = t.RouteTableId;
      if (!id) continue;
      const tags = tagsOf(t.Tags);
      const routes = (t.Routes ?? []).map((rt) => {
        const target = routeTarget(rt);
        return {
          destination:
            rt.DestinationCidrBlock ??
            rt.DestinationIpv6CidrBlock ??
            rt.DestinationPrefixListId ??
            null,
          target:
            rt.GatewayId === "local" ? "local" : target ? target[1] : null,
          targetType:
            rt.GatewayId === "local" ? "local" : target ? target[0] : null,
          state: rt.State ?? null,
          origin: rt.Origin ?? null,
        };
      });
      const main = (t.Associations ?? []).some((a) => a.Main);
      const subnetIds = (t.Associations ?? [])
        .map((a) => a.SubnetId)
        .filter(Boolean) as string[];
      rows.push({
        type: "route_table",
        id,
        name: tags.Name ?? null,
        state: null,
        tags,
        config: {
          vpcId: t.VpcId ?? null,
          main,
          subnets: subnetIds,
          gateways: (t.Associations ?? [])
            .map((a) => a.GatewayId)
            .filter(Boolean),
          routes,
        },
      });
      if (t.VpcId)
        links.push({
          fromType: "route_table",
          fromId: id,
          relation: "in_vpc",
          toType: "vpc",
          toId: t.VpcId,
          evidence: { call: "ec2:DescribeRouteTables", field: "VpcId" },
        });
      for (const s of subnetIds)
        links.push({
          fromType: "route_table",
          fromId: id,
          relation: "associated_with",
          toType: "subnet",
          toId: s,
          evidence: {
            call: "ec2:DescribeRouteTables",
            field: "Associations[].SubnetId",
          },
        });
      for (const rt of t.Routes ?? []) {
        const target = routeTarget(rt);
        if (!target) continue;
        const dest =
          rt.DestinationCidrBlock ??
          rt.DestinationIpv6CidrBlock ??
          rt.DestinationPrefixListId ??
          "?";
        links.push({
          fromType: "route_table",
          fromId: id,
          relation: "routes_to",
          toType: target[0],
          toId: target[1],
          evidence: {
            call: "ec2:DescribeRouteTables",
            field: "Routes[]",
            detail: `${dest}${rt.State === "blackhole" ? " (blackhole)" : ""}`,
          },
        });
      }
    }
    return { rows, links, complete: r.complete };
  },
};

export const internetGateways: AwsCollector = {
  id: "vpc.internet_gateways",
  title: "Internet gateways",
  service: "ec2",
  category: "network",
  types: ["internet_gateway", "egress_only_igw"],
  scope: "regional",
  actions: [
    "ec2:DescribeInternetGateways",
    "ec2:DescribeEgressOnlyInternetGateways",
  ],
  intervalMin: 15,
  probe: (c) =>
    ec2(c).send(
      new DescribeInternetGatewaysCommand({ DryRun: true, MaxResults: 5 }),
    ),
  async collect(c) {
    const igw = await paged(async (t) => {
      const o = await ec2(c).send(
        new DescribeInternetGatewaysCommand({ MaxResults: 1000, NextToken: t }),
      );
      return { items: o.InternetGateways ?? [], next: o.NextToken };
    });
    const eigw = await paged(async (t) => {
      const o = await ec2(c).send(
        new DescribeEgressOnlyInternetGatewaysCommand({
          MaxResults: 255,
          NextToken: t,
        }),
      );
      return { items: o.EgressOnlyInternetGateways ?? [], next: o.NextToken };
    });
    const rows: ResourceRow[] = [];
    const links: LinkRow[] = [];
    for (const g of igw.items) {
      if (!g.InternetGatewayId) continue;
      const tags = tagsOf(g.Tags);
      const att = (g.Attachments ?? []).filter((a) => a.VpcId);
      rows.push({
        type: "internet_gateway",
        id: g.InternetGatewayId,
        name: tags.Name ?? null,
        state: att[0]?.State ?? "detached",
        tags,
        config: { vpcs: att.map((a) => a.VpcId) },
      });
      for (const a of att)
        links.push({
          fromType: "internet_gateway",
          fromId: g.InternetGatewayId,
          relation: "attached_to",
          toType: "vpc",
          toId: a.VpcId!,
          evidence: {
            call: "ec2:DescribeInternetGateways",
            field: "Attachments[].VpcId",
          },
        });
    }
    for (const g of eigw.items) {
      if (!g.EgressOnlyInternetGatewayId) continue;
      const tags = tagsOf(g.Tags);
      const att = (g.Attachments ?? []).filter((a) => a.VpcId);
      rows.push({
        type: "egress_only_igw",
        id: g.EgressOnlyInternetGatewayId,
        name: tags.Name ?? null,
        state: att[0]?.State ?? "detached",
        tags,
        config: { vpcs: att.map((a) => a.VpcId) },
      });
      for (const a of att)
        links.push({
          fromType: "egress_only_igw",
          fromId: g.EgressOnlyInternetGatewayId,
          relation: "attached_to",
          toType: "vpc",
          toId: a.VpcId!,
          evidence: {
            call: "ec2:DescribeEgressOnlyInternetGateways",
            field: "Attachments[].VpcId",
          },
        });
    }
    return { rows, links, complete: igw.complete && eigw.complete };
  },
};

export const natGateways: AwsCollector = {
  id: "vpc.nat_gateways",
  title: "NAT gateways",
  service: "ec2",
  category: "network",
  types: ["nat_gateway"],
  scope: "regional",
  actions: ["ec2:DescribeNatGateways"],
  intervalMin: 15,
  probe: (c) =>
    ec2(c).send(
      new DescribeNatGatewaysCommand({ DryRun: true, MaxResults: 5 }),
    ),
  async collect(c) {
    const r = await paged(async (t) => {
      const o = await ec2(c).send(
        new DescribeNatGatewaysCommand({ MaxResults: 1000, NextToken: t }),
      );
      return { items: o.NatGateways ?? [], next: o.NextToken };
    });
    const rows: ResourceRow[] = [];
    const links: LinkRow[] = [];
    for (const n of r.items) {
      if (!n.NatGatewayId) continue;
      const tags = tagsOf(n.Tags);
      rows.push({
        type: "nat_gateway",
        id: n.NatGatewayId,
        name: tags.Name ?? null,
        state: n.State ?? null,
        tags,
        config: {
          vpcId: n.VpcId ?? null,
          subnetId: n.SubnetId ?? null,
          connectivity: n.ConnectivityType ?? null,
          created: iso(n.CreateTime),
          networkInterfaces: (n.NatGatewayAddresses ?? [])
            .map((a) => a.NetworkInterfaceId)
            .filter(Boolean),
          failure: n.FailureMessage ?? null,
        },
      });
      if (n.SubnetId)
        links.push({
          fromType: "nat_gateway",
          fromId: n.NatGatewayId,
          relation: "in_subnet",
          toType: "subnet",
          toId: n.SubnetId,
          evidence: { call: "ec2:DescribeNatGateways", field: "SubnetId" },
        });
    }
    return { rows, links, complete: r.complete };
  },
};

export const vpcEndpoints: AwsCollector = {
  id: "vpc.endpoints",
  title: "VPC endpoints",
  service: "ec2",
  category: "network",
  types: ["vpc_endpoint"],
  scope: "regional",
  actions: ["ec2:DescribeVpcEndpoints"],
  intervalMin: 15,
  probe: (c) =>
    ec2(c).send(
      new DescribeVpcEndpointsCommand({ DryRun: true, MaxResults: 5 }),
    ),
  async collect(c) {
    const r = await paged(async (t) => {
      const o = await ec2(c).send(
        new DescribeVpcEndpointsCommand({ MaxResults: 1000, NextToken: t }),
      );
      return { items: o.VpcEndpoints ?? [], next: o.NextToken };
    });
    const rows: ResourceRow[] = [];
    const links: LinkRow[] = [];
    for (const e of r.items) {
      const id = e.VpcEndpointId;
      if (!id) continue;
      const tags = tagsOf(e.Tags);
      // The endpoint policy document is not stored here (Security & IAM reads policies in B2).
      rows.push({
        type: "vpc_endpoint",
        id,
        name: tags.Name ?? e.ServiceName ?? null,
        state: e.State ?? null,
        tags,
        config: {
          vpcId: e.VpcId ?? null,
          service: e.ServiceName ?? null,
          endpointType: e.VpcEndpointType ?? null,
          privateDns: e.PrivateDnsEnabled ?? null,
          subnets: e.SubnetIds ?? [],
          routeTables: e.RouteTableIds ?? [],
          securityGroups: (e.Groups ?? []).map((g) => g.GroupId),
        },
      });
      const ev = (field: string) => ({
        call: "ec2:DescribeVpcEndpoints",
        field,
      });
      if (e.VpcId)
        links.push({
          fromType: "vpc_endpoint",
          fromId: id,
          relation: "in_vpc",
          toType: "vpc",
          toId: e.VpcId,
          evidence: ev("VpcId"),
        });
      for (const s of e.SubnetIds ?? [])
        links.push({
          fromType: "vpc_endpoint",
          fromId: id,
          relation: "in_subnet",
          toType: "subnet",
          toId: s,
          evidence: ev("SubnetIds[]"),
        });
      for (const g of e.Groups ?? [])
        if (g.GroupId)
          links.push({
            fromType: "vpc_endpoint",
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

export const peering: AwsCollector = {
  id: "vpc.peering",
  title: "VPC peering connections",
  service: "ec2",
  category: "network",
  types: ["vpc_peering"],
  scope: "regional",
  actions: ["ec2:DescribeVpcPeeringConnections"],
  intervalMin: 30,
  probe: (c) =>
    ec2(c).send(
      new DescribeVpcPeeringConnectionsCommand({ DryRun: true, MaxResults: 5 }),
    ),
  async collect(c) {
    const r = await paged(async (t) => {
      const o = await ec2(c).send(
        new DescribeVpcPeeringConnectionsCommand({
          MaxResults: 1000,
          NextToken: t,
        }),
      );
      return { items: o.VpcPeeringConnections ?? [], next: o.NextToken };
    });
    const rows: ResourceRow[] = [];
    const links: LinkRow[] = [];
    for (const p of r.items) {
      const id = p.VpcPeeringConnectionId;
      if (!id) continue;
      const tags = tagsOf(p.Tags);
      const side = (s?: {
        VpcId?: string;
        OwnerId?: string;
        Region?: string;
        CidrBlock?: string;
      }) => ({
        vpcId: s?.VpcId ?? null,
        account: s?.OwnerId ?? null,
        region: s?.Region ?? null,
        cidr: s?.CidrBlock ?? null,
      });
      rows.push({
        type: "vpc_peering",
        id,
        name: tags.Name ?? null,
        state: p.Status?.Code ?? null,
        tags,
        config: {
          requester: side(p.RequesterVpcInfo),
          accepter: side(p.AccepterVpcInfo),
        },
      });
      for (const s of [p.RequesterVpcInfo, p.AccepterVpcInfo])
        if (s?.VpcId)
          links.push({
            fromType: "vpc_peering",
            fromId: id,
            relation: "connects",
            toType: "vpc",
            toId: s.VpcId,
            evidence: {
              call: "ec2:DescribeVpcPeeringConnections",
              field: "RequesterVpcInfo / AccepterVpcInfo",
            },
          });
    }
    return { rows, links, complete: r.complete };
  },
};

export const transitGateways: AwsCollector = {
  id: "vpc.transit_gateways",
  title: "Transit gateways",
  service: "ec2",
  category: "network",
  types: ["transit_gateway", "tgw_attachment"],
  scope: "regional",
  actions: [
    "ec2:DescribeTransitGateways",
    "ec2:DescribeTransitGatewayAttachments",
  ],
  intervalMin: 30,
  probe: (c) =>
    ec2(c).send(
      new DescribeTransitGatewaysCommand({ DryRun: true, MaxResults: 5 }),
    ),
  async collect(c) {
    const tg = await paged(async (t) => {
      const o = await ec2(c).send(
        new DescribeTransitGatewaysCommand({ MaxResults: 1000, NextToken: t }),
      );
      return { items: o.TransitGateways ?? [], next: o.NextToken };
    });
    const at = await paged(async (t) => {
      const o = await ec2(c).send(
        new DescribeTransitGatewayAttachmentsCommand({
          MaxResults: 1000,
          NextToken: t,
        }),
      );
      return { items: o.TransitGatewayAttachments ?? [], next: o.NextToken };
    });
    const rows: ResourceRow[] = [];
    const links: LinkRow[] = [];
    for (const g of tg.items) {
      if (!g.TransitGatewayId) continue;
      const tags = tagsOf(g.Tags);
      rows.push({
        type: "transit_gateway",
        id: g.TransitGatewayId,
        name: tags.Name ?? null,
        state: g.State ?? null,
        tags,
        config: {
          owner: g.OwnerId ?? null,
          asn: g.Options?.AmazonSideAsn ?? null,
        },
      });
    }
    for (const a of at.items) {
      const id = a.TransitGatewayAttachmentId;
      if (!id) continue;
      const tags = tagsOf(a.Tags);
      rows.push({
        type: "tgw_attachment",
        id,
        name: tags.Name ?? null,
        state: a.State ?? null,
        tags,
        config: {
          transitGatewayId: a.TransitGatewayId ?? null,
          resourceType: a.ResourceType ?? null,
          resourceId: a.ResourceId ?? null,
          resourceOwner: a.ResourceOwnerId ?? null,
        },
      });
      if (a.TransitGatewayId)
        links.push({
          fromType: "tgw_attachment",
          fromId: id,
          relation: "attached_to",
          toType: "transit_gateway",
          toId: a.TransitGatewayId,
          evidence: {
            call: "ec2:DescribeTransitGatewayAttachments",
            field: "TransitGatewayId",
          },
        });
      if (a.ResourceType === "vpc" && a.ResourceId)
        links.push({
          fromType: "tgw_attachment",
          fromId: id,
          relation: "connects",
          toType: "vpc",
          toId: a.ResourceId,
          evidence: {
            call: "ec2:DescribeTransitGatewayAttachments",
            field: "ResourceId",
          },
        });
      if (a.ResourceType === "vpn" && a.ResourceId)
        links.push({
          fromType: "tgw_attachment",
          fromId: id,
          relation: "connects",
          toType: "vpn_connection",
          toId: a.ResourceId,
          evidence: {
            call: "ec2:DescribeTransitGatewayAttachments",
            field: "ResourceId",
          },
        });
    }
    return { rows, links, complete: tg.complete && at.complete };
  },
};

// Site-to-Site VPN. AWS returns the full customer gateway configuration (including tunnel pre-shared keys) in
// DescribeVpnConnections: OpsX never stores it. Only state, tunnel status and what connects to what are kept.
export const vpn: AwsCollector = {
  id: "vpc.vpn",
  title: "Site-to-Site VPN",
  service: "ec2",
  category: "network",
  types: ["vpn_connection", "vpn_gateway", "customer_gateway"],
  scope: "regional",
  actions: [
    "ec2:DescribeVpnConnections",
    "ec2:DescribeVpnGateways",
    "ec2:DescribeCustomerGateways",
  ],
  intervalMin: 15,
  probe: (c) => ec2(c).send(new DescribeVpnGatewaysCommand({ DryRun: true })),
  async collect(c) {
    const [conns, vgws, cgws] = await Promise.all([
      ec2(c).send(new DescribeVpnConnectionsCommand({})),
      ec2(c).send(new DescribeVpnGatewaysCommand({})),
      ec2(c).send(new DescribeCustomerGatewaysCommand({})),
    ]);
    const rows: ResourceRow[] = [];
    const links: LinkRow[] = [];
    for (const v of conns.VpnConnections ?? []) {
      const id = v.VpnConnectionId;
      if (!id) continue;
      const tags = tagsOf(v.Tags);
      rows.push({
        type: "vpn_connection",
        id,
        name: tags.Name ?? null,
        state: v.State ?? null,
        tags,
        config: {
          vpnGatewayId: v.VpnGatewayId ?? null,
          transitGatewayId: v.TransitGatewayId ?? null,
          customerGatewayId: v.CustomerGatewayId ?? null,
          staticRoutesOnly: v.Options?.StaticRoutesOnly ?? null,
          category: v.Category ?? null,
        },
        status: {
          tunnels: (v.VgwTelemetry ?? []).map((t) => ({
            status: t.Status ?? null,
            changed: iso(t.LastStatusChange),
            message: t.StatusMessage?.slice(0, 120) ?? null,
          })),
        },
      });
      const ev = (field: string) => ({
        call: "ec2:DescribeVpnConnections",
        field,
      });
      if (v.VpnGatewayId)
        links.push({
          fromType: "vpn_connection",
          fromId: id,
          relation: "connects",
          toType: "vpn_gateway",
          toId: v.VpnGatewayId,
          evidence: ev("VpnGatewayId"),
        });
      if (v.TransitGatewayId)
        links.push({
          fromType: "vpn_connection",
          fromId: id,
          relation: "connects",
          toType: "transit_gateway",
          toId: v.TransitGatewayId,
          evidence: ev("TransitGatewayId"),
        });
      if (v.CustomerGatewayId)
        links.push({
          fromType: "vpn_connection",
          fromId: id,
          relation: "connects",
          toType: "customer_gateway",
          toId: v.CustomerGatewayId,
          evidence: ev("CustomerGatewayId"),
        });
    }
    for (const g of vgws.VpnGateways ?? []) {
      if (!g.VpnGatewayId) continue;
      const tags = tagsOf(g.Tags);
      const att = (g.VpcAttachments ?? []).filter(
        (a) => a.VpcId && a.State === "attached",
      );
      rows.push({
        type: "vpn_gateway",
        id: g.VpnGatewayId,
        name: tags.Name ?? null,
        state: g.State ?? null,
        tags,
        config: { asn: g.AmazonSideAsn ?? null, vpcs: att.map((a) => a.VpcId) },
      });
      for (const a of att)
        links.push({
          fromType: "vpn_gateway",
          fromId: g.VpnGatewayId,
          relation: "attached_to",
          toType: "vpc",
          toId: a.VpcId!,
          evidence: {
            call: "ec2:DescribeVpnGateways",
            field: "VpcAttachments[].VpcId",
          },
        });
    }
    for (const g of cgws.CustomerGateways ?? []) {
      if (!g.CustomerGatewayId) continue;
      const tags = tagsOf(g.Tags);
      // The on-premises device's public address is not stored, only that the gateway exists and its ASN.
      rows.push({
        type: "customer_gateway",
        id: g.CustomerGatewayId,
        name: tags.Name ?? g.DeviceName ?? null,
        state: g.State ?? null,
        tags,
        config: { bgpAsn: g.BgpAsn ?? null, type: g.Type ?? null },
      });
    }
    // These three calls have no paging: each returns everything in the Region.
    return { rows, links, complete: true };
  },
};
