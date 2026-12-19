import "reflect-metadata";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { Module, type INestApplication } from "@nestjs/common";
import { APP_FILTER, APP_GUARD, NestFactory } from "@nestjs/core";
import express, { type NextFunction, type Request, type Response } from "express";
import { ActivityController, VerificationsController } from "./activity.controller";
import { AuthController } from "./auth/auth.controller";
import { AwsController } from "./aws.controller";
import { AuthGuard } from "./auth/guard";
import { config } from "./config";
import { ProblemFilter } from "./http";
import { PlatformController } from "./platform.controller";
import { ResourcesController } from "./resources.controller";
import { CostController } from "./cost.controller";
import { OperationsController } from "./operations.controller";
import { SecurityController } from "./security.controller";
import { BackupController } from "./backup.controller";
import { EnvironmentsController, TenantsController } from "./tenants.controller";
import { BindingsController, UsersController } from "./users.controller";

@Module({
  controllers: [
    AuthController,
    TenantsController,
    EnvironmentsController,
    UsersController,
    BindingsController,
    ActivityController,
    VerificationsController,
    PlatformController,
    AwsController,
    ResourcesController,
    CostController,
    OperationsController,
    SecurityController,
    BackupController,
  ],
  providers: [
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_FILTER, useClass: ProblemFilter },
  ],
})
class AppModule {}

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "object-src 'none'",
].join("; ");

function securityHeaders(req: Request, res: Response, next: NextFunction): void {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Content-Security-Policy", CSP);
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  if (req.path.startsWith("/api/")) res.setHeader("Cache-Control", "no-store");
  next();
}

export async function createApp(opts: { logger?: boolean } = {}): Promise<INestApplication> {
  config.keyring(); // fail fast on a missing or malformed OPSX_MASTER_KEYS
  const app = await NestFactory.create(AppModule, { logger: opts.logger === false ? false : ["error", "warn", "log"] });
  const http = app.getHttpAdapter().getInstance() as express.Express;
  http.disable("x-powered-by");
  http.set("trust proxy", "loopback");
  app.use(securityHeaders);
  app.use(express.json({ limit: "100kb" }));
  app.setGlobalPrefix("api/v1");

  // The web app is served from the same origin (no CORS, SameSite=Strict cookies). SPA routes fall back to index.
  const dist = config.webDist;
  if (dist && existsSync(join(dist, "index.html"))) {
    app.use(express.static(dist, { index: false, maxAge: "1h" }));
    app.use((req: Request, res: Response, next: NextFunction) => {
      if (req.method !== "GET" || req.path.startsWith("/api/")) return next();
      res.setHeader("Cache-Control", "no-cache");
      res.sendFile(join(dist, "index.html"));
    });
  }
  app.enableShutdownHooks();
  return app;
}
