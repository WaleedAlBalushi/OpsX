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
import { loadSplunkTarget } from "../assurance/discovery";
import { requestJson } from "../connectors/http";
import { one, query } from "../db";
import { isCloud, readRest } from "../operations/splunk-control";
import { oneOf, uuid } from "../validate";
import { applierConnectionProblem, configAccessOf, readerConnectionProblem, runReader, type ConfigAccess } from "./channel";
import { CONFIG_RESOURCE, editProblem, isEditablePath } from "./change";
import { explain, parseSpec, type SpecEntry } from "./spec";
import {
  APP_NAME,
  changedSinceStart,
  cleanPath,
  compareReported,
  CONF_NAME,
  ConfigError,
  effectiveOf,
  restartMessages,
  restSettings,
  STANZA,
  type BtoolAnswer,
  type FileFact,
} from "./protocol";

// Splunk Configuration Explorer API. Home: a Splunk's workspace › Configuration.
// Read-only. Set-up (server, reader channel, environment, who may view): admins. Viewing: the roles an admin allowed
// per Splunk (engineer, SOC lead, admin; never viewers). Every file read, search, check and effective view is audited.
// OpsX has no per-user customer scope yet: access is per Splunk per role.

type B = Record<string, unknown> | undefined;
const ROLES = ["engineer", "soc_lead", "admin"];
const ENVIRONMENTS = ["production", "staging", "test", "lab"] as const;
const LIST_TTL_MS = 30_000;
const listCache = new Map<string, { at: number; value: Record<string, unknown> }>();

export const canView = (role: string, a: Pick<ConfigAccess, "viewRoles" | "enabled">) => ROLES.includes(role) && a.viewRoles.includes(role);
/** May this role propose changes here (an edit role and an apply channel)? Approval is still always needed. */
export const canEdit = (role: string, a: Pick<ConfigAccess, "editRoles" | "applier" | "enabled">) =>
  ROLES.includes(role) && a.editRoles.includes(role) && !!a.applier && a.enabled;

export function fail(e: unknown): never {
  if (e instanceof ConfigError) {
    if (e.code === "refused") throw new BadRequestException(e.message);
    if (e.code === "not_set_up") throw new ConflictException(e.message);
    throw new BadGatewayException(e.message);
  }
  throw e;
}

export async function mustView(req: AuthedRequest, id: string): Promise<ConfigAccess> {
  const a = await configAccessOf(uuid(id));
  if (!a) throw new NotFoundException("Configuration access isn't set up for this Splunk.");
  if (!canView(req.auth.user.role, a))
    throw new ForbiddenException(`Your role can't view ${a.splunkName}'s configuration. An admin allows roles in Configuration › Access.`);
  if (!a.enabled) throw new ConflictException("Configuration access to this Splunk is switched off by an admin.");
  return a;
}

const view = (a: ConfigAccess, role: string) => ({
  configured: true,
  splunk: { id: a.splunkId, name: a.splunkName, customer: a.customer, shared: !a.customerId },
  server: { id: a.serverId, name: a.serverName, address: a.address, instanceId: a.instanceId },
  connection: { id: a.connectionId, name: a.connectionName, kind: a.connectionKind, document: a.document },
  environment: a.environment,
  viewRoles: a.viewRoles,
  editRoles: a.editRoles,
  applier: a.applier,
  enabled: a.enabled,
  canView: canView(role, a),
  canEdit: canEdit(role, a),
  info: a.lastInfo,
  infoAt: a.lastInfoAt,
});

@Controller("splunk/config")
export class SplunkConfigController {
  /** Every Splunk, with whether configuration access is set up and whether your role may view it. */
  @Get("targets")
  @Roles("viewer", "engineer", "soc_lead", "admin")
  async targets(@Req() req: AuthedRequest) {
    const rows = await query<{
      id: string; name: string; host: string | null; customer: string | null; status: string | null; environment: string | null;
      view_roles: string[] | null; enabled: boolean | null; server: string | null; version: string | null;
      server_id: string | null; instance_id: string | null;
    }>(
      `SELECT k.id, k.name, k.host, c.name AS customer, k.status::text AS status, a.environment, a.view_roles, a.enabled,
         s.name AS server, a.last_info->>'version' AS version, s.id AS server_id, s.aws_instance_id AS instance_id
       FROM connections k LEFT JOIN customers c ON c.id = k.customer_id
       LEFT JOIN splunk_config_access a ON a.splunk_connection_id = k.id
       LEFT JOIN servers s ON s.id = a.server_id
       WHERE k.kind = 'splunk' ORDER BY k.name`,
    );
    const role = req.auth.user.role;
    return {
      targets: rows.map((r) => ({
        id: r.id, name: r.name, customer: r.customer, status: r.status, cloud: isCloud(r.host ?? ""),
        configured: !!r.environment, environment: r.environment, server: r.server, version: r.version,
        // Where it runs (links from the Splunk environment page and the EC2 Resource 360° page).
        serverId: r.server_id, instanceId: r.instance_id,
        enabled: r.enabled ?? false, viewRoles: r.view_roles ?? [],
        canView: !!r.environment && !!r.enabled && canView(role, { viewRoles: r.view_roles ?? [], enabled: !!r.enabled }),
      })),
    };
  }

