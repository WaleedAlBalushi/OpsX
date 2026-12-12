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
import { correlate, SITUATION_LOCK } from "./correlate";
import { worstOf } from "./situations";
import { CAUSE_LIST, CauseSide, sideOf } from "./known";
import { PROBLEM_DEFINITION, problemSummary } from "./problems";
import { AuthedRequest, Roles } from "../auth/guard";
import { req as reqText, text, uuid } from "../validate";

// Situations: open issues that share one probable root cause (grouped by the worker, correlate.ts), handled as one.
// Workflow: acknowledge, assign, notes, split / merge (a person's correction), and a confirmed cause after
// recovery. Acknowledged ≠ recovered.
// Maintenance windows mute notifications for a customer or server; evidence and issues are still recorded.

// Confirmed causes, by whose side they are. Values recorded before R3 stay as they were.
export const CAUSES = CAUSE_LIST.map((c) => c.cause);

// A confirmed cause from the request: one of the list, whose side (defaults to the cause's side), what was done.
function causeOf(body: Record<string, unknown>): {
  cause: string;
  side: CauseSide;
  note: string | null;
} {
  const cause = reqText(body, "cause", 200);
  if (!CAUSES.includes(cause))
    throw new BadRequestException(
      `cause must be one of: ${CAUSES.join(", ")}.`,
    );
  const side = body?.side ?? sideOf(cause);
  if (side !== "customer" && side !== "ours" && side !== "undetermined")
    throw new BadRequestException(
      "side must be customer, ours or undetermined.",
    );
  const note = text(body, "note", { optional: true, max: 300 })?.trim() || null;
  return { cause, side, note };
}

// A situation id, or an issue id (meaning that issue's situation): the issues handled together.
// Open issues only while any are open; a closed situation answers with all of its issues (for notes and cause).
async function groupOf(
  id: string,
): Promise<{ situationId: string | null; ids: string[] }> {
  const key = uuid(id);
  const s = await one<{ id: string }>(
    "SELECT id FROM situations WHERE id = $1",
    [key],
  );
  const i = s
    ? null
    : await one<{ situation_id: string | null; closed_at: Date | null }>(
        "SELECT situation_id, closed_at FROM issues WHERE id = $1",
        [key],
      );
  if (!s && !i) throw new NotFoundException();
  const sid = s?.id ?? (i!.closed_at ? null : i!.situation_id);
  if (!sid) return { situationId: null, ids: [key] };
  const rows = await query<{ id: string; closed_at: Date | null }>(
    "SELECT id, closed_at FROM issues WHERE situation_id = $1 ORDER BY opened_at",
    [sid],
  );
  const open = rows.filter((r) => !r.closed_at);
  return {
    situationId: sid,
    ids: (open.length ? open : rows).map((r) => r.id),
  };
}

const SITUATION_COLS = `s.id, s.title, s.condition::text AS condition, s.customer_id, c.name AS customer_name,
  s.connection_id, k.name AS connection_name, s.opened_at, s.closed_at, s.root_issue_id, s.root_level, s.analysis`;
// The list (/situations) carries only the analysis fields lists and counters use; the causal chain, ruled-out causes,
// evidence and affected sources stay on GET /situations/:id. This was most of a 1.6 MB answer read every minute.
const LIST_COLS = SITUATION_COLS.replace(
  "s.analysis",
  `jsonb_strip_nulls(jsonb_build_object('cause', s.analysis->'cause', 'summary', s.analysis->'summary', 'level', s.analysis->'level',
     'closedBy', s.analysis->'closedBy', 'impact', s.analysis->'impact',
     'potential', CASE WHEN s.analysis ? 'potential' THEN jsonb_build_object('total', s.analysis->'potential'->'total') END)) AS analysis`,
);
const SITUATION_FROM = `FROM situations s LEFT JOIN customers c ON c.id = s.customer_id
  LEFT JOIN connections k ON k.id = s.connection_id`;

