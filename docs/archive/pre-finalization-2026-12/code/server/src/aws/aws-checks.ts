import { query } from "../db";
import { trackIssue } from "../assurance/runner";
import type { CheckResult } from "../assurance/checks";
import { customerFor, type TagRule } from "./tag-rules";

// AWS conditions that become OpsX issues (Stage D, docs/AWS_ACCOUNT_INTELLIGENCE_PLAN.md §10). Same issue engine
// and verified-recovery rule as every other check (runner.trackIssue). Only conditions AWS itself reports:
//  - an EC2 status check AWS reports as impaired (instance or system);
//  - a CloudWatch alarm in ALARM (the owner's own threshold, read as AWS evaluated it);
//  - an active HIGH or CRITICAL security finding (Security Hub, GuardDuty, Inspector, Access Analyzer);
//  - a budget whose actual spend reached its limit;
//  - OpsX can't read the account (collector failing or denied): "AWS evidence unavailable", never "resource down".
// Nothing is inferred: no reading, no issue; an unreadable account is one Unknown issue, not a Healthy account.

export interface AwsIssue {
  key: string;
  title: string;
  customerId: string | null;
  result: CheckResult;
}

export interface AwsCheckInput {
  now: Date;
  accounts: Array<{ id: string; name: string; customers: string[] }>;
  resources: Array<{
    accountId: string;
    region: string;
    type: string;
    id: string;
    name: string | null;
    state: string | null;
    config: Record<string, unknown>;
    status: Record<string, unknown> | null;
    statusAt: string | null;
    tags?: Record<string, string> | null;
  }>;
  // Admin-approved customer tag rules: a resource's own tag decides its customer before the account's.
  rules?: TagRule[];
  // Part 4: the customer of the OpsX server registered on an instance (instance id → customer), after a tag rule and
  // before a dedicated account; the same order as the resource page (tag-rules.ts resourceOwner).
  serverCustomers?: Record<string, string>;
  coverage: Array<{
    accountId: string;
    region: string;
    collector: string;
    state: string;
    lastAttempt: string | null;
    lastSuccess: string | null;
    error: string | null;
    missingAction: string | null;
  }>;
  budgets: Array<{
    billingId: string;
    name: string;
    limit: number | null;
    actual: number | null;
    unit: string | null;
    readAt: string | null;
  }>;
}

const STATUS_FRESH_MIN = 20;
const FINDING_TYPES = new Set([
  "securityhub_finding",
  "guardduty_finding",
  "inspector_finding",
  "access_analyzer_finding",
]);
const FINDING_SOURCE: Record<string, string> = {
  securityhub_finding: "Security Hub",
  guardduty_finding: "GuardDuty",
  inspector_finding: "Inspector",
  access_analyzer_finding: "IAM Access Analyzer",
};

const result = (
  condition: CheckResult["condition"],
  evidence: CheckResult["evidence"],
  expected: string,
  actual: string | null,
  explanation: string,
  sourceTime: Date | null,
  detail: Record<string, unknown>,
): CheckResult => ({
  condition,
  evidence,
  expected,
  actual,
  explanation,
  sourceTime,
  detail: { area: "aws", ...detail },
});

// The customer of an AWS issue: the account's only customer, otherwise shared (null). Never guessed from a name.
const customerOf = (a: { customers: string[] } | undefined) =>
  a && a.customers.length === 1 ? a.customers[0]! : null;

