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
import { one, query } from "../db";
import { AuthedRequest, Roles } from "../auth/guard";
import { req as reqText, text, uuid } from "../validate";

// Situations: open issues that share one cause (same customer, condition and explanation) handled as one.
// Workflow: acknowledge, assign, notes, and a confirmed cause after recovery. Acknowledged ≠ recovered.
// Maintenance windows mute notifications for a customer or server; evidence and issues are still recorded.

export const CAUSES = [
  "Sender stopped (host, agent or simulator)",
  "Forwarder / collector stopped",
  "Configuration change",
  "Network or transport",
  "SIEM problem (disk, licence, queues)",
  "Volume grew (new or noisy source)",
  "Planned work",
  "Other",
] as const;

interface Member {
  id: string;
  title: string;
  condition: string;
  explanation: string;
  customer_id: string | null;
  customer_name: string | null;
  connection_name: string | null;
  opened_at: string;
  closed_at: string | null;
  acknowledged_at: string | null;
  acknowledged_by_name: string | null;
  assigned_to: string | null;
  assigned_to_name: string | null;
  cause: string | null;
  investigation: { conclusion?: string; title?: string } | null;
}

const MEMBER_COLS = `i.id, i.title, i.condition::text AS condition, i.explanation, i.customer_id, c.name AS customer_name,
  k.name AS connection_name, i.opened_at, i.closed_at, i.acknowledged_at, au.name AS acknowledged_by_name,
  i.assigned_to, su.name AS assigned_to_name, i.cause, i.investigation`;
const MEMBER_FROM = `FROM issues i LEFT JOIN customers c ON c.id = i.customer_id LEFT JOIN connections k ON k.id = i.connection_id
  LEFT JOIN users au ON au.id = i.acknowledged_by LEFT JOIN users su ON su.id = i.assigned_to`;

// The open issues that share a cause with this one (itself included).
async function groupOf(issueId: string): Promise<string[]> {
  const i = await one<{
    customer_id: string | null;
    condition: string;
    explanation: string;
    closed_at: string | null;
  }>(
    "SELECT customer_id, condition, explanation, closed_at FROM issues WHERE id = $1",
    [uuid(issueId)],
  );
  if (!i) throw new NotFoundException();
  if (i.closed_at) return [issueId];
  const rows = await query<{ id: string }>(
    `SELECT id FROM issues WHERE closed_at IS NULL AND customer_id IS NOT DISTINCT FROM $1
       AND condition = $2 AND explanation = $3`,
    [i.customer_id, i.condition, i.explanation],
  );
  return rows.map((r) => r.id);
}

@Controller()
export class SituationsController {
  @Get("situations")
  async situations() {
    const open = await query<Member>(
      `SELECT ${MEMBER_COLS} ${MEMBER_FROM} WHERE i.closed_at IS NULL ORDER BY i.opened_at`,
    );
    const groups = new Map<string, Member[]>();
    for (const m of open) {
      const key = `${m.customer_id}|${m.condition}|${m.explanation}`;
      groups.set(key, [...(groups.get(key) ?? []), m]);
    }
    const ids = open.map((m) => m.id);
    const notes = ids.length
      ? await query<{
          issue_id: string;
          text: string;
          created_at: string;
          author: string | null;
        }>(
          `SELECT n.issue_id, n.text, n.created_at, u.name AS author FROM issue_notes n LEFT JOIN users u ON u.id = n.author_id
           WHERE n.issue_id = ANY($1) ORDER BY n.created_at`,
          [ids],
        )
      : [];
    const resolved = await query<Member>(
      `SELECT ${MEMBER_COLS} ${MEMBER_FROM} WHERE i.closed_at > NOW() - interval '7 days'
       ORDER BY (i.cause IS NULL) DESC, i.closed_at DESC LIMIT 100`,
    );
    const windows = await query(
      `SELECT m.id, m.reason, m.starts_at, m.ends_at, c.name AS customer_name, k.name AS connection_name, u.name AS created_by_name
       FROM maintenance_windows m LEFT JOIN customers c ON c.id = m.customer_id LEFT JOIN connections k ON k.id = m.connection_id
       LEFT JOIN users u ON u.id = m.created_by WHERE m.ends_at > NOW() ORDER BY m.starts_at`,
    );
    return {
      situations: [...groups.values()]
        .map((members) => {
          const ids = new Set(members.map((m) => m.id));
          return {
            id: members[0].id,
            condition: members[0].condition,
            explanation: members[0].explanation,
            customer_id: members[0].customer_id,
            customer_name: members[0].customer_name,
            connection_name: members[0].connection_name,
            opened_at: members[0].opened_at,
            acknowledged_at:
              members.find((m) => m.acknowledged_at)?.acknowledged_at ?? null,
            acknowledged_by_name:
              members.find((m) => m.acknowledged_at)?.acknowledged_by_name ??
              null,
            assigned_to: members[0].assigned_to,
            assigned_to_name: members[0].assigned_to_name,
            hypothesis:
              members.find((m) => m.investigation?.conclusion)?.investigation
                ?.conclusion ?? null,
            playbook:
              members.find((m) => m.investigation?.title)?.investigation
                ?.title ?? null,
            members: members.map((m) => ({
              id: m.id,
              title: m.title,
              opened_at: m.opened_at,
            })),
            notes: notes.filter((n) => ids.has(n.issue_id)),
          };
        })
        .sort(
          (a, b) =>
            ["broken", "degraded", "unknown"].indexOf(a.condition) -
            ["broken", "degraded", "unknown"].indexOf(b.condition),
        ),
      resolved,
      windows,
      causes: CAUSES,
    };
  }

  // People who can own an issue (engineers and above), for the Assign list.
  @Get("people")
  people() {
    return query(
      "SELECT id, name, role FROM users WHERE NOT disabled AND role IN ('engineer', 'soc_lead', 'admin') ORDER BY name",
    );
  }

  @Post("situations/:id/acknowledge")
  @Roles("admin", "soc_lead", "engineer")
  async acknowledge(@Param("id") id: string, @Req() req: AuthedRequest) {
    const ids = await groupOf(id);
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
    const ids = await groupOf(id);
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

  @Post("situations/:id/notes")
  @Roles("admin", "soc_lead", "engineer")
  async note(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    const t = reqText(body, "text", 2000);
    const issue = await one("SELECT id FROM issues WHERE id = $1", [uuid(id)]);
    if (!issue) throw new NotFoundException();
    await query(
      "INSERT INTO issue_notes (issue_id, author_id, text) VALUES ($1, $2, $3)",
      [id, req.auth.user.id, t],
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
    const cause = reqText(body, "cause", 200);
    if (!(CAUSES as readonly string[]).includes(cause))
      throw new BadRequestException(
        `cause must be one of: ${CAUSES.join(", ")}.`,
      );
    const r = await one<{ id: string }>(
      "UPDATE issues SET cause = $2 WHERE id = $1 AND closed_at IS NOT NULL RETURNING id",
      [uuid(id), cause],
    );
    if (!r)
      throw new ConflictException(
        "A cause is recorded only after verified recovery (resolved issue).",
      );
    await audit(
      req.auth.user,
      "issue.cause",
      { type: "issue", id },
      { cause },
      clientIp(req),
    );
    return { ok: true };
  }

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
