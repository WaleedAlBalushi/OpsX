// AWS architecture topology (plan §7), built only from discovered resources and the links read from AWS. Pure: the
// controller loads rows, this arranges them as AWS diagrams do (account → Region → VPC → Availability Zone → subnet)
// and derives edges. Every node and edge keeps its evidence. Three layers stay apart: configured (read from AWS),
// measured (traffic evidence; not collected without approval) and inferred (a suggestion, never a working connection).

export interface Row {
  id: string;
  region: string;
  type: string;
  resource_id: string;
  name: string | null;
  state: string | null;
  tags: Record<string, string>;
  config: Record<string, any>;
  status: Record<string, any> | null;
  observed_at: string;
}
export interface Link {
  region: string;
  from_type: string;
  from_id: string;
  relation: string;
  to_type: string;
  to_id: string;
  layer: "configured" | "measured" | "inferred";
  evidence: { call: string; field: string; detail?: string };
}

export type Tone = "ok" | "warn" | "bad" | "unk" | "info";
export interface TNode {
  key: string;
  row: string;
  type: string;
  id: string;
  name: string;
  state: string | null;
  tone: Tone;
  health: string;
  badges: string[];
  children: TNode[];
  placed?: string; // how OpsX placed it, when AWS doesn't say directly
  subtype?: string; // e.g. application / network load balancer
}
export interface TSubnet extends TNode {
  cidr: string | null;
  zone: string | null;
  tier: "public" | "private" | "isolated";
  tierWhy: string;
  routeTable: { row: string; id: string; name: string } | null;
  nacl: { row: string; id: string; name: string } | null;
  nodes: TNode[];
}
export interface TVpc extends TNode {
  cidr: string | null;
  isDefault: boolean;
  zones: Array<{ zone: string; subnets: TSubnet[] }>;
  edge: TNode[]; // gateways on the VPC boundary
  lbs: Array<TNode & { zones: string[] }>;
  attached: TNode[]; // in the VPC, spanning subnets (VPC Lambda, interface endpoints, Auto Scaling, databases not placed)
  securityGroups: TNode[];
}
export interface TRegion {
  region: string;
  vpcs: TVpc[];
  connectivity: TNode[]; // transit gateways, peering, VPN, customer gateways
  services: TNode[]; // outside any VPC: S3, Lambda, others
  internet: boolean; // at least one internet gateway: draw the Internet
  other: { count: number; types: Array<{ type: string; n: number }> };
}
export interface TEdge {
  id: string;
  from: string;
  to: string;
  relation: string;
  kind: "route" | "lb" | "connectivity" | "security" | "inferred";
  layer: "configured" | "measured" | "inferred";
  label: string;
  evidence: Array<{ call: string; field: string; detail?: string }>;
}
export interface Topology {
  regions: TRegion[];
  edges: TEdge[];
  counts: Record<string, number>;
}

const key = (type: string, id: string) => `${type}:${id}`;
const DEFAULT_ROUTES = new Set(["0.0.0.0/0", "::/0"]);

