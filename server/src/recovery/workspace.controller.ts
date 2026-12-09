import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, NotFoundException, Param, Post, Put, Query, Req } from "@nestjs/common";
import { audit, clientIp } from "../audit";
import { Roles, type AuthedRequest } from "../auth/guard";
import { one, query } from "../db";
import { uuid } from "../validate";
import { agentOf } from "./channel";
import { backupStorage, readerOf, repoOf, repoPassword, scopeOf, usage } from "./backup";
import { passwordOk, planFor } from "./exports.controller";
import { outOfScope, OPSX_AGENT, BACKUP_TYPES, type BackupType } from "./planner";
import { expandSelection, nextRun, parseSchedule, type Selection } from "./policies";
import { runPolicy, scopeServers, startQueued, type PolicyRow } from "./policy-run";
import { retrievalDoc, retrievalScript, type NotSaved, type RetrievalItem } from "./retrieval";
import { repoUrl } from "./s3";
import { runSelfBackup } from "./self";
import { OPSX_SERVER, itemStatuses, signatures, tkey } from "./status";
import { ensureS3Store } from "./store";
import { buildWorkspace, CATEGORIES, groupLabel, opsxItem } from "./workspace";

// The Recovery workspace (ADR-0026 amendment 1). Home: Infrastructure › Recovery & Portability. Discover → Select → Save →
// Schedule → Monitor → Retrieve: the environment as a tree, "Back up now" and "Save schedule" on what is ticked, progress
// and status per item, and retrieval of any selection. Routine backups within an engineer's authorised scope need no
// separate approval; secrets need a SOC lead or admin once (with their password); downtime is never scheduled; retrieval
// and deletion need a SOC lead or admin and the password again. Every action is audited.

type B = Record<string, unknown> | undefined;
const ENGINEERS = ["engineer", "soc_lead", "admin"] as const;
const DECIDERS = ["soc_lead", "admin"] as const;
export const LATEST_AGENT = "0.6.0";
const isDecider = (r: AuthedRequest) => r.auth.user.role === "soc_lead" || r.auth.user.role === "admin";

/** A selection from the page, checked: ids are UUIDs, keys are short, groups are known names. */
export function parseSelection(v: unknown): Selection {
  const s = (v ?? {}) as Record<string, unknown>;
  const pair = (x: unknown) => {
    const o = (x ?? {}) as Record<string, unknown>;
    const serverId = String(o.serverId ?? "");
    const key = String(o.key ?? "");
    if (!key || key.length > 1100) throw new BadRequestException("A selected item has no key.");
    return { serverId: serverId === OPSX_SERVER ? OPSX_SERVER : uuid(serverId), key };
  };
  const list = <T>(x: unknown, f: (y: unknown) => T, max = 2000) => (Array.isArray(x) ? x.slice(0, max).map(f) : []);
  const groups = list(s.groups, (g) => {
    const t = String(g);
    if (t === "internal" || t === "shared" || t === "unassigned") return t;
    if (t.startsWith("customer:")) return `customer:${uuid(t.slice(9))}`;
    throw new BadRequestException(`Unknown group ${t.slice(0, 40)}.`);
  });
  return { all: s.all === true, groups, servers: list(s.servers, (x) => uuid(String(x))), targets: list(s.targets, pair), exclude: list(s.exclude, pair), opsx: s.opsx === true };
}
const empty = (s: Selection) => !s.all && !s.opsx && !s.groups?.length && !s.servers?.length && !s.targets?.length;

