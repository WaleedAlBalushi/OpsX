import {
  Controller,
  Get,
  Param,
} from '@nestjs/common';

import { TroubleshootingService } from './troubleshooting.service';

@Controller('troubleshooting')
export class TroubleshootingController {
  private readonly service =
    new TroubleshootingService();

  @Get(':findingKey')
  async findGuide(
    @Param('findingKey')
    findingKey: string,
  ) {
    return this.service.findByFindingKey(
      findingKey,
    );
  }
}
