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
  Req,
} from "@nestjs/common";
import { audit, clientIp } from "../audit";
import { Roles, type AuthedRequest } from "../auth/guard";
import { one, query } from "../db";
import { uuid } from "../validate";
import { agentConnectionProblem, agentOf, runAgent, type RecoveryAgent } from "./channel";
import { recInstallCommand, recInstallProblem } from "./install";
import { signingKeySpki, storeSpecs } from "./store";
import { assembleInventory, briefOf, MAX_INVENTORY_PAGES, RecoveryError, type InventoryPage } from "./protocol";

// Environment Recovery API (ADR-0016). Home: Infrastructure › Recovery (/recovery). P6.2: the recovery agent's set-up
// and discovery (what is on a server, where, how big, what couldn't be read). Read-only towards the server: discovery
// lists and measures; nothing is exported yet. Set-up (which connection, who may view): admins. Viewing and running a
// discovery: the roles an admin allowed per server (engineer, SOC lead, admin; never viewers). Every set-up change,
// check and discovery is audited.

type B = Record<string, unknown> | undefined;
const ROLES = ["engineer", "soc_lead", "admin"];
const STALE_RUN_MS = 10 * 60_000; // a discovery "running" longer than this was interrupted (API restart)
const canView = (role: string, a: { viewRoles: string[] }) => ROLES.includes(role) && a.viewRoles.includes(role);

function fail(e: unknown): never {
  if (e instanceof RecoveryError) {
    if (e.code === "refused") throw new BadRequestException(e.message);
    if (e.code === "not_set_up") throw new ConflictException(e.message);
    throw new BadGatewayException(e.message);
  }
  throw e;
}

interface Row {
  id: string; name: string; os: string; address: string | null; instance_id: string | null; customer: string | null;
  connection: string | null; connection_kind: string | null; view_roles: string[] | null; download_roles: string[] | null; enabled: boolean | null;
  agent_info: Record<string, unknown> | null; agent_info_at: string | null;
  discovery_state: string | null; discovery_started_at: string | null; discovery_error: string | null; discovered_at: string | null;
  summary: Record<string, unknown> | null;
}

const SELECT = `SELECT s.id, s.name, s.os, s.address, s.aws_instance_id AS instance_id, c.name AS customer,
    k.name AS connection, k.kind::text AS connection_kind, a.view_roles, a.download_roles, a.enabled, a.agent_info, a.agent_info_at,
    a.discovery_state, a.discovery_started_at, a.discovery_error, a.discovered_at, a.summary
  FROM servers s LEFT JOIN customers c ON c.id = s.customer_id
  LEFT JOIN recovery_agents a ON a.server_id = s.id LEFT JOIN connections k ON k.id = a.connection_id
  WHERE s.deleted_at IS NULL`;

/** "running" that outlived the API (restart mid-run) is reported as interrupted, never as still going. */
function stateOf(r: Pick<Row, "discovery_state" | "discovery_started_at">): string {
  if (r.discovery_state === "running" && r.discovery_started_at && Date.now() - new Date(r.discovery_started_at).getTime() > STALE_RUN_MS) return "interrupted";
  return r.discovery_state ?? "none";
}

function view(r: Row, role: string) {
  const configured = !!r.connection;
  const may = configured && !!r.enabled && canView(role, { viewRoles: r.view_roles ?? [] });
  return {
    id: r.id, name: r.name, os: r.os, customer: r.customer, configured, enabled: r.enabled ?? false, canView: may,
    connection: role === "admin" ? r.connection : null, connectionKind: role === "admin" ? r.connection_kind : null,
    viewRoles: r.view_roles ?? [], downloadRoles: r.download_roles ?? [],
    agent: may || role === "admin" ? r.agent_info : null, agentAt: r.agent_info_at,
    discovery: { state: stateOf(r), startedAt: r.discovery_started_at, error: may ? r.discovery_error : null, at: r.discovered_at },
    brief: may ? briefOf(r.summary) : null,
  };
}

@Controller("recovery")
export class EnvironmentRecoveryController {
  /** Every registered server with its recovery agent state and, where your role may see it, a short view of its last discovery. */
  @Get("servers")
  @Roles("engineer", "soc_lead", "admin")
  async servers(@Req() req: AuthedRequest) {
    const rows = await query<Row>(`${SELECT} ORDER BY lower(s.name)`);
    return { servers: rows.map((r) => view(r, req.auth.user.role)) };
  }

  /** One server: set-up, discovery state and the discovery summary (the long lists are in /inventory). */
  @Get("servers/:id")
  @Roles("engineer", "soc_lead", "admin")
  async server(@Param("id") id: string, @Req() req: AuthedRequest) {
    const r = await one<Row>(`${SELECT} AND s.id = $1`, [uuid(id)]);
    if (!r) throw new NotFoundException();
    const v = view(r, req.auth.user.role);
    return { ...v, summary: v.canView ? r.summary : null };
  }

