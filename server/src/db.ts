// The one connection pool to PostgreSQL, with helpers for a query, one row and a transaction.
import { Pool, PoolClient, QueryResultRow } from "pg";
import { config } from "./config";
import { dbContext, writesRecorded } from "./request-context";

export const pool = new Pool({
  ...config.db,
  max: 10,
  connectionTimeoutMillis: 5000,
  statement_timeout: 15000,
});

export async function query<T extends QueryResultRow = QueryResultRow>(
  sql: string,
  params: unknown[] = [],
): Promise<T[]> {
  // A write to a configuration table carries who is acting; the setting lives only as long as its transaction.
  if (writesRecorded(sql)) return tx(async (c) => (await c.query<T>(sql, params)).rows);
  const result = await pool.query<T>(sql, params);
  return result.rows;
}

export async function one<T extends QueryResultRow = QueryResultRow>(
  sql: string,
  params: unknown[] = [],
): Promise<T | null> {
  const rows = await query<T>(sql, params);
  return rows[0] ?? null;
}

export async function tx<T>(
  work: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('opsx.ctx', $1, true)", [dbContext()]);
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
