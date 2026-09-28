import { database } from '../persistence/database';

export class AssuranceRepository {
  async findLatest() {
    const result = await database.query(`
      SELECT DISTINCT ON (
        ar.managed_component_id,
        ar.check_type
      )
        ar.id,
        mc.name AS component,
        ar.check_type,
        ar.status,
        ar.data_confidence,
        ar.reason,
        ar.evaluated_at
      FROM assurance_results ar
      LEFT JOIN managed_components mc
        ON mc.id = ar.managed_component_id
      ORDER BY
        ar.managed_component_id,
        ar.check_type,
        ar.evaluated_at DESC
    `);

    return result.rows.map((row) => ({
      id: row.id,
      component: row.component,
      checkType: row.check_type,
      status: row.status,
      confidence: row.data_confidence,
      reason: row.reason,
      evaluatedAt: row.evaluated_at,
    }));
  }
}
