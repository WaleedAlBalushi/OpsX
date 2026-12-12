import { createHash } from "node:crypto";
import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  Res,
} from "@nestjs/common";
import type { Response } from "express";
import { audit, clientIp } from "../audit";
import { one, query, tx } from "../db";
import { AuthedRequest, Roles } from "../auth/guard";
import { req as reqText, text, uuid } from "../validate";
import { detectFile, safeName } from "./change-files";
import { buildReport, checksFor } from "./changes.controller";

// Evidence on a change request. Optional; a request is valid with a justification only.
// Every item is frozen when attached: collected_at, the period it covers, the condition observed then and a snapshot of
// what OpsX had. It is never recalculated, so a server healthy today can still carry the proof of last week's outage.
// Never "no data = healthy": a period without recorded checks is "no evidence".

const utc = (d: string | Date) =>
  `${new Date(d).toISOString().slice(0, 16).replace("T", " ")} UTC`;
const RANK: Record<string, number> = {
  broken: 4,
  degraded: 3,
  unknown: 2,
  healthy: 1,
};
const worst = (cs: Array<string | null | undefined>) =>
  cs
    .filter((c): c is string => !!c)
    .sort((a, b) => (RANK[b] ?? 0) - (RANK[a] ?? 0))[0] ?? "no_evidence";

interface ChangeRef {
  id: string;
  number: number;
  status: string;
  customer_id: string | null;
  requested_by: string | null;
}

async function changeFor(
  id: string,
  write: boolean,
): Promise<ChangeRef> {
  const c = await one<ChangeRef>(
    "SELECT id, number, status::text AS status, customer_id, requested_by FROM change_requests WHERE id = $1",
    [uuid(id)],
  );
  if (!c) throw new NotFoundException();
  if (write && ["rejected", "cancelled", "closed"].includes(c.status))
    throw new BadRequestException(
      `The change is ${c.status}; its evidence can't change any more.`,
    );
  return c;
}

async function targetsOf(changeId: string) {
  return query<{
    kind: string;
    ref: string;
    name: string;
    customer_id: string | null;
  }>(
    "SELECT kind, ref, name, customer_id FROM change_targets WHERE change_id = $1",
    [changeId],
  );
}

async function save(
  c: ChangeRef,
  req: AuthedRequest,
  e: {
    kind: string;
    title: string;
    summary: string;
    condition: string | null;
    from?: Date | null;
    to?: Date | null;
    snapshot: unknown;
    issueId?: string | null;
    fileId?: string | null;
    url?: string | null;
  },
) {
  const row = await tx(async (db) => {
    const r = (
      await db.query<{ id: string }>(
        `INSERT INTO change_evidence (change_id, kind, title, summary, condition, period_from, period_to, snapshot, issue_id, file_id, url, added_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id`,
        [
          c.id,
          e.kind,
          e.title.slice(0, 300),
          e.summary.slice(0, 2000),
          e.condition,
          e.from ?? null,
          e.to ?? null,
          JSON.stringify(e.snapshot ?? {}),
          e.issueId ?? null,
          e.fileId ?? null,
          e.url ?? null,
          req.auth.user.id,
        ],
      )
    ).rows[0]!;
    await db.query(
      "INSERT INTO change_events (change_id, actor_id, actor_label, kind, note, detail) VALUES ($1, $2, $3, 'evidence', $4, $5)",
      [
        c.id,
        req.auth.user.id,
        req.auth.user.name,
        `Evidence added: ${e.title}`.slice(0, 4000),
        JSON.stringify({ evidence: r.id, kind: e.kind }),
      ],
    );
    return r;
  });
  await audit(
    req.auth.user,
    "change.evidence_added",
    { type: "change_request", id: c.id },
    { evidence: row.id, kind: e.kind },
    clientIp(req),
  );
  return row;
}

function range(body: Record<string, unknown>) {
  const from = new Date(reqText(body, "from", 40));
  const to = new Date(reqText(body, "to", 40));
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()))
    throw new BadRequestException("from and to must be dates and times.");
  if (to <= from)
    throw new BadRequestException("The period must end after it starts.");
  if (to.getTime() > Date.now() + 60_000)
    throw new BadRequestException(
      "Evidence covers the past: the period can't end in the future.",
    );
  if (to.getTime() - from.getTime() > 31 * 86_400_000)
    throw new BadRequestException("A period is at most 31 days.");
  return { from, to };
}

