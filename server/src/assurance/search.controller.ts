import { Controller, Get, Query } from "@nestjs/common";
import { query } from "../db";
import { splitSource } from "./baseline";

// Global search (Ctrl+K): jump straight to a customer, Splunk server, open issue, change or watched source.
// Read-only; each group is capped so one broad word cannot return the whole database.

const LIMIT = 6;
const SOURCE_KINDS = [
  "telemetry_index",
  "telemetry_host",
  "telemetry_sourcetype",
];

export interface Hit {
  type: "customer" | "server" | "issue" | "change" | "source" | "resource";
  id: string;
  title: string;
  sub: string;
  to: string;
  condition: string | null;
}

@Controller()
export class SearchController {
  // Global search: customers, Splunk servers, hosts, open problems, changes. Each group is capped.
  @Get("search")
  async search(@Query("q") raw?: string): Promise<{ hits: Hit[] }> {
    const q = (raw ?? "").trim().slice(0, 80);
    if (!q) return { hits: [] };
    const like = `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;

    const customers = await query<{
      id: string;
      name: string;
      code: string;
      status: string;
    }>(
      `SELECT id, name, code, status::text AS status FROM customers
       WHERE name ILIKE $1 OR code ILIKE $1 ORDER BY lower(name) LIMIT $2`,
      [like, LIMIT],
    );
    const servers = await query<{
      id: string;
      name: string;
      host: string;
      customer: string | null;
    }>(
      `SELECT k.id, k.name, k.host, c.name AS customer FROM connections k LEFT JOIN customers c ON c.id = k.customer_id
       WHERE k.kind = 'splunk' AND (k.name ILIKE $1 OR k.host ILIKE $1) ORDER BY lower(k.name) LIMIT $2`,
      [like, LIMIT],
    );
    const issues = await query<{
      id: string;
      title: string;
      condition: string;
      customer: string | null;
      opened_at: string;
    }>(
      `SELECT i.id, i.title, i.condition::text AS condition, c.name AS customer, i.opened_at
       FROM issues i LEFT JOIN customers c ON c.id = i.customer_id
       WHERE i.closed_at IS NULL AND (i.title ILIKE $1 OR c.name ILIKE $1)
       ORDER BY CASE i.condition WHEN 'broken' THEN 0 WHEN 'degraded' THEN 1 ELSE 2 END, i.opened_at DESC LIMIT $2`,
      [like, LIMIT],
    );
    const changes = await query<{
      id: string;
      number: number;
      title: string;
      status: string;
      customer: string | null;
    }>(
      `SELECT r.id, r.number, r.title, r.status::text AS status, c.name AS customer
       FROM change_requests r LEFT JOIN customers c ON c.id = r.customer_id
       WHERE r.title ILIKE $1 OR ('CR-' || r.number) ILIKE $1 OR r.number::text = $3
       ORDER BY r.requested_at DESC LIMIT $2`,
      [like, LIMIT, q.replace(/^cr-?/i, "")],
    );
    // Watched indexes, hosts and log types: answers "which customer sends this host?".
    const sources = await query<{
      customer_id: string;
      kind: string;
      subject: string;
      customer: string;
    }>(
      `SELECT DISTINCT ON (b.customer_id, b.kind, b.subject) b.customer_id, b.kind, b.subject, c.name AS customer
       FROM baseline_items b JOIN customers c ON c.id = b.customer_id
       WHERE b.status = 'approved' AND b.kind = ANY($3)
         AND (CASE WHEN b.kind = 'telemetry_index' THEN b.subject ELSE substr(b.subject, strpos(b.subject, '/') + 1) END) ILIKE $1
       ORDER BY b.customer_id, b.kind, b.subject LIMIT $2`,
      [like, LIMIT, SOURCE_KINDS],
    );

    // Anything discovered or recorded: opens the resource in its technical context.
    const resources = await query<{
      key: string;
      name: string;
      kind: string;
      customer_id: string | null;
      customer: string | null;
    }>(
      `SELECT * FROM (
         SELECT DISTINCT ON (k.id, f.kind, f.res)
           (CASE f.kind WHEN 'index_activity' THEN 'index:' WHEN 'host_activity' THEN 'host:' ELSE 'forwarder:' END) || k.id || ':' || f.res AS key,
           f.res AS name, replace(f.kind, '_activity', '') AS kind, k.customer_id, c.name AS customer
         FROM (SELECT connection_id, kind, CASE WHEN kind = 'host_activity' THEN substr(subject, strpos(subject, '/') + 1) ELSE subject END AS res
               FROM discovered_facts WHERE kind IN ('index_activity', 'host_activity', 'forwarder')) f
         JOIN connections k ON k.id = f.connection_id LEFT JOIN customers c ON c.id = k.customer_id
         WHERE f.res ILIKE $1
         UNION ALL
         SELECT 'logtype:' || k.id || ':' || f.subject, substr(f.subject, strpos(f.subject, '|') + 1), 'log type',
           k.customer_id, c.name
         FROM discovered_facts f JOIN connections k ON k.id = f.connection_id LEFT JOIN customers c ON c.id = k.customer_id
         WHERE f.kind = 'logtype_pattern' AND f.subject ILIKE $1
         UNION ALL
         SELECT 'm:' || n.id, n.name, replace(n.kind, '_', ' '), n.customer_id, c.name
         FROM topology_nodes n LEFT JOIN customers c ON c.id = n.customer_id
         WHERE n.name ILIKE $1 OR n.address ILIKE $1
       ) r ORDER BY lower(r.name) LIMIT $2`,
      [like, LIMIT * 2],
    );

    const KIND: Record<string, string> = {
      telemetry_index: "index",
      telemetry_host: "host",
      telemetry_sourcetype: "log type",
    };
    return {
      hits: [
        ...customers.map((c) => ({
          type: "customer" as const,
          id: c.id,
          title: c.name,
          sub: `customer · ${c.code} · ${c.status}`,
          to: `/customers/${c.id}`,
          condition: null,
        })),
        ...servers.map((s) => ({
          type: "server" as const,
          id: s.id,
          title: s.name,
          sub: `Splunk · ${s.host} · ${s.customer ?? "shared"}`,
          to: `/infrastructure/${s.id}`,
          condition: null,
        })),
        ...issues.map((i) => ({
          type: "issue" as const,
          id: i.id,
          title: i.title,
          sub: `open issue · ${i.customer ?? "shared"}`,
          to: `/issues/${i.id}`,
          condition: i.condition,
        })),
        ...changes.map((r) => ({
          type: "change" as const,
          id: r.id,
          title: r.title,
          sub: `CR-${r.number} · ${r.status.replace("_", " ")} · ${r.customer ?? "shared"}`,
          to: `/changes?id=${r.id}`,
          condition: null,
        })),
        ...resources.map((r) => ({
          type: "resource" as const,
          id: r.key,
          title: r.name,
          sub: `${r.kind} · ${r.customer ?? "shared"}`,
          to: r.customer_id
            ? `/topology/relationships?customer=${r.customer_id}&node=${encodeURIComponent(r.key)}`
            : "/topology",
          condition: null,
        })),
        ...sources.map((s) => ({
          type: "source" as const,
          id: `${s.customer_id}:${s.kind}:${s.subject}`,
          title:
            s.kind === "telemetry_index"
              ? s.subject
              : splitSource(s.subject).value,
          sub:
            s.kind === "telemetry_index"
              ? `index · ${s.customer}`
              : `${KIND[s.kind]} in ${splitSource(s.subject).index} · ${s.customer}`,
          to: `/customers/${s.customer_id}/map`,
          condition: null,
        })),
      ],
    };
  }
}