@Controller("recovery")
export class RecoveryWorkspaceController {
  /** The whole workspace: set-up state, the tree (groups, servers, items with status), schedules, storage, activity. */
  @Get("workspace")
  @Roles(...ENGINEERS)
  async workspace(@Req() req: AuthedRequest) {
    const base = await scopeServers(req.auth.customers);
    const meta = await query<{ id: string; customer: string | null; environment: string | null; version: string | null; discovered_at: string | null; discovery_state: string | null;
      discovery_error: string | null; view_roles: string[] }>(
      `SELECT s.id, c.name AS customer, s.environment, a.agent_info->>'version' AS version, a.discovered_at, a.discovery_state, a.discovery_error, a.view_roles
       FROM recovery_agents a JOIN servers s ON s.id = a.server_id LEFT JOIN customers c ON c.id = s.customer_id`);
    const role = req.auth.user.role;
    const servers = base.filter((s) => (meta.find((m) => m.id === s.id)?.view_roles ?? []).includes(role)).map((s) => {
      const m = meta.find((x) => x.id === s.id);
      return { ...s, customer: m?.customer ?? null, environment: m?.environment || null, agentVersion: m?.version ?? null, discoveredAt: m?.discovered_at ?? null,
        discovery: m?.discovery_state ?? "none", discoveryError: m?.discovery_error ?? null };
    });
    const policies = await query<PolicyRow>("SELECT * FROM backup_policies ORDER BY created_at");
    const statuses = await itemStatuses(policies, base);
    const repos = await query<{ server_id: string | null; app_key: string; s3_bytes: string | null }>("SELECT server_id, app_key, s3_bytes FROM backup_repos");
    const stored = new Map(repos.filter((r) => r.s3_bytes != null).map((r) => [tkey(r.server_id, r.app_key), Number(r.s3_bytes)]));
    const customers = new Map((await query<{ id: string; name: string }>("SELECT id, name FROM customers")).map((c) => [c.id, c.name]));
    const ws = buildWorkspace({ servers, statuses, sigs: await signatures(), stored, customers, latestAgent: LATEST_AGENT });
    if (!req.auth.customers) ws.items.unshift(opsxItem(statuses.get(tkey(null, "opsx:self")), stored.get(tkey(null, "opsx:self")) ?? null));
    const groups = [...new Set([...(req.auth.customers ? [] : ["internal"]), ...ws.servers.map((s) => s.group)])]
      .map((g) => ({ id: g, label: groupLabel(g, customers) }))
      .sort((a, b) => (a.id.startsWith("customer:") ? 0 : a.id === "internal" ? 1 : a.id === "shared" ? 2 : 3) - (b.id.startsWith("customer:") ? 0 : b.id === "internal" ? 1 : b.id === "shared" ? 2 : 3) || a.label.localeCompare(b.label));
    const st = await one<{ bucket: string; region: string; test_state: string; tested_at: string | null }>("SELECT bucket, region, test_state, tested_at FROM backup_storage");
    const keys = await query<{ role: string }>("SELECT role FROM recovery_keys WHERE retired_at IS NULL");
    const notConnected = await query<{ id: string; name: string }>(
      `SELECT s.id, s.name FROM servers s LEFT JOIN recovery_agents a ON a.server_id = s.id WHERE s.deleted_at IS NULL AND a.server_id IS NULL AND s.os = 'linux'
         AND ($1::uuid[] IS NULL OR s.customer_id = ANY($1::uuid[])) ORDER BY s.name`, [req.auth.customers ? [...req.auth.customers] : null]);
    return {
      setup: { storage: st ? { bucket: st.bucket, region: st.region, tested: st.test_state === "passed", state: st.test_state } : null,
        primaryKey: keys.some((k) => k.role === "primary"), breakGlassKey: keys.some((k) => k.role === "break_glass"),
        ready: st?.test_state === "passed" && keys.some((k) => k.role === "primary") },
      categories: CATEGORIES.map(([id, label]) => ({ id, label })),
      groups, servers: ws.servers, items: ws.items, other: ws.other, notConnected,
      schedules: await this.scheduleList(policies, base),
      storage: await usage(),
    };
  }

  // ---- Back up now ---------------------------------------------------------------------------------------------------

