import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from "@nestjs/common";
import { audit, clientIp } from "../audit";
import { one, query, tx } from "../db";
import { AuthedRequest, Roles } from "../auth/guard";
import { seal } from "../security/secretbox";
import { oneOf, req as reqText, text, uuid } from "../validate";

// Collectors whose reads make up the architecture diagram: its freshness is the oldest of their last reads.
const DIAGRAM_COLLECTORS = [
  "vpc.vpcs",
  "vpc.subnets",
  "vpc.route_tables",
  "vpc.internet_gateways",
  "vpc.nat_gateways",
  "ec2.security_groups",
  "ec2.instances",
  "ec2.volumes",
  "elb.load_balancers",
];
import { COLLECTORS, collector } from "./collectors";
import { CATEGORY_LABEL } from "./collectors/types";
import { runAwsDoctor } from "./doctor";
import { denialCause } from "./denial";
import { GLOBAL } from "./discovery";
import { accounts, authOf, scopeRegions } from "./inventory";
import { policyDocument, policyLines } from "./policy";
import { indicators } from "./exposure";
import { loadOpsx, unreadFrom } from "./intel.controller";
import {
  networkAccess,
  SECURITY_TYPES,
  securityChanges,
} from "./security-changes";
import {
  buildTopology,
  markRecent,
  type Link as TLink,
  type Row as TRow,
} from "./topology";

// AWS Operations, Stage 4a. Read-only towards AWS: the only writes here are OpsX's own records (account
// registration, doctor results, stored evidence). The role ARN and external ID are encrypted and never returned.

const REGION = /^[a-z]{2}(-gov)?-[a-z]+-\d$/;
const ROLE_ARN = /^arn:aws[\w-]*:iam::\d{12}:role\/[\w+=,.@/-]{1,64}$/;

// CloudTrail change detection (A3) isn't an inventory collector, but it reads per Region, needs a permission and can
// be switched off, so it is listed with them.
const TRAIL = {
  id: "cloudtrail.events",
  title: "CloudTrail write events (change detection)",
  service: "cloudtrail",
  category: "monitoring" as const,
  types: [] as string[],
  scope: "regional" as const,
  actions: ["cloudtrail:LookupEvents"],
  intervalMin: 5,
};

@Controller("aws")
export class AwsController {
  // The AWS accounts with identity, Regions, collector state, ownership and what couldn't be read.
  @Get("accounts")
  list() {
    return query(
      `SELECT a.id, k.name, a.auth_mode, a.regions, a.expected_account_id, a.account_id, a.identity, a.doctor, a.doctor_at,
         a.last_read, a.created_at, k.status, a.region_mode, a.excluded_regions, a.enabled_regions, a.enabled_regions_at,
         a.collectors_off, a.ownership,
         (SELECT count(*)::int FROM aws_resources r WHERE r.account_id = a.id AND r.gone_at IS NULL) AS resources,
         (SELECT json_object_agg(state, n) FROM (SELECT state, count(*)::int AS n FROM aws_coverage c WHERE c.account_id = a.id GROUP BY state) x) AS coverage,
         (SELECT max(last_success) FROM aws_coverage c WHERE c.account_id = a.id) AS last_success,
         COALESCE((SELECT json_agg(json_build_object('id', c.id, 'name', c.name) ORDER BY c.name)
                   FROM aws_account_customers ac JOIN customers c ON c.id = ac.customer_id WHERE ac.account_id = a.id), '[]') AS customers,
         (SELECT count(*)::int FROM aws_resources r WHERE r.account_id = a.id AND r.type = 'ec2_instance' AND r.gone_at IS NULL) AS instances,
         (SELECT count(*)::int FROM aws_resources r WHERE r.account_id = a.id AND r.type = 'ebs_volume' AND r.gone_at IS NULL) AS volumes
       FROM aws_accounts a JOIN connections k ON k.id = a.connection_id ORDER BY lower(k.name)`,
    );
  }

