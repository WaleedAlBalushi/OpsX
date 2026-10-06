import { SourceReportingRepository } from './source-reporting.repository';
import { Controller, Get } from '@nestjs/common';
import { HistoricalRepository } from './historical.repository';

@Controller('historical')
export class HistoricalController {

  @Get('sources')
  async getSourceReporting() {
    return new SourceReportingRepository().getSummary();
  }


  @Get('infrastructure')
  async getInfrastructureSummary() {
    return this.repository.getInfrastructureSummary();
  }

  private readonly repository = new HistoricalRepository();

  @Get('cpu')
  async getCpuSummary() {
    return this.repository.getCpuSummary();
  }
}
