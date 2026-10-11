import { InternalIssueNotesController } from './internal-infrastructure/internal-issue-notes.controller';
import { InternalIssueActionsController } from './internal-infrastructure/internal-issue-actions.controller';
import { InternalIssueController } from './internal-infrastructure/internal-issue.controller';
import { InternalAssuranceController } from './internal-infrastructure/internal-assurance.controller';
import { InternalInfrastructureController } from './internal-infrastructure/internal-infrastructure.controller';
import { InfrastructureController } from './infrastructure/infrastructure.controller';
import { Module } from '@nestjs/common';
import { InventoryController } from './inventory/inventory.controller';
import { CustomersController } from './customers/customers.controller';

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
    InternalIssueNotesController,
    InternalIssueActionsController,
    InternalIssueController,
    InternalAssuranceController,
    InternalInfrastructureController,
    InfrastructureController,
    InventoryController,
    CustomersController,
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
