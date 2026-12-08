import type { Indicator } from "./exposure";

// AWS Command Center (redesign benchmark, docs/REDESIGN_PLAN.md §5.1). Pure: turns what OpsX read into a computed
// summary, clickable figures and an attention queue with ONE item per root cause. Grouping never hides anything:
// every affected resource and every piece of evidence stays listed inside the item. No AI; no invented history.

export interface CRow {
  id: string;
  type: string;
  resource_id: string;
  name: string | null;
  region: string;
  state: string | null;
  config: Record<string, any>;
  status: Record<string, any> | null;
}
export interface Ref {
  row: string;
  name: string;
  type: string;
  detail?: string;
}
export type Tone = "bad" | "warn" | "unk";
export interface QueueItem {
  id: string;
  tone: Tone;
  kind:
    | "health"
    | "exposure"
    | "backup"
    | "visibility"
    | "finding"
    | "cost"
    | "hygiene";
  title: string;
  why: string; // impact in plain words
  certainty: "fact" | "configured" | "potential" | "unknown";
  source: string;
  affected: Ref[];
  causes: Ref[];
  evidence: Array<{ source: string; detail: string }>;
  limits?: string;
  action?: { label: string; link: string };
  verify: string;
  // Exposure: the configured path from the internet to the affected instances, from AWS relationships only.
  path?: Path;
  // Concrete next steps: each opens the operation preview with its inputs filled (nothing runs without preview).
  next?: Next[];
}
export interface Path {
  gateways: Array<{ row: string; name: string }>;
  subnets: Array<{ row: string; name: string; zone: string | null; routed: boolean; route: string | null }>;
  groups: Array<{ row: string; name: string; ports: string }>;
  instances: Array<{ row: string; name: string; subnet: string | null; groups: string[]; publicIp: boolean }>;
}
export interface Next {
  label: string;
  detail: string;
  action: string; // operation catalog id
  row: string; // aws_resources row the operation targets
  input?: Record<string, unknown>;
}
export interface Phrase {
  text: string;
  link?: string;
  tone?: Tone | "ok";
}
export interface Figure {
  key: string;
  label: string;
  value: string;
  of?: string;
  sub: string;
  tone?: Tone | "ok";
  link: string;
}
export interface CheckRef {
  collector: string;
  title: string;
  category: string;
  state: string;
  missing: string | null;
  error: string | null;
  cause?: { cause: string; label: string; fix: string; iamFixes: boolean };
}
export interface CCInput {
  rows: CRow[];
  indicators: Indicator[];
  coverage: {
    readable: number;
    total: number;
    denied: CheckRef[];
    failed: CheckRef[];
  };
  snapshotsReadable: boolean;
  lastSnapshot: Record<string, string | null>; // volume id → newest completed snapshot time
  restoreVerified: string[]; // volume ids with a passed restore test
  alarms: Array<{ row: string; name: string; reason: string | null }>;
  findingsHigh: number;
  budgets: Array<{
    name: string;
    limit: number | null;
    actual: number | null;
    unit: string | null;
  }>;
  increases: Array<{ service: string; last7: number; prev7: number }>;
  costUnit: string | null;
}

const PORT_NAME: Record<number, string> = {
  22: "SSH",
  3389: "RDP",
  8089: "Splunk management",
  3306: "MySQL",
  5432: "PostgreSQL",
  1433: "SQL Server",
  27017: "MongoDB",
  6379: "Redis",
  9200: "Elasticsearch",
  23: "Telnet",
  21: "FTP",
  445: "SMB",
  5985: "WinRM",
  5986: "WinRM",
};
const WORLD = (r: any) =>
  [...(r.cidrs ?? []), ...(r.ipv6 ?? [])].some(
    (c: string) => c === "0.0.0.0/0" || c === "::/0",
  );
