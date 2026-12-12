import {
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
import { createHash, randomUUID } from "node:crypto";
import { audit, clientIp } from "../audit";
import { Roles, type AuthedRequest } from "../auth/guard";
import { one, query } from "../db";
import { loadSplunkTarget } from "../assurance/discovery";
import { requestJson } from "../connectors/http";
import { parseContext } from "../connectors/splunk";
import { decide } from "../operations/policy";
import { paused, policies } from "../operations/store";
import { seal } from "../security/secretbox";
import { MIN_REASON, overrideEnvironments } from "../operations/override";
import { int, text, uuid } from "../validate";
import { checkSpl, hasMacro, normalizeSpl, windowHours } from "../workflows/spl";
import { runOne, type RunPatch } from "./runner";
import { readMacro, readMacros } from "./splunk-jobs";
import {
  isMacroAction,
  MACRO_ACTION,
  MACRO_ACTIONS,
  MACRO_RESOURCE,
  macroAccessOf,
  macroChangeOf,
  macroDiff,
  macroPrecondition,
  macroRisk,
  macroStateHash,
  type MacroAccess,
  type MacroActionDef,
} from "./splunk-macro";
import {
  expandMacros,
  heavyProblem,
  isLead,
  LIMITS,
  maxWindowHours,
  parseParams,
  render,
  StudioError,
  templateProblems,
  type ParamDef,
} from "./studio";

// Splunk Search Studio API. Home: Search (/splunk/search).
// Viewing the library: everyone signed in. Running: engineers and up, and only on a Splunk whose access lets your role
// (splunk_search_access.run_roles, empty by default). Approving a library version: SOC leads and admins, never the
// author of that version. Macro changes: operations (same approval queue as AWS and Splunk service actions).

type B = Record<string, unknown> | undefined;
const ENGINEERS = ["engineer", "soc_lead", "admin"] as const;
const OPEN_OPS = ["pending_approval", "queued", "prechecking", "executing", "verifying"];
const ROLES = ["engineer", "soc_lead", "admin"];
const ENVIRONMENTS = ["production", "staging", "test", "lab"];
const sha = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 16);
const bad = (e: unknown): never => {
  if (e instanceof StudioError) throw new BadRequestException(e.message);
  throw e;
};

interface Access {
  id: string;
  name: string;
  customer_id: string | null;
  customer: string | null;
  status: string | null;
  run_roles: string[];
  environment: string;
  macro_write: boolean;
  macro_username: string | null;
  configured: boolean;
}
const ACCESS = `SELECT k.id, k.name, k.customer_id, c.name AS customer, k.status::text AS status,
    COALESCE(a.run_roles, '{}') AS run_roles, COALESCE(a.environment, 'production') AS environment,
    (a.macro_secret_id IS NOT NULL) AS macro_write, a.macro_username, (a.splunk_connection_id IS NOT NULL) AS configured
  FROM connections k LEFT JOIN customers c ON c.id = k.customer_id
  LEFT JOIN splunk_search_access a ON a.splunk_connection_id = k.id
  WHERE k.kind = 'splunk'`;
const canRun = (role: string, a: Pick<Access, "run_roles">) => ROLES.includes(role) && a.run_roles.includes(role);

async function accessOf(id: string): Promise<Access> {
  const a = await one<Access>(`${ACCESS} AND k.id = $1`, [uuid(id)]);
  if (!a) throw new NotFoundException("No such Splunk connection.");
  return a;
}
async function mustRun(req: AuthedRequest, id: string): Promise<Access> {
  const a = await accessOf(id);
  if (!canRun(req.auth.user.role, a))
    throw new ForbiddenException(`Your role can't run searches on ${a.name}. An admin allows roles per Splunk in Search studio › Access.`);
  return a;
}

// Runs whose process stopped are "interrupted", never left as running; results older than the retention are cleared.
async function housekeeping() {
  await query(
    `UPDATE spl_runs SET state = 'interrupted', finished_at = NOW(),
       error = 'OpsX stopped while this search ran, so its result is unknown. Splunk stops the job itself (max time).'
     WHERE state IN ('queued', 'running') AND heartbeat_at < NOW() - make_interval(secs => $1)`,
    [LIMITS.staleSeconds],
  );
  await query(`UPDATE spl_runs SET results = NULL WHERE results IS NOT NULL AND finished_at < NOW() - make_interval(days => $1)`, [LIMITS.retentionDays]);
}

async function save(id: string, p: RunPatch) {
  const sets: string[] = ["heartbeat_at = NOW()"];
  const vals: unknown[] = [id];
  const put = (col: string, v: unknown, json = false) => {
    vals.push(json ? JSON.stringify(v) : v);
    sets.push(`${col} = $${vals.length}${json ? "::jsonb" : ""}`);
  };
  if (p.state) put("state", p.state);
  if (p.expanded !== undefined) put("expanded", p.expanded);
  if (p.macros !== undefined) put("macros", p.macros, true);
  if (p.warnings !== undefined) put("warnings", p.warnings, true);
  if (p.commands !== undefined) put("commands", p.commands);
  if (p.sid !== undefined) put("sid", p.sid);
  if (p.result_count !== undefined) put("result_count", p.result_count);
  if (p.rows_kept !== undefined) put("rows_kept", p.rows_kept);
  if (p.capped !== undefined) put("capped", p.capped);
  if (p.duration_ms !== undefined) put("duration_ms", p.duration_ms);
  if (p.error !== undefined) put("error", p.error);
  if (p.fields !== undefined) put("fields", p.fields, true);
  if (p.results !== undefined) put("results", p.results, true);
  if (p.started) sets.push("started_at = NOW()");
  if (p.finished) sets.push("finished_at = NOW()");
  await query(`UPDATE spl_runs SET ${sets.join(", ")} WHERE id = $1`, vals);
}

