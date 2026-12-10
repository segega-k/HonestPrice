import { Controller, Get, Header, Query, UnprocessableEntityException } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiOkResponse,
  ApiProperty,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Transform, Type } from 'class-transformer';
import { IsIn, IsInt, IsLatitude, IsLongitude, IsString, Length, Max, Min } from 'class-validator';
import {
  BUILDINGS_TILE_ZOOM,
  POI_KINDS,
  type BuildingsTileResponse,
  type DistrictsResponse,
  type GeoLookupResponse,
  type GeoSearchResponse,
  type LocationInfo,
  type MetroStationsResponse,
  type PoiKind,
  type PoisResponse,
} from '../../../shared/contract';
import { BUILDINGS_THROTTLE, STRICT_THROTTLE } from '../throttle';
import { BuildingAgeService } from './building-age.service';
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

class PoisQuery {
  @ApiProperty({ enum: POI_KINDS, example: 'school', description: 'Тип объектов: школы или торговые центры' })
  @IsIn(POI_KINDS, { message: `kind должен быть одним из: ${POI_KINDS.join(', ')}` })
  kind: PoiKind;
}

const MAX_TILE = 2 ** BUILDINGS_TILE_ZOOM - 1;

class TileQuery {
  @ApiProperty({ example: 90763, description: `Номер тайла по X (zoom ${BUILDINGS_TILE_ZOOM})` })
  @Type(() => Number)
  @IsInt({ message: 'x должен быть целым числом' })
  @Min(0)
  @Max(MAX_TILE)
  x: number;

  @ApiProperty({ example: 48969, description: `Номер тайла по Y (zoom ${BUILDINGS_TILE_ZOOM})` })
  @Type(() => Number)
  @IsInt({ message: 'y должен быть целым числом' })
  @Min(0)
  @Max(MAX_TILE)
  y: number;
}

@ApiTags('geo')
@Controller('geo')
export class GeoController {
  constructor(
    private readonly geo: GeoService,
    private readonly geocoder: GeocoderService,
    private readonly buildingAge: BuildingAgeService,
  ) {}

  /** Called by the frontend right after the user clicks on the map. */
  @Get('lookup')
  @ApiOkResponse({ description: 'LocationInfo: адрес, район, метро, данные о доме' })
  @ApiUnprocessableEntityResponse({ description: 'Точка за пределами Ташкента' })
  async lookup(@Query() q: LookupQuery): Promise<GeoLookupResponse> {
    return locationInfo(this.geo, this.geocoder, this.buildingAge, q.lat, q.lon);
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

  /** Year labels on the map: buildings with a known construction year in one slippy-map tile. */
  @Get('buildings')
  @Throttle(BUILDINGS_THROTTLE)
  @ApiOkResponse({
    description:
      `BuildingsTileResponse: здания с известным годом постройки в тайле (zoom ${BUILDINGS_TILE_ZOOM}), ` +
      'источник — карта Age Tashkent; пустой список, если источник недоступен',
  })
  @ApiBadRequestResponse({ description: 'Некорректный тайл или тайл за пределами Ташкента' })
  @ApiTooManyRequestsResponse({ description: 'Слишком много запросов' })
  buildings(@Query() q: TileQuery): Promise<BuildingsTileResponse> {
    return this.buildingAge.tile(q.x, q.y);
  }

  /** All metro stations, for the map layer. */
  @Get('metro')
  @ApiOkResponse({ description: 'Станции метро: { name, lat, lon }[]' })
  metro(): MetroStationsResponse {
    return this.geo.metroStations();
  }

  /** Schools, shopping malls or bazaars, for the optional map layers. */
  @Get('pois')
  @ApiOkResponse({ description: 'Объекты: { name, lat, lon }[]' })
  @ApiBadRequestResponse({ description: 'Неизвестный kind' })
  pois(@Query() q: PoisQuery): PoisResponse {
    return this.geo.poisOf(q.kind);
  }

  /** Major roads (OSM trunk/primary/secondary) for the «Дороги» map mode. Static data, cached by the client. */
  @Get('roads')
  @Header('Content-Type', 'application/json; charset=utf-8')
  @Header('Cache-Control', 'public, max-age=86400')
  @ApiOkResponse({ description: 'RoadsResponse: GeoJSON FeatureCollection из LineString, properties: { road_class, name }' })
  roads(): string {
    return this.geo.roadsGeoJsonString();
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
  buildingAge: BuildingAgeService,
  lat: number,
  lon: number,
): Promise<LocationInfo> {
  const district = geo.district(lat, lon);
  if (!district) throw new UnprocessableEntityException('Точка находится за пределами Ташкента');
  const [rev, age] = await Promise.all([geocoder.reverse(lat, lon), buildingAge.atPoint(lat, lon)]);
  // year: Age Tashkent (official) first, then OSM start_date; floors: Age Tashkent, then OSM building:levels
  const year_source = age.year != null ? 'age_tashkent' : rev.year_built != null ? 'osm' : null;
  return {
    lat,
    lon,
    address: rev.address,
    district,
    nearest_metro: geo.nearestMetro(lat, lon),
    nearest_school: geo.nearestSchool(lat, lon),
    nearest_mall: geo.nearestMall(lat, lon),
    nearest_market: geo.nearestMarket(lat, lon),
    nearest_hospital: geo.nearestHospital(lat, lon),
    nearest_major_road: geo.nearestMajorRoad(lat, lon),
    distance_to_center_km: geo.distanceToCenterKm(lat, lon),
    building: {
      year_built: age.year ?? rev.year_built,
      floors_total: age.floors ?? rev.floors_total,
      year_source,
    },
  };
}