export function portLabel(r: {
  protocol: string | null;
  from: number | null;
  to: number | null;
}): string {
  if (r.protocol === "all" || r.protocol === "-1") return "all traffic";
  if (r.from === null) return `${r.protocol ?? "?"}`;
  const p = r.from === r.to ? `${r.from}` : `${r.from}–${r.to}`;
  const known = r.from === r.to && PORT_NAME[r.from!];
  return known ? `${known} (${p})` : `${(r.protocol ?? "").toUpperCase()} ${p}`;
}
const nameOf = (r: CRow) => r.name || r.resource_id;
const ref = (r: CRow, detail?: string): Ref => ({
  row: r.id,
  name: nameOf(r),
  type: r.type,
  ...(detail ? { detail } : {}),
});
const plural = (n: number, one: string, many = `${one}s`) =>
  `${n} ${n === 1 ? one : many}`;
// "SSH open…" stays "SSH", "Budget…" becomes "budget".
const lowerFirst = (t: string) => (/^[A-Z][a-z]/.test(t) ? t.charAt(0).toLowerCase() + t.slice(1) : t);
const list = (xs: string[]) =>
  xs.length <= 1
    ? xs.join("")
    : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`;

const HYGIENE: Record<string, [string, string]> = {
  "ebs-enc": [
    "EBS volumes are not encrypted at rest",
    "Snapshots and copies of these disks are also unencrypted.",
  ],
  "rds-enc": [
    "Databases are not encrypted at rest",
    "Backups and replicas inherit this.",
  ],
  "rds-public": [
    "Databases are publicly accessible",
    "Reachable from outside the VPC if a route and rule allow it.",
  ],
  "s3-public": [
    "S3 buckets allow public access",
    "Objects may be readable by anyone.",
  ],
  "s3-block": [
    "S3 buckets have no public-access block",
    "A future policy or ACL could expose them.",
  ],
  "s3-enc": [
    "S3 buckets have no default encryption",
    "New objects may be stored unencrypted.",
  ],
  "user-mfa": [
    "IAM users can sign in without MFA",
    "A stolen password is enough to sign in.",
  ],
  "key-age": [
    "Access keys are older than 90 days",
    "Long-lived keys are a common leak source.",
  ],
  "key-idle": [
    "Access keys have not been used for a long time",
    "Unused keys can be removed.",
  ],
  admin: [
    "Identities have full administrator rights",
    "Any compromise of them controls the account.",
  ],
  "trust-any": [
    "Roles can be assumed by any principal",
    "Anyone could take on these roles' permissions.",
  ],
  "kms-rot": [
    "KMS keys have automatic rotation off",
    "Key material is never refreshed.",
  ],
};

export function buildCommandCenter(i: CCInput) {
  const queue: QueueItem[] = [];
  const instances = i.rows.filter((r) => r.type === "ec2_instance");
  const running = instances.filter((r) => r.state === "running");
  const failing = running.filter((r) =>
    [r.status?.instanceStatus, r.status?.systemStatus].includes("impaired"),
  );
  const unread = running.filter((r) => !r.status);

  // 1. Health (AWS facts).
  if (failing.length)
    queue.push({
      id: "health-status",
      tone: "bad",
      kind: "health",
      title: `${plural(failing.length, "instance")} failing EC2 status checks`,
      why: "AWS reports the instance or its host as impaired: services on it are probably down.",
      certainty: "fact",
      source: "AWS · ec2:DescribeInstanceStatus",
      affected: failing.map((r) =>
        ref(
          r,
          `instance ${r.status?.instanceStatus}, system ${r.status?.systemStatus}`,
        ),
      ),
      causes: [],
      evidence: failing.map((r) => ({
        source: "ec2:DescribeInstanceStatus",
        detail: `${nameOf(r)}: InstanceStatus=${r.status?.instanceStatus}, SystemStatus=${r.status?.systemStatus}`,
      })),
      action: {
        label: "Open the instance",
        link: `/aws/resource/${failing[0]!.id}`,
      },
      verify: "The item clears when AWS reports both status checks as ok.",
    });
  if (i.alarms.length)
    queue.push({
      id: "alarms",
      tone: "bad",
      kind: "health",
      title: `${plural(i.alarms.length, "CloudWatch alarm")} in ALARM`,
      why: "A threshold someone set on this account is breached.",
      certainty: "fact",
      source: "AWS · cloudwatch:DescribeAlarms",
      affected: i.alarms.map((a) => ({
        row: a.row,
        name: a.name,
        type: "cloudwatch_alarm",
        ...(a.reason ? { detail: a.reason } : {}),
      })),
      causes: [],
      evidence: i.alarms.map((a) => ({
        source: "cloudwatch:DescribeAlarms",
        detail: `${a.name}: ${a.reason ?? "no reason given"}`,
      })),
      action: {
        label: "Open the alarm",
        link: `/aws/resource/${i.alarms[0]!.row}`,
      },
      verify: "The item clears when the alarm returns to OK.",
    });

  // 2. Internet exposure, one item per set of open ports: causes = security groups, affected = instances using them.
  const groups = i.rows.filter((r) => r.type === "security_group");
  const byPorts = new Map<string, { sgs: CRow[]; rules: any[] }>();
  for (const g of groups) {
    const open = (g.config.ingress ?? []).filter(WORLD);
    if (!open.length) continue;
    const key = [...new Set(open.map(portLabel))].sort().join(", ");
    const e = byPorts.get(key) ?? { sgs: [], rules: [] };
    e.sgs.push(g);
    e.rules.push(...open.map((r: any) => ({ g, r })));
    byPorts.set(key, e);
  }
  for (const [ports, e] of byPorts) {
    const sgIds = new Set(e.sgs.map((g) => g.resource_id));
    const hit = running.filter((r) =>
      (r.config.securityGroups ?? []).some((g: string | { id: string }) =>
        sgIds.has(typeof g === "string" ? g : g.id),
      ),
    );
    const reachable = i.indicators.filter(
      (x) =>
        x.id.startsWith("reachable:") &&
        hit.some((h) => h.id === x.resource?.row),
    );
    const sensitive =
      /SSH|RDP|Splunk|SQL|Mongo|Redis|Elastic|Telnet|FTP|SMB|WinRM|all traffic/.test(
        ports,
      );
    queue.push({
      id: `exposure:${ports}`,
      tone: sensitive ? "bad" : "warn",
      kind: "exposure",
      title: hit.length
        ? `${ports} open to the internet on ${plural(hit.length, "instance")}`
        : `${ports} open to the internet in ${plural(e.sgs.length, "security group")} (no running instance uses ${e.sgs.length === 1 ? "it" : "them"})`,
      why: hit.length
        ? `Anyone on the internet may try to connect to ${list(hit.map(nameOf))}${sensitive ? " on an administration or data port" : ""}.`
        : "Nothing is exposed now, but any instance added to these groups would be.",
      certainty: reachable.length ? "configured" : "potential",
      source: "OpsX rule over AWS configuration",
      affected: hit.map((r) =>
        ref(
          r,
          reachable.some((x) => x.resource?.row === r.id)
            ? "public address, routed to the internet"
            : r.config.hasPublicIp
              ? "public address"
              : "no public address read",
        ),
      ),
      causes: e.sgs.map((g) =>
        ref(
          g,
          (g.config.ingress ?? []).filter(WORLD).map(portLabel).join(", "),
        ),
      ),
      evidence: [
        ...e.rules.map(({ g, r }) => ({
          source: "ec2:DescribeSecurityGroups",
          detail: `${nameOf(g)} (${g.resource_id}): inbound ${portLabel(r)} from ${[...(r.cidrs ?? []), ...(r.ipv6 ?? [])].filter((c: string) => c === "0.0.0.0/0" || c === "::/0").join(", ")}`,
        })),
        ...reachable.flatMap((x) => x.evidence),
      ],
      limits:
        "A rule permits traffic. It doesn't prove a service listens on that port or that it can be exploited; network ACLs may still block it.",
      path: pathOf(hit, e.sgs, i.rows, (g) => (g.config.ingress ?? []).filter(WORLD).map(portLabel).join(", ")),
      next: e.rules.flatMap(({ g, r }) => removeRule(g, r, hit)),
      action: {
        label:
          e.sgs.length === 1
            ? `Review ${nameOf(e.sgs[0]!)}`
            : "Review the security groups",
        link: `/aws/resource/${e.sgs[0]!.id}?view=manage`,
      },
      verify:
        "OpsX re-reads the security groups; the item clears when no rule allows these ports from 0.0.0.0/0 or ::/0.",
    });
  }

  // 3. Backups: attached volumes without a snapshot; backed up but never restore-tested.
  const volumes = i.rows.filter(
    (r) => r.type === "ebs_volume" && r.state === "in-use",
  );
  const instanceOf = (v: CRow) => {
    const id = v.config.attachments?.[0]?.instanceId;
    const x = instances.find((r) => r.resource_id === id);
    return x ? nameOf(x) : (id ?? "no instance");
  };
  if (i.snapshotsReadable) {
    const none = volumes.filter((v) => !i.lastSnapshot[v.resource_id]);
    if (none.length)
      queue.push({
        id: "backup-none",
        tone: "warn",
        kind: "backup",
        title: `${plural(none.length, "attached volume")} ${none.length === 1 ? "has" : "have"} no snapshot`,
        why: `If ${none.length === 1 ? "the disk is" : "these disks are"} lost or damaged, the data on ${list([...new Set(none.map(instanceOf))])} can't be restored.`,
        certainty: "fact",
        source: "AWS · ec2:DescribeSnapshots (none found for these volumes)",
        affected: none.map((v) =>
          ref(v, `${v.config.sizeGiB ?? "?"} GiB on ${instanceOf(v)}`),
        ),
        causes: [],
        evidence: none.map((v) => ({
          source: "ec2:DescribeSnapshots",
          detail: `${v.resource_id}: no completed snapshot owned by this account`,
        })),
        limits:
          "AWS Backup recovery points stored in a vault are counted only if they appear as EBS snapshots.",
        action: { label: "Protect these volumes", link: "/aws/explore?view=storage" },
        next: none.map((v) => ({ label: `Snapshot the volume of ${instanceOf(v)}`, detail: `${v.config.sizeGiB ?? "?"} GiB · crash-consistent unless the instance is stopped`, action: "ebs.snapshot", row: v.id })),
        verify:
          "Each volume clears when a completed snapshot of it is read; recovery is proven only by a restore test.",
      });
    const untested = volumes.filter(
      (v) =>
        i.lastSnapshot[v.resource_id] &&
        !i.restoreVerified.includes(v.resource_id),
    );
    if (untested.length)
      queue.push({
        id: "backup-untested",
        tone: "unk",
        kind: "backup",
        title: `${plural(untested.length, "volume")} backed up but never restore-tested`,
        why: "A snapshot exists, but nobody has proven it restores.",
        certainty: "unknown",
        source: "OpsX restore tests",
        affected: untested.map((v) =>
          ref(v, `last snapshot ${i.lastSnapshot[v.resource_id]}`),
        ),
        causes: [],
        evidence: [],
        action: { label: "Run a restore test", link: "/aws/explore?view=storage" },
        verify:
          "Clears when a restore test of a snapshot of the volume passes.",
      });
  }

  // 4. Visibility: denied or failed reads are unknowns, never zeros.
  if (i.coverage.denied.length)
    queue.push({
      id: "visibility-denied",
      tone: "unk",
      kind: "visibility",
      title: `${plural(i.coverage.denied.length, "check")} denied by AWS: visibility unknown`,
      why: `OpsX can't read ${list([...new Set(i.coverage.denied.map((d) => d.title.replace(/ \(.*\)$/, "")))])}, so a quiet result there means unknown, not safe.`,
      certainty: "unknown",
      source: "OpsX coverage",
      affected: [],
      causes: i.coverage.denied.map((d) => ({
        row: "",
        name: d.title,
        type: "check",
        detail: d.cause && d.cause.cause !== "missing_allow" ? d.cause.label : d.missing ? `needs ${d.missing}` : (d.error ?? "denied"),
      })),
      evidence: i.coverage.denied.map((d) => ({
        source: d.collector,
        detail: d.error ?? "AccessDenied",
      })),
      limits: i.coverage.denied.some((d) => d.cause && d.cause.cause !== "unknown" && d.cause.cause !== "missing_allow")
        ? "Causes are named only where AWS's own error states them. Where an SCP or explicit deny blocks a read, adding IAM permissions won't help."
        : "A denial says what AWS refused, not why: an IAM policy, a permission boundary or an Organizations SCP can each cause it. Only an explicit error message proves which.",
      action: {
        label: "See what access is missing",
        link: "/aws/accounts?view=accounts",
      },
      verify: "Clears when the next read of each check succeeds.",
    });
  if (i.coverage.failed.length)
    queue.push({
      id: "visibility-failed",
      tone: "unk",
      kind: "visibility",
      title: `${plural(i.coverage.failed.length, "read")} failed: ${list(i.coverage.failed.map((d) => d.title))}`,
      why: "The last attempt didn't complete; the data shown for it may be stale.",
      certainty: "unknown",
      source: "OpsX coverage",
      affected: [],
      causes: i.coverage.failed.map((d) => ({
        row: "",
        name: d.title,
        type: "check",
        detail: d.error ?? "failed",
      })),
      evidence: i.coverage.failed.map((d) => ({
        source: d.collector,
        detail: d.error ?? "failed",
      })),
      action: {
        label: "See the account's reads",
        link: "/aws/accounts?view=accounts",
      },
      verify: "Clears when the next read succeeds.",
    });

  // 5. AWS security-service findings.
  if (i.findingsHigh)
    queue.push({
      id: "findings-high",
      tone: "bad",
      kind: "finding",
      title: `${plural(i.findingsHigh, "high or critical AWS security finding")}`,
      why: "AWS security services (Security Hub, GuardDuty, Inspector, Access Analyzer) report serious issues.",
      certainty: "fact",
      source: "AWS security services",
      affected: [],
      causes: [],
      evidence: [],
      action: {
        label: "Investigate findings",
        link: "/aws/security?view=findings",
      },
      verify: "Clears when AWS archives or resolves the findings.",
    });

  // 6. Cost.
  for (const b of i.budgets.filter(
    (x) => x.limit && x.actual !== null && x.actual >= 0.8 * x.limit,
  ))
    queue.push({
      id: `budget:${b.name}`,
      tone: b.actual! >= b.limit! ? "bad" : "warn",
      kind: "cost",
      title: `Budget ${b.name} is ${Math.round((100 * b.actual!) / b.limit!)}% used`,
      why: `${b.actual} of ${b.limit} ${b.unit ?? ""} spent.`,
      certainty: "fact",
      source: "AWS Budgets",
      affected: [],
      causes: [],
      evidence: [
        {
          source: "budgets:DescribeBudgets",
          detail: `${b.name}: actual ${b.actual}, limit ${b.limit} ${b.unit ?? ""}`,
        },
      ],
      action: { label: "Open Cost", link: "/aws/cost" },
      verify: "Clears below 80% of the limit.",
    });
  if (i.increases.length)
    queue.push({
      id: "cost-increase",
      tone: "warn",
      kind: "cost",
      title: `Spend rising on ${list(i.increases.map((x) => x.service))}`,
      why: "The last 7 days cost clearly more than the 7 before.",
      certainty: "fact",
      source: "OpsX comparison of AWS daily cost",
      affected: [],
      causes: i.increases.map((x) => ({
        row: "",
        name: x.service,
        type: "service",
        detail: `${x.prev7.toFixed(2)} → ${x.last7.toFixed(2)} ${i.costUnit ?? ""}`,
      })),
      evidence: [],
      action: { label: "Investigate the increase", link: "/aws/cost" },
      verify: "Clears when the 7-day comparison is back within range.",
    });

  // 7. Hygiene indicators (OpsX rules), one item per rule.
  const loose = i.rows.filter(
    (r) => r.type === "ebs_volume" && r.state === "available",
  );
  if (loose.length)
    queue.push({
      id: "volumes-loose",
      tone: "warn",
      kind: "cost",
      title: `${plural(loose.length, "volume")} not attached to anything`,
      why: "They are billed while unused.",
      certainty: "fact",
      source: "AWS · ec2:DescribeVolumes",
      affected: loose.map((v) => ref(v, `${v.config.sizeGiB ?? "?"} GiB`)),
      causes: [],
      evidence: [],
      action: { label: "Open Explore", link: "/aws/explore?category=storage" },
      verify: "Clears when the volumes are attached or deleted.",
    });
  const rest = new Map<string, Indicator[]>();
  for (const x of i.indicators) {
    const p = x.id.split(":")[0]!;
    if (p === "sg-open" || p === "reachable") continue;
    rest.set(p, [...(rest.get(p) ?? []), x]);
  }
  for (const [p, xs] of rest) {
    const [title, why] = HYGIENE[p] ?? [xs[0]!.title, xs[0]!.limits];
    queue.push({
      id: `rule:${p}`,
      tone: xs.some((x) => x.severity === "high") ? "warn" : "unk",
      kind: "hygiene",
      title: HYGIENE[p] ? `${xs.length} ${lowerFirst(title)}`.replace(/^1 (\w+)s /, "1 $1 ") : xs.length === 1 ? title : `${title} (${xs.length})`,
      why,
      certainty: "configured",
      source: "OpsX rule over AWS configuration",
      affected: xs
        .filter((x) => x.resource)
        .map((x) => ({
          row: x.resource!.row,
          name: x.resource!.name,
          type: x.resource!.type,
        })),
      causes: [],
      evidence: xs.flatMap((x) => x.evidence),
      limits: xs[0]!.limits,
      action: xs[0]!.resource
        ? { label: "Open Security", link: "/aws/security" }
        : undefined,
      verify: "Clears when the configuration no longer matches the rule.",
    });
  }

  const order: Record<Tone, number> = { bad: 0, warn: 1, unk: 2 };
  const kindOrder = [
    "health",
    "exposure",
    "finding",
    "backup",
    "visibility",
    "cost",
    "hygiene",
  ];
  queue.sort(
    (a, b) =>
      order[a.tone] - order[b.tone] ||
      kindOrder.indexOf(a.kind) - kindOrder.indexOf(b.kind),
  );

  // Computed summary: plain sentence parts, each linked to its evidence.
  const summary: Phrase[] = [];
  if (!instances.length)
    summary.push({ text: "No EC2 instance is discovered in this account." });
  else if (failing.length)
    summary.push({
      text: `${failing.length} of ${running.length} running instances ${failing.length === 1 ? "is" : "are"} failing status checks.`,
      link: "#q-health-status",
      tone: "bad",
    });
  else
    summary.push({
      text: `${plural(running.length, "instance")} ${running.length === 1 ? "is" : "are"} running${unread.length ? "" : ", all passing status checks"}${instances.length > running.length ? ` (${instances.length - running.length} stopped)` : ""}.`,
      link: "/aws/explore?category=compute",
      tone: "ok",
    });
  const top = queue.filter((q) => q.kind !== "hygiene").slice(0, 3);
  if (top.length) {
    summary.push({ text: " Needs attention: " });
    top.forEach((q, k) => {
      summary.push({
        text: lowerFirst(q.title),
        link: `#q-${q.id}`,
        tone: q.tone,
      });
      summary.push({
        text:
          k === top.length - 1 ? "." : k === top.length - 2 ? " and " : "; ",
      });
    });
  } else
    summary.push({ text: " Nothing needs attention in what OpsX can see." });

  const tested = volumes.filter((v) =>
    i.restoreVerified.includes(v.resource_id),
  ).length;
  const backedUp = volumes.filter((v) => i.lastSnapshot[v.resource_id]).length;
  return {
    summary,
    queue,
    backup: {
      readable: i.snapshotsReadable,
      volumes: volumes.length,
      none: volumes.length - backedUp,
      untested: backedUp - tested,
      verified: tested,
    },
    instances: instances.map((r) => ({
      row: r.id,
      name: nameOf(r),
      state: r.state,
      checks: r.status
        ? failing.includes(r)
          ? "failing"
          : "passing"
        : "not read",
      type: r.config.instanceType ?? null,
      zone: r.config.zone ?? null,
    })),
  };
}

