import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Post,
  Put,
  Query,
  Req,
} from "@nestjs/common";
import { audit, clientIp } from "../audit";
import { one, query, tx } from "../db";
import { AuthedRequest, Roles } from "../auth/guard";
import { oneOf, text, uuid } from "../validate";
import { approvedPackages } from "../execution/api";
import { loadSettings } from "./engine";
import { emptyDefinition, normalize, validate } from "./graph";
import { registerAll } from "./nodes";
import { catalog } from "./registry";
import {
  listTargets,
  resolveTargets,
  TARGET_TYPES,
  type TargetType,
} from "./targets";
import {
  DEFAULT_LIMITS,
  type Definition,
  type Limits,
  type TargetSpec,
} from "./types";

// Workflow Studio API. Engineers create, edit and test; SOC leads and admins publish, enable and disable; admins set
// the kill switch and limits. Runs are only queued here: the separate workflow runner executes them.
registerAll();

const ENGINEER = ["admin", "soc_lead", "engineer"] as const;
const LEAD = ["admin", "soc_lead"] as const;

function spec(raw: unknown): TargetSpec {
  const s = (raw ?? { mode: "none" }) as TargetSpec;
  const modes = ["none", "one", "many", "all", "customer", "filter", "input"];
  if (!modes.includes(s.mode))
    throw new BadRequestException("Unknown target mode.");
  if (
    s.mode !== "none" &&
    !TARGET_TYPES.some((t) => t.type === (s as { type?: string }).type)
  )
    throw new BadRequestException("Unknown target type.");
  if (
    (s.mode === "one" || s.mode === "many") &&
    (!Array.isArray(s.keys) || !s.keys.length)
  )
    throw new BadRequestException("Choose at least one target.");
  if (s.mode === "one" && s.keys.length !== 1)
    throw new BadRequestException("Choose exactly one target.");
  if (s.mode === "customer") uuid(s.customerId);
  return s;
}

function params(def: Definition, raw: unknown): Record<string, unknown> {
  const given = (raw ?? {}) as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const p of def.params) {
    const v = given[p.name] ?? p.default;
    out[p.name] =
      p.type === "number"
        ? v === undefined || v === ""
          ? null
          : Number(v)
        : p.type === "boolean"
          ? v === true || v === "true"
          : v === undefined
            ? ""
            : String(v);
    if (
      p.type === "number" &&
      out[p.name] !== null &&
      !Number.isFinite(out[p.name])
    )
      throw new BadRequestException(`Parameter ${p.name} must be a number.`);
  }
  return out;
}

@Controller("workflows")
export class WorkflowsController {
  // The node types with their inputs, outputs, class and role.
  @Get("catalog")
  async catalog() {
    const conns = await query(
      "SELECT id, name, kind, customer_id, status FROM connections WHERE kind IN ('splunk', 'aws', 'ssh', 'aws_ssm', 'http') ORDER BY name",
    );
    const { enabled, remoteCommands, limits } = await loadSettings();
    // Every operation of an approved integration package is its own entry; they all run as integration.action@1.
    const ops = (await approvedPackages()).flatMap((p) =>
      p.manifest.operations.map((o) => ({
        key: "integration.action@1",
        type: "integration.action",
        version: 1,
        title: o.title,
        category: p.name,
        class: "diagnostic",
        description: o.description || `${o.method} ${o.path} (${p.key} ${p.version})`,
        fields: [
          { key: "connection", label: "Connection", kind: "connection", connectionKind: "http", required: true, help: `An HTTP connection set up for ${p.key}.` },
          ...(o.params ?? []).map((q) => ({
            key: `param_${q.name}`,
            label: q.name,
            kind: q.type === "number" ? "number" : q.type === "boolean" ? "boolean" : q.enum ? "select" : "expression",
            required: !!q.required,
            expressions: q.type === "string" && !q.enum,
            options: q.enum?.map((v) => ({ value: v, label: v })),
            min: q.min,
            max: q.max,
            help: [q.description, q.pattern && `pattern ${q.pattern}`, `in ${q.in}`].filter(Boolean).join(" · "),
          })),
          { key: "timeoutSec", label: "Timeout (s)", kind: "number", default: 30, min: 1, max: 120 },
          { key: "failOnStatus", label: "Fail the step when the status isn't 2xx", kind: "boolean", default: true },
        ],
        ports: ["out"],
        targets: [],
        retrySafe: true,
        preset: { package: p.key, operation: o.key },
      })),
    );
    return {
      nodes: [...catalog().filter((n) => n.type !== "integration.action"), ...ops],
      targetTypes: TARGET_TYPES,
      connections: conns,
      enabled,
      remoteCommands,
      limits,
    };
  }

