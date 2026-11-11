import {
  BadRequestException,
  Controller,
  Get,
  NotFoundException,
  Param,
  Query,
} from "@nestjs/common";
import { one, query } from "../db";
import { uuid } from "../validate";
import { BASELINE_KINDS } from "./baseline";
import { dayStart } from "./checks";
import { RECOVERY_CHECKS } from "./runner";

// Reports: proof for customers, managers and auditors, generated only from stored evidence.
// A period without check results is "not verified" — never counted as delivered.

const CHECK_EVERY_MIN = 5;
const label = (k: string) =>
  BASELINE_KINDS[k as keyof typeof BASELINE_KINDS]?.label ?? k;
const firstSentence = (s: string) => s.split(/(?<=\.)\s/)[0];

@Controller("reports")
export class ReportsController {
  // Service report for one customer over a period (default: this month in the customer's time zone).
  @Get("service")
  async service(
    @Query("customerId") customerId: string,
    @Query("month") month?: string,
  ) {
    const c = await one<{
      id: string;
      name: string;
      timezone: string;
      status: string;
    }>("SELECT id, name, timezone, status FROM customers WHERE id = $1", [
      uuid(customerId ?? ""),
    ]);
    if (!c) throw new NotFoundException();
    const now = new Date();
    const m =
      month ??
      new Intl.DateTimeFormat("en-CA", {
        timeZone: c.timezone,
        year: "numeric",
        month: "2-digit",
      }).format(now);
    if (!/^\d{4}-\d{2}$/.test(m))
      throw new BadRequestException("month must be YYYY-MM.");
    const from = dayStart(new Date(`${m}-01T12:00:00Z`), c.timezone).start;
    const [y, mo] = m.split("-").map(Number);
    const next = dayStart(
      new Date(Date.UTC(mo === 12 ? y + 1 : y, mo === 12 ? 0 : mo, 1, 12)),
      c.timezone,
    ).start;
    const to = next < now ? next : now;
    const items = await query<{
      id: string;
      kind: string;
      subject: string;
      value: number;
      unit: string;
      since: string;
      healthy: number;
      problem: number;
      unknown: number;
    }>(
      `SELECT b.id, b.kind, b.subject, b.expected_value::float8 AS value, b.unit, GREATEST(COALESCE(b.decided_at, b.created_at), $2) AS since,
         count(r.*) FILTER (WHERE r.condition = 'healthy')::int AS healthy,
         count(r.*) FILTER (WHERE r.condition IN ('degraded', 'broken'))::int AS problem,
         count(r.*) FILTER (WHERE r.condition = 'unknown')::int AS unknown
       FROM baseline_items b
       LEFT JOIN assurance_results r ON r.baseline_item_id = b.id AND r.evaluated_at >= $2 AND r.evaluated_at < $3
       WHERE b.customer_id = $1 AND b.status = 'approved' AND b.kind = ANY($4)
       GROUP BY b.id`,
      [
        c.id,
        from,
        to,
        Object.keys(BASELINE_KINDS).filter(
          (k) => BASELINE_KINDS[k as keyof typeof BASELINE_KINDS].evaluated,
        ),
      ],
    );
    // Expected results: one per check interval from when the expectation applied (approval or period start).
    let expected = 0,
      healthy = 0,
      problem = 0;
    for (const i of items) {
      const slots = Math.max(
        0,
        Math.floor(
          (to.getTime() - new Date(i.since).getTime()) /
            (CHECK_EVERY_MIN * 60_000),
        ),
      );
      expected += slots;
      healthy += Math.min(i.healthy, slots);
      problem += Math.min(i.problem, Math.max(0, slots - i.healthy));
    }
    const pct = (n: number) =>
      expected ? Math.round((n / expected) * 1000) / 10 : null;
    const issues = await query<{
      id: string;
      title: string;
      condition: string;
      explanation: string;
      opened_at: string;
      closed_at: string | null;
      cause: string | null;
    }>(
      `SELECT id, title, condition::text AS condition, explanation, opened_at, closed_at, cause FROM issues
       WHERE customer_id = $1 AND opened_at < $3 AND (closed_at IS NULL OR closed_at >= $2) ORDER BY opened_at`,
      [c.id, from, to],
    );
    const changes = await query<{
      number: number;
      title: string;
      status: string;
      done_at: string | null;
      window_start: string | null;
    }>(
      `SELECT number, title, status::text AS status, done_at, window_start FROM change_requests
       WHERE customer_id = $1 AND requested_at < $3 AND (done_at IS NULL OR done_at >= $2) ORDER BY requested_at`,
      [c.id, from, to],
    );
    const windows = await query<{
      reason: string;
      starts_at: string;
      ends_at: string;
    }>(
      `SELECT reason, starts_at, ends_at FROM maintenance_windows WHERE customer_id = $1 AND starts_at < $3 AND ends_at > $2`,
      [c.id, from, to],
    );
    // What we delivered: one line per kind of expectation.
    const byKind = new Map<string, typeof items>();
    for (const i of items)
      byKind.set(i.kind, [...(byKind.get(i.kind) ?? []), i]);
    const delivered = [...byKind.entries()].map(([kind, list]) => {
      const h = list.reduce((n, i) => n + i.healthy, 0);
      const all = list.reduce(
        (n, i) => n + i.healthy + i.problem + i.unknown,
        0,
      );
      return `${label(kind)}: ${list.length} expectation(s) · ${all ? Math.round((h / all) * 1000) / 10 : 0}% of ${all.toLocaleString("en-US")} checks Healthy`;
    });
    return {
      kind: "service",
      title: `${c.name} · monthly service report`,
      audience: "customer-facing",
      period: { from, to, month: m, timeZone: c.timezone },
      kpis: {
        delivered: pct(healthy),
        notVerified: pct(Math.max(0, expected - healthy - problem)),
        notDelivered: pct(problem),
        issues: issues.length,
        verifiedRecovered: issues.filter((i) => i.closed_at).length,
      },
      delivered,
      wrong: issues.map((i) => ({
        at: i.opened_at,
        text: `${i.title} — ${firstSentence(i.explanation)}`,
        state: i.closed_at
          ? `verified recovered after ${Math.max(1, Math.round((new Date(i.closed_at).getTime() - new Date(i.opened_at).getTime()) / 60_000))} min`
          : "open",
        cause: i.cause,
        id: i.id,
      })),
      planned: [
        ...changes.map(
          (ch) =>
            `CHG-${String(ch.number).padStart(3, "0")} ${ch.title} · ${ch.status === "done" ? "done" : ch.status}`,
        ),
        ...windows.map((w) => `Maintenance: ${w.reason}`),
      ],
      rows: items.map((i) => ({
        expectation: label(i.kind),
        subject: i.subject,
        expected: `${i.value} ${i.unit}`,
        healthy: i.healthy,
        problem: i.problem,
        unknown: i.unknown,
      })),
    };
  }

