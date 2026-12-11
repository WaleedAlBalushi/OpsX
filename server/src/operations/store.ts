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
    "SELECT customer_id FROM aws_account_owners WHERE account_id = $1", // Part 4: only a dedicated account's one owner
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
    "SELECT id, effect, roles, actions, account_ref, region, customer_id, resource_type, environment, resource_id, note FROM operation_policies ORDER BY created_at",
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

// Impact preview (redesign benchmark, experience C): what is known to depend on the resource, which OpsX monitoring
// uses it, and what OpsX can't know. Only recorded relationships and connections count; nothing is guessed.
export interface Impact {
  dependents: Array<{ name: string; type: string; relation: string; row: string | null }>;
  uses: Array<{ name: string; type: string; relation: string; row: string | null }>;
  monitored: Array<{ name: string; kind: string; host: string }>;
  customer: string | null;
  self: boolean;
  /** Used by the instance OpsX runs on (its security group, its volume): changing it can cut OpsX off. */
  selfLinked: boolean;
  unknown: string[];
}
export async function impactOf(t: TargetRow): Promise<Impact> {
  const links = await query<{ dir: string; relation: string; type: string; id: string; name: string | null; row: string | null }>(
    `SELECT 'in' AS dir, l.relation, l.from_type AS type, l.from_id AS id, r.name, r.id AS row FROM aws_resource_links l
       LEFT JOIN aws_resources r ON r.account_id = l.account_id AND r.type = l.from_type AND r.resource_id = l.from_id AND r.gone_at IS NULL
       WHERE l.account_id = $1 AND l.to_type = $2 AND l.to_id = $3
     UNION ALL
     SELECT 'out', l.relation, l.to_type, l.to_id, r.name, r.id FROM aws_resource_links l
       LEFT JOIN aws_resources r ON r.account_id = l.account_id AND r.type = l.to_type AND r.resource_id = l.to_id AND r.gone_at IS NULL
       WHERE l.account_id = $1 AND l.from_type = $2 AND l.from_id = $3`,
    [t.account_ref, t.type, t.resource_id],
  );
  const cfg = await one<{ config: Record<string, any> | null; identity: string | null }>(
    "SELECT r.config, a.identity FROM aws_accounts a LEFT JOIN aws_resources r ON r.account_id = a.id AND r.type = $2 AND r.resource_id = $3 WHERE a.id = $1",
    [t.account_ref, t.type, t.resource_id],
  );
  const hosts = [cfg?.config?.privateIp, cfg?.config?.publicIp].filter(Boolean) as string[];
  const monitored = hosts.length
    ? await query<{ name: string; kind: string; host: string }>(
        "SELECT name, kind::text AS kind, host FROM connections WHERE host = ANY($1) ORDER BY name",
        [hosts],
      )
    : [];
  const self = t.type === "ec2_instance" && !!cfg?.identity?.endsWith(`/${t.resource_id}`);
  // The OpsX instance is the session name of the account's identity (instance role): .../i-0123….
  const selfId = cfg?.identity?.match(/\/(i-[0-9a-f]+)$/)?.[1] ?? null;
  const selfLinked =
    !!selfId && t.type !== "ec2_instance" && links.some((x) => x.type === "ec2_instance" && x.id === selfId);
  const ref = (x: (typeof links)[number]) => ({ name: x.name || x.id, type: x.type, relation: x.relation, row: x.row });
  return {
    dependents: links.filter((x) => x.dir === "in").map(ref),
    uses: links.filter((x) => x.dir === "out").map(ref),
    monitored,
    customer: t.customer,
    self,
    selfLinked,
    unknown: [
      "Application-level dependencies (for example forwarders sending data to this server, or users of its web interface) are only known when they are modelled in OpsX Topology.",
    ],
  };
}