interface QueuedRun {
  id: string;
  connection_id: string;
  spl: string;
  earliest: string;
  latest: string;
  max_rows: number;
}
// Each target runs on its own; a failure on one never touches the others.
function launch(rows: QueuedRun[], role: string) {
  for (const row of rows)
    void (async () => {
      const ac = new AbortController();
      const hb = setInterval(() => void query("UPDATE spl_runs SET heartbeat_at = NOW() WHERE id = $1", [row.id]).catch(() => undefined), 20_000);
      try {
        const conn = await loadSplunkTarget(row.connection_id);
        if (!conn) return void (await save(row.id, { state: "failed", error: "That Splunk connection no longer exists.", finished: true }));
        await runOne(row, conn, role, {
          save,
          cancelRequested: async (id) => !!(await one<{ c: boolean }>("SELECT cancel_requested AS c FROM spl_runs WHERE id = $1", [id]))?.c,
          sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
          now: () => Date.now(),
          signal: ac.signal,
        });
      } catch (e) {
        await save(row.id, { state: "failed", error: `OpsX error: ${(e as Error).message}`, finished: true }).catch(() => undefined);
      } finally {
        clearInterval(hb);
      }
    })();
}

const RUN_COLS = `r.id, r.batch_id, r.search_id, r.search_version, r.search_name, r.connection_id, r.connection_name, r.customer_id,
  r.spl, r.params, r.expanded, r.macros, r.warnings, r.commands, r.earliest, r.latest, r.max_rows, r.state, r.result_count,
  r.rows_kept, r.capped, r.duration_ms, r.error, r.requested_by, u.name AS requester, r.requested_at, r.started_at,
  r.finished_at, r.situation_ref, (r.results IS NOT NULL) AS has_results`;

@Controller("splunk/search")
export class SearchStudioController {
  // ---- Targets and access ----

  /** Every Splunk, with whether your role may run searches there. */
  @Get("targets")
  @Roles("viewer", "engineer", "soc_lead", "admin")
  async targets(@Req() req: AuthedRequest) {
    const rows = await query<Access>(`${ACCESS} ORDER BY k.name`);
    return {
      limits: { ...LIMITS, maxWindowHours: maxWindowHours(req.auth.user.role) },
      targets: rows.map((a) => ({ ...a, canRun: canRun(req.auth.user.role, a) })),
    };
  }

  // Choose which roles may run searches on a Splunk, and its environment.
  @Put("access/:id")
  @Roles("admin")
  async setAccess(@Param("id") id: string, @Body() b: B, @Req() req: AuthedRequest) {
    const a = await accessOf(id);
    const runRoles = Array.isArray(b?.runRoles) ? [...new Set(b.runRoles.map(String))] : [];
    if (runRoles.some((r) => !ROLES.includes(r))) throw new BadRequestException("Roles are engineer, soc_lead, admin.");
    const environment = String(b?.environment ?? a.environment);
    if (!ENVIRONMENTS.includes(environment)) throw new BadRequestException("Environment is production, staging, test or lab.");
    await query(
      `INSERT INTO splunk_search_access (splunk_connection_id, run_roles, environment, updated_by) VALUES ($1, $2, $3, $4)
       ON CONFLICT (splunk_connection_id) DO UPDATE SET run_roles = EXCLUDED.run_roles, environment = EXCLUDED.environment,
         updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
      [a.id, runRoles, environment, req.auth.user.id],
    );
    await audit(req.auth.user, "splunk.search.access", { type: "connection", id: a.id }, { splunk: a.name, before: a.run_roles, runRoles, environment }, clientIp(req));
    return accessOf(a.id);
  }

  /** Stores the separate macro-change token (encrypted; never returned, never logged). */
  @Put("access/:id/macro-token")
  @Roles("admin")
  async setMacroToken(@Param("id") id: string, @Body() b: B, @Req() req: AuthedRequest) {
    const a = await accessOf(id);
    const token = typeof b?.token === "string" ? b.token.trim() : "";
    if (!token || token.length > 4096 || /\s/.test(token)) throw new BadRequestException("Paste the Splunk authentication token (one line, no spaces).");
    const username = text(b, "username", { optional: true, max: 120 });
    const secret = await one<{ id: string }>("INSERT INTO secrets (purpose, ciphertext) VALUES ('splunk_macro_token', $1) RETURNING id", [seal(token)]);
    const old = await one<{ macro_secret_id: string | null }>("SELECT macro_secret_id FROM splunk_search_access WHERE splunk_connection_id = $1", [a.id]);
    await query(
      `INSERT INTO splunk_search_access (splunk_connection_id, environment, macro_secret_id, macro_username, updated_by) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (splunk_connection_id) DO UPDATE SET macro_secret_id = EXCLUDED.macro_secret_id, macro_username = EXCLUDED.macro_username,
         updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
      [a.id, a.environment, secret!.id, username, req.auth.user.id],
    );
    if (old?.macro_secret_id) await query("DELETE FROM secrets WHERE id = $1", [old.macro_secret_id]);
    await audit(req.auth.user, "splunk.search.macro_token_set", { type: "connection", id: a.id }, { splunk: a.name, username, replaced: !!old?.macro_secret_id }, clientIp(req));
    return accessOf(a.id);
  }