  // One Splunk's configuration access: its reader, scope, roles and last check.
  @Get(":id")
  @Roles("viewer", "engineer", "soc_lead", "admin")
  async summary(@Param("id") id: string, @Req() req: AuthedRequest) {
    const splunk = await one<{ id: string; name: string; host: string | null }>("SELECT id, name, host FROM connections WHERE id = $1 AND kind = 'splunk'", [uuid(id)]);
    if (!splunk) throw new NotFoundException();
    const a = await configAccessOf(splunk.id);
    if (!a) return { configured: false, cloud: isCloud(splunk.host ?? ""), splunk: { id: splunk.id, name: splunk.name } };
    const v = view(a, req.auth.user.role);
    // Viewers and roles without access see that it exists, not where it reads from.
    return v.canView || req.auth.user.role === "admin" ? v : { configured: true, canView: false, splunk: v.splunk, environment: a.environment };
  }

  // ---- Set-up (admins) ----

  // Choose the reader and apply connections and the roles that may read or edit.
  @Put(":id/access")
  @Roles("admin")
  async setAccess(@Param("id") id: string, @Body() b: B, @Req() req: AuthedRequest) {
    const splunk = await one<{ id: string; name: string; host: string | null }>("SELECT id, name, host FROM connections WHERE id = $1 AND kind = 'splunk'", [uuid(id)]);
    if (!splunk) throw new NotFoundException();
    if (isCloud(splunk.host ?? "")) throw new BadRequestException("Splunk Cloud gives no file access; the Configuration Explorer works on self-hosted Splunk.");
    const serverId = uuid(String(b?.serverId ?? ""));
    const connId = uuid(String(b?.connectionId ?? ""));
    const environment = oneOf(b, "environment", ENVIRONMENTS);
    const viewRoles = Array.isArray(b?.viewRoles) ? [...new Set(b.viewRoles.map(String))] : [];
    if (viewRoles.some((r) => !ROLES.includes(r))) throw new BadRequestException("View roles are engineer, soc_lead, admin (viewers never see configuration).");
    const editRoles = Array.isArray(b?.editRoles) ? [...new Set(b.editRoles.map(String))] : [];
    if (editRoles.some((r) => !ROLES.includes(r))) throw new BadRequestException("Edit roles are engineer, soc_lead, admin.");
    if (editRoles.some((r) => !viewRoles.includes(r))) throw new BadRequestException("A role that may propose changes must also be allowed to view.");
    const applierId = b?.applierConnectionId ? uuid(String(b.applierConnectionId)) : null;
    const enabled = typeof b?.enabled === "boolean" ? b.enabled : true;
    const server = await one<{ name: string; os: string; address: string | null; aws_instance_id: string | null }>(
      "SELECT name, os, address, aws_instance_id FROM servers WHERE id = $1 AND deleted_at IS NULL", [serverId]);
    if (!server) throw new BadRequestException("Pick a registered server (Settings › Automation access).");
    if (server.os !== "linux") throw new BadRequestException("The configuration reader works on Linux servers only.");
    const conn = await one<{ name: string; kind: string; settings: Record<string, string> | null; username: string | null }>(
      "SELECT name, kind::text AS kind, settings, username FROM connections WHERE id = $1", [connId]);
    if (!conn) throw new BadRequestException("Pick the reader connection.");
    const problem = readerConnectionProblem(conn);
    if (problem) throw new BadRequestException(problem);
    const control = await one("SELECT 1 FROM splunk_controls WHERE control_connection_id = $1", [connId]);
    if (control) throw new BadRequestException("That connection is used for Splunk service control; the reader needs its own.");
    if (conn.kind === "aws_ssm" && !server.aws_instance_id) throw new BadRequestException(`${server.name} has no EC2 instance id; SSM needs one.`);
    if (conn.kind === "ssh" && !server.address) throw new BadRequestException(`${server.name} has no address; SSH needs one.`);
    let applierName: string | null = null;
    if (applierId) {
      if (applierId === connId) throw new BadRequestException("The apply channel must be a different connection from the reader.");
      const w = await one<{ name: string; kind: string; settings: Record<string, string> | null; username: string | null }>(
        "SELECT name, kind::text AS kind, settings, username FROM connections WHERE id = $1", [applierId]);
      if (!w) throw new BadRequestException("Pick the apply connection.");
      const wp = applierConnectionProblem(w);
      if (wp) throw new BadRequestException(wp);
      if (await one("SELECT 1 FROM splunk_controls WHERE control_connection_id = $1", [applierId]))
        throw new BadRequestException("That connection is used for Splunk service control; the apply step needs its own.");
      if (w.kind === "aws_ssm" && !server.aws_instance_id) throw new BadRequestException(`${server.name} has no EC2 instance id; SSM needs one.`);
      if (w.kind === "ssh" && !server.address) throw new BadRequestException(`${server.name} has no address; SSH needs one.`);
      applierName = w.name;
    }
    const before = await configAccessOf(splunk.id);
    const moved = !before || before.serverId !== serverId || before.connectionId !== connId;
    if (before && (before.serverId !== serverId || (before.applier?.id ?? null) !== applierId || before.environment !== environment)) {
      const open = await one("SELECT 1 FROM operations WHERE target_kind = 'splunk' AND resource_id = $1 AND resource_type = $2 AND status = ANY($3)",
        [splunk.id, CONFIG_RESOURCE, ["pending_approval", "queued", "prechecking", "executing", "verifying"]]);
      if (open) throw new ConflictException("A configuration change on this Splunk is still open; wait for it or cancel it before moving the server, apply channel or environment.");
    }
    await query(
      `INSERT INTO splunk_config_access (splunk_connection_id, server_id, reader_connection_id, environment, view_roles, edit_roles, applier_connection_id, enabled, updated_by)
       VALUES ($1, $2, $3, $4, $5, $9, $10, $6, $7)
       ON CONFLICT (splunk_connection_id) DO UPDATE SET server_id = EXCLUDED.server_id, reader_connection_id = EXCLUDED.reader_connection_id,
         environment = EXCLUDED.environment, view_roles = EXCLUDED.view_roles, edit_roles = EXCLUDED.edit_roles,
         applier_connection_id = EXCLUDED.applier_connection_id, enabled = EXCLUDED.enabled,
         updated_by = EXCLUDED.updated_by, updated_at = NOW(),
         last_info = CASE WHEN $8 THEN NULL ELSE splunk_config_access.last_info END,
         last_info_at = CASE WHEN $8 THEN NULL ELSE splunk_config_access.last_info_at END`,
      [splunk.id, serverId, connId, environment, viewRoles, enabled, req.auth.user.id, moved, editRoles, applierId],
    );
    clearCache(splunk.id);
    await audit(req.auth.user, "splunk.config.access", { type: "connection", id: splunk.id },
      { splunk: splunk.name, server: server.name, connection: conn.name, kind: conn.kind, environment, viewRoles, editRoles, applier: applierName, enabled,
        before: before ? { server: before.serverName, connection: before.connectionName, viewRoles: before.viewRoles, editRoles: before.editRoles, applier: before.applier?.name ?? null, enabled: before.enabled } : null },
      clientIp(req));
    return this.summary(splunk.id, req);
  }

