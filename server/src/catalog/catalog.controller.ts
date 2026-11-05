import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Req,
} from "@nestjs/common";
import { randomUUID } from "crypto";
import type { PoolClient } from "pg";
import { audit, clientIp } from "../audit";
import { one, query, tx } from "../db";
import { AuthedRequest, Roles } from "../auth/guard";
import { req as reqText, text, uuid } from "../validate";
import {
  canApprove,
  checkParams,
  diffAgreement,
  HeaderLike,
  isKind,
  KIND_INFO,
  KINDS,
  Kind,
  ReqLike,
  Role,
  todayIn,
} from "./rules";
import { activateIfDue } from "./activate";

// Service & Packages (R4 Step A): Services (with measurable requirements) → Packages → Customer Service Agreements.
// Templates are edited as drafts and published as versions; an agreement pins what it uses. Agreement changes are
// drafts submitted for approval (operational: SOC Lead/Admin; contractual: the named contract owner or an Admin),
// effective on a date. Nothing is changed silently, and the catalog never says anything is delivered.

type Body = Record<string, unknown>;

interface ReqInput {
  key: string;
  kind: Kind;
  name: string;
  params: Record<string, unknown>;
  contractual: boolean;
}

// Requirements of a service template, from the request: each validated; an existing key is kept, a new one made.
function requirementsOf(body: Body): ReqInput[] {
  const list = body.requirements;
  if (!Array.isArray(list) || list.length > 50)
    throw new BadRequestException("requirements must be a list (at most 50).");
  return list.map((r, i) => {
    const x = (r ?? {}) as Body;
    if (!isKind(x.kind))
      throw new BadRequestException(
        `requirement ${i + 1}: kind must be one of: ${KINDS.join(", ")}.`,
      );
    const name = text(x, "name", { max: 160 });
    if (!name)
      throw new BadRequestException(`requirement ${i + 1}: name is required.`);
    const params = (
      x.params && typeof x.params === "object" ? x.params : {}
    ) as Record<string, unknown>;
    const err = checkParams(x.kind, params);
    if (err) throw new BadRequestException(`${name}: ${err}`);
    const key =
      typeof x.key === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(x.key)
        ? x.key
        : `r-${randomUUID().slice(0, 12)}`;
    return {
      key,
      kind: x.kind,
      name,
      params,
      contractual: KIND_INFO[x.kind].contractual,
    };
  });
}

function scopeOf(v: unknown): Record<string, unknown> {
  const s = (v && typeof v === "object" ? v : {}) as Body;
  const out: Record<string, unknown> = {};
  if (s.connections !== undefined) {
    if (!Array.isArray(s.connections) || s.connections.length > 20)
      throw new BadRequestException(
        "scope.connections must be a list of connection ids.",
      );
    out.connections = s.connections.map((c) => uuid(String(c)));
  }
  if (s.indexes !== undefined) {
    if (
      !Array.isArray(s.indexes) ||
      s.indexes.length > 50 ||
      !s.indexes.every(
        (x) => typeof x === "string" && /^[a-z0-9_][a-z0-9_-]{0,79}$/.test(x),
      )
    )
      throw new BadRequestException("scope.indexes must be index names.");
    out.indexes = s.indexes;
  }
  if (s.environment !== undefined) {
    if (typeof s.environment !== "string" || s.environment.length > 60)
      throw new BadRequestException("scope.environment must be a short label.");
    out.environment = s.environment;
  }
  return out;
}

const statusError = (what: string, status: string) =>
  new ConflictException(
    `This ${what} is ${status}; only a draft can be edited.`,
  );

@Controller("catalog")
export class ServiceCatalogController {
  // --- Services -------------------------------------------------------------------------------------------
  @Get("services")
  async services() {
    const rows = await query<Record<string, unknown> & { id: string }>(
      `SELECT s.*, u.name AS created_by_name,
         (SELECT count(*)::int FROM package_services ps WHERE ps.service_id = s.id) AS packages
       FROM catalog_services s LEFT JOIN users u ON u.id = s.created_by
       ORDER BY lower(s.name), s.family_id, s.version DESC`,
    );
    const reqs = await query<{ service_id: string }>(
      "SELECT * FROM catalog_requirements ORDER BY position",
    );
    return {
      kinds: KINDS.map((k) => ({ kind: k, ...KIND_INFO[k] })),
      services: rows.map((s) => ({
        ...s,
        requirements: reqs.filter((r) => r.service_id === s.id),
      })),
    };
  }

  @Post("services")
  @Roles("admin", "soc_lead")
  async createService(@Body() body: Body, @Req() req: AuthedRequest) {
    const reqs = requirementsOf(body);
    const id = await tx(async (db) => {
      const s = (
        await db.query<{ id: string }>(
          `INSERT INTO catalog_services (family_id, name, category, description, created_by)
           VALUES (gen_random_uuid(), $1, $2, $3, $4) RETURNING id`,
          [
            reqText(body, "name", 120),
            text(body, "category", { optional: true, max: 60 }),
            text(body, "description", { optional: true, max: 2000 }),
            req.auth.user.id,
          ],
        )
      ).rows[0].id;
      await writeRequirements(db, s, reqs);
      return s;
    });
    await audit(
      req.auth.user,
      "catalog.service_created",
      { type: "catalog_service", id },
      { name: body.name },
      clientIp(req),
    );
    return { id };
  }

