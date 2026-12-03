import { createHash } from "node:crypto";
import type { PoolClient, QueryResultRow } from "pg";
import { ConflictException } from "@nestjs/common";
import { audit, clientIp } from "../audit";
import type { AuthedRequest } from "../auth/guard";
import { one, query, tx } from "../db";
import { siemKinds } from "../siem/adapters";
import { confirm } from "./confirm";
import type { Enrollment } from "./types";

// Disconnect an environment (ADR-0022): everything one connection made in OpsX, removed together. `planOf` says what goes,
// what stays and what stands in the way; `removePlanned` does exactly that, in one transaction. Nothing runs on a server, in
// Splunk or in AWS. Only what Add connection made itself is removed: never something made by hand, never something another
// server still uses. The audit log, the Activity Log, finished operations and closed issues always stay.

export interface Plan {
  enrollments: Array<{ id: string; name: string; provider: string }>;
  servers: Array<{ id: string; name: string }>;
  setUps: Array<{ kind: SetUp; label: string; key: string; name: string }>;
  connections: Array<{ id: string; name: string; kind: string }>;
  /** Stays, and why. */
  kept: Array<{ name: string; why: string }>;
  /** Stored with the connections and goes with them. */
  also: Array<{ what: string; count: number }>;
  blockers: string[];
  /** Outside OpsX, for a person, if they want it gone there too. */
  outside: { servers: string[]; splunk: string[]; aws: string[] };
}
type SetUp = "recovery_agents" | "server_file_access" | "splunk_config_access" | "splunk_controls";

/** What the person saw. Anything that changed since gives another one, and nothing is removed. */
export const planHash = (p: Plan): string =>
  createHash("sha256").update(JSON.stringify([p.enrollments, p.servers, p.setUps, p.connections, p.kept, p.blockers])).digest("hex").slice(0, 32);

const rows = async <T extends QueryResultRow>(c: PoolClient, sql: string, args: unknown[]): Promise<T[]> => (await c.query<T>(sql, args)).rows;
/** Where it begins: a connection made by Add connection, or a registered server (also one set up by hand). */
export type Start = { e: Enrollment; serverId?: string } | { e?: undefined; serverId: string };
const OPEN = ["pending_approval", "queued", "prechecking", "executing", "verifying"];

/** The enrollments that belong together: a session's, an account's servers, and earlier ones of the same servers. */
async function family(c: PoolClient, e: Enrollment): Promise<Enrollment[]> {
  const kids = Array.isArray(e.facts.children) ? e.facts.children.map(String) : [];
  return rows<Enrollment>(
    c,
    `WITH direct AS (SELECT * FROM enrollments WHERE id = ANY($1::uuid[])),
          below AS (SELECT * FROM direct UNION SELECT * FROM enrollments WHERE parent_id IN (SELECT id FROM direct WHERE provider = 'aws_account'))
     SELECT * FROM enrollments WHERE id IN (SELECT id FROM below) OR server_id IN (SELECT server_id FROM below) ORDER BY created_at, id FOR UPDATE`,
    [[e.id, ...kids]],
  );
}