export function health(r: Row): { tone: Tone; word: string } {
  const s = (r.state ?? "").toLowerCase();
  switch (r.type) {
    case "ec2_instance": {
      if (s === "running") {
        const st = r.status;
        if (!st)
          return { tone: "info", word: "Running · status checks not read" };
        const bad = [st.instanceStatus, st.systemStatus].some(
          (x: string | null) => x === "impaired",
        );
        const pending = [st.instanceStatus, st.systemStatus].some(
          (x: string | null) => x === "initializing",
        );
        return bad
          ? { tone: "bad", word: "Running · status check failed" }
          : pending
            ? { tone: "info", word: "Running · checks initializing" }
            : { tone: "ok", word: "Running · checks passed" };
      }
      if (s === "stopped" || s === "stopping")
        return { tone: "unk", word: s === "stopped" ? "Stopped" : "Stopping" };
      if (s === "pending") return { tone: "info", word: "Starting" };
      return { tone: "unk", word: r.state ?? "Unknown" };
    }
    case "nat_gateway":
      return s === "available"
        ? { tone: "ok", word: "Available" }
        : s === "failed"
          ? { tone: "bad", word: "Failed" }
          : { tone: "info", word: r.state ?? "Unknown" };
    case "load_balancer":
      return s === "active"
        ? { tone: "ok", word: "Active" }
        : s === "active_impaired" || s === "failed"
          ? { tone: "bad", word: r.state! }
          : { tone: "info", word: r.state ?? "Unknown" };
    case "vpn_connection": {
      const t: Array<{ status: string | null }> = r.status?.tunnels ?? [];
      const up = t.filter((x) => x.status === "UP").length;
      if (!t.length) return { tone: "info", word: r.state ?? "Unknown" };
      return up === t.length
        ? { tone: "ok", word: `${up}/${t.length} tunnels up` }
        : up
          ? { tone: "warn", word: `${up}/${t.length} tunnels up` }
          : { tone: "bad", word: "All tunnels down" };
    }
    case "rds_instance":
      return s === "available"
        ? { tone: "ok", word: "Available" }
        : s === "stopped"
          ? { tone: "unk", word: "Stopped" }
          : { tone: "warn", word: r.state ?? "Unknown" };
    case "ebs_volume":
      return s === "in-use"
        ? { tone: "ok", word: "In use" }
        : s === "available"
          ? { tone: "info", word: "Not attached" }
          : s === "error"
            ? { tone: "bad", word: "Error" }
            : { tone: "info", word: r.state ?? "Unknown" };
    case "target_group": {
      const t: Array<{ state: string | null }> = r.status?.targets ?? [];
      const ok = t.filter((x) => x.state === "healthy").length;
      return !t.length
        ? { tone: "unk", word: "No targets" }
        : ok === t.length
          ? { tone: "ok", word: `${ok}/${t.length} healthy` }
          : { tone: ok ? "warn" : "bad", word: `${ok}/${t.length} healthy` };
    }
    default:
      if (
        ["available", "attached", "active", "associated", "in-use"].includes(s)
      )
        return { tone: "ok", word: r.state! };
      if (["failed", "error", "rejected", "blackhole"].includes(s))
        return { tone: "bad", word: r.state! };
      return { tone: "info", word: r.state ?? "Configured" };
  }
}

function node(r: Row, extra: Partial<TNode> = {}): TNode {
  const h = health(r);
  return {
    key: key(r.type, r.resource_id),
    row: r.id,
    type: r.type,
    id: r.resource_id,
    name: r.name || r.resource_id,
    state: r.state,
    tone: h.tone,
    health: h.word,
    badges: [],
    children: [],
    ...extra,
  };
}

// Which route table a subnet uses: its explicit association, otherwise the VPC's main table.
export function routeTableOf(subnet: Row, tables: Row[]): Row | null {
  const vpc = subnet.config.vpcId;
  return (
    tables.find((t) => (t.config.subnets ?? []).includes(subnet.resource_id)) ??
    tables.find((t) => t.config.vpcId === vpc && t.config.main) ??
    null
  );
}

