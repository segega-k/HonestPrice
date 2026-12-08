import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiOkResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { EstimateResponse } from '../../../shared/contract';
import { STRICT_THROTTLE } from '../throttle';
import { EstimateRequestDto } from './estimate.dto';
import { EstimateService } from './estimate.service';

@ApiTags('estimate')
@Controller('estimate')
export class EstimateController {
  constructor(private readonly service: EstimateService) {}

  @Post()
  @HttpCode(200)
  @Throttle(STRICT_THROTTLE)
  @ApiOkResponse({ description: 'EstimateResponse: оценка, диапазон, проверка цены, объяснение' })
  @ApiBadRequestResponse({ description: 'Некорректные или противоречивые данные' })
  @ApiUnprocessableEntityResponse({ description: 'Точка за пределами Ташкента' })
  @ApiTooManyRequestsResponse({ description: 'Слишком много запросов' })
  @ApiServiceUnavailableResponse({ description: 'Сервис модели недоступен' })
  estimate(@Body() body: EstimateRequestDto): Promise<EstimateResponse> {
    return this.service.estimate(body);
  }
}
