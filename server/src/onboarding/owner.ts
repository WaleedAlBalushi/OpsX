import { BadRequestException, ConflictException, NotFoundException } from "@nestjs/common";
import type { PoolClient } from "pg";
import { req as reqText, uuid } from "../validate";
import { siemKinds } from "../siem/adapters";

// Who an environment belongs to (ADR-0023): an existing customer, a new one, or shared. One place for the onboarding step and
// for Connections › Manage, so the server, its Splunk and its enrollment never disagree.

export type OwnerInput = Record<string, unknown> | undefined;
export interface Owner {
  id: string | null;
  name: string;
  created: boolean;
}

const slug = (name: string) => name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24) || "customer";

/** { shared: true } | { customerId } | { newCustomer: "Aster" }. A new customer starts in "onboarding": no alerts until go-live. */
export async function resolveOwner(c: PoolClient, b: OwnerInput): Promise<Owner> {
  const given = [b?.shared === true, !!b?.customerId, !!b?.newCustomer].filter(Boolean).length;
  if (given !== 1) throw new BadRequestException("Choose a customer, name a new one, or keep it shared.");
  if (b!.shared === true) return { id: null, name: "Shared", created: false };
  if (b!.customerId) {
    const r = (await c.query<{ id: string; name: string }>("SELECT id, name FROM customers WHERE id = $1", [uuid(String(b!.customerId))])).rows[0];
    if (!r) throw new NotFoundException("That customer doesn't exist any more.");
    return { ...r, created: false };
  }
  const name = reqText(b!, "newCustomer", 120);
  if ((await c.query("SELECT 1 FROM customers WHERE lower(name) = lower($1)", [name])).rows.length) throw new ConflictException(`The customer "${name}" exists already. Choose it from the list.`);
  for (let n = 1; n < 100; n++) {
    const code = n === 1 ? slug(name) : `${slug(name)}-${n}`;
    const r = await c.query<{ id: string }>("INSERT INTO customers (name, code, status) VALUES ($1, $2, 'onboarding') ON CONFLICT DO NOTHING RETURNING id", [name, code]);
    if (r.rows[0]) return { id: r.rows[0].id, name, created: true };
  }
  throw new ConflictException("No free code for this customer. Create it under Customers.");
}

/** Gives a server, the SIEM connections that belong to it and its enrollments to one customer. Returns what moved. */
export async function setOwner(c: PoolClient, serverId: string, customer: string | null): Promise<{ from: string | null; siem: string[] }> {
  const s = (await c.query<{ name: string; customer_id: string | null }>("SELECT name, customer_id FROM servers WHERE id = $1 AND deleted_at IS NULL FOR UPDATE", [serverId])).rows[0];
  if (!s) throw new NotFoundException("That server isn't registered any more.");
  const clash = await c.query("SELECT 1 FROM servers WHERE id <> $1 AND customer_id IS NOT DISTINCT FROM $2 AND lower(name) = lower($3) AND deleted_at IS NULL", [serverId, customer, s.name]);
  if (clash.rows.length) throw new ConflictException(`That customer already has a server called "${s.name}". Rename one of them first.`);
  await c.query("UPDATE servers SET customer_id = $2, updated_at = NOW() WHERE id = $1", [serverId, customer]);
  const siem = await c.query<{ name: string }>(
    `UPDATE connections k SET customer_id = $2, updated_at = NOW() WHERE k.kind::text = ANY($3) AND (
       k.enrollment_id IN (SELECT id FROM enrollments WHERE server_id = $1) OR k.id IN (SELECT splunk_connection_id FROM server_capabilities WHERE server_id = $1)) RETURNING name`,
    [serverId, customer, siemKinds()],
  );
  await c.query("UPDATE enrollments SET customer_id = $2, updated_at = NOW() WHERE server_id = $1 AND state <> 'cancelled'", [serverId, customer]);
  return { from: s.customer_id, siem: siem.rows.map((r) => r.name) };
}
