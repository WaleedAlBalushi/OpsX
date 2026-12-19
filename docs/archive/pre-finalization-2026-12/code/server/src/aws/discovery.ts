import { createHash } from "crypto";
import { DescribeRegionsCommand, EC2Client } from "@aws-sdk/client-ec2";
import { query, tx } from "../db";
import { classify, sdkConfig, type AwsAuth } from "./client";
import { COLLECTORS } from "./collectors";
import type {
  AwsCollector,
  CollectCtx,
  CollectResult,
  ResourceRow,
} from "./collectors/types";

// The discovery engine (docs/AWS_ACCOUNT_INTELLIGENCE_PLAN.md §3). Runs one collector for one account and Region,
// then stores what it read: resources (upsert), links (replaced), changes (hash diff against the last read) and
// coverage. Rules: a failed read never marks anything gone or healthy; only a complete listing marks a resource
// gone; the first successful read of a collector is the baseline and records no changes.

export const GLOBAL = "global";
const MAX_CONFIG_BYTES = 200_000;
const MAX_DIFF_BYTES = 20_000;

export interface Account {
  id: string;
  auth: AwsAuth;
  awsAccountId: string | null;
}

export type CoverageState =
  | "complete"
  | "partial"
  | "denied"
  | "not_enabled"
  | "not_supported"
  | "failed"
  | "never";

// Stable JSON (sorted keys) so the same configuration always hashes the same.
export function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  if (v && typeof v === "object")
    return `{${Object.keys(v as object)
      .sort()
      .filter((k) => (v as Record<string, unknown>)[k] !== undefined)
      .map(
        (k) =>
          `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`,
      )
      .join(",")}}`;
  return JSON.stringify(v ?? null);
}

export const hashOf = (
  r: Pick<ResourceRow, "name" | "state" | "tags" | "config">,
) =>
  createHash("sha256")
    .update(stable({ n: r.name, s: r.state, t: r.tags, c: r.config }))
    .digest("hex")
    .slice(0, 32);

// Which parts changed: name, state, tags, or a top-level configuration key. Only those parts are kept as before/after.
export function diff(
  before: {
    name: string | null;
    state: string | null;
    tags: Record<string, string>;
    config: Record<string, unknown>;
  },
  after: {
    name: string | null;
    state: string | null;
    tags: Record<string, string>;
    config: Record<string, unknown>;
  },
): {
  fields: string[];
  before: Record<string, unknown>;
  after: Record<string, unknown>;
} {
  const fields: string[] = [];
  const b: Record<string, unknown> = {};
  const a: Record<string, unknown> = {};
  const check = (key: string, x: unknown, y: unknown) => {
    if (stable(x) !== stable(y)) {
      fields.push(key);
      b[key] = x ?? null;
      a[key] = y ?? null;
    }
  };
  check("name", before.name, after.name);
  check("state", before.state, after.state);
  check("tags", before.tags, after.tags);
  for (const k of [
    ...new Set([
      ...Object.keys(before.config ?? {}),
      ...Object.keys(after.config ?? {}),
    ]),
  ].sort())
    check(`config.${k}`, before.config?.[k], after.config?.[k]);
  const cap = (o: Record<string, unknown>) =>
    JSON.stringify(o).length > MAX_DIFF_BYTES
      ? { _truncated: true, fields }
      : o;
  return { fields, before: cap(b), after: cap(a) };
}

// Keeps very large configurations bounded: the keys stay, the values are dropped with a note.
export function bounded(
  config: Record<string, unknown>,
): Record<string, unknown> {
  return JSON.stringify(config).length <= MAX_CONFIG_BYTES
    ? config
    : { _truncated: true, keys: Object.keys(config) };
}

// "User: arn... is not authorized to perform: ec2:DescribeVpcs" → "ec2:DescribeVpcs".
export function missingAction(message: string, fallback: string[]): string {
  const m = /perform:?\s+([a-z0-9-]+:[A-Za-z0-9]+)/.exec(message);
  return m?.[1] ?? fallback.join(", ");
}

