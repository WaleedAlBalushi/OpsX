import { allowedCustomers, CustomerScope } from "../auth/customer-scope";
import {
  BadRequestException,
  Controller,
  Get,
  NotFoundException,
  Param,
  Query,
  Req,
  Res,
} from "@nestjs/common";
import type { Response } from "express";
import { audit, clientIp } from "../audit";
import { Roles, type AuthedRequest } from "../auth/guard";
import { one, query } from "../db";
import { uuid } from "../validate";
import { verifyAll } from "./ingest";

// Unified Activity Log API. Read-only. Sign-in and user-management activity and source IPs
// are shown to SOC leads and admins only (same rule as Settings › Audit log and CloudTrail IPs).

export const RETENTION_DAYS = 365;
const isLead = (r: AuthedRequest) =>
  r.auth.user.role === "admin" || r.auth.user.role === "soc_lead";

// The approved change that covers an AWS activity: a Change Management target on the same resource, approved, with
// the activity inside its window (or within 4 h of its recorded start). Read at query time, so it is always current.
const CHANGE_MATCH = `CASE WHEN e.platform = 'aws' AND e.category IN ('aws_call', 'aws_config') THEN (
  SELECT jsonb_build_object('id', r.id, 'title', r.title, 'status', r.status)
  FROM change_targets t JOIN change_requests r ON r.id = t.change_id
  JOIN aws_resources ar ON ar.account_id = e.aws_account_ref AND (ar.id::text = t.ref OR ar.resource_id = t.ref)
  WHERE t.kind IN ('aws_resource', 'aws_instance')
    AND e.resources @> jsonb_build_array(jsonb_build_object('id', ar.resource_id))
    AND r.status IN ('approved', 'scheduled', 'implemented', 'verified', 'verification_failed', 'closed')
    AND ((r.window_start IS NOT NULL AND e.occurred_at BETWEEN r.window_start AND COALESCE(r.window_end, r.window_start + interval '4 hours'))
      OR (r.implemented_start IS NOT NULL AND e.occurred_at BETWEEN r.implemented_start - interval '1 hour' AND r.implemented_start + interval '4 hours'))
  ORDER BY r.window_start DESC NULLS LAST LIMIT 1) END`;

const COLS = `e.id::text AS id, e.occurred_at, e.observed_at, e.source, e.source_event_id, e.platform, e.category, e.actor,
  e.actor_type, e.actor_user_id, e.aws_account, e.aws_account_ref, e.region, e.customer_id, e.customer, e.resources, e.action, e.result,
  e.approval_ref, e.run_id, e.evidence, e.hash, ${CHANGE_MATCH} AS change`;

type Q = Record<string, string | undefined>;

// Routine AWS calls: agents and services checking in, not someone changing something. On the lab, 98 of
// the last 100 AWS events were ssm:UpdateInstanceInformation. With ?routine=hide they are left out of the list and
// counted by GET /activity/routine; the rows themselves are kept for forensic use.
export const ROUTINE_ACTIONS: Record<string, string> = {
  "ssm:UpdateInstanceInformation": "SSM agent check-in",
  "ssm:UpdateInstanceAssociationStatus": "SSM agent association status",
  "ssm:PutInventory": "SSM agent inventory upload",
  "ssm:PutComplianceItems": "SSM agent compliance upload",
  "ec2messages:AcknowledgeMessage": "SSM agent message",
  "ec2messages:DeleteMessage": "SSM agent message",
  "ec2messages:SendReply": "SSM agent message",
  "ssmmessages:CreateControlChannel": "SSM session channel",
  "ssmmessages:OpenControlChannel": "SSM session channel",
  "logs:PutLogEvents": "Log delivery",
  "logs:CreateLogStream": "Log delivery",
  "monitoring:PutMetricData": "Metric upload",
  "cloudwatch:PutMetricData": "Metric upload",
};
const ROUTINE_LIST = Object.keys(ROUTINE_ACTIONS);