  /** The full inventory of the last discovery (packages, services, users, every measured folder). */
  @Get("servers/:id/inventory")
  @Roles("engineer", "soc_lead", "admin")
  async inventory(@Param("id") id: string, @Req() req: AuthedRequest) {
    const a = await this.mustView(req, id);
    const r = await one<{ inventory: Record<string, unknown> | null; discovered_at: string | null; inventory_sha256: string | null }>(
      "SELECT inventory, discovered_at, inventory_sha256 FROM recovery_agents WHERE server_id = $1", [a.serverId]);
    return { inventory: r?.inventory ?? null, at: r?.discovered_at ?? null, sha256: r?.inventory_sha256 ?? null };
  }

  /** The one command to paste on a server (agent + installer, readable). Nothing runs from OpsX. */
  @Post("install-command")
  @Roles("admin")
  async installCommand(@Body() b: B) {
    const list = (k: string) => (Array.isArray(b?.[k]) ? (b![k] as unknown[]).map((x) => String(x).trim()).filter(Boolean) : []);
    const o = { roots: list("roots"), deny: list("deny"), sshKey: b?.sshKey ? String(b.sshKey).trim() : undefined, signingKey: signingKeySpki(), stores: await storeSpecs() };
    const problem = recInstallProblem(o);
    if (problem) throw new BadRequestException(problem);
    return { command: recInstallCommand(o) };
  }

  @Put("servers/:id/agent")
  @Roles("admin")
  async setAgent(@Param("id") id: string, @Body() b: B, @Req() req: AuthedRequest) {
    const s = await one<{ id: string; name: string; os: string; address: string | null; aws_instance_id: string | null }>(
      "SELECT id, name, os, address, aws_instance_id FROM servers WHERE id = $1 AND deleted_at IS NULL", [uuid(id)]);
    if (!s) throw new NotFoundException();
    if (s.os !== "linux") throw new BadRequestException("The recovery agent works on Linux servers only.");
    const connId = uuid(String(b?.connectionId ?? ""));
    const conn = await one<{ name: string; kind: string; settings: Record<string, string> | null; username: string | null }>(
      "SELECT name, kind::text AS kind, settings, username FROM connections WHERE id = $1", [connId]);
    if (!conn) throw new BadRequestException("Pick the recovery agent's connection.");
    const problem = agentConnectionProblem(conn);
    if (problem) throw new BadRequestException(problem);
    if (conn.kind === "aws_ssm" && !s.aws_instance_id) throw new BadRequestException(`${s.name} has no EC2 instance id; SSM needs one.`);
    if (conn.kind === "ssh" && !s.address) throw new BadRequestException(`${s.name} has no address; SSH needs one.`);
    const roles = (k: string, allowed: string[], what: string) => {
      const v = Array.isArray(b?.[k]) ? [...new Set((b![k] as unknown[]).map(String))] : undefined;
      if (v?.some((r) => !allowed.includes(r))) throw new BadRequestException(what);
      return v;
    };
    const viewRoles = roles("viewRoles", ROLES, "View roles are engineer, soc_lead, admin (viewers never see recovery details).") ?? [];
    const downloadRoles = roles("downloadRoles", ["soc_lead", "admin"], "Download roles are soc_lead and admin.") ?? ["soc_lead", "admin"];
    const enabled = typeof b?.enabled === "boolean" ? b.enabled : true;
    const before = await agentOf(s.id);
    await query(
      `INSERT INTO recovery_agents (server_id, connection_id, view_roles, download_roles, enabled, updated_by) VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (server_id) DO UPDATE SET connection_id = EXCLUDED.connection_id, view_roles = EXCLUDED.view_roles,
         download_roles = EXCLUDED.download_roles, enabled = EXCLUDED.enabled, updated_by = EXCLUDED.updated_by, updated_at = NOW(),
         agent_info = CASE WHEN recovery_agents.connection_id = EXCLUDED.connection_id THEN recovery_agents.agent_info END,
         agent_info_at = CASE WHEN recovery_agents.connection_id = EXCLUDED.connection_id THEN recovery_agents.agent_info_at END`,
      [s.id, connId, viewRoles, downloadRoles, enabled, req.auth.user.id],
    );
    await audit(req.auth.user, "recovery.agent.setup", { type: "server", id: s.id },
      { server: s.name, connection: conn.name, kind: conn.kind, viewRoles, downloadRoles, enabled,
        before: before ? { connection: before.connectionName, viewRoles: before.viewRoles, downloadRoles: before.downloadRoles, enabled: before.enabled } : null },
      clientIp(req));
    return this.server(s.id, req);
  }

  @Delete("servers/:id/agent")
  @Roles("admin")
  async removeAgent(@Param("id") id: string, @Req() req: AuthedRequest) {
    const a = await agentOf(uuid(id));
    if (!a) throw new NotFoundException();
    await query("DELETE FROM recovery_agents WHERE server_id = $1", [a.serverId]);
    await audit(req.auth.user, "recovery.agent.removed", { type: "server", id: a.serverId }, { server: a.serverName }, clientIp(req));
    return { removed: true };
  }

