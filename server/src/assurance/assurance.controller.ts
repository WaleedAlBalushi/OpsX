import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  NotFoundException,
  Param,
  Post,
  Req,
} from "@nestjs/common";
import { audit, clientIp } from "../audit";
import { one, query, tx } from "../db";
import { AuthedRequest, Roles } from "../auth/guard";
import { isIndexName, isSourceValue } from "../connectors/splunk-reads";
import { oneOf, req as reqText, uuid } from "../validate";
import { BASELINE_KINDS, BaselineKind, splitSource } from "./baseline";
import { runDiscovery } from "./discovery";

// A latest result older than this means checks are not running, so it no longer counts as current.
const RESULT_STALE_MINUTES = 15;

@Controller()
export class AssuranceController {
  @Post("connections/:id/discover")
  @Roles("admin", "soc_lead", "engineer")
  async discover(@Param("id") id: string, @Req() req: AuthedRequest) {
    const conn = await one<{ kind: string }>(
      "SELECT kind FROM connections WHERE id = $1",
      [uuid(id)],
    );
    if (!conn) throw new NotFoundException();
    if (conn.kind !== "splunk")
      throw new BadRequestException(
        "Discovery is available for Splunk connections only.",
      );
    const run = await runDiscovery(id);
    await audit(
      req.auth.user,
      "connection.discovered",
      { type: "connection", id },
      { status: run.status },
      clientIp(req),
    );
    return run;
  }

  @Get("customers/:id/baseline")
  async baseline(@Param("id") id: string) {
    const customer = await one<{ status: string }>(
      "SELECT status FROM customers WHERE id = $1",
      [uuid(id)],
    );
    if (!customer) throw new NotFoundException();
    const items = await query(
      `SELECT b.id, b.area, b.kind, b.subject, b.expected_value::float8 AS expected_value, b.unit, b.provenance,
         b.provenance_note, b.status, b.version, b.decided_at, u.name AS decided_by, b.created_at, b.updated_at,
         f.observed_at AS observed_at, f.source_time AS source_time, f.source AS source, k.name AS connection_name,
         (SELECT a.expected_value::float8 FROM baseline_items a
           WHERE a.customer_id = b.customer_id AND a.kind = b.kind AND a.subject = b.subject AND a.status = 'approved') AS approved_value
       FROM baseline_items b
       LEFT JOIN users u ON u.id = b.decided_by
       LEFT JOIN discovered_facts f ON f.id = b.fact_id
       LEFT JOIN connections k ON k.id = f.connection_id
       WHERE b.customer_id = $1 AND b.status IN ('proposed', 'approved')
       ORDER BY b.area, b.kind, b.subject`,
      [id],
    );
    const results = await query(
      `SELECT DISTINCT ON (r.baseline_item_id) r.baseline_item_id, r.condition, r.evidence, r.expected, r.actual,
         r.explanation, r.detail, r.source_time, r.evaluated_at,
         r.evaluated_at < NOW() - make_interval(mins => $2) AS evaluation_stale
       FROM assurance_results r JOIN baseline_items b ON b.id = r.baseline_item_id
       WHERE b.customer_id = $1 AND b.status = 'approved'
       ORDER BY r.baseline_item_id, r.evaluated_at DESC`,
      [id, RESULT_STALE_MINUTES],
    );
    return {
      customerStatus: customer.status,
      kinds: BASELINE_KINDS,
      items,
      results,
    };
  }

  // Primary question of the Issues page: what is not Healthy right now, and why?
  @Get("issues")
  async issues() {
    const cols = `i.id, i.title, i.condition, i.evidence, i.explanation, i.detail, i.investigation, i.healthy_streak, i.acknowledged_at, i.opened_at, i.last_seen_at, i.closed_at,
      i.customer_id, c.name AS customer_name, c.status AS customer_status, k.name AS connection_name,
      i.last_seen_at < NOW() - make_interval(mins => ${RESULT_STALE_MINUTES}) AS check_stale`;
    const from = `FROM issues i LEFT JOIN customers c ON c.id = i.customer_id LEFT JOIN connections k ON k.id = i.connection_id`;
    const open = await query(
      `SELECT ${cols} ${from} WHERE i.closed_at IS NULL
       ORDER BY array_position(ARRAY['broken','degraded','unknown']::text[], i.condition::text), i.opened_at`,
    );
    const closed = await query(
      `SELECT ${cols} ${from} WHERE i.closed_at > NOW() - interval '24 hours' ORDER BY i.closed_at DESC LIMIT 100`,
    );
    // An empty list only means "all clear" when checks are actually running.
    const watching = await one<{ checks: number; health: number }>(
      `SELECT
         (SELECT count(DISTINCT baseline_item_id) FROM assurance_results
           WHERE evaluated_at > NOW() - make_interval(mins => $1))::int AS checks,
         (SELECT count(*) FROM discovered_facts
           WHERE kind = 'health_report' AND observed_at > NOW() - make_interval(mins => $1))::int AS health`,
      [RESULT_STALE_MINUTES],
    );
    return { open, closed, watching };
  }

