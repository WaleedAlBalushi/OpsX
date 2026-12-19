import {
  Controller,
  Get,
  NotFoundException,
  Param,
  ParseUUIDPipe,
} from '@nestjs/common';

import { CustomersRepository } from './customers.repository';

@Controller('customers')
export class CustomersController {
  private readonly repository = new CustomersRepository();

  @Get()
  findAll() {
    return this.repository.findAll();
  }

  @Get(':id')
  async findById(@Param('id', ParseUUIDPipe) id: string) {
    const customer = await this.repository.findById(id);

    if (!customer) {
      throw new NotFoundException('Customer not found');
    }

    return customer;
  }
}
