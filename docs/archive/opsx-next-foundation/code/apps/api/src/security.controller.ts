import { Controller, Get, Query } from "@nestjs/common";
import type { ConnectionChoice, CoverageNote, SecurityOverview, SecurityRow, TopologyView } from "@opsx/contracts";
import { buildTopology, collector, indicators, type TopologyLink, type TopologyRow, type Unread } from "@opsx/aws";
import { isUuid, type Tx } from "@opsx/db";
import { Auth } from "./auth/guard";
import { ctxOf, type AuthContext } from "./auth/session";
import { inContext } from "./db";
import { problems } from "./http";

// Security & IAM and Architecture & Topology (Phase 3c). Read-only views over what discovery stored; the rules and
// the diagram are ported unchanged from OpsX v2 (exposure.ts, topology.ts). Every finding cites the configuration it
// comes from; anything OpsX couldn't read is named as unread, never drawn or counted as absent.

const FINDING_TYPES = ["guardduty_finding", "securityhub_finding", "inspector_finding", "access_analyzer_finding"];
const IDENTITY_TYPES = ["iam_account", "iam_credentials", "iam_user", "iam_role", "iam_group", "iam_policy"];
const POSTURE_TYPES = ["cloudtrail_trail", "config_recorder", "kms_key", "waf_web_acl", "s3_bucket_security"];

async function choose(
  tx: Tx,
  connection: string | undefined,
): Promise<{ connections: ConnectionChoice[]; chosen: ConnectionChoice | null }> {
  if (connection && !isUuid(connection)) throw problems.notFound("That AWS connection");
  const connections = await tx.query<ConnectionChoice>(
    `SELECT c.id, c.tenant_id, e.name AS environment_name, t.name AS tenant_name, c.aws_account_id
     FROM aws_connections c JOIN environments e ON e.id = c.environment_id JOIN tenants t ON t.id = c.tenant_id ORDER BY t.name, e.name`,
  );
  const chosen = connection ? (connections.find((c) => c.id === connection) ?? null) : (connections[0] ?? null);
  if (connection && !chosen) throw problems.notFound("That AWS connection");
  return { connections, chosen };
}

/** Why a read is missing, in words, or null when the last read was complete. */
async function unreadOf(
  tx: Tx,
  connectionId: string,
): Promise<{ fn: Unread; list: { region: string; collector: string; why: string }[] }> {
  const rows = await tx.query<{ region: string; collector: string; state: string; missing_action: string | null }>(
    "SELECT region, collector, state, missing_action FROM aws_coverage WHERE connection_id = $1",
    [connectionId],
  );
  const why = (r: (typeof rows)[number]) =>
    r.state === "complete"
      ? null
      : r.state === "denied"
        ? `no permission${r.missing_action ? ` (${r.missing_action})` : ""}`
        : r.state === "never"
          ? "not read yet"
          : r.state === "not_enabled"
            ? "the service isn't enabled in this account"
            : r.state === "budget_paused"
              ? "paused by the daily budget"
              : r.state === "partial"
                ? "partly read"
                : "the last read failed";
  const map = new Map(rows.map((r) => [`${r.region}|${r.collector}`, why(r)]));
  return {
    fn: (region, c) => map.get(`${region}|${c}`) ?? map.get(`global|${c}`) ?? "not read yet",
    list: rows
      .filter((r) => r.state !== "complete")
      .map((r) => ({ region: r.region, collector: r.collector, why: why(r)! })),
  };
}

const rowsOf = (tx: Tx, connectionId: string) =>
  tx.query<TopologyRow & { category: string }>(
    `SELECT region || '|' || type || '|' || resource_id AS id, region, type, resource_id, name, state, tags, config, status,
            observed_at, category
     FROM aws_resources WHERE connection_id = $1 AND gone_at IS NULL`,
    [connectionId],
  );

const view = (r: TopologyRow): SecurityRow => ({
  type: r.type,
  region: r.region,
  resource_id: r.resource_id,
  name: r.name,
  state: r.state,
  config: r.config,
  status: r.status,
  observed_at: r.observed_at,
});

@Controller("aws")
export class SecurityController {
  @Get("security")
  security(@Auth() a: AuthContext, @Query("connection") connection?: string): Promise<SecurityOverview> {
    return inContext(ctxOf(a), async (tx) => {
      const { connections, chosen } = await choose(tx, connection);
      const empty: SecurityOverview = {
        connections,
        connectionId: null,
        readAt: null,
        coverage: [],
        exposure: [],
        findings: [],
        identities: [],
        posture: [],
      };
      if (!chosen) return empty;
      const rows = await rowsOf(tx, chosen.id);
      const unread = await unreadOf(tx, chosen.id);
      const security = rows.filter((r) => r.category === "security" || r.category === "identity");
      const coverage = await tx.query<CoverageNote>(
        `SELECT collector, '' AS title, region, state, missing_action, last_success FROM aws_coverage
         WHERE connection_id = $1 ORDER BY collector, region`,
        [chosen.id],
      );
      const sevRank: Record<string, number> = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };
      const sev = (r: TopologyRow) => sevRank[String(r.config.severity ?? "").toUpperCase()] ?? 4;
      return {
        connections,
        connectionId: chosen.id,
        readAt: security.reduce<string | null>((m, r) => (!m || r.observed_at > m ? r.observed_at : m), null),
        coverage: coverage
          .filter((c) => ["identity", "security"].includes(collector(c.collector)?.category ?? ""))
          .map((c) => ({ ...c, title: collector(c.collector)?.title ?? c.collector })),
        exposure: indicators(rows, Date.now(), unread.fn),
        findings: rows
          .filter((r) => FINDING_TYPES.includes(r.type))
          .sort((x, y) => sev(x) - sev(y))
          .map(view),
        identities: rows.filter((r) => IDENTITY_TYPES.includes(r.type)).map(view),
        posture: rows.filter((r) => POSTURE_TYPES.includes(r.type)).map(view),
      };
    });
  }

  @Get("topology")
  topology(@Auth() a: AuthContext, @Query("connection") connection?: string): Promise<TopologyView> {
    return inContext(ctxOf(a), async (tx) => {
      const { connections, chosen } = await choose(tx, connection);
      if (!chosen) return { connections, connectionId: null, readAt: null, topology: null, unread: [] };
      const rows = (await rowsOf(tx, chosen.id)).filter((r) => r.category !== "security" && r.category !== "identity");
      const links = await tx.query<TopologyLink>(
        "SELECT region, from_type, from_id, relation, to_type, to_id, layer, evidence FROM aws_resource_links WHERE connection_id = $1",
        [chosen.id],
      );
      const unread = await unreadOf(tx, chosen.id);
      return {
        connections,
        connectionId: chosen.id,
        readAt: rows.reduce<string | null>((m, r) => (!m || r.observed_at > m ? r.observed_at : m), null),
        topology: rows.length ? buildTopology(rows, links, unread.fn) : null,
        unread: unread.list,
      };
    });
  }
}
