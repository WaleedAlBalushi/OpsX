import {
  BadRequestException,
  Controller,
  Get,
  NotFoundException,
  Query,
} from "@nestjs/common";
import { one, query } from "../db";
import { uuid } from "../validate";
import { BASELINE_KINDS } from "./baseline";
import { dayStart } from "./checks";

// Read-only views for the area pages. Each page answers one question from data OpsX already stores.

const STALE_MINUTES = 15;
const TELEMETRY_KINDS = [
  "ingestion_allowance",
  "telemetry_index",
  "telemetry_host",
  "telemetry_sourcetype",
  "telemetry_logtype",
  "telemetry_volume",
  "telemetry_quality",
  "telemetry_forwarder",
];

@Controller()
export class ViewsController {
  // Telemetry: "Is every customer's data arriving, and within its allowance?"
  @Get("telemetry")
  telemetry() {
    return query(
      `SELECT b.id, b.customer_id, c.name AS customer_name, c.status AS customer_status, c.timezone,
         b.kind, b.subject, b.expected_value::float8 AS value, b.unit, b.sensitivity,
         b.late_minutes::float8 AS late_minutes, b.provenance::text AS provenance, b.provenance_note AS note,
         b.log_role, b.log_pattern, r.condition, r.evidence, r.actual, r.explanation, r.detail, r.evaluated_at,
         r.evaluated_at < NOW() - make_interval(mins => $2) AS stale,
         EXISTS (SELECT 1 FROM maintenance_windows m WHERE m.customer_id = b.customer_id
                 AND m.starts_at <= NOW() AND m.ends_at > NOW()) AS maintenance,
         (SELECT i.id FROM issues i WHERE i.baseline_item_id = b.id AND i.closed_at IS NULL LIMIT 1) AS issue_id
       FROM baseline_items b JOIN customers c ON c.id = b.customer_id
       LEFT JOIN LATERAL (SELECT condition, evidence, actual, explanation, detail, evaluated_at FROM assurance_results
                          WHERE baseline_item_id = b.id ORDER BY evaluated_at DESC LIMIT 1) r ON true
       WHERE b.status = 'approved' AND b.kind = ANY($1)
       ORDER BY lower(c.name), b.kind, b.subject`,
      [TELEMETRY_KINDS, STALE_MINUTES],
    );
  }

  // Every host + log type pair discovery learned on customers' own Splunks, approved or not: the Sources page shows
  // event-driven and still-learning log types next to the watched ones, so nothing is silently left out.
  @Get("telemetry/log-types")
  logTypes() {
    return query(
      `SELECT k.customer_id, f.subject, f.value->>'pattern' AS pattern, f.value->>'why' AS why,
         f.value->>'role' AS role, f.value->>'lastBucket' AS last_bucket, f.observed_at AS learned_at
       FROM discovered_facts f JOIN connections k ON k.id = f.connection_id
       WHERE f.kind = 'logtype_pattern' AND k.customer_id IS NOT NULL
       ORDER BY f.subject LIMIT 5000`,
    );
  }

  // SIEM health · Scheduled searches (R2): the scheduler of every Splunk, the approved searches with their latest
  // result, what waits for approval, and every scheduled search OpsX can read (watched or not). Execution only.
  @Get("telemetry/scheduled-searches")
  async scheduledSearches() {
    const servers = await query(
      `SELECT k.id, k.name, k.customer_id, c.name AS customer_name, f.value AS scheduler, f.observed_at
       FROM connections k LEFT JOIN customers c ON c.id = k.customer_id
       LEFT JOIN discovered_facts f ON f.connection_id = k.id AND f.kind = 'scheduler_health'
       WHERE k.kind = 'splunk' ORDER BY k.name`,
    );
    const items = await query(
      `SELECT b.id, b.customer_id, c.name AS customer_name, b.subject, b.expected_value::float8 AS value,
         b.late_minutes::float8 AS late_minutes, b.status::text AS status, b.provenance_note AS note,
         r.condition, r.evidence, r.actual, r.explanation, r.detail, r.evaluated_at,
         r.evaluated_at < NOW() - make_interval(mins => $1) AS stale,
         (SELECT i.id FROM issues i WHERE i.baseline_item_id = b.id AND i.closed_at IS NULL LIMIT 1) AS issue_id
       FROM baseline_items b JOIN customers c ON c.id = b.customer_id
       LEFT JOIN LATERAL (SELECT condition, evidence, actual, explanation, detail, evaluated_at FROM assurance_results
                          WHERE baseline_item_id = b.id ORDER BY evaluated_at DESC LIMIT 1) r ON true
       WHERE b.kind = 'scheduled_search' AND b.status IN ('approved', 'proposed')
       ORDER BY lower(c.name), b.subject`,
      [STALE_MINUTES],
    );
    const known = await query(
      `SELECT f.connection_id, k.name AS connection_name, k.customer_id, f.subject, f.value
       FROM discovered_facts f JOIN connections k ON k.id = f.connection_id
       WHERE f.kind = 'saved_search' ORDER BY k.name, f.subject LIMIT 2000`,
    );
    return { servers, items, known };
  }

