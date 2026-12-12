import {
  BadGatewayException,
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Post,
  Put,
  Query,
  Req,
} from "@nestjs/common";
import { audit, clientIp } from "../audit";
import { Roles, type AuthedRequest } from "../auth/guard";
import { one, query } from "../db";
import { uuid } from "../validate";
import { fileAccessOf, fsConnectionProblem, runFs, type FileAccess } from "./channel";
import { fsInstallCommand, fsInstallProblem } from "./install";
import { cleanFsPath, FsError } from "./protocol";

// Server File Explorer API (ADR-0015). Home: a server's workspace › Files. Read-only, for any registered
// Linux server. Set-up (which file reader connection, who may view): admins. Viewing: the roles an admin allowed per
// server (engineer, SOC lead, admin; never viewers). Every file read, search and check is audited. The same routes
// (list, file, find, check) as the Splunk Configuration Explorer, so the web explorer is shared.

type B = Record<string, unknown> | undefined;
const ROLES = ["engineer", "soc_lead", "admin"];
const LIST_TTL_MS = 30_000;
const listCache = new Map<string, { at: number; value: Record<string, unknown> }>();
const canView = (role: string, a: Pick<FileAccess, "viewRoles">) => ROLES.includes(role) && a.viewRoles.includes(role);

function fail(e: unknown): never {
  if (e instanceof FsError) {
    if (e.code === "refused") throw new BadRequestException(e.message);
    if (e.code === "denied") throw new ForbiddenException(e.message);
    if (e.code === "not_set_up") throw new ConflictException(e.message);
    throw new BadGatewayException(e.message);
  }
  throw e;
}
function path(p: unknown): string {
  try {
    return cleanFsPath(p ?? "");
  } catch (e) {
    fail(e);
  }
}

export async function mustViewFiles(req: AuthedRequest, id: string): Promise<FileAccess> {
  return mustView(req, id);
}
async function mustView(req: AuthedRequest, id: string): Promise<FileAccess> {
  const a = await fileAccessOf(uuid(id));
  if (!a) throw new NotFoundException("File access isn't set up for this server.");
  if (!canView(req.auth.user.role, a)) throw new ForbiddenException(`Your role can't view files on ${a.serverName}. An admin allows roles in Server files › Access.`);
  if (!a.enabled) throw new ConflictException("File access to this server is switched off by an admin.");
  return a;
}
const clearCache = (serverId: string) => {
  for (const k of listCache.keys()) if (k.startsWith(`${serverId}:`)) listCache.delete(k);
};

@Controller("server-files")
export class ServerFilesController {
  /** Every registered server, with whether file access is set up and whether your role may view it. */
  @Get("targets")
  @Roles("viewer", "engineer", "soc_lead", "admin")
  async targets(@Req() req: AuthedRequest) {
    const rows = await query<{
      id: string; name: string; os: string; address: string | null; instance_id: string | null; customer: string | null;
      view_roles: string[] | null; enabled: boolean | null; connection: string | null; host: string | null; os_name: string | null;
      connection_kind: string | null;
    }>(
      `SELECT s.id, s.name, s.os, s.address, s.aws_instance_id AS instance_id, c.name AS customer, a.view_roles, a.enabled, k.name AS connection,
         k.kind::text AS connection_kind,
         a.last_info->>'host' AS host, a.last_info->>'os' AS os_name
       FROM servers s LEFT JOIN customers c ON c.id = s.customer_id
       LEFT JOIN server_file_access a ON a.server_id = s.id LEFT JOIN connections k ON k.id = a.connection_id
       WHERE s.deleted_at IS NULL ORDER BY lower(s.name)`,
    );
    const role = req.auth.user.role;
    return {
      targets: rows.map((r) => ({
        id: r.id, name: r.name, os: r.os, address: r.address, instanceId: r.instance_id, customer: r.customer,
        configured: !!r.connection, connection: role === "admin" ? r.connection : null, enabled: r.enabled ?? false,
        viewRoles: r.view_roles ?? [], host: r.host, osName: r.os_name,
        // How file reads reach the server (aws_ssm / ssh). Not a secret; the page shows it so "files readable" and "runs
        // commands" (workflow execution bindings, a separate set-up) are never confused.
        via: r.connection_kind,
        canView: !!r.connection && !!r.enabled && canView(role, { viewRoles: r.view_roles ?? [] }),
      })),
    };
  }

