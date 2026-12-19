import { query } from "../db";
import { serversWithAccess } from "../execution/inventory";
import type { TargetFilter, TargetRef, TargetSpec } from "./types";

// Target & capability registry, Phase 1: a read model over what OpsX already knows. No second inventory.
// Each target says what OpsX can do with it right now and why not, from the connection's real state.

export const TARGET_TYPES = [
  { type: "customer", label: "Customers" },
  { type: "splunk_environment", label: "Splunk environments" },
  { type: "host", label: "Hosts (monitored sources)" },
  { type: "index", label: "Indexes" },
  { type: "aws_instance", label: "AWS EC2 instances" },
  { type: "server", label: "Servers (to run commands on)" },
] as const;
export type TargetType = (typeof TARGET_TYPES)[number]["type"];

export interface Capability {
  key: string; // "splunk.search", "aws.read", "opsx.read"
  available: boolean;
  why: string;
}
export interface Target extends TargetRef {
  capabilities: Capability[];
}

interface Conn {
  id: string;
  name: string;
  customer_id: string | null;
  status: string | null;
}

async function splunkConnections(): Promise<Conn[]> {
  return query<Conn>(
    "SELECT id, name, customer_id, status FROM connections WHERE kind = 'splunk' ORDER BY name",
  );
}

function splunkCap(conns: Conn[], customerId: string | null): Capability {
  const mine = conns.filter((c) => c.customer_id === customerId);
  const ok = mine.find((c) => c.status === "ok" || c.status === "partial");
  if (ok)
    return {
      key: "splunk.search",
      available: true,
      why: `Through ${ok.name} (read-only token).`,
    };
  if (mine.length)
    return {
      key: "splunk.search",
      available: false,
      why: `${mine[0]!.name}: the Connection Doctor hasn't passed.`,
    };
  return {
    key: "splunk.search",
    available: false,
    why: "No Splunk connection for this customer.",
  };
}

const OPSX: Capability = {
  key: "opsx.read",
  available: true,
  why: "OpsX's own records.",
};

export async function listTargets(type: TargetType): Promise<Target[]> {
  const conns = await splunkConnections();
  if (type === "customer") {
    const rows = await query<{ id: string; name: string; status: string }>(
      "SELECT id, name, status FROM customers ORDER BY lower(name)",
    );
    return rows.map((c) => ({
      key: c.id,
      type,
      name: c.name,
      customerId: c.id,
      customerName: c.name,
      attrs: { status: c.status },
      capabilities: [OPSX, splunkCap(conns, c.id)],
    }));
  }
  if (type === "splunk_environment") {
    const names = await customerNames();
    return conns.map((k) => ({
      key: k.id,
      type,
      name: k.name,
      customerId: k.customer_id,
      customerName: k.customer_id
        ? (names.get(k.customer_id) ?? null)
        : "Shared",
      attrs: { status: k.status },
      capabilities: [
        OPSX,
        k.status === "ok" || k.status === "partial"
          ? { key: "splunk.search", available: true, why: "Read-only token." }
          : {
              key: "splunk.search",
              available: false,
              why: "The Connection Doctor hasn't passed.",
            },
      ],
    }));
  }
  if (type === "host" || type === "index") {
    const kind = type === "host" ? "telemetry_host" : "telemetry_index";
    const rows = await query<{
      customer_id: string;
      customer: string;
      name: string;
      indexes: string[];
      condition: string | null;
    }>(
      `SELECT b.customer_id, c.name AS customer,
         ${type === "host" ? "substring(b.subject from position('/' in b.subject) + 1)" : "b.subject"} AS name,
         array_agg(DISTINCT split_part(b.subject, '/', 1)) AS indexes,
         (array_agg(r.condition::text ORDER BY r.evaluated_at DESC NULLS LAST))[1] AS condition
       FROM baseline_items b JOIN customers c ON c.id = b.customer_id
       LEFT JOIN LATERAL (SELECT condition, evaluated_at FROM assurance_results WHERE baseline_item_id = b.id ORDER BY evaluated_at DESC LIMIT 1) r ON true
       WHERE b.kind = $1 AND b.status = 'approved'
       GROUP BY 1, 2, 3 ORDER BY lower(c.name), 3 LIMIT 5000`,
      [kind],
    );
    return rows.map((r) => ({
      key: `${r.customer_id}|${r.name}`,
      type,
      name: r.name,
      customerId: r.customer_id,
      customerName: r.customer,
      attrs: { indexes: r.indexes, condition: r.condition },
      capabilities: [OPSX, splunkCap(conns, r.customer_id)],
    }));
  }
  if (type === "server")
    // Servers registered for execution (U3). "exec.command" = an execution connection can reach it now; what may
    // run there is decided per command (U4).
    return (await serversWithAccess()).map((v) => ({
      key: v.id,
      type,
      name: v.name,
      customerId: v.customer_id,
      customerName: v.customer_name,
      attrs: {
        address: v.address,
        os: v.os,
        environment: v.environment,
        tags: v.tags,
        awsInstanceId: v.aws_instance_id,
        splunkHost: v.splunk_host,
        routes: v.routes.map((r) => ({
          connectionId: r.connectionId,
          connection: r.connectionName,
          kind: r.kind,
          usable: r.usable,
        })),
      },
      capabilities: [OPSX, v.capability],
    }));
  // aws_instance
  const rows = await query<{
    id: string;
    resource_id: string;
    name: string | null;
    region: string;
    state: string | null;
    tags: Record<string, string>;
    config: Record<string, unknown>;
    account_id: string;
    account: string;
    status: string | null;
    customers: Array<{ id: string; name: string }>;
  }>(
    `SELECT r.id, r.resource_id, r.name, r.region, r.state, r.tags, r.config, r.account_id, k.name AS account, k.status,
       COALESCE((SELECT json_agg(json_build_object('id', c.id, 'name', c.name)) FROM aws_account_customers ac JOIN customers c ON c.id = ac.customer_id
                 WHERE ac.account_id = r.account_id), '[]') AS customers
     FROM aws_resources r JOIN aws_accounts a ON a.id = r.account_id JOIN connections k ON k.id = a.connection_id
     WHERE r.type = 'ec2_instance' AND r.gone_at IS NULL ORDER BY lower(COALESCE(r.name, r.resource_id)) LIMIT 5000`,
  );
  return rows.map((r) => ({
    key: r.resource_id,
    type,
    name: r.name ?? r.resource_id,
    customerId: r.customers[0]?.id ?? null,
    customerName: r.customers.map((c) => c.name).join(", ") || null,
    attrs: {
      region: r.region,
      state: r.state,
      tags: r.tags,
      instanceType: r.config.instanceType,
      accountId: r.account_id,
      account: r.account,
    },
    capabilities: [
      r.status === "ok" || r.status === "partial"
        ? {
            key: "aws.read",
            available: true,
            why: `Through ${r.account} (read-only).`,
          }
        : {
            key: "aws.read",
            available: false,
            why: `${r.account}: the Connection Doctor hasn't passed.`,
          },
    ],
  }));
}

