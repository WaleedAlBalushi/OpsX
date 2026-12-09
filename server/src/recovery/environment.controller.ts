import { BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, NotFoundException, Param, Post, Put, Query, Req, Res } from "@nestjs/common";
import type { Response } from "express";
import { createHash } from "node:crypto";
import { audit, clientIp } from "../audit";
import { Roles, type AuthedRequest } from "../auth/guard";
import { one, query } from "../db";
import { uuid } from "../validate";
import { agentOf } from "./channel";
import { claimDiscovery, runDiscovery } from "./discovery";
import { backupStorage, installationId, scopeOf, usage, type RepoRow } from "./backup";
import { repoPrefix } from "./s3";
import { partsThatCount } from "./exports.controller";
import { buildManifest } from "./manifest";
import { BACKUP_TYPES } from "./planner";
import { everyHoursOf, expandScope, nextRun, parseSchedule, type PolicyScope, type Schedule } from "./policies";
import { runPolicy, scopeServers, type PolicyRow } from "./policy-run";
import { protectionOf, resourcesOf, summarise, type Resource, type TargetStatus } from "./resources";
import { runSelfBackup, storeManifest } from "./self";
import { BUILTIN_SIGNATURES, customSignature, validRegex, type Signature } from "./signatures";

// Environment-wide recovery (ADR-0026). Home: Infrastructure › Recovery. One answer for the whole connected environment:
// what exists (every discovered resource, recognised or not), what is protected (from real backups only), what isn't and
// why, what needs attention, storage, policies with a scope, signatures, OpsX itself and migration manifests. A user
// limited to some customers sees only their servers. Every change is audited.

type B = Record<string, unknown> | undefined;
type Obj = Record<string, unknown>;
const ENGINEERS = ["engineer", "soc_lead", "admin"] as const;
const DECIDERS = ["soc_lead", "admin"] as const;
const LEVELS = ["target", "server", "servers", "customer", "unassigned", "environment", "opsx"] as const;

/** Built-in plus admin-added signatures (bad ones are skipped, never fatal). */
export async function signatures(): Promise<Signature[]> {
  const rows = await query<{ id: string; name: string; match: Signature["match"]; category: Signature["category"]; method: Signature["method"]; data_paths: string[]; config_paths: string[]; notes: string | null }>(
    "SELECT id, name, match, category, method, data_paths, config_paths, notes FROM recovery_signatures WHERE enabled ORDER BY created_at");
  return [...rows.map(customSignature).filter((s): s is Signature => !!s), ...BUILTIN_SIGNATURES];
}

