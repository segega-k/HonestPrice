import { Controller, Get } from '@nestjs/common';
import { CONTRACT_VERSION } from '../../../shared/contract';
import { MlClient } from '../estimate/ml.client';

@Controller('health')
export class HealthController {
  constructor(private readonly ml: MlClient) {}

  @Get()
  async get() {
    return { status: 'ok', contract_version: CONTRACT_VERSION, ml: await this.ml.health() };
  }
}