  // Forget the token that may write macros; macros become read-only.
  @Delete("access/:id/macro-token")
  @Roles("admin")
  async removeMacroToken(@Param("id") id: string, @Req() req: AuthedRequest) {
    const a = await accessOf(id);
    const open = await one("SELECT 1 FROM operations WHERE target_kind = 'splunk' AND resource_id = $1 AND resource_type = $2 AND status = ANY($3)", [a.id, MACRO_RESOURCE, OPEN_OPS]);
    if (open) throw new ConflictException("A macro change on this Splunk is still open; wait for it or cancel it first.");
    const old = await one<{ macro_secret_id: string | null }>("SELECT macro_secret_id FROM splunk_search_access WHERE splunk_connection_id = $1", [a.id]);
    await query("UPDATE splunk_search_access SET macro_secret_id = NULL, macro_username = NULL, updated_by = $2, updated_at = NOW() WHERE splunk_connection_id = $1", [a.id, req.auth.user.id]);
    if (old?.macro_secret_id) await query("DELETE FROM secrets WHERE id = $1", [old.macro_secret_id]);
    await audit(req.auth.user, "splunk.search.macro_token_removed", { type: "connection", id: a.id }, { splunk: a.name }, clientIp(req));
    return accessOf(a.id);
  }

  /** Who the macro-change token is in Splunk and whether it has what a create needs (admin_all_objects). */
  @Post("access/:id/macro-token/check")
  @Roles("admin")
  async checkMacroToken(@Param("id") id: string) {
    const acc = await macroAccessOf((await accessOf(id)).id);
    if (!acc?.write) throw new BadRequestException("No macro-change token is stored for this Splunk.");
    const r = await requestJson(acc.write, "/services/authentication/current-context?output_mode=json", { bearer: acc.write.token ?? undefined, limits: { connectMs: 5000, readMs: 15000, retries: 0 } });
    if (!r.ok) return { ok: false, error: `${r.kind.replace("_", " ")}: ${r.detail}` };
    const ctx = parseContext(r.value);
    if (!ctx) return { ok: false, error: "Unexpected answer from authentication/current-context." };
    return { ok: true, username: ctx.username, roles: ctx.roles, adminAllObjects: ctx.capabilities.includes("admin_all_objects") };
  }

  // ---- Library ----

  // The saved searches with their versions and approval state.
  @Get("library")
  @Roles("viewer", "engineer", "soc_lead", "admin")
  async library(@Query("archived") archived?: string) {
    return query(
      `SELECT s.id, s.kind, s.name, s.description, s.current_version, s.approved_version, s.approved_at, s.approved_override, s.archived,
         s.created_at, s.updated_at, cu.name AS created_by_name, au.name AS approved_by_name,
         v.spl, v.params, v.earliest, v.latest, vu.name AS version_by_name, v.created_by AS version_by,
         (SELECT max(r.requested_at) FROM spl_runs r WHERE r.search_id = s.id) AS last_run_at
       FROM spl_searches s JOIN spl_search_versions v ON v.search_id = s.id AND v.version = s.current_version
       JOIN users cu ON cu.id = s.created_by LEFT JOIN users au ON au.id = s.approved_by JOIN users vu ON vu.id = v.created_by
       WHERE s.archived = $1 ORDER BY s.kind, lower(s.name)`,
      [archived === "true"],
    );
  }

  // One saved search with its versions.
  @Get("library/:id")
  @Roles("viewer", "engineer", "soc_lead", "admin")
  async search(@Param("id") id: string) {
    const s = await one<Record<string, unknown>>(
      `SELECT s.*, cu.name AS created_by_name, au.name AS approved_by_name FROM spl_searches s
       JOIN users cu ON cu.id = s.created_by LEFT JOIN users au ON au.id = s.approved_by WHERE s.id = $1`,
      [uuid(id)],
    );
    if (!s) throw new NotFoundException();
    const versions = await query(
      `SELECT v.version, v.spl, v.params, v.earliest, v.latest, v.note, v.created_at, v.created_by, u.name AS created_by_name
       FROM spl_search_versions v JOIN users u ON u.id = v.created_by WHERE v.search_id = $1 ORDER BY v.version DESC`,
      [s.id],
    );
    return { ...s, versions };
  }

