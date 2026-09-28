import { Controller, Get } from '@nestjs/common';
import { AssuranceRepository } from './assurance.repository';

@Controller('assurance')
export class AssuranceController {
  private readonly repository =
    new AssuranceRepository();

  @Get()
  async findLatest() {
    return this.repository.findLatest();
  }
}