// An issue frozen as evidence: when it opened, was last seen and recovered, the affected check and resources, what OpsX
// recorded for that check while it was open, the investigation and the engineers' notes, as they are now.
async function issueEvidence(issueId: string) {
  const i = await one<
    Record<string, unknown> & {
      id: string;
      title: string;
      condition: string;
      explanation: string;
      opened_at: string;
      last_seen_at: string;
      closed_at: string | null;
      baseline_item_id: string | null;
      check_subject: string | null;
      connection: string | null;
      customer: string | null;
    }
  >(
    `SELECT i.id, i.title, i.condition::text AS condition, i.evidence::text AS evidence, i.explanation, i.opened_at, i.last_seen_at, i.closed_at,
       i.baseline_item_id, i.cause, i.healthy_streak, i.detail, i.investigation, i.investigation->>'conclusion' AS hypothesis,
       b.kind AS check_kind, b.subject AS check_subject, cu.name AS customer, k.name AS connection, k.host AS connection_host,
       au.name AS acknowledged_by, i.acknowledged_at, su.name AS assigned_to, s.title AS situation
     FROM issues i LEFT JOIN baseline_items b ON b.id = i.baseline_item_id LEFT JOIN customers cu ON cu.id = i.customer_id
     LEFT JOIN connections k ON k.id = i.connection_id LEFT JOIN users au ON au.id = i.acknowledged_by
     LEFT JOIN users su ON su.id = i.assigned_to LEFT JOIN situations s ON s.id = i.situation_id WHERE i.id = $1`,
    [issueId],
  );
  if (!i) throw new NotFoundException("Unknown issue.");
  const [notes, results] = await Promise.all([
    query<{ at: string; author: string | null; text: string }>(
      "SELECT n.created_at AS at, u.name AS author, n.text FROM issue_notes n LEFT JOIN users u ON u.id = n.author_id WHERE n.issue_id = $1 ORDER BY n.created_at LIMIT 50",
      [i.id],
    ),
    i.baseline_item_id
      ? one<{
          n: number;
          healthy: number;
          degraded: number;
          broken: number;
          unknown: number;
          first_bad: string | null;
          last_bad: string | null;
        }>(
          `SELECT count(*)::int AS n, count(*) FILTER (WHERE condition = 'healthy')::int AS healthy,
             count(*) FILTER (WHERE condition = 'degraded')::int AS degraded, count(*) FILTER (WHERE condition = 'broken')::int AS broken,
             count(*) FILTER (WHERE condition = 'unknown')::int AS unknown,
             min(evaluated_at) FILTER (WHERE condition <> 'healthy') AS first_bad, max(evaluated_at) FILTER (WHERE condition <> 'healthy') AS last_bad
           FROM assurance_results WHERE baseline_item_id = $1 AND evaluated_at BETWEEN $2 AND COALESCE($3, NOW())`,
          [i.baseline_item_id, i.opened_at, i.closed_at],
        )
      : Promise.resolve(null),
  ]);
  const resources = [
    i.customer && `customer ${i.customer}`,
    i.connection && `Splunk ${i.connection}`,
    i.check_subject &&
      `${String(i.check_kind ?? "check").replace("telemetry_", "")} ${i.check_subject}`,
  ].filter(Boolean) as string[];
  return {
    kind: "issue",
    title: `Issue: ${i.title}`,
    summary: `${i.condition} · opened ${utc(i.opened_at)} · last seen ${utc(i.last_seen_at)} · ${i.closed_at ? `recovered ${utc(i.closed_at)}` : "still open"}${resources.length ? ` · ${resources.join(", ")}` : ""} — ${String(i.explanation).split(/(?<=\.)\s/)[0]}`,
    condition: i.condition,
    from: new Date(i.opened_at),
    to: i.closed_at ? new Date(i.closed_at) : null,
    // results: what OpsX recorded for the check while the issue was open (kept 30 days; older issues may have none).
    snapshot: { ...i, resources, notes, results },
    issueId: i.id,
  };
}

