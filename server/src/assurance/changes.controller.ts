import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Post,
  Put,
  Query,
  Req,
  Res,
} from "@nestjs/common";
import type { Response } from "express";
import { audit, clientIp } from "../audit";
import { one, query, tx } from "../db";
import { AuthedRequest, Roles } from "../auth/guard";
import { int, oneOf, req as reqText, text, uuid } from "../validate";
import { listTargets, type TargetType } from "../workflows/targets";
import { conditionProblem } from "./change-verify";
import {
  LABEL,
  legacyStage,
  nextStatus,
  NOTE_REQUIRED,
  noteRequired,
  sectionOf,
  whoProblem,
  type Action,
  type Status,
} from "./change-lifecycle";

// Change Management (docs/automation/change-management.md). An engineer describes the change, picks the affected resources
// from what OpsX knows and sends it; another person decides. Approval never executes anything and never mutes alerts
// by itself: muting is an explicit choice, limited to chosen checks and the approved window. The person who did the
// work records it; OpsX verifies only what it can check.

const TYPES = [
  "Planned maintenance",
  "Upgrade",
  "Repair",
  "Restart service",
  "Configuration change",
  "Grow disk",
  "Renew certificate",
  "Patch OS",
  "Raise allowance",
  "Change package",
  "Other",
] as const;
const RISKS = ["low", "medium", "high"] as const;

interface Report {
  why: string[];
  impact: string[];
  during: string[];
  proof: string[];
}

// The report OpsX writes from evidence it already has — nothing here is typed by the requester.
export async function buildReport(
  kind: "connection" | "customer",
  assetId: string,
  issueId: string | null,
  windowMinutes: number | null,
): Promise<{ report: Report; assetName: string }> {
  const issues = await query<{
    id: string;
    title: string;
    condition: string;
    explanation: string;
    investigation: { conclusion?: string } | null;
    customer_name: string | null;
  }>(
    `SELECT i.id, i.title, i.condition::text AS condition, i.explanation, i.investigation, c.name AS customer_name
     FROM issues i LEFT JOIN customers c ON c.id = i.customer_id
     WHERE i.closed_at IS NULL AND (i.id = $2::uuid OR ${kind === "connection" ? "i.connection_id = $1" : "i.customer_id = $1"})
     ORDER BY (i.id = $2::uuid) DESC NULLS LAST, array_position(ARRAY['broken','degraded','unknown'], i.condition::text) LIMIT 4`,
    [assetId, issueId],
  );
  let assetName = "";
  const impact: string[] = [];
  const during: string[] = [];
  const proof: string[] = [];
  if (kind === "connection") {
    const k = await one<{
      name: string;
      customer_id: string | null;
      customer_name: string | null;
      health: string | null;
    }>(
      `SELECT k.name, k.customer_id, c.name AS customer_name, f.value->>'condition' AS health FROM connections k
       LEFT JOIN customers c ON c.id = k.customer_id LEFT JOIN discovered_facts f ON f.connection_id = k.id AND f.kind = 'health_report'
       WHERE k.id = $1`,
      [assetId],
    );
    if (!k) throw new NotFoundException();
    assetName = k.name;
    const sources = k.customer_id
      ? await one<{ n: number; bad: number }>(
          `SELECT count(*)::int AS n, count(*) FILTER (WHERE i.id IS NOT NULL)::int AS bad FROM baseline_items b
           LEFT JOIN issues i ON i.baseline_item_id = b.id AND i.closed_at IS NULL
           WHERE b.customer_id = $1 AND b.status = 'approved' AND b.kind LIKE 'telemetry_%'`,
          [k.customer_id],
        )
      : null;
    impact.push(
      k.customer_name
        ? `${k.customer_name}: ${sources?.n ?? 0} source checks depend on ${k.name}${sources?.bad ? ` (${sources.bad} already failing)` : ""}`
        : `${k.name} is shared — every customer reading through it may show Unknown while it is down`,
    );
    impact.push(`Health report now: ${k.health ?? "not read"}`);
    during.push(
      `Alerts for ${k.name} paused${windowMinutes ? ` for ${windowMinutes} min` : ""} (evidence still recorded)`,
    );
    if (k.customer_name)
      during.push(`${k.customer_name} sees "planned work" in its report`);
    proof.push(
      `${k.name} health report green and the Connection Doctor passes`,
    );
  } else {
    const c = await one<{ name: string }>(
      "SELECT name FROM customers WHERE id = $1",
      [assetId],
    );
    if (!c) throw new NotFoundException();
    assetName = c.name;
    const counts = await one<{ n: number; open: number }>(
      `SELECT (SELECT count(*) FROM baseline_items WHERE customer_id = $1 AND status = 'approved')::int AS n,
              (SELECT count(*) FROM issues WHERE customer_id = $1 AND closed_at IS NULL)::int AS open`,
      [assetId],
    );
    impact.push(
      `${c.name}: ${counts?.n ?? 0} approved expectations · ${counts?.open ?? 0} open issue(s)`,
    );
    during.push(
      `Alerts for ${c.name} paused${windowMinutes ? ` for ${windowMinutes} min` : ""} (evidence still recorded)`,
    );
    during.push(`${c.name} sees "planned work" in its report`);
  }
  const why = issues.length
    ? issues.flatMap((i) => [
        `${i.title} · ${i.condition} — ${i.explanation.split(/(?<=\.)\s/)[0]}`,
        ...(i.investigation?.conclusion
          ? [
              `Hypothesis (OpsX): ${i.investigation.conclusion.split(/(?<=\.)\s/)[0]}`,
            ]
          : []),
      ])
    : ["No open issue on this asset — the reason comes only from the plan."];
  if (issues.length)
    proof.push(
      `${issues[0].title} recovers with 3 Healthy checks in a row (fresh evidence)`,
    );
  proof.push('Only then does the request move to "Closed · verified"');
  return { report: { why, impact, during, proof }, assetName };
}