export async function planOf(c: PoolClient, start: Start): Promise<Plan & { all: Enrollment[] }> {
  const e = start.e;
  const all = e ? await family(c, e) : [];
  const ids = all.map((x) => x.id);
  const kept: Plan["kept"] = [];
  const blockers: string[] = [];

  // A cancelled connection whose server is connected again: the living one is the place to disconnect.
  const alive = e?.state === "cancelled" && e.server_id ? all.find((x) => x.server_id === e!.server_id && x.state !== "cancelled") : undefined;
  if (alive) blockers.push(`${alive.name} was connected again since. Disconnect that connection instead.`);

  // Servers: the ones Add connection registered. One registered by hand before stays, without these set-ups, unless the
  // person asked to disconnect that server itself.
  const servers = await rows<{ id: string; name: string; made: boolean; gone: boolean }>(
    c,
    `SELECT s.id, s.name, s.deleted_at IS NOT NULL AS gone, s.created_at >= (SELECT min(x.created_at) FROM enrollments x WHERE x.server_id = s.id) AS made
     FROM servers s WHERE s.id IN (SELECT server_id FROM enrollments WHERE id = ANY($1)) OR s.id = $2 ORDER BY s.name, s.id FOR UPDATE OF s`,
    [ids, start.serverId ?? null],
  );
  for (const s of servers) if (s.id === start.serverId) s.made = true;
  const here = servers.map((s) => s.id);
  const drop = servers.filter((s) => s.made || s.gone).map((s) => s.id);
  for (const s of servers) if (!s.made && !s.gone) kept.push({ name: s.name, why: "The server was registered by hand before. Its set-ups made here go." });

  // Connections made by these enrollments, and the change connections that only exist for an account that goes. For a server
  // the person picked: also the ones made by hand for it. What anything else uses is kept below.
  const made = await rows<{ id: string; name: string; kind: string }>(
    c,
    `WITH mine AS (SELECT id FROM connections WHERE enrollment_id = ANY($1)
       OR (enrollment_id IS NULL AND id IN (SELECT connection_id FROM server_capabilities WHERE server_id = $2 UNION SELECT splunk_connection_id FROM server_capabilities WHERE server_id = $2
                 UNION SELECT connection_id FROM execution_bindings WHERE server_id = $2))
       OR (kind::text = ANY($3) AND enrollment_id IS NULL AND EXISTS (SELECT 1 FROM servers s WHERE s.id = $2 AND s.address = connections.host AND s.customer_id IS NOT DISTINCT FROM connections.customer_id)))
     SELECT id, name, kind::text AS kind FROM connections
     WHERE id IN (SELECT id FROM mine) OR id IN (SELECT x.connection_id FROM aws_change_connections x JOIN aws_accounts a ON a.id = x.account_ref WHERE a.connection_id IN (SELECT id FROM mine))
     ORDER BY name, id`,
    [ids, start.serverId ?? null, siemKinds()],
  );
  // Used by anything that isn't part of this environment: it stays.
  const elsewhere = await rows<{ id: string; what: string }>(
    c,
    `SELECT v.connection_id AS id, v.label || ' of ' || s.name AS what FROM server_capabilities v JOIN servers s ON s.id = v.server_id AND s.deleted_at IS NULL WHERE v.connection_id = ANY($1) AND NOT s.id = ANY($2)
     UNION ALL
     SELECT v.splunk_connection_id, v.label || ' of ' || s.name FROM server_capabilities v JOIN servers s ON s.id = v.server_id AND s.deleted_at IS NULL WHERE v.splunk_connection_id = ANY($1) AND NOT s.id = ANY($2)
     UNION ALL
     SELECT b.connection_id, CASE WHEN b.server_id IS NULL THEN 'an access rule' ELSE 'a binding of ' || s.name END FROM execution_bindings b LEFT JOIN servers s ON s.id = b.server_id
      WHERE b.connection_id = ANY($1) AND (b.server_id IS NULL OR (s.deleted_at IS NULL AND NOT s.id = ANY($2)))
     UNION ALL
     SELECT (k.settings #>> '{tunnel,connectionId}')::uuid, 'the SSH route to ' || k.name FROM connections k WHERE k.settings #>> '{tunnel,connectionId}' = ANY($1::text[]) AND NOT k.id = ANY($1)`,
    [made.map((k) => k.id), here],
  );
  const connections = made.filter((k) => {
    const used = elsewhere.filter((x) => x.id === k.id).map((x) => x.what);
    if (used.length) kept.push({ name: k.name, why: `Still used by ${[...new Set(used)].slice(0, 3).join(", ")}.` });
    return !used.length;
  });
  const gone = connections.map((k) => k.id);

  // Set-ups on these servers: all of them where the server goes, else those that use a connection that goes. Set-ups left
  // behind by a server that was removed earlier are among them.
  const setUps = await rows<Plan["setUps"][number] & { splunk: string | null }>(
    c,
    `SELECT x.kind, x.label, x.key, s.name, x.splunk FROM (
       SELECT 'recovery_agents' AS kind, 'Recovery agent' AS label, server_id::text AS key, server_id, connection_id, NULL::uuid AS splunk FROM recovery_agents
       UNION ALL SELECT 'server_file_access', 'File reader', server_id::text, server_id, connection_id, NULL FROM server_file_access
       UNION ALL SELECT 'splunk_config_access', 'Splunk configuration reader', splunk_connection_id::text, server_id, reader_connection_id, splunk_connection_id FROM splunk_config_access
       UNION ALL SELECT 'splunk_controls', 'Splunk service control', splunk_connection_id::text, server_id, control_connection_id, splunk_connection_id FROM splunk_controls) x
     JOIN servers s ON s.id = x.server_id
     WHERE x.server_id = ANY($1) OR x.connection_id = ANY($2) OR x.splunk = ANY($2) OR (s.deleted_at IS NOT NULL AND x.connection_id = ANY($3)) ORDER BY s.name, x.label, x.key`,
    [drop, gone, made.map((k) => k.id)],
  );

  // Splunk connections made by hand that a set-up here used: they stay.
  const hand = await rows<{ name: string }>(c, "SELECT name FROM connections WHERE id = ANY($1::uuid[]) AND NOT id = ANY($2::uuid[]) AND NOT id = ANY($3::uuid[]) ORDER BY name", [setUps.map((x) => x.splunk).filter(Boolean), gone, made.map((k) => k.id)]);
  for (const k of hand) kept.push({ name: k.name, why: "Made by hand, not by Add connection." });

  const accounts = await rows<{ id: string; account: string | null }>(c, "SELECT id, COALESCE(account_id, expected_account_id) AS account FROM aws_accounts WHERE connection_id = ANY($1)", [gone]);
  const acc = accounts.map((a) => a.id);

  for (const a of await rows<{ name: string }>(c, "SELECT k.name FROM aws_accounts a JOIN connections k ON k.id = a.connection_id WHERE 'aws:' || COALESCE(a.account_id, a.expected_account_id) = ANY($1) AND NOT k.id = ANY($2::uuid[])", [all.filter((x) => x.provider === "aws_account").map((x) => x.target), made.map((k) => k.id)]))
    kept.push({ name: a.name, why: "The AWS account was added by hand before." });

  // What stands in the way: work in progress, and plans a person wrote.
  for (const o of await rows<{ number: number; status: string }>(c, "SELECT number, status FROM operations WHERE status = ANY($1) AND (account_ref = ANY($2) OR resource_id = ANY($3::text[])) ORDER BY number LIMIT 5", [OPEN, acc, gone]))
    blockers.push(`Operation ${o.number} is ${o.status.replace("_", " ")}. Finish, reject or cancel it first.`);
  for (const r of await rows<{ name: string }>(c, "SELECT name FROM recovery_plans WHERE account_ref = ANY($1) ORDER BY name LIMIT 5", [acc])) blockers.push(`The recovery plan "${r.name}" belongs to this AWS account, with its drills. Delete it first if you don't need it.`);

  const count = async (what: string, sql: string, args: unknown[]) => ({ what, count: (await rows<{ n: number }>(c, `SELECT count(*)::int AS n FROM ${sql}`, args))[0]!.n });
  const also = [
    await count("readings from Splunk (read again when you reconnect)", "discovered_facts WHERE connection_id = ANY($1)", [gone]),
    await count("open issues of these connections (closed ones stay)", "issues WHERE connection_id = ANY($1) AND closed_at IS NULL", [gone]),
    await count("unsent Splunk configuration drafts", "splunk_config_drafts WHERE splunk_connection_id = ANY($1) AND status = 'draft'", [gone]),
    await count("maintenance windows of these connections", "maintenance_windows WHERE connection_id = ANY($1)", [gone]),
    await count("stored AWS resources (read again when you reconnect)", "aws_resources WHERE account_id = ANY($1)", [acc]),
    await count("operation rules for this AWS account", "operation_policies WHERE account_ref = ANY($1)", [acc]),
    await count("operation rules for these connections only", "operation_policies WHERE resource_id = ANY($1::text[])", [gone]),
    await count("clone plans into this AWS account", "clone_plans WHERE target_account_ref = ANY($1)", [acc]),
  ].filter((x) => x.count > 0);

  return {
    all,
    enrollments: all.filter((x) => x.provider !== "session").map((x) => ({ id: x.id, name: x.name, provider: x.provider })),
    servers: servers.filter((s) => s.made && !s.gone).map((s) => ({ id: s.id, name: s.name })),
    setUps: setUps.map(({ kind, label, key, name }) => ({ kind, label, key, name })),
    connections, kept, also, blockers,
    outside: {
      servers: [...new Set([...all.filter((x) => x.server_id).map((x) => x.name), ...servers.filter((s) => s.id === start.serverId).map((s) => s.name)])],
      splunk: [...new Set(all.filter((x) => x.facts.splunk).map((x) => x.name))],
      aws: accounts.flatMap((a) => (a.account ? [a.account] : [])),
    },
  };
}

