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
  Req,
} from "@nestjs/common";
import { audit, clientIp } from "../audit";
import { Roles, type AuthedRequest } from "../auth/guard";
import { one, query } from "../db";
import { decide } from "../operations/policy";
import { paused, policies } from "../operations/store";
import { text, uuid } from "../validate";
import { runReader, type ConfigAccess } from "./channel";
import {
  CONFIG_ACTION,
  CONFIG_RESOURCE,
  configRisk,
  diffSummary,
  editProblem,
  isEditablePath,
  lint,
  secretLines,
  sha256,
  type ConfigActionDef,
} from "./change";
import { canEdit, fail, mustView } from "./config.controller";
import { cleanPath, ConfigError } from "./protocol";

// Splunk configuration changes API. Drafts are OpsX-only (saving never touches the
// server). Requesting turns a draft into an operation: always approved by someone else (or an Admin Override where
// ADR-0013 permits), executed only by the operator through the separate apply channel, read back, audited.
// Rollback is a second operation that puts the server-side backup back.

type B = Record<string, unknown> | undefined;
const ENGINEERS = ["engineer", "soc_lead", "admin"] as const;
const OPEN_OPS = ["pending_approval", "queued", "prechecking", "executing", "verifying"];

interface Draft {
  id: string;
  splunk_connection_id: string;
  path: string;
  base_sha: string;
  base_text: string;
  content: string;
  note: string;
  status: "draft" | "requested" | "discarded";
  operation_id: string | null;
  created_by: string;
  author: string;
  created_at: string;
  updated_at: string;
  op_status: string | null;
  op_number: number | null;
}
const DRAFT = `SELECT d.*, u.name AS author, o.status AS op_status, o.number AS op_number
  FROM splunk_config_drafts d JOIN users u ON u.id = d.created_by LEFT JOIN operations o ON o.id = d.operation_id`;

export const configCtx = (a: Pick<ConfigAccess, "customerId" | "environment">, role: string, d: ConfigActionDef) => ({
  role,
  action: d.id,
  account_ref: "",
  region: "",
  customer_id: a.customerId,
  resource_type: CONFIG_RESOURCE,
  environment: a.environment,
  risk: configRisk(d, a.environment),
});

async function mustEdit(req: AuthedRequest, id: string): Promise<ConfigAccess> {
  const a = await mustView(req, id);
  if (!a.applier) throw new ConflictException("Editing isn't set up for this Splunk: an admin picks an apply channel in Configuration › Access.");
  if (!canEdit(req.auth.user.role, a)) throw new ForbiddenException(`Your role can't propose changes on ${a.splunkName}. An admin allows roles in Configuration › Access.`);
  return a;
}

async function draftOf(a: ConfigAccess, draftId: string): Promise<Draft> {
  const d = await one<Draft>(`${DRAFT} WHERE d.id = $1 AND d.splunk_connection_id = $2`, [uuid(draftId), a.splunkId]);
  if (!d) throw new NotFoundException("No such draft.");
  return d;
}

/** The whole file as the server has it now (or absent), for a new draft or a freshness check. */
async function currentFile(a: ConfigAccess, path: string): Promise<{ sha: string; text: string; problem: string | null }> {
  try {
    const v = await runReader(a, "read", { path, offset: 0 });
    return { sha: String(v.sha256 ?? ""), text: String(v.text ?? ""), problem: editProblem(path, v as never) };
  } catch (e) {
    if (e instanceof ConfigError && e.code === "refused" && /no such file/.test(e.message)) return { sha: "absent", text: "", problem: editProblem(path, null) };
    fail(e);
  }
}

async function changeProblem(env: string, changeRef: string | null): Promise<string | null> {
  if (env !== "production") return null;
  if (!changeRef) return "Production: link the approved change request this belongs to.";
  const c = await one<{ status: string }>("SELECT status FROM change_requests WHERE id = $1", [changeRef]);
  if (!c) return "The linked change request doesn't exist.";
  return ["approved", "scheduled"].includes(c.status) ? null : `Production: the linked change request is ${c.status}; it must be approved or scheduled.`;
}