const TARGET_KINDS = [
  "customer",
  "splunk_environment",
  "host",
  "index",
  "aws_instance",
  "aws_resource",
  "server",
  "service",
] as const;
type TargetKind = (typeof TARGET_KINDS)[number];

interface TargetIn {
  kind: TargetKind;
  ref: string;
  name: string;
  customerId: string | null;
  customerName: string | null;
  state: string | null;
  detail: Record<string, unknown>;
}

// Resources OpsX knows, for one target kind (reuses the Workflow Studio target registry; services from the catalog).
async function knownTargets(kind: TargetKind): Promise<TargetIn[]> {
  // Any AWS resource OpsX discovered (Stage D): one row per resource, the account's only customer when there is one.
  if (kind === "aws_resource") {
    const rows = await query<{
      id: string;
      type: string;
      resource_id: string;
      name: string | null;
      state: string | null;
      region: string;
      account: string;
      customer_id: string | null;
      customer_name: string | null;
    }>(
      `SELECT r.id, r.type, r.resource_id, r.name, r.state, r.region, COALESCE(a.account_id, k.name) AS account,
         (SELECT min(ac.customer_id::text) FROM aws_account_owners ac WHERE ac.account_id = a.id) AS customer_id,
         (SELECT min(c.name) FROM aws_account_owners ac JOIN customers c ON c.id = ac.customer_id WHERE ac.account_id = a.id) AS customer_name
       FROM aws_resources r JOIN aws_accounts a ON a.id = r.account_id JOIN connections k ON k.id = a.connection_id
       WHERE r.gone_at IS NULL AND r.type NOT LIKE '%_finding' AND r.type NOT IN ('health_event', 'iam_credentials', 'aws_other')
       ORDER BY r.type, COALESCE(r.name, r.resource_id) LIMIT 1000`,
    );
    return rows.map((r) => ({
      kind,
      ref: r.id,
      name: `${r.name ?? r.resource_id} (${r.type.replace(/_/g, " ")})`,
      customerId: r.customer_id,
      customerName: r.customer_name,
      state: r.state,
      detail: {
        type: r.type,
        resourceId: r.resource_id,
        region: r.region,
        account: r.account,
      },
    }));
  }
  if (kind === "service") {
    const rows = await query<{
      id: string;
      name: string;
      category: string | null;
    }>(
      `SELECT DISTINCT ON (family_id) id, name, category FROM catalog_services WHERE status = 'active'
       ORDER BY family_id, version DESC`,
    );
    return rows.map((r) => ({
      kind,
      ref: r.id,
      name: r.name,
      customerId: null,
      customerName: null,
      state: null,
      detail: { category: r.category },
    }));
  }
  const rows = await listTargets(kind as TargetType);
  return rows.map((t) => ({
    kind,
    ref: t.key,
    name: t.name,
    customerId: t.customerId,
    customerName: t.customerName,
    state: (t.attrs.condition ?? t.attrs.state ?? t.attrs.status ?? null) as
      string | null,
    detail: Object.fromEntries(
      Object.entries({
        environment: t.attrs.environment,
        region: t.attrs.region,
        address: t.attrs.address,
        indexes: t.attrs.indexes,
      }).filter(([, v]) => v !== undefined && v !== null),
    ),
  }));
}

// Checks (approved expectations) that belong to the chosen targets: what alert muting can be limited to.
export async function checksFor(
  targets: Array<Pick<TargetIn, "kind" | "ref" | "customerId" | "name">>,
) {
  const out = new Map<
    string,
    {
      id: string;
      customer_id: string;
      customer: string;
      kind: string;
      subject: string;
      condition: string | null;
    }
  >();
  for (const t of targets) {
    let where = "";
    let args: unknown[] = [];
    if (t.kind === "customer") [where, args] = ["b.customer_id = $1", [t.ref]];
    else if (t.kind === "splunk_environment")
      [where, args] = [
        "b.customer_id = (SELECT customer_id FROM connections WHERE id::text = $1)",
        [t.ref],
      ];
    else if (t.kind === "host" || t.kind === "server") {
      const host =
        t.kind === "host"
          ? t.ref.split("|").slice(1).join("|")
          : ((
              await one<{ h: string | null }>(
                "SELECT COALESCE(splunk_host, name) AS h FROM servers WHERE id::text = $1",
                [t.ref],
              )
            )?.h ?? "");
      const cust = t.kind === "host" ? t.ref.split("|")[0] : t.customerId;
      if (!host || !cust) continue;
      [where, args] = [
        "b.customer_id::text = $1 AND (b.subject = $2 OR b.subject LIKE '%/' || $2 OR b.subject LIKE '%/' || $2 || '/%' OR b.subject LIKE $2 || '/%')",
        [cust, host],
      ];
    } else if (t.kind === "index") {
      const [cust, ...rest] = t.ref.split("|");
      const index = rest.join("|");
      [where, args] = [
        "b.customer_id::text = $1 AND (b.subject = $2 OR b.subject LIKE $2 || '/%')",
        [cust, index],
      ];
    } else continue;
    const rows = await query<{
      id: string;
      customer_id: string;
      customer: string;
      kind: string;
      subject: string;
      condition: string | null;
    }>(
      `SELECT b.id, b.customer_id, c.name AS customer, b.kind, b.subject,
         (SELECT r.condition::text FROM assurance_results r WHERE r.baseline_item_id = b.id ORDER BY r.evaluated_at DESC LIMIT 1) AS condition
       FROM baseline_items b JOIN customers c ON c.id = b.customer_id
       WHERE b.status = 'approved' AND ${where} ORDER BY b.kind, b.subject LIMIT 500`,
      args,
    );
    for (const r of rows) out.set(r.id, r);
  }
  return [...out.values()];
}

