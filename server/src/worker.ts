// The worker process: one loop that runs the checks, then every background job in a fixed order.
import { siemKinds } from "./siem/adapters";
import { hostname } from "os";
import { config } from "./config";
import { pool, query } from "./db";
import { runAs } from "./request-context";
import { keepBeating } from "./heartbeat";
import { checkServers } from "./execution/status";
import { KEEP_DAYS } from "./assurance/volume-hours";
import { runDiscovery } from "./assurance/discovery";
import { runAwsChecks } from "./aws/aws-checks";
import { runChecks, runHealthChecks, skipReason } from "./assurance/runner";
import { correlate } from "./assurance/correlate";
import { applyChangeRetention, verifyChanges } from "./assurance/change-verify";
import { applyActivityRetention, ingestActivity } from "./activity/ingest";
import { collectSplunkChanges } from "./connectors/splunk-changes";
import { recoveryTick } from "./recovery/tick";
import {
  recheckBlindPeriods,
  snapshotLastMonth,
} from "./assurance/kpis.controller";

const workerId = `${hostname()}-${process.pid}`;

// Jobs run every worker cycle; slower jobs say how often they are due.
const lastRun = new Map<string, number>();
function due(name: string, everyMs: number): boolean {
  const now = Date.now();
  if (now - (lastRun.get(name) ?? 0) < everyMs) return false;
  lastRun.set(name, now);
  return true;
}
let serverRound: Promise<void> | null = null;
const MINUTE = 60_000;

// Sign of life for /api/health (90 s limit), every 30 s on its own timer (heartbeat.ts), however long a round takes.
const HEARTBEAT_MS = 30_000;
async function beat(): Promise<void> {
  await query(
    `INSERT INTO worker_heartbeat (worker_id, version, last_beat) VALUES ($1, $2, NOW())
     ON CONFLICT (worker_id) DO UPDATE SET version = EXCLUDED.version, last_beat = NOW()`,
    [workerId, config.version],
  );
  await query(
    `DELETE FROM worker_heartbeat WHERE last_beat < NOW() - interval '1 day'`,
  );
}