// Public = a default route to an internet gateway; private = a default route elsewhere (NAT, transit, appliance);
// isolated = no default route. Decided from the route table, the way AWS defines a public subnet.
export function tierOf(rt: Row | null): { tier: TSubnet["tier"]; why: string } {
  if (!rt)
    return { tier: "isolated", why: "No route table read for this subnet." };
  const routes: Array<{
    destination: string | null;
    target: string | null;
    targetType: string | null;
    state: string | null;
  }> = rt.config.routes ?? [];
  const def = routes.filter(
    (x) => x.destination && DEFAULT_ROUTES.has(x.destination),
  );
  const igw = def.find(
    (x) => x.targetType === "internet_gateway" && x.state !== "blackhole",
  );
  if (igw)
    return {
      tier: "public",
      why: `Route table ${rt.resource_id}: ${igw.destination} → ${igw.target} (internet gateway).`,
    };
  const other = def.find((x) => x.state !== "blackhole");
  if (other)
    return {
      tier: "private",
      why: `Route table ${rt.resource_id}: ${other.destination} → ${other.target} (${(other.targetType ?? "").replace(/_/g, " ")}).`,
    };
  if (def.length)
    return {
      tier: "private",
      why: `Route table ${rt.resource_id}: default route is a blackhole (target gone).`,
    };
  return {
    tier: "isolated",
    why: `Route table ${rt.resource_id} has no default route: no path to the internet is configured.`,
  };
}

const TIER_ORDER = { public: 0, private: 1, isolated: 2 } as const;