  // Register an AWS account read-only. Nothing is read until its doctor has passed.
  @Post("accounts")
  @Roles("admin")
  async create(
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    const name = reqText(body, "name", 120);
    const mode = oneOf(body, "authMode", [
      "default_chain",
      "assume_role",
    ] as const);
    const regions = Array.isArray(body?.regions)
      ? [...new Set(body.regions.map(String))]
      : [];
    if (
      !regions.length ||
      regions.length > 10 ||
      !regions.every((r) => REGION.test(r))
    )
      throw new BadRequestException(
        "Give 1 to 10 Regions, such as eu-north-1. The first one is the home Region.",
      );
    const regionMode = body?.regionMode === "list" ? "list" : "all";
    const expected = text(body, "expectedAccountId", {
      optional: true,
      max: 12,
    });
    if (expected && !/^\d{12}$/.test(expected))
      throw new BadRequestException("The account ID has 12 digits.");
    let secret: string | null = null;
    if (mode === "assume_role") {
      const roleArn = reqText(body, "roleArn", 2048);
      if (!ROLE_ARN.test(roleArn))
        throw new BadRequestException(
          "Role ARN looks like arn:aws:iam::123456789012:role/OpsXReadOnly.",
        );
      const externalId = text(body, "externalId", {
        optional: true,
        max: 1224,
      });
      secret = JSON.stringify({ roleArn, externalId: externalId || null });
    }
    const customers = Array.isArray(body?.customerIds)
      ? body.customerIds.map((c) => uuid(String(c)))
      : [];
    try {
      const row = await tx(async (c) => {
        const secretId = secret
          ? (
              await c.query<{ id: string }>(
                "INSERT INTO secrets (purpose, ciphertext) VALUES ($1, $2) RETURNING id",
                ["aws_role", seal(secret)],
              )
            ).rows[0].id
          : null;
        const k = (
          await c.query<{ id: string }>(
            `INSERT INTO connections (name, kind, host, port, use_tls, secret_id) VALUES ($1, 'aws', $2, 443, true, $3) RETURNING id`,
            [name, `sts.${regions[0]}.amazonaws.com`, secretId],
          )
        ).rows[0];
        const a = (
          await c.query<{ id: string }>(
            `INSERT INTO aws_accounts (connection_id, expected_account_id, auth_mode, regions, region_mode) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
            [k.id, expected || null, mode, regions, regionMode],
          )
        ).rows[0];
        for (const cust of customers)
          await c.query(
            "INSERT INTO aws_account_customers (account_id, customer_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
            [a.id, cust],
          );
        return a;
      });
      await audit(
        req.auth.user,
        "aws_account.created",
        { type: "aws_account", id: row.id },
        { mode, regions, regionMode, expected, customers: customers.length },
        clientIp(req),
      );
      return row;
    } catch (error) {
      if ((error as { code?: string }).code === "23505")
        throw new BadRequestException(
          "A connection with this name already exists.",
        );
      throw error;
    }
  }

  // Remove an AWS account from OpsX with what OpsX stored about it. Nothing changes in AWS.
  @Delete("accounts/:id")
  @Roles("admin")
  async remove(@Param("id") id: string, @Req() req: AuthedRequest) {
    const a = await one<{ connection_id: string }>(
      "SELECT connection_id FROM aws_accounts WHERE id = $1",
      [uuid(id)],
    );
    if (!a) throw new NotFoundException();
    // Removing the connection removes the account, its stored resources and metrics (cascade). Nothing in AWS changes.
    await query("DELETE FROM connections WHERE id = $1", [a.connection_id]);
    await audit(
      req.auth.user,
      "aws_account.removed",
      { type: "aws_account", id },
      {},
      clientIp(req),
    );
    return { ok: true };
  }

  // Test the account: credentials, identity, the expected account id and every collector's permission.
  @Post("accounts/:id/doctor")
  @Roles("admin", "soc_lead", "engineer")
  async doctor(@Param("id") id: string, @Req() req: AuthedRequest) {
    const [a] = await accounts(uuid(id));
    if (!a) throw new NotFoundException();
    const expected = await one<{ expected_account_id: string | null }>(
      "SELECT expected_account_id FROM aws_accounts WHERE id = $1",
      [a.id],
    );
    const r = await runAwsDoctor({
      auth: await authOf(a),
      regions: a.regions,
      expectedAccountId: expected?.expected_account_id ?? null,
      collectors: COLLECTORS.filter((c) => !a.collectors_off.includes(c.id)),
    });
    await query(
      `UPDATE aws_accounts SET doctor = $2, doctor_at = NOW(), account_id = COALESCE($3, account_id), identity = COALESCE($4, identity), updated_at = NOW() WHERE id = $1`,
      [a.id, JSON.stringify(r.steps), r.accountId, r.identity],
    );
    await query(
      "UPDATE connections SET status = $2, last_test_at = NOW(), last_test_result = $3, updated_at = NOW() WHERE id = $1",
      [
        a.connection_id,
        r.status === "ok"
          ? "ok"
          : r.status === "partial"
            ? "partial"
            : "failed",
        JSON.stringify(r.steps),
      ],
    );
    await audit(
      req.auth.user,
      "aws_account.tested",
      { type: "aws_account", id: a.id },
      { status: r.status },
      clientIp(req),
    );
    return r;
  }

  // Read now: asks the aws-collector to run every collector (or one) on its next cycle. Same read-only calls;
  // refused until the doctor has passed once.
  @Post("accounts/:id/refresh")
  @Roles("admin", "soc_lead", "engineer")
  async refresh(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
  ) {
    const [a] = await accounts(uuid(id));
    if (!a) throw new NotFoundException();
    if (!["ok", "partial"].includes(a.status ?? ""))
      throw new BadRequestException("Run the Connection Doctor first.");
    const col =
      typeof body?.collector === "string" && collector(body.collector)
        ? body.collector
        : null;
    await query(
      "INSERT INTO aws_refresh_requests (account_id, region, collector, reason) VALUES ($1, NULL, $2, 'manual')",
      [a.id, col],
    );
    if (!col)
      await query(
        "INSERT INTO aws_refresh_requests (account_id, region, collector, reason) VALUES ($1, NULL, 'monitoring', 'manual')",
        [a.id],
      );
    return { queued: true };
  }

  // Region scope and collectors switched off. Admin only; never enables anything in AWS.
  // what this account is to OpsX's customers. `customers` are the customers it serves; `ownership` says whether
  // the account itself is one customer's (dedicated: exactly one customer), shared, or the provider's own (internal).
  // Only a dedicated account attributes its resources by account (view aws_account_owners); the others use evidence.
  @Patch("accounts/:id/ownership")
  @Roles("admin")
  async ownership(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    const accountId = uuid(id);
    const before = await one<{ ownership: string }>("SELECT ownership FROM aws_accounts WHERE id = $1", [accountId]);
    if (!before) throw new NotFoundException();
    const ownership = oneOf(body, "ownership", ["dedicated", "shared", "internal"]);
    if (!Array.isArray(body?.customers)) throw new BadRequestException("customers: give the list of customers this account serves (it may be empty).");
    const customers = [...new Set((body.customers as unknown[]).map((c) => uuid(String(c))))];
    if (customers.length > 500) throw new BadRequestException("At most 500 customers.");
    if (ownership === "dedicated" && customers.length !== 1)
      throw new BadRequestException("A dedicated account belongs to exactly one customer. Choose one, or call it shared.");
    if (ownership === "internal" && customers.length)
      throw new BadRequestException("An internal account is the provider's own: it serves no customer directly.");
    const known = await query<{ id: string }>("SELECT id FROM customers WHERE id = ANY($1::uuid[])", [customers]);
    if (known.length !== customers.length) throw new BadRequestException("One of the customers doesn't exist.");
    await tx(async (c) => {
      await c.query("UPDATE aws_accounts SET ownership = $2 WHERE id = $1", [accountId, ownership]);
      await c.query("DELETE FROM aws_account_customers WHERE account_id = $1 AND NOT (customer_id = ANY($2::uuid[]))", [accountId, customers]);
      for (const cust of customers)
        await c.query("INSERT INTO aws_account_customers (account_id, customer_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [accountId, cust]);
    });
    await audit(
      req.auth.user,
      "aws_account.ownership_changed",
      { type: "aws_account", id: accountId },
      { from: before.ownership, to: ownership, customers: customers.length },
      clientIp(req),
    );
    return { ownership, customers };
  }

  // Choose the Regions and collectors OpsX reads for an account.
  @Patch("accounts/:id/scope")
  @Roles("admin")
  async scope(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    const [a] = await accounts(uuid(id));
    if (!a) throw new NotFoundException();
    const mode =
      body?.regionMode === "list"
        ? "list"
        : body?.regionMode === "all"
          ? "all"
          : a.region_mode;
    const list = (v: unknown) =>
      Array.isArray(v) ? [...new Set(v.map(String))] : null;
    const regions = list(body?.regions) ?? a.regions;
    const excluded = list(body?.excludedRegions) ?? a.excluded_regions;
    const off = list(body?.collectorsOff) ?? a.collectors_off;
    if (
      !regions.length ||
      regions.length > 40 ||
      !regions.every((r) => REGION.test(r))
    )
      throw new BadRequestException(
        "Give 1 to 40 Regions; the first is the home Region.",
      );
    if (excluded.length > 40 || !excluded.every((r) => REGION.test(r)))
      throw new BadRequestException("Excluded Regions look like eu-north-1.");
    if (!off.every((c) => c === TRAIL.id || collector(c)))
      throw new BadRequestException("Unknown collector.");
    await query(
      "UPDATE aws_accounts SET region_mode = $2, regions = $3, excluded_regions = $4, collectors_off = $5, updated_at = NOW() WHERE id = $1",
      [a.id, mode, regions, excluded, off],
    );
    await audit(
      req.auth.user,
      "aws_account.scope_changed",
      { type: "aws_account", id: a.id },
      { mode, regions, excluded, off },
      clientIp(req),
    );
    return { ok: true };
  }

  // The collector catalog: what OpsX can read, per category, and the IAM actions each needs.
  @Get("collectors")
  collectors() {
    return [...COLLECTORS, TRAIL].map((c) => ({
      id: c.id,
      title: c.title,
      service: c.service,
      category: c.category,
      categoryLabel: CATEGORY_LABEL[c.category],
      types: c.types,
      scope: c.scope,
      actions: c.actions,
      intervalMin: c.intervalMin,
    }));
  }

  // What OpsX can see in one account: every Region in scope × collector, including ones never tried.
  @Get("accounts/:id/coverage")
  async coverage(@Param("id") id: string) {
    const [a] = await accounts(uuid(id));
    if (!a) throw new NotFoundException();
    const rows = await query<{ state: string; error: string | null }>(
      `SELECT region, collector, state, count, last_attempt, last_success, duration_ms, error, missing_action, note
       FROM aws_coverage WHERE account_id = $1`,
      [a.id],
    );
    const collectorState = await one<{
      heartbeat_at: string;
      last_cycle: unknown;
    }>(
      "SELECT heartbeat_at, last_cycle FROM aws_collector_state WHERE id = 'aws-collector'",
    );
    return {
      regions: scopeRegions(a),
      regionMode: a.region_mode,
      enabledRegions: a.enabled_regions,
      excludedRegions: a.excluded_regions,
      collectorsOff: a.collectors_off,
      identity:
        (
          await one<{ identity: string | null }>(
            "SELECT identity FROM aws_accounts WHERE id = $1",
            [a.id],
          )
        )?.identity ?? null,
      // Each refusal with its cause, read from AWS's own wording (an SCP is never "add this IAM permission").
      rows: rows.map((r) => ({
        ...r,
        denial: r.state === "denied" || r.state === "not_enabled" || r.state === "failed" ? denialCause(r.error, r.state) : null,
      })),
      collector: collectorState,
      global: GLOBAL,
    };
  }

  // The read-only IAM policy for exactly the collectors switched on and the Regions in scope.
  @Get("accounts/:id/policy")
  async policy(@Param("id") id: string) {
    const [a] = await accounts(uuid(id));
    if (!a) throw new NotFoundException();
    const regions =
      a.region_mode === "list" || a.enabled_regions?.length
        ? scopeRegions(a)
        : null;
    return {
      document: policyDocument(a.collectors_off, regions),
      lines: policyLines(a.collectors_off),
      regions,
    };
  }

  // The architecture diagram: drawn only from discovered resources and the links read from AWS, with how fresh each
  // part is and which reads are missing (a missing read means the diagram may be incomplete, never that nothing exists).
  @Get("topology")
  async topology(
    @Query("accountId") accountId?: string,
    @Query("region") region?: string,
    @Query("changed") changedRaw?: string,
  ) {
    if (!accountId) throw new BadRequestException("accountId is required.");
    const changed = [24, 168, 720].includes(Number(changedRaw))
      ? Number(changedRaw)
      : 24;
    const [a] = await accounts(uuid(accountId));
    if (!a) throw new NotFoundException();
    const reg = region && REGION.test(region) ? region : null;
    const rows = await query<TRow>(
      `SELECT id, region, type, resource_id, name, state, tags, config, status, observed_at FROM aws_resources
       WHERE account_id = $1 AND gone_at IS NULL AND ($2::text IS NULL OR region = $2 OR region = 'global') LIMIT 20000`,
      [a.id, reg],
    );
    const links = await query<TLink>(
      `SELECT region, from_type, from_id, relation, to_type, to_id, layer, evidence FROM aws_resource_links
       WHERE account_id = $1 AND ($2::text IS NULL OR region = $2 OR region = 'global') LIMIT 50000`,
      [a.id, reg],
    );
    const cov = await query<{
      region: string;
      collector: string;
      state: string;
      last_success: string | null;
      missing_action: string | null;
    }>(
      "SELECT region, collector, state, last_success, missing_action FROM aws_coverage WHERE account_id = $1 AND collector = ANY($2)",
      [a.id, DIAGRAM_COLLECTORS],
    );
    const regions = reg ? [reg] : scopeRegions(a);
    const freshness = regions.map((r) => {
      const parts = DIAGRAM_COLLECTORS.map(
        (c) =>
          cov.find((x) => x.region === r && x.collector === c) ?? {
            collector: c,
            state: "never",
            last_success: null,
            missing_action: null,
          },
      );
      const done = parts
        .filter((p) => p.last_success)
        .map((p) => p.last_success!)
        .sort();
      return {
        region: r,
        oldest: done.length === parts.length ? done[0] : null,
        newest: done.at(-1) ?? null,
        gaps: parts
          .filter((p) => p.state !== "complete")
          .map((p) => ({
            collector: p.collector,
            state: p.state,
            missing: p.missing_action,
          })),
      };
    });
    const collectorState = await one<{ heartbeat_at: string }>(
      "SELECT heartbeat_at FROM aws_collector_state WHERE id = 'aws-collector'",
    );
    const layouts = await query<{
      view: string;
      positions: Record<string, [number, number]>;
    }>(
      "SELECT view, positions FROM aws_topology_layouts WHERE account_id = $1",
      [a.id],
    );
    // Why a diagram read is missing, so the builder can mark what it couldn't read instead of leaving it out.
    const unread = (r: string, c: string) => {
      const x = cov.find((v) => v.region === r && v.collector === c);
      const st = x?.state ?? "never";
      if (st === "complete" || st === "partial") return null;
      if (st === "denied")
        return `no permission${x?.missing_action ? ` (${x.missing_action})` : ""}`;
      return st === "failed"
        ? "the read failed"
        : st === "never"
          ? "not read yet"
          : st.replace(/_/g, " ");
    };
    const t = buildTopology(rows, links, unread);
    const recent = await query<{
      type: string;
      resource_id: string;
      at: string;
    }>(
      `SELECT DISTINCT ON (type, resource_id) type, resource_id, at FROM aws_resource_changes
       WHERE account_id = $1 AND at > NOW() - make_interval(hours => $2) AND kind <> 'deleted' ORDER BY type, resource_id, at DESC`,
      [a.id, changed],
    );
    markRecent(
      t,
      new Map(recent.map((r) => [`${r.type}:${r.resource_id}`, r.at])),
      changed === 24 ? "24 h" : `${changed / 24} d`,
    );
    return {
      ...t,
      regionsInScope: regions,
      freshness,
      collectorAlive:
        !!collectorState &&
        Date.now() - new Date(collectorState.heartbeat_at).getTime() <
          3 * 60_000,
      measured: {
        available: false,
        why: "Measured traffic needs VPC Flow Logs, which OpsX doesn't read without a separate approval (they can cost money).",
      },
      layouts: Object.fromEntries(layouts.map((l) => [l.view, l.positions])),
    };
  }

  // A person's own arrangement of a diagram view. Positions only: discovery still decides what is drawn.
  @Post("topology/layout")
  @Roles("admin", "soc_lead", "engineer")
  async saveLayout(
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    const accountId = uuid(String(body?.accountId ?? ""));
    const view = String(body?.view ?? "");
    if (!/^[a-z0-9:_.-]{1,120}$/.test(view))
      throw new BadRequestException("Bad view name.");
    const raw = (body?.positions ?? {}) as Record<string, unknown>;
    const entries = Object.entries(raw).slice(0, 5000);
    const positions: Record<string, [number, number]> = {};
    for (const [k, v] of entries) {
      if (k.length > 300 || !Array.isArray(v) || v.length !== 2) continue;
      const [x, y] = v.map(Number);
      if (
        Number.isFinite(x) &&
        Number.isFinite(y) &&
        Math.abs(x!) < 1e6 &&
        Math.abs(y!) < 1e6
      )
        positions[k] = [Math.round(x!), Math.round(y!)];
    }
    if (!(await one("SELECT 1 FROM aws_accounts WHERE id = $1", [accountId])))
      throw new NotFoundException();
    if (!Object.keys(positions).length)
      await query(
        "DELETE FROM aws_topology_layouts WHERE account_id = $1 AND view = $2",
        [accountId, view],
      );
    else
      await query(
        `INSERT INTO aws_topology_layouts (account_id, view, positions, updated_by) VALUES ($1, $2, $3, $4)
         ON CONFLICT (account_id, view) DO UPDATE SET positions = EXCLUDED.positions, updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
        [accountId, view, JSON.stringify(positions), req.auth.user.id],
      );
    return { ok: true, saved: Object.keys(positions).length };
  }

  // Changes & History: configuration changes OpsX observed between reads, and CloudTrail write events, side by side.
  // A change is linked to the CloudTrail events on the same resource shortly before OpsX saw it: "who called what",
  // never "this caused an outage". Source IPs are shown to admins and SOC leads only.
  @Get("changes")
  async changes(
    @Req() req: AuthedRequest,
    @Query("accountId") accountId?: string,
    @Query("hours") hoursRaw?: string,
    @Query("source") source?: string,
    @Query("q") q?: string,
  ) {
    const hours = [24, 168, 720, 2160].includes(Number(hoursRaw))
      ? Number(hoursRaw)
      : 168;
    const acct = accountId ? uuid(accountId) : null;
    const like = q
      ? `%${q.slice(0, 80).replace(/[%_\\]/g, (m) => `\\${m}`)}%`
      : null;
    const seeIp = ["admin", "soc_lead"].includes(req.auth.user.role);
    const changes =
      source === "cloudtrail"
        ? []
        : await query(
            `SELECT c.id, c.account_id, k.name AS account, c.region, c.type, c.resource_id, c.name, c.kind, c.at, c.source, c.fields,
               c.before, c.after, r.id AS row_id,
               COALESCE((SELECT json_agg(json_build_object('eventId', e.event_id, 'eventName', e.event_name, 'actor', e.actor, 'at', e.event_time) ORDER BY e.event_time DESC)
                 FROM (SELECT * FROM aws_cloudtrail_events e WHERE e.account_id = c.account_id AND e.outcome = 'success'
                   AND e.event_time BETWEEN c.at - interval '2 hours' AND c.at + interval '5 minutes'
                   AND (e.resources @> jsonb_build_array(jsonb_build_object('name', c.resource_id))
                     OR (r.arn IS NOT NULL AND e.resources @> jsonb_build_array(jsonb_build_object('name', r.arn))))
                   ORDER BY e.event_time DESC LIMIT 3) e), '[]') AS trail
             FROM aws_resource_changes c JOIN aws_accounts a ON a.id = c.account_id JOIN connections k ON k.id = a.connection_id
             LEFT JOIN aws_resources r ON r.account_id = c.account_id AND r.region = c.region AND r.type = c.type AND r.resource_id = c.resource_id
             WHERE c.at > NOW() - make_interval(hours => $1) AND ($2::uuid IS NULL OR c.account_id = $2)
               AND ($3::text IS NULL OR c.resource_id ILIKE $3 OR c.name ILIKE $3 OR c.type ILIKE $3)
             ORDER BY c.at DESC LIMIT 500`,
            [hours, acct, like],
          );
    const events =
      source === "opsx"
        ? []
        : await query<{ source_ip: string | null }>(
            `SELECT e.event_id, e.account_id, k.name AS account, e.region, e.event_time, e.event_name, e.event_source, e.actor, e.actor_type,
               e.source_ip, e.outcome, e.error_code, e.resources, e.refreshed,
               COALESCE((SELECT json_agg(json_build_object('row', r.id, 'type', r.type, 'name', COALESCE(r.name, r.resource_id)))
                 FROM aws_resources r WHERE r.account_id = e.account_id AND r.gone_at IS NULL
                   AND (r.resource_id IN (SELECT x->>'name' FROM jsonb_array_elements(e.resources) x)
                     OR r.arn IN (SELECT x->>'name' FROM jsonb_array_elements(e.resources) x))), '[]') AS matched
             FROM aws_cloudtrail_events e JOIN aws_accounts a ON a.id = e.account_id JOIN connections k ON k.id = a.connection_id
             WHERE e.event_time > NOW() - make_interval(hours => $1) AND ($2::uuid IS NULL OR e.account_id = $2)
               AND ($3::text IS NULL OR e.event_name ILIKE $3 OR e.actor ILIKE $3 OR e.resources::text ILIKE $3)
             ORDER BY e.event_time DESC LIMIT 500`,
            [hours, acct, like],
          );
    const trail = await query<{
      region: string;
      state: string;
      last_success: string | null;
      missing_action: string | null;
    }>(
      `SELECT region, state, last_success, missing_action FROM aws_coverage WHERE collector = 'cloudtrail.events' AND ($1::uuid IS NULL OR account_id = $1)`,
      [acct],
    );
    return {
      hours,
      changes,
      events: events.map((e) => ({
        ...e,
        source_ip: seeIp ? e.source_ip : null,
        ipHidden: !seeIp && !!e.source_ip,
      })),
      trail,
      limit: 500,
    };
  }

  // Security & IAM: exposure and hygiene indicators (each with its AWS evidence and its limits), findings from AWS
  // security services, identities and their policies, logging and encryption posture, and which sources were readable.
  @Get("security")
  async security(@Query("accountId") accountId?: string) {
    if (!accountId) throw new BadRequestException("accountId is required.");
    const [a] = await accounts(uuid(accountId));
    if (!a) throw new NotFoundException();
    const rows = await query<TRow & { category: string }>(
      `SELECT id, region, type, resource_id, name, state, tags, config, status, observed_at, category FROM aws_resources
       WHERE account_id = $1 AND gone_at IS NULL AND type <> 'aws_other' LIMIT 30000`,
      [a.id],
    );
    const pick = (types: string[]) =>
      rows.filter((r) => types.includes(r.type));
    const findings = pick([
      "securityhub_finding",
      "guardduty_finding",
      "inspector_finding",
      "access_analyzer_finding",
    ]).map((f) => ({
      row: f.id,
      type: f.type,
      region: f.region,
      title: f.name,
      source: f.config.source,
      severity: String(f.config.severity ?? "").toUpperCase() || "UNKNOWN",
      resources:
        f.config.resources ??
        (f.config.resource
          ? [{ type: f.config.resourceType, id: f.config.resource }]
          : []),
      firstSeen: f.config.firstSeen ?? f.config.created ?? null,
      lastSeen: f.status?.lastSeen ?? f.status?.updated ?? null,
    }));
    const creds = new Map(
      pick(["iam_credentials"]).map((c) => [c.resource_id, c]),
    );
    const users = pick(["iam_user"]).map((u) => ({
      row: u.id,
      name: u.resource_id,
      created: u.config.created,
      groups: u.config.groups,
      attached: u.config.attached,
      inline: (u.config.inline ?? []).map((p: { name: string }) => p.name),
      boundary: u.config.boundary,
      console: creds.get(u.resource_id)?.config.consolePassword ?? null,
      mfa: creds.get(u.resource_id)?.config.mfaDevices ?? null,
      keys: creds.get(u.resource_id)?.config.keys ?? null,
      keyUse: creds.get(u.resource_id)?.status?.keys ?? null,
      passwordLastUsed:
        creds.get(u.resource_id)?.status?.passwordLastUsed ?? null,
    }));
    const roles = pick(["iam_role"]).map((r) => ({
      row: r.id,
      name: r.resource_id,
      serviceLinked: r.config.serviceLinked,
      trusted: r.config.trustedPrincipals,
      attached: r.config.attached,
      inline: (r.config.inline ?? []).map((p: { name: string }) => p.name),
      boundary: r.config.boundary,
      lastUsed: r.status?.lastUsed ?? null,
    }));
    const groups = pick(["iam_group"]).map((g) => ({
      row: g.id,
      name: g.resource_id,
      attached: g.config.attached,
      members: users.filter((u) => (u.groups ?? []).includes(g.resource_id))
        .length,
    }));
    const policies = pick(["iam_policy"]).map((p) => ({
      row: p.id,
      name: p.name,
      arn: p.resource_id,
      attachments: p.config.attachments,
      updated: p.config.updated,
    }));
    const cov = await query<{
      region: string;
      collector: string;
      state: string;
      missing_action: string | null;
      note: string | null;
      last_success: string | null;
    }>(
      `SELECT region, collector, state, missing_action, note, last_success FROM aws_coverage WHERE account_id = $1 AND collector = ANY($2)`,
      [a.id, [...COLLECTORS.map((c) => c.id), TRAIL.id]],
    );
    // Security configuration changes (30 days) with the resources and OpsX services each one affects.
    const links = await query<TLink>(
      "SELECT region, from_type, from_id, relation, to_type, to_id, layer, evidence FROM aws_resource_links WHERE account_id = $1 LIMIT 60000",
      [a.id],
    );
    const changeRows = await query<{
      id: string;
      type: string;
      resource_id: string;
      name: string | null;
      kind: string;
      at: string;
      region: string;
      fields: string[] | null;
      before: unknown;
      after: unknown;
      row_id: string | null;
    }>(
      `SELECT c.id, c.type, c.resource_id, c.name, c.kind, c.at, c.region, c.fields, c.before, c.after, r.id AS row_id FROM aws_resource_changes c
       LEFT JOIN aws_resources r ON r.account_id = c.account_id AND r.region = c.region AND r.type = c.type AND r.resource_id = c.resource_id
       WHERE c.account_id = $1 AND c.at > NOW() - interval '30 days' AND c.type = ANY($2) ORDER BY c.at DESC LIMIT 300`,
      [a.id, [...SECURITY_TYPES]],
    );
    const eventRows = await query<{
      event_id: string;
      event_time: string;
      event_name: string;
      event_source: string;
      actor: string | null;
      outcome: string;
      error_code: string | null;
      resources: Array<{ type?: string; name: string }>;
      region: string;
    }>(
      `SELECT event_id, event_time, event_name, event_source, actor, outcome, error_code, resources, region FROM aws_cloudtrail_events
       WHERE account_id = $1 AND event_time > NOW() - interval '30 days' ORDER BY event_time DESC LIMIT 3000`,
      [a.id],
    );
    const changes = securityChanges({
      changes: changeRows.map((c) => ({
        ...c,
        at: new Date(c.at).toISOString(),
      })),
      events: eventRows.map((e) => ({
        ...e,
        event_time: new Date(e.event_time).toISOString(),
      })),
      rows,
      links,
      opsx: await loadOpsx(a.id),
    }).slice(0, 300);
    return {
      indicators: indicators(
        rows,
        Date.now(),
        unreadFrom(cov, a.collectors_off),
      ),
      findings,
      changes,
      networkAccess: networkAccess(rows, links),
      identity: {
        account: pick(["iam_account"])[0]?.config ?? null,
        users,
        roles,
        groups,
        policies,
      },
      logging: {
        trails: pick(["cloudtrail_trail"]).map((t) => ({
          row: t.id,
          name: t.name,
          region: t.region,
          state: t.state,
          ...t.config,
          lastDelivery: t.status?.lastDelivery ?? null,
        })),
        recorders: pick(["config_recorder"]).map((r) => ({
          row: r.id,
          region: r.region,
          state: r.state,
          rules: r.config.rules,
          nonCompliant: r.status?.nonCompliantRules ?? [],
        })),
        keys: pick(["kms_key"])
          .filter((k) => k.config.manager === "CUSTOMER")
          .map((k) => ({
            row: k.id,
            name: k.name,
            region: k.region,
            state: k.state,
            rotation: k.config.rotation,
          })),
        waf: pick(["waf_web_acl"]).map((w) => ({
          row: w.id,
          name: w.name,
          region: w.region,
        })),
        buckets: pick(["s3_bucket_security"]).map((b) => ({
          row: b.id,
          name: b.resource_id,
          region: b.region,
          ...b.config,
        })),
        encryption: {
          volumes: pick(["ebs_volume"]).length,
          volumesUnencrypted: pick(["ebs_volume"]).filter(
            (v) => v.config.encrypted === false,
          ).length,
          databases: pick(["rds_instance"]).length,
          databasesUnencrypted: pick(["rds_instance"]).filter(
            (d) => d.config.encrypted === false,
          ).length,
        },
      },
      coverage: cov.map((c) => ({
        ...c,
        title:
          c.collector === TRAIL.id
            ? TRAIL.title
            : (collector(c.collector)?.title ?? c.collector),
      })),
      regions: scopeRegions(a),
    };
  }

  // Resource Explorer: every discovered resource, filtered. Records Resource Explorer saw for a type OpsX models
  // are hidden when the modelled record exists, so nothing is counted twice.
  @Get("inventory")
  async inventory(
    @Query("accountId") accountId?: string,
    @Query("category") category?: string,
    @Query("type") type?: string,
    @Query("region") region?: string,
    @Query("q") q?: string,
    @Query("gone") gone?: string,
  ) {
    const inScope = [
      accountId ? uuid(accountId) : null,
      q ? `%${q.slice(0, 80).replace(/[%_\\]/g, (m) => `\\${m}`)}%` : null,
      gone === "1",
    ];
    const narrowed = [
      ...inScope,
      category && /^[a-z]{2,20}$/.test(category) ? category : null,
      type && /^[a-z][a-z0-9_]{1,63}$/.test(type) ? type : null,
      region && (REGION.test(region) || region === GLOBAL) ? region : null,
    ];
    // A row without a category still counts somewhere: it is listed and counted as "other".
    const cat = "COALESCE(NULLIF(r.category, ''), 'other')";
    // The scope every count shares: account, deleted or not, and the search. Category, type and Region narrow the rows only,
    // so choosing one never empties the others' counts.
    const scope = `($1::uuid IS NULL OR r.account_id = $1) AND ($3 OR r.gone_at IS NULL)
       AND ($2::text IS NULL OR r.resource_id ILIKE $2 OR r.name ILIKE $2 OR r.tags::text ILIKE $2 OR r.config->>'resourceType' ILIKE $2)
       AND NOT (r.source = 'resource_explorer' AND EXISTS (SELECT 1 FROM aws_resources m WHERE m.account_id = r.account_id
         AND m.source = 'api' AND m.resource_id = regexp_replace(r.resource_id, '^.*[:/]', '')))`;
    const rows = await query(
      `SELECT r.id, r.account_id, k.name AS account, r.region, r.type, r.resource_id, r.name, r.state, r.tags, ${cat} AS category,
         r.service, r.source, r.collector, r.arn, r.observed_at, r.first_seen, r.gone_at, r.source_time,
         CASE WHEN r.source = 'resource_explorer' THEN r.config->>'resourceType' END AS resource_type
       FROM aws_resources r JOIN aws_accounts a ON a.id = r.account_id JOIN connections k ON k.id = a.connection_id
       WHERE ${scope} AND ($4::text IS NULL OR ${cat} = $4) AND ($5::text IS NULL OR r.type = $5) AND ($6::text IS NULL OR r.region = $6)
       ORDER BY r.gone_at IS NOT NULL, ${cat}, r.type, lower(COALESCE(r.name, r.resource_id)) LIMIT 1000`,
      narrowed,
    );
    const facets = await query<{
      category: string;
      type: string;
      region: string;
      n: number;
    }>(
      `SELECT ${cat} AS category, r.type, r.region, count(*)::int AS n FROM aws_resources r WHERE ${scope} GROUP BY 1, 2, 3`,
      inScope,
    );
    // Reads that didn't complete in this account and Region, with their category: an empty list must never be mistaken for an empty account.
    const gapRows = await query<{
      account: string;
      region: string;
      collector: string;
      state: string;
      missing_action: string | null;
    }>(
      `SELECT k.name AS account, c.region, c.collector, c.state, c.missing_action FROM aws_coverage c
       JOIN aws_accounts a ON a.id = c.account_id JOIN connections k ON k.id = a.connection_id
       WHERE ($1::uuid IS NULL OR c.account_id = $1) AND c.state NOT IN ('complete', 'partial') AND c.collector = ANY($2)
         AND NOT (c.collector = ANY(a.collectors_off)) AND ($3::text IS NULL OR c.region = $3)
       ORDER BY c.collector, c.region LIMIT 500`,
      [inScope[0], COLLECTORS.map((c) => c.id), region && REGION.test(region) ? region : null],
    );
    const gaps = gapRows.map((g) => ({
      ...g,
      title: collector(g.collector)?.title ?? g.collector,
      category: collector(g.collector)?.category ?? "other",
    }));
    return { rows, facets, limit: 1000, gaps };
  }

  // One resource with its configuration, links (both directions, with the evidence of each) and recent changes.
  @Get("inventory/:rowId")
  async item(@Param("rowId") rowId: string) {
    const r = await one<{
      account_id: string;
      type: string;
      resource_id: string;
      region: string;
    }>(
      `SELECT r.*, k.name AS account, a.account_id AS aws_account FROM aws_resources r JOIN aws_accounts a ON a.id = r.account_id
       JOIN connections k ON k.id = a.connection_id WHERE r.id = $1`,
      [uuid(rowId)],
    );
    if (!r) throw new NotFoundException();
    const links = await query(
      `SELECT l.from_type, l.from_id, l.relation, l.to_type, l.to_id, l.layer, l.evidence, l.observed_at, l.collector,
         CASE WHEN l.from_id = $3 AND l.from_type = $2 THEN 'out' ELSE 'in' END AS direction,
         o.id AS other_row, o.name AS other_name, o.state AS other_state
       FROM aws_resource_links l
       LEFT JOIN LATERAL (SELECT x.id, x.name, x.state FROM aws_resources x WHERE x.account_id = l.account_id AND x.gone_at IS NULL
         AND ((l.from_id = $3 AND l.from_type = $2 AND x.type = l.to_type AND x.resource_id = l.to_id)
           OR (NOT (l.from_id = $3 AND l.from_type = $2) AND x.type = l.from_type AND x.resource_id = l.from_id)) LIMIT 1) o ON true
       WHERE l.account_id = $1 AND ((l.from_type = $2 AND l.from_id = $3) OR (l.to_type = $2 AND l.to_id = $3))
       ORDER BY l.relation LIMIT 500`,
      [r.account_id, r.type, r.resource_id],
    );
    const changes = await query(
      `SELECT id, kind, at, source, fields, before, after FROM aws_resource_changes
       WHERE account_id = $1 AND type = $2 AND resource_id = $3 ORDER BY at DESC LIMIT 50`,
      [r.account_id, r.type, r.resource_id],
    );
    return { resource: r, links, changes };
  }

  // Every discovered resource with what was last read about it. `fresh` = read in the last 20 min.
  @Get("resources")
  resources(
    @Query("type") type?: string,
    @Query("customerId") customerId?: string,
  ) {
    const t =
      type === "ebs_volume"
        ? "ebs_volume"
        : type === "ec2_instance"
          ? "ec2_instance"
          : null;
    return query(
      `SELECT r.id, r.account_id, k.name AS account, a.account_id AS aws_account, r.region, r.type, r.resource_id, r.name, r.state, r.tags,
         r.config, r.status, r.status_at, r.first_seen, r.observed_at, r.gone_at,
         r.observed_at > NOW() - interval '20 minutes' AS fresh,
         (SELECT json_object_agg(m.metric, json_build_object('value', m.value, 'at', m.at)) FROM (
            SELECT DISTINCT ON (metric) metric, value, at FROM aws_metrics x
            WHERE x.account_id = r.account_id AND x.region = r.region AND x.resource_id = r.resource_id
            ORDER BY metric, at DESC) m) AS latest
       FROM aws_resources r JOIN aws_accounts a ON a.id = r.account_id JOIN connections k ON k.id = a.connection_id
       WHERE ($1::text IS NULL OR r.type = $1)
         AND ($2::uuid IS NULL OR EXISTS (SELECT 1 FROM aws_account_customers ac WHERE ac.account_id = r.account_id AND ac.customer_id = $2))
       ORDER BY r.gone_at IS NOT NULL, r.type, lower(COALESCE(r.name, r.resource_id)) LIMIT 2000`,
      [t, customerId ? uuid(customerId) : null],
    );
  }

  // Stored CloudWatch points of one instance.
  @Get("metrics/:accountId/:region/:resourceId")
  async metrics(
    @Param("accountId") accountId: string,
    @Param("region") region: string,
    @Param("resourceId") resourceId: string,
    @Query("hours") hoursRaw?: string,
  ) {
    if (!REGION.test(region) || !/^i-[0-9a-f]{8,17}$/.test(resourceId))
      throw new NotFoundException();
    const hours = [6, 24, 168].includes(Number(hoursRaw))
      ? Number(hoursRaw)
      : 24;
    const rows = await query<{ metric: string; at: string; value: number }>(
      `SELECT metric, at, value FROM aws_metrics WHERE account_id = $1 AND region = $2 AND resource_id = $3
         AND at > NOW() - make_interval(hours => $4) ORDER BY at`,
      [uuid(accountId), region, resourceId, hours],
    );
    return {
      hours,
      period: 300,
      source: "CloudWatch AWS/EC2, 5-min period (basic monitoring)",
      rows,
    };
  }
}
