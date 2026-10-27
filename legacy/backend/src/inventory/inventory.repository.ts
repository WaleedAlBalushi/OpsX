import { database } from '../persistence/database';

export class InventoryRepository {
  async findAll() {
    const result = await database.query(`
      SELECT
        d.id,
        d.display_name AS "name",
        d.external_resource_type AS "externalType",
        d.external_resource_id AS "externalId",
        d.resource_kind AS "resourceKind",
        d.active,
        d.first_seen_at AS "firstSeenAt",
        d.last_seen_at AS "lastSeenAt",
        d.last_discovered_at AS "lastDiscoveredAt",
        i.name AS "integration",
        m.managed_component_id AS "componentId",
        mc.name AS "componentName",
        mc.component_type AS "componentType",
        mc.pipeline_stage AS "pipelineStage",

        (
          SELECT MAX(o.value_timestamp)
          FROM observations o
          WHERE o.managed_component_id = mc.id
            AND o.metric_key = 'last_event_at'
        ) AS "lastEventAt",

        COALESCE((
          SELECT jsonb_agg(DISTINCT jsonb_build_object(
            'customerId', c.id,
            'customer', c.name,
            'environmentId', e.id,
            'environment', e.name,
            'serviceId', s.id,
            'service', s.name
          ))
          FROM baseline_items bi
          JOIN service_baselines b ON b.id = bi.baseline_id
          JOIN environments e ON e.id = b.environment_id
          JOIN customers c ON c.id = e.customer_id
          JOIN managed_services s ON s.id = b.service_id
          WHERE bi.component_id = mc.id
            AND b.status = 'ACTIVE'
            AND (b.effective_from IS NULL OR b.effective_from <= NOW())
            AND (b.effective_to IS NULL OR b.effective_to > NOW())
        ), '[]'::jsonb) AS scopes

      FROM discovered_resources d
      JOIN integrations i
        ON i.id = d.integration_id
      LEFT JOIN external_resource_mappings m
        ON m.integration_id = d.integration_id
        AND m.external_resource_type = d.external_resource_type
        AND m.external_resource_id = d.external_resource_id
      LEFT JOIN managed_components mc
        ON mc.id = m.managed_component_id
      WHERE i.enabled = TRUE
      ORDER BY i.name, d.display_name
    `);

    const resources = result.rows.map(row => ({
      ...row,
      mappingStatus: !row.componentId
        ? 'UNMAPPED'
        : row.scopes.length === 0
          ? 'UNSCOPED'
          : 'MAPPED',
    }));

    const active = resources.filter(r => r.active);

    return {
      summary: {
        discovered: active.length,
        mapped: active.filter(r => r.mappingStatus === 'MAPPED').length,
        unmapped: active.filter(r => r.mappingStatus === 'UNMAPPED').length,
        unscoped: active.filter(r => r.mappingStatus === 'UNSCOPED').length,
      },
      resources,
    };
  }
}
