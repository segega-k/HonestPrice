import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { CurrencyService } from './currency/currency.service';
import { EstimateController } from './estimate/estimate.controller';
import { EstimateService } from './estimate/estimate.service';
import { MlClient } from './estimate/ml.client';
import { BuildingAgeService } from './geo/building-age.service';
import { GeoController } from './geo/geo.controller';
import { GeoService } from './geo/geo.service';
import { GeocoderService } from './geo/geocoder.service';
import { HealthController } from './health/health.controller';
import { OptionsController } from './options/options.controller';
import { DEFAULT_THROTTLE } from './throttle';

@Module({
  imports: [
    // defaults live in code; .env overrides them. .env.example is documentation only.
    ConfigModule.forRoot({ isGlobal: true, envFilePath: '.env' }),
    ThrottlerModule.forRoot({
      throttlers: [{ name: 'default', ...DEFAULT_THROTTLE }],
      errorMessage: 'Слишком много запросов, попробуйте через минуту',
    }),
  ],
  controllers: [HealthController, OptionsController, GeoController, EstimateController],
  providers: [
    GeoService,
    GeocoderService,
    BuildingAgeService,
    CurrencyService,
    MlClient,
    EstimateService,
    { provide: APP_GUARD, useClass: ThrottlerGuard },
  ],
})
export class AppModule {}
