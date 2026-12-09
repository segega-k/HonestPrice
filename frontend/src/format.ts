const nf0 = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 0 });

export const fmtNum = (n: number) => nf0.format(Math.round(n));
export const usd = (n: number) => `$${fmtNum(n)}`;
export const uzs = (n: number) => `${fmtNum(n)} сум`;

/** Large UZS amounts read better as «1,2 млрд сум» / «850 млн сум». */
export function uzsShort(n: number): string {
  const abs = Math.abs(n);
  if (abs >= 1e9) return `${(n / 1e9).toLocaleString('ru-RU', { maximumFractionDigits: 2 })} млрд сум`;
  if (abs >= 1e6) return `${(n / 1e6).toLocaleString('ru-RU', { maximumFractionDigits: 1 })} млн сум`;
  return uzs(n);
}

export function distance(m: number): string {
  return m >= 1000 ? `${(m / 1000).toLocaleString('ru-RU', { maximumFractionDigits: 1 })} км` : `${Math.round(m)} м`;
}

/** Russian names for request / model field codes (used for derived_fields). */
export const FIELD_LABELS: Record<string, string> = {
  property_type: 'Тип жилья',
  location: 'Точка на карте',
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
  has_parking: 'Парковка',
  renovation: 'Ремонт',
  furnishing: 'Мебель',
  bathroom_type: 'Санузел',
  bathrooms_count: 'Количество санузлов',
  balcony: 'Балкон',
  offered_price: 'Предложенная цена',
};

export const fieldLabel = (code: string) => FIELD_LABELS[code] ?? code;