const pinned = (a: ConfigAccess) => ({ server_id: a.serverId, applier_id: a.applier?.id ?? null, reader_id: a.connectionId, environment: a.environment });

@Controller("splunk/config")
export class SplunkConfigChangeController {
  // ---- Drafts (OpsX only) ----

  // The drafts of configuration changes for one Splunk.
  @Get(":id/drafts")
  @Roles(...ENGINEERS)
  async drafts(@Param("id") id: string, @Req() req: AuthedRequest) {
    const a = await mustView(req, id);
    const rows = await query<Draft>(`${DRAFT} WHERE d.splunk_connection_id = $1 AND d.status <> 'discarded' ORDER BY d.updated_at DESC LIMIT 100`, [a.splunkId]);
    return {
      canEdit: canEdit(req.auth.user.role, a),
      drafts: rows.map(({ base_text: _b, content, ...d }) => ({ ...d, ...diffCounts(_b, content), mine: d.created_by === req.auth.user.id })),
    };
  }

  // One draft with the file it is based on.
  @Get(":id/drafts/:draftId")
  @Roles(...ENGINEERS)
  async draft(@Param("id") id: string, @Param("draftId") draftId: string, @Req() req: AuthedRequest) {
    const a = await mustView(req, id);
    const d = await draftOf(a, draftId);
    return { ...d, mine: d.created_by === req.auth.user.id, canEdit: canEdit(req.auth.user.role, a) };
  }

  /** Starts a draft from what the server has now (OpsX reads it itself; the browser's copy is never trusted). */
  @Post(":id/drafts")
  @Roles(...ENGINEERS)
  async start(@Param("id") id: string, @Body() b: B, @Req() req: AuthedRequest) {
    const a = await mustEdit(req, id);
    let path: string;
    try {
      path = cleanPath(b?.path);
    } catch (e) {
      fail(e);
    }
    if (!isEditablePath(path)) throw new BadRequestException(editProblem(path, null) ?? "Not editable.");
    const open = await one<{ id: string }>("SELECT id FROM splunk_config_drafts WHERE splunk_connection_id = $1 AND path = $2 AND created_by = $3 AND status = 'draft'",
      [a.splunkId, path, req.auth.user.id]);
    if (open) return this.draft(a.splunkId, open.id, req);
    const cur = await currentFile(a, path);
    if (cur.problem) throw new BadRequestException(cur.problem);
    const row = await one<{ id: string }>(
      "INSERT INTO splunk_config_drafts (splunk_connection_id, path, base_sha, base_text, content, created_by) VALUES ($1, $2, $3, $4, $4, $5) RETURNING id",
      [a.splunkId, path, cur.sha, cur.text, req.auth.user.id],
    );
    await audit(req.auth.user, "splunk.config.draft_started", { type: "connection", id: a.splunkId }, { splunk: a.splunkName, path, base: cur.sha.slice(0, 12), new_file: cur.sha === "absent" }, clientIp(req));
    return this.draft(a.splunkId, row!.id, req);
  }

  // Save a draft. A draft that holds a secret is refused.
  @Put(":id/drafts/:draftId")
  @Roles(...ENGINEERS)
  async save(@Param("id") id: string, @Param("draftId") draftId: string, @Body() b: B, @Req() req: AuthedRequest) {
    const a = await mustEdit(req, id);
    const d = await draftOf(a, draftId);
    if (d.created_by !== req.auth.user.id) throw new ForbiddenException("Only the author edits a draft.");
    if (d.status !== "draft") throw new ConflictException("This draft was already requested or discarded.");
    const content = typeof b?.content === "string" ? b.content : d.content;
    if (Buffer.byteLength(content, "utf8") > 512 * 1024) throw new BadRequestException("The file is larger than 512 KB.");
    const secrets = secretLines(content);
    if (secrets.length)
      throw new BadRequestException(`Line ${secrets[0]}: passwords, keys and tokens can't be saved in OpsX. Remove the value and set it on the server.`);
    const note = text(b, "note", { optional: true, max: 1000 }) ?? d.note;
    await query("UPDATE splunk_config_drafts SET content = $2, note = $3, updated_at = NOW() WHERE id = $1", [d.id, content, note]);
    return { saved: true, updated_at: new Date().toISOString(), ...diffCounts(d.base_text, content) };
  }

