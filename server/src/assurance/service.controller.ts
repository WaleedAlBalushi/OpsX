import {
  Controller,
  Get,
  NotFoundException,
  Param,
  Query,
} from "@nestjs/common";
import { one, query } from "../db";
import { uuid } from "../validate";
import { Condition, overall } from "./checks";

// Service & Packages: package template → customer copies → components (Packages), and what OpsX can verify right
// now per customer (Coverage). Condition and evidence are always two separate answers.

const STALE_MINUTES = 15;
// Configuration facts (retention) are read by discovery every 6 h; older than a day counts as stale.
const CONFIG_STALE_HOURS = 24;

type Evidence =
  | "fresh"
  | "stale"
  | "empty"
  | "integration_failed"
  | "not_configured"
  | "never_observed";
interface Cell {
  condition: Condition;
  evidence: Evidence;
  detail: string;
}

const ago = (d: string | Date | null) => {
  if (!d) return "never";
  const m = Math.max(
    0,
    Math.round((Date.now() - new Date(d).getTime()) / 60_000),
  );
  return m < 60
    ? `${m} min`
    : m < 2880
      ? `${Math.round(m / 60)} h`
      : `${Math.round(m / 1440)} d`;
};

interface Latest {
  customer_id: string;
  kind: string;
  subject: string;
  value: number;
  condition: string | null;
  evidence: string | null;
  actual: string | null;
  evaluated_at: string | null;
  stale: boolean | null;
  connection_name: string | null;
}

async function latestPerItem(): Promise<Latest[]> {
  return query<Latest>(
    `SELECT b.customer_id, b.kind, b.subject, b.expected_value::float8 AS value, r.condition::text AS condition,
       r.evidence::text AS evidence, r.actual, r.evaluated_at,
       r.evaluated_at < NOW() - make_interval(mins => $1) AS stale, k.name AS connection_name
     FROM baseline_items b
     LEFT JOIN discovered_facts f ON f.id = b.fact_id LEFT JOIN connections k ON k.id = f.connection_id
     LEFT JOIN LATERAL (SELECT condition, evidence, actual, evaluated_at FROM assurance_results
                        WHERE baseline_item_id = b.id ORDER BY evaluated_at DESC LIMIT 1) r ON true
     WHERE b.status = 'approved'`,
    [STALE_MINUTES],
  );
}

// One cell from a group of checks: worst condition; evidence is fresh only if every check is fresh.
function groupCell(items: Latest[], noun: string): Cell {
  if (!items.length)
    return {
      condition: "unknown",
      evidence: "not_configured",
      detail: `no approved ${noun}`,
    };
  const states = items.map(
    (i) => (!i.condition || i.stale ? "unknown" : i.condition) as Condition,
  );
  const ok = states.filter((s) => s === "healthy").length;
  const stale = items.filter((i) => i.condition && i.stale).length;
  const never = items.filter((i) => !i.condition).length;
  const failed = items.filter(
    (i) => i.evidence === "integration_failed" && !i.stale,
  ).length;
  const newest =
    items
      .map((i) => i.evaluated_at)
      .filter(Boolean)
      .sort()
      .pop() ?? null;
  return {
    condition: overall(states),
    evidence: failed
      ? "integration_failed"
      : stale
        ? "stale"
        : never === items.length
          ? "never_observed"
          : "fresh",
    detail: `${ok} of ${items.length} ${noun} · ${items[0].connection_name ?? "manual"} · ${ago(newest)}`,
  };
}

