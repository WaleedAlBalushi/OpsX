import {
  BadRequestException,
  Controller,
  Get,
  NotFoundException,
  Param,
  Query,
  Req,
} from "@nestjs/common";
import { one, query } from "../db";
import { audit, clientIp } from "../audit";
import type { AuthedRequest } from "../auth/guard";
import { uuid } from "../validate";
import { billings, summarize, type DayRow } from "./billing";
import { CE_SERVICE } from "./cost-analysis";
import { COLLECTORS, collector } from "./collectors";
import { CATEGORY_LABEL, type AwsCategory } from "./collectors/types";
import { GLOBAL } from "./discovery";
import { indicators } from "./exposure";
import { denialCause } from "./denial";
import { buildCommandCenter, type CheckRef, type Figure } from "./command-center";
import { accounts, authOf, scopeRegions } from "./inventory";
import { configHistory } from "./config-history";
import { compareSince, correlateIssues, type ChangeRow } from "./investigate";
import { buildResource360, type OpsxContext, type Unread } from "./resource360";
import { customerFor, resourceOwner, type TagRule } from "./tag-rules";
import { health, type Link, type Row } from "./topology";

// AWS intelligence views built on the discovered graph (plan §14): the account Overview and Resource 360°.
// Read-only. Every figure is either read from AWS, OpsX analysis that names its rule, or "unknown" with the reason.

interface Cov {
  region: string;
  collector: string;
  state: string;
  missing_action: string | null;
  last_success: string | null;
}
export function unreadFrom(cov: Cov[], off: string[] = []): Unread {
  return (region, c) => {
    if (off.includes(c)) return "switched off in OpsX";
    const x = cov.find((v) => v.region === region && v.collector === c);
    const st = x?.state ?? "never";
    if (st === "complete" || st === "partial") return null;
    if (st === "denied")
      return `no permission${x?.missing_action ? ` (${x.missing_action})` : ""}`;
    return st === "failed"
      ? "the read failed"
      : st === "never"
        ? "not read yet"
        : st.replace(/_/g, " ");
  };
}

async function costData() {
  const [b] = await billings();
  if (!b) return null;
  const days = (
    await query<DayRow & { period: Date | string; amount: string | number }>(
      "SELECT period, key, amount, unit, estimated FROM aws_cost_points WHERE billing_id = $1 AND granularity = 'day' AND dimension = 'service' ORDER BY period",
      [b.id],
    )
  ).map((d) => ({
    ...d,
    period:
      typeof d.period === "string"
        ? d.period.slice(0, 10)
        : new Date(d.period).toISOString().slice(0, 10),
    amount: Number(d.amount),
  }));
  const data = Object.fromEntries(
    (
      await query<{ part: string; data: any; read_at: string }>(
        "SELECT part, data, read_at FROM aws_billing_data WHERE billing_id = $1",
        [b.id],
      )
    ).map((d) => [d.part, { data: d.data, read_at: d.read_at }]),
  );
  return {
    billing: {
      id: b.id,
      name: b.name,
      account: b.account_id,
      lastRefresh: b.last_refresh,
    },
    summary: summarize(days),
    data,
  };
}

// OpsX records an AWS resource can be linked to: server / Splunk connections (by host), the account's customers, and
// open issues. Shared by Resource 360° and Security & IAM.
export async function loadOpsx(accountId: string): Promise<OpsxContext> {
  return {
    connections: await query(
      `SELECT k.id, k.name, k.kind::text AS kind, k.host, k.customer_id, c.name AS customer, k.status::text AS status
       FROM connections k LEFT JOIN customers c ON c.id = k.customer_id WHERE k.kind::text NOT IN ('aws', 'aws_billing', 'slack', 'email')
         -- Only connections with a host can point at an instance. AWS SSM channels (file reader, config reader, Splunk
         -- control) have none, and one without a host made Resource 360 and Security & IAM fail (1 Dec).
         AND NULLIF(btrim(k.host), '') IS NOT NULL`,
    ),
    accountCustomers: await query(
      "SELECT c.id, c.name FROM aws_account_customers ac JOIN customers c ON c.id = ac.customer_id WHERE ac.account_id = $1",
      [accountId],
    ),
    issues: await query(
      "SELECT id, title, condition::text AS condition, connection_id, customer_id, opened_at FROM issues WHERE closed_at IS NULL ORDER BY opened_at DESC LIMIT 500",
    ),
    hostMetrics: Object.fromEntries(
      (
        await query<{
          connection_id: string;
          value: { hosts?: unknown };
          observed_at: string;
        }>(
          "SELECT connection_id, value, observed_at FROM discovered_facts WHERE kind = 'host_metrics' AND observed_at > NOW() - interval '1 hour'",
        )
      ).map((f) => [
        f.connection_id,
        {
          observedAt: f.observed_at,
          hosts: Array.isArray(f.value?.hosts)
            ? (f.value.hosts as never[])
            : [],
        },
      ]),
    ),
  };
}

// Resource types a customer's AWS block lists (things a service runs on; networking stays in the map).
const CUSTOMER_TYPES = ["ec2_instance", "ebs_volume", "rds_instance", "rds_cluster", "lambda_function", "dynamodb_table", "s3_bucket", "load_balancer", "elastic_ip", "ecs_service", "eks_cluster"];

const SEEN_TYPES_OF = (c: AwsCategory) =>
  COLLECTORS.filter((x) => x.category === c);

// Plain words for configuration fields that changed (Command Center timeline).
const FIELD_WORD: Record<string, string> = {
  ingress: "inbound rules",
  egress: "outbound rules",
  state: "state",
  tags: "tags",
  instanceType: "instance type",
  securityGroups: "security groups",
  sizeGiB: "size",
  volumeType: "volume type",
  attachments: "attachment",
  routes: "routes",
};