// The configured route from the internet to each affected instance: gateway → routed subnet → security group → instance.
// Only relationships AWS reports are used; a subnet without a route to an internet gateway is shown as not routed.
export function pathOf(hit: CRow[], sgs: CRow[], rows: CRow[], portsOf: (g: CRow) => string): Path {
  const subnets = new Map(rows.filter((r) => r.type === "subnet").map((r) => [r.resource_id, r]));
  const tables = rows.filter((r) => r.type === "route_table");
  const igws = rows.filter((r) => r.type === "internet_gateway");
  const tableOf = (s: CRow) =>
    tables.find((t) => (t.config.subnets ?? []).includes(s.resource_id)) ?? tables.find((t) => t.config.main && t.config.vpcId === s.config.vpcId);
  const usedSubnets = [...new Set(hit.map((h) => h.config.subnetId).filter(Boolean))].map((id) => subnets.get(id)).filter(Boolean) as CRow[];
  const gw = new Map<string, CRow>();
  const sub = usedSubnets.map((s) => {
    const r = (tableOf(s)?.config.routes ?? []).find((x: any) => x.targetType === "internet_gateway" && (x.destination === "0.0.0.0/0" || x.destination === "::/0"));
    const g = r ? igws.find((x) => x.resource_id === r.target) : undefined;
    if (g) gw.set(g.resource_id, g);
    return { row: s.id, name: s.name || s.resource_id, zone: s.config.zone ?? null, routed: !!r, route: r ? `${r.destination} → ${r.target}` : null };
  });
  const sgIds = new Set(sgs.map((g) => g.resource_id));
  return {
    gateways: [...gw.values()].map((g) => ({ row: g.id, name: g.name || g.resource_id })),
    subnets: sub,
    groups: sgs.map((g) => ({ row: g.id, name: nameOf(g), ports: portsOf(g) })),
    instances: hit.map((h) => ({
      row: h.id,
      name: nameOf(h),
      subnet: subnets.get(h.config.subnetId)?.id ?? null,
      groups: sgs.filter((g) => (h.config.securityGroups ?? []).some((x: string | { id: string }) => (typeof x === "string" ? x : x.id) === g.resource_id)).map((g) => g.id),
      publicIp: !!h.config.hasPublicIp || !!h.config.publicIp,
    })).filter((x) => x.groups.length || sgIds.size === 0),
  };
}

// One "remove this internet-open rule" step per open rule (sg.ingress_remove, previewed before anything runs).
function removeRule(g: CRow, r: any, hit: CRow[]): Next[] {
  const users = hit.filter((h) => (h.config.securityGroups ?? []).some((x: string | { id: string }) => (typeof x === "string" ? x : x.id) === g.resource_id));
  const cidrs = [...(r.cidrs ?? []), ...(r.ipv6 ?? [])].filter((c: string) => c === "0.0.0.0/0" || c === "::/0");
  return cidrs.map((cidr: string) => ({
    label: `Remove ${portLabel(r)} from ${cidr === "::/0" ? "anywhere (IPv6)" : "anywhere"} on ${nameOf(g)}`,
    detail: `${users.length ? `Affects ${users.map(nameOf).join(", ")}` : "No running instance uses it"} · keep another way in (SSM, VPN) before removing SSH`,
    action: "sg.ingress_remove",
    row: g.id,
    input:
      r.protocol === "all" || r.protocol === "-1"
        ? { protocol: "all", cidr }
        : { protocol: r.protocol, from_port: r.from, to_port: r.to, cidr },
  }));
}
