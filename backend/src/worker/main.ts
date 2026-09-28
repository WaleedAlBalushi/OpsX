import 'dotenv/config';

import { database } from '../persistence/database';

import { ObservationRepository } from '../observations/observation.repository';

import { ConnectorRegistry } from '../integrations/runtime/connector.registry';
import { ConnectorRunner } from '../integrations/runtime/connector.runner';
import { IntegrationRepository } from '../integrations/runtime/integration.repository';

import { AssuranceRunner } from '../assurance/assurance.runner';

const intervalMs = Number(
  process.env.WORKER_INTERVAL_MS ?? 60000,
);

const connectorRunner = new ConnectorRunner(
  new IntegrationRepository(),
  new ConnectorRegistry(),
  new ObservationRepository(),
);

const assuranceRunner = new AssuranceRunner();

let running = false;

async function runCycle(): Promise<void> {
  if (running) {
    console.log(
      'Previous worker cycle still running, skipping.',
    );
    return;
  }

  running = true;

  try {
    console.log(
      `[${new Date().toISOString()}] Starting OpsX cycle`,
    );

    await connectorRunner.run();

    await assuranceRunner.run();

    console.log(
      `[${new Date().toISOString()}] OpsX cycle complete`,
    );
  } catch (error) {
    console.error('Worker cycle failed');
    console.error(error);
  } finally {
    running = false;
  }
}

async function shutdown(): Promise<void> {
  console.log('Stopping OpsX worker...');
  await database.end();
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

console.log(
  `OpsX worker started. Interval: ${intervalMs}ms`,
);

void runCycle();

setInterval(() => {
  void runCycle();
}, intervalMs);