// A context whose clients are created once per run and destroyed after it.
export function makeCtx(account: Account, region: string, apiRegion: string) {
  const made = new Map<string, { destroy(): void }>();
  const ctx: CollectCtx = {
    region,
    apiRegion,
    awsAccountId: account.awsAccountId,
    client<T extends { destroy(): void }>(
      ctor: new (config: any) => T,
      r?: string,
    ): T {
      const reg = r ?? apiRegion;
      const key = `${ctor.name}|${reg}`;
      let c = made.get(key) as T | undefined;
      if (!c) {
        c = new ctor(sdkConfig(account.auth, reg));
        made.set(key, c);
      }
      return c;
    },
  };
  return { ctx, close: () => made.forEach((c) => c.destroy()) };
}

export interface RunOutcome {
  state: CoverageState;
  count: number | null;
  changes: number;
  error: string | null;
}

// Runs one collector and stores the result. `region` is a real Region for regional collectors, GLOBAL otherwise
// (then `apiRegion` is the account's home Region).
export async function runCollector(
  account: Account,
  col: AwsCollector,
  region: string,
  apiRegion: string,
): Promise<RunOutcome> {
  const started = Date.now();
  const { ctx, close } = makeCtx(account, region, apiRegion);
  let result: CollectResult;
  try {
    result = await col.collect(ctx);
  } catch (e) {
    const outcome = failureOf(e, col);
    await coverage(account.id, region, col.id, {
      state: outcome.state,
      count: null,
      duration: Date.now() - started,
      error: outcome.error,
      missing: outcome.missing,
      note: outcome.note,
      success: false,
    });
    return {
      state: outcome.state,
      count: null,
      changes: 0,
      error: outcome.error,
    };
  } finally {
    close();
  }
  const changes = await store(account.id, col, region, result);
  await coverage(account.id, region, col.id, {
    state: result.complete ? "complete" : "partial",
    count: result.rows.length,
    duration: Date.now() - started,
    error: null,
    missing: null,
    note:
      result.note ??
      (result.complete
        ? null
        : "Listing stopped at OpsX's page limit: resources missing from it are not marked gone."),
    success: true,
  });
  return {
    state: result.complete ? "complete" : "partial",
    count: result.rows.length,
    changes,
    error: null,
  };
}

export function failureOf(
  e: unknown,
  col: AwsCollector,
): {
  state: CoverageState;
  error: string;
  missing: string | null;
  note: string | null;
} {
  if ((e as Error)?.name === "NotEnabled")
    return {
      state: "not_enabled",
      error: "NotEnabled",
      missing: null,
      note: (e as Error).message,
    };
  const k = classify(e);
  if (k.kind === "permission")
    return {
      state: "denied",
      error: `${k.code}: ${k.message}`.slice(0, 1300),
      missing: missingAction(k.message, col.actions),
      note: null,
    };
  if (k.kind === "region")
    return {
      state: "not_supported",
      error: `${k.code}: ${k.message}`.slice(0, 1300),
      missing: null,
      note: "Region not enabled for this account, or the service isn't offered there.",
    };
  return {
    state: "failed",
    error: `${k.kind}: ${k.code}: ${k.message}`.slice(0, 400),
    missing: null,
    note: null,
  };
}

async function coverage(
  accountId: string,
  region: string,
  collector: string,
  c: {
    state: CoverageState;
    count: number | null;
    duration: number;
    error: string | null;
    missing: string | null;
    note: string | null;
    success: boolean;
  },
) {
  await query(
    `INSERT INTO aws_coverage (account_id, region, collector, state, count, last_attempt, last_success, duration_ms, error, missing_action, note)
     VALUES ($1, $2, $3, $4, $5, NOW(), CASE WHEN $6 THEN NOW() END, $7, $8, $9, $10)
     ON CONFLICT (account_id, region, collector) DO UPDATE SET state = EXCLUDED.state,
       count = COALESCE(EXCLUDED.count, aws_coverage.count), last_attempt = NOW(),
       last_success = COALESCE(EXCLUDED.last_success, aws_coverage.last_success), duration_ms = EXCLUDED.duration_ms,
       error = EXCLUDED.error, missing_action = EXCLUDED.missing_action, note = EXCLUDED.note`,
    [
      accountId,
      region,
      collector,
      c.state,
      c.count,
      c.success,
      c.duration,
      c.error,
      c.missing,
      c.note,
    ],
  );
}

interface Existing {
  type: string;
  resource_id: string;
  region: string;
  name: string | null;
  state: string | null;
  tags: Record<string, string>;
  config: Record<string, unknown>;
  config_hash: string | null;
  gone_at: string | null;
}