@Controller("changes")
export class ChangeEvidenceController {
  // The evidence attached to a change request, each item frozen at the moment it was attached.
  @Get(":id/evidence")
  async list(@Param("id") id: string) {
    const c = await changeFor(id, false);
    return query(
      `SELECT e.id, e.kind, e.title, e.summary, e.condition, e.period_from, e.period_to, e.collected_at, e.snapshot, e.issue_id, e.url,
         e.added_at, au.name AS added_by_name, e.added_by, e.removed_at, ru.name AS removed_by_name, e.remove_note,
         f.id AS file_id, f.name AS file_name, f.mime AS file_mime, f.size AS file_size, f.sha256 AS file_sha256
       FROM change_evidence e LEFT JOIN users au ON au.id = e.added_by LEFT JOIN users ru ON ru.id = e.removed_by
       LEFT JOIN change_files f ON f.id = e.file_id WHERE e.change_id = $1 ORDER BY e.added_at`,
      [c.id],
    );
  }

  // Issues to attach, searchable: by default those of the change's customer and resources; scope=all searches every
  // issue OpsX recorded. state = open | recovered | any. Newest first.
  @Get(":id/evidence/candidates")
  async candidates(
    @Param("id") id: string,
    @Query() q: Record<string, string>,
  ) {
    const c = await changeFor(id, false);
    const t = await targetsOf(c.id);
    const customers = [
      ...new Set(
        [c.customer_id, ...t.map((x) => x.customer_id)].filter(Boolean),
      ),
    ];
    const all = q.scope === "all";
    const state = ["open", "recovered"].includes(q.state) ? q.state : "any";
    const search = q.q?.trim().slice(0, 100) || null;
    const days = Math.min(Math.max(Number(q.days) || 365, 1), 3650);
    return query(
      `SELECT i.id, i.title, i.condition::text AS condition, i.opened_at, i.last_seen_at, i.closed_at, c.name AS customer,
         b.kind AS check_kind, b.subject AS check_subject, k.name AS connection, (i.investigation IS NOT NULL) AS investigated,
         (SELECT count(*)::int FROM issue_notes n WHERE n.issue_id = i.id) AS notes
       FROM issues i LEFT JOIN customers c ON c.id = i.customer_id LEFT JOIN baseline_items b ON b.id = i.baseline_item_id
       LEFT JOIN connections k ON k.id = i.connection_id
       WHERE ($1::boolean OR i.customer_id = ANY($2::uuid[]) OR i.connection_id::text = ANY($3::text[]))
         AND ($4::text = 'any' OR ($4 = 'open' AND i.closed_at IS NULL) OR ($4 = 'recovered' AND i.closed_at IS NOT NULL))
         AND ($5::text IS NULL OR i.title ILIKE '%' || $5 || '%' OR i.explanation ILIKE '%' || $5 || '%' OR b.subject ILIKE '%' || $5 || '%'
              OR c.name ILIKE '%' || $5 || '%' OR k.name ILIKE '%' || $5 || '%')
         AND i.opened_at > NOW() - make_interval(days => $6)
       ORDER BY i.closed_at IS NOT NULL, i.opened_at DESC LIMIT 100`,
      [
        all,
        customers,
        t.filter((x) => x.kind === "splunk_environment").map((x) => x.ref),
        state,
        search,
        days,
      ],
    );
  }

  // What attaching an issue would store, shown before attaching.
  @Get(":id/evidence/issue/:issueId")
  async issuePreview(
    @Param("id") id: string,
    @Param("issueId") issueId: string,
  ) {
    await changeFor(id, false);
    return issueEvidence(uuid(issueId));
  }

  // Attach an alarm as evidence: its condition, explanation and recorded results as they were.
  @Post(":id/evidence/issue")
  @Roles("admin", "soc_lead", "engineer")
  async issue(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    const c = await changeFor(id, true);
    return save(
      c,
      req,
      await issueEvidence(uuid(reqText(body, "issueId", 36))),
    );
  }

