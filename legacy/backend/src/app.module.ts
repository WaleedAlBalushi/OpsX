import { RealServersController } from './infrastructure/real-servers.controller';
import { SiemFailuresController } from './siem-operations/siem-failures.controller';
import { SiemIndexIngestionController } from './siem-operations/siem-index-ingestion.controller';
import { DailyHostSnapshotController } from './assurance/daily-host-snapshot.controller';
import { DailyHostReportController } from './assurance/daily-host-report.controller';
import { LicenseAttributionController } from './customer-ingestion/license-attribution.controller';
import { SimulationLabController } from './simulation-lab/simulation-lab.controller';
import { SiemHistoryController } from './siem-operations/siem-history.controller';
import { OperationsVisualsController } from './operations-visuals/operations-visuals.controller';
import { DeviceInvestigationController } from './devices/device-investigation.controller';
import { ServiceIncidentController } from './service-delivery/service-incident.controller';
import { CustomerIssueNotesController } from './customer-issues/customer-issue-notes.controller';
import { CustomerIssueActionsController } from './customer-issues/customer-issue-actions.controller';
import { PipelineProbesController } from './pipeline-monitoring/pipeline-probes.controller';
import { DeliveryEvidenceController } from './service-delivery/delivery-evidence.controller';
import { ServiceDeliveryController } from './service-delivery/service-delivery.controller';
import { ResourceMetricsController } from './infrastructure/resource-metrics.controller';
import { CustomerIssueController } from './customer-issues/customer-issue.controller';
import { SiemDiagnosticsController } from './siem-operations/siem-diagnostics.controller';
import { SiemOperationsController } from './siem-operations/siem-operations.controller';
import { CustomerIngestionController } from './customer-ingestion/customer-ingestion.controller';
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
    RealServersController,
    SiemFailuresController,
    SiemIndexIngestionController,
    DailyHostSnapshotController,
    DailyHostReportController,
    LicenseAttributionController,
    SimulationLabController,
    SiemHistoryController,
    OperationsVisualsController,
    DeviceInvestigationController,
    ServiceIncidentController,
    CustomerIssueNotesController,
    CustomerIssueActionsController,
    PipelineProbesController,
    DeliveryEvidenceController,
    ServiceDeliveryController,
    ResourceMetricsController,
    CustomerIssueController,
    SiemDiagnosticsController,
    SiemOperationsController,
    CustomerIngestionController,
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
