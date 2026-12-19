import { Controller, Get, Query } from "@nestjs/common";
import type {
  Condition,
  CoverageState,
  MetricSeries,
  MonitoringRow,
  MonitoringSummary,
  ResourceDetail,
  ResourceLink,
  ResourceList,
  ResourceListRow,
} from "@opsx/contracts";
import { collector, instanceHealth } from "@opsx/aws";
import { isUuid, type Tx } from "@opsx/db";
import { Auth } from "./auth/guard";
import { ctxOf, type AuthContext } from "./auth/session";
import { inContext } from "./db";
import { problems } from "./http";

// Infrastructure Explorer and Monitoring & Health (Phase 2b). Everything here is what discovery stored, with when it
// was read. Health is computed by @opsx/aws instanceHealth: no fresh evidence → unknown, never healthy.

const LIST_COLS = `r.connection_id, r.tenant_id, t.name AS tenant_name, e.name AS environment_name, c.aws_account_id, r.region, r.type,
  r.resource_id, r.name, r.state, r.category, r.observed_at, r.status_at`;
const LIST_FROM = `FROM aws_resources r JOIN aws_connections c ON c.id = r.connection_id JOIN tenants t ON t.id = r.tenant_id
  JOIN environments e ON e.id = c.environment_id`;

const text = (v: unknown, max = 200) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);

interface StatusCov {
  connection_id: string;
  region: string;
  state: CoverageState;
  last_success: Date | null;
}

async function statusCoverage(tx: Tx): Promise<Map<string, StatusCov>> {
  const rows = await tx.query<StatusCov>(
    "SELECT connection_id, region, state, last_success FROM aws_coverage WHERE collector = 'monitor.status'",
  );
  return new Map(rows.map((r) => [`${r.connection_id}|${r.region}`, r]));
}

async function alarmsByInstance(
  tx: Tx,
  connectionId?: string,
): Promise<Map<string, { name: string; state: string | null }[]>> {
  const rows = await tx.query<{ connection_id: string; to_id: string; name: string; state: string | null }>(
    `SELECT l.connection_id, l.to_id, a.resource_id AS name, a.state
     FROM aws_resource_links l
     JOIN aws_resources a ON a.connection_id = l.connection_id AND a.region = l.region AND a.type = 'cloudwatch_alarm'
       AND a.resource_id = l.from_id AND a.gone_at IS NULL
     WHERE l.relation = 'monitors' AND l.to_type = 'ec2_instance' AND ($1::uuid IS NULL OR l.connection_id = $1)`,
    [connectionId ?? null],
  );
  const m = new Map<string, { name: string; state: string | null }[]>();
  for (const r of rows) {
    const k = `${r.connection_id}|${r.to_id}`;
    m.set(k, [...(m.get(k) ?? []), { name: r.name, state: r.state }]);
  }
  return m;
}

@Controller("aws")
export class ResourcesController {
  @Get("resources")
  async list(
    @Auth() a: AuthContext,
    @Query("type") type?: string,
    @Query("region") region?: string,
    @Query("category") category?: string,
    @Query("connection") connection?: string,
    @Query("q") q?: string,
    @Query("gone") gone?: string,
    @Query("limit") limitRaw?: string,
    @Query("offset") offsetRaw?: string,
  ): Promise<ResourceList> {
    const limit = Math.min(Math.max(Number(limitRaw) || 50, 1), 200);
    const offset = Math.min(Math.max(Number(offsetRaw) || 0, 0), 100_000);
    if (connection && !isUuid(connection)) throw problems.notFound("That AWS connection");
    const params = [
      text(type, 60),
      text(region, 30),
      text(category, 30),
      connection ?? null,
      text(q, 100),
      gone === "1",
    ];
    const where = `WHERE ($1::text IS NULL OR r.type = $1) AND ($2::text IS NULL OR r.region = $2) AND ($3::text IS NULL OR r.category = $3)
      AND ($4::uuid IS NULL OR r.connection_id = $4)
      AND ($5::text IS NULL OR r.resource_id ILIKE '%' || $5 || '%' OR r.name ILIKE '%' || $5 || '%')
      AND (CASE WHEN $6 THEN r.gone_at IS NOT NULL ELSE r.gone_at IS NULL END)`;
    return inContext(ctxOf(a), async (tx) => {
      const items = await tx.query<ResourceListRow>(
        `SELECT ${LIST_COLS} ${LIST_FROM} ${where} ORDER BY r.type, r.name NULLS LAST, r.resource_id LIMIT ${limit} OFFSET ${offset}`,
        params,
      );
      const total = (await tx.one<{ n: number }>(`SELECT count(*)::int AS n ${LIST_FROM} ${where}`, params))!.n;
      // Facets ignore their own filter, so every option shows how many it would give.
      const facet = async (col: string, idx: number) => {
        const p = [...params];
        p[idx] = null;
        return tx.query<{ key: string; n: number }>(
          `SELECT r.${col} AS key, count(*)::int AS n ${LIST_FROM} ${where} GROUP BY 1 ORDER BY 2 DESC`,
          p,
        );
      };
      const oldest = await tx.one<{ at: string | null }>(
        `SELECT min(r.observed_at) AS at ${LIST_FROM} WHERE r.gone_at IS NULL`,
      );
      return {
        items,
        total,
        facets: {
          types: await facet("type", 0),
          regions: await facet("region", 1),
          categories: await facet("category", 2),
        },
        oldestRead: oldest?.at ?? null,
      };
    });
  }