export function buildTopology(rows: Row[], links: Link[]): Topology {
  const by = (t: string) => rows.filter((r) => r.type === t);
  const find = (t: string, id: string) =>
    rows.find((r) => r.type === t && r.resource_id === id);
  const edges: TEdge[] = [];
  const edgeIds = new Set<string>();
  const addEdge = (e: Omit<TEdge, "id">) => {
    const id = `${e.kind}|${e.from}|${e.to}|${e.relation}`;
    const old = edges.find((x) => x.id === id);
    if (old) {
      for (const ev of e.evidence)
        if (
          !old.evidence.some(
            (o) => o.detail === ev.detail && o.field === ev.field,
          )
        )
          old.evidence.push(ev);
      return;
    }
    if (edgeIds.size > 3000) return;
    edgeIds.add(id);
    edges.push({ ...e, id });
  };
  const linksFrom = (t: string, id: string, rel?: string) =>
    links.filter(
      (l) =>
        l.from_type === t && l.from_id === id && (!rel || l.relation === rel),
    );
  const linksTo = (t: string, id: string, rel?: string) =>
    links.filter(
      (l) => l.to_type === t && l.to_id === id && (!rel || l.relation === rel),
    );

  const tables = by("route_table");
  const nacls = by("network_acl");
  const instances = by("ec2_instance");
  const volumes = by("ebs_volume");
  const enis = by("network_interface");
  const eips = by("elastic_ip");
  const placed = new Set<string>();

  // Instance cards carry their volumes, extra network interfaces and Elastic IP as children / badges.
  const instNode = (r: Row) => {
    const n = node(r, { subtype: r.config.instanceType ?? undefined });
    for (const v of volumes.filter((x) =>
      (x.config.attachments ?? []).some(
        (a: { instanceId: string }) => a.instanceId === r.resource_id,
      ),
    )) {
      n.children.push(node(v));
      placed.add(key(v.type, v.resource_id));
    }
    const extra = enis.filter(
      (e) => e.config.attachedInstance === r.resource_id,
    );
    if (extra.length > 1) n.badges.push(`${extra.length} network interfaces`);
    for (const e of extra) placed.add(key(e.type, e.resource_id));
    const eip = eips.find(
      (x) =>
        x.config.instanceId === r.resource_id ||
        extra.some((e) => e.resource_id === x.config.networkInterfaceId),
    );
    if (eip) {
      n.badges.push("Elastic IP");
      placed.add(key(eip.type, eip.resource_id));
    } else if (r.config.hasPublicIp) n.badges.push("Public IP");
    const asg = linksFrom("ec2_instance", r.resource_id, "member_of").find(
      (l) => l.to_type === "autoscaling_group",
    );
    if (asg) n.badges.push(`Auto Scaling: ${asg.to_id}`);
    return n;
  };

  const regions = [
    ...new Set(rows.map((r) => r.region).filter((x) => x !== "global")),
  ].sort();
  const out: TRegion[] = [];
  for (const region of regions) {
    const inRegion = (r: Row) => r.region === region;
    const vpcs: TVpc[] = [];
    for (const v of by("vpc").filter(inRegion)) {
      const vpcId = v.resource_id;
      const subnets = by("subnet").filter(
        (s) => inRegion(s) && s.config.vpcId === vpcId,
      );
      const vpcTables = tables.filter(
        (t) => inRegion(t) && t.config.vpcId === vpcId,
      );
      const zones = new Map<string, TSubnet[]>();
      for (const s of subnets) {
        const rt = routeTableOf(s, vpcTables);
        const t = tierOf(rt);
        const acl = nacls.find(
          (n) =>
            inRegion(n) && (n.config.subnets ?? []).includes(s.resource_id),
        );
        const sn: TSubnet = {
          ...node(s),
          cidr: s.config.cidr ?? null,
          zone: s.config.zone ?? null,
          tier: t.tier,
          tierWhy: t.why,
          routeTable: rt
            ? {
                row: rt.id,
                id: rt.resource_id,
                name: rt.name || rt.resource_id,
              }
            : null,
          nacl: acl
            ? {
                row: acl.id,
                id: acl.resource_id,
                name: acl.name || acl.resource_id,
              }
            : null,
          nodes: [],
        };
        sn.health = `${t.tier === "public" ? "Public" : t.tier === "private" ? "Private" : "Isolated"} · ${s.config.cidr ?? ""}`;
        sn.tone = "info";
        placed.add(sn.key);
        // Resources AWS places in this subnet directly.
        for (const i of instances.filter(
          (x) => inRegion(x) && x.config.subnetId === s.resource_id,
        )) {
          sn.nodes.push(instNode(i));
          placed.add(key(i.type, i.resource_id));
        }
        for (const n of by("nat_gateway").filter(
          (x) => inRegion(x) && x.config.subnetId === s.resource_id,
        )) {
          const nn = node(n, { subtype: n.config.connectivity ?? undefined });
          const eip = eips.find((x) =>
            (n.config.networkInterfaces ?? []).includes(
              x.config.networkInterfaceId,
            ),
          );
          if (eip) {
            nn.badges.push("Elastic IP");
            placed.add(key(eip.type, eip.resource_id));
          }
          sn.nodes.push(nn);
          placed.add(nn.key);
        }
        // Network interfaces that belong to nobody OpsX draws (not an instance's, not AWS-managed).
        for (const e of enis.filter(
          (x) =>
            inRegion(x) &&
            x.config.subnetId === s.resource_id &&
            !x.config.attachedInstance &&
            !x.config.requesterManaged &&
            x.config.interfaceType === "interface",
        )) {
          sn.nodes.push(node(e));
          placed.add(key(e.type, e.resource_id));
        }
        // A database instance: AWS gives its AZ and its subnet group, not its subnet. Placed by AZ, and marked so.
        for (const d of by("rds_instance").filter(
          (x) =>
            inRegion(x) &&
            (x.config.subnets ?? []).includes(s.resource_id) &&
            x.config.zone === s.config.zone,
        )) {
          if (placed.has(key(d.type, d.resource_id))) continue;
          const candidates = subnets.filter(
            (o) =>
              (d.config.subnets ?? []).includes(o.resource_id) &&
              o.config.zone === d.config.zone,
          );
          if (candidates.length !== 1) continue;
          sn.nodes.push(
            node(d, {
              subtype: d.config.engine ?? undefined,
              placed:
                "Placed by its Availability Zone within its DB subnet group (AWS doesn't name the subnet).",
            }),
          );
          placed.add(key(d.type, d.resource_id));
        }
        // Unattached volumes in this subnet's AZ have no subnet: kept for the AZ list below.
        const z = s.config.zone ?? "unknown";
        zones.set(z, [...(zones.get(z) ?? []), sn]);
      }
      for (const list of zones.values())
        list.sort(
          (a, b) =>
            TIER_ORDER[a.tier] - TIER_ORDER[b.tier] ||
            (a.cidr ?? "").localeCompare(b.cidr ?? "", undefined, {
              numeric: true,
            }),
        );

      const edge: TNode[] = [];
      for (const g of [
        ...by("internet_gateway"),
        ...by("egress_only_igw"),
      ].filter((x) => inRegion(x) && (x.config.vpcs ?? []).includes(vpcId))) {
        edge.push(node(g));
        placed.add(key(g.type, g.resource_id));
      }
      for (const g of by("vpn_gateway").filter(
        (x) => inRegion(x) && (x.config.vpcs ?? []).includes(vpcId),
      )) {
        edge.push(node(g));
        placed.add(key(g.type, g.resource_id));
      }
      for (const e of by("vpc_endpoint").filter(
        (x) =>
          inRegion(x) &&
          x.config.vpcId === vpcId &&
          x.config.endpointType === "Gateway",
      )) {
        edge.push(
          node(e, {
            name: shortService(e.config.service) ?? e.resource_id,
            subtype: "Gateway endpoint",
          }),
        );
        placed.add(key(e.type, e.resource_id));
      }

      const lbs: TVpc["lbs"] = [];
      for (const l of by("load_balancer").filter(
        (x) => inRegion(x) && x.config.vpcId === vpcId,
      )) {
        const zs = (l.config.zones ?? [])
          .map((z: { zone: string | null }) => z.zone)
          .filter(Boolean) as string[];
        const n = {
          ...node(l, { subtype: l.config.lbType ?? undefined }),
          zones: zs,
        };
        n.badges.push(
          l.config.scheme === "internet-facing"
            ? "Internet-facing"
            : "Internal",
        );
        lbs.push(n);
        placed.add(n.key);
      }

      const attached: TNode[] = [];
      for (const f of by("lambda_function").filter(
        (x) => inRegion(x) && x.config.vpcId === vpcId,
      )) {
        attached.push(
          node(f, {
            subtype: f.config.runtime ?? undefined,
            placed: `Attached to ${(f.config.subnets ?? []).length} subnet(s) of this VPC.`,
          }),
        );
        placed.add(key(f.type, f.resource_id));
      }
      for (const e of by("vpc_endpoint").filter(
        (x) =>
          inRegion(x) &&
          x.config.vpcId === vpcId &&
          x.config.endpointType !== "Gateway",
      )) {
        attached.push(
          node(e, {
            name: shortService(e.config.service) ?? e.resource_id,
            subtype: `${e.config.endpointType ?? ""} endpoint`.trim(),
          }),
        );
        placed.add(key(e.type, e.resource_id));
      }
      for (const d of by("rds_instance").filter(
        (x) =>
          inRegion(x) &&
          x.config.vpcId === vpcId &&
          !placed.has(key(x.type, x.resource_id)),
      )) {
        attached.push(
          node(d, {
            subtype: d.config.engine ?? undefined,
            placed:
              "In this VPC's DB subnet group; the subnet couldn't be decided from the AZ.",
          }),
        );
        placed.add(key(d.type, d.resource_id));
      }
      for (const g of by("autoscaling_group").filter(
        (x) =>
          inRegion(x) &&
          (x.config.subnets ?? []).some((s: string) =>
            subnets.some((o) => o.resource_id === s),
          ),
      )) {
        const n = node(g);
        n.health = `${g.config.desired ?? "?"} desired · ${g.config.min ?? "?"}–${g.config.max ?? "?"}`;
        attached.push(n);
        placed.add(n.key);
      }
      const sgs = by("security_group").filter(
        (x) => inRegion(x) && x.config.vpcId === vpcId,
      );
      const vn: TVpc = {
        ...node(v),
        cidr: v.config.cidr ?? null,
        isDefault: !!v.config.isDefault,
        zones: [...zones.entries()]
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([zone, subnets]) => ({ zone, subnets })),
        edge,
        lbs,
        attached,
        securityGroups: sgs.map((g) => {
          const n = node(g);
          // Members: what uses this group (from the instances', interfaces', load balancers' and databases' own config).
          for (const l of linksTo("security_group", g.resource_id, "uses").filter((x) => x.from_type !== "network_interface").slice(0, 60)) {
            const m = find(l.from_type, l.from_id);
            if (m) n.children.push(node(m));
          }
          const open = (g.config.ingress ?? []).filter(
            (r: { cidrs: string[]; ipv6: string[] }) =>
              r.cidrs.includes("0.0.0.0/0") || r.ipv6.includes("::/0"),
          );
          n.health = `${(g.config.ingress ?? []).length} inbound · ${(g.config.egress ?? []).length} outbound rules`;
          if (open.length) {
            n.badges.push(
              `Open to the internet: ${open.map((r: { protocol: string; from: number | null; to: number | null }) => portText(r)).join(", ")}`,
            );
            n.tone = "warn";
          }
          return n;
        }),
      };
      vn.health = `${vn.cidr ?? ""}${vn.isDefault ? " · default VPC" : ""}`;
      vn.tone = "info";
      placed.add(vn.key);
      for (const g of sgs) placed.add(key(g.type, g.resource_id));
      vpcs.push(vn);

      // Edges: each subnet to the targets of its route table (one edge per target, destinations as evidence).
      for (const z of vn.zones)
        for (const sn of z.subnets) {
          const rt = sn.routeTable
            ? tables.find((t) => t.id === sn.routeTable!.row)
            : null;
          for (const route of (rt?.config.routes ?? []) as Array<{
            destination: string | null;
            target: string | null;
            targetType: string | null;
            state: string | null;
          }>) {
            if (
              !route.target ||
              route.targetType === "local" ||
              !route.targetType
            )
              continue;
            const isDefault = route.destination
              ? DEFAULT_ROUTES.has(route.destination)
              : false;
            addEdge({
              from: sn.key,
              to: key(route.targetType, route.target),
              relation: "routes_to",
              kind: "route",
              layer: "configured",
              label: isDefault
                ? "default route"
                : (route.destination ?? "route"),
              evidence: [
                {
                  call: "ec2:DescribeRouteTables",
                  field: `${rt!.resource_id} Routes[]`,
                  detail: `${route.destination} → ${route.target}${route.state === "blackhole" ? " (blackhole)" : ""}`,
                },
              ],
            });
          }
        }
    }

    // Load balancer → registered targets (through the target groups its listeners forward to).
    for (const l of by("load_balancer").filter(inRegion)) {
      for (const f of linksFrom(
        "load_balancer",
        l.resource_id,
        "forwards_to",
      )) {
        const tg = find("target_group", f.to_id);
        for (const t of linksFrom("target_group", f.to_id, "targets"))
          addEdge({
            from: key("load_balancer", l.resource_id),
            to: key(t.to_type, t.to_id),
            relation: "forwards_to",
            kind: "lb",
            layer: "configured",
            label: `${f.evidence.detail ?? ""} → ${tg?.name ?? f.to_id}`.trim(),
            evidence: [f.evidence, t.evidence],
          });
      }
    }

    // Connectivity between VPCs and to other networks.
    const connectivity: TNode[] = [];
    for (const t of [
      ...by("transit_gateway"),
      ...by("vpc_peering"),
      ...by("vpn_connection"),
      ...by("customer_gateway"),
    ].filter(inRegion)) {
      connectivity.push(node(t));
      placed.add(key(t.type, t.resource_id));
    }
    for (const p of by("vpc_peering").filter(inRegion))
      for (const l of linksFrom("vpc_peering", p.resource_id, "connects"))
        addEdge({
          from: key("vpc_peering", p.resource_id),
          to: key("vpc", l.to_id),
          relation: "connects",
          kind: "connectivity",
          layer: "configured",
          label: "peering",
          evidence: [l.evidence],
        });
    for (const a of by("tgw_attachment").filter(inRegion)) {
      placed.add(key(a.type, a.resource_id));
      const tg = a.config.transitGatewayId;
      if (tg && a.config.resourceType === "vpc" && a.config.resourceId)
        addEdge({
          from: key("vpc", a.config.resourceId),
          to: key("transit_gateway", tg),
          relation: "connects",
          kind: "connectivity",
          layer: "configured",
          label: "TGW attachment",
          evidence: linksFrom("tgw_attachment", a.resource_id).map(
            (l) => l.evidence,
          ),
        });
    }
    for (const v of by("vpn_connection").filter(inRegion))
      for (const l of linksFrom("vpn_connection", v.resource_id, "connects"))
        addEdge({
          from: key("vpn_connection", v.resource_id),
          to: key(l.to_type, l.to_id),
          relation: "connects",
          kind: "connectivity",
          layer: "configured",
          label: "VPN",
          evidence: [l.evidence],
        });

    // Security relationships: a group allowing traffic from another group (configured), and the instance pairs that
    // rule would let connect (inferred: a rule is not proof of traffic).
    for (const g of by("security_group").filter(inRegion))
      for (const l of linksFrom("security_group", g.resource_id, "allows_from"))
        addEdge({
          from: key("security_group", l.to_id),
          to: key("security_group", g.resource_id),
          relation: "allows_from",
          kind: "security",
          layer: "configured",
          label: l.evidence.detail ?? "allowed",
          evidence: [l.evidence],
        });
    for (const g of by("security_group").filter(inRegion)) {
      const open = (g.config.ingress ?? []).filter((r: { cidrs: string[]; ipv6: string[] }) => r.cidrs.includes("0.0.0.0/0") || r.ipv6.includes("::/0"));
      if (open.length)
        addEdge({
          from: `internet:${region}`,
          to: key("security_group", g.resource_id),
          relation: "allows_from",
          kind: "security",
          layer: "configured",
          label: `open: ${open.map((r: { protocol: string; from: number | null; to: number | null }) => portText(r)).join(", ")}`,
          evidence: [{ call: "ec2:DescribeSecurityGroups", field: "IpPermissions[] 0.0.0.0/0 or ::/0", detail: "Configured rule. It doesn't prove anything is reachable: NACLs, routes and the host also decide." }],
        });
    }
    let inferred = 0;
    for (const g of by("security_group").filter(inRegion))
      for (const l of linksFrom(
        "security_group",
        g.resource_id,
        "allows_from",
      )) {
        const dst = linksTo("security_group", g.resource_id, "uses").filter(
          (x) => x.from_type === "ec2_instance",
        );
        const src = linksTo("security_group", l.to_id, "uses").filter(
          (x) => x.from_type === "ec2_instance",
        );
        for (const s of src)
          for (const d of dst) {
            if (s.from_id === d.from_id || inferred >= 150) continue;
            inferred++;
            addEdge({
              from: key("ec2_instance", s.from_id),
              to: key("ec2_instance", d.from_id),
              relation: "may_connect",
              kind: "inferred",
              layer: "inferred",
              label: `may connect · ${l.evidence.detail ?? ""}`.trim(),
              evidence: [
                {
                  ...l.evidence,
                  detail: `Suggestion: ${g.resource_id} allows ${l.evidence.detail ?? "traffic"} from ${l.to_id}. Not proof that traffic flows.`,
                },
              ],
            });
          }
      }

    // Outside any VPC.
    const services: TNode[] = [];
    for (const r of rows.filter(
      (x) =>
        inRegion(x) &&
        !placed.has(key(x.type, x.resource_id)) &&
        [
          "s3_bucket",
          "lambda_function",
          "ebs_volume",
          "network_interface",
          "elastic_ip",
          "autoscaling_group",
          "rds_cluster",
          "rds_instance",
        ].includes(x.type),
    )) {
      if (
        r.type === "network_interface" &&
        (r.config.requesterManaged || r.config.attachedInstance)
      )
        continue;
      services.push(
        node(
          r,
          r.type === "ebs_volume"
            ? { placed: `Not attached · ${r.config.zone ?? "AZ unknown"}` }
            : r.type === "elastic_ip"
              ? { placed: "Not associated with anything" }
              : {},
        ),
      );
      placed.add(key(r.type, r.resource_id));
    }
    const others = rows.filter((x) => inRegion(x) && x.type === "aws_other");
    const types = new Map<string, number>();
    for (const o of others)
      types.set(
        String(o.config.resourceType ?? "other"),
        (types.get(String(o.config.resourceType ?? "other")) ?? 0) + 1,
      );
    out.push({
      region,
      vpcs,
      connectivity,
      services,
      internet: vpcs.some((v) =>
        v.edge.some((e) => e.type === "internet_gateway"),
      ),
      other: {
        count: others.length,
        types: [...types]
          .map(([type, n]) => ({ type, n }))
          .sort((a, b) => b.n - a.n)
          .slice(0, 12),
      },
    });
  }
  // Internet → each internet gateway (configured: the gateway is attached and routable).
  for (const g of by("internet_gateway"))
    if ((g.config.vpcs ?? []).length)
      addEdge({
        from: `internet:${g.region}`,
        to: key("internet_gateway", g.resource_id),
        relation: "connects",
        kind: "route",
        layer: "configured",
        label: "",
        evidence: [
          {
            call: "ec2:DescribeInternetGateways",
            field: "Attachments[].VpcId",
          },
        ],
      });

  // Keep only edges whose ends are drawn.
  const drawn = new Set<string>();
  const mark = (n: TNode) => {
    drawn.add(n.key);
    n.children.forEach(mark);
  };
  for (const r of out) {
    drawn.add(`internet:${r.region}`);
    r.connectivity.forEach(mark);
    r.services.forEach(mark);
    for (const v of r.vpcs) {
      mark(v);
      v.edge.forEach(mark);
      v.lbs.forEach(mark);
      v.attached.forEach(mark);
      v.securityGroups.forEach(mark);
      for (const z of v.zones)
        for (const s of z.subnets) {
          mark(s);
          s.nodes.forEach(mark);
        }
    }
  }
  const kept = edges.filter((e) => drawn.has(e.from) && drawn.has(e.to));
  const counts: Record<string, number> = {};
  for (const r of rows) counts[r.type] = (counts[r.type] ?? 0) + 1;
  return { regions: out, edges: kept, counts };
}

export function portText(r: {
  protocol: string | null;
  from: number | null;
  to: number | null;
}): string {
  if (r.protocol === "all") return "all traffic";
  if (r.from === null) return r.protocol ?? "?";
  return `${(r.protocol ?? "").toUpperCase()} ${r.from === r.to ? r.from : `${r.from}-${r.to}`}`;
}

const shortService = (s: string | null | undefined) =>
  s ? (s.split(".").pop() ?? s) : null;

// Marks every drawn node OpsX saw change recently (A3), so a fresh change stands out on the diagram.
export function markRecent(t: Topology, recent: Map<string, string>): void {
  const visit = (n: TNode) => {
    const at = recent.get(n.key);
    if (at && !n.badges.some((b) => b.startsWith("Changed"))) n.badges.unshift("Changed in 24 h");
    n.children.forEach(visit);
  };
  for (const r of t.regions) {
    [...r.connectivity, ...r.services].forEach(visit);
    for (const v of r.vpcs) {
      visit(v);
      [...v.edge, ...v.lbs, ...v.attached, ...v.securityGroups].forEach(visit);
      for (const z of v.zones) for (const sn of z.subnets) {
        visit(sn);
        sn.nodes.forEach(visit);
      }
    }
  }
}