  private versionOf(b: B, kind: "search" | "shortcut") {
    const spl = text(b, "spl", { max: 20_000 })!;
    let params: ParamDef[] = [];
    try {
      params = kind === "search" ? parseParams(b?.params) : [];
    } catch (e) {
      bad(e);
    }
    const t = templateProblems(spl, params);
    if (kind === "search" && t.errors.length) throw new BadRequestException(t.errors[0]);
    const earliest = text(b, "earliest", { optional: true, max: 20 }) ?? "-1h";
    const latest = text(b, "latest", { optional: true, max: 20 }) ?? "now";
    if (windowHours(earliest, latest) === null) throw new BadRequestException("From / To must be relative times like -1h and now.");
    return { spl, params, earliest, latest, note: text(b, "note", { optional: true, max: 500 }), warnings: t.warnings };
  }

  // Save a search as a draft in the library.
  @Post("library")
  @Roles(...ENGINEERS)
  async create(@Body() b: B, @Req() req: AuthedRequest) {
    const kind = b?.kind === "shortcut" ? "shortcut" : "search";
    const name = text(b, "name", { max: 120 })!;
    const description = text(b, "description", { optional: true, max: 1000 }) ?? "";
    const v = this.versionOf(b, kind);
    const exists = await one("SELECT 1 FROM spl_searches WHERE kind = $1 AND lower(name) = lower($2) AND NOT archived", [kind, name]);
    if (exists) throw new ConflictException(`A ${kind === "search" ? "search" : "shortcut"} called "${name}" already exists.`);
    const s = await one<{ id: string }>(
      "INSERT INTO spl_searches (kind, name, description, created_by) VALUES ($1, $2, $3, $4) RETURNING id",
      [kind, name, description, req.auth.user.id],
    );
    await query(
      "INSERT INTO spl_search_versions (search_id, version, spl, params, earliest, latest, note, created_by) VALUES ($1, 1, $2, $3, $4, $5, $6, $7)",
      [s!.id, v.spl, JSON.stringify(v.params), v.earliest, v.latest, v.note, req.auth.user.id],
    );
    await audit(req.auth.user, "splunk.search.saved", { type: "spl_search", id: s!.id }, { kind, name, version: 1, spl_hash: sha(v.spl) }, clientIp(req));
    return { id: s!.id, version: 1, warnings: v.warnings };
  }

  /** A new version (versions never change). Name and description may change with it. Approval stays on the old version. */
  @Post("library/:id/versions")
  @Roles(...ENGINEERS)
  async newVersion(@Param("id") id: string, @Body() b: B, @Req() req: AuthedRequest) {
    const s = await one<{ id: string; kind: "search" | "shortcut"; name: string; current_version: number; archived: boolean }>(
      "SELECT id, kind, name, current_version, archived FROM spl_searches WHERE id = $1",
      [uuid(id)],
    );
    if (!s) throw new NotFoundException();
    if (s.archived) throw new BadRequestException("This one is archived.");
    const v = this.versionOf(b, s.kind);
    const name = text(b, "name", { optional: true, max: 120 }) ?? s.name;
    if (name.toLowerCase() !== s.name.toLowerCase() && (await one("SELECT 1 FROM spl_searches WHERE kind = $1 AND lower(name) = lower($2) AND NOT archived AND id <> $3", [s.kind, name, s.id])))
      throw new ConflictException(`"${name}" is already used.`);
    const description = text(b, "description", { optional: true, max: 1000 });
    const next = s.current_version + 1;
    await query(
      "INSERT INTO spl_search_versions (search_id, version, spl, params, earliest, latest, note, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)",
      [s.id, next, v.spl, JSON.stringify(v.params), v.earliest, v.latest, v.note, req.auth.user.id],
    );
    await query(
      "UPDATE spl_searches SET current_version = $2, name = $3, description = COALESCE($4, description), updated_at = NOW() WHERE id = $1",
      [s.id, next, name, description],
    );
    await audit(req.auth.user, "splunk.search.saved", { type: "spl_search", id: s.id }, { kind: s.kind, name, version: next, spl_hash: sha(v.spl) }, clientIp(req));
    return { id: s.id, version: next, warnings: v.warnings };
  }