function targetsIn(body: Record<string, unknown>): TargetIn[] {
  const raw = body?.targets;
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > 50)
    throw new BadRequestException("targets: a list of at most 50 resources.");
  return raw.map((t, i) => {
    const o = (t ?? {}) as Record<string, unknown>;
    if (!TARGET_KINDS.includes(o.kind as TargetKind))
      throw new BadRequestException(`targets[${i}].kind isn't valid.`);
    const ref = String(o.ref ?? "");
    const name = String(o.name ?? "");
    if (!ref || ref.length > 300 || !name || name.length > 200)
      throw new BadRequestException(`targets[${i}] needs ref and name.`);
    const cid = o.customerId ? String(o.customerId) : null;
    return {
      kind: o.kind as TargetKind,
      ref,
      name,
      customerId: cid ? uuid(cid) : null,
      customerName: o.customerName
        ? String(o.customerName).slice(0, 120)
        : null,
      state: o.state ? String(o.state).slice(0, 40) : null,
      detail:
        o.detail && typeof o.detail === "object" && !Array.isArray(o.detail)
          ? (o.detail as Record<string, unknown>)
          : {},
    };
  });
}

function dateIn(body: Record<string, unknown>, key: string): Date | null {
  const v = text(body, key, { optional: true, max: 40 });
  if (!v) return null;
  const d = new Date(v);
  if (Number.isNaN(d.getTime()))
    throw new BadRequestException(`${key} must be a date and time.`);
  return d;
}

// The editable fields of a request (create, edit of a draft or a returned request).
async function fields(body: Record<string, unknown>) {
  const windowStart = dateIn(body, "windowStart");
  let windowEnd = dateIn(body, "windowEnd");
  const minutes = body?.windowMinutes
    ? int(body, "windowMinutes", 5, 4320)
    : null;
  if (windowStart && !windowEnd && minutes)
    windowEnd = new Date(windowStart.getTime() + minutes * 60_000);
  if (windowStart && windowEnd && windowEnd <= windowStart)
    throw new BadRequestException("The window must end after it starts.");
  if (
    windowStart &&
    windowEnd &&
    windowEnd.getTime() - windowStart.getTime() > 14 * 86_400_000
  )
    throw new BadRequestException("A maintenance window is at most 14 days.");
  const items = Array.isArray(body?.suppressItems)
    ? (body.suppressItems as unknown[])
        .slice(0, 500)
        .map((x) => uuid(String(x)))
    : [];
  const approverId = text(body, "approverId", { optional: true, max: 36 });
  const customerId = text(body, "customerId", { optional: true, max: 36 });
  return {
    title: text(body, "title", { optional: true, max: 200 }),
    reason: text(body, "reason", { optional: true, max: 4000 }),
    whatChanges: text(body, "whatChanges", { optional: true, max: 4000 }),
    impact: text(body, "impact", { optional: true, max: 4000 }),
    verificationPlan: text(body, "verificationPlan", {
      optional: true,
      max: 4000,
    }),
    steps: text(body, "steps", { optional: true, max: 4000 }),
    rollback: text(body, "rollback", { optional: true, max: 4000 }),
    environment: text(body, "environment", { optional: true, max: 60 }) ?? "",
    changeType: body?.changeType ? oneOf(body, "changeType", TYPES) : null,
    risk: body?.risk ? oneOf(body, "risk", RISKS) : null,
    windowStart,
    windowEnd,
    windowMinutes:
      windowStart && windowEnd
        ? Math.round((windowEnd.getTime() - windowStart.getTime()) / 60_000)
        : minutes,
    suppress: body?.suppressAlerts === true,
    items,
    approverId: approverId ? uuid(approverId) : null,
    customerId: customerId ? uuid(customerId) : null,
    issueId: body?.issueId ? uuid(reqText(body, "issueId", 36)) : null,
    verification: verificationIn(body),
    verifyHours:
      body?.verifyHours === undefined ? 24 : int(body, "verifyHours", 1, 168),
  };
}

// What OpsX checks after the work (C4). Only conditions OpsX can evaluate; each validated.
function verificationIn(body: Record<string, unknown>): unknown[] {
  const raw = body?.verification;
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw) || raw.length > 6)
    throw new BadRequestException(
      "verification: a list of at most 6 conditions.",
    );
  for (const c of raw) {
    const bad = conditionProblem(c);
    if (bad) throw new BadRequestException(bad);
  }
  return raw.map((c) => {
    const x = c as Record<string, unknown>;
    return x.type === "checks_healthy"
      ? {
          type: x.type,
          minutes: x.minutes,
          items: (x.items as string[]).slice(0, 500),
        }
      : x.type === "no_new_issues"
        ? {
            type: x.type,
            hours: x.hours,
            items: (x.items as string[]).slice(0, 500),
          }
        : x.type === "splunk_health"
          ? { type: x.type, connectionId: x.connectionId }
          : { type: x.type };
  });
}

// What a request needs before a manager can decide it.
function submitProblems(r: {
  title: string | null;
  reason: string | null;
  what_changes: string | null;
  change_type: string | null;
  risk: string | null;
  targets: number;
  suppress_alerts: boolean;
  suppress_items: string[];
}): string[] {
  const p: string[] = [];
  if (!r.title) p.push("a title");
  if (!r.reason || r.reason === "See OpsX report") p.push("why it is needed");
  if (!r.what_changes) p.push("what will change");
  if (!r.change_type) p.push("the type of change");
  if (!r.risk) p.push("the risk");
  if (!r.targets) p.push("at least one affected resource");
  if (r.suppress_alerts && !r.suppress_items.length)
    p.push("the checks whose alerts are muted (or turn muting off)");
  return p;
}

interface Row {
  id: string;
  number: number;
  status: Status;
  title: string;
  reason: string;
  requested_by: string | null;
  customer_id: string | null;
  window_start: string | null;
  window_end: string | null;
  suppress_alerts: boolean;
  suppress_items: string[];
  maintenance_id: string | null;
  version: number;
  what_changes: string | null;
  change_type: string | null;
  risk: string | null;
  full_form: boolean;
}

