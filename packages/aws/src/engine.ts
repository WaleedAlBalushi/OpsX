import { createHash } from "node:crypto";
import { DescribeRegionsCommand, EC2Client } from "@aws-sdk/client-ec2";
import { classify, instrument, sdkConfig, type AwsTarget } from "./client";
import type { AwsCollector, CollectCtx, CollectResult, ResourceRow } from "./collectors/types";
import { denialCause } from "./denial";
import type { Ledger } from "./ledger";

// The discovery engine (ported from OpsX v2 `aws/discovery.ts`). Split in two so no database transaction stays open
// while AWS answers: `collectOnce` calls AWS; `storeResult` (in the caller's tenant transaction) writes resources,
// links, changes and coverage. Rules kept: a failed read never marks anything gone or healthy; only a complete
// listing marks a resource gone; the first successful read of a collector is the baseline and records no changes.

export const GLOBAL = "global";
const MAX_CONFIG_BYTES = 200_000;
const MAX_DIFF_BYTES = 20_000;

export type CoverageState =
  "complete" | "partial" | "denied" | "not_enabled" | "not_supported" | "failed" | "budget_paused" | "never";

/** Stable JSON (sorted keys) so the same configuration always hashes the same. */
export function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  if (v && typeof v === "object")
    return `{${Object.keys(v as object)
      .sort()
      .filter((k) => (v as Record<string, unknown>)[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`)
      .join(",")}}`;
  return JSON.stringify(v ?? null);
}

export const hashOf = (r: Pick<ResourceRow, "name" | "state" | "tags" | "config">) =>
  createHash("sha256")
    .update(stable({ n: r.name, s: r.state, t: r.tags, c: r.config }))
    .digest("hex")
    .slice(0, 32);

type Shape = {
  name: string | null;
  state: string | null;
  tags: Record<string, string>;
  config: Record<string, unknown>;
};

/** Which parts changed: name, state, tags, or a top-level configuration key. Only those are kept as before/after. */
export function diff(
  before: Shape,
  after: Shape,
): { fields: string[]; before: Record<string, unknown>; after: Record<string, unknown> } {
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
  for (const k of [...new Set([...Object.keys(before.config ?? {}), ...Object.keys(after.config ?? {})])].sort())
    check(`config.${k}`, before.config?.[k], after.config?.[k]);
  const cap = (o: Record<string, unknown>) =>
    JSON.stringify(o).length > MAX_DIFF_BYTES ? { _truncated: true, fields } : o;
  return { fields, before: cap(b), after: cap(a) };
}

/** Keeps very large configurations bounded: the keys stay, the values are dropped with a note. */
export function bounded(config: Record<string, unknown>): Record<string, unknown> {
  return JSON.stringify(config).length <= MAX_CONFIG_BYTES ? config : { _truncated: true, keys: Object.keys(config) };
}

/** "User: arn... is not authorized to perform: ec2:DescribeVpcs" → "ec2:DescribeVpcs". */
export function missingAction(message: string, fallback: string[]): string {
  const m = /perform:?\s+([a-z0-9-]+:[A-Za-z0-9]+)/.exec(message);
  return m?.[1] ?? fallback.join(", ");
}

/** A collection context whose clients carry OpsX credentials and the ledger; destroyed after the run. */
export function makeCtx(target: AwsTarget, awsAccountId: string, region: string, apiRegion: string, ledger: Ledger) {
  const made = new Map<string, { destroy(): void }>();
  const ctx: CollectCtx = {
    region,
    apiRegion,
    awsAccountId,
    client<T extends { destroy(): void }>(ctor: new (config: any) => T, r?: string): T {
      const reg = r ?? apiRegion;
      const key = `${ctor.name}|${reg}`;
      let c = made.get(key) as T | undefined;
      if (!c) {
        c = instrument(new ctor(sdkConfig(target, reg, ledger)), ledger, reg);
        made.set(key, c);
      }
      return c;
    },
  };
  return { ctx, close: () => made.forEach((c) => c.destroy()) };
}

export interface Failure {
  state: CoverageState;
  error: string;
  missing: string | null;
  cause: string | null;
  note: string | null;
}

export type CollectOutcome =
  { ok: true; result: CollectResult; durationMs: number } | { ok: false; failure: Failure; durationMs: number };

export async function collectOnce(
  target: AwsTarget,
  awsAccountId: string,
  col: AwsCollector,
  region: string,
  ledger: Ledger,
): Promise<CollectOutcome> {
  const started = Date.now();
  const apiRegion = col.scope === "global" ? target.homeRegion : region;
  const { ctx, close } = makeCtx(target, awsAccountId, region, apiRegion, ledger);
  try {
    const result = await col.collect(ctx);
    return { ok: true, result, durationMs: Date.now() - started };
  } catch (e) {
    return { ok: false, failure: failureOf(e, col), durationMs: Date.now() - started };
  } finally {
    close();
  }
}

export function failureOf(e: unknown, col: AwsCollector): Failure {
  if ((e as Error)?.name === "NotEnabled")
    return { state: "not_enabled", error: "NotEnabled", missing: null, cause: null, note: (e as Error).message };
  const k = classify(e);
  if (k.kind === "permission")
    return {
      state: "denied",
      error: `${k.code}: ${k.message}`.slice(0, 1300),
      missing: missingAction(k.message, col.actions),
      cause: denialCause(k.message).cause,
      note: null,
    };
  if (k.kind === "region")
    return {
      state: "not_supported",
      error: `${k.code}: ${k.message}`.slice(0, 1300),
      missing: null,
      cause: null,
      note: "Region not enabled for this account, or the service isn't offered there.",
    };
  return {
    state: "failed",
    error: `${k.kind}: ${k.code}: ${k.message}`.slice(0, 400),
    missing: null,
    cause: null,
    note: null,
  };
}

/** Regions enabled in the account (opt-in Regions only when the owner opted in). OpsX never enables a Region. */
export async function enabledRegions(target: AwsTarget, ledger: Ledger): Promise<string[]> {
  const ec2 = instrument(new EC2Client(sdkConfig(target, target.homeRegion, ledger)), ledger, target.homeRegion);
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

/** Rows ready for storage: bounded config and its hash, Region resolved for global collectors. */
export function prepareRows(col: AwsCollector, region: string, rows: ResourceRow[]) {
  return rows.map((r) => {
    const reg = col.scope === "global" ? (r.region ?? GLOBAL) : region;
    const config = bounded(r.config);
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
      hash: hashOf({ ...r, config }),
    };
  });
}
