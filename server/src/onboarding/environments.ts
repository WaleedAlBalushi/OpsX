import { siemKinds, SIEMS } from "../siem/adapters";
import { query } from "../db";

// Connections › Manage (ADR-0023): every technical connection under the server or account it belongs to. `group` is pure: it
// only sorts what the tables already say, so nothing is stored twice. A connection is in "unused" only when nothing at all
// points at it; that is where an orphan shows up, with a Delete.

export interface ConnRow { id: string; name: string; kind: string; customer_id: string | null; customer: string | null; host: string | null; status: string; last_test_at: string | null; settings: Record<string, unknown> | null; enrollment_id: string | null; account: string | null }
export interface ServerRow { id: string; name: string; address: string | null; os: string; environment: string; aws_instance_id: string | null; customer_id: string | null; customer: string | null }
export interface CapRow { server_id: string; capability: string; connection_id: string | null; splunk_connection_id: string | null; enabled: boolean; checked_at: string | null; detail: string | null; requests?: boolean | null }
export interface EnrollRow { id: string; provider: string; target: string; server_id: string | null; state: string; splunk: { name: string; version: string | null } | null; os: string | null }
export interface Rows { connections: ConnRow[]; servers: ServerRow[]; capabilities: CapRow[]; enrollments: EnrollRow[]; bindings: Array<{ connection_id: string; server_id: string | null }> }

export interface Capability { id: string; label: string; state: "ok" | "off" | "unknown" | "failed"; detail: string; checkedAt: string | null; connection: string | null; /** Service control: whether a rule lets start and stop be requested. */ requests?: boolean }
export interface Environment {
  key: string; type: "server" | "aws_account" | "siem"; id: string; name: string; customer: { id: string; name: string } | null; environment: string | null;
  identity: string[]; via: string; integrations: string[]; capabilities: Capability[]; connections: Array<{ id: string; shared: boolean }>;
  enrollment: { id: string; state: string } | null; status: "ok" | "warn" | "unknown"; why: string;
}

export const CAP_LABEL: Record<string, string> = { siem: "Search and health", files: "Files", discover: "Discovery and recovery", splunk_config_read: "Splunk configuration (read)", splunk_control: "Splunk service control", splunk_config_apply: "Splunk configuration changes", commands: "Diagnostic commands" };
const ORDER = Object.keys(CAP_LABEL);
const ofConn = (k: ConnRow): Capability => ({
  id: "siem", label: CAP_LABEL.siem!, connection: k.id, checkedAt: k.last_test_at,
  state: k.status === "ok" || k.status === "partial" ? "ok" : k.status === "failed" ? "failed" : "unknown",
  detail: k.status === "ok" ? "The Connection Doctor passed" : k.status === "partial" ? "The Connection Doctor passed with warnings" : k.status === "failed" ? "The Connection Doctor failed" : "Not tested yet",
});

/** What OpsX can say about reaching it. "unknown" is never turned into "ok"; it says nothing about the customer's service. */
function statusOf(caps: Capability[], e: EnrollRow | undefined): [Environment["status"], string] {
  if (e?.state === "failed") return ["warn", "Its set-up stopped"];
  if (e && ["needs_you", "awaiting_approval"].includes(e.state)) return ["warn", "Its set-up needs you"];
  if (e?.state === "running") return ["warn", "Being set up"];
  const bad = caps.filter((c) => c.state === "failed");
  if (bad.length) return ["warn", `${bad.map((c) => c.label).join(", ")}: last check failed`];
  if (!caps.some((c) => c.state === "ok")) return ["unknown", caps.length ? "Nothing was checked yet" : "No capability is set up"];
  const open = caps.filter((c) => c.state === "unknown");
  return open.length ? ["warn", `${open.map((c) => c.label).join(", ")}: not checked yet`] : ["ok", "Every capability answered at its last check"];
}