  // What OpsX recorded for the change's resources in a past period: per check, how often each condition was seen, the
  // first and last problem, and the issues of that period.
  @Post(":id/evidence/range")
  @Roles("admin", "soc_lead", "engineer")
  async range(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    const c = await changeFor(id, true);
    const { from, to } = range(body);
    const t = await targetsOf(c.id);
    const checks = await checksFor(
      t.map((x) => ({
        kind: x.kind as never,
        ref: x.ref,
        name: x.name,
        customerId: x.customer_id,
      })),
    );
    const ids = checks.map((x) => x.id);
    const rows = ids.length
      ? await query<{
          id: string;
          kind: string;
          subject: string;
          n: number;
          healthy: number;
          degraded: number;
          broken: number;
          unknown: number;
          first_bad: string | null;
          last_bad: string | null;
          last_bad_text: string | null;
        }>(
          `SELECT b.id, b.kind, b.subject, count(r.id)::int AS n,
             count(r.id) FILTER (WHERE r.condition = 'healthy')::int AS healthy, count(r.id) FILTER (WHERE r.condition = 'degraded')::int AS degraded,
             count(r.id) FILTER (WHERE r.condition = 'broken')::int AS broken, count(r.id) FILTER (WHERE r.condition = 'unknown')::int AS unknown,
             min(r.evaluated_at) FILTER (WHERE r.condition <> 'healthy') AS first_bad, max(r.evaluated_at) FILTER (WHERE r.condition <> 'healthy') AS last_bad,
             (array_agg(r.explanation ORDER BY r.evaluated_at DESC) FILTER (WHERE r.condition <> 'healthy'))[1] AS last_bad_text
           FROM baseline_items b LEFT JOIN assurance_results r ON r.baseline_item_id = b.id AND r.evaluated_at BETWEEN $2 AND $3
           WHERE b.id = ANY($1) GROUP BY b.id, b.kind, b.subject ORDER BY b.kind, b.subject`,
          [ids, from, to],
        )
      : [];
    const issues = ids.length
      ? await query<{
          title: string;
          condition: string;
          opened_at: string;
          closed_at: string | null;
        }>(
          `SELECT title, condition::text AS condition, opened_at, closed_at FROM issues
           WHERE baseline_item_id = ANY($1) AND opened_at <= $3 AND (closed_at IS NULL OR closed_at >= $2) ORDER BY opened_at`,
          [ids, from, to],
        )
      : [];
    const per = rows.map((r) => ({
      ...r,
      condition: r.n
        ? worst([
            r.broken ? "broken" : null,
            r.degraded ? "degraded" : null,
            r.unknown ? "unknown" : null,
            r.healthy ? "healthy" : null,
          ])
        : "no_evidence",
    }));
    const overall = per.length
      ? worst(
          per.map((p) => (p.condition === "no_evidence" ? null : p.condition)),
        )
      : "no_evidence";
    const bad = per.filter(
      (p) => p.condition !== "healthy" && p.condition !== "no_evidence",
    );
    const noData = per.filter((p) => p.condition === "no_evidence").length;
    const noChecks = t
      .filter(
        (x) =>
          ![
            "customer",
            "splunk_environment",
            "host",
            "index",
            "server",
          ].includes(x.kind),
      )
      .map((x) => x.name);
    // OpsX keeps check results for 30 days; an older period has only what issues recorded.
    const kept =
      from.getTime() < Date.now() - 30 * 86_400_000
        ? " OpsX keeps check results for 30 days: before that only issues are known."
        : "";
    const item = {
      kind: "range",
      title:
        text(body, "title", { optional: true, max: 200 }) ??
        `What OpsX recorded ${from.toISOString().slice(0, 16).replace("T", " ")} → ${to.toISOString().slice(0, 16).replace("T", " ")} UTC`,
      summary: per.length
        ? `${per.length} check(s): ${bad.length} with problems${
            bad.length
              ? ` (${bad
                  .slice(0, 3)
                  .map((b) => b.subject)
                  .join(", ")})`
              : ""
          }, ${noData} without recorded results; ${issues.length} issue(s) in the period.${noChecks.length ? ` No OpsX checks for: ${noChecks.join(", ")}.` : ""}${kept}`
        : `OpsX has no checks for these resources, so it has no record of this period.${noChecks.length ? ` (${noChecks.join(", ")})` : ""}`,
      condition: overall,
      from,
      to,
      snapshot: { checks: per, issues, targets: t.map((x) => x.name) },
    };
    // preview: true shows what would be attached, nothing is stored.
    return body?.preview === true ? item : save(c, req, item);
  }