async function customerNames() {
  return new Map(
    (
      await query<{ id: string; name: string }>(
        "SELECT id, name FROM customers",
      )
    ).map((c) => [c.id, c.name]),
  );
}

function matches(t: Target, w: TargetFilter): boolean {
  if (w.customerId && t.customerId !== w.customerId) return false;
  if (w.environment && t.attrs.environment !== w.environment) return false;
  if (w.os && t.attrs.os !== w.os) return false;
  if (w.region && t.attrs.region !== w.region) return false;
  if (w.state && t.attrs.state !== w.state) return false;
  if (
    w.nameContains &&
    !t.name.toLowerCase().includes(w.nameContains.toLowerCase())
  )
    return false;
  if (w.tag?.key) {
    const tags = (t.attrs.tags ?? {}) as Record<string, string>;
    if (tags[w.tag.key] !== w.tag.value) return false;
  }
  return true;
}

// Resolves a spec to the concrete targets for one run. Scope: today every signed-in user sees every customer; when
// per-customer scoping exists, it is applied here so nobody resolves a target they may not touch.
export async function resolveTargets(
  spec: TargetSpec,
  max: number,
): Promise<{ targets: Target[]; note: string | null }> {
  if (spec.mode === "none") return { targets: [], note: null };
  if (spec.mode === "input")
    return {
      targets: [],
      note: "This workflow asks for its targets at run time.",
    };
  if (!TARGET_TYPES.some((t) => t.type === spec.type))
    throw new Error(`Unknown target type ${spec.type}.`);
  const all = await listTargets(spec.type as TargetType);
  const picked =
    spec.mode === "all"
      ? all
      : spec.mode === "customer"
        ? all.filter((t) => t.customerId === spec.customerId)
        : spec.mode === "filter"
          ? all.filter((t) => matches(t, spec.where ?? {}))
          : all.filter((t) => spec.keys.includes(t.key));
  const missing =
    spec.mode === "one" || spec.mode === "many"
      ? spec.keys.filter((k) => !all.some((t) => t.key === k))
      : [];
  if (picked.length > max)
    return {
      targets: picked.slice(0, max),
      note: `${picked.length} targets matched; only the first ${max} run (limit).`,
    };
  return {
    targets: picked,
    note: missing.length
      ? `${missing.length} saved target(s) no longer exist and were skipped.`
      : null,
  };
}
