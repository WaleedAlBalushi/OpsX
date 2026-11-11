// AWS collector registry types (docs/AWS_ACCOUNT_INTELLIGENCE_PLAN.md §3.1). One module per AWS service; the engine
// (aws/discovery.ts) does paging limits, coverage, storage, change detection and links for every collector, so a new
// service is one module plus its IAM actions. Collectors only call read-only Describe / List / Get-metadata APIs.

export type AwsCategory =
  | "compute"
  | "network"
  | "storage"
  | "database"
  | "identity"
  | "security"
  | "monitoring"
  | "cost"
  | "other";

export const CATEGORY_LABEL: Record<AwsCategory, string> = {
  compute: "Compute",
  network: "Networking",
  storage: "Storage",
  database: "Databases",
  identity: "Identity",
  security: "Security",
  monitoring: "Monitoring",
  cost: "Cost",
  other: "Other services",
};

// A resource as a collector read it. `config` is hashed for change detection; `status` holds volatile health values
// (target health, free IPs) that are stored but never count as a configuration change.
export interface ResourceRow {
  type: string;
  id: string;
  name: string | null;
  state: string | null;
  arn?: string | null;
  tags: Record<string, string>;
  config: Record<string, unknown>;
  status?: Record<string, unknown> | null;
  // Global collectors may place a row in its own Region (an S3 bucket, a Resource Explorer record).
  region?: string;
  sourceTime?: string | null;
}

// Relations used by AWS links. `carries` follows the topology model: flow / depends / none.
export const AWS_RELATIONS = {
  in_vpc: { label: "in VPC", carries: "none" },
  in_subnet: { label: "in subnet", carries: "depends" },
  attached_to: { label: "attached to", carries: "depends" },
  uses: { label: "uses", carries: "depends" },
  associated_with: { label: "associated with", carries: "none" },
  routes_to: { label: "routes to", carries: "depends" },
  allows_from: { label: "allows traffic from", carries: "none" },
  forwards_to: { label: "forwards to", carries: "flow" },
  targets: { label: "targets", carries: "flow" },
  member_of: { label: "member of", carries: "none" },
  connects: { label: "connects", carries: "depends" },
  created_from: { label: "created from", carries: "none" },
  monitors: { label: "monitors", carries: "none" },
} as const;
export type AwsRelation = keyof typeof AWS_RELATIONS;

export interface LinkRow {
  fromType: string;
  fromId: string;
  relation: AwsRelation;
  toType: string;
  toId: string;
  layer?: "configured" | "inferred";
  // Which call and field the link was read from, so every line on a diagram can be traced to AWS.
  evidence: { call: string; field: string; detail?: string };
}

export interface CollectResult {
  rows: ResourceRow[];
  links: LinkRow[];
  // false when a listing stopped at the page limit: then nothing is marked gone.
  complete: boolean;
  note?: string;
}

// Thrown when the service isn't turned on in the account (no Resource Explorer index, no default view...).
export class NotEnabled extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NotEnabled";
  }
}

export interface CollectCtx {
  region: string; // stored Region: a real Region, or "global"
  apiRegion: string; // where API calls go
  awsAccountId: string | null;
  // A cached client for this account; `region` overrides apiRegion (Resource Explorer aggregator, global services).
  client<T extends { destroy(): void }>(ctor: new (config: any) => T, region?: string): T;
}

export interface AwsCollector {
  id: string; // "vpc.subnets"
  title: string;
  service: string; // "ec2"
  category: AwsCategory;
  types: string[];
  scope: "regional" | "global";
  actions: string[]; // read-only IAM actions it needs
  intervalMin: number;
  collect(ctx: CollectCtx): Promise<CollectResult>;
  // Smallest permission check for the doctor: DryRun where AWS supports it, otherwise a 1-item read.
  probe(ctx: CollectCtx): Promise<unknown>;
}

// Shared helpers.
export const MAX_PAGES = 10;
export const tagsOf = (t?: Array<{ Key?: string; Value?: string }>) =>
  Object.fromEntries(
    (t ?? []).filter((x) => x.Key).map((x) => [x.Key!, x.Value ?? ""]),
  ) as Record<string, string>;
export const iso = (d?: Date) => (d ? d.toISOString() : null);

// Pages through any token-paged API with a hard page limit. Returns whether the listing finished.
export async function paged<T>(
  page: (token: string | undefined) => Promise<{ items: T[]; next?: string }>,
  maxPages = MAX_PAGES,
): Promise<{ items: T[]; complete: boolean }> {
  const items: T[] = [];
  let token: string | undefined;
  for (let i = 0; i < maxPages; i++) {
    const r = await page(token);
    items.push(...r.items);
    token = r.next;
    if (!token) return { items, complete: true };
  }
  return { items, complete: false };
}
