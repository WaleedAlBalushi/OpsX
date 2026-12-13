import { query } from "../db";
import { serverStatuses, statusOf, type ServerStatus } from "./status";
import {
  checkKey,
  type AccessCheck,
  EXEC_KINDS,
  execCapability,
  routesFor,
  type Binding,
  type Capability,
  type ExecConnection,
  type Route,
  type ServerRow,
} from "./access";

// Reads servers, bindings and execution connections, and works out each server's access (access.ts).

export interface ServerView extends ServerRow {
  customer_name: string | null;
  splunk_host: string | null;
  source: string;
  created_at: string;
  updated_at: string;
  routes: Route[];
  capability: Capability;
  status: ServerStatus;
}

export async function execConnections(): Promise<ExecConnection[]> {
  return query<ExecConnection>(
    `SELECT id, name, kind::text AS kind, status::text AS status, customer_id FROM connections
     WHERE kind::text = ANY($1) ORDER BY lower(name)`,
    [[...EXEC_KINDS]],
  );
}

export async function bindings(): Promise<Binding[]> {
  return query<Binding>(
    "SELECT id, connection_id, server_id, selector, priority, enabled FROM execution_bindings ORDER BY priority, created_at",
  );
}

export async function serversWithAccess(id?: string): Promise<ServerView[]> {
  const [rows, bs, conns, cs, live] = await Promise.all([
    query<Omit<ServerView, "routes" | "capability" | "status">>(
      `SELECT s.id, s.name, s.address, s.os, s.customer_id, c.name AS customer_name, s.environment, s.tags,
         s.aws_instance_id, s.splunk_host, s.source, s.created_at, s.updated_at
       FROM servers s LEFT JOIN customers c ON c.id = s.customer_id
       WHERE s.deleted_at IS NULL ${id ? "AND s.id = $1" : ""}
       ORDER BY lower(COALESCE(c.name, '')), lower(s.name) LIMIT 5000`,
      id ? [id] : [],
    ),
    bindings(),
    execConnections(),
    query<AccessCheck & { server_id: string; connection_id: string }>(
      "SELECT server_id, connection_id, status, detail, host_key, offered_host_key, checked_at::text AS checked_at FROM server_access_checks",
    ),
    serverStatuses(),
  ]);
  const checks = new Map(
    cs.map((c) => [checkKey(c.server_id, c.connection_id), c]),
  );
  return rows.map((s) => {
    const routes = routesFor(s, bs, conns, checks);
    return { ...s, routes, capability: execCapability(routes), status: live.get(s.id) ?? statusOf({ instance: s.aws_instance_id, aws_state: null, aws_seen: null, aws_gone: null, reach: null, via: null, detail: null, checked_at: null, last_ok_at: null }) };
  });
}
