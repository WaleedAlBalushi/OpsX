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
  Req,
} from "@nestjs/common";
import { audit, clientIp } from "../audit";
import { one, query } from "../db";
import { AuthedRequest, Roles } from "../auth/guard";
import { oneOf, req as reqText, text, uuid } from "../validate";

const STATUSES = ["onboarding", "shadow", "live", "paused"] as const;
const DEPENDENCY_KINDS = ["collector", "vpn", "network", "other"] as const;

// The customer's day starts at midnight in this zone (used by daily allowances).
function validTimeZone(zone: string): string {
  if (!Intl.supportedValuesOf("timeZone").includes(zone) && zone !== "UTC")
    throw new BadRequestException(
      "timezone must be an IANA zone, e.g. Asia/Bahrain.",
    );
  return zone;
}

function uniqueViolation(error: unknown, message: string): never {
  if ((error as { code?: string }).code === "23505")
    throw new BadRequestException(message);
  throw error;
}

@Controller("customers")
export class CustomersController {
  @Get()
  list() {
    return query(`
      SELECT c.*,
        (SELECT count(*) FROM connections k WHERE k.customer_id = c.id)::int AS connections
      FROM customers c ORDER BY lower(c.name)`);
  }

  @Get(":id")
  async get(@Param("id") id: string) {
    const customer = await one("SELECT * FROM customers WHERE id = $1", [
      uuid(id),
    ]);
    if (!customer) throw new NotFoundException();
    const connections = await query(
      "SELECT id, name, kind, status, last_test_at FROM connections WHERE customer_id = $1 ORDER BY name",
      [id],
    );
    return { ...customer, connections };
  }

  @Post()
  @Roles("admin", "soc_lead")
  async create(
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    const code = reqText(body, "code", 32).toLowerCase();
    if (!/^[a-z0-9][a-z0-9-]*$/.test(code))
      throw new BadRequestException(
        "Code may use letters, numbers and dashes.",
      );
    try {
      const row = await one<{ id: string }>(
        `INSERT INTO customers (name, code, status, owner_team, notes) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [
          reqText(body, "name", 120),
          code,
          oneOf(body, "status", STATUSES, "onboarding"),
          text(body, "ownerTeam", { optional: true, max: 120 }),
          text(body, "notes", { optional: true, max: 2000 }),
        ],
      );
      await audit(
        req.auth.user,
        "customer.created",
        { type: "customer", id: row!.id },
        { code },
        clientIp(req),
      );
      return row;
    } catch (error) {
      uniqueViolation(error, "A customer with this code already exists.");
    }
  }

  @Patch(":id")
  @Roles("admin", "soc_lead")
  async update(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    const current = await one<Record<string, string>>(
      "SELECT * FROM customers WHERE id = $1",
      [uuid(id)],
    );
    if (!current) throw new NotFoundException();
    const status =
      body?.status === undefined
        ? current.status
        : oneOf(body, "status", STATUSES);
    const name =
      body?.name === undefined ? current.name : reqText(body, "name", 120);
    const notes =
      body?.notes === undefined
        ? current.notes
        : text(body, "notes", { optional: true, max: 2000 });
    const timezone =
      body?.timezone === undefined
        ? current.timezone
        : validTimeZone(reqText(body, "timezone", 64));
    await query(
      "UPDATE customers SET name = $2, status = $3, notes = $4, timezone = $5, updated_at = NOW() WHERE id = $1",
      [id, name, status, notes, timezone],
    );
    await audit(
      req.auth.user,
      "customer.updated",
      { type: "customer", id },
      {
        status: { from: current.status, to: status },
        timezone: { from: current.timezone, to: timezone },
      },
      clientIp(req),
    );
    return { ok: true };
  }

  // Parts of the log path Splunk can't see. Recorded by a person, never monitored until an integration exists.
  @Post(":id/dependencies")
  @Roles("admin", "soc_lead", "engineer")
  async addDependency(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    if (!(await one("SELECT 1 FROM customers WHERE id = $1", [uuid(id)])))
      throw new NotFoundException();
    const row = await one<{ id: string }>(
      `INSERT INTO recorded_dependencies (customer_id, kind, name, note, position, created_by)
       VALUES ($1, $2, $3, $4,
         (SELECT COALESCE(max(position), 0) + 1 FROM recorded_dependencies WHERE customer_id = $1), $5)
       RETURNING id`,
      [
        id,
        oneOf(body, "kind", DEPENDENCY_KINDS, "collector"),
        reqText(body, "name", 120),
        text(body, "note", { optional: true, max: 500 }),
        req.auth.user.id,
      ],
    );
    await audit(
      req.auth.user,
      "customer.dependency_recorded",
      { type: "customer", id },
      { dependencyId: row!.id },
      clientIp(req),
    );
    return row;
  }

  @Delete(":id/dependencies/:dependencyId")
  @Roles("admin", "soc_lead", "engineer")
  async removeDependency(
    @Param("id") id: string,
    @Param("dependencyId") dependencyId: string,
    @Req() req: AuthedRequest,
  ) {
    const row = await one(
      "DELETE FROM recorded_dependencies WHERE id = $1 AND customer_id = $2 RETURNING id",
      [uuid(dependencyId), uuid(id)],
    );
    if (!row) throw new NotFoundException();
    await audit(
      req.auth.user,
      "customer.dependency_removed",
      { type: "customer", id },
      { dependencyId },
      clientIp(req),
    );
    return { ok: true };
  }
}
