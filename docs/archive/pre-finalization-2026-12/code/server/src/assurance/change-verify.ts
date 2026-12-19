import { audit } from "../audit";
import { query, tx } from "../db";

// Change verification (Change Management C4). After a change is implemented, OpsX checks the conditions the request
// chose, from evidence it records anyway. Never "no data = healthy": a check without fresh results after the work is
// pending, and at the deadline it fails as "no evidence". All passed → Verified; one failed → Verification failed.

export type Condition =
  | { type: "checks_healthy"; minutes: number; items: string[] }
  | { type: "issue_recovered" }
  | { type: "no_new_issues"; hours: number; items: string[] }
  | { type: "splunk_health"; connectionId: string };

export interface CondState {
  type: Condition["type"];
  label: string;
  state: "pending" | "passed" | "failed";
  detail: string;
}

export const LABELS: Record<Condition["type"], string> = {
  checks_healthy: "Checks of the affected resources stay healthy",
  issue_recovered: "The linked issue recovers",
  no_new_issues: "No new problem on the affected resources",
  splunk_health: "Splunk health is healthy again",
};

export function conditionProblem(c: unknown): string | null {
  const x = c as Record<string, unknown>;
  const uuid = (v: unknown) =>
    typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v);
  if (!x || typeof x !== "object") return "A condition must be an object.";
  if (x.type === "checks_healthy")
    return Number.isInteger(x.minutes) &&
      Number(x.minutes) >= 5 &&
      Number(x.minutes) <= 1440 &&
      Array.isArray(x.items) &&
      x.items.length > 0 &&
      x.items.every(uuid)
      ? null
      : "Checks stay healthy: 5–1440 minutes and at least one check.";
  if (x.type === "no_new_issues")
    return Number.isInteger(x.hours) &&
      Number(x.hours) >= 1 &&
      Number(x.hours) <= 168 &&
      Array.isArray(x.items) &&
      x.items.length > 0 &&
      x.items.every(uuid)
      ? null
      : "No new problem: 1–168 hours and at least one check.";
  if (x.type === "issue_recovered") return null;
  if (x.type === "splunk_health")
    return uuid(x.connectionId)
      ? null
      : "Splunk health needs the Splunk environment.";
  return "Unknown condition.";
}

// The decision from each condition's state (pure; tested).
export function decide(
  states: CondState[],
  now: number,
  deadline: number,
): { outcome: "verified" | "failed" | "pending"; states: CondState[] } {
  if (!states.length) return { outcome: "pending", states };
  if (states.some((s) => s.state === "failed"))
    return { outcome: "failed", states };
  if (states.every((s) => s.state === "passed"))
    return { outcome: "verified", states };
  if (now > deadline)
    return {
      outcome: "failed",
      states: states.map((s) =>
        s.state === "pending"
          ? {
              ...s,
              state: "failed",
              detail: `Not met before the deadline: ${s.detail}`,
            }
          : s,
      ),
    };
  return { outcome: "pending", states };
}

// A check is healthy "for N minutes" when its results since the later of (work done, last problem) are all healthy,
// span at least N minutes, and the newest result is fresh (≤ 15 min old). Pure; tested.
export function healthyStretch(
  results: Array<{ at: number; condition: string }>,
  since: number,
  minutes: number,
  now: number,
) {
  const after = results
    .filter((r) => r.at >= since)
    .sort((a, b) => a.at - b.at);
  if (!after.length) return { ok: false, why: "no result since the work" };
  const newest = after[after.length - 1]!;
  if (now - newest.at > 15 * 60_000)
    return { ok: false, why: "no fresh result" };
  if (newest.condition !== "healthy")
    return { ok: false, why: `now ${newest.condition}` };
  const lastBad = [...after].reverse().find((r) => r.condition !== "healthy");
  const start = lastBad
    ? (after.find((r) => r.at > lastBad.at)?.at ?? newest.at)
    : after[0]!.at;
  const span = (now - start) / 60_000;
  return span >= minutes
    ? { ok: true, why: `healthy for ${Math.floor(span)} min` }
    : { ok: false, why: `healthy for ${Math.floor(span)} of ${minutes} min` };
}

interface Due {
  id: string;
  number: number;
  done_at: string;
  verify_hours: number;
  verification: Condition[];
  issue_id: string | null;
  verification_result: { conditions?: CondState[] } | null;
}

