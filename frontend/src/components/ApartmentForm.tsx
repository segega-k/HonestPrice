import {
  type Currency,
  DESCRIPTION_MAX_LENGTH,
  type EstimateRequest,
  type LatLon,
  type Layout,
  MODEL_IDS,
  type ModelId,
  type Option,
  type OptionsResponse,
  type PropertyType,
} from '@contract';
import { useEffect, useId, useState } from 'react';
import { optionLabel, tr } from '../i18n';
import { type FormErrors, HOUSE_MAX_AREA, parseNum } from '../validation';

/** Raw form state: strings for inputs, '' = not filled. */
export interface FormState {
  property_type: PropertyType;
  layout: string;
  land_area: string;
  rooms: string;
  total_area: string;
  living_area: string;
  kitchen_area: string;
  floor: string;
  floors_total: string;
  building_type: string;
  year_built: string;
  is_new_building: string; // '', 'true', 'false'
  renovation: string;
  furnishing: string;
  bathroom_type: string;
  bathrooms_count: string;
  balcony: string;
  has_parking: string;
  has_elevator: string;
  is_first_line: string; // houses only
  /** Free text about the property; the model reads listing texts. */
  description: string;
  offered_amount: string;
  offered_currency: Currency;
  /** Price model (remembered in the browser). */
  model: ModelId;
}

export const EMPTY_FORM: FormState = {
  property_type: 'apartment',
  layout: '',
  land_area: '',
  rooms: '2',
  total_area: '',
  living_area: '',
  kitchen_area: '',
  floor: '',
  floors_total: '',
  building_type: '',
  year_built: '',
  is_new_building: '',
  renovation: '',
  furnishing: '',
  bathroom_type: '',
  bathrooms_count: '',
  balcony: '',
  has_parking: '',
  has_elevator: '',
  is_first_line: '',
  description: '',
  offered_amount: '',
  offered_currency: 'USD',
  model: savedModel(),
};

const MODEL_KEY = 'honestprice.model';

/** The model chosen last time; v2 (district baseline) when nothing was chosen yet. */
function savedModel(): ModelId {
  try {
    const m = localStorage.getItem(MODEL_KEY);
    if ((MODEL_IDS as readonly string[]).includes(m ?? '')) return m as ModelId;
  } catch {
    /* storage unavailable */
  }
  return 'v2';
}

function saveModel(m: ModelId) {
  try {
    localStorage.setItem(MODEL_KEY, m);
  } catch {
    /* storage unavailable */
  }
}

/** What each model does, and its cross-validated median error (ml/metrics.json, ml/v2/metrics_v2.json). */
const MODEL_INFO: Record<ModelId, { name: [string, string]; hint: [string, string] }> = {
  v1: {
    name: ['v1 · от средней по рынку', 'v1 · from the market average'],
    hint: [
      'Модель ML-команды: считает от средней цены всех объявлений. Ошибка: квартиры ~10,5%, дома ~22,7%.',
      "The ML team's model: starts from the average of all listings. Error: apartments ~10.5%, houses ~22.7%.",
    ],
  },
  v2: {
    name: ['v2 · от цены в районе', 'v2 · from the district price'],
    hint: [
      'Считает от типичной цены такого жилья в этом районе и поправляет по площади, месту внутри района и состоянию. Ошибка: квартиры ~10,4%, дома ~22,7%.',
      'Starts from the typical price of such a property in this district and adjusts it for area, location within the district and condition. Error: apartments ~10.4%, houses ~22.7%.',
    ],
  },
};


// enum values come from /options, so they are valid by construction
const str = (s: string) => (s === '' ? null : (s as never));
const bool = (s: string) => (s === '' ? null : s === 'true');

/** Assumes the form passed `validate()`. */
export function toRequest(f: FormState, location: LatLon): EstimateRequest {
  const isFlat = f.property_type === 'apartment';
  const offered = parseNum(f.offered_amount);
  return {
    location,
    property_type: f.property_type,
    rooms: Number(f.rooms),
    total_area: parseNum(f.total_area)!,
    floor: isFlat ? parseNum(f.floor) : null,
    floors_total: parseNum(f.floors_total)!,
    layout: isFlat ? str(f.layout) : null,
    land_area: isFlat ? null : parseNum(f.land_area),
    living_area: parseNum(f.living_area),
    kitchen_area: parseNum(f.kitchen_area),
    building_type: str(f.building_type),
    year_built: parseNum(f.year_built),
    is_new_building: isFlat ? bool(f.is_new_building) : null,
    renovation: str(f.renovation),
    furnishing: str(f.furnishing),
    bathroom_type: str(f.bathroom_type),
    bathrooms_count: parseNum(f.bathrooms_count),
    balcony: isFlat ? str(f.balcony) : null,
    has_parking: bool(f.has_parking),
    has_elevator: isFlat ? bool(f.has_elevator) : null,
    is_first_line: isFlat ? null : bool(f.is_first_line),
    description: f.description.trim() || null,
    offered_price: offered ? { amount: offered, currency: f.offered_currency } : null,
    model: f.model,
  };
}

