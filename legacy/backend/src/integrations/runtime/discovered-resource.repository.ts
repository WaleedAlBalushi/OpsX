import { database } from '../../persistence/database';

import type {
  NormalizedDiscoveredResource,
} from '../core/connector';


export class DiscoveredResourceRepository {
  async upsert(
    integrationId: string,
    resource: NormalizedDiscoveredResource,
  ): Promise<string> {
    const result = await database.query(
      `
      INSERT INTO discovered_resources (
        integration_id,
        external_resource_type,
        external_resource_id,
        display_name,
        resource_kind,
        attributes,
        first_seen_at,
        last_seen_at,
        last_discovered_at,
        active
      )

      VALUES (
        $1,
        $2,
        $3,
        $4,
        $5,
        $6,
        $7,
        $7,
        NOW(),
        TRUE
      )

      ON CONFLICT (
        integration_id,
        external_resource_type,
        external_resource_id
      )

      DO UPDATE SET
        display_name =
          COALESCE(
            EXCLUDED.display_name,
            discovered_resources.display_name
          ),

        resource_kind =
          COALESCE(
            EXCLUDED.resource_kind,
            discovered_resources.resource_kind
          ),

        attributes =
          discovered_resources.attributes
          || EXCLUDED.attributes,

        first_seen_at =
          LEAST(
            discovered_resources.first_seen_at,
            EXCLUDED.first_seen_at
          ),

        last_seen_at =
          GREATEST(
            discovered_resources.last_seen_at,
            EXCLUDED.last_seen_at
          ),

        last_discovered_at = NOW(),

        active = TRUE,

        updated_at = NOW()

      RETURNING id
      `,
      [
        integrationId,
        resource.externalResourceType,
        resource.externalResourceId,
        resource.displayName ?? null,
        resource.resourceKind ?? null,
        JSON.stringify(
          resource.attributes ?? {},
        ),
        resource.observedAt,
      ],
    );

    return result.rows[0].id;
  }


  async upsertMany(
    integrationId: string,
    resources: NormalizedDiscoveredResource[],
  ): Promise<number> {
    for (const resource of resources) {
      await this.upsert(
        integrationId,
        resource,
      );
    }

    return resources.length;
  }


  /**
   * Marks resources as inactive only when they were not seen
   * during a known-complete discovery cycle.
   *
   * Never call this after a partial or failed discovery.
   */
  async markMissingInactive(
    integrationId: string,
    discoveryStartedAt: Date,
  ): Promise<number> {
    const result = await database.query(
      `
      UPDATE discovered_resources

      SET
        active = FALSE,
        updated_at = NOW()

      WHERE integration_id = $1

        AND active = TRUE

        AND last_discovered_at < $2
      `,
      [
        integrationId,
        discoveryStartedAt,
      ],
    );

    return result.rowCount ?? 0;
  }
}
