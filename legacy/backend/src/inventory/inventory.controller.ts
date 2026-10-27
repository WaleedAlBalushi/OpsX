import { Controller, Get } from '@nestjs/common';
import { InventoryRepository } from './inventory.repository';

@Controller('inventory')
export class InventoryController {
  private readonly repository = new InventoryRepository();

  @Get()
  findAll() {
    return this.repository.findAll();
  }
}