  // Discard a draft.
  @Delete(":id/drafts/:draftId")
  @Roles(...ENGINEERS)
  async discard(@Param("id") id: string, @Param("draftId") draftId: string, @Req() req: AuthedRequest) {
    const a = await mustView(req, id);
    const d = await draftOf(a, draftId);
    const lead = ["soc_lead", "admin"].includes(req.auth.user.role);
    if (d.created_by !== req.auth.user.id && !lead) throw new ForbiddenException("Only the author (or a SOC lead or admin) discards a draft.");
    if (d.status !== "draft") throw new ConflictException("Only an open draft can be discarded; a requested change is cancelled in its operation.");
    await query("UPDATE splunk_config_drafts SET status = 'discarded', updated_at = NOW() WHERE id = $1", [d.id]);
    await audit(req.auth.user, "splunk.config.draft_discarded", { type: "connection", id: a.splunkId }, { splunk: a.splunkName, path: d.path, author: d.author }, clientIp(req));
    return { discarded: true };
  }

  /** Everything an engineer needs before requesting: lint, whether the file moved, btool check today, the diff, the policy. */
  @Post(":id/drafts/:draftId/validate")
  @Roles(...ENGINEERS)
  async validate(@Param("id") id: string, @Param("draftId") draftId: string, @Req() req: AuthedRequest) {
    const a = await mustView(req, id);
    const d = await draftOf(a, draftId);
    return this.preview(a, d, req.auth.user.role, true);
  }

  private async preview(a: ConfigAccess, d: Draft, role: string, withCheck: boolean) {
    const def = CONFIG_ACTION.get("splunk.config.apply")!;
    const cur = await currentFile(a, d.path);
    const stale = cur.sha !== d.base_sha;
    const l = lint(d.content);
    let check: { lines: string[] } | { error: string } | null = null;
    if (withCheck && cur.sha !== "absent") {
      try {
        const r = await runReader(a, "check", { path: d.path });
        check = { lines: Array.isArray(r.lines) ? r.lines.map(String) : [] };
      } catch (e) {
        check = { error: (e as Error).message };
      }
    }
    const diff = diffSummary(cur.sha === d.base_sha ? d.base_text : cur.text, d.content);
    const policy = decide(await policies(), configCtx(a, role, def));
    const problems = [
      ...l.errors,
      ...(cur.problem ? [cur.problem] : []),
      ...(stale ? ["The file changed on the server since this draft started. Start a new draft from the current file (your text stays here to copy)."] : []),
      ...(diff.added === 0 && diff.removed === 0 ? ["Nothing would change."] : []),
      ...(policy.decision === "deny" ? [policy.reason] : []),
    ];
    return {
      path: d.path,
      newFile: d.base_sha === "absent",
      stale,
      currentSha: cur.sha,
      lint: l,
      check,
      diff,
      risk: configRisk(def, a.environment),
      environment: a.environment,
      needsChange: a.environment === "production",
      policy,
      problems,
      restartNote: "Splunk loads most configuration changes only after a reload or restart. OpsX writes the file and verifies it; it doesn't restart Splunk (that is a separate Splunk Control operation).",
    };
  }

