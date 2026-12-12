import { BadRequestException, Body, ConflictException, Controller, Get, NotFoundException, Param, Post, Req } from "@nestjs/common";
import { audit, clientIp } from "../audit";
import { CustomerScope } from "../auth/customer-scope";
import { AuthedRequest, Roles } from "../auth/guard";
import { isIndexName, readScopeBreakdown, readScopeHourly } from "../connectors/splunk-reads";
import { one, query } from "../db";
import { siemKinds } from "../siem/adapters";
import { uuid } from "../validate";
import { cached } from "./charts.controller";
import { dayStart } from "./checks";
import { customerResources } from "./customer-resources";
import { dailyTotals } from "./customer-usage";
import { loadSplunkTarget } from "./discovery";
import { STALE_MINUTES } from "./states";
import { dayProjection } from "./workspaces";

// Ingestion & licensing per customer (ADR-0025). Three limits that stay apart: the customer allowance (the contract's daily
// total over everything the customer owns), each Splunk's licence (what Splunk enforces), and optional index allowances
// (inside the customer allowance, never added to it). The allowance itself is saved with POST /customers/:id/baseline
// (kind customer_allowance, subject "customer"); this controller reads, and assigns indexes of a shared Splunk.

export interface Contributor { name: string; today: number; yesterday: number; weekAvg: number }
/**
 * Licence-log rows → contributors by host, sourcetype and index: today, the same hours yesterday, and the average day of
 * the 7 days before today. Rows Splunk squashed (no host or sourcetype) go to `unattributed`, never to a guessed name.
 * Pure, so it is tested without Splunk.
 */
export function splitUsage(rows: Array<{ period: string; index: string; host: string; sourcetype: string; mib: number }>, top = 50) {
  const by = (key: "host" | "sourcetype" | "index") => {
    const m = new Map<string, Contributor>();
    for (const r of rows) {
      const name = r[key];
      if (!name) continue;
      const c = m.get(name) ?? { name, today: 0, yesterday: 0, weekAvg: 0 };
      if (r.period === "today") c.today += r.mib;
      else if (r.period === "yesterday") c.yesterday += r.mib;
      else if (r.period === "week") c.weekAvg += r.mib / 7;
      m.set(name, c);
    }
    return [...m.values()].sort((a, b) => b.today - a.today || b.weekAvg - a.weekAvg).slice(0, top);
  };
  const sum = (period: string, f: (r: (typeof rows)[number]) => boolean = () => true) =>
    rows.filter((r) => r.period === period && f(r)).reduce((n, r) => n + r.mib, 0);
  return {
    totals: { today: sum("today"), yesterday: sum("yesterday"), weekAvg: sum("week") / 7 },
    unattributed: {
      host: { today: sum("today", (r) => !r.host), weekAvg: sum("week", (r) => !r.host) / 7 },
      sourcetype: { today: sum("today", (r) => !r.sourcetype), weekAvg: sum("week", (r) => !r.sourcetype) / 7 },
    },
    hosts: by("host"),
    sourcetypes: by("sourcetype"),
    indexes: by("index"),
  };
}

@Controller()
export class CustomerIngestionController {
  // what drives a customer's ingestion. Measured from each Splunk's licence usage log over what counts for the
  // customer (its own Splunk, or its indexes on a shared one), cached 5 minutes. A Splunk that can't be read is listed
  // in `errors` and the totals are marked incomplete; nothing is estimated in its place.
  @Get("customers/:id/ingestion/breakdown")
  @CustomerScope({ param: "id" })
  async breakdown(@Param("id") id: string) {
    const c = await one<{ id: string; timezone: string }>("SELECT id, timezone FROM customers WHERE id = $1", [uuid(id)]);
    if (!c) throw new NotFoundException();
    const resources = await customerResources(c.id);
    const now = new Date();
    const today = dayStart(now, c.timezone);
    const rows: Array<{ period: string; index: string; host: string; sourcetype: string; mib: number }> = [];
    const errors: string[] = [];
    for (const r of resources) {
      const conn = await loadSplunkTarget(r.connectionId);
      const read = conn
        ? await cached(`cust-split:${r.connectionId}:${(r.indexes ?? ["*"]).join(",")}:${today.day}:${Math.floor(now.getTime() / 300_000)}`, 5 * 60_000, () =>
            readScopeBreakdown(conn.target, r.indexes, today.start, now),
          )
        : null;
      if (!read || !read.ok) {
        errors.push(`${r.name}: ${read ? `${read.kind.replace("_", " ")}: ${read.detail}` : "connection removed"}`);
        continue;
      }
      rows.push(...read.value);
    }
    return { day: today.day, timezone: c.timezone, complete: resources.length > 0 && !errors.length, errors, ...splitUsage(rows) };
  }

