import { BadRequestException, Injectable } from '@nestjs/common';
import {
  CONTRACT_VERSION,
  DEFAULT_MODEL,
  LAYOUT_ROOMS,
  type EstimateResponse,
  type Factor,
  type FactorKey,
  type PropertyType,
  type Verdict,
} from '../../../shared/contract';
import { CurrencyService } from '../currency/currency.service';
import { BuildingAgeService } from '../geo/building-age.service';
import { locationInfo } from '../geo/geo.controller';
import { GeoService } from '../geo/geo.service';
import { GeocoderService } from '../geo/geocoder.service';
import { FACTOR_LABELS, LABELS, OTHER_FACTOR_LABEL } from '../options/labels';
import type { EstimateRequestDto } from './estimate.dto';
import { type ListingFacts, distanceText, listingText } from './listing-text';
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

    // The model reads the listing columns below; everything else goes into the description (listing-text.ts).
    const facts: ListingFacts = { request: req, yearBuilt, isNewBuilding: isNew, location };
    const features: ModelFeatures = {
      property_type: req.property_type,
      area_m2: req.total_area,
      land_area_sotka: isHouse ? (req.land_area ?? null) : null,
      rooms: req.rooms,
      floor: isHouse ? null : req.floor!,
      total_floors: req.floors_total,
      latitude: location.lat,
      longitude: location.lon,
      city: 'Toshkent',
      district_norm: LABELS.districts[location.district!.code],
      title: '',
      description: listingText(facts),
    };

    const p = await this.ml.predict(features, req.model ?? DEFAULT_MODEL);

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

    // what the user was asked about is shown factor by factor; the rest is summed into «Прочие факторы»
    let other = 0;
    const factors: Factor[] = [];
    for (const c of p.contributions) {
      if (!isShown(c.feature, req.property_type)) {
        other += c.impact_usd;
        continue;
      }
      factors.push({
        feature: c.feature,
        label: FACTOR_LABELS[c.feature] ?? c.feature,
        value: factorValue(c.feature, facts, features),
        impact_usd: Math.round(c.impact_usd * 10) / 10,
      });
    }
    factors.sort((a, b) => Math.abs(b.impact_usd) - Math.abs(a.impact_usd));
    if (p.contributions.some((c) => !isShown(c.feature, req.property_type))) {
      factors.push({ feature: 'other', label: OTHER_FACTOR_LABEL, value: '', impact_usd: Math.round(other * 10) / 10 });
    }

    return {
      contract_version: CONTRACT_VERSION,
      model_id: p.model_id,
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
      explanation: { base_usd: round(p.base_usd), base_scope: p.base_scope, factors },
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
      if (r.total_area > 500) errors.push('Площадь квартиры не больше 500 м²');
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

/**
 * Factors about what the form asks the user. The others — urgent sale and the text itself (length, typical photo
 * count), first line for an apartment, new building for a house — come from the listing text the backend writes
 * and are shown together as «Прочие факторы».
 */
export function isShown(key: FactorKey, type: PropertyType): boolean {
  switch (key) {
    case 'urgent':
    case 'listing':
      return false;
    case 'first_line':
      return type === 'house';
    case 'new_building':
      return type === 'apartment';
    default:
      return true;
  }
}

const YES_NO = (v: boolean | null | undefined) => (v == null ? 'не указано' : v ? 'Да' : 'Нет');
const NOT_SET = 'не указано';

/** Human value of an explanation factor: what the user / the map gave for it. */
export function factorValue(key: FactorKey, facts: ListingFacts, f: ModelFeatures): string {
  const r = facts.request;
  const loc = facts.location;
  switch (key) {
    case 'area':
      return `${f.area_m2} м²`;
    case 'land_area':
      return f.land_area_sotka == null ? NOT_SET : `${f.land_area_sotka} сот.`;
    case 'rooms':
      return String(f.rooms);
    case 'floor':
      return f.floor == null ? `${f.total_floors} эт.` : `${f.floor} из ${f.total_floors}`;
    case 'location':
      return `${loc.distance_to_center_km.toFixed(1).replace('.', ',')} км до центра`;
    case 'district':
      return loc.district?.name ?? NOT_SET;
    case 'property_type':
      return LABELS.property_types[f.property_type];
    case 'renovation':
      return r.renovation ? LABELS.renovations[r.renovation] : NOT_SET;
    case 'furnishing':
      return r.furnishing ? LABELS.furnishings[r.furnishing] : NOT_SET;
    case 'new_building':
      return YES_NO(facts.isNewBuilding);
    case 'parking':
      return YES_NO(r.has_parking);
    case 'metro':
      return loc.nearest_metro ? `м. ${loc.nearest_metro.name} — ${distanceText(loc.nearest_metro.distance_m)}` : NOT_SET;
    case 'first_line':
      return YES_NO(r.is_first_line);
    default:
      return NOT_SET;
  }
}
