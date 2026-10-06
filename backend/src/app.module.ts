import { HistoricalController } from './historical/historical.controller';
import { Module } from '@nestjs/common';

import { AppController } from './app.controller';
import { AssuranceController } from './assurance/assurance.controller';
import { OverviewController } from './overview/overview.controller';
import { OperationalEventController } from './operational-events/operational-event.controller';
import { IntegrationHealthController } from './integration-health/integration-health.controller';
import { ImpactController } from './impact/impact.controller';
import { TroubleshootingController } from './troubleshooting/troubleshooting.controller';
import { TopologyController } from './topology/topology.controller';

@Module({
  controllers: [
    HistoricalController,
    AppController,
    AssuranceController,
    OverviewController,
    OperationalEventController,
    IntegrationHealthController,
    ImpactController,
    TroubleshootingController,
    TopologyController,
  ],
})
export class AppModule {}