/** Each target's backup record, from the database (newest backup, newest usable one, newest failure, policies). */
async function targetStatuses(policies: PolicyRow[], servers: Awaited<ReturnType<typeof scopeServers>>): Promise<Map<string, TargetStatus>> {
  const map = new Map<string, TargetStatus>();
  const get = (sid: string | null, key: string) => {
    const k = `${sid ?? "opsx"}|${key}`;
    if (!map.has(k)) map.set(k, { policies: [], last: null, lastGood: null, lastFailure: null, running: false });
    return map.get(k)!;
  };
  const pkgs = await query<{ id: string; server_id: string | null; target_key: string; created_at: string; state: string; integrity_ok: boolean | null; components: Obj[] }>(
    `SELECT p.id, p.server_id, COALESCE(p.target_key, CASE WHEN jsonb_array_length(COALESCE(j.options->'apps', '[]')) = 1 THEN j.options->'apps'->>0 END) AS target_key,
       p.created_at, p.state, p.integrity_ok, p.components
     FROM recovery_packages p LEFT JOIN recovery_jobs j ON j.id = p.job_id WHERE p.deleted_at IS NULL ORDER BY p.created_at DESC`);
  for (const p of pkgs) {
    if (!p.target_key) continue;
    const t = get(p.server_id, p.target_key);
    const complete = p.state === "complete" && partsThatCount(p.components).every((c) => c.complete !== false);
    if (!t.last) t.last = { id: p.id, at: p.created_at, complete, verified: p.integrity_ok,
      checks: p.components.flatMap((c) => ((c.completeness as { checks?: Array<{ name: string; ok: boolean; detail: string }> } | undefined)?.checks ?? [])) };
    if (!t.lastGood && complete && p.integrity_ok === true) t.lastGood = { id: p.id, at: p.created_at };
  }
  const jobs = await query<{ server_id: string | null; target_key: string; state: string; at: string; error: string | null }>(
    `SELECT DISTINCT ON (server_id, target_key) server_id, target_key, state, COALESCE(finished_at, polled_at, requested_at) AS at, error FROM recovery_jobs
     WHERE target_key IS NOT NULL AND kind IN ('export', 'self') AND state IN ('failed', 'interrupted', 'preparing', 'running', 'waiting', 'approved')
     ORDER BY server_id, target_key, requested_at DESC`);
  for (const j of jobs) {
    const t = get(j.server_id, j.target_key);
    if (["failed", "interrupted"].includes(j.state)) t.lastFailure = { at: j.at, error: j.state === "interrupted" ? `interrupted: ${j.error ?? ""}` : j.error };
    else t.running = true;
  }
  for (const p of policies) {
    const every = typeof parseSchedule(p.schedule) === "string" ? 24 : everyHoursOf(p.schedule);
    const entry = { id: p.id, name: p.name, everyHours: every, active: p.state === "active" && !!p.approved_by };
    if (p.scope.level === "opsx") { get(null, "opsx:self").policies.push(entry); continue; }
    for (const t of expandScope(p.scope, servers).targets) get(t.serverId, t.key).policies.push(entry);
  }
  return map;
}

/** What to do about a resource that needs attention (plain action, ADR-0026 §7). */
function actionFor(r: Resource): string {
  switch (r.protection.state) {
    case "failed": return "Open the last run in History for the error; the policy retries automatically, or back it up now.";
    case "partial": return "Fix the missing part named here (or choose a maintenance backup), then back it up again.";
    case "unprotected": return r.target ? "Back it up now, or add it to a policy (a policy on its server, customer or the environment covers it automatically)." : "Add a signature or choose its folders as a folder backup.";
    case "not_backupable": return "A live copy isn't consistent: use the application's own tool, or a maintenance backup approved separately.";
    case "at_risk": return r.protection.policies.length ? "The newest usable backup is too old: run the policy now and check why runs fail." : "Add it to a policy so it stays current.";
    default: return "";
  }
}
const SEVERITY: Record<string, number> = { failed: 0, partial: 1, not_backupable: 2, unprotected: 3, at_risk: 4 };

function validScope(v: unknown, customers: ReadonlySet<string> | null): PolicyScope {
  const s = (v ?? {}) as Obj;
  const level = String(s.level ?? "") as PolicyScope["level"];
  if (!LEVELS.includes(level)) throw new BadRequestException(`Scope level is one of: ${LEVELS.join(", ")}.`);
  const ids = (x: unknown) => (Array.isArray(x) ? x.map((i) => uuid(String(i))).slice(0, 1000) : []);
  const out: PolicyScope = { level };
  if (level === "target") {
    out.targets = (Array.isArray(s.targets) ? s.targets : []).slice(0, 500).map((t: Obj) => ({ serverId: uuid(String(t.serverId)), key: String(t.key ?? "").slice(0, 600) })).filter((t) => t.key);
    if (!out.targets.length) throw new BadRequestException("Choose at least one target.");
  }
  if (level === "server" || level === "servers") {
    out.serverIds = ids(s.serverIds);
    if (!out.serverIds.length || (level === "server" && out.serverIds.length !== 1)) throw new BadRequestException(level === "server" ? "Choose one server." : "Choose the servers.");
  }
  if (level === "customer") out.customerId = uuid(String(s.customerId ?? ""));
  if (customers && !(level === "customer" && customers.has(out.customerId!))) throw new ForbiddenException("Users limited to some customers may only make policies for one of their customers.");
  out.includeFolders = s.includeFolders === true;
  out.exclude = Array.isArray(s.exclude) ? s.exclude.map(String).slice(0, 500) : [];
  return out;
}

