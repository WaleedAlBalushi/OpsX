import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Post,
  Req,
} from "@nestjs/common";
import { audit, clientIp } from "../audit";
import { one, query, tx } from "../db";
import { AuthedRequest, Roles } from "../auth/guard";
import { seal } from "../security/secretbox";
import { bool, int, oneOf, req as reqText, text, uuid } from "../validate";
import { runDoctor, summarize } from "./doctor";

const KINDS = ["splunk", "aws", "slack", "email", "http"] as const;
const COLUMNS = `k.id, k.name, k.kind, k.customer_id, c.name AS customer_name, k.host, k.port, k.use_tls, k.username,
  (k.secret_id IS NOT NULL) AS has_secret, k.status, k.last_test_at, k.last_test_result, k.created_at`;

@Controller("connections")
export class ConnectionsController {
  @Get()
  list() {
    return query(
      `SELECT ${COLUMNS} FROM connections k LEFT JOIN customers c ON c.id = k.customer_id ORDER BY lower(k.name)`,
    );
  }

  // The secret is encrypted before it is stored and is never returned by any endpoint.
  @Post()
  @Roles("admin")
  async create(
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    const host = reqText(body, "host", 253);
    if (!/^[A-Za-z0-9.-]+$|^[0-9a-fA-F:]+$/.test(host))
      throw new BadRequestException(
        "Host must be a hostname or IP address (no URL).",
      );
    const customerId = text(body, "customerId", { optional: true, max: 36 });
    const secret =
      typeof body?.secret === "string" && body.secret ? body.secret : null;
    if (secret && secret.length > 4000)
      throw new BadRequestException("Secret is too long.");
    try {
      const row = await tx(async (c) => {
        const secretId = secret
          ? (
              await c.query<{ id: string }>(
                "INSERT INTO secrets (purpose, ciphertext) VALUES ($1, $2) RETURNING id",
                ["connection", seal(secret)],
              )
            ).rows[0].id
          : null;
        const { rows } = await c.query<{ id: string }>(
          `INSERT INTO connections (name, kind, customer_id, host, port, use_tls, username, secret_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
          [
            reqText(body, "name", 120),
            oneOf(body, "kind", KINDS),
            customerId ? uuid(customerId) : null,
            host,
            int(body, "port", 1, 65535),
            bool(body, "useTls", true),
            text(body, "username", { optional: true, max: 200 }),
            secretId,
          ],
        );
        return rows[0];
      });
      await audit(
        req.auth.user,
        "connection.created",
        { type: "connection", id: row.id },
        { kind: body.kind, host, hasSecret: !!secret },
        clientIp(req),
      );
      return row;
    } catch (error) {
      if ((error as { code?: string }).code === "23505")
        throw new BadRequestException(
          "A connection with this name already exists.",
        );
      throw error;
    }
  }

  @Delete(":id")
  @Roles("admin")
  async remove(@Param("id") id: string, @Req() req: AuthedRequest) {
    const row = await one<{ secret_id: string | null; name: string }>(
      "SELECT secret_id, name FROM connections WHERE id = $1",
      [uuid(id)],
    );
    if (!row) throw new NotFoundException();
    await tx(async (c) => {
      await c.query("DELETE FROM connections WHERE id = $1", [id]);
      if (row.secret_id)
        await c.query("DELETE FROM secrets WHERE id = $1", [row.secret_id]);
    });
    await audit(
      req.auth.user,
      "connection.deleted",
      { type: "connection", id },
      { name: row.name },
      clientIp(req),
    );
    return { ok: true };
  }

  @Post(":id/test")
  @Roles("admin", "soc_lead", "engineer")
  async test(@Param("id") id: string, @Req() req: AuthedRequest) {
    const conn = await one<{
      host: string;
      port: number;
      use_tls: boolean;
      kind: string;
    }>("SELECT host, port, use_tls, kind FROM connections WHERE id = $1", [
      uuid(id),
    ]);
    if (!conn) throw new NotFoundException();
    const checks = await runDoctor({
      host: conn.host,
      port: conn.port,
      useTls: conn.use_tls,
      kind: conn.kind,
    });
    const status = summarize(checks);
    await query(
      "UPDATE connections SET status = $2, last_test_at = NOW(), last_test_result = $3, updated_at = NOW() WHERE id = $1",
      [id, status, JSON.stringify(checks)],
    );
    await audit(
      req.auth.user,
      "connection.tested",
      { type: "connection", id },
      { status },
      clientIp(req),
    );
    return { status, checks };
  }
}
