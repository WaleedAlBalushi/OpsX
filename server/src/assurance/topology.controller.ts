import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
} from "@nestjs/common";
import { audit, clientIp } from "../audit";
import { AuthedRequest, Roles } from "../auth/guard";
import { one, query, tx } from "../db";
import { oneOf, req as reqText, text, uuid } from "../validate";
import { buildGraph } from "./topology";
import {
  impactOf,
  nodeForIssue,
  RECORDED_KINDS,
  RECORDED_RELATIONS,
  RELATIONS,
} from "./topology-model";

// Topology & Dependencies. One graph for the workspace, customer views and investigations. Reading is open to every
// signed-in user. Changing what people recorded needs an engineer role and is audited. Nothing discovered can be edited.

const MAX_POSITIONS = 3000;

async function layoutOf(view: string) {
  return query<{ node_key: string; x: number; y: number }>(
    "SELECT node_key, x, y FROM topology_layouts WHERE view = $1",
    [view],
  );
}

@Controller("topology")
export class TopologyController {
  // The kinds and relations a person may record, with their meaning.
  @Get("vocabulary")
  vocabulary() {
    return {
      kinds: RECORDED_KINDS,
      relations: RECORDED_RELATIONS.map((key) => ({
        key,
        label: RELATIONS[key].label,
      })),
      labels: Object.fromEntries(
        Object.entries(RELATIONS).map(([k, v]) => [k, v.label]),
      ),
    };
  }

  // All customers: OpsX, each Splunk environment, indexes and verified shared components.
  @Get("fleet")
  async fleet() {
    const graph = await buildGraph({ detail: false });
    return { ...graph, layout: await layoutOf("fleet") };
  }

  // One customer's graph: sources, forwarders, indexes, Splunk and recorded resources.
  @Get("customers/:id")
  async customer(@Param("id") id: string) {
    if (!(await one("SELECT 1 FROM customers WHERE id = $1", [uuid(id)])))
      throw new NotFoundException();
    const graph = await buildGraph({ customerId: id, detail: true });
    return { ...graph, layout: await layoutOf(id) };
  }

  // What a failure here could reach. With no failure on the resource this is a "what if", and the page says so.
  @Get("customers/:id/impact")
  async impact(
    @Param("id") id: string,
    @Query("node") node?: string,
    @Query("issue") issue?: string,
  ) {
    const graph = await buildGraph({ customerId: uuid(id), detail: true });
    let start = node ?? null;
    if (issue) {
      const row = await one<{ connection_id: string | null }>(
        "SELECT connection_id FROM issues WHERE id = $1",
        [uuid(issue)],
      );
      if (!row) throw new NotFoundException();
      start = nodeForIssue(graph, {
        id: issue,
        connectionId: row.connection_id,
      });
    }
    if (!start || !graph.nodes.some((n) => n.key === start))
      return { start: null, entries: [] };
    return { start, entries: impactOf(graph, start) };
  }

