import { query } from "../db";
import { classify } from "./client";
import { pollCloudTrail } from "./cloudtrail";
import { billings, refreshBilling, type BillingRow } from "./billing";
import { collector, COLLECTORS } from "./collectors";
import type { AwsCollector } from "./collectors/types";
import {
  enabledRegions,
  GLOBAL,
  globalCollectors,
  regionalCollectors,
  runCollector,
  type Account,
} from "./discovery";
import {
  accounts,
  authOf,
  mark,
  readStatusAndMetrics,
  scopeRegions,
  type AccountRow,
} from "./inventory";

// What the aws-collector process does each cycle: for every account whose doctor passed, run each collector that is
// due (its interval passed, or someone asked for a refresh) in every Region in scope, plus the 5-minute monitoring
// read, with a small concurrency limit. Each task has its own try: one failed Region or service never stops the others.

export interface Task {
  account: AccountRow;
  col: AwsCollector | null; // null = monitoring read (status checks + CloudWatch), or the CloudTrail poll
  trail?: boolean;
  region: string;
  apiRegion: string;
}

const REGIONS_EVERY_MS = 6 * 3_600_000;
const MONITOR_EVERY_MS = 5 * 60_000;
const lastMonitor = new Map<string, number>();
const lastTrail = new Map<string, number>();
const TRAIL_EVERY_MS = 5 * 60_000;

// Due when never tried, its interval passed since the last attempt, or a refresh was requested for it.
export function isDue(
  lastAttempt: Date | null,
  intervalMin: number,
  now: number,
  requested: boolean,
): boolean {
  if (requested || !lastAttempt) return true;
  return now - lastAttempt.getTime() >= intervalMin * 60_000 - 15_000;
}

// Small promise pool: at most `limit` tasks at once.
export async function pool<T>(
  items: T[],
  limit: number,
  run: (t: T) => Promise<void>,
): Promise<void> {
  let next = 0;
  const workers = Array.from(
    { length: Math.max(1, Math.min(limit, items.length)) },
    async () => {
      while (next < items.length) {
        const item = items[next++]!;
        await run(item);
      }
    },
  );
  await Promise.all(workers);
}

async function refreshRegions(a: AccountRow): Promise<AccountRow> {
  if (a.region_mode !== "all") return a;
  const fresh =
    a.enabled_regions_at &&
    Date.now() - new Date(a.enabled_regions_at).getTime() < REGIONS_EVERY_MS;
  if (fresh) return a;
  try {
    const list = await enabledRegions(
      await authOf(a),
      a.regions[0] ?? "us-east-1",
    );
    if (list.length) {
      await query(
        "UPDATE aws_accounts SET enabled_regions = $2, enabled_regions_at = NOW(), updated_at = NOW() WHERE id = $1",
        [a.id, list],
      );
      await query(
        `INSERT INTO aws_coverage (account_id, region, collector, state, count, last_attempt, last_success)
         VALUES ($1, $2, 'ec2.regions', 'complete', $3, NOW(), NOW())
         ON CONFLICT (account_id, region, collector) DO UPDATE SET state = 'complete', count = $3, last_attempt = NOW(), last_success = NOW(), error = NULL, missing_action = NULL`,
        [a.id, GLOBAL, list.length],
      );
      return {
        ...a,
        enabled_regions: list,
        enabled_regions_at: new Date().toISOString(),
      };
    }
  } catch (e) {
    const k = classify(e);
    await query(
      `INSERT INTO aws_coverage (account_id, region, collector, state, last_attempt, error, missing_action, note)
       VALUES ($1, $2, 'ec2.regions', $3, NOW(), $4, $5, 'Enabled Regions unknown: OpsX reads only the registered Regions until this works.')
       ON CONFLICT (account_id, region, collector) DO UPDATE SET state = $3, last_attempt = NOW(), error = $4, missing_action = $5, note = EXCLUDED.note`,
      [
        a.id,
        GLOBAL,
        k.kind === "permission" ? "denied" : "failed",
        `${k.code}: ${k.message}`.slice(0, 400),
        k.kind === "permission" ? "ec2:DescribeRegions" : null,
      ],
    );
  }
  return a;
}

export async function planCycle(
  now = Date.now(),
): Promise<{ tasks: Task[]; requestIds: number[] }> {
  // Only accounts whose Connection Doctor passed (fully or partly): nothing is read before an engineer checked it.
  const ready = (await accounts()).filter(
    (a) => a.status === "ok" || a.status === "partial",
  );
  const requests = await query<{
    id: string;
    account_id: string;
    region: string | null;
    collector: string | null;
  }>(
    "SELECT id, account_id, region, collector FROM aws_refresh_requests WHERE done_at IS NULL ORDER BY requested_at LIMIT 500",
  );
  const tasks: Task[] = [];
  for (const raw of ready) {
    const a = await refreshRegions(raw);
    const home = a.regions[0] ?? "us-east-1";
    const regions = scopeRegions(a);
    const cov = new Map(
      (
        await query<{
          region: string;
          collector: string;
          last_attempt: Date | null;
        }>(
          "SELECT region, collector, last_attempt FROM aws_coverage WHERE account_id = $1",
          [a.id],
        )
      ).map((r) => [`${r.region}|${r.collector}`, r.last_attempt]),
    );
    const asked = (region: string, col: string) =>
      requests.some(
        (q) =>
          q.account_id === a.id &&
          (!q.region || q.region === region) &&
          (!q.collector || q.collector === col),
      );
    for (const region of regions) {
      for (const col of regionalCollectors(a.collectors_off))
        if (
          isDue(
            cov.get(`${region}|${col.id}`) ?? null,
            col.intervalMin,
            now,
            asked(region, col.id),
          )
        )
          tasks.push({ account: a, col, region, apiRegion: region });
      const mk = `${a.id}|${region}`;
      if (
        now - (lastMonitor.get(mk) ?? 0) >= MONITOR_EVERY_MS - 15_000 ||
        asked(region, "monitoring")
      ) {
        lastMonitor.set(mk, now);
        tasks.push({ account: a, col: null, region, apiRegion: region });
      }
      // CloudTrail write events: an accelerator for the re-reads, every 5 minutes (unless switched off).
      if (!a.collectors_off.includes("cloudtrail.events") && now - (lastTrail.get(mk) ?? 0) >= TRAIL_EVERY_MS - 15_000) {
        lastTrail.set(mk, now);
        tasks.push({ account: a, col: null, trail: true, region, apiRegion: region });
      }
    }
    for (const col of globalCollectors(a.collectors_off))
      if (
        isDue(
          cov.get(`${GLOBAL}|${col.id}`) ?? null,
          col.intervalMin,
          now,
          asked(GLOBAL, col.id),
        )
      )
        tasks.push({ account: a, col, region: GLOBAL, apiRegion: home });
  }
  // Monitoring and network first: they change most and feed the diagram.
  const order = (t: Task) =>
    t.trail ? -1 : t.col === null ? 0 : t.col.category === "network" ? 1 : 2;
  tasks.sort((x, y) => order(x) - order(y));
  return {
    tasks,
    requestIds: requests
      .filter((r) => ready.some((a) => a.id === r.account_id))
      .map((r) => Number(r.id)),
  };
}