  // Infrastructure: "Are the servers behind the service healthy?"
  @Get("infrastructure")
  infrastructure() {
    return query(
      `SELECT k.id, k.name, k.host, k.port, k.status, k.customer_id, c.name AS customer_name,
         h.value AS health, h.observed_at AS health_at, m.value AS resources, m.observed_at AS resources_at,
         k.last_test_at,
         (SELECT json_agg(x ORDER BY x.opened_at DESC) FROM (
            SELECT i.opened_at, i.closed_at, i.condition, i.evidence, i.explanation, i.id FROM issues i
            WHERE i.connection_id = k.id AND (i.closed_at IS NULL OR i.closed_at > NOW() - interval '24 hours')) x) AS problems
       FROM connections k LEFT JOIN customers c ON c.id = k.customer_id
       LEFT JOIN discovered_facts h ON h.connection_id = k.id AND h.kind = 'health_report'
       LEFT JOIN discovered_facts m ON m.connection_id = k.id AND m.kind = 'host_metrics'
       WHERE k.kind = 'splunk' ORDER BY lower(k.name)`,
    );
  }

  // Reports: "What did we deliver to this customer on this day, and what proves it?"
  @Get("reports/daily")
  async daily(
    @Query("customerId") customerId: string,
    @Query("day") day: string,
  ) {
    const customer = await one<{
      id: string;
      name: string;
      status: string;
      timezone: string;
    }>("SELECT id, name, status, timezone FROM customers WHERE id = $1", [
      uuid(customerId ?? ""),
    ]);
    if (!customer) throw new NotFoundException();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day ?? ""))
      throw new BadRequestException("day must be YYYY-MM-DD.");
    // Noon UTC falls on the same local date for every zone within ±12 h; the customer day is 24 h from its midnight.
    const { start, day: localDay } = dayStart(
      new Date(`${day}T12:00:00Z`),
      customer.timezone,
    );
    if (localDay !== day)
      throw new BadRequestException("Unsupported day for this time zone.");
    const end = new Date(start.getTime() + 86_400_000);
    const items = await query(
      `SELECT b.id, b.area, b.kind, b.subject, b.expected_value::float8 AS value, b.unit,
         count(*)::int AS checks,
         count(*) FILTER (WHERE r.condition = 'healthy')::int AS healthy,
         count(*) FILTER (WHERE r.condition = 'degraded')::int AS degraded,
         count(*) FILTER (WHERE r.condition = 'broken')::int AS broken,
         count(*) FILTER (WHERE r.condition = 'unknown')::int AS unknown,
         max((r.detail->>'usedMib')::float8) AS peak_mib,
         (array_agg(r.actual ORDER BY r.evaluated_at DESC))[1] AS last_actual,
         min(r.evaluated_at) AS first_check, max(r.evaluated_at) AS last_check
       FROM baseline_items b
       JOIN assurance_results r ON r.baseline_item_id = b.id AND r.evaluated_at >= $2 AND r.evaluated_at < $3
       WHERE b.customer_id = $1
       GROUP BY b.id ORDER BY b.area, b.kind, b.subject`,
      [customer.id, start, end],
    );
    const issues = await query(
      `SELECT id, title, condition, explanation, opened_at, closed_at FROM issues
       WHERE customer_id = $1 AND opened_at < $3 AND (closed_at IS NULL OR closed_at >= $2)
       ORDER BY opened_at`,
      [customer.id, start, end],
    );
    return {
      customer,
      day,
      from: start,
      to: end,
      // Checks run every 5 minutes, so a full day has about 288 results per expectation.
      expectedChecksPerItem: 288,
      kinds: BASELINE_KINDS,
      items,
      issues,
    };
  }
}