interface Row {
  id: string;
  title: string;
  condition: string;
  customer_id: string | null;
  customer_name: string | null;
  connection_id: string | null;
  connection_name: string | null;
  opened_at: string;
  closed_at: string | null;
  root_issue_id: string | null;
  root_level: string | null;
  analysis: Record<string, unknown>;
}

// Members with the workflow state people set on them (acknowledged, owner, confirmed cause).
async function withMembers(rows: Row[]) {
  const ids = rows.map((r) => r.id);
  const members = ids.length
    ? await query<{
        id: string;
        situation_id: string;
        title: string;
        condition: string;
        opened_at: string;
        closed_at: string | null;
        acknowledged_at: string | null;
        acknowledged_by_name: string | null;
        assigned_to: string | null;
        assigned_to_name: string | null;
        cause: string | null;
        cause_side: string | null;
        cause_note: string | null;
        cause_by_name: string | null;
        cause_at: string | null;
        situation_pinned: boolean;
      }>(
        `SELECT i.id, i.situation_id, i.title, i.condition::text AS condition, i.opened_at, i.closed_at,
           i.acknowledged_at, au.name AS acknowledged_by_name, i.assigned_to, su.name AS assigned_to_name,
           i.cause, i.cause_side, i.cause_note, cu.name AS cause_by_name, i.cause_at, i.situation_pinned
         FROM issues i LEFT JOIN users au ON au.id = i.acknowledged_by LEFT JOIN users su ON su.id = i.assigned_to
         LEFT JOIN users cu ON cu.id = i.cause_by
         WHERE i.situation_id = ANY($1) ORDER BY i.opened_at`,
        [ids],
      )
    : [];
  const notes = members.length
    ? await query<{
        issue_id: string;
        text: string;
        created_at: string;
        author: string | null;
      }>(
        `SELECT n.issue_id, n.text, n.created_at, u.name AS author FROM issue_notes n LEFT JOIN users u ON u.id = n.author_id
         WHERE n.issue_id = ANY($1) ORDER BY n.created_at`,
        [members.map((m) => m.id)],
      )
    : [];
  return rows.map((r) => {
    const all = members.filter((m) => m.situation_id === r.id);
    const open = all.filter((m) => !m.closed_at);
    const live = r.closed_at ? all : open;
    const acked = live.find((m) => m.acknowledged_at);
    const owner = live.find((m) => m.assigned_to);
    return {
      ...r,
      acknowledged_at: acked?.acknowledged_at ?? null,
      acknowledged_by_name: acked?.acknowledged_by_name ?? null,
      assigned_to: owner?.assigned_to ?? null,
      assigned_to_name: owner?.assigned_to_name ?? null,
      cause: all.find((m) => m.cause)?.cause ?? null,
      cause_side: all.find((m) => m.cause)?.cause_side ?? null,
      cause_note: all.find((m) => m.cause)?.cause_note ?? null,
      cause_by_name: all.find((m) => m.cause)?.cause_by_name ?? null,
      cause_at: all.find((m) => m.cause)?.cause_at ?? null,
      members: all.map((m) => ({
        id: m.id,
        title: m.title,
        condition: m.condition,
        opened_at: m.opened_at,
        closed_at: m.closed_at,
        pinned: m.situation_pinned,
      })),
      open: open.length,
      notes: notes.filter((n) => all.some((m) => m.id === n.issue_id)),
    };
  });
}

function issueIds(body: Record<string, unknown>): string[] {
  const raw = body?.issueIds;
  if (!Array.isArray(raw) || !raw.length || raw.length > 200)
    throw new BadRequestException("issueIds must list 1 to 200 issues.");
  return [...new Set(raw.map((v) => uuid(String(v))))];
}

@Controller()
export class SituationsController {
  // The open-problem count every client uses: web, opsxctl and integrations read the same number.
  @Get("problems/summary")
  async problemsSummary() {
    return { definition: PROBLEM_DEFINITION, ...(await problemSummary()), checkedAt: new Date().toISOString() };
  }