@Controller("aws")
export class AwsIntelController {
  // Resource 360°: one resource with everything OpsX knows about it, each part labelled by its source.
  @Get("resource360/:rowId")
  async resource360(@Param("rowId") rowId: string, @Req() req: AuthedRequest) {
    const t = await one<
      Row & {
        account_id: string;
        arn: string | null;
        first_seen: string;
        gone_at: string | null;
        source: string;
        collector: string;
        category: string;
      }
    >("SELECT * FROM aws_resources WHERE id = $1", [uuid(rowId)]);
    if (!t) throw new NotFoundException();
    const [a] = await accounts(t.account_id);
    if (!a) throw new NotFoundException();
    // Activity Log: a view is recorded once per person, resource and hour.
    const seen = await one(
      "SELECT 1 FROM audit_log WHERE actor_user_id = $1 AND action = 'aws.resource_viewed' AND target_id = $2 AND at > NOW() - interval '1 hour' LIMIT 1",
      [req.auth.user.id, t.id],
    );
    if (!seen)
      await audit(
        req.auth.user,
        "aws.resource_viewed",
        { type: "aws_resource", id: t.id },
        {
          account: a.account_id,
          account_ref: a.id,
          region: t.region,
          type: t.type,
          resource_id: t.resource_id,
          name: t.name,
        },
        clientIp(req),
      );
    const meta = await one<{ name: string; identity: string | null }>(
      "SELECT k.name, a.identity FROM aws_accounts a JOIN connections k ON k.id = a.connection_id WHERE a.id = $1",
      [a.id],
    );
    const rows = await query<Row>(
      `SELECT id, region, type, resource_id, name, state, tags, config, status, observed_at FROM aws_resources
       WHERE account_id = $1 AND gone_at IS NULL AND (region = $2 OR region = 'global') LIMIT 30000`,
      [a.id, t.region],
    );
    if (t.gone_at) rows.push(t);
    const links = await query<Link>(
      `SELECT region, from_type, from_id, relation, to_type, to_id, layer, evidence FROM aws_resource_links
       WHERE account_id = $1 AND (region = $2 OR region = 'global') LIMIT 60000`,
      [a.id, t.region],
    );
    const cov = await query<Cov>(
      "SELECT region, collector, state, missing_action, last_success FROM aws_coverage WHERE account_id = $1",
      [a.id],
    );
    const ctx = await loadOpsx(a.id);
    // Whose resource this is (Part 4), from evidence only: an approved tag rule, the OpsX server registered on this
    // instance, or the account's one owner when the account is declared dedicated. Otherwise unassigned.
    const rules = await query<TagRule & { customer: string }>(
      "SELECT r.id, r.account_id, r.tag_key, r.tag_value, r.customer_id, c.name AS customer FROM aws_customer_tag_rules r JOIN customers c ON c.id = r.customer_id",
    );
    const acct = await one<{ ownership: string }>("SELECT ownership FROM aws_accounts WHERE id = $1", [a.id]);
    const dedicated = await query<{ id: string; name: string }>(
      "SELECT c.id, c.name FROM aws_account_owners o JOIN customers c ON c.id = o.customer_id WHERE o.account_id = $1",
      [a.id],
    );
    const owner = customerFor({ account_id: a.id, tags: t.tags }, rules, dedicated.map((x) => x.id));
    const ownerName = owner.customerId
      ? (rules.find((r) => r.customer_id === owner.customerId)?.customer ?? dedicated.find((x) => x.id === owner.customerId)?.name ?? null)
      : null;
    const registered =
      t.type === "ec2_instance"
        ? await one<{ name: string; customer_id: string | null; customer: string | null; ownership: string | null }>(
            `SELECT s.name, s.customer_id, c.name AS customer, s.tags->>'ownership' AS ownership
             FROM servers s LEFT JOIN customers c ON c.id = s.customer_id
             WHERE s.deleted_at IS NULL AND s.aws_instance_id = $1 LIMIT 1`,
            [t.resource_id],
          )
        : null;
    const x = buildResource360(t, rows, links, {
      unread: unreadFrom(cov, a.collectors_off),
      indicators: indicators(
        rows,
        Date.now(),
        unreadFrom(cov, a.collectors_off),
      ),
      opsx: ctx,
    });

    // Activity: configuration changes OpsX saw, and CloudTrail write events naming this resource (ID or ARN).
    const changes = await query(
      "SELECT id, kind, at, source, fields, before, after FROM aws_resource_changes WHERE account_id = $1 AND type = $2 AND resource_id = $3 ORDER BY at DESC LIMIT 100",
      [a.id, t.type, t.resource_id],
    );
    const seeIp = ["admin", "soc_lead"].includes(req.auth.user.role);
    const events = (
      await query<{ source_ip: string | null }>(
        `SELECT event_id, region, event_time, event_name, event_source, actor, actor_type, source_ip, outcome, error_code FROM aws_cloudtrail_events
         WHERE account_id = $1 AND (resources @> jsonb_build_array(jsonb_build_object('name', $2::text))
           OR ($3::text IS NOT NULL AND resources @> jsonb_build_array(jsonb_build_object('name', $3::text))))
         ORDER BY event_time DESC LIMIT 100`,
        [a.id, t.resource_id, t.arn],
      )
    ).map((e) => ({
      ...e,
      source_ip: seeIp
        ? e.source_ip
        : e.source_ip
          ? "hidden (admin / SOC lead only)"
          : null,
    }));
    const trail = unreadFrom(cov)(t.region, "cloudtrail.events");

    // Cost: AWS reports cost by service, Region and account here. Resource-level cost isn't read (it needs a separate
    // Cost Explorer setting in the billing account), so only the service line and AWS's own recommendations for this
    // resource are shown, each labelled.
    const c = await costData();
    const services = CE_SERVICE[t.type] ?? [];
    const cost = c
      ? {
          unit: c.summary.unit,
          services: c.summary.services.filter((s) =>
            services.includes(s.service),
          ),
          window: c.summary.window,
          lastRefresh: c.billing.lastRefresh,
          recommendations: (
            (c.data.recommendations?.data ?? []) as Array<{
              resourceId: string | null;
            }>
          ).filter(
            (r) =>
              r.resourceId &&
              (r.resourceId === t.resource_id ||
                r.resourceId === t.arn ||
                r.resourceId.endsWith(`/${t.resource_id}`)),
          ),
          resourceLevel: {
            kind: "unknown",
            why: "AWS gives cost per resource only with Cost Explorer's resource-level data setting (in the billing account). OpsX doesn't read it, so the cost of this one resource isn't shown or estimated.",
          },
          serviceSource: {
            kind: "aws",
            call: "ce:GetCostAndUsage",
            field: "DAILY, grouped by SERVICE",
          },
        }
      : null;

    // Backup state of the resource's volumes (an instance's attached volumes, or the volume itself).
    const volIds =
      t.type === "ebs_volume" ? [t.resource_id] : t.type === "ec2_instance" ? ((t.config.volumes ?? []) as Array<{ volumeId: string }>).map((v) => v.volumeId) : [];
    const backup = volIds.length
      ? {
          readable: !unreadFrom(cov, a.collectors_off)(t.region, "ec2.snapshots"),
          volumes: await query<{ volume: string; last: string | null; snapshots: number; snapshot_row: string | null; tested_at: string | null; tested_ok: boolean | null }>(
            `SELECT v AS volume,
               (SELECT max(s.config->>'startTime') FROM aws_resources s WHERE s.account_id = $1 AND s.type = 'ebs_snapshot' AND s.state = 'completed' AND s.gone_at IS NULL AND s.config->>'volumeId' = v) AS last,
               (SELECT count(*)::int FROM aws_resources s WHERE s.account_id = $1 AND s.type = 'ebs_snapshot' AND s.gone_at IS NULL AND s.config->>'volumeId' = v) AS snapshots,
               (SELECT s.id FROM aws_resources s WHERE s.account_id = $1 AND s.type = 'ebs_snapshot' AND s.state = 'completed' AND s.gone_at IS NULL AND s.config->>'volumeId' = v ORDER BY s.config->>'startTime' DESC LIMIT 1) AS snapshot_row,
               (SELECT max(rt.at)::text FROM restore_tests rt JOIN aws_resources s ON s.account_id = rt.account_ref AND s.type = 'ebs_snapshot' AND s.resource_id = rt.snapshot_id WHERE rt.account_ref = $1 AND s.config->>'volumeId' = v) AS tested_at,
               (SELECT rt.ok FROM restore_tests rt JOIN aws_resources s ON s.account_id = rt.account_ref AND s.type = 'ebs_snapshot' AND s.resource_id = rt.snapshot_id WHERE rt.account_ref = $1 AND s.config->>'volumeId' = v ORDER BY rt.at DESC LIMIT 1) AS tested_ok
             FROM unnest($2::text[]) v`,
            [a.id, volIds],
          ),
        }
      : null;

    // Filesystem use inside the server (part 3): EBS says what is allocated, not what is used. When the instance is a
    // registered server with the recovery agent, its last discovery measured each local filesystem. Shown with that
    // source and time; never mapped to a volume OpsX can't prove, never invented when there is no agent.
    const instanceId = t.type === "ec2_instance" ? t.resource_id : t.type === "ebs_volume" ? ((t.config.attachments ?? []) as Array<{ instanceId?: string }>)[0]?.instanceId ?? null : null;
    const fsRow = instanceId
      ? await one<{ name: string; discovered_at: string | null; mounts: Array<Record<string, unknown>> | null }>(
          `SELECT s.name, a.discovered_at, a.inventory->'mounts' AS mounts FROM servers s JOIN recovery_agents a ON a.server_id = s.id
           WHERE s.aws_instance_id = $1 AND s.deleted_at IS NULL ORDER BY a.discovered_at DESC NULLS LAST LIMIT 1`,
          [instanceId],
        ).catch(() => null)
      : null;
    const filesystems = fsRow?.mounts
      ? {
          server: fsRow.name,
          at: fsRow.discovered_at,
          mounts: fsRow.mounts
            .filter((m) => !m.network && Number(m.sizeBytes) > 0)
            .map((m) => ({ mount: String(m.target ?? ""), device: (m.source as string) ?? null, fstype: (m.fstype as string) ?? null, sizeBytes: Number(m.sizeBytes), usedBytes: m.usedBytes == null ? null : Number(m.usedBytes) })),
          source: { kind: "opsx", rule: "Measured by the OpsX recovery agent on the server at its last discovery" },
        }
      : null;

    return {
      ...x,
      backup,
      filesystems,
      account: {
        id: a.id,
        name: meta?.name ?? "",
        awsAccount: a.account_id,
        identity: meta?.identity ?? null,
      },
      arn: t.arn,
      category: t.category,
      categoryLabel: CATEGORY_LABEL[t.category as AwsCategory] ?? t.category,
      firstSeen: t.first_seen,
      goneAt: t.gone_at,
      collector: {
        id: t.collector,
        title: collector(t.collector)?.title ?? t.collector,
        source: t.source,
      },
      activity: { changes, events, trailGap: trail },
      cost,
      costConnected: !!c,
      customer: resourceOwner(
        owner,
        ownerName,
        x.opsx?.connections ?? [],
        registered ? { name: registered.name, customerId: registered.customer_id, customer: registered.customer, ownership: registered.ownership } : null,
        acct?.ownership ?? "shared",
      ),
    };
  }

