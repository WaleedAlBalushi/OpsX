import { database } from '../persistence/database';
import {
  findAffectedComponents,
} from '../assurance/dependency-impact.logic';

export class ImpactService {
  async findImpact(componentId: string) {
    const sourceResult = await database.query(
      `
      SELECT
        id,
        name,
        component_type,
        pipeline_stage
      FROM managed_components
      WHERE id = $1
      LIMIT 1
      `,
      [componentId],
    );

    if (sourceResult.rows.length === 0) {
      return null;
    }

    const dependenciesResult =
      await database.query(`
        SELECT
          dependent_component_id,
          dependency_component_id
        FROM component_dependencies
        WHERE effective_to IS NULL
      `);

    const dependencies =
      dependenciesResult.rows.map((row) => ({
        dependentId:
          row.dependent_component_id,
        dependencyId:
          row.dependency_component_id,
      }));

    const affectedIds =
      findAffectedComponents(
        componentId,
        dependencies,
      );

    let affected: any[] = [];

    if (affectedIds.length > 0) {
      const affectedResult =
        await database.query(
          `
          SELECT
            id,
            name,
            component_type,
            pipeline_stage
          FROM managed_components
          WHERE id = ANY($1::uuid[])
          ORDER BY name
          `,
          [affectedIds],
        );

      affected = affectedResult.rows.map((row) => ({
        id: row.id,
        name: row.name,
        componentType: row.component_type,
        pipelineStage: row.pipeline_stage,
      }));
    }

    const source = sourceResult.rows[0];

    return {
      source: {
        id: source.id,
        name: source.name,
        componentType: source.component_type,
        pipelineStage: source.pipeline_stage,
      },
      affected,
    };
  }
}