/**
 * Disconnect: the password, then the same list as the person saw, then everything in one transaction. Used by Add connection
 * and by Connections › Manage.
 */
export async function disconnectNow(req: AuthedRequest, b: Record<string, unknown> | undefined, start: Start, what: { type: string; id: string; name: string }) {
  await confirm(req, b, "disconnect this");
  const first = await tx((c) => planOf(c, start));
  if (first.blockers.length) throw new ConflictException(first.blockers.join(" "));
  if (b?.seen !== planHash(first)) throw new ConflictException("Something changed since you opened this list. Look at it again.");
  // Stop first, so no step starts. One that is running may still add something: then wait for it.
  const ids = first.all.map((x) => x.id);
  await query("UPDATE enrollments SET state = 'cancelled', finished_at = NOW(), updated_at = NOW() WHERE id = ANY($1) AND state <> 'cancelled'", [ids]);
  // Sessions that started one of them count too.
  const busy = () => one("SELECT 1 FROM enrollments WHERE lease_until > NOW() AND (id = ANY($1) OR (provider = 'session' AND facts->'children' ?| $1::text[]))", [ids]);
  for (let n = 0; n < 20 && (await busy()); n++) await new Promise((r) => setTimeout(r, 1000));
  if (await busy()) throw new ConflictException("The connection is stopped, but its last step is still finishing. Nothing was removed yet: press Disconnect again in a minute.");
  const done = await tx(async (c) => {
    const p = await planOf(c, start);
    if (p.blockers.length || planHash(p) !== planHash(first)) throw new ConflictException(["The connection is stopped, but something changed meanwhile. Nothing was removed yet: look at the list again.", ...p.blockers].join(" "));
    await removePlanned(c, p);
    return p;
  });
  await audit(req.auth.user, "enrollment.disconnected", { type: what.type, id: what.id }, {
    name: what.name, enrollments: done.enrollments.map((x) => x.name), servers: done.servers.map((s) => s.name), connections: done.connections.map((k) => k.name),
    setUps: done.setUps.map((s) => `${s.label} of ${s.name}`), kept: done.kept.map((k) => k.name), alsoRemoved: done.also,
  }, clientIp(req));
  return { ok: true, outside: done.outside, removed: { servers: done.servers.length, connections: done.connections.length, setUps: done.setUps.length } };
}

