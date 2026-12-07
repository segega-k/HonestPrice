import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import type { EstimateResponse } from '../../../shared/contract';
import { EstimateRequestDto } from './estimate.dto';
import { EstimateService } from './estimate.service';

@Controller('estimate')
export class EstimateController {
  constructor(private readonly service: EstimateService) {}

  @Post()
  @HttpCode(200)
  estimate(@Body() body: EstimateRequestDto): Promise<EstimateResponse> {
    return this.service.estimate(body);
  }
}