  /** Approves one version for running on several Splunks. Never the author of that version. */
  @Post("library/:id/approve")
  @Roles("soc_lead", "admin")
  async approve(@Param("id") id: string, @Body() b: B, @Req() req: AuthedRequest) {
    const s = await one<{ id: string; kind: string; name: string; current_version: number; archived: boolean }>("SELECT id, kind, name, current_version, archived FROM spl_searches WHERE id = $1", [uuid(id)]);
    if (!s) throw new NotFoundException();
    if (s.kind !== "search") throw new BadRequestException("Shortcuts aren't approved; they're only text for the editor.");
    if (s.archived) throw new BadRequestException("This search is archived.");
    const version = int(b, "version", 1, s.current_version);
    const v = await one<{ created_by: string }>("SELECT created_by FROM spl_search_versions WHERE search_id = $1 AND version = $2", [s.id, version]);
    if (!v) throw new NotFoundException("No such version.");
    // Own version: only an admin, only as an explicit Admin Override with a reason (ADR-0013). Such a version runs on
    // several Splunks only where every target's environment permits overrides.
    const own = v.created_by === req.auth.user.id;
    let reason: string | null = null;
    if (own) {
      if (req.auth.user.role !== "admin") throw new ForbiddenException("Nobody approves their own version. Another SOC lead or admin approves it.");
      if (b?.override !== true) throw new ForbiddenException("This is your own version: approve it with Admin Override (confirm and give a reason), or ask another SOC lead or admin.");
      reason = text(b, "reason", { max: 1000 });
      if (!reason || reason.length < MIN_REASON) throw new BadRequestException(`Give a reason (at least ${MIN_REASON} characters).`);
    }
    await query(
      "UPDATE spl_searches SET approved_version = $2, approved_by = $3, approved_at = NOW(), approved_override = $4, updated_at = NOW() WHERE id = $1",
      [s.id, version, req.auth.user.id, own],
    );
    await audit(req.auth.user, own ? "splunk.search.approved_override" : "splunk.search.approved", { type: "spl_search", id: s.id }, { name: s.name, version, ...(own ? { admin_override: true, reason } : {}) }, clientIp(req));
    return this.search(s.id);
  }

  // Archive a saved search.
  @Post("library/:id/archive")
  @Roles(...ENGINEERS)
  async archive(@Param("id") id: string, @Req() req: AuthedRequest) {
    const s = await one<{ id: string; name: string; created_by: string }>("SELECT id, name, created_by FROM spl_searches WHERE id = $1", [uuid(id)]);
    if (!s) throw new NotFoundException();
    if (s.created_by !== req.auth.user.id && !isLead(req.auth.user.role)) throw new ForbiddenException("Only its author, a SOC lead or an admin archives it.");
    await query("UPDATE spl_searches SET archived = TRUE, updated_at = NOW() WHERE id = $1", [s.id]);
    await audit(req.auth.user, "splunk.search.archived", { type: "spl_search", id: s.id }, { name: s.name }, clientIp(req));
    return { archived: true };
  }

  // ---- Checking and running ----

  /** What would run: the SPL with parameters, which version, and the time range, validated for this user. */
  private async prepare(b: B, req: AuthedRequest, targets: number) {
    const role = req.auth.user.role;
    let spl: string;
    let params: ParamDef[] = [];
    let search: { id: string; name: string; version: number } | null = null;
    let defaults = { earliest: "-1h", latest: "now" };
    let overrideApproved = false;
    if (b?.searchId) {
      const s = await one<{ id: string; name: string; kind: string; current_version: number; approved_version: number | null; approved_override: boolean; archived: boolean }>(
        "SELECT id, name, kind, current_version, approved_version, approved_override, archived FROM spl_searches WHERE id = $1",
        [uuid(String(b.searchId))],
      );
      if (!s || s.kind !== "search") throw new NotFoundException("No such search.");
      if (s.archived) throw new BadRequestException("This search is archived.");
      const version = b.version === "current" ? s.current_version : b.version == null || b.version === "approved" ? (s.approved_version ?? s.current_version) : int(b, "version", 1, s.current_version);
      if (targets > 1 && version !== s.approved_version)
        throw new BadRequestException(s.approved_version ? `Only the approved version (v${s.approved_version}) runs on several Splunks at once.` : "This search has no approved version yet: run it on one Splunk, or ask a SOC lead to approve it.");
      const v = await one<{ spl: string; params: unknown; earliest: string; latest: string }>(
        "SELECT spl, params, earliest, latest FROM spl_search_versions WHERE search_id = $1 AND version = $2",
        [s.id, version],
      );
      if (!v) throw new NotFoundException("No such version.");
      try {
        params = parseParams(v.params);
      } catch (e) {
        bad(e);
      }
      spl = v.spl;
      search = { id: s.id, name: s.name, version };
      overrideApproved = version === s.approved_version && s.approved_override;
      defaults = { earliest: v.earliest, latest: v.latest };
    } else {
      if (targets > 1) throw new BadRequestException("Ad-hoc SPL runs on one Splunk at a time. Save it and have it approved to run it on several.");
      spl = text(b, "spl", { max: 20_000 })!;
    }
    let rendered: { spl: string; values: Record<string, string> } = { spl, values: {} };
    try {
      rendered = render(spl, params, (b?.params ?? {}) as Record<string, unknown>);
    } catch (e) {
      bad(e);
    }
    const earliest = text(b, "earliest", { optional: true, max: 20 }) ?? defaults.earliest;
    const latest = text(b, "latest", { optional: true, max: 20 }) ?? defaults.latest;
    const hours = windowHours(earliest, latest);
    if (hours === null) throw new BadRequestException("From / To must be relative times like -15m, -24h, -7d@d and now.");
    if (hours > maxWindowHours(role)) throw new BadRequestException(`The time range is ${hours} h; your role's limit is ${maxWindowHours(role)} h.`);
    const maxRows = b?.maxRows == null ? 1000 : int(b, "maxRows", 1, LIMITS.maxRows);
    return { spl: rendered.spl, values: rendered.values, search, earliest, latest, maxRows, overrideApproved };
  }