  /** Back up what is ticked, now. Routine items start at once (one per server at a time, a few in all); secrets only
   *  with a SOC lead or admin and their password. Items already saving aren't queued twice. */
  @Post("backup")
  @Roles(...ENGINEERS)
  async backupNow(@Body() b: B, @Req() req: AuthedRequest) {
    const sel = parseSelection(b?.selection);
    if (empty(sel)) throw new BadRequestException("Tick what to back up.");
    const type = BACKUP_TYPES.includes(b?.backupType as BackupType) ? (b!.backupType as BackupType) : "complete";
    const secretsOk = b?.includeSecrets === true;
    if (secretsOk) {
      if (!isDecider(req)) throw new ForbiddenException("Including secrets needs a SOC lead or admin.");
      await passwordOk(req, b);
    }
    const st = await backupStorage();
    if (!st) throw new BadRequestException("Connect and test the backup storage first (Settings).");
    const store = (await ensureS3Store(st.bucket))!;
    const servers = await scopeServers(req.auth.customers);
    const x = expandSelection(sel, servers);
    const out = { queued: 0, skipped: x.skipped.map((s) => ({ server: s.serverName, item: s.key, why: s.why })) as Array<{ server: string; item: string | null; why: string }> };
    for (const t of x.targets.slice(0, 500)) {
      if (await one("SELECT 1 FROM recovery_jobs WHERE server_id = $1 AND target_key = $2 AND state IN ('pending_approval','approved','preparing','running','waiting')", [t.serverId, t.key])) {
        out.skipped.push({ server: t.serverName, item: t.name, why: "already being saved" });
        continue;
      }
      try {
        const inv = (await one<{ inventory: Record<string, unknown> }>("SELECT inventory FROM recovery_agents WHERE server_id = $1", [t.serverId]))!.inventory;
        const secrets = secretsOk ? ((inv.secrets as Array<{ path: string }> | undefined) ?? []).map((s) => s.path) : [];
        const { agent, preview, blockers } = await planFor(t.serverId, { apps: [t.key], linux: false, backupType: type, secrets }, req.auth.user.role);
        if (blockers.length) { out.skipped.push({ server: t.serverName, item: t.name, why: blockers.join(" ") }); continue; }
        if (!preview.application || !preview.components.length) { out.skipped.push({ server: t.serverName, item: t.name, why: "nothing to save in the newest discovery" }); continue; }
        if (preview.downtime) { out.skipped.push({ server: t.serverName, item: t.name, why: "needs downtime" }); continue; }
        const j = await one<{ id: string }>(
          `INSERT INTO recovery_jobs (kind, server_id, server_name, store_id, options, preview, risk, reason, requested_by, state, decided_by, decided_at, decision_note, target_key)
           VALUES ('export', $1, $2, $3, $4, $5, $6, $7, $8, 'approved', $8, NOW(), $9, $10) RETURNING id`,
          [agent.serverId, agent.serverName, store.id, JSON.stringify({ apps: [t.key], linux: false, backupType: type, secrets }), JSON.stringify(preview), preview.risk,
            `Back up now: ${preview.application.name}`.slice(0, 500), req.auth.user.id,
            secrets.length ? "secrets included by a SOC lead or admin (password confirmed)" : "routine backup within the engineer's authorised scope", t.key]);
        await audit(req.auth.user, "recovery.export.requested", { type: "recovery_job", id: j!.id },
          { server: agent.serverName, target: t.key, name: preview.application.name, backupType: type, risk: preview.risk, secrets: secrets.length }, clientIp(req));
        out.queued++;
      } catch (e) {
        out.skipped.push({ server: t.serverName, item: t.name, why: (e as Error).message.slice(0, 300) });
      }
    }
    if (x.opsx && !req.auth.customers) {
      runSelfBackup(null, req.auth.user.username).catch(() => undefined);
      out.queued++;
    }
    await startQueued().catch(() => undefined);
    return out;
  }

  // ---- Schedules (stored as policies; the engineer sees a selection and a time) ----------------------------------------

  private async scheduleList(policies: PolicyRow[], servers: Awaited<ReturnType<typeof scopeServers>>) {
    const users = new Map((await query<{ id: string; name: string }>("SELECT id, name FROM users")).map((u) => [u.id, u.name]));
    const last = await query<{ policy_id: string; state: string; at: string }>(
      "SELECT DISTINCT ON (policy_id) policy_id, state, requested_at AS at FROM recovery_jobs WHERE policy_id IS NOT NULL ORDER BY policy_id, requested_at DESC");
    return policies.map((p) => {
      const sel = p.scope.level === "selection" ? p.scope.selection ?? {} : {};
      const x = expandSelection(sel, servers);
      const l = last.find((r) => r.policy_id === p.id);
      return { id: p.id, name: p.name, selection: sel, schedule: p.schedule, backupType: p.backup_type, keepLast: p.keep_last, includeSecrets: !!p.include_secrets && !!p.secrets_authorized_by,
        state: !p.approved_by ? "waiting" : p.state, approvedBy: p.approved_by ? users.get(p.approved_by) ?? null : null, nextRunAt: p.next_run_at, lastRunAt: p.last_run_at,
        lastState: l?.state ?? null, covers: x.targets.length + (x.opsx ? 1 : 0), skipped: x.skipped };
    });
  }