  /** Turns a draft into an operation (approval → operator → read back). */
  @Post(":id/drafts/:draftId/request")
  @Roles(...ENGINEERS)
  async request(@Param("id") id: string, @Param("draftId") draftId: string, @Body() b: B, @Req() req: AuthedRequest) {
    const key = uuid(String(b?.idempotencyKey ?? ""));
    const existing = await one<{ id: string; requested_by: string; number: number; status: string }>("SELECT id, requested_by, number, status FROM operations WHERE idempotency_key = $1", [key]);
    if (existing) {
      if (existing.requested_by !== req.auth.user.id) throw new ConflictException("This request key is already used.");
      return { id: existing.id, number: existing.number, status: existing.status };
    }
    const a = await mustEdit(req, id);
    const d = await draftOf(a, draftId);
    if (d.created_by !== req.auth.user.id) throw new ForbiddenException("Only the author requests a draft.");
    if (d.status !== "draft") throw new ConflictException("This draft was already requested or discarded.");
    if (await paused()) throw new BadRequestException("Operations are paused by an admin. Nothing new can be requested.");
    const busy = await one<{ number: number }>("SELECT number FROM operations WHERE target_kind = 'splunk' AND resource_id = $1 AND status = ANY($2) LIMIT 1", [a.splunkId, OPEN_OPS]);
    if (busy) throw new ConflictException(`Operation ${busy.number} on this Splunk is still open; wait for it or cancel it.`);
    const p = await this.preview(a, d, req.auth.user.role, false);
    if (p.problems.length) throw new BadRequestException(p.problems[0]);
    const changeRef = b?.changeRef ? uuid(String(b.changeRef)) : null;
    const cp = await changeProblem(a.environment, changeRef);
    if (cp) throw new BadRequestException(cp);
    if (changeRef && !(await one("SELECT 1 FROM change_requests WHERE id = $1", [changeRef]))) throw new BadRequestException("The linked change request doesn't exist.");
    const note = text(b, "note", { optional: true, max: 1000 }) ?? (d.note || null);
    const def = CONFIG_ACTION.get("splunk.config.apply")!;
    return this.createOperation(req, a, def, {
      name: `${d.path} on ${a.splunkName}`,
      input: { path: d.path, sha: sha256(d.content), content: d.content, draft_id: d.id, ...pinned(a) },
      preview: {
        target: { splunk: a.splunkName, server: a.serverName, environment: a.environment, path: d.path, customer: a.customer },
        changes: [
          { field: "file", from: d.base_sha === "absent" ? "(new file)" : `${d.path} (${d.base_sha.slice(0, 12)})`, to: `${d.path} (${sha256(d.content).slice(0, 12)})` },
          { field: "lines", from: `${p.diff.removed ?? "?"} removed`, to: `${p.diff.added ?? "?"} added` },
        ],
        warnings: [p.restartNote, ...p.lint.warnings.slice(0, 10).map((w) => (w.line ? `Line ${w.line}: ${w.message}` : w.message))],
        fileDiff: p.diff,
        policy: p.policy,
      },
      stateHash: d.base_sha,
      policy: p.policy,
      note,
      changeRef,
      key,
      auditExtra: { path: d.path, before: d.base_sha.slice(0, 12), after: sha256(d.content).slice(0, 12), added: p.diff.added, removed: p.diff.removed, draft_id: d.id },
      onCreated: async (opId) => {
        await query("UPDATE splunk_config_drafts SET status = 'requested', operation_id = $2, updated_at = NOW() WHERE id = $1", [d.id, opId]);
      },
    });
  }

  // ---- Changes and rollback ----