  /** A dry check on one Splunk: parameters, macro expansion with that Splunk's macros, parser, allow-list, role limits. */
  @Post("check")
  @Roles(...ENGINEERS)
  async check(@Body() b: B, @Req() req: AuthedRequest) {
    const a = await mustRun(req, String(b?.connectionId ?? ""));
    const p = await this.prepare(b, req, 1);
    const conn = await loadSplunkTarget(a.id);
    if (!conn) throw new NotFoundException();
    let expanded = p.spl;
    let macros: unknown[] = [];
    let warnings: string[] = [];
    if (hasMacro(p.spl)) {
      const m = await readMacros(conn.target);
      if (!m.ok) return { ok: false, rendered: p.spl, reason: `OpsX couldn't read this Splunk's macros: ${m.kind.replace("_", " ")} — ${m.detail}`, layer: "macro" };
      try {
        const x = expandMacros(p.spl, m.value);
        expanded = x.spl;
        macros = x.used;
        warnings = x.warnings;
      } catch (e) {
        if (e instanceof StudioError) return { ok: false, rendered: p.spl, reason: e.message, layer: "macro" };
        throw e;
      }
    }
    const spl = normalizeSpl(expanded);
    const c = await checkSpl(conn.target, spl);
    const heavy = c.ok ? heavyProblem(c.commands, req.auth.user.role) : null;
    return {
      ok: c.ok && !heavy,
      rendered: p.spl,
      expanded: spl,
      macros,
      warnings,
      commands: c.commands,
      reason: c.reason ?? heavy,
      layer: c.layer ?? (heavy ? "role" : null),
      earliest: p.earliest,
      latest: p.latest,
      search: p.search,
    };
  }

  /** Starts a batch: one run per Splunk, each separate. Returns at once; the runs are read back by batch id. */
  @Post("runs")
  @Roles(...ENGINEERS)
  async run(@Body() b: B, @Req() req: AuthedRequest) {
    const ids = Array.isArray(b?.targets) ? [...new Set(b.targets.map((x) => uuid(String(x))))] : [];
    if (!ids.length) throw new BadRequestException("Pick at least one Splunk.");
    if (ids.length > LIMITS.maxTargets) throw new BadRequestException(`At most ${LIMITS.maxTargets} Splunks at once.`);
    const access = await Promise.all(ids.map((id) => accessOf(id)));
    const denied = access.filter((a) => !canRun(req.auth.user.role, a));
    if (denied.length) throw new ForbiddenException(`Your role can't run searches on ${denied.map((a) => a.name).join(", ")}.`);
    const p = await this.prepare(b, req, ids.length);
    if (ids.length > 1 && p.overrideApproved) {
      const allowed = await overrideEnvironments();
      const outside = access.filter((a) => a.environment === "production" || !allowed.includes(a.environment));
      if (outside.length)
        throw new ForbiddenException(`This version was approved by an Admin Override, so it runs on several Splunks only in ${allowed.join(", ") || "no environment"}. ${outside.map((a) => `${a.name} is ${a.environment}`).join("; ")}. Ask a SOC lead or another admin to approve it.`);
    }
    await housekeeping();
    // One person can't queue an unbounded number of searches (each waits in memory for a Splunk slot).
    const open = (await one<{ n: number }>("SELECT count(*)::int AS n FROM spl_runs WHERE requested_by = $1 AND state IN ('queued', 'running')", [req.auth.user.id]))!.n;
    if (open + ids.length > LIMITS.maxOpenPerUser)
      throw new BadRequestException(`You have ${open} searches still running; at most ${LIMITS.maxOpenPerUser} at once. Wait for them or cancel some.`);
    const situationRef = b?.situationRef ? uuid(String(b.situationRef)) : null;
    if (situationRef && !(await one("SELECT 1 FROM situations WHERE id = $1", [situationRef]))) throw new BadRequestException("The linked situation doesn't exist.");
    const batch = randomUUID();
    const rows: QueuedRun[] = [];
    for (const a of access) {
      const r = await one<{ id: string }>(
        `INSERT INTO spl_runs (batch_id, search_id, search_version, search_name, connection_id, connection_name, customer_id, spl, params,
           earliest, latest, max_rows, requested_by, situation_ref)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) RETURNING id`,
        [batch, p.search?.id ?? null, p.search?.version ?? null, p.search?.name ?? null, a.id, a.name, a.customer_id, p.spl,
          JSON.stringify(p.values), p.earliest, p.latest, p.maxRows, req.auth.user.id, situationRef],
      );
      rows.push({ id: r!.id, connection_id: a.id, spl: p.spl, earliest: p.earliest, latest: p.latest, max_rows: p.maxRows });
    }
    await audit(req.auth.user, "splunk.search.run", { type: "spl_batch", id: batch }, {
      search: p.search?.name ?? null, search_id: p.search?.id ?? null, version: p.search?.version ?? null, adhoc: !p.search,
      targets: access.map((a) => a.name), earliest: p.earliest, latest: p.latest, spl_hash: sha(p.spl), situation_ref: situationRef,
    }, clientIp(req));
    launch(rows, req.auth.user.role);
    return { batchId: batch, runs: rows.map((r) => r.id) };
  }

