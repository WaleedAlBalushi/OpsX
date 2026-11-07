import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
} from "@nestjs/common";
import { audit, clientIp } from "../audit";
import { one, query, tx } from "../db";
import { AuthedRequest, Roles } from "../auth/guard";
import { seal } from "../security/secretbox";
import { oneOf, req as reqText, text, uuid } from "../validate";
import { runAwsDoctor } from "./doctor";
import {
  accounts,
  authOf,
  readInventory,
  readStatusAndMetrics,
} from "./inventory";

// AWS Operations, Stage 4a. Read-only towards AWS: the only writes here are OpsX's own records (account
// registration, doctor results, stored evidence). The role ARN and external ID are encrypted and never returned.

const REGION = /^[a-z]{2}(-gov)?-[a-z]+-\d$/;
const ROLE_ARN = /^arn:aws[\w-]*:iam::\d{12}:role\/[\w+=,.@/-]{1,64}$/;

@Controller("aws")
export class AwsController {
  @Get("accounts")
  list() {
    return query(
      `SELECT a.id, k.name, a.auth_mode, a.regions, a.expected_account_id, a.account_id, a.identity, a.doctor, a.doctor_at,
         a.last_read, a.created_at, k.status,
         COALESCE((SELECT json_agg(json_build_object('id', c.id, 'name', c.name) ORDER BY c.name)
                   FROM aws_account_customers ac JOIN customers c ON c.id = ac.customer_id WHERE ac.account_id = a.id), '[]') AS customers,
         (SELECT count(*)::int FROM aws_resources r WHERE r.account_id = a.id AND r.type = 'ec2_instance' AND r.gone_at IS NULL) AS instances,
         (SELECT count(*)::int FROM aws_resources r WHERE r.account_id = a.id AND r.type = 'ebs_volume' AND r.gone_at IS NULL) AS volumes
       FROM aws_accounts a JOIN connections k ON k.id = a.connection_id ORDER BY lower(k.name)`,
    );
  }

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
        "Give 1 to 10 Regions, such as eu-north-1.",
      );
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
            `INSERT INTO aws_accounts (connection_id, expected_account_id, auth_mode, regions) VALUES ($1, $2, $3, $4) RETURNING id`,
            [k.id, expected || null, mode, regions],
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
        { mode, regions, expected, customers: customers.length },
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

  // Read now instead of waiting for the worker. Same read-only calls; refused until the doctor has passed once.
  @Post("accounts/:id/refresh")
  @Roles("admin", "soc_lead", "engineer")
  async refresh(@Param("id") id: string) {
    const [a] = await accounts(uuid(id));
    if (!a) throw new NotFoundException();
    const ok = await one<{ status: string | null }>(
      "SELECT k.status FROM connections k WHERE k.id = $1",
      [a.connection_id],
    );
    if (!ok || !["ok", "partial"].includes(ok.status ?? ""))
      throw new BadRequestException("Run the Connection Doctor first.");
    const out: Record<string, unknown> = {};
    for (const region of a.regions) {
      try {
        out[region] = {
          ...(await readInventory(a, region)),
          ...(await readStatusAndMetrics(a, region)),
        };
      } catch (e) {
        out[region] = { error: (e as Error).name ?? "failed" };
      }
    }
    return out;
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
