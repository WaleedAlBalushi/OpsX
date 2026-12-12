import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Post,
  Put,
  Req,
} from "@nestjs/common";
import { audit, clientIp } from "../audit";
import { one, query, tx } from "../db";
import { AuthedRequest, Roles } from "../auth/guard";
import { bool, int, oneOf, req as reqText, text, uuid } from "../validate";
import { selectorProblem, type Selector } from "./access";
import { execConnections, serversWithAccess } from "./inventory";
import { checkAccess, trustHostKey } from "./run";

// Servers & access (Workflow Studio U3). Servers are registered by a SOC lead or admin; which execution connection
// reaches them (bindings) is set by an admin, like connections themselves. Every change is audited.

const LEAD = ["admin", "soc_lead"] as const;
const HOST = /^[A-Za-z0-9.-]+$|^[0-9a-fA-F:]+$/;
const INSTANCE = /^i-[0-9a-f]{8,17}$/;

type B = Record<string, unknown>;

function tags(body: B): Record<string, string> {
  const raw = body?.tags;
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== "object" || Array.isArray(raw))
    throw new BadRequestException(
      "tags must be an object of names and values.",
    );
  const out: Record<string, string> = {};
  const entries = Object.entries(raw as Record<string, unknown>);
  if (entries.length > 20) throw new BadRequestException("At most 20 tags.");
  for (const [k, v] of entries) {
    if (!/^[\w.:/-]{1,60}$/.test(k))
      throw new BadRequestException(`Tag name "${k}" isn't valid.`);
    if (typeof v !== "string" || v.length > 200)
      throw new BadRequestException(`Tag "${k}" needs a text value.`);
    out[k] = v;
  }
  return out;
}

async function serverFields(body: B) {
  const address = text(body, "address", { optional: true, max: 253 });
  if (address && !HOST.test(address))
    throw new BadRequestException(
      "Address must be a hostname or IP address (no URL, no port).",
    );
  const aws = text(body, "awsInstanceId", { optional: true, max: 30 });
  if (aws && !INSTANCE.test(aws))
    throw new BadRequestException(
      "EC2 instance ID looks like i-0123456789abcdef0.",
    );
  const customerId = text(body, "customerId", { optional: true, max: 36 });
  if (
    customerId &&
    !(await one("SELECT 1 FROM customers WHERE id = $1", [uuid(customerId)]))
  )
    throw new BadRequestException("Unknown customer.");
  if (!address && !aws)
    throw new BadRequestException(
      "Give an address (for SSH) or an EC2 instance ID (for SSM), or both.",
    );
  return {
    name: reqText(body, "name", 120),
    address,
    os: oneOf(body, "os", ["linux", "windows"] as const, "linux"),
    customerId,
    environment: text(body, "environment", { optional: true, max: 60 }) ?? "",
    tags: tags(body),
    aws,
    splunkHost: text(body, "splunkHost", { optional: true, max: 253 }),
    source: oneOf(
      body,
      "source",
      ["manual", "aws", "splunk"] as const,
      "manual",
    ),
  };
}

const dup = (e: unknown) => {
  if ((e as { code?: string }).code === "23505")
    throw new BadRequestException(
      "A server with this name already exists for this customer.",
    );
  throw e;
};

@Controller("servers")
export class ServersController {
  // Every registered server with its customer, channels and capabilities.
  @Get()
  async list() {
    return serversWithAccess();
  }