  @Post("schedules")
  @Roles(...ENGINEERS)
  async addSchedule(@Body() b: B, @Req() req: AuthedRequest) {
    const v = await this.scheduleBody(b, req, null);
    const next = nextRun(v.schedule, new Date(), null);
    const r = await one<{ id: string }>(
      `INSERT INTO backup_policies (name, scope, backup_type, schedule, keep_last, retries, state, approved_by, approved_at, created_by, next_run_at, include_secrets, secrets_authorized_by)
       VALUES ($1, $2, $3, $4, $5, 2, 'active', $6, NOW(), $6, $7, $8, $9) RETURNING id`,
      [v.name, JSON.stringify({ level: "selection", selection: v.selection }), v.backupType, JSON.stringify(v.schedule), v.keepLast, req.auth.user.id, next, v.includeSecrets, v.secretsBy]);
    await audit(req.auth.user, "backup.schedule.saved", { type: "backup_policy", id: r!.id }, { name: v.name, selection: v.selection, schedule: v.schedule, keepLast: v.keepLast, secrets: v.includeSecrets }, clientIp(req));
    return { id: r!.id, nextRunAt: next };
  }

  @Put("schedules/:id")
  @Roles(...ENGINEERS)
  async editSchedule(@Param("id") id: string, @Body() b: B, @Req() req: AuthedRequest) {
    const old = await one<PolicyRow>("SELECT * FROM backup_policies WHERE id = $1", [uuid(id)]);
    if (!old) throw new NotFoundException();
    const v = await this.scheduleBody(b, req, old);
    const next = old.state === "active" ? nextRun(v.schedule, new Date(), old.last_run_at) : null;
    await query(
      `UPDATE backup_policies SET name = $2, scope = $3, backup_type = $4, schedule = $5, keep_last = $6, include_secrets = $7, secrets_authorized_by = $8,
         approved_by = $9, approved_at = NOW(), next_run_at = $10, updated_at = NOW() WHERE id = $1`,
      [old.id, v.name, JSON.stringify({ level: "selection", selection: v.selection }), v.backupType, JSON.stringify(v.schedule), v.keepLast, v.includeSecrets, v.secretsBy, req.auth.user.id, next]);
    await audit(req.auth.user, "backup.schedule.changed", { type: "backup_policy", id: old.id }, { name: v.name, selection: v.selection, schedule: v.schedule, keepLast: v.keepLast, secrets: v.includeSecrets }, clientIp(req));
    return { changed: true, nextRunAt: next };
  }

  @Post("schedules/:id/state")
  @Roles(...ENGINEERS)
  async scheduleState(@Param("id") id: string, @Body() b: B, @Req() req: AuthedRequest) {
    const state = b?.state === "paused" ? "paused" : b?.state === "active" ? "active" : null;
    if (!state) throw new BadRequestException("state is active or paused.");
    const p = await one<PolicyRow>("SELECT * FROM backup_policies WHERE id = $1", [uuid(id)]);
    if (!p) throw new NotFoundException();
    const s = parseSchedule(p.schedule);
    const next = state === "active" && typeof s !== "string" ? nextRun(s, new Date(), p.last_run_at) : null;
    await query("UPDATE backup_policies SET state = $2, next_run_at = $3, approved_by = COALESCE(approved_by, $4), approved_at = COALESCE(approved_at, NOW()), updated_at = NOW() WHERE id = $1",
      [p.id, state, next, state === "active" ? req.auth.user.id : null]);
    await audit(req.auth.user, state === "paused" ? "backup.schedule.paused" : "backup.schedule.resumed", { type: "backup_policy", id: p.id }, { name: p.name }, clientIp(req));
    return { state, nextRunAt: next };
  }

  @Post("schedules/:id/run")
  @Roles(...ENGINEERS)
  async runSchedule(@Param("id") id: string, @Req() req: AuthedRequest) {
    const p = await one<PolicyRow>("SELECT * FROM backup_policies WHERE id = $1", [uuid(id)]);
    if (!p) throw new NotFoundException();
    if (req.auth.customers) throw new ForbiddenException("Schedules aren't available to accounts limited to some customers.");
    const r = await runPolicy(p, { id: req.auth.user.id, label: req.auth.user.username });
    await startQueued().catch(() => undefined);
    await audit(req.auth.user, "backup.schedule.run_now", { type: "backup_policy", id: p.id }, { name: p.name, queued: r.queued, skipped: r.skipped.slice(0, 20) }, clientIp(req));
    return r;
  }

  @Delete("schedules/:id")
  @Roles(...ENGINEERS)
  async removeSchedule(@Param("id") id: string, @Req() req: AuthedRequest) {
    const p = await one<{ id: string; name: string }>("DELETE FROM backup_policies WHERE id = $1 RETURNING id, name", [uuid(id)]);
    if (!p) throw new NotFoundException();
    await audit(req.auth.user, "backup.schedule.removed", { type: "backup_policy", id: p.id }, { name: p.name, backups: "kept" }, clientIp(req));
    return { removed: true };
  }

