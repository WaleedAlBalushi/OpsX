import { Controller, Get, ServiceUnavailableException } from "@nestjs/common";
import { config } from "./config";
import { one, query } from "./db";
import { Public, Roles } from "./auth/guard";
import { Condition, overall } from "./assurance/checks";

const WORKER_STALE_SECONDS = 90;

async function workerState() {
  const beat = await one<{
    worker_id: string;
    version: string;
    last_beat: Date;
    age: number;
  }>(
    "SELECT worker_id, version, last_beat, EXTRACT(EPOCH FROM NOW() - last_beat)::int AS age FROM worker_heartbeat ORDER BY last_beat DESC LIMIT 1",
  );
  return { beat, ok: !!beat && beat.age < WORKER_STALE_SECONDS };
}

@Controller()
export class PlatformController {
  // Minimal public health for load balancers and opsxctl doctor. No details leak here.
  @Public()
  @Get("health")
  async health() {
    try {
      await query("SELECT 1");
    } catch {
      throw new ServiceUnavailableException({ status: "down", db: false });
    }
    const worker = await workerState();
    return {
      status: worker.ok ? "ok" : "degraded",
      db: true,
      worker: worker.ok,
    };
  }

  @Get("overview")
  async overview() {
    const c = await one<Record<string, number>>(`SELECT
      (SELECT count(*) FROM customers)::int AS customers,
      (SELECT count(*) FROM customers WHERE status = 'live')::int AS live_customers,
      (SELECT count(*) FROM connections)::int AS connections,
      (SELECT count(*) FROM connections WHERE status = 'ok')::int AS connections_ok,
      (SELECT count(*) FROM connections WHERE last_test_at IS NOT NULL)::int AS connections_tested,
      (SELECT count(*) FROM users)::int AS users,
      (SELECT count(*) FROM discovery_runs)::int AS discovery_runs,
      (SELECT count(*) FROM baseline_items WHERE status = 'proposed')::int AS baseline_proposed,
      (SELECT count(*) FROM baseline_items WHERE status = 'approved')::int AS baseline_approved,
      (SELECT count(*) FROM issues WHERE closed_at IS NULL)::int AS open_issues,
      (SELECT count(*) FROM change_requests WHERE status = 'requested')::int
        + (SELECT count(*) FROM baseline_items b WHERE b.status = 'proposed' AND EXISTS (
            SELECT 1 FROM baseline_items a WHERE a.customer_id = b.customer_id AND a.kind = b.kind
              AND a.subject = b.subject AND a.status = 'approved'))::int AS changes_waiting,
      (SELECT count(*) FROM change_requests WHERE status = 'requested')::int AS change_requests_waiting,
      (SELECT count(*) FROM workflow_approvals WHERE status = 'pending')::int AS workflow_approvals_waiting,
      (SELECT count(DISTINCT situation_id) FROM issues WHERE closed_at IS NULL AND situation_id IS NOT NULL)::int AS open_situations,
      (SELECT count(*) FROM issues WHERE closed_at IS NULL AND condition = 'broken')::int AS broken_issues`);
    // Latest result per approved item; a result older than 15 min means checks stopped, so it counts as Unknown.
    const latest = await query<{ condition: Condition }>(
      `SELECT CASE WHEN r.evaluated_at < NOW() - interval '15 minutes' THEN 'unknown' ELSE r.condition::text END AS condition
       FROM baseline_items b
       LEFT JOIN LATERAL (SELECT condition, evaluated_at FROM assurance_results
                          WHERE baseline_item_id = b.id ORDER BY evaluated_at DESC LIMIT 1) r ON true
       WHERE b.status = 'approved' AND r.condition IS NOT NULL`,
    );
    const conditions = latest.map((r) => r.condition);
    const tally = Object.fromEntries(
      (["healthy", "degraded", "broken", "unknown"] as const).map((k) => [
        k,
        conditions.filter((c) => c === k).length,
      ]),
    );
    return {
      counts: c,
      // Without results there is no evidence, so the answer is Unknown — never Healthy.
      assurance: {
        evaluated: conditions.length,
        condition: overall(conditions),
        tally,
        reason: conditions.length
          ? `${conditions.length} approved expectation(s) checked against live evidence.`
          : c?.baseline_approved
            ? "Expectations are approved; the first checks run within 5 minutes."
            : c?.connections_ok
              ? "Connections are verified, but nothing is approved yet. Run discovery and approve the proposed baseline."
              : "No verified connection yet, so OpsX cannot collect evidence.",
      },
    };
  }

  @Get("platform")
  @Roles("admin", "soc_lead")
  async platform() {
    const worker = await workerState();
    const migrations = await query<{ filename: string; applied_at: Date }>(
      "SELECT filename, applied_at FROM schema_migrations ORDER BY filename",
    );
    const db = await one<{ version: string; size: string }>(
      "SELECT version() AS version, pg_size_pretty(pg_database_size(current_database())) AS size",
    );
    // Worker cycle time per 10 minutes over 24 h, and gaps where no cycle ran (missed cycles).
    const cycles = await query<{ bucket: string; avg_s: number; max_s: number; n: number; failed: number }>(
      `SELECT date_trunc('hour', started_at) + floor(extract(minute FROM started_at) / 10) * interval '10 min' AS bucket,
         round(avg(duration_ms) / 1000.0, 2)::float8 AS avg_s, round(max(duration_ms) / 1000.0, 2)::float8 AS max_s,
         count(*)::int AS n, sum(failed_jobs)::int AS failed
       FROM worker_cycles WHERE started_at > NOW() - interval '24 hours' GROUP BY 1 ORDER BY 1`,
    );
    const parts = await one<Record<string, unknown>>(
      `SELECT (SELECT max(evaluated_at) FROM assurance_results) AS last_check,
         (SELECT count(*) FROM baseline_items WHERE status = 'approved')::int AS approved,
         (SELECT count(*) FROM connections WHERE kind = 'splunk')::int AS splunk,
         (SELECT count(*) FROM connections WHERE kind = 'splunk' AND status <> 'ok')::int AS splunk_bad,
         (SELECT count(*) FROM issues WHERE closed_at IS NULL AND evidence = 'integration_failed')::int AS connector_errors`,
    );
    return {
      version: config.version,
      now: new Date(),
      intervalMs: config.workerIntervalMs,
      cycles,
      parts,
      worker,
      migrations,
      database: db,
    };
  }
}