  // AWS instances and Splunk hosts OpsX already knows that aren't registered yet, to add them in one step.
  @Get("candidates")
  async candidates() {
    const aws = await query<{
      instance_id: string;
      name: string | null;
      region: string;
      state: string | null;
      customer_id: string | null;
      customer: string | null;
    }>(
      `SELECT r.resource_id AS instance_id, r.name, r.region, r.state,
         -- A suggested owner only when the account is dedicated to one customer (was: any linked customer).
         (SELECT ac.customer_id FROM aws_account_owners ac WHERE ac.account_id = r.account_id) AS customer_id,
         (SELECT c.name FROM aws_account_owners ac JOIN customers c ON c.id = ac.customer_id WHERE ac.account_id = r.account_id) AS customer
       FROM aws_resources r
       WHERE r.type = 'ec2_instance' AND r.gone_at IS NULL
         AND NOT EXISTS (SELECT 1 FROM servers s WHERE s.deleted_at IS NULL AND s.aws_instance_id = r.resource_id)
       ORDER BY lower(COALESCE(r.name, r.resource_id)) LIMIT 500`,
    );
    const splunk = await query<{
      host: string;
      customer_id: string;
      customer: string;
    }>(
      `SELECT DISTINCT substring(b.subject from position('/' in b.subject) + 1) AS host, b.customer_id, c.name AS customer
       FROM baseline_items b JOIN customers c ON c.id = b.customer_id
       WHERE b.kind = 'telemetry_host' AND b.status = 'approved'
         AND NOT EXISTS (SELECT 1 FROM servers s WHERE s.deleted_at IS NULL AND s.customer_id = b.customer_id
                         AND lower(COALESCE(s.splunk_host, s.name)) = lower(substring(b.subject from position('/' in b.subject) + 1)))
       ORDER BY 3, 1 LIMIT 500`,
    );
    return { aws, splunk };
  }

  // One server with its bindings, capabilities and recent runs.
  @Get(":id")
  async get(@Param("id") id: string) {
    const [v] = await serversWithAccess(uuid(id));
    if (!v) throw new NotFoundException();
    return v;
  }

