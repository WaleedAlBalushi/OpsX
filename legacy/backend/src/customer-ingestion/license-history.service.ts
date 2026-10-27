import { database } from '../persistence/database';

export async function getCustomerLicenseHistory() {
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
        AND bi.item_type = 'SOURCE_FRESHNESS'
        AND bi.required = TRUE
        AND (b.effective_from IS NULL OR b.effective_from <= NOW())
        AND (b.effective_to IS NULL OR b.effective_to > NOW())
    ),
    ownership AS (
      SELECT component_id,
        COUNT(DISTINCT customer_id) AS owners
      FROM expected
      GROUP BY component_id
    ),
    ranked AS (
      SELECT
        o.managed_component_id,
        FLOOR(EXTRACT(EPOCH FROM o.observed_at) / 300)::bigint AS bucket,
        o.value_number,
        o.observed_at,
        ROW_NUMBER() OVER (
          PARTITION BY o.managed_component_id,
            FLOOR(EXTRACT(EPOCH FROM o.observed_at) / 300)
          ORDER BY o.observed_at DESC, o.id DESC
        ) AS rn
      FROM observations o
      JOIN integrations i ON i.id = o.integration_id
      WHERE i.enabled = TRUE
        AND i.connector_key = 'splunk'
        AND o.metric_key = 'splunk_host_license_bytes_today'
        AND o.value_type = 'NUMBER'
        AND o.value_number >= 0
        AND o.managed_component_id IS NOT NULL
        AND o.provider_metadata->>'attribution' = 'HOST'
        AND o.observed_at >= NOW() - INTERVAL '6 hours'
        AND o.observed_at <= NOW()
    )
    SELECT
      e.customer_id AS "customerId",
      e.customer,
      TO_TIMESTAMP(r.bucket * 300) AS "bucketStart",
      MAX(r.observed_at) AS "latestObservedAt",
      COUNT(*)::int AS "attributedHosts",
      SUM(r.value_number)::float8 AS "attributedBytes"
    FROM ranked r
    JOIN expected e ON e.component_id = r.managed_component_id
    JOIN ownership ow ON ow.component_id = e.component_id
    WHERE r.rn = 1 AND ow.owners = 1
    GROUP BY e.customer_id, e.customer, r.bucket
    ORDER BY e.customer, r.bucket
  `);

  return {
    rangeHours: 6,
    sampledEveryMinutes: 5,
    measurement: 'SPLUNK_HOST_LICENSE_BYTES_TODAY',
    attributionBasis: 'CURRENT_ACTIVE_BASELINES',
    note: 'Recorded cumulative daily licensed-byte snapshots, ' +
      'not new ingestion per five-minute interval. ' +
      'Values are lower bounds with incomplete customer attribution. ' +
      'Missing buckets are not zero. Daily counters can reset at the ' +
      'Splunk licence-day boundary. Historical ownership is inferred ' +
      'using current active baselines.',
    samples: result.rows.map(row => ({
      customerId: row.customerId,
      customer: row.customer,
      bucketStart: row.bucketStart,
      latestObservedAt: row.latestObservedAt,
      attributedHosts: Number(row.attributedHosts),
      attributedMB: Number(
        (Number(row.attributedBytes) / 1e6).toFixed(4)
      ),
    })),
  };
}
