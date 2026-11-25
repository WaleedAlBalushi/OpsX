import type { PoolClient } from "pg";
import { query, tx } from "../db";
import { notifySituation } from "../notify";
import { BASELINE_KINDS, BaselineKind } from "./baseline";
import { itemConnectionId } from "./discovery";
import { RECOVERY_CHECKS } from "./runner";
import { KNOWN_DAYS, matchKnown, PastCase, sideOf } from "./known";
import {
  Analysis,
  analyse,
  eventFor,
  isLateOnly,
  Node,
  nodeOf,
  PathItem,
  placeIssues,
  rootOf,
  worstOf,
} from "./situations";

// Worker job, every cycle after the checks: puts every open issue into a situation, works out each situation's
// probable root cause and what it harms, closes situations whose issues all recovered, and tells Slack once per
// situation (again only when it gets worse, and when it is resolved). The rules live in situations.ts.

// Held for the whole grouping step, by this job and by a person's split or merge, so they never interleave.
export const SITUATION_LOCK = 42_070_002;

const CHANGE_HOURS = 2;

// How a situation with no open issue ended. Verified when every issue still watched at the end recovered with
// RECOVERY_CHECKS healthy results; issues that stopped being watched earlier (Not watched, check no longer approved)
// do not spoil the others' verified recovery. "removed": its issues went with a deleted connection.
export const CLOSED_BY = `WITH r AS (
    SELECT count(*)::int AS n, max(closed_at) AS last,
      max(closed_at) FILTER (WHERE healthy_streak >= $3) AS last_ok
    FROM issues WHERE situation_id = $1),
  m AS (
    SELECT r.last, CASE
      WHEN r.n = 0 THEN 'removed'
      WHEN r.last_ok IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM issues WHERE situation_id = $1 AND healthy_streak < $3 AND closed_at >= r.last_ok) THEN 'verified'
      ELSE 'not_watched' END AS closed_by
    FROM r)`;

// Open issues, plus those Slack already heard about one by one (before situations existed): a situation made only
// of these is not announced again when OpsX is upgraded.
export async function loadNodes(
  c: PoolClient,
): Promise<{ nodes: Node[]; legacyNotified: Set<string> }> {
  const legacyNotified = new Set<string>();
  const rows = (
    await c.query<{
      id: string;
      title: string;
      condition: Node["condition"];
      evidence: string;
      explanation: string;
      customer_id: string | null;
      connection_id: string | null;
      kind: string | null;
      subject: string | null;
      opened_at: Date;
      situation_id: string | null;
      situation_pinned: boolean;
      not_green: string[] | null;
      legacy_notified: boolean;
      late: boolean | null;
      scheduler: boolean;
      aws: boolean;
    }>(
      `SELECT i.id, i.title, i.condition::text AS condition, i.evidence::text AS evidence, i.explanation,
         i.customer_id, i.connection_id, b.kind, b.subject, i.opened_at, i.situation_id, i.situation_pinned,
         i.notified_at IS NOT NULL AS legacy_notified, (i.detail->>'late')::boolean AS late,
         i.key LIKE 'scheduler:%' AS scheduler, i.key LIKE 'aws:%' AS aws,
         CASE WHEN i.baseline_item_id IS NULL THEN
           (SELECT array_agg(f->>'name') FROM jsonb_array_elements(COALESCE(i.detail->'notGreen', '[]'::jsonb)) f) END AS not_green
       FROM issues i LEFT JOIN baseline_items b ON b.id = i.baseline_item_id
       WHERE i.closed_at IS NULL ORDER BY i.opened_at`,
    )
  ).rows;
  const conn = new Map<string, Promise<string | null>>();
  const nodes: Node[] = [];
  for (const r of rows) {
    if (r.legacy_notified) legacyNotified.add(r.id);
    let connectionId = r.connection_id;
    if (!connectionId && r.customer_id && r.kind && r.subject) {
      const key = `${r.customer_id}|${r.kind}|${r.subject}`;
      if (!conn.has(key))
        conn.set(key, itemConnectionId(r.customer_id, r.kind, r.subject));
      connectionId = await conn.get(key)!;
    }
    nodes.push(
      nodeOf({
        id: r.id,
        title: r.title,
        condition: r.condition,
        evidence: r.evidence,
        explanation: r.explanation,
        customerId: r.customer_id,
        connectionId,
        kind: r.kind,
        subject: r.subject,
        openedAt: r.opened_at,
        situationId: r.situation_id,
        pinned: r.situation_pinned,
        notGreen: r.not_green ?? undefined,
        late: r.late ?? undefined,
        scheduler: r.scheduler || undefined,
        aws: r.aws || undefined,
      }),
    );
  }
  return { nodes, legacyNotified };
}