  // Register a server by address, or by EC2 instance id.
  @Post()
  @Roles(...LEAD)
  async create(@Body() body: B, @Req() req: AuthedRequest) {
    const f = await serverFields(body);
    const row = await one<{ id: string }>(
      `INSERT INTO servers (name, address, os, customer_id, environment, tags, aws_instance_id, splunk_host, source, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
      [
        f.name,
        f.address,
        f.os,
        f.customerId,
        f.environment,
        JSON.stringify(f.tags),
        f.aws,
        f.splunkHost,
        f.source,
        req.auth.user.id,
      ],
    ).catch(dup);
    await audit(
      req.auth.user,
      "server.created",
      { type: "server", id: row!.id },
      { name: f.name, source: f.source },
      clientIp(req),
    );
    return row;
  }

  // Change a server's details, customer, environment or linked Splunk.
  @Put(":id")
  @Roles(...LEAD)
  async update(
    @Param("id") id: string,
    @Body() body: B,
    @Req() req: AuthedRequest,
  ) {
    const f = await serverFields(body);
    const row = await one<{ id: string }>(
      `UPDATE servers SET name = $2, address = $3, os = $4, customer_id = $5, environment = $6, tags = $7,
         aws_instance_id = $8, splunk_host = $9, updated_at = NOW()
       WHERE id = $1 AND deleted_at IS NULL RETURNING id`,
      [
        uuid(id),
        f.name,
        f.address,
        f.os,
        f.customerId,
        f.environment,
        JSON.stringify(f.tags),
        f.aws,
        f.splunkHost,
      ],
    ).catch(dup);
    if (!row) throw new NotFoundException();
    await audit(
      req.auth.user,
      "server.updated",
      { type: "server", id },
      { name: f.name },
      clientIp(req),
    );
    return { ok: true };
  }

  // Checks one server through one of its routes: SSH host key + sign-in, or SSM agent online; then `uname -s`.
  @Post(":id/check")
  @Roles(...LEAD)
  async check(
    @Param("id") id: string,
    @Body() body: B,
    @Req() req: AuthedRequest,
  ) {
    const [v] = await serversWithAccess(uuid(id));
    if (!v) throw new NotFoundException();
    const connectionId = uuid(reqText(body, "connectionId", 36));
    const route = v.routes.find((r) => r.connectionId === connectionId);
    if (!route)
      throw new BadRequestException(
        "No binding lets this connection reach this server.",
      );
    if (!route.checkable) throw new BadRequestException(route.why);
    const r = await checkAccess(v, route);
    await audit(
      req.auth.user,
      "server.access_checked",
      { type: "server", id },
      { connection: route.connectionName, status: r.status },
      clientIp(req),
    );
    return r;
  }

  // An admin trusts the SSH host key the server presented at its last check, then OpsX checks again with it pinned.
  @Post(":id/trust-host-key")
  @Roles("admin")
  async trust(
    @Param("id") id: string,
    @Body() body: B,
    @Req() req: AuthedRequest,
  ) {
    const [v] = await serversWithAccess(uuid(id));
    if (!v) throw new NotFoundException();
    const connectionId = uuid(reqText(body, "connectionId", 36));
    const fp = reqText(body, "fingerprint", 80);
    if (!/^SHA256:[A-Za-z0-9+/]{43}$/.test(fp))
      throw new BadRequestException(
        "fingerprint looks like SHA256:… (43 characters).",
      );
    if (!(await trustHostKey(v.id, connectionId, fp, req.auth.user.id)))
      throw new BadRequestException(
        "That isn't the key the server presented at its last check. Check access again.",
      );
    await audit(
      req.auth.user,
      "server.host_key_trusted",
      { type: "server", id },
      { connectionId, fingerprint: fp },
      clientIp(req),
    );
    const [again] = await serversWithAccess(v.id);
    const route = again!.routes.find((r) => r.connectionId === connectionId)!;
    return checkAccess(again!, route);
  }

  // Remove a server registered by hand, with its bindings and agent set-ups. One made by Add connection is disconnected there.
  @Delete(":id")
  @Roles(...LEAD)
  async remove(@Param("id") id: string, @Req() req: AuthedRequest) {
    const live = await one<{ name: string }>(
      "SELECT name FROM enrollments WHERE server_id = $1 AND state <> 'cancelled' LIMIT 1",
      [uuid(id)],
    );
    if (live)
      throw new ConflictException(
        "This server was connected with Add connection. Use Disconnect there (Settings › Add connection): it also removes its connections and agent set-ups.",
      );
    // Its own bindings and agent set-ups go with it: left behind, they'd keep its connections "in use" with no page to
    // remove them on. Rules stay (they apply to other servers).
    const { row, setUps } = await tx(async (c) => {
      const r = await c.query<{ name: string }>(
        "UPDATE servers SET deleted_at = NOW() WHERE id = $1 AND deleted_at IS NULL RETURNING name",
        [id],
      );
      const had = await c.query<{ label: string }>(
        "SELECT label FROM server_capabilities WHERE server_id = $1 ORDER BY label",
        [id],
      );
      if (r.rows[0])
        for (const t of [
          "execution_bindings",
          "server_access_checks",
          "recovery_agents",
          "server_file_access",
          "splunk_config_access",
          "splunk_controls",
        ])
          await c.query(`DELETE FROM ${t} WHERE server_id = $1`, [id]);
      return { row: r.rows[0], setUps: had.rows.map((x) => x.label) };
    });
    if (!row) throw new NotFoundException();
    await audit(
      req.auth.user,
      "server.removed",
      { type: "server", id },
      { name: row.name, setUps },
      clientIp(req),
    );
    return { ok: true };
  }
}

function selector(body: B): Selector {
  const raw = (body?.selector ?? {}) as Record<string, unknown>;
  const s: Selector = {};
  const str = (k: string, max: number) => {
    const v = raw[k];
    if (v === undefined || v === null || v === "") return undefined;
    if (typeof v !== "string" || v.length > max)
      throw new BadRequestException(`selector.${k} isn't valid.`);
    return v.trim();
  };
  const customerId = str("customerId", 36);
  if (customerId) s.customerId = uuid(customerId);
  s.environment = str("environment", 60);
  const os = str("os", 10);
  if (os) {
    if (os !== "linux" && os !== "windows")
      throw new BadRequestException("selector.os is linux or windows.");
    s.os = os;
  }
  s.nameContains = str("nameContains", 120);
  const tag = raw.tag as { key?: unknown; value?: unknown } | undefined;
  if (tag && tag.key) {
    if (
      typeof tag.key !== "string" ||
      typeof tag.value !== "string" ||
      tag.key.length > 60 ||
      tag.value.length > 200
    )
      throw new BadRequestException("selector.tag needs a key and a value.");
    s.tag = { key: tag.key, value: tag.value };
  }
  for (const k of Object.keys(s) as Array<keyof Selector>)
    if (s[k] === undefined) delete s[k];
  const bad = selectorProblem(s);
  if (bad) throw new BadRequestException(bad);
  return s;
}

@Controller("execution-bindings")
export class ExecutionBindingsController {
  // Which connection reaches which server, with the result of its last access check.
  @Get()
  async list() {
    const rows = await query(
      `SELECT b.id, b.connection_id, k.name AS connection_name, k.kind::text AS kind, k.status::text AS connection_status,
         b.server_id, s.name AS server_name, b.selector, b.priority, b.enabled, b.note, b.created_at, u.name AS created_by_name
       FROM execution_bindings b JOIN connections k ON k.id = b.connection_id
       LEFT JOIN servers s ON s.id = b.server_id LEFT JOIN users u ON u.id = b.created_by
       ORDER BY b.server_id IS NULL, b.priority, b.created_at`,
    );
    return { bindings: rows, connections: await execConnections() };
  }

