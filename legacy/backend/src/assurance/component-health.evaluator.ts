import { database } from '../persistence/database';
import { evaluateComponentHealth } from './component-health.logic';

export class ComponentHealthEvaluator {
  async evaluate(): Promise<void> {
    const requirements = await database.query(`
      SELECT
        bi.component_id,
        bi.metric_key,
        b.environment_id,
        b.service_id,
        mc.pipeline_stage,
        ar.id AS rule_id
      FROM baseline_items bi
      JOIN service_baselines b
        ON b.id = bi.baseline_id
      JOIN managed_components mc
        ON mc.id = bi.component_id
      JOIN assurance_rules ar
        ON ar.rule_key = 'COMPONENT_OPERATIONAL_HEALTH'
       AND ar.enabled = TRUE
      WHERE bi.item_type = 'COMPONENT_HEALTH'
        AND bi.required = TRUE
        AND b.status = 'ACTIVE'
    `);

    for (const requirement of requirements.rows) {
      const observationResult = await database.query(
        `
        SELECT
          id,
          integration_id,
          value_text,
          observed_at
        FROM observations
        WHERE managed_component_id = $1
          AND metric_key = $2
          AND value_type = 'TEXT'
        ORDER BY observed_at DESC
        LIMIT 1
        `,
        [
          requirement.component_id,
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
            status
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

      const decision = evaluateComponentHealth({
        operationalState:
          observation?.value_text ?? null,
        integrationStatus:
          integrationHealth?.status ?? null,
      });

      const result = await database.query(
        `
        INSERT INTO assurance_results (
          environment_id,
          service_id,
          managed_component_id,
          rule_id,
          check_type,
          pipeline_stage,
          status,
          data_confidence,
          actual_snapshot,
          reason,
          observed_at,
          evaluated_at
        )
        VALUES (
          $1,$2,$3,$4,
          'COMPONENT_HEALTH',
          $5,$6,$7,$8,$9,$10,NOW()
        )
        RETURNING id
        `,
        [
          requirement.environment_id,
          requirement.service_id,
          requirement.component_id,
          requirement.rule_id,
          requirement.pipeline_stage,
          decision.status,
          decision.confidence,
          JSON.stringify({
            operationalState:
              observation?.value_text ?? null,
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
        `COMPONENT_HEALTH -> ${decision.status}: ${decision.reason}`,
      );
    }
  }
}
