import { BadRequestException, Injectable } from '@nestjs/common';
import {
  CONTRACT_VERSION,
  LAYOUT_ROOMS,
  type EstimateResponse,
  type Factor,
  type Verdict,
} from '../../../shared/contract';
import { CurrencyService } from '../currency/currency.service';
import { BuildingAgeService } from '../geo/building-age.service';
import { locationInfo } from '../geo/geo.controller';
import { GeoService } from '../geo/geo.service';
import { GeocoderService } from '../geo/geocoder.service';
import { FEATURE_LABELS, LABELS } from '../options/labels';
import type { EstimateRequestDto } from './estimate.dto';
import { MlClient, type ModelFeatures } from './ml.client';

const NEW_BUILDING_MAX_AGE = 5;
const round = (x: number) => Math.round(x);

@Injectable()
export class EstimateService {
  constructor(
    private readonly geo: GeoService,
    private readonly geocoder: GeocoderService,
    private readonly buildingAge: BuildingAgeService,
    private readonly currency: CurrencyService,
    private readonly ml: MlClient,
  ) {}

  async estimate(req: EstimateRequestDto): Promise<EstimateResponse> {
    this.checkConsistency(req);

    const [location, rate] = await Promise.all([
      locationInfo(this.geo, this.geocoder, this.buildingAge, req.location.lat, req.location.lon),
      this.currency.usdRate(),
    ]);

    // ── enrichment: fill gaps from what the backend knows ──
    const derived: EstimateResponse['derived_fields'] = [];
    let yearBuilt = req.year_built ?? null;
    if (yearBuilt == null && location.building.year_built != null) {
      yearBuilt = location.building.year_built;
      derived.push('year_built');
    }
    const isHouse = req.property_type === 'house';
    // is_new_building applies to apartments only; houses always send null to the model
    let isNew = isHouse ? null : (req.is_new_building ?? null);
    if (!isHouse && isNew == null && yearBuilt != null) {
      isNew = new Date().getFullYear() - yearBuilt <= NEW_BUILDING_MAX_AGE;
      derived.push('is_new_building');
    }

    const features: ModelFeatures = {
      lat: location.lat,
      lon: location.lon,
      district: location.district!.code,
      dist_metro_m: location.nearest_metro?.distance_m ?? 0,
      dist_center_km: location.distance_to_center_km,
      property_type: req.property_type,
      layout: isHouse ? null : (req.layout ?? null),
      land_area: isHouse ? (req.land_area ?? null) : null,
      rooms: req.rooms,
      total_area: req.total_area,
      living_area: req.living_area ?? null,
      kitchen_area: req.kitchen_area ?? null,
      floor: isHouse ? null : req.floor!,
      floors_total: req.floors_total,
      building_type: req.building_type ?? null,
      year_built: yearBuilt,
      is_new_building: isNew,
      renovation: req.renovation ?? null,
      furnishing: req.furnishing ?? null,
      bathroom_type: req.bathroom_type ?? null,
      bathrooms_count: req.bathrooms_count ?? null,
      balcony: isHouse ? null : (req.balcony ?? null),
      has_parking: req.has_parking ?? null,
      has_elevator: isHouse ? null : (req.has_elevator ?? null),
    };

    const p = await this.ml.predict(features);

    // ── offered price check ──
    let offer_check: EstimateResponse['offer_check'] = null;
    if (req.offered_price) {
      const offered =
        req.offered_price.currency === 'USD'
          ? req.offered_price.amount
          : req.offered_price.amount / rate.usd_uzs;
      const verdict: Verdict =
        offered < p.low_usd ? 'below_market' : offered > p.high_usd ? 'above_market' : 'fair';
      offer_check = {
        offered_usd: round(offered),
        diff_usd: round(offered - p.price_usd),
        diff_percent: Math.round(((offered - p.price_usd) / p.price_usd) * 1000) / 10,
        verdict,
      };
    }

    const factors: Factor[] = p.contributions
      .map((c) => ({
        feature: c.feature,
        label: FEATURE_LABELS[c.feature] ?? c.feature,
        value: formatValue(c.feature, features),
        impact_usd: Math.round(c.impact_usd * 10) / 10,
      }))
      .sort((a, b) => Math.abs(b.impact_usd) - Math.abs(a.impact_usd));

    return {
      contract_version: CONTRACT_VERSION,
      model_version: p.model_version,
      currency_rate: rate,
      estimate: {
        price_usd: round(p.price_usd),
        price_uzs: Math.round((p.price_usd * rate.usd_uzs) / 1_000_000) * 1_000_000,
        price_per_m2_usd: round(p.price_usd / req.total_area),
        low_usd: round(p.low_usd),
        high_usd: round(p.high_usd),
      },
      offer_check,
      explanation: { base_usd: round(p.base_usd), factors },
      location: {
        ...location,
        building: {
          ...location.building,
          year_built: yearBuilt,
          // a year typed by the user did not come from any data source
          year_source: yearBuilt === location.building.year_built ? location.building.year_source : null,
        },
      },
      derived_fields: derived,
    };
  }