  @Get("resource")
  async one(
    @Auth() a: AuthContext,
    @Query("connection") connection: string,
    @Query("region") region: string,
    @Query("type") type: string,
    @Query("id") id: string,
  ): Promise<ResourceDetail> {
    if (!isUuid(connection) || !text(region, 30) || !text(type, 60) || !text(id, 2048))
      throw problems.notFound("That resource");
    return inContext(ctxOf(a), async (tx) => {
      const resource = await tx.one<ResourceDetail["resource"]>(
        `SELECT ${LIST_COLS}, r.arn, r.tags, r.config, r.status, r.collector, r.service, r.gone_at, r.source_time
         ${LIST_FROM} WHERE r.connection_id = $1 AND r.region = $2 AND r.type = $3 AND r.resource_id = $4`,
        [connection, region, type, id],
      );
      if (!resource) throw problems.notFound("That resource");
      const coverage = await tx.one<ResourceDetail["coverage"] & object>(
        "SELECT state, last_success, note FROM aws_coverage WHERE connection_id = $1 AND region = $2 AND collector = $3",
        [connection, collector(resource.collector)?.scope === "global" ? "global" : region, resource.collector],
      );
      const links = await tx.query<ResourceLink>(
        `SELECT 'out' AS direction, l.relation, l.to_type AS type, l.to_id AS id, x.name, x.resource_id IS NOT NULL AS known, l.layer, l.evidence
         FROM aws_resource_links l LEFT JOIN aws_resources x ON x.connection_id = l.connection_id AND x.type = l.to_type
           AND x.resource_id = l.to_id AND x.gone_at IS NULL
         WHERE l.connection_id = $1 AND l.from_type = $2 AND l.from_id = $3
         UNION ALL
         SELECT 'in', l.relation, l.from_type, l.from_id, x.name, x.resource_id IS NOT NULL, l.layer, l.evidence
         FROM aws_resource_links l LEFT JOIN aws_resources x ON x.connection_id = l.connection_id AND x.type = l.from_type
           AND x.resource_id = l.from_id AND x.gone_at IS NULL
         WHERE l.connection_id = $1 AND l.to_type = $2 AND l.to_id = $3`,
        [connection, type, id],
      );
      const changes = await tx.query<ResourceDetail["changes"][number]>(
        `SELECT kind, fields, before, after, detected_at FROM aws_resource_changes
         WHERE connection_id = $1 AND region = $2 AND type = $3 AND resource_id = $4 ORDER BY detected_at DESC LIMIT 50`,
        [connection, region, type, id],
      );
      let health = null;
      let metrics: MetricSeries[] = [];
      let alarms: { name: string; state: string | null }[] = [];
      if (type === "ec2_instance") {
        const cov = (await statusCoverage(tx)).get(`${connection}|${region}`);
        alarms = (await alarmsByInstance(tx, connection)).get(`${connection}|${id}`) ?? [];
        health = instanceHealth({
          state: resource.state,
          status: resource.status as never,
          statusAt: resource.status_at ? new Date(resource.status_at) : null,
          coverage: cov ? { state: cov.state, lastSuccess: cov.last_success } : null,
          alarms,
          now: Date.now(),
        });
        const pts = await tx.query<{ metric: MetricSeries["metric"]; at: string; value: number }>(
          `SELECT metric, at, value FROM aws_metrics WHERE connection_id = $1 AND resource_id = $2 AND at > now() - interval '24 hours'
           ORDER BY metric, at`,
          [connection, id],
        );
        const by = new Map<MetricSeries["metric"], MetricSeries["points"]>();
        for (const p of pts) by.set(p.metric, [...(by.get(p.metric) ?? []), { at: p.at, value: p.value }]);
        metrics = (["cpu", "net_in", "net_out", "status_failed"] as const).map((m) => ({
          metric: m,
          points: by.get(m) ?? [],
        }));
      }
      const apiCalls = await tx.query<ResourceDetail["apiCalls"][number]>(
        `SELECT event_time, event_name, actor, outcome, error_code FROM aws_cloudtrail_events
         WHERE connection_id = $1 AND (resources @> jsonb_build_array(jsonb_build_object('name', $2::text))
           OR ($3::text IS NOT NULL AND resources @> jsonb_build_array(jsonb_build_object('name', $3::text))))
         ORDER BY event_time DESC LIMIT 20`,
        [connection, id, resource.arn],
      );
      return { resource, coverage, links, changes, health, metrics, alarms, apiCalls };
    });
  }