  // Daily host report, all customers: which hosts report, which are Late (needs a check), which stopped, and which
  // a customer asked us not to watch — each with its level, limit and last event.
  @Get("hosts")
  async hosts() {
    const rows = await query<{
      customer: string;
      subject: string;
      sensitivity: string | null;
      limit_minutes: number;
      late_minutes: number | null;
      condition: string | null;
      actual: string | null;
      evaluated_at: string | null;
      stale: boolean;
    }>(
      `SELECT c.name AS customer, b.subject, b.sensitivity, b.expected_value::float8 AS limit_minutes,
         b.late_minutes::float8 AS late_minutes, r.condition::text AS condition, r.actual, r.evaluated_at,
         COALESCE(r.evaluated_at < NOW() - interval '15 minutes', true) AS stale
       FROM baseline_items b JOIN customers c ON c.id = b.customer_id
       LEFT JOIN LATERAL (SELECT condition, actual, evaluated_at FROM assurance_results WHERE baseline_item_id = b.id
                          ORDER BY evaluated_at DESC LIMIT 1) r ON true
       WHERE b.status = 'approved' AND b.kind = 'telemetry_host' ORDER BY c.name, b.subject`,
    );
    const host = (r: { subject: string }) => r.subject.split("/")[1];
    const customers = [...new Set(rows.map((r) => r.customer))].map((name) => {
      const all = rows.filter((r) => r.customer === name);
      const notWatched = all.filter((r) => r.sensitivity === "not_watched");
      const list = all.filter((r) => r.sensitivity !== "not_watched");
      const current = (r: (typeof list)[number]) => !r.stale;
      return {
        name,
        total: list.length,
        reporting: list.filter((r) => r.condition === "healthy" && current(r))
          .length,
        late: list
          .filter((r) => r.condition === "degraded" && current(r))
          .map(
            (r) =>
              `${host(r)} (${r.actual ?? "late"}, limit ${r.limit_minutes} min)`,
          ),
        silent: list
          .filter((r) => r.condition === "broken" && current(r))
          .map(
            (r) =>
              `${host(r)} (${r.actual ?? "silent"}, limit ${r.limit_minutes} min)`,
          ),
        unknown: list.filter(
          (r) => !r.condition || r.stale || r.condition === "unknown",
        ).length,
        notWatched: notWatched.map(host),
      };
    });
    return {
      kind: "hosts",
      title: "Daily host report · all customers",
      audience: "internal",
      at: new Date(),
      customers,
      rows,
    };
  }

