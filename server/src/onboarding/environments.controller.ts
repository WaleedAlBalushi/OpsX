import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, NotFoundException, Param, Post, Req } from "@nestjs/common";
import { audit, clientIp } from "../audit";
import { allowedCustomers, CustomerScope } from "../auth/customer-scope";
import { Roles, type AuthedRequest } from "../auth/guard";
import { one, query, tx } from "../db";
import { serversWithAccess } from "../execution/inventory";
import { checkAccess } from "../execution/run";
import { controlOf, readLive } from "../operations/splunk-control";
import { agentOf, runAgent } from "../recovery/channel";
import { fileAccessOf, runFs } from "../server-files/channel";
import { configAccessOf, runReader } from "../splunk-config/channel";
import { uuid } from "../validate";
import { disconnectNow, planHash, planOf, type Start } from "./disconnect";
import { CAP_LABEL, group, loadRows } from "./environments";
import { resolveOwner, setOwner } from "./owner";
import { enrollmentOf } from "./runner";
import { addRequestRule } from "./servers";

// Connections › Manage (ADR-0023): environments, their capabilities and owner, and Disconnect for any registered server,
// also one set up by hand. Adding rights to change Splunk stays with Add connection (password, second person in production).

type B = Record<string, unknown> | undefined;
const OPEN = ["pending_approval", "queued", "prechecking", "executing", "verifying"];

@Controller("environments")
export class EnvironmentsController {
  // What is connected: one entry per server or AWS account with its capabilities.
  @Get()
  @Roles("viewer", "engineer", "soc_lead", "admin")
  @CustomerScope("filtered")
  async list(@Req() req: AuthedRequest) {
    return group(await loadRows(allowedCustomers(req.auth)));
  }

  /** check: asks the agent now (engineers). on / off: whether OpsX may use it at all (admins). Nothing is uninstalled. */
  @Post("servers/:id/capabilities/:cap")
  @Roles("engineer", "soc_lead", "admin")
  async capability(@Param("id") id: string, @Param("cap") cap: string, @Body() b: B, @Req() req: AuthedRequest) {
    const server = await this.server(id);
    const row = await one<{ splunk_connection_id: string | null }>("SELECT splunk_connection_id FROM server_capabilities WHERE server_id = $1 AND capability = $2 LIMIT 1", [server.id, cap]);
    if (!row || !CAP_LABEL[cap]) throw new NotFoundException("This capability isn't set up on that server.");
    const action = String(b?.action ?? "");
    if (action === "check") return this.check(server.id, cap, row.splunk_connection_id, req);
    if (!["on", "off", "allow-requests"].includes(action)) throw new BadRequestException("action is check, on, off or allow-requests.");
    if (req.auth.user.role !== "admin") throw new ForbiddenException("An admin switches capabilities on or off.");
    if (action === "allow-requests") {
      if (cap !== "splunk_control") throw new BadRequestException("Only service control has requests.");
      const k = await one<{ name: string }>("SELECT name FROM connections WHERE id = $1", [row.splunk_connection_id]);
      await addRequestRule(row.splunk_connection_id!, k!.name, req.auth.user.id);
      return { ok: true, detail: "Start, stop and restart can be requested now. Another person approves each one." };
    }
    const on = action === "on";
    const splunk = row.splunk_connection_id;
    if (!on && splunk && (await one("SELECT 1 FROM operations WHERE resource_id = $1 AND status = ANY($2) LIMIT 1", [splunk, OPEN]))) throw new ConflictException("An operation on this Splunk is still open. Finish or cancel it first.");
    if (cap === "splunk_config_apply") {
      if (on) throw new BadRequestException("Configuration changes are switched on from Add connection: your password, and a second person in production.");
      await tx(async (c) => {
        await c.query("UPDATE splunk_config_access SET applier_connection_id = NULL, updated_by = $2, updated_at = NOW() WHERE splunk_connection_id = $1", [splunk, req.auth.user.id]);
        await c.query("UPDATE enrollments SET capabilities = array_remove(capabilities, 'splunk_config_apply') WHERE server_id = $1 AND state <> 'cancelled' AND cardinality(capabilities) > 1", [server.id]);
        await c.query("DELETE FROM enrollment_steps WHERE key IN ('verify:splunk_config_apply', 'install:splunk_change') AND enrollment_id IN (SELECT id FROM enrollments WHERE server_id = $1 AND state <> 'cancelled')", [server.id]);
      });
    } else if (cap === "commands") {
      await query("UPDATE execution_bindings b SET enabled = $2 FROM server_capabilities c WHERE c.server_id = $1 AND c.capability = 'commands' AND b.server_id = c.server_id AND b.connection_id = c.connection_id", [server.id, on]);
    } else {
      const [table, key, value] = (
        { files: ["server_file_access", "server_id", server.id], discover: ["recovery_agents", "server_id", server.id], splunk_config_read: ["splunk_config_access", "splunk_connection_id", splunk], splunk_control: ["splunk_controls", "splunk_connection_id", splunk] } as Record<string, [string, string, string | null]>
      )[cap]!;
      await query(`UPDATE ${table} SET enabled = $2, updated_at = NOW() WHERE ${key} = $1`, [value, on]);
    }
    await audit(req.auth.user, on ? "capability.switched_on" : "capability.switched_off", { type: "server", id: server.id }, { server: server.name, capability: cap }, clientIp(req));
    return { ok: true, detail: on ? "Switched on." : "Switched off. OpsX doesn't use it until an admin switches it on." };
  }