export function awsIssues(input: AwsCheckInput): AwsIssue[] {
  const out: AwsIssue[] = [];
  const acct = new Map(input.accounts.map((a) => [a.id, a]));
  const ageMin = (iso: string | null) =>
    iso ? (input.now.getTime() - new Date(iso).getTime()) / 60_000 : Infinity;

  // The resource an alarm or finding is about (alarms and findings carry no tags of their own).
  const instances = new Map(
    input.resources
      .filter((x) => x.type === "ec2_instance")
      .map((x) => [`${x.accountId}|${x.id}`, x]),
  );
  const subjectOf = (r: AwsCheckInput["resources"][number]) => {
    if (r.type === "cloudwatch_alarm") {
      const d = (
        (r.config.dimensions as
          Array<{ name: string; value: string }> | undefined) ?? []
      ).find((x) => x.name === "InstanceId");
      return d ? instances.get(`${r.accountId}|${d.value}`) : undefined;
    }
    if (FINDING_TYPES.has(r.type)) {
      const ids = JSON.stringify(r.config.resources ?? r.config.resource ?? "");
      return [...instances.values()].find(
        (x) => x.accountId === r.accountId && ids.includes(x.id),
      );
    }
    return r;
  };
  for (const r of input.resources) {
    const a = acct.get(r.accountId);
    const label = r.name ? `${r.name} (${r.id})` : r.id;
    const subject = subjectOf(r);
    const owner = customerFor(
      { account_id: r.accountId, tags: subject?.tags ?? null },
      input.rules ?? [],
      a?.customers ?? [],
    );
    const viaServer = subject?.type === "ec2_instance" ? input.serverCustomers?.[subject.id] : undefined;
    const cust = owner.how === "tag_rule" || owner.how === "conflict" || !viaServer ? owner.customerId : viaServer;
    const base = {
      accountId: r.accountId,
      region: r.region,
      type: r.type,
      resourceId: r.id,
    };
    if (r.type === "ec2_instance") {
      // Status checks only mean something for a running instance with a fresh reading.
      if (
        r.state !== "running" ||
        !r.status ||
        ageMin(r.statusAt) > STATUS_FRESH_MIN
      )
        continue;
      const inst = String(r.status.instanceStatus ?? "");
      const sys = String(r.status.systemStatus ?? "");
      const impaired = [
        inst === "impaired" && "instance",
        sys === "impaired" && "system",
      ].filter(Boolean) as string[];
      if (!impaired.length && (inst !== "ok" || sys !== "ok")) continue; // initializing / insufficient-data: no verdict
      out.push({
        key: `aws:status:${r.accountId}:${r.region}:${r.id}`,
        title: `EC2 status check · ${label}`,
        customerId: cust,
        result: impaired.length
          ? result(
              "broken",
              "fresh",
              "Instance and system status checks pass",
              `${impaired.join(" and ")} check impaired`,
              `AWS reports the ${impaired.join(" and ")} status check of ${label} as impaired (${r.region}).`,
              r.statusAt ? new Date(r.statusAt) : null,
              { ...base, instanceStatus: inst, systemStatus: sys },
            )
          : result(
              "healthy",
              "fresh",
              "Instance and system status checks pass",
              "ok",
              `Status checks of ${label} pass.`,
              r.statusAt ? new Date(r.statusAt) : null,
              base,
            ),
      });
    } else if (r.type === "cloudwatch_alarm") {
      if (r.state !== "ALARM" && r.state !== "OK") continue; // INSUFFICIENT_DATA: AWS itself can't tell
      const metric = String(r.config.metric ?? "metric");
      out.push({
        key: `aws:alarm:${r.accountId}:${r.region}:${r.id}`,
        title: `CloudWatch alarm · ${r.id}`,
        customerId: cust,
        result:
          r.state === "ALARM"
            ? result(
                "degraded",
                "fresh",
                `${metric} within the alarm's threshold`,
                "ALARM",
                `CloudWatch alarm ${r.id} is in ALARM (${metric}, threshold ${r.config.threshold ?? "?"}) in ${r.region}. The threshold is the alarm's own.`,
                null,
                { ...base, metric, threshold: r.config.threshold ?? null },
              )
            : result(
                "healthy",
                "fresh",
                `${metric} within the alarm's threshold`,
                "OK",
                `CloudWatch alarm ${r.id} is OK.`,
                null,
                base,
              ),
      });
    } else if (FINDING_TYPES.has(r.type)) {
      const sev = String(r.config.severity ?? "").toUpperCase();
      const active = !["RESOLVED", "ARCHIVED", "SUPPRESSED", "CLOSED"].includes(
        String(r.state ?? "").toUpperCase(),
      );
      if (!["HIGH", "CRITICAL"].includes(sev) || !active) continue;
      const src = FINDING_SOURCE[r.type]!;
      out.push({
        key: `aws:finding:${r.accountId}:${r.region}:${r.type}:${r.id}`,
        title: `${src} ${sev.toLowerCase()} finding · ${String(r.name ?? r.id).slice(0, 120)}`,
        customerId: cust,
        result: result(
          sev === "CRITICAL" ? "broken" : "degraded",
          "fresh",
          "No active high or critical finding",
          sev,
          `${src} reports an active ${sev} finding: ${String(r.name ?? r.id).slice(0, 300)} (${r.region}).`,
          null,
          { ...base, severity: sev, source: src },
        ),
      });
    }
  }

  // Account readability: the EC2 instances collector is the base read. Denied or failing = AWS evidence unavailable.
  for (const a of input.accounts) {
    const rows = input.coverage.filter(
      (c) => c.accountId === a.id && c.collector === "ec2.instances",
    );
    if (!rows.length) continue;
    const bad = rows.filter(
      (c) =>
        c.state === "denied" ||
        c.state === "failed" ||
        (c.lastAttempt && ageMin(c.lastSuccess) > 180),
    );
    out.push({
      key: `aws:readable:${a.id}`,
      title: `AWS evidence unavailable · ${a.name}`,
      customerId: customerOf(a),
      result: bad.length
        ? result(
            "unknown",
            "integration_failed",
            "OpsX can read the account's EC2 inventory",
            `${bad.length} of ${rows.length} Region(s) unreadable`,
            `OpsX can't read EC2 in ${bad.map((b) => b.region).join(", ")} of ${a.name}: ${bad
              .map((b) =>
                b.missingAction
                  ? `missing ${b.missingAction}`
                  : (b.error ?? b.state),
              )
              .join("; ")
              .slice(
                0,
                300,
              )}. This is OpsX's view, not a statement that resources are down.`,
            null,
            { accountId: a.id, regions: bad.map((b) => b.region) },
          )
        : result(
            "healthy",
            "fresh",
            "OpsX can read the account's EC2 inventory",
            "readable",
            `OpsX reads ${a.name}.`,
            null,
            { accountId: a.id },
          ),
    });
  }

  for (const b of input.budgets) {
    if (b.limit == null || b.actual == null || ageMin(b.readAt) > 48 * 60)
      continue;
    const pct = Math.round((b.actual / b.limit) * 100);
    out.push({
      key: `aws:budget:${b.billingId}:${b.name}`,
      title: `AWS budget · ${b.name}`,
      customerId: null,
      result:
        b.actual >= b.limit
          ? result(
              "degraded",
              "fresh",
              `Actual spend below ${b.limit} ${b.unit ?? ""}`.trim(),
              `${b.actual} ${b.unit ?? ""} (${pct}%)`.trim(),
              `AWS Budgets reports ${b.actual} ${b.unit ?? ""} spent against a limit of ${b.limit} (${pct}%). Read from AWS Budgets, which can lag up to a day.`,
              b.readAt ? new Date(b.readAt) : null,
              { billingId: b.billingId, budget: b.name, percent: pct },
            )
          : result(
              "healthy",
              "fresh",
              `Actual spend below ${b.limit}`,
              `${pct}%`,
              `Budget ${b.name} at ${pct}%.`,
              null,
              { billingId: b.billingId },
            ),
    });
  }
  return out;
}