  // "Which sources stopped, when, for how long, and is recovery proven?" From recorded issues, never rebuilt by hand.
  @Get("gaps")
  async gaps(
    @Query("customerId") customerRaw?: string,
    @Query("days") daysRaw?: string,
  ) {
    const customerId = uuid(customerRaw ?? "");
    const days = [7, 30].includes(Number(daysRaw)) ? Number(daysRaw) : 7;
    const c = await one<{ name: string; timezone: string }>(
      "SELECT name, timezone FROM customers WHERE id = $1",
      [customerId],
    );
    if (!c) throw new NotFoundException();
    const rows = await query<{
      kind: string;
      subject: string;
      condition: string;
      evidence: string;
      started_at: string;
      ended_at: string | null;
      minutes: number;
      verified: boolean;
      cause_side: string | null;
      cause_note: string | null;
    }>(
      `SELECT b.kind, b.subject, i.condition::text AS condition, i.evidence::text AS evidence,
         COALESCE(i.problem_started_at, i.opened_at) AS started_at, i.closed_at AS ended_at,
         round(extract(epoch FROM COALESCE(i.closed_at, NOW()) - COALESCE(i.problem_started_at, i.opened_at)) / 60)::int AS minutes,
         i.closed_at IS NOT NULL AND i.healthy_streak >= ${RECOVERY_CHECKS} AS verified, i.cause_side, i.cause_note
       FROM issues i JOIN baseline_items b ON b.id = i.baseline_item_id
       WHERE i.customer_id = $1 AND b.kind = ANY($2)
         AND COALESCE(i.closed_at, NOW()) > NOW() - make_interval(days => $3)
       ORDER BY started_at DESC LIMIT 500`,
      [
        customerId,
        [
          "telemetry_host",
          "telemetry_index",
          "telemetry_sourcetype",
          "telemetry_logtype",
        ],
        days,
      ],
    );
    const failed = rows.filter((r) => r.evidence !== "integration_failed");
    return {
      kind: "gaps",
      title: `${c.name} · reporting gaps, last ${days} days`,
      audience: "customer-facing",
      timeZone: c.timezone,
      days,
      sources: new Set(failed.map((r) => r.subject)).size,
      minutes: failed.reduce((n, r) => n + r.minutes, 0),
      open: failed.filter((r) => !r.ended_at).length,
      verified: failed.filter((r) => r.verified).length,
      unknown: rows.length - failed.length,
      rows,
    };
  }