// Forwarders seen by the customer's Splunk (metrics.log), or an honest "not monitored" row when none are seen.
async function forwarderComponents(connectionIds: string[]) {
  const rows = connectionIds.length
    ? await query<{
        name: string;
        forwarders: Array<{ name: string; last: string }> | null;
      }>(
        `SELECT k.name, f.value->'forwarders' AS forwarders FROM discovered_facts f JOIN connections k ON k.id = f.connection_id
         WHERE f.connection_id = ANY($1) AND f.kind = 'host_metrics'`,
        [connectionIds],
      )
    : [];
  const list = rows.flatMap((r) =>
    (r.forwarders ?? []).map((f) => ({ ...f, splunk: r.name })),
  );
  if (!list.length)
    return [
      {
        component: "Forwarders / transport",
        requirement: "—",
        owner: "SOC Engineering",
        dependsOn: "—",
        how: "not monitored · none seen",
      },
    ];
  return list.map((f) => ({
    component: `Forwarder ${f.name}`,
    requirement: "connected · seen ≤ 15 min",
    owner: "SOC Engineering",
    dependsOn: f.splunk,
    how:
      Date.now() - new Date(f.last).getTime() < STALE_MINUTES * 60_000
        ? "confirmed · metrics.log"
        : `assumed · last seen ${ago(f.last)}`,
  }));
}

