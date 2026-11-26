import { query } from "../db";

// One definition of "open problem" for every client (R15). The web app applies the same rules to the rows it lists
// (web/src/app/problems.ts); this is the count for the API, opsxctl and integrations, so nobody counts alarms instead.
//
// - A problem is one open situation, or one open alarm that no listed situation holds.
// - Open = not verified recovered (active or recovering). Acknowledged is not recovered.
// - Shared problems (no single customer) are counted apart, never as one customer's.
// - AWS alarms are counted once, as AWS conditions (AWS command center), so they are left out here.

export const PROBLEM_DEFINITION =
  "A problem is one situation (related alarms grouped under one probable cause) or one open Splunk or telemetry alarm not grouped yet. Open means not verified recovered: active or recovering. Shared problems (a Splunk serving several customers) are counted apart, never as one customer's. AWS is counted once, as AWS conditions.";

export interface ProblemRow {
  customer_id: string | null;
  condition: string;
  recovering: boolean;
  aws: boolean;
}

export interface ProblemSummary {
  /** Every open problem: customers' own plus shared, AWS alarms excluded. */
  open: number;
  /** Open problems no single customer owns. */
  shared: number;
  /** Open AWS alarms: listed with alarms, counted with the AWS conditions instead. */
  awsAlarms: number;
  /** Customers' own open problems; broken = broken and not recovering. */
  byCustomer: Record<string, { open: number; broken: number }>;
}

export function summarize(rows: ProblemRow[]): ProblemSummary {
  const out: ProblemSummary = { open: 0, shared: 0, awsAlarms: 0, byCustomer: {} };
  for (const r of rows) {
    if (r.aws) {
      out.awsAlarms += 1;
      continue;
    }
    out.open += 1;
    if (!r.customer_id) {
      out.shared += 1;
      continue;
    }
    const c = (out.byCustomer[r.customer_id] ??= { open: 0, broken: 0 });
    c.open += 1;
    if (r.condition === "broken" && !r.recovering) c.broken += 1;
  }
  return out;
}

// An AWS alarm: raised from AWS facts, not from an approved check (same test as the alarm list's "aws" kind).
const AWS_ISSUE = "(i.key LIKE 'aws:%' AND i.baseline_item_id IS NULL)";

// One row per open problem. "Listed" situations are the ones the situations page shows (open, or closed in the last
// 7 days and not merged); an open alarm inside one of them belongs to that situation, any other open alarm stands alone.
const PROBLEM_ROWS_SQL = `
  WITH listed AS (
    SELECT id FROM situations
    WHERE closed_at IS NULL OR (closed_at > NOW() - interval '7 days' AND merged_into IS NULL)
  )
  SELECT s.customer_id, s.condition::text AS condition,
    COALESCE(bool_and(m.healthy_streak > 0) FILTER (WHERE m.closed_at IS NULL), false) AS recovering,
    COALESCE((SELECT ${AWS_ISSUE} FROM issues i
              WHERE i.id = COALESCE(s.root_issue_id,
                (SELECT f.id FROM issues f WHERE f.situation_id = s.id ORDER BY f.opened_at LIMIT 1))), false) AS aws
  FROM situations s LEFT JOIN issues m ON m.situation_id = s.id
  WHERE s.closed_at IS NULL
  GROUP BY s.id
  UNION ALL
  SELECT i.customer_id, i.condition::text AS condition, i.healthy_streak > 0 AS recovering, ${AWS_ISSUE} AS aws
  FROM issues i
  WHERE i.closed_at IS NULL AND (i.situation_id IS NULL OR i.situation_id NOT IN (SELECT id FROM listed))`;

export async function problemSummary(): Promise<ProblemSummary> {
  return summarize(await query<ProblemRow>(PROBLEM_ROWS_SQL));
}