  // Search runs, newest first. Results are kept for 7 days.
  @Get("runs")
  @Roles(...ENGINEERS)
  async runs(@Query("connection") connection?: string, @Query("search") search?: string, @Query("situation") situation?: string, @Query("mine") mine?: string, @Req() req?: AuthedRequest) {
    await housekeeping();
    const where: string[] = [];
    const vals: unknown[] = [];
    const add = (sql: string, v: unknown) => {
      vals.push(v);
      where.push(sql.replace("?", `$${vals.length}`));
    };
    if (connection) add("r.connection_id = ?", uuid(connection));
    if (search) add("r.search_id = ?", uuid(search));
    if (situation) add("r.situation_ref = ?", uuid(situation));
    if (mine === "true" && req) add("r.requested_by = ?", req.auth.user.id);
    return query(
      `SELECT ${RUN_COLS} FROM spl_runs r JOIN users u ON u.id = r.requested_by ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
       ORDER BY r.requested_at DESC, r.connection_name LIMIT 200`,
      vals,
    );
  }

  /** One batch with each Splunk's result, shown only to who may run there (or who asked). */
  @Get("runs/batch/:batchId")
  @Roles(...ENGINEERS)
  async batch(@Param("batchId") batchId: string, @Req() req: AuthedRequest) {
    await housekeeping();
    const rows = await query<Record<string, unknown> & { connection_id: string | null; requested_by: string }>(
      `SELECT ${RUN_COLS}, r.fields, r.results FROM spl_runs r JOIN users u ON u.id = r.requested_by WHERE r.batch_id = $1 ORDER BY r.connection_name`,
      [uuid(batchId)],
    );
    if (!rows.length) throw new NotFoundException();
    const access = new Map((await query<Access>(ACCESS)).map((a) => [a.id, a]));
    return rows.map((r) => {
      const a = r.connection_id ? access.get(r.connection_id) : undefined;
      const may = r.requested_by === req.auth.user.id || (!!a && canRun(req.auth.user.role, a));
      return may ? { ...r, resultsHidden: false } : { ...r, fields: null, results: null, resultsHidden: true };
    });
  }

  // Cancel a batch of runs, on OpsX and on each Splunk.
  @Post("runs/batch/:batchId/cancel")
  @Roles(...ENGINEERS)
  async cancel(@Param("batchId") batchId: string, @Req() req: AuthedRequest) {
    const r = await one<{ requested_by: string }>("SELECT requested_by FROM spl_runs WHERE batch_id = $1 LIMIT 1", [uuid(batchId)]);
    if (!r) throw new NotFoundException();
    if (r.requested_by !== req.auth.user.id && !isLead(req.auth.user.role)) throw new ForbiddenException("Only who started it, a SOC lead or an admin cancels it.");
    const n = await query("UPDATE spl_runs SET cancel_requested = TRUE WHERE batch_id = $1 AND state IN ('queued', 'running') RETURNING id", [batchId]);
    await audit(req.auth.user, "splunk.search.cancelled", { type: "spl_batch", id: batchId }, { runs: n.length }, clientIp(req));
    return { cancelling: n.length };
  }

  // ---- Native macros ----

  // The macros of one Splunk, read live.
  @Get("macros/:id")
  @Roles(...ENGINEERS)
  async macros(@Param("id") id: string, @Req() req: AuthedRequest) {
    const a = await accessOf(id);
    if (!canRun(req.auth.user.role, a) && req.auth.user.role !== "admin")
      throw new ForbiddenException(`Your role can't read ${a.name}'s macros. An admin allows roles in Search studio › Access.`);
    const conn = await loadSplunkTarget(a.id);
    if (!conn) throw new NotFoundException();
    const r = await readMacros(conn.target);
    const rules = await policies();
    return {
      splunk: { id: a.id, name: a.name, environment: a.environment },
      readAt: new Date().toISOString(),
      error: r.ok ? null : `${r.kind.replace("_", " ")}: ${r.detail}`,
      macros: r.ok ? r.value.sort((x, y) => x.stanza.localeCompare(y.stanza) || x.app.localeCompare(y.app)) : [],
      changes: {
        enabled: a.macro_write,
        actions: MACRO_ACTIONS.map((m) => ({ id: m.id, label: m.label, verb: m.verb, risk: macroRisk(m, a.environment), policy: decide(rules, macroCtx(a, req.auth.user.role, m)) })),
      },
    };
  }

  private async macroPreview(acc: MacroAccess, a: Access, b: B, role: string) {
    const action = MACRO_ACTION.get(String(b?.action ?? "") as never);
    if (!action) throw new BadRequestException("Unknown macro action.");
    const change = macroChangeOf(action, b);
    if (typeof change === "string") throw new BadRequestException(change);
    const cur = await readMacro(acc.read, change.owner, change.app, change.stanza);
    if (!cur.ok) throw new BadRequestException(`OpsX couldn't read that macro: ${cur.kind.replace("_", " ")} — ${cur.detail}`);
    return {
      action: action.id,
      label: action.label,
      risk: macroRisk(action, a.environment),
      target: { splunk: a.name, environment: a.environment, app: change.app, owner: change.owner, stanza: change.stanza, customer: a.customer },
      current: cur.value,
      state_hash: macroStateHash(cur.value),
      precondition: macroPrecondition(action, cur.value, change) ?? (a.macro_write ? null : "No macro-change token is stored for this Splunk; an admin adds one in Search studio › Access."),
      diff: macroDiff(action, cur.value, change),
      change,
      policy: decide(await policies(), macroCtx(a, role, action)),
    };
  }

