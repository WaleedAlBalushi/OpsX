import { SourceFreshnessEvaluator } from './source-freshness.evaluator';

export class AssuranceRunner {
  constructor(
    private readonly sourceFreshness =
      new SourceFreshnessEvaluator(),
  ) {}

  async run(): Promise<void> {
    await this.sourceFreshness.evaluate();
  }
}
