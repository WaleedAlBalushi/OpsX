import { createPool } from "@opsx/db";
import type { Pool } from "pg";

let p: Pool | null = null;

export function pool(): Pool {
  const url = process.env.OPSX_DATABASE_URL;
  if (!url) throw new Error("OPSX_DATABASE_URL is not set (run cli/opsxctl init).");
  return (p ??= createPool(url, 5));
}

export async function closePool(): Promise<void> {
  await p?.end();
  p = null;
}
