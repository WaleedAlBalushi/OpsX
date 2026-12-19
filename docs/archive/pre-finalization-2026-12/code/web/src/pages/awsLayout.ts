// Layout for the AWS architecture diagram: deterministic, the way AWS diagrams are drawn. Account → Region → VPC →
// Availability Zone columns → subnets (public first) with their resources; gateways on the VPC edge, load balancers
// across the AZs, VPC-wide resources in a lane, services outside any VPC at the bottom. Pure: positions only; what is
// drawn comes from the topology API. A person's saved positions move resource nodes inside their own box.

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
  placed?: string;
  missing?: string;
  subtype?: string;
}
export interface TSubnet extends TNode {
  cidr: string | null;
  zone: string | null;
  tier: "public" | "private" | "isolated" | "unknown";
  tierWhy: string;
  routeTable: { row: string; id: string; name: string } | null;
  nacl: { row: string; id: string; name: string } | null;
  nodes: TNode[];
}
export interface TVpc extends TNode {
  cidr: string | null;
  isDefault: boolean;
  zones: Array<{ zone: string; subnets: TSubnet[] }>;
  edge: TNode[];
  lbs: Array<TNode & { zones: string[] }>;
  attached: TNode[];
  securityGroups: TNode[];
}
export interface TRegion {
  region: string;
  vpcs: TVpc[];
  connectivity: TNode[];
  services: TNode[];
  internet: boolean;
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
export interface TopologyData {
  regions: TRegion[];
  edges: TEdge[];
  counts: Record<string, number>;
  regionsInScope: string[];
  freshness: Array<{
    region: string;
    oldest: string | null;
    newest: string | null;
    gaps: Array<{ collector: string; state: string; missing: string | null }>;
  }>;
  collectorAlive: boolean;
  measured: { available: boolean; why: string };
  layouts: Record<string, Record<string, [number, number]>>;
}

export type GroupKind =
  | "account"
  | "region"
  | "vpc"
  | "az"
  | "subnet-public"
  | "subnet-private"
  | "subnet-isolated"
  | "subnet-unknown"
  | "lane";
export interface LNode {
  id: string;
  kind: "awsgroup" | "res" | "internet" | "summary";
  group?: GroupKind;
  parent?: string;
  x: number; // relative to parent
  y: number;
  w: number;
  h: number;
  title: string;
  sub?: string;
  node?: TNode;
  subnet?: TSubnet;
  vpc?: TVpc;
  collapsed?: boolean;
  summary?: string;
}
export interface Layout {
  nodes: LNode[];
  abs: Map<string, { x: number; y: number; w: number; h: number }>;
}

export const RES_W = 136;
export const RES_H = 120;
const GAP = 14;
const PAD = 16;
const HEAD = 36;
const LANE_H = RES_H + PAD * 2 + 20;
const COLS = 3;
const MAX_ROW_W = 2600;

export type View = "architecture" | "security";

function gridSize(n: number, cols = COLS, minW = 220) {
  const c = Math.max(1, Math.min(cols, n));
  const r = Math.ceil(n / c);
  return {
    c,
    r,
    w: Math.max(minW, PAD * 2 + c * RES_W + (c - 1) * GAP),
    h: n ? r * RES_H + (r - 1) * GAP : 40,
  };
}

// A row of resource nodes inside a parent box at (x, y), wrapping at `maxCols`.
function placeRow(
  out: LNode[],
  parent: string,
  items: TNode[],
  x: number,
  y: number,
  maxCols: number,
) {
  items.forEach((n, i) => {
    out.push({
      id: n.key,
      kind: "res",
      parent,
      x: x + (i % maxCols) * (RES_W + GAP),
      y: y + Math.floor(i / maxCols) * (RES_H + GAP),
      w: RES_W,
      h: RES_H,
      title: n.name,
      node: n,
    });
  });
  const rows = Math.ceil(items.length / maxCols);
  return {
    w: Math.min(items.length, maxCols) * (RES_W + GAP) - GAP,
    h: rows ? rows * RES_H + (rows - 1) * GAP : 0,
  };
}

export function layoutTopology(
  t: TopologyData,
  opts: {
    view: View;
    collapsed: Set<string>;
    accountLabel: string;
    overrides?: Record<string, [number, number]>;
  },
): Layout {
  const out: LNode[] = [];
  let regionY = HEAD + PAD;
  let accountW = 0;
  const regionNodes: LNode[] = [];
  for (const r of t.regions) {
    const rid = `region:${r.region}`;
    const children: LNode[] = [];
    let y = HEAD + PAD;
    let w = 0;
    // Top lane: the Internet and connectivity (transit gateways, peering, VPN, customer gateways).
    const top: TNode[] = [...r.connectivity];
    const hasInternet =
      r.internet ||
      (opts.view === "security" &&
        t.edges.some((e) => e.from === `internet:${r.region}`));
    if (hasInternet || top.length) {
      let x = PAD;
      if (hasInternet) {
        children.push({
          id: `internet:${r.region}`,
          kind: "internet",
          parent: rid,
          x,
          y,
          w: RES_W,
          h: RES_H,
          title: "Internet",
        });
        x += RES_W + GAP * 3;
      }
      const s = placeRow(children, rid, top, x, y, 8);
      w = Math.max(w, x + s.w + PAD);
      y += RES_H + PAD * 2;
    }
    // VPCs side by side, wrapping to a new row past MAX_ROW_W.
    let rowX = PAD;
    let rowH = 0;
    const vpcTop = y;
    const place = (vw: number, vh: number) => {
      if (rowX > PAD && rowX + vw > MAX_ROW_W) {
        y += rowH + PAD * 2;
        rowX = PAD;
        rowH = 0;
      }
      const at = { x: rowX, y };
      rowX += vw + PAD * 3;
      rowH = Math.max(rowH, vh);
      w = Math.max(w, rowX - PAD * 2);
      return at;
    };
    for (const v of r.vpcs) {
      const vid = v.key;
      const collapsed = opts.collapsed.has(vid);
      const inner: LNode[] = [];
      let vw = 0;
      let vy = HEAD + PAD;
      if (collapsed) {
        const n = v.zones.reduce(
          (m, z) => m + z.subnets.reduce((k, s) => k + s.nodes.length, 0),
          0,
        );
        vw = 360;
        vy = HEAD + 70;
        const at = place(vw, vy);
        children.push({
          id: vid,
          kind: "awsgroup",
          group: "vpc",
          parent: rid,
          x: at.x,
          y: at.y,
          w: vw,
          h: vy,
          title: v.name,
          sub: v.health,
          vpc: v,
          node: v,
          collapsed: true,
          summary: `${v.zones.length} AZ · ${v.zones.reduce((m, z) => m + z.subnets.length, 0)} subnets · ${n} resources · ${v.lbs.length} load balancers`,
        });
        continue;
      }
      if (opts.view === "security") {
        // Security groups as nodes, with their members as chips; edges say which group allows which.
        const s = placeRow(inner, vid, v.securityGroups, PAD, vy, 5);
        vw = Math.max(vw, PAD * 2 + s.w, 360);
        vy += (s.h || 40) + PAD;
      } else {
        // VPC edge: internet, egress-only and virtual private gateways, gateway endpoints.
        if (v.edge.length) {
          const s = placeRow(inner, vid, v.edge, PAD, vy, 8);
          vw = Math.max(vw, PAD * 2 + s.w);
          vy += RES_H + PAD;
        }
        // Load balancers span the AZs they serve: drawn in their own row above the zones.
        if (v.lbs.length) {
          const s = placeRow(inner, vid, v.lbs, PAD, vy, 6);
          vw = Math.max(vw, PAD * 2 + s.w);
          vy += s.h + PAD;
        }
        // Availability Zones side by side, subnets stacked inside (public, private, isolated).
        let zx = PAD;
        let zh = 0;
        const zoneBoxes: LNode[] = [];
        for (const z of v.zones) {
          const zid = `az:${v.id}:${z.zone}`;
          const zw =
            Math.max(260, ...z.subnets.map((s) => gridSize(s.nodes.length).w)) +
            PAD * 2;
          let sy = HEAD;
          const subs: LNode[] = [];
          for (const s of z.subnets) {
            const g = gridSize(s.nodes.length);
            const sh = HEAD + PAD + g.h + PAD;
            subs.push({
              id: s.key,
              kind: "awsgroup",
              group:
                s.tier === "public"
                  ? "subnet-public"
                  : s.tier === "private"
                    ? "subnet-private"
                    : s.tier === "unknown"
                      ? "subnet-unknown"
                      : "subnet-isolated",
              parent: zid,
              x: PAD,
              y: sy,
              w: zw - PAD * 2,
              h: sh,
              title: s.name,
              sub: s.health,
              subnet: s,
              node: s,
            });
            placeRow(subs, s.key, s.nodes, PAD, HEAD + PAD, g.c);
            sy += sh + GAP;
          }
          const box: LNode = {
            id: zid,
            kind: "awsgroup",
            group: "az",
            parent: vid,
            x: zx,
            y: vy,
            w: zw,
            h: Math.max(sy + PAD - GAP, HEAD + 40),
            title: z.zone,
            sub: `${z.subnets.length} subnet${z.subnets.length === 1 ? "" : "s"}`,
          };
          zoneBoxes.push(box, ...subs);
          zx += zw + GAP * 2;
          zh = Math.max(zh, box.h);
        }
        // Equal-height AZ columns read as a grid.
        for (const b of zoneBoxes) if (b.group === "az") b.h = zh;
        inner.push(...zoneBoxes);
        vw = Math.max(vw, zx - GAP * 2 + PAD);
        vy += zh + (zh ? PAD : 0);
        if (v.attached.length) {
          const lid = `lane:${v.id}`;
          const s = gridSize(v.attached.length, 8, 260);
          const lane: LNode = {
            id: lid,
            kind: "awsgroup",
            group: "lane",
            parent: vid,
            x: PAD,
            y: vy,
            w: Math.max(s.w, 260),
            h: HEAD + PAD + s.h + PAD,
            title: "Across the VPC",
            sub: "Spans subnets: VPC Lambda, interface endpoints, Auto Scaling, databases not tied to one subnet",
          };
          inner.push(lane);
          placeRow(inner, lid, v.attached, PAD, HEAD + PAD, 8);
          vw = Math.max(vw, PAD * 2 + lane.w);
          vy += lane.h + PAD;
        }
      }
      vw = Math.max(vw, 360);
      const at = place(vw, vy);
      children.push({
        id: vid,
        kind: "awsgroup",
        group: "vpc",
        parent: rid,
        x: at.x,
        y: at.y,
        w: vw,
        h: vy,
        title: v.name,
        sub: v.health,
        vpc: v,
        node: v,
      });
      children.push(...inner);
    }
    if (r.vpcs.length) y += rowH + PAD * 2;
    void vpcTop;
    // Outside any VPC: buckets, loose volumes, non-VPC Lambda, and a summary of what Resource Explorer saw.
    if (opts.view === "architecture" && (r.services.length || r.other.count)) {
      const lid = `services:${r.region}`;
      const items = r.services;
      const g = gridSize(items.length + (r.other.count ? 1 : 0), 8, 260);
      const lane: LNode = {
        id: lid,
        kind: "awsgroup",
        group: "lane",
        parent: rid,
        x: PAD,
        y,
        w: g.w,
        h: HEAD + PAD + g.h + PAD,
        title: "Regional services (outside any VPC)",
        sub: "S3 buckets, functions without a VPC, unattached volumes and addresses",
      };
      children.push(lane);
      placeRow(children, lid, items, PAD, HEAD + PAD, 8);
      if (r.other.count) {
        const i = items.length;
        children.push({
          id: `other:${r.region}`,
          kind: "summary",
          parent: lid,
          x: PAD + (i % 8) * (RES_W + GAP),
          y: HEAD + PAD + Math.floor(i / 8) * (RES_H + GAP),
          w: RES_W,
          h: RES_H,
          title: `${r.other.count} other`,
          summary: r.other.types.map((x) => `${x.type} ${x.n}`).join(" · "),
        });
      }
      y += lane.h + PAD * 2;
      w = Math.max(w, PAD + g.w + PAD);
    }
    if (
      !r.vpcs.length &&
      !r.services.length &&
      !r.connectivity.length &&
      !r.other.count
    ) {
      y += 40;
      w = Math.max(w, 420);
    }
    const rw = Math.max(w, 420);
    const rh = y;
    regionNodes.push({
      id: rid,
      kind: "awsgroup",
      group: "region",
      parent: "account",
      x: PAD,
      y: regionY,
      w: rw,
      h: rh,
      title: r.region,
      sub: `${r.vpcs.length} VPC${r.vpcs.length === 1 ? "" : "s"}`,
    });
    out.push(...children);
    regionY += rh + PAD * 3;
    accountW = Math.max(accountW, rw + PAD * 2);
  }
  const account: LNode = {
    id: "account",
    kind: "awsgroup",
    group: "account",
    x: 0,
    y: 0,
    w: Math.max(accountW, 480),
    h: regionY,
    title: opts.accountLabel,
    sub: "AWS account",
  };
  const all = [account, ...regionNodes, ...out];
  // Saved positions: only resource nodes, only inside their own box.
  if (opts.overrides) {
    const boxes = new Map(all.map((n) => [n.id, n]));
    for (const n of all) {
      const o = opts.overrides[n.id];
      const p = n.parent ? boxes.get(n.parent) : undefined;
      if (!o || n.kind === "awsgroup" || !p) continue;
      n.x = Math.max(4, Math.min(o[0], p.w - n.w - 4));
      n.y = Math.max(HEAD, Math.min(o[1], p.h - n.h - 4));
    }
  }
  // Parents before children (React Flow needs that), and absolute rectangles for edge routing.
  const byId = new Map(all.map((n) => [n.id, n]));
  const abs = new Map<string, { x: number; y: number; w: number; h: number }>();
  const absOf = (n: LNode): { x: number; y: number; w: number; h: number } => {
    const hit = abs.get(n.id);
    if (hit) return hit;
    const p = n.parent ? byId.get(n.parent) : undefined;
    const base = p ? absOf(p) : { x: 0, y: 0 };
    const r = { x: base.x + n.x, y: base.y + n.y, w: n.w, h: n.h };
    abs.set(n.id, r);
    return r;
  };
  all.forEach(absOf);
  const depth = (n: LNode): number =>
    n.parent ? 1 + depth(byId.get(n.parent)!) : 0;
  all.sort((a, b) => depth(a) - depth(b));
  return { nodes: all, abs };
}

// Which sides an edge should leave and enter, from where the two boxes are.
export function sides(
  s: { x: number; y: number; w: number; h: number },
  t: { x: number; y: number; w: number; h: number },
): [string, string] {
  if (t.y >= s.y + s.h) return ["s-bottom", "t-top"];
  if (t.y + t.h <= s.y) return ["s-top", "t-bottom"];
  return t.x >= s.x ? ["s-right", "t-left"] : ["s-left", "t-right"];
}

export const ICON: Record<string, string> = {
  ec2_instance: "ec2_instance",
  ebs_volume: "ebs_volume",
  ebs_snapshot: "ebs_snapshot",
  internet_gateway: "internet_gateway",
  egress_only_igw: "internet_gateway",
  nat_gateway: "nat_gateway",
  vpc_endpoint: "vpc_endpoint",
  vpc_peering: "vpc_peering",
  transit_gateway: "transit_gateway",
  tgw_attachment: "tgw_attachment",
  vpn_connection: "vpn_connection",
  vpn_gateway: "vpn_gateway",
  customer_gateway: "customer_gateway",
  network_interface: "network_interface",
  elastic_ip: "elastic_ip",
  autoscaling_group: "autoscaling_group",
  rds_instance: "rds_instance",
  rds_cluster: "rds_cluster",
  lambda_function: "lambda_function",
  s3_bucket: "s3_bucket",
  network_acl: "network_acl",
  route_table: "route_table",
  ami: "ami",
  iam_role: "iam_role",
};
export function iconFor(
  n: { type: string; subtype?: string },
  dark: boolean,
): string {
  if (n.type === "load_balancer")
    return `/aws-icons/lb_${n.subtype === "network" ? "network" : n.subtype === "gateway" ? "gateway" : "application"}.svg`;
  if (n.type === "security_group")
    return `/aws-icons/security_group${dark ? "_dark" : ""}.svg`;
  const f = ICON[n.type];
  return f
    ? `/aws-icons/${f}.svg`
    : `/aws-icons/aws_other${dark ? "_dark" : ""}.svg`;
}
export const GROUP_ICON: Partial<Record<GroupKind, string>> = {
  account: "group_account",
  region: "group_region",
  vpc: "group_vpc",
  "subnet-public": "group_public_subnet",
  "subnet-private": "group_private_subnet",
  "subnet-isolated": "group_private_subnet",
  "subnet-unknown": "group_private_subnet",
};
