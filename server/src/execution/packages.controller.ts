import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Post,
  Req,
} from "@nestjs/common";
import { audit, clientIp } from "../audit";
import { one, query, tx } from "../db";
import { AuthedRequest, Roles } from "../auth/guard";
import { uuid } from "../validate";
import { opClass, validateManifest } from "./integrations";
import { setPolicy } from "../workflows/approvals.controller";

// Integration packages (Workflow Studio U6). An admin imports a package; a SOC lead or admin who didn't import it
// approves it (decision 2026-11-08). Approving a version replaces the version approved before. Every change is audited.

const LEAD = ["admin", "soc_lead"] as const;

@Controller("integration-packages")
export class IntegrationPackagesController {
  // The API integration packages (allowed HTTP operations) with their state.
  @Get()
  async list() {
    return query(
      `SELECT p.id, p.key, p.version, p.name, p.status, p.manifest, p.min_role, p.needs_approval, p.created_at, p.approved_at, p.created_by,
         cu.name AS created_by_name, au.name AS approved_by_name
       FROM integration_packages p LEFT JOIN users cu ON cu.id = p.created_by LEFT JOIN users au ON au.id = p.approved_by
       ORDER BY lower(p.name), p.created_at DESC`,
    );
  }

  // Checks a package without saving it (the import screen's "Check").
  @Post("check")
  @Roles("admin")
  check(@Body() body: Record<string, unknown>) {
    const r = validateManifest(parse(body?.manifest));
    return "problems" in r
      ? { ok: false, problems: r.problems }
      : {
          ok: true,
          operations: r.manifest.operations.map((o) => ({
            key: o.key,
            title: o.title,
            method: o.method,
            path: o.path,
            class: opClass(o),
          })),
        };
  }

  // Import an integration package from its manifest; it waits for approval.
  @Post()
  @Roles("admin")
  async create(
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    const r = validateManifest(parse(body?.manifest));
    if ("problems" in r) throw new BadRequestException(r.problems.join(" · "));
    const m = r.manifest;
    try {
      const row = await one<{ id: string }>(
        "INSERT INTO integration_packages (key, version, name, manifest, created_by) VALUES ($1, $2, $3, $4, $5) RETURNING id",
        [m.key, m.version, m.name, JSON.stringify(m), req.auth.user.id],
      );
      await audit(
        req.auth.user,
        "integration_package.imported",
        { type: "integration_package", id: row!.id },
        { key: m.key, version: m.version, operations: m.operations.length },
        clientIp(req),
      );
      return row;
    } catch (e) {
      if ((e as { code?: string }).code === "23505")
        throw new BadRequestException(
          `${m.key} ${m.version} is already imported; raise the version.`,
        );
      throw e;
    }
  }

  // Approve a package. Nobody approves their own.
  @Post(":id/approve")
  @Roles(...LEAD)
  async approve(@Param("id") id: string, @Req() req: AuthedRequest) {
    const p = await one<{
      key: string;
      version: string;
      created_by: string | null;
      manifest: unknown;
    }>(
      "SELECT key, version, created_by, manifest FROM integration_packages WHERE id = $1",
      [uuid(id)],
    );
    if (!p) throw new NotFoundException();
    if (p.created_by === req.auth.user.id)
      throw new ForbiddenException(
        "The person who imported a package can't approve it; another SOC lead or admin does.",
      );
    // Checked again at approval: the rules may have become stricter since it was imported.
    const r = validateManifest(p.manifest);
    if ("problems" in r) throw new BadRequestException(r.problems.join(" · "));
    await tx(async (c) => {
      await c.query(
        "UPDATE integration_packages SET status = 'disabled' WHERE key = $1 AND status = 'approved' AND id <> $2",
        [p.key, id],
      );
      await c.query(
        "UPDATE integration_packages SET status = 'approved', approved_by = $2, approved_at = NOW() WHERE id = $1",
        [id, req.auth.user.id],
      );
    });
    await audit(
      req.auth.user,
      "integration_package.approved",
      { type: "integration_package", id },
      { key: p.key, version: p.version },
      clientIp(req),
    );
    return { ok: true };
  }

  // Set who may use a package and whether each run needs an approval.
  @Post(":id/policy")
  @Roles(...LEAD)
  policy(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    return setPolicy("integration_packages", id, body, req);
  }

  // Switch off a package.
  @Post(":id/disable")
  @Roles(...LEAD)
  async disable(@Param("id") id: string, @Req() req: AuthedRequest) {
    const p = await one<{ key: string }>(
      "UPDATE integration_packages SET status = 'disabled' WHERE id = $1 RETURNING key",
      [uuid(id)],
    );
    if (!p) throw new NotFoundException();
    await audit(
      req.auth.user,
      "integration_package.disabled",
      { type: "integration_package", id },
      { key: p.key },
      clientIp(req),
    );
    return { ok: true };
  }

  // Remove a package that isn't approved.
  @Delete(":id")
  @Roles("admin")
  async remove(@Param("id") id: string, @Req() req: AuthedRequest) {
    const p = await one<{ key: string }>(
      "DELETE FROM integration_packages WHERE id = $1 AND status = 'draft' RETURNING key",
      [uuid(id)],
    );
    if (!p)
      throw new BadRequestException(
        "Only a draft can be deleted; disable an approved package instead.",
      );
    await audit(
      req.auth.user,
      "integration_package.deleted",
      { type: "integration_package", id },
      { key: p.key },
      clientIp(req),
    );
    return { ok: true };
  }
}

function parse(raw: unknown): unknown {
  if (typeof raw === "string") {
    if (raw.length > 512 * 1024)
      throw new BadRequestException("The package is larger than 512 KB.");
    try {
      return JSON.parse(raw);
    } catch (e) {
      throw new BadRequestException(
        `The package isn't valid JSON: ${(e as Error).message}`,
      );
    }
  }
  return raw;
}
