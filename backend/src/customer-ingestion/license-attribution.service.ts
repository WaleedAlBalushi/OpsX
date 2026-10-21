import { database } from '../persistence/database';
import { evaluateLicense } from './license-assurance.logic';

export async function getCustomerLicenseAttribution() {
    const result = await database.query(`
      WITH expected AS (
        SELECT DISTINCT
          c.id AS customer_id,
          c.name AS customer,
          bi.component_id
        FROM service_baselines b
        JOIN environments e ON e.id = b.environment_id
        JOIN customers c ON c.id = e.customer_id
        JOIN baseline_items bi ON bi.baseline_id = b.id
        JOIN managed_components mc ON mc.id = bi.component_id
        WHERE b.status = 'ACTIVE'
          AND c.status = 'ACTIVE'
          AND mc.status = 'ACTIVE'
          AND (b.effective_from IS NULL OR b.effective_from <= NOW())
          AND (b.effective_to IS NULL OR b.effective_to > NOW())
          AND bi.item_type = 'SOURCE_FRESHNESS'
          AND bi.required = TRUE
      ),
      ownership AS (
        SELECT component_id, COUNT(DISTINCT customer_id) AS owners
        FROM expected
        GROUP BY component_id
      ),
      latest AS (
        SELECT DISTINCT ON (o.managed_component_id)
          o.managed_component_id,
          o.value_number,
          o.observed_at
        FROM observations o
        JOIN integrations i ON i.id = o.integration_id
        JOIN LATERAL (
          SELECT status, attempted_at
          FROM integration_health
          WHERE integration_id = o.integration_id
            AND capability_key = 'COLLECT_OBSERVATIONS'
          ORDER BY attempted_at DESC, id DESC
          LIMIT 1
        ) ih ON ih.status = 'HEALTHY'
            AND ih.attempted_at >= NOW() - INTERVAL '5 minutes'
        WHERE i.enabled = TRUE
          AND i.connector_key = 'splunk'
          AND o.metric_key = 'splunk_host_license_bytes_today'
          AND o.value_type = 'NUMBER'
          AND o.managed_component_id IS NOT NULL
          AND o.observed_at >= NOW() - INTERVAL '5 minutes'
          AND o.provider_metadata->>'attribution' = 'HOST'
        ORDER BY o.managed_component_id, o.observed_at DESC, o.id DESC
      )
      SELECT
        e.customer_id AS "customerId",
        e.customer,
        MAX(lim.limit_gb_per_day) AS "limitGbDay",
        MAX(lim.warning_percent) AS "warningPercent",
        MAX(lim.source_reference) AS "limitSource",
        COUNT(*)::int AS "expectedHosts",
        COUNT(*) FILTER (
          WHERE l.value_number IS NOT NULL AND ow.owners = 1
        )::int AS "attributedHosts",
        COUNT(*) FILTER (
          WHERE ow.owners > 1
        )::int AS "sharedHosts",
        COALESCE(SUM(
          CASE WHEN ow.owners = 1
            THEN l.value_number ELSE 0 END
        ), 0) AS "attributedBytes",
        MIN(l.observed_at) FILTER (
          WHERE l.value_number IS NOT NULL AND ow.owners = 1
        ) AS "earliestObservedAt",
        MAX(l.observed_at) FILTER (
          WHERE l.value_number IS NOT NULL AND ow.owners = 1
        ) AS "latestObservedAt"
      FROM expected e
      JOIN ownership ow ON ow.component_id = e.component_id
      LEFT JOIN latest l ON l.managed_component_id = e.component_id
      LEFT JOIN customer_license_limits lim
        ON lim.customer_id = e.customer_id
      GROUP BY e.customer_id, e.customer
      ORDER BY e.customer
    `);

    return {
      measurement: 'SPLUNK_HOST_LICENSE_BYTES_TODAY',
      note: 'Measured licensed bytes attributed through mapped hosts. ' +
        'Partial coverage is possible from missing mappings, inactive ' +
        'hosts, shared components or Splunk license-log squashing. ' +
        'These are lower-bound figures, not confirmed customer totals.',
      customers: result.rows.map(row => ({
        customerId: row.customerId,
        customer: row.customer,
        limitGbDay: row.limitGbDay === null
          ? null : Number(row.limitGbDay),
        limitSource: row.limitSource ?? null,
        licenseAssurance: evaluateLicense({
          attributedBytes: Number(row.attributedHosts) > 0
            ? Number(row.attributedBytes) : null,
          limitGbDay: row.limitGbDay === null
            ? null : Number(row.limitGbDay),
          warningPercent: row.warningPercent === null
            ? 80 : Number(row.warningPercent),
        }),
        expectedHosts: Number(row.expectedHosts),
        attributedHosts: Number(row.attributedHosts),
        sharedHosts: Number(row.sharedHosts),
        earliestObservedAt: row.earliestObservedAt ?? null,
        latestObservedAt: row.latestObservedAt ?? null,
        attributionStatus: Number(row.attributedHosts) > 0
          ? 'PARTIAL' : 'UNKNOWN',
        attributedBytesToday: Number(row.attributedHosts) > 0
          ? Number(row.attributedBytes) : null,
        attributedMBToday: Number(row.attributedHosts) > 0
          ? Number((Number(row.attributedBytes) / 1e6).toFixed(4))
          : null,
      })),
    };
}