  private checkConsistency(r: EstimateRequestDto) {
    const errors: string[] = [];
    if (r.property_type === 'apartment') {
      if (r.floor != null && r.floor > r.floors_total) errors.push('Этаж не может быть больше этажности дома');
      const layoutRooms = r.layout ? LAYOUT_ROOMS[r.layout] : undefined;
      if (layoutRooms != null && layoutRooms !== r.rooms) {
        errors.push(`Планировка «${LABELS.layouts[r.layout!]}» означает ${layoutRooms} комн., указано ${r.rooms}`);
      }
    }
    const parts = (r.living_area ?? 0) + (r.kitchen_area ?? 0);
    if (parts > r.total_area) errors.push('Жилая площадь + кухня больше общей площади');
    if (r.total_area / r.rooms < 8) errors.push('Слишком маленькая площадь для такого числа комнат');
    if (errors.length) throw new BadRequestException(errors);
  }
}

const YES_NO = (v: boolean | null) => (v == null ? 'не указано' : v ? 'Да' : 'Нет');

function formatValue(feature: string, f: ModelFeatures): string {
  const v = (f as unknown as Record<string, unknown>)[feature];
  switch (feature) {
    case 'district':
      return LABELS.districts[f.district];
    case 'dist_metro_m':
      return f.dist_metro_m >= 1000 ? `${(f.dist_metro_m / 1000).toFixed(1)} км` : `${f.dist_metro_m} м`;
    case 'dist_center_km':
      return `${f.dist_center_km.toFixed(1)} км`;
    case 'total_area':
    case 'living_area':
    case 'kitchen_area':
      return v == null ? 'не указано' : `${v} м²`;
    case 'property_type':
      return LABELS.property_types[f.property_type];
    case 'land_area':
      return f.land_area == null ? 'не указано' : `${f.land_area} сот.`;
    case 'layout':
      return f.layout ? LABELS.layouts[f.layout] : 'не указано';
    case 'floor':
      return f.floor == null ? 'частный дом' : `${f.floor} из ${f.floors_total}`;
    case 'building_type':
      return f.building_type ? LABELS.building_types[f.building_type] : 'не указано';
    case 'renovation':
      return f.renovation ? LABELS.renovations[f.renovation] : 'не указано';
    case 'furnishing':
      return f.furnishing ? LABELS.furnishings[f.furnishing] : 'не указано';
    case 'bathroom_type':
      return f.bathroom_type ? LABELS.bathroom_types[f.bathroom_type] : 'не указано';
    case 'balcony':
      return f.balcony ? LABELS.balcony_types[f.balcony] : 'не указано';
    case 'is_new_building':
    case 'has_parking':
    case 'has_elevator':
      return YES_NO(v as boolean | null);
    default:
      return v == null ? 'не указано' : String(v);
  }
}