  @Get("monitoring")
  async monitoring(@Auth() a: AuthContext): Promise<MonitoringSummary> {
    return inContext(ctxOf(a), async (tx) => {
      const rows = await tx.query<{
        connection_id: string;
        tenant_name: string;
        environment_name: string;
        region: string;
        resource_id: string;
        name: string | null;
        state: string | null;
        instance_type: string | null;
        status: Record<string, unknown> | null;
        status_at: Date | null;
      }>(
        `SELECT r.connection_id, t.name AS tenant_name, e.name AS environment_name, r.region, r.resource_id, r.name, r.state,
                r.config->>'instanceType' AS instance_type, r.status, r.status_at
         ${LIST_FROM} WHERE r.type = 'ec2_instance' AND r.gone_at IS NULL ORDER BY t.name, r.name NULLS LAST`,
      );
      const cov = await statusCoverage(tx);
      const alarmMap = await alarmsByInstance(tx);
      const now = Date.now();
      const instances: MonitoringRow[] = rows.map((r) => {
        const c = cov.get(`${r.connection_id}|${r.region}`);
        return {
          connection_id: r.connection_id,
          tenant_name: r.tenant_name,
          environment_name: r.environment_name,
          region: r.region,
          resource_id: r.resource_id,
          name: r.name,
          instance_type: r.instance_type,
          health: instanceHealth({
            state: r.state,
            status: r.status as never,
            statusAt: r.status_at,
            coverage: c ? { state: c.state, lastSuccess: c.last_success } : null,
            alarms: alarmMap.get(`${r.connection_id}|${r.resource_id}`) ?? [],
            now,
          }),
        };
      });
      const order: Record<Condition, number> = { broken: 0, degraded: 1, unknown: 2, not_running: 3, healthy: 4 };
      instances.sort((x, y) => order[x.health.condition] - order[y.health.condition]);
      const counts: Record<Condition, number> = { healthy: 0, degraded: 0, broken: 0, not_running: 0, unknown: 0 };
      for (const i of instances) counts[i.health.condition]++;
      const alarms = await tx.query<MonitoringSummary["alarms"][number]>(
        `SELECT connection_id, region, resource_id AS name, state, status->>'since' AS since, status->>'reason' AS reason
         FROM aws_resources WHERE type = 'cloudwatch_alarm' AND gone_at IS NULL AND state <> 'OK'
         ORDER BY CASE state WHEN 'ALARM' THEN 0 ELSE 1 END, resource_id`,
      );
      const connections = (await tx.one<{ n: number }>("SELECT count(*)::int AS n FROM aws_connections"))!.n;
      return { instances, alarms, counts, connections };
    });
  }
}