  private async scheduleBody(b: B, req: AuthedRequest, old: PolicyRow | null) {
    if (req.auth.customers) throw new ForbiddenException("Schedules aren't available to accounts limited to some customers.");
    const selection = parseSelection(b?.selection);
    if (empty(selection)) throw new BadRequestException("Tick what the schedule saves.");
    const schedule = parseSchedule(b?.schedule);
    if (typeof schedule === "string") throw new BadRequestException(schedule);
    const keepLast = Number(b?.keepLast ?? 7);
    if (!Number.isInteger(keepLast) || keepLast < 1 || keepLast > 365) throw new BadRequestException("Keep 1 to 365 copies.");
    const backupType = BACKUP_TYPES.includes(b?.backupType as BackupType) ? String(b!.backupType) : "complete";
    let includeSecrets = b?.includeSecrets === true;
    // A secrets authorisation covers what was selected when it was given: a wider or different selection needs a new one.
    const sameSelection = !!old && JSON.stringify(old.scope.selection ?? null) === JSON.stringify(selection);
    let secretsBy: string | null = includeSecrets && old?.include_secrets && sameSelection ? old.secrets_authorized_by ?? null : null;
    if (includeSecrets && !secretsBy) {
      if (!isDecider(req)) throw new ForbiddenException("Including secrets needs a SOC lead or admin.");
      await passwordOk(req, b);
      secretsBy = req.auth.user.id;
    }
    if (!includeSecrets) secretsBy = null;
    const name = typeof b?.name === "string" && b.name.trim().length >= 2 ? b.name.trim().slice(0, 120) : old?.name ?? `Backup ${new Date().toISOString().slice(0, 10)}`;
    return { selection, schedule, keepLast, backupType, includeSecrets, secretsBy, name };
  }

  // ---- Folders and files added by hand -------------------------------------------------------------------------------

  @Post("servers/:id/paths")
  @Roles(...ENGINEERS)
  async addPath(@Param("id") id: string, @Body() b: B, @Req() req: AuthedRequest) {
    const a = await agentOf(uuid(id));
    if (!a) throw new NotFoundException("The recovery agent isn't set up for this server.");
    if (!a.viewRoles.includes(req.auth.user.role)) throw new ForbiddenException(`Your role can't see ${a.serverName}.`);
    const path = String(b?.path ?? "").trim().replace(/\/+$/, "") || "/";
    if (!/^\/[^\0]*$/.test(path) || path.split("/").includes("..") || path.length > 1024 || path === "/") throw new BadRequestException("Give an absolute path of a folder or file, not / itself.");
    if (OPSX_AGENT.test(path) || /^\/(proc|sys|dev|run)(\/|$)/.test(path)) throw new BadRequestException("That path is OpsX's own or the system's, not data.");
    const info = (await one<{ agent_info: Record<string, unknown> | null }>("SELECT agent_info FROM recovery_agents WHERE server_id = $1", [a.serverId]))?.agent_info ?? {};
    const blocked = outOfScope({ components: [{ name: "x", adapter: "files", support: "generic", paths: [path], bytes: null, consistency: "", warnings: [] }] } as never,
      { roots: info.roots as string[] | undefined, deny: info.deny as string[] | undefined });
    if (blocked.length) throw new BadRequestException("This server's recovery.conf doesn't allow that path.");
    await query("INSERT INTO recovery_custom_paths (server_id, path, added_by) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING", [a.serverId, path, req.auth.user.id]);
    await audit(req.auth.user, "recovery.path.added", { type: "server", id: a.serverId }, { server: a.serverName, path }, clientIp(req));
    return { key: `dir:${path}` };
  }

  @Delete("servers/:id/paths")
  @Roles(...ENGINEERS)
  async removePath(@Param("id") id: string, @Query("path") path: string, @Req() req: AuthedRequest) {
    const r = await one<{ path: string }>("DELETE FROM recovery_custom_paths WHERE server_id = $1 AND path = $2 RETURNING path", [uuid(id), String(path ?? "")]);
    if (!r) throw new NotFoundException();
    await audit(req.auth.user, "recovery.path.removed", { type: "server", id }, { path: r.path }, clientIp(req));
    return { removed: true };
  }