  // The resources a workflow can run on.
  @Get("targets")
  targets(@Query("type") type: string) {
    if (!TARGET_TYPES.some((t) => t.type === type))
      throw new BadRequestException("Unknown target type.");
    return listTargets(type as TargetType);
  }

  // Which resources a target rule selects now.
  @Post("targets/preview")
  async preview(@Body() body: Record<string, unknown>) {
    const { limits } = await loadSettings();
    return resolveTargets(spec(body?.spec), limits.maxTargets);
  }

  // The limits and switches of Workflow Studio. Set through the API; no page shows them.
  @Get("settings")
  settings() {
    return loadSettings();
  }

  // Change the limits, or switch off workflows, remote commands or code nodes.
  @Put("settings")
  @Roles("admin")
  async saveSettings(
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    const raw = (body?.limits ?? {}) as Record<string, unknown>;
    const limits: Partial<Limits> = {};
    const bounds: Record<keyof Limits, [number, number]> = {
      maxRuns: [1, 20],
      maxParallelTargets: [1, 50],
      maxTargets: [1, 2000],
      maxOutputBytes: [4096, 2 * 1024 * 1024],
      nodeTimeoutSec: [5, 600],
      runTimeoutSec: [60, 7200],
      splunkConcurrency: [1, 10],
      splunkMaxResults: [1, 50_000],
      splunkMaxSeconds: [5, 300],
      splunkMaxWindowHours: [1, 720],
      retentionDays: [7, 365],
      execTimeoutSec: [5, 120],
      execMaxOutputBytes: [1024, 512 * 1024],
      execConcurrency: [1, 50],
      approvalHours: [1, 168],
    };
    for (const k of Object.keys(DEFAULT_LIMITS) as Array<keyof Limits>) {
      if (raw[k] === undefined) continue;
      const v = Number(raw[k]);
      const [lo, hi] = bounds[k];
      if (!Number.isFinite(v) || v < lo || v > hi)
        throw new BadRequestException(`${k} must be ${lo} to ${hi}.`);
      limits[k] = v;
    }
    const enabled = body?.enabled === undefined ? true : body.enabled === true;
    const remoteCommands =
      body?.remoteCommands === undefined ? true : body.remoteCommands === true;
    const codeNodes =
      body?.codeNodes === undefined ? true : body.codeNodes === true;
    await query(
      "UPDATE workflow_settings SET enabled = $1, limits = $2, remote_commands = $4, code_nodes = $5, updated_by = $3, updated_at = NOW() WHERE id = 1",
      [enabled, JSON.stringify(limits), req.auth.user.id, remoteCommands, codeNodes],
    );
    if (!enabled)
      await query(
        "UPDATE workflow_runs SET cancel_requested = true WHERE status IN ('queued', 'running')",
      );
    await audit(
      req.auth.user,
      enabled ? "workflows.settings" : "workflows.disabled_all",
      { type: "workflow_settings" },
      { enabled, remoteCommands, codeNodes, limits },
      clientIp(req),
    );
    return loadSettings();
  }

  // The workflows with their status and last run.
  @Get()
  list() {
    return query(
      `SELECT w.id, w.name, w.description, w.folder, w.status, w.published_version, w.updated_at, w.created_at,
         jsonb_array_length(w.draft->'nodes') AS nodes, w.draft->'targets'->>'mode' AS target_mode, w.draft->'targets'->>'type' AS target_type,
         (SELECT count(*)::int FROM workflow_runs r WHERE r.workflow_id = w.id AND r.mode <> 'dry_run') AS runs,
         (SELECT row_to_json(x) FROM (SELECT r.id, r.number, r.status, r.mode, r.queued_at, r.finished_at, r.summary->'targets' AS targets
            FROM workflow_runs r WHERE r.workflow_id = w.id ORDER BY r.queued_at DESC LIMIT 1) x) AS last_run,
         u.name AS updated_by_name
       FROM workflows w LEFT JOIN users u ON u.id = w.updated_by WHERE w.deleted_at IS NULL ORDER BY lower(w.folder), lower(w.name)`,
    );
  }