@Controller()
export class ServiceController {
  @Get("coverage")
  async coverage() {
    const customers = await query<{ id: string; name: string; status: string }>(
      "SELECT id, name, status FROM customers ORDER BY lower(name)",
    );
    const latest = await latestPerItem();
    const conns = await query<{
      id: string;
      name: string;
      customer_id: string | null;
      status: string;
      health: string | null;
      observed_at: string | null;
      metrics: Record<string, unknown> | null;
      metrics_at: string | null;
    }>(
      `SELECT k.id, k.name, k.customer_id, k.status::text AS status, h.value->>'condition' AS health, h.observed_at,
         m.value AS metrics, m.observed_at AS metrics_at
       FROM connections k
       LEFT JOIN discovered_facts h ON h.connection_id = k.id AND h.kind = 'health_report'
       LEFT JOIN discovered_facts m ON m.connection_id = k.id AND m.kind = 'host_metrics'
       WHERE k.kind = 'splunk'`,
    );
    const retention = await query<{
      customer_id: string;
      subject: string;
      configured: number | null;
      observed_at: string;
    }>(
      `SELECT k.customer_id, f.subject, (f.value->>'retentionDays')::float8 AS configured, f.observed_at
       FROM discovered_facts f JOIN connections k ON k.id = f.connection_id
       WHERE f.kind = 'index_config' AND k.customer_id IS NOT NULL`,
    );
    const fresh = (at: string | null, mins: number) =>
      !!at && Date.now() - new Date(at).getTime() < mins * 60_000;

    const rows: Array<{
      key: string;
      label: string;
      area: string;
      cell: (c: { id: string }) => Cell;
    }> = [
      {
        key: "hosts",
        label: "Hosts reporting",
        area: "Telemetry",
        cell: (c) =>
          groupCell(
            latest.filter(
              (l) => l.customer_id === c.id && l.kind === "telemetry_host",
            ),
            "hosts",
          ),
      },
      {
        key: "sourcetypes",
        label: "Log types arriving",
        area: "Telemetry",
        cell: (c) =>
          groupCell(
            latest.filter(
              (l) =>
                l.customer_id === c.id && l.kind === "telemetry_sourcetype",
            ),
            "log types",
          ),
      },
      {
        key: "index",
        label: "Data keeps arriving (index)",
        area: "Telemetry",
        cell: (c) =>
          groupCell(
            latest.filter(
              (l) => l.customer_id === c.id && l.kind === "telemetry_index",
            ),
            "indexes",
          ),
      },
      {
        key: "allowance",
        label: "Licence allowance",
        area: "Service",
        cell: (c) => {
          const a = latest.filter(
            (l) => l.customer_id === c.id && l.kind === "ingestion_allowance",
          );
          if (!a.length)
            return {
              condition: "unknown",
              evidence: "not_configured",
              detail: "no approved limit",
            };
          const g = groupCell(a, "allowances");
          return {
            ...g,
            detail: a[0].actual
              ? `${a[0].actual} of ${a[0].value} MiB`
              : g.detail,
          };
        },
      },
      {
        key: "retention",
        label: "Retention as approved",
        area: "Package",
        cell: (c) => {
          const items = latest.filter(
            (l) => l.customer_id === c.id && l.kind === "index_retention",
          );
          if (!items.length)
            return {
              condition: "unknown",
              evidence: "not_configured",
              detail: "no approved retention",
            };
          const i = items[0];
          const f = retention.find(
            (r) => r.customer_id === c.id && r.subject === i.subject,
          );
          if (!f)
            return {
              condition: "unknown",
              evidence: "never_observed",
              detail: "index settings not read",
            };
          const isFresh = fresh(f.observed_at, CONFIG_STALE_HOURS * 60);
          if (!isFresh)
            return {
              condition: "unknown",
              evidence: "stale",
              detail: `last read ${ago(f.observed_at)}`,
            };
          const ok = f.configured !== null && f.configured >= i.value;
          return {
            condition: ok ? "healthy" : "broken",
            evidence: "fresh",
            detail: `${f.configured ?? "?"} d configured · approved ${i.value} d`,
          };
        },
      },
      {
        key: "siem",
        label: "SIEM health report",
        area: "Infrastructure",
        cell: (c) => {
          const mine = conns.filter((k) => k.customer_id === c.id);
          if (!mine.length)
            return {
              condition: "unknown",
              evidence: "not_configured",
              detail: "no SIEM connection",
            };
          const k = mine[0];
          if (!k.health)
            return {
              condition: "unknown",
              evidence: "never_observed",
              detail: `${k.name} · not read yet`,
            };
          if (!fresh(k.observed_at, STALE_MINUTES))
            return {
              condition: "unknown",
              evidence: "stale",
              detail: `last read ${ago(k.observed_at)}`,
            };
          return {
            condition: k.health as Condition,
            evidence: k.health === "unknown" ? "integration_failed" : "fresh",
            detail: `${k.name} · ${ago(k.observed_at)}`,
          };
        },
      },
      {
        key: "server",
        label: "SIEM server CPU / memory / disk",
        area: "Infrastructure",
        cell: (c) => {
          const k = conns.find((x) => x.customer_id === c.id);
          if (!k)
            return {
              condition: "unknown",
              evidence: "not_configured",
              detail: "no SIEM connection",
            };
          const m = k.metrics as {
            hosts?: Array<{
              partitions: Array<{ availableMb: number | null }>;
            }>;
            error?: string;
          } | null;
          if (!m)
            return {
              condition: "unknown",
              evidence: "never_observed",
              detail: "not read yet",
            };
          if (m.error)
            return {
              condition: "unknown",
              evidence: "integration_failed",
              detail: m.error.slice(0, 60),
            };
          if (!m.hosts?.length)
            return {
              condition: "unknown",
              evidence: "empty",
              detail: "no _introspection rows",
            };
          if (!fresh(k.metrics_at, STALE_MINUTES))
            return {
              condition: "unknown",
              evidence: "stale",
              detail: `last read ${ago(k.metrics_at)}`,
            };
          const low = m.hosts.some((h) =>
            h.partitions.some(
              (p) => p.availableMb !== null && p.availableMb < 6000,
            ),
          );
          return {
            condition: low ? "degraded" : "healthy",
            evidence: "fresh",
            detail: low
              ? "disk near 5 GB minimum"
              : `${k.name} · ${ago(k.metrics_at)}`,
          };
        },
      },
      // Not visible to OpsX yet — shown so the gap is never mistaken for health.
      {
        key: "forwarder",
        label: "Forwarders connected",
        area: "Infrastructure",
        // From Splunk's metrics.log (tcpin_connections), read every 5 min with the health report.
        cell: (c) => {
          const k = conns.find((x) => x.customer_id === c.id);
          if (!k)
            return {
              condition: "unknown",
              evidence: "not_configured",
              detail: "no SIEM connection",
            };
          const m = k.metrics as {
            forwarders?: Array<{ name: string; last: string }>;
            pipelineError?: string;
          } | null;
          if (!m || m.forwarders === undefined)
            return m?.pipelineError
              ? {
                  condition: "unknown",
                  evidence: "integration_failed",
                  detail: m.pipelineError.slice(0, 60),
                }
              : {
                  condition: "unknown",
                  evidence: "never_observed",
                  detail: "not read yet",
                };
          if (!m.forwarders.length)
            return {
              condition: "unknown",
              evidence: "not_configured",
              detail: "none seen in 24 h · data may arrive by HEC",
            };
          if (!fresh(k.metrics_at, STALE_MINUTES))
            return {
              condition: "unknown",
              evidence: "stale",
              detail: `last read ${ago(k.metrics_at)}`,
            };
          const down = m.forwarders.filter(
            (f) => !fresh(f.last, STALE_MINUTES),
          );
          return {
            condition: down.length ? "broken" : "healthy",
            evidence: "fresh",
            detail: down.length
              ? `${down.map((d) => d.name).join(", ")} not seen in 15 min`
              : `${m.forwarders.length} of ${m.forwarders.length} connected`,
          };
        },
      },
      {
        key: "canary",
        label: "Canary end-to-end",
        area: "Telemetry",
        cell: () => ({
          condition: "unknown",
          evidence: "not_configured",
          detail: "not set up (needs approval)",
        }),
      },
    ];

    const matrix = rows.map((r) => ({
      key: r.key,
      label: r.label,
      area: r.area,
      cells: Object.fromEntries(customers.map((c) => [c.id, r.cell(c)])),
    }));
    const all = matrix.flatMap((r) => Object.values(r.cells));
    return {
      customers,
      rows: matrix,
      totals: {
        cells: all.length,
        fresh: all.filter((c) => c.evidence === "fresh").length,
        notConfigured: all.filter((c) => c.evidence === "not_configured")
          .length,
        failed: all.filter((c) =>
          ["stale", "empty", "integration_failed", "never_observed"].includes(
            c.evidence,
          ),
        ).length,
      },
    };
  }

