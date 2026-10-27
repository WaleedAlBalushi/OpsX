import { generateDailyReportIfDue } from '../assurance/daily-report-scheduler';
import { runCustomerLicenseAssurance } from '../customer-ingestion/license-assurance.evaluator';
import { evaluateProcessingDiagnostics } from '../service-delivery/processing-diagnostics.evaluator';
import { runPipelineProbes } from '../pipeline-monitoring/pipeline-probe.runner';
import { evaluateLabResources } from '../infrastructure/resource-assurance';
import { replayInfrastructureMetrics } from '../infrastructure/resource-replay';
import { syncCustomerIssues } from '../customer-issues/customer-issue.service';
import { syncInternalIssues } from '../internal-infrastructure/internal-issue.service';
import { runInternalAssurance } from '../internal-infrastructure/internal-assurance';
import 'dotenv/config';

import { database } from '../persistence/database';
import { ObservationRepository } from '../observations/observation.repository';
import { IntegrationHealthRepository } from '../integration-health/integration-health.repository';
import { OperationalEventService } from '../operational-events/operational-event.service';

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
  new IntegrationHealthRepository(),
  new OperationalEventService(),
);

const assuranceRunner = new AssuranceRunner();

let running = false;

async function runCycle(): Promise<void> {
  if (running) return;

  running = true;

  try {
    console.log('Starting OpsX cycle');

    await connectorRunner.run();
    await replayInfrastructureMetrics();
    await assuranceRunner.run();
    await runCustomerLicenseAssurance();
    await evaluateLabResources();
    await runInternalAssurance();
    await syncInternalIssues();
    await runPipelineProbes();
    await evaluateProcessingDiagnostics();
    await syncCustomerIssues();
    // Scheduled, idempotent daily host-report snapshot.
    try {
      await generateDailyReportIfDue();
    } catch (error) {
      console.error('Daily report generation failed:', error);
    }


    console.log('OpsX cycle complete');
  } catch (error) {
    console.error(error);
  } finally {
    running = false;
  }
}

async function shutdown() {
  console.log('Stopping OpsX worker...');
  await database.end();
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

console.log(`OpsX worker started. Interval: ${intervalMs}ms`);

void runCycle();

setInterval(() => {
  void runCycle();
}, intervalMs);
