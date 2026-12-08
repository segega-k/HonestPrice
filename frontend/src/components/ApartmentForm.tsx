import type { Currency, EstimateRequest, LatLon, Layout, Option, OptionsResponse, PropertyType } from '@contract';
import { useState } from 'react';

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
  offered_amount: string;
  offered_currency: Currency;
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
  offered_amount: '',
  offered_currency: 'USD',
};

const num = (s: string) => (s.trim() === '' ? null : Number(s));
// enum values come from /options, so they are valid by construction
const str = (s: string) => (s === '' ? null : (s as never));
const bool = (s: string) => (s === '' ? null : s === 'true');

export function toRequest(f: FormState, location: LatLon): EstimateRequest {
  const isFlat = f.property_type === 'apartment';
  const offered = num(f.offered_amount);
  return {
    location,
    property_type: f.property_type,
    rooms: Number(f.rooms),
    total_area: Number(f.total_area),
    floor: isFlat ? Number(f.floor) : null,
    floors_total: Number(f.floors_total),
    layout: isFlat ? str(f.layout) : null,
    land_area: isFlat ? null : num(f.land_area),
    living_area: num(f.living_area),
    kitchen_area: num(f.kitchen_area),
    building_type: str(f.building_type),
    year_built: num(f.year_built),
    is_new_building: bool(f.is_new_building),
    renovation: str(f.renovation),
    furnishing: str(f.furnishing),
    bathroom_type: str(f.bathroom_type),
    bathrooms_count: num(f.bathrooms_count),
    balcony: isFlat ? str(f.balcony) : null,
    has_parking: bool(f.has_parking),
    has_elevator: isFlat ? bool(f.has_elevator) : null,
    offered_price: offered ? { amount: offered, currency: f.offered_currency } : null,
  };
}

interface Props {
  options: OptionsResponse;
  value: FormState;
  onChange: (f: FormState) => void;
  onSubmit: () => void;
  canSubmit: boolean;
  loading: boolean;
}

const YES_NO: Option[] = [
  { value: 'true', label: 'Да' },
  { value: 'false', label: 'Нет' },
];

export function ApartmentForm({ options, value: f, onChange, onSubmit, canSubmit, loading }: Props) {
  const [showMore, setShowMore] = useState(false);
  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => onChange({ ...f, [k]: v });
  const isFlat = f.property_type === 'apartment';
  const fixedRooms = isFlat && f.layout ? options.layout_rooms[f.layout as Layout] : undefined;

  const input = (k: keyof FormState, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className="field">
      <span>{label}</span>
      <input type="number" value={f[k] as string} onChange={(e) => set(k, e.target.value as never)} {...props} />
    </label>
  );

  const select = (k: keyof FormState, label: string, opts: Option[]) => (
    <label className="field">
      <span>{label}</span>
      <select value={f[k] as string} onChange={(e) => set(k, e.target.value as never)}>
        <option value="">— не знаю —</option>
        {opts.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );

  // studio / euro_N fix the room count
  const setLayout = (layout: string) => {
    const rooms = options.layout_rooms[layout as Layout];
    onChange({ ...f, layout, rooms: rooms != null ? String(rooms) : f.rooms });
  };

  return (
    <form
      className="form"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      <div className="segmented" role="radiogroup" aria-label="Тип жилья">
        {options.property_types.map((p) => (
          <button
            type="button"
            key={p.value}
            role="radio"
            aria-checked={f.property_type === p.value}
            className={f.property_type === p.value ? 'on' : ''}
            onClick={() => set('property_type', p.value)}
          >
            {p.label}
          </button>
        ))}
      </div>

      <fieldset>
        <legend>Основное</legend>
        <div className="row">
          <label className="field">
            <span>Комнат *{fixedRooms != null && ' (задано планировкой)'}</span>
            <select value={f.rooms} onChange={(e) => set('rooms', e.target.value)} disabled={fixedRooms != null}>
              {[1, 2, 3, 4, 5, 6].map((n) => (
                <option key={n} value={n}>
                  {n === 6 ? '6+' : n}
                </option>
              ))}
            </select>
          </label>
          {input('total_area', 'Общая площадь, м² *', { required: true, min: 10, max: 500, step: 0.1 })}
        </div>
        <div className="row">
          {isFlat && input('floor', 'Этаж *', { required: true, min: 1, max: 60 })}
          {input('floors_total', 'Этажей в доме *', { required: true, min: 1, max: 60 })}
          {!isFlat && input('land_area', 'Участок, соток', { min: 0.5, max: 100, step: 0.5 })}
        </div>
      </fieldset>

      <fieldset>
        <legend>Состояние</legend>
        <div className="row">
          {select('renovation', 'Ремонт', options.renovations)}
          {select('furnishing', 'Мебель', options.furnishings)}
        </div>
      </fieldset>

      <button type="button" className="link" onClick={() => setShowMore(!showMore)}>
        {showMore ? '▾ Скрыть дополнительные параметры' : '▸ Дополнительные параметры (точнее оценка)'}
      </button>

      {showMore && (
        <>
          <fieldset>
            <legend>Дом</legend>
            <div className="row">
              {select('building_type', 'Материал стен', options.building_types)}
              {input('year_built', 'Год постройки', { min: 1900, max: 2030 })}
            </div>
            <div className="row">
              {isFlat && select('is_new_building', 'Новостройка', YES_NO)}
              {isFlat && select('has_elevator', 'Лифт', YES_NO)}
            </div>
            <div className="row">{select('has_parking', 'Парковка', YES_NO)}</div>
          </fieldset>
          <fieldset>
            <legend>Планировка и удобства</legend>
            {isFlat && (
              <label className="field">
                <span>Планировка</span>
                <select value={f.layout} onChange={(e) => setLayout(e.target.value)}>
                  <option value="">— не знаю —</option>
                  {options.layouts.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <div className="row">
              {input('living_area', 'Жилая площадь, м²', { min: 5, step: 0.1 })}
              {input('kitchen_area', 'Кухня, м²', { min: 2, step: 0.1 })}
            </div>
            <div className="row">
              {select('bathroom_type', 'Санузел', options.bathroom_types)}
              {input('bathrooms_count', 'Санузлов', { min: 1, max: 5 })}
            </div>
            {isFlat && <div className="row">{select('balcony', 'Балкон', options.balcony_types)}</div>}
          </fieldset>
        </>
      )}

      <fieldset>
        <legend>Проверить предложенную цену (необязательно)</legend>
        <div className="row">
          {input('offered_amount', 'Цена', { min: 1 })}
          <label className="field">
            <span>Валюта</span>
            <select value={f.offered_currency} onChange={(e) => set('offered_currency', e.target.value as Currency)}>
              {options.currencies.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
        </div>
      </fieldset>

      <button type="submit" className="primary" disabled={!canSubmit || loading}>
        {loading ? 'Считаем…' : canSubmit ? 'Оценить стоимость' : 'Отметьте жильё на карте'}
      </button>
    </form>
  );
}
