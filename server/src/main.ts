// The API process: registers the controllers, the global guard, the change recorder and the body limits.
import "reflect-metadata";
import { Module } from "@nestjs/common";
import { APP_GUARD, APP_INTERCEPTOR, NestFactory } from "@nestjs/core";
import { ChangeRecorder } from "./change-recorder";
import { ChangeHistoryController } from "./activity/change-history.controller";
import type { NextFunction, Request, Response } from "express";
import { json, raw, urlencoded } from "express";
import { AuditController, UsersController } from "./admin/users.controller";
import { AuthController } from "./auth/auth.controller";
import { AuthGuard } from "./auth/guard";
import { config } from "./config";
import { PlatformController } from "./platform.controller";
import { CustomersController } from "./setup/catalog.controller";
import { ConnectionsController } from "./setup/connections.controller";
import { seal } from "./security/secretbox";
import { AssuranceController } from "./assurance/assurance.controller";
import { ViewsController } from "./assurance/views.controller";
import { WorkController } from "./assurance/work.controller";
import { ChartsController } from "./assurance/charts.controller";
import { SituationsController } from "./assurance/situations.controller";
import { ServiceController } from "./assurance/service.controller";
import { ChangesController } from "./assurance/changes.controller";
import { ChangeEvidenceController } from "./assurance/change-evidence.controller";
import { ChangeChannelsController } from "./assurance/change-channels.controller";
import { MailAccountsController } from "./account/mail-accounts.controller";
import { ReportsController } from "./assurance/reports.controller";
import { ReportDocumentsController } from "./assurance/report-documents.controller";
import { SearchController } from "./assurance/search.controller";
import { LogsController } from "./assurance/logs.controller";
import { DeliveryController } from "./assurance/delivery.controller";
import { AwsController } from "./aws/aws.controller";
import { AwsBillingController } from "./aws/billing.controller";
import { AwsIntelController } from "./aws/intel.controller";
import { ActivityController } from "./activity/activity.controller";
import { OperationsController } from "./operations/operations.controller";
import { SplunkControlController } from "./operations/splunk-control.controller";
import { SearchStudioController } from "./search-studio/search-studio.controller";
import { SplunkConfigController } from "./splunk-config/config.controller";
import { SplunkConfigChangeController } from "./splunk-config/config-change.controller";
import { ServerFilesController } from "./server-files/server-files.controller";
import { EnvironmentRecoveryController } from "./recovery/recovery.controller";
import { RecoveryExportsController, RecoveryTransferController } from "./recovery/exports.controller";
import { BackupStorageController } from "./recovery/storage.controller";
import { RecoveryEnvironmentController } from "./recovery/environment.controller";
import { RecoveryWorkspaceController } from "./recovery/workspace.controller";
import { EnvironmentsController } from "./onboarding/environments.controller";
import { OnboardingController } from "./onboarding/onboarding.controller";
import { CloudController } from "./cloud/cloud.controller";
import { SiemController } from "./siem/siem.controller";
import { ConfigEvidenceController } from "./splunk-config/evidence.controller";
import { TemplatesController } from "./operations/cloud.controller";
import { AwsTagRulesController } from "./aws/tag-rules.controller";
import {
  ExecutionBindingsController,
  ServersController,
} from "./execution/servers.controller";
import { CommandRulesController } from "./execution/rules.controller";
import { IntegrationPackagesController } from "./execution/packages.controller";
import {
  WorkflowActivityController,
  WorkflowApprovalsController,
} from "./workflows/approvals.controller";
import {
  WorkflowRunsController,
  WorkflowsController,
} from "./workflows/workflows.controller";
import { KpisController } from "./assurance/kpis.controller";
import { ConsoleController } from "./assurance/console.controller";
import { TopologyController } from "./assurance/topology.controller";
import { WorkspacesController } from "./assurance/workspaces.controller";
import { CustomerIngestionController } from "./assurance/customer-ingestion.controller";

@Module({
  controllers: [
    AuthController,
    UsersController,
    AuditController,
    CustomersController,
    ConnectionsController,
    PlatformController,
    AssuranceController,
    ViewsController,
    WorkController,
    ChartsController,
    SituationsController,
    ServiceController,
    ChangesController,
    ChangeEvidenceController,
    ChangeChannelsController,
    MailAccountsController,
    DeliveryController,
    AwsController,
    AwsBillingController,
    AwsIntelController,
    ActivityController,
    ChangeHistoryController,
    OperationsController,
    SplunkControlController,
    SearchStudioController,
    SplunkConfigController,
    SplunkConfigChangeController,
    ServerFilesController,
    BackupStorageController,
    RecoveryEnvironmentController,
    RecoveryWorkspaceController,
    EnvironmentRecoveryController,
    RecoveryExportsController,
    RecoveryTransferController,
    OnboardingController,
    EnvironmentsController,
    CloudController,
    SiemController,
    ConfigEvidenceController,
    TemplatesController,
    AwsTagRulesController,
    ServersController,
    ExecutionBindingsController,
    CommandRulesController,
    IntegrationPackagesController,
    WorkflowApprovalsController,
    WorkflowActivityController,
    WorkflowsController,
    WorkflowRunsController,
    KpisController,
    ConsoleController,
    TopologyController,
    WorkspacesController,
    CustomerIngestionController,
    // Before ReportsController: both live under /api/reports.
    ReportDocumentsController,
    ReportsController,
    SearchController,
    LogsController,
  ],
  // Every change through the API is recorded centrally (change-recorder.ts), after the guard has checked who it is.
  providers: [
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_INTERCEPTOR, useClass: ChangeRecorder },
  ],
})
class AppModule {}

function securityHeaders(
  _req: Request,
  res: Response,
  next: NextFunction,
): void {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Cache-Control", "no-store");
  next();
}

async function bootstrap(): Promise<void> {
  seal("startup-check"); // fail fast if OPSX_MASTER_KEY is missing or malformed
  const app = await NestFactory.create(AppModule, {
    logger: ["error", "warn", "log"],
  });
  app.getHttpAdapter().getInstance().set("trust proxy", 1);
  app.getHttpAdapter().getInstance().disable("x-powered-by");
  app.use(securityHeaders);
  // Change attachments only: the raw file as the body, at most 10 MB. Every other route keeps
  // the default JSON body limit.
  app.use(
    /^\/api\/changes\/[0-9a-f-]{36}\/evidence\/file$/,
    raw({ type: "application/octet-stream", limit: "10mb" }),
  );
  // A generated report is a whole document (tables, chart data, a diagram): nginx allows 1 MB, the handler 900 kB.
  app.use(/^\/api\/reports\/documents(\/preview)?$/, json({ limit: "1mb" }));
  // Nest leaves out its own parsers as soon as it finds one here, so every other route gets them explicitly (100 kB).
  app.use(json());
  app.use(urlencoded({ extended: true }));
  app.setGlobalPrefix("api");
  app.enableShutdownHooks();
  await app.listen(config.port, "0.0.0.0");
  console.log(`OpsX API ${config.version} listening on ${config.port}`);
}

bootstrap().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