@Controller("changes")
export class ChangesController {
  // Old form's assets (kept), plus the target kinds and approvers the new form uses.
  @Get("assets")
  async assets() {
    const conns = await query(
      `SELECT k.id, k.name, 'connection' AS kind, c.name AS customer_name,
         COALESCE(f.value->>'condition', 'unknown') AS state, k.host AS detail
       FROM connections k LEFT JOIN customers c ON c.id = k.customer_id
       LEFT JOIN discovered_facts f ON f.connection_id = k.id AND f.kind = 'health_report'
       WHERE k.kind = 'splunk' ORDER BY k.name`,
    );
    const customers = await query(
      `SELECT c.id, c.name, 'customer' AS kind, NULL AS customer_name,
         CASE WHEN EXISTS (SELECT 1 FROM issues i WHERE i.customer_id = c.id AND i.closed_at IS NULL AND i.condition = 'broken') THEN 'broken'
              WHEN EXISTS (SELECT 1 FROM issues i WHERE i.customer_id = c.id AND i.closed_at IS NULL) THEN 'degraded' ELSE 'healthy' END AS state,
         c.status::text AS detail
       FROM customers c ORDER BY c.name`,
    );
    const approvers = await query(
      "SELECT id, name, email, role FROM users WHERE NOT disabled AND role IN ('soc_lead', 'admin') ORDER BY name",
    );
    return {
      assets: [...conns, ...customers],
      types: TYPES,
      risks: RISKS,
      approvers,
      targetKinds: [
        { kind: "customer", label: "Customer (all of it)" },
        { kind: "splunk_environment", label: "Splunk environment" },
        { kind: "server", label: "Server" },
        { kind: "host", label: "Host (sends logs)" },
        { kind: "index", label: "Index" },
        { kind: "aws_instance", label: "AWS EC2 instance" },
        { kind: "aws_resource", label: "AWS resource (any type)" },
        { kind: "service", label: "Catalog service" },
      ],
    };
  }

  // What a change can be about: customers, Splunk servers, hosts, indexes, services, AWS resources that OpsX knows.
  @Get("targets")
  async targets(@Query("kind") kind?: string) {
    if (!TARGET_KINDS.includes(kind as TargetKind))
      throw new BadRequestException("kind isn't valid.");
    return knownTargets(kind as TargetKind);
  }

  // Retention (C6): change records after the change ended, execution logs. Everyone sees it; admins change it.
  @Get("settings")
  async settings() {
    return one(
      "SELECT keep_change_days, keep_log_days, public_url, mail_connection_id, updated_at FROM change_settings WHERE id = 1",
    );
  }

  // Save change settings: retention, the address used in links, the sending mailbox.
  @Put("settings")
  @Roles("admin")
  async saveSettings(
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    const keepChangeDays = int(body, "keepChangeDays", 90, 3650);
    const keepLogDays = int(body, "keepLogDays", 30, 365);
    // C5: OpsX's address as managers reach it (links in emails), and the email sender.
    const publicUrl =
      body?.publicUrl === undefined
        ? undefined
        : text(body, "publicUrl", { optional: true, max: 200 });
    if (publicUrl && !/^https?:\/\/[^/\s]+(\/[^\s]*)?$/.test(publicUrl))
      throw new BadRequestException(
        "publicUrl looks like https://opsx.example.internal",
      );
    const mailId =
      body?.mailConnectionId === undefined
        ? undefined
        : body.mailConnectionId
          ? uuid(String(body.mailConnectionId))
          : null;
    await query(
      `UPDATE change_settings SET keep_change_days = $1, keep_log_days = $2, updated_by = $3, updated_at = NOW(),
         public_url = CASE WHEN $4::boolean THEN $5 ELSE public_url END,
         mail_connection_id = CASE WHEN $6::boolean THEN $7::uuid ELSE mail_connection_id END
       WHERE id = 1`,
      [
        keepChangeDays,
        keepLogDays,
        req.auth.user.id,
        publicUrl !== undefined,
        publicUrl ?? null,
        mailId !== undefined,
        mailId ?? null,
      ],
    );
    await audit(
      req.auth.user,
      "change.retention_set",
      { type: "change_settings" },
      { keepChangeDays, keepLogDays },
      clientIp(req),
    );
    return this.settings();
  }