async function evaluate(c: Due, now: number): Promise<CondState[]> {
  const t0 = new Date(c.done_at).getTime();
  const out: CondState[] = [];
  for (const cond of c.verification) {
    const base = { type: cond.type, label: LABELS[cond.type] };
    if (cond.type === "checks_healthy") {
      const rows = await query<{
        id: string;
        subject: string;
        at: string;
        condition: string;
      }>(
        `SELECT b.id, b.subject, r.evaluated_at AS at, r.condition::text AS condition FROM baseline_items b
         LEFT JOIN assurance_results r ON r.baseline_item_id = b.id AND r.evaluated_at >= $2
         WHERE b.id = ANY($1) ORDER BY r.evaluated_at`,
        [cond.items, new Date(t0)],
      );
      const by = new Map<
        string,
        { subject: string; results: Array<{ at: number; condition: string }> }
      >();
      for (const r of rows) {
        const e = by.get(r.id) ?? { subject: r.subject, results: [] };
        if (r.at)
          e.results.push({
            at: new Date(r.at).getTime(),
            condition: r.condition,
          });
        by.set(r.id, e);
      }
      const res = [...by.values()].map((v) => ({
        subject: v.subject,
        ...healthyStretch(v.results, t0, cond.minutes, now),
      }));
      const ok = res.filter((r) => r.ok).length;
      out.push({
        ...base,
        label: `${base.label} for ${cond.minutes} min`,
        state: res.length && ok === res.length ? "passed" : "pending",
        detail: `${ok} of ${res.length} check(s): ${res
          .map((r) => `${r.subject} ${r.why}`)
          .join("; ")
          .slice(0, 600)}`,
      });
    } else if (cond.type === "issue_recovered") {
      const i = c.issue_id
        ? (
            await query<{ title: string; closed_at: string | null }>(
              "SELECT title, closed_at FROM issues WHERE id = $1",
              [c.issue_id],
            )
          )[0]
        : undefined;
      out.push(
        !i
          ? { ...base, state: "failed", detail: "No linked issue to recover." }
          : i.closed_at && new Date(i.closed_at).getTime() >= t0 - 5 * 60_000
            ? {
                ...base,
                state: "passed",
                detail: `${i.title} recovered (3 healthy checks) ${new Date(i.closed_at).toISOString()}.`,
              }
            : {
                ...base,
                state: "pending",
                detail: `${i.title} hasn't recovered yet.`,
              },
      );
    } else if (cond.type === "no_new_issues") {
      const n = await query<{ title: string; opened_at: string }>(
        "SELECT title, opened_at FROM issues WHERE baseline_item_id = ANY($1) AND opened_at > $2 ORDER BY opened_at LIMIT 3",
        [cond.items, new Date(t0)],
      );
      out.push(
        n.length
          ? {
              ...base,
              label: `${base.label} for ${cond.hours} h`,
              state: "failed",
              detail: `New problem after the work: ${n.map((x) => x.title).join("; ")}.`,
            }
          : now >= t0 + cond.hours * 3600_000
            ? {
                ...base,
                label: `${base.label} for ${cond.hours} h`,
                state: "passed",
                detail: `No new issue on the chosen checks for ${cond.hours} h.`,
              }
            : {
                ...base,
                label: `${base.label} for ${cond.hours} h`,
                state: "pending",
                detail: `No new issue so far; watching until ${new Date(t0 + cond.hours * 3600_000).toISOString()}.`,
              },
      );
    } else {
      const f = (
        await query<{ condition: string | null; observed_at: string }>(
          "SELECT value->>'condition' AS condition, observed_at FROM discovered_facts WHERE connection_id = $1 AND kind = 'health_report'",
          [cond.connectionId],
        )
      )[0];
      out.push(
        f && new Date(f.observed_at).getTime() > t0 && f.condition === "healthy"
          ? {
              ...base,
              state: "passed",
              detail: `Health report healthy at ${new Date(f.observed_at).toISOString()}.`,
            }
          : {
              ...base,
              state: "pending",
              detail: f
                ? `Health report ${f.condition ?? "not read"} (${new Date(f.observed_at).toISOString()}).`
                : "No health report read yet.",
            },
      );
    }
  }
  return out;
}

// Worker job: evaluate every implemented change that has conditions.
export async function verifyChanges(now = Date.now()): Promise<number> {
  const due = await query<Due>(
    `SELECT id, number, done_at, verify_hours, verification, issue_id, verification_result FROM change_requests
     WHERE status = 'implemented' AND jsonb_array_length(verification) > 0 AND done_at IS NOT NULL`,
  );
  let changed = 0;
  for (const c of due) {
    try {
      changed += await verifyOne(c, now);
    } catch (e) {
      // One change that can't be evaluated never stops the others.
      console.error(
        `change verification CHG-${c.number}: ${(e as Error).message}`,
      );
    }
  }
  return changed;
}

