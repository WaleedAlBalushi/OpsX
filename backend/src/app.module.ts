import { Module } from '@nestjs/common';
import { AppController } from './app.controller';
import { AssuranceController } from './assurance/assurance.controller';
import { OverviewController } from './overview/overview.controller';

@Module({
  controllers: [
    AppController,
    AssuranceController,
    OverviewController,
  ],
})
export class AppModule {}
