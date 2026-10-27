import {
  Controller,
  Get,
  NotFoundException,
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
    const guide =
      await this.service.findByFindingKey(
        findingKey,
      );

    if (!guide) {
      throw new NotFoundException(
        'Troubleshooting guide not found.',
      );
    }

    return guide;
  }
}
