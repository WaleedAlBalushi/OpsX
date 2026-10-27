import { database } from '../persistence/database';

export class TopologyRepository {
  async findForService(environmentId: string, serviceId: string) {
    const context = await database.query(
      `
      SELECT
        c.id AS customer_id,
        c.name AS customer,
        e.id AS environment_id,
        e.name AS environment,
        ms.id AS service_id,
        ms.name AS service
      FROM service_environments se
      JOIN environments e ON e.id = se.environment_id
      JOIN customers c ON c.id = e.customer_id
      JOIN managed_services ms ON ms.id = se.service_id
      WHERE se.environment_id = $1
        AND se.service_id = $2
      `,
      [environmentId, serviceId],
    );

    if (context.rows.length === 0) return null;

    // Baselines explicitly associate components with this environment/service.
    const components = await database.query(
      `
      SELECT DISTINCT
        mc.id,
        mc.name,
        mc.component_type,
        mc.pipeline_stage
      FROM service_baselines b
      JOIN baseline_items bi ON bi.baseline_id = b.id
      JOIN managed_components mc ON mc.id = bi.component_id
      WHERE b.environment_id = $1
        AND b.service_id = $2
        AND b.status = 'ACTIVE'
        AND (b.effective_from IS NULL OR b.effective_from <= NOW())
        AND (b.effective_to IS NULL OR b.effective_to > NOW())
        AND mc.status = 'ACTIVE'
      ORDER BY mc.name
      `,
      [environmentId, serviceId],
    );

    const componentIds = components.rows.map((row) => row.id);

    const dependencies = await database.query(
      `
      SELECT
        id,
        dependent_component_id,
        dependency_component_id,
        relationship_type
      FROM component_dependencies
      WHERE dependent_component_id = ANY($1::uuid[])
        AND dependency_component_id = ANY($1::uuid[])
        AND effective_from <= NOW()
        AND (effective_to IS NULL OR effective_to > NOW())
      ORDER BY id
      `,
      [componentIds],
    );

    const scope = context.rows[0];

    return {
      customerId: scope.customer_id,
      customer: scope.customer,
      environmentId: scope.environment_id,
      environment: scope.environment,
      serviceId: scope.service_id,
      service: scope.service,
      scopeBasis: 'ACTIVE_BASELINE_COMPONENTS',
      nodes: components.rows.map((row) => ({
        id: row.id,
        name: row.name,
        componentType: row.component_type,
        pipelineStage: row.pipeline_stage,
      })),
      edges: dependencies.rows.map((row) => ({
        id: row.id,
        source: row.dependent_component_id,
        target: row.dependency_component_id,
        relationship: row.relationship_type,
      })),
    };
  }
}