// Reads what the rules need from OpsX's own AWS records (no AWS call here; the collector keeps them current).
export async function loadAwsCheckInput(
  now = new Date(),
): Promise<AwsCheckInput> {
  const accounts = await query<{
    id: string;
    name: string;
    customers: string[];
  }>(
    `SELECT a.id, COALESCE(k.name, a.account_id, a.id::text) AS name,
       COALESCE(array_agg(ac.customer_id::text) FILTER (WHERE ac.customer_id IS NOT NULL), '{}') AS customers
     FROM aws_accounts a JOIN connections k ON k.id = a.connection_id
     LEFT JOIN aws_account_owners ac ON ac.account_id = a.id GROUP BY a.id, k.name`, // Part 4: owners, not every linked customer
  );
  const resources = await query<AwsCheckInput["resources"][number]>(
    `SELECT account_id AS "accountId", region, type, resource_id AS id, name, state, config, status, status_at AS "statusAt", tags
     FROM aws_resources WHERE gone_at IS NULL
       AND type IN ('ec2_instance', 'cloudwatch_alarm', 'securityhub_finding', 'guardduty_finding', 'inspector_finding', 'access_analyzer_finding')`,
  );
  const coverage = await query<AwsCheckInput["coverage"][number]>(
    `SELECT account_id AS "accountId", region, collector, state, last_attempt AS "lastAttempt", last_success AS "lastSuccess",
       error, missing_action AS "missingAction" FROM aws_coverage WHERE collector = 'ec2.instances'`,
  );
  const budgetRows = await query<{
    billing_id: string;
    data: unknown;
    read_at: string;
  }>(
    "SELECT billing_id, data, read_at FROM aws_billing_data WHERE part = 'budgets'",
  );
  const budgets = budgetRows.flatMap((r) =>
    (Array.isArray(r.data) ? r.data : []).map((b: Record<string, unknown>) => ({
      billingId: r.billing_id,
      name: String(b.name ?? "budget"),
      limit: typeof b.limit === "number" ? b.limit : null,
      actual: typeof b.actual === "number" ? b.actual : null,
      unit: typeof b.unit === "string" ? b.unit : null,
      readAt: r.read_at,
    })),
  );
  const rules = await query<TagRule>(
    "SELECT id, account_id, tag_key, tag_value, customer_id FROM aws_customer_tag_rules",
  );
  const registered = await query<{ aws_instance_id: string; customer_id: string }>(
    "SELECT aws_instance_id, customer_id FROM servers WHERE deleted_at IS NULL AND aws_instance_id IS NOT NULL AND customer_id IS NOT NULL",
  );
  const serverCustomers = Object.fromEntries(registered.map((s) => [s.aws_instance_id, s.customer_id]));
  return { now, accounts, resources, coverage, budgets, rules, serverCustomers };
}