  // Open and recently resolved situations with their cause, effects and owner.
  @Get("situations")
  async situations() {
    const open = await query<Row>(
      `SELECT ${LIST_COLS} ${SITUATION_FROM} WHERE s.closed_at IS NULL
       ORDER BY CASE s.condition WHEN 'broken' THEN 0 WHEN 'degraded' THEN 1 ELSE 2 END, s.opened_at`,
    );
    const resolved = await query<Row>(
      `SELECT ${LIST_COLS} ${SITUATION_FROM}
       WHERE s.closed_at > NOW() - interval '7 days' AND s.merged_into IS NULL
       ORDER BY s.closed_at DESC LIMIT 100`,
    );
    const windows = await query(
      `SELECT m.id, m.reason, m.starts_at, m.ends_at, c.name AS customer_name, k.name AS connection_name, u.name AS created_by_name
       FROM maintenance_windows m LEFT JOIN customers c ON c.id = m.customer_id LEFT JOIN connections k ON k.id = m.connection_id
       LEFT JOIN users u ON u.id = m.created_by WHERE m.ends_at > NOW() ORDER BY m.starts_at`,
    );
    // Open issues the worker has not placed yet (it runs every cycle): shown, never hidden.
    const waiting = await one<{ n: number }>(
      "SELECT count(*)::int AS n FROM issues WHERE closed_at IS NULL AND situation_id IS NULL",
    );
    return {
      situations: await withMembers(open),
      resolved: await withMembers(resolved),
      windows,
      waiting: waiting?.n ?? 0,
      causes: CAUSE_LIST,
    };
  }

  // One situation: the causal chain, affected sources, impact, ruled-out causes, changes, members and workflow.
  @Get("situations/:id")
  async situation(@Param("id") id: string) {
    const row = await one<Row & { merged_into: string | null }>(
      `SELECT ${SITUATION_COLS}, s.merged_into ${SITUATION_FROM} WHERE s.id = $1`,
      [uuid(id)],
    );
    if (!row) throw new NotFoundException();
    const [s] = await withMembers([row]);
    // Other open situations of the same customer, for Merge.
    const others = await query<{ id: string; title: string }>(
      `SELECT id, title FROM situations WHERE closed_at IS NULL AND id <> $1
         AND customer_id IS NOT DISTINCT FROM $2 ORDER BY opened_at`,
      [row.id, row.customer_id],
    );
    // Actions taken for this problem (a Splunk restart from its page, ADR-0011): part of how it unfolded.
    const actions = await query(
      `SELECT o.id, o.number, o.action, o.target_kind, o.resource_name, o.status, o.requested_at, o.finished_at, o.error, u.name AS requester
         FROM operations o JOIN users u ON u.id = o.requested_by WHERE o.situation_ref = $1 ORDER BY o.requested_at DESC LIMIT 20`,
      [row.id],
    );
    // Searches run from this problem in Search studio (ADR-0012): what was looked at, where, and what came back.
    const searches = await query(
      `SELECT r.id, r.batch_id, r.search_name, r.connection_name, r.state, r.result_count, r.requested_at, r.finished_at, u.name AS requester
         FROM spl_runs r JOIN users u ON u.id = r.requested_by WHERE r.situation_ref = $1 ORDER BY r.requested_at DESC LIMIT 20`,
      [row.id],
    );
    // Configuration and file excerpts saved as evidence from the explorers: what a file said, when, where.
    const evidence = await query(
      `SELECT e.id, e.kind, e.source, e.target_id, e.target_name, e.path, e.conf, e.stanza, e.app, e.lines, e.file_mtime, e.file_sha256,
         e.content, e.content_sha256, e.hidden, e.note, e.captured_at, u.name AS captured_by,
         e.server_id, v.name AS server_name, e.customer_id, cu.name AS customer_name
       FROM situation_evidence e JOIN users u ON u.id = e.captured_by
       LEFT JOIN servers v ON v.id = e.server_id LEFT JOIN customers cu ON cu.id = e.customer_id
       WHERE e.situation_id = $1 ORDER BY e.captured_at DESC LIMIT 30`,
      [row.id],
    );
    return { ...s, merged_into: row.merged_into, others, causes: CAUSE_LIST, actions, searches, evidence };
  }