export interface CycleSummary {
  tasks: number;
  ok: number;
  failed: number;
  changes: number;
  ms: number;
}

export async function runCycle(
  concurrency: number,
  budgetMs: number,
): Promise<CycleSummary> {
  const started = Date.now();
  const { tasks, requestIds } = await planCycle(started);
  const deadline = started + budgetMs;
  let ok = 0;
  let failed = 0;
  let changes = 0;
  await pool(tasks, concurrency, async (t) => {
    if (Date.now() > deadline) return; // the rest are still due next cycle
    const account: Account = {
      id: t.account.id,
      auth: await authOf(t.account),
      awsAccountId: t.account.account_id,
    };
    try {
      if (t.col) {
        const r = await runCollector(account, t.col, t.region, t.apiRegion);
        changes += r.changes;
        // Keeps the 4a freshness line ("EC2 and EBS inventory") current.
        if (t.col.id === "ec2.instances")
          await mark(t.account.id, t.region, "inventory", r.state === "complete" || r.state === "partial", r.error);
        if (r.state === "complete" || r.state === "partial") ok++;
        else failed++;
      } else if (t.trail) {
        await pollCloudTrail({ id: t.account.id, auth: account.auth, off: t.account.collectors_off }, t.region);
        ok++;
      } else {
        await readStatusAndMetrics(t.account, t.region);
        ok++;
      }
    } catch (e) {
      failed++;
      console.error(
        `aws ${t.col?.id ?? (t.trail ? "cloudtrail" : "monitoring")} ${t.region} failed: ${classify(e).kind}`,
      );
    }
  });
  if (requestIds.length)
    await query(
      "UPDATE aws_refresh_requests SET done_at = NOW() WHERE id = ANY($1)",
      [requestIds],
    );
  // Billing (B1): one connection at a time, only when due, within each connection's daily request budget.
  for (const b of await billings()) {
    if (Date.now() > deadline || !billingDue(b, Date.now())) continue;
    try {
      await refreshBilling(b);
      ok++;
    } catch (e) {
      failed++;
      console.error(`aws billing ${b.id} failed: ${classify(e).kind}`);
    }
  }
  return { tasks: tasks.length, ok, failed, changes, ms: Date.now() - started };
}

// Daily housekeeping: bounded history.
export async function retention(): Promise<void> {
  await query("DELETE FROM aws_metrics WHERE at < NOW() - interval '14 days'");
  await query(
    "DELETE FROM aws_resource_changes WHERE at < NOW() - interval '180 days'",
  );
  await query(
    "DELETE FROM aws_resources WHERE gone_at < NOW() - interval '30 days'",
  );
  await query(
    "DELETE FROM aws_refresh_requests WHERE requested_at < NOW() - interval '7 days'",
  );
  // CloudTrail audit events: 90 days (owner decision 6).
  await query("DELETE FROM aws_cloudtrail_events WHERE event_time < NOW() - interval '90 days'");
}

export { collector, COLLECTORS };

// A billing refresh is due when asked for, never tried, or its interval passed (and at least an hour since the last
// attempt, so a used-up request budget or a failing API isn't retried every cycle).
export function billingDue(b: Pick<BillingRow, "status" | "last_refresh" | "refresh_requested_at" | "refresh_hours" | "parts">, now: number): boolean {
  if (b.status !== "ok" && b.status !== "partial") return false;
  const lastAttempt = b.parts?.daily?.at ? new Date(b.parts.daily.at).getTime() : null;
  const requested = b.refresh_requested_at ? new Date(b.refresh_requested_at).getTime() : null;
  if (requested && (!lastAttempt || requested > lastAttempt)) return true;
  if (!lastAttempt) return true;
  const lastOk = b.last_refresh ? new Date(b.last_refresh).getTime() : 0;
  // A new UTC month (AWS bills in UTC months): one extra refresh 3 h in, so the month's first figures don't wait for
  // the interval (owner decision D2, 1 Dec; about one or two Cost Explorer requests a month).
  const d = new Date(now);
  const monthStart = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
  if (lastOk < monthStart && now - monthStart >= 3 * 3_600_000 && now - lastAttempt >= 3_600_000) return true;
  return now - lastOk >= b.refresh_hours * 3_600_000 && now - lastAttempt >= 3_600_000;
}