  // Splunk and infrastructure problems, unknown periods and verified recoveries in a period, from recorded issues.
  @Get("operations")
  async operations(
    @Query("customerId") customerRaw?: string,
    @Query("days") daysRaw?: string,
  ) {
    const customerId = uuid(customerRaw ?? "");
    const days = [7, 30].includes(Number(daysRaw)) ? Number(daysRaw) : 7;
    const c = await one<{ name: string }>(
      "SELECT name FROM customers WHERE id = $1",
      [customerId],
    );
    if (!c) throw new NotFoundException();
    const rows = await query<{
      title: string;
      condition: string;
      evidence: string;
      opened_at: string;
      closed_at: string | null;
      minutes: number;
      verified: boolean;
    }>(
      `SELECT i.title, i.condition::text AS condition, i.evidence::text AS evidence, i.opened_at, i.closed_at,
         round(extract(epoch FROM COALESCE(i.closed_at, NOW()) - i.opened_at) / 60)::int AS minutes,
         i.closed_at IS NOT NULL AND i.healthy_streak >= ${RECOVERY_CHECKS} AS verified
       FROM issues i LEFT JOIN baseline_items b ON b.id = i.baseline_item_id
       WHERE i.customer_id = $1 AND COALESCE(i.closed_at, NOW()) > NOW() - make_interval(days => $2)
         AND (b.kind IS NULL OR b.kind = 'scheduled_search')
       ORDER BY i.opened_at DESC LIMIT 300`,
      [customerId, days],
    );
    return {
      kind: "operations",
      title: `${c.name} · operational health, last ${days} days`,
      days,
      problems: rows.filter((r) => r.evidence !== "integration_failed").length,
      unknown: rows.filter((r) => r.evidence === "integration_failed").length,
      verified: rows.filter((r) => r.verified).length,
      open: rows.filter((r) => !r.closed_at).length,
      rows,
    };
  }