  /** Asks the agent what it is (version, root, OS, scope). Proves the channel works. */
  @Post("servers/:id/check")
  @Roles("engineer", "soc_lead", "admin")
  async check(@Param("id") id: string, @Req() req: AuthedRequest) {
    const a = await agentOf(uuid(id));
    if (!a) throw new NotFoundException("The recovery agent isn't set up for this server.");
    if (req.auth.user.role !== "admin" && !canView(req.auth.user.role, a)) throw new ForbiddenException();
    let info: Record<string, unknown>;
    try {
      info = await runAgent(a, "info");
    } catch (e) {
      await audit(req.auth.user, "recovery.agent.check", { type: "server", id: a.serverId }, { server: a.serverName, ok: false, error: (e as Error).message.slice(0, 300) }, clientIp(req));
      fail(e);
    }
    if (info.opsx_recover !== 1) throw new BadGatewayException("The channel answered, but not as the OpsX recovery agent.");
    if (info.root !== true) throw new BadGatewayException("The agent isn't running as root, so it would miss data. Reinstall it, or check the SSH route's sudo rule.");
    await query("UPDATE recovery_agents SET agent_info = $2, agent_info_at = NOW() WHERE server_id = $1", [a.serverId, JSON.stringify(info)]);
    await audit(req.auth.user, "recovery.agent.check", { type: "server", id: a.serverId }, { server: a.serverName, ok: true, version: info.version, roots: info.roots }, clientIp(req));
    return { info, infoAt: new Date().toISOString() };
  }

  /**
   * Starts a discovery and returns at once; the page polls GET servers/:id. The agent lists and measures (up to about
   * four minutes on a large server), then OpsX fetches the full inventory in pages and checks its SHA-256.
   */
  @Post("servers/:id/discover")
  @Roles("engineer", "soc_lead", "admin")
  async discover(@Param("id") id: string, @Req() req: AuthedRequest) {
    const a = await this.mustView(req, id);
    const claimed = await one<{ server_id: string }>(
      `UPDATE recovery_agents SET discovery_state = 'running', discovery_started_at = NOW(), discovery_started_by = $2, discovery_error = NULL
       WHERE server_id = $1 AND (discovery_state <> 'running' OR discovery_started_at < NOW() - INTERVAL '10 minutes') RETURNING server_id`,
      [a.serverId, req.auth.user.id],
    );
    if (!claimed) throw new ConflictException("A discovery is already running on this server.");
    const user = req.auth.user;
    const ip = clientIp(req);
    await audit(user, "recovery.discovery.start", { type: "server", id: a.serverId }, { server: a.serverName }, ip);
    void this.runDiscovery(a, user, ip);
    return { started: true };
  }

  private async runDiscovery(a: RecoveryAgent, user: AuthedRequest["auth"]["user"], ip: string) {
    const t0 = Date.now();
    try {
      const s = await runAgent(a, "discover", {}, 295_000);
      if (s.opsx_recover !== 1) throw new RecoveryError("bad_answer", "The channel answered, but not as the OpsX recovery agent.");
      const ref = s.inventory as { sha256?: string; pages?: number } | undefined;
      const n = Number(ref?.pages ?? 0);
      if (!ref?.sha256 || !Number.isInteger(n) || n < 1 || n > MAX_INVENTORY_PAGES) throw new RecoveryError("bad_answer", "The discovery reported no usable inventory.");
      const pages: InventoryPage[] = [];
      for (let i = 0; i < n; i++) pages.push((await runAgent(a, "inventory", { page: i, sha256: ref.sha256 }, 60_000)) as unknown as InventoryPage);
      const inv = assembleInventory(pages, ref.sha256);
      await query(
        `UPDATE recovery_agents SET discovery_state = 'done', discovered_at = NOW(), discovery_error = NULL, summary = $2, inventory = $3, inventory_sha256 = $4
         WHERE server_id = $1`,
        [a.serverId, JSON.stringify(s), JSON.stringify(inv), ref.sha256],
      );
      const b = briefOf(s);
      await audit(user, "recovery.discovery.done", { type: "server", id: a.serverId },
        { server: a.serverName, seconds: Math.round((Date.now() - t0) / 1000), apps: b?.apps.map((x) => x.name), unreadable: b?.unreadable, pages: n }, ip);
    } catch (e) {
      const msg = (e as Error).message.slice(0, 500);
      await query("UPDATE recovery_agents SET discovery_state = 'failed', discovery_error = $2 WHERE server_id = $1", [a.serverId, msg]).catch(() => undefined);
      await audit(user, "recovery.discovery.failed", { type: "server", id: a.serverId }, { server: a.serverName, error: msg }, ip).catch(() => undefined);
    }
  }

  private async mustView(req: AuthedRequest, id: string): Promise<RecoveryAgent> {
    const a = await agentOf(uuid(id));
    if (!a) throw new NotFoundException("The recovery agent isn't set up for this server.");
    if (!canView(req.auth.user.role, a)) throw new ForbiddenException(`Your role can't see recovery details of ${a.serverName}. An admin allows roles in the server's Set-up.`);
    if (!a.enabled) throw new ConflictException("The recovery agent on this server is switched off by an admin.");
    return a;
  }
}
