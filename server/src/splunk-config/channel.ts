import { one } from "../db";
import { ExecError, sshExec, ssmExec, type SsmSettings } from "../execution/adapters";
import { commandLine } from "../execution/commands";
import { execConnection, pinOf } from "../execution/run";
import { withSlot } from "../workflows/spl";
import { ConfigError, decodeAnswer, requestArgv, type Verb } from "./protocol";

// Splunk Configuration Explorer (ADR-0014): reaching the read-only reader on the Splunk server through its own
// connection (never the control or diagnostic one). At most two reads per server at a time.

export const READER_DOCUMENT = "OpsX-SplunkConfig";
export const READER_USER = "opsx-splunkconf";

export interface ConfigAccess {
  splunkId: string;
  splunkName: string;
  splunkHost: string;
  customerId: string | null;
  customer: string | null;
  serverId: string;
  serverName: string;
  address: string | null;
  instanceId: string | null;
  os: string;
  connectionId: string;
  connectionName: string;
  connectionKind: "ssh" | "aws_ssm";
  document: string | null;
  environment: string;
  viewRoles: string[];
  enabled: boolean;
  lastInfo: Record<string, unknown> | null;
  lastInfoAt: string | null;
}

export async function configAccessOf(splunkId: string): Promise<ConfigAccess | null> {
  const r = await one<{
    splunk_id: string; splunk_name: string; splunk_host: string | null; customer_id: string | null; customer: string | null;
    server_id: string; server_name: string; address: string | null; instance_id: string | null; os: string;
    connection_id: string; connection_name: string; connection_kind: string; settings: Record<string, string> | null;
    environment: string; view_roles: string[]; enabled: boolean; last_info: Record<string, unknown> | null; last_info_at: string | null;
  }>(
    `SELECT sp.id AS splunk_id, sp.name AS splunk_name, sp.host AS splunk_host, sp.customer_id, cu.name AS customer,
       s.id AS server_id, s.name AS server_name, s.address, s.aws_instance_id AS instance_id, s.os,
       k.id AS connection_id, k.name AS connection_name, k.kind::text AS connection_kind, k.settings,
       a.environment, a.view_roles, a.enabled, a.last_info, a.last_info_at
     FROM splunk_config_access a
     JOIN connections sp ON sp.id = a.splunk_connection_id AND sp.kind = 'splunk'
     JOIN servers s ON s.id = a.server_id AND s.deleted_at IS NULL
     JOIN connections k ON k.id = a.reader_connection_id
     LEFT JOIN customers cu ON cu.id = sp.customer_id
     WHERE a.splunk_connection_id = $1`,
    [splunkId],
  );
  if (!r) return null;
  return {
    splunkId: r.splunk_id, splunkName: r.splunk_name, splunkHost: r.splunk_host ?? "", customerId: r.customer_id, customer: r.customer,
    serverId: r.server_id, serverName: r.server_name, address: r.address, instanceId: r.instance_id, os: r.os,
    connectionId: r.connection_id, connectionName: r.connection_name, connectionKind: r.connection_kind === "ssh" ? "ssh" : "aws_ssm",
    document: r.settings?.document ?? null, environment: r.environment, viewRoles: r.view_roles ?? [], enabled: r.enabled,
    lastInfo: r.last_info, lastInfoAt: r.last_info_at,
  };
}

/** Why this connection can't be the reader channel (null = fine): only the dedicated document or user. */
export function readerConnectionProblem(c: { kind: string; settings: Record<string, string> | null; username: string | null }): string | null {
  if (!["ssh", "aws_ssm"].includes(c.kind)) return "Pick an SSH or AWS SSM connection.";
  if (c.kind === "aws_ssm" && (c.settings?.document ?? "") !== READER_DOCUMENT)
    return `Use an SSM connection whose document is ${READER_DOCUMENT} (separate from Splunk control and diagnostics).`;
  if (c.kind === "ssh" && c.username !== READER_USER) return `Use an SSH connection for the ${READER_USER} user (separate from Splunk control and diagnostics).`;
  return null;
}

/** Runs one reader request and returns its decoded answer (throws ConfigError with a plain reason). */
export async function runReader(a: ConfigAccess, verb: Verb, args: Record<string, unknown> = {}, timeoutMs = 110_000): Promise<Record<string, unknown>> {
  if (!a.enabled) throw new ConfigError("refused", "Configuration access to this Splunk is switched off by an admin.");
  if (a.os !== "linux") throw new ConfigError("failed", "The configuration reader works on Linux servers only.");
  const k = await execConnection(a.connectionId);
  if (!k) throw new ConfigError("failed", "The reader connection is gone.");
  const line = commandLine(requestArgv(verb, args));
  const signal = new AbortController().signal;
  const opts = { timeoutMs, maxBytes: 64_000, signal, comment: `OpsX Splunk config: ${verb}` };
  try {
    const r = await withSlot(`config:${a.serverId}`, 2, signal, async () => {
      if (k.kind === "ssh") {
        if (!a.address) throw new ExecError("failed", `${a.serverName} has no address for SSH.`);
        const pin = await pinOf(a.serverId, k.id);
        if (!pin) throw new ExecError("host_key_unknown", "No trusted host key for this server and reader connection; run Check access in Automation › Access.");
        return sshExec({ host: a.address, port: k.port, username: k.username ?? "", privateKey: k.secret ?? "", pin }, line, opts);
      }
      if (!a.instanceId) throw new ExecError("failed", `${a.serverName} has no EC2 instance id for SSM.`);
      return ssmExec(k.settings as unknown as SsmSettings, a.instanceId, line, opts);
    });
    return decodeAnswer(r);
  } catch (e) {
    if (e instanceof ConfigError) throw e;
    throw new ConfigError("failed", `Couldn't reach the reader on ${a.serverName}: ${(e as Error).message}`);
  }
}