const SOURCES = [
  "opsx",
  "aws_cloudtrail",
  "aws_change",
  "workflow",
  "change_verify",
  "record",
  "splunk_change",
];
const CATEGORIES = [
  "access",
  "view",
  "opsx",
  "workflow",
  "change",
  "aws_call",
  "aws_config",
  "operation",
];
const RESULTS = [
  "succeeded",
  "failed",
  "partial",
  "cancelled",
  "pending",
  "unknown",
];

function pick(v: string | undefined, allowed: string[], key: string): string[] {
  if (!v) return [];
  const xs = v.split(",").filter(Boolean);
  for (const x of xs)
    if (!allowed.includes(x)) throw new BadRequestException(`Unknown ${key}.`);
  return xs;
}

function time(v: string | undefined, key: string): string | null {
  if (!v) return null;
  if (Number.isNaN(Date.parse(v)))
    throw new BadRequestException(`Invalid ${key}.`);
  return new Date(v).toISOString();
}

export function filters(
  q: Q,
  lead: boolean,
  /** The customers a limited account sees; null = everything. An entry of no customer isn't theirs. */
  only: string[] | null = null,
): { where: string; params: unknown[] } {
  const w: string[] = [];
  const p: unknown[] = [];
  const add = (sql: string, v: unknown) => {
    p.push(v);
    w.push(sql.replace("?", `$${p.length}`));
  };
  if (only) add("e.customer_id = ANY(?::uuid[])", only);
  const src = pick(q.source, SOURCES, "source");
  if (src.length) add("e.source = ANY(?)", src);
  const cat = pick(q.category, CATEGORIES, "category");
  if (cat.length) add("e.category = ANY(?)", cat);
  if (!lead) w.push("e.category <> 'access'");
  // Change History: changes only, not resources looked at or sign-ins and sign-outs.
  if (q.kind === "changes") w.push("e.category <> 'view' AND e.action NOT LIKE 'auth.%'");
  else if (q.kind) throw new BadRequestException("kind is changes.");
  // One recorded OpsX action by its audit entry (the id the change recorder returns in X-OpsX-Change).
  if (q.audit) {
    if (!/^\d{1,18}$/.test(q.audit)) throw new BadRequestException("Invalid audit id.");
    add("e.source = 'opsx' AND e.source_event_id = ?", q.audit);
  }
  const res = pick(q.result, RESULTS, "result");
  if (res.length) add("e.result = ANY(?)", res);
  if (q.platform)
    add("e.platform = ?", pick(q.platform, ["opsx", "aws", "splunk"], "platform")[0]);
  if (q.actor) add("e.actor = ?", q.actor.slice(0, 300));
  // Who or what acted: a person, OpsX itself, or nobody OpsX knows (changed outside it).
  if (q.by) add("COALESCE(e.actor_type, 'unknown') = ANY(?)", pick(q.by, ["user", "system", "outside"], "by").map((x) => (x === "outside" ? "unknown" : x)));
  if (q.correlation) add("(e.evidence->>'correlation_id' = ?)", q.correlation.slice(0, 80));
  if (q.account) add("e.aws_account = ?", q.account.slice(0, 20));
  if (q.region) add("e.region = ?", q.region.slice(0, 40));
  if (q.customer) add("e.customer_id = ?", uuid(q.customer));
  if (q.resource)
    add(
      "e.resources @> jsonb_build_array(jsonb_build_object('id', ?::text))",
      q.resource.slice(0, 300),
    );
  const from = time(q.from, "from");
  if (from) add("e.occurred_at >= ?", from);
  const to = time(q.to, "to");
  if (to) add("e.occurred_at < ?", to);
  if (q.q) {
    const like = `%${q.q.slice(0, 200).replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
    p.push(like);
    const n = `$${p.length}`;
    w.push(
      `(e.action ILIKE ${n} OR e.actor ILIKE ${n} OR e.resources::text ILIKE ${n} OR e.customer ILIKE ${n})`,
    );
  }
  if (q.routine === "hide") add("NOT (e.action = ANY(?))", ROUTINE_LIST);
  else if (q.routine === "only") add("e.action = ANY(?)", ROUTINE_LIST);
  else if (q.routine) throw new BadRequestException("routine is hide or only.");
  if (q.approval === "none")
    w.push(
      `e.category = 'aws_call' AND e.result = 'succeeded' AND (e.evidence->>'operation') IS NULL AND (${CHANGE_MATCH}) IS NULL`,
    );
  else if (q.approval === "linked") w.push(`(${CHANGE_MATCH}) IS NOT NULL`);
  else if (q.approval)
    throw new BadRequestException("Unknown approval filter.");
  return { where: w.length ? `WHERE ${w.join(" AND ")}` : "", params: p };
}

function shape<T extends { evidence: Record<string, unknown> }>(
  r: T,
  lead: boolean,
): T {
  if (lead || !("ip" in (r.evidence ?? {}))) return r;
  const { ip: _ip, ...rest } = r.evidence;
  return { ...r, evidence: rest };
}

const CSV_COLS = [
  "occurred_at",
  "observed_at",
  "source",
  "category",
  "actor",
  "actor_user_id",
  "actor_type",
  "actor_role",
  "origin",
  "aws_account",
  "region",
  "customer",
  "action",
  "result",
  "resources",
  "before",
  "after",
  "change",
  "approval_ref",
  "run_id",
  "correlation_id",
  "source_event_id",
  "hash",
] as const;

// Quotes every cell; a leading = + - @ is neutralized so a spreadsheet never runs it as a formula.
export function csvCell(v: unknown): string {
  let s =
    v === null || v === undefined
      ? ""
      : v instanceof Date
        ? v.toISOString()
        : typeof v === "object"
          ? JSON.stringify(v)
          : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

@Controller("activity")
@Roles("engineer", "soc_lead", "admin")
export class ActivityController {
  // The activity log, newest first, with filters (kind, category, result, customer, actor, time). Sign-ins and source
  // IPs only for SOC leads and admins.
  @Get()
  @CustomerScope("filtered")
  async list(@Query() q: Q, @Req() req: AuthedRequest) {
    const lead = isLead(req);
    const { where, params } = filters(q, lead, allowedCustomers(req.auth));
    const p = [...params];
    let page = "";
    if (q.before) {
      const [at, id] = q.before.split("|");
      if (!at || !id || !/^\d+$/.test(id) || Number.isNaN(Date.parse(at)))
        throw new BadRequestException("Invalid cursor.");
      p.push(at, id);
      page = `${where ? " AND" : "WHERE"} (e.occurred_at, e.id) < ($${p.length - 1}::timestamptz, $${p.length}::bigint)`;
    }
    const rows = await query<{
      id: string;
      occurred_at: Date;
      evidence: Record<string, unknown>;
    }>(
      `SELECT ${COLS}, e.occurred_at::text AS k FROM activity_events e ${where}${page}
       ORDER BY e.occurred_at DESC, e.id DESC LIMIT 101`,
      p,
    );
    const more = rows.length > 100;
    const out = rows.slice(0, 100).map((r) => shape(r, lead));
    const last = out.at(-1) as (typeof out)[number] & { k?: string };
    return { rows: out, next: more && last ? `${last.k}|${last.id}` : null };
  }

  // Routine calls for the same filters, as one count per call (what the list hides with ?routine=hide).
  @Get("routine")
  @CustomerScope("filtered")
  async routine(@Query() q: Q, @Req() req: AuthedRequest) {
    const { where, params } = filters({ ...q, routine: "only" }, isLead(req), allowedCustomers(req.auth));
    const rows = await query<{ action: string; n: number; last: string; resources: number }>(
      `SELECT e.action, count(*)::int AS n, max(e.occurred_at) AS last,
         count(DISTINCT e.resources::text)::int AS resources
       FROM activity_events e ${where} GROUP BY e.action ORDER BY n DESC LIMIT 50`,
      params,
    );
    return {
      total: rows.reduce((m, r) => m + r.n, 0),
      calls: rows.map((r) => ({ ...r, what: ROUTINE_ACTIONS[r.action] ?? "Routine call" })),
    };
  }

  // The filter values that exist in the log, with counts.
  @Get("facets")
  @CustomerScope("filtered")
  async facets(@Req() req: AuthedRequest) {
    const lead = isLead(req);
    const scope = `WHERE e.occurred_at > NOW() - interval '90 days'${lead ? "" : " AND e.category <> 'access'"} AND ($1::uuid[] IS NULL OR e.customer_id = ANY($1))`;
    const mine = [allowedCustomers(req.auth)];
    const [actors, accounts, regions, customers] = await Promise.all([
      query<{ v: string }>(
        `SELECT DISTINCT e.actor AS v FROM activity_events e ${scope} AND e.actor IS NOT NULL ORDER BY 1 LIMIT 300`,
        mine,
      ),
      query<{ v: string }>(
        `SELECT DISTINCT e.aws_account AS v FROM activity_events e ${scope} AND e.aws_account IS NOT NULL ORDER BY 1`,
        mine,
      ),
      query<{ v: string }>(
        `SELECT DISTINCT e.region AS v FROM activity_events e ${scope} AND e.region IS NOT NULL ORDER BY 1`,
        mine,
      ),
      query<{ id: string; name: string }>(
        `SELECT DISTINCT e.customer_id::text AS id, e.customer AS name FROM activity_events e ${scope} AND e.customer_id IS NOT NULL ORDER BY 2`,
        mine,
      ),
    ]);
    return {
      actors: actors.map((x) => x.v),
      accounts: accounts.map((x) => x.v),
      regions: regions.map((x) => x.v),
      customers,
    };
  }

  // What the log can and can't see. A Region whose CloudTrail read is denied or never ran is a gap, not "no activity".
  @Get("visibility")
  async visibility() {
    const [since, cursors, trail] = await Promise.all([
      one<{ at: Date | null }>("SELECT min(at) AS at FROM audit_log"),
      query<{ source: string; updated_at: Date }>(
        "SELECT source, updated_at FROM activity_cursor",
      ),
      query<{
        account: string;
        name: string;
        region: string;
        state: string | null;
        missing_action: string | null;
        error: string | null;
        last_success: Date | null;
        checked_to: Date | null;
      }>(
        `SELECT COALESCE(a.account_id, '') AS account, k.name, rg AS region, c.state, c.missing_action, c.error,
           c.last_success, t.checked_to
         FROM aws_accounts a JOIN connections k ON k.id = a.connection_id CROSS JOIN LATERAL unnest(a.regions) rg
         LEFT JOIN aws_coverage c ON c.account_id = a.id AND c.region = rg AND c.collector = 'cloudtrail.events'
         LEFT JOIN aws_trail_cursor t ON t.account_id = a.id AND t.region = rg
         ORDER BY k.name, rg`,
      ),
    ]);
    return {
      opsx_since: since?.at ?? null,
      retention_days: RETENTION_DAYS,
      copied: cursors,
      aws: trail,
      limits: [
        "AWS: only write management events (Console, CLI, SDK, AWS services) from CloudTrail Event History are collected.",
        "AWS: read-only calls and data events (S3 objects, Lambda invokes) are not collected; they need a trail with data events, which costs money.",
        "AWS: Event History keeps 90 days, so activity older than 90 days before OpsX was connected can't be read.",
        "AWS: events of global services (IAM, STS, CloudFront) are recorded in us-east-1; they are seen only if that Region is in scope.",
        "AWS: a confirmed resource change shows what changed and when OpsX saw it, not who made it; the matching API call is shown as related when CloudTrail recorded one.",
        "OpsX: every change through the OpsX API is recorded, refused and failed ones too; viewing a resource is recorded once per person, resource and hour.",
        "OpsX: every change of a configuration record is written down by the database itself, also one made without OpsX. Then the person is unknown, and the entry says so.",
        "Splunk: configuration files changed in Splunk itself come from its change tracker (index _configtracker, Splunk 9 and newer), which doesn't record who. OpsX's Splunk user must be allowed to search that index.",
        "Servers: a change made on a server's shell isn't seen by OpsX.",
      ],
    };
  }

  // Walk the whole hash chain and say whether any entry was edited or removed.
  @Get("verify")
  @Roles("soc_lead", "admin")
  async verify(@Req() req: AuthedRequest) {
    const v = await verifyAll();
    await audit(
      req.auth.user,
      "activity.verified",
      null,
      { ok: v.ok, checked: v.checked, bad_id: v.bad_id },
      clientIp(req),
    );
    return v;
  }

  // The filtered activity log as CSV; cells that a spreadsheet would run as formulas are neutralised.
  @Get("export")
  @CustomerScope("filtered")
  async export(@Query() q: Q, @Req() req: AuthedRequest, @Res() res: Response) {
    const lead = isLead(req);
    const format = q.format === "json" ? "json" : "csv";
    const { where, params } = filters(q, lead, allowedCustomers(req.auth));
    const rows = await query<
      Record<string, unknown> & { evidence: Record<string, unknown> }
    >(
      `SELECT ${COLS}, e.before, e.after, e.evidence->>'role' AS actor_role, e.evidence->>'origin' AS origin, e.evidence->>'correlation_id' AS correlation_id
       FROM activity_events e ${where} ORDER BY e.occurred_at DESC, e.id DESC LIMIT 50000`,
      params,
    );
    await audit(
      req.auth.user,
      "activity.exported",
      null,
      { format, rows: rows.length, filters: q },
      clientIp(req),
    );
    const name = `opsx-activity-${new Date().toISOString().slice(0, 10)}.${format}`;
    res.setHeader("Content-Disposition", `attachment; filename="${name}"`);
    res.setHeader("X-Content-Type-Options", "nosniff");
    if (format === "json") {
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify(rows.map((r) => shape(r, lead))));
      return;
    }
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    const lines = [CSV_COLS.join(",")];
    for (const r of rows)
      lines.push(
        CSV_COLS.map((c) =>
          csvCell(
            c === "resources"
              ? (r.resources as Array<{ id: string }>)
                  .map((x) => x.id)
                  .join(" ")
              : c === "change"
                ? ((r.change as { title?: string } | null)?.title ?? "")
                : r[c],
          ),
        ).join(","),
      );
    res.end(lines.join("\n"));
  }

  // One activity entry with its before/after detail and related entries.
  @Get(":id")
  @CustomerScope("filtered")
  async detail(@Param("id") id: string, @Req() req: AuthedRequest) {
    if (!/^\d+$/.test(id)) throw new BadRequestException("Invalid id.");
    const lead = isLead(req);
    const e = await one<{
      id: string;
      category: string;
      occurred_at: Date;
      aws_account_ref: string | null;
      resources: Array<{ id: string }>;
      evidence: Record<string, unknown>;
    }>(
      `SELECT ${COLS}, e.before, e.requested, e.after, e.prev_hash FROM activity_events e WHERE e.id = $1 AND ($2::uuid[] IS NULL OR e.customer_id = ANY($2))`,
      [id, allowedCustomers(req.auth)],
    );
    if (!e || (!lead && e.category === "access")) throw new NotFoundException();
    const ids = e.resources
      .map((r) => r.id)
      .filter(Boolean)
      .slice(0, 5);
    const related = ids.length
      ? await query<{ evidence: Record<string, unknown> }>(
          `SELECT ${COLS} FROM activity_events e
           WHERE e.id <> $1 AND e.occurred_at BETWEEN $2::timestamptz - interval '2 hours' AND $2::timestamptz + interval '2 hours'
             AND ($3::uuid IS NULL OR e.aws_account_ref IS NULL OR e.aws_account_ref = $3::uuid)
             AND EXISTS (SELECT 1 FROM unnest($4::text[]) x WHERE e.resources @> jsonb_build_array(jsonb_build_object('id', x)))
             ${lead ? "" : "AND e.category <> 'access'"} AND ($5::uuid[] IS NULL OR e.customer_id = ANY($5))
           ORDER BY e.occurred_at LIMIT 20`,
          [id, e.occurred_at, e.aws_account_ref, ids, allowedCustomers(req.auth)],
        )
      : [];
    return { ...shape(e, lead), related: related.map((r) => shape(r, lead)) };
  }
}
