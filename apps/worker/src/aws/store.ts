import type { ConnRef } from "@opsx/contracts";
import {
  backoffMinutes,
  diff,
  GLOBAL,
  prepareRows,
  type AwsCollector,
  type CollectOutcome,
  type LedgerLine,
} from "@opsx/aws";
import type { Tx } from "@opsx/db";

// Storage half of the discovery engine (ported from OpsX v2 `aws/discovery.ts` `store` + `coverage`), now
// tenant-scoped: every row carries org_id and tenant_id and is written inside the connection's tenant context.

interface Existing {
  type: string;
  resource_id: string;
  region: string;
  name: string | null;
  state: string | null;
  tags: Record<string, string>;
  config: Record<string, unknown>;
  config_hash: string | null;
  gone_at: string | null;
}

export async function storeLedger(tx: Tx, ref: ConnRef, lines: LedgerLine[]): Promise<void> {
  if (!lines.length) return;
  await tx.query(
    `INSERT INTO api_call_ledger (org_id, tenant_id, connection_id, day, region, service, operation, calls, units, errors, est_usd)
     SELECT $1, $2, $3, (now() AT TIME ZONE 'UTC')::date, x.region, x.service, x.operation, x.calls, x.units, x.errors, x.est_usd
     FROM jsonb_to_recordset($4::jsonb) AS x(region text, service text, operation text, calls bigint, units bigint, errors bigint, est_usd numeric)
     ON CONFLICT (connection_id, day, region, service, operation) DO UPDATE SET
       calls = api_call_ledger.calls + EXCLUDED.calls, units = api_call_ledger.units + EXCLUDED.units,
       errors = api_call_ledger.errors + EXCLUDED.errors, est_usd = api_call_ledger.est_usd + EXCLUDED.est_usd`,
    [
      ref.orgId,
      ref.tenantId,
      ref.connectionId,
      JSON.stringify(
        lines.map((l) => ({
          region: l.region,
          service: l.service,
          operation: l.operation,
          calls: l.calls,
          units: l.units,
          errors: l.errors,
          est_usd: l.estUsd,
        })),
      ),
    ],
  );
}

