import { one } from "../db";
import { ExecError, sshExec, ssmExec, type SsmSettings } from "../execution/adapters";
import { commandLine } from "../execution/commands";
import { execConnection, pinOf } from "../execution/run";
import { withSlot } from "../workflows/spl";
import { decodeFs, FsError, fsRequestArgv, type FsVerb } from "./protocol";

// Server File Explorer (ADR-0015): reaching the read-only file reader on any registered Linux server through its own
// connection (SSM document OpsX-FileRead or SSH user opsx-fsread). At most two reads per server at a time.

export const FS_DOCUMENT = "OpsX-FileRead";
export const FS_USER = "opsx-fsread";

export interface FileAccess {
  serverId: string;
  serverName: string;
  address: string | null;
  instanceId: string | null;
  os: string;
  customerId: string | null;
  connectionId: string;
  connectionName: string;
  connectionKind: "ssh" | "aws_ssm";
  document: string | null;
  viewRoles: string[];
  enabled: boolean;
  lastInfo: Record<string, unknown> | null;
  lastInfoAt: string | null;
}

export async function fileAccessOf(serverId: string): Promise<FileAccess | null> {
  const r = await one<{
    server_id: string; server_name: string; address: string | null; instance_id: string | null; os: string; customer_id: string | null;
    connection_id: string; connection_name: string; connection_kind: string; settings: Record<string, string> | null;
    view_roles: string[]; enabled: boolean; last_info: Record<string, unknown> | null; last_info_at: string | null;
  }>(
    `SELECT s.id AS server_id, s.name AS server_name, s.address, s.aws_instance_id AS instance_id, s.os, s.customer_id,
       k.id AS connection_id, k.name AS connection_name, k.kind::text AS connection_kind, k.settings,
       a.view_roles, a.enabled, a.last_info, a.last_info_at
     FROM server_file_access a
     JOIN servers s ON s.id = a.server_id AND s.deleted_at IS NULL
     JOIN connections k ON k.id = a.connection_id
     WHERE a.server_id = $1`,
    [serverId],
  );
  if (!r) return null;
  return {
    serverId: r.server_id, serverName: r.server_name, address: r.address, instanceId: r.instance_id, os: r.os, customerId: r.customer_id,
    connectionId: r.connection_id, connectionName: r.connection_name, connectionKind: r.connection_kind === "ssh" ? "ssh" : "aws_ssm",
    document: r.settings?.document ?? null, viewRoles: r.view_roles ?? [], enabled: r.enabled, lastInfo: r.last_info, lastInfoAt: r.last_info_at,
  };
}

/** Why this connection can't be the file channel (null = fine): only its own document or user. */
export function fsConnectionProblem(c: { kind: string; settings: Record<string, string> | null; username: string | null }): string | null {
  if (!["ssh", "aws_ssm"].includes(c.kind)) return "Pick an SSH or AWS SSM connection.";
  if (c.kind === "aws_ssm" && (c.settings?.document ?? "") !== FS_DOCUMENT)
    return `Use an SSM connection whose document is ${FS_DOCUMENT} (separate from diagnostics and the Splunk channels).`;
  if (c.kind === "ssh" && c.username !== FS_USER) return `Use an SSH connection for the ${FS_USER} user (its key can only run the file reader).`;
  return null;
}

export async function runFs(a: FileAccess, verb: FsVerb, args: Record<string, unknown> = {}, timeoutMs = 110_000): Promise<Record<string, unknown>> {
  if (!a.enabled) throw new FsError("refused", "File access to this server is switched off by an admin.");
  if (a.os !== "linux") throw new FsError("failed", "The file reader works on Linux servers only.");
  const k = await execConnection(a.connectionId);
  if (!k) throw new FsError("failed", "The file reader connection is gone.");
  const line = commandLine(fsRequestArgv(verb, args));
  const signal = new AbortController().signal;
  const opts = { timeoutMs, maxBytes: 64_000, signal, comment: `OpsX files: ${verb}` };
  try {
    const r = await withSlot(`files:${a.serverId}`, 2, signal, async () => {
      if (k.kind === "ssh") {
        if (!a.address) throw new ExecError("failed", `${a.serverName} has no address for SSH.`);
        const pin = await pinOf(a.serverId, k.id);
        if (!pin) throw new ExecError("host_key_unknown", "No trusted host key for this server and the file reader connection; run Check access in Settings › Automation access.");
        return sshExec({ host: a.address, port: k.port, username: k.username ?? "", privateKey: k.secret ?? "", pin }, line, opts);
      }
      if (!a.instanceId) throw new ExecError("failed", `${a.serverName} has no EC2 instance id for SSM.`);
      return ssmExec(k.settings as unknown as SsmSettings, a.instanceId, line, opts);
    });
    return decodeFs(r);
  } catch (e) {
    if (e instanceof FsError) throw e;
    throw new FsError("failed", `Couldn't reach the file reader on ${a.serverName}: ${(e as Error).message}`);
  }
}