  // Global Accounts & Regions: per Region, three separate facts — enabled for the account (ec2:DescribeRegions),
  // monitored by OpsX (scope), and affected by an AWS Health event — plus what OpsX read there.
  // A customer's AWS resources (Phase 5 C6): the same attribution as Resource 360° (tag rule, then the account's one
  // customer unless an OpsX connection on the instance belongs to someone else), plus the resources of shared accounts
  // this customer uses, marked shared. Each opens the one Resource 360° page. Read-only; no AWS call.
  @Get("customers/:id/owned-resources") // "/resources" is the tag-rule view (tag-rules.controller.ts)
  async customerResources(@Param("id") id: string) {
    const cid = uuid(id);
    // Part 4: `served` = customers linked to the account; `owners` = its one owner only when declared dedicated.
    const accts = await query<{ id: string; ownership: string; served: string[]; owners: string[] }>(
      `SELECT a.id, a.ownership,
         COALESCE(array_agg(ac.customer_id::text) FILTER (WHERE ac.customer_id IS NOT NULL), '{}') AS served,
         COALESCE((SELECT array_agg(o.customer_id::text) FROM aws_account_owners o WHERE o.account_id = a.id), '{}') AS owners
       FROM aws_accounts a LEFT JOIN aws_account_customers ac ON ac.account_id = a.id GROUP BY a.id`,
    );
    const registered = await query<{ name: string; aws_instance_id: string; customer_id: string | null; ownership: string | null }>(
      "SELECT name, aws_instance_id, customer_id, tags->>'ownership' AS ownership FROM servers WHERE deleted_at IS NULL AND aws_instance_id IS NOT NULL",
    );
    const rules = await query<TagRule & { customer: string }>(
      "SELECT r.id, r.account_id, r.tag_key, r.tag_value, r.customer_id, c.name AS customer FROM aws_customer_tag_rules r JOIN customers c ON c.id = r.customer_id",
    );
    const conns = await query<{ name: string; host: string; customer_id: string | null }>(
      "SELECT name, btrim(host) AS host, customer_id FROM connections WHERE NULLIF(btrim(host), '') IS NOT NULL",
    );
    const rows = await query<{ id: string; account_id: string; account: string; region: string; type: string; resource_id: string; name: string | null; state: string | null; tags: Record<string, string>; config: Record<string, unknown>; observed_at: string }>(
      `SELECT r.id, r.account_id, k.name AS account, r.region, r.type, r.resource_id, r.name, r.state, r.tags, r.config, r.observed_at
       FROM aws_resources r JOIN aws_accounts a ON a.id = r.account_id JOIN connections k ON k.id = a.connection_id
       WHERE r.gone_at IS NULL AND r.type = ANY($1) ORDER BY r.type, lower(COALESCE(r.name, r.resource_id)) LIMIT 2000`,
      [CUSTOMER_TYPES],
    );
    const out = [];
    for (const r of rows) {
      const acct = accts.find((a) => a.id === r.account_id);
      const owner = customerFor({ account_id: r.account_id, tags: r.tags ?? {} }, rules, acct?.owners ?? []);
      const ip = typeof r.config?.privateIp === "string" ? r.config.privateIp : null;
      const serves = ip ? conns.filter((c) => c.host === ip && c.customer_id) : [];
      const srv = r.type === "ec2_instance" ? registered.find((s) => s.aws_instance_id === r.resource_id) : undefined;
      const links = serves.map((c) => ({ connection: { name: c.name, customer: null, customerId: c.customer_id } }));
      const res = resourceOwner(owner, null, links, srv ? { name: srv.name, customerId: srv.customer_id, customer: null, ownership: srv.ownership } : null, acct?.ownership ?? "shared");
      let how: string | null = null;
      if (res.id === cid) how = res.how === "tag_rule" ? "tag rule" : res.how === "server" ? `server ${srv?.name ?? ""}`.trim() : "account";
      // An OpsX connection of this customer runs on an instance nothing else attributes: evidence it serves them.
      else if (!res.id && res.kind === "unassigned" && serves.some((c) => c.customer_id === cid)) how = `runs ${serves.find((c) => c.customer_id === cid)!.name}`;
      else if (!res.id && res.kind === "shared" && (acct?.served ?? []).includes(cid)) how = "shared";
      if (!how) continue;
      out.push({ id: r.id, type: r.type, resourceId: r.resource_id, name: r.name, state: r.state, region: r.region, account: r.account, how, shared: how === "shared", observedAt: r.observed_at });
    }
    return { resources: out };
  }

