import {
  BadRequestException,
  Body,
  ConflictException,
  Query,
  Controller,
  Get,
  NotFoundException,
  Param,
  Post,
  Req,
} from "@nestjs/common";
import { audit, clientIp } from "../audit";
import { one, query, tx } from "../db";
import type { PoolClient } from "pg";
import { AuthedRequest, Roles } from "../auth/guard";
import { isIndexName, isSourceValue } from "../connectors/splunk-reads";
import { oneOf, req as reqText, uuid } from "../validate";
import {
  BASELINE_KINDS,
  BaselineKind,
  isSilenceKind,
  isSensitivity,
  Sensitivity,
  SENSITIVITY,
  SILENCE_KINDS,
  splitSource,
} from "./baseline";
import { runDiscovery } from "./discovery";
import { OWNS_INDEX } from "./customer-resources";
import { RECOVERY_NEEDED_SQL } from "./runner";
import { STALE_MINUTES } from "./states";

// A latest result older than this means checks are not running, so it no longer counts as current.
const RESULT_STALE_MINUTES = STALE_MINUTES;

// An open issue follows its expectation to the new version, so it closes only after verified recovery
// against the new value — never just because the old version was replaced.
async function carryOpenIssue(
  db: PoolClient,
  oldItemId: string | undefined,
  newItemId: string,
): Promise<string | null> {
  if (!oldItemId) return null;
  const r = await db.query<{ id: string }>(
    `UPDATE issues SET baseline_item_id = $2::uuid, key = 'item:' || $3::text
     WHERE key = 'item:' || $1::text AND closed_at IS NULL RETURNING id`,
    [oldItemId, newItemId, newItemId],
  );
  return r.rows[0]?.id ?? null;
}

// Telemetry checks discovery proposes: reporting (silence, with a level) and visibility gaps.
const VISIBILITY_KINDS = [
  ...SILENCE_KINDS,
  "telemetry_volume",
  "telemetry_quality",
  "telemetry_forwarder",
];

type ExceptionChoice = "keep" | "exception";

function exceptionDecision(body: Record<string, unknown>): {
  decision: ExceptionChoice;
  reason: string;
} {
  const decision = oneOf(body, "decision", ["keep", "exception"] as const);
  const reason = reqText(body, "reason", 500).trim();
  if (reason.length < 5)
    throw new BadRequestException("Say why (at least 5 characters).");
  return { decision, reason };
}

// One exception decided inside the caller's transaction: the waiting proposal becomes the approved version at the
// kept level or the exception level, the previous approved version is superseded and its open issue carried over.
async function decideOne(
  db: PoolClient,
  id: string,
  decision: ExceptionChoice,
  reason: string,
  userId: string,
) {
  const p = (
    await db.query<{
      customer_id: string;
      kind: string;
      subject: string;
      sensitivity: Sensitivity;
      exception_level: Sensitivity | null;
      note: string;
    }>(
      `SELECT customer_id, kind, subject, sensitivity, exception_level, provenance_note AS note
       FROM baseline_items WHERE id = $1 AND status = 'proposed' FOR UPDATE`,
      [id],
    )
  ).rows[0];
  if (!p)
    throw new ConflictException(
      "Only a waiting proposal can be decided. Reload: one was already decided or changed.",
    );
  if (!p.exception_level)
    throw new BadRequestException("This proposal does not need an exception.");
  const level = decision === "keep" ? p.sensitivity : p.exception_level;
  const max = SENSITIVITY[level].maxMinutes!;
  const previous = (
    await db.query<{ id: string }>(
      `UPDATE baseline_items SET status = 'superseded', updated_at = NOW()
       WHERE customer_id = $1 AND kind = $2 AND subject = $3 AND status = 'approved' RETURNING id`,
      [p.customer_id, p.kind, p.subject],
    )
  ).rows[0];
  await carryOpenIssue(db, previous?.id, id);
  const note =
    decision === "keep"
      ? `${p.note} Decision: keep ${SENSITIVITY[p.sensitivity].label} — ${reason}`
      : `${p.note} Decision: exception approved, ${SENSITIVITY[level].label} — ${reason}`;
  await db.query(
    `UPDATE baseline_items SET status = 'approved', sensitivity = $2, expected_value = $3, provenance_note = $4,
       late_minutes = CASE WHEN late_minutes < $3 THEN late_minutes END, exception_level = NULL,
       decided_by = $5, decided_at = NOW(), updated_at = NOW() WHERE id = $1`,
    [id, level, max, note, userId],
  );
  return {
    id,
    kind: p.kind,
    subject: p.subject,
    sensitivity: p.sensitivity,
    level,
  };
}