  // ---- Retrieve ------------------------------------------------------------------------------------------------------

  /** A command that fetches the newest saved copy of every ticked item onto another machine, with RETRIEVAL.md. */
  @Post("retrieve")
  @Roles(...DECIDERS)
  async retrieve(@Body() b: B, @Req() req: AuthedRequest) {
    const sel = parseSelection(b?.selection);
    if (empty(sel)) throw new BadRequestException("Tick what to retrieve.");
    await passwordOk(req, b);
    const os = b?.os === "windows" ? "windows" : "linux";
    const st = await backupStorage();
    if (!st) throw new BadRequestException("The backup storage isn't connected.");
    const servers = await scopeServers(req.auth.customers);
    const x = expandSelection(sel, servers);
    const wanted = [...x.targets.map((t) => ({ serverId: t.serverId as string | null, server: t.serverName, key: t.key, name: t.name })),
      ...(x.opsx && !req.auth.customers ? [{ serverId: null, server: "OpsX", key: "opsx:self", name: "OpsX itself" }] : [])];
    const items: RetrievalItem[] = [];
    const notSaved: NotSaved[] = x.skipped.map((s) => ({ server: s.serverName, item: s.key ?? "everything on it", why: s.why }));
    let expires: Date | null = null;
    for (const w of wanted.slice(0, 300)) {
      const p = await one<{ id: string; name: string; repo_id: string | null; created_at: string; state: string; integrity_ok: boolean | null; index: { files?: Array<Record<string, unknown>> };
        components: Array<{ completeness?: { checks?: Array<{ name: string; ok: boolean; detail: string }> } }> }>(
        `SELECT id, name, repo_id, created_at, state, integrity_ok, index, components FROM recovery_packages
         WHERE server_id IS NOT DISTINCT FROM $1 AND target_key = $2 AND deleted_at IS NULL AND repo_id IS NOT NULL
         ORDER BY (state = 'complete' AND integrity_ok IS TRUE) DESC, created_at DESC LIMIT 1`, [w.serverId, w.key]);
      if (!p) { notSaved.push({ server: w.server, item: w.name, why: "not saved yet" }); continue; }
      if (w.serverId) {
        const a = await agentOf(w.serverId);
        if (a && !a.downloadRoles.includes(req.auth.user.role)) { notSaved.push({ server: w.server, item: w.name, why: "your role may not retrieve this server's backups" }); continue; }
      }
      const r = await repoOf(p.repo_id!);
      if (!r) { notSaved.push({ server: w.server, item: w.name, why: "its repository record is gone" }); continue; }
      const c = await readerOf(r, st);
      if (!expires || (c.expiration && c.expiration < expires)) expires = c.expiration ?? expires;
      items.push({
        server: w.server, item: w.name, packageName: p.name, at: new Date(p.created_at).toISOString(), complete: p.state === "complete", verified: p.integrity_ok,
        missing: p.components.flatMap((cc) => (cc.completeness?.checks ?? []).filter((k) => !k.ok).map((k) => `${k.name}: ${k.detail}`)),
        env: [["RESTIC_REPOSITORY", repoUrl(st, scopeOf(r))], ["RESTIC_PASSWORD", repoPassword(r)], ["AWS_ACCESS_KEY_ID", c.accessKeyId],
          ["AWS_SECRET_ACCESS_KEY", c.secretAccessKey], ["AWS_SESSION_TOKEN", c.sessionToken], ["AWS_DEFAULT_REGION", st.region]],
        files: (p.index.files ?? []).filter((f) => f.snapshot).map((f) => ({ name: String(f.name), bytes: Number(f.bytes ?? 0), sha256: (f.sha256 as string | null) ?? null,
          snapshot: String(f.snapshot), kind: f.kind as string | undefined })),
      });
    }
    if (!items.length) throw new BadRequestException(notSaved.length ? `Nothing to retrieve: ${notSaved.slice(0, 3).map((n) => `${n.server} · ${n.item}: ${n.why}`).join("; ")}` : "Nothing saved in that selection.");
    const doc = retrievalDoc(items, notSaved, new Date().toISOString(), st.bucket);
    await audit(req.auth.user, "backup.retrieval_command", { type: "environment", id: "selection" },
      { os, items: items.map((i) => `${i.server} · ${i.item}`).slice(0, 50), notRetrieved: notSaved.length, sessionUntil: expires }, clientIp(req));
    return { script: retrievalScript(os, items, doc, expires), expires, os, items: items.length, notSaved };
  }
}
