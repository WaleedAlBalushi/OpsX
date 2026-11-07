import { one, query } from "../db";
import { open } from "../security/secretbox";
import { classify, clientsFor, destroy, type AwsAuth } from "./client";
import { listInstances, listStatus, listVolumes, readMetrics } from "./reads";

// Stage 4a inventory: inventory every 15 min, status and metrics every 5 min (docs/AWS_OPERATIONS_DESIGN.md).
// Read-only. A failed read is recorded per Region and never turns stored resources into "gone" or "healthy".

export interface AccountRow {
  id: string;
  connection_id: string;
  auth_mode: "default_chain" | "assume_role";
  regions: string[];
  ciphertext: string | null;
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
    `SELECT a.id, a.connection_id, a.auth_mode, a.regions, s.ciphertext
     FROM aws_accounts a JOIN connections k ON k.id = a.connection_id LEFT JOIN secrets s ON s.id = k.secret_id
     WHERE ($1::uuid IS NULL OR a.id = $1) ORDER BY a.created_at`,
    [id ?? null],
  );
}

async function mark(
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

async function upsert(
  accountId: string,
  region: string,
  type: string,
  r: {
    id: string;
    name: string | null;
    state: string | null;
    tags: object;
    config: object;
  },
) {
  await query(
    `INSERT INTO aws_resources (account_id, region, type, resource_id, name, state, tags, config, observed_at, gone_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW(), NULL)
     ON CONFLICT (account_id, region, type, resource_id) DO UPDATE SET name = EXCLUDED.name, state = EXCLUDED.state,
       tags = EXCLUDED.tags, config = EXCLUDED.config, observed_at = NOW(), gone_at = NULL`,
    [
      accountId,
      region,
      type,
      r.id,
      r.name,
      r.state,
      JSON.stringify(r.tags),
      JSON.stringify(r.config),
    ],
  );
}

// Only a complete listing may say a resource is gone.
async function markGone(
  accountId: string,
  region: string,
  type: string,
  seen: string[],
) {
  await query(
    `UPDATE aws_resources SET gone_at = NOW() WHERE account_id = $1 AND region = $2 AND type = $3 AND gone_at IS NULL
       AND NOT (resource_id = ANY($4))`,
    [accountId, region, type, seen],
  );
}

export async function readInventory(
  a: AccountRow,
  region: string,
): Promise<{ instances: number; volumes: number }> {
  const c = clientsFor(await authOf(a), region);
  try {
    const inst = await listInstances(c);
    for (const r of inst.rows) await upsert(a.id, region, "ec2_instance", r);
    if (inst.complete)
      await markGone(
        a.id,
        region,
        "ec2_instance",
        inst.rows.map((r) => r.id),
      );
    const vols = await listVolumes(c);
    for (const r of vols.rows) await upsert(a.id, region, "ebs_volume", r);
    if (vols.complete)
      await markGone(
        a.id,
        region,
        "ebs_volume",
        vols.rows.map((r) => r.id),
      );
    await mark(a.id, region, "inventory", true, null);
    return { instances: inst.rows.length, volumes: vols.rows.length };
  } catch (e) {
    const k = classify(e);
    await mark(a.id, region, "inventory", false, `${k.kind}: ${k.code}`);
    throw e;
  } finally {
    destroy(c);
  }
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

const lastInventory = new Map<string, number>();

// Worker job: every account and Region, each in its own try, under a total time budget so Splunk checks never wait.
export async function runAwsReads(
  now = Date.now(),
  budgetMs = 90_000,
): Promise<void> {
  // Only accounts whose Connection Doctor passed (fully or partly): nothing is read before an engineer checked it.
  const ready = new Set(
    (await query<{ id: string }>("SELECT a.id FROM aws_accounts a JOIN connections k ON k.id = a.connection_id WHERE k.status IN ('ok', 'partial')")).map((r) => r.id),
  );
  const list = (await accounts()).filter((a) => ready.has(a.id));
  const deadline = now + budgetMs;
  for (const a of list) {
    for (const region of a.regions) {
      if (Date.now() > deadline) return;
      const key = `${a.id}:${region}`;
      try {
        if (now - (lastInventory.get(key) ?? 0) >= 15 * 60_000 - 15_000) {
          lastInventory.set(key, now);
          await readInventory(a, region);
        }
        await readStatusAndMetrics(a, region);
      } catch (e) {
        console.error(`aws read ${region} failed: ${classify(e).kind}`);
      }
    }
  }
  await query("DELETE FROM aws_metrics WHERE at < NOW() - interval '14 days'");
}
