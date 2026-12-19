// Security & IAM and Architecture & Topology (Phase 3c): response types. The shapes mirror `@opsx/aws` (topology.ts,
// exposure.ts, ported from OpsX v2), which the web app can't import (it holds the AWS SDK).

export interface ConnectionChoice {
  id: string;
  tenant_id: string;
  environment_name: string;
  tenant_name: string;
  aws_account_id: string;
}

export interface SecurityRow {
  type: string;
  region: string;
  resource_id: string;
  name: string | null;
  state: string | null;
  config: Record<string, unknown>;
  status: Record<string, unknown> | null;
  observed_at: string;
}

export interface IndicatorView {
  id: string;
  severity: "high" | "medium" | "low" | "info";
  title: string;
  resource: { row: string; type: string; id: string; name: string; region: string } | null;
  evidence: { source: string; detail: string }[];
  limits: string;
}

export interface CoverageNote {
  collector: string;
  title: string;
  region: string;
  state: string;
  missing_action: string | null;
  last_success: string | null;
}

export interface SecurityOverview {
  connections: ConnectionChoice[];
  connectionId: string | null;
  readAt: string | null;
  coverage: CoverageNote[];
  exposure: IndicatorView[];
  findings: SecurityRow[];
  identities: SecurityRow[];
  posture: SecurityRow[];
}

export type TopologyTone = "ok" | "warn" | "bad" | "unk" | "info";
export interface TopologyNode {
  key: string;
  row: string;
  type: string;
  id: string;
  name: string;
  state: string | null;
  tone: TopologyTone;
  health: string;
  badges: string[];
  children: TopologyNode[];
  placed?: string;
  missing?: string;
  subtype?: string;
}
export interface TopologySubnet extends TopologyNode {
  cidr: string | null;
  zone: string | null;
  tier: "public" | "private" | "isolated" | "unknown";
  tierWhy: string;
  routeTable: { row: string; id: string; name: string } | null;
  nacl: { row: string; id: string; name: string } | null;
  nodes: TopologyNode[];
}
export interface TopologyVpc extends TopologyNode {
  cidr: string | null;
  isDefault: boolean;
  zones: { zone: string; subnets: TopologySubnet[] }[];
  edge: TopologyNode[];
  lbs: (TopologyNode & { zones: string[] })[];
  attached: TopologyNode[];
  securityGroups: TopologyNode[];
}
export interface TopologyRegion {
  region: string;
  vpcs: TopologyVpc[];
  connectivity: TopologyNode[];
  services: TopologyNode[];
  internet: boolean;
  other: { count: number; types: { type: string; n: number }[] };
}
export interface TopologyEdge {
  id: string;
  from: string;
  to: string;
  relation: string;
  kind: "route" | "lb" | "connectivity" | "security" | "inferred";
  layer: "configured" | "measured" | "inferred";
  label: string;
  evidence: { call: string; field: string; detail?: string }[];
}
export interface TopologyView {
  connections: ConnectionChoice[];
  connectionId: string | null;
  readAt: string | null;
  topology: { regions: TopologyRegion[]; edges: TopologyEdge[]; counts: Record<string, number> } | null;
  unread: { region: string; collector: string; why: string }[];
}