  // One server's file access: its reader, scope, roles and last check.
  @Get(":id")
  @Roles("viewer", "engineer", "soc_lead", "admin")
  async summary(@Param("id") id: string, @Req() req: AuthedRequest) {
    const s = await one<{ id: string; name: string; os: string }>("SELECT id, name, os FROM servers WHERE id = $1 AND deleted_at IS NULL", [uuid(id)]);
    if (!s) throw new NotFoundException();
    const a = await fileAccessOf(s.id);
    if (!a) return { configured: false, server: { id: s.id, name: s.name, os: s.os } };
    const view = canView(req.auth.user.role, a);
    if (!view && req.auth.user.role !== "admin") return { configured: true, canView: false, server: { id: s.id, name: s.name, os: s.os } };
    return {
      configured: true, canView: view, server: { id: a.serverId, name: a.serverName, os: a.os, address: a.address, instanceId: a.instanceId },
      connection: { id: a.connectionId, name: a.connectionName, kind: a.connectionKind, document: a.document },
      viewRoles: a.viewRoles, enabled: a.enabled, info: a.lastInfo, infoAt: a.lastInfoAt,
    };
  }

  /** The one command to paste on a server (reader + installer, readable). Nothing runs from OpsX. */
  @Post("install-command")
  @Roles("admin")
  installCommand(@Body() b: B) {
    const list = (k: string) => (Array.isArray(b?.[k]) ? (b![k] as unknown[]).map((x) => String(x).trim()).filter(Boolean) : []);
    const o = { roots: list("roots"), deny: list("deny"), groups: list("groups"), hidden: b?.hidden !== false, sshKey: b?.sshKey ? String(b.sshKey).trim() : undefined };
    const problem = fsInstallProblem(o);
    if (problem) throw new BadRequestException(problem);
    return { command: fsInstallCommand(o) };
  }

  // Choose the reader connection and the roles that may read a server's files.
  @Put(":id/access")
  @Roles("admin")
  async setAccess(@Param("id") id: string, @Body() b: B, @Req() req: AuthedRequest) {
    const s = await one<{ id: string; name: string; os: string; address: string | null; aws_instance_id: string | null }>(
      "SELECT id, name, os, address, aws_instance_id FROM servers WHERE id = $1 AND deleted_at IS NULL", [uuid(id)]);
    if (!s) throw new NotFoundException();
    if (s.os !== "linux") throw new BadRequestException("The file reader works on Linux servers only.");
    const connId = uuid(String(b?.connectionId ?? ""));
    const conn = await one<{ name: string; kind: string; settings: Record<string, string> | null; username: string | null }>(
      "SELECT name, kind::text AS kind, settings, username FROM connections WHERE id = $1", [connId]);
    if (!conn) throw new BadRequestException("Pick the file reader connection.");
    const problem = fsConnectionProblem(conn);
    if (problem) throw new BadRequestException(problem);
    if (conn.kind === "aws_ssm" && !s.aws_instance_id) throw new BadRequestException(`${s.name} has no EC2 instance id; SSM needs one.`);
    if (conn.kind === "ssh" && !s.address) throw new BadRequestException(`${s.name} has no address; SSH needs one.`);
    const viewRoles = Array.isArray(b?.viewRoles) ? [...new Set(b.viewRoles.map(String))] : [];
    if (viewRoles.some((r) => !ROLES.includes(r))) throw new BadRequestException("View roles are engineer, soc_lead, admin (viewers never see server files).");
    const enabled = typeof b?.enabled === "boolean" ? b.enabled : true;
    const before = await fileAccessOf(s.id);
    await query(
      `INSERT INTO server_file_access (server_id, connection_id, view_roles, enabled, updated_by) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (server_id) DO UPDATE SET connection_id = EXCLUDED.connection_id, view_roles = EXCLUDED.view_roles, enabled = EXCLUDED.enabled,
         updated_by = EXCLUDED.updated_by, updated_at = NOW(),
         last_info = CASE WHEN server_file_access.connection_id = EXCLUDED.connection_id THEN server_file_access.last_info END,
         last_info_at = CASE WHEN server_file_access.connection_id = EXCLUDED.connection_id THEN server_file_access.last_info_at END`,
      [s.id, connId, viewRoles, enabled, req.auth.user.id],
    );
    clearCache(s.id);
    await audit(req.auth.user, "server.files.access", { type: "server", id: s.id },
      { server: s.name, connection: conn.name, kind: conn.kind, viewRoles, enabled, before: before ? { connection: before.connectionName, viewRoles: before.viewRoles, enabled: before.enabled } : null },
      clientIp(req));
    return this.summary(s.id, req);
  }

  // Remove file access to a server from OpsX.
  @Delete(":id/access")
  @Roles("admin")
  async removeAccess(@Param("id") id: string, @Req() req: AuthedRequest) {
    const a = await fileAccessOf(uuid(id));
    if (!a) throw new NotFoundException();
    await query("DELETE FROM server_file_access WHERE server_id = $1", [a.serverId]);
    clearCache(a.serverId);
    await audit(req.auth.user, "server.files.access_removed", { type: "server", id: a.serverId }, { server: a.serverName }, clientIp(req));
    return { removed: true };
  }