  // Create a workflow as a draft.
  @Post()
  @Roles(...ENGINEER)
  async create(
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    const name = text(body, "name", { max: 120 }) || "Untitled workflow";
    const def = body?.definition
      ? normalize(body.definition)
      : emptyDefinition();
    if (!body?.definition) {
      def.nodes = [
        { id: "trigger", type: "trigger.manual@1", name: "Manual run" },
      ];
      def.layout = { trigger: [80, 160] };
    }
    const row = await one<{ id: string }>(
      "INSERT INTO workflows (name, description, folder, draft, created_by, updated_by) VALUES ($1, $2, $3, $4, $5, $5) RETURNING id",
      [
        name,
        text(body, "description", { optional: true, max: 2000 }) ?? "",
        text(body, "folder", { optional: true, max: 60 }) ?? "",
        JSON.stringify(def),
        req.auth.user.id,
      ],
    );
    await audit(
      req.auth.user,
      "workflow.created",
      { type: "workflow", id: row!.id },
      { name },
      clientIp(req),
    );
    return row;
  }

  // One workflow with its draft and published version.
  @Get(":id")
  async get(@Param("id") id: string) {
    const w = await one(
      "SELECT w.*, u.name AS updated_by_name FROM workflows w LEFT JOIN users u ON u.id = w.updated_by WHERE w.id = $1 AND w.deleted_at IS NULL",
      [uuid(id)],
    );
    if (!w) throw new NotFoundException();
    const versions = await query(
      "SELECT v.version, v.note, v.published_at, u.name AS published_by FROM workflow_versions v LEFT JOIN users u ON u.id = v.published_by WHERE v.workflow_id = $1 ORDER BY v.version DESC",
      [id],
    );
    return {
      ...w,
      problems: validate(normalize((w as { draft: unknown }).draft)),
      versions,
    };
  }

  // One published version of a workflow.
  @Get(":id/versions/:version")
  async version(@Param("id") id: string, @Param("version") v: string) {
    const r = await one(
      "SELECT version, definition, note, published_at FROM workflow_versions WHERE workflow_id = $1 AND version = $2",
      [uuid(id), Number(v)],
    );
    if (!r) throw new NotFoundException();
    return r;
  }

  // Saves the draft. Problems are returned, not refused: a draft may be unfinished. Publishing refuses them.
  @Put(":id")
  @Roles(...ENGINEER)
  async save(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    const def = normalize(body?.definition);
    if (def.targets.mode !== "none") spec(def.targets);
    const r = await one<{ id: string }>(
      `UPDATE workflows SET name = COALESCE($2, name), description = COALESCE($3, description), folder = COALESCE($4, folder), draft = $5,
         updated_by = $6, updated_at = NOW() WHERE id = $1 AND deleted_at IS NULL RETURNING id`,
      [
        uuid(id),
        text(body, "name", { optional: true, max: 120 }) || null,
        text(body, "description", { optional: true, max: 2000 }) ?? null,
        text(body, "folder", { optional: true, max: 60 }) ?? null,
        JSON.stringify(def),
        req.auth.user.id,
      ],
    );
    if (!r) throw new NotFoundException();
    return { ok: true, problems: validate(def) };
  }

  // Copy a workflow as a new draft.
  @Post(":id/duplicate")
  @Roles(...ENGINEER)
  async duplicate(@Param("id") id: string, @Req() req: AuthedRequest) {
    const w = await one<{
      name: string;
      description: string;
      folder: string;
      draft: unknown;
    }>(
      "SELECT name, description, folder, draft FROM workflows WHERE id = $1 AND deleted_at IS NULL",
      [uuid(id)],
    );
    if (!w) throw new NotFoundException();
    const row = await one<{ id: string }>(
      "INSERT INTO workflows (name, description, folder, draft, created_by, updated_by) VALUES ($1, $2, $3, $4, $5, $5) RETURNING id",
      [
        `${w.name} (copy)`.slice(0, 120),
        w.description,
        w.folder,
        JSON.stringify(w.draft),
        req.auth.user.id,
      ],
    );
    await audit(
      req.auth.user,
      "workflow.duplicated",
      { type: "workflow", id: row!.id },
      { from: id },
      clientIp(req),
    );
    return row;
  }

  // Delete a workflow and stop its runs. Its history stays.
  @Delete(":id")
  @Roles(...LEAD)
  async remove(@Param("id") id: string, @Req() req: AuthedRequest) {
    await query(
      "UPDATE workflows SET deleted_at = NOW(), status = 'disabled' WHERE id = $1",
      [uuid(id)],
    );
    await query(
      "UPDATE workflow_runs SET cancel_requested = true WHERE workflow_id = $1 AND status IN ('queued', 'running')",
      [id],
    );
    await audit(
      req.auth.user,
      "workflow.deleted",
      { type: "workflow", id },
      {},
      clientIp(req),
    );
    return { ok: true };
  }