// Everything the rules need beyond the issues themselves, read from OpsX's own records.
async function analysisFor(
  c: PoolClient,
  members: Node[],
  now: Date,
  past: PastCase[],
): Promise<Analysis> {
  const conns = [
    ...new Set(members.map((m) => m.connectionId).filter(Boolean)),
  ] as string[];
  const names = (
    await c.query<{ name: string }>(
      "SELECT name FROM connections WHERE id = ANY($1) ORDER BY name",
      [conns],
    )
  ).rows.map((r) => r.name);
  const customers = new Set(members.map((m) => m.customerId));
  const customerId = customers.size === 1 ? [...customers][0] : null;
  const connectionId = conns.length === 1 ? conns[0] : null;
  // Approved checks of this customer on the same Splunk that have no open issue: who can be hit next.
  const items =
    customerId && connectionId
      ? (
          await c.query<PathItem>(
            `SELECT b.id, b.kind, b.subject, b.expected_value::float8 AS threshold, r.condition::text AS condition,
               (r.detail->>'silentMinutes')::float8 AS "silentMinutes"
             FROM baseline_items b
             LEFT JOIN LATERAL (SELECT condition, detail FROM assurance_results WHERE baseline_item_id = b.id
                                ORDER BY evaluated_at DESC LIMIT 1) r ON true
             WHERE b.status = 'approved' AND b.customer_id = $1 AND b.kind LIKE 'telemetry\\_%'
               AND NOT EXISTS (SELECT 1 FROM issues i WHERE i.baseline_item_id = b.id AND i.closed_at IS NULL)
               AND (b.kind = 'telemetry_forwarder' OR split_part(b.subject, '/', 1) IN (
                 SELECT subject FROM discovered_facts WHERE connection_id = $2 AND kind IN ('index_activity', 'index_config')))`,
            [customerId, connectionId],
          )
        ).rows
      : [];
  const root = rootOf(members);
  const started = root.openedAt;
  const rootRow = await c.query<{
    steps: Array<{ name: string; state: string; detail: string }> | null;
  }>("SELECT investigation->'steps' AS steps FROM issues WHERE id = $1", [
    root.id,
  ]);
  // Changes around the start: approved or done change requests on this customer or server, and expectations
  // whose value was changed (a new version) — a changed limit can open an alarm by itself.
  const changes: Analysis["changes"] = [];
  if (customerId || connectionId) {
    const crs = await c.query<{
      number: number | null;
      title: string;
      status: string;
      at: Date;
    }>(
      `SELECT number, title, status::text AS status,
         COALESCE(window_start, done_at, decided_at) AS at FROM change_requests
       WHERE status IN ('approved', 'scheduled', 'implemented', 'verified', 'verification_failed', 'closed', 'done')
         AND (customer_id = $1 OR (asset_kind = 'connection' AND asset_id = $2))
         AND COALESCE(window_start, done_at, decided_at)
             BETWEEN $3::timestamptz - make_interval(hours => $4) AND $3::timestamptz + make_interval(hours => $4)
       ORDER BY 4 LIMIT 5`,
      [customerId, connectionId, started, CHANGE_HOURS],
    );
    for (const r of crs.rows)
      changes.push({
        title: `${r.number ? `CR-${String(r.number).padStart(4, "0")} ` : ""}${r.title}`,
        when: r.at.toISOString(),
        note: `${r.status} change, ${r.at.toISOString().slice(11, 16)} UTC`,
      });
  }
  if (customerId) {
    const edits = await c.query<{ kind: string; subject: string; at: Date }>(
      `SELECT kind, subject, decided_at AS at FROM baseline_items
       WHERE customer_id = $1 AND status = 'approved' AND version > 1
         AND decided_at BETWEEN $2::timestamptz - make_interval(hours => $3) AND $2::timestamptz + make_interval(hours => $3)
       ORDER BY decided_at LIMIT 5`,
      [customerId, started, CHANGE_HOURS],
    );
    for (const r of edits.rows)
      changes.push({
        title: `Expectation changed: ${BASELINE_KINDS[r.kind as BaselineKind]?.label ?? r.kind} · ${r.subject}`,
        when: r.at.toISOString(),
        note: `new value approved ${r.at.toISOString().slice(11, 16)} UTC`,
      });
  }
  const health = connectionId
    ? ((
        await c.query<{ condition: string | null }>(
          `SELECT value->>'condition' AS condition FROM discovered_facts
           WHERE connection_id = $1 AND kind = 'health_report' AND observed_at > NOW() - interval '15 minutes'`,
          [connectionId],
        )
      ).rows[0]?.condition ?? null)
    : null;
  const analysis = analyse({
    members,
    now,
    splunkHealth: health,
    connectionNames: names,
    items,
    rootSteps: rootRow.rows[0]?.steps ?? [],
    changes,
  });
  // Seen before (R3): past verified situations with a confirmed cause that look like this one.
  const rootNode = rootOf(members);
  const seenBefore = matchKnown(
    {
      id: members[0]?.situationId ?? null,
      customerId,
      connectionId,
      level: analysis.level,
      scheduler: !!rootNode.scheduler,
      members: members.map((m) => ({ kind: m.kind, subject: m.subject })),
    },
    past,
    now,
  );
  return { ...analysis, seenBefore };
}

