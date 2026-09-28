import { database } from '../persistence/database';
import { SourceFreshnessEvaluator } from './source-freshness.evaluator';

async function run() {
  const evaluator = new SourceFreshnessEvaluator();

  await evaluator.evaluate();

  await database.end();
}

run().catch(async (error) => {
  console.error(error);
  await database.end();
  process.exit(1);
});
