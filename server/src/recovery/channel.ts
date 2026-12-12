import { one } from "../db";
import { ExecError, sshExec, ssmExec, type SsmSettings } from "../execution/adapters";
import { commandLine } from "../execution/commands";
import { execConnection, pinOf } from "../execution/run";
import { withSlot } from "../workflows/spl";
import { decodeAgent, RecoveryError, rcRequestArgv, type RcVerb } from "./protocol";

// Recovery agent (ADR-0016): reaching /usr/local/bin/opsx-recover on a registered Linux server through its own
// connection (SSM document OpsX-RecoveryExport, or SSH user opsx-recover). One request per server at a time. Only
// metadata and status travel here; package data never does.

export const REC_DOCUMENT = "OpsX-RecoveryExport";
export const REC_USER = "opsx-recover";

export interface RecoveryAgent {
  serverId: string;
  serverName: string;
  address: string | null;
  instanceId: string | null;
  os: string;
  connectionId: string;
  connectionName: string;
  connectionKind: "ssh" | "aws_ssm";
  document: string | null;
  viewRoles: string[];
  downloadRoles: string[];
  enabled: boolean;
}

export async function agentOf(serverId: string): Promise<RecoveryAgent | null> {
  const r = await one<{
    server_id: string; server_name: string; address: string | null; instance_id: string | null; os: string;
    connection_id: string; connection_name: string; connection_kind: string; settings: Record<string, string> | null;
    view_roles: string[]; download_roles: string[]; enabled: boolean;
  }>(
    `SELECT s.id AS server_id, s.name AS server_name, s.address, s.aws_instance_id AS instance_id, s.os,
       k.id AS connection_id, k.name AS connection_name, k.kind::text AS connection_kind, k.settings,
       a.view_roles, a.download_roles, a.enabled
     FROM recovery_agents a
     JOIN servers s ON s.id = a.server_id AND s.deleted_at IS NULL
     JOIN connections k ON k.id = a.connection_id
     WHERE a.server_id = $1`,
    [serverId],
  );
  if (!r) return null;
  return {
    serverId: r.server_id, serverName: r.server_name, address: r.address, instanceId: r.instance_id, os: r.os,
    connectionId: r.connection_id, connectionName: r.connection_name, connectionKind: r.connection_kind === "ssh" ? "ssh" : "aws_ssm",
    document: r.settings?.document ?? null, viewRoles: r.view_roles ?? [], downloadRoles: r.download_roles ?? [], enabled: r.enabled,
  };
}

/** Why this connection can't be the recovery channel (null = fine): only its own document or user. */
export function agentConnectionProblem(c: { kind: string; settings: Record<string, string> | null; username: string | null }): string | null {
  if (!["ssh", "aws_ssm"].includes(c.kind)) return "Pick an SSH or AWS SSM connection.";
  if (c.kind === "aws_ssm" && (c.settings?.document ?? "") !== REC_DOCUMENT)
    return `Use an SSM connection whose document is ${REC_DOCUMENT} (separate from diagnostics, the file reader and the Splunk channels).`;
  if (c.kind === "ssh" && c.username !== REC_USER) return `Use an SSH connection for the ${REC_USER} user (its key can only run the recovery agent).`;
  return null;
}

export async function runAgent(a: RecoveryAgent, verb: RcVerb, args: Record<string, unknown> = {}, timeoutMs = 110_000): Promise<Record<string, unknown>> {
  if (!a.enabled) throw new RecoveryError("refused", "The recovery agent on this server is switched off by an admin.");
  if (a.os !== "linux") throw new RecoveryError("failed", "The recovery agent works on Linux servers only.");
  const k = await execConnection(a.connectionId);
  if (!k) throw new RecoveryError("failed", "The recovery agent's connection is gone.");
  const line = commandLine(rcRequestArgv(verb, args));
  const signal = new AbortController().signal;
  const opts = { timeoutMs, maxBytes: 64_000, signal, comment: `OpsX recovery: ${verb}` };
  try {
    const r = await withSlot(`recovery:${a.serverId}`, 1, signal, async () => {
      if (k.kind === "ssh") {
        if (!a.address) throw new ExecError("failed", `${a.serverName} has no address for SSH.`);
        const pin = await pinOf(a.serverId, k.id);
        if (!pin) throw new ExecError("host_key_unknown", "No trusted host key for this server and the recovery connection; run Check access in Settings › Automation access.");
        return sshExec({ host: a.address, port: k.port, username: k.username ?? "", privateKey: k.secret ?? "", pin }, line, opts);
      }
      if (!a.instanceId) throw new ExecError("failed", `${a.serverName} has no EC2 instance id for SSM.`);
      return ssmExec(k.settings as unknown as SsmSettings, a.instanceId, line, opts);
    });
    return decodeAgent(r);
  } catch (e) {
    if (e instanceof RecoveryError) throw e;
    throw new RecoveryError("failed", `Couldn't reach the recovery agent on ${a.serverName}: ${(e as Error).message}`);
  }
}