const scheduleOf = (v: unknown): Schedule => {
  const s = parseSchedule(v);
  if (typeof s === "string") throw new BadRequestException(s);
  return s;
};

/** A user limited to some customers manages only policies scoped to one of their customers. */
function mayManage(req: AuthedRequest, scope: PolicyScope): void {
  if (req.auth.customers && !(scope.level === "customer" && req.auth.customers.has(scope.customerId!)))
    throw new ForbiddenException("This policy covers more than your customers.");
}

@Controller("recovery")
export class RecoveryEnvironmentController {
  /** The whole environment: servers, every resource with its protection, what needs attention, storage, OpsX itself. */
  @Get("environment")
  @Roles(...ENGINEERS)
  async environment(@Req() req: AuthedRequest, @Query("serverId") serverId?: string) {
    const servers = await scopeServers(req.auth.customers);
    const meta = await query<{ id: string; customer: string | null; discovered_at: string | null; version: string | null; discovery_state: string | null; discovery_error: string | null;
      changes: Obj | null; view_roles: string[]; environment: string | null }>(
      `SELECT s.id, c.name AS customer, a.discovered_at, a.agent_info->>'version' AS version, a.discovery_state, a.discovery_error, a.changes, a.view_roles, s.environment
       FROM recovery_agents a JOIN servers s ON s.id = a.server_id LEFT JOIN customers c ON c.id = s.customer_id`);
    const unconnected = await query<{ id: string; name: string; customer: string | null }>(
      `SELECT s.id, s.name, c.name AS customer FROM servers s LEFT JOIN customers c ON c.id = s.customer_id LEFT JOIN recovery_agents a ON a.server_id = s.id
       WHERE s.deleted_at IS NULL AND a.server_id IS NULL AND ($1::uuid[] IS NULL OR s.customer_id = ANY($1::uuid[])) ORDER BY s.name`,
      [req.auth.customers ? [...req.auth.customers] : null]);
    const policies = await query<PolicyRow>("SELECT * FROM backup_policies ORDER BY created_at");
    const sigs = await signatures();
    const status = await targetStatuses(policies, servers);
    const role = req.auth.user.role;
    const visible = servers.filter((s) => (!serverId || s.id === serverId) && (meta.find((m) => m.id === s.id)?.view_roles ?? []).includes(role));
    const resources: Resource[] = [];
    for (const s of visible) {
      const m = meta.find((x) => x.id === s.id);
      if (!s.inventory) continue;
      resources.push(...resourcesOf({ id: s.id, name: s.name, customer: m?.customer ?? null, discoveredAt: m?.discovered_at ?? null, agentVersion: m?.version ?? null },
        s.inventory, sigs, (key) => status.get(`${s.id}|${key}`)));
    }
    // OpsX itself (not a server row): protected by its own backups.
    if (!req.auth.customers && !serverId) {
      const st = status.get("opsx|opsx:self");
      resources.push({
        id: "opsx|self", kind: "opsx", name: "OpsX itself (database, settings, history, policies, recovery metadata)", serverId: null, serverName: "OpsX", customer: null, parent: null,
        dependsOn: [], recognized: true, recognizedBy: "opsx", category: "application", version: process.env.OPSX_VERSION ?? null,
        paths: { config: ["deploy/.env (master key escrowed for the recovery keys)"], data: ["OpsX's PostgreSQL database"] }, bytes: null, target: "opsx:self",
        method: { kind: "dump", consistency: "application-consistent (pg_dump)", safe: true }, protection: protectionOf(st, Date.now()),
        migration: { portable: true, needs: ["Docker and Compose", "the same OpsX version", "a recovery key to open the escrowed master key"] }, limitations: [],
      });
    }
    const attention = resources.filter((r) => r.protection.state in SEVERITY && !r.parent?.includes("|application|") && !r.parent?.includes("|database|"))
      .sort((a, b) => SEVERITY[a.protection.state]! - SEVERITY[b.protection.state]! || a.serverName.localeCompare(b.serverName))
      .slice(0, 300).map((r) => ({ id: r.id, server: r.serverName, serverId: r.serverId, name: r.name, kind: r.kind, state: r.protection.state, why: r.protection.why, action: actionFor(r), target: r.target }));
    const repos = await query<RepoRow & { server_name: string | null }>(
      "SELECT r.*, s.name AS server_name FROM backup_repos r LEFT JOIN servers s ON s.id = r.server_id WHERE r.check_ok = false OR r.measure_error IS NOT NULL");
    const storage = await usage();
    return {
      at: new Date().toISOString(),
      servers: visible.map((s) => {
        const m = meta.find((x) => x.id === s.id);
        const old = !m?.version || m.version.localeCompare("0.5.0", undefined, { numeric: true }) < 0;
        return { id: s.id, name: s.name, customer: m?.customer ?? null, environment: m?.environment ?? null, ready: s.ready, agentVersion: m?.version ?? null,
          discoveredAt: m?.discovered_at ?? null, discovery: m?.discovery_state ?? "none", discoveryError: m?.discovery_error ?? null, changes: m?.changes ?? null,
          problems: [...(!s.inventory ? ["Not discovered yet."] : []), ...(old ? [`Agent ${m?.version ?? "?"}: version 0.5.0 discovers programs, services and databases more fully — run the connection command once.`] : []),
            ...(!s.ready ? ["Backups aren't enabled on this server yet: run the connection command once."] : [])],
          summary: summarise(resources.filter((r) => r.serverId === s.id)) };
      }),
      notConnected: unconnected,
      resources, attention, summary: summarise(resources),
      storage: { ...storage, problems: repos.map((r) => ({ repository: repoPrefix(scopeOf(r)), server: r.server_name ?? "OpsX", check: r.check_ok === false ? r.check_detail : null, measure: r.measure_error })) },
      policies: policies.map((p) => ({ id: p.id, name: p.name, level: p.scope.level, state: p.state, approved: !!p.approved_by, nextRunAt: p.next_run_at })),
    };
  }

