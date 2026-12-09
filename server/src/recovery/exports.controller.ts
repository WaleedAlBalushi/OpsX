import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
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
  Query,
  Req,
  Res,
  UnauthorizedException,
} from "@nestjs/common";
import type { Response } from "express";
import { audit, clientIp } from "../audit";
import { checkPassword } from "../auth/credentials";
import { Public, Roles, type AuthedRequest } from "../auth/guard";
import { one, query } from "../db";
import { normalizeEnv, overrideEnvironments } from "../operations/override";
import { REC_RESTORE } from "../operations/splunkctl-bundle";
import { proofPublicKey } from "../security/proof-signing";
import { uuid } from "../validate";
import { agentOf, runAgent } from "./channel";
import { continueJob as resumeJob, jobOf, recipients, setJob, startExport } from "./jobs";
import { backupStorage, dumpFile, forgetBackup, retrievalScript, usage, verifyInBackground } from "./backup";
import { BACKUP_TYPES, outOfScope, planExport, type BackupType, type ExportOptions } from "./planner";
import { policyCovering } from "./policy-run";
import { ensureS3Store, packagePath, STORE_DIR } from "./store";

// Application backups to S3 (ADR-0016 amendment 4): backups, history, keys and backup policies. Home: Infrastructure ›
// Recovery. One backup = one application, straight from its server to S3 with Restic. Engineers request; a SOC lead or
// admin other than the requester approves (Admin Override only for an admin's own low or medium backup in a permitted
// non-production environment). An approved backup policy is the standing approval for that application's routine runs,
// scheduled or "Back up now"; secrets or downtime need an approval each time. OpsX restores nothing: the backup is the
// engineer's. Downloads, retrieval commands and deletions need the password again. Packages made before S3 (format
// opsx-recovery/1) stay listed, downloadable (OpsX's volume) and deletable; nothing new goes there.

type B = Record<string, unknown> | undefined;
type Obj = Record<string, unknown>;
const ENGINEERS = ["engineer", "soc_lead", "admin"] as const;
const DECIDERS = ["soc_lead", "admin"] as const;

const reasonOf = (b: B) => {
  const r = typeof b?.reason === "string" ? b.reason.trim() : "";
  if (r.length < 5 || r.length > 500) throw new BadRequestException("Say why, in 5 to 500 characters.");
  return r;
};
const strList = (v: unknown, max = 50) => (Array.isArray(v) ? v.map(String).filter(Boolean).slice(0, max) : undefined);

// The one application a job or policy backs up (options.apps = [key]), else NULL (older whole-server exports).
const ONE_APP = (t: string) =>
  `CASE WHEN jsonb_typeof(${t}.options->'apps') = 'array' THEN CASE WHEN jsonb_array_length(${t}.options->'apps') = 1 THEN ${t}.options->'apps'->>0 END END`;

/** The parts that decide a backup's status: the system settings next to an application are extra; a backup of the
 *  system settings alone is decided by them. */
export const partsThatCount = <T extends { adapter?: string }>(cs: T[] | null | undefined): T[] => {
  const all = cs ?? [];
  return all.some((c) => c.adapter !== "linux") ? all.filter((c) => c.adapter !== "linux") : all;
};

/** Verified = the agent's completeness checks all passed and OpsX re-read every file against the signed index (L1).
 *  A package in a server folder can't be re-read by OpsX: complete at most. Older packages have no completeness record. */
export function packageStatus(p: { state: string; integrity_ok: boolean | null; components: Array<{ adapter?: string; complete?: boolean | null }> }):
  "verified" | "complete" | "incomplete" | "damaged" | "unchecked" {
  if (p.integrity_ok === false) return "damaged";
  const comps = partsThatCount(p.components);
  if (p.state !== "complete" || comps.some((c) => c.complete === false)) return "incomplete";
  if (!comps.length || comps.some((c) => c.complete !== true)) return "unchecked";
  return p.integrity_ok === true ? "verified" : "complete";
}

/** Customer isolation: a user limited to some customers sees only their servers' jobs and backups (never OpsX's own). */
export const SCOPE = (col: string, n: number) => `($${n}::uuid[] IS NULL OR ${col} IN (SELECT id FROM servers WHERE customer_id = ANY($${n}::uuid[])))`;
export const scopeParam = (req: AuthedRequest): string[] | null => (req.auth.customers ? [...req.auth.customers] : null);

type Result = { state: "passed" | "failed" | "pending" | "not_done"; detail: string };
/**
 * The six results of a backup (ADR-0026 §5), each on its own: the run finished; the data is stored (in S3); it is complete
 * (every part the plan named, with the reason for each missing one); its integrity is verified (read back, SHA-256); a
 * restore was tested (recorded by an engineer); migration requirements are known. None implies another.
 */
