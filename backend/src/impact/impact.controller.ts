import {
  Controller,
  Get,
  NotFoundException,
  Param,
  ParseUUIDPipe,
} from '@nestjs/common';

import { ImpactService } from './impact.service';

@Controller('impact')
export class ImpactController {
  private readonly service =
    new ImpactService();

  @Get(':componentId')
  async findImpact(
    @Param(
      'componentId',
      new ParseUUIDPipe({ version: '4' }),
    )
    componentId: string,
  ) {
    const result =
      await this.service.findImpact(componentId);

    if (!result) {
      throw new NotFoundException(
        'Managed component not found.',
      );
    }

    return result;
  }
}