  // A person's correction: these issues are a different problem. They move to a new situation and stay there.
  @Post("situations/:id/split")
  @Roles("admin", "soc_lead", "engineer")
  async split(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    const sid = uuid(id);
    const ids = issueIds(body);
    const created = await tx(async (c) => {
      await c.query("SELECT pg_advisory_xact_lock($1)", [SITUATION_LOCK]);
      const open = (
        await c.query<{
          id: string;
          title: string;
          condition: string;
          opened_at: Date;
        }>(
          `SELECT i.id, i.title, i.condition::text AS condition, i.opened_at FROM issues i
           JOIN situations s ON s.id = i.situation_id
           WHERE i.situation_id = $1 AND i.closed_at IS NULL AND s.closed_at IS NULL ORDER BY i.opened_at`,
          [sid],
        )
      ).rows;
      if (!open.length)
        throw new ConflictException("Situation not found or already closed.");
      const moving = open.filter((i) => ids.includes(i.id));
      if (moving.length !== ids.length)
        throw new BadRequestException(
          "Every issue must be open in this situation.",
        );
      if (moving.length === open.length)
        throw new BadRequestException(
          "Leave at least one issue in this situation.",
        );
      const r = await c.query<{ id: string }>(
        "INSERT INTO situations (title, condition, opened_at) VALUES ($1, $2, $3) RETURNING id",
        [
          moving[0].title,
          worstOf(moving.map((m) => m.condition)),
          moving[0].opened_at,
        ],
      );
      await c.query(
        "UPDATE issues SET situation_id = $2, situation_pinned = true WHERE id = ANY($1)",
        [ids, r.rows[0].id],
      );
      // Both sides are now a person's decision: the worker never joins them again.
      await c.query(
        "UPDATE issues SET situation_pinned = true WHERE situation_id = $1 AND closed_at IS NULL",
        [sid],
      );
      return r.rows[0].id;
    });
    await audit(
      req.auth.user,
      "situation.split",
      { type: "situation", id: sid },
      { into: created, issues: ids.length },
      clientIp(req),
    );
    await correlate();
    return { ok: true, id: created };
  }

  // A person's correction: this other situation is the same problem. Only within one customer.
  @Post("situations/:id/merge")
  @Roles("admin", "soc_lead", "engineer")
  async merge(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    const into = uuid(id);
    const from = uuid(reqText(body, "otherId", 36));
    if (from === into)
      throw new BadRequestException("Choose another situation.");
    await tx(async (c) => {
      await c.query("SELECT pg_advisory_xact_lock($1)", [SITUATION_LOCK]);
      const both = (
        await c.query<{ id: string; customer_id: string | null }>(
          "SELECT id, customer_id FROM situations WHERE id = ANY($1) AND closed_at IS NULL",
          [[into, from]],
        )
      ).rows;
      if (both.length !== 2)
        throw new ConflictException("Both situations must exist and be open.");
      if (both[0].customer_id !== both[1].customer_id)
        throw new ConflictException(
          "Situations of different customers are never merged.",
        );
      await c.query(
        `UPDATE issues SET situation_id = $2, situation_pinned = (closed_at IS NULL) OR situation_pinned
         WHERE situation_id = ANY($1)`,
        [[from, into], into],
      );
      await c.query(
        "UPDATE situations SET closed_at = NOW(), merged_into = $2, updated_at = NOW() WHERE id = $1",
        [from, into],
      );
    });
    await audit(
      req.auth.user,
      "situation.merged",
      { type: "situation", id: into },
      { from },
      clientIp(req),
    );
    await correlate();
    return { ok: true };
  }

