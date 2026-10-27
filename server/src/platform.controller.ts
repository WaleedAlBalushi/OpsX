import { Controller, Get, ServiceUnavailableException } from "@nestjs/common";
import { config } from "./config";
import { one, query } from "./db";
import { Public, Roles } from "./auth/guard";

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
      (SELECT count(*) FROM service_packages)::int AS packages,
      (SELECT count(*) FROM package_expectations)::int AS expectations,
      (SELECT count(*) FROM customer_packages)::int AS assignments,
      (SELECT count(*) FROM connections)::int AS connections,
      (SELECT count(*) FROM connections WHERE status = 'ok')::int AS connections_ok,
      (SELECT count(*) FROM connections WHERE last_test_at IS NOT NULL)::int AS connections_tested,
      (SELECT count(*) FROM users)::int AS users`);
    return {
      counts: c,
      // No assurance checks run yet, so every result is Unknown — never Healthy.
      assurance: {
        evaluated: 0,
        condition: "Unknown",
        reason: c?.connections_ok
          ? "Connections are verified, but no assurance checks run yet — discovery and approved baselines come next."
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
    return {
      version: config.version,
      now: new Date(),
      worker,
      migrations,
      database: db,
    };
  }
}