/** Removes exactly the plan. The caller checked the password, the plan's hash and that no step is running. */
export async function removePlanned(c: PoolClient, p: Plan & { all: Enrollment[] }): Promise<void> {
  const gone = p.connections.map((k) => k.id);
  const servers = p.servers.map((s) => s.id);
  const ids = p.all.map((x) => x.id);
  for (const x of p.setUps) await c.query(`DELETE FROM ${x.kind} WHERE ${x.kind === "recovery_agents" || x.kind === "server_file_access" ? "server_id" : "splunk_connection_id"} = $1`, [x.key]);
  await c.query("DELETE FROM execution_bindings WHERE server_id = ANY($1)", [servers]);
  await c.query("DELETE FROM server_access_checks WHERE server_id = ANY($1)", [servers]);
  // Closed issues are history: they outlive the connection. Open ones can never be checked again and go with it.
  await c.query("UPDATE issues SET connection_id = NULL WHERE connection_id = ANY($1) AND closed_at IS NOT NULL", [gone]);
  const secrets = (await c.query<{ id: string }>(
    "SELECT secret_id AS id FROM connections WHERE id = ANY($1) AND secret_id IS NOT NULL UNION SELECT macro_secret_id FROM splunk_search_access WHERE splunk_connection_id = ANY($1) AND macro_secret_id IS NOT NULL UNION SELECT key_secret_id FROM enrollments WHERE id = ANY($2) AND key_secret_id IS NOT NULL", [gone, ids])).rows.map((r) => r.id);
  await c.query("DELETE FROM connections WHERE id = ANY($1)", [gone]);
  await c.query("DELETE FROM operation_policies WHERE resource_id = ANY($1::text[])", [gone]);
  // Servers are marked removed, as by hand: evidence and history keep their name.
  await c.query("UPDATE servers SET deleted_at = NOW(), updated_at = NOW() WHERE id = ANY($1) AND deleted_at IS NULL", [servers]);
  await c.query("UPDATE enrollments SET state = 'cancelled', finished_at = COALESCE(finished_at, NOW()), updated_at = NOW(), key_secret_id = NULL WHERE id = ANY($1)", [ids]);
  await closeSessions(c);
  await dropSecrets(c, secrets);
}

/** A session whose connections were all cancelled has nothing left to follow: it ends, and its key is deleted. */
export async function closeSessions(c: PoolClient): Promise<void> {
  const ended = await rows<{ id: string; key: string | null }>(
    c,
    `SELECT e.id, e.key_secret_id AS key FROM enrollments e
     WHERE e.provider = 'session' AND e.state <> 'cancelled' AND jsonb_array_length(COALESCE(e.facts->'children', '[]')) > 0
       AND NOT EXISTS (SELECT 1 FROM enrollments k WHERE k.id::text IN (SELECT jsonb_array_elements_text(e.facts->'children')) AND k.state <> 'cancelled') FOR UPDATE OF e`,
    [],
  );
  await c.query("UPDATE enrollments SET state = 'cancelled', finished_at = COALESCE(finished_at, NOW()), updated_at = NOW(), key_secret_id = NULL WHERE id = ANY($1)", [ended.map((e) => e.id)]);
  await dropSecrets(c, ended.flatMap((e) => (e.key ? [e.key] : [])));
}

/** Deletes secrets nothing points at any more. */
async function dropSecrets(c: PoolClient, ids: string[]): Promise<void> {
  await c.query(
    "DELETE FROM secrets s WHERE s.id = ANY($1::uuid[]) AND NOT EXISTS (SELECT 1 FROM connections WHERE secret_id = s.id) AND NOT EXISTS (SELECT 1 FROM enrollments WHERE key_secret_id = s.id) AND NOT EXISTS (SELECT 1 FROM splunk_search_access WHERE macro_secret_id = s.id)", [ids]);
}
