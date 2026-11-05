import type { PoolClient } from "pg";
import { query, tx } from "../db";
import { todayIn } from "./rules";

// Service agreements take effect on their date (R4 Step A). Used by the API (on approval) and the worker.

// An approved version whose date has come replaces the agreement in force (which is kept as history).
export async function activateIfDue(
  db: PoolClient,
  customerId: string,
  today: string,
): Promise<boolean> {
  const due = (
    await db.query<{ id: string }>(
      `SELECT id FROM service_agreements WHERE customer_id = $1 AND status = 'approved'
         AND (effective_from IS NULL OR effective_from <= $2::date) FOR UPDATE`,
      [customerId, today],
    )
  ).rows[0];
  if (!due) return false;
  await db.query(
    "UPDATE service_agreements SET status = 'superseded', updated_at = NOW() WHERE customer_id = $1 AND status = 'active'",
    [customerId],
  );
  await db.query(
    "UPDATE service_agreements SET status = 'active', activated_at = NOW(), updated_at = NOW() WHERE id = $1",
    [due.id],
  );
  return true;
}

// Worker: approved agreements whose effective date has come (each in its customer's time zone).
export async function activateDueAgreements(): Promise<number> {
  const rows = await query<{ customer_id: string; timezone: string }>(
    `SELECT a.customer_id, c.timezone FROM service_agreements a JOIN customers c ON c.id = a.customer_id
     WHERE a.status = 'approved'`,
  );
  let n = 0;
  for (const r of rows)
    if (await tx((db) => activateIfDue(db, r.customer_id, todayIn(r.timezone))))
      n++;
  return n;
}