/** Stores one collector run: resources, links, changes (not on the baseline read) and its coverage row. */
export async function storeRun(
  tx: Tx,
  ref: ConnRef,
  col: AwsCollector,
  region: string,
  outcome: CollectOutcome,
  intervalMin: number,
): Promise<{ changes: number; count: number | null; state: string }> {
  const prev = await tx.one<{ last_success: Date | null; failures: number }>(
    "SELECT last_success, failures FROM aws_coverage WHERE connection_id = $1 AND region = $2 AND collector = $3",
    [ref.connectionId, region, col.id],
  );
  if (!outcome.ok) {
    const failures = (prev?.failures ?? 0) + 1;
    const backoff = backoffMinutes(outcome.failure.state, failures);
    await coverage(tx, ref, region, col.id, {
      state: outcome.failure.state,
      count: null,
      durationMs: outcome.durationMs,
      error: outcome.failure.error,
      missing: outcome.failure.missing,
      cause: outcome.failure.cause,
      note: outcome.failure.note,
      success: false,
      failures,
      nextDueMin: Math.max(intervalMin, backoff),
      backoffMin: backoff,
    });
    return { changes: 0, count: null, state: outcome.failure.state };
  }

  const result = outcome.result;
  const baseline = !prev?.last_success;
  const scope = col.scope === "global" ? null : region;
  const existing = new Map<string, Existing>();
  for (const e of await tx.query<Existing>(
    `SELECT type, resource_id, region, name, state, tags, config, config_hash, gone_at FROM aws_resources
     WHERE connection_id = $1 AND collector = $2 AND ($3::text IS NULL OR region = $3)`,
    [ref.connectionId, col.id, scope],
  ))
    existing.set(`${e.type}|${e.region}|${e.resource_id}`, e);

  const records = prepareRows(col, region, result.rows);
  const changes: Array<Record<string, unknown>> = [];
  const seen = new Set<string>();
  for (const r of records) {
    const key = `${r.type}|${r.region}|${r.resource_id}`;
    seen.add(key);
    const old = existing.get(key);
    if (baseline) continue;
    if (!old || old.gone_at)
      changes.push({
        region: r.region,
        type: r.type,
        resource_id: r.resource_id,
        name: r.name,
        kind: "created",
        fields: [],
        before: null,
        after: { name: r.name, state: r.state },
      });
    else if (old.config_hash && old.config_hash !== r.hash) {
      const d = diff(old, { name: r.name, state: r.state, tags: r.tags, config: r.config });
      if (d.fields.length)
        changes.push({
          region: r.region,
          type: r.type,
          resource_id: r.resource_id,
          name: r.name,
          kind: "changed",
          fields: d.fields,
          before: d.before,
          after: d.after,
        });
    }
  }

  // Bulk upsert. `status` is written only when the collector supplies it.
  for (let i = 0; i < records.length; i += 500)
    await tx.query(
      `INSERT INTO aws_resources (org_id, tenant_id, connection_id, region, type, resource_id, name, state, arn, tags, config,
         status, status_at, collector, service, category, source_time, config_hash, observed_at, gone_at)
       SELECT $1, $2, $3, x.region, x.type, x.resource_id, x.name, x.state, x.arn, x.tags, x.config,
         CASE WHEN x.has_status THEN x.status END, CASE WHEN x.has_status THEN now() END,
         $4, $5, $6, x.source_time, x.hash, now(), NULL
       FROM jsonb_to_recordset($7::jsonb) AS x(region text, type text, resource_id text, name text, state text, arn text,
         tags jsonb, config jsonb, status jsonb, has_status boolean, source_time timestamptz, hash text)
       ON CONFLICT (connection_id, region, type, resource_id) DO UPDATE SET name = EXCLUDED.name, state = EXCLUDED.state,
         arn = COALESCE(EXCLUDED.arn, aws_resources.arn), tags = EXCLUDED.tags, config = EXCLUDED.config,
         status = CASE WHEN EXCLUDED.status_at IS NOT NULL THEN EXCLUDED.status ELSE aws_resources.status END,
         status_at = COALESCE(EXCLUDED.status_at, aws_resources.status_at), collector = EXCLUDED.collector,
         service = EXCLUDED.service, category = EXCLUDED.category, source_time = EXCLUDED.source_time,
         config_hash = EXCLUDED.config_hash, observed_at = now(), gone_at = NULL`,
      [
        ref.orgId,
        ref.tenantId,
        ref.connectionId,
        col.id,
        col.service,
        col.category,
        JSON.stringify(records.slice(i, i + 500)),
      ],
    );

  // Only a complete listing may say a resource is gone.
  if (result.complete) {
    const gone = [...existing.values()].filter(
      (e) => !e.gone_at && !seen.has(`${e.type}|${e.region}|${e.resource_id}`),
    );
    if (gone.length) {
      await tx.query(
        `UPDATE aws_resources r SET gone_at = now() FROM jsonb_to_recordset($3::jsonb) AS x(type text, region text, resource_id text)
         WHERE r.connection_id = $1 AND r.collector = $2 AND r.type = x.type AND r.region = x.region AND r.resource_id = x.resource_id`,
        [
          ref.connectionId,
          col.id,
          JSON.stringify(gone.map((g) => ({ type: g.type, region: g.region, resource_id: g.resource_id }))),
        ],
      );
      if (!baseline)
        for (const g of gone)
          changes.push({
            region: g.region,
            type: g.type,
            resource_id: g.resource_id,
            name: g.name,
            kind: "deleted",
            fields: [],
            before: { name: g.name, state: g.state },
            after: null,
          });
    }
  }

  // Links: replaced for the resources this read saw (all of them after a complete listing).
  const linkRegion = col.scope === "global" ? GLOBAL : region;
  const fromIds = [...new Set(result.links.map((l) => l.fromId))];
  if (result.complete)
    await tx.query("DELETE FROM aws_resource_links WHERE connection_id = $1 AND collector = $2 AND region = $3", [
      ref.connectionId,
      col.id,
      linkRegion,
    ]);
  else if (fromIds.length)
    await tx.query(
      "DELETE FROM aws_resource_links WHERE connection_id = $1 AND collector = $2 AND region = $3 AND from_id = ANY($4)",
      [ref.connectionId, col.id, linkRegion, fromIds],
    );
  for (let i = 0; i < result.links.length; i += 1000)
    await tx.query(
      `INSERT INTO aws_resource_links (org_id, tenant_id, connection_id, region, collector, from_type, from_id, relation, to_type, to_id, layer, evidence, observed_at)
       SELECT $1, $2, $3, $4, $5, x.from_type, x.from_id, x.relation, x.to_type, x.to_id, x.layer, x.evidence, now()
       FROM jsonb_to_recordset($6::jsonb) AS x(from_type text, from_id text, relation text, to_type text, to_id text, layer text, evidence jsonb)
       ON CONFLICT (connection_id, collector, region, from_type, from_id, relation, to_type, to_id) DO UPDATE SET layer = EXCLUDED.layer,
         evidence = EXCLUDED.evidence, observed_at = now()`,
      [
        ref.orgId,
        ref.tenantId,
        ref.connectionId,
        linkRegion,
        col.id,
        JSON.stringify(
          result.links.slice(i, i + 1000).map((l) => ({
            from_type: l.fromType,
            from_id: l.fromId,
            relation: l.relation,
            to_type: l.toType,
            to_id: l.toId,
            layer: l.layer ?? "configured",
            evidence: l.evidence,
          })),
        ),
      ],
    );

  if (changes.length)
    await tx.query(
      `INSERT INTO aws_resource_changes (org_id, tenant_id, connection_id, region, type, resource_id, name, kind, source, fields, before, after)
       SELECT $1, $2, $3, x.region, x.type, x.resource_id, x.name, x.kind, 'opsx_diff', x.fields, x.before, x.after
       FROM jsonb_to_recordset($4::jsonb) AS x(region text, type text, resource_id text, name text, kind text, fields text[], before jsonb, after jsonb)`,
      [ref.orgId, ref.tenantId, ref.connectionId, JSON.stringify(changes)],
    );

  const state = result.complete ? "complete" : "partial";
  await coverage(tx, ref, region, col.id, {
    state,
    count: result.rows.length,
    durationMs: outcome.durationMs,
    error: null,
    missing: null,
    cause: null,
    note:
      result.note ??
      (result.complete ? null : "Listing stopped at OpsX's page limit: resources missing from it are not marked gone."),
    success: true,
    failures: 0,
    nextDueMin: intervalMin,
    backoffMin: 0,
  });
  return { changes: changes.length, count: result.rows.length, state };
}