export function resultsOf(p: { state: string; files?: unknown; integrity_ok: boolean | null; integrity_detail?: unknown; components: Array<{ adapter?: string; complete?: boolean | null; name?: string; completeness?: { checks?: Array<{ name: string; ok: boolean; detail: string }> } }>;
  level?: number | null; job_state?: string | null; compatibility?: unknown; repo_id?: unknown; store_kind?: unknown }): Record<"executed" | "stored" | "complete" | "verified" | "restoreTested" | "migrationReady", Result> {
  const comps = partsThatCount(p.components);
  const missing = comps.flatMap((c) => (c.completeness?.checks ?? []).filter((x) => !x.ok).map((x) => `${c.name ?? c.adapter}: ${x.name} — ${x.detail}`));
  const files = Number(p.files ?? 0);
  const compat = (p.compatibility ?? null) as { arch?: string | null; os?: string | null; notes?: string[] } | null;
  return {
    executed: p.job_state === "done" || p.job_state == null ? { state: "passed", detail: "The backup run finished." } : { state: "failed", detail: `The run ended as ${p.job_state}.` },
    stored: files > 0 ? { state: "passed", detail: `${files} file(s) stored${p.repo_id ? " in S3 (Restic snapshots)" : p.store_kind === "opsx" ? " in OpsX's volume (older package)" : ""}.` } : { state: "failed", detail: "No file was stored." },
    complete: p.state === "complete" && !missing.length && comps.every((c) => c.complete !== false)
      ? { state: "passed", detail: "Every part the plan named is in the backup." }
      : { state: "failed", detail: missing.length ? missing.slice(0, 6).join("; ") : "The agent reported the backup incomplete." },
    verified: p.integrity_ok === true ? { state: "passed", detail: String(p.integrity_detail ?? "Read back intact.") }
      : p.integrity_ok === false ? { state: "failed", detail: String(p.integrity_detail ?? "Verification failed.") } : { state: "pending", detail: "Not verified yet (it runs after each backup)." },
    restoreTested: (p.level ?? 0) >= 3 ? { state: "passed", detail: (p.level ?? 0) >= 4 ? "Restored on a test machine and the application checks passed." : "Restored on a test machine." }
      : { state: "not_done", detail: "No restore test recorded: restore it on a separate machine and record the result." },
    migrationReady: compat ? { state: "passed", detail: [compat.arch ? `needs ${compat.arch}` : null, compat.os ? `made on ${compat.os}` : null, ...(compat.notes ?? []).slice(0, 3)].filter(Boolean).join("; ") }
      : { state: "not_done", detail: "Destination requirements weren't recorded with this backup (see the environment manifest)." },
  };
}

async function passwordOk(req: AuthedRequest, b: B): Promise<void> {
  const pw = typeof b?.password === "string" ? b.password : "";
  const u = await one<{ id: string; password_hash: string; locked_until: Date | null }>("SELECT id, password_hash, locked_until FROM users WHERE id = $1", [req.auth.user.id]);
  if (!u || !pw) throw new UnauthorizedException("Enter your password to confirm.");
  const r = await checkPassword(u, pw);
  if (r.result !== "ok") throw new UnauthorizedException(r.result === "locked" ? "Account locked for a while after too many wrong passwords." : "Wrong password.");
}

const optionsOf = (b: B): ExportOptions => {
  const o = (b?.options ?? {}) as Obj;
  const mode = o.splunkMode;
  return {
    apps: strList(o.apps), folders: strList(o.folders), linux: o.linux !== false, exclude: strList(o.exclude, 200), secrets: strList(o.secrets),
    splunkMode: mode === "two-pass" || mode === "live-no-hot" ? mode : "live",
    backupType: BACKUP_TYPES.includes(o.backupType as BackupType) ? (o.backupType as BackupType) : undefined,
    partMiB: typeof o.partMiB === "number" ? o.partMiB : undefined, rateMiB: typeof o.rateMiB === "number" ? o.rateMiB : undefined,
  };
};

/** An admin's own request in a permitted non-production environment, not high risk (ADR-0013): Admin Override. */
async function adminOverride(req: AuthedRequest, serverId: string, risk: string): Promise<boolean> {
  if (req.auth.user.role !== "admin" || risk === "high") return false;
  const env = normalizeEnv((await one<{ environment: string | null }>("SELECT environment FROM servers WHERE id = $1", [serverId]))?.environment);
  return !!env && env !== "production" && (await overrideEnvironments()).includes(env);
}

/** The S3 store, once the backup storage passed its test (ADR-0016 amendment 4); else null. */
async function s3Store(): Promise<{ id: string; name: string } | null> {
  const st = await backupStorage();
  return st ? ensureS3Store(st.bucket) : null;
}

const AGENT_S3 = [0, 4, 1];
const older = (v: unknown, min: number[]) => {
  const p = String(v ?? "0").split(".").map(Number);
  for (let i = 0; i < 3; i++) if ((p[i] ?? 0) !== min[i]) return (p[i] ?? 0) < min[i]!;
  return false;
};

@Controller("recovery")
export class RecoveryExportsController {
  // ---- Recovery keys and the restore tool for older packages ---------------------------------------------------------

  @Get("setup")
  @Roles(...ENGINEERS)
  async setup() {
    const keys = await query("SELECT id, name, public_key, role, created_at, retired_at FROM recovery_keys ORDER BY retired_at NULLS FIRST, role, created_at");
    const k = proofPublicKey();
    return { keys, signingKey: { pem: k.pem, keyId: k.keyId }, s3: (await backupStorage()) ? await usage() : null };
  }

