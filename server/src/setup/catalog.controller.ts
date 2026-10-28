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
const AREAS = ["service", "telemetry", "infrastructure"] as const;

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
        (SELECT count(*) FROM customer_packages cp WHERE cp.customer_id = c.id)::int AS packages,
        (SELECT count(*) FROM connections k WHERE k.customer_id = c.id)::int AS connections
      FROM customers c ORDER BY lower(c.name)`);
  }

  @Get(":id")
  async get(@Param("id") id: string) {
    const customer = await one("SELECT * FROM customers WHERE id = $1", [
      uuid(id),
    ]);
    if (!customer) throw new NotFoundException();
    const packages = await query(
      `SELECT p.id, p.name, p.version, cp.assigned_at,
         (SELECT count(*) FROM package_expectations e WHERE e.package_id = p.id)::int AS expectations
       FROM customer_packages cp JOIN service_packages p ON p.id = cp.package_id WHERE cp.customer_id = $1 ORDER BY p.name`,
      [id],
    );
    const connections = await query(
      "SELECT id, name, kind, status, last_test_at FROM connections WHERE customer_id = $1 ORDER BY name",
      [id],
    );
    return { ...customer, packages, connections };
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

  @Post(":id/packages")
  @Roles("admin", "soc_lead")
  async assign(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    const packageId = uuid(reqText(body, "packageId", 36));
    await query(
      "INSERT INTO customer_packages (customer_id, package_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
      [uuid(id), packageId],
    );
    await audit(
      req.auth.user,
      "customer.package_assigned",
      { type: "customer", id },
      { packageId },
      clientIp(req),
    );
    return { ok: true };
  }

  @Delete(":id/packages/:packageId")
  @Roles("admin", "soc_lead")
  async unassign(
    @Param("id") id: string,
    @Param("packageId") packageId: string,
    @Req() req: AuthedRequest,
  ) {
    await query(
      "DELETE FROM customer_packages WHERE customer_id = $1 AND package_id = $2",
      [uuid(id), uuid(packageId)],
    );
    await audit(
      req.auth.user,
      "customer.package_removed",
      { type: "customer", id },
      { packageId },
      clientIp(req),
    );
    return { ok: true };
  }
}

@Controller("packages")
export class PackagesController {
  @Get()
  async list() {
    const packages = await query(`
      SELECT p.*, (SELECT count(*) FROM customer_packages cp WHERE cp.package_id = p.id)::int AS customers
      FROM service_packages p ORDER BY lower(p.name), p.version`);
    const expectations = await query(
      "SELECT * FROM package_expectations ORDER BY area, name",
    );
    return packages.map((p) => ({
      ...p,
      expectations: expectations.filter((e) => e.package_id === p.id),
    }));
  }

  @Post()
  @Roles("admin", "soc_lead")
  async create(
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    try {
      const row = await one<{ id: string }>(
        "INSERT INTO service_packages (name, description) VALUES ($1, $2) RETURNING id",
        [
          reqText(body, "name", 120),
          text(body, "description", { optional: true, max: 2000 }),
        ],
      );
      await audit(
        req.auth.user,
        "package.created",
        { type: "package", id: row!.id },
        { name: body.name },
        clientIp(req),
      );
      return row;
    } catch (error) {
      uniqueViolation(error, "A package with this name already exists.");
    }
  }

  @Post(":id/expectations")
  @Roles("admin", "soc_lead")
  async addExpectation(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    if (
      !(await one("SELECT 1 FROM service_packages WHERE id = $1", [uuid(id)]))
    )
      throw new NotFoundException();
    const row = await one<{ id: string }>(
      "INSERT INTO package_expectations (package_id, area, name, description) VALUES ($1, $2, $3, $4) RETURNING id",
      [
        id,
        oneOf(body, "area", AREAS),
        reqText(body, "name", 160),
        text(body, "description", { optional: true, max: 1000 }),
      ],
    );
    await audit(
      req.auth.user,
      "package.expectation_added",
      { type: "package", id },
      { area: body.area, name: body.name },
      clientIp(req),
    );
    return row;
  }

  @Delete(":id/expectations/:expectationId")
  @Roles("admin", "soc_lead")
  async removeExpectation(
    @Param("id") id: string,
    @Param("expectationId") expectationId: string,
    @Req() req: AuthedRequest,
  ) {
    await query(
      "DELETE FROM package_expectations WHERE id = $1 AND package_id = $2",
      [uuid(expectationId), uuid(id)],
    );
    await audit(
      req.auth.user,
      "package.expectation_removed",
      { type: "package", id },
      { expectationId },
      clientIp(req),
    );
    return { ok: true };
  }
}