  /** Discover every server again now (each one in turn; the page shows progress per server). */
  @Post("environment/discover")
  @Roles(...ENGINEERS)
  async discoverAll(@Req() req: AuthedRequest) {
    const servers = await scopeServers(req.auth.customers);
    let started = 0;
    const user = req.auth.user;
    const ip = clientIp(req);
    const agents = [];
    for (const s of servers) {
      const a = await agentOf(s.id);
      if (!a || !a.enabled || !a.viewRoles.includes(user.role)) continue;
      if (await claimDiscovery(a.serverId, user.id)) { agents.push(a); started++; }
    }
    void (async () => { for (const a of agents) await runDiscovery(a, user, ip); })();
    await audit(user, "recovery.discovery.all", { type: "environment", id: "environment" }, { servers: started }, ip);
    return { started };
  }

  // ---- Policies ----------------------------------------------------------------------------------------------------

  @Get("policies")
  @Roles(...ENGINEERS)
  async policies(@Req() req: AuthedRequest) {
    const rows = await query<PolicyRow & { approved_name: string | null; created_name: string | null; created_at: string; last_state: string | null; last_at: string | null }>(
      `SELECT p.*, au.name AS approved_name, cu.name AS created_name,
         (SELECT j.state FROM recovery_jobs j WHERE j.policy_id = p.id ORDER BY j.requested_at DESC LIMIT 1) AS last_state,
         (SELECT j.requested_at FROM recovery_jobs j WHERE j.policy_id = p.id ORDER BY j.requested_at DESC LIMIT 1) AS last_at
       FROM backup_policies p LEFT JOIN users au ON au.id = p.approved_by LEFT JOIN users cu ON cu.id = p.created_by ORDER BY p.created_at`);
    const servers = await scopeServers(req.auth.customers);
    return rows.filter((p) => !req.auth.customers || (p.scope.level === "customer" && req.auth.customers.has(p.scope.customerId!))).map((p) => {
      const x = expandScope(p.scope, servers);
      return { id: p.id, name: p.name, scope: p.scope, backupType: p.backup_type, schedule: p.schedule, keepLast: p.keep_last, retries: p.retries, rateMiB: p.rate_mib,
        state: p.state, approvedBy: p.approved_name, approvedAt: p.approved_at, createdBy: p.created_name, createdAt: p.created_at, nextRunAt: p.next_run_at, lastRunAt: p.last_run_at,
        lastState: p.last_state, lastAt: p.last_at, everyHours: everyHoursOf(p.schedule),
        covers: x.targets.map((t) => ({ serverId: t.serverId, server: t.serverName, key: t.key, name: t.name })), skipped: x.skipped };
    });
  }