async function verifyOne(c: Due, now: number): Promise<number> {
  {
    const states = await evaluate(c, now);
    const d = decide(
      states,
      now,
      new Date(c.done_at).getTime() + c.verify_hours * 3600_000,
    );
    const result = {
      checked_at: new Date(now).toISOString(),
      outcome: d.outcome,
      conditions: d.states,
    };
    const prev = JSON.stringify(
      c.verification_result?.conditions?.map((x) => x.state) ?? [],
    );
    if (
      prev !== JSON.stringify(d.states.map((x) => x.state)) ||
      d.outcome !== "pending"
    )
      await query(
        "INSERT INTO change_logs (change_id, kind, detail) VALUES ($1, 'verification', $2)",
        [c.id, JSON.stringify(result)],
      );
    if (d.outcome === "pending") {
      await query(
        "UPDATE change_requests SET verification_result = $2 WHERE id = $1 AND status = 'implemented'",
        [c.id, JSON.stringify(result)],
      );
      return 0;
    }
    const to = d.outcome === "verified" ? "verified" : "verification_failed";
    const note =
      d.outcome === "verified"
        ? `OpsX verified it: ${d.states.map((s) => s.label).join("; ")}.`
        : `OpsX couldn't verify it: ${d.states
            .filter((s) => s.state === "failed")
            .map((s) => `${s.label} — ${s.detail}`)
            .join("; ")}`.slice(0, 4000);
    const moved = await tx(async (db) => {
      const r = await db.query(
        `UPDATE change_requests SET status = $2::change_status, verification_result = $3, verified_at = CASE WHEN $2::text = 'verified' THEN NOW() END, updated_at = NOW()
         WHERE id = $1 AND status = 'implemented' RETURNING id`,
        [c.id, to, JSON.stringify(result)],
      );
      if (!r.rowCount) return false;
      await db.query(
        `INSERT INTO change_events (change_id, actor_label, kind, from_status, to_status, note, detail) VALUES ($1, 'OpsX', 'status', 'implemented', $2, $3, $4)`,
        [
          c.id,
          to,
          note,
          JSON.stringify({
            action: to === "verified" ? "verify_ok" : "verify_failed",
            channel: "opsx-verification",
          }),
        ],
      );
      await db.query(
        `INSERT INTO change_evidence (change_id, kind, title, summary, condition, period_from, period_to, snapshot)
         VALUES ($1, 'verification', $2, $3, $4, $5, NOW(), $6)`,
        [
          c.id,
          d.outcome === "verified" ? "Verified by OpsX" : "Verification failed",
          note.slice(0, 2000),
          d.outcome === "verified" ? "healthy" : "broken",
          c.done_at,
          JSON.stringify(result),
        ],
      );
      return true;
    });
    if (moved)
      await audit(
        { system: "change-verification" },
        `change.${to}`,
        { type: "change_request", id: c.id },
        {
          number: c.number,
          conditions: d.states.map((s) => ({ type: s.type, state: s.state })),
        },
      );
    return moved ? 1 : 0;
  }
}

// Retention (C6, worker, daily): logs after keep_log_days; ended changes with everything attached after keep_change_days.
export async function applyChangeRetention(): Promise<{
  logs: number;
  changes: number;
}> {
  const st = (
    await query<{ keep_change_days: number; keep_log_days: number }>(
      "SELECT keep_change_days, keep_log_days FROM change_settings WHERE id = 1",
    )
  )[0] ?? {
    keep_change_days: 365,
    keep_log_days: 90,
  };
  const logs = await query(
    "DELETE FROM change_logs WHERE at < NOW() - make_interval(days => $1) RETURNING id",
    [st.keep_log_days],
  );
  const gone = await query<{ id: string; number: number }>(
    `DELETE FROM change_requests WHERE status IN ('closed', 'rejected', 'cancelled')
       AND COALESCE(closed_at, cancelled_at, decided_at, updated_at) < NOW() - make_interval(days => $1)
     RETURNING id, number`,
    [st.keep_change_days],
  );
  if (gone.length)
    await audit(
      { system: "change-retention" },
      "change.retention_removed",
      null,
      {
        count: gone.length,
        numbers: gone.map((g) => g.number).slice(0, 200),
        keepDays: st.keep_change_days,
      },
    );
  return { logs: logs.length, changes: gone.length };
}
