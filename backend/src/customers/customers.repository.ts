import { database } from '../persistence/database';

export class CustomersRepository {
  async findAll() {
    const result = await database.query(`
      SELECT
        c.id,
        c.name,
        c.status,
        (
          SELECT COUNT(*)
          FROM environments e
          WHERE e.customer_id = c.id
        )::int AS "environmentCount",
        (
          SELECT COUNT(DISTINCT se.service_id)
          FROM environments e
          JOIN service_environments se ON se.environment_id = e.id
          WHERE e.customer_id = c.id
        )::int AS "serviceCount",
        (
          SELECT COUNT(DISTINCT bi.component_id)
          FROM environments e
          JOIN service_baselines b ON b.environment_id = e.id
          JOIN baseline_items bi ON bi.baseline_id = b.id
          WHERE e.customer_id = c.id
            AND b.status = 'ACTIVE'
            AND (b.effective_from IS NULL OR b.effective_from <= NOW())
            AND (b.effective_to IS NULL OR b.effective_to > NOW())
        )::int AS "componentCount"
      FROM customers c
      ORDER BY c.name
    `);

    return result.rows;
  }

  async findById(id: string) {
    const customer = await database.query(
      'SELECT id, name, status FROM customers WHERE id = $1',
      [id],
    );

    if (!customer.rows.length) return null;

    const environments = await database.query(`
      SELECT id, name, classification, status
      FROM environments
      WHERE customer_id = $1
      ORDER BY name
    `, [id]);

    const services = await database.query(`
      SELECT
        e.id AS "environmentId",
        s.id,
        s.name,
        s.description,
        s.status
      FROM environments e
      JOIN service_environments se ON se.environment_id = e.id
      JOIN managed_services s ON s.id = se.service_id
      WHERE e.customer_id = $1
      ORDER BY s.name
    `, [id]);

    const components = await database.query(`
      SELECT DISTINCT
        b.environment_id AS "environmentId",
        b.service_id AS "serviceId",
        mc.id,
        mc.name,
        mc.component_type AS "componentType",
        mc.pipeline_stage AS "pipelineStage",
        mc.status AS "inventoryStatus",
        (
          SELECT MAX(o.observed_at)
          FROM observations o
          WHERE o.managed_component_id = mc.id
        ) AS "lastObservedAt",
        (
          SELECT MAX(o.value_timestamp)
          FROM observations o
          WHERE o.managed_component_id = mc.id
            AND o.metric_key = 'last_event_at'
        ) AS "lastEventAt"
      FROM service_baselines b
      JOIN environments e ON e.id = b.environment_id
      JOIN baseline_items bi ON bi.baseline_id = b.id
      JOIN managed_components mc ON mc.id = bi.component_id
      WHERE e.customer_id = $1
        AND b.status = 'ACTIVE'
        AND (b.effective_from IS NULL OR b.effective_from <= NOW())
        AND (b.effective_to IS NULL OR b.effective_to > NOW())
      ORDER BY mc.name
    `, [id]);

    return {
      ...customer.rows[0],
      environments: environments.rows.map((environment) => ({
        ...environment,
        services: services.rows
          .filter((service) => service.environmentId === environment.id)
          .map((service) => ({
            ...service,
            components: components.rows.filter(
              (component) =>
                component.environmentId === environment.id &&
                component.serviceId === service.id,
            ),
          })),
      })),
    };
  }
}