  /** Configuration changes on this Splunk (newest first), with whether each can be rolled back now. */
  @Get(":id/changes")
  @Roles(...ENGINEERS)
  async changes(@Param("id") id: string, @Req() req: AuthedRequest) {
    const a = await mustView(req, id);
    const rows = await query<{
      id: string; number: number; action: string; status: string; risk: string; requested_at: string; finished_at: string | null; error: string | null;
      requester: string; requested_by: string; path: string; result: Record<string, unknown>; approvals: number; approvals_needed: number; overridden: boolean;
      rolled_back_by: number | null;
    }>(
      `SELECT o.id, o.number, o.action, o.status, o.risk, o.requested_at, o.finished_at, o.error, u.name AS requester, o.requested_by,
         o.input->>'path' AS path, o.result, o.approvals_needed,
         (SELECT count(*)::int FROM operation_approvals p WHERE p.operation_id = o.id AND p.decision = 'approve') AS approvals,
         EXISTS (SELECT 1 FROM operation_approvals p WHERE p.operation_id = o.id AND p.decision = 'override') AS overridden,
         (SELECT r.number FROM operations r WHERE r.action = 'splunk.config.rollback' AND r.input->>'of_operation' = o.id::text
            AND r.status NOT IN ('rejected', 'cancelled', 'failed', 'expired') ORDER BY r.requested_at DESC LIMIT 1) AS rolled_back_by
       FROM operations o JOIN users u ON u.id = o.requested_by
       WHERE o.target_kind = 'splunk' AND o.resource_id = $1 AND o.resource_type = $2
       ORDER BY o.requested_at DESC LIMIT 50`,
      [a.splunkId, CONFIG_RESOURCE],
    );
    const edit = canEdit(req.auth.user.role, a);
    return {
      canEdit: edit,
      changes: rows.map(({ result, ...r }) => ({
        ...r,
        note: typeof result?.note === "string" ? result.note : null,
        btoolNew: Array.isArray(result?.btool_check_new) ? result.btool_check_new : [],
        canRollback: edit && r.action === "splunk.config.apply" && r.status === "succeeded" && !r.rolled_back_by && typeof result?.after_sha === "string",
      })),
    };
  }

  /** Requests putting the backup of one applied change back (only if the file still has what OpsX wrote). */
  @Post(":id/changes/:opId/rollback")
  @Roles(...ENGINEERS)
  async rollback(@Param("id") id: string, @Param("opId") opId: string, @Body() b: B, @Req() req: AuthedRequest) {
    const key = uuid(String(b?.idempotencyKey ?? ""));
    const existing = await one<{ id: string; requested_by: string; number: number; status: string }>("SELECT id, requested_by, number, status FROM operations WHERE idempotency_key = $1", [key]);
    if (existing) {
      if (existing.requested_by !== req.auth.user.id) throw new ConflictException("This request key is already used.");
      return { id: existing.id, number: existing.number, status: existing.status };
    }
    const a = await mustEdit(req, id);
    if (await paused()) throw new BadRequestException("Operations are paused by an admin. Nothing new can be requested.");
    const o = await one<{ id: string; number: number; status: string; input: Record<string, unknown>; result: Record<string, unknown> }>(
      "SELECT id, number, status, input, result FROM operations WHERE id = $1 AND target_kind = 'splunk' AND resource_id = $2 AND action = 'splunk.config.apply'",
      [uuid(opId), a.splunkId],
    );
    if (!o) throw new NotFoundException("No such configuration change on this Splunk.");
    if (o.status !== "succeeded") throw new BadRequestException("Only a change that succeeded can be rolled back.");
    const path = String(o.input.path ?? "");
    const afterSha = String(o.result.after_sha ?? "");
    const beforeSha = String(o.result.before_sha ?? "");
    if (!afterSha || !beforeSha) throw new BadRequestException("This change has no recorded before/after state to roll back to.");
    const already = await one("SELECT 1 FROM operations WHERE action = 'splunk.config.rollback' AND input->>'of_operation' = $1 AND status NOT IN ('rejected', 'cancelled', 'failed', 'expired')", [o.id]);
    if (already) throw new ConflictException("A rollback of this change was already requested.");
    const busy = await one<{ number: number }>("SELECT number FROM operations WHERE target_kind = 'splunk' AND resource_id = $1 AND status = ANY($2) LIMIT 1", [a.splunkId, OPEN_OPS]);
    if (busy) throw new ConflictException(`Operation ${busy.number} on this Splunk is still open; wait for it or cancel it.`);
    const cur = await currentFile(a, path);
    if (cur.sha !== afterSha) throw new ConflictException("The file changed after this change was applied, so OpsX won't put the old version back over it. Edit it as a new change instead.");
    const def = CONFIG_ACTION.get("splunk.config.rollback")!;
    const policy = decide(await policies(), configCtx(a, req.auth.user.role, def));
    if (policy.decision === "deny") throw new ForbiddenException(policy.reason);
    const changeRef = b?.changeRef ? uuid(String(b.changeRef)) : null;
    const cp = await changeProblem(a.environment, changeRef);
    if (cp) throw new BadRequestException(cp);
    const note = text(b, "note", { optional: true, max: 1000 });
    // What the file goes back to: the draft's base (the exact content the change was approved against), if kept.
    const base = o.input.draft_id
      ? await one<{ base_text: string; base_sha: string }>("SELECT base_text, base_sha FROM splunk_config_drafts WHERE id = $1", [String(o.input.draft_id)])
      : null;
    const fileDiff = base && base.base_sha === beforeSha ? diffSummary(cur.text, base.base_text) : null;
    return this.createOperation(req, a, def, {
      name: `Roll back ${path} on ${a.splunkName} (operation ${o.number})`,
      input: { path, backup_op: o.id, of_operation: o.id, restore_to: beforeSha, ...pinned(a) },
      preview: {
        target: { splunk: a.splunkName, server: a.serverName, environment: a.environment, path, customer: a.customer, of_operation: o.number },
        changes: [{ field: "file", from: `${path} (${afterSha.slice(0, 12)})`, to: beforeSha === "absent" ? "(removed: it was new)" : `${path} (${beforeSha.slice(0, 12)}, the backup)` }],
        warnings: ["Puts back the server-side backup OpsX kept when it applied the change. Splunk loads it only after a reload or restart."],
        fileDiff,
        policy,
      },
      stateHash: afterSha,
      policy,
      note,
      changeRef,
      key,
      auditExtra: { path, of_operation: o.number, restore_to: beforeSha.slice(0, 12) },
    });
  }

