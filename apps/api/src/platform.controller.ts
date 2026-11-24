import { Controller, Get } from "@nestjs/common";
import type { HealthReport } from "@opsx/contracts";
import { Public } from "./auth/guard";
import { config } from "./config";
import { noContext } from "./db";
import { temporalReachable } from "./temporal";

// OpsX's own health. Public on purpose (used by compose healthchecks and opsxctl) and limited to yes/no facts
// about OpsX itself: never customer data.

@Controller("health")
export class PlatformController {
  @Public()
  @Get()
  async health(): Promise<HealthReport> {
    const checks: HealthReport["checks"] = [];
    try {
      const m = await noContext((tx) =>
        tx.one<{ n: number; workers: number }>(
          `SELECT (SELECT count(*)::int FROM worker_heartbeats WHERE last_beat > now() - interval '2 minutes') AS workers,
                  0 AS n`,
        ),
      );
      checks.push({ name: "database", ok: true, detail: "reachable" });
      checks.push({
        name: "worker",
        ok: (m?.workers ?? 0) > 0,
        detail:
          (m?.workers ?? 0) > 0
            ? `${m!.workers} worker(s) reported in the last 2 minutes`
            : "no worker heartbeat in the last 2 minutes",
      });
    } catch (e) {
      checks.push({ name: "database", ok: false, detail: (e as Error).message.slice(0, 200) });
      checks.push({ name: "worker", ok: false, detail: "unknown: the database isn't reachable" });
    }
    const t = await temporalReachable();
    checks.push({ name: "temporal", ok: t.ok, detail: t.detail });
    return { status: checks.every((c) => c.ok) ? "ok" : "degraded", checks, version: config.version };
  }
}