  // A customer's usage today against its allowance, its parts by index, host and log type, and the last days.
  @Get("customers/:id/ingestion")
  @CustomerScope({ param: "id" })
  async ingestion(@Param("id") id: string) {
    const c = await one<{ id: string; name: string; timezone: string; status: string }>(
      "SELECT id, name, timezone, status::text AS status FROM customers WHERE id = $1",
      [uuid(id)],
    );
    if (!c) throw new NotFoundException();
    const versions = await query<{
      id: string;
      value: number;
      status: string;
      version: number;
      note: string | null;
      decided_at: string | null;
      decided_by: string | null;
    }>(
      `SELECT b.id, b.expected_value::float8 AS value, b.status::text AS status, b.version, b.provenance_note AS note,
         b.decided_at, u.name AS decided_by
       FROM baseline_items b LEFT JOIN users u ON u.id = b.decided_by
       WHERE b.customer_id = $1 AND b.kind = 'customer_allowance' AND b.status IN ('approved', 'superseded')
       ORDER BY b.version DESC`,
      [c.id],
    );
    const current = versions.find((v) => v.status === "approved") ?? null;
    const latest = current
      ? await one<{ condition: string; evidence: string; explanation: string; detail: Record<string, unknown>; evaluated_at: string }>(
          `SELECT condition::text AS condition, evidence::text AS evidence, explanation, detail, evaluated_at FROM assurance_results
           WHERE baseline_item_id = $1 ORDER BY evaluated_at DESC LIMIT 1`,
          [current.id],
        )
      : null;
    // Recorded violations: customer-local days on which a check found the total over the allowance then in force.
    const violations = versions.length
      ? await query<{ day: string; used: number; allowed: number }>(
          `SELECT to_char((r.evaluated_at AT TIME ZONE $2)::date, 'YYYY-MM-DD') AS day, max((r.detail->>'usedMib')::float8) AS used,
             max((r.detail->>'approvedMib')::float8) AS allowed
           FROM assurance_results r WHERE r.baseline_item_id = ANY($1) AND r.condition = 'broken'
             AND r.evaluated_at > NOW() - interval '90 days'
           GROUP BY 1 ORDER BY 1 DESC`,
          [versions.map((v) => v.id), c.timezone],
        )
      : [];

    // Measured use from each Splunk's licence log: 30 days, hourly, per index (cached 5 min).
    const resources = await customerResources(c.id);
    const now = new Date();
    const today = dayStart(now, c.timezone);
    const from = new Date(today.start.getTime() - 29 * 86_400_000);
    const hours: Array<{ start: Date; mib: number }> = [];
    const todayByIndex: Array<{ splunk: string; index: string; mib: number }> = [];
    const errors: string[] = [];
    for (const r of resources) {
      const conn = await loadSplunkTarget(r.connectionId);
      const read = conn
        ? await cached(`cust-lic:${r.connectionId}:${(r.indexes ?? ["*"]).join(",")}:${today.day}`, 5 * 60_000, () =>
            readScopeHourly(conn.target, r.indexes, from, now),
          )
        : null;
      if (!read || !read.ok) {
        errors.push(`${r.name}: ${read ? `${read.kind.replace("_", " ")}: ${read.detail}` : "connection removed"}`);
        continue;
      }
      for (const h of read.value) {
        hours.push(h);
        if (h.start >= today.start) {
          const row = todayByIndex.find((x) => x.splunk === r.name && x.index === h.index);
          if (row) row.mib += h.mib;
          else todayByIndex.push({ splunk: r.name, index: h.index, mib: h.mib });
        }
      }
    }
    // A Splunk that couldn't be read leaves the total unknown: never a smaller number that looks like the real one.
    const complete = resources.length > 0 && errors.length === 0;
    const days = complete ? dailyTotals(hours, c.timezone, now) : [];
    // No licence-log entry today is "not measured", not 0.
    const usedMib = days[days.length - 1]?.mib ?? null;
    const hoursElapsed = (now.getTime() - today.start.getTime()) / 3_600_000;
    const fresh = latest && Date.now() - new Date(latest.evaluated_at).getTime() < STALE_MINUTES * 60_000;

    const licences = resources.length
      ? await query<{ id: string; name: string; shared: boolean; value: { quotaBytes?: number | null; usedBytes?: number | null; error?: string } | null; observed_at: string | null }>(
          `SELECT k.id, k.name, k.customer_id IS NULL AS shared, f.value, f.observed_at FROM connections k
           LEFT JOIN discovered_facts f ON f.connection_id = k.id AND f.kind = 'license_capacity'
           WHERE k.id = ANY($1) ORDER BY lower(k.name)`,
          [resources.map((r) => r.connectionId)],
        )
      : [];
    const indexAllowances = await query<{ index: string; allowed: number }>(
      `SELECT subject AS index, expected_value::float8 AS allowed FROM baseline_items
       WHERE customer_id = $1 AND kind = 'ingestion_allowance' AND status = 'approved' ORDER BY subject`,
      [c.id],
    );
    return {
      customer: c,
      allowance: current && { id: current.id, mib: current.value, version: current.version, note: current.note, decidedAt: current.decided_at, decidedBy: current.decided_by },
      history: versions.map((v) => ({ mib: v.value, version: v.version, status: v.status, note: v.note, decidedAt: v.decided_at, decidedBy: v.decided_by })),
      check: latest && { ...latest, condition: fresh ? latest.condition : "unknown", stale: !fresh },
      resources,
      today: {
        day: today.day,
        usedMib,
        percent: usedMib !== null && current ? (usedMib / current.value) * 100 : null,
        hoursElapsed,
        projection: dayProjection(usedMib, hoursElapsed),
        byIndex: todayByIndex.sort((a, b) => b.mib - a.mib).map((x) => ({ ...x, mib: Math.round(x.mib * 10000) / 10000 })),
      },
      days,
      errors,
      violations,
      licences: licences.map((k) => ({
        id: k.id,
        name: k.name,
        shared: k.shared,
        quotaBytes: k.value?.quotaBytes ?? null,
        usedBytes: k.value?.usedBytes ?? null,
        error: k.value ? (k.value.error ?? null) : "Not read yet. It is read on the next Splunk health check.",
        observedAt: k.observed_at,
      })),
      indexAllowances,
    };
  }