  private async createOperation(
    req: AuthedRequest,
    a: ConfigAccess,
    def: ConfigActionDef,
    p: {
      name: string; input: Record<string, unknown>; preview: Record<string, unknown>; stateHash: string; policy: ReturnType<typeof decide>;
      note: string | null; changeRef: string | null; key: string; auditExtra: Record<string, unknown>; onCreated?: (id: string) => Promise<void>;
    },
  ) {
    const risk = configRisk(def, a.environment);
    const status = p.policy.decision === "approve" ? "pending_approval" : "queued";
    const row = await one<{ id: string; number: number }>(
      `INSERT INTO operations (target_kind, action, tier, risk, account_ref, aws_account, region, resource_row, resource_type, resource_id,
         resource_name, customer_id, customer, input, preview, state_hash, decision, approvals_needed, policy_ref, status,
         requested_by, note, change_ref, idempotency_key, expires_at)
       VALUES ('splunk', $1, 'routine', $2, NULL, NULL, '', NULL, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb, $10, $11, $12, $13, $14,
         $15, $16, $17, $18, CASE WHEN $14 = 'pending_approval' THEN NOW() + interval '24 hours' END)
       RETURNING id, number`,
      [
        def.id, risk, CONFIG_RESOURCE, a.splunkId, p.name, a.customerId, a.customer, JSON.stringify(p.input), JSON.stringify(p.preview),
        p.stateHash, p.policy.decision, p.policy.approvals, p.policy.rule, status, req.auth.user.id, p.note, p.changeRef, p.key,
      ],
    );
    if (p.onCreated) await p.onCreated(row!.id);
    await audit(req.auth.user, "operation.requested", { type: "operation", id: row!.id }, {
      number: row!.number, action: def.id, risk, decision: p.policy.decision, target_kind: "splunk", type: CONFIG_RESOURCE,
      resource_id: a.splunkId, name: p.name, splunk: a.splunkName, server: a.serverName, environment: a.environment,
      customer_id: a.customerId, customer: a.customer, change_ref: p.changeRef, ...p.auditExtra,
    }, clientIp(req));
    return { id: row!.id, number: row!.number, status };
  }
}

function diffCounts(before: string, after: string) {
  const d = diffSummary(before, after);
  return { added: d.added, removed: d.removed };
}
