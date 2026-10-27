import {
  Controller,
  Get,
  NotFoundException,
  Param,
  ParseUUIDPipe,
} from '@nestjs/common';

import { TopologyRepository } from './topology.repository';

@Controller('topology')
export class TopologyController {
  private readonly repository = new TopologyRepository();

  @Get(':environmentId/:serviceId')
  async findForService(
    @Param('environmentId', new ParseUUIDPipe())
    environmentId: string,
    @Param('serviceId', new ParseUUIDPipe())
    serviceId: string,
  ) {
    const topology = await this.repository.findForService(
      environmentId,
      serviceId,
    );

    if (!topology) {
      throw new NotFoundException(
        'Service is not linked to this environment.',
      );
    }

    return topology;
  }
}