  // AWS accounts over a period (Stage D): coverage, inventory, monthly cost by record type, active findings,
  // configuration changes and AWS issues. Every figure is an AWS read or an OpsX count of AWS reads, said as such.
  @Get("aws")
  async aws(@Query("days") daysRaw?: string) {
    const days = [7, 30, 90].includes(Number(daysRaw)) ? Number(daysRaw) : 30;
    const accounts = await query<{
      id: string;
      name: string;
      account_id: string | null;
      regions: string[];
    }>(
      `SELECT a.id, k.name, a.account_id, a.regions FROM aws_accounts a JOIN connections k ON k.id = a.connection_id ORDER BY k.name`,
    );
    const out = [];
    for (const a of accounts) {
      const [coverage, inventory, findings, changes, issues] =
        await Promise.all([
          query<{ state: string; n: number; missing: string[] }>(
            `SELECT state, count(*)::int AS n, COALESCE(array_agg(DISTINCT missing_action) FILTER (WHERE missing_action IS NOT NULL), '{}') AS missing
           FROM aws_coverage WHERE account_id = $1 GROUP BY state ORDER BY n DESC`,
            [a.id],
          ),
          query<{ category: string | null; type: string; n: number }>(
            `SELECT category, type, count(*)::int AS n FROM aws_resources WHERE account_id = $1 AND gone_at IS NULL
             AND type NOT LIKE '%_finding' GROUP BY category, type ORDER BY category, n DESC`,
            [a.id],
          ),
          query<{ type: string; severity: string; n: number }>(
            `SELECT type, upper(config->>'severity') AS severity, count(*)::int AS n FROM aws_resources
           WHERE account_id = $1 AND gone_at IS NULL AND type LIKE '%_finding'
             AND upper(COALESCE(state, '')) NOT IN ('RESOLVED', 'ARCHIVED', 'SUPPRESSED', 'CLOSED')
           GROUP BY 1, 2 ORDER BY 1, 2`,
            [a.id],
          ),
          query<{ kind: string; source: string; n: number }>(
            `SELECT kind, source, count(*)::int AS n FROM aws_resource_changes
           WHERE account_id = $1 AND at > NOW() - make_interval(days => $2) GROUP BY 1, 2 ORDER BY 1, 2`,
            [a.id, days],
          ),
          query<{
            title: string;
            condition: string;
            opened_at: string;
            closed_at: string | null;
          }>(
            `SELECT title, condition::text AS condition, opened_at, closed_at FROM issues
           WHERE key LIKE 'aws:%' AND key NOT LIKE 'aws:budget:%' AND strpos(key, $1::text) > 0
             AND COALESCE(closed_at, NOW()) > NOW() - make_interval(days => $2)
           ORDER BY opened_at DESC LIMIT 200`,
            [a.id, days],
          ),
        ]);
      out.push({
        id: a.id,
        name: a.name,
        accountId: a.account_id,
        regions: a.regions,
        coverage,
        inventory,
        findings,
        changes,
        issues,
      });
    }
    // Cost lives with the billing connection (usually the payer account), so it is reported once, not per account.
    const months = Math.max(1, Math.ceil(days / 30));
    const cost = await query<{
      billing: string;
      period: string;
      key: string;
      amount: number;
      unit: string;
      estimated: boolean;
    }>(
      `SELECT k.name AS billing, p.period::text AS period, p.key, p.amount::float8 AS amount, p.unit, p.estimated
       FROM aws_cost_points p JOIN aws_billing b ON b.id = p.billing_id JOIN connections k ON k.id = b.connection_id
       WHERE p.granularity = 'month' AND p.dimension = 'record_type'
         AND p.period >= (date_trunc('month', NOW()) - make_interval(months => $1))::date
       ORDER BY k.name, p.period, p.key`,
      [months],
    );
    return {
      kind: "aws",
      title: `AWS accounts · last ${days} days`,
      days,
      accounts: out,
      cost,
      budgetIssues: await query<{
        title: string;
        condition: string;
        opened_at: string;
        closed_at: string | null;
      }>(
        `SELECT title, condition::text AS condition, opened_at, closed_at FROM issues
         WHERE key LIKE 'aws:budget:%' AND COALESCE(closed_at, NOW()) > NOW() - make_interval(days => $1)
         ORDER BY opened_at DESC LIMIT 50`,
        [days],
      ),
    };
  }

  // Evidence pack for one change request: the request, OpsX's report, the decision trail and the proof.
  @Get("evidence/:changeId")
  async evidence(@Param("changeId") id: string) {
    const r = await one<
      Record<string, unknown> & { issue_id: string | null; number: number }
    >(
      `SELECT r.*, ru.name AS requested_by_name, du.name AS decided_by_name, xu.name AS done_by_name,
         i.title AS issue_title, i.closed_at AS issue_closed_at, i.opened_at AS issue_opened_at
       FROM change_requests r LEFT JOIN users ru ON ru.id = r.requested_by LEFT JOIN users du ON du.id = r.decided_by
       LEFT JOIN users xu ON xu.id = r.done_by LEFT JOIN issues i ON i.id = r.issue_id WHERE r.id = $1`,
      [uuid(id)],
    );
    if (!r) throw new NotFoundException();
    const trail = await query(
      "SELECT at, actor_label, action, detail FROM audit_log WHERE target_type = 'change_request' AND target_id = $1 ORDER BY at",
      [id],
    );
    const history = r.issue_id
      ? await query(
          `SELECT evaluated_at, condition, actual FROM assurance_results r JOIN issues i ON i.baseline_item_id = r.baseline_item_id
           WHERE i.id = $1 AND r.evaluated_at > NOW() - interval '7 days' ORDER BY evaluated_at DESC LIMIT 50`,
          [r.issue_id],
        )
      : [];
    return {
      kind: "evidence",
      title: `Evidence pack · CHG-${String(r.number).padStart(3, "0")}`,
      audience: "audit",
      request: r,
      trail,
      history,
    };
  }
}
