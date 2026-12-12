import { BadRequestException, Body, ConflictException, Controller, Delete, Get, NotFoundException, Param, Post, Req } from "@nestjs/common";
import { audit, clientIp } from "../audit";
import { Roles, type AuthedRequest } from "../auth/guard";
import { one } from "../db";
import { uuid } from "../validate";
import { agentOf } from "./channel";
import { claimDiscovery, runDiscovery } from "./discovery";
import { backupStorage, installationId } from "./backup";
import { scopeServers } from "./policy-run";
import { runSelfBackup } from "./self";
import { validRegex } from "./signatures";
import { signatures } from "./status";

// Recovery support routes (ADR-0026): discover everything now, OpsX's own backup now, and the program signatures an admin
// adds so OpsX recognises what it finds. The workspace itself is workspace.controller.ts. Every change is audited.

type B = Record<string, unknown> | undefined;
const ENGINEERS = ["engineer", "soc_lead", "admin"] as const;

@Controller("recovery")
export class RecoveryEnvironmentController {
  /** Discover every server again now (each one in turn). */
  @Post("environment/discover")
  @Roles(...ENGINEERS)
  async discoverAll(@Req() req: AuthedRequest) {
    const servers = await scopeServers(req.auth.customers);
    const user = req.auth.user;
    const ip = clientIp(req);
    const agents = [];
    for (const s of servers) {
      const a = await agentOf(s.id);
      if (!a || !a.enabled || !a.viewRoles.includes(user.role)) continue;
      if (await claimDiscovery(a.serverId, user.id)) agents.push(a);
    }
    void (async () => { for (const a of agents) await runDiscovery(a, user, ip); })();
    await audit(user, "recovery.discovery.all", { type: "environment", id: "environment" }, { servers: agents.length }, ip);
    return { started: agents.length };
  }

  /** OpsX's own backup now (database, settings, history, schedules; the master key escrowed for the recovery keys). */
  @Post("opsx/backup")
  @Roles(...ENGINEERS)
  async selfBackup(@Req() req: AuthedRequest) {
    if (req.auth.customers) throw new BadRequestException("OpsX's own backup isn't available to accounts limited to some customers.");
    if (!(await backupStorage())) throw new ConflictException("The backup storage isn't tested yet.");
    const done = runSelfBackup(null, req.auth.user.username);
    await audit(req.auth.user, "backup.opsx.requested", { type: "environment", id: await installationId() }, {}, clientIp(req));
    const id = await Promise.race([done, new Promise<null>((ok) => setTimeout(() => ok(null), 1500))]).catch((e: unknown) => { throw new ConflictException((e as Error).message); });
    done.catch(() => undefined);
    return { started: true, id };
  }

  // ---- Signatures (how OpsX recognises programs) ---------------------------------------------------------------------

  // How OpsX recognises applications: built-in and added rules.
  @Get("signatures")
  @Roles(...ENGINEERS)
  async listSignatures() {
    return signatures();
  }

  // Teach OpsX an application: how to recognise it, and its data and configuration paths.
  @Post("signatures")
  @Roles("admin")
  async addSignature(@Body() b: B, @Req() req: AuthedRequest) {
    const name = String(b?.name ?? "").trim();
    const m = (b?.match ?? {}) as Record<string, unknown>;
    const match = Object.fromEntries((["exe", "image", "unit"] as const).filter((k) => typeof m[k] === "string" && (m[k] as string).trim()).map((k) => [k, (m[k] as string).trim()]));
    if (name.length < 2 || name.length > 80) throw new BadRequestException("Name it (2 to 80 characters).");
    if (!Object.keys(match).length || !Object.values(match).every(validRegex)) throw new BadRequestException("Give at least one valid pattern: program path, container image or systemd unit (up to 200 characters).");
    const category = ["database", "application", "web", "queue", "search", "cache", "monitoring", "security", "other"].includes(String(b?.category)) ? String(b!.category) : "other";
    const method = ["files", "maintenance", "none"].includes(String(b?.method)) ? String(b!.method) : null;
    if (!method) throw new BadRequestException("Method: files (a live copy is safe), maintenance (only stopped) or none (keeps nothing).");
    const paths = (v: unknown) => (Array.isArray(v) ? v.map(String).filter((p) => /^\/[^\0]*$/.test(p) && !p.split("/").includes("..")).slice(0, 20) : []);
    const r = await one<{ id: string }>(
      "INSERT INTO recovery_signatures (name, match, category, method, data_paths, config_paths, notes, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id",
      [name, JSON.stringify(match), category, method, paths(b?.dataPaths), paths(b?.configPaths), typeof b?.notes === "string" ? b.notes.slice(0, 1000) : null, req.auth.user.id]);
    await audit(req.auth.user, "recovery.signature.added", { type: "recovery_signature", id: r!.id }, { name, match, category, method }, clientIp(req));
    return { id: r!.id };
  }

  // Remove an added recognition rule.
  @Delete("signatures/:id")
  @Roles("admin")
  async removeSignature(@Param("id") id: string, @Req() req: AuthedRequest) {
    const r = await one<{ name: string }>("DELETE FROM recovery_signatures WHERE id = $1 RETURNING name", [uuid(id)]);
    if (!r) throw new NotFoundException();
    await audit(req.auth.user, "recovery.signature.removed", { type: "recovery_signature", id }, { name: r.name }, clientIp(req));
    return { removed: true };
  }
}