  private async check(serverId: string, cap: string, splunk: string | null, req: AuthedRequest) {
    let detail = "";
    let ok = true;
    try {
      if (cap === "files") {
        const i = await runFs((await fileAccessOf(serverId))!, "info");
        await query("UPDATE server_file_access SET last_info = $2, last_info_at = NOW() WHERE server_id = $1", [serverId, JSON.stringify(i)]);
        detail = `The file reader answered as ${String(i.user)}.`;
      } else if (cap === "discover") {
        const i = await runAgent((await agentOf(serverId))!, "info");
        await query("UPDATE recovery_agents SET agent_info = $2, agent_info_at = NOW() WHERE server_id = $1", [serverId, JSON.stringify(i)]);
        detail = `The discovery agent ${String(i.version)} answered.`;
      } else if (cap === "commands") {
        const [v] = await serversWithAccess(serverId);
        const route = v?.routes.find((r) => r.checkable);
        const r = route ? await checkAccess(v!, route) : { status: "failed", detail: v?.capability.why ?? "No command route." };
        ok = r.status === "ok";
        detail = r.detail;
      } else if (cap === "splunk_control") {
        const live = await readLive((await controlOf(splunk!))!);
        ok = !!live.service;
        detail = live.service ? `The Splunk service is ${live.service.state}.` : (live.serviceError ?? "No answer.");
      } else {
        const i = await runReader((await configAccessOf(splunk!))!, "info");
        await query("UPDATE splunk_config_access SET last_info = $2, last_info_at = NOW() WHERE splunk_connection_id = $1", [splunk, JSON.stringify(i)]);
        detail = "The configuration reader answered.";
      }
    } catch (x) {
      ok = false;
      detail = (x as Error).message.slice(0, 300);
    }
    await audit(req.auth.user, "capability.checked", { type: "server", id: serverId }, { capability: cap, ok }, clientIp(req));
    return { ok, detail };
  }

  /** Moves a server, with its SIEM connections, to a customer, a new customer, or shared. */
  @Post("servers/:id/owner")
  @Roles("admin")
  async owner(@Param("id") id: string, @Body() b: B, @Req() req: AuthedRequest) {
    const server = await this.server(id);
    const r = await tx(async (c) => {
      const o = await resolveOwner(c, b);
      return { ...o, ...(await setOwner(c, server.id, o.id)) };
    });
    if (r.created) await audit(req.auth.user, "customer.created", { type: "customer", id: r.id! }, { name: r.name, from: "connections" }, clientIp(req));
    await audit(req.auth.user, "environment.owner_changed", { type: "server", id: server.id }, { server: server.name, from: r.from, to: r.id, customer: r.name, siem: r.siem }, clientIp(req));
    return { ok: true, customer: r.name };
  }

  // What disconnecting this server would remove from OpsX, what stays, and what must be settled first.
  @Get("servers/:id/disconnect")
  @Roles("admin")
  async plan(@Param("id") id: string) {
    const server = await this.server(id);
    const start = await this.start(server.id);
    const { all: _all, ...plan } = await tx((c) => planOf(c, start));
    return { ...plan, seen: planHash(plan), name: server.name };
  }

  // Disconnect a server from OpsX after the admin's password, if nothing changed since the plan. Nothing changes on
  // the server.
  @Post("servers/:id/disconnect")
  @Roles("admin")
  async disconnect(@Param("id") id: string, @Body() b: B, @Req() req: AuthedRequest) {
    const server = await this.server(id);
    return disconnectNow(req, b, await this.start(server.id), { type: "server", id: server.id, name: server.name });
  }

  /** Through its enrollment when it has one, so the account and session around it are treated right. */
  private async start(serverId: string): Promise<Start> {
    const e = await one<{ id: string }>("SELECT id FROM enrollments WHERE server_id = $1 ORDER BY state = 'cancelled', created_at DESC LIMIT 1", [serverId]);
    return e ? { e: (await enrollmentOf(e.id))!, serverId } : { serverId };
  }

  private async server(id: string) {
    const s = await one<{ id: string; name: string }>("SELECT id, name FROM servers WHERE id = $1 AND deleted_at IS NULL", [uuid(id)]);
    if (!s) throw new NotFoundException("That server isn't registered any more.");
    return s;
  }
}
