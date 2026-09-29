import {
  Controller,
  Get,
  Param,
} from '@nestjs/common';

import { ImpactService } from './impact.service';

@Controller('impact')
export class ImpactController {
  private readonly service =
    new ImpactService();

  @Get(':componentId')
  async findImpact(
    @Param('componentId') componentId: string,
  ) {
    return this.service.findImpact(componentId);
  }
}