async function store(
  accountId: string,
  col: AwsCollector,
  region: string,
  result: CollectResult,
): Promise<number> {
  return tx(async (db) => {
    const scope = col.scope === "global" ? null : region;
    const baseline = !(
      await db.query(
        "SELECT 1 FROM aws_coverage WHERE account_id = $1 AND region = $2 AND collector = $3 AND last_success IS NOT NULL",
        [accountId, region, col.id],
      )
    ).rowCount;
    const existing = new Map<string, Existing>();
    for (const e of (
      await db.query<Existing>(
        `SELECT type, resource_id, region, name, state, tags, config, config_hash, gone_at FROM aws_resources
         WHERE account_id = $1 AND collector = $2 AND ($3::text IS NULL OR region = $3)`,
        [accountId, col.id, scope],
      )
    ).rows)
      existing.set(`${e.type}|${e.region}|${e.resource_id}`, e);

    const changes: Array<Record<string, unknown>> = [];
    const seen = new Set<string>();
    const records = result.rows.map((r) => {
      const reg = col.scope === "global" ? (r.region ?? GLOBAL) : region;
      const config = bounded(r.config);
      const hash = hashOf({ ...r, config });
      const key = `${r.type}|${reg}|${r.id}`;
      seen.add(key);
      const old = existing.get(key);
      if (!baseline) {
        if (!old || old.gone_at)
          changes.push({
            region: reg,
            type: r.type,
            resource_id: r.id,
            name: r.name,
            kind: "created",
            fields: [],
            before: null,
            after: { name: r.name, state: r.state },
          });
        else if (old.config_hash && old.config_hash !== hash) {
          const d = diff(old, {
            name: r.name,
            state: r.state,
            tags: r.tags,
            config,
          });
          if (d.fields.length)
            changes.push({
              region: reg,
              type: r.type,
              resource_id: r.id,
              name: r.name,
              kind: "changed",
              fields: d.fields,
              before: d.before,
              after: d.after,
            });
        }
      }
      return {
        region: reg,
        type: r.type,
        resource_id: r.id,
        name: r.name,
        state: r.state,
        arn: r.arn ?? null,
        tags: r.tags,
        config,
        status: r.status ?? null,
        has_status: r.status !== undefined,
        source_time: r.sourceTime ?? null,
        hash,
      };
    });

    // Bulk upsert in chunks. `status` is only written when the collector supplies it (EC2 status checks come from the
    // monitoring read, not from DescribeInstances).
    for (let i = 0; i < records.length; i += 500)
      await db.query(
        `INSERT INTO aws_resources (account_id, region, type, resource_id, name, state, arn, tags, config, status, status_at,
           collector, service, category, source, source_time, config_hash, observed_at, gone_at)
         SELECT $1, x.region, x.type, x.resource_id, x.name, x.state, x.arn, x.tags, x.config,
           CASE WHEN x.has_status THEN x.status END, CASE WHEN x.has_status THEN NOW() END,
           $2, $3, $4, $5, x.source_time, x.hash, NOW(), NULL
         FROM jsonb_to_recordset($6::jsonb) AS x(region text, type text, resource_id text, name text, state text, arn text,
           tags jsonb, config jsonb, status jsonb, has_status boolean, source_time timestamptz, hash text)
         ON CONFLICT (account_id, region, type, resource_id) DO UPDATE SET name = EXCLUDED.name, state = EXCLUDED.state,
           arn = COALESCE(EXCLUDED.arn, aws_resources.arn), tags = EXCLUDED.tags, config = EXCLUDED.config,
           status = CASE WHEN EXCLUDED.status_at IS NOT NULL THEN EXCLUDED.status ELSE aws_resources.status END,
           status_at = COALESCE(EXCLUDED.status_at, aws_resources.status_at),
           collector = EXCLUDED.collector, service = EXCLUDED.service, category = EXCLUDED.category, source = EXCLUDED.source,
           source_time = EXCLUDED.source_time, config_hash = EXCLUDED.config_hash, observed_at = NOW(), gone_at = NULL`,
        [
          accountId,
          col.id,
          col.service,
          col.category,
          col.id === "re.resources" ? "resource_explorer" : "api",
          JSON.stringify(records.slice(i, i + 500)),
        ],
      );

    // Only a complete listing may say a resource is gone.
    if (result.complete) {
      const gone = [...existing.values()].filter(
        (e) =>
          !e.gone_at && !seen.has(`${e.type}|${e.region}|${e.resource_id}`),
      );
      if (gone.length) {
        await db.query(
          `UPDATE aws_resources r SET gone_at = NOW() FROM jsonb_to_recordset($3::jsonb) AS x(type text, region text, resource_id text)
           WHERE r.account_id = $1 AND r.collector = $2 AND r.type = x.type AND r.region = x.region AND r.resource_id = x.resource_id`,
          [
            accountId,
            col.id,
            JSON.stringify(
              gone.map((g) => ({
                type: g.type,
                region: g.region,
                resource_id: g.resource_id,
              })),
            ),
          ],
        );
        if (!baseline)
          for (const g of gone)
            changes.push({
              region: g.region,
              type: g.type,
              resource_id: g.resource_id,
              name: g.name,
              kind: "deleted",
              fields: [],
              before: { name: g.name, state: g.state },
              after: null,
            });
      }
    }

    // Links: replaced for the resources this read saw (all of them after a complete listing).
    const linkRegion = col.scope === "global" ? GLOBAL : region;
    const fromIds = [...new Set(result.links.map((l) => l.fromId))];
    if (result.complete)
      await db.query(
        "DELETE FROM aws_resource_links WHERE account_id = $1 AND collector = $2 AND region = $3",
        [accountId, col.id, linkRegion],
      );
    else if (fromIds.length)
      await db.query(
        "DELETE FROM aws_resource_links WHERE account_id = $1 AND collector = $2 AND region = $3 AND from_id = ANY($4)",
        [accountId, col.id, linkRegion, fromIds],
      );
    for (let i = 0; i < result.links.length; i += 1000)
      await db.query(
        `INSERT INTO aws_resource_links (account_id, region, collector, from_type, from_id, relation, to_type, to_id, layer, evidence, observed_at)
         SELECT $1, $2, $3, x.from_type, x.from_id, x.relation, x.to_type, x.to_id, x.layer, x.evidence, NOW()
         FROM jsonb_to_recordset($4::jsonb) AS x(from_type text, from_id text, relation text, to_type text, to_id text, layer text, evidence jsonb)
         ON CONFLICT (account_id, collector, region, from_type, from_id, relation, to_type, to_id) DO UPDATE SET layer = EXCLUDED.layer,
           evidence = EXCLUDED.evidence, observed_at = NOW()`,
        [
          accountId,
          linkRegion,
          col.id,
          JSON.stringify(
            result.links.slice(i, i + 1000).map((l) => ({
              from_type: l.fromType,
              from_id: l.fromId,
              relation: l.relation,
              to_type: l.toType,
              to_id: l.toId,
              layer: l.layer ?? "configured",
              evidence: l.evidence,
            })),
          ),
        ],
      );

    if (changes.length)
      await db.query(
        `INSERT INTO aws_resource_changes (account_id, region, type, resource_id, name, kind, source, fields, before, after)
         SELECT $1, x.region, x.type, x.resource_id, x.name, x.kind, 'opsx_diff', x.fields, x.before, x.after
         FROM jsonb_to_recordset($2::jsonb) AS x(region text, type text, resource_id text, name text, kind text, fields text[], before jsonb, after jsonb)`,
        [accountId, JSON.stringify(changes)],
      );
    return changes.length;
  });
}

// Regions enabled in the account (opt-in Regions only when the owner opted in). OpsX never enables a Region.
export async function enabledRegions(
  auth: AwsAuth,
  homeRegion: string,
): Promise<string[]> {
  const ec2 = new EC2Client(sdkConfig(auth, homeRegion));
  try {
    const o = await ec2.send(new DescribeRegionsCommand({ AllRegions: false }));
    return (o.Regions ?? [])
      .filter((r) => r.RegionName && r.OptInStatus !== "not-opted-in")
      .map((r) => r.RegionName!)
      .sort();
  } finally {
    ec2.destroy();
  }
}

export const regionalCollectors = (off: string[]) =>
  COLLECTORS.filter((c) => c.scope === "regional" && !off.includes(c.id));
export const globalCollectors = (off: string[]) =>
  COLLECTORS.filter((c) => c.scope === "global" && !off.includes(c.id));
