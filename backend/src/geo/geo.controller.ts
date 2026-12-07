import { Controller, Get, Query, UnprocessableEntityException } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsLatitude, IsLongitude } from 'class-validator';
import type { GeoLookupResponse, LocationInfo } from '../../../shared/contract';
import { GeoService } from './geo.service';
import { GeocoderService } from './geocoder.service';

class LookupQuery {
  @Type(() => Number) @IsLatitude() lat: number;
  @Type(() => Number) @IsLongitude() lon: number;
}

@Controller('geo')
export class GeoController {
  constructor(
    private readonly geo: GeoService,
    private readonly geocoder: GeocoderService,
  ) {}

  /** Called by the frontend right after the user clicks on the map. */
  @Get('lookup')
  async lookup(@Query() q: LookupQuery): Promise<GeoLookupResponse> {
    return locationInfo(this.geo, this.geocoder, q.lat, q.lon);
  }
}

export async function locationInfo(
  geo: GeoService,
  geocoder: GeocoderService,
  lat: number,
  lon: number,
): Promise<LocationInfo> {
  const district = geo.district(lat, lon);
  if (!district) throw new UnprocessableEntityException('Точка находится за пределами Ташкента');
  const rev = await geocoder.reverse(lat, lon);
  return {
    lat,
    lon,
    address: rev.address,
    district,
    nearest_metro: geo.nearestMetro(lat, lon),
    distance_to_center_km: geo.distanceToCenterKm(lat, lon),
    building: { year_built: rev.year_built, floors_total: rev.floors_total },
  };
}
