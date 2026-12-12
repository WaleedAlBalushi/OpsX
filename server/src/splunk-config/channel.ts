import { one } from "../db";
import { ExecError, sshExec, ssmExec, type SsmSettings } from "../execution/adapters";
import { commandLine } from "../execution/commands";
import { execConnection, pinOf } from "../execution/run";
import { withSlot } from "../workflows/spl";
import { ConfigError, decodeAnswer, requestArgv, type Verb, type WriteVerb } from "./protocol";

// Splunk Configuration Explorer (ADR-0014): reaching the read-only reader, and for approved changes the separate apply
// step, on the Splunk server through their own connections (never the control or diagnostic one). At most two calls per
// server at a time.

export const READER_DOCUMENT = "OpsX-SplunkConfig";
export const READER_USER = "opsx-splunkconf";
export const APPLIER_DOCUMENT = "OpsX-SplunkConfigApply";
export const APPLIER_USER = "opsx-splunkapply";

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
  editRoles: string[];
  applier: { id: string; name: string; kind: "ssh" | "aws_ssm"; document: string | null } | null;
  enabled: boolean;
  lastInfo: Record<string, unknown> | null;
  lastInfoAt: string | null;
}

export async function configAccessOf(splunkId: string): Promise<ConfigAccess | null> {
  const r = await one<{
    splunk_id: string; splunk_name: string; splunk_host: string | null; customer_id: string | null; customer: string | null;
    server_id: string; server_name: string; address: string | null; instance_id: string | null; os: string;
    connection_id: string; connection_name: string; connection_kind: string; settings: Record<string, string> | null;
    environment: string; view_roles: string[]; edit_roles: string[]; enabled: boolean; last_info: Record<string, unknown> | null; last_info_at: string | null;
    applier_id: string | null; applier_name: string | null; applier_kind: string | null; applier_settings: Record<string, string> | null;
  }>(
    `SELECT sp.id AS splunk_id, sp.name AS splunk_name, sp.host AS splunk_host, sp.customer_id, cu.name AS customer,
       s.id AS server_id, s.name AS server_name, s.address, s.aws_instance_id AS instance_id, s.os,
       k.id AS connection_id, k.name AS connection_name, k.kind::text AS connection_kind, k.settings,
       a.environment, a.view_roles, a.edit_roles, a.enabled, a.last_info, a.last_info_at,
       w.id AS applier_id, w.name AS applier_name, w.kind::text AS applier_kind, w.settings AS applier_settings
     FROM splunk_config_access a
     JOIN connections sp ON sp.id = a.splunk_connection_id AND sp.kind = 'splunk'
     JOIN servers s ON s.id = a.server_id AND s.deleted_at IS NULL
     JOIN connections k ON k.id = a.reader_connection_id
     LEFT JOIN connections w ON w.id = a.applier_connection_id
     LEFT JOIN customers cu ON cu.id = sp.customer_id
     WHERE a.splunk_connection_id = $1`,
    [splunkId],
  );
  if (!r) return null;
  return {
    splunkId: r.splunk_id, splunkName: r.splunk_name, splunkHost: r.splunk_host ?? "", customerId: r.customer_id, customer: r.customer,
    serverId: r.server_id, serverName: r.server_name, address: r.address, instanceId: r.instance_id, os: r.os,
    connectionId: r.connection_id, connectionName: r.connection_name, connectionKind: r.connection_kind === "ssh" ? "ssh" : "aws_ssm",
    document: r.settings?.document ?? null, environment: r.environment, viewRoles: r.view_roles ?? [], editRoles: r.edit_roles ?? [],
    applier: r.applier_id
      ? { id: r.applier_id, name: r.applier_name ?? "", kind: r.applier_kind === "ssh" ? "ssh" : "aws_ssm", document: r.applier_settings?.document ?? null }
      : null,
    enabled: r.enabled, lastInfo: r.last_info, lastInfoAt: r.last_info_at,
  };
}

type Conn = { kind: string; settings: Record<string, string> | null; username: string | null };

