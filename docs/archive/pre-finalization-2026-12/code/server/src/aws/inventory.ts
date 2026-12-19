import { one, query } from "../db";
import { open } from "../security/secretbox";
import { classify, clientsFor, destroy, type AwsAuth } from "./client";
import { listStatus, readMetrics } from "./reads";

// AWS account rows and the 5-minute monitoring read (EC2 status checks, CloudWatch). Inventory itself is read by the
// collectors (aws/collectors, aws/discovery.ts) in the aws-collector process. Read-only. A failed read is recorded
// per Region and never turns stored resources into "gone" or "healthy".

export interface AccountRow {
  id: string;
  connection_id: string;
  auth_mode: "default_chain" | "assume_role";
  regions: string[];
  ciphertext: string | null;
  account_id: string | null;
  region_mode: "all" | "list";
  excluded_regions: string[];
  enabled_regions: string[] | null;
  enabled_regions_at: string | null;
  collectors_off: string[];
  status: string | null;
}

// The Regions OpsX reads for an account: every enabled Region minus the excluded ones ("all"), or the given list.
// Until the enabled Regions are known, the registered list is used.
export function scopeRegions(a: Pick<AccountRow, "region_mode" | "regions" | "excluded_regions" | "enabled_regions">): string[] {
  if (a.region_mode === "all" && a.enabled_regions?.length)
    return a.enabled_regions.filter((r) => !a.excluded_regions.includes(r));
  return a.regions;
}

export async function authOf(a: {
  auth_mode: string;
  ciphertext: string | null;
}): Promise<AwsAuth> {
  if (a.auth_mode !== "assume_role") return { mode: "default_chain" };
  const s = a.ciphertext
    ? (JSON.parse(open(a.ciphertext)) as {
        roleArn?: string;
        externalId?: string | null;
      })
    : {};
  if (!s.roleArn) throw new Error("This AWS account has no role ARN stored.");
  return {
    mode: "assume_role",
    roleArn: s.roleArn,
    externalId: s.externalId ?? null,
  };
}

export async function accounts(id?: string): Promise<AccountRow[]> {
  return query<AccountRow>(
    `SELECT a.id, a.connection_id, a.auth_mode, a.regions, s.ciphertext, a.account_id, a.region_mode, a.excluded_regions,
       a.enabled_regions, a.enabled_regions_at, a.collectors_off, k.status
     FROM aws_accounts a JOIN connections k ON k.id = a.connection_id LEFT JOIN secrets s ON s.id = k.secret_id
     WHERE ($1::uuid IS NULL OR a.id = $1) ORDER BY a.created_at`,
    [id ?? null],
  );
}

export async function mark(
  accountId: string,
  region: string,
  part: string,
  ok: boolean,
  error: string | null,
) {
  await query(
    `UPDATE aws_accounts SET last_read = jsonb_set(last_read, $2::text[], $3::jsonb, true), updated_at = NOW() WHERE id = $1`,
    [
      accountId,
      [`${region}:${part}`],
      JSON.stringify({ at: new Date().toISOString(), ok, error }),
    ],
  );
}

export async function readStatusAndMetrics(
  a: AccountRow,
  region: string,
): Promise<{ status: number; points: number }> {
  const c = clientsFor(await authOf(a), region);
  let status = 0;
  let points = 0;
  try {
    try {
      const rows = await listStatus(c);
      for (const s of rows) {
        await query(
          `UPDATE aws_resources SET status = $4, status_at = NOW(), state = COALESCE($5, state)
           WHERE account_id = $1 AND region = $2 AND type = 'ec2_instance' AND resource_id = $3`,
          [a.id, region, s.id, JSON.stringify(s), s.state],
        );
      }
      status = rows.length;
      await mark(a.id, region, "status", true, null);
    } catch (e) {
      const k = classify(e);
      await mark(a.id, region, "status", false, `${k.kind}: ${k.code}`);
    }
    // Metrics only for instances that exist now; from the newest stored point (at most 3 h back) to now.
    const ids = (
      await query<{ resource_id: string }>(
        `SELECT resource_id FROM aws_resources WHERE account_id = $1 AND region = $2 AND type = 'ec2_instance' AND gone_at IS NULL
         ORDER BY resource_id LIMIT 200`,
        [a.id, region],
      )
    ).map((r) => r.resource_id);
    if (ids.length) {
      try {
        const last = await one<{ at: string | null }>(
          "SELECT max(at) AS at FROM aws_metrics WHERE account_id = $1 AND region = $2",
          [a.id, region],
        );
        const to = new Date();
        const floor = to.getTime() - 3 * 3_600_000;
        const from = new Date(
          Math.max(
            floor,
            last?.at ? new Date(last.at).getTime() - 10 * 60_000 : floor,
          ),
        );
        const pts = await readMetrics(c, ids, from, to);
        for (const p of pts)
          await query(
            `INSERT INTO aws_metrics (account_id, region, resource_id, metric, at, value) VALUES ($1, $2, $3, $4, $5, $6)
             ON CONFLICT (account_id, region, resource_id, metric, at) DO UPDATE SET value = EXCLUDED.value`,
            [a.id, region, p.instanceId, p.metric, p.at, p.value],
          );
        points = pts.length;
        await mark(a.id, region, "metrics", true, null);
      } catch (e) {
        const k = classify(e);
        await mark(a.id, region, "metrics", false, `${k.kind}: ${k.code}`);
      }
    }
    return { status, points };
  } finally {
    destroy(c);
  }
}