  // Attach the recorded state of the change's targets now.
  @Post(":id/evidence/state")
  @Roles("admin", "soc_lead", "engineer")
  async state(@Param("id") id: string, @Req() req: AuthedRequest) {
    const c = await changeFor(id, true);
    const t = await targetsOf(c.id);
    const checks = await checksFor(
      t.map((x) => ({
        kind: x.kind as never,
        ref: x.ref,
        name: x.name,
        customerId: x.customer_id,
      })),
    );
    const latest = checks.length
      ? await query<{
          id: string;
          subject: string;
          kind: string;
          condition: string | null;
          explanation: string | null;
          evaluated_at: string | null;
        }>(
          `SELECT b.id, b.subject, b.kind, r.condition::text AS condition, r.explanation, r.evaluated_at FROM baseline_items b
           LEFT JOIN LATERAL (SELECT condition, explanation, evaluated_at FROM assurance_results WHERE baseline_item_id = b.id ORDER BY evaluated_at DESC LIMIT 1) r ON true
           WHERE b.id = ANY($1) ORDER BY b.kind, b.subject`,
          [checks.map((x) => x.id)],
        )
      : [];
    const overall = worst(latest.map((l) => l.condition));
    return save(c, req, {
      kind: "state",
      title: `State of the resources at ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC`,
      summary: latest.length
        ? `${latest.length} check(s): ${latest.filter((l) => l.condition === "healthy").length} healthy, ${latest.filter((l) => l.condition && l.condition !== "healthy").length} with problems, ${latest.filter((l) => !l.condition).length} never checked.`
        : "OpsX has no checks for these resources.",
      condition: latest.length ? overall : "no_evidence",
      to: new Date(),
      snapshot: { checks: latest },
    });
  }

  // Attach an OpsX report of the chosen period as evidence.
  @Post(":id/evidence/report")
  @Roles("admin", "soc_lead", "engineer")
  async report(@Param("id") id: string, @Req() req: AuthedRequest) {
    const c = await changeFor(id, true);
    const t = await targetsOf(c.id);
    const k =
      t.find((x) => x.kind === "splunk_environment") ??
      t.find((x) => x.kind === "customer");
    const kind: "connection" | "customer" | null = k
      ? k.kind === "customer"
        ? "customer"
        : "connection"
      : c.customer_id
        ? "customer"
        : null;
    const assetId = k?.ref ?? c.customer_id;
    if (!kind || !assetId)
      throw new BadRequestException(
        "OpsX writes a report for a customer or a Splunk environment; this change has neither.",
      );
    const r = await buildReport(kind, assetId, null, null);
    return save(c, req, {
      kind: "report",
      title: `OpsX report for ${r.assetName}`,
      summary: r.report.why[0] ?? "",
      condition: null,
      to: new Date(),
      snapshot: r.report,
    });
  }

  // Attach a link with a title and a note; OpsX never opens it.
  @Post(":id/evidence/link")
  @Roles("admin", "soc_lead", "engineer")
  async link(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    const c = await changeFor(id, true);
    const url = reqText(body, "url", 2000);
    let u: URL;
    try {
      u = new URL(url);
    } catch {
      throw new BadRequestException("The link isn't a valid URL.");
    }
    if (u.protocol !== "https:" && u.protocol !== "http:")
      throw new BadRequestException("Only http and https links.");
    return save(c, req, {
      kind: "link",
      title: text(body, "title", { optional: true, max: 200 }) ?? u.host,
      summary: text(body, "note", { optional: true, max: 1000 }) ?? "",
      condition: null,
      snapshot: { url: u.toString() },
      url: u.toString(),
    });
  }

