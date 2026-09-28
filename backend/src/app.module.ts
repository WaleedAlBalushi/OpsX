import { Module } from '@nestjs/common';

import { AppController } from './app.controller';
import { AssuranceController } from './assurance/assurance.controller';
import { OverviewController } from './overview/overview.controller';
import { OperationalEventController } from './operational-events/operational-event.controller';
import { IntegrationHealthController } from './integration-health/integration-health.controller';

@Module({
  controllers: [
    AppController,
    AssuranceController,
    OverviewController,
    OperationalEventController,
    IntegrationHealthController,
  ],
})
export class AppModule {}