export function group(r: Rows): { environments: Environment[]; platform: string[]; unused: string[] } {
  const siem = new Set(siemKinds());
  const conn = new Map(r.connections.map((k) => [k.id, k]));
  const live = new Map(r.servers.map((s) => [s.id, s]));
  const caps = r.capabilities.filter((c) => live.has(c.server_id));
  const enrollOf = (id: string) => r.enrollments.find((e) => e.server_id === id);
  const home = new Map<string, Set<string>>(); // connection -> environment keys
  const put = (id: string | null | undefined, key: string) => {
    if (id && conn.has(id)) home.set(id, (home.get(id) ?? new Set()).add(key));
  };

  for (const c of caps) [c.connection_id, c.splunk_connection_id].forEach((id) => put(id, `server:${c.server_id}`));
  for (const b of r.bindings) if (b.server_id && live.has(b.server_id)) put(b.connection_id, `server:${b.server_id}`);
  for (const k of r.connections) {
    if (!siem.has(k.kind) || home.has(k.id)) continue;
    const by = r.enrollments.find((e) => e.id === k.enrollment_id)?.server_id;
    const s = by && live.has(by) ? by : r.servers.find((x) => x.address && x.address === k.host && x.customer_id === k.customer_id)?.id;
    put(k.id, s ? `server:${s}` : `siem:${k.id}`);
  }
  for (const k of r.connections) {
    // The SSH route a Splunk is read through belongs where that Splunk is.
    const t = (k.settings?.tunnel as { connectionId?: string } | undefined)?.connectionId;
    if (t) for (const key of home.get(k.id) ?? []) put(t, key);
  }
  const accounts = r.connections.filter((k) => k.kind === "aws");
  for (const k of r.connections) {
    const a = k.kind === "aws" ? k : k.kind.startsWith("aws_") && k.account ? accounts.find((x) => x.account === k.account) : undefined;
    if (a) put(k.id, `aws:${a.id}`);
  }

  const list = (key: string) => [...home].filter(([, keys]) => keys.has(key)).map(([id, keys]) => ({ id, shared: keys.size > 1 })).sort((a, b) => conn.get(a.id)!.name.localeCompare(conn.get(b.id)!.name));
  const env = (e: Omit<Environment, "status" | "why" | "connections">, en: EnrollRow | undefined): Environment => {
    const [status, why] = statusOf(e.capabilities, en);
    return { ...e, connections: list(e.key), status, why };
  };
  const who = (id: string | null, name: string | null) => (id ? { id, name: name ?? "" } : null);

  const servers = r.servers.map((s) => {
    const key = `server:${s.id}`, en = enrollOf(s.id);
    const splunks = list(key).map((x) => conn.get(x.id)!).filter((k) => siem.has(k.kind));
    const own = caps.filter((c) => c.server_id === s.id);
    const kinds = new Set(own.map((c) => conn.get(c.connection_id ?? "")?.kind));
    const capabilities: Capability[] = [
      ...splunks.map(ofConn),
      ...own.map((c): Capability => ({ id: c.capability, label: CAP_LABEL[c.capability] ?? c.capability, connection: c.connection_id, checkedAt: c.checked_at, state: !c.enabled ? "off" : c.checked_at ? "ok" : "unknown", detail: !c.enabled ? "Switched off by an admin" : (c.detail ?? (c.checked_at ? "Answered at its last check" : "Not checked yet")), ...(c.capability === "splunk_control" ? { requests: c.requests === true } : {}) })),
    ].sort((a, b) => ORDER.indexOf(a.id) - ORDER.indexOf(b.id));
    return env({
      key, type: "server", id: s.id, name: s.name, customer: who(s.customer_id, s.customer), environment: s.environment || null,
      identity: [s.address, s.aws_instance_id, en?.os ?? (s.os === "linux" ? "Linux" : "Windows")].filter((x): x is string => !!x),
      via: [kinds.has("aws_ssm") && "AWS Systems Manager", kinds.has("ssh") && "SSH"].filter(Boolean).join(" and ") || "No agent channel",
      integrations: splunks.length ? splunks.map((k) => `${SIEMS.find((x) => x.kind === k.kind)?.label ?? k.kind}${en?.splunk?.version ? ` ${en.splunk.version}` : ""}`) : ["Linux server"],
      capabilities, enrollment: en ? { id: en.id, state: en.state } : null,
    }, en);
  });
  const aws = accounts.map((k) => {
    const en = r.enrollments.find((e) => e.provider === "aws_account" && e.target === `aws:${k.account}`);
    return env({
      key: `aws:${k.id}`, type: "aws_account", id: k.id, name: k.name, customer: who(k.customer_id, k.customer), environment: null, identity: k.account ? [`Account ${k.account}`] : [], via: "IAM roles", integrations: ["AWS account"],
      capabilities: [{ ...ofConn(k), id: "aws", label: "Inventory and metrics" }], enrollment: en ? { id: en.id, state: en.state } : null,
    }, en);
  });
  const alone = r.connections.filter((k) => home.get(k.id)?.has(`siem:${k.id}`)).map((k) =>
    env({ key: `siem:${k.id}`, type: "siem", id: k.id, name: k.name, customer: who(k.customer_id, k.customer), environment: null, identity: k.host ? [k.host] : [], via: "Network", integrations: [SIEMS.find((x) => x.kind === k.kind)?.label ?? k.kind], capabilities: [ofConn(k)], enrollment: null }, undefined));

  const rest = r.connections.filter((k) => !home.has(k.id));
  const ruled = new Set(r.bindings.filter((b) => !b.server_id).map((b) => b.connection_id));
  const agent = (k: ConnRow) => ["ssh", "aws_ssm"].includes(k.kind) && !ruled.has(k.id);
  return { environments: [...servers, ...aws, ...alone], platform: rest.filter((k) => !agent(k)).map((k) => k.id), unused: rest.filter(agent).map((k) => k.id) };
}

