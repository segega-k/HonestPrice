import { Controller, Get } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { CONTRACT_VERSION } from '../../../shared/contract';
import { MlClient } from '../estimate/ml.client';

@ApiTags('health')
@SkipThrottle()
@Controller('health')
export class HealthController {
  constructor(private readonly ml: MlClient) {}

  @Get()
  async get() {
    return { status: 'ok', contract_version: CONTRACT_VERSION, ml: await this.ml.health() };
  }
}