/** Why this connection can't be the reader channel (null = fine): only the dedicated document or user. */
export function readerConnectionProblem(c: Conn): string | null {
  if (!["ssh", "aws_ssm"].includes(c.kind)) return "Pick an SSH or AWS SSM connection.";
  if (c.kind === "aws_ssm" && (c.settings?.document ?? "") !== READER_DOCUMENT)
    return `Use an SSM connection whose document is ${READER_DOCUMENT} (separate from Splunk control and diagnostics).`;
  if (c.kind === "ssh" && c.username !== READER_USER) return `Use an SSH connection for the ${READER_USER} user (separate from Splunk control and diagnostics).`;
  return null;
}

/** Why this connection can't be the apply channel (null = fine): only its own document or user, never the reader's. */
export function applierConnectionProblem(c: Conn): string | null {
  if (!["ssh", "aws_ssm"].includes(c.kind)) return "Pick an SSH or AWS SSM connection for the apply channel.";
  if (c.kind === "aws_ssm" && (c.settings?.document ?? "") !== APPLIER_DOCUMENT)
    return `Use an SSM connection whose document is ${APPLIER_DOCUMENT} (separate from the reader, Splunk control and diagnostics).`;
  if (c.kind === "ssh" && c.username !== APPLIER_USER) return `Use an SSH connection for the ${APPLIER_USER} user (separate from the reader).`;
  return null;
}

async function call(a: ConfigAccess, connectionId: string, line: string, what: string, timeoutMs: number) {
  if (a.os !== "linux") throw new ConfigError("failed", "The configuration reader works on Linux servers only.");
  const k = await execConnection(connectionId);
  if (!k) throw new ConfigError("failed", `The ${what} connection is gone.`);
  const signal = new AbortController().signal;
  const opts = { timeoutMs, maxBytes: 64_000, signal, comment: `OpsX Splunk config: ${line.split(" ")[0].replace(/'/g, "")}` };
  try {
    const r = await withSlot(`config:${a.serverId}`, 2, signal, async () => {
      if (k.kind === "ssh") {
        if (!a.address) throw new ExecError("failed", `${a.serverName} has no address for SSH.`);
        const pin = await pinOf(a.serverId, k.id);
        if (!pin) throw new ExecError("host_key_unknown", `No trusted host key for this server and the ${what} connection; run Check access in Settings › Automation access.`);
        return sshExec({ host: a.address, port: k.port, username: k.username ?? "", privateKey: k.secret ?? "", pin }, line, opts);
      }
      if (!a.instanceId) throw new ExecError("failed", `${a.serverName} has no EC2 instance id for SSM.`);
      return ssmExec(k.settings as unknown as SsmSettings, a.instanceId, line, opts);
    });
    return decodeAnswer(r);
  } catch (e) {
    if (e instanceof ConfigError) throw e;
    throw new ConfigError("failed", `Couldn't reach the ${what} on ${a.serverName}: ${(e as Error).message}`);
  }
}

/** Runs one reader request and returns its decoded answer (throws ConfigError with a plain reason). */
export async function runReader(a: ConfigAccess, verb: Verb, args: Record<string, unknown> = {}, timeoutMs = 110_000): Promise<Record<string, unknown>> {
  if (!a.enabled) throw new ConfigError("refused", "Configuration access to this Splunk is switched off by an admin.");
  return call(a, a.connectionId, commandLine(requestArgv(verb, args)), "reader", timeoutMs);
}

/** Runs one apply-step request (operator only, for an approved operation). */
export async function runApplier(a: ConfigAccess, verb: WriteVerb, args: Record<string, unknown>, timeoutMs = 110_000): Promise<Record<string, unknown>> {
  if (!a.enabled) throw new ConfigError("refused", "Configuration access to this Splunk is switched off by an admin.");
  if (!a.applier) throw new ConfigError("not_set_up", "No apply channel is set for this Splunk (Configuration › Access).");
  return call(a, a.applier.id, commandLine(requestArgv(verb, args)), "apply step", timeoutMs);
}