  // Packages: one package template, which customers have a copy and how much of it is delivered, and the
  // components behind a customer's copy (who owns them, what they depend on, how OpsX knows).
  @Get("packages/:id/overview")
  async packageOverview(
    @Param("id") id: string,
    @Query("customerId") customerId?: string,
  ) {
    const pkg = await one<{
      id: string;
      name: string;
      version: number;
      description: string | null;
    }>(
      "SELECT id, name, version, description FROM service_packages WHERE id = $1",
      [uuid(id)],
    );
    if (!pkg) throw new NotFoundException();
    const expectations = await query(
      "SELECT id, area, name, description FROM package_expectations WHERE package_id = $1 ORDER BY area, name",
      [pkg.id],
    );
    const copies = await query<{
      id: string;
      name: string;
      status: string;
      assigned_at: string;
    }>(
      `SELECT c.id, c.name, c.status, cp.assigned_at FROM customer_packages cp JOIN customers c ON c.id = cp.customer_id
       WHERE cp.package_id = $1 ORDER BY lower(c.name)`,
      [pkg.id],
    );
    const latest = await latestPerItem();
    const proposed = await query<{ customer_id: string; n: number }>(
      "SELECT customer_id, count(*)::int AS n FROM baseline_items WHERE status = 'proposed' GROUP BY 1",
    );
    const copyRows = copies.map((c) => {
      const items = latest.filter(
        (l) => l.customer_id === c.id && l.kind !== "index_retention",
      );
      const ok = items.filter((i) => i.condition === "healthy" && !i.stale);
      const worst = items.find(
        (i) => i.condition && i.condition !== "healthy" && !i.stale,
      );
      const waiting = proposed.find((p) => p.customer_id === c.id)?.n ?? 0;
      const notCurrent = items.filter((i) => !i.condition || i.stale).length;
      return {
        ...c,
        delivered: ok.length,
        total: items.length,
        note: notCurrent
          ? `${notCurrent} of ${items.length} not checked in the last 15 min — not proven`
          : worst
            ? `${worst.kind.replace(/_/g, " ")} ${worst.subject}: ${worst.actual ?? worst.condition}`
            : waiting
              ? `${waiting} proposal(s) waiting for approval`
              : items.length
                ? "everything delivered"
                : "no approved expectations yet",
      };
    });
    // Only a customer that has a copy of this package can be selected.
    const selected =
      copies.find((c) => c.id === customerId)?.id ?? copies[0]?.id ?? null;
    let components: Array<{
      component: string;
      requirement: string;
      owner: string;
      dependsOn: string;
      how: string;
    }> = [];
    if (selected) {
      const c = await one<{ name: string }>(
        "SELECT name FROM customers WHERE id = $1",
        [uuid(selected)],
      );
      const conns = await query<{
        id: string;
        name: string;
        host: string;
        status: string;
      }>(
        "SELECT id, name, host, status::text AS status FROM connections WHERE customer_id = $1 AND kind = 'splunk'",
        [selected],
      );
      const facts = conns.length
        ? await query<{ connection_id: string; kind: string; subject: string }>(
            `SELECT connection_id, kind, subject FROM discovered_facts WHERE connection_id = ANY($1)
             AND kind IN ('index_activity', 'host_activity', 'sourcetype_activity') AND (value->>'events24h')::float8 > 0`,
            [conns.map((k) => k.id)],
          )
        : [];
      const mine = latest.filter((l) => l.customer_id === selected);
      const monitors = await query<{ name: string; subject: string }>(
        `SELECT k.name, f.subject FROM discovered_facts f JOIN connections k ON k.id = f.connection_id
         WHERE f.kind = 'monitor_record' AND f.subject = ANY($1)`,
        [
          facts
            .filter((f) => f.kind === "index_activity")
            .map((f) => f.subject),
        ],
      );
      components = [
        ...facts
          .filter((f) => f.kind === "index_activity")
          .map((f) => {
            const k = conns.find((x) => x.id === f.connection_id)!;
            const hosts = facts.filter(
              (x) =>
                x.kind === "host_activity" &&
                x.subject.startsWith(`${f.subject}/`),
            ).length;
            const types = facts.filter(
              (x) =>
                x.kind === "sourcetype_activity" &&
                x.subject.startsWith(`${f.subject}/`),
            ).length;
            const silence = mine.find(
              (m) => m.kind === "telemetry_index" && m.subject === f.subject,
            );
            return {
              component: `${hosts} log sources · ${types} log types → ${f.subject}`,
              requirement: silence
                ? `fresh ≤ ${silence.value} min`
                : "not approved yet",
              owner: `${c?.name ?? "customer"} (customer)`,
              dependsOn: k.name,
              how: "confirmed · discovery",
            };
          }),
        ...conns.map((k) => ({
          component: `${k.name} (Splunk)`,
          requirement: "health report green · disk ≥ 5 GB free",
          owner: "SOC Engineering",
          dependsOn: `server ${k.host}`,
          how:
            k.status === "ok"
              ? "confirmed · Connection Doctor"
              : "assumed · Doctor not passing",
        })),
        ...monitors.map((m) => {
          const a = mine.find(
            (x) => x.kind === "ingestion_allowance" && x.subject === m.subject,
          );
          return {
            component: `${m.name} · central licence monitor`,
            requirement: a ? `≤ ${a.value} MiB/day` : "no approved allowance",
            owner: "SOC Engineering",
            dependsOn: "—",
            how: "confirmed · shared",
          };
        }),
        ...(await forwarderComponents(conns.map((k) => k.id))),
      ];
    }
    return {
      package: pkg,
      expectations,
      copies: copyRows,
      selected,
      components,
    };
  }