export async function loadRows(allowed: string[] | null): Promise<Rows> {
  const [connections, servers, capabilities, enrollments, bindings] = await Promise.all([
    query<ConnRow>(
      `SELECT k.id, k.name, k.kind::text AS kind, k.customer_id, c.name AS customer, k.host, k.status::text AS status, k.last_test_at, k.settings, k.enrollment_id,
         COALESCE(a.account_id, a.expected_account_id, b.account_id, b.expected_account_id, ca.account_id, ca.expected_account_id, k.settings->>'accountId') AS account
       FROM connections k LEFT JOIN customers c ON c.id = k.customer_id LEFT JOIN aws_accounts a ON a.connection_id = k.id LEFT JOIN aws_billing b ON b.connection_id = k.id
         LEFT JOIN aws_change_connections x ON x.connection_id = k.id LEFT JOIN aws_accounts ca ON ca.id = x.account_ref
       ORDER BY lower(k.name)`),
    query<ServerRow>("SELECT s.id, s.name, s.address, s.os, s.environment, s.aws_instance_id, s.customer_id, c.name AS customer FROM servers s LEFT JOIN customers c ON c.id = s.customer_id WHERE s.deleted_at IS NULL ORDER BY lower(s.name)"),
    query<CapRow>(
      `SELECT v.server_id, v.capability, v.connection_id, v.splunk_connection_id, v.enabled,
         CASE v.capability WHEN 'discover' THEN r.agent_info_at WHEN 'files' THEN f.last_info_at WHEN 'splunk_config_read' THEN a.last_info_at WHEN 'splunk_config_apply' THEN a.last_info_at WHEN 'splunk_control' THEN t.last_status_at END AS checked_at,
         CASE WHEN v.capability = 'splunk_control' AND t.last_status IS NOT NULL THEN 'Service ' || (t.last_status->>'state') || ' at its last check' END AS detail,
         v.capability = 'splunk_control' AND EXISTS (SELECT 1 FROM operation_policies p WHERE p.effect <> 'deny' AND (p.resource_id = v.splunk_connection_id::text OR (p.resource_id IS NULL AND 'splunk.start' = ANY(p.actions)))) AS requests
       FROM server_capabilities v LEFT JOIN recovery_agents r ON r.server_id = v.server_id LEFT JOIN server_file_access f ON f.server_id = v.server_id
         LEFT JOIN splunk_config_access a ON a.splunk_connection_id = v.splunk_connection_id LEFT JOIN splunk_controls t ON t.splunk_connection_id = v.splunk_connection_id`),
    query<EnrollRow>("SELECT id, provider, target, server_id, state, facts->'splunk' AS splunk, input #>> '{host,os}' AS os FROM enrollments WHERE provider <> 'session' AND state <> 'cancelled' ORDER BY created_at DESC"),
    query<{ connection_id: string; server_id: string | null }>("SELECT connection_id, server_id FROM execution_bindings"),
  ]);
  const all: Rows = { connections, servers, capabilities, enrollments, bindings };
  return allowed === null ? all : { ...all, servers: servers.filter((s) => s.customer_id && allowed.includes(s.customer_id)), connections: connections.filter((k) => k.customer_id && allowed.includes(k.customer_id)) };
}
