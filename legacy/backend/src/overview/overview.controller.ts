import { Controller, Get } from '@nestjs/common';
import { OverviewRepository } from './overview.repository';

@Controller('overview')
export class OverviewController {
  private readonly repository = new OverviewRepository();

  @Get()
  async getOverview() {
    return this.repository.getOverview();
  }
}