  // A new immutable version from the current draft. Existing runs keep their own copy, so nothing they show changes.
  @Post(":id/publish")
  @Roles(...LEAD)
  async publish(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    const w = await one<{ draft: unknown }>(
      "SELECT draft FROM workflows WHERE id = $1 AND deleted_at IS NULL",
      [uuid(id)],
    );
    if (!w) throw new NotFoundException();
    const def = normalize(w.draft);
    const problems = validate(def);
    if (problems.length)
      throw new BadRequestException({
        message: "Fix the problems before publishing.",
        problems,
      });
    const v = await tx(async (c) => {
      const next = (
        await c.query<{ v: number }>(
          "SELECT COALESCE(max(version), 0) + 1 AS v FROM workflow_versions WHERE workflow_id = $1",
          [id],
        )
      ).rows[0]!.v;
      await c.query(
        "INSERT INTO workflow_versions (workflow_id, version, definition, note, published_by) VALUES ($1, $2, $3, $4, $5)",
        [
          id,
          next,
          JSON.stringify(def),
          text(body, "note", { optional: true, max: 500 }) ?? "",
          req.auth.user.id,
        ],
      );
      await c.query(
        "UPDATE workflows SET published_version = $2, status = CASE WHEN status = 'disabled' THEN 'disabled' ELSE 'active' END, updated_at = NOW() WHERE id = $1",
        [id, next],
      );
      return next;
    });
    await audit(
      req.auth.user,
      "workflow.published",
      { type: "workflow", id },
      { version: v },
      clientIp(req),
    );
    return { version: v };
  }

  // Put an earlier version back as the draft.
  @Post(":id/restore/:version")
  @Roles(...LEAD)
  async restore(
    @Param("id") id: string,
    @Param("version") version: string,
    @Req() req: AuthedRequest,
  ) {
    const v = await one<{ definition: unknown }>(
      "SELECT definition FROM workflow_versions WHERE workflow_id = $1 AND version = $2",
      [uuid(id), Number(version)],
    );
    if (!v) throw new NotFoundException();
    await query(
      "UPDATE workflows SET draft = $2, updated_by = $3, updated_at = NOW() WHERE id = $1",
      [id, JSON.stringify(v.definition), req.auth.user.id],
    );
    await audit(
      req.auth.user,
      "workflow.restored",
      { type: "workflow", id },
      { version: Number(version) },
      clientIp(req),
    );
    return { ok: true };
  }

  // Switch a published workflow on or off. Off also stops its runs.
  @Post(":id/status")
  @Roles(...LEAD)
  async setStatus(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    const status = oneOf(body, "status", ["active", "disabled"] as const);
    const w = await one<{ published_version: number | null }>(
      "SELECT published_version FROM workflows WHERE id = $1 AND deleted_at IS NULL",
      [uuid(id)],
    );
    if (!w) throw new NotFoundException();
    if (status === "active" && !w.published_version)
      throw new BadRequestException("Publish a version first.");
    await query(
      "UPDATE workflows SET status = $2, updated_at = NOW() WHERE id = $1",
      [id, status],
    );
    if (status === "disabled")
      await query(
        "UPDATE workflow_runs SET cancel_requested = true WHERE workflow_id = $1 AND status IN ('queued', 'running')",
        [id],
      );
    await audit(
      req.auth.user,
      `workflow.${status === "active" ? "enabled" : "disabled"}`,
      { type: "workflow", id },
      {},
      clientIp(req),
    );
    return { ok: true };
  }

