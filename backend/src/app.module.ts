import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { CurrencyService } from './currency/currency.service';
import { EstimateController } from './estimate/estimate.controller';
import { EstimateService } from './estimate/estimate.service';
import { MlClient } from './estimate/ml.client';
import { GeoController } from './geo/geo.controller';
import { GeoService } from './geo/geo.service';
import { GeocoderService } from './geo/geocoder.service';
import { HealthController } from './health/health.controller';
import { OptionsController } from './options/options.controller';

@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true, envFilePath: ['.env', '.env.example'] })],
  controllers: [HealthController, OptionsController, GeoController, EstimateController],
  providers: [GeoService, GeocoderService, CurrencyService, MlClient, EstimateService],
})
export class AppModule {}