  // After verified recovery: the confirmed cause, recorded on every issue of the situation.
  @Post("situations/:id/cause")
  @Roles("admin", "soc_lead", "engineer")
  async situationCause(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    const { cause, side, note } = causeOf(body);
    const r = await query<{ id: string }>(
      `UPDATE issues i SET cause = $2, cause_side = $3, cause_note = $4, cause_by = $5, cause_at = NOW() FROM situations s
       WHERE s.id = $1 AND s.closed_at IS NOT NULL AND s.merged_into IS NULL AND i.situation_id = s.id RETURNING i.id`,
      [uuid(id), cause, side, note, req.auth.user.id],
    );
    if (!r.length)
      throw new ConflictException(
        "A cause is recorded only after verified recovery (resolved situation).",
      );
    await audit(
      req.auth.user,
      "situation.cause",
      { type: "situation", id },
      { cause, side, note, issues: r.length },
      clientIp(req),
    );
    return { ok: true };
  }

  // IA restructure S3: every piece of evidence collected in one customer's investigations, newest first, for the
  // customer workspace's Evidence section. Same access as an investigation's own page; read only (evidence is
  // immutable). The content itself stays on the investigation page; this lists what, where, when, who and the hashes.
  @Get("customers/:id/evidence")
  async customerEvidence(@Param("id") id: string) {
    // The customer's own investigations, plus evidence recorded for this customer in a shared investigation (S4:
    // each record names its customer and server).
    return query(
      `SELECT e.id, e.kind, e.source, e.target_name, e.path, e.conf, e.stanza, e.app, e.lines, e.file_mtime, e.file_sha256,
         e.content_sha256, e.hidden, e.note, e.captured_at, u.name AS captured_by, s.id AS situation_id, s.title AS situation_title,
         e.server_id, v.name AS server_name
       FROM situation_evidence e JOIN situations s ON s.id = e.situation_id JOIN users u ON u.id = e.captured_by
       LEFT JOIN servers v ON v.id = e.server_id
       WHERE s.customer_id = $1 OR e.customer_id = $1 ORDER BY e.captured_at DESC LIMIT 200`,
      [uuid(id)],
    );
  }

