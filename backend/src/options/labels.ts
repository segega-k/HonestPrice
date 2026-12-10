import type {
  BalconyType,
  BathroomType,
  BuildingType,
  Currency,
  DistrictCode,
  FactorKey,
  Furnishing,
  Layout,
  PropertyType,
  Renovation,
} from '../../../shared/contract';

/** Russian UI labels for every enum value of the contract. */
export const LABELS = {
  property_types: {
    apartment: 'Квартира',
    house: 'Дом',
  } satisfies Record<PropertyType, string>,
  layouts: {
    studio: 'Студия',
    euro_2: 'Евродвушка',
    euro_3: 'Евротрёшка',
    euro_4: 'Евро-четырёхкомнатная',
    separate: 'Раздельная',
    adjacent: 'Смежная',
    adjacent_separate: 'Смежно-раздельная',
    multilevel: 'Многоуровневая',
    malosemeyka: 'Малосемейка',
  } satisfies Record<Layout, string>,
  building_types: {
    panel: 'Панельный',
    brick: 'Кирпичный',
    monolith: 'Монолитный',
    block: 'Блочный',
    other: 'Другой',
  } satisfies Record<BuildingType, string>,
  renovations: {
    needs_repair: 'Требует ремонта',
    cosmetic: 'Косметический',
    euro: 'Евроремонт',
    designer: 'Дизайнерский',
  } satisfies Record<Renovation, string>,
  furnishings: {
    none: 'Без мебели',
    partial: 'Частично',
    full: 'Полностью',
  } satisfies Record<Furnishing, string>,
  bathroom_types: {
    separate: 'Раздельный',
    combined: 'Совмещённый',
  } satisfies Record<BathroomType, string>,
  balcony_types: {
    none: 'Нет',
    balcony: 'Балкон',
    loggia: 'Лоджия',
  } satisfies Record<BalconyType, string>,
  currencies: {
    USD: 'USD ($)',
    UZS: 'UZS (сум)',
  } satisfies Record<Currency, string>,
  districts: {
    almazar: 'Алмазарский район',
    bektemir: 'Бектемирский район',
    chilanzar: 'Чиланзарский район',
    mirabad: 'Мирабадский район',
    mirzo_ulugbek: 'Мирзо-Улугбекский район',
    sergeli: 'Сергелийский район',
    shaykhantahur: 'Шайхантахурский район',
    uchtepa: 'Учтепинский район',
    yakkasaray: 'Яккасарайский район',
    yangi_tashkent: 'Янгиташкентский район',
    yangihayot: 'Янгихаётский район',
    yashnabad: 'Яшнабадский район',
    yunusabad: 'Юнусабадский район',
  } satisfies Record<DistrictCode, string>,
};

/** Labels for the explanation factors (FACTOR_KEYS in shared/contract.ts). Unknown keys fall back to the key. */
export const FACTOR_LABELS: Record<FactorKey, string> = {
  area: 'Площадь',
  land_area: 'Участок',
  rooms: 'Количество комнат',
  floor: 'Этаж и этажность',
  location: 'Расположение',
  district: 'Район',
  property_type: 'Тип жилья',
  renovation: 'Ремонт',
  furnishing: 'Мебель',
  new_building: 'Новостройка',
  parking: 'Парковка',
  metro: 'Метро рядом',
  urgent: 'Срочная продажа',
  first_line: 'Первая линия',
  listing: 'Описание',
};

/** The factor that sums the effects of things the form does not ask about. */
export const OTHER_FACTOR_LABEL = 'Прочие факторы';
