import { explainIncreases, reconcile } from "./cost-analysis";
import type { Credit } from "./credits";
import {
  allocate,
  AWS_DELAYS,
  budgetsView,
  creditsView,
  freshness,
  history,
  monthChange,
  thisMonth,
  type BudgetData,
  type ForecastData,
  type PartInfo,
} from "./finance";
import { allocationKey } from "./tag-rules";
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
import {
  BILLING_ACTIONS,
  CREDITS_ACTIONS,
  HISTORY_MONTHS,
  billingDoctor,
  billingPolicy,
  billings,
  summarize,
  usedToday,
  type DayRow,
} from "./billing";

// Cost & Budgets (B1). A separate billing connection, read-only. The only writes are OpsX's own records. Role ARN and
// external ID are sealed and never returned. Refreshes run in the aws-collector, within the daily request budget.

const ROLE_ARN = /^arn:aws[\w-]*:iam::\d{12}:role\/[\w+=,.@/-]{1,64}$/;

@Controller("aws/billing")
export class AwsBillingController {
  // The billing connections with their request budget and last refresh.
  @Get()
  async list() {
    const rows = await billings();
    return Promise.all(
      rows.map(async (b) => ({
        id: b.id,
        name: b.name,
        auth_mode: b.auth_mode,
        expected_account_id: b.expected_account_id,
        account_id: b.account_id,
        daily_request_cap: b.daily_request_cap,
        refresh_hours: b.refresh_hours,
        last_refresh: b.last_refresh,
        refresh_requested_at: b.refresh_requested_at,
        status: b.status,
        parts: b.parts,
        used_today: await usedToday(b.id),
        doctor:
          (await one<{ doctor: unknown; doctor_at: string | null }>(
            "SELECT doctor, doctor_at FROM aws_billing WHERE id = $1",
            [b.id],
          )) ?? null,
      })),
    );
  }

  // The read-only IAM policy for the billing role, with the reason for each action.
  @Get("policy")
  policy() {
    return {
      document: billingPolicy(),
      lines: BILLING_ACTIONS.map(([action, why]) => ({ action, why })),
      // Not in the document above: add only after the owner's decision (docs/integrations/aws.md D1, L4).
      optional: CREDITS_ACTIONS.map(([action, why]) => ({ action, why })),
    };
  }