  @Post("policies")
  @Roles("admin", "soc_lead")
  async addPolicy(@Body() b: B, @Req() req: AuthedRequest) {
    const p = this.policyBody(b, req);
    const r = await one<{ id: string }>(
      `INSERT INTO backup_policies (name, scope, backup_type, schedule, keep_last, retries, rate_mib, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
      [p.name, JSON.stringify(p.scope), p.backupType, JSON.stringify(p.schedule), p.keepLast, p.retries, p.rateMiB, req.auth.user.id]);
    await audit(req.auth.user, "backup.policy.created", { type: "backup_policy", id: r!.id }, { ...p }, clientIp(req));
    return { id: r!.id, note: "It runs once another SOC lead or admin approves it; that approval stands for every routine run of everything in its scope, also what appears later." };
  }

  /** A change to what or how a policy backs up needs a new approval; name, keep count, retries and rate don't. */
  @Put("policies/:id")
  @Roles("admin", "soc_lead")
  async editPolicy(@Param("id") id: string, @Body() b: B, @Req() req: AuthedRequest) {
    const old = await one<PolicyRow>("SELECT * FROM backup_policies WHERE id = $1", [uuid(id)]);
    if (!old) throw new NotFoundException();
    mayManage(req, old.scope);
    const p = this.policyBody(b, req);
    const reapprove = JSON.stringify(old.scope) !== JSON.stringify(p.scope) || old.backup_type !== p.backupType;
    const next = old.approved_by && !reapprove && old.state === "active" ? nextRun(p.schedule, new Date(), old.last_run_at) : null;
    await query(
      `UPDATE backup_policies SET name = $2, scope = $3, backup_type = $4, schedule = $5, keep_last = $6, retries = $7, rate_mib = $8, updated_at = NOW(),
         approved_by = CASE WHEN $9 THEN NULL ELSE approved_by END, approved_at = CASE WHEN $9 THEN NULL ELSE approved_at END, next_run_at = $10 WHERE id = $1`,
      [old.id, p.name, JSON.stringify(p.scope), p.backupType, JSON.stringify(p.schedule), p.keepLast, p.retries, p.rateMiB, reapprove, next]);
    await audit(req.auth.user, "backup.policy.changed", { type: "backup_policy", id: old.id }, { ...p, needsApproval: reapprove }, clientIp(req));
    return { changed: true, needsApproval: reapprove };
  }

  @Post("policies/:id/approve")
  @Roles(...DECIDERS)
  async approvePolicy(@Param("id") id: string, @Body() b: B, @Req() req: AuthedRequest) {
    const p = await one<PolicyRow>("SELECT * FROM backup_policies WHERE id = $1", [uuid(id)]);
    if (!p) throw new NotFoundException();
    mayManage(req, p.scope);
    if (p.approved_by) throw new ConflictException("Already approved.");
    if (p.created_by === req.auth.user.id) throw new ForbiddenException("Another SOC lead or admin approves a policy: its approval stands for every run.");
    const { checkPassword } = await import("../auth/credentials");
    const u = await one<{ id: string; password_hash: string; locked_until: Date | null }>("SELECT id, password_hash, locked_until FROM users WHERE id = $1", [req.auth.user.id]);
    if (!u || typeof b?.password !== "string" || (await checkPassword(u, b.password)).result !== "ok") throw new ForbiddenException("Enter your password to approve.");
    const next = nextRun(p.schedule, new Date(), p.last_run_at);
    await query("UPDATE backup_policies SET approved_by = $2, approved_at = NOW(), next_run_at = $3, state = 'active' WHERE id = $1", [p.id, req.auth.user.id, next]);
    await audit(req.auth.user, "backup.policy.approved", { type: "backup_policy", id: p.id }, { name: p.name, scope: p.scope, nextRun: next }, clientIp(req));
    return { approved: true, nextRunAt: next };
  }

  @Post("policies/:id/state")
  @Roles("admin", "soc_lead")
  async setState(@Param("id") id: string, @Body() b: B, @Req() req: AuthedRequest) {
    const state = b?.state === "paused" ? "paused" : b?.state === "active" ? "active" : null;
    if (!state) throw new BadRequestException("state is active or paused.");
    const p = await one<PolicyRow>("SELECT * FROM backup_policies WHERE id = $1", [uuid(id)]);
    if (!p) throw new NotFoundException();
    mayManage(req, p.scope);
    const next = state === "active" && p.approved_by ? nextRun(p.schedule, new Date(), p.last_run_at) : null;
    await query("UPDATE backup_policies SET state = $2, next_run_at = $3, updated_at = NOW() WHERE id = $1", [p.id, state, next]);
    await audit(req.auth.user, state === "paused" ? "backup.policy.paused" : "backup.policy.resumed", { type: "backup_policy", id: p.id }, { name: p.name }, clientIp(req));
    return { state, nextRunAt: next };
  }

  /** Run an approved policy now (queues every target in its scope; the schedule is unchanged). */
  @Post("policies/:id/run")
  @Roles(...ENGINEERS)
  async runNow(@Param("id") id: string, @Req() req: AuthedRequest) {
    const p = await one<PolicyRow>("SELECT * FROM backup_policies WHERE id = $1", [uuid(id)]);
    if (!p) throw new NotFoundException();
    if (!p.approved_by) throw new ConflictException("Not approved yet.");
    mayManage(req, p.scope);
    const r = await runPolicy(p, { id: req.auth.user.id, label: req.auth.user.username });
    await audit(req.auth.user, "backup.policy.run_now", { type: "backup_policy", id: p.id }, { name: p.name, ...r, skipped: r.skipped.slice(0, 20) }, clientIp(req));
    return r;
  }

  @Delete("policies/:id")
  @Roles("admin")
  async removePolicy(@Param("id") id: string, @Req() req: AuthedRequest) {
    const p = await one<{ id: string; name: string }>("DELETE FROM backup_policies WHERE id = $1 RETURNING id, name", [uuid(id)]);
    if (!p) throw new NotFoundException();
    await audit(req.auth.user, "backup.policy.removed", { type: "backup_policy", id: p.id }, { name: p.name, backups: "kept (delete them one by one if needed)" }, clientIp(req));
    return { removed: true };
  }

  private policyBody(b: B, req: AuthedRequest) {
    const name = String(b?.name ?? "").trim();
    if (name.length < 2 || name.length > 120) throw new BadRequestException("Name it (2 to 120 characters).");
    const backupType = BACKUP_TYPES.includes(b?.backupType as never) ? String(b!.backupType) : "complete";
    const keepLast = Number(b?.keepLast ?? 7);
    const retries = Number(b?.retries ?? 2);
    const rateMiB = b?.rateMiB == null || b.rateMiB === "" ? null : Number(b.rateMiB);
    if (!Number.isInteger(keepLast) || keepLast < 1 || keepLast > 365) throw new BadRequestException("Keep 1 to 365 usable backups.");
    if (!Number.isInteger(retries) || retries < 0 || retries > 5) throw new BadRequestException("Retry 0 to 5 times.");
    if (rateMiB !== null && (!Number.isInteger(rateMiB) || rateMiB < 1 || rateMiB > 10000)) throw new BadRequestException("Rate limit: 1 to 10000 MiB/s, or none.");
    return { name, scope: validScope(b?.scope, req.auth.customers), backupType, schedule: scheduleOf(b?.schedule), keepLast, retries, rateMiB };
  }

  // ---- Signatures (how OpsX recognises programs) ---------------------------------------------------------------------

  @Get("signatures")
  @Roles(...ENGINEERS)
  async listSignatures() {
    return signatures();
  }

  @Post("signatures")
  @Roles("admin")
  async addSignature(@Body() b: B, @Req() req: AuthedRequest) {
    const name = String(b?.name ?? "").trim();
    const m = (b?.match ?? {}) as Obj;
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

  @Delete("signatures/:id")
  @Roles("admin")
  async removeSignature(@Param("id") id: string, @Req() req: AuthedRequest) {
    const r = await one<{ name: string }>("DELETE FROM recovery_signatures WHERE id = $1 RETURNING name", [uuid(id)]);
    if (!r) throw new NotFoundException();
    await audit(req.auth.user, "recovery.signature.removed", { type: "recovery_signature", id }, { name: r.name }, clientIp(req));
    return { removed: true };
  }

  // ---- OpsX itself -------------------------------------------------------------------------------------------------

  @Post("opsx/backup")
  @Roles("admin")
  async selfBackup(@Req() req: AuthedRequest) {
    if (!(await backupStorage())) throw new ConflictException("The backup storage isn't tested yet.");
    const done = runSelfBackup(null, req.auth.user.username);
    await audit(req.auth.user, "backup.opsx.requested", { type: "environment", id: await installationId() }, {}, clientIp(req));
    const id = await Promise.race([done, new Promise<null>((ok) => setTimeout(() => ok(null), 1500))]).catch((e: unknown) => { throw new ConflictException((e as Error).message); });
    done.catch(() => undefined);
    return { started: true, id };
  }

  // ---- Environment manifests (migration preparation) ------------------------------------------------------------------

  @Post("environment/manifest")
  @Roles(...DECIDERS)
  async makeManifest(@Body() b: B, @Req() req: AuthedRequest) {
    const scope = validScope(b?.scope ?? { level: "environment" }, req.auth.customers);
    const destination = typeof b?.destination === "string" ? b.destination.slice(0, 40) : null;
    const env = await this.environment(req);
    const servers = await scopeServers(req.auth.customers);
    const inScope = new Set(scope.level === "environment" ? servers.map((s) => s.id) : scope.level === "customer" ? servers.filter((s) => s.customerId === scope.customerId).map((s) => s.id)
      : scope.level === "unassigned" ? servers.filter((s) => !s.customerId).map((s) => s.id) : scope.level === "target" ? (scope.targets ?? []).map((t) => t.serverId) : scope.serverIds ?? []);
    const resources = env.resources.filter((r) => (r.serverId ? inScope.has(r.serverId) : scope.level === "environment"));
    const pk = await query<{ id: string; name: string; server_id: string | null; target_key: string; created_at: string; state: string; integrity_ok: boolean | null; repo_id: string | null;
      index: { files?: Array<{ name: string; snapshot?: string; bytes: number; sha256: string }> }; components: Obj[] }>(
      `SELECT DISTINCT ON (p.server_id, p.target_key) p.id, p.name, p.server_id, p.target_key, p.created_at, p.state, p.integrity_ok, p.repo_id, p.index, p.components
       FROM recovery_packages p WHERE p.deleted_at IS NULL AND p.target_key IS NOT NULL AND p.state = 'complete' AND p.integrity_ok IS NOT FALSE
       ORDER BY p.server_id, p.target_key, p.created_at DESC`);
    const repos = new Map((await query<RepoRow>("SELECT * FROM backup_repos")).map((r) => [r.id, r]));
    const backups = pk.filter((p) => !p.server_id || inScope.has(p.server_id)).map((p) => ({
      serverId: p.server_id, target: p.target_key, packageId: p.id, name: p.name, at: p.created_at, complete: true, verified: p.integrity_ok,
      repository: p.repo_id && repos.get(p.repo_id) ? repoPrefix(scopeOf(repos.get(p.repo_id)!)) : "(older package in OpsX)",
      files: (p.index.files ?? []).filter((f) => f.snapshot).map((f) => ({ name: f.name, snapshot: f.snapshot!, bytes: f.bytes, sha256: f.sha256 })), restore: p.components }));
    const cloud = await query<{ type: string; id: string; name: string | null; region: string; state: string | null; config: Obj }>(
      "SELECT type, resource_id AS id, name, region, state, config FROM aws_resources WHERE gone_at IS NULL ORDER BY type, resource_id LIMIT 2000").catch(() => []);
    const st = await backupStorage();
    const opsxRepo = [...repos.values()].find((r) => r.app_key === "opsx:self");
    const self = env.resources.find((r) => r.kind === "opsx");
    const { body, markdown } = buildManifest({
      at: new Date().toISOString(), destination, scopeLabel: scope.level === "environment" ? "whole environment" : `${scope.level} (${inScope.size} server(s))`,
      servers: servers.filter((s) => inScope.has(s.id)).map((s) => ({ id: s.id, name: s.name, customer: env.servers.find((x) => x.id === s.id)?.customer ?? null, inventory: s.inventory,
        discoveredAt: env.servers.find((x) => x.id === s.id)?.discoveredAt ?? null })),
      resources, backups, cloud: req.auth.customers ? [] : cloud,
      opsx: { installationId: await installationId(), lastBackupAt: self?.protection.lastBackupAt ?? null, repository: opsxRepo ? repoPrefix(scopeOf(opsxRepo)) : null },
      storage: st ? { bucket: st.bucket, region: st.region } : null,
    });
    const sha = createHash("sha256").update(JSON.stringify(body)).digest("hex");
    const row = await one<{ id: string }>("INSERT INTO environment_manifests (scope, summary, body, sha256, created_by) VALUES ($1, $2, $3, $4, $5) RETURNING id",
      [JSON.stringify(scope), JSON.stringify(body.totals), JSON.stringify({ ...body, markdown }), sha, req.auth.user.id]);
    const stored = req.auth.customers ? { snapshot: null, error: "kept in OpsX only (customer-limited users don't write to OpsX's own repository)" } : await storeManifest(row!.id, body, markdown);
    await query("UPDATE environment_manifests SET stored_snapshot = $2, stored_error = $3 WHERE id = $1", [row!.id, stored.snapshot, stored.error]);
    await audit(req.auth.user, "recovery.manifest.created", { type: "environment_manifest", id: row!.id }, { scope, destination, totals: body.totals, stored: stored.snapshot ?? stored.error }, clientIp(req));
    return { id: row!.id, totals: body.totals, stored };
  }

  @Get("environment/manifests")
  @Roles(...ENGINEERS)
  async manifests(@Req() req: AuthedRequest) {
    // A manifest describes everything in its scope: users limited to some customers see only the ones they made.
    return query(`SELECT m.id, m.scope, m.summary, m.sha256, m.stored_snapshot, m.stored_error, m.created_at, u.name AS created_by
      FROM environment_manifests m LEFT JOIN users u ON u.id = m.created_by WHERE ($1::uuid IS NULL OR m.created_by = $1) ORDER BY m.created_at DESC LIMIT 50`,
      [req.auth.customers ? req.auth.user.id : null]);
  }

  @Get("environment/manifests/:id/:format")
  @Roles(...DECIDERS)
  async manifestFile(@Param("id") id: string, @Param("format") format: string, @Req() req: AuthedRequest, @Res() res: Response) {
    const m = await one<{ body: Obj & { markdown?: string }; created_at: string }>(
      "SELECT body, created_at FROM environment_manifests WHERE id = $1 AND ($2::uuid IS NULL OR created_by = $2)", [uuid(id), req.auth.customers ? req.auth.user.id : null]);
    if (!m) throw new NotFoundException();
    await audit(req.auth.user, "recovery.manifest.downloaded", { type: "environment_manifest", id }, { format }, clientIp(req));
    if (format === "md") {
      res.setHeader("Content-Type", "text/markdown; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename="environment-manifest-${id.slice(0, 8)}.md"`);
      res.send(m.body.markdown ?? "");
      return;
    }
    const { markdown: _md, ...json } = m.body;
    res.setHeader("Content-Type", "application/json");
    res.setHeader("Content-Disposition", `attachment; filename="environment-manifest-${id.slice(0, 8)}.json"`);
    res.send(JSON.stringify(json, null, 2));
  }
}
