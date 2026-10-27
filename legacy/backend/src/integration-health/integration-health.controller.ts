import { Controller, Get } from '@nestjs/common';
import { IntegrationHealthApiRepository } from './integration-health.api.repository';

@Controller('integration-health')
export class IntegrationHealthController {
  private readonly repository =
    new IntegrationHealthApiRepository();

  @Get()
  async findLatest() {
    return this.repository.findLatest();
  }
}