  /** Asks the reader what it is and sees (host, OS, the user it reads as and its groups, scope). */
  @Post(":id/check")
  @Roles("engineer", "soc_lead", "admin")
  async check(@Param("id") id: string, @Req() req: AuthedRequest) {
    const a = await fileAccessOf(uuid(id));
    if (!a) throw new NotFoundException("File access isn't set up for this server.");
    if (req.auth.user.role !== "admin" && !canView(req.auth.user.role, a)) throw new ForbiddenException();
    let info: Record<string, unknown>;
    try {
      info = await runFs(a, "info");
    } catch (e) {
      await audit(req.auth.user, "server.files.check", { type: "server", id: a.serverId }, { server: a.serverName, ok: false, error: (e as Error).message.slice(0, 300) }, clientIp(req));
      fail(e);
    }
    if (info.opsx_fsread !== 1) throw new BadGatewayException("The channel answered, but not as the OpsX file reader.");
    if (info.root === true) throw new BadGatewayException("The reader answered as root. OpsX won't use it: reinstall it so it runs as opsx-fsread.");
    await query("UPDATE server_file_access SET last_info = $2, last_info_at = NOW() WHERE server_id = $1", [a.serverId, JSON.stringify(info)]);
    await audit(req.auth.user, "server.files.check", { type: "server", id: a.serverId }, { server: a.serverName, ok: true, user: info.user, roots: info.roots }, clientIp(req));
    return { info, infoAt: new Date().toISOString() };
  }

  // List a folder on the server, as the unprivileged reader sees it.
  @Get(":id/list")
  @Roles("engineer", "soc_lead", "admin")
  async list(@Param("id") id: string, @Query("path") p: string | undefined, @Query("fresh") fresh: string | undefined, @Req() req: AuthedRequest) {
    const a = await mustView(req, id);
    const rel = path(p);
    const key = `${a.serverId}:${rel}`;
    const hit = listCache.get(key);
    if (hit && fresh !== "1" && Date.now() - hit.at < LIST_TTL_MS) return { ...hit.value, cachedAt: new Date(hit.at).toISOString() };
    let v: Record<string, unknown>;
    try {
      v = await runFs(a, "list", { path: rel });
    } catch (e) {
      fail(e);
    }
    if (listCache.size > 1000) listCache.clear();
    listCache.set(key, { at: Date.now(), value: v });
    return { ...v, cachedAt: null };
  }

  /** A window of one file (secrets already hidden on the server); binary files return metadata and their type only. */
  @Get(":id/file")
  @Roles("engineer", "soc_lead", "admin")
  async file(@Param("id") id: string, @Query("path") p: string | undefined, @Query("offset") offset: string | undefined, @Query("from") from: string | undefined, @Req() req: AuthedRequest) {
    const a = await mustView(req, id);
    const rel = path(p);
    if (!rel) throw new BadRequestException("Pick a file.");
    const off = offset !== undefined ? Math.trunc(Number(offset)) : 0;
    if (!Number.isFinite(off) || off < 0 || off > 2 ** 40) throw new BadRequestException("Bad offset.");
    let v: Record<string, unknown>;
    try {
      v = await runFs(a, "read", from === "end" ? { path: rel, from: "end" } : { path: rel, offset: off });
    } catch (e) {
      if (e instanceof FsError && e.code === "denied")
        await audit(req.auth.user, "server.files.read", { type: "server", id: a.serverId }, { server: a.serverName, path: `/${rel}`, denied: true }, clientIp(req));
      fail(e);
    }
    await audit(req.auth.user, "server.files.read", { type: "server", id: a.serverId },
      { server: a.serverName, path: `/${rel}`, offset: v.offset, end: v.end, binary: v.binary === true, hidden: v.hidden ?? 0 }, clientIp(req));
    return v;
  }

  /** Files and folders whose name contains the text, under one folder (bounded: 300 hits, 20 s on the server). */
  @Get(":id/find")
  @Roles("engineer", "soc_lead", "admin")
  async find(@Param("id") id: string, @Query("q") q: string | undefined, @Query("under") under: string | undefined, @Req() req: AuthedRequest) {
    const a = await mustView(req, id);
    const text = String(q ?? "").trim();
    if (text.length < 2 || text.length > 100) throw new BadRequestException("Search needs 2–100 characters.");
    const base = path(under);
    let v: Record<string, unknown>;
    try {
      v = await runFs(a, "find", { q: text, under: base });
    } catch (e) {
      fail(e);
    }
    await audit(req.auth.user, "server.files.find", { type: "server", id: a.serverId }, { server: a.serverName, q: text, under: `/${base}`, hits: Array.isArray(v.hits) ? v.hits.length : 0 }, clientIp(req));
    return v;
  }
}
