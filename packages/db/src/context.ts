import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool, type PoolClient, type QueryResultRow } from "pg";
import * as schema from "./schema";

// Every query runs inside a transaction that carries its tenant context (docs/02-architecture.md §4.2).
// PostgreSQL row-level security reads the context; a query without one sees no org or tenant rows at all.

export interface DbContext {
  orgId: string;
  /** Tenants this request may touch (already intersected with the user's bindings and the chosen scope). */
  tenantIds: readonly string[];
  /** True only for org-wide bindings: org-level rows (org evidence chain, verification runs). */
  orgWide: boolean;
  userId: string | null;
}

export type Db = NodePgDatabase<typeof schema>;

export interface Tx {
  ctx: DbContext | null;
  db: Db;
  query<T extends QueryResultRow = QueryResultRow>(sql: string, params?: unknown[]): Promise<T[]>;
  one<T extends QueryResultRow = QueryResultRow>(sql: string, params?: unknown[]): Promise<T | null>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(v: unknown): v is string {
  return typeof v === "string" && UUID.test(v);
}

export function createPool(connectionString: string, max = 10): Pool {
  return new Pool({ connectionString, max, connectionTimeoutMillis: 5_000, statement_timeout: 15_000 });
}

function txOf(client: PoolClient, ctx: DbContext | null): Tx {
  return {
    ctx,
    db: drizzle(client, { schema }),
    query: async (sql, params = []) => (await client.query(sql, params)).rows,
    one: async (sql, params = []) => (await client.query(sql, params)).rows[0] ?? null,
  };
}

async function inTransaction<T>(pool: Pool, ctx: DbContext | null, work: (tx: Tx) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    if (ctx) await applyContext(client, ctx);
    const out = await work(txOf(client, ctx));
    await client.query("COMMIT");
    return out;
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

async function applyContext(client: PoolClient, ctx: DbContext): Promise<void> {
  if (!isUuid(ctx.orgId)) throw new Error("Tenant context: invalid organization id.");
  if (ctx.userId !== null && !isUuid(ctx.userId)) throw new Error("Tenant context: invalid user id.");
  for (const t of ctx.tenantIds) if (!isUuid(t)) throw new Error("Tenant context: invalid tenant id.");
  await client.query(
    `SELECT set_config('opsx.org_id', $1, true), set_config('opsx.tenant_ids', $2, true),
            set_config('opsx.org_wide', $3, true), set_config('opsx.user_id', $4, true)`,
    [ctx.orgId, `{${ctx.tenantIds.join(",")}}`, ctx.orgWide ? "on" : "off", ctx.userId ?? ""],
  );
}

/** Runs `work` in one transaction with this tenant context. The only way product code reaches tenant data. */
export function withContext<T>(pool: Pool, ctx: DbContext, work: (tx: Tx) => Promise<T>): Promise<T> {
  return inTransaction(pool, ctx, work);
}

/**
 * A transaction with no tenant context: RLS hides every org/tenant row. For the pre-session functions
 * (setup, sign-in, session lookup) and platform tables only.
 */
export function withoutContext<T>(pool: Pool, work: (tx: Tx) => Promise<T>): Promise<T> {
  return inTransaction(pool, null, work);
}

/**
 * Temporarily widens the current transaction to org-wide (e.g. to write an org-level evidence event caused by a
 * tenant-scoped user's sign-in), then restores it. Used only by the evidence writer.
 */
export async function asOrgWide<T>(tx: Tx, work: () => Promise<T>): Promise<T> {
  const before = (await tx.one<{ v: string | null }>("SELECT current_setting('opsx.org_wide', true) AS v"))?.v ?? "off";
  await tx.query("SELECT set_config('opsx.org_wide', 'on', true)");
  try {
    return await work();
  } finally {
    await tx.query("SELECT set_config('opsx.org_wide', $1, true)", [before || "off"]);
  }
}