  @Get("regions")
  async regions() {
    const list = await accounts();
    const names = new Map(
      (
        await query<{ id: string; name: string }>(
          "SELECT a.id, k.name FROM aws_accounts a JOIN connections k ON k.id = a.connection_id",
        )
      ).map((x) => [x.id, x.name]),
    );
    const rows = await query<Row & { account_id: string; category: string }>(
      `SELECT id, account_id, region, type, resource_id, name, state, tags, config, status, observed_at, category FROM aws_resources
       WHERE gone_at IS NULL AND type <> 'aws_other' LIMIT 60000`,
    );
    const cov = await query<Cov & { account_id: string }>(
      "SELECT account_id, region, collector, state, missing_action, last_success FROM aws_coverage",
    );
    const changes = await query<{
      account_id: string;
      region: string;
      n: number;
    }>(
      "SELECT account_id, region, count(*)::int AS n FROM aws_resource_changes WHERE at > NOW() - interval '7 days' GROUP BY 1, 2",
    );
    const c = await costData();
    const costRows = c
      ? await query<{
          key: string;
          amount: string;
          unit: string;
          period: Date;
        }>(
          "SELECT key, amount, unit, period FROM aws_cost_points WHERE billing_id = $1 AND granularity = 'month' AND dimension = 'region' AND period = date_trunc('month', NOW())::date",
          [c.billing.id],
        )
      : [];
    const healthRows = rows.filter((r) => r.type === "health_event");
    const healthCov = cov.filter((x) => x.collector === "health.events");
    const per = (a: (typeof list)[number]) => {
      const monitored = scopeRegions(a);
      const ind = indicators(
        rows.filter((r) => r.account_id === a.id),
        Date.now(),
        unreadFrom(
          cov.filter((x) => x.account_id === a.id),
          a.collectors_off,
        ),
      );
      const regions = [
        ...new Set([
          ...(a.enabled_regions ?? []),
          ...monitored,
          ...rows.filter((r) => r.account_id === a.id).map((r) => r.region),
        ]),
      ].filter((r) => r !== GLOBAL);
      return {
        id: a.id,
        name: names.get(a.id) ?? "",
        awsAccount: a.account_id,
        regionMode: a.region_mode,
        enabledKnown: !!a.enabled_regions,
        enabledAt: a.enabled_regions_at,
        regions: regions.sort().map((region) => {
          const here = rows.filter(
            (r) => r.account_id === a.id && r.region === region,
          );
          // Events and findings are reports about resources, not resources.
          const mine = here.filter(
            (r) => r.type !== "health_event" && !/_finding$/.test(r.type),
          );
          const inst = mine.filter((r) => r.type === "ec2_instance");
          const cv = cov.filter(
            (x) => x.account_id === a.id && x.region === region,
          );
          const count = (st: string) => cv.filter((x) => x.state === st).length;
          const types = new Map<string, number>();
          for (const r of mine) types.set(r.type, (types.get(r.type) ?? 0) + 1);
          return {
            region,
            enabled: a.enabled_regions
              ? a.enabled_regions.includes(region)
              : null,
            monitored: monitored.includes(region),
            excluded: a.excluded_regions.includes(region),
            resources: mine.length,
            types: [...types]
              .map(([type, n]) => ({ type, n }))
              .sort((x, y) => y.n - x.n)
              .slice(0, 12),
            instances: {
              total: inst.length,
              ok: inst.filter((r) => health(r).tone === "ok").length,
              bad: inst.filter((r) => health(r).tone === "bad").length,
            },
            alarms: mine
              .filter(
                (r) => r.type === "cloudwatch_alarm" && r.state === "ALARM",
              )
              .map((r) => ({ row: r.id, name: r.name })),
            exposureHigh: ind.filter(
              (i) => i.severity === "high" && i.resource?.region === region,
            ).length,
            findings: here.filter((r) => /_finding$/.test(r.type)).length,
            coverage: {
              complete: count("complete") + count("partial"),
              denied: count("denied"),
              failed: count("failed"),
              never: count("never"),
              notEnabled: count("not_enabled") + count("not_supported"),
              lastSuccess:
                cv
                  .map((x) => x.last_success)
                  .filter(Boolean)
                  .sort()
                  .at(-1) ?? null,
            },
            changes7d:
              changes.find((x) => x.account_id === a.id && x.region === region)
                ?.n ?? 0,
          };
        }),
      };
    };
    return {
      accounts: list.map(per),
      cost: c
        ? {
            unit: c.summary.unit,
            byRegion: costRows.map((r) => ({
              region: r.key,
              amount: Number(r.amount),
            })),
            source:
              "ce:GetCostAndUsage · MONTHLY · grouped by REGION · this month",
            lastRefresh: c.billing.lastRefresh,
          }
        : null,
      health: {
        readable: healthCov.some(
          (x) => x.state === "complete" || x.state === "partial",
        ),
        state: healthCov[0]?.state ?? "never",
        note: healthCov.some((x) => x.state === "not_enabled")
          ? "The AWS Health API needs a Business, Enterprise On-Ramp or Enterprise support plan."
          : null,
        events: healthRows.map((e) => ({
          row: e.id,
          region: e.region,
          service: e.config.service,
          code: e.name,
          status: e.state,
          scope: e.config.scope,
          category: e.config.category,
          start: e.config.start,
          end: e.config.end,
        })),
      },
    };
  }