  @Patch("services/:id")
  @Roles("admin", "soc_lead")
  async editService(
    @Param("id") id: string,
    @Body() body: Body,
    @Req() req: AuthedRequest,
  ) {
    const reqs = requirementsOf(body);
    await tx(async (db) => {
      const s = (
        await db.query<{ status: string }>(
          "SELECT status FROM catalog_services WHERE id = $1 FOR UPDATE",
          [uuid(id)],
        )
      ).rows[0];
      if (!s) throw new NotFoundException();
      if (s.status !== "draft") throw statusError("service version", s.status);
      await db.query(
        "UPDATE catalog_services SET name = $2, category = $3, description = $4, updated_at = NOW() WHERE id = $1",
        [
          id,
          reqText(body, "name", 120),
          text(body, "category", { optional: true, max: 60 }),
          text(body, "description", { optional: true, max: 2000 }),
        ],
      );
      await db.query("DELETE FROM catalog_requirements WHERE service_id = $1", [
        id,
      ]);
      await writeRequirements(db, id, reqs);
    });
    await audit(
      req.auth.user,
      "catalog.service_edited",
      { type: "catalog_service", id },
      { requirements: reqs.length },
      clientIp(req),
    );
    return { ok: true };
  }

  // Publish a draft: it becomes the active version; the previous active version of the same service is retired
  // (packages that pinned it keep it until they move to the new one).
  @Post("services/:id/publish")
  @Roles("admin", "soc_lead")
  async publishService(@Param("id") id: string, @Req() req: AuthedRequest) {
    await tx(async (db) => {
      const s = (
        await db.query<{ status: string; family_id: string }>(
          "SELECT status, family_id FROM catalog_services WHERE id = $1 FOR UPDATE",
          [uuid(id)],
        )
      ).rows[0];
      if (!s) throw new NotFoundException();
      if (s.status !== "draft")
        throw new ConflictException("Only a draft can be published.");
      const n = (
        await db.query(
          "SELECT 1 FROM catalog_requirements WHERE service_id = $1",
          [id],
        )
      ).rowCount;
      if (!n)
        throw new BadRequestException(
          "A service needs at least one requirement.",
        );
      await db.query(
        "UPDATE catalog_services SET status = 'retired', updated_at = NOW() WHERE family_id = $1 AND status = 'active'",
        [s.family_id],
      );
      await db.query(
        "UPDATE catalog_services SET status = 'active', updated_at = NOW() WHERE id = $1",
        [id],
      );
    });
    await audit(
      req.auth.user,
      "catalog.service_published",
      { type: "catalog_service", id },
      {},
      clientIp(req),
    );
    return { ok: true };
  }