  // Record a resource OpsX can't discover.
  @Post("nodes")
  @Roles("admin", "soc_lead", "engineer")
  async addNode(
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    const customerId = body.customerId ? uuid(String(body.customerId)) : null;
    if (
      customerId &&
      !(await one("SELECT 1 FROM customers WHERE id = $1", [customerId]))
    )
      throw new NotFoundException();
    const row = await one<{ id: string }>(
      `INSERT INTO topology_nodes (customer_id, kind, name, site, address, note, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [
        customerId,
        oneOf(body, "kind", RECORDED_KINDS),
        reqText(body, "name", 120),
        text(body, "site", { optional: true, max: 120 }),
        text(body, "address", { optional: true, max: 200 }),
        text(body, "note", { optional: true, max: 500 }),
        req.auth.user.id,
      ],
    );
    await audit(
      req.auth.user,
      "topology.node_added",
      { type: "topology_node", id: row!.id },
      { customerId, name: body.name, kind: body.kind },
      clientIp(req),
    );
    return row;
  }

  // Edit a recorded resource.
  @Patch("nodes/:id")
  @Roles("admin", "soc_lead", "engineer")
  async editNode(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    const before = await one(
      "SELECT kind, name, site, address, note FROM topology_nodes WHERE id = $1",
      [uuid(id)],
    );
    if (!before) throw new NotFoundException();
    const after = {
      kind: oneOf(body, "kind", RECORDED_KINDS),
      name: reqText(body, "name", 120),
      site: text(body, "site", { optional: true, max: 120 }),
      address: text(body, "address", { optional: true, max: 200 }),
      note: text(body, "note", { optional: true, max: 500 }),
    };
    await query(
      `UPDATE topology_nodes SET kind = $2, name = $3, site = $4, address = $5, note = $6, updated_at = NOW()
       WHERE id = $1`,
      [id, after.kind, after.name, after.site, after.address, after.note],
    );
    await audit(
      req.auth.user,
      "topology.node_edited",
      { type: "topology_node", id },
      { before, after },
      clientIp(req),
    );
    return { ok: true };
  }

  // Remove a recorded resource and its recorded links.
  @Delete("nodes/:id")
  @Roles("admin", "soc_lead", "engineer")
  async removeNode(@Param("id") id: string, @Req() req: AuthedRequest) {
    const key = `m:${uuid(id)}`;
    const name = await tx(async (c) => {
      const row = await c.query<{ name: string }>(
        "DELETE FROM topology_nodes WHERE id = $1 RETURNING name",
        [id],
      );
      if (!row.rows[0]) throw new NotFoundException();
      await c.query(
        "DELETE FROM topology_links WHERE from_key = $1 OR to_key = $1",
        [key],
      );
      await c.query("DELETE FROM topology_layouts WHERE node_key = $1", [key]);
      return row.rows[0].name;
    });
    await audit(
      req.auth.user,
      "topology.node_removed",
      { type: "topology_node", id },
      { name },
      clientIp(req),
    );
    return { ok: true };
  }

  // Record a relationship OpsX can't discover.
  @Post("links")
  @Roles("admin", "soc_lead", "engineer")
  async addLink(
    @Body() body: Record<string, unknown>,
    @Req() req: AuthedRequest,
  ) {
    const customerId = body.customerId ? uuid(String(body.customerId)) : null;
    const from = reqText(body, "from", 800);
    const to = reqText(body, "to", 800);
    if (from === to)
      throw new BadRequestException("A resource can't link to itself.");
    const graph = await buildGraph({
      customerId: customerId ?? undefined,
      detail: !!customerId,
    });
    const known = new Set(graph.nodes.map((n) => n.key));
    if (!known.has(from) || !known.has(to))
      throw new BadRequestException("Both ends must be known resources.");
    try {
      const row = await one<{ id: string }>(
        `INSERT INTO topology_links (customer_id, from_key, to_key, relation, note, created_by)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [
          customerId,
          from,
          to,
          oneOf(body, "relation", RECORDED_RELATIONS),
          text(body, "note", { optional: true, max: 500 }),
          req.auth.user.id,
        ],
      );
      await audit(
        req.auth.user,
        "topology.link_added",
        { type: "topology_link", id: row!.id },
        { customerId, from, to, relation: body.relation },
        clientIp(req),
      );
      return row;
    } catch (error) {
      if ((error as { code?: string }).code === "23505")
        throw new ConflictException("This link is already recorded.");
      throw error;
    }
  }

  // Remove a recorded relationship. Discovered ones can't be removed.
  @Delete("links/:id")
  @Roles("admin", "soc_lead", "engineer")
  async removeLink(@Param("id") id: string, @Req() req: AuthedRequest) {
    const row = await one(
      "DELETE FROM topology_links WHERE id = $1 RETURNING from_key, to_key, relation",
      [uuid(id)],
    );
    if (!row) throw new NotFoundException();
    await audit(
      req.auth.user,
      "topology.link_removed",
      { type: "topology_link", id },
      row,
      clientIp(req),
    );
    return { ok: true };
  }

  // Saves where boxes sit in one diagram. Only positions, so it never touches evidence.
  @Put("layout/:view")
  @Roles("admin", "soc_lead", "engineer")
  async saveLayout(
    @Param("view") view: string,
    @Body() body: { positions?: Array<{ key: string; x: number; y: number }> },
    @Req() req: AuthedRequest,
  ) {
    if (view !== "fleet") uuid(view);
    const positions = body?.positions;
    if (
      !Array.isArray(positions) ||
      positions.length > MAX_POSITIONS ||
      positions.some(
        (p) =>
          typeof p?.key !== "string" ||
          p.key.length > 800 ||
          !Number.isFinite(p.x) ||
          !Number.isFinite(p.y),
      )
    )
      throw new BadRequestException("Invalid positions.");
    await tx(async (c) => {
      for (const p of positions)
        await c.query(
          `INSERT INTO topology_layouts (view, node_key, x, y, updated_by) VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (view, node_key) DO UPDATE SET x = $3, y = $4, updated_by = $5, updated_at = NOW()`,
          [view, p.key, p.x, p.y, req.auth.user.id],
        );
    });
    await audit(
      req.auth.user,
      "topology.layout_saved",
      { type: "topology_layout", id: view },
      { positions: positions.length },
      clientIp(req),
    );
    return { ok: true };
  }

  // Forget the saved positions of a diagram.
  @Delete("layout/:view")
  @Roles("admin", "soc_lead", "engineer")
  async resetLayout(@Param("view") view: string, @Req() req: AuthedRequest) {
    if (view !== "fleet") uuid(view);
    await query("DELETE FROM topology_layouts WHERE view = $1", [view]);
    await audit(
      req.auth.user,
      "topology.layout_reset",
      { type: "topology_layout", id: view },
      {},
      clientIp(req),
    );
    return { ok: true };
  }
}
