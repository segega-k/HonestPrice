import type { EstimateRequest, LocationInfo, NearbyPlace } from '../../../shared/contract';
import { LABELS } from '../options/labels';

/**
 * Listing text for the model.
 *
 * The ML team's model reads only a few columns (area, rooms, floors, coordinates, district) and the listing
 * text: it looks for words like «ремонт», «мебель», «новостройка», «парковка», «метро» (TEXT_FLAGS in
 * ml/train.py) and uses the text length. Everything else the user filled in, and the distances the backend
 * found, goes into that text, written the way sellers write listings.
 *
 * The wording is chosen so that a word flags only what is true. The model's patterns match substrings,
 * so a negative must not contain the positive word: «не меблирована» (not «без мебели»), «машиноместа нет»
 * (not «без парковки»), «вторичный фонд» (not «не новостройка»). The metro is called «метро» only
 * within walking distance (sellers mention the metro when it is close); a far station is «станция …».
 * listing-text.spec.ts checks this against the model's own patterns.
 */

/**
 * The model's keyword patterns: a copy of TEXT_FLAGS in ml/train.py (applied to the lower-cased title +
 * description). listing-text.spec.ts reads ml/train.py and fails if they ever differ.
 */
export const MODEL_TEXT_FLAGS: Record<string, RegExp> = {
  renovated: /евроремонт|ремонт|ta'mir|tamir|таъмир/,
  furnished: /мебел|mebel|техник/,
  new_building: /новостро|жк |жилой комплекс|yangi bino|turar joy majmua/,
  no_repair: /без ремонт|коробк|karobka|qora suvoq|чернов/,
  parking: /парков|parking|гараж|garaj/,
  urgent: /срочно|shoshilinch|tezda/,
  metro: /метро|metro/,
  first_line: /первая линия|1-я линия|birinchi qator/,
};

/** Which of the model's keyword flags a text sets. */
export function modelFlags(text: string): string[] {
  const t = text.toLowerCase();
  return Object.entries(MODEL_TEXT_FLAGS)
    .filter(([, re]) => re.test(t))
    .map(([k]) => k);
}

/** Sellers mention the metro when it is within walking distance. */
export const METRO_WALKING_M = 1500;

/** «400 м», «1,6 км». */
export function distanceText(m: number): string {
  return m >= 1000 ? `${(m / 1000).toFixed(1).replace('.', ',')} км` : `${Math.round(m / 10) * 10} м`;
}

/**
 * « name» for a place, or '' when the name itself contains one of the model's keywords
 * (a «… техникум» school would read as «техника», a «… Parking» mall as parking).
 */
const quoted = (name: string) => (modelFlags(name).length ? '' : ` «${name}»`);

export interface ListingFacts {
  /** The request after the backend's own enrichment (year from the map, new building from the year). */
  request: EstimateRequest;
  yearBuilt: number | null;
  isNewBuilding: boolean | null;
  location: LocationInfo;
}

/** Sentences about the property itself (everything the model has no column for). */
export function propertySentences({ request: r, yearBuilt, isNewBuilding }: ListingFacts): string[] {
  const isHouse = r.property_type === 'house';
  const s: string[] = [];

  switch (r.renovation) {
    case 'needs_repair':
      s.push('Без ремонта, требует вложений.');
      break;
    case 'cosmetic':
      s.push('Косметический ремонт.');
      break;
    case 'euro':
      s.push('Евроремонт.');
      break;
    case 'designer':
      s.push('Дизайнерский ремонт.');
      break;
  }
  switch (r.furnishing) {
    case 'full':
      s.push('Полностью с мебелью.');
      break;
    case 'partial':
      s.push('Частично с мебелью.');
      break;
    case 'none':
      s.push(isHouse ? 'Дом не меблирован.' : 'Квартира не меблирована.');
      break;
  }
  if (!isHouse && isNewBuilding != null) s.push(isNewBuilding ? 'Новостройка.' : 'Вторичный фонд.');
  if (r.building_type) {
    s.push(r.building_type === 'other' ? 'Материал стен: другой.' : `${LABELS.building_types[r.building_type]} дом.`);
  }
  if (yearBuilt != null) s.push(`Год постройки: ${yearBuilt}.`);
  if (!isHouse && r.has_elevator != null) s.push(r.has_elevator ? 'Есть лифт.' : 'Лифта нет.');
  if (r.has_parking != null) s.push(r.has_parking ? 'Есть парковка.' : 'Машиноместа нет.');
  // «первая линия» is what sellers write; the negative must not contain it («первой линии» does not match)
  if (isHouse && r.is_first_line != null) s.push(r.is_first_line ? 'Первая линия.' : 'Не на первой линии.');
  if (!isHouse && r.layout) s.push(`Планировка: ${LABELS.layouts[r.layout].toLowerCase()}.`);

  const areas = [
    r.living_area != null ? `жилая площадь ${r.living_area} м²` : null,
    r.kitchen_area != null ? `кухня ${r.kitchen_area} м²` : null,
  ].filter(Boolean);
  if (areas.length) s.push(`${capitalize(areas.join(', '))}.`);

  const bath = [
    r.bathroom_type ? `санузел ${LABELS.bathroom_types[r.bathroom_type].toLowerCase()}` : null,
    r.bathrooms_count != null ? `санузлов: ${r.bathrooms_count}` : null,
  ].filter(Boolean);
  if (bath.length) s.push(`${capitalize(bath.join(', '))}.`);

  if (!isHouse && r.balcony) {
    s.push(r.balcony === 'none' ? 'Без балкона.' : r.balcony === 'loggia' ? 'Есть лоджия.' : 'Есть балкон.');
  }
  return s;
}

/** «Рядом: метро «Минор» — 400 м; школа «№ 9» — 170 м; …» — every distance the backend knows. */
export function nearbySentence(location: LocationInfo): string | null {
  const parts: string[] = [];
  const m = location.nearest_metro;
  if (m) {
    parts.push(
      m.distance_m <= METRO_WALKING_M
        ? `метро${quoted(m.name)} — ${distanceText(m.distance_m)}`
        : `станция${quoted(m.name)} — ${distanceText(m.distance_m)}`,
    );
  }
  const place = (kind: string, p: NearbyPlace | null) => {
    if (p) parts.push(`${kind}${quoted(p.name)} — ${distanceText(p.distance_m)}`);
  };
  place('школа', location.nearest_school);
  place('торговый центр', location.nearest_mall);
  place('базар', location.nearest_market);
  place('больница', location.nearest_hospital);
  const road = location.nearest_major_road;
  if (road) parts.push(`крупная дорога${road.name ? quoted(road.name) : ''} — ${distanceText(road.distance_m)}`);
  parts.push(`до центра города — ${distanceText(location.distance_to_center_km * 1000)}`);
  return parts.length ? `Рядом: ${parts.join('; ')}.` : null;
}

/** The text sent to the model: the user's own description first, then the facts. */
export function listingText(facts: ListingFacts): string {
  const own = (facts.request.description ?? '').trim();
  const generated = [...propertySentences(facts), nearbySentence(facts.location)].filter(Boolean).join(' ');
  return [own, generated].filter(Boolean).join('\n');
}

function capitalize(s: string): string {
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}