  // The history as CSV with the same filters as the list (C6).
  @Get("export.csv")
  async exportCsv(
    @Query() q: Record<string, string>,
    @Req() req: AuthedRequest,
    @Res() res: Response,
  ) {
    const { requests } = await this.list(q);
    const cols = [
      "number",
      "title",
      "status",
      "type",
      "risk",
      "customer",
      "resources",
      "requested_by",
      "submitted_at",
      "decided_by",
      "decided_at",
      "window_start",
      "window_end",
      "implemented_at",
      "result",
    ];
    const cell = (v: unknown) => {
      const t =
        v === null || v === undefined
          ? ""
          : v instanceof Date
            ? v.toISOString()
            : String(v);
      // Spreadsheet formula injection: a leading = + - @ is made plain text.
      const safe = /^[=+\-@\t\r]/.test(t) ? `'${t}` : t;
      return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
    };
    const lines = [cols.join(",")].concat(
      (requests as unknown as Array<Record<string, unknown>>).map((r) =>
        [
          `CHG-${String(r.number).padStart(3, "0")}`,
          r.title,
          r.label,
          r.change_type,
          r.risk,
          r.customer_name,
          ((r.targets as Array<{ name: string }>) ?? [])
            .map((t) => t.name)
            .join("; "),
          r.requested_by_name,
          r.submitted_at,
          r.decided_by_name,
          r.decided_at,
          r.window_start,
          r.window_end,
          r.done_at,
          r.result,
        ]
          .map(cell)
          .join(","),
      ),
    );
    await audit(
      req.auth.user,
      "change.exported",
      { type: "change_request" },
      { rows: requests.length },
      clientIp(req),
    );
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="opsx-changes-${new Date().toISOString().slice(0, 10)}.csv"`,
    );
    res.end("\ufeff" + lines.join("\r\n"));
  }

  // The approved checks that belong to the chosen targets: what alert muting can be limited to.
  @Post("checks")
  @Roles("admin", "soc_lead", "engineer")
  async checks(@Body() body: Record<string, unknown>) {
    return checksFor(targetsIn(body));
  }

  // OpsX's own report for an asset (old form) or the first customer / Splunk target (new form).
  @Post("preview")
  @Roles("admin", "soc_lead", "engineer")
  async preview(@Body() body: Record<string, unknown>) {
    const issueId = text(body, "issueId", { optional: true, max: 36 });
    const minutes = body?.windowMinutes ? Number(body.windowMinutes) : null;
    let kind: "connection" | "customer" | null = body?.assetKind
      ? oneOf(body, "assetKind", ["connection", "customer"] as const)
      : null;
    let assetId = kind ? uuid(reqText(body, "assetId", 36)) : null;
    if (!kind) {
      const t = targetsIn(body);
      const k =
        t.find((x) => x.kind === "splunk_environment") ??
        t.find((x) => x.kind === "customer");
      const anyCustomer = t.find((x) => x.customerId)?.customerId ?? null;
      if (k)
        [kind, assetId] = [
          k.kind === "customer" ? "customer" : "connection",
          k.ref,
        ];
      else if (anyCustomer) [kind, assetId] = ["customer", anyCustomer];
    }
    if (!kind || !assetId) return null;
    return (
      await buildReport(
        kind,
        assetId,
        issueId ? uuid(issueId) : null,
        Number.isFinite(minutes) ? minutes : null,
      )
    ).report;
  }

  // Change requests by section (waiting, scheduled, decided), with counts.
  @Get()
  async list(@Query() q: Record<string, string>) {
    const st = q.status && /^[a-z_]{2,30}$/.test(q.status) ? q.status : null;
    const text = q.q?.trim().slice(0, 100) || null;
    const from =
      q.from && !Number.isNaN(Date.parse(q.from)) ? new Date(q.from) : null;
    const to = q.to && !Number.isNaN(Date.parse(q.to)) ? new Date(q.to) : null;
    const rows = await query<Row & Record<string, unknown>>(
      `SELECT r.*, r.status::text AS status, c.name AS customer_name, i.title AS issue_title, i.closed_at AS issue_closed_at,
         i.healthy_streak AS issue_streak, i.situation_id,
         ru.name AS requested_by_name, du.name AS decided_by_name, xu.name AS done_by_name, au.name AS approver_name,
         COALESCE((SELECT json_agg(json_build_object('kind', t.kind, 'name', t.name, 'customer', t.customer_name) ORDER BY t.picked_at)
                   FROM change_targets t WHERE t.change_id = r.id), '[]') AS targets
       FROM change_requests r LEFT JOIN customers c ON c.id = r.customer_id LEFT JOIN issues i ON i.id = r.issue_id
       LEFT JOIN users ru ON ru.id = r.requested_by LEFT JOIN users du ON du.id = r.decided_by
       LEFT JOIN users xu ON xu.id = r.done_by LEFT JOIN users au ON au.id = r.approver_id
       WHERE ($1::text IS NULL OR r.status::text = $1)
         AND ($2::text IS NULL OR r.title ILIKE '%' || $2 || '%' OR r.reason ILIKE '%' || $2 || '%' OR ('CHG-' || lpad(r.number::text, 3, '0')) ILIKE '%' || $2 || '%'
              OR EXISTS (SELECT 1 FROM change_targets t WHERE t.change_id = r.id AND t.name ILIKE '%' || $2 || '%')
              OR ru.name ILIKE '%' || $2 || '%' OR du.name ILIKE '%' || $2 || '%' OR c.name ILIKE '%' || $2 || '%'
              OR EXISTS (SELECT 1 FROM change_events e WHERE e.change_id = r.id AND e.note ILIKE '%' || $2 || '%'))
         AND ($3::timestamptz IS NULL OR COALESCE(r.submitted_at, r.requested_at) >= $3)
         AND ($4::timestamptz IS NULL OR COALESCE(r.submitted_at, r.requested_at) < $4)
       ORDER BY COALESCE(r.updated_at, r.requested_at) DESC LIMIT 2000`,
      [st, text, from, to],
    );
    const requests = rows.map((r) => ({
      ...r,
      label: LABEL[r.status] ?? r.status,
      section: sectionOf(r.status),
      stage: legacyStage(r.status, r.window_start, r.window_end),
      verified: r.status === "verified",
    }));
    return { requests };
  }

  // One change request with its targets, versions, events, checks and what you may do next.
  @Get(":id")
  async get(@Param("id") id: string, @Req() req: AuthedRequest) {
    const r = await one<Row & Record<string, unknown>>(
      `SELECT r.*, r.status::text AS status, c.name AS customer_name, i.title AS issue_title, i.closed_at AS issue_closed_at,
         i.opened_at AS issue_opened_at, i.condition::text AS issue_condition,
         ru.name AS requested_by_name, du.name AS decided_by_name, xu.name AS done_by_name, au.name AS approver_name,
         cu.name AS cancelled_by_name, lu.name AS closed_by_name,
         (SELECT row_to_json(m) FROM (SELECT id, starts_at, ends_at, baseline_item_ids FROM maintenance_windows WHERE id = r.maintenance_id) m) AS maintenance
       FROM change_requests r LEFT JOIN customers c ON c.id = r.customer_id LEFT JOIN issues i ON i.id = r.issue_id
       LEFT JOIN users ru ON ru.id = r.requested_by LEFT JOIN users du ON du.id = r.decided_by
       LEFT JOIN users xu ON xu.id = r.done_by LEFT JOIN users au ON au.id = r.approver_id
       LEFT JOIN users cu ON cu.id = r.cancelled_by LEFT JOIN users lu ON lu.id = r.closed_by
       WHERE r.id = $1`,
      [uuid(id)],
    );
    if (!r) throw new NotFoundException();
    const [targets, events, checks, operations] = await Promise.all([
      query(
        "SELECT kind, ref, name, customer_id, customer_name, state, detail, picked_at FROM change_targets WHERE change_id = $1 ORDER BY picked_at",
        [id],
      ),
      query(
        "SELECT id, at, actor_label, kind, from_status, to_status, note, detail FROM change_events WHERE change_id = $1 ORDER BY at, id",
        [id],
      ),
      r.suppress_items?.length
        ? query(
            "SELECT b.id, b.kind, b.subject, c.name AS customer FROM baseline_items b JOIN customers c ON c.id = b.customer_id WHERE b.id = ANY($1)",
            [r.suppress_items],
          )
        : Promise.resolve([]),
      // Operations (AWS or Splunk, ADR-0010/0011) that name this change request as their authority.
      query(
        `SELECT o.id, o.number, o.action, o.target_kind, o.resource_name, o.status, o.requested_at, o.finished_at, o.error, u.name AS requester
         FROM operations o JOIN users u ON u.id = o.requested_by WHERE o.change_ref = $1 ORDER BY o.requested_at DESC LIMIT 20`,
        [id],
      ),
    ]);
    const me = { id: req.auth.user.id, role: req.auth.user.role };
    const allowed = (
      [
        "edit",
        "submit",
        "approve",
        "reject",
        "return",
        "resubmit",
        "schedule",
        "implement",
        "reimplement",
        "cancel",
        "close",
      ] as Action[]
    ).filter(
      (a) =>
        nextStatus(a, r.status, !!r.window_start) &&
        !whoProblem(a, me, r.requested_by),
    );
    return {
      ...r,
      label: LABEL[r.status] ?? r.status,
      section: sectionOf(r.status),
      stage: legacyStage(r.status, r.window_start, r.window_end),
      targets,
      events,
      suppressChecks: checks,
      operations,
      allowed,
    };
  }

  // Execution log of one change: each verification evaluation that changed something (and C5 deliveries).
  @Get(":id/logs")
  async logs(@Param("id") id: string) {
    return query(
      "SELECT at, kind, detail FROM change_logs WHERE change_id = $1 ORDER BY at DESC LIMIT 200",
      [uuid(id)],
    );
  }

  // Create: a draft (saved as is) or submitted at once (checked first). The old form's body still works.
  @Post()
  @Roles("admin", "soc_lead", "engineer")
  async request(
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    const f = await fields(body);
    const legacyKind = body?.assetKind
      ? oneOf(body, "assetKind", ["connection", "customer"] as const)
      : null;
    const legacyId = legacyKind ? uuid(reqText(body, "assetId", 36)) : null;
    const built =
      legacyKind && legacyId
        ? await buildReport(legacyKind, legacyId, f.issueId, f.windowMinutes)
        : null;
    const targets = targetsIn(body);
    if (built && legacyKind && legacyId)
      targets.push({
        kind: legacyKind === "customer" ? "customer" : "splunk_environment",
        ref: legacyId,
        name: built.assetName,
        customerId: legacyKind === "customer" ? legacyId : null,
        customerName: null,
        state: null,
        detail: {},
      });
    const draft = body?.draft === true;
    const title =
      f.title ??
      (f.changeType && built ? `${f.changeType} · ${built.assetName}` : null);
    if (!draft && !title) throw new BadRequestException("title is required.");
    // Old callers (reason only) keep working; the new form submits a complete request.
    const fullForm = body?.targets !== undefined;
    if (!draft && fullForm) {
      const missing = submitProblems({
        title,
        reason: f.reason,
        what_changes: f.whatChanges,
        change_type: f.changeType,
        risk: f.risk,
        targets: targets.length,
        suppress_alerts: f.suppress,
        suppress_items: f.items,
      });
      if (missing.length)
        throw new BadRequestException(
          `Before it can be submitted, add ${missing.join(", ")}.`,
        );
    } else if (!draft && !f.reason && !built)
      throw new BadRequestException("reason is required.");
    const customerId =
      f.customerId ??
      targets.find((t) => t.kind === "customer")?.ref ??
      targets.find((t) => t.customerId)?.customerId ??
      (legacyKind === "connection"
        ? ((
            await one<{ customer_id: string | null }>(
              "SELECT customer_id FROM connections WHERE id = $1",
              [legacyId],
            )
          )?.customer_id ?? null)
        : null);
    const status: Status = draft ? "draft" : "requested";
    const row = await tx(async (db) => {
      const r = (
        await db.query<{ id: string; number: number }>(
          `INSERT INTO change_requests (title, reason, customer_id, issue_id, requested_by, asset_kind, asset_id, asset_name, change_type, risk,
             window_start, window_end, window_minutes, approver_id, steps, rollback, report, status, environment, what_changes, impact,
             verification_plan, suppress_alerts, suppress_items, submitted_at, full_form, verification, verify_hours)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18::change_status, $19, $20, $21, $22, $23, $24,
             CASE WHEN $18::text = 'requested' THEN NOW() END, $25, $26, $27) RETURNING id, number`,
          [
            title ?? "Untitled change",
            f.reason ?? (built ? "See OpsX report" : ""),
            customerId,
            f.issueId,
            req.auth.user.id,
            legacyKind,
            legacyId,
            built?.assetName ?? null,
            f.changeType,
            f.risk,
            f.windowStart,
            f.windowEnd,
            f.windowMinutes,
            f.approverId,
            f.steps,
            f.rollback,
            built ? JSON.stringify(built.report) : null,
            status,
            f.environment,
            f.whatChanges,
            f.impact,
            f.verificationPlan,
            f.suppress,
            f.items,
            fullForm,
            JSON.stringify(f.verification),
            f.verifyHours,
          ],
        )
      ).rows[0]!;
      for (const t of targets)
        await db.query(
          `INSERT INTO change_targets (change_id, kind, ref, name, customer_id, customer_name, state, detail) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           ON CONFLICT DO NOTHING`,
          [
            r.id,
            t.kind,
            t.ref,
            t.name,
            t.customerId,
            t.customerName,
            t.state,
            JSON.stringify(t.detail),
          ],
        );
      await db.query(
        "INSERT INTO change_events (change_id, actor_id, actor_label, kind, to_status, note) VALUES ($1, $2, $3, 'status', $4, $5)",
        [
          r.id,
          req.auth.user.id,
          req.auth.user.name,
          status,
          draft ? "Saved as draft." : "Submitted for approval.",
        ],
      );
      return r;
    });
    await audit(
      req.auth.user,
      draft ? "change.drafted" : "change.requested",
      { type: "change_request", id: row.id },
      { title, number: row.number, targets: targets.length },
      clientIp(req),
    );
    return row;
  }

  // Edit a draft or a request returned for changes (only its author). Each edit is a new version.
  @Put(":id")
  @Roles("admin", "soc_lead", "engineer")
  async edit(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    const f = await fields(body);
    const targets = body?.targets !== undefined ? targetsIn(body) : null;
    await tx(async (db) => {
      const r = (
        await db.query<Row>(
          "SELECT *, status::text AS status FROM change_requests WHERE id = $1 FOR UPDATE",
          [uuid(id)],
        )
      ).rows[0];
      if (!r) throw new NotFoundException();
      if (!nextStatus("edit", r.status))
        throw new ConflictException(
          `A ${LABEL[r.status]?.toLowerCase()} request can't be edited.`,
        );
      const who = whoProblem(
        "edit",
        { id: req.auth.user.id, role: req.auth.user.role },
        r.requested_by,
      );
      if (who) throw new ForbiddenException(who);
      await db.query(
        `UPDATE change_requests SET title = COALESCE($2, title), reason = COALESCE($3, reason), what_changes = $4, impact = $5,
           verification_plan = $6, steps = $7, rollback = $8, environment = $9, change_type = $10, risk = $11, window_start = $12,
           window_end = $13, window_minutes = $14, suppress_alerts = $15, suppress_items = $16, approver_id = $17,
           customer_id = COALESCE($18, customer_id), issue_id = COALESCE($19, issue_id), version = version + 1, updated_at = NOW(),
           full_form = full_form OR $20, verification = $21, verify_hours = $22
         WHERE id = $1`,
        [
          id,
          f.title,
          f.reason,
          f.whatChanges,
          f.impact,
          f.verificationPlan,
          f.steps,
          f.rollback,
          f.environment,
          f.changeType,
          f.risk,
          f.windowStart,
          f.windowEnd,
          f.windowMinutes,
          f.suppress,
          f.items,
          f.approverId,
          f.customerId,
          f.issueId,
          targets !== null,
          JSON.stringify(f.verification),
          f.verifyHours,
        ],
      );
      if (targets) {
        await db.query("DELETE FROM change_targets WHERE change_id = $1", [id]);
        for (const t of targets)
          await db.query(
            `INSERT INTO change_targets (change_id, kind, ref, name, customer_id, customer_name, state, detail) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
             ON CONFLICT DO NOTHING`,
            [
              id,
              t.kind,
              t.ref,
              t.name,
              t.customerId,
              t.customerName,
              t.state,
              JSON.stringify(t.detail),
            ],
          );
      }
      await db.query(
        "INSERT INTO change_events (change_id, actor_id, actor_label, kind, note) VALUES ($1, $2, $3, 'edit', $4)",
        [
          id,
          req.auth.user.id,
          req.auth.user.name,
          `Edited (version ${r.version + 1}).`,
        ],
      );
    });
    await audit(
      req.auth.user,
      "change.edited",
      { type: "change_request", id },
      {},
      clientIp(req),
    );
    return { ok: true };
  }

  // Add a comment to a change request's timeline.
  @Post(":id/comment")
  @Roles("admin", "soc_lead", "engineer")
  async comment(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    const note = reqText(body, "note", 4000);
    if (!(await one("SELECT 1 FROM change_requests WHERE id = $1", [uuid(id)])))
      throw new NotFoundException();
    await query(
      "INSERT INTO change_events (change_id, actor_id, actor_label, kind, note) VALUES ($1, $2, $3, 'comment', $4)",
      [id, req.auth.user.id, req.auth.user.name, note],
    );
    await audit(
      req.auth.user,
      "change.commented",
      { type: "change_request", id },
      {},
      clientIp(req),
    );
    return { ok: true };
  }

  // Every lifecycle action. Old endpoint names stay as aliases (request-changes → return, done → implement).
  @Post(":id/:action")
  @Roles("admin", "soc_lead", "engineer")
  async act(
    @Param("id") id: string,
    @Param("action") raw: string,
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    const alias: Record<string, Action> = {
      "request-changes": "return",
      done: "implement",
      submit: "submit",
      approve: "approve",
      reject: "reject",
      return: "return",
      resubmit: "resubmit",
      schedule: "schedule",
      implement: "implement",
      reimplement: "reimplement",
      cancel: "cancel",
      close: "close",
    };
    const action = alias[raw];
    if (!action) throw new NotFoundException();
    return transition(
      uuid(id),
      action,
      body ?? {},
      {
        id: req.auth.user.id,
        name: req.auth.user.name,
        role: req.auth.user.role,
      },
      clientIp(req),
      req.auth.user,
    );
  }
}