// Each job runs on its own: one failing job never stops the others or the loop.
const jobs: Array<{ name: string; run: () => Promise<void> }> = [
  {
    name: "expire-sessions",
    run: async () => {
      await query("DELETE FROM sessions WHERE expires_at < NOW()");
    },
  },
  {
    name: "assurance-checks",
    run: async () => {
      if (due("assurance-checks", 5 * MINUTE))
        await runChecks(new Date(), "other");
    },
  },
  {
    // Reporting (silence) checks: Critical and High sources every minute, the others every 5 min.
    name: "silence-checks",
    run: async () => {
      if (due("silence-checks", MINUTE - 5_000))
        await runChecks(new Date(), "silence");
    },
  },
  {
    // AWS conditions AWS itself reports (status impaired, alarm in ALARM, high finding, budget reached, account
    // unreadable) as OpsX issues. Reads OpsX's stored AWS records only; the aws-collector process keeps them current.
    name: "aws-checks",
    run: async () => {
      if (due("aws-checks", 5 * MINUTE)) await runAwsChecks();
    },
  },
  {
    // Can OpsX reach its servers? A round of its own, so a server that doesn't answer holds nobody else up.
    name: "server-status",
    run: async () => {
      if (!due("server-status", 5 * MINUTE)) return;
      if (!serverRound) serverRound = runAs("worker:server-status", null, checkServers).catch((e: Error) => console.error(`server status: ${e.message}`)).finally(() => (serverRound = null));
    },
  },
  {
    name: "splunk-health",
    run: async () => {
      if (due("splunk-health", 5 * MINUTE)) await runHealthChecks();
    },
  },
  {
    // After the checks: group open issues into situations and notify once per situation. Database only.
    name: "situations",
    run: async () => {
      await correlate();
    },
  },
  {
    name: "discovery",
    run: async () => {
      if (!due("discovery", 360 * MINUTE)) return;
      const conns = await query<{ id: string; name: string }>(
        "SELECT id, name FROM connections WHERE kind::text = ANY($1) AND status IN ('ok', 'partial')",
        [siemKinds()],
      );
      for (const c of conns) {
        // A Splunk the checks just found not answering is not discovered now: every discovery read would wait for its
        // own timeout and hold up every customer's checks (30 Nov, Splunk-02 – Cedar). It is tried at the next run.
        const down = skipReason(c.id);
        if (down) {
          console.error(`discovery on ${c.name} skipped: it didn't answer the checks (${down})`);
          continue;
        }
        try {
          await runDiscovery(c.id);
        } catch (error) {
          console.error(
            `discovery on ${c.name} failed: ${(error as Error).message}`,
          );
        }
      }
    },
  },
  {
    // After a reporting alarm recovers: did the data of the blind period arrive later (delayed) or never (missing)?
    name: "blind-recheck",
    run: async () => {
      if (due("blind-recheck", 5 * MINUTE)) await recheckBlindPeriods();
    },
  },
  {
    // Freeze last month's Assurance KPIs once (checked daily).
    name: "kpi-snapshots",
    run: async () => {
      if (due("kpi-snapshots", 1440 * MINUTE)) await snapshotLastMonth();
    },
  },
  {
    name: "results-retention",
    run: async () => {
      if (due("results-retention", 1440 * MINUTE))
        await query(
          "DELETE FROM assurance_results WHERE evaluated_at < NOW() - interval '30 days'",
        );
        await query("DELETE FROM volume_hours WHERE hour < NOW() - make_interval(days => $1)", [KEEP_DAYS]);
    },
  },
  {
    // Change Management C4: implemented changes are verified from the evidence OpsX already records.
    name: "change-verification",
    run: async () => {
      if (due("change-verification", MINUTE)) await verifyChanges();
    },
  },
  {
    name: "change-retention",
    run: async () => {
      if (due("change-retention", 1440 * MINUTE)) await applyChangeRetention();
    },
  },
  {
    // What was changed in Splunk itself, without OpsX.
    name: "splunk-changes",
    run: async () => {
      if (due("splunk-changes", 10 * MINUTE)) await collectSplunkChanges();
    },
  },
  {
    // Unified Activity Log: copy new activity from every source.
    name: "activity-log",
    run: async () => {
      if (due("activity-log", MINUTE - 5_000)) await ingestActivity();
      if (due("activity-retention", 1440 * MINUTE))
        await applyActivityRetention();
    },
  },
  {
    // Recovery exports and restores (ADR-0016): follow running jobs, run due schedules, re-check packages.
    name: "recovery",
    run: async () => {
      if (due("recovery", 10_000)) await recoveryTick();
    },
  },
  // AWS reads moved to their own container (aws-collector.ts, docs/integrations/aws.md).
];

let stopping = false;

async function cycle(): Promise<void> {
  const started = new Date();
  let failed = 0;
  const slow: string[] = [];
  for (const job of jobs) {
    const t = Date.now();
    try {
      await runAs(`worker:${job.name}`, null, () => job.run());
    } catch (error) {
      failed++;
      console.error(`job ${job.name} failed: ${(error as Error).message}`);
    }
    const s = Math.round((Date.now() - t) / 1000);
    if (s >= 10) slow.push(`${job.name} ${s}s`);
  }
  // Which jobs made a round slow, in the worker log (docker compose logs worker).
  if (slow.length) console.log(`slow round: ${slow.join(", ")}`);
  // Recorded so Platform health can show cycle time and missed cycles (OpsX watching itself).
  try {
    await query(
      "INSERT INTO worker_cycles (worker_id, started_at, duration_ms, failed_jobs) VALUES ($1, $2, $3, $4)",
      [workerId, started, Date.now() - started.getTime(), failed],
    );
    if (due("cycles-retention", 1440 * MINUTE))
      await query(
        "DELETE FROM worker_cycles WHERE started_at < NOW() - interval '7 days'",
      );
  } catch (error) {
    console.error(`recording the cycle failed: ${(error as Error).message}`);
  }
}

async function loop(): Promise<void> {
  console.log(
    `OpsX worker ${workerId} started (every ${config.workerIntervalMs} ms)`,
  );
  const stopBeating = keepBeating(() => runAs("worker:heartbeat", null, beat), HEARTBEAT_MS);
  while (!stopping) {
    await cycle();
    await new Promise((r) => setTimeout(r, config.workerIntervalMs));
  }
  stopBeating();
  await pool.end();
}

for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => (stopping = true));
loop();
