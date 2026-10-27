import { database } from '../persistence/database';

export class OperationalEventRepository {
  async findRecent() {
    const result = await database.query(`
      SELECT
        oe.id,
        i.name AS integration,
        oe.event_type,
        oe.external_code,
        oe.message,
        oe.classification,
        oe.classification_reason,
        oe.managed_component_id,
        mc.name AS component,
        mc.component_type,
        mc.pipeline_stage,
        oe.observed_at
      FROM operational_events oe
      JOIN integrations i
        ON i.id = oe.integration_id
      LEFT JOIN managed_components mc
        ON mc.id = oe.managed_component_id
      ORDER BY oe.observed_at DESC
      LIMIT 50
    `);

    return result.rows.map((row) => ({
      id: row.id,
      integration: row.integration,

      eventType: row.event_type,
      externalCode: row.external_code,
      message: row.message,

      classification: row.classification,
      reason: row.classification_reason,

      component: row.managed_component_id
        ? {
            id: row.managed_component_id,
            name: row.component,
            type: row.component_type,
            pipelineStage: row.pipeline_stage,
          }
        : null,

      impact: row.managed_component_id
        ? `/impact/${row.managed_component_id}`
        : null,

      observedAt: row.observed_at,
    }));
  }
}
