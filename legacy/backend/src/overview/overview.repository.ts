import { database } from '../persistence/database';

export class OverviewRepository {
  async getOverview() {
    const counts = await database.query(`
      SELECT
        (SELECT COUNT(*) FROM customers) AS customers,
        (SELECT COUNT(*) FROM environments) AS environments,
        (SELECT COUNT(*) FROM managed_components) AS components,
        (SELECT COUNT(*) FROM integrations WHERE enabled = TRUE) AS integrations
    `);

    const assurance = await database.query(`
      WITH latest AS (
        SELECT DISTINCT ON (
          customer_id,
          environment_id,
          service_id,
          managed_component_id,
          check_type
        )
          status
        FROM assurance_results
        ORDER BY
          customer_id,
          environment_id,
          service_id,
          managed_component_id,
          check_type,
          evaluated_at DESC
      )
      SELECT
        COUNT(*) FILTER (WHERE status = 'HEALTHY') AS healthy,
        COUNT(*) FILTER (WHERE status = 'WARNING') AS warning,
        COUNT(*) FILTER (WHERE status = 'CRITICAL') AS critical,
        COUNT(*) FILTER (WHERE status = 'UNKNOWN') AS unknown
      FROM latest
    `);

    return {
      customers: Number(counts.rows[0].customers),
      environments: Number(counts.rows[0].environments),
      components: Number(counts.rows[0].components),
      integrations: Number(counts.rows[0].integrations),
      assurance: {
        healthy: Number(assurance.rows[0].healthy),
        warning: Number(assurance.rows[0].warning),
        critical: Number(assurance.rows[0].critical),
        unknown: Number(assurance.rows[0].unknown),
      },
    };
  }
}