  // Add a billing connection with its daily Cost Explorer request limit (default 20, at most 500).
  @Post()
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
    const expected = text(body, "expectedAccountId", {
      optional: true,
      max: 12,
    });
    if (expected && !/^\d{12}$/.test(expected))
      throw new BadRequestException("The account ID has 12 digits.");
    const cap =
      body?.dailyRequestCap === undefined ? 20 : Number(body.dailyRequestCap);
    const hours =
      body?.refreshHours === undefined ? 12 : Number(body.refreshHours);
    if (!Number.isInteger(cap) || cap < 0 || cap > 500)
      throw new BadRequestException("Daily request limit is 0 to 500.");
    if (!Number.isInteger(hours) || hours < 6 || hours > 168)
      throw new BadRequestException("Refresh every 6 to 168 hours.");
    let secret: string | null = null;
    if (mode === "assume_role") {
      const roleArn = reqText(body, "roleArn", 2048);
      if (!ROLE_ARN.test(roleArn))
        throw new BadRequestException(
          "Role ARN looks like arn:aws:iam::123456789012:role/OpsXBilling.",
        );
      const externalId = text(body, "externalId", {
        optional: true,
        max: 1224,
      });
      secret = JSON.stringify({ roleArn, externalId: externalId || null });
    }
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
            "INSERT INTO connections (name, kind, host, port, use_tls, secret_id) VALUES ($1, 'aws_billing', 'ce.us-east-1.amazonaws.com', 443, true, $2) RETURNING id",
            [name, secretId],
          )
        ).rows[0];
        return (
          await c.query<{ id: string }>(
            "INSERT INTO aws_billing (connection_id, auth_mode, expected_account_id, daily_request_cap, refresh_hours) VALUES ($1, $2, $3, $4, $5) RETURNING id",
            [k.id, mode, expected || null, cap, hours],
          )
        ).rows[0];
      });
      await audit(
        req.auth.user,
        "aws_billing.created",
        { type: "aws_billing", id: row.id },
        { mode, expected, cap, hours },
        clientIp(req),
      );
      return row;
    } catch (e) {
      if ((e as { code?: string }).code === "23505")
        throw new BadRequestException(
          "A connection with this name already exists.",
        );
      throw e;
    }
  }

  // Change a billing connection's request limit or refresh interval.
  @Patch(":id")
  @Roles("admin")
  async update(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    const [b] = await billings(uuid(id));
    if (!b) throw new NotFoundException();
    const cap =
      body?.dailyRequestCap === undefined
        ? b.daily_request_cap
        : Number(body.dailyRequestCap);
    const hours =
      body?.refreshHours === undefined
        ? b.refresh_hours
        : Number(body.refreshHours);
    if (!Number.isInteger(cap) || cap < 0 || cap > 500)
      throw new BadRequestException("Daily request limit is 0 to 500.");
    if (!Number.isInteger(hours) || hours < 6 || hours > 168)
      throw new BadRequestException("Refresh every 6 to 168 hours.");
    await query(
      "UPDATE aws_billing SET daily_request_cap = $2, refresh_hours = $3, updated_at = NOW() WHERE id = $1",
      [b.id, cap, hours],
    );
    await audit(
      req.auth.user,
      "aws_billing.updated",
      { type: "aws_billing", id: b.id },
      { cap, hours },
      clientIp(req),
    );
    return { ok: true };
  }

  // Remove a billing connection and the cost data OpsX stored for it.
  @Delete(":id")
  @Roles("admin")
  async remove(@Param("id") id: string, @Req() req: AuthedRequest) {
    const [b] = await billings(uuid(id));
    if (!b) throw new NotFoundException();
    await query("DELETE FROM connections WHERE id = $1", [b.connection_id]);
    await audit(
      req.auth.user,
      "aws_billing.removed",
      { type: "aws_billing", id: b.id },
      {},
      clientIp(req),
    );
    return { ok: true };
  }

  // Test each billing API the connection needs.
  @Post(":id/doctor")
  @Roles("admin", "soc_lead", "engineer")
  async doctor(@Param("id") id: string, @Req() req: AuthedRequest) {
    const [b] = await billings(uuid(id));
    if (!b) throw new NotFoundException();
    const r = await billingDoctor(b);
    await query(
      "UPDATE aws_billing SET doctor = $2, doctor_at = NOW(), account_id = COALESCE($3, account_id), identity = COALESCE($4, identity), updated_at = NOW() WHERE id = $1",
      [b.id, JSON.stringify(r.steps), r.accountId, r.identity],
    );
    await query(
      "UPDATE connections SET status = $2, last_test_at = NOW(), last_test_result = $3, updated_at = NOW() WHERE id = $1",
      [b.connection_id, r.status, JSON.stringify(r.steps)],
    );
    await audit(
      req.auth.user,
      "aws_billing.tested",
      { type: "aws_billing", id: b.id },
      { status: r.status },
      clientIp(req),
    );
    return r;
  }

  // Read now: the aws-collector refreshes on its next cycle, within today's request budget.
  @Post(":id/refresh")
  @Roles("admin", "soc_lead", "engineer")
  async refresh(@Param("id") id: string, @Req() req: AuthedRequest) {
    const [b] = await billings(uuid(id));
    if (!b) throw new NotFoundException();
    if (!["ok", "partial"].includes(b.status ?? ""))
      throw new BadRequestException("Run the billing doctor first.");
    await query(
      "UPDATE aws_billing SET refresh_requested_at = NOW() WHERE id = $1",
      [b.id],
    );
    // AWS charges for every Cost Explorer request, so it's recorded who asked.
    await audit(req.auth.user, "aws_billing.refresh_requested", { type: "aws_billing", id: b.id }, {}, clientIp(req));
    return {
      queued: true,
      usedToday: await usedToday(b.id),
      cap: b.daily_request_cap,
    };
  }

  // The financial view of one billing connection, from what the collector stored (no AWS call is made here).
  // ?month=YYYY-MM picks the month for customer allocation (default: this month).
  @Get(":id/finance")
  async finance(@Param("id") id: string, @Query("month") month?: string) {
    const [b] = await billings(uuid(id));
    if (!b) throw new NotFoundException();
    if (month !== undefined && !/^\d{4}-\d{2}$/.test(month))
      throw new BadRequestException("Month looks like 2026-11.");
    const now = new Date();
    const asDate = (p: Date | string) =>
      typeof p === "string" ? p.slice(0, 10) : new Date(p).toISOString().slice(0, 10);
    const points = (
      await query<{ granularity: string; period: Date | string; dimension: string; key: string; amount: string; unit: string; estimated: boolean }>(
        `SELECT granularity, period, dimension, key, amount, unit, estimated FROM aws_cost_points
         WHERE billing_id = $1 AND ((granularity = 'day' AND dimension = 'service')
           OR (granularity = 'month' AND dimension IN ('service', 'record_type', 'tag', 'usage_type')))
         ORDER BY period`,
        [b.id],
      )
    ).map((p) => ({ ...p, period: asDate(p.period), amount: Number(p.amount) }));
    const pick = (g: string, d: string) => points.filter((p) => p.granularity === g && p.dimension === d);
    const data = Object.fromEntries(
      (
        await query<{ part: string; data: unknown; read_at: string }>(
          "SELECT part, data, read_at FROM aws_billing_data WHERE billing_id = $1",
          [b.id],
        )
      ).map((d) => [d.part, d.data]),
    );
    const parts = (b.parts ?? {}) as Record<string, PartInfo | undefined>;
    const hist = history({
      services: pick("month", "service"),
      recordTypes: pick("month", "record_type"),
      months: HISTORY_MONTHS,
      now,
    });
    const credits = creditsView({
      part: parts.credits,
      credits: (data.credits as Credit[] | undefined) ?? null,
      history: hist.months,
      now,
    });
    const unit = hist.unit;
    const remaining = credits.state === "ok" ? (credits.remainingByCurrency[unit] ?? 0) : null;
    const month0 = thisMonth({
      days: pick("day", "service"),
      recordTypes: pick("month", "record_type"),
      forecast: (data.forecast as ForecastData | undefined) ?? null,
      remainingCredit: remaining === null ? null : { amount: remaining, currency: unit },
      creditsKnown: credits.state === "ok",
      dailyReadAt: parts.daily?.at ?? null,
      now,
    });
    const change = monthChange({ services: hist.services, usageTypes: pick("month", "usage_type"), now });
    const accounts = await query<{ aws_account_id: string; name: string | null; customers: Array<{ id: string; name: string }> }>(
      `SELECT a.account_id AS aws_account_id, k.name,
         COALESCE((SELECT json_agg(json_build_object('id', c.id, 'name', c.name) ORDER BY c.name)
                   FROM aws_account_customers ac JOIN customers c ON c.id = ac.customer_id WHERE ac.account_id = a.id), '[]') AS customers
       FROM aws_accounts a JOIN connections k ON k.id = a.connection_id WHERE a.account_id IS NOT NULL`,
    );
    const rules = await query<{ aws_account_id: string | null; tag_key: string; tag_value: string; customer_id: string; customer: string }>(
      `SELECT a.account_id AS aws_account_id, r.tag_key, r.tag_value, r.customer_id, c.name AS customer
       FROM aws_customer_tag_rules r JOIN customers c ON c.id = r.customer_id LEFT JOIN aws_accounts a ON a.id = r.account_id`,
    );
    const { key, unused } = allocationKey(rules);
    const allocRows = pick("month", "tag");
    const periods = [...new Set(allocRows.map((r) => r.period))].sort();
    const period = month ? `${month}-01` : month0.month;
    return {
      billing: {
        id: b.id,
        name: b.name,
        account_id: b.account_id,
        last_refresh: b.last_refresh,
        cap: b.daily_request_cap,
        used_today: await usedToday(b.id),
        refresh_hours: b.refresh_hours,
        status: b.status,
      },
      unit,
      thisMonth: month0,
      history: hist,
      change,
      budgets: budgetsView((data.budgets as BudgetData[] | undefined) ?? []),
      credits,
      allocation: {
        ...allocate({
          rows: allocRows,
          period,
          accounts: accounts.map((a) => ({ awsAccountId: a.aws_account_id, name: a.name, customers: a.customers })),
          rules: rules.map((r) => ({
            awsAccountId: r.aws_account_id,
            tagKey: r.tag_key,
            tagValue: r.tag_value,
            customerId: r.customer_id,
            customer: r.customer,
          })),
          key,
          unusedKeys: unused,
        }),
        periods,
        rules: rules.length,
      },
      freshness: freshness(parts, now),
      delays: AWS_DELAYS,
      // Not available by design (owner decisions, docs/integrations/aws.md).
      unavailable: [
        {
          what: "Cost per resource",
          why: "Cost Explorer's resource-level data needs an opt-in on the payer account (14 days, extra AWS cost). It is not turned on.",
        },
      ],
    };
  }

  // Everything the Cost & Budgets page shows for one billing connection: AWS's numbers and OpsX's labelled comparisons.
  @Get(":id/cost")
  async cost(@Param("id") id: string) {
    const [b] = await billings(uuid(id));
    if (!b) throw new NotFoundException();
    const days = (
      await query<DayRow & { period: Date | string; amount: string | number }>(
        "SELECT period, key, amount, unit, estimated FROM aws_cost_points WHERE billing_id = $1 AND granularity = 'day' AND dimension = 'service' ORDER BY period",
        [b.id],
      )
    ).map((d) => ({
      ...d,
      period:
        typeof d.period === "string"
          ? d.period.slice(0, 10)
          : new Date(d.period).toISOString().slice(0, 10),
      amount: Number(d.amount),
    }));
    const months = (
      await query<{
        period: Date;
        dimension: string;
        key: string;
        amount: string;
        unit: string;
        estimated: boolean;
      }>(
        // The collector also stores monthly 'service' and 'tag' rows (served by /finance); this view keeps its three.
        "SELECT period, dimension, key, amount, unit, estimated, costs, quantity, quantity_unit FROM aws_cost_points WHERE billing_id = $1 AND granularity = 'month' AND dimension IN ('region', 'account', 'record_type') ORDER BY period, dimension, amount DESC",
        [b.id],
      )
    ).map((m) => ({
      ...m,
      period: new Date(m.period).toISOString().slice(0, 10),
      amount: Number(m.amount),
    }));
    const data = Object.fromEntries(
      (
        await query<{ part: string; data: unknown; read_at: string }>(
          "SELECT part, data, read_at FROM aws_billing_data WHERE billing_id = $1",
          [b.id],
        )
      ).map((d) => [d.part, { data: d.data, read_at: d.read_at }]),
    );
    // Facts OpsX already knows from the inventory that often cost money while doing nothing. No price is guessed.
    const idle = await query(
      `SELECT r.id, r.type, r.resource_id, r.name, r.region, r.state, k.name AS account, a.account_id AS aws_account,
         CASE r.type WHEN 'ebs_volume' THEN 'Volume not attached to any instance'
                     WHEN 'elastic_ip' THEN 'Elastic IP not associated with anything'
                     ELSE 'Instance stopped, with ' || jsonb_array_length(COALESCE(r.config->'volumes', '[]')) || ' volume(s) still attached' END AS why
       FROM aws_resources r JOIN aws_accounts a ON a.id = r.account_id JOIN connections k ON k.id = a.connection_id
       WHERE r.gone_at IS NULL AND (
         (r.type = 'ebs_volume' AND r.state = 'available') OR (r.type = 'elastic_ip' AND r.state = 'unassociated')
         OR (r.type = 'ec2_instance' AND r.state = 'stopped' AND jsonb_array_length(COALESCE(r.config->'volumes', '[]')) > 0))
       ORDER BY r.type, r.region LIMIT 200`,
    );
    const summary = summarize(days);
    // Usage types per service with their quantities (billing dimensions), as AWS reported them.
    const usage = (
      await query<{
        period: Date;
        key: string;
        amount: string;
        unit: string;
        estimated: boolean;
        costs: Record<string, number> | null;
        quantity: string | null;
        quantity_unit: string | null;
      }>(
        "SELECT period, key, amount, unit, estimated, costs, quantity, quantity_unit FROM aws_cost_points WHERE billing_id = $1 AND granularity = 'month' AND dimension = 'usage_type' ORDER BY period, amount DESC",
        [b.id],
      )
    ).map((u) => ({
      ...u,
      period: new Date(u.period).toISOString().slice(0, 10),
      amount: Number(u.amount),
      quantity: u.quantity === null ? null : Number(u.quantity),
      quantityUnit: u.quantity_unit,
    }));
    const parts = (b.parts ?? {}) as Record<
      string,
      { at: string; state: string } | undefined
    >;
    const okAt = (p: string) =>
      parts[p]?.state === "ok" ? parts[p]!.at : null;
    const thisMonth = summary.window.thisMonth;
    const budgets = (data.budgets?.data ?? []) as Parameters<
      typeof reconcile
    >[0]["budgets"];
    const recon = reconcile({
      unit: summary.unit,
      mtd: summary.mtd,
      mtdBeforeToday: summary.daily
        .filter((d) => d.day >= thisMonth && d.day < summary.window.today)
        .reduce((m, d) => m + d.amount, 0),
      services: summary.services,
      window: summary.window,
      recordTypes: months.filter(
        (m) => m.dimension === "record_type" && m.period === thisMonth,
      ),
      budgets,
      forecast:
        (data.forecast?.data as Parameters<typeof reconcile>[0]["forecast"]) ??
        null,
      readAt: {
        daily: okAt("daily"),
        months: okAt("by_record_type"),
        budgets: okAt("budgets"),
        forecast: okAt("forecast"),
      },
    });
    const changes = await query<{
      type: string;
      resource_id: string;
      name: string | null;
      kind: string;
      at: string;
      region: string;
      row_id: string | null;
      fields: string[] | null;
    }>(
      `SELECT c.type, c.resource_id, c.name, c.kind, c.at, c.region, c.fields, r.id AS row_id FROM aws_resource_changes c
       LEFT JOIN aws_resources r ON r.account_id = c.account_id AND r.region = c.region AND r.type = c.type AND r.resource_id = c.resource_id
       WHERE c.at > NOW() - interval '15 days' ORDER BY c.at DESC LIMIT 500`,
    );
    const explanations = explainIncreases({
      increases: summary.increases,
      window: { d14: summary.window.d14, today: summary.window.today },
      anomalies: (data.anomalies?.data ?? []) as Parameters<
        typeof explainIncreases
      >[0]["anomalies"],
      usage,
      changes: changes.map((c) => ({ ...c, at: new Date(c.at).toISOString() })),
    });
    return {
      reconcile: recon,
      usage,
      explanations,
      billing: {
        id: b.id,
        name: b.name,
        account_id: b.account_id,
        last_refresh: b.last_refresh,
        parts: b.parts,
        cap: b.daily_request_cap,
        used_today: await usedToday(b.id),
        refresh_hours: b.refresh_hours,
      },
      summary,
      months,
      data,
      idle,
    };
  }
}