  // Queues a run. dry_run: checks everything, reads nothing. test: runs the draft, reads real data, skips internal
  // effects (findings, messages). run: the published version, everything. Target and parameter overrides apply to
  // this run only and are stored on the run, never on the workflow.
  @Post(":id/runs")
  @Roles(...ENGINEER)
  async run(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    const mode = oneOf(body, "mode", ["dry_run", "test", "run"] as const);
    const w = await one<{
      status: string;
      draft: unknown;
      published_version: number | null;
    }>(
      "SELECT status, draft, published_version FROM workflows WHERE id = $1 AND deleted_at IS NULL",
      [uuid(id)],
    );
    if (!w) throw new NotFoundException();
    const settings = await loadSettings();
    if (!settings.enabled)
      throw new BadRequestException(
        "Custom workflows are switched off by an admin.",
      );
    let def: Definition;
    let version: number | null = null;
    const usePublished = mode === "run" || body?.version === "published";
    if (usePublished) {
      if (!w.published_version)
        throw new BadRequestException(
          "Publish a version first, or use Test run on the draft.",
        );
      if (mode === "run" && w.status !== "active")
        throw new BadRequestException("This workflow is disabled.");
      const v = await one<{ definition: unknown }>(
        "SELECT definition FROM workflow_versions WHERE workflow_id = $1 AND version = $2",
        [id, w.published_version],
      );
      def = normalize(v!.definition);
      version = w.published_version;
    } else def = normalize(w.draft);
    const problems = validate(def);
    if (problems.length)
      throw new BadRequestException({
        message: "The workflow has problems.",
        problems,
      });
    const targetSpec = body?.targets ? spec(body.targets) : def.targets;
    if (targetSpec.mode === "input")
      throw new BadRequestException(
        "This workflow asks for its targets: choose them for this run.",
      );
    const resolved = await resolveTargets(
      targetSpec,
      settings.limits.maxTargets,
    );
    if (targetSpec.mode !== "none" && resolved.targets.length === 0)
      throw new BadRequestException("No target matches. Nothing to run.");
    const row = await one<{ id: string; number: number }>(
      `INSERT INTO workflow_runs (workflow_id, version, definition, mode, started_by, params, target_spec, targets, target_note)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id, number`,
      [
        id,
        version,
        JSON.stringify(def),
        mode,
        req.auth.user.id,
        JSON.stringify(params(def, body?.params)),
        JSON.stringify(targetSpec),
        JSON.stringify(resolved.targets.map(({ capabilities: _c, ...t }) => t)),
        resolved.note,
      ],
    );
    await audit(
      req.auth.user,
      `workflow.${mode}`,
      { type: "workflow_run", id: row!.id },
      { workflow: id, version, targets: resolved.targets.length },
      clientIp(req),
    );
    return row;
  }

  // One workflow's runs.
  @Get(":id/runs")
  runs(@Param("id") id: string) {
    return query(
      `SELECT r.id, r.number, r.version, r.mode, r.status, r.queued_at, r.started_at, r.finished_at, r.summary, r.error, r.target_note,
         jsonb_array_length(r.targets) AS target_count, u.name AS started_by
       FROM workflow_runs r LEFT JOIN users u ON u.id = r.started_by WHERE r.workflow_id = $1 ORDER BY r.queued_at DESC LIMIT 100`,
      [uuid(id)],
    );
  }
}

@Controller("workflow-runs")
export class WorkflowRunsController {
  // One run with every step's input, output and timing.
  @Get(":id")
  async get(@Param("id") id: string) {
    const r = await one(
      `SELECT r.*, u.name AS started_by_name, w.name AS workflow_name FROM workflow_runs r JOIN workflows w ON w.id = r.workflow_id
       LEFT JOIN users u ON u.id = r.started_by WHERE r.id = $1`,
      [uuid(id)],
    );
    if (!r) throw new NotFoundException();
    const steps = await query(
      "SELECT node_id, target_key, item_key, item_label, node_type, class, status, port, attempt, output, evidence, error, started_at, finished_at FROM workflow_steps WHERE run_id = $1 ORDER BY started_at, item_key",
      [id],
    );
    const findings = await query(
      "SELECT id, target_name, title, severity, detail, created_at FROM workflow_findings WHERE run_id = $1 ORDER BY created_at",
      [id],
    );
    return { ...r, steps, findings };
  }

  // Stop a run.
  @Post(":id/cancel")
  @Roles(...ENGINEER)
  async cancel(@Param("id") id: string, @Req() req: AuthedRequest) {
    await query(
      "UPDATE workflow_runs SET cancel_requested = true WHERE id = $1 AND status IN ('queued', 'running')",
      [uuid(id)],
    );
    await query(
      "UPDATE workflow_runs SET status = 'cancelled', finished_at = NOW() WHERE id = $1 AND status IN ('queued', 'waiting')",
      [id],
    );
    // A cancelled run's open approval requests close with it.
    await query(
      "UPDATE workflow_approvals SET status = 'rejected', note = 'The run was cancelled.', decided_at = NOW() WHERE run_id = $1 AND status = 'pending'",
      [id],
    );
    await query(
      "UPDATE workflow_steps SET status = 'skipped', error = 'The run was cancelled while this step waited for approval.' WHERE run_id = $1 AND status = 'waiting'",
      [id],
    );
    await audit(
      req.auth.user,
      "workflow_run.cancelled",
      { type: "workflow_run", id },
      {},
      clientIp(req),
    );
    return { ok: true };
  }
}