// Resolved situations of the last 180 days that ended in verified recovery and have a confirmed cause.
async function loadPastCases(c: PoolClient): Promise<PastCase[]> {
  const rows = (
    await c.query<{
      id: string;
      title: string;
      customer_id: string | null;
      connection_id: string | null;
      root_level: string | null;
      opened_at: Date;
      closed_at: Date;
      cause: string;
      side: string | null;
      note: string | null;
      scheduler: boolean;
      members: Array<{ kind: string | null; subject: string | null }>;
    }>(
      `SELECT s.id, s.title, s.customer_id, s.connection_id, s.root_level, s.opened_at, s.closed_at,
         (array_agg(i.cause ORDER BY i.cause_at DESC NULLS LAST) FILTER (WHERE i.cause IS NOT NULL))[1] AS cause,
         (array_agg(i.cause_side ORDER BY i.cause_at DESC NULLS LAST) FILTER (WHERE i.cause_side IS NOT NULL))[1] AS side,
         (array_agg(i.cause_note ORDER BY i.cause_at DESC NULLS LAST) FILTER (WHERE i.cause_note IS NOT NULL))[1] AS note,
         bool_or(i.key LIKE 'scheduler:%') AS scheduler,
         json_agg(json_build_object('kind', b.kind, 'subject', b.subject)) AS members
       FROM situations s JOIN issues i ON i.situation_id = s.id LEFT JOIN baseline_items b ON b.id = i.baseline_item_id
       WHERE s.closed_at > NOW() - make_interval(days => $1) AND s.merged_into IS NULL
         AND s.analysis->>'closedBy' = 'verified'
       GROUP BY s.id HAVING bool_or(i.cause IS NOT NULL)
       ORDER BY s.closed_at DESC LIMIT 2000`,
      [KNOWN_DAYS],
    )
  ).rows;
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    customerId: r.customer_id,
    connectionId: r.connection_id,
    level: r.root_level,
    scheduler: r.scheduler,
    members: r.members,
    openedAt: r.opened_at,
    closedAt: r.closed_at,
    cause: r.cause,
    side:
      r.side === "customer" || r.side === "ours" || r.side === "undetermined"
        ? r.side
        : sideOf(r.cause),
    note: r.note,
  }));
}

