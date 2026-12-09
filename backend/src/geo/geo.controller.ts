import { Controller, Get, Query, UnprocessableEntityException } from '@nestjs/common';
import { ApiOkResponse, ApiProperty, ApiTags, ApiTooManyRequestsResponse, ApiUnprocessableEntityResponse } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Transform, Type } from 'class-transformer';
import { IsLatitude, IsLongitude, IsString, Length } from 'class-validator';
import type {
  DistrictsResponse,
  GeoLookupResponse,
  GeoSearchResponse,
  LocationInfo,
  MetroStationsResponse,
} from '../../../shared/contract';
import { STRICT_THROTTLE } from '../throttle';
import { GeoService } from './geo.service';
import { GeocoderService } from './geocoder.service';

class LookupQuery {
  @ApiProperty({ example: 41.3668, description: 'Широта (WGS84)' })
  @Type(() => Number)
  @IsLatitude()
  lat: number;

  @ApiProperty({ example: 69.2923, description: 'Долгота (WGS84)' })
  @Type(() => Number)
  @IsLongitude()
  lon: number;
}

class SearchQuery {
  @ApiProperty({ example: 'Амира Темура 1', minLength: 3, maxLength: 200, description: 'Адрес или место' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: 'Укажите строку поиска' })
  @Length(3, 200, { message: 'Строка поиска должна быть от 3 до 200 символов' })
  q: string;
}

@ApiTags('geo')
@Controller('geo')
export class GeoController {
  constructor(
    private readonly geo: GeoService,
    private readonly geocoder: GeocoderService,
  ) {}

  /** Called by the frontend right after the user clicks on the map. */
  @Get('lookup')
  @ApiOkResponse({ description: 'LocationInfo: адрес, район, метро, данные о доме' })
  @ApiUnprocessableEntityResponse({ description: 'Точка за пределами Ташкента' })
  async lookup(@Query() q: LookupQuery): Promise<GeoLookupResponse> {
    return locationInfo(this.geo, this.geocoder, q.lat, q.lon);
  }

  /** Address search box on the map. Results outside the 13 Tashkent districts are dropped. */
  @Get('search')
  @Throttle(STRICT_THROTTLE)
  @ApiOkResponse({ description: 'До 5 адресов в Ташкенте: { label, lat, lon }[]; [] если ничего не найдено' })
  @ApiTooManyRequestsResponse({ description: 'Слишком много запросов' })
  async search(@Query() q: SearchQuery): Promise<GeoSearchResponse> {
    const results = await this.geocoder.search(q.q);
    return results.filter((r) => this.geo.district(r.lat, r.lon) != null);
  }

  /** All metro stations, for the map layer. */
  @Get('metro')
  @ApiOkResponse({ description: 'Станции метро: { name, lat, lon }[]' })
  metro(): MetroStationsResponse {
    return this.geo.metroStations();
  }

  /** District boundaries (GeoJSON FeatureCollection), for highlighting on the map. */
  @Get('districts')
  @ApiOkResponse({ description: 'GeoJSON FeatureCollection, properties: { code, name }' })
  districts(): DistrictsResponse {
    return this.geo.districtsGeoJson();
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