  /**
   * IA restructure S4 (docs/frontend/navigation.md): what is related to an investigation, for its Related panel. The server
   * its Splunk runs on, the sending host's server for host and log-type problems, the Splunk service as Splunk Control
   * last read it, and operations on that Splunk in the last 14 days. Leads to look at, never a cause. Read only.
   */
  @Get("situations/:id/related")
  async related(@Param("id") id: string) {
    const s = await one<{ id: string; customer_id: string | null; connection_id: string | null; root_issue_id: string | null; connection_name: string | null }>(
      `SELECT s.id, s.customer_id, s.connection_id, s.root_issue_id, k.name AS connection_name
       FROM situations s LEFT JOIN connections k ON k.id = s.connection_id WHERE s.id = $1`,
      [uuid(id)],
    );
    if (!s) throw new NotFoundException();
    const root = s.root_issue_id
      ? await one<{ kind: string | null; subject: string | null }>(
          "SELECT b.kind, b.subject FROM issues i LEFT JOIN baseline_items b ON b.id = i.baseline_item_id WHERE i.id = $1",
          [s.root_issue_id],
        )
      : null;
    type ServerRef = { id: string; name: string; customer_id: string | null; customer_name: string | null };
    const serverCols = "v.id, v.name, v.customer_id, cu.name AS customer_name";
    // Where the Splunk runs: the server Splunk Control or the configuration reader is set up on (never a guess by name).
    const splunkServer = s.connection_id
      ? await one<ServerRef>(
          `SELECT ${serverCols} FROM servers v LEFT JOIN customers cu ON cu.id = v.customer_id
           WHERE v.deleted_at IS NULL AND v.id = COALESCE(
             (SELECT server_id FROM splunk_controls WHERE splunk_connection_id = $1),
             (SELECT server_id FROM splunk_config_access WHERE splunk_connection_id = $1))`,
          [s.connection_id],
        )
      : null;
    // The sending host, for "host keeps sending" and "expected log type" problems: subject "index/host" or
    // "index/host|sourcetype"; a registered server whose Splunk host name (or name) is that host.
    let hostServer: ServerRef | null = null;
    if (root?.subject && (root.kind === "telemetry_host" || root.kind === "telemetry_logtype")) {
      const at = root.subject.indexOf("/");
      const host = (at >= 0 ? root.subject.slice(at + 1) : root.subject).split("|")[0];
      if (host)
        hostServer = await one<ServerRef>(
          `SELECT ${serverCols} FROM servers v LEFT JOIN customers cu ON cu.id = v.customer_id
           WHERE v.deleted_at IS NULL AND lower(COALESCE(v.splunk_host, v.name)) = lower($1) LIMIT 1`,
          [host],
        );
    }
    const control = s.connection_id
      ? await one<{ last_status: Record<string, unknown> | null; last_status_at: string | null; environment: string; enabled: boolean }>(
          "SELECT last_status, last_status_at, environment, enabled FROM splunk_controls WHERE splunk_connection_id = $1",
          [s.connection_id],
        )
      : null;
    const changes = s.connection_id
      ? await query(
          `SELECT o.id, o.number, o.action, o.status, o.resource_name, o.requested_at, o.finished_at, u.name AS requester
           FROM operations o JOIN users u ON u.id = o.requested_by
           WHERE o.target_kind = 'splunk' AND o.resource_id = $1 AND o.requested_at > NOW() - interval '14 days'
           ORDER BY o.requested_at DESC LIMIT 10`,
          [s.connection_id],
        )
      : [];
    return {
      kind: root?.kind ?? null,
      subject: root?.subject ?? null,
      splunk: s.connection_id ? { id: s.connection_id, name: s.connection_name } : null,
      splunkServer,
      hostServer,
      control: control
        ? {
            state: (control.last_status?.state as string | undefined) ?? null,
            pid: (control.last_status?.pid as string | undefined) ?? null,
            since: (control.last_status?.since as string | undefined) ?? null,
            readAt: control.last_status_at,
            environment: control.environment,
            enabled: control.enabled,
          }
        : null,
      changes,
    };
  }

  // People who can own an issue (engineers and above), for the Assign list.
  @Get("people")
  people() {
    return query(
      "SELECT id, name, role FROM users WHERE NOT disabled AND role IN ('engineer', 'soc_lead', 'admin') ORDER BY name",
    );
  }

  // Acknowledge a situation: someone has it. It isn't recovery.
  @Post("situations/:id/acknowledge")
  @Roles("admin", "soc_lead", "engineer")
  async acknowledge(@Param("id") id: string, @Req() req: AuthedRequest) {
    const { ids } = await groupOf(id);
    await query(
      "UPDATE issues SET acknowledged_by = $2, acknowledged_at = NOW() WHERE id = ANY($1) AND acknowledged_at IS NULL",
      [ids, req.auth.user.id],
    );
    await audit(
      req.auth.user,
      "issue.acknowledged",
      { type: "issue", id },
      { issues: ids.length },
      clientIp(req),
    );
    return { ok: true, issues: ids.length };
  }