  // Bind an SSH or SSM connection to a server or to servers matching a selector.
  @Post()
  @Roles("admin")
  async create(@Body() body: B, @Req() req: AuthedRequest) {
    const connectionId = uuid(reqText(body, "connectionId", 36));
    const conn = (await execConnections()).find((c) => c.id === connectionId);
    // Only execution connections can be bound: a Splunk token or the AWS read role is never a way to run commands.
    if (!conn)
      throw new BadRequestException(
        "Only an SSH or AWS SSM connection can reach servers.",
      );
    const serverId = text(body, "serverId", { optional: true, max: 36 });
    if (
      serverId &&
      !(await one(
        "SELECT 1 FROM servers WHERE id = $1 AND deleted_at IS NULL",
        [uuid(serverId)],
      ))
    )
      throw new BadRequestException("Unknown server.");
    const sel = serverId ? null : selector(body);
    const row = await one<{ id: string }>(
      `INSERT INTO execution_bindings (connection_id, server_id, selector, priority, enabled, note, created_by)
       VALUES ($1, $2, $3, $4, true, $5, $6) RETURNING id`,
      [
        connectionId,
        serverId,
        sel ? JSON.stringify(sel) : null,
        body?.priority === undefined ? 100 : int(body, "priority", 1, 1000),
        text(body, "note", { optional: true, max: 300 }) ?? "",
        req.auth.user.id,
      ],
    );
    await audit(
      req.auth.user,
      "execution_binding.created",
      { type: "execution_binding", id: row!.id },
      { connection: conn.name, kind: conn.kind, serverId, selector: sel },
      clientIp(req),
    );
    return row;
  }

  // Switch a binding on or off.
  @Post(":id/enabled")
  @Roles("admin")
  async setEnabled(
    @Param("id") id: string,
    @Body() body: B,
    @Req() req: AuthedRequest,
  ) {
    const enabled = bool(body, "enabled", false);
    const row = await one(
      "UPDATE execution_bindings SET enabled = $2 WHERE id = $1 RETURNING id",
      [uuid(id), enabled],
    );
    if (!row) throw new NotFoundException();
    await audit(
      req.auth.user,
      enabled ? "execution_binding.enabled" : "execution_binding.disabled",
      { type: "execution_binding", id },
      {},
      clientIp(req),
    );
    return { ok: true };
  }

  // Remove a binding.
  @Delete(":id")
  @Roles("admin")
  async remove(@Param("id") id: string, @Req() req: AuthedRequest) {
    const row = await one(
      "DELETE FROM execution_bindings WHERE id = $1 RETURNING id",
      [uuid(id)],
    );
    if (!row) throw new NotFoundException();
    await audit(
      req.auth.user,
      "execution_binding.removed",
      { type: "execution_binding", id },
      {},
      clientIp(req),
    );
    return { ok: true };
  }
}
