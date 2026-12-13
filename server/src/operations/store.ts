import { one, query } from "../db";
import { open } from "../security/secretbox";
import { accounts, authOf } from "../aws/inventory";
import { customerFor, resourceOwner, type RegisteredServer, type TagRule } from "../aws/tag-rules";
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
  /** As last read by discovery; a preview reads it from AWS again. */
  state?: string | null;
  tags: Record<string, string>;
  customer_id: string | null;
  customer: string | null;
}

/** The resource and whose it is, by the same rule as its page: a policy for a customer covers what the page says is theirs. */
export async function targetRow(rowId: string): Promise<TargetRow | null> {
  const r = await one<Omit<TargetRow, "customer_id" | "customer"> & { hosts: string[]; ownership: string }>(
    `SELECT r.id, r.account_id AS account_ref, a.account_id AS aws_account, r.region, r.type, r.resource_id, r.name, r.state, r.tags,
       a.ownership, array_remove(ARRAY[r.config->>'privateIp', r.config->>'publicIp'], NULL) AS hosts
     FROM aws_resources r JOIN aws_accounts a ON a.id = r.account_id WHERE r.id = $1 AND r.gone_at IS NULL`,
    [rowId],
  );
  if (!r) return null;
  const rules = await query<TagRule>(
    "SELECT r.id, r.account_id, r.tag_key, r.tag_value, r.customer_id, c.name AS customer FROM aws_customer_tag_rules r JOIN customers c ON c.id = r.customer_id",
  );
  const ac = await query<{ customer_id: string; name: string }>(
    "SELECT o.customer_id, c.name FROM aws_account_owners o JOIN customers c ON c.id = o.customer_id WHERE o.account_id = $1", // only a dedicated account's one owner
    [r.account_ref],
  );
  const server = await one<RegisteredServer>(
    `SELECT s.name, s.customer_id AS "customerId", c.name AS customer, s.tags->>'ownership' AS ownership
     FROM servers s LEFT JOIN customers c ON c.id = s.customer_id WHERE s.deleted_at IS NULL AND $1 = 'ec2_instance' AND s.aws_instance_id = $2`,
    [r.type, r.resource_id],
  );
  const links = await query<{ name: string; customer: string | null; customerId: string | null }>(
    `SELECT k.name, c.name AS customer, k.customer_id AS "customerId" FROM connections k LEFT JOIN customers c ON c.id = k.customer_id WHERE btrim(k.host) = ANY($1)`,
    [r.hosts],
  );
  const by = customerFor({ account_id: r.account_ref, tags: r.tags }, rules, ac.map((x) => x.customer_id));
  const name = by.rules[0]?.customer ?? ac.find((x) => x.customer_id === by.customerId)?.name ?? null;
  const owner = resourceOwner(by, name, links.map((connection) => ({ connection })), server ?? null, r.ownership);
  const { hosts: _hosts, ownership: _ownership, ...row } = r;
  return { ...row, tags: r.tags ?? {}, customer_id: owner.id, customer: owner.name };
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

// Impact preview: what is known to depend on the resource, which OpsX monitoring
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
/**
 * The instance OpsX itself runs on, from two independent sources: the session name of the account's identity when OpsX
 * reads the account with its instance role (.../i-0123…), and what opsxctl noted from the instance's own metadata. The
 * second also covers accounts that are read through another role.
 */
export function ownInstances(identity: string | null, noted = process.env.OPSX_HOST_INSTANCE): string[] {
  return [identity?.match(/\/(i-[0-9a-f]+)$/)?.[1], noted].filter((x): x is string => !!x);
}
export async function isOwnInstance(t: TargetRow): Promise<boolean> {
  if (t.type !== "ec2_instance") return false;
  const a = await one<{ identity: string | null }>("SELECT identity FROM aws_accounts WHERE id = $1", [t.account_ref]);
  return ownInstances(a?.identity ?? null).includes(t.resource_id);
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
  const own = ownInstances(cfg?.identity ?? null);
  const self = t.type === "ec2_instance" && own.includes(t.resource_id);
  const selfLinked = t.type !== "ec2_instance" && links.some((x) => x.type === "ec2_instance" && own.includes(x.id));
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
