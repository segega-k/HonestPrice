import { getLang, locale, tr } from './i18n';

export const fmtNum = (n: number) => Math.round(n).toLocaleString(locale(), { maximumFractionDigits: 0 });
/** Number with up to `digits` decimals in the current locale. */
export const fmtDec = (n: number, digits = 1) => n.toLocaleString(locale(), { maximumFractionDigits: digits });
export const usd = (n: number) => `$${fmtNum(n)}`;
export const uzs = (n: number) => `${fmtNum(n)} ${tr('сум', 'sum')}`;

/** Large UZS amounts read better as «1,2 млрд сум» / «850 млн сум». */
export function uzsShort(n: number): string {
  const abs = Math.abs(n);
  if (abs >= 1e9) return `${fmtDec(n / 1e9, 2)} ${tr('млрд сум', 'bn sum')}`;
  if (abs >= 1e6) return `${fmtDec(n / 1e6, 1)} ${tr('млн сум', 'mln sum')}`;
  return uzs(n);
}

export function distance(m: number): string {
  return m >= 1000 ? `${fmtDec(m / 1000)} ${tr('км', 'km')}` : `${Math.round(m)} ${tr('м', 'm')}`;
}

/** Russian names for request / model field codes (derived_fields, explanation factors). */
export const FIELD_LABELS: Record<string, string> = {
  property_type: 'Тип жилья',
  lat: 'Широта',
  lon: 'Долгота',
  district: 'Район',
  dist_metro_m: 'Расстояние до метро',
  dist_center_km: 'Расстояние до центра',
  address: 'Адрес',
  rooms: 'Комнат',
  total_area: 'Общая площадь',
  living_area: 'Жилая площадь',
  kitchen_area: 'Площадь кухни',
  layout: 'Планировка',
  land_area: 'Площадь участка',
  floor: 'Этаж',
  floors_total: 'Этажность дома',
  building_type: 'Материал стен',
  year_built: 'Год постройки',
  is_new_building: 'Новостройка',
  has_elevator: 'Лифт',
  is_first_line: 'Первая линия',
  has_parking: 'Парковка',
  renovation: 'Ремонт',
  furnishing: 'Мебель',
  bathroom_type: 'Санузел',
  bathrooms_count: 'Количество санузлов',
  balcony: 'Балкон',
  offered_price: 'Предложенная цена',
  // explanation factors (FACTOR_KEYS in shared/contract.ts) that are not form fields
  area: 'Площадь',
  location: 'Расположение',
  new_building: 'Новостройка',
  parking: 'Парковка',
  metro: 'Метро рядом',
  urgent: 'Срочная продажа',
  first_line: 'Первая линия',
  listing: 'Описание',
  other: 'Прочие факторы',
};

/** English names for request / model field codes. */
const FIELD_LABELS_EN: Record<string, string> = {
  property_type: 'Property type',
  lat: 'Latitude',
  lon: 'Longitude',
  district: 'District',
  dist_metro_m: 'Distance to metro',
  dist_center_km: 'Distance to center',
  address: 'Address',
  rooms: 'Rooms',
  total_area: 'Total area',
  living_area: 'Living area',
  kitchen_area: 'Kitchen area',
  layout: 'Layout',
  land_area: 'Plot area',
  floor: 'Floor',
  floors_total: 'Floors in building',
  building_type: 'Wall material',
  year_built: 'Year built',
  is_new_building: 'New building',
  has_elevator: 'Elevator',
  is_first_line: 'First line',
  has_parking: 'Parking',
  renovation: 'Renovation',
  furnishing: 'Furniture',
  bathroom_type: 'Bathroom',
  bathrooms_count: 'Number of bathrooms',
  balcony: 'Balcony',
  offered_price: 'Offered price',
  area: 'Area',
  location: 'Location',
  new_building: 'New building',
  parking: 'Parking',
  metro: 'Metro nearby',
  urgent: 'Urgent sale',
  first_line: 'First line',
  listing: 'Description',
  other: 'Other factors',
};

export const fieldLabel = (code: string) =>
  (getLang() === 'en' ? FIELD_LABELS_EN[code] : FIELD_LABELS[code]) ?? code;