  // Onboarding: the steps a new customer goes through before alerts start, each proven from stored facts.
  @Get("onboarding/:customerId")
  async onboarding(@Param("customerId") id: string) {
    const c = await one<{
      id: string;
      name: string;
      status: string;
      updated_at: string;
      owner_team: string | null;
    }>(
      "SELECT id, name, status, updated_at, owner_team FROM customers WHERE id = $1",
      [uuid(id)],
    );
    if (!c) throw new NotFoundException();
    const pk = await query<{ name: string; version: number }>(
      "SELECT p.name, p.version FROM customer_packages cp JOIN service_packages p ON p.id = cp.package_id WHERE cp.customer_id = $1",
      [c.id],
    );
    const conns = await query<{
      id: string;
      name: string;
      kind: string;
      status: string;
      has_secret: boolean;
      last_test_result: Array<{ state: string }> | null;
      discovered: string | null;
    }>(
      `SELECT k.id, k.name, k.kind::text AS kind, k.status::text AS status, (k.secret_id IS NOT NULL) AS has_secret, k.last_test_result,
         (SELECT max(finished_at) FROM discovery_runs d WHERE d.connection_id = k.id) AS discovered
       FROM connections k WHERE k.customer_id = $1 ORDER BY k.name`,
      [c.id],
    );
    const counts = await one<{
      proposed: number;
      approved: number;
      facts: number;
      fresh: number;
      total: number;
    }>(
      `SELECT (SELECT count(*) FROM baseline_items WHERE customer_id = $1 AND status = 'proposed')::int AS proposed,
         (SELECT count(*) FROM baseline_items WHERE customer_id = $1 AND status = 'approved')::int AS approved,
         (SELECT count(*) FROM discovered_facts f JOIN connections k ON k.id = f.connection_id WHERE k.customer_id = $1
            AND f.kind IN ('host_activity', 'index_activity'))::int AS facts,
         (SELECT count(*) FROM assurance_results WHERE customer_id = $1 AND evidence = 'fresh' AND evaluated_at > NOW() - interval '7 days')::int AS fresh,
         (SELECT count(*) FROM assurance_results WHERE customer_id = $1 AND evaluated_at > NOW() - interval '7 days')::int AS total`,
      [c.id],
    );
    const doctor = conns.map((k) => ({
      ok: (k.last_test_result ?? []).filter((x) => x.state === "ok").length,
      of: (k.last_test_result ?? []).length,
    }));
    const passed = doctor.reduce((n, d) => n + d.ok, 0);
    const of = doctor.reduce((n, d) => n + d.of, 0);
    const quality = counts?.total
      ? Math.round((counts.fresh / counts.total) * 100)
      : null;
    const steps = [
      {
        name: "Customer profile & package",
        state: pk.length ? "ok" : "warn",
        detail: pk.length
          ? `${pk.map((p) => `${p.name} v${p.version}`).join(", ")}${c.owner_team ? ` · owner ${c.owner_team}` : ""}`
          : "no package assigned",
      },
      {
        name: "Servers mapped",
        state: conns.length ? "ok" : "fail",
        detail: conns.length
          ? conns.map((k) => k.name).join(", ")
          : "no connection for this customer",
      },
      {
        name: "Access granted",
        state:
          conns.length && conns.every((k) => k.has_secret)
            ? "ok"
            : conns.length
              ? "warn"
              : "skip",
        detail: conns.length
          ? `read-only token stored for ${conns.filter((k) => k.has_secret).length} of ${conns.length}`
          : "—",
      },
      {
        name: "Connection Doctor",
        state: of && passed === of ? "ok" : of ? "warn" : "skip",
        detail: of ? `${passed} of ${of} checks pass` : "not run yet",
      },
      {
        name: "Discovery → proposed baseline",
        state: counts?.approved ? "ok" : counts?.facts ? "warn" : "skip",
        detail: counts?.facts
          ? `${counts.facts} sources found · ${counts.approved} approved · ${counts.proposed} waiting`
          : "not run yet",
      },
      {
        name: "Shadow observation",
        state:
          c.status === "live"
            ? "ok"
            : quality !== null && quality >= 95
              ? "ok"
              : quality !== null
                ? "warn"
                : "skip",
        detail:
          quality === null
            ? "no results yet"
            : `evidence fresh in ${quality}% of results · last 7 days`,
      },
      {
        name: "Go live",
        state: c.status === "live" ? "ok" : "skip",
        detail:
          c.status === "live"
            ? "alerts and notifications on"
            : "one click · alerts and notifications start",
      },
    ];
    const ready = steps.slice(0, 6).every((x) => x.state === "ok");
    return {
      customer: c,
      steps,
      ready,
      connections: conns.map((k) => ({
        id: k.id,
        name: k.name,
        kind: k.kind,
        status: k.status,
      })),
    };
  }
}