export async function correlate(now = new Date()): Promise<number> {
  const outbox: Array<{
    id: string;
    event: "opened" | "worse" | "resolved";
    level?: string;
    condition?: string;
  }> = [];
  let past: PastCase[] | null = null;
  const count = await tx(async (c) => {
    await c.query("SELECT pg_advisory_xact_lock($1)", [SITUATION_LOCK]);
    const { nodes, legacyNotified } = await loadNodes(c);
    const { place, merges } = placeIssues(nodes);
    const created = new Map<string, string>();
    for (const key of new Set(place.values())) {
      if (!key.startsWith("new:")) continue;
      const members = nodes.filter((n) => place.get(n.id) === key);
      const told = members.every((m) => legacyNotified.has(m.id));
      const condition = worstOf(members.map((m) => m.condition));
      const r = await c.query<{ id: string }>(
        `INSERT INTO situations (title, condition, opened_at, notified_at, notified_level, notified_condition)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [
          members[0].title,
          condition,
          members[0].openedAt,
          told ? now : null,
          told ? rootOf(members).level : null,
          told ? condition : null,
        ],
      );
      created.set(key, r.rows[0].id);
    }
    // Situations whose alarms all moved into another group: merged (history kept), never "resolved".
    for (const m of merges) {
      const into = created.get(m.into) ?? m.into;
      await c.query(
        "UPDATE issues SET situation_id = $2 WHERE situation_id = $1",
        [m.from, into],
      );
      await c.query(
        "UPDATE situations SET closed_at = $2, merged_into = $3, updated_at = $2 WHERE id = $1",
        [m.from, now, into],
      );
    }
    for (const n of nodes) {
      const key = place.get(n.id)!;
      const id = created.get(key) ?? key;
      if (id === n.situationId) continue;
      await c.query("UPDATE issues SET situation_id = $2 WHERE id = $1", [
        n.id,
        id,
      ]);
      n.situationId = id;
    }
    const open = (
      await c.query<{
        id: string;
        notified_at: Date | null;
        notified_level: string | null;
        notified_condition: string | null;
      }>(
        "SELECT id, notified_at, notified_level, notified_condition FROM situations WHERE closed_at IS NULL",
      )
    ).rows;
    for (const s of open) {
      const members = nodes.filter((n) => n.situationId === s.id);
      if (!members.length) {
        // No open issue left. Verified only when every issue closed after RECOVERY_CHECKS healthy results; issues
        // can also close because a check stopped being approved or the customer was paused ("no longer watched"),
        // or disappear with a deleted connection ("removed"). Only a verified recovery is called resolved.
        const r = await c.query<{ closed_by: string }>(
          `${CLOSED_BY}
           UPDATE situations SET updated_at = $2, closed_at = COALESCE((SELECT last FROM m), $2),
             analysis = analysis || jsonb_build_object('closedBy', (SELECT closed_by FROM m))
           WHERE id = $1 RETURNING analysis->>'closedBy' AS closed_by`,
          [s.id, now, RECOVERY_CHECKS],
        );
        if (s.notified_at && r.rows[0]?.closed_by === "verified")
          outbox.push({ id: s.id, event: "resolved" });
        continue;
      }
      past ??= await loadPastCases(c);
      const a = await analysisFor(c, members, now, past);
      const condition = worstOf(members.map((m) => m.condition));
      const customers = new Set(members.map((m) => m.customerId));
      const conns = new Set(members.map((m) => m.connectionId));
      await c.query(
        `UPDATE situations SET title = $2, condition = $3, analysis = $4, root_issue_id = $5, root_level = $6,
           customer_id = $7, connection_id = $8, opened_at = $9, updated_at = $10 WHERE id = $1`,
        [
          s.id,
          a.title,
          condition,
          JSON.stringify(a),
          a.rootIssueId,
          a.level,
          customers.size === 1 ? [...customers][0] : null,
          conns.size === 1 ? [...conns][0] : null,
          new Date(Math.min(...members.map((m) => m.openedAt.getTime()))),
          now,
        ],
      );
      const event = eventFor({
        notifiedAt: s.notified_at,
        notifiedLevel: s.notified_level,
        notifiedCondition: s.notified_condition,
        level: a.level,
        condition,
        lateOnly: isLateOnly(members),
      });
      if (event) outbox.push({ id: s.id, event, level: a.level, condition });
    }
    return open.length;
  });
  // Slack after the transaction: a slow webhook never holds the lock.
  for (const n of outbox) {
    const sent = await notifySituation(n.id, n.event);
    if (sent && n.event !== "resolved")
      await query(
        "UPDATE situations SET notified_at = NOW(), notified_level = $2, notified_condition = $3 WHERE id = $1",
        [n.id, n.level, n.condition],
      );
  }
  return count;
}