  // Preview a macro change; it runs as an operation after approval.
  @Post("macros/:id/preview")
  @Roles(...ENGINEERS)
  async previewMacro(@Param("id") id: string, @Body() b: B, @Req() req: AuthedRequest) {
    const a = await mustRun(req, id);
    const acc = await macroAccessOf(a.id);
    if (!acc) throw new NotFoundException();
    return this.macroPreview(acc, a, b, req.auth.user.role);
  }

  /** Requests a macro change as an operation: approval, then the operator writes it and reads it back. */
  @Post("macros/:id/operations")
  @Roles(...ENGINEERS)
  async requestMacro(@Param("id") id: string, @Body() b: B, @Req() req: AuthedRequest) {
    const key = uuid(String(b?.idempotencyKey ?? ""));
    const existing = await one<{ id: string; requested_by: string }>("SELECT id, requested_by FROM operations WHERE idempotency_key = $1", [key]);
    if (existing) {
      if (existing.requested_by !== req.auth.user.id) throw new ConflictException("This request key is already used.");
      return { id: existing.id };
    }
    const a = await mustRun(req, id);
    const acc = await macroAccessOf(a.id);
    if (!acc) throw new NotFoundException();
    if (await paused()) throw new BadRequestException("Operations are paused by an admin. Nothing new can be requested.");
    const busy = await one<{ number: number }>("SELECT number FROM operations WHERE target_kind = 'splunk' AND resource_id = $1 AND status = ANY($2) LIMIT 1", [a.id, OPEN_OPS]);
    if (busy) throw new ConflictException(`Operation ${busy.number} on this Splunk is still open; wait for it or cancel it.`);
    const p = await this.macroPreview(acc, a, b, req.auth.user.role);
    if (p.policy.decision === "deny") throw new ForbiddenException(p.policy.reason);
    if (p.precondition) throw new BadRequestException(p.precondition);
    if (p.state_hash !== b?.stateHash) throw new ConflictException("The macro changed since your preview. Preview it again.");
    if (!p.diff.length) throw new BadRequestException("Nothing would change.");
    const changeRef = b?.changeRef ? uuid(String(b.changeRef)) : null;
    if (changeRef && !(await one("SELECT 1 FROM change_requests WHERE id = $1", [changeRef]))) throw new BadRequestException("The linked change request doesn't exist.");
    const note = text(b, "note", { optional: true, max: 1000 });
    const status = p.policy.decision === "approve" ? "pending_approval" : "queued";
    const name = `${p.change.stanza} (${p.change.app}) on ${a.name}`;
    const row = await one<{ id: string; number: number }>(
      `INSERT INTO operations (target_kind, action, tier, risk, account_ref, aws_account, region, resource_row, resource_type, resource_id,
         resource_name, customer_id, customer, input, preview, state_hash, decision, approvals_needed, policy_ref, status,
         requested_by, note, change_ref, idempotency_key, expires_at)
       VALUES ('splunk', $1, 'routine', $2, NULL, NULL, '', NULL, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb, $10, $11, $12, $13, $14,
         $15, $16, $17, $18, CASE WHEN $14 = 'pending_approval' THEN NOW() + interval '24 hours' END)
       RETURNING id, number`,
      [
        p.action, p.risk, MACRO_RESOURCE, a.id, name, a.customer_id, a.customer,
        JSON.stringify({ ...p.change, connection_id: a.id }),
        JSON.stringify({ target: p.target, current: p.current, diff: p.diff, policy: p.policy }),
        p.state_hash, p.policy.decision, p.policy.approvals, p.policy.rule, status, req.auth.user.id, note, changeRef, key,
      ],
    );
    await audit(req.auth.user, "operation.requested", { type: "operation", id: row!.id }, {
      number: row!.number, action: p.action, risk: p.risk, decision: p.policy.decision, target_kind: "splunk", type: MACRO_RESOURCE,
      resource_id: a.id, name, splunk: a.name, environment: a.environment, customer_id: a.customer_id, customer: a.customer,
      before: p.current ? { definition: p.current.definition, args: p.current.args, disabled: p.current.disabled } : null, diff: p.diff, change_ref: changeRef,
    }, clientIp(req));
    return { id: row!.id, number: row!.number, status };
  }
}

export const macroCtx = (a: Pick<Access, "customer_id" | "environment">, role: string, m: MacroActionDef) => ({
  role,
  action: m.id,
  account_ref: "",
  region: "",
  customer_id: a.customer_id,
  resource_type: MACRO_RESOURCE,
  environment: a.environment,
  risk: macroRisk(m, a.environment),
});

export { isMacroAction };
