import { createPool, withContext, withoutContext, type DbContext, type Tx } from "@opsx/db";
import type { Pool } from "pg";
import { config } from "./config";

let pool: Pool | null = null;

export function db(): Pool {
  return (pool ??= createPool(config.databaseUrl()));
}

export function inContext<T>(ctx: DbContext, work: (tx: Tx) => Promise<T>): Promise<T> {
  return withContext(db(), ctx, work);
}

export function noContext<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
  return withoutContext(db(), work);
}

export async function closeDb(): Promise<void> {
  await pool?.end();
  pool = null;
}
