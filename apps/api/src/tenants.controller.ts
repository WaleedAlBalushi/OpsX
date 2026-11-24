import { randomUUID } from "node:crypto";
import { Body, Controller, Get, Param, Patch, Post } from "@nestjs/common";
import {
  can,
  CreateEnvironmentBody,
  CreateTenantBody,
  UpdateTenantBody,
  type EnvironmentRow,
  type TenantRow,
} from "@opsx/contracts";
import { isUuid } from "@opsx/db";
import { Auth } from "./auth/guard";
import { ctxOf, fullCtxOf, type AuthContext } from "./auth/session";
import { inContext } from "./db";
import { recordBy } from "./evidence";
import { parse, problems } from "./http";

// Customers (tenants) and their environments. Reads follow the request scope; writes check the permission
// first and then rely on RLS as the second wall.

@Controller("tenants")
export class TenantsController {
  @Get()
  list(@Auth() a: AuthContext): Promise<TenantRow[]> {
    return inContext(ctxOf(a), (tx) =>
      tx.query<TenantRow>(
        `SELECT t.id, t.name, t.slug, t.status, t.created_at,
                (SELECT count(*)::int FROM environments e WHERE e.tenant_id = t.id) AS environments
         FROM tenants t ORDER BY t.name`,
      ),
    );
  }

  @Post()
  async create(@Auth() a: AuthContext, @Body() body: unknown): Promise<TenantRow> {
    if (!can(a.bindings, { kind: "tenant.create" }))
      throw problems.forbidden("Only a Platform Admin can add customers.");
    const b = parse(CreateTenantBody, body);
    const id = randomUUID(); // put in the context first: RLS must see the row it creates
    return inContext(fullCtxOf(a, [id]), async (tx) => {
      const row = await tx.one<TenantRow>(
        `INSERT INTO tenants (id, org_id, slug, name) VALUES ($1, $2, $3, $4)
         RETURNING id, name, slug, status, created_at, 0 AS environments`,
        [id, a.orgId, b.slug, b.name],
      );
      await recordBy(tx, a, {
        tenantId: id,
        action: "tenant.created",
        targetType: "tenant",
        targetId: id,
        outcome: "succeeded",
        detail: { name: b.name, slug: b.slug },
      });
      await recordBy(tx, a, {
        tenantId: null,
        action: "tenant.created",
        targetType: "tenant",
        targetId: id,
        outcome: "succeeded",
        detail: { name: b.name, slug: b.slug },
      });
      return row!;
    });
  }

  @Patch(":id")
  async update(@Auth() a: AuthContext, @Param("id") id: string, @Body() body: unknown): Promise<TenantRow> {
    if (!isUuid(id) || !a.visibleTenantIds.includes(id)) throw problems.notFound("That customer");
    if (!can(a.bindings, { kind: "tenant.update", tenantId: id })) throw problems.forbidden();
    const b = parse(UpdateTenantBody, body);
    if (b.status && !can(a.bindings, { kind: "tenant.create" }))
      throw problems.forbidden("Only a Platform Admin can suspend or reactivate a customer.");
    return inContext(fullCtxOf(a), async (tx) => {
      const row = await tx.one<TenantRow>(
        `UPDATE tenants SET name = coalesce($2, name), status = coalesce($3, status) WHERE id = $1
         RETURNING id, name, slug, status, created_at,
                   (SELECT count(*)::int FROM environments e WHERE e.tenant_id = tenants.id) AS environments`,
        [id, b.name ?? null, b.status ?? null],
      );
      if (!row) throw problems.notFound("That customer");
      await recordBy(tx, a, {
        tenantId: id,
        action: "tenant.updated",
        targetType: "tenant",
        targetId: id,
        outcome: "succeeded",
        detail: b,
      });
      return row;
    });
  }
}

@Controller("environments")
export class EnvironmentsController {
  @Get()
  list(@Auth() a: AuthContext): Promise<EnvironmentRow[]> {
    return inContext(ctxOf(a), (tx) =>
      tx.query<EnvironmentRow>(
        `SELECT e.id, e.tenant_id, t.name AS tenant_name, e.name, e.kind, e.classification, e.external_ref,
                false AS connected, e.created_at
         FROM environments e JOIN tenants t ON t.id = e.tenant_id ORDER BY t.name, e.name`,
      ),
    );
  }

  @Get(":id")
  async one(@Auth() a: AuthContext, @Param("id") id: string): Promise<EnvironmentRow> {
    if (!isUuid(id)) throw problems.notFound("That environment");
    const row = await inContext(ctxOf(a), (tx) =>
      tx.one<EnvironmentRow>(
        `SELECT e.id, e.tenant_id, t.name AS tenant_name, e.name, e.kind, e.classification, e.external_ref,
                false AS connected, e.created_at
         FROM environments e JOIN tenants t ON t.id = e.tenant_id WHERE e.id = $1`,
        [id],
      ),
    );
    if (!row) throw problems.notFound("That environment");
    return row;
  }

  @Post()
  async create(@Auth() a: AuthContext, @Body() body: unknown): Promise<EnvironmentRow> {
    const b = parse(CreateEnvironmentBody, body);
    if (!a.scopedTenantIds.includes(b.tenantId)) throw problems.notFound("That customer");
    if (!can(a.bindings, { kind: "environment.manage", tenantId: b.tenantId }))
      throw problems.forbidden("Only a Tenant Admin of this customer (or a Platform Admin) can add environments.");
    return inContext(ctxOf(a), async (tx) => {
      const row = await tx.one<EnvironmentRow>(
        `WITH e AS (
           INSERT INTO environments (org_id, tenant_id, name, kind, classification, external_ref, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *)
         SELECT e.id, e.tenant_id, t.name AS tenant_name, e.name, e.kind, e.classification, e.external_ref,
                false AS connected, e.created_at
         FROM e JOIN tenants t ON t.id = e.tenant_id`,
        [a.orgId, b.tenantId, b.name, b.kind, b.classification, b.externalRef || null, a.user.id],
      );
      await recordBy(tx, a, {
        tenantId: b.tenantId,
        action: "environment.created",
        targetType: "environment",
        targetId: row!.id,
        outcome: "succeeded",
        detail: { name: b.name, kind: b.kind, classification: b.classification },
      });
      return row!;
    });
  }
}
