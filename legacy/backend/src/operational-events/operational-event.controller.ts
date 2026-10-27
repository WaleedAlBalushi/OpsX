import { Controller, Get } from '@nestjs/common';
import { OperationalEventRepository } from './operational-event.repository';

@Controller('operational-events')
export class OperationalEventController {
  private readonly repository =
    new OperationalEventRepository();

  @Get()
  async findRecent() {
    return this.repository.findRecent();
  }
}