  // Remove configuration access to a Splunk from OpsX.
  @Delete(":id/access")
  @Roles("admin")
  async removeAccess(@Param("id") id: string, @Req() req: AuthedRequest) {
    const a = await configAccessOf(uuid(id));
    if (!a) throw new NotFoundException();
    await query("DELETE FROM splunk_config_access WHERE splunk_connection_id = $1", [a.splunkId]);
    clearCache(a.splunkId);
    await audit(req.auth.user, "splunk.config.access_removed", { type: "connection", id: a.splunkId }, { splunk: a.splunkName, server: a.serverName }, clientIp(req));
    return { removed: true };
  }

  /** Asks the reader what it sees (SPLUNK_HOME, version, which locations exist). Admins, or roles that may view. */
  @Post(":id/check")
  @Roles("engineer", "soc_lead", "admin")
  async check(@Param("id") id: string, @Req() req: AuthedRequest) {
    const a = await configAccessOf(uuid(id));
    if (!a) throw new NotFoundException("Configuration access isn't set up for this Splunk.");
    if (req.auth.user.role !== "admin" && !canView(req.auth.user.role, a)) throw new ForbiddenException();
    let info: Record<string, unknown>;
    try {
      info = await runReader(a, "info");
    } catch (e) {
      await audit(req.auth.user, "splunk.config.check", { type: "connection", id: a.splunkId }, { splunk: a.splunkName, ok: false, error: (e as Error).message.slice(0, 300) }, clientIp(req));
      fail(e);
    }
    if (info.opsx_splunkconf !== 1) throw new BadGatewayException("The channel answered, but not as the OpsX configuration reader.");
    await query("UPDATE splunk_config_access SET last_info = $2, last_info_at = NOW() WHERE splunk_connection_id = $1", [a.splunkId, JSON.stringify(info)]);
    await audit(req.auth.user, "splunk.config.check", { type: "connection", id: a.splunkId }, { splunk: a.splunkName, ok: true, home: info.home, version: info.version }, clientIp(req));
    return { info, infoAt: new Date().toISOString() };
  }