  // What's different since a time: resources added, removed and modified, from the changes OpsX observed.
  @Get("compare")
  async compare(
    @Query("accountId") accountId?: string,
    @Query("hours") hoursRaw?: string,
  ) {
    if (!accountId) throw new BadRequestException("accountId is required.");
    const [a] = await accounts(uuid(accountId));
    if (!a) throw new NotFoundException();
    const hours = [24, 168, 720, 2160].includes(Number(hoursRaw))
      ? Number(hoursRaw)
      : 168;
    const changes = await query<ChangeRow & { at: Date | string }>(
      `SELECT c.type, c.resource_id, c.name, c.kind, c.at, c.region, c.fields, c.before, c.after, r.id AS row_id FROM aws_resource_changes c
       LEFT JOIN aws_resources r ON r.account_id = c.account_id AND r.region = c.region AND r.type = c.type AND r.resource_id = c.resource_id
       WHERE c.account_id = $1 AND c.at > NOW() - make_interval(hours => $2) ORDER BY c.at LIMIT 5000`,
      [a.id, hours],
    );
    const firstRead = await one<{ at: string | null }>(
      "SELECT min(first_seen) AS at FROM aws_resources WHERE account_id = $1",
      [a.id],
    );
    return {
      hours,
      since: new Date(Date.now() - hours * 3_600_000).toISOString(),
      historyFrom: firstRead?.at ?? null,
      ...compareSince(
        changes.map((c) => ({ ...c, at: new Date(c.at).toISOString() })),
      ),
    };
  }

  // OpsX issues (open, or opened in the last 7 days) on connections that point at an EC2 instance, with the AWS
  // evidence near the time each opened. Correlation by relationship and time only.
  @Get("correlations")
  async correlations(@Query("accountId") accountId?: string) {
    if (!accountId) throw new BadRequestException("accountId is required.");
    const [a] = await accounts(uuid(accountId));
    if (!a) throw new NotFoundException();
    const rows = await query<Row>(
      "SELECT id, region, type, resource_id, name, state, tags, config, status, observed_at FROM aws_resources WHERE account_id = $1 AND gone_at IS NULL LIMIT 30000",
      [a.id],
    );
    const links = await query<Link>(
      "SELECT region, from_type, from_id, relation, to_type, to_id, layer, evidence FROM aws_resource_links WHERE account_id = $1 LIMIT 60000",
      [a.id],
    );
    const issues = await query<{
      id: string;
      title: string;
      condition: string;
      connection_id: string | null;
      customer: string | null;
      opened_at: Date | string;
      closed_at: Date | string | null;
    }>(
      `SELECT i.id, i.title, i.condition::text AS condition, i.connection_id, c.name AS customer, i.opened_at, i.closed_at FROM issues i
       LEFT JOIN customers c ON c.id = i.customer_id WHERE i.connection_id IS NOT NULL AND (i.closed_at IS NULL OR i.opened_at > NOW() - interval '7 days')
       ORDER BY i.opened_at DESC LIMIT 200`,
    );
    const changes = await query<ChangeRow & { at: Date | string }>(
      `SELECT c.type, c.resource_id, c.name, c.kind, c.at, c.region, c.fields, NULL AS before, NULL AS after, r.id AS row_id FROM aws_resource_changes c
       LEFT JOIN aws_resources r ON r.account_id = c.account_id AND r.region = c.region AND r.type = c.type AND r.resource_id = c.resource_id
       WHERE c.account_id = $1 AND c.at > NOW() - interval '30 days' LIMIT 5000`,
      [a.id],
    );
    const events = await query<{
      event_id: string;
      event_time: Date | string;
      event_name: string;
      actor: string | null;
      outcome: string;
      resources: Array<{ name: string }>;
      region: string;
    }>(
      "SELECT event_id, event_time, event_name, actor, outcome, resources, region FROM aws_cloudtrail_events WHERE account_id = $1 AND event_time > NOW() - interval '30 days' LIMIT 10000",
      [a.id],
    );
    const iso = (d: Date | string | null) =>
      d === null ? null : new Date(d).toISOString();
    return {
      items: correlateIssues({
        issues: issues.map((i) => ({
          ...i,
          opened_at: iso(i.opened_at)!,
          closed_at: iso(i.closed_at),
        })),
        rows,
        links,
        opsx: await loadOpsx(a.id),
        changes: changes.map((c) => ({ ...c, at: iso(c.at)! })),
        events: events.map((e) => ({ ...e, event_time: iso(e.event_time)! })),
      }),
      window: { beforeMinutes: 120, afterMinutes: 15 },
    };
  }

  // AWS Config history of one resource, on demand (one read-only call, cached 10 minutes).
  @Get("resource360/:rowId/config-history")
  async resourceConfigHistory(@Param("rowId") rowId: string) {
    const t = await one<{
      account_id: string;
      region: string;
      type: string;
      resource_id: string;
      arn: string | null;
    }>(
      "SELECT account_id, region, type, resource_id, arn FROM aws_resources WHERE id = $1",
      [uuid(rowId)],
    );
    if (!t) throw new NotFoundException();
    const [a] = await accounts(t.account_id);
    if (!a) throw new NotFoundException();
    if (t.region === GLOBAL)
      return {
        state: "not_supported",
        why: "Global resources aren't read from AWS Config here.",
        items: [],
      };
    // AWS Config identifies load balancers by ARN; every other supported type by the ID OpsX stores.
    const id = t.type === "load_balancer" && t.arn ? t.arn : t.resource_id;
    return configHistory(await authOf(a), t.region, t.type, id);
  }