  // Upload: the raw file as the body (application/octet-stream), its name in X-File-Name (URL-encoded).
  @Post(":id/evidence/file")
  @Roles("admin", "soc_lead", "engineer")
  async file(
    @Param("id") id: string,
    @Body() body: unknown,
    @Headers("x-file-name") rawName: string | undefined,
    @Req() req: AuthedRequest,
  ) {
    const c = await changeFor(id, true);
    if (!Buffer.isBuffer(body))
      throw new BadRequestException(
        "Send the file as application/octet-stream.",
      );
    let name = "file";
    try {
      name = safeName(decodeURIComponent(rawName ?? ""));
    } catch {
      throw new BadRequestException("X-File-Name isn't valid.");
    }
    const d = detectFile(name, body);
    if ("problem" in d) throw new BadRequestException(d.problem);
    const sha = createHash("sha256").update(body).digest("hex");
    const f = await one<{ id: string }>(
      "INSERT INTO change_files (change_id, name, mime, size, sha256, data, uploaded_by) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id",
      [c.id, name, d.mime, body.length, sha, body, req.auth.user.id],
    );
    return save(c, req, {
      kind: "file",
      title: name,
      summary: `${Math.max(1, Math.round(body.length / 1024))} KB · ${d.mime} · SHA-256 ${sha.slice(0, 16)}…`,
      condition: null,
      snapshot: { name, mime: d.mime, size: body.length, sha256: sha },
      fileId: f!.id,
    });
  }

  // Files are served only to signed-in users, as downloads (images can be shown inline).
  @Get(":id/files/:fileId")
  async download(
    @Param("id") id: string,
    @Param("fileId") fileId: string,
    @Query("inline") inline: string | undefined,
    @Req() req: AuthedRequest,
    @Res() res: Response,
  ) {
    const c = await changeFor(id, false);
    const f = await one<{
      name: string;
      mime: string;
      data: Buffer;
      sha256: string;
    }>(
      "SELECT name, mime, data, sha256 FROM change_files WHERE id = $1 AND change_id = $2",
      [uuid(fileId), c.id],
    );
    if (!f) throw new NotFoundException();
    await audit(
      req.auth.user,
      "change.file_downloaded",
      { type: "change_request", id: c.id },
      { file: fileId, name: f.name },
      clientIp(req),
    );
    const show = inline === "1" && f.mime.startsWith("image/");
    res.setHeader("Content-Type", f.mime);
    res.setHeader(
      "Content-Disposition",
      `${show ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(f.name)}`,
    );
    res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("ETag", `"${f.sha256}"`);
    res.end(f.data);
  }

  // Removing evidence keeps its record: who removed it, when and why (the file stays for the audit trail).
  @Post(":id/evidence/:eid/remove")
  @Roles("admin", "soc_lead", "engineer")
  async remove(
    @Param("id") id: string,
    @Param("eid") eid: string,
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    const c = await changeFor(id, true);
    const note = reqText(body, "note", 1000);
    const e = await one<{ added_by: string | null; title: string }>(
      "SELECT added_by, title FROM change_evidence WHERE id = $1 AND change_id = $2 AND removed_at IS NULL",
      [uuid(eid), c.id],
    );
    if (!e) throw new NotFoundException();
    const lead =
      req.auth.user.role === "admin" || req.auth.user.role === "soc_lead";
    if (e.added_by !== req.auth.user.id && !lead)
      throw new ForbiddenException(
        "Only the person who added it, a SOC lead or an admin can remove it.",
      );
    await query(
      "UPDATE change_evidence SET removed_at = NOW(), removed_by = $2, remove_note = $3 WHERE id = $1",
      [eid, req.auth.user.id, note],
    );
    await query(
      "INSERT INTO change_events (change_id, actor_id, actor_label, kind, note, detail) VALUES ($1, $2, $3, 'evidence', $4, $5)",
      [
        c.id,
        req.auth.user.id,
        req.auth.user.name,
        `Evidence removed: ${e.title} — ${note}`.slice(0, 4000),
        JSON.stringify({ evidence: eid, removed: true }),
      ],
    );
    await audit(
      req.auth.user,
      "change.evidence_removed",
      { type: "change_request", id: c.id },
      { evidence: eid, note },
      clientIp(req),
    );
    return { ok: true };
  }
}