  // ---- Reading (roles allowed per Splunk) ----

  /** One folder's entries (names, sizes, times, permissions, whether OpsX may open each). Cached 30 s. */
  @Get(":id/list")
  @Roles("engineer", "soc_lead", "admin")
  async list(@Param("id") id: string, @Query("path") path: string | undefined, @Query("fresh") fresh: string | undefined, @Req() req: AuthedRequest) {
    const a = await mustView(req, id);
    let rel: string;
    try {
      rel = cleanPath(path ?? "");
    } catch (e) {
      fail(e);
    }
    const key = `${a.splunkId}:${rel}`;
    const hit = listCache.get(key);
    if (hit && fresh !== "1" && Date.now() - hit.at < LIST_TTL_MS) return { ...hit.value, cachedAt: new Date(hit.at).toISOString() };
    let v: Record<string, unknown>;
    try {
      v = await runReader(a, "list", { path: rel });
    } catch (e) {
      fail(e);
    }
    if (listCache.size > 500) listCache.clear();
    listCache.set(key, { at: Date.now(), value: v });
    return { ...v, cachedAt: null };
  }

  /** A window of one readable file (secrets already hidden on the server). Logs default to their end. */
  @Get(":id/file")
  @Roles("engineer", "soc_lead", "admin")
  async file(
    @Param("id") id: string,
    @Query("path") path: string | undefined,
    @Query("offset") offset: string | undefined,
    @Query("from") from: string | undefined,
    @Req() req: AuthedRequest,
  ) {
    const a = await mustView(req, id);
    let rel: string;
    try {
      rel = cleanPath(path ?? "");
    } catch (e) {
      fail(e);
    }
    if (!rel) throw new BadRequestException("Pick a file.");
    const off = offset !== undefined ? Math.trunc(Number(offset)) : 0;
    if (!Number.isFinite(off) || off < 0 || off > 2 ** 40) throw new BadRequestException("Bad offset.");
    let v: Record<string, unknown>;
    try {
      v = await runReader(a, "read", from === "end" ? { path: rel, from: "end" } : { path: rel, offset: off });
    } catch (e) {
      fail(e);
    }
    await audit(req.auth.user, "splunk.config.read", { type: "connection", id: a.splunkId },
      { splunk: a.splunkName, server: a.serverName, path: rel, offset: v.offset, end: v.end, hidden: v.hidden ?? 0 }, clientIp(req));
    // Editing: may this file be changed in OpsX, may you propose it, and do you already have a draft?
    const why = editProblem(rel, v as never);
    const draft = await one<{ id: string; updated_at: string }>(
      "SELECT id, updated_at FROM splunk_config_drafts WHERE splunk_connection_id = $1 AND path = $2 AND created_by = $3 AND status = 'draft'",
      [a.splunkId, rel, req.auth.user.id],
    );
    return { ...v, edit: { editable: isEditablePath(rel), why, canEdit: canEdit(req.auth.user.role, a), draft } };
  }