  // Overview: is this account OK, what does it cost, what needs attention? Built from the last reads; every count
  // states whether the reads behind it are complete.
  @Get("overview")
  async overview(@Query("accountId") accountId?: string) {
    if (!accountId) throw new BadRequestException("accountId is required.");
    const [a] = await accounts(uuid(accountId));
    if (!a) throw new NotFoundException();
    const meta = await one<{ name: string; identity: string | null }>(
      "SELECT k.name, a.identity FROM aws_accounts a JOIN connections k ON k.id = a.connection_id WHERE a.id = $1",
      [a.id],
    );
    const regions = scopeRegions(a);
    const rows = await query<Row & { category: string }>(
      `SELECT id, region, type, resource_id, name, state, tags, config, status, observed_at, category FROM aws_resources
       WHERE account_id = $1 AND gone_at IS NULL LIMIT 30000`,
      [a.id],
    );
    const cov = await query<Cov>(
      "SELECT region, collector, state, missing_action, last_success FROM aws_coverage WHERE account_id = $1",
      [a.id],
    );
    const unread = unreadFrom(cov, a.collectors_off);
    const on = COLLECTORS.filter((c) => !a.collectors_off.includes(c.id));
    const cells = on.flatMap((c) =>
      (c.scope === "global" ? [GLOBAL] : regions).map((r) => ({
        c,
        r,
        why: unread(r, c.id),
      })),
    );
    const state = (r: string, c: string) =>
      cov.find((x) => x.region === r && x.collector === c)?.state ?? "never";
    const counts: Record<string, number> = {};
    for (const x of cells) {
      const s = state(x.r, x.c.id);
      counts[s] = (counts[s] ?? 0) + 1;
    }
    const collectorState = await one<{ heartbeat_at: string }>(
      "SELECT heartbeat_at FROM aws_collector_state WHERE id = 'aws-collector'",
    );

    // Inventory by category: a count is "complete" only when every read of that category succeeded.
    const cats = (Object.keys(CATEGORY_LABEL) as AwsCategory[]).filter((k) =>
      SEEN_TYPES_OF(k).some((c) => on.includes(c)),
    );
    const inventory = cats.map((k) => {
      const mine = cells.filter((x) => x.c.category === k);
      const missing = mine.filter(
        (x) => x.why && !/not enabled|not supported|not available/.test(x.why),
      );
      return {
        category: k,
        label: CATEGORY_LABEL[k],
        count: rows.filter((r) => r.category === k).length,
        complete: missing.length === 0,
        readable: mine.length - missing.length,
        reads: mine.length,
        missing: [...new Set(missing.map((x) => x.c.title))],
      };
    });

    // Health as AWS reports it.
    const inst = rows.filter((r) => r.type === "ec2_instance");
    const alarms = rows.filter((r) => r.type === "cloudwatch_alarm");
    const tone = (r: Row) => health(r).tone;
    const healthBlock = {
      instances: {
        total: inst.length,
        ok: inst.filter((r) => tone(r) === "ok").length,
        bad: inst.filter((r) => tone(r) === "bad").length,
        other: inst.filter((r) => !["ok", "bad"].includes(tone(r))).length,
        readable: !unread(regions[0] ?? "", "ec2.instances"),
      },
      alarms: {
        readable: regions.some((r) => !unread(r, "cloudwatch.alarms")),
        total: alarms.length,
        inAlarm: alarms
          .filter((x) => x.state === "ALARM")
          .map((x) => ({
            row: x.id,
            name: x.name,
            region: x.region,
            reason: x.status?.reason ?? null,
            since: x.status?.since ?? null,
          })),
        insufficient: alarms.filter((x) => x.state === "INSUFFICIENT_DATA")
          .length,
      },
      volumesLoose: rows.filter(
        (r) => r.type === "ebs_volume" && r.state === "available",
      ).length,
    };

    // Security headline.
    const ind = indicators(rows, Date.now(), unreadFrom(cov, a.collectors_off));
    const findings = rows.filter((r) =>
      [
        "securityhub_finding",
        "guardduty_finding",
        "inspector_finding",
        "access_analyzer_finding",
      ].includes(r.type),
    );
    const secInputs = [
      "ec2.security_groups",
      "iam.authorization",
      "iam.credentials",
      "s3.security",
      "cloudtrail.trails",
    ];
    const findingInputs = [
      "securityhub.findings",
      "guardduty.findings",
      "inspector.findings",
      "accessanalyzer.findings",
    ];
    const readableOf = (ids: string[]) =>
      ids.filter((id) => cells.some((x) => x.c.id === id && !x.why)).length;
    const security = {
      indicators: {
        high: ind.filter((i) => i.severity === "high").length,
        medium: ind.filter((i) => i.severity === "medium").length,
        readable: readableOf(secInputs),
        inputs: secInputs.length,
        top: ind.filter((i) => i.severity === "high").slice(0, 5),
      },
      findings: {
        total: findings.length,
        highCritical: findings.filter((f) =>
          ["HIGH", "CRITICAL"].includes(
            String(f.config.severity ?? "").toUpperCase(),
          ),
        ).length,
        readable: readableOf(findingInputs),
        inputs: findingInputs.length,
      },
    };

    // Changes in the last 24 hours.
    const changes = await query(
      `SELECT c.id, c.type, c.resource_id, c.name, c.kind, c.at, c.region, r.id AS row_id FROM aws_resource_changes c
       LEFT JOIN aws_resources r ON r.account_id = c.account_id AND r.region = c.region AND r.type = c.type AND r.resource_id = c.resource_id
       WHERE c.account_id = $1 AND c.at > NOW() - interval '24 hours' ORDER BY c.at DESC LIMIT 8`,
      [a.id],
    );
    const changeCounts = await one<{
      changes: number;
      events: number;
      failed: number;
    }>(
      `SELECT (SELECT count(*)::int FROM aws_resource_changes WHERE account_id = $1 AND at > NOW() - interval '24 hours') AS changes,
         (SELECT count(*)::int FROM aws_cloudtrail_events WHERE account_id = $1 AND event_time > NOW() - interval '24 hours') AS events,
         (SELECT count(*)::int FROM aws_cloudtrail_events WHERE account_id = $1 AND event_time > NOW() - interval '24 hours' AND outcome = 'failed') AS failed`,
      [a.id],
    );

    // Cost headline (billing connection), as AWS reported it.
    const c = await costData();
    const budgets = (c?.data.budgets?.data ?? []) as Array<{
      name: string;
      limit: number | null;
      actual: number | null;
      forecast: number | null;
      unit: string | null;
    }>;
    const cost = c
      ? {
          unit: c.summary.unit,
          mtd: c.summary.mtd,
          prevSame: c.summary.prevSame,
          forecast: c.data.forecast?.data ?? null,
          budgets: budgets.slice(0, 3),
          top: c.summary.services.slice(0, 5),
          increases: c.summary.increases.slice(0, 3),
          lastRefresh: c.billing.lastRefresh,
          window: c.summary.window,
        }
      : null;

    // What needs attention: OpsX analysis over the facts above. Each item names where it comes from.
    const attention: Array<{
      tone: "bad" | "warn" | "unk";
      title: string;
      detail: string;
      source: string;
      link: string;
      linkLabel?: string;
    }> = [];
    for (const r of inst.filter((x) => tone(x) === "bad"))
      attention.push({
        tone: "bad",
        title: `${r.name || r.resource_id}: ${health(r).word}`,
        detail: "EC2 status check",
        source: "AWS · ec2:DescribeInstanceStatus",
        link: `/aws/resource/${r.id}`,
      });
    for (const al of healthBlock.alarms.inAlarm)
      attention.push({
        tone: "bad",
        title: `Alarm ${al.name} is in ALARM`,
        detail: al.reason ?? "",
        source: "AWS · cloudwatch:DescribeAlarms",
        link: `/aws/resource/${al.row}`,
      });
    for (const i of security.indicators.top)
      attention.push({
        tone: "warn",
        title: i.title,
        detail: i.resource ? `${i.resource.name} · ${i.resource.region}` : "",
        source: "OpsX rule over AWS configuration",
        link: i.resource ? `/aws/resource/${i.resource.row}` : "/aws/security",
      });
    if (security.findings.highCritical)
      attention.push({
        tone: "warn",
        title: `${security.findings.highCritical} high or critical AWS security findings`,
        detail: "Security Hub, GuardDuty, Inspector, Access Analyzer",
        source: "AWS security services",
        link: "/aws/security?view=findings",
      });
    for (const b of budgets.filter(
      (x) => x.limit && x.actual !== null && x.actual >= 0.8 * x.limit,
    ))
      attention.push({
        tone: b.actual! >= b.limit! ? "bad" : "warn",
        title: `Budget ${b.name}: ${Math.round((100 * b.actual!) / b.limit!)}% used`,
        detail: `${b.actual} of ${b.limit} ${b.unit ?? ""}`,
        source: "AWS Budgets",
        link: "/aws/cost",
      });
    for (const s of cost?.increases ?? [])
      attention.push({
        tone: "warn",
        title: `${s.service} cost up`,
        detail: `last 7 days ${s.last7.toFixed(2)} vs ${s.prev7.toFixed(2)} ${cost!.unit}`,
        source: "OpsX comparison of AWS daily cost",
        link: "/aws/cost",
      });
    if (counts.denied) {
      const total = Object.values(counts).reduce((a, b) => a + b, 0);
      const blind = inventory
        .filter((c) => c.readable === 0)
        .map((c) => c.label.toLowerCase());
      attention.push({
        tone: "unk",
        title: `OpsX can't inspect ${counts.denied * 2 > total ? "most" : "part"} of this account`,
        detail: `The AWS role is missing read permissions${blind.length ? `, so ${blind.join(", ")} settings are unknown (not empty)` : ""}. ${counts.denied} of ${total} reads refused.`,
        source: "OpsX coverage",
        link: "/aws/accounts?view=accounts",
        linkLabel: "View missing permissions",
      });
    }
    if (healthBlock.volumesLoose)
      attention.push({
        tone: "warn",
        title: `${healthBlock.volumesLoose} volume${healthBlock.volumesLoose === 1 ? "" : "s"} not attached`,
        detail: "Billed while unused",
        source: "AWS · ec2:DescribeVolumes",
        link: "/aws/resources?category=storage",
      });

    // Per Region: what is there (for the Regions view).
    const byRegion = [...new Set([...regions, ...rows.map((r) => r.region)])]
      .filter((r) => r !== GLOBAL)
      .sort()
      .map((r) => ({
        region: r,
        inScope: regions.includes(r),
        resources: rows.filter((x) => x.region === r).length,
        instances: inst.filter((x) => x.region === r).length,
      }));

    return {
      account: {
        id: a.id,
        name: meta?.name ?? "",
        awsAccount: a.account_id,
        identity: meta?.identity ?? null,
        regions,
        regionMode: a.region_mode,
      },
      coverage: {
        counts,
        total: cells.length,
        lastSuccess:
          cov
            .map((x) => x.last_success)
            .filter(Boolean)
            .sort()
            .at(-1) ?? null,
        collectorAlive:
          !!collectorState &&
          Date.now() - new Date(collectorState.heartbeat_at).getTime() <
            3 * 60_000,
      },
      inventory,
      health: healthBlock,
      security,
      changes: {
        recent: changes,
        ...changeCounts,
        trailReadable: regions.some((r) => !unread(r, "cloudtrail.events")),
      },
      cost,
      attention,
      byRegion,
    };
  }

