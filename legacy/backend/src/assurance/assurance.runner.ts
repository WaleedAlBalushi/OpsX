import { SplunkIndexIngestionEvaluator } from './splunk-index-ingestion.evaluator';
import { CustomerIngestionEstimateEvaluator } from './customer-ingestion-estimate.evaluator';
import { SourceFreshnessEvaluator } from './source-freshness.evaluator';
import { IngestionUsageEvaluator } from './ingestion-usage.evaluator';
import { ComponentHealthEvaluator } from './component-health.evaluator';

export class AssuranceRunner {
  constructor(
    private readonly sourceFreshness =
      new SourceFreshnessEvaluator(),

    private readonly ingestionUsage =
      new IngestionUsageEvaluator(),

    private readonly componentHealth =
      new ComponentHealthEvaluator(),
  ) {}

  async run(): Promise<void> {
    await this.sourceFreshness.evaluate();
    await new SplunkIndexIngestionEvaluator().evaluate();
    await this.ingestionUsage.evaluate();
    await this.componentHealth.evaluate();
    await new CustomerIngestionEstimateEvaluator().evaluate();
  }
}