  // Assign a situation to an engineer, or to nobody.
  @Post("situations/:id/assign")
  @Roles("admin", "soc_lead", "engineer")
  async assign(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    const to = text(body, "userId", { optional: true, max: 36 });
    if (to) {
      const u = await one(
        "SELECT id FROM users WHERE id = $1 AND NOT disabled AND role <> 'viewer'",
        [uuid(to)],
      );
      if (!u)
        throw new BadRequestException(
          "Choose an active engineer, SOC lead or admin.",
        );
    }
    const { ids } = await groupOf(id);
    await query("UPDATE issues SET assigned_to = $2 WHERE id = ANY($1)", [
      ids,
      to,
    ]);
    await audit(
      req.auth.user,
      "issue.assigned",
      { type: "issue", id },
      { to, issues: ids.length },
      clientIp(req),
    );
    return { ok: true };
  }

  // Add a note to a situation.
  @Post("situations/:id/notes")
  @Roles("admin", "soc_lead", "engineer")
  async note(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    const t = reqText(body, "text", 2000);
    // A note on a situation is kept on its first issue; the situation shows the notes of all its issues.
    const { ids } = await groupOf(id);
    await query(
      "INSERT INTO issue_notes (issue_id, author_id, text) VALUES ($1, $2, $3)",
      [ids[0], req.auth.user.id, t],
    );
    await audit(
      req.auth.user,
      "issue.noted",
      { type: "issue", id },
      {},
      clientIp(req),
    );
    return { ok: true };
  }

  // Only after recovery: the confirmed cause is a fact about what happened, not a guess.
  @Post("issues/:id/cause")
  @Roles("admin", "soc_lead", "engineer")
  async cause(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    const { cause, side, note } = causeOf(body);
    const r = await one<{ id: string }>(
      `UPDATE issues SET cause = $2, cause_side = $3, cause_note = $4, cause_by = $5, cause_at = NOW()
       WHERE id = $1 AND closed_at IS NOT NULL RETURNING id`,
      [uuid(id), cause, side, note, req.auth.user.id],
    );
    if (!r)
      throw new ConflictException(
        "A cause is recorded only after verified recovery (resolved issue).",
      );
    await audit(
      req.auth.user,
      "issue.cause",
      { type: "issue", id },
      { cause, side, note },
      clientIp(req),
    );
    return { ok: true };
  }

  // Start a maintenance window for a customer or a Splunk: notifications are muted, evidence is still recorded.
  @Post("maintenance")
  @Roles("admin", "soc_lead")
  async startMaintenance(
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    const customerId = text(body, "customerId", { optional: true, max: 36 });
    const connectionId = text(body, "connectionId", {
      optional: true,
      max: 36,
    });
    if (!customerId === !connectionId)
      throw new BadRequestException("Choose a customer or a server.");
    const hours = Number(body?.hours);
    if (!Number.isFinite(hours) || hours <= 0 || hours > 72)
      throw new BadRequestException("hours must be between 0 and 72.");
    const reason = reqText(body, "reason", 300);
    const row = await one<{ id: string }>(
      `INSERT INTO maintenance_windows (customer_id, connection_id, reason, ends_at, created_by)
       VALUES ($1, $2, $3, NOW() + make_interval(mins => $4), $5) RETURNING id`,
      [
        customerId ? uuid(customerId) : null,
        connectionId ? uuid(connectionId) : null,
        reason,
        Math.round(hours * 60),
        req.auth.user.id,
      ],
    );
    await audit(
      req.auth.user,
      "maintenance.started",
      { type: "maintenance", id: row!.id },
      { reason, hours },
      clientIp(req),
    );
    return row;
  }

  // End a maintenance window now.
  @Post("maintenance/:id/end")
  @Roles("admin", "soc_lead")
  async endMaintenance(@Param("id") id: string, @Req() req: AuthedRequest) {
    const r = await one<{ id: string }>(
      "UPDATE maintenance_windows SET ends_at = NOW() WHERE id = $1 AND ends_at > NOW() RETURNING id",
      [uuid(id)],
    );
    if (!r) throw new ConflictException("Window not found or already ended.");
    await audit(
      req.auth.user,
      "maintenance.ended",
      { type: "maintenance", id },
      {},
      clientIp(req),
    );
    return { ok: true };
  }
}
