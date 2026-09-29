import { database } from '../persistence/database';

export class TroubleshootingService {
  async findByFindingKey(
    findingKey: string,
  ) {
    const guideResult =
      await database.query(
        `
        SELECT
          id,
          finding_key,
          version,
          title,
          description,
          external_reference
        FROM troubleshooting_guides
        WHERE finding_key = $1
          AND enabled = TRUE
        ORDER BY version DESC
        LIMIT 1
        `,
        [findingKey],
      );

    if (guideResult.rows.length === 0) {
      return null;
    }

    const guide = guideResult.rows[0];

    const stepsResult =
      await database.query(
        `
        SELECT
          step_order,
          instruction,
          reference
        FROM troubleshooting_steps
        WHERE guide_id = $1
        ORDER BY step_order
        `,
        [guide.id],
      );

    return {
      findingKey: guide.finding_key,
      version: guide.version,
      title: guide.title,
      description: guide.description,
      externalReference:
        guide.external_reference,
      steps: stepsResult.rows.map(
        (step) => ({
          order: step.step_order,
          instruction:
            step.instruction,
          reference:
            step.reference,
        }),
      ),
    };
  }
}
