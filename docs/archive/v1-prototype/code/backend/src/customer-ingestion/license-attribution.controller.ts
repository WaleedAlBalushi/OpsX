import { getCustomerLicenseHistory } from './license-history.service';
import { Controller, Get } from '@nestjs/common';
import { getCustomerLicenseAttribution } from './license-attribution.service';

@Controller('license-attribution')
export class LicenseAttributionController {
  @Get('history')
  async history() {
    return getCustomerLicenseHistory();
  }

  @Get()
  async findAll() {
    return getCustomerLicenseAttribution();
  }
}
