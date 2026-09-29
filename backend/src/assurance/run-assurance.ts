import { database } from '../persistence/database';
import { AssuranceRunner } from './assurance.runner';

async function run() {
  const runner = new AssuranceRunner();

  await runner.run();

  await database.end();
}

run().catch(async (error) => {
  console.error(error);
  await database.end();
  process.exit(1);
});