  @Post("baseline/:id/approve")
  @Roles("admin", "soc_lead")
  approve(@Param("id") id: string, @Req() req: AuthedRequest) {
    return this.decideProposal(id, "approved", req);
  }

  @Post("baseline/:id/ignore")
  @Roles("admin", "soc_lead")
  ignore(@Param("id") id: string, @Req() req: AuthedRequest) {
    return this.decideProposal(id, "ignored", req);
  }

  private async decideProposal(
    id: string,
    to: "approved" | "ignored",
    req: AuthedRequest,
  ) {
    const item = await tx(async (db) => {
      const row = (
        await db.query<{
          customer_id: string;
          kind: string;
          subject: string;
          status: string;
          expected_value: string;
          version: number;
        }>(
          "SELECT customer_id, kind, subject, status, expected_value, version FROM baseline_items WHERE id = $1 FOR UPDATE",
          [uuid(id)],
        )
      ).rows[0];
      if (!row) throw new NotFoundException();
      if (row.status !== "proposed")
        throw new ConflictException(
          "Only a proposed item can be approved or ignored.",
        );
      if (to === "approved")
        await db.query(
          `UPDATE baseline_items SET status = 'superseded', updated_at = NOW()
           WHERE customer_id = $1 AND kind = $2 AND subject = $3 AND status = 'approved'`,
          [row.customer_id, row.kind, row.subject],
        );
      await db.query(
        "UPDATE baseline_items SET status = $2, decided_by = $3, decided_at = NOW(), updated_at = NOW() WHERE id = $1",
        [id, to, req.auth.user.id],
      );
      return row;
    });
    await audit(
      req.auth.user,
      `baseline.${to}`,
      { type: "baseline_item", id },
      {
        kind: item.kind,
        subject: item.subject,
        value: Number(item.expected_value),
        version: item.version,
      },
      clientIp(req),
    );
    return { ok: true };
  }

  // For values that cannot be discovered: entered by a person, with where the value comes from.
  @Post("customers/:id/baseline")
  @Roles("admin", "soc_lead")
  async addManual(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    const kind = oneOf(
      body,
      "kind",
      Object.keys(BASELINE_KINDS) as BaselineKind[],
    );
    const subject = reqText(body, "subject", 281);
    const source = splitSource(subject);
    const valid =
      BASELINE_KINDS[kind].subject === "index"
        ? isIndexName(subject)
        : subject.includes("/") &&
          isIndexName(source.index) &&
          isSourceValue(source.value);
    if (!valid)
      throw new BadRequestException(
        BASELINE_KINDS[kind].subject === "index"
          ? "subject must be an index name (letters, digits, _ and -)."
          : "subject must be index/value, e.g. opsx_aster/PCERF-L.",
      );
    const value = Number(body?.value);
    if (!Number.isFinite(value) || value <= 0 || value > 1e9)
      throw new BadRequestException("value must be a positive number.");
    const note = reqText(body, "note", 500);
    const customer = await one("SELECT id FROM customers WHERE id = $1", [
      uuid(id),
    ]);
    if (!customer) throw new NotFoundException();
    const k = BASELINE_KINDS[kind];
    const row = await tx(async (db) => {
      const prev = (
        await db.query<{ version: number }>(
          `SELECT max(version) AS version FROM baseline_items WHERE customer_id = $1 AND kind = $2 AND subject = $3`,
          [id, kind, subject],
        )
      ).rows[0];
      await db.query(
        `UPDATE baseline_items SET status = 'superseded', updated_at = NOW()
         WHERE customer_id = $1 AND kind = $2 AND subject = $3 AND status IN ('approved', 'proposed')`,
        [id, kind, subject],
      );
      return (
        await db.query<{ id: string }>(
          `INSERT INTO baseline_items (customer_id, area, kind, subject, expected_value, unit, provenance, provenance_note,
             status, version, decided_by, decided_at)
           VALUES ($1, $2, $3, $4, $5, $6, 'manual', $7, 'approved', $8, $9, NOW()) RETURNING id`,
          [
            id,
            k.area,
            kind,
            subject,
            value,
            k.unit,
            note,
            (prev?.version ?? 0) + 1,
            req.auth.user.id,
          ],
        )
      ).rows[0];
    });
    await audit(
      req.auth.user,
      "baseline.manual",
      { type: "baseline_item", id: row.id },
      { kind, subject, value, note },
      clientIp(req),
    );
    return row;
  }
}
