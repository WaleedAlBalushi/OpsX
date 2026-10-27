import { database } from '../persistence/database';
import { evaluateIngestionUsage } from './ingestion-usage.logic';

export class IngestionUsageEvaluator {
  async evaluate(): Promise<void> {
    const requirements = await database.query(`
      SELECT
        bi.metric_key,
        bi.config,
        b.environment_id,
        b.service_id,
        ar.id AS rule_id
      FROM baseline_items bi
      JOIN service_baselines b
        ON b.id = bi.baseline_id
      JOIN assurance_rules ar
        ON ar.rule_key = 'INGESTION_LIMIT'
       AND ar.enabled = TRUE
      WHERE bi.item_type = 'INGESTION_USAGE'
        AND bi.required = TRUE
        AND b.status = 'ACTIVE'
    `);

    for (const requirement of requirements.rows) {
      const limitGbPerDay =
        Number(requirement.config.limit_gb_per_day);

      const warningPercent =
        Number(requirement.config.warning_percent);

      const observationResult = await database.query(
        `
        SELECT
          id,
          integration_id,
          value_number,
          observed_at
        FROM observations
        WHERE environment_id = $1
          AND service_id = $2
          AND metric_key = $3
          AND value_type = 'NUMBER'
          AND observed_at >= NOW() - INTERVAL '5 minutes'
          AND (provider_metadata->>'source') IS DISTINCT FROM 'mock'
        ORDER BY observed_at DESC
        LIMIT 1
        `,
        [
          requirement.environment_id,
          requirement.service_id,
          requirement.metric_key,
        ],
      );

      const observation =
        observationResult.rows[0];

      let integrationHealth = null;

      if (observation) {
        const healthResult = await database.query(
          `
          SELECT
            status,
            error_message
          FROM integration_health
          WHERE integration_id = $1
            AND capability_key = 'COLLECT_OBSERVATIONS'
          ORDER BY attempted_at DESC
          LIMIT 1
          `,
          [observation.integration_id],
        );

        integrationHealth =
          healthResult.rows[0] ?? null;
      }

      const actualGbPerDay =
        observation
          ? Number(observation.value_number)
          : null;

      const decision = evaluateIngestionUsage({
        limitGbPerDay,
        warningPercent,
        actualGbPerDay,
        integrationStatus:
          integrationHealth?.status ?? null,
      });

      const result = await database.query(
        `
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
          $1,
          $2,
          $3,
          'INGESTION_USAGE',
          'SIEM',
          $4,
          $5,
          $6,
          $7,
          $8,
          $9,
          NOW()
        )
        RETURNING id
        `,
        [
          requirement.environment_id,
          requirement.service_id,
          requirement.rule_id,
          decision.status,
          decision.confidence,
          JSON.stringify({
            limitGbPerDay,
            warningPercent,
          }),
          JSON.stringify({
            actualGbPerDay,
            usagePercent:
              decision.usagePercent ?? null,
            integrationStatus:
              integrationHealth?.status ?? null,
          }),
          decision.reason,
          observation?.observed_at ?? null,
        ],
      );

      if (observation) {
        await database.query(
          `
          INSERT INTO assurance_result_observations (
            assurance_result_id,
            observation_id
          )
          VALUES ($1, $2)
          `,
          [
            result.rows[0].id,
            observation.id,
          ],
        );
      }

      console.log(
        `INGESTION_USAGE -> ${decision.status}: ${decision.reason}`,
      );
    }
  }
}