export async function coverage(
  tx: Tx,
  ref: ConnRef,
  region: string,
  collector: string,
  c: {
    state: string;
    count: number | null;
    durationMs: number;
    error: string | null;
    missing: string | null;
    cause: string | null;
    note: string | null;
    success: boolean;
    failures: number;
    nextDueMin: number;
    backoffMin: number;
  },
): Promise<void> {
  await tx.query(
    `INSERT INTO aws_coverage (org_id, tenant_id, connection_id, region, collector, state, count, last_attempt, last_success,
       duration_ms, error, missing_action, denial_cause, note, failures, next_due, backoff_until)
     VALUES ($1, $2, $3, $4, $5, $6, $7, now(), CASE WHEN $8 THEN now() END, $9, $10, $11, $12, $13, $14,
       now() + make_interval(mins => $15), CASE WHEN $16 > 0 THEN now() + make_interval(mins => $16) END)
     ON CONFLICT (connection_id, region, collector) DO UPDATE SET state = EXCLUDED.state,
       count = COALESCE(EXCLUDED.count, aws_coverage.count), last_attempt = now(),
       last_success = COALESCE(EXCLUDED.last_success, aws_coverage.last_success), duration_ms = EXCLUDED.duration_ms,
       error = EXCLUDED.error, missing_action = EXCLUDED.missing_action, denial_cause = EXCLUDED.denial_cause,
       note = EXCLUDED.note, failures = EXCLUDED.failures, next_due = EXCLUDED.next_due, backoff_until = EXCLUDED.backoff_until`,
    [
      ref.orgId,
      ref.tenantId,
      ref.connectionId,
      region,
      collector,
      c.state,
      c.count,
      c.success,
      c.durationMs,
      c.error,
      c.missing,
      c.cause,
      c.note,
      c.failures,
      c.nextDueMin,
      c.backoffMin,
    ],
  );
}
