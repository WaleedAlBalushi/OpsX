import { one, query } from "../db";
import { open } from "../security/secretbox";
import { accounts, authOf } from "../aws/inventory";
import { customerFor, type TagRule } from "../aws/tag-rules";
import { ec2Port, type ChangeRole } from "./aws-port";
import type { Ec2Port, Tier } from "./catalog";
import type { PolicyRule } from "./policy";

// Database reads shared by the API and the operator process.

export interface TargetRow {
  id: string;
  account_ref: string;
  aws_account: string | null;
  region: string;
  type: string;
  resource_id: string;
  name: string | null;
  tags: Record<string, string>;
  customer_id: string | null;
  customer: string | null;
}

export async function targetRow(rowId: string): Promise<TargetRow | null> {
  const r = await one<Omit<TargetRow, "customer_id" | "customer">>(
    `SELECT r.id, r.account_id AS account_ref, a.account_id AS aws_account, r.region, r.type, r.resource_id, r.name, r.tags
     FROM aws_resources r JOIN aws_accounts a ON a.id = r.account_id WHERE r.id = $1 AND r.gone_at IS NULL`,
    [rowId],
  );
  if (!r) return null;
  const rules = await query<TagRule>(
    "SELECT id, account_id, tag_key, tag_value, customer_id FROM aws_customer_tag_rules",
  );
  const ac = await query<{ customer_id: string }>(
    "SELECT customer_id FROM aws_account_customers WHERE account_id = $1",
    [r.account_ref],
  );
  const id = customerFor(
    { account_id: r.account_ref, tags: r.tags },
    rules,
    ac.map((x) => x.customer_id),
  ).customerId;
  const name = id
    ? ((
        await one<{ name: string }>(
          "SELECT name FROM customers WHERE id = $1",
          [id],
        )
      )?.name ?? null)
    : null;
  return { ...r, tags: r.tags ?? {}, customer_id: id, customer: name };
}

export interface ChangeConn {
  id: string;
  connection_id: string;
  name: string;
  account_ref: string;
  tier: Tier;
  enabled: boolean;
  doctor: unknown;
  doctor_at: string | null;
}

export async function changeConnections(
  accountRef?: string,
): Promise<ChangeConn[]> {
  return query<ChangeConn>(
    `SELECT c.id, c.connection_id, k.name, c.account_ref, c.tier, c.enabled, c.doctor, c.doctor_at
     FROM aws_change_connections c JOIN connections k ON k.id = c.connection_id
     WHERE ($1::uuid IS NULL OR c.account_ref = $1) ORDER BY k.name`,
    [accountRef ?? null],
  );
}

// The role ARN and external ID, decrypted only where an AWS call is made.
export async function changeRole(
  accountRef: string,
  tier: Tier,
): Promise<(ChangeRole & { enabled: boolean }) | null> {
  const r = await one<{ enabled: boolean; ciphertext: string | null }>(
    `SELECT c.enabled, s.ciphertext FROM aws_change_connections c JOIN connections k ON k.id = c.connection_id
     LEFT JOIN secrets s ON s.id = k.secret_id WHERE c.account_ref = $1 AND c.tier = $2`,
    [accountRef, tier],
  );
  if (!r?.ciphertext) return null;
  const s = JSON.parse(open(r.ciphertext)) as ChangeRole;
  return { ...s, enabled: r.enabled };
}

export const policies = () =>
  query<PolicyRule>(
    "SELECT id, effect, roles, actions, account_ref, region, customer_id, resource_type, environment, note FROM operation_policies ORDER BY created_at",
  );

export async function paused(): Promise<boolean> {
  return (
    (await one<{ paused: boolean }>("SELECT paused FROM operation_settings"))
      ?.paused ?? true
  );
}

// Read-only port (preview) or read + change role (operator).
export async function portFor(
  accountRef: string,
  region: string,
  change: ChangeRole | null,
  sessionName = "opsx-preview",
): Promise<Ec2Port> {
  const [a] = await accounts(accountRef);
  if (!a) throw new Error("The AWS account is no longer connected.");
  return ec2Port(await authOf(a), region, change, sessionName);
}