  /** Files and folders whose path contains the text (bounded: 300 hits, 20 s on the server). */
  @Get(":id/find")
  @Roles("engineer", "soc_lead", "admin")
  async find(@Param("id") id: string, @Query("q") q: string | undefined, @Req() req: AuthedRequest) {
    const a = await mustView(req, id);
    const text = String(q ?? "").trim();
    if (text.length < 2 || text.length > 100) throw new BadRequestException("Search needs 2–100 characters.");
    let v: Record<string, unknown>;
    try {
      v = await runReader(a, "find", { q: text });
    } catch (e) {
      fail(e);
    }
    await audit(req.auth.user, "splunk.config.find", { type: "connection", id: a.splunkId }, { splunk: a.splunkName, q: text, hits: Array.isArray(v.hits) ? v.hits.length : 0 }, clientIp(req));
    return v;
  }

  /**
   * What a setting means, from that server's own Splunk spec file (etc/system/README/<conf>.conf.spec). Read once per
   * Splunk and .conf (in windows that fit the channel) and kept for 6 hours. No spec entry = "no explanation", never
   * a guess.
   */
  @Get(":id/explain")
  @Roles("engineer", "soc_lead", "admin")
  async explainSetting(
    @Param("id") id: string,
    @Query("conf") conf: string | undefined,
    @Query("key") key: string | undefined,
    @Query("stanza") stanza: string | undefined,
    @Req() req: AuthedRequest,
  ) {
    const a = await mustView(req, id);
    const c = String(conf ?? "").replace(/\.conf$/, "");
    if (!CONF_NAME.test(c)) throw new BadRequestException("Give a .conf name like inputs or props.");
    const k = String(key ?? "").trim();
    if (!k || k.length > 200 || /[\s=]/.test(k)) throw new BadRequestException("Give one setting name.");
    const s = stanza ? String(stanza).slice(0, 300) : null;
    let entries: SpecEntry[];
    try {
      entries = await specOf(a, c);
    } catch (e) {
      if (e instanceof ConfigError && e.code === "refused" && /no such file/.test(e.message))
        return { conf: c, key: k, stanza: s, entries: [], source: null, note: `This Splunk has no ${c}.conf.spec in etc/system/README (an app may ship its own in its README folder).` };
      fail(e);
    }
    const found = explain(entries, k, s);
    return {
      conf: c, key: k, stanza: s, entries: found, source: `etc/system/README/${c}.conf.spec`,
      note: found.length ? null : `${c}.conf.spec on this Splunk doesn't describe ${k}. It may be an app's own setting or a typo (btool check would flag it).`,
    };
  }

  /**
   * The four layers for one .conf name (optionally one stanza, one app context): Effective (btool --debug, each
   * setting with its source file), On disk facts (each source file's change time), Splunk reports (REST, for one
   * stanza) and Pending (files changed after splunkd's last start; Splunk's own restart messages).
   */
  @Get(":id/effective")
  @Roles("engineer", "soc_lead", "admin")
  async effective(
    @Param("id") id: string,
    @Query("conf") conf: string | undefined,
    @Query("stanza") stanza: string | undefined,
    @Query("app") app: string | undefined,
    @Req() req: AuthedRequest,
  ) {
    const a = await mustView(req, id);
    const c = String(conf ?? "").replace(/\.conf$/, "");
    if (!CONF_NAME.test(c)) throw new BadRequestException("Give a .conf name like inputs or props.");
    const s = stanza ? String(stanza) : null;
    if (s !== null && (!STANZA.test(s) || s.startsWith("-"))) throw new BadRequestException("Not a valid stanza name.");
    const ap = app ? String(app) : null;
    if (ap !== null && !APP_NAME.test(ap)) throw new BadRequestException("Not a valid app name.");
    let b: BtoolAnswer;
    try {
      b = (await runReader(a, "btool", { conf: c, ...(s ? { stanza: s } : {}), ...(ap ? { app: ap } : {}) })) as unknown as BtoolAnswer;
    } catch (e) {
      fail(e);
    }
    const stanzas = effectiveOf(b);
    const [facts, rest, reported, messages] = await Promise.all([
      b.files.length
        ? runReader(a, "stat", { paths: b.files.slice(0, 60) }).then((v) => (v.files as FileFact[]) ?? []).catch((e: Error) => ({ error: e.message }))
        : Promise.resolve([] as FileFact[]),
      readRest(a.splunkId).catch(() => null),
      s && stanzas.length === 1 ? restStanza(a.splunkId, c, s, ap) : Promise.resolve(null),
      restMessages(a.splunkId),
    ]);
    const startup = rest?.startedAt ? Math.floor(Date.parse(rest.startedAt) / 1000) : null;
    // The service as Splunk Control last read it: running, process, start time. Stored, not re-read here.
    const control = await one<{ last_status: Record<string, unknown> | null; last_status_at: string | null }>(
      "SELECT last_status, last_status_at FROM splunk_controls WHERE splunk_connection_id = $1", [a.splunkId]);
    const files = Array.isArray(facts) ? facts : [];
    if (reported?.content && stanzas.length === 1) stanzas[0].settings = compareReported(stanzas[0].settings, reported.content);
    await audit(req.auth.user, "splunk.config.effective", { type: "connection", id: a.splunkId },
      { splunk: a.splunkName, conf: c, stanza: s, app: ap, stanzas: stanzas.length, hidden: b.hidden }, clientIp(req));
    return {
      conf: c,
      stanza: s,
      app: ap,
      partial: b.partial,
      hidden: b.hidden,
      btool: { exit: b.exit, stderr: b.stderr },
      stanzas,
      files,
      filesError: Array.isArray(facts) ? null : facts.error,
      splunkStartedAt: rest?.startedAt ?? null,
      restOk: rest?.ok ?? false,
      splunkVersion: rest?.version ?? null,
      splunkHealth: rest?.health ?? null,
      service: control
        ? {
            controlled: true,
            state: (control.last_status?.state as string | undefined) ?? null,
            pid: (control.last_status?.pid as string | undefined) ?? null,
            since: (control.last_status?.since as string | undefined) ?? null,
            mode: (control.last_status?.mode as string | undefined) ?? null,
            readAt: control.last_status_at,
          }
        : { controlled: false },
      changedSinceStart: changedSinceStart(files, startup),
      restartMessages: messages.messages,
      messagesError: messages.error,
      reported: reported ? { context: reported.context, error: reported.error } : null,
    };
  }
}