  // Command Center (redesign benchmark): the overview's facts, regrouped by root cause, with a computed summary,
  // clickable figures, the daily cost series and a merged change timeline. Read-only; nothing invented.
  @Get("command-center")
  async commandCenter(
    @Query("accountId") accountId?: string,
    @Query("hours") hoursQ?: string,
    @Query("customerId") customerQ?: string,
  ) {
    const hours = Math.min(168, Math.max(1, Number(hoursQ) || 24));
    const o = await this.overview(accountId);
    const a = (await accounts(o.account.id))[0]!;
    // Customer filter: AWS data is per account. Show it only when the account is attributed to that customer, and say
    // when the account is shared, so account-wide figures never pass for one customer's.
    const owners = await query<{ id: string; name: string }>(
      "SELECT c.id, c.name FROM aws_account_customers ac JOIN customers c ON c.id = ac.customer_id WHERE ac.account_id = $1 ORDER BY c.name",
      [a.id],
    );
    const customerId = customerQ ? uuid(customerQ) : null;
    const scope = { customerId, owners, shared: owners.length > 1 || owners.length === 0 };
    if (customerId && !owners.some((x) => x.id === customerId))
      return { account: o.account, notAttributed: true, scope, freshness: { lastSuccess: o.coverage.lastSuccess, collectorAlive: o.coverage.collectorAlive } };
    const regions = scopeRegions(a);
    const rows = await query<Row & { status: Record<string, any> | null }>(
      `SELECT id, region, type, resource_id, name, state, tags, config, status, observed_at FROM aws_resources
       WHERE account_id = $1 AND gone_at IS NULL LIMIT 30000`,
      [a.id],
    );
    const cov = await query<Cov & { error: string | null }>(
      "SELECT region, collector, state, missing_action, last_success, error FROM aws_coverage WHERE account_id = $1",
      [a.id],
    );
    const unread = unreadFrom(cov, a.collectors_off);
    const check = (x: Cov & { error: string | null }): CheckRef => {
      const c = COLLECTORS.find((k) => k.id === x.collector);
      return { cause: x.state === "denied" ? denialCause(x.error, x.state) : undefined, collector: x.collector, title: c?.title ?? (x.collector === "cloudtrail.events" ? "CloudTrail events" : x.collector), category: c?.category ?? "other", state: x.state, missing: x.missing_action, error: x.error };
    };
    const on = cov.filter((x) => !a.collectors_off.includes(x.collector));
    const snaps = await query<{ volume: string; at: string | null }>(
      `SELECT config->>'volumeId' AS volume, max(config->>'startTime') AS at FROM aws_resources
       WHERE account_id = $1 AND type = 'ebs_snapshot' AND state = 'completed' AND gone_at IS NULL GROUP BY 1`,
      [a.id],
    );
    const tested = await query<{ volume: string }>(
      `SELECT DISTINCT x.config->>'volumeId' AS volume FROM restore_tests t
       JOIN aws_resources x ON x.account_id = t.account_ref AND x.type = 'ebs_snapshot' AND x.resource_id = t.snapshot_id
       WHERE t.account_ref = $1 AND t.ok`,
      [a.id],
    );
    const cc = buildCommandCenter({
      rows,
      indicators: indicators(rows, Date.now(), unread),
      coverage: {
        readable: on.filter((x) => x.state === "complete" || x.state === "partial").length,
        total: on.length,
        denied: on.filter((x) => x.state === "denied").map(check),
        failed: on.filter((x) => x.state === "failed").map(check),
      },
      snapshotsReadable: regions.every((r) => !unread(r, "ec2.snapshots")),
      lastSnapshot: Object.fromEntries(snaps.map((x) => [x.volume, x.at])),
      restoreVerified: tested.map((x) => x.volume),
      alarms: o.health.alarms.inAlarm.map((x) => ({ row: x.row, name: x.name ?? "alarm", reason: x.reason })),
      findingsHigh: o.security.findings.highCritical,
      budgets: o.cost?.budgets ?? [],
      increases: o.cost?.increases ?? [],
      costUnit: o.cost?.unit ?? null,
    });

    // Daily spend (this month and last), summed over services, as AWS reported it.
    const [b] = await billings();
    const days = b
      ? await query<{ day: string; amount: number; estimated: boolean }>(
          `SELECT to_char(period, 'YYYY-MM-DD') AS day, sum(amount)::float AS amount, bool_or(estimated) AS estimated FROM aws_cost_points
           WHERE billing_id = $1 AND granularity = 'day' AND dimension = 'service' AND period >= date_trunc('month', NOW()) - interval '1 month'
           GROUP BY period ORDER BY period`,
          [b.id],
        )
      : [];

    // What changed: configuration differences and CloudTrail write calls, merged when they are the same change.
    const changes = await query<{ at: string; type: string; resource_id: string; name: string | null; kind: string; fields: string[]; row: string | null }>(
      `SELECT c.at, c.type, c.resource_id, c.name, c.kind, c.fields, r.id AS row FROM aws_resource_changes c
       LEFT JOIN aws_resources r ON r.account_id = c.account_id AND r.region = c.region AND r.type = c.type AND r.resource_id = c.resource_id
       WHERE c.account_id = $1 AND c.at > NOW() - make_interval(hours => $2) ORDER BY c.at DESC LIMIT 20`,
      [a.id, hours],
    );
    const events = await query<{ at: string; event_name: string; actor: string | null; outcome: string; resources: Array<{ name: string }> }>(
      `SELECT event_time AS at, event_name, actor, outcome, resources FROM aws_cloudtrail_events
       WHERE account_id = $1 AND event_time > NOW() - make_interval(hours => $2) ORDER BY event_time DESC LIMIT 20`,
      [a.id, hours],
    );
    const who = (x: string | null) => (x ? (x.match(/(?:user|assumed-role)\/(.+)$/)?.[1] ?? x.split(":").pop() ?? x) : null);
    const used = new Set<number>();
    const timeline = changes.map((c) => {
      const k = events.findIndex(
        (e, n) => !used.has(n) && e.resources.some((r) => r.name === c.resource_id) && Math.abs(new Date(e.at).getTime() - new Date(c.at).getTime()) < 20 * 60_000,
      );
      if (k >= 0) used.add(k);
      const e = k >= 0 ? events[k] : null;
      return {
        at: c.at,
        title: `${c.name || c.resource_id}: ${c.kind === "changed" ? `${c.fields.map((f) => FIELD_WORD[f] ?? f).join(", ") || "configuration"} changed` : c.kind}`,
        type: c.type,
        row: c.row,
        who: e ? who(e.actor) : null,
        call: e?.event_name ?? null,
        failed: false,
        source: e ? "Configuration change confirmed by OpsX, call recorded by CloudTrail" : "Configuration change seen by OpsX between two reads",
      };
    });
    for (const [n, e] of events.entries())
      if (!used.has(n))
        timeline.push({
          at: e.at,
          title: `${e.event_name} on ${e.resources.map((r) => r.name).join(", ") || "the account"}`,
          type: "cloudtrail",
          row: null,
          who: who(e.actor),
          call: e.event_name,
          failed: e.outcome === "failed",
          source: "AWS call recorded by CloudTrail",
        });
    timeline.sort((x, y) => String(y.at).localeCompare(String(x.at)));

    const inst = cc.instances;
    const runningN = inst.filter((x) => x.state === "running").length;
    const cost = o.cost;
    const budget = cost?.budgets.find((x) => x.limit);
    const figures: Figure[] = [
      {
        key: "instances",
        label: "Instances running",
        value: String(runningN),
        of: String(inst.length),
        sub: inst.some((x) => x.checks === "failing") ? `${inst.filter((x) => x.checks === "failing").length} failing status checks` : runningN ? "status checks passing" : "none running",
        tone: inst.some((x) => x.checks === "failing") ? "bad" : "ok",
        link: "/aws/explore?category=compute",
      },
      {
        key: "attention",
        label: "Needs attention",
        value: String(cc.queue.filter((q) => q.kind !== "hygiene").length),
        sub: `${cc.queue.filter((q) => q.tone === "bad").length} urgent · ${cc.queue.filter((q) => q.kind === "hygiene").length} hygiene rules`,
        tone: cc.queue.some((q) => q.tone === "bad") ? "bad" : cc.queue.length ? "warn" : "ok",
        link: "#queue",
      },
      cost
        ? {
            key: "spend",
            label: "Spend this month",
            value: `${cost.mtd.toFixed(2)}`,
            of: cost.unit,
            sub: budget ? `${Math.round((100 * (budget.actual ?? 0)) / budget.limit!)}% of ${budget.name} · before credits` : "before credits",
            link: "/aws/cost",
          }
        : { key: "spend", label: "Spend this month", value: "—", sub: "no billing connection", tone: "unk", link: "/aws/cost" },
      {
        key: "recovery",
        label: "Recovery verified",
        value: cc.backup.readable ? String(cc.backup.verified) : "?",
        of: String(cc.backup.volumes),
        sub: cc.backup.readable ? `${cc.backup.none} with no snapshot · ${cc.backup.untested} untested` : "snapshots can't be read",
        tone: !cc.backup.readable ? "unk" : cc.backup.none ? "warn" : cc.backup.untested ? "unk" : "ok",
        link: "/aws/explore?view=storage",
      },
      {
        key: "visibility",
        label: "Checks visible",
        value: String(on.filter((x) => x.state === "complete" || x.state === "partial").length),
        of: String(on.length),
        sub: `${on.filter((x) => x.state === "denied").length} denied · ${on.filter((x) => x.state === "failed").length} failed`,
        tone: on.some((x) => x.state === "denied" || x.state === "failed") ? "unk" : "ok",
        link: "/aws/accounts?view=accounts",
      },
    ];
    return {
      account: o.account,
      freshness: { lastSuccess: o.coverage.lastSuccess, collectorAlive: o.coverage.collectorAlive },
      summary: cc.summary,
      figures,
      queue: cc.queue,
      instances: inst,
      backup: cc.backup,
      alarms: o.health.alarms,
      cost: cost ? { ...cost, days, budget: budget ?? null } : null,
      timeline: timeline.slice(0, 12),
      hours,
      scope,
      trailReadable: o.changes.trailReadable,
      inventory: o.inventory,
    };
  }
}