  // A new draft version from any version: same requirement keys, so agreements can follow it.
  @Post("services/:id/new-version")
  @Roles("admin", "soc_lead")
  async newServiceVersion(@Param("id") id: string, @Req() req: AuthedRequest) {
    const created = await tx(async (db) => {
      const s = (
        await db.query<{
          family_id: string;
          name: string;
          category: string | null;
          description: string | null;
        }>(
          "SELECT family_id, name, category, description FROM catalog_services WHERE id = $1",
          [uuid(id)],
        )
      ).rows[0];
      if (!s) throw new NotFoundException();
      if (
        (
          await db.query(
            "SELECT 1 FROM catalog_services WHERE family_id = $1 AND status = 'draft'",
            [s.family_id],
          )
        ).rowCount
      )
        throw new ConflictException(
          "This service already has a draft version.",
        );
      const v = (
        await db.query<{ v: number }>(
          "SELECT max(version) AS v FROM catalog_services WHERE family_id = $1",
          [s.family_id],
        )
      ).rows[0].v;
      const n = (
        await db.query<{ id: string }>(
          `INSERT INTO catalog_services (family_id, version, name, category, description, created_by)
           VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
          [
            s.family_id,
            v + 1,
            s.name,
            s.category,
            s.description,
            req.auth.user.id,
          ],
        )
      ).rows[0].id;
      await db.query(
        `INSERT INTO catalog_requirements (service_id, key, position, kind, name, params, contractual)
         SELECT $2, key, position, kind, name, params, contractual FROM catalog_requirements WHERE service_id = $1`,
        [id, n],
      );
      return n;
    });
    await audit(
      req.auth.user,
      "catalog.service_version",
      { type: "catalog_service", id: created },
      { from: id },
      clientIp(req),
    );
    return { id: created };
  }

  @Post("services/:id/retire")
  @Roles("admin", "soc_lead")
  async retireService(@Param("id") id: string, @Req() req: AuthedRequest) {
    const r = await one(
      "UPDATE catalog_services SET status = 'retired', updated_at = NOW() WHERE id = $1 AND status = 'active' RETURNING id",
      [uuid(id)],
    );
    if (!r)
      throw new ConflictException("Only an active version can be retired.");
    await audit(
      req.auth.user,
      "catalog.service_retired",
      { type: "catalog_service", id },
      {},
      clientIp(req),
    );
    return { ok: true };
  }

  // --- Packages -------------------------------------------------------------------------------------------
  @Get("packages")
  async packages() {
    const rows = await query<{ id: string }>(
      `SELECT p.id, p.family_id, p.name, p.version, p.description, p.status, p.created_at,
         (SELECT count(*)::int FROM service_agreements a WHERE a.package_id = p.id AND a.status = 'active') AS customers
       FROM service_packages p ORDER BY lower(p.name), p.version DESC`,
    );
    const links = await query<{ package_id: string }>(
      `SELECT ps.package_id, ps.position, s.id, s.name, s.version, s.status, s.category
       FROM package_services ps JOIN catalog_services s ON s.id = ps.service_id ORDER BY ps.position`,
    );
    return rows.map((p) => ({
      ...p,
      services: links.filter((l) => l.package_id === p.id),
    }));
  }

  @Post("packages")
  @Roles("admin", "soc_lead")
  async createPackage(@Body() body: Body, @Req() req: AuthedRequest) {
    const services = await serviceIdsOf(body);
    const id = await tx(async (db) => {
      const p = (
        await db
          .query<{ id: string }>(
            `INSERT INTO service_packages (name, description, status, family_id) VALUES ($1, $2, 'draft', gen_random_uuid())
           RETURNING id`,
            [
              reqText(body, "name", 120),
              text(body, "description", { optional: true, max: 2000 }),
            ],
          )
          .catch((e) => {
            if ((e as { code?: string }).code === "23505")
              throw new BadRequestException(
                "A package with this name already exists — make a new version of it instead.",
              );
            throw e;
          })
      ).rows[0].id;
      await writePackageServices(db, p, services);
      return p;
    });
    await audit(
      req.auth.user,
      "catalog.package_created",
      { type: "package", id },
      { name: body.name },
      clientIp(req),
    );
    return { id };
  }

  @Patch("packages/:id")
  @Roles("admin", "soc_lead")
  async editPackage(
    @Param("id") id: string,
    @Body() body: Body,
    @Req() req: AuthedRequest,
  ) {
    const services = await serviceIdsOf(body);
    await tx(async (db) => {
      const p = (
        await db.query<{ status: string }>(
          "SELECT status FROM service_packages WHERE id = $1 FOR UPDATE",
          [uuid(id)],
        )
      ).rows[0];
      if (!p) throw new NotFoundException();
      if (p.status !== "draft") throw statusError("package version", p.status);
      await db.query(
        "UPDATE service_packages SET description = $2, updated_at = NOW() WHERE id = $1",
        [id, text(body, "description", { optional: true, max: 2000 })],
      );
      await db.query("DELETE FROM package_services WHERE package_id = $1", [
        id,
      ]);
      await writePackageServices(db, id, services);
    });
    await audit(
      req.auth.user,
      "catalog.package_edited",
      { type: "package", id },
      { services: services.length },
      clientIp(req),
    );
    return { ok: true };
  }

  @Post("packages/:id/publish")
  @Roles("admin", "soc_lead")
  async publishPackage(@Param("id") id: string, @Req() req: AuthedRequest) {
    await tx(async (db) => {
      const p = (
        await db.query<{ status: string; family_id: string }>(
          "SELECT status, family_id FROM service_packages WHERE id = $1 FOR UPDATE",
          [uuid(id)],
        )
      ).rows[0];
      if (!p) throw new NotFoundException();
      if (p.status !== "draft")
        throw new ConflictException("Only a draft can be published.");
      const draftServices = (
        await db.query(
          `SELECT 1 FROM package_services ps JOIN catalog_services s ON s.id = ps.service_id
           WHERE ps.package_id = $1 AND s.status = 'draft'`,
          [id],
        )
      ).rowCount;
      if (draftServices)
        throw new BadRequestException("Publish its draft services first.");
      if (
        !(
          await db.query(
            "SELECT 1 FROM package_services WHERE package_id = $1",
            [id],
          )
        ).rowCount
      )
        throw new BadRequestException("A package needs at least one service.");
      await db.query(
        "UPDATE service_packages SET status = 'retired', updated_at = NOW() WHERE family_id = $1 AND status = 'active'",
        [p.family_id],
      );
      await db.query(
        "UPDATE service_packages SET status = 'active', updated_at = NOW() WHERE id = $1",
        [id],
      );
    });
    await audit(
      req.auth.user,
      "catalog.package_published",
      { type: "package", id },
      {},
      clientIp(req),
    );
    return { ok: true };
  }

  @Post("packages/:id/new-version")
  @Roles("admin", "soc_lead")
  async newPackageVersion(@Param("id") id: string, @Req() req: AuthedRequest) {
    const created = await tx(async (db) => {
      const p = (
        await db.query<{
          family_id: string;
          name: string;
          description: string | null;
        }>(
          "SELECT family_id, name, description FROM service_packages WHERE id = $1",
          [uuid(id)],
        )
      ).rows[0];
      if (!p) throw new NotFoundException();
      if (
        (
          await db.query(
            "SELECT 1 FROM service_packages WHERE family_id = $1 AND status = 'draft'",
            [p.family_id],
          )
        ).rowCount
      )
        throw new ConflictException(
          "This package already has a draft version.",
        );
      const v = (
        await db.query<{ v: number }>(
          "SELECT max(version) AS v FROM service_packages WHERE family_id = $1",
          [p.family_id],
        )
      ).rows[0].v;
      const n = (
        await db.query<{ id: string }>(
          "INSERT INTO service_packages (name, version, description, status, family_id) VALUES ($1, $2, $3, 'draft', $4) RETURNING id",
          [p.name, v + 1, p.description, p.family_id],
        )
      ).rows[0].id;
      await db.query(
        "INSERT INTO package_services (package_id, service_id, position) SELECT $2, service_id, position FROM package_services WHERE package_id = $1",
        [id, n],
      );
      return n;
    });
    await audit(
      req.auth.user,
      "catalog.package_version",
      { type: "package", id: created },
      { from: id },
      clientIp(req),
    );
    return { id: created };
  }

  @Post("packages/:id/retire")
  @Roles("admin", "soc_lead")
  async retirePackage(@Param("id") id: string, @Req() req: AuthedRequest) {
    const r = await one(
      "UPDATE service_packages SET status = 'retired', updated_at = NOW() WHERE id = $1 AND status = 'active' RETURNING id",
      [uuid(id)],
    );
    if (!r)
      throw new ConflictException("Only an active version can be retired.");
    await audit(
      req.auth.user,
      "catalog.package_retired",
      { type: "package", id },
      {},
      clientIp(req),
    );
    return { ok: true };
  }

  // --- Agreements -----------------------------------------------------------------------------------------
  // Every customer's agreement at a glance: in force, in progress, waiting for whom.
  @Get("agreements")
  agreements() {
    return query(
      `SELECT c.id AS customer_id, c.name AS customer_name, c.status AS customer_status,
         a.id AS active_id, a.version AS active_version, a.effective_from AS active_from, p.name AS package_name, p.version AS package_version,
         o.name AS contract_owner_name,
         n.id AS pending_id, n.version AS pending_version, n.status AS pending_status, n.effective_from AS pending_from,
         n.needs_ops, n.needs_contract, n.ops_at IS NOT NULL AS ops_done, n.contract_at IS NOT NULL AS contract_done
       FROM customers c
       LEFT JOIN service_agreements a ON a.customer_id = c.id AND a.status = 'active'
       LEFT JOIN service_packages p ON p.id = a.package_id
       LEFT JOIN users o ON o.id = a.contract_owner_id
       LEFT JOIN service_agreements n ON n.customer_id = c.id AND n.status IN ('draft', 'submitted', 'approved')
       ORDER BY lower(c.name)`,
    );
  }

  @Get("customers/:id/agreement")
  async customerAgreement(@Param("id") id: string, @Req() req: AuthedRequest) {
    const customer = await one<{ id: string; name: string; timezone: string }>(
      "SELECT id, name, timezone FROM customers WHERE id = $1",
      [uuid(id)],
    );
    if (!customer) throw new NotFoundException();
    const versions = await query<AgreementRow>(
      `${AGREEMENT_SELECT} WHERE a.customer_id = $1 ORDER BY a.version DESC`,
      [customer.id],
    );
    const ids = versions.map((v) => v.id);
    const reqs = ids.length
      ? await query<ReqRow>(
          "SELECT * FROM agreement_requirements WHERE agreement_id = ANY($1) ORDER BY position",
          [ids],
        )
      : [];
    const confirmations = await query(
      `SELECT DISTINCT ON (r.key) r.key, r.confirmed_at, r.reference, r.note, to_char(r.next_review, 'YYYY-MM-DD') AS next_review, u.name AS confirmed_by_name
       FROM requirement_confirmations r LEFT JOIN users u ON u.id = r.confirmed_by
       WHERE r.customer_id = $1 ORDER BY r.key, r.confirmed_at DESC`,
      [customer.id],
    );
    const owners = await query(
      "SELECT id, name, role FROM users WHERE NOT disabled AND role IN ('soc_lead', 'admin') ORDER BY name",
    );
    const withReqs = (v: AgreementRow | undefined) =>
      v
        ? { ...v, requirements: reqs.filter((r) => r.agreement_id === v.id) }
        : null;
    const active = withReqs(versions.find((v) => v.status === "active"));
    const pending = withReqs(
      versions.find((v) =>
        ["draft", "submitted", "approved"].includes(v.status),
      ),
    );
    // What the pending version changes and who may approve it (for the buttons).
    let review = null;
    if (pending) {
      const d = diffAgreement(
        active ? asDiff(active, active.requirements) : null,
        asDiff(pending, pending.requirements),
      );
      const owner = active?.contract_owner_id ?? pending.contract_owner_id;
      const user = { id: req.auth.user.id, role: req.auth.user.role as Role };
      review = {
        ...d,
        canOps: !canApprove({
          as: "ops",
          user,
          authorId: pending.created_by,
          contractOwnerId: owner,
        }),
        canContract: !canApprove({
          as: "contract",
          user,
          authorId: pending.created_by,
          contractOwnerId: owner,
        }),
        contractOwnerId: owner,
      };
    }
    return {
      customer,
      today: todayIn(customer.timezone),
      active,
      pending,
      review,
      history: versions.filter(
        (v) => !["active", "draft", "submitted", "approved"].includes(v.status),
      ),
      confirmations,
      owners,
      kinds: KINDS.map((k) => ({ kind: k, ...KIND_INFO[k] })),
    };
  }

  // Start a new version: a copy of the agreement in force, or (first agreement) a package's requirements, or empty.
  @Post("customers/:id/agreement")
  @Roles("admin", "soc_lead", "engineer")
  async startDraft(
    @Param("id") id: string,
    @Body() body: Body,
    @Req() req: AuthedRequest,
  ) {
    const customerId = uuid(id);
    const packageId =
      typeof body?.packageId === "string" && body.packageId
        ? uuid(body.packageId)
        : null;
    const draft = await tx(async (db) => {
      if (
        !(await db.query("SELECT 1 FROM customers WHERE id = $1", [customerId]))
          .rowCount
      )
        throw new NotFoundException();
      if (
        (
          await db.query(
            "SELECT 1 FROM service_agreements WHERE customer_id = $1 AND status IN ('draft', 'submitted', 'approved')",
            [customerId],
          )
        ).rowCount
      )
        throw new ConflictException(
          "A new version is already in progress — continue or withdraw it.",
        );
      const active = (
        await db.query<AgreementRow>(
          "SELECT * FROM service_agreements WHERE customer_id = $1 AND status = 'active'",
          [customerId],
        )
      ).rows[0];
      const v =
        (
          await db.query<{ v: number | null }>(
            "SELECT max(version) AS v FROM service_agreements WHERE customer_id = $1",
            [customerId],
          )
        ).rows[0].v ?? 0;
      const pkg = packageId ?? active?.package_id ?? null;
      if (
        packageId &&
        !(
          await db.query(
            "SELECT 1 FROM service_packages WHERE id = $1 AND status = 'active'",
            [packageId],
          )
        ).rowCount
      )
        throw new BadRequestException("Choose an active package version.");
      const n = (
        await db.query<{ id: string }>(
          `INSERT INTO service_agreements (customer_id, version, package_id, contract_ref, contract_owner_id, effective_from, effective_to, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
          [
            customerId,
            v + 1,
            pkg,
            active?.contract_ref ?? null,
            active?.contract_owner_id ?? null,
            null,
            active?.effective_to ?? null,
            req.auth.user.id,
          ],
        )
      ).rows[0].id;
      if (active && !packageId)
        await db.query(
          `INSERT INTO agreement_requirements (agreement_id, key, service_id, service_name, origin, kind, name, params, contractual, scope, position)
           SELECT $2, key, service_id, service_name, origin, kind, name, params, contractual, scope, position
           FROM agreement_requirements WHERE agreement_id = $1`,
          [active.id, n],
        );
      else if (pkg) {
        await db.query(
          `INSERT INTO agreement_requirements (agreement_id, key, service_id, service_name, origin, kind, name, params, contractual, position)
           SELECT $2, r.key, s.id, s.name, 'package', r.kind, r.name, r.params, r.contractual,
             row_number() OVER (ORDER BY ps.position, r.position)
           FROM package_services ps JOIN catalog_services s ON s.id = ps.service_id
           JOIN catalog_requirements r ON r.service_id = s.id WHERE ps.package_id = $1`,
          [pkg, n],
        );
        // Moving to another package keeps the add-ons and custom requirements of the agreement in force.
        if (active)
          await db.query(
            `INSERT INTO agreement_requirements (agreement_id, key, service_id, service_name, origin, kind, name, params, contractual, scope, position)
             SELECT $2, key, service_id, service_name, origin, kind, name, params, contractual, scope, position + 1000
             FROM agreement_requirements WHERE agreement_id = $1 AND origin <> 'package'
             ON CONFLICT (agreement_id, key) DO NOTHING`,
            [active.id, n],
          );
      }
      return n;
    });
    await audit(
      req.auth.user,
      "agreement.draft",
      { type: "service_agreement", id: draft },
      { customerId, packageId },
      clientIp(req),
    );
    return { id: draft };
  }

  // Edit a draft: header and the full requirement list (package, add-on and custom requirements).
  @Patch("agreements/:id")
  @Roles("admin", "soc_lead", "engineer")
  async editDraft(
    @Param("id") id: string,
    @Body() body: Body,
    @Req() req: AuthedRequest,
  ) {
    const list = body.requirements;
    if (!Array.isArray(list) || list.length > 200)
      throw new BadRequestException(
        "requirements must be a list (at most 200).",
      );
    const reqs = list.map((r, i) => {
      const x = (r ?? {}) as Body;
      const base = requirementsOf({ requirements: [x] })[0];
      const origin =
        x.origin === "package" || x.origin === "addon" ? x.origin : "custom";
      const serviceName =
        text(x, "serviceName", { max: 120 }) ??
        (origin === "custom" ? "Custom requirements" : null);
      if (!serviceName)
        throw new BadRequestException(
          `requirement ${i + 1}: serviceName is required.`,
        );
      const serviceId =
        typeof x.serviceId === "string" && x.serviceId
          ? uuid(x.serviceId)
          : null;
      return {
        ...base,
        origin,
        serviceName,
        serviceId,
        scope: scopeOf(x.scope),
        position: i,
      };
    });
    const keys = new Set(reqs.map((r) => r.key));
    if (keys.size !== reqs.length)
      throw new BadRequestException("Two requirements have the same key.");
    const ownerId =
      typeof body.contractOwnerId === "string" && body.contractOwnerId
        ? uuid(body.contractOwnerId)
        : null;
    const from = dateOf(body.effectiveFrom, "effectiveFrom");
    const to = dateOf(body.effectiveTo, "effectiveTo");
    if (from && to && to < from)
      throw new BadRequestException("effectiveTo is before effectiveFrom.");
    await tx(async (db) => {
      const a = (
        await db.query<{ status: string }>(
          "SELECT status FROM service_agreements WHERE id = $1 FOR UPDATE",
          [uuid(id)],
        )
      ).rows[0];
      if (!a) throw new NotFoundException();
      if (a.status !== "draft")
        throw statusError("agreement version", a.status);
      if (
        ownerId &&
        !(
          await db.query(
            "SELECT 1 FROM users WHERE id = $1 AND NOT disabled AND role IN ('soc_lead', 'admin')",
            [ownerId],
          )
        ).rowCount
      )
        throw new BadRequestException(
          "The contract owner must be an active SOC Lead or Admin.",
        );
      await db.query(
        `UPDATE service_agreements SET contract_ref = $2, contract_owner_id = $3, effective_from = $4, effective_to = $5,
           updated_at = NOW() WHERE id = $1`,
        [
          id,
          text(body, "contractRef", { optional: true, max: 120 }),
          ownerId,
          from,
          to,
        ],
      );
      await db.query(
        "DELETE FROM agreement_requirements WHERE agreement_id = $1",
        [id],
      );
      for (const r of reqs)
        await db.query(
          `INSERT INTO agreement_requirements (agreement_id, key, service_id, service_name, origin, kind, name, params, contractual, scope, position)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
          [
            id,
            r.key,
            r.serviceId,
            r.serviceName,
            r.origin,
            r.kind,
            r.name,
            JSON.stringify(r.params),
            r.contractual,
            JSON.stringify(r.scope),
            r.position,
          ],
        );
    });
    await audit(
      req.auth.user,
      "agreement.edited",
      { type: "service_agreement", id },
      { requirements: reqs.length },
      clientIp(req),
    );
    return { ok: true };
  }

  // Submit for approval: what changed decides who approves it.
  @Post("agreements/:id/submit")
  @Roles("admin", "soc_lead", "engineer")
  async submit(
    @Param("id") id: string,
    @Body() body: Body,
    @Req() req: AuthedRequest,
  ) {
    const reason = reqText(body, "reason", 1000);
    if (reason.trim().length < 5)
      throw new BadRequestException("Say why (at least 5 characters).");
    const r = await tx(async (db) => {
      const a = (
        await db.query<AgreementRow>(
          "SELECT * FROM service_agreements WHERE id = $1 FOR UPDATE",
          [uuid(id)],
        )
      ).rows[0];
      if (!a) throw new NotFoundException();
      if (a.status !== "draft")
        throw new ConflictException("Only a draft can be submitted.");
      const reqs = (
        await db.query<ReqRow>(
          "SELECT * FROM agreement_requirements WHERE agreement_id = $1",
          [id],
        )
      ).rows;
      if (!reqs.length)
        throw new BadRequestException(
          "An agreement needs at least one requirement.",
        );
      const active = (
        await db.query<AgreementRow>(
          "SELECT * FROM service_agreements WHERE customer_id = $1 AND status = 'active'",
          [a.customer_id],
        )
      ).rows[0];
      const activeReqs = active
        ? (
            await db.query<ReqRow>(
              "SELECT * FROM agreement_requirements WHERE agreement_id = $1",
              [active.id],
            )
          ).rows
        : [];
      const d = diffAgreement(
        active ? asDiff(active, activeReqs) : null,
        asDiff(a, reqs),
      );
      if (!d.changes.length)
        throw new BadRequestException(
          "Nothing changed compared with the agreement in force.",
        );
      if (
        d.needsContract &&
        !(active?.contract_owner_id ?? a.contract_owner_id)
      )
        throw new BadRequestException(
          "Name the contract owner before submitting a contractual change.",
        );
      await db.query(
        `UPDATE service_agreements SET status = 'submitted', reason = $2, needs_ops = $3, needs_contract = $4,
           submitted_by = $5, submitted_at = NOW(), updated_at = NOW() WHERE id = $1`,
        [id, reason, d.needsOps, d.needsContract, req.auth.user.id],
      );
      return d;
    });
    await audit(
      req.auth.user,
      "agreement.submitted",
      { type: "service_agreement", id },
      { reason, changes: r.changes.map((c) => c.what) },
      clientIp(req),
    );
    return { ok: true, ...r };
  }

  @Post("agreements/:id/approve")
  @Roles("admin", "soc_lead")
  async approve(
    @Param("id") id: string,
    @Body() body: Body,
    @Req() req: AuthedRequest,
  ) {
    const as =
      body?.as === "contract" ? "contract" : body?.as === "ops" ? "ops" : null;
    if (!as) throw new BadRequestException('as must be "ops" or "contract".');
    const out = await tx(async (db) => {
      const a = (
        await db.query<AgreementRow & { timezone: string }>(
          "SELECT a.*, c.timezone FROM service_agreements a JOIN customers c ON c.id = a.customer_id WHERE a.id = $1 FOR UPDATE OF a",
          [uuid(id)],
        )
      ).rows[0];
      if (!a) throw new NotFoundException();
      if (a.status !== "submitted")
        throw new ConflictException(
          "Only a submitted version can be approved.",
        );
      if (as === "ops" && !a.needs_ops)
        throw new BadRequestException(
          "This change needs no operational approval.",
        );
      if (as === "contract" && !a.needs_contract)
        throw new BadRequestException(
          "This change needs no contractual approval.",
        );
      if ((as === "ops" ? a.ops_at : a.contract_at) !== null)
        throw new ConflictException("Already approved.");
      const active = (
        await db.query<{ contract_owner_id: string | null }>(
          "SELECT contract_owner_id FROM service_agreements WHERE customer_id = $1 AND status = 'active'",
          [a.customer_id],
        )
      ).rows[0];
      const no = canApprove({
        as,
        user: { id: req.auth.user.id, role: req.auth.user.role as Role },
        authorId: a.created_by,
        contractOwnerId: active?.contract_owner_id ?? a.contract_owner_id,
      });
      if (no) throw new ForbiddenException(no);
      // The person who submitted it may not approve it either.
      if (a.submitted_by === req.auth.user.id)
        throw new ForbiddenException(
          "Nobody approves their own agreement change.",
        );
      await db.query(
        as === "ops"
          ? "UPDATE service_agreements SET ops_by = $2, ops_at = NOW(), updated_at = NOW() WHERE id = $1"
          : "UPDATE service_agreements SET contract_by = $2, contract_at = NOW(), updated_at = NOW() WHERE id = $1",
        [id, req.auth.user.id],
      );
      const opsDone = !a.needs_ops || as === "ops" || a.ops_at !== null;
      const contractDone =
        !a.needs_contract || as === "contract" || a.contract_at !== null;
      if (!opsDone || !contractDone) return { state: "waiting" };
      await db.query(
        "UPDATE service_agreements SET status = 'approved', updated_at = NOW() WHERE id = $1",
        [id],
      );
      return (await activateIfDue(db, a.customer_id, todayIn(a.timezone)))
        ? { state: "active" }
        : { state: "approved" };
    });
    await audit(
      req.auth.user,
      `agreement.approved_${as}`,
      { type: "service_agreement", id },
      out,
      clientIp(req),
    );
    return { ok: true, ...out };
  }

  @Post("agreements/:id/reject")
  @Roles("admin", "soc_lead")
  async reject(
    @Param("id") id: string,
    @Body() body: Body,
    @Req() req: AuthedRequest,
  ) {
    const note = reqText(body, "note", 1000);
    const r = await one(
      `UPDATE service_agreements SET status = 'rejected', decision_note = $2, updated_at = NOW()
       WHERE id = $1 AND status = 'submitted' AND created_by IS DISTINCT FROM $3 RETURNING id`,
      [uuid(id), note, req.auth.user.id],
    );
    if (!r)
      throw new ConflictException(
        "Only a submitted version someone else wrote can be rejected.",
      );
    await audit(
      req.auth.user,
      "agreement.rejected",
      { type: "service_agreement", id },
      { note },
      clientIp(req),
    );
    return { ok: true };
  }

  // The author (or a lead) withdraws a version that is not yet approved; the agreement in force is untouched.
  @Post("agreements/:id/withdraw")
  @Roles("admin", "soc_lead", "engineer")
  async withdraw(@Param("id") id: string, @Req() req: AuthedRequest) {
    const lead =
      req.auth.user.role === "admin" || req.auth.user.role === "soc_lead";
    const r = await one(
      `UPDATE service_agreements SET status = 'withdrawn', updated_at = NOW()
       WHERE id = $1 AND status IN ('draft', 'submitted') AND ($2 OR created_by = $3) RETURNING id`,
      [uuid(id), lead, req.auth.user.id],
    );
    if (!r)
      throw new ConflictException(
        "Only a draft or submitted version can be withdrawn, by its author or a lead.",
      );
    await audit(
      req.auth.user,
      "agreement.withdrawn",
      { type: "service_agreement", id },
      {},
      clientIp(req),
    );
    return { ok: true };
  }

  // Manual confirmation of a requirement OpsX cannot verify: shown as "Manually confirmed", never as Healthy.
  @Post("customers/:id/confirmations")
  @Roles("admin", "soc_lead")
  async confirm(
    @Param("id") id: string,
    @Body() body: Body,
    @Req() req: AuthedRequest,
  ) {
    const customerId = uuid(id);
    const key = reqText(body, "key", 64);
    const ok = await one(
      `SELECT 1 FROM agreement_requirements r JOIN service_agreements a ON a.id = r.agreement_id
       WHERE a.customer_id = $1 AND a.status = 'active' AND r.key = $2 AND r.kind = 'manual'`,
      [customerId, key],
    );
    if (!ok)
      throw new BadRequestException(
        "Only a not-automatically-verifiable requirement of the agreement in force can be confirmed.",
      );
    const reference = reqText(body, "reference", 300);
    if (reference.trim().length < 3)
      throw new BadRequestException(
        "Give the supporting document or reference.",
      );
    const next = dateOf(body.nextReview, "nextReview");
    await query(
      "INSERT INTO requirement_confirmations (customer_id, key, confirmed_by, reference, note, next_review) VALUES ($1, $2, $3, $4, $5, $6)",
      [
        customerId,
        key,
        req.auth.user.id,
        reference,
        text(body, "note", { optional: true, max: 1000 }),
        next,
      ],
    );
    await audit(
      req.auth.user,
      "agreement.confirmed",
      { type: "customer", id: customerId },
      { key, reference, nextReview: next },
      clientIp(req),
    );
    return { ok: true };
  }
}

// --- helpers ------------------------------------------------------------------------------------------------

interface AgreementRow {
  id: string;
  customer_id: string;
  version: number;
  status: string;
  package_id: string | null;
  contract_ref: string | null;
  contract_owner_id: string | null;
  effective_from: string | null;
  effective_to: string | null;
  needs_ops: boolean;
  needs_contract: boolean;
  ops_at: string | null;
  contract_at: string | null;
  created_by: string | null;
  submitted_by: string | null;
}
interface ReqRow {
  agreement_id: string;
  key: string;
  kind: Kind;
  name: string;
  params: Record<string, unknown>;
  contractual: boolean;
  scope: Record<string, unknown>;
}

const AGREEMENT_SELECT = `SELECT a.id, a.customer_id, a.version, a.status, a.package_id, p.name AS package_name, p.version AS package_version,
  a.contract_ref, a.contract_owner_id, o.name AS contract_owner_name, to_char(a.effective_from, 'YYYY-MM-DD') AS effective_from,
  to_char(a.effective_to, 'YYYY-MM-DD') AS effective_to, a.reason, a.needs_ops, a.needs_contract, a.ops_at, ob.name AS ops_by_name,
  a.contract_at, cb.name AS contract_by_name, a.decision_note, a.created_by, cu.name AS created_by_name, a.created_at,
  a.submitted_by, a.submitted_at, a.activated_at
  FROM service_agreements a LEFT JOIN service_packages p ON p.id = a.package_id LEFT JOIN users o ON o.id = a.contract_owner_id
  LEFT JOIN users ob ON ob.id = a.ops_by LEFT JOIN users cb ON cb.id = a.contract_by LEFT JOIN users cu ON cu.id = a.created_by`;

function asDiff(
  a: AgreementRow,
  reqs: ReqRow[],
): { header: HeaderLike; reqs: ReqLike[] } {
  return {
    header: {
      packageId: a.package_id,
      contractRef: a.contract_ref,
      contractOwnerId: a.contract_owner_id,
      effectiveFrom: a.effective_from
        ? String(a.effective_from).slice(0, 10)
        : null,
      effectiveTo: a.effective_to ? String(a.effective_to).slice(0, 10) : null,
    },
    reqs: reqs.map((r) => ({
      key: r.key,
      kind: r.kind,
      name: r.name,
      params: r.params,
      contractual: r.contractual,
      scope: r.scope,
    })),
  };
}

function dateOf(v: unknown, key: string): string | null {
  if (v === undefined || v === null || v === "") return null;
  if (
    typeof v !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(v) ||
    Number.isNaN(Date.parse(v))
  )
    throw new BadRequestException(`${key} must be a date (YYYY-MM-DD).`);
  return v;
}

async function writeRequirements(
  db: PoolClient,
  serviceId: string,
  reqs: ReqInput[],
) {
  const keys = new Set(reqs.map((r) => r.key));
  if (keys.size !== reqs.length)
    throw new BadRequestException("Two requirements have the same key.");
  for (const [i, r] of reqs.entries())
    await db.query(
      "INSERT INTO catalog_requirements (service_id, key, position, kind, name, params, contractual) VALUES ($1, $2, $3, $4, $5, $6, $7)",
      [
        serviceId,
        r.key,
        i,
        r.kind,
        r.name,
        JSON.stringify(r.params),
        r.contractual,
      ],
    );
}

async function serviceIdsOf(body: Body): Promise<string[]> {
  const ids = body?.serviceIds;
  if (!Array.isArray(ids) || ids.length > 50)
    throw new BadRequestException("serviceIds must be a list (at most 50).");
  const list = [...new Set(ids.map((x) => uuid(String(x))))];
  const found = await query<{ id: string; family_id: string }>(
    "SELECT id, family_id FROM catalog_services WHERE id = ANY($1) AND status <> 'retired'",
    [list],
  );
  if (found.length !== list.length)
    throw new BadRequestException(
      "Every service must exist and not be retired.",
    );
  if (new Set(found.map((f) => f.family_id)).size !== found.length)
    throw new BadRequestException(
      "A package can hold only one version of a service.",
    );
  return list;
}

async function writePackageServices(
  db: PoolClient,
  packageId: string,
  services: string[],
) {
  for (const [i, s] of services.entries())
    await db.query(
      "INSERT INTO package_services (package_id, service_id, position) VALUES ($1, $2, $3)",
      [packageId, s, i],
    );
}
