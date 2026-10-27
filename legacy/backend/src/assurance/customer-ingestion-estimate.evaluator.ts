import { database } from '../persistence/database';

type Status = 'HEALTHY' | 'WARNING' | 'CRITICAL' | 'UNKNOWN';

export class CustomerIngestionEstimateEvaluator {
  async evaluate(): Promise<void> {
    const requirements = await database.query(`
      SELECT
        bi.baseline_id,
        bi.config,
        b.environment_id,
        b.service_id,
        ar.id AS rule_id
      FROM baseline_items bi
      JOIN service_baselines b ON b.id = bi.baseline_id
      JOIN assurance_rules ar
        ON ar.rule_key = 'SPLUNK_RAW_INGESTION_ESTIMATE'
        AND ar.enabled = TRUE
      WHERE bi.item_type = 'INGESTION_ESTIMATE'
        AND bi.required = TRUE
        AND bi.config->>'source' = 'SIMULATION_LAB'
        AND b.status = 'ACTIVE'
        AND (b.effective_from IS NULL OR b.effective_from <= NOW())
        AND (b.effective_to IS NULL OR b.effective_to > NOW())
    `);

    for (const requirement of requirements.rows) {
      const result = await database.query(`
        WITH expected AS (
          SELECT DISTINCT component_id
          FROM baseline_items
          WHERE baseline_id = $1
            AND item_type = 'SOURCE_FRESHNESS'
            AND required = TRUE
            AND component_id IS NOT NULL
        ),
        measured AS (
          SELECT
            e.component_id,
            o.id AS observation_id,
            o.value_number,
            o.observed_at,
            (
              SELECT ih.status
              FROM integration_health ih
              WHERE ih.integration_id = o.integration_id
                AND ih.capability_key = 'COLLECT_OBSERVATIONS'
              ORDER BY ih.attempted_at DESC, ih.id DESC
              LIMIT 1
            ) AS connector_status
          FROM expected e
          LEFT JOIN LATERAL (
            SELECT
              id, integration_id,
              value_number, observed_at
            FROM observations
            WHERE managed_component_id = e.component_id
              AND metric_key = 'splunk_raw_size_estimate_24h'
              AND value_type = 'NUMBER'
              AND provider_metadata->>'provider' = 'splunk'
              AND observed_at >= NOW() - INTERVAL '3 minutes'
            ORDER BY observed_at DESC, id DESC
            LIMIT 1
          ) o ON TRUE
        )
        SELECT
          COUNT(*)::int AS expected_sources,
          COUNT(*) FILTER (
            WHERE observation_id IS NOT NULL
              AND connector_status = 'HEALTHY'
          )::int AS measured_sources,
          COALESCE(SUM(value_number) FILTER (
            WHERE connector_status = 'HEALTHY'
          ), 0) AS estimated_bytes,
          MAX(observed_at) FILTER (
            WHERE connector_status = 'HEALTHY'
          ) AS observed_at,
          ARRAY_AGG(observation_id) FILTER (
            WHERE observation_id IS NOT NULL
              AND connector_status = 'HEALTHY'
          ) AS observation_ids
        FROM measured
      `, [requirement.baseline_id]);

      const measurement = result.rows[0];

      const expected = Number(measurement.expected_sources);
      const measured = Number(measurement.measured_sources);
      const estimatedBytes = Number(measurement.estimated_bytes);

      const limit = Number(requirement.config.limit_gb_per_day);
      const warning = Number(requirement.config.warning_percent);

      const validLimit =
        Number.isFinite(limit) && limit > 0 &&
        Number.isFinite(warning) &&
        warning >= 0 && warning <= 100;

      const complete =
        validLimit && expected > 0 && measured === expected;

      const actualGb = complete ? estimatedBytes / 1e9 : null;
      const percentage =
        actualGb === null ? null : actualGb / limit * 100;

      let status: Status = 'UNKNOWN';

      if (percentage !== null) {
        status = percentage > 100 ? 'CRITICAL'
          : percentage >= warning ? 'WARNING'
          : 'HEALTHY';
      }

      const reason = !validLimit
        ? 'Simulation ingestion limit is missing or invalid.'
        : !complete
          ? `Insufficient fresh Splunk evidence: ${measured}/${expected} expected sources measured.`
          : `Simulated raw ingestion estimate is ${percentage!.toFixed(1)}% of the configured lab cap. Not official licensed usage.`;

      const saved = await database.query(`
        INSERT INTO assurance_results (
          environment_id,
          service_id,
          rule_id,
          check_type,
          pipeline_stage,
          status,
          data_confidence,
          expected_snapshot,
          actual_snapshot,
          reason,
          observed_at,
          evaluated_at
        )
        VALUES (
          $1, $2, $3, 'INGESTION_ESTIMATE',
          'SIEM', $4, $5, $6, $7, $8, $9, NOW()
        )
        RETURNING id
      `, [
        requirement.environment_id,
        requirement.service_id,
        requirement.rule_id,
        status,
        complete ? 'PARTIAL'
          : measured > 0 ? 'PARTIAL' : 'UNAVAILABLE',
        JSON.stringify({
          limitGbPerDay: validLimit ? limit : null,
          warningPercent: validLimit ? warning : null,
          source: 'SIMULATION_LAB',
        }),
        JSON.stringify({
          actualGbPerDay: actualGb,
          usagePercent: percentage,
          expectedSources: expected,
          measuredSources: measured,
          measurement: 'SPLUNK_RAW_SIZE_ESTIMATE_24H',
          estimated: true,
        }),
        reason,
        measurement.observed_at ?? null,
      ]);

      const ids: string[] = measurement.observation_ids ?? [];

      if (ids.length > 0) {
        await database.query(`
          INSERT INTO assurance_result_observations (
            assurance_result_id, observation_id
          )
          SELECT $1::uuid, UNNEST($2::uuid[])
          ON CONFLICT DO NOTHING
        `, [saved.rows[0].id, ids]);
      }

      console.log(
        `INGESTION_ESTIMATE -> ${status}: ${reason}`
      );
    }
  }
}