interface Props {
  options: OptionsResponse;
  value: FormState;
  onChange: (f: FormState) => void;
  onSubmit: () => void;
  /** «Сбросить»: back to an empty form. */
  onReset: () => void;
  errors: FormErrors;
  /** Why the submit button is disabled (no point, invalid form, …); null = can submit. */
  disabledReason: string | null;
  loading: boolean;
  /** Notes under fields that were filled automatically (e.g. year from the building map). */
  hints?: Partial<Record<keyof FormState, string>>;
}

const yesNo = (): Option[] => [
  { value: 'true', label: tr('Да', 'Yes') },
  { value: 'false', label: tr('Нет', 'No') },
];

const ADVANCED: (keyof FormState)[] = [
  'building_type',
  'year_built',
  'is_new_building',
  'has_elevator',
  'is_first_line',
  'has_parking',
  'layout',
  'living_area',
  'kitchen_area',
  'bathroom_type',
  'bathrooms_count',
  'balcony',
];

const ROOMS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

const NO_HINTS: Partial<Record<keyof FormState, string>> = {};
const DONT_KNOW = () => tr('— не знаю —', '— not sure —');

export function ApartmentForm({
  options,
  value: f,
  onChange,
  onSubmit,
  onReset,
  errors,
  disabledReason,
  loading,
  hints = NO_HINTS,
}: Props) {
  const [showMore, setShowMore] = useState(false);
  // «Год постройки» is in the collapsed section: open it when the year has just been filled in from the map
  const autoYear = hints.year_built ? f.year_built : '';
  useEffect(() => {
    if (autoYear) setShowMore(true);
  }, [autoYear]);
  const [touched, setTouched] = useState<Partial<Record<keyof FormState, boolean>>>({});
  const uid = useId();
  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => onChange({ ...f, [k]: v });
  const touch = (k: keyof FormState) => !touched[k] && setTouched((t) => ({ ...t, [k]: true }));
  const isFlat = f.property_type === 'apartment';
  const fixedRooms = isFlat && f.layout ? options.layout_rooms[f.layout as Layout] : undefined;

  // "Обязательное поле" only after the user has left the field; other errors as soon as a value is typed.
  const visibleError = (k: keyof FormState): string | undefined => {
    const e = errors[k];
    if (!e) return undefined;
    const filled = String(f[k]).trim() !== '';
    return filled || touched[k] ? e : undefined;
  };
  const advancedError = ADVANCED.some((k) => visibleError(k));
  const moreOpen = showMore || advancedError;
  // the extra fields stay clipped while they slide; once open they may overflow (focus rings)
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    if (!moreOpen) setSettled(false);
  }, [moreOpen]);

  const errorNode = (k: keyof FormState) => {
    const e = visibleError(k);
    return e ? (
      <small className="field-error" id={`${uid}-${k}-err`} role="alert">
        {e}
      </small>
    ) : null;
  };
  const hintNode = (k: keyof FormState) =>
    hints[k] && !visibleError(k) ? (
      <small className="field-hint" id={`${uid}-${k}-hint`}>
        {hints[k]}
      </small>
    ) : null;
  const a11y = (k: keyof FormState) => {
    const e = visibleError(k);
    return {
      id: `${uid}-${k}`,
      'aria-invalid': e ? true : undefined,
      'aria-describedby': e ? `${uid}-${k}-err` : hints[k] ? `${uid}-${k}-hint` : undefined,
      onBlur: () => touch(k),
    };
  };

  const input = (
    k: keyof FormState,
    label: string,
    props: React.InputHTMLAttributes<HTMLInputElement> = {},
  ) => (
    <div className={visibleError(k) ? 'field invalid' : hints[k] ? 'field auto' : 'field'}>
      <label htmlFor={`${uid}-${k}`}>{label}</label>
      <input
        type="number"
        inputMode={props.step && Number(props.step) < 1 ? 'decimal' : 'numeric'}
        value={f[k] as string}
        onChange={(e) => set(k, e.target.value as never)}
        {...a11y(k)}
        {...props}
      />
      {errorNode(k)}
      {hintNode(k)}
    </div>
  );

  /** `group` = the /options list the values come from (for their English labels). */
  const select = (k: keyof FormState, label: string, opts: Option[], group = '') => (
    <div className="field">
      <label htmlFor={`${uid}-${k}`}>{label}</label>
      <select value={f[k] as string} onChange={(e) => set(k, e.target.value as never)} {...a11y(k)}>
        <option value="">{DONT_KNOW()}</option>
        {opts.map((o) => (
          <option key={o.value} value={o.value}>
            {optionLabel(group, o.value, o.label)}
          </option>
        ))}
      </select>
      {errorNode(k)}
    </div>
  );

  // studio / euro_N fix the room count
  const setLayout = (layout: string) => {
    const rooms = options.layout_rooms[layout as Layout];
    onChange({ ...f, layout, rooms: rooms != null ? String(rooms) : f.rooms });
  };

  const disabled = !!disabledReason || loading;

  return (
    <form
      className="form"
      noValidate
      aria-busy={loading}
      onSubmit={(e) => {
        e.preventDefault();
        if (!disabled) onSubmit();
      }}
    >
      <div className="segmented" role="radiogroup" aria-label={tr('Тип жилья', 'Property type')}>
        {options.property_types.map((p) => (
          <button
            type="button"
            key={p.value}
            role="radio"
            aria-checked={f.property_type === p.value}
            className={f.property_type === p.value ? 'on' : ''}
            onClick={() => set('property_type', p.value)}
          >
            {optionLabel('property_types', p.value, p.label)}
          </button>
        ))}
      </div>

      <fieldset>
        <legend>{tr('Основное', 'Basics')}</legend>
        <div className="row">
          <div className={visibleError('rooms') ? 'field invalid' : 'field'}>
            <label htmlFor={`${uid}-rooms`}>
              {tr('Комнат', 'Rooms')} *
              {fixedRooms != null && !errors.rooms && (
                <span className="muted"> {tr('(по планировке)', '(from layout)')}</span>
              )}
            </label>
            <select value={f.rooms} onChange={(e) => set('rooms', e.target.value)} {...a11y('rooms')}>
              {ROOMS.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
            {errorNode('rooms')}
          </div>
          {input('total_area', tr('Общая площадь, м² *', 'Total area, m² *'), {
            required: true,
            min: 10,
            max: isFlat ? 500 : HOUSE_MAX_AREA,
            step: 0.1,
          })}
        </div>
        <div className="row">
          {isFlat && input('floor', tr('Этаж *', 'Floor *'), { required: true, min: 1, max: 60, step: 1 })}
          {input('floors_total', isFlat ? tr('Этажей в доме *', 'Floors in building *') : tr('Этажей *', 'Floors *'), {
            required: true,
            min: 1,
            max: 60,
            step: 1,
          })}
          {!isFlat && input('land_area', tr('Участок, соток', 'Plot, ares (100 m²)'), { min: 0.5, max: 100, step: 0.1 })}
        </div>
      </fieldset>

      <fieldset>
        <legend>{tr('Состояние', 'Condition')}</legend>
        <div className="row">
          {select('renovation', tr('Ремонт', 'Renovation'), options.renovations, 'renovations')}
          {select('furnishing', tr('Мебель', 'Furniture'), options.furnishings, 'furnishings')}
        </div>
      </fieldset>

      <fieldset>
        <legend>{tr('Описание', 'Description')}</legend>
        <div className="field">
          <label htmlFor={`${uid}-description`} className="visually-hidden">
            {tr('Описание', 'Description')}
          </label>
          <textarea
            id={`${uid}-description`}
            rows={3}
            maxLength={DESCRIPTION_MAX_LENGTH}
            value={f.description}
            onChange={(e) => set('description', e.target.value)}
            aria-describedby={`${uid}-description-hint`}
            placeholder={
              isFlat
                ? tr('Например: светлая, окна во двор, тихие соседи', 'E.g. bright, windows to the yard, quiet neighbours')
                : tr('Например: двор с садом, свой гараж, тихая улица', 'E.g. garden yard, own garage, quiet street')
            }
          />
          <small className="field-hint description-hint" id={`${uid}-description-hint`}>
            <span>
              {isFlat
                ? tr(
                    'Необязательно. Дополнительно опишите квартиру своими словами — модель учитывает текст.',
                    'Optional. Describe the apartment in your own words — the model reads the text.',
                  )
                : tr(
                    'Необязательно. Дополнительно опишите дом своими словами — модель учитывает текст.',
                    'Optional. Describe the house in your own words — the model reads the text.',
                  )}
            </span>
            <span className="counter">
              {f.description.length}/{DESCRIPTION_MAX_LENGTH}
            </span>
          </small>
        </div>
      </fieldset>

      <button
        type="button"
        className="link"
        aria-expanded={moreOpen}
        aria-controls={`${uid}-more`}
        onClick={() => setShowMore(!moreOpen)}
        disabled={advancedError}
      >
        {moreOpen
          ? tr('▾ Скрыть дополнительные параметры', '▾ Hide extra parameters')
          : tr('▸ Дополнительные параметры (точнее оценка)', '▸ Extra parameters (more accurate estimate)')}
      </button>

      {/* always rendered: opening slides the fields below down and fades the new ones in, closing reverses it */}
      <div
        className={`collapsible${moreOpen ? ' open' : ''}${settled ? ' settled' : ''}`}
        onTransitionEnd={(e) => {
          if (e.target === e.currentTarget && e.propertyName === 'grid-template-rows' && moreOpen) setSettled(true);
        }}
      >
        <div id={`${uid}-more`} className="collapsible-inner" inert={!moreOpen}>
          <fieldset>
            <legend>{tr('Дом', 'Building')}</legend>
            <div className="row">
              {select('building_type', tr('Материал стен', 'Wall material'), options.building_types, 'building_types')}
              {input('year_built', tr('Год постройки', 'Year built'), { min: 1900, max: 2030, step: 1 })}
            </div>
            <div className="row">
              {isFlat && select('is_new_building', tr('Новостройка', 'New building'), yesNo())}
              {isFlat && select('has_elevator', tr('Лифт', 'Elevator'), yesNo())}
            </div>
            <div className="row">
              {select('has_parking', tr('Парковка', 'Parking'), yesNo())}
              {!isFlat && select('is_first_line', tr('Первая линия (у дороги)', 'First line (faces a main road)'), yesNo())}
            </div>
          </fieldset>
          <fieldset>
            <legend>{tr('Планировка и удобства', 'Layout and amenities')}</legend>
            {isFlat && (
              <div className="field">
                <label htmlFor={`${uid}-layout`}>{tr('Планировка', 'Layout')}</label>
                <select value={f.layout} onChange={(e) => setLayout(e.target.value)} {...a11y('layout')}>
                  <option value="">{DONT_KNOW()}</option>
                  {options.layouts.map((o) => (
                    <option key={o.value} value={o.value}>
                      {optionLabel('layouts', o.value, o.label)}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div className="row">
              {input('living_area', tr('Жилая площадь, м²', 'Living area, m²'), { min: 5, max: 1500, step: 0.1 })}
              {input('kitchen_area', tr('Кухня, м²', 'Kitchen, m²'), { min: 2, max: 100, step: 0.1 })}
            </div>
            <div className="row">
              {select('bathroom_type', tr('Санузел', 'Bathroom'), options.bathroom_types, 'bathroom_types')}
              {input('bathrooms_count', tr('Санузлов', 'Bathrooms'), { min: 1, max: 5, step: 1 })}
            </div>
            {isFlat && <div className="row">{select('balcony', tr('Балкон', 'Balcony'), options.balcony_types, 'balcony_types')}</div>}
          </fieldset>
        </div>
      </div>

      <fieldset>
        <legend>{tr('Проверить предложенную цену (необязательно)', 'Check an offered price (optional)')}</legend>
        <div className="row">
          {input('offered_amount', tr('Цена', 'Price'), { min: 1, step: 'any' })}
          <div className="field">
            <label htmlFor={`${uid}-offered_currency`}>{tr('Валюта', 'Currency')}</label>
            <select
              id={`${uid}-offered_currency`}
              value={f.offered_currency}
              onChange={(e) => set('offered_currency', e.target.value as Currency)}
            >
              {options.currencies.map((c) => (
                <option key={c.value} value={c.value}>
                  {optionLabel('currencies', c.value, c.label)}
                </option>
              ))}
            </select>
          </div>
        </div>
      </fieldset>

      <fieldset>
        <legend>{tr('Модель оценки', 'Pricing model')}</legend>
        <div className="segmented model-switch" role="radiogroup" aria-label={tr('Модель оценки', 'Pricing model')}>
          {MODEL_IDS.map((m) => (
            <button
              type="button"
              key={m}
              role="radio"
              aria-checked={f.model === m}
              className={f.model === m ? 'on' : ''}
              onClick={() => {
                saveModel(m);
                set('model', m);
              }}
            >
              {tr(...MODEL_INFO[m].name)}
            </button>
          ))}
        </div>
        <small className="field-hint">{tr(...MODEL_INFO[f.model].hint)}</small>
      </fieldset>

      <button
        type="submit"
        className="primary"
        disabled={disabled}
        aria-describedby={disabledReason ? `${uid}-reason` : undefined}
      >
        {loading && <span className="spinner" aria-hidden="true" />}
        {loading ? tr('Считаем…', 'Calculating…') : tr('Оценить стоимость', 'Estimate price')}
      </button>
      {disabledReason && !loading && (
        <p className="submit-reason" id={`${uid}-reason`}>
          {disabledReason}
        </p>
      )}
      <div className="reset-row">
        <button type="button" className="link reset-link" onClick={onReset}>
          {tr('Сбросить', 'Reset')}
        </button>
      </div>
    </form>
  );
}