  // Shared Splunks and their indexes, for assigning: which are this customer's, free, or another customer's.
  @Get("customers/:id/ingestion-scope")
  @CustomerScope({ param: "id" })
  async scope(@Param("id") id: string) {
    const customerId = uuid(id);
    const rows = await query<{ connection_id: string; name: string; index: string; owner: string | null }>(
      `SELECT k.id AS connection_id, k.name, f.subject AS index, ci.customer_id AS owner
       FROM connections k JOIN discovered_facts f ON f.connection_id = k.id AND f.kind IN ('index_activity', 'index_config')
       LEFT JOIN customer_indexes ci ON ci.connection_id = k.id AND ci.index_name = f.subject
       WHERE k.kind::text = ANY($1) AND k.customer_id IS NULL AND f.subject !~ '^_'
       GROUP BY 1, 2, 3, 4 ORDER BY lower(k.name), 3`,
      [siemKinds()],
    );
    const shared = new Map<string, { connectionId: string; name: string; indexes: Array<{ index: string; owner: "this" | null }>; taken: number }>();
    for (const r of rows) {
      const s = shared.get(r.connection_id) ?? { connectionId: r.connection_id, name: r.name, indexes: [], taken: 0 };
      // Other customers' indexes are only counted, never named: a user limited to this customer doesn't see them.
      if (r.owner && r.owner !== customerId) s.taken++;
      else s.indexes.push({ index: r.index, owner: r.owner ? "this" : null });
      shared.set(r.connection_id, s);
    }
    return { shared: [...shared.values()] };
  }

  // Assign an index of a shared Splunk to this customer, or take it back.
  @Post("customers/:id/ingestion-scope")
  @Roles("admin", "soc_lead")
  @CustomerScope({ param: "id" })
  async assign(@Param("id") id: string, @Body() body: Record<string, unknown>, @Req() req: AuthedRequest) {
    const customerId = uuid(id);
    const connectionId = uuid(String(body?.connectionId ?? ""));
    const index = String(body?.index ?? "");
    if (!isIndexName(index) || index.startsWith("_")) throw new BadRequestException("index must be a customer index name.");
    if (typeof body?.assigned !== "boolean") throw new BadRequestException("assigned must be true or false.");
    if (!(await one("SELECT 1 FROM customers WHERE id = $1", [customerId]))) throw new NotFoundException();
    const k = await one<{ customer_id: string | null }>("SELECT customer_id FROM connections WHERE id = $1 AND kind::text = ANY($2)", [connectionId, siemKinds()]);
    if (!k) throw new NotFoundException();
    if (k.customer_id) throw new BadRequestException("This Splunk belongs to one customer as a whole; only a shared Splunk's indexes are assigned.");
    if (body.assigned) {
      const row = await one<{ customer_id: string }>(
        `INSERT INTO customer_indexes (connection_id, index_name, customer_id, assigned_by) VALUES ($1, $2, $3, $4)
         ON CONFLICT (connection_id, index_name) DO UPDATE SET connection_id = EXCLUDED.connection_id RETURNING customer_id`,
        [connectionId, index, customerId, req.auth.user.id],
      );
      if (row?.customer_id !== customerId) throw new ConflictException("This index is already assigned to another customer. Remove it there first.");
    } else {
      const gone = await one("DELETE FROM customer_indexes WHERE connection_id = $1 AND index_name = $2 AND customer_id = $3 RETURNING 1", [connectionId, index, customerId]);
      if (!gone) return { ok: true };
    }
    await audit(
      req.auth.user,
      body.assigned ? "customer.index_assigned" : "customer.index_unassigned",
      { type: "customer", id: customerId },
      { connectionId, index },
      clientIp(req),
    );
    return { ok: true };
  }
}
