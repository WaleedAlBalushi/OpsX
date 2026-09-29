import { SourceFreshnessEvaluator } from './source-freshness.evaluator';
import { IngestionUsageEvaluator } from './ingestion-usage.evaluator';

export class AssuranceRunner {
  constructor(
    private readonly sourceFreshness =
      new SourceFreshnessEvaluator(),

    private readonly ingestionUsage =
      new IngestionUsageEvaluator(),
  ) {}

  async run(): Promise<void> {
    await this.sourceFreshness.evaluate();
    await this.ingestionUsage.evaluate();
  }
}