async function auditException(
  req: AuthedRequest,
  item: Awaited<ReturnType<typeof decideOne>>,
  decision: ExceptionChoice,
  reason: string,
) {
  await audit(
    req.auth.user,
    decision === "keep" ? "baseline.level_kept" : "baseline.exception_approved",
    { type: "baseline_item", id: item.id },
    {
      kind: item.kind,
      subject: item.subject,
      from: item.sensitivity,
      to: item.level,
      reason,
    },
    clientIp(req),
  );
}

@Controller()
export class AssuranceController {
  // Run discovery on one Splunk connection now (it also runs every 6 hours).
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

  // A customer's baseline: approved, proposed and ignored expectations with their latest result.
  @Get("customers/:id/baseline")
  async baseline(@Param("id") id: string) {
    const customer = await one<{ status: string }>(
      "SELECT status FROM customers WHERE id = $1",
      [uuid(id)],
    );
    if (!customer) throw new NotFoundException();
    const items = await query(
      `SELECT b.id, b.area, b.kind, b.subject, b.expected_value::float8 AS expected_value, b.unit, b.provenance,
         b.provenance_note, b.status, b.version, b.sensitivity, b.late_minutes::float8 AS late_minutes, b.decided_at, u.name AS decided_by, b.created_at, b.updated_at,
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
    const cols = `i.id, i.title, i.condition, i.evidence, i.explanation, i.detail, i.investigation, i.healthy_streak, ${RECOVERY_NEEDED_SQL} AS recovery_needed, i.acknowledged_at, i.opened_at, i.last_seen_at, i.closed_at,
      i.customer_id, c.name AS customer_name, c.status AS customer_status, k.name AS connection_name,
      COALESCE(b.kind, CASE WHEN i.key LIKE 'aws:%' THEN 'aws' END) AS kind, b.subject, b.expected_value::float8 AS expected_value, b.late_minutes::float8 AS late_minutes, i.situation_id,
      i.last_seen_at < NOW() - make_interval(mins => ${RESULT_STALE_MINUTES}) AS check_stale`;
    const from = `FROM issues i LEFT JOIN customers c ON c.id = i.customer_id LEFT JOIN connections k ON k.id = i.connection_id
      LEFT JOIN baseline_items b ON b.id = i.baseline_item_id`;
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

  // Telemetry checks (reporting levels, volume, data quality, forwarders) waiting for approval — all customers or one.
  // Approved expectations whose configured value changed (e.g. an allowance): the approved value stays until someone
  // decides. Moved here from Change Approval: it is a baseline decision, not a change request.
  @Get("baseline/changed")
  async changedExpectations() {
    return query(
      `SELECT b.id, b.customer_id, c.name AS customer_name, b.kind, b.subject, b.expected_value::float8 AS value, b.unit,
         (SELECT a.expected_value::float8 FROM baseline_items a
           WHERE a.customer_id = b.customer_id AND a.kind = b.kind AND a.subject = b.subject AND a.status = 'approved') AS approved_value
       FROM baseline_items b JOIN customers c ON c.id = b.customer_id
       WHERE b.status = 'proposed' AND EXISTS (SELECT 1 FROM baseline_items a
           WHERE a.customer_id = b.customer_id AND a.kind = b.kind AND a.subject = b.subject AND a.status = 'approved')
       ORDER BY lower(c.name), b.kind, b.subject`,
    );
  }

  // Proposed checks that would close a visibility gap (log types, volume, quality, forwarders), by customer.
  @Get("baseline/visibility")
  visibilityProposals(@Query("customerId") customerId?: string) {
    return query(
      `SELECT b.id, b.customer_id, c.name AS customer_name, b.kind, b.subject, b.expected_value::float8 AS value,
         b.unit, b.provenance_note AS note, b.sensitivity, b.exception_level
       FROM baseline_items b JOIN customers c ON c.id = b.customer_id
       WHERE b.status = 'proposed' AND b.kind = ANY($1) AND ($2::uuid IS NULL OR b.customer_id = $2)
       ORDER BY lower(c.name), b.kind, b.subject`,
      [VISIBILITY_KINDS, customerId ? uuid(customerId) : null],
    );
  }

  // Approves every waiting visibility check in one go; each one is approved, versioned and audited
  // exactly like a single approval.
  @Post("baseline/visibility/approve")
  @Roles("admin", "soc_lead")
  async approveVisibility(
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    const customerId =
      typeof body?.customerId === "string" && body.customerId
        ? uuid(body.customerId)
        : null;
    const rows = await query<{ id: string }>(
      `SELECT id FROM baseline_items WHERE status = 'proposed' AND kind = ANY($1) AND exception_level IS NULL
         AND ($2::uuid IS NULL OR customer_id = $2) ORDER BY created_at`,
      [VISIBILITY_KINDS, customerId],
    );
    let approved = 0;
    for (const r of rows) {
      try {
        await this.decideProposal(r.id, "approved", req);
        approved++;
      } catch (e) {
        // Decided by someone else meanwhile: skip it, approve the rest.
        if (!(e instanceof ConflictException)) throw e;
      }
    }
    // Exceptions are never approved in bulk: a person decides each one.
    const exceptions = await one<{ n: number }>(
      `SELECT count(*)::int AS n FROM baseline_items WHERE status = 'proposed' AND kind = ANY($1)
         AND exception_level IS NOT NULL AND ($2::uuid IS NULL OR customer_id = $2)`,
      [VISIBILITY_KINDS, customerId],
    );
    return { approved, exceptionsWaiting: exceptions?.n ?? 0 };
  }

  // A reporting proposal whose normal pauses do not fit its device level: keep the level (the device must meet it),
  // or approve the documented exception (the level its rhythm fits). A reason is required either way.
  @Post("baseline/:id/exception")
  @Roles("admin", "soc_lead", "engineer")
  async decideException(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    const { decision, reason } = exceptionDecision(body);
    const item = await tx((db) =>
      decideOne(db, uuid(id), decision, reason, req.auth.user.id),
    );
    await auditException(req, item, decision, reason);
    return { ok: true, level: item.level };
  }

  // Several exceptions with one decision and one reason (e.g. a lab replay): all or none, each one versioned and
  // audited on its own, each keeping or taking its own levels.
  @Post("baseline/exceptions")
  @Roles("admin", "soc_lead", "engineer")
  async decideExceptions(
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    const { decision, reason } = exceptionDecision(body);
    if (
      !Array.isArray(body.ids) ||
      body.ids.length === 0 ||
      body.ids.length > 500 ||
      !body.ids.every((x) => typeof x === "string")
    )
      throw new BadRequestException("Pick between 1 and 500 proposals.");
    const ids = [...new Set((body.ids as string[]).map(uuid))];
    const items = await tx(async (db) => {
      const out = [];
      for (const id of ids)
        out.push(await decideOne(db, id, decision, reason, req.auth.user.id));
      return out;
    });
    for (const item of items) await auditException(req, item, decision, reason);
    return { ok: true, decided: items.length };
  }

  // A source's reporting level, changed by an engineer: a new approved version with the reason, the old one kept
  // as history, an open issue carried to the new version. "not_watched" keeps it on screen but stops the check.
  @Post("baseline/:id/level")
  @Roles("admin", "soc_lead", "engineer")
  async setLevel(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    const level = body?.level;
    if (!isSensitivity(level))
      throw new BadRequestException(
        `level must be one of: ${Object.keys(SENSITIVITY).join(", ")}.`,
      );
    const reason = reqText(body, "reason", 500);
    if (reason.trim().length < 5)
      throw new BadRequestException(
        "Say why the level changes (at least 5 characters).",
      );
    const role = body?.role;
    if (role !== undefined && role !== "security" && role !== "health")
      throw new BadRequestException("role must be security or health.");
    const row = await tx(async (db) => {
      const cur = (
        await db.query<{
          id: string;
          customer_id: string;
          area: string;
          kind: string;
          subject: string;
          value: number;
          unit: string;
          sensitivity: string | null;
          late: number | null;
          fact_id: string | null;
          log_role: string | null;
          log_pattern: string | null;
        }>(
          `SELECT id, customer_id, area, kind, subject, expected_value::float8 AS value, unit, sensitivity,
             late_minutes::float8 AS late, fact_id, log_role, log_pattern
           FROM baseline_items WHERE id = $1 AND status = 'approved' FOR UPDATE`,
          [uuid(id)],
        )
      ).rows[0];
      if (!cur) throw new NotFoundException("No approved check with this id.");
      if (!isSilenceKind(cur.kind))
        throw new BadRequestException(
          "Levels apply to reporting checks (index, host, sourcetype).",
        );
      const newRole =
        cur.kind === "telemetry_logtype" ? (role ?? cur.log_role) : null;
      if (role !== undefined && cur.kind !== "telemetry_logtype")
        throw new BadRequestException(
          "A role applies to expected log types only.",
        );
      if (cur.sensitivity === level && newRole === cur.log_role)
        throw new BadRequestException(
          `It is already ${SENSITIVITY[level].label}.`,
        );
      const max = SENSITIVITY[level].maxMinutes;
      // Not watched keeps the last limit as a record; the check itself stops. A regular batch keeps its longer
      // limit (1.5 × its normal gap) when the level asks for less.
      const value =
        max === null
          ? cur.value
          : cur.log_pattern === "regular" || cur.log_pattern === "manual"
            ? Math.max(max, cur.value)
            : max;
      const late =
        cur.late !== null && max !== null && cur.late < value ? cur.late : null;
      const version = (
        await db.query<{ v: number }>(
          "SELECT max(version) AS v FROM baseline_items WHERE customer_id = $1 AND kind = $2 AND subject = $3",
          [cur.customer_id, cur.kind, cur.subject],
        )
      ).rows[0].v;
      await db.query(
        `UPDATE baseline_items SET status = 'superseded', updated_at = NOW()
         WHERE customer_id = $1 AND kind = $2 AND subject = $3 AND status IN ('approved', 'proposed')`,
        [cur.customer_id, cur.kind, cur.subject],
      );
      const created = (
        await db.query<{ id: string }>(
          `INSERT INTO baseline_items (customer_id, area, kind, subject, expected_value, unit, provenance, provenance_note,
             fact_id, status, version, decided_by, decided_at, sensitivity, late_minutes, log_role, log_pattern)
           VALUES ($1, $2, $3, $4, $5, $6, 'manual', $7, $8, 'approved', $9, $10, NOW(), $11, $12, $13, $14) RETURNING id`,
          [
            cur.customer_id,
            cur.area,
            cur.kind,
            cur.subject,
            value,
            cur.unit,
            `${cur.sensitivity === level ? `Role ${newRole}` : `Level ${SENSITIVITY[level].label}`}: ${reason.trim()}`,
            cur.fact_id,
            version + 1,
            req.auth.user.id,
            level,
            late !== null && late < value ? late : null,
            newRole,
            cur.log_pattern,
          ],
        )
      ).rows[0];
      const carried = await carryOpenIssue(db, cur.id, created.id);
      return {
        id: created.id,
        from: cur.sensitivity,
        kind: cur.kind,
        subject: cur.subject,
        carried,
        roleFrom: cur.log_role,
        role: newRole,
      };
    });
    await audit(
      req.auth.user,
      "baseline.level",
      { type: "baseline_item", id: row.id },
      {
        kind: row.kind,
        subject: row.subject,
        from: row.from,
        to: level,
        ...(row.role !== row.roleFrom
          ? { roleFrom: row.roleFrom, role: row.role }
          : {}),
        reason,
      },
      clientIp(req),
    );
    if (row.carried)
      await audit(
        req.auth.user,
        "issue.expectation_changed",
        { type: "issue", id: row.carried },
        { kind: row.kind, from: row.from, to: level, note: reason },
        clientIp(req),
      );
    return { ok: true, id: row.id };
  }

  // Every version of one check (who, when, why, value, level), newest first.
  @Get("baseline/:id/history")
  async history(@Param("id") id: string) {
    const item = await one<{
      customer_id: string;
      kind: string;
      subject: string;
    }>("SELECT customer_id, kind, subject FROM baseline_items WHERE id = $1", [
      uuid(id),
    ]);
    if (!item) throw new NotFoundException();
    return query(
      `SELECT b.id, b.version, b.status::text AS status, b.expected_value::float8 AS value, b.sensitivity,
         b.late_minutes::float8 AS late_minutes, b.provenance::text AS provenance, b.provenance_note AS note,
         b.decided_at, u.name AS decided_by
       FROM baseline_items b LEFT JOIN users u ON u.id = b.decided_by
       WHERE b.customer_id = $1 AND b.kind = $2 AND b.subject = $3 AND b.status IN ('approved', 'superseded')
       ORDER BY b.version DESC, b.created_at DESC LIMIT 50`,
      [item.customer_id, item.kind, item.subject],
    );
  }

  // Approve a proposed expectation: it becomes the baseline, the earlier version is kept as superseded.
  @Post("baseline/:id/approve")
  @Roles("admin", "soc_lead")
  approve(@Param("id") id: string, @Req() req: AuthedRequest) {
    return this.decideProposal(id, "approved", req);
  }

  // Ignore a proposed expectation. It isn't proposed again unless its value changes.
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
      let previous: { id: string; value: number } | undefined;
      let carried: string | null = null;
      if (to === "approved") {
        previous = (
          await db.query<{ id: string; value: number }>(
            `UPDATE baseline_items SET status = 'superseded', updated_at = NOW()
             WHERE customer_id = $1 AND kind = $2 AND subject = $3 AND status = 'approved'
             RETURNING id, expected_value::float8 AS value`,
            [row.customer_id, row.kind, row.subject],
          )
        ).rows[0];
        carried = await carryOpenIssue(db, previous?.id, id);
      }
      await db.query(
        "UPDATE baseline_items SET status = $2, decided_by = $3, decided_at = NOW(), updated_at = NOW() WHERE id = $1",
        [id, to, req.auth.user.id],
      );
      return { ...row, previous, carried };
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
    if (item.carried)
      await audit(
        req.auth.user,
        "issue.expectation_changed",
        { type: "issue", id: item.carried },
        {
          kind: item.kind,
          from: item.previous?.value ?? null,
          to: Number(item.expected_value),
          note: "approved proposal",
        },
        clientIp(req),
      );
    return { ok: true };
  }

  // Licence allowances of one customer: the current limit per index, every earlier version (who, when,
  // why) and the customer's indexes that have no allowance yet. Editing goes through POST customers/:id/baseline.
  @Get("customers/:id/allowances")
  async allowances(@Param("id") id: string) {
    const customer = await one<{ id: string; name: string; timezone: string }>(
      "SELECT id, name, timezone FROM customers WHERE id = $1",
      [uuid(id)],
    );
    if (!customer) throw new NotFoundException();
    const versions = await query<{
      id: string;
      index: string;
      value: number;
      status: string;
      version: number;
      provenance: string;
      note: string | null;
      decided_at: string | null;
      decided_by: string | null;
    }>(
      `SELECT b.id, b.subject AS index, b.expected_value::float8 AS value, b.status::text AS status, b.version,
         b.provenance::text AS provenance, b.provenance_note AS note, b.decided_at, u.name AS decided_by
       FROM baseline_items b LEFT JOIN users u ON u.id = b.decided_by
       WHERE b.customer_id = $1 AND b.kind = 'ingestion_allowance' AND b.status IN ('approved', 'superseded', 'proposed')
       ORDER BY b.subject, b.version DESC, b.created_at DESC`,
      [customer.id],
    );
    const indexes = await query<{ index: string }>(
      `SELECT DISTINCT f.subject AS index FROM discovered_facts f JOIN connections k ON k.id = f.connection_id
       WHERE ${OWNS_INDEX("f.subject", "$1")} AND f.kind IN ('index_activity', 'index_config') AND f.subject !~ '^_' ORDER BY 1`,
      [customer.id],
    );
    return {
      customer,
      current: versions.filter((v) => v.status === "approved"),
      proposed: versions.filter((v) => v.status === "proposed"),
      history: versions.filter((v) => v.status === "superseded"),
      indexes: indexes.map((x) => x.index),
    };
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
    const shape = BASELINE_KINDS[kind].subject;
    const valid =
      shape === "customer"
        ? subject === "customer"
        : shape === "index"
        ? isIndexName(subject)
        : shape === "forwarder"
          ? isSourceValue(subject) && !subject.includes("/")
          : subject.includes("/") &&
            isIndexName(source.index) &&
            isSourceValue(source.value) &&
            (kind !== "telemetry_logtype" ||
              /^[^|]+\|[^|]+$/.test(source.value));
    if (!valid)
      throw new BadRequestException(
        shape === "customer"
          ? 'subject must be "customer".'
          : shape === "index"
          ? "subject must be an index name (letters, digits, _ and -)."
          : shape === "forwarder"
            ? "subject must be the forwarder's host name."
            : kind === "telemetry_logtype"
              ? "subject must be index/host|sourcetype, e.g. opsx_lab/fw01|pan:traffic."
              : "subject must be index/value, e.g. opsx_aster/PCERF-L.",
      );
    const value = Number(body?.value);
    if (!Number.isFinite(value) || value <= 0 || value > 1e9)
      throw new BadRequestException("value must be a positive number.");
    const note = reqText(body, "note", 500);
    const logRole =
      kind === "telemetry_logtype"
        ? body?.role === "health"
          ? "health"
          : "security"
        : null;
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
      const previous = (
        await db.query<{ id: string; value: number; old_status: string }>(
          `UPDATE baseline_items b SET status = 'superseded', updated_at = NOW()
           FROM (SELECT id, status AS old_status FROM baseline_items
                 WHERE customer_id = $1 AND kind = $2 AND subject = $3 AND status IN ('approved', 'proposed')) o
           WHERE b.id = o.id RETURNING b.id, b.expected_value::float8 AS value, o.old_status::text AS old_status`,
          [id, kind, subject],
        )
      ).rows.find((r) => r.old_status === "approved");
      const created = (
        await db.query<{ id: string }>(
          `INSERT INTO baseline_items (customer_id, area, kind, subject, expected_value, unit, provenance, provenance_note,
             status, version, decided_by, decided_at, log_role, log_pattern)
           VALUES ($1, $2, $3, $4, $5, $6, 'manual', $7, 'approved', $8, $9, NOW(), $10, $11) RETURNING id`,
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
            logRole,
            logRole ? "manual" : null,
          ],
        )
      ).rows[0];
      const carried = await carryOpenIssue(db, previous?.id, created.id);
      return { id: created.id, previous, carried };
    });
    await audit(
      req.auth.user,
      "baseline.manual",
      { type: "baseline_item", id: row.id },
      { kind, subject, value, note },
      clientIp(req),
    );
    if (row.carried)
      await audit(
        req.auth.user,
        "issue.expectation_changed",
        { type: "issue", id: row.carried },
        { kind, from: row.previous?.value ?? null, to: value, note },
        clientIp(req),
      );
    return { id: row.id };
  }
}