const SPEC_TTL_MS = 6 * 3600_000;
const specCache = new Map<string, { at: number; entries: SpecEntry[] }>();
/** The whole spec file, read window by window (each fits SSM's output), parsed and cached. */
async function specOf(a: ConfigAccess, conf: string): Promise<SpecEntry[]> {
  const key = `${a.splunkId}:${conf}`;
  const hit = specCache.get(key);
  if (hit && Date.now() - hit.at < SPEC_TTL_MS) return hit.entries;
  const path = `etc/system/README/${conf}.conf.spec`;
  let text = "";
  let offset = 0;
  for (let i = 0; i < 20; i++) {
    const w = await runReader(a, "read", { path, offset });
    text += String(w.text ?? "");
    const end = Number(w.end ?? 0);
    if (!(end > offset) || end >= Number(w.size ?? 0)) break;
    offset = end;
  }
  const entries = parseSpec(text);
  if (specCache.size > 200) specCache.clear();
  specCache.set(key, { at: Date.now(), entries });
  return entries;
}

function clearCache(splunkId: string) {
  for (const k of listCache.keys()) if (k.startsWith(`${splunkId}:`)) listCache.delete(k);
}

/** What Splunk's REST conf endpoint reports for one stanza (read-only connector token). */
async function restStanza(splunkId: string, conf: string, stanza: string, app: string | null) {
  const t = await loadSplunkTarget(splunkId);
  const context = `nobody/${app ?? "system"}`;
  if (!t) return { context, content: null, error: "The Splunk connection is gone." };
  const path = `/servicesNS/nobody/${encodeURIComponent(app ?? "system")}/configs/conf-${conf}/${encodeURIComponent(stanza)}?output_mode=json`;
  const r = await requestJson(t.target, path, { bearer: t.target.token ?? undefined, limits: { connectMs: 4000, readMs: 10000, retries: 0 } });
  if (!r.ok) return { context, content: null, error: `${r.kind.replace("_", " ")}: ${r.detail}`.slice(0, 300) };
  const content = (r.value as { entry?: Array<{ content?: Record<string, unknown> }> })?.entry?.[0]?.content ?? null;
  return { context, content: content ? restSettings(content) : null, error: content ? null : "Splunk returned no entry for this stanza." };
}

async function restMessages(splunkId: string): Promise<{ messages: string[]; error: string | null }> {
  const t = await loadSplunkTarget(splunkId);
  if (!t) return { messages: [], error: "The Splunk connection is gone." };
  const r = await requestJson(t.target, "/services/messages?output_mode=json&count=50", { bearer: t.target.token ?? undefined, limits: { connectMs: 4000, readMs: 8000, retries: 0 } });
  if (!r.ok) return { messages: [], error: `${r.kind.replace("_", " ")}: ${r.detail}`.slice(0, 300) };
  return { messages: restartMessages(r.value), error: null };
}