// Worker job "aws-checks" (every 5 min): evaluate, keep issues current, and let issues whose AWS condition is no longer
// reported (alarm deleted, finding resolved, instance terminated) recover through the same verified-recovery rule.
export async function runAwsChecks(now = new Date()): Promise<number> {
  const found = awsIssues(await loadAwsCheckInput(now));
  for (const i of found)
    await trackIssue(
      i.key,
      {
        customerId: i.customerId,
        itemId: null,
        connectionId: null,
        title: i.title,
      },
      i.result,
      now,
      {
        investigate: false,
      },
    );
  const seen = new Set(found.map((i) => i.key));
  const open = await query<{
    key: string;
    title: string;
    customer_id: string | null;
  }>(
    "SELECT key, title, customer_id FROM issues WHERE closed_at IS NULL AND key LIKE 'aws:%'",
  );
  for (const o of open.filter((x) => !seen.has(x.key)))
    await trackIssue(
      o.key,
      {
        customerId: o.customer_id,
        itemId: null,
        connectionId: null,
        title: o.title,
      },
      {
        condition: "healthy",
        evidence: "fresh",
        expected: "",
        actual: null,
        explanation:
          "AWS no longer reports this condition (resolved, deleted or no longer in scope).",
        sourceTime: null,
        detail: { area: "aws" },
      },
      now,
      { investigate: false },
    );
  return found.length;
}