  /** The standalone restore tool, for packages made before backups moved to S3 (format opsx-recovery/1). */
  @Get("tool")
  @Roles(...ENGINEERS)
  tool(@Res() res: Response) {
    res.setHeader("Content-Type", "text/x-python; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="opsx-restore"');
    res.send(REC_RESTORE);
  }

  @Post("keys")
  @Roles("admin")
  async addKey(@Body() b: B, @Req() req: AuthedRequest) {
    const name = String(b?.name ?? "").trim();
    const pub = String(b?.publicKey ?? "").trim();
    const role = b?.role === "break_glass" ? "break_glass" : "primary";
    if (!name || name.length > 80) throw new BadRequestException("Give the key a name (who holds it, where it is kept).");
    if (/^AGE-SECRET-KEY-/i.test(pub)) throw new BadRequestException("That is a PRIVATE key: never paste it into OpsX. Paste the public key (age1…) only, and keep the private one offline.");
    if (!/^age1[0-9a-z]{58}$/.test(pub)) throw new BadRequestException("Paste an age public key: it starts with age1 and has 62 characters (age-keygen prints it).");
    const r = await one<{ id: string }>("INSERT INTO recovery_keys (name, public_key, role, created_by) VALUES ($1, $2, $3, $4) ON CONFLICT (public_key) DO NOTHING RETURNING id", [name, pub, role, req.auth.user.id]);
    if (!r) throw new ConflictException("This key is registered already.");
    await audit(req.auth.user, "recovery.key.added", { type: "recovery_key", id: r.id }, { name, role, fingerprint: pub.slice(0, 16) }, clientIp(req));
    return r;
  }

  @Delete("keys/:id")
  @Roles("admin")
  async retireKey(@Param("id") id: string, @Req() req: AuthedRequest) {
    const k = await one<{ name: string; public_key: string }>("UPDATE recovery_keys SET retired_at = NOW() WHERE id = $1 AND retired_at IS NULL RETURNING name, public_key", [uuid(id)]);
    if (!k) throw new NotFoundException();
    await audit(req.auth.user, "recovery.key.retired", { type: "recovery_key", id }, { name: k.name, note: "older packages still need this key's private part" }, clientIp(req));
    return { retired: true };
  }

  // ---- What a backup of one application would do (the plan, and what blocks it) ----------------------------------------

  private async previewOf(id: string, b: B, req: AuthedRequest) {
    const a = await agentOf(uuid(id));
    if (!a) throw new NotFoundException("The recovery agent isn't set up for this server.");
    if (!a.viewRoles.includes(req.auth.user.role)) throw new ForbiddenException(`Your role can't see recovery details of ${a.serverName}.`);
    const r = await one<{ inventory: Obj | null; agent_info: Obj | null; discovered_at: string | null }>("SELECT inventory, agent_info, discovered_at FROM recovery_agents WHERE server_id = $1", [a.serverId]);
    if (!r?.inventory) throw new ConflictException("Discover this server first: the plan is built from what discovery found.");
    const p = planExport(r.inventory, optionsOf(b));
    const info = r.agent_info ?? {};
    const blockers: string[] = [];
    const scope = outOfScope(p, { roots: info.roots as string[] | undefined, deny: info.deny as string[] | undefined });
    if (scope.length) blockers.push(`Outside what this server's recovery.conf allows: ${scope.slice(0, 5).join(", ")}.`);
    if (!info.exports) blockers.push("Exports aren't enabled on this server yet: run the agent install again with the command OpsX shows (it adds OpsX's signing key).");
    const tools = (info.tools ?? {}) as Record<string, boolean>;
    const missing = ["openssl"].filter((t) => tools[t] === false);
    if (missing.length) blockers.push(`Missing on the server: ${missing.join(", ")} (the installer adds them from the system repositories).`);
    const keys = await recipients();
    if (keys.problem) blockers.push(keys.problem);
    {
      const st = await backupStorage();
      // After the connection command updated the agent, OpsX's copy of its info may be old: ask the agent once more.
      if (older(info.version, AGENT_S3) || !info.sealKey || (st && !(Array.isArray(info.stores) && (info.stores as string[]).includes(`s3:${st.bucket}`)))) {
        const fresh = await runAgent(a, "info").catch(() => null);
        if (fresh?.opsx_recover === 1) {
          Object.assign(info, fresh);
          await query("UPDATE recovery_agents SET agent_info = $2, agent_info_at = NOW() WHERE server_id = $1", [a.serverId, JSON.stringify(fresh)]);
        }
      }
      if (!st) blockers.push("The backup storage isn't connected and tested yet (Recovery › Backup storage).");
      if (older(info.version, AGENT_S3) || !info.sealKey)
        blockers.push(`This server's agent is ${String(info.version ?? "older")}; backups need 0.4.1: run OpsX's connection command once more (Add connection › CloudShell).`);
      else if (st && !(Array.isArray(info.stores) && (info.stores as string[]).includes(`s3:${st.bucket}`)))
        blockers.push(`This server's agent doesn't allow the bucket ${st.bucket} yet: run OpsX's connection command once more (Add connection › CloudShell).`);
    }
    const days = r.discovered_at ? (Date.now() - new Date(r.discovered_at).getTime()) / 86_400_000 : null;
    const warnings = [...p.warnings, ...(keys.warning ? [keys.warning] : []), ...(days !== null && days > 7 ? [`The discovery is ${Math.floor(days)} days old: discover again for current sizes.`] : [])];
    return { agent: a, preview: p, view: { ...p, warnings, blockers, discoveredAt: r.discovered_at, recipients: keys.labels } };
  }

  // ---- Back up one target now (an application, a compose project, a container, a folder, system settings) -----------

  /** Back up one target now. Under an approved policy that covers it, a routine run starts at once (standing approval);
   *  without one, or with secrets or downtime, it waits for a SOC lead or admin. */
  @Post("apps/backup")
  @Roles(...ENGINEERS)
  async backupNow(@Body() b: B, @Req() req: AuthedRequest) {
    const serverId = uuid(String(b?.serverId ?? ""));
    const key = String(b?.appKey ?? b?.target ?? "");
    if (!key || key.length > 600) throw new BadRequestException("Choose what to back up.");
    if (req.auth.customers) {
      const s = await one<{ customer_id: string | null }>("SELECT customer_id FROM servers WHERE id = $1", [serverId]);
      if (!s?.customer_id || !req.auth.customers.has(s.customer_id)) throw new ForbiddenException("This server is outside your customers.");
    }
    const policy = await policyCovering(serverId, key);
    const s3 = await s3Store();
    const type = BACKUP_TYPES.includes(b?.backupType as BackupType) ? (b!.backupType as BackupType) : ((policy?.backup_type as BackupType | undefined) ?? "complete");
    const mode = (b?.options as Obj | undefined)?.splunkMode;
    const opts = { apps: [key], linux: false, backupType: type, ...(mode ? { splunkMode: mode } : {}), ...(policy?.rate_mib ? { rateMiB: policy.rate_mib } : {}) };
    const store = s3;
    const { agent, preview, view } = await this.previewOf(serverId, { options: opts }, req);
    if (view.blockers.length) throw new BadRequestException(view.blockers.join(" "));
    if (!preview.application) throw new BadRequestException("This server has no such target: discover it again.");
    if (await one("SELECT 1 FROM recovery_jobs WHERE server_id = $1 AND state IN ('approved', 'preparing', 'running', 'waiting')", [serverId]))
      throw new ConflictException("A backup is already running or queued on this server: one at a time, so services aren't slowed twice.");
    if (!store) throw new BadRequestException("Connect the backup storage first (Recovery › Backup storage).");
    const override = !(policy && preview.risk !== "high") && (await adminOverride(req, serverId, preview.risk));
    if (override) await passwordOk(req, b);
    const standing = (!!policy && preview.risk !== "high") || override;
    const reason = typeof b?.reason === "string" && b.reason.trim() ? reasonOf(b) : `Back up now: ${preview.application.name}`.slice(0, 500);
    const j = await one<{ id: string }>(
      `INSERT INTO recovery_jobs (kind, server_id, server_name, store_id, options, preview, risk, reason, requested_by, state, decided_by, decided_at, decision_note, policy_id, target_key)
       VALUES ('export', $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) RETURNING id`,
      [agent.serverId, agent.serverName, store.id, JSON.stringify(optionsOf({ options: opts })), JSON.stringify(preview), preview.risk, reason,
        req.auth.user.id, standing ? "approved" : "pending_approval", override ? req.auth.user.id : standing ? policy!.approved_by : null, standing ? new Date() : null,
        override ? "Admin Override: the admin's own backup in a permitted non-production environment" : standing ? `standing approval of the policy ${policy!.name}` : null,
        standing && !override ? policy!.id : null, key]);
    if (override) await query("UPDATE recovery_jobs SET admin_override = true WHERE id = $1", [j!.id]);
    await audit(req.auth.user, "recovery.export.requested", { type: "recovery_job", id: j!.id },
      { server: agent.serverName, target: key, name: preview.application.name, backupType: type, store: s3 ? s3.name : null, risk: preview.risk, policy: policy?.id ?? null, standingApproval: standing && !override, adminOverride: override, reason }, clientIp(req));
    if (standing) void startExport(j!.id);
    return { id: j!.id, risk: preview.risk, started: standing,
      note: override ? "Started (Admin Override, recorded)." : standing ? `Started under the approved policy ${policy!.name}.` : policy ? "This run includes secrets or downtime: a SOC lead or admin approves it." : "No approved policy covers this yet: a SOC lead or admin approves this backup." };
  }

  // ---- Jobs ------------------------------------------------------------------------------------------------------------

  @Get("jobs")
  @Roles(...ENGINEERS)
  async jobs(@Req() req: AuthedRequest, @Query("serverId") serverId?: string, @Query("policyId") policyId?: string) {
    return query(
      `SELECT j.id, j.kind, j.server_id, j.server_name, j.package_id, j.state, j.risk, j.reason, j.progress, j.error, j.requested_at, j.decided_at,
         j.started_at, j.finished_at, j.admin_override, j.schedule_id, j.policy_id, j.target_key, j.attempt, j.retry_of, bp.name AS policy,
         ru.name AS requested_by, du.name AS decided_by, s.name AS store,
         j.preview->'components' AS components, j.preview->>'estimateBytes' AS estimate_bytes, j.preview->>'downtime' AS downtime, j.preview->'application' AS target
       FROM recovery_jobs j LEFT JOIN users ru ON ru.id = j.requested_by LEFT JOIN users du ON du.id = j.decided_by LEFT JOIN recovery_stores s ON s.id = j.store_id
         LEFT JOIN backup_policies bp ON bp.id = j.policy_id
       WHERE ($1::uuid IS NULL OR j.server_id = $1) AND ($2::uuid IS NULL OR j.policy_id = $2) AND ${SCOPE("j.server_id", 3)} ORDER BY j.requested_at DESC LIMIT 300`,
      [serverId ? uuid(serverId) : null, policyId ? uuid(policyId) : null, scopeParam(req)],
    );
  }

  @Get("jobs/:id")
  @Roles(...ENGINEERS)
  async job(@Param("id") id: string, @Req() req: AuthedRequest) {
    const j = await one(
      `SELECT j.*, ru.name AS requested_by_name, du.name AS decided_by_name, s.name AS store_name, s.kind AS store_kind, bp.name AS policy
       FROM recovery_jobs j LEFT JOIN users ru ON ru.id = j.requested_by LEFT JOIN users du ON du.id = j.decided_by LEFT JOIN recovery_stores s ON s.id = j.store_id
         LEFT JOIN backup_policies bp ON bp.id = j.policy_id
       WHERE j.id = $1 AND ${SCOPE("j.server_id", 2)}`, [uuid(id), scopeParam(req)]);
    if (!j) throw new NotFoundException();
    delete (j as Obj).token_hash;
    return j;
  }

  /** A SOC lead or admin other than the requester approves; high risk needs the password again. */
  @Post("jobs/:id/approve")
  @Roles(...DECIDERS)
  async approve(@Param("id") id: string, @Body() b: B, @Req() req: AuthedRequest) {
    const j = await jobOf(uuid(id));
    if (!j) throw new NotFoundException();
    if (j.state !== "pending_approval") throw new ConflictException("This request isn't waiting for a decision.");
    if (j.kind !== "export") throw new ConflictException("OpsX no longer restores: restore from the package itself (its README and APPLICATION.md).");
    let override = false;
    if (j.requested_by === req.auth.user.id) {
      const env = normalizeEnv((await one<{ environment: string }>("SELECT environment FROM servers WHERE id = $1", [j.server_id]))?.environment);
      const allowed = await overrideEnvironments();
      const why = req.auth.user.role !== "admin" ? "Nobody approves their own request: another SOC lead or admin decides."
        : j.risk === "high" ? "High-risk requests (secrets, downtime) always need an independent approver."
        : !env || env === "production" || !allowed.includes(env) ? `Admin Override is only for permitted non-production environments; this server is ${env ?? "of unknown environment"}.`
        : null;
      if (why) throw new ForbiddenException(why);
      override = true;
    }
    if (j.risk === "high" || override) await passwordOk(req, b);
    const note = typeof b?.note === "string" ? b.note.trim().slice(0, 500) : null;
    const done = await one("UPDATE recovery_jobs SET state = 'approved', decided_by = $2, decided_at = NOW(), decision_note = $3, admin_override = $4 WHERE id = $1 AND state = 'pending_approval' RETURNING id",
      [j.id, req.auth.user.id, note, override]);
    if (!done) throw new ConflictException("Someone decided meanwhile.");
    await audit(req.auth.user, `recovery.${j.kind}.${override ? "admin_override" : "approved"}`, { type: "recovery_job", id: j.id }, { server: j.server_name, risk: j.risk, note }, clientIp(req));
    void startExport(j.id);
    return { approved: true, override };
  }

  @Post("jobs/:id/reject")
  @Roles(...DECIDERS)
  async reject(@Param("id") id: string, @Body() b: B, @Req() req: AuthedRequest) {
    const note = reasonOf({ reason: b?.note });
    const j = await one<{ id: string; kind: string; server_name: string }>(
      "UPDATE recovery_jobs SET state = 'rejected', decided_by = $2, decided_at = NOW(), decision_note = $3, finished_at = NOW() WHERE id = $1 AND state = 'pending_approval' RETURNING id, kind, server_name",
      [uuid(id), req.auth.user.id, note]);
    if (!j) throw new ConflictException("This request isn't waiting for a decision.");
    await audit(req.auth.user, `recovery.${j.kind}.rejected`, { type: "recovery_job", id: j.id }, { server: j.server_name, note }, clientIp(req));
    return { rejected: true };
  }

  @Post("jobs/:id/cancel")
  @Roles(...ENGINEERS)
  async cancel(@Param("id") id: string, @Req() req: AuthedRequest) {
    const j = await jobOf(uuid(id));
    if (!j) throw new NotFoundException();
    if (j.state === "pending_approval" || j.state === "approved") {
      await setJob(j.id, { state: "cancelled", finished_at: new Date() });
    } else if (["preparing", "running", "waiting", "interrupted"].includes(j.state)) {
      const a = j.server_id ? await agentOf(j.server_id) : null;
      if (a) {
        await runAgent(a, "cancel", { job: j.id }).catch(() => undefined);
        // Its folder on the server holds the decrypted session and password: removed once the agent has stopped.
        setTimeout(() => void runAgent(a, "cleanup", { job: j.id }).catch(() => undefined), 60_000);
      }
      await setJob(j.id, { state: "cancelled", finished_at: new Date() });
    } else throw new ConflictException("This job has already ended.");
    await audit(req.auth.user, `recovery.${j.kind}.cancelled`, { type: "recovery_job", id: j.id }, { server: j.server_name }, clientIp(req));
    return { cancelled: true };
  }

  /** Resumes an interrupted backup with a fresh S3 session: what reached S3 already isn't sent again. */
  @Post("jobs/:id/continue")
  @Roles(...ENGINEERS)
  async continueJob(@Param("id") id: string, @Req() req: AuthedRequest) {
    const j = await jobOf(uuid(id));
    if (!j || j.kind !== "export" || j.state !== "interrupted" || !j.server_id) throw new ConflictException("Only an interrupted backup continues; back up again after a failure.");
    const a = await agentOf(j.server_id);
    if (!a) throw new ConflictException("The recovery agent isn't set up any more.");
    await resumeJob(j, a).catch((e: unknown) => { throw new ConflictException(`Not continued: ${(e as Error).message}`); });
    await audit(req.auth.user, `recovery.${j.kind}.continued`, { type: "recovery_job", id: j.id }, { server: j.server_name, from: j.state }, clientIp(req));
    return { continued: true };
  }

  // ---- Packages --------------------------------------------------------------------------------------------------------

  @Get("packages")
  @Roles(...ENGINEERS)
  async packages(@Req() req: AuthedRequest, @Query("serverId") serverId?: string) {
    const rows = await query<Obj & { state: string; integrity_ok: boolean | null; components: Array<{ adapter?: string; complete?: boolean | null }>; level: number | null; job_state: string | null }>(
      `SELECT p.id, p.name, p.server_id, p.server_name, p.state, p.bytes, p.files, p.components, p.created_at, p.integrity_at, p.integrity_ok,
         p.integrity_detail, p.held, p.deleted_at, p.key_fingerprints, s.name AS store, s.kind AS store_kind, s.off_site, s.folder, COALESCE(p.target_key, ${ONE_APP("j")}) AS app_key,
         p.encrypted, p.expires_at, p.downloaded_at, p.repo_id, p.data_added, p.backup_type, p.duration_seconds, p.policy_id, bp.name AS policy, j.state AS job_state,
         j.preview->'compatibility' AS compatibility,
         (SELECT max(level) FROM recovery_tests t WHERE t.package_id = p.id AND t.summary <> 'failed') AS level,
         (SELECT json_build_object('level', t.level, 'summary', t.summary, 'at', t.created_at, 'via', t.via, 'destination', t.destination)
            FROM recovery_tests t WHERE t.package_id = p.id ORDER BY t.created_at DESC LIMIT 1) AS last_test
       FROM recovery_packages p LEFT JOIN recovery_stores s ON s.id = p.store_id LEFT JOIN recovery_jobs j ON j.id = p.job_id LEFT JOIN backup_policies bp ON bp.id = p.policy_id
       WHERE ($1::uuid IS NULL OR p.server_id = $1) AND ${SCOPE("p.server_id", 2)} ORDER BY p.created_at DESC LIMIT 300`,
      [serverId ? uuid(serverId) : null, scopeParam(req)],
    );
    return rows.map((r) => ({ ...r, status: packageStatus(r), results: resultsOf(r) }));
  }

  @Get("packages/:id")
  @Roles(...ENGINEERS)
  async pkg(@Param("id") id: string, @Req() req: AuthedRequest) {
    const p = await one<Obj & { state: string; integrity_ok: boolean | null; components: Array<{ adapter?: string; complete?: boolean | null }>; level: number | null; job_state: string | null }>(
      `SELECT p.*, s.name AS store, s.kind AS store_kind, s.off_site, s.folder, j.state AS job_state, j.preview->'compatibility' AS compatibility, j.error AS job_error,
         (SELECT max(level) FROM recovery_tests t WHERE t.package_id = p.id AND t.summary <> 'failed') AS level
       FROM recovery_packages p LEFT JOIN recovery_stores s ON s.id = p.store_id LEFT JOIN recovery_jobs j ON j.id = p.job_id
       WHERE p.id = $1 AND ${SCOPE("p.server_id", 2)}`, [uuid(id), scopeParam(req)]);
    if (!p) throw new NotFoundException();
    const tests = await query(
      `SELECT t.id, t.level, t.summary, t.destination, t.via, t.created_at, u.name AS imported_by, t.report FROM recovery_tests t LEFT JOIN users u ON u.id = t.imported_by
       WHERE t.package_id = $1 ORDER BY t.created_at DESC`, [p.id]);
    return { ...p, tests, results: resultsOf(p), signingKey: proofPublicKey() };
  }

  /** Records a restore test an engineer did on a separate machine (OpsX restores nothing itself): the "restore tested" result. */
  @Post("packages/:id/restore-tests")
  @Roles(...ENGINEERS)
  async restoreTest(@Param("id") id: string, @Body() b: B, @Req() req: AuthedRequest) {
    const p = await one<{ id: string; name: string }>(`SELECT id, name FROM recovery_packages p WHERE id = $1 AND deleted_at IS NULL AND ${SCOPE("p.server_id", 2)}`, [uuid(id), scopeParam(req)]);
    if (!p) throw new NotFoundException();
    const summary = ["recovered", "partially_recovered", "failed"].includes(String(b?.summary)) ? String(b!.summary) : null;
    const destination = typeof b?.destination === "string" ? b.destination.trim().slice(0, 200) : "";
    const evidence = typeof b?.evidence === "string" ? b.evidence.trim().slice(0, 4000) : "";
    if (!summary || destination.length < 3 || evidence.length < 10) throw new BadRequestException("Say the result, where you restored (a separate test machine) and what you checked (at least 10 characters).");
    const checks = Array.isArray(b?.checks) ? (b!.checks as Array<{ name?: unknown; ok?: unknown }>).slice(0, 50).map((c) => ({ name: String(c.name ?? "").slice(0, 200), ok: c.ok === true })) : [];
    const level = summary === "recovered" && checks.length && checks.every((c) => c.ok) ? 4 : summary === "failed" ? 2 : 3;
    const t = await one<{ id: string }>(
      "INSERT INTO recovery_tests (package_id, level, summary, destination, report, via, imported_by) VALUES ($1, $2, $3, $4, $5, 'import', $6) RETURNING id",
      [p.id, level, summary, destination, JSON.stringify({ summary, destination, evidence, checks, recordedBy: req.auth.user.username }), req.auth.user.id]);
    await audit(req.auth.user, "recovery.package.restore_tested", { type: "recovery_package", id: p.id }, { package: p.name, summary, level, destination }, clientIp(req));
    return { id: t!.id, level };
  }

  /** The files of a backup in S3 (each one Restic snapshot), for downloads one by one. */
  @Get("packages/:id/files")
  @Roles(...ENGINEERS)
  async files(@Param("id") id: string) {
    const p = await one<{ index: { files?: Array<{ name: string; bytes: number; sha256: string; snapshot?: string }> } }>("SELECT index FROM recovery_packages WHERE id = $1 AND deleted_at IS NULL", [uuid(id)]);
    if (!p) throw new NotFoundException();
    return (p.index.files ?? []).filter((f) => f.snapshot).map((f) => ({ name: f.name, bytes: f.bytes, sha256: f.sha256, snapshot: f.snapshot!.slice(0, 8) }));
  }

  /** A command that fetches the backup onto another machine straight from S3 (one-hour read-only session), after the password. */
  @Post("packages/:id/retrieve")
  @Roles(...DECIDERS)
  async retrieve(@Param("id") id: string, @Body() b: B, @Req() req: AuthedRequest) {
    const p = await one<{ id: string; name: string; server_id: string | null; repo_id: string | null }>("SELECT id, name, server_id, repo_id FROM recovery_packages WHERE id = $1 AND deleted_at IS NULL", [uuid(id)]);
    if (!p) throw new NotFoundException();
    if (!p.repo_id) throw new ConflictException("Only a backup in S3 has a retrieval command; download this package instead.");
    const a = p.server_id ? await agentOf(p.server_id) : null;
    if (a && !a.downloadRoles.includes(req.auth.user.role)) throw new ForbiddenException("Your role may not retrieve this server's backups.");
    await passwordOk(req, b);
    const os = b?.os === "windows" ? "windows" : "linux";
    const r = await retrievalScript(p.id, os);
    if (!r) throw new ConflictException("The backup storage or this backup's repository isn't available.");
    await audit(req.auth.user, "backup.retrieval_command", { type: "recovery_package", id: p.id }, { package: p.name, os, files: r.files, sessionUntil: r.expires ?? null }, clientIp(req));
    return { script: r.script, expires: r.expires, os };
  }

  @Post("packages/:id/verify")
  @Roles(...ENGINEERS)
  async verifyPkg(@Param("id") id: string, @Req() req: AuthedRequest) {
    const p = await one<{ id: string; name: string; index: Obj; store_kind: string }>(
      "SELECT p.id, p.name, p.index, s.kind AS store_kind FROM recovery_packages p JOIN recovery_stores s ON s.id = p.store_id WHERE p.id = $1 AND p.deleted_at IS NULL", [uuid(id)]);
    if (!p) throw new NotFoundException();
    if (p.store_kind === "s3") {
      const started = verifyInBackground(p.id, req.auth.user.username);
      await audit(req.auth.user, "recovery.package.verify_requested", { type: "recovery_package", id: p.id }, { package: p.name }, clientIp(req));
      return { ok: null, started, detail: started ? "Reading every file back from S3 and comparing its SHA-256; the result shows here when done." : "A check of this backup runs already." };
    }
    if (p.store_kind !== "opsx") throw new ConflictException("This package is in a folder on the server: check it there with opsx-restore verify.");
    const { checkIntegrity } = await import("./store");
    const r = await checkIntegrity(p.name, p.index as { files?: Array<{ name: string; bytes: number; sha256: string }> });
    await query("UPDATE recovery_packages SET integrity_at = NOW(), integrity_ok = $2, integrity_detail = $3 WHERE id = $1", [p.id, r.ok, r.detail]);
    await audit(req.auth.user, "recovery.package.verified", { type: "recovery_package", id: p.id }, { package: p.name, ok: r.ok, detail: r.detail }, clientIp(req));
    return r;
  }

  @Post("packages/:id/hold")
  @Roles(...DECIDERS)
  async hold(@Param("id") id: string, @Body() b: B, @Req() req: AuthedRequest) {
    const held = b?.held !== false;
    const p = await one<{ name: string }>("UPDATE recovery_packages SET held = $2 WHERE id = $1 RETURNING name", [uuid(id), held]);
    if (!p) throw new NotFoundException();
    await audit(req.auth.user, held ? "recovery.package.held" : "recovery.package.released", { type: "recovery_package", id }, { package: p.name }, clientIp(req));
    return { held };
  }

  /** A download link valid for 10 minutes, after the password again (SOC lead or admin, and the server's download roles). */
  @Post("packages/:id/download")
  @Roles(...DECIDERS)
  async download(@Param("id") id: string, @Body() b: B, @Req() req: AuthedRequest) {
    const p = await one<{ id: string; name: string; server_id: string | null; store_kind: string; deleted_at: string | null }>(
      "SELECT p.id, p.name, p.server_id, s.kind AS store_kind, p.deleted_at FROM recovery_packages p JOIN recovery_stores s ON s.id = p.store_id WHERE p.id = $1", [uuid(id)]);
    if (!p || p.deleted_at) throw new NotFoundException();
    if (p.store_kind !== "opsx" && p.store_kind !== "s3") throw new ConflictException("This package is in a folder on its server, not in OpsX: copy it from there.");
    const a = p.server_id ? await agentOf(p.server_id) : null;
    if (a && !a.downloadRoles.includes(req.auth.user.role)) throw new ForbiddenException("Your role may not download this server's packages.");
    await passwordOk(req, b);
    const token = randomBytes(24).toString("base64url");
    if (p.store_kind === "s3") {
      // One file of an S3 backup, streamed from S3 when the link is opened (nothing is kept in OpsX).
      const file = String(b?.file ?? "");
      if (!(await this.files(p.id)).some((f) => f.name === file)) throw new BadRequestException("Choose a file of this backup.");
      DOWNLOADS.set(token, { pkg: p.name, id: p.id, user: req.auth.user.id, until: Date.now() + 10 * 60_000, file });
      await audit(req.auth.user, "recovery.package.download_link", { type: "recovery_package", id: p.id }, { package: p.name, file, expires: "10 minutes" }, clientIp(req));
      return { url: `/api/recovery/downloads/${token}`, expiresInSeconds: 600, file };
    }
    DOWNLOADS.set(token, { pkg: p.name, id: p.id, user: req.auth.user.id, until: Date.now() + 10 * 60_000 });
    await audit(req.auth.user, "recovery.package.download_link", { type: "recovery_package", id: p.id }, { package: p.name, expires: "10 minutes" }, clientIp(req));
    return { url: `/api/recovery/downloads/${token}`, expiresInSeconds: 600, file: `${p.name}.tar` };
  }

  @Post("packages/:id/delete")
  @Roles("admin")
  async deletePkg(@Param("id") id: string, @Body() b: B, @Req() req: AuthedRequest) {
    const p = await one<{ id: string; name: string; held: boolean; store_kind: string; deleted_at: string | null }>(
      "SELECT p.id, p.name, p.held, s.kind AS store_kind, p.deleted_at FROM recovery_packages p JOIN recovery_stores s ON s.id = p.store_id WHERE p.id = $1", [uuid(id)]);
    if (!p || p.deleted_at) throw new NotFoundException();
    if (p.held) throw new ConflictException("This package is on hold (kept for a test or an incident): release it first.");
    await passwordOk(req, b);
    let forgotten: number | null = null;
    if (p.store_kind === "opsx") {
      const { removePackage } = await import("./store");
      await removePackage(p.name);
    } else if (p.store_kind === "s3") {
      const repo = await one<{ repo_id: string | null }>("SELECT repo_id FROM recovery_packages WHERE id = $1", [p.id]);
      if (repo?.repo_id) forgotten = await forgetBackup(repo.repo_id, p.id).catch((e: unknown) => { throw new ConflictException(`Not deleted: ${(e as Error).message}`); });
    }
    await query("UPDATE recovery_packages SET deleted_at = NOW(), deleted_by = $2 WHERE id = $1", [p.id, req.auth.user.id]);
    await audit(req.auth.user, "recovery.package.deleted", { type: "recovery_package", id: p.id },
      { package: p.name, files: p.store_kind === "opsx" ? "removed" : p.store_kind === "s3" ? `${forgotten ?? 0} Restic snapshot(s) forgotten; the data goes at the next prune` : "still in the server's folder" }, clientIp(req));
    return { deleted: true };
  }
}

const DOWNLOADS = new Map<string, { pkg: string; id: string; user: string; until: number; file?: string }>();

// Downloads by a one-use link (10 minutes): a file of a backup in S3, or an older package in OpsX's volume.
@Controller("recovery")
export class RecoveryTransferController {
  /** The package as one tar file (its encrypted parts, index, README and the restore tool). */
  @Get("downloads/:token")
  @Public()
  async downloadFile(@Param("token") token: string, @Res() res: Response) {
    const d = DOWNLOADS.get(token);
    if (!d || d.until < Date.now()) {
      DOWNLOADS.delete(token);
      throw new NotFoundException("This download link expired: ask for a new one in OpsX.");
    }
    DOWNLOADS.delete(token); // one use
    if (d.file) {
      const got = await dumpFile(d.id, d.file);
      if (!got) throw new NotFoundException("The backup or its storage is gone.");
      res.setHeader("Content-Type", "application/octet-stream");
      res.setHeader("Content-Length", String(got.file.bytes));
      res.setHeader("Content-Disposition", `attachment; filename="${d.file.replace(/[^A-Za-z0-9._-]/g, "_")}"`);
      got.proc.stdout.pipe(res);
      got.proc.on("close", (code) => {
        void audit({ system: "recovery" }, code === 0 ? "recovery.package.downloaded" : "recovery.package.download_failed", { type: "recovery_package", id: d.id }, { package: d.pkg, file: d.file, by: d.user });
      });
      return;
    }
    packagePath(d.pkg);
    res.setHeader("Content-Type", "application/x-tar");
    res.setHeader("Content-Disposition", `attachment; filename="${d.pkg}.tar"`);
    const tar = spawn("tar", ["-cf", "-", "-C", STORE_DIR, d.pkg], { stdio: ["ignore", "pipe", "ignore"] });
    tar.stdout.pipe(res);
    tar.on("close", (code) => {
      if (code === 0)
        void query("UPDATE recovery_packages SET downloaded_at = COALESCE(downloaded_at, NOW()), expires_at = LEAST(expires_at, NOW() + INTERVAL '24 hours') WHERE id = $1", [d.id]).catch(() => undefined);
      void audit({ system: "recovery" }, code === 0 ? "recovery.package.downloaded" : "recovery.package.download_failed", { type: "recovery_package", id: d.id }, { package: d.pkg, by: d.user });
    });
  }
}
