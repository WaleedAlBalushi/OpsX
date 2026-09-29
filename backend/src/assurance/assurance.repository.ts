import { database } from '../persistence/database';

export class AssuranceRepository {
  async findLatest() {
    const result = await database.query(`
      SELECT DISTINCT ON (
        COALESCE(ar.customer_id, e.customer_id),
        ar.environment_id,
        ar.service_id,
        ar.managed_component_id,
        ar.check_type
      )
        ar.id,
        c.name AS customer,
        e.name AS environment,
        ms.name AS service,
        mc.name AS component,
        ar.check_type,
        rules.rule_key,
        ar.status,
        ar.data_confidence,
        ar.reason,
        ar.evaluated_at
      FROM assurance_results ar
      JOIN assurance_rules rules
        ON rules.id = ar.rule_id
      LEFT JOIN environments e
        ON e.id = ar.environment_id
      LEFT JOIN customers c
        ON c.id = COALESCE(
          ar.customer_id,
          e.customer_id
        )
      LEFT JOIN managed_services ms
        ON ms.id = ar.service_id
      LEFT JOIN managed_components mc
        ON mc.id = ar.managed_component_id
      ORDER BY
        COALESCE(ar.customer_id, e.customer_id),
        ar.environment_id,
        ar.service_id,
        ar.managed_component_id,
        ar.check_type,
        ar.evaluated_at DESC
    `);

    return result.rows.map((row) => ({
      id: row.id,
      customer: row.customer,
      environment: row.environment,
      service: row.service,
      component: row.component,
      checkType: row.check_type,
      findingKey: row.rule_key,
      status: row.status,
      confidence: row.data_confidence,
      reason: row.reason,
      troubleshooting:
        `/troubleshooting/${row.rule_key}`,
      evaluatedAt: row.evaluated_at,
    }));
  }
}