// One transition, in one transaction with the row locked: status, version, who, notes, side effects, event, audit.
// Every channel (screen, email) ends here, so two decisions can never both win.
export async function transition(
  id: string,
  action: Action,
  body: Record<string, unknown>,
  actor: { id: string; name: string; role: string },
  ip: string | undefined,
  auditUser: Parameters<typeof audit>[0],
  channel = "opsx",
) {
  const note = text(body, "note", { optional: true, max: 4000 });
  const out = await tx(async (db) => {
    const r = (
      await db.query<Row>(
        "SELECT *, status::text AS status FROM change_requests WHERE id = $1 FOR UPDATE",
        [id],
      )
    ).rows[0];
    if (!r) throw new NotFoundException();
    if (body?.version !== undefined && Number(body.version) !== r.version)
      throw new ConflictException(
        "This request changed since you opened it; look at the new version first.",
      );
    let windowStart = r.window_start ? new Date(r.window_start) : null;
    let windowEnd = r.window_end ? new Date(r.window_end) : null;
    if (action === "schedule") {
      windowStart = dateIn(body, "windowStart");
      windowEnd = dateIn(body, "windowEnd");
      if (!windowStart || !windowEnd)
        throw new BadRequestException("Give the window's start and end.");
      if (windowEnd <= windowStart)
        throw new BadRequestException("The window must end after it starts.");
    }
    const to = nextStatus(action, r.status, !!windowStart);
    if (!to) {
      const decided =
        ["approve", "reject", "return"].includes(action) &&
        r.status !== "requested";
      throw new ConflictException(
        decided
          ? `Already decided: this request is ${LABEL[r.status]?.toLowerCase()}.`
          : `Not possible: the request is ${LABEL[r.status]?.toLowerCase()}.`,
      );
    }
    const who = whoProblem(action, actor, r.requested_by);
    if (who) throw new ForbiddenException(who);
    if (noteRequired(action, r.status) && !note)
      throw new BadRequestException(NOTE_REQUIRED[action] ?? "Add a note.");
    if (action === "submit" || action === "resubmit") {
      const n = Number(
        (
          await db.query<{ n: number }>(
            "SELECT count(*)::int AS n FROM change_targets WHERE change_id = $1",
            [id],
          )
        ).rows[0]!.n,
      );
      const missing = r.full_form
        ? submitProblems({ ...r, targets: n })
        : !r.title || !r.reason
          ? ["a title and why it is needed"]
          : [];
      if (missing.length)
        throw new BadRequestException(
          `Before it can be submitted, add ${missing.join(", ")}.`,
        );
    }
    if (
      (action === "implement" || action === "reimplement") &&
      windowStart &&
      Date.now() < windowStart.getTime() - 5 * 60_000
    )
      throw new ConflictException(
        `The approved window starts ${windowStart.toISOString()}; reschedule it first.`,
      );
    const set: string[] = ["status = $2", "updated_at = NOW()"];
    const args: unknown[] = [id, to];
    const add = (col: string, v: unknown) => {
      args.push(v);
      set.push(`${col} = $${args.length}`);
    };
    if (action === "submit" || action === "resubmit") {
      add("submitted_at", new Date());
      add("decided_by", null);
      add("decided_at", null);
    }
    if (action === "approve" || action === "reject" || action === "return") {
      add("decided_by", actor.id);
      add("decided_at", new Date());
      add("decision_note", note);
    }
    if (action === "schedule") {
      add("window_start", windowStart);
      add("window_end", windowEnd);
      add(
        "window_minutes",
        Math.round((windowEnd!.getTime() - windowStart!.getTime()) / 60_000),
      );
    }
    if (action === "implement" || action === "reimplement") {
      add("done_by", actor.id);
      add("done_at", dateIn(body, "finishedAt") ?? new Date());
      add("implemented_start", dateIn(body, "startedAt"));
      add("done_note", note);
      add(
        "result",
        body?.result
          ? oneOf(body, "result", ["success", "partial", "failed"] as const)
          : "success",
      );
      add("deviation", text(body, "deviation", { optional: true, max: 4000 }));
      add("verification_result", null);
      add("verified_at", null);
    }
    if (action === "cancel") {
      add("cancelled_by", actor.id);
      add("cancelled_at", new Date());
      add("cancel_note", note);
    }
    if (action === "close") {
      add("closed_by", actor.id);
      add("closed_at", new Date());
      add("close_note", note);
    }
    // Alert muting: only when the requester chose it, only for the chosen checks, only inside the approved window.
    let maintenanceId = r.maintenance_id;
    if (
      (to === "scheduled" || to === "approved") &&
      r.suppress_alerts &&
      r.suppress_items.length &&
      windowStart &&
      windowEnd
    ) {
      const cust =
        r.customer_id ??
        (
          await db.query<{ c: string }>(
            "SELECT customer_id AS c FROM baseline_items WHERE id = $1",
            [r.suppress_items[0]],
          )
        ).rows[0]?.c ??
        null;
      if (cust) {
        if (maintenanceId)
          await db.query(
            "UPDATE maintenance_windows SET starts_at = $2, ends_at = $3, baseline_item_ids = $4 WHERE id = $1",
            [maintenanceId, windowStart, windowEnd, r.suppress_items],
          );
        else
          maintenanceId = (
            await db.query<{ id: string }>(
              `INSERT INTO maintenance_windows (customer_id, reason, starts_at, ends_at, created_by, baseline_item_ids, change_id)
               VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
              [
                cust,
                `CHG-${String(r.number).padStart(3, "0")} ${r.title}`,
                windowStart,
                windowEnd,
                actor.id,
                r.suppress_items,
                id,
              ],
            )
          ).rows[0]!.id;
        add("maintenance_id", maintenanceId);
      }
    }
    if (to === "cancelled" && maintenanceId) {
      await db.query(
        "DELETE FROM maintenance_windows WHERE id = $1 AND starts_at > NOW()",
        [maintenanceId],
      );
      await db.query(
        "UPDATE maintenance_windows SET ends_at = NOW() WHERE id = $1 AND ends_at > NOW()",
        [maintenanceId],
      );
    }
    await db.query(
      `UPDATE change_requests SET ${set.join(", ")} WHERE id = $1`,
      args,
    );
    await db.query(
      `INSERT INTO change_events (change_id, actor_id, actor_label, kind, from_status, to_status, note, detail)
       VALUES ($1, $2, $3, 'status', $4, $5, $6, $7)`,
      [
        id,
        actor.id,
        actor.name,
        r.status,
        to,
        note,
        JSON.stringify({
          action,
          channel,
          ...(maintenanceId && maintenanceId !== r.maintenance_id
            ? { maintenance: maintenanceId }
            : {}),
        }),
      ],
    );
    return { from: r.status, to, number: r.number };
  });
  await audit(
    auditUser,
    `change.${action}`,
    { type: "change_request", id },
    { from: out.from, to: out.to, note, channel },
    ip,
  );
  return { ok: true, status: out.to, label: LABEL[out.to] };
}
